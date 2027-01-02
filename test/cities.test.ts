import { describe, expect, it } from 'vitest'
import { includes } from '../src/challenges.ts'
import { CITIES } from '../src/cities.ts'
import { placeOf } from '../src/records.ts'
import { addEnds, fillTrip, LONGEST, splitTrip, type Plan } from '../src/timetable.ts'
import { missing, serviceDay, type Recording } from '../tools/recorded.ts'

// A line of five stations, 100 seconds apart, and a train that goes out, round a loop and back.
const line: Plan = { stations: [0, 1, 2, 3, 4], times: [0, 100, 200, 300, 400] }
const loop: Plan = { stations: [10, 11, 12, 13, 11, 10], times: [0, 60, 120, 180, 240, 300] }
const seen = (...s: [number, number | null][]) => s.map(([station, time]) => ({ station, time }))

describe('filling a trip from the timetable', () => {
  it('adds the first and last stops', () => {
    expect(fillTrip(seen([1, 1000], [2, 1100], [3, 1200]), [line]).map(s => [s.station, s.time]))
      .toEqual([[0, 900], [1, 1000], [2, 1100], [3, 1200], [4, 1300]])
  })
  it('works out the time at the last stop when the train was only seen heading there', () => {
    expect(fillTrip(seen([2, 1000], [3, 1150], [4, null]), [line]).at(-1)).toEqual({ station: 4, time: 1250 })
  })
  it('spreads missing times in the middle', () => {
    expect(fillTrip(seen([0, 0], [1, null], [2, null], [3, 600], [4, 700]), [line]).map(s => s.time)).toEqual([0, 200, 400, 600, 700])
  })
  it('leaves a train alone if it starts far from the end of the line', () => {
    const long: Plan = { stations: [0, 1, 2, 3, 4, 5, 6], times: [0, 1, 2, 3, 4, 5, 6] }
    expect(fillTrip(seen([3, 50], [4, 60], [5, 70]), [long])[0].station).toBe(3)
  })
  it('follows a train round a loop and back through the same station', () => {
    expect(fillTrip(seen([11, 60], [12, 120], [13, 180], [11, 240]), [loop]).map(s => s.station)).toEqual([10, 11, 12, 13, 11, 10])
  })
  it('keeps only what was seen when no plan fits', () => {
    expect(fillTrip(seen([4, 10], [2, null], [0, 50]), [line])).toEqual([{ station: 4, time: 10 }, { station: 0, time: 50 }])
  })
  it('adds one missing stop at each end without touching the rest', () => {
    const stops = [1, 2, 3].map(station => ({ station, arrive: station * 100, depart: station * 100 + 30 }))
    const out = addEnds(stops, [line])
    expect(out.map(s => s.arrive)).toEqual([0, 100, 200, 300, 400])
    expect(out.slice(1, 4)).toEqual(stops)
  })
  it('cuts a trip where the recording lost the train', () => {
    const at = (station: number, t: number) => ({ station, arrive: t, depart: t })
    const parts = splitTrip([at(0, 0), at(1, 100), at(2, 101 + LONGEST), at(3, 200 + LONGEST)])
    expect(parts.map(p => p.map(s => s.station))).toEqual([[0, 1], [2, 3]])
  })
})

describe('cities', () => {
  it('keeps every leaderboard fastest first, led by the record outside New York', () => {
    for (const c of CITIES) {
      expect(c.ladder.map(r => r.scaled)).toEqual(c.ladder.map(r => r.scaled).sort((a, b) => a - b))
      expect(placeOf(c.record - 1, c.ladder)).toBe(1)
      expect(new Set(c.challenges.map(x => x.id)).size).toBe(c.challenges.length)
      expect(c.challenges[0].id).toBe('full')
    }
  })
  it('counts a station in a line challenge if any of its routes match', () => {
    const green = CITIES[1].challenges.find(c => c.id === 'green')!
    expect([includes(green, { routes: ['Red', 'Green-D'] }), includes(green, { routes: ['Red'] }), includes(green, {})]).toEqual([true, false, false])
  })
})

describe('days we recorded ourselves', () => {
  const span = (from: number, to: number, holes: [number, number][] = []): Recording => ({ from, to, holes, trips: [] })
  it('adds up the time nobody was recording', () => {
    expect(missing([span(0, 100)], 10, 90)).toBe(0)
    expect(missing([span(0, 100, [[20, 30], [50, 55]])], 10, 90)).toBe(15)
    expect(missing([span(60, 200), span(0, 40)], 10, 90)).toBe(20)
    expect(missing([span(0, 50)], 10, 90)).toBe(40)
    expect(missing([span(95, 200)], 10, 90)).toBe(80)
    expect(missing([], 10, 90)).toBe(80)
  })
  it('counts a train after midnight as part of the night before', () => {
    const at = (s: string) => Date.parse(s) / 1000
    expect(serviceDay(at('2027-01-02T01:30:00-05:00'), 'America/New_York')).toBe('2027-01-01')
    expect(serviceDay(at('2027-01-02T04:54:00-05:00'), 'America/New_York')).toBe('2027-01-02')
  })
})
