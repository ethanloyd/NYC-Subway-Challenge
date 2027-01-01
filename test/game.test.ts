import { describe, expect, it } from 'vitest'
import { cleanTrip, longestRising, slowJumps } from '../src/clean.ts'
import { slowedFrom } from '../tools/shared.ts'
import { clockText, whereIs } from '../src/replay.ts'

const raw = (...t: number[]) => t.map((arrive, station) => ({ station, arrive, depart: arrive }))

describe('cleanTrip', () => {
  it('leaves a good trip alone', () => {
    expect(cleanTrip(raw(0, 60, 120)).map(s => s.arrive)).toEqual([0, 60, 120])
  })
  it('replaces one time that is far too late', () => {
    expect(cleanTrip(raw(0, 900, 120, 180)).map(s => s.arrive)).toEqual([0, 60, 120, 180])
  })
  it('replaces one time that is far too early', () => {
    expect(cleanTrip(raw(100, 200, 5, 400)).map(s => s.arrive)).toEqual([100, 200, 300, 400])
  })
  it('uses the departure when the arrival is missing, and drops empty stops', () => {
    const out = cleanTrip([
      { station: 0, arrive: null, depart: 10 },
      { station: 1, arrive: null, depart: null },
      { station: 2, arrive: 50, depart: null },
    ])
    expect(out).toEqual([{ station: 0, arrive: 10, depart: 10 }, { station: 2, arrive: 50, depart: 50 }])
  })
  it('never departs after the next arrival', () => {
    const out = cleanTrip([{ station: 0, arrive: 0, depart: 99 }, { station: 1, arrive: 60, depart: 70 }])
    expect(out[0].depart).toBe(60)
  })
  it('finds the longest rising run', () => expect(longestRising([1, 9, 2, 3])).toEqual([0, 2, 3]))
})

describe('whereIs', () => {
  const stops = [{ station: 7, arrive: 0, depart: 20 }, { station: 8, arrive: 80, depart: 100 }]
  it('is nowhere before and after the trip', () => {
    expect(whereIs(stops, -1)).toBeNull()
    expect(whereIs(stops, 101)).toBeNull()
  })
  it('waits at the station', () => expect(whereIs(stops, 10)).toEqual({ kind: 'station', at: 7 }))
  it('is halfway at half time', () => {
    expect(whereIs(stops, 50)).toEqual({ kind: 'moving', from: 7, to: 8, along: 0.5 })
  })
})

it('shows clock times', () => {
  expect(clockText(0)).toBe('12:00 AM')
  expect(clockText(17 * 3600 + 41 * 60)).toBe('5:41 PM')
  expect(clockText(25 * 3600)).toBe('1:00 AM')
})

describe('trains that leave their first station early', () => {
  it('keeps the first stop, using when the train was last seen there', () => {
    // From December 28, 2026: a 7 at Flushing, planned to leave at 1:17:00 but gone by 1:16:27.
    const stops = cleanTrip([
      { station: 0, arrive: null, depart: 4620, seen: 4587 },
      { station: 1, arrive: 4605, depart: 4625, seen: 4773 },
      { station: 2, arrive: 4868, depart: 4888, seen: 4884 },
      { station: 3, arrive: 4960, depart: 4980, seen: 4983 },
    ])
    expect(stops.map(s => s.station)).toEqual([0, 1, 2, 3])
    expect(stops[0].depart).toBe(4587)
    expect(stops[1].arrive).toBe(4753)
  })
})

describe('impossible jumps', () => {
  const stops = (...t: [number, number][]) => t.map(([arrive, depart], station) => ({ station, arrive, depart }))
  it('leaves a believable trip alone', () => {
    const trip = stops([0, 20], [90, 110], [180, 200])
    expect(slowJumps(trip, [40, 40])).toEqual(trip)
  })
  it('spreads out stops recorded almost at once, and keeps them all', () => {
    const out = slowJumps(stops([0, 0], [100, 100], [500, 500], [501, 501], [502, 502], [600, 600]), [40, 40, 40, 40, 40])
    expect(out.map(s => s.station)).toEqual([0, 1, 2, 3, 4, 5])
    out.slice(1).forEach((s, i) => expect(s.arrive - out[i].depart).toBeGreaterThanOrEqual(40))
    expect([out[0].arrive, out[1].arrive, out[5].arrive]).toEqual([0, 100, 600])
  })
  it('fixes a jump at either end', () => {
    expect(slowJumps(stops([99, 99], [100, 100], [200, 200]), [40, 40]).map(s => s.arrive)).toEqual([60, 100, 200])
    expect(slowJumps(stops([0, 0], [100, 100], [200, 200], [201, 201]), [40, 40, 40]).map(s => s.arrive).slice(0, 2)).toEqual([0, 100])
  })
  it('makes a train that lingers leave in time for its next stop', () => {
    expect(slowJumps(stops([0, 98], [100, 100]), [40])[0]).toEqual({ station: 0, arrive: 0, depart: 60 })
  })
})

describe('the first day without jumps', () => {
  const days = [{ next: '2026-12-29' }, { next: '2026-12-30' }]
  it('is the day after the last one published', () => expect(slowedFrom({ days })).toBe('2026-12-31'))
  it('stays put once the website has it', () => expect(slowedFrom({ slowedFrom: '2026-12-31', days: [{ next: '2027-01-09' }] })).toBe('2026-12-31'))
  it('is never after January 4', () => expect(slowedFrom({ days: [{ next: '2027-01-09' }] })).toBe('2027-01-04'))
})
