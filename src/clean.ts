// Real train recordings contain mistakes. This turns one trip into a believable one.

export interface RawStop { station: number; arrive: number | null; depart: number | null }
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

/**
 * Fill in missing times, and make sure a train never reaches a station before leaving the last one.
 * Times that don't fit are replaced by an even spread between the good times around them.
 */
export function cleanTrip(raw: RawStop[]): Stop[] {
  const known = raw.filter(s => s.arrive !== null || s.depart !== null)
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
