// Days we recorded ourselves, as rebuilt by tools/rebuild_dc.py.

/** Each stop is [platform, arrived, left] in Unix seconds, or null if the train wasn't seen there. */
export interface Recording {
  from: number
  to: number
  holes: [number, number][]
  trips: { line: string; train: string; stops: [string, number | null, number | null][] }[]
}

/** The day a train belongs to. One that sets off at 1 AM is still part of the night before. */
export const serviceDay = (t: number, zone: string) => new Date((t - 4 * 3600) * 1000).toLocaleDateString('en-CA', { timeZone: zone })

/** How many seconds between two times nobody was recording. */
export function missing(recordings: Recording[], start: number, end: number): number {
  const spans = recordings.flatMap(r => {
    const cuts = [r.from, ...r.holes.flat(), r.to]
    return cuts.flatMap((from, i) => (i % 2 ? [] : [[from, cuts[i + 1]]]))
  }).sort((a, b) => a[0] - b[0])
  let lost = 0, at = start
  for (const [from, to] of spans) {
    if (from > at) lost += Math.min(from, end) - at
    at = Math.max(at, to)
    if (at >= end) return lost
  }
  return lost + end - at
}
