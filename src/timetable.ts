// Fills holes in a recorded trip from the timetable. Chicago's recordings notice a train only when it moves on
// to the next station, so they miss the first and last stop of nearly every trip.

import type { RawStop, Stop } from './clean.ts'

/** A trip as the timetable plans it: stations in order, and the planned seconds from the start of the trip. */
export interface Plan { stations: number[]; times: number[] }
/** `time` is null when the train was seen heading here, but not when it arrived. */
export interface Seen { station: number; time: number | null }

const FARTHEST = 2 // how many missing stops at each end we're willing to fill in
export const LONGEST = 1500 // seconds: a longer hop means the recording lost the train

/** Where each seen stop comes in the plan, or null if this trip doesn't follow the plan. */
function match(seen: Seen[], plan: Plan): number[] | null {
  const at: number[] = []
  let next = 0
  for (const { station } of seen) {
    const i = plan.stations.indexOf(station, next)
    if (i < 0) return null
    at.push(i)
    next = i + 1
  }
  return at
}

/** The plan that fits this trip with the fewest stops left over between its first and last seen stop. */
function bestPlan(seen: Seen[], plans: Plan[]): { plan: Plan; at: number[] } | null {
  let best: { plan: Plan; at: number[] } | null = null, least = Infinity
  for (const plan of plans) {
    const at = match(seen, plan)
    if (!at) continue
    const skipped = at.at(-1)! - at[0] + 1 - at.length, missing = at[0] + plan.stations.length - 1 - at.at(-1)!
    // A stop skipped in the middle is a worse fit than one missing from an end.
    const cost = skipped * 100 + missing
    if (cost < least) { least = cost; best = { plan, at } }
  }
  return best
}

/**
 * Give every stop a time. Missing times in the middle are spread between the known ones in the same
 * proportion as the timetable, and up to two missing stops are added at each end.
 */
export function fillTrip(seen: Seen[], plans: Plan[]): { station: number; time: number }[] {
  const known = seen.flatMap((s, i) => (s.time === null ? [] : [i]))
  if (known.length < 2) return []
  const found = bestPlan(seen, plans)
  if (!found) {
    // The stops without a time can be glitches, so try again with only what was really seen.
    if (known.length < seen.length) return fillTrip(known.map(i => seen[i]), plans)
    // No plan fits, such as a train sent off its usual route.
    return seen.map(s => ({ station: s.station, time: s.time! }))
  }
  const { plan, at } = found, planned = (i: number) => plan.times[at[i]]
  const out = seen.map((s, i) => {
    if (s.time !== null) return { station: s.station, time: s.time }
    const before = known.findLast(k => k < i), after = known.find(k => k > i)
    if (before === undefined) return { station: s.station, time: seen[after!].time! - (planned(after!) - planned(i)) }
    const from = seen[before].time!
    if (after === undefined) return { station: s.station, time: from + planned(i) - planned(before) }
    const share = (planned(i) - planned(before)) / (planned(after) - planned(before) || 1)
    return { station: s.station, time: Math.round(from + (seen[after].time! - from) * share) }
  })
  const first = at[0], last = at.at(-1)!, end = plan.stations.length - 1
  if (first <= FARTHEST) {
    const start = out[0].time - plan.times[first]
    out.unshift(...plan.stations.slice(0, first).map((station, i) => ({ station, time: start + plan.times[i] })))
  }
  if (end - last <= FARTHEST) {
    const start = out.at(-1)!.time - plan.times[last]
    for (let i = last + 1; i <= end; i++) out.push({ station: plan.stations[i], time: start + plan.times[i] })
  }
  return out
}

/** Add the first and last stops the recording missed, if the timetable shows they're next door. Keeps everything else. */
export function addEnds(stops: RawStop[], plans: Plan[]): RawStop[] {
  const found = stops.length > 2 && bestPlan(stops.map(s => ({ station: s.station, time: null })), plans)
  if (!found) return stops
  const { plan: { stations, times }, at } = found, out = [...stops], first = at[0], last = at.at(-1)!
  const start = stops[0].arrive ?? stops[0].depart, end = stops.at(-1)!.arrive ?? stops.at(-1)!.depart
  if (first === 1 && start !== null) {
    const time = start - times[1] + times[0]
    out.unshift({ station: stations[0], arrive: time, depart: time })
  }
  if (last === stations.length - 2 && end !== null) {
    const time = end + times[last + 1] - times[last]
    out.push({ station: stations[last + 1], arrive: time, depart: time })
  }
  return out
}

/** Cut a trip in two wherever the recording lost the train for a long time. */
export function splitTrip(stops: Stop[]): Stop[][] {
  const out: Stop[][] = [[]]
  stops.forEach((s, i) => {
    if (i && s.arrive - stops[i - 1].depart > LONGEST) out.push([])
    out.at(-1)!.push(s)
  })
  return out.filter(part => part.length > 1)
}
