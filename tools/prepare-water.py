"""Draws the water for a city outside New York: the sea, lakes and rivers, from OpenStreetMap by way of Overture Maps.

Water rarely changes, so this only needs to run now and then. The result, data/<city>/land.json, is kept with the code.
Usage: pip install pyarrow shapely && python3 tools/prepare-water.py boston
"""
import concurrent.futures as cf, json, math, os, sys
import pyarrow as pa, pyarrow.compute as pc, pyarrow.fs as fs, pyarrow.parquet as pq
import shapely
from shapely import affinity

CITY = sys.argv[1]
about = json.load(open('tools/cities.json'))[CITY]
WEST, SOUTH, EAST, NORTH = about['box']
LAT, LON = about['centre']
EDGE = 1.2          # degrees beyond the city where big water is still drawn
NEAR = 0.08         # degrees beyond the city where small ponds and rivers are drawn
FAR = 60000         # metres from the middle to the edge of the map
CACHE = f'.cache/{CITY}/water.parquet'


def download():
    s3 = fs.S3FileSystem(anonymous=True, region='us-west-2', proxy_options=os.environ.get('HTTPS_PROXY') or None)
    base = max(f.path for f in s3.get_file_info(fs.FileSelector('overturemaps-us-west-2/release'))) + '/theme=base/type=water'
    print('Reading', base)
    west, south, east, north = WEST - EDGE, SOUTH - EDGE, EAST + EDGE, NORTH + EDGE

    def find(path):
        meta = pq.ParquetFile(s3.open_input_file(path), pre_buffer=True).metadata
        col = {meta.schema.column(i).path: i for i in range(meta.num_columns)}
        for g in range(meta.num_row_groups):
            x0, x1, y0, y1 = (meta.row_group(g).column(col['bbox.' + n]).statistics for n in ('xmin', 'xmax', 'ymin', 'ymax'))
            if x0.min <= east and x1.max >= west and y0.min <= north and y1.max >= south:
                yield path, g

    def read(part):
        t = pq.ParquetFile(s3.open_input_file(part[0]), pre_buffer=True).read_row_group(part[1], columns=['geometry', 'bbox', 'subtype', 'class'])
        b = lambda n: pc.struct_field(t['bbox'], n)
        near = pc.and_(pc.and_(pc.less_equal(b('xmin'), east), pc.greater_equal(b('xmax'), west)),
                       pc.and_(pc.less_equal(b('ymin'), north), pc.greater_equal(b('ymax'), south)))
        # Drop anything much smaller than a city block while it's still cheap to do.
        big = pc.greater(pc.multiply(pc.subtract(b('xmax'), b('xmin')), pc.subtract(b('ymax'), b('ymin'))), 2e-6)
        return t.filter(pc.and_(near, big))

    paths = [f.path for f in s3.get_file_info(fs.FileSelector(base)) if f.size]
    with cf.ThreadPoolExecutor(8) as pool:
        parts = [p for found in pool.map(lambda p: list(find(p)), paths) for p in found]
        print(len(parts), 'pieces to read')
        pq.write_table(pa.concat_tables(pool.map(read, parts)), CACHE)


if not os.path.exists(CACHE):
    download()
wide = math.cos(math.radians(LAT)) * 111320
core = shapely.box((WEST - NEAR - LON) * wide, (LAT - NORTH - NEAR) * 111320, (EAST + NEAR - LON) * wide, (LAT - SOUTH + NEAR) * 111320)
frame = shapely.box(-FAR, -FAR, FAR, FAR)
shapes = []
for r in pq.read_table(CACHE).to_pylist():
    g = shapely.from_wkb(r['geometry'])
    if g.geom_type not in ('Polygon', 'MultiPolygon') or r['class'] in ('swimming_pool', 'fountain', 'wastewater'):
        continue
    # To metres from the middle of the map, y growing downwards: the same sums as tools/geo.ts.
    g = affinity.affine_transform(g, [wide, 0, 0, -111320, -LON * wide, LAT * 111320])
    if g.area < 15000 or (g.area < 3e6 and not g.intersects(core)):
        continue
    shapes.append(shapely.make_valid(g).intersection(frame))
water = shapely.simplify(shapely.union_all(shapes), 12)
# The game fills one outline at a time, so cut the map around islands: water minus islands has no holes left to lose.
land = frame.difference(water)
rows = []
for g in getattr(land, 'geoms', [land]):
    if g.geom_type == 'Polygon' and g.area > 10000:
        rows.append([g.area, [round(v) for x, y in g.exterior.coords[:-1] for v in (x, y)], [h for h in g.interiors if shapely.Polygon(h).area > 10000]])
out = []
for _, outline, lakes in sorted(rows, key=lambda r: -r[0]):
    out.append(['+', outline])
    out += [['~', [round(v) for x, y in h.coords[:-1] for v in (x, y)]] for h in lakes]
os.makedirs(f'data/{CITY}', exist_ok=True)
with open(f'data/{CITY}/land.json', 'w') as f:
    f.write('[\n' + ',\n'.join(json.dumps(r, separators=(',', ':')) for r in out) + '\n]\n')
print(len(out), 'outlines,', sum(len(r[1]) // 2 for r in out), 'points')
