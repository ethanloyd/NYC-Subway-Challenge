import { describe, expect, it } from 'vitest'
import { cleanTrip, longestRising } from '../src/clean.ts'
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
