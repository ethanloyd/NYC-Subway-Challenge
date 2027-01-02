// The parts of the data preparation that every city shares.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { simplify, type P } from './geo.ts'
import type { Stop } from '../src/clean.ts'

/** One train: its route, then [station, seconds since the last departure, seconds waiting] for each stop.
 *  Small numbers make a small file. */
export type Trip = [route: string, flat: number[]]

export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400e3).toISOString().slice(0, 10)
/** Download a file. A header can hold a key, so it goes in by standard input, where other programs can't see it. */
export const get = (url: string, file: string, header?: string) => execFileSync('curl', ['-fsSL', '--retry', '3', ...(header ? ['-H', '@-'] : []), '-o', file, url], { input: header ?? '', stdio: ['pipe', 'ignore', 'ignore'] })

/** The Unix time of midnight at the start of a date. */
export const midnightOf = (d: string, zone: string) => [-1, 0, 4, 5, 6].map(h => Date.parse(`${d}T00:00:00Z`) + h * 3600_000).find(t =>
  new Date(t).toLocaleTimeString('en-GB', { timeZone: zone }) === '00:00:00')! / 1000

export function csv(path: string): Record<string, string>[] {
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

export function flatten(stops: Stop[]): number[] {
  let last = 0
  return stops.flatMap(s => { const f = [s.station, s.arrive - last, s.depart - s.arrive]; last = s.depart; return f })
}

/** Trains from the day before that were still running after midnight, timed from this day's midnight.
 *  `gap` is how long the day before was, in seconds. */
export function nightBefore(before: Trip[], gap: number): Trip[] {
  return before.flatMap(([route, flat]): Trip[] => {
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


const NEAR = 150
const length = (p: P[]) => p.slice(1).reduce((n, q, i) => n + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0)
export type Track = [from: number, to: number, colours: string[], path: number[]]

/** The track between every two stations that trains run between, cut out of the official route shapes. */
export function buildTracks(shapes: { route: string; pts: P[] }[], xy: P[], trips: Trip[], days: number, colour: Map<string, string>) {
  const lines = shapes.map(({ route, pts }) => {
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
    return { route, pts, at }
  })

  const pairs = new Map<string, Map<string, number>>()
  for (const [route, f] of trips) for (let i = 3; i < f.length; i += 3) {
    const key = [f[i - 3], f[i]].sort((a, b) => a - b).join()
    if (!pairs.has(key)) pairs.set(key, new Map())
    const m = pairs.get(key)!
    m.set(route, (m.get(route) ?? 0) + 1)
  }
  const tracks: Track[] = []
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
    const colours = best ? [...new Set([...used].filter(([, n]) => n >= 5 * days).map(([r]) => colour.get(r) ?? '#7C858C'))] : []
    tracks.push([a, b, colours, path.flat()])
  }
  return { tracks, straight }
}

/** The first day to clear of impossible jumps, given the info file now on the website: the day after the last one
 *  published, so nobody's saved run changes. The website then remembers it. January 4 is the latest it can be,
 *  because days from then on were always published without jumps. */
export function slowedFrom(live: { slowedFrom?: string; days: { next: string }[] }): string {
  const day = live.slowedFrom ?? addDays(live.days.map(d => d.next).sort().at(-1)!, 1)
  return day < '2027-01-04' ? day : '2027-01-04'
}
