// Real train recordings contain mistakes. This turns one trip into a believable one.

/** `seen` is when the train was last observed on its way to, or at, this stop. */
export interface RawStop { station: number; arrive: number | null; depart: number | null; seen?: number | null }
export interface Stop { station: number; arrive: number; depart: number }

/** Indexes of the longest run of values that never goes down. Everything else is an outlier. */
export function longestRising(values: number[]): number[] {
  const tails: number[] = []
  const prev = new Array<number>(values.length).fill(-1)
  values.forEach((v, i) => {
    let lo = 0, hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (values[tails[mid]] <= v) lo = mid + 1
      else hi = mid
    }
    if (lo > 0) prev[i] = tails[lo - 1]
    tails[lo] = i
  })
  const out: number[] = []
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) out.push(i)
  return out.reverse()
}

const LEG = 30, DWELL = 20 // seconds: the quickest hop between two stations, and a usual stop

/**
 * A train that leaves its first station early keeps the planned time there, which can be later than its
 * arrival at the second. The last stop has the same trouble. Use when the train was really seen instead,
 * or the cleaning below would think the end stop is a mistake and drop it.
 */
function fixEnds(stops: RawStop[]): RawStop[] {
  const out = stops.map(s => ({ ...s }))
  if (out.length < 3) return out
  const [first, second, third] = out, left = first.depart ?? first.arrive!, reached = second.arrive ?? second.depart!
  if (reached < left + LEG && first.seen && second.seen) {
    first.depart = Math.min(left, first.seen)
    if (first.arrive !== null) first.arrive = Math.min(first.arrive, first.depart)
    const limit = third.arrive ?? third.depart!
    second.arrive = Math.max(first.depart, Math.min(limit, Math.max(reached, second.seen - DWELL)))
    second.depart = Math.max(second.arrive, second.depart ?? 0)
  }
  const last = out.at(-1)!, before = out.at(-2)!, end = last.arrive ?? last.depart!, prior = before.arrive ?? before.depart!
  if (end < prior && before.seen) {
    const start = out.at(-3)!
    before.arrive = Math.max(start.arrive ?? start.depart!, Math.min(prior, before.seen - DWELL))
    before.depart = Math.max(before.arrive, Math.min(before.depart ?? end, end))
  }
  return out
}

/**
 * Fill in missing times, and make sure a train never reaches a station before leaving the last one.
 * Times that don't fit are replaced by an even spread between the good times around them.
 */
export function cleanTrip(raw: RawStop[]): Stop[] {
  const known = fixEnds(raw.filter(s => s.arrive !== null || s.depart !== null))
  const arrive = known.map(s => (s.arrive ?? s.depart)!)
  const good = longestRising(arrive)
  const isGood = new Set(good)
  const stops: Stop[] = []
  known.forEach((s, i) => {
    if (isGood.has(i)) {
      stops.push({ station: s.station, arrive: arrive[i], depart: Math.max(arrive[i], s.depart ?? arrive[i]) })
      return
    }
    const before = good.filter(g => g < i).at(-1)
    const after = good.find(g => g > i)
    // No good time on one side means we'd be guessing, so leave the stop out.
    if (before === undefined || after === undefined) return
    const t = arrive[before] + ((arrive[after] - arrive[before]) * (i - before)) / (after - before)
    stops.push({ station: s.station, arrive: Math.round(t), depart: Math.round(t) })
  })
  for (let i = 0; i < stops.length - 1; i++) stops[i].depart = Math.min(stops[i].depart, stops[i + 1].arrive)
  return stops
}

/**
 * Slow down impossible jumps, such as four stops in 3 seconds. `quickest` holds the shortest believable time
 * for each hop. The largest set of arrivals that fits those times is trusted. Any other stop moves to between
 * the trusted ones around it, so a trip that was already believable comes back unchanged. No stop is ever
 * dropped, because saved runs point at stops by their place in the trip.
 */
export function slowJumps(stops: Stop[], quickest: number[]): Stop[] {
  // Take off the time the train needs to get this far. What's left must never go down.
  const need = [0]
  quickest.forEach(q => need.push(need[need.length - 1] + q))
  const spare = stops.map((s, i) => s.arrive - need[i])
  const good = longestRising(spare)
  let next = 0 // place in `good` of the first trusted stop at or after this one
  const out = stops.map((s, i) => {
    while (next < good.length && good[next] < i) next++
    const after = good[next], before = good[next - 1]
    if (after === i) return { ...s }
    const t = before === undefined ? spare[after] : after === undefined ? spare[before]
      : spare[before] + ((spare[after] - spare[before]) * (i - before)) / (after - before)
    const arrive = Math.round(t) + need[i]
    return { station: s.station, arrive, depart: Math.max(arrive, s.depart) }
  })
  for (let i = 0; i < out.length - 1; i++) out[i].depart = Math.max(out[i].arrive, Math.min(out[i].depart, out[i + 1].arrive - quickest[i]))
  const end = out.at(-1)
  if (end && !good.includes(out.length - 1)) end.depart = end.arrive
  return out
}
