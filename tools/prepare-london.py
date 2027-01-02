"""Draws London's Tube map and saves it as GTFS, the form our other cities' maps come in.

TfL doesn't publish GTFS. Its API gives the stations and their order on each line, and OpenStreetMap, by way of
Overture Maps, gives the shape of the track. The map rarely changes, so this only needs to run now and then. The
result, data/london/gtfs, is kept with the code.
Usage: pip install pyarrow && python3 tools/prepare-london.py
"""
import concurrent.futures as cf, csv, heapq, json, math, os, struct, sys
from collections import defaultdict
import pyarrow as pa, pyarrow.compute as pc, pyarrow.fs as fs, pyarrow.parquet as pq
sys.path.insert(0, os.path.dirname(__file__))
from rebuild_london import LINES, patient

ABOUT = json.load(open('tools/cities.json'))['london']
WEST, SOUTH, EAST, NORTH = ABOUT['box']
CACHE, OUT = '.cache/london', 'data/london/gtfs'
# TfL's own line colours, as the signs have them.
COLOURS = {'bakerloo': 'B36305', 'central': 'E32017', 'circle': 'FFD300', 'district': '00782A', 'hammersmith-city': 'F3A9BB',
           'jubilee': 'A0A5A9', 'metropolitan': '9B0056', 'northern': '000000', 'piccadilly': '003688', 'victoria': '0098D4',
           'waterloo-city': '95CDBA'}
# Stations TfL lists in two parts, where people change trains as if they were one.
JOINED = [('940GZZLUBNK', '940GZZLUMMT'),   # Bank and Monument
          ('940GZZLUPAC', '940GZZLUPAH'),   # Paddington
          ('940GZZLUHSC', '940GZZLUHSD')]   # Hammersmith
SNAP = 250  # metres from a station's point to its track


def routes():
    """Every route TfL lists, as (line, direction, [stations in order]), and each station's name and place."""
    found, stations = {}, {}
    for line in LINES:
        for way in ('inbound', 'outbound'):
            path = f'{CACHE}/seq-{line}-{way}.json'
            if not os.path.exists(path):
                route = patient(f'https://api.tfl.gov.uk/Line/{line}/Route/Sequence/{way}?serviceTypes=Regular&excludeCrowding=true')
                json.dump(route, open(path, 'w'))
            route = json.load(open(path))
            for part in route['stopPointSequences']:
                for s in part['stopPoint']:
                    stations[s['id']] = (plain(s['name']), s['lat'], s['lon'])
            for order in route['orderedLineRoutes']:
                found[line, tuple(order['naptanIds'])] = way
    return [(line, way, ids) for (line, ids), way in sorted(found.items())], stations


def download():
    s3 = fs.S3FileSystem(anonymous=True, region='us-west-2', proxy_options=os.environ.get('HTTPS_PROXY') or None)
    base = max(f.path for f in s3.get_file_info(fs.FileSelector('overturemaps-us-west-2/release'))) + '/theme=transportation/type=segment'
    print('Reading', base)

    def find(path):
        meta = pq.ParquetFile(s3.open_input_file(path), pre_buffer=True).metadata
        col = {meta.schema.column(i).path: i for i in range(meta.num_columns)}
        for g in range(meta.num_row_groups):
            x0, x1, y0, y1 = (meta.row_group(g).column(col['bbox.' + n]).statistics for n in ('xmin', 'xmax', 'ymin', 'ymax'))
            if x0.min <= EAST and x1.max >= WEST and y0.min <= NORTH and y1.max >= SOUTH:
                yield path, g

    def read(part):
        t = pq.ParquetFile(s3.open_input_file(part[0]), pre_buffer=True).read_row_group(part[1], columns=['geometry', 'bbox', 'subtype', 'class'])
        side = lambda n: pc.struct_field(t['bbox'], n)
        keep = pc.equal(t['subtype'], 'rail')
        for test in (pc.less_equal(side('xmin'), EAST), pc.greater_equal(side('xmax'), WEST),
                     pc.less_equal(side('ymin'), NORTH), pc.greater_equal(side('ymax'), SOUTH)):
            keep = pc.and_(keep, test)
        return t.filter(keep)

    paths = [f.path for f in s3.get_file_info(fs.FileSelector(base)) if f.size]
    with cf.ThreadPoolExecutor(16) as pool:
        parts = [p for found in pool.map(lambda p: list(find(p)), paths) for p in found]
        pq.write_table(pa.concat_tables(pool.map(read, parts)), f'{CACHE}/rail.parquet')


def metres(a, b):
    return math.hypot((a[0] - b[0]) * 111320 * math.cos(math.radians(51.5)), (a[1] - b[1]) * 111320)


def network():
    """The railway as a graph: each bend is a point, joined to the next. Tube track is cheaper than other track."""
    if not os.path.exists(f'{CACHE}/rail.parquet'):
        download()
    near = defaultdict(list)
    table = pq.read_table(f'{CACHE}/rail.parquet')
    for shape, kind in zip(table['geometry'].to_pylist(), table['class'].to_pylist()):
        order = '<' if shape[0] else '>'
        if struct.unpack_from(order + 'I', shape, 1)[0] != 2:  # only plain lines
            continue
        n = struct.unpack_from(order + 'I', shape, 5)[0]
        flat = struct.unpack_from(f'{order}{2 * n}d', shape, 9)
        pts = [(round(x, 6), round(y, 6)) for x, y in zip(flat[::2], flat[1::2])]
        for a, b in zip(pts, pts[1:]):
            cost = metres(a, b) * (1 if kind == 'subway' else 2)
            near[a].append((b, cost))
            near[b].append((a, cost))
    return near


def track(near, a, b):
    """The cheapest way along the track from one station to the next, or None."""
    starts = {p: 3 * metres(p, a) for p in near if metres(p, a) < SNAP}
    ends = {p: 3 * metres(p, b) for p in near if metres(p, b) < SNAP}
    best, came, queue, done = dict(starts), {}, [(c, p) for p, c in starts.items()], set()
    heapq.heapify(queue)
    goal, least = None, math.inf
    while queue:
        cost, p = heapq.heappop(queue)
        if cost >= least:
            break
        if p in done:
            continue
        done.add(p)
        if p in ends and cost + ends[p] < least:
            goal, least = p, cost + ends[p]
        for q, extra in near[p]:
            if cost + extra < best.get(q, math.inf):
                best[q], came[q] = cost + extra, p
                heapq.heappush(queue, (cost + extra, q))
    if goal is None:
        return None
    path = [goal]
    while path[-1] in came:
        path.append(came[path[-1]])
    path.reverse()
    length = sum(metres(p, q) for p, q in zip(path, path[1:]))
    return path if length < 2 * metres(a, b) + 300 else None  # a long way round means the track has a gap


def simplify(path):
    """Drop points within about 5 metres of a straight line."""
    if len(path) < 3:
        return path
    a, b = path[0], path[-1]
    dx, dy, long = (b[0] - a[0]) * 69300, (b[1] - a[1]) * 111320, metres(a, b)
    off = [abs((p[0] - a[0]) * 69300 * dy - (p[1] - a[1]) * 111320 * dx) / long if long else metres(a, p) for p in path]
    far = max(range(len(path)), key=off.__getitem__)
    return [a, b] if off[far] < 5 else simplify(path[:far + 1]) + simplify(path[far:])[1:]


def plain(name):
    """Shorter names. The game drops notes in brackets, but Kensington (Olympia) needs its second half."""
    return name.replace(' Underground Station', '').replace('-Underground', '').replace('(Olympia)', 'Olympia')


def write(name, rows):
    with open(f'{OUT}/{name}.txt', 'w', newline='') as f:
        out = csv.DictWriter(f, rows[0].keys(), lineterminator='\n')
        out.writeheader()
        out.writerows(rows)


def main():
    os.makedirs(CACHE, exist_ok=True)
    os.makedirs(OUT, exist_ok=True)
    found, stations = routes()
    place = {s: (lon, lat) for s, (_, lat, lon) in stations.items()}
    near, paths = network(), {}
    for _, _, ids in found:
        for pair in zip(ids, ids[1:]):
            if pair not in paths:
                back = paths.get(pair[::-1])
                paths[pair] = back[::-1] if back else simplify(track(near, *(place[s] for s in pair)) or [])
    missing = sorted({tuple(sorted(stations[s][0] for s in pair)) for pair, path in paths.items() if not path})
    print(len(stations), 'stations,', len(paths) // 2, 'hops, straight lines for', missing)

    write('stops', [row for s, (name, lat, lon) in sorted(stations.items()) for row in (
        {'stop_id': s, 'stop_name': name, 'stop_lat': lat, 'stop_lon': lon, 'parent_station': '', 'vehicle_type': ''},
        {'stop_id': f'{s}-p', 'stop_name': name, 'stop_lat': lat, 'stop_lon': lon, 'parent_station': s, 'vehicle_type': '1'})])
    write('routes', [{'route_id': line, 'route_color': COLOURS[line]} for line in LINES])
    write('transfers', [{'from_stop_id': f'{a}-p', 'to_stop_id': f'{b}-p', 'transfer_type': '0', 'min_transfer_time': '', 'from_trip_id': ''} for a, b in JOINED])
    trips, times, shapes = [], [], []
    ways = {(line, tuple(ids)) for line, _, ids in found}
    # The same route in the other direction adds nothing.
    once = [(line, ids) for line, _, ids in found if (line, tuple(ids[::-1])) not in ways or ids < ids[::-1]]
    for n, (line, ids) in enumerate(once):
        name = f'{line}-{n}'
        trips.append({'route_id': line, 'service_id': 'none', 'trip_id': name, 'shape_id': name})
        # Not a real timetable: only the order of the stations matters here.
        times += [{'trip_id': name, 'arrival_time': f'12:{i:02}:00', 'stop_id': f'{s}-p', 'stop_sequence': i} for i, s in enumerate(ids)]
        line_of = [place[ids[0]]]
        for a, b in zip(ids, ids[1:]):
            line_of += [*paths[a, b], place[b]]
        shapes += [{'shape_id': name, 'shape_pt_lat': f'{y:.5f}', 'shape_pt_lon': f'{x:.5f}', 'shape_pt_sequence': i} for i, (x, y) in enumerate(line_of)]
    write('trips', trips)
    write('stop_times', times)
    write('shapes', shapes)


if __name__ == '__main__':
    main()
