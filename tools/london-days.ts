// Reads London's recorded days, which the "Record London" job leaves on GitHub, and turns each into trips.
// Washington's recordings are kept the same way, so it uses `download` too.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { cleanTrip, type Stop } from '../src/clean.ts'
import { splitTrip } from '../src/timetable.ts'
import { believable, hopsIn, legs, sharedLine, timed, type Call, type Near } from '../src/london.ts'

interface Recording { from: number; to: number; holes: [number, number][]; stations: Record<string, string>; trips: { line: string; train: string; stops: Call[] }[] }
export interface LondonDay { trips: [line: string, stops: Stop[]][]; holes: [number, number][] }

const SHARED = ['circle', 'district', 'hammersmith-city', 'metropolitan']
const group = (line: string) => (SHARED.includes(line) ? 'sub-surface' : line)
const DWELL = 20 // the recording only has arrivals, so allow a usual stop
const MORNING = 6 * 3600, LATE = 24 * 3600

/** Download the rebuilt days we don't have. Needs GitHub's own `gh` tool, and a GH_TOKEN that may read Actions. */
export function download(folder: string, city = 'london', repo = process.env.GITHUB_REPOSITORY ?? 'ethanloyd/NYC-Subway-Challenge') {
  mkdirSync(folder, { recursive: true })
  const gh = (...args: string[]) => execFileSync('gh', ['api', ...args], { maxBuffer: 1 << 28 })
  const list = JSON.parse(gh(`repos/${repo}/actions/artifacts?name=${city}-trains&per_page=100`).toString()) as { artifacts: { id: number; expired: boolean; workflow_run: { head_branch: string } }[] }
  for (const a of list.artifacts) {
    const file = `${folder}/${a.id}.json.gz`
    // Only trust recordings made by the version of the recorder that is on the main branch.
    if (a.expired || a.workflow_run.head_branch !== 'main' || existsSync(file)) continue
    writeFileSync(`${folder}/part.zip`, gh(`repos/${repo}/actions/artifacts/${a.id}/zip`))
    writeFileSync(`${folder}/part`, execFileSync('unzip', ['-p', `${folder}/part.zip`, `${city}.json.gz`], { maxBuffer: 1 << 28 }))
    renameSync(`${folder}/part`, file)
    rmSync(`${folder}/part.zip`)
  }
}

/** Every recording in the folder, by the London date it started on. */
export function recordings(folder: string): Map<string, Recording[]> {
  const days = new Map<string, Recording[]>()
  for (const f of readdirSync(folder).filter(f => f.endsWith('.json.gz')).sort()) {
    const r = JSON.parse(gunzipSync(readFileSync(`${folder}/${f}`)).toString()) as Recording
    const date = new Date(r.from * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/London' })
    days.set(date, [...(days.get(date) ?? []), r])
  }
  return days
}

/** `next` lists every pair of neighbours on each line. Returns null if the day wasn't recorded from morning to midnight. */
export function buildDay(parts: Recording[], midnight: number, next: [line: string, a: string, b: string][], index: Map<string, number>): LondonDay | null {
  if (!parts.length || Math.min(...parts.map(p => p.from)) > midnight + MORNING || Math.max(...parts.map(p => p.to)) < midnight + LATE) return null
  const near = new Map<string, Near>()
  for (const [line, a, b] of next) {
    const own = near.get(group(line)) ?? new Map<string, Set<string>>()
    near.set(group(line), own)
    for (const [p, q] of [[a, b], [b, a]]) own.set(p, (own.get(p) ?? new Set()).add(q))
  }
  const names = parts[0].stations, trains = new Map<string, Call[]>()
  for (const t of parts.flatMap(p => p.trips)) {
    const key = `${t.line} ${t.train}`
    trains.set(key, [...(trains.get(key) ?? []), ...t.stops.filter(([id]) => index.has(id))])
  }
  const whole = [...trains].flatMap(([key, calls]) => {
    const [line, train] = key.split(' '), hops = hopsIn(near.get(line)!)
    return legs(believable(calls.sort((a, b) => a[1] - b[1]), hops), hops)
      .map(leg => ({ leg, line: line === 'sub-surface' ? sharedLine(train, leg.map(([id]) => names[id])) : line }))
  })
  // The usual time for each hop, from the recording itself. Leave out first hops, which include the wait.
  const took = new Map<string, number[]>()
  for (const { leg } of whole) for (let i = 2; i < leg.length; i++) {
    const key = `${leg[i - 1][0]} ${leg[i][0]}`
    took.set(key, [...(took.get(key) ?? []), leg[i][1] - leg[i - 1][1]])
  }
  const usual = new Map([...took].map(([key, t]) => [key, t.sort((a, b) => a - b)[t.length >> 1]]))
  const hop = (a: string, b: string) => Math.max(30, (usual.get(`${a} ${b}`) ?? usual.get(`${b} ${a}`) ?? 120) - DWELL)
  return {
    trips: whole.flatMap(({ leg, line }) => splitTrip(cleanTrip(timed(leg.map(([id, t]): Call => [id, t - midnight]), id => index.get(id)!, hop, DWELL)))
      .map((stops): [string, Stop[]] => [line, stops])),
    holes: parts.flatMap(p => p.holes).map(([a, b]): [number, number] => [a - midnight, b - midnight]),
  }
}
