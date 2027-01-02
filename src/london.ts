// London's recordings follow each train by its number all day, up and down the line. This cuts a train's day
// into trips, and drops stops that the train couldn't have made.

import type { RawStop } from './clean.ts'

/** A station's ID in TfL's data, and when the train got there. */
export type Call = [station: string, time: number]
/** Stations next door to each other, for one line or a group of lines that share tracks. */
export type Near = Map<string, Set<string>>

const QUICKEST = 30 // seconds for the fastest hop between neighbours
const LOOK_BACK = 8 // how many doubtful stops in a row we can step over
export const FAR = 9 // more hops than this apart means we lost the train, or it's a different one

/** How many hops apart two stations are, or FAR + 1 if it's more than that. */
export function hopsIn(near: Near): (a: string, b: string) => number {
  const known = new Map<string, Map<string, number>>()
  return (a, b) => {
    if (!known.has(a)) {
      const from = new Map([[a, 0]])
      for (const [s, n] of from) if (n < FAR) for (const t of near.get(s) ?? []) if (!from.has(t)) from.set(t, n + 1)
      known.set(a, from)
    }
    return known.get(a)!.get(b) ?? FAR + 1
  }
}

/** The longest believable set of stops. Any stop the train had no time to reach is a glitch in the feed. */
export function believable(calls: Call[], hops: (a: string, b: string) => number): Call[] {
  const score: number[] = [], prev: number[] = []
  calls.forEach(([station, time], i) => {
    score[i] = 1
    prev[i] = -1
    for (let j = i - 1; j >= Math.max(0, i - LOOK_BACK); j--) {
      const n = hops(calls[j][0], station), gap = time - calls[j][1]
      // A train we lost for a long time can turn up anywhere.
      if ((n === 0 || gap < n * QUICKEST) && gap < 1200) continue
      const s = score[j] + (n === 1 ? 1 : 0.5) // going next door is the best sign
      if (s > score[i]) { score[i] = s; prev[i] = j }
    }
  })
  const out: Call[] = []
  for (let i = score.indexOf(Math.max(...score)); i >= 0; i = prev[i]) out.push(calls[i])
  return out.reverse()
}

/**
 * Cut a train's day where it turns round. The station where it turns ends one trip and starts the next.
 * Some lines turn on a small loop, as at Heathrow, so look a few stops back. The Circle line passes
 * Edgware Road twice on one trip, but those are nearly 30 stops apart.
 */
export function legs(calls: Call[], hops: (a: string, b: string) => number): Call[][] {
  const out: Call[][] = []
  let leg: Call[] = []
  for (const call of calls) {
    const last = leg.at(-1)
    if (last && hops(last[0], call[0]) > FAR) { out.push(leg); leg = [] }
    const back = leg.slice(-4).findLastIndex(c => c[0] === call[0])
    if (back >= 0) {
      const seen = leg.length - Math.min(4, leg.length) + back, turn = seen + Math.ceil((leg.length - seen) / 2)
      const next = leg.slice(Math.min(turn, leg.length - 1))
      out.push(leg.slice(0, Math.min(turn, leg.length - 1) + 1))
      leg = next
    }
    leg.push(call)
  }
  out.push(leg)
  return out.filter(l => l.length > 1)
}

// Only the Circle line stops at these, of the two lines whose trains are numbered in the 200s.
const CIRCLE = new Set(['Aldgate', 'Tower Hill', 'Monument', 'Cannon Street', 'Mansion House', 'Blackfriars', 'Temple', 'Embankment', 'Westminster',
  'St. James\'s Park', 'Victoria', 'Sloane Square', 'South Kensington', 'Gloucester Road', 'High Street Kensington', 'Notting Hill Gate', 'Bayswater'])

// And only the Hammersmith & City line, of those two, goes to these.
const EAST = new Set(['Aldgate East', 'Whitechapel', 'Stepney Green', 'Mile End', 'Bow Road', 'Bromley-by-Bow', 'West Ham', 'Plaistow', 'Upton Park', 'East Ham', 'Barking'])

/**
 * Four lines share tracks, and the feed mixes up their names. The train's number says which it is: 400s and 700s
 * are Metropolitan, 200s are Circle or Hammersmith & City, and the rest are District.
 */
export function sharedLine(train: string, names: string[]): string {
  if (train[0] === '4' || train[0] === '7') return 'metropolitan'
  if (train[0] !== '2') return 'district'
  if (names.some(n => CIRCLE.has(n))) return 'circle'
  // On a short trip, go by the number: Circle trains are about 200 to 217, and Hammersmith & City about 260 to 277.
  return names.some(n => EAST.has(n)) || Number(train.slice(0, 3)) >= 240 ? 'hammersmith-city' : 'circle'
}

/** Give a trip times to leave. The recording only says when trains arrive. `hop` is the usual time between two stations. */
export function timed(leg: Call[], station: (id: string) => number, hop: (a: string, b: string) => number, dwell: number): RawStop[] {
  return leg.map(([id, time], i) => {
    if (i) return { station: station(id), arrive: time, depart: time + dwell }
    // At the end of the line a train waits, so work back from the next stop. Show at most the last five minutes.
    const depart = Math.max(time, leg[1][1] - hop(id, leg[1][0]))
    return { station: station(id), arrive: Math.max(time, depart - 300), depart }
  })
}
