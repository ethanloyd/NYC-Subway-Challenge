// The rules of a run. A run is just a list of moves, and replaying the list gives the whole story.
// That makes undo, saving and checking a score easy. No drawing in here.
import type { Stop } from './clean.ts'

export interface World {
  trips: { stops: Stop[] }[]
  /** For each station: which connected group it is in, and its official number (0 = doesn't count). */
  stations: { group: number; credit: number }[]
  /** For each group: every train leaving it, earliest first. */
  departures: Map<number, Departure[]>
  /** Seconds to change trains, keyed "from,to". */
  changes: Map<string, number>
  /** For each station: the stations you can walk to, quickest first. */
  walks: Map<number, Walk[]>
}
export interface Walk { to: number; seconds: number; /** The route along the streets: x, y, x, y... in metres. */ path: number[] }
export interface Departure { trip: number; stop: number; depart: number }
export type Move =
  | { kind: 'start'; station: number; time: number }
  | { kind: 'ride'; trip: number; from: number; to: number } // from and to are positions in the trip's stop list
  | { kind: 'walk'; to: number }

export interface RunState {
  station: number
  time: number
  /** When you first boarded. The challenge clock starts here. */
  boarded: number | null
  visited: Set<number>
  /** The train you just left. You can get back on it without changing. */
  lastTrip: number | null
  /** True if you just walked here. Walking times already include reaching the platform. */
  walked: boolean
}

export const DEFAULT_CHANGE = 180

export function buildDepartures(trips: World['trips'], stations: World['stations']): World['departures'] {
  const out: World['departures'] = new Map()
  trips.forEach((t, trip) => t.stops.forEach((s, stop) => {
    if (stop === t.stops.length - 1) return // everyone gets off at the last stop
    const g = stations[s.station].group
    if (!out.has(g)) out.set(g, [])
    out.get(g)!.push({ trip, stop, depart: s.depart })
  }))
  for (const list of out.values()) list.sort((a, b) => a.depart - b.depart)
  return out
}

/** Seconds the MTA allows for changing between these two stations, or for changing within one. */
export const changeTime = (world: World, from: number, to: number): number =>
  world.changes.get(`${from},${to}`) ?? DEFAULT_CHANGE

/** Can you catch this train from where you are standing? */
export function canBoard(world: World, state: RunState, d: { trip: number; stop: number }): boolean {
  const s = world.trips[d.trip].stops[d.stop]
  if (world.stations[s.station].group !== world.stations[state.station].group) return false
  if (d.trip === state.lastTrip || state.boarded === null) return s.depart >= state.time
  return s.depart >= state.time + timeToPlatform(world, state, s.station)
}

/** Seconds from where you are now to the platform at `station`. */
export function timeToPlatform(world: World, state: RunState, station: number): number {
  return state.walked && station === state.station ? 0 : changeTime(world, state.station, station)
}

export function catchable(world: World, state: RunState, limit: number, wanted: (trip: number) => boolean = () => true): Departure[] {
  const all = world.departures.get(world.stations[state.station].group) ?? []
  const out: Departure[] = []
  for (const d of all) {
    if (d.depart < state.time || !wanted(d.trip) || !canBoard(world, state, d)) continue
    out.push(d)
    if (out.length === limit) break
  }
  return out
}

/** When each of these lines next leaves this group of stations, for the ones that don't within the hour.
 *  Express trains skip some stations by day, and some lines stop running at night. */
export function idleLines(world: World & { trips: { letter: string }[] }, group: number, letters: string[], time: number): Map<string, number | null> {
  const all = world.departures.get(group) ?? [], missing = new Map<string, number | null>(letters.map(l => [l, null]))
  let i = 0, end = all.length
  while (i < end) { const mid = (i + end) >> 1; if (all[mid].depart < time) i = mid + 1; else end = mid }
  const found = new Set<string>()
  for (; i < all.length && found.size < letters.length; i++) {
    const { letter } = world.trips[all[i].trip]
    if (!missing.has(letter) || found.has(letter)) continue
    found.add(letter)
    if (all[i].depart < time + 3600) missing.delete(letter)
    else missing.set(letter, all[i].depart)
  }
  return missing
}

/** Official station numbers this ride would add: every stop the train makes while you are on it. */
export function newStations(world: World, state: RunState, trip: number, from: number, to: number): Set<number> {
  const out = new Set<number>()
  for (const s of world.trips[trip].stops.slice(from, to + 1)) {
    const credit = world.stations[s.station].credit
    if (credit && !state.visited.has(credit)) out.add(credit)
  }
  return out
}

/** Saved rides point at stops by their place in the trip. If a fix to the train data put a missing first stop
 *  back, those places move along, so slide each ride until it starts where the player was standing. */
export function realign(world: World, moves: Move[]): Move[] {
  let at = -1
  return moves.map(m => {
    if (m.kind === 'start') { at = m.station; return m }
    if (m.kind === 'walk') { at = m.to; return m }
    const stops = world.trips[m.trip]?.stops ?? [], here = world.stations[at]?.group
    const slide = [0, 1, 2].find(n => stops[m.to + n] && world.stations[stops[m.from + n].station].group === here) ?? 0
    at = stops[m.to + slide]?.station ?? -1
    return slide ? { ...m, from: m.from + slide, to: m.to + slide } : m
  })
}

/** Play every move in order. Throws if a move breaks the rules. */
export function play(world: World, moves: Move[]): RunState | null {
  let state: RunState | null = null
  for (const m of moves) {
    if (m.kind === 'start') {
      if (state) throw new Error('A run can only start once')
      if (!world.stations[m.station]?.credit) throw new Error('A run must start at a station that counts')
      state = { station: m.station, time: m.time, boarded: null, visited: new Set(), lastTrip: null, walked: false }
      continue
    }
    if (!state) throw new Error('Pick a station to start from first')
    if (m.kind === 'walk') {
      if (state.boarded === null) throw new Error('A run starts with a train ride')
      const from: number = state.station
      const walk = world.walks.get(from)?.find(w => w.to === m.to)
      if (!walk) throw new Error('That is too far to walk')
      // Walking to a station doesn't collect it. A train has to stop there with you on board.
      state = { ...state, station: m.to, time: state.time + walk.seconds, lastTrip: null, walked: true }
      continue
    }
    const stops = world.trips[m.trip]?.stops
    if (!stops || !stops[m.to] || m.from < 0 || m.to <= m.from) throw new Error('That ride does not exist')
    if (!canBoard(world, state, { trip: m.trip, stop: m.from })) throw new Error('You cannot catch that train')
    state = {
      station: stops[m.to].station,
      time: stops[m.to].arrive,
      boarded: state.boarded ?? stops[m.from].depart,
      visited: new Set([...state.visited, ...newStations(world, state, m.trip, m.from, m.to)]),
      lastTrip: m.trip,
      walked: false,
    }
  }
  return state
}

/** As much of a saved run as still follows the rules, from the start. */
export function fitting(world: World, moves: Move[]): Move[] {
  for (let n = moves.length; n > 0; n--) {
    try { play(world, moves.slice(0, n)); return moves.slice(0, n) } catch { /* try one move fewer */ }
  }
  return []
}

/** 4500 -> "1h 15m" */
export function lengthText(seconds: number): string {
  const m = Math.floor(seconds / 60)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/** How a run compares with the record, in seconds: above zero is ahead. Nobody has published how many
 *  stations the record had at each hour, so this assumes it collected them at a steady rate. */
export const lead = (done: number, total: number, elapsed: number, record: number): number =>
  (done / total) * record - elapsed

/** The lead in words, such as "12m behind". A station is worth about 3 minutes, so less than that is even. */
export function leadText(seconds: number): string {
  if (Math.abs(seconds) < 180) return 'Level with'
  return `${lengthText(Math.abs(seconds))} ${seconds > 0 ? 'ahead of' : 'behind'}`
}
