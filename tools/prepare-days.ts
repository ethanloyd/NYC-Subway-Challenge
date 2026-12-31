// Downloads the latest real days of trains and shrinks them into small files the game can load.
// Usage: npm run data                 the last 7 playable days
//        npm run data -- 3            the last 3
//        npm run data -- 7 2026-12-28 the 7 up to that date
// A day is playable once the days on both sides are recorded too. A 21-hour run can cross midnight, and
// the trains running between midnight and about 5 AM are filed under the day before.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { simplify, toXY, type P } from './geo.ts'
import { cleanTrip, type RawStop } from '../src/clean.ts'
import { slowJumps } from '../src/clean.ts'

const wanted = Number(process.argv[2] ?? 7)
if (!(wanted >= 1 && wanted <= 30)) throw new Error('Ask for 1 to 30 days')
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400e3).toISOString().slice(0, 10)
const yesterday = addDays(new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), -1)
const last = process.argv[3] ? addDays(process.argv[3], 1) : yesterday
if (!/^\d{4}-\d{2}-\d{2}$/.test(last)) throw new Error('Date must look like 2026-12-28')

// ---- download ----
const cache = '.cache', mapDir = `${cache}/gtfs`
mkdirSync(cache, { recursive: true })
const get = (url: string, file: string) => execFileSync('curl', ['-fsSL', '--retry', '3', '-o', file, url], { stdio: ['ignore', 'ignore', 'ignore'] })

/** Fetch one recorded day. Returns false if it hasn't been posted. */
function fetchDay(d: string): boolean {
  const dir = `${cache}/${d}`, partial = `${dir}.partial`
  if (existsSync(dir)) return true
  try { get(`https://subwaydata.nyc/data/subwaydatanyc_${d}_csv.tar.xz`, `${dir}.tar.xz`) } catch { return false }
  rmSync(partial, { recursive: true, force: true })
  mkdirSync(partial)
  execFileSync('tar', ['-xf', `${dir}.tar.xz`, '-C', partial])
  renameSync(partial, dir) // only a complete day gets the real name
  return true
}
// One extra day at each end, and a few spare in case the newest isn't posted yet.
const recorded: string[] = []
for (let back = 0; recorded.length < wanted + 2 && back < wanted + 5; back++) {
  const d = addDays(last, -back)
  if (fetchDay(d)) recorded.unshift(d)
  else console.warn(`No recording for ${d}`)
}
// The MTA's own list of stations, which says which entries count as one of the official 472.
if (!existsSync(`${cache}/stations.csv`)) {
  get('https://data.ny.gov/resource/39hk-dx4f.csv?$limit=1000', `${cache}/stations.csv`)
}
if (!existsSync(mapDir)) {
  get('https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip', `${cache}/gtfs.zip`)
  mkdirSync(mapDir)
  execFileSync('unzip', ['-q', `${cache}/gtfs.zip`, '-d', mapDir])
}

function csv(path: string): Record<string, string>[] {
  const rows: string[][] = [[]]
  let cell = '', quoted = false
  const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') { rows.at(-1)!.push(cell); cell = '' }
    else if (c === '\n') { rows.at(-1)!.push(cell); cell = ''; rows.push([]) }
    else if (c !== '\r') cell += c
  }
  if (cell || rows.at(-1)!.length) rows.at(-1)!.push(cell)
  const head = rows.shift()!
  return rows.filter(r => r.length === head.length).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])))
}
const dayFile = (d: string, end: string) => csv(`${cache}/${d}/${readdirSync(`${cache}/${d}`).find(f => f.endsWith(end))}`)

// ---- stations ----
const parents = csv(`${mapDir}/stops.txt`).filter(s => s.location_type === '1')
const index = new Map(parents.map((s, i) => [s.stop_id, i]))
const xy = parents.map(s => toXY(+s.stop_lat, +s.stop_lon))

// Stations joined by a free transfer count as one place to stand.
const group = parents.map((_, i) => i)
const root = (i: number): number => (group[i] === i ? i : root(group[i]))
const changes: [number, number, number][] = [] // from, to, seconds needed to change trains
for (const t of csv(`${mapDir}/transfers.txt`)) {
  const a = index.get(t.from_stop_id), b = index.get(t.to_stop_id)
  if (a === undefined || b === undefined) continue
  group[root(a)] = root(b)
  changes.push([a, b, +t.min_transfer_time])
}

// The official station number, or 0 for Staten Island, which isn't part of the challenge.
const official = new Map(csv(`${cache}/stations.csv`).map(s => [s.gtfs_stop_id, s.division === 'SIR' ? 0 : +s.station_id]))
const borough = new Map(csv(`${cache}/stations.csv`).map(s => [s.gtfs_stop_id, s.borough]))
const credit = parents.map(s => {
  const n = official.get(s.stop_id)
  if (n === undefined) throw new Error(`${s.stop_id} is not in the MTA station list`)
  return n
})
const total = new Set(credit.filter(Boolean)).size

// ---- routes ----
const routes = csv(`${mapDir}/routes.txt`)
const colour = new Map(routes.map(r => [r.route_id, `#${r.route_color || '7C858C'}`]))
const letter = new Map(routes.map(r => [r.route_id, r.route_short_name]))

// ---- impossible jumps ----
// The shortest believable time between two stations: half the timetable's quickest, or 45 mph in a straight
// line where the timetable has no such hop. It comes from the timetable, not from the recordings, so a day
// doesn't change when newer days arrive.
const planned = new Map<string, number>()
{
  const clock = (t: string) => { const [h, m, s] = t.split(':'); return +h * 3600 + +m * 60 + +s }
  let trip = '', from = -1, left = 0
  for (const s of csv(`${mapDir}/stop_times.txt`)) {
    const at = index.get(s.stop_id.slice(0, -1))!, arrive = clock(s.arrival_time)
    if (s.trip_id === trip) planned.set(`${from},${at}`, Math.min(planned.get(`${from},${at}`) ?? Infinity, arrive - left))
    trip = s.trip_id; from = at; left = clock(s.departure_time)
  }
}
const quickest = (a: number, b: number): number =>
  Math.round(planned.has(`${a},${b}`) ? planned.get(`${a},${b}`)! / 2 : Math.hypot(xy[a][0] - xy[b][0], xy[a][1] - xy[b][1]) / 20)

// Earlier days are published with the jumps in. People have saved runs on them, and moving a train can make a
// saved change impossible. Once those days have left the game, in mid-January, this date can go too.
const SLOWED_FROM = '2027-01-04'
let slowed = 0

// ---- trips ----
/** The Unix time of midnight in New York at the start of a date. */
const midnightOf = (d: string) => [4, 5].map(h => Date.parse(`${d}T0${h}:00:00Z`)).find(t =>
  new Date(t).toLocaleTimeString('en-GB', { timeZone: 'America/New_York' }) === '00:00:00')! / 1000

let fixed = 0
function tripsOn(d: string): [string, number[]][] {
  const midnight = midnightOf(d)
  const routeOf = new Map(dayFile(d, '_trips.csv').map(t => [t.trip_uid, t.route_id]))
  const raw = new Map<string, RawStop[]>()
  for (const s of dayFile(d, '_stop_times.csv')) {
    const station = index.get(s.stop_id.slice(0, -1))
    if (station === undefined) continue // track points that aren't passenger stations
    const time = (v: string) => (v ? +v - midnight : null)
    if (!raw.has(s.trip_uid)) raw.set(s.trip_uid, [])
    raw.get(s.trip_uid)!.push({ station, arrive: time(s.arrival_time), depart: time(s.departure_time), seen: time(s.last_observed) })
  }
  const out: [string, number[]][] = []
  for (const [id, stops] of raw) {
    const steady = cleanTrip(stops)
    if (steady.length < 2) continue
    const clean = d < SLOWED_FROM ? steady : slowJumps(steady, steady.slice(1).map((s, i) => quickest(steady[i].station, s.station)))
    if (clean.some((s, i) => s.arrive !== steady[i].arrive || s.depart !== steady[i].depart)) slowed++
    if (stops.some((s, i) => i > 0 && (s.arrive ?? s.depart ?? 0) < (stops[i - 1].depart ?? stops[i - 1].arrive ?? 0))) fixed++
    // [station, seconds since the last departure, seconds waiting] for each stop: small numbers make a small file.
    let last = 0
    const flat = clean.flatMap(s => { const f = [s.station, s.arrive - last, s.depart - s.arrive]; last = s.depart; return f })
    out.push([routeOf.get(id)!, flat])
  }
  return out
}
const days = new Map<string, [string, number[]][]>()
for (const d of recorded) {
  const found = tripsOn(d)
  // Even a quiet holiday has thousands of trains, so fewer means the recording broke.
  if (found.length < 3000) console.warn(`Skipping ${d}: only ${found.length} trips`)
  else days.set(d, found)
}
const trips = [...days.values()].flat()

/** Trains from the day before that were still running after midnight, timed from this day's midnight. */
function nightBefore(d: string): [string, number[]][] {
  const before = addDays(d, -1), gap = midnightOf(d) - midnightOf(before)
  return days.get(before)!.flatMap(([route, flat]): [string, number[]][] => {
    // Drop the stops that were over by midnight, except the last, so a train between stations still shows.
    let end = 0, from = 0, left = 0
    for (let i = 0; i < flat.length; i += 3) {
      end += flat[i + 1] + flat[i + 2]
      if (end <= gap) { from = i; left = end }
    }
    const rest = flat.slice(from)
    if (end <= gap || rest.length < 6) return []
    if (left) rest[1] = left - rest[2] - gap
    else rest[1] -= gap
    return [[route, rest]]
  })
}

/** Hours when a whole family of lines has no new trains. The MTA sends each family as one feed, so an hour
 *  of silence nearly always means the recording stopped, not the subway. Runs from 2 AM last about a day. */
function gapsIn(d: string): { lines: string; from: number; to: number }[] {
  const began = (rows: [string, number[]][], lines: string) => rows.filter(([r]) => lines.includes(r[0])).map(([, f]) => f[1] + f[2])
  const day = midnightOf(addDays(d, 1)) - midnightOf(d), end = 26 * 3600
  return ['1234567', 'ACE', 'BDFM', 'NQRW'].flatMap(lines => {
    const starts = [...began(nightBefore(d), lines), ...began(days.get(d)!, lines), ...began(days.get(addDays(d, 1))!, lines).map(t => t + day), 0, end]
      .filter(t => t >= 0 && t <= end).sort((a, b) => a - b)
    return starts.slice(1).flatMap((to, i) => (to - starts[i] >= 3600 ? [{ lines, from: starts[i], to }] : []))
  })
}

// Some stations close for building work, so a day may not have all 472. Check which ones trains really used.
const playable = [...days.keys()].filter(d => days.has(addDays(d, -1)) && days.has(addDays(d, 1))).slice(-wanted).map(d => {
  const open = new Set<number>()
  for (const [, f] of [...nightBefore(d), ...days.get(d)!, ...days.get(addDays(d, 1))!]) for (let i = 0; i < f.length; i += 3) open.add(credit[f[i]])
  const closed = [...new Set(credit)].filter(c => c && !open.has(c)).map(c => parents[credit.indexOf(c)].stop_name)
  return { date: d, midnight: midnightOf(d), next: addDays(d, 1), nextMidnight: midnightOf(addDays(d, 1)), closed, gaps: gapsIn(d) }
})
if (!playable.length) throw new Error('No playable days, so nothing was written')

// ---- track between stations ----
const shapes = new Map<string, P[]>()
for (const p of csv(`${mapDir}/shapes.txt`)) {
  if (!shapes.has(p.shape_id)) shapes.set(p.shape_id, [])
  shapes.get(p.shape_id)!.push(toXY(+p.shape_pt_lat, +p.shape_pt_lon))
}
const NEAR = 150
const lines = [...shapes].map(([id, pts]) => {
  const at = new Map<number, number>() // station -> how far through the shape it is (point index + fraction)
  xy.forEach(([x, y], s) => {
    let best = NEAR, pos = -1
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], dx = pts[i + 1][0] - ax, dy = pts[i + 1][1] - ay
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
      const d = Math.hypot(ax + t * dx - x, ay + t * dy - y)
      if (d < best) { best = d; pos = i + t }
    }
    if (pos >= 0) at.set(s, pos)
  })
  return { route: id.split('.')[0], pts, at }
})
const length = (p: P[]) => p.slice(1).reduce((n, q, i) => n + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0)

const pairs = new Map<string, Map<string, number>>()
for (const [route, f] of trips) for (let i = 3; i < f.length; i += 3) {
  const key = [f[i - 3], f[i]].sort((a, b) => a - b).join()
  if (!pairs.has(key)) pairs.set(key, new Map())
  const m = pairs.get(key)!
  m.set(route, (m.get(route) ?? 0) + 1)
}
const tracks: [number, number, string[], number[]][] = []
let straight = 0
for (const [key, used] of pairs) {
  const [a, b] = key.split(',').map(Number)
  let best: P[] | null = null
  for (const own of [true, false]) {
    if (best) break
    for (const l of lines) {
      if (own && !used.has(l.route)) continue
      const pa = l.at.get(a), pb = l.at.get(b)
      if (pa === undefined || pb === undefined || pa === pb) continue
      const [lo, hi] = pa < pb ? [pa, pb] : [pb, pa]
      const cut: P[] = l.pts.slice(Math.ceil(lo), Math.floor(hi) + 1)
      if (pa > pb) cut.reverse()
      const path: P[] = [xy[a], ...cut, xy[b]]
      if (!best || length(path) < length(best)) best = path
    }
  }
  if (!best) straight++
  const path = best ? simplify(best, 12) : [xy[a], xy[b]]
  // Only draw track that is in regular use, so one odd detour doesn't add a line to the map.
  const colours = best ? [...new Set([...used].filter(([, n]) => n >= 5 * days.size).map(([r]) => colour.get(r) ?? '#7C858C'))] : []
  tracks.push([a, b, colours, path.flat()])
}

// ---- write ----
// The challenge leaves out Staten Island, so nothing from there goes into the game. Its trains keep an
// empty place in the lists, because saved runs remember every train by its number.
const inGame = (station: number) => credit[station] > 0
const size = credit.filter(Boolean).length
if (credit.slice(0, size).some(c => !c)) throw new Error('Staten Island is no longer last in the station list')
const strip = (rows: [string, number[]][]) => rows.map(([route, f]) => [route, f.length && inGame(f[0]) ? f : []])
mkdirSync('public/data', { recursive: true })
const save = (name: string, rows: unknown[]) =>
  writeFileSync(`public/data/${name}.json`, `[\n${rows.map(r => JSON.stringify(r)).join(',\n')}\n]\n`)
save('stations', parents.map((s, i) => [s.stop_name, ...xy[i], root(i), credit[i], borough.get(s.stop_id)]).slice(0, size))
save('changes', changes.filter(([a, b]) => inGame(a) && inGame(b)))
save('tracks', tracks.filter(([a, b]) => inGame(a) && inGame(b)))
// Walks were worked out ahead of time by tools/prepare-walks.py. Swap MTA station ids for our row numbers.
const walks = JSON.parse(readFileSync('data/walks.json', 'utf8')) as [string, string, number, number, number[]][]
save('walks', walks.flatMap(([a, b, seconds, both, path]) =>
  index.has(a) && index.has(b) ? [[index.get(a)!, index.get(b)!, seconds, both, path]] : []))
// Phone apps read these files too. Raise `format` here and in src/main.ts if a change would confuse an older app.
save('info', [{ format: 2, total, days: playable, routes: Object.fromEntries([...new Set(trips.map(t => t[0]))].map(r => [r, [letter.get(r) ?? r, colour.get(r) ?? '#7C858C']])) }])
// Replace the old days' files with the new ones.
for (const f of readdirSync('public/data')) if (/^(trips|night)-/.test(f)) rmSync(`public/data/${f}`)
for (const d of new Set(playable.flatMap(p => [p.date, p.next]))) save(`trips-${d}`, strip(days.get(d)!))
for (const { date } of playable) save(`night-${date}`, strip(nightBefore(date)))

for (const p of playable) console.log(p.date, days.get(p.date)!.length, 'trips, closed:', p.closed.join(', ') || 'none', p.gaps.length ? `gaps: ${JSON.stringify(p.gaps)}` : '')
console.log({ tripsRepaired: fixed, tripsSlowed: slowed, officialStations: total, trackPieces: tracks.length, straightGuesses: straight })
