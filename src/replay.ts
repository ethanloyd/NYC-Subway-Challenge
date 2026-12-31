// Works out where a train is at any moment. No drawing in here, so it is easy to test.
import type { Stop } from './clean.ts'

export type Place =
  | { kind: 'station'; at: number }
  | { kind: 'moving'; from: number; to: number; along: number }

/** Where is this train at `time`? null means it isn't running. */
export function whereIs(stops: Stop[], time: number): Place | null {
  if (!stops.length || time < stops[0].arrive || time > stops[stops.length - 1].depart) return null
  let lo = 0, hi = stops.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (stops[mid].arrive <= time) lo = mid
    else hi = mid - 1
  }
  const here = stops[lo]
  const next = stops[lo + 1]
  if (time <= here.depart || !next) return { kind: 'station', at: here.station }
  const t = (time - here.depart) / (next.arrive - here.depart)
  // Ease in and out, like a train pulling away and braking.
  return { kind: 'moving', from: here.station, to: next.station, along: t * t * (3 - 2 * t) }
}

/** 0 -> "12:00 AM". Times past 24 hours wrap into the next day. */
export function clockText(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const h = Math.floor(m / 60) % 24
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
