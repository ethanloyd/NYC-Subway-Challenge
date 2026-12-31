"""Finds the shortest walk along real streets between nearby stations.

Streets rarely change, so this only needs to run now and then. The result, data/walks.json, is kept with the code.
Usage: npm run data, then: pip install pyarrow && python3 tools/prepare-walks.py
For another city: npm run data:boston, then: python3 tools/prepare-walks.py boston
"""
import concurrent.futures as cf, csv, heapq, json, math, os, struct, sys
from collections import defaultdict
import pyarrow as pa, pyarrow.compute as pc, pyarrow.fs as fs, pyarrow.parquet as pq

CITY = sys.argv[1] if len(sys.argv) > 1 else None
BOX = (-74.06, 40.55, -73.70, 40.93)  # west, south, east, north. Staten Island isn't in the challenge.
MIDDLE = (40.73, -73.95)              # the point the map is measured from, as in tools/geo.ts
if CITY:
    about = json.load(open('tools/cities.json'))[CITY]
    BOX, MIDDLE = about['box'], about['centre']
PACE = 1.3          # metres a second: a brisk walk
PLATFORMS = 180     # seconds to get out of one station and down to the next platform
FARTHEST = 2200     # metres along the streets, about half an hour
SNAP = 250          # metres from a station to the nearest walkable corner
CACHE = f'.cache/{CITY}/streets.parquet' if CITY else '.cache/streets.parquet'
WALKABLE = {'footway', 'residential', 'unclassified', 'secondary', 'tertiary', 'primary', 'living_street',
            'pedestrian', 'steps', 'path', 'service', 'unknown', 'track'}  # not motorways, trunk roads or bike paths


def download():
    """Overture Maps publishes OpenStreetMap's streets in files we can read just a corner of."""
    s3 = fs.S3FileSystem(anonymous=True, region='us-west-2', proxy_options=os.environ.get('HTTPS_PROXY') or None)
    releases = [f.path for f in s3.get_file_info(fs.FileSelector('overturemaps-us-west-2/release'))]
    base = max(releases) + '/theme=transportation/type=segment'
    print('Reading', base)

    def find(path):
        meta = pq.ParquetFile(s3.open_input_file(path), pre_buffer=True).metadata
        col = {meta.schema.column(i).path: i for i in range(meta.num_columns)}
        for g in range(meta.num_row_groups):
            x0, x1, y0, y1 = (meta.row_group(g).column(col['bbox.' + n]).statistics for n in ('xmin', 'xmax', 'ymin', 'ymax'))
            if x0.min <= BOX[2] and x1.max >= BOX[0] and y0.min <= BOX[3] and y1.max >= BOX[1]:
                yield path, g

    def read(part):
        t = pq.ParquetFile(s3.open_input_file(part[0]), pre_buffer=True).read_row_group(
            part[1], columns=['geometry', 'bbox', 'subtype', 'class', 'connectors', 'access_restrictions', 'level_rules'])
        b = lambda n: pc.struct_field(t['bbox'], n)
        keep = pc.equal(t['subtype'], 'road')
        for test in (pc.less_equal(b('xmin'), BOX[2]), pc.greater_equal(b('xmax'), BOX[0]),
                     pc.less_equal(b('ymin'), BOX[3]), pc.greater_equal(b('ymax'), BOX[1])):
            keep = pc.and_(keep, test)
        return t.filter(keep)

    paths = [f.path for f in s3.get_file_info(fs.FileSelector(base)) if f.size]
    with cf.ThreadPoolExecutor(8) as pool:
        parts = [p for found in pool.map(lambda p: list(find(p)), paths) for p in found]
        pq.write_table(pa.concat_tables(pool.map(read, parts)), CACHE)


def metres(lon, lat):  # the same sums as tools/geo.ts
    return (lon - MIDDLE[1]) * 111320 * math.cos(math.radians(MIDDLE[0])), (MIDDLE[0] - lat) * 111320


def may_walk(rules):
    """False if people on foot are kept out all the time, or the way is private."""
    denied = private = False
    for r in rules or []:
        w = r['when'] or {}
        if w.get('heading') or w.get('during') or w.get('vehicle') or r['between']:
            continue
        if w.get('mode') and 'foot' not in w['mode']:
            continue
        if r['access_type'] == 'denied':
            denied = True
        elif 'as_private' in (w.get('recognized') or []) or 'as_employee' in (w.get('recognized') or []):
            private = True
        elif w.get('mode'):
            return True  # signed as open to walkers
    return not denied and not private


def build():
    """Turn streets into a network: corners joined by stretches of street."""
    spots, joins, street = {}, defaultdict(list), set()
    for r in pq.read_table(CACHE).to_pylist():
        if r['class'] not in WALKABLE or not may_walk(r['access_restrictions']):
            continue
        below = any((rule['value'] or 0) < 0 for rule in r['level_rules'] or [])
        if below and r['class'] in ('footway', 'steps', 'path', 'pedestrian'):
            continue  # passages inside subway stations
        wkb = r['geometry']
        n = struct.unpack_from('<I', wkb, 5)[0]
        flat = struct.unpack_from(f'<{2 * n}d', wkb, 9)
        pts = [metres(flat[i], flat[i + 1]) for i in range(0, 2 * n, 2)]
        far = [0.0]
        for a, b in zip(pts, pts[1:]):
            far.append(far[-1] + math.dist(a, b))
        stops = sorted((c['at'] * far[-1], c['connector_id']) for c in r['connectors'])

        def at(d):
            for i in range(1, n):
                if far[i] >= d:
                    t = (d - far[i - 1]) / ((far[i] - far[i - 1]) or 1)
                    return tuple(pts[i - 1][k] + (pts[i][k] - pts[i - 1][k]) * t for k in (0, 1))
            return pts[-1]
        for d, c in stops:
            spots.setdefault(c, at(d))
            if r['class'] != 'steps':
                street.add(c)
        for (d0, c0), (d1, c1) in zip(stops, stops[1:]):
            line = [spots[c0], *(p for p, d in zip(pts, far) if d0 < d < d1), spots[c1]]
            joins[c0].append((c1, d1 - d0, line))
            joins[c1].append((c0, d1 - d0, line[::-1]))
    return spots, joins, street


def main_network(joins):
    """The biggest connected piece, so we never start from an isolated scrap of path."""
    left, best = set(joins), set()
    while left:
        piece, todo = set(), [left.pop()]
        while todo:
            c = todo.pop()
            piece.add(c)
            for d, _, _ in joins[c]:
                if d in left:
                    left.discard(d)
                    todo.append(d)
        if len(piece) > len(best):
            best = piece
    return best


def simplify(p, tolerance=8):
    if len(p) < 3:
        return p
    (ax, ay), (bx, by) = p[0], p[-1]
    dx, dy, far, k = bx - ax, by - ay, 0, 0
    size = math.hypot(dx, dy)
    for i in range(1, len(p) - 1):
        ex, ey = p[i][0] - ax, p[i][1] - ay
        d = abs(ex * dy - ey * dx) / size if size else math.hypot(ex, ey)
        if d > far:
            far, k = d, i
    return [p[0], p[-1]] if far < tolerance else simplify(p[:k + 1], tolerance)[:-1] + simplify(p[k:], tolerance)


def main():
    if not os.path.exists(CACHE):
        download()
    spots, joins, street = build()
    network = main_network(joins)
    print(len(network), 'corners in the main network, of', len(joins))

    names = json.load(open(f'public/data/{CITY}/stations.json' if CITY else 'public/data/stations.json'))  # name, x, y, group, official number
    if CITY:
        ids = json.load(open(f'.cache/{CITY}/ids.json'))
    else:
        ids = [r['stop_id'] for r in csv.DictReader(open('.cache/gtfs/stops.txt', encoding='utf-8-sig')) if r['location_type'] == '1'][:len(names)]  # Staten Island comes last, and isn't in the game
    grid = defaultdict(list)
    for c in network & street:
        grid[int(spots[c][0] // SNAP), int(spots[c][1] // SNAP)].append(c)
    # A station has several entrances and we only know its middle, so allow every corner close to it.
    doors = {}
    for i, (name, x, y, _, credit, *_) in enumerate(names):
        if not credit:
            continue
        near = [(math.dist(spots[c], (x, y)), c) for a in (-1, 0, 1) for b in (-1, 0, 1) for c in grid[int(x // SNAP) + a, int(y // SNAP) + b]]
        if near and min(near)[0] <= SNAP:
            reach = min(near)[0] + 80
            doors[i] = [n for n in near if n[0] <= reach]
        else:
            print('No street found near', name)

    # Dijkstra's algorithm: explore outwards from one station, always from the closest corner not yet explored.
    at_corner = defaultdict(list)
    for i, corners in doors.items():
        for d, c in corners:
            at_corner[c].append((i, d))
    found = {}  # (from, to) -> metres, path
    for i, corners in doors.items():
        best, back, todo, done = {c: d for d, c in corners}, {}, sorted(corners), set()
        nearest = {}
        while todo:
            d, c = heapq.heappop(todo)
            if d > FARTHEST:
                break
            if c in done:
                continue
            done.add(c)
            for j, extra in at_corner.get(c, []):
                g = names[j][3]
                if g != names[i][3] and d + extra <= FARTHEST and d + extra < nearest.get(g, (math.inf,))[0]:
                    nearest[g] = (d + extra, j, c)
            for n, length, line in joins[c]:
                if d + length < best.get(n, math.inf):
                    best[n] = d + length
                    back[n] = (c, line)
                    heapq.heappush(todo, (d + length, n))
        for d, j, c in nearest.values():
            path = [(names[j][1], names[j][2])]
            while c in back:
                c, line = back[c]
                path += line[::-1]
            path += [spots[c], (names[i][1], names[i][2])]
            found[i, j] = d, path[::-1]

    rows = []
    for (i, j), (d, path) in sorted(found.items()):
        if i > j and (j, i) in found:
            continue  # the same walk backwards
        both = (j, i) in found
        flat = [round(v) for p in simplify(path) for v in p]
        rows.append([ids[i], ids[j], round(d / PACE + PLATFORMS), 1 if both else 0, flat])
    if CITY:
        os.makedirs(f'data/{CITY}', exist_ok=True)
    with open(f'data/{CITY}/walks.json' if CITY else 'data/walks.json', 'w') as f:
        f.write('[\n' + ',\n'.join(json.dumps(r, separators=(',', ':')) for r in rows) + '\n]\n')
    print(len(rows), 'walks saved')


main()
