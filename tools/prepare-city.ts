// Prepares a city outside New York: downloads the latest recorded days and shrinks them into files the game can load.
// Usage: npm run data:boston       the last 7 playable days
//        npm run data:chicago -- 3 the last 3
//        npm run data:dc           the days our own recorder saved on GitHub. Without any, it makes a test week that runs
//                                  to the timetable. Needs a free WMATA key in the WMATA_KEY environment variable.
//                                  Never write the key in a file here.
//        npm run data:london       the days our own recorder saved on GitHub. Its map is kept in data/london/gtfs.
// New York has its own script, prepare-days.ts, because its recordings come in a different shape.
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { gunzipSync } from 'node:zlib'
import { parquetReadObjects } from 'hyparquet'
import { compressors } from 'hyparquet-compressors'
import { cleanTrip, type RawStop, type Stop } from '../src/clean.ts'
import { addEnds, fillTrip, splitTrip, type Plan, type Seen } from '../src/timetable.ts'
import { mapAround, type P } from './geo.ts'
import { buildDay, download, recordings } from './london-days.ts'
import { missing, serviceDay, type Recording } from './recorded.ts'
import { addDays, buildTracks, csv, flatten, get, midnightOf as midnightAt, nightBefore, type Trip } from './shared.ts'

interface City { zone: string; centre: [number, number]; map: string; fewest: number; routes: Record<string, [string, string]> }
const cities = JSON.parse(readFileSync('tools/cities.json', 'utf8')) as Record<string, City>
const name = process.argv[2], city = cities[name]
if (!city) throw new Error(`Pick a city: ${Object.keys(cities).join(' or ')}`)
const wanted = Number(process.argv[3] ?? 7)
if (!(wanted >= 1 && wanted <= 30)) throw new Error('Ask for 1 to 30 days')

const cache = `.cache/${name}`, out = `public/data/${name}`, LIVE = `https://ethanloyd.github.io/NYC-Subway-Challenge/data/${name}`
const midnightOf = (d: string) => midnightAt(d, city.zone)
const toXY = mapAround(...city.centre)
mkdirSync(cache, { recursive: true })

/** Download a file unless we have it. `days` is how long a copy stays fresh. Returns false if it isn't there. */
function fetch(url: string, file: string, days = Infinity): boolean {
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < days * 86400e3) return true
  const key = process.env.WMATA_KEY
  try { get(url, `${file}.partial`, key && new URL(url).host === 'api.wmata.com' ? `api_key: ${key}` : undefined) } catch { return false }
  renameSync(`${file}.partial`, file) // only a complete file gets the real name
  return true
}

async function prepare() {
  // ---- the official map ----
  if (!city.map.startsWith('http')) { // a map we made ourselves
    rmSync(`${cache}/map.zip`, { force: true })
    execFileSync('zip', ['-qj', `${cache}/map.zip`, ...readdirSync(city.map).map(f => `${city.map}/${f}`)])
  } else if (!fetch(city.map, `${cache}/map.zip`, 1)) throw new Error('The station map did not download')
  // Washington has no calendar or transfers file, so unpack whichever of these are there.
  const inside = execFileSync('unzip', ['-Z1', `${cache}/map.zip`], { encoding: 'utf8' }).split('\n')
  const wantedFiles = ['stops.txt', 'routes.txt', 'shapes.txt', 'transfers.txt', 'trips.txt', 'calendar.txt', 'calendar_dates.txt'].filter(f => inside.includes(f))
  execFileSync('unzip', ['-qo', `${cache}/map.zip`, ...wantedFiles, '-d', cache])
  const optional = (f: string) => (wantedFiles.includes(f) ? csv(`${cache}/${f}`) : [])
  const stops = csv(`${cache}/stops.txt`), parentOf = new Map(stops.map(s => [s.stop_id, s.parent_station]))
  const planned = new Map(csv(`${cache}/trips.txt`).filter(t => city.routes[t.route_id]).map(t => [t.trip_id, t]))
  const colour = new Map(csv(`${cache}/routes.txt`).filter(r => city.routes[r.route_id]).map(r => [r.route_id, `#${r.route_color}`]))

  // The timetable says which platforms trains use. It has millions of lines, mostly buses, so read it as a stream.
  const timetable = new Map<string, { order: number; time: number; stop: string }[]>()
  const unzip = spawn('unzip', ['-p', `${cache}/map.zip`, 'stop_times.txt'])
  let head: string[] | null = null
  for await (const line of createInterface({ input: unzip.stdout })) {
    const cells = line.split(',')
    if (!head) { head = cells.map(c => c.replace(/^\uFEFF|"/g, '')); continue }
    const trip = cells[head.indexOf('trip_id')].replaceAll('"', '')
    if (!planned.has(trip)) continue
    const [h, m, s] = cells[head.indexOf('arrival_time')].replaceAll('"', '').split(':').map(Number)
    if (!timetable.has(trip)) timetable.set(trip, [])
    timetable.get(trip)!.push({ order: +cells[head.indexOf('stop_sequence')], time: h * 3600 + m * 60 + s, stop: cells[head.indexOf('stop_id')].replaceAll('"', '') })
  }
  for (const list of timetable.values()) list.sort((a, b) => a.order - b.order)

  // ---- stations ----
  const used = new Set([...timetable.values()].flatMap(list => list.map(s => parentOf.get(s.stop)!)))
  // Boston's trams swap to stops with other names during building work, so count every station with rail platforms.
  for (const s of stops) if (s.parent_station && (s.vehicle_type === '0' || s.vehicle_type === '1')) used.add(s.parent_station)
  let parents = stops.filter(s => used.has(s.stop_id)).sort((a, b) => (a.stop_id < b.stop_id ? -1 : 1))
  let index = new Map(parents.map((s, i) => [s.stop_id, i]))
  if (parents.length < 90) throw new Error(`Only ${parents.length} stations, so the map must have changed`)

  // ---- timetable trips, for filling gaps ----
  const patterns = new Map<string, Map<string, { plan: Plan; trips: number }>>()
  for (const [id, list] of timetable) {
    const route = planned.get(id)!.route_id, stations = list.map(s => index.get(parentOf.get(s.stop)!)!), key = String(stations)
    if (!patterns.has(route)) patterns.set(route, new Map())
    const same = patterns.get(route)!
    if (same.has(key)) same.get(key)!.trips++
    else same.set(key, { plan: { stations, times: list.map(s => s.time - list[0].time) }, trips: 1 })
  }
  // Leave out rare trips, such as the first train of the day starting partway along the line.
  const plans = new Map([...patterns].map(([route, found]) => {
    const all = [...found.values()], total = all.reduce((n, p) => n + p.trips, 0)
    return [route, all.filter(p => p.trips >= total * 0.03).map(p => p.plan)]
  }))
  /** Trains that run to the timetable: Chicago's Yellow Line, which its recordings leave out, and Washington's test week. */
  function timetabled(d: string, route: string): Trip[] {
    const day = d.replaceAll('-', ''), weekday = new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }).toLowerCase()
    const running = new Set(optional('calendar.txt').filter(c => c[weekday] === '1' && c.start_date <= day && c.end_date >= day).map(c => c.service_id))
    for (const c of csv(`${cache}/calendar_dates.txt`)) if (c.date === day) c.exception_type === '1' ? running.add(c.service_id) : running.delete(c.service_id)
    return [...timetable].filter(([id]) => planned.get(id)!.route_id === route && running.has(planned.get(id)!.service_id))
      .map(([, list]): Trip => [route, flatten(cleanTrip(list.map(s => ({ station: index.get(parentOf.get(s.stop)!)!, arrive: s.time, depart: s.time + DWELL }))))])
  }

  // ---- recorded trips ----
  const DWELL = 20 // Chicago's recordings only have arrivals, so allow a usual stop
  type Row = Record<string, string | number | bigint | Date | null>
  async function recordedOn(d: string): Promise<Trip[] | null> {
    if (name === 'london') return londonOn(d)
    if (name === 'dc') return washingtonOn(d)
    const file = `${cache}/${d}.parquet`
    const url = name === 'boston'
      ? `https://performancedata.mbta.com/lamp/subway-on-time-performance-v1/${d}-subway-on-time-performance-v1.parquet`
      : `https://data.chicago-lamp.com/rail/events/${d}.parquet`
    // The newest few days can still be corrected, so don't keep a copy for long.
    if (!fetch(url, file, Date.now() - Date.parse(d) < 5 * 86400e3 ? 0.2 : Infinity)) return null
    const bytes = readFileSync(file)
    const rows = await parquetReadObjects({ file: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer, compressors }) as Row[]
    const midnight = midnightOf(d), byTrip = new Map<string, Row[]>()
    for (const r of rows) {
      const key = name === 'boston' ? `${r.trip_id} ${r.vehicle_id} ${r.route_id}` : String(r.trip_key)
      if (!city.routes[String(r.route_id)] || !index.has(String(r.parent_station))) continue
      if (!byTrip.has(key)) byTrip.set(key, [])
      byTrip.get(key)!.push(r)
    }
    const trips: Trip[] = []
    for (const list of byTrip.values()) {
      list.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence))
      const route = String(list[0].route_id), raw = name === 'boston' ? addEnds(boston(list, midnight), plans.get(route) ?? []) : chicago(list, route, midnight)
      for (const part of splitTrip(cleanTrip(raw))) trips.push([route, flatten(part)])
    }
    return inOrder(trips)
  }
  // London's first and last stops are in the recording, and its map has no real times, so nothing is filled in.
  const london = name === 'london' ? londonRecordings() : null, holes = new Map<string, [number, number][]>()
  function londonRecordings() {
    // Without GitHub access, use whatever is already in the cache.
    try { download(`${cache}/days`) } catch (err) { if (process.env.CI) throw err; console.warn('Could not reach GitHub, so using the days already here') }
    return recordings(`${cache}/days`)
  }
  function londonOn(d: string): Trip[] | null {
    const next = [...timetable].flatMap(([id, list]) => list.slice(1).map((s, i): [string, string, string] =>
      [planned.get(id)!.route_id, parentOf.get(list[i].stop)!, parentOf.get(s.stop)!]))
    const day = buildDay(london!.get(d) ?? [], midnightOf(d), next, index)
    if (day) holes.set(d, day.holes)
    return day && inOrder(day.trips.map(([line, stops]): Trip => [line, flatten(stops)]))
  }
  const washington = name === 'dc' ? washingtonRecordings() : []
  function washingtonRecordings() {
    const folder = `${cache}/days`
    try { download(folder, 'dc') } catch (err) { if (process.env.CI) throw err; console.warn('Could not reach GitHub, so using the days already here') }
    return readdirSync(folder).filter(f => f.endsWith('.json.gz')).sort().map(f => JSON.parse(gunzipSync(readFileSync(`${folder}/${f}`)).toString()) as Recording)
  }
  function washingtonOn(d: string): Trip[] | null {
    const midnight = midnightOf(d), lost = missing(washington, midnight + 5 * 3600, midnight + 24 * 3600)
    if (lost > 30 * 60) {
      if (lost < 19 * 3600) console.warn(`${d} is missing ${Math.round(lost / 60)} minutes`)
      return null
    }
    holes.set(d, washington.flatMap(r => r.holes).map(([a, b]): [number, number] => [a - midnight, b - midnight]))
    const trips: Trip[] = []
    for (const { line, stops } of washington.flatMap(r => r.trips)) {
      if (serviceDay(stops[0][1]!, city.zone) !== d) continue
      const raw = stops.flatMap(([platform, arrive, depart]): RawStop[] => {
        const station = index.get(parentOf.get(platform) ?? '')
        return station === undefined ? [] : [{ station, arrive: arrive && arrive - midnight, depart: depart && depart - midnight }]
      })
      if (raw.length < 2) continue
      // A train can wait at the end of the line for a long time. Only show the last five minutes.
      if (raw[0].arrive !== null && raw[0].depart !== null) raw[0].arrive = Math.max(raw[0].arrive, raw[0].depart - 300)
      for (const part of splitTrip(cleanTrip(addEnds(raw, plans.get(line) ?? [])))) trips.push([line, flatten(part)])
    }
    return inOrder(trips)
  }
  /** Trains keep their place in the list from one build to the next, because saved runs remember them by number. */
  function inOrder(trips: Trip[]): Trip[] {
    return trips.sort((a, b) => a[1][1] + a[1][2] - b[1][1] - b[1][2] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1][0] - b[1][0]))
  }
  /** Boston says when a train stopped, and when it set off towards the next station. */
  function boston(list: Row[], midnight: number): RawStop[] {
    const time = (v: Row[string]) => (v === null || v === undefined ? null : Number(v) - midnight)
    const raw = list.map((r, i): RawStop => {
      const arrive = time(r.stop_timestamp), left = i + 1 < list.length ? time(list[i + 1].move_timestamp) : null
      return { station: index.get(String(r.parent_station))!, arrive, depart: left !== null && arrive !== null ? Math.max(left, arrive) : left }
    })
    // A train can wait at the end of the line for a long time. Only show the last five minutes.
    const first = raw.find(s => s.depart !== null)
    if (first && first === raw[0] && first.arrive !== null && first.depart !== null) first.arrive = Math.max(first.arrive, first.depart - 300)
    // Two platforms at one station are one stop, and a stop with no times at all is no use at the end of a trip.
    const timed = (s: RawStop) => s.arrive !== null || s.depart !== null
    return raw.slice(raw.findIndex(timed), raw.findLastIndex(timed) + 1).filter((s, i, all) => i === 0 || s.station !== all[i - 1].station)
  }
  function chicago(list: Row[], route: string, midnight: number): RawStop[] {
    const seen = list.map((r): Seen => ({ station: index.get(String(r.parent_station))!, time: r.arrival_dt === null ? null : Math.round((r.arrival_dt as Date).getTime() / 1000) - midnight }))
    return fillTrip(seen, plans.get(route)!).map(s => ({ station: s.station, arrive: s.time, depart: s.time + DWELL }))
  }

  // The website must only ever get real trains, so there's no test week there.
  const timetableOnly = name === 'dc' && !washington.length && !process.env.CI
  if (timetableOnly) console.warn('No recordings, so this is a test week that runs to the timetable')
  // Washington's timetable starts about now, so its test days are the coming ones.
  const newest = addDays(new Date().toLocaleDateString('en-CA', { timeZone: city.zone }), timetableOnly ? wanted + 1 : -1)
  const days = new Map<string, Trip[]>()
  // One extra day at each end, and a few spare in case the newest isn't posted yet.
  for (let back = 0; days.size < wanted + 2 && back < wanted + 6; back++) {
    const d = addDays(newest, -back), trips = timetableOnly ? inOrder(Object.keys(city.routes).flatMap(r => timetabled(d, r))) : await recordedOn(d)
    if (!trips) console.warn(`No recording for ${d}`)
    else if (trips.length < city.fewest) console.warn(`Skipping ${d}: only ${trips.length} trips`)
    else days.set(d, name === 'chicago' ? [...trips, ...timetabled(d, 'Y')] : trips)
  }
  if (!days.size) throw new Error('No recordings, so nothing was written')

  // Some stations are shut for years, or for good. Leave out any that trains never really use, along with the odd
  // stray stop recorded there, and give the rest new row numbers.
  // London keeps them all, because its record is for all 272. Kensington (Olympia) hardly has trains on weekdays.
  const least = name === 'london' ? 0 : 20
  const uses = parents.map(() => 0)
  for (const trips of days.values()) for (const [, f] of trips) for (let i = 0; i < f.length; i += 3) uses[f[i]]++
  const shut = parents.filter((_, i) => uses[i] < least).map(s => s.stop_name), old = parents
  parents = parents.filter((_, i) => uses[i] >= least)
  index = new Map(parents.map((s, i) => [s.stop_id, i]))
  for (const [d, trips] of days) {
    days.set(d, trips.flatMap(([route, f]): Trip[] => {
      const kept: Stop[] = []
      let last = 0
      for (let i = 0; i < f.length; i += 3) {
        const arrive = last + f[i + 1], station = index.get(old[f[i]].stop_id)
        last = arrive + f[i + 2]
        if (station !== undefined) kept.push({ station, arrive, depart: last })
      }
      return kept.length > 1 ? [[route, flatten(kept)]] : []
    }))
  }
  const xy = parents.map(s => toXY(+s.stop_lat, +s.stop_lon)), all = [...days.values()].flat()

  // Stations joined by a free transfer count as one place to stand.
  const group = parents.map((_, i) => i)
  const root = (i: number): number => (group[i] === i ? i : root(group[i]))
  const rail = new Set(stops.filter(s => s.vehicle_type === '0' || s.vehicle_type === '1').map(s => s.stop_id))
  const allowed = new Map<string, number[]>()
  for (const t of optional('transfers.txt')) {
    const a = index.get(parentOf.get(t.from_stop_id) ?? ''), b = index.get(parentOf.get(t.to_stop_id) ?? '')
    if (a === undefined || b === undefined || t.from_trip_id || t.transfer_type === '3') continue
    group[root(a)] = root(b)
    if (!t.min_transfer_time || !rail.has(t.from_stop_id) || !rail.has(t.to_stop_id)) continue
    const key = `${a},${b}`
    if (!allowed.has(key)) allowed.set(key, [])
    allowed.get(key)!.push(+t.min_transfer_time)
  }
  // Boston gives a time for every pair of platforms. Take the middle one. Chicago gives none, so it gets the game's usual 3 minutes.
  const changes = [...allowed].map(([key, times]) => [...key.split(',').map(Number), times.sort((a, b) => a - b)[times.length >> 1]])

  const nightOf = (d: string) => nightBefore(days.get(addDays(d, -1))!, midnightOf(d) - midnightOf(addDays(d, -1)))

  /** Times when our own recorder wasn't running, if it was for longer than most waits for a train. */
  const holesIn = (d: string) => (holes.get(d) ?? []).filter(([from, to]) => to - from >= 600 && to > 5 * 3600 && from < 86400)
    .map(([from, to]) => ({ lines: 'all', line: 'recorded', from, to }))

  /** Daytime spells of two hours or more when a line had no trains setting off. */
  const gapsIn = (d: string) => Object.keys(city.routes).flatMap(route => {
    const starts = [6 * 3600, ...days.get(d)!.filter(t => t[0] === route).map(([, f]) => f[1] + f[2]), 22 * 3600]
      .filter(t => t >= 6 * 3600 && t <= 22 * 3600).sort((a, b) => a - b)
    return starts.slice(1).flatMap((to, i) => (to - starts[i] >= 7200 ? [{ lines: city.routes[route][0], line: city.routes[route][1], from: starts[i], to }] : []))
  })
  const playable = [...days.keys()].sort().filter(d => days.has(addDays(d, -1)) && days.has(addDays(d, 1))).slice(-wanted).map(d => {
    const open = new Set([...nightOf(d), ...days.get(d)!, ...days.get(addDays(d, 1))!].flatMap(([, f]) => f.filter((_, i) => i % 3 === 0)))
    const closed = parents.filter((_, i) => !open.has(i)).map(s => s.stop_name)
    return { date: d, midnight: midnightOf(d), next: addDays(d, 1), nextMidnight: midnightOf(addDays(d, 1)), closed, gaps: [...holesIn(d), ...gapsIn(d)] }
  })
  if (!playable.length) throw new Error('No playable days, so nothing was written')

  // ---- track, and which lines stop where ----
  const shapeRoute = new Map([...planned.values()].map(t => [t.shape_id, t.route_id])), shapes = new Map<string, [number, P][]>()
  for (const p of csv(`${cache}/shapes.txt`)) {
    if (!shapeRoute.has(p.shape_id)) continue
    if (!shapes.has(p.shape_id)) shapes.set(p.shape_id, [])
    shapes.get(p.shape_id)!.push([+p.shape_pt_sequence, toXY(+p.shape_pt_lat, +p.shape_pt_lon)])
  }
  const lines = [...shapes].map(([id, pts]) => ({ route: shapeRoute.get(id)!, pts: pts.sort((a, b) => a[0] - b[0]).map(p => p[1]) }))
  const { tracks, straight } = buildTracks(lines, xy, all, days.size, colour)
  const calls = parents.map(() => new Map<string, number>())
  for (const [route, f] of all) for (let i = 0; i < f.length; i += 3) calls[f[i]].set(route, (calls[f[i]].get(route) ?? 0) + 1)

  // ---- write ----
  mkdirSync(out, { recursive: true })
  for (const f of ['land', 'walks']) if (!existsSync(`data/${name}/${f}.json`)) console.warn(`data/${name}/${f}.json is missing`)
  rmSync(out, { recursive: true })
  mkdirSync(out)
  const save = (file: string, rows: unknown[]) => writeFileSync(`${out}/${file}.json`, `[\n${rows.map(r => JSON.stringify(r)).join(',\n')}\n]\n`)
  // Chicago tells stations apart by adding the line, as in "Western (Brown)". The signs just say "Western".
  const plain = (s: string) => s.replace(/ \((?!Subway).*\)$/, '')
  save('stations', parents.map((s, i) => [plain(s.stop_name), ...xy[i], root(i), i + 1, [...calls[i]].filter(([, n]) => n >= 5 * days.size).map(([r]) => r)]))
  save('changes', changes)
  save('tracks', tracks)
  if (existsSync(`data/${name}/land.json`)) copyFileSync(`data/${name}/land.json`, `${out}/land.json`)
  if (existsSync(`data/${name}/walks.json`)) {
    const walks = JSON.parse(readFileSync(`data/${name}/walks.json`, 'utf8')) as [string, string, number, number, number[]][]
    save('walks', walks.flatMap(([a, b, seconds, both, path]) => (index.has(a) && index.has(b) ? [[index.get(a)!, index.get(b)!, seconds, both, path]] : [])))
  }
  writeFileSync(`${cache}/ids.json`, JSON.stringify(parents.map(s => s.stop_id))) // for prepare-walks.py
  save('info', [{ format: 2, total: parents.length, days: playable, routes: Object.fromEntries(Object.entries(city.routes).map(([r, [short, long]]) => [r, [short, colour.get(r), long]])) }])
  for (const d of new Set(playable.flatMap(p => [p.date, p.next]))) save(`trips-${d}`, days.get(d)!)
  for (const { date } of playable) save(`night-${date}`, nightOf(date))
  for (const p of playable) console.log(p.date, days.get(p.date)!.length, 'trips, closed:', p.closed.join(', ') || 'none', p.gaps.length ? JSON.stringify(p.gaps) : '')
  console.log({ stations: parents.length, leftOut: shut, trackPieces: tracks.length, straightGuesses: straight })
}

/** If today's update fails, keep playing with the files that are already on the website. */
function keepLast() {
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const copy = (file: string) => get(`${LIVE}/${file}.json`, `${out}/${file}.json`)
  copy('info')
  const [info] = JSON.parse(readFileSync(`${out}/info.json`, 'utf8')) as [{ days: { date: string; next: string }[] }]
  for (const f of ['stations', 'changes', 'tracks', 'land', 'walks', ...info.days.map(d => `night-${d.date}`), ...new Set(info.days.flatMap(d => [`trips-${d.date}`, `trips-${d.next}`]))]) copy(f)
}

try { await prepare() } catch (err) {
  console.error(err)
  if (!process.env.CI) process.exit(1)
  try {
    keepLast()
    console.warn(`::warning::${name} could not be updated, so it keeps the days it had`)
  } catch {
    rmSync(out, { recursive: true, force: true })
    console.warn(`::warning::${name} could not be updated, and has no earlier days to keep, so it is left out today`)
  }
}
// The game offers the cities listed here.
const listed = Object.keys(cities).filter(c => existsSync(`public/data/${c}/info.json`))
writeFileSync('public/data/cities.json', `${JSON.stringify(listed)}\n`)
