// Builds the land shapes. Shorelines rarely change, so this only needs to run once.
// Usage: npm run land
import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs'
import clipping from 'polygon-clipping'
import { feature } from 'topojson-client'
import { simplify, toXY, type P } from './geo.ts'

type Rings = number[][][] // rings of [longitude, latitude]
interface Shape { properties?: Record<string, unknown> | null; id?: string | number; geometry: { type: string; coordinates: unknown } }
const file = '.cache/boroughs.geojson'
mkdirSync('.cache', { recursive: true })
if (!existsSync(file)) {
  execFileSync('curl', ['-fsSL', '-o', file, 'https://raw.githubusercontent.com/dwillis/nyc-maps/master/boroughs.geojson'])
}

/** The outer edge of every piece of a shape. */
const edges = (g: Shape['geometry']): Rings =>
  g.type === 'MultiPolygon' ? (g.coordinates as Rings[]).map(p => p[0]) : [(g.coordinates as Rings)[0]]

const area = (p: P[]) => Math.abs(p.reduce((n, [x, y], i) => { const [a, b] = p[(i + 1) % p.length]; return n + x * b - a * y }, 0) / 2)

/** Cut a shape to a box, one side at a time. */
const BOX = 60000
function clip(p: P[]): P[] {
  for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1]]) {
    const inside = (q: P) => q[axis] * sign <= BOX
    const out: P[] = []
    p.forEach((b, i) => {
      const a = p[(i + p.length - 1) % p.length]
      if (inside(a) !== inside(b)) {
        const t = (BOX * sign - a[axis]) / (b[axis] - a[axis])
        out.push([Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t)])
      }
      if (inside(b)) out.push(b)
    })
    p = out
  }
  return p
}
function shrink(ring: number[][], tolerance: number): P[] {
  const p = ring.map(([lon, lat]) => toXY(lat, lon)), half = p.length >> 1
  // Split the loop in two, because a loop starts and ends at the same point.
  return clip([...simplify(p.slice(0, half + 1), tolerance), ...simplify(p.slice(half), tolerance).slice(1, -1)])
}

const rows: [string, number[]][] = [] // [borough name, or '' for places outside the city, points]

// Land around the city comes from GSHHG, a world shoreline map. PyPI hosts a copy (about 90 MB, downloaded once).
const world = '.cache/shoreline', dir = `${world}/mpl_toolkits/basemap_data`
if (!existsSync(world)) {
  execFileSync('curl', ['-fsSL', '-o', `${world}.zip`, 'https://files.pythonhosted.org/packages/2b/b0/b33ae36283180fea2baaeb19ef963685c0b01bb48a0a2350f7b72b0a6a36/basemap_data_hires-2.0.0-py3-none-any.whl'])
  mkdirSync(world)
  execFileSync('unzip', ['-q', `${world}.zip`, '*gshhs*_f.dat', '-d', world])
}
const coast: P[][][] = []
const near = (lon: number, lat: number) => lon > -75 && lon < -72.9 && lat > 40 && lat < 41.5
const data = openSync(`${dir}/gshhs_f.dat`, 'r')
for (const line of readFileSync(`${dir}/gshhsmeta_f.dat`, 'utf8').split('\n')) {
  const [level, , , south, north, offset, bytes] = line.trim().split(/\s+/).map(Number)
  if (level !== 1 || south > 41.5 || north < 40) continue
  const buffer = Buffer.alloc(bytes)
  readSync(data, buffer, 0, bytes, offset)
  const ring: number[][] = []
  let touches = false
  for (let i = 0; i < bytes; i += 8) {
    const lon = buffer.readFloatLE(i), lat = buffer.readFloatLE(i + 4)
    ring.push([lon > 180 ? lon - 360 : lon, lat])
    touches ||= near(...(ring.at(-1) as [number, number]))
  }
  if (!touches) continue
  // Cut to the map first: a whole continent has far too many points to simplify.
  const p = clip(ring.map(([lon, lat]) => toXY(lat, lon)))
  if (p.length < 3 || area(p) < 1e5) continue
  const half = p.length >> 1
  coast.push([[...simplify(p.slice(0, half + 1), 25), ...simplify(p.slice(half), 25).slice(1)]])
}
closeSync(data)

// GSHHG counts the upper Hudson as land. Rough county shapes know the river, so keep only what both agree is land.
const atlas = JSON.parse(readFileSync('node_modules/us-atlas/counties-10m.json', 'utf8'))
const counties = (feature(atlas, atlas.objects.counties) as unknown as { features: Shape[] }).features
const CITY = ['36005', '36047', '36061', '36081', '36085']
const around: P[][][] = []
for (const c of counties) {
  if (!/^(34|36|09)/.test(String(c.id)) || CITY.includes(String(c.id))) continue
  for (const ring of edges(c.geometry)) {
    const p = clip(ring.map(([lon, lat]) => toXY(lat, lon)))
    if (p.length > 2 && area(p) > 1e5) around.push([p])
  }
}
for (const [outer] of clipping.intersection(coast, clipping.union(around as [P[][], ...P[][][]]))) {
  const p = outer.map(([x, y]): P => [Math.round(x), Math.round(y)])
  if (area(p) > 1e5) rows.push(['', p.flat()])
}
for (const b of JSON.parse(readFileSync(file, 'utf8')).features as Shape[]) {
  for (const ring of edges(b.geometry)) {
    const p = shrink(ring, 15)
    if (p.length > 2 && area(p) > 1e4) {
      const name = String(b.properties!.BoroName)
      rows.push([name === 'Staten Island' ? '' : name, p.flat()]) // not in the challenge, so drawn like New Jersey
    }
  }
}
mkdirSync('public/data', { recursive: true })
writeFileSync('public/data/land.json', `[\n${rows.map(r => JSON.stringify(r)).join(',\n')}\n]\n`)
console.log({ pieces: rows.length, points: rows.reduce((n, r) => n + r[1].length / 2, 0) })
