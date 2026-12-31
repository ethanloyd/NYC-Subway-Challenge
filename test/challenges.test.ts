import { describe, expect, it } from 'vitest'
import { beats, CHALLENGES } from '../src/challenges.ts'
import { recap } from '../src/recap.ts'
import { buildDepartures, catchable, newStations, play, type Move, type World } from '../src/run.ts'

// Stations 0-1-2-3 on a line. Each has its own number, 10 to 13.
const stations = [0, 1, 2, 3].map(group => ({ group, credit: 10 + group }))
const trip = (...s: [number, number][]) => ({ stops: s.map(([station, t]) => ({ station, arrive: t, depart: t + 20 })) })
const trips = [trip([0, 100], [1, 200], [2, 300], [3, 400]), trip([2, 700], [1, 800], [0, 900]), trip([2, 1000], [3, 1100])]
const world: World = { trips, stations, departures: buildDepartures(trips, stations), changes: new Map(), walks: new Map([[1, [{ to: 2, seconds: 300, path: [0, 0, 1, 1] }]]]) }
const start: Move = { kind: 'start', station: 0, time: 0 }
const ride = (trip: number, from: number, to: number): Move => ({ kind: 'ride', trip, from, to })
const timed = (limit: number) => ({ goal: null, limit })

describe('time limits', () => {
  it('stops counting when time runs out, even in the middle of a ride', () => {
    const s = play(world, [start, ride(0, 0, 3)], timed(200))! // boards at 120, so it ends at 320
    expect([...s.visited]).toEqual([10, 11, 12])
    expect(s).toMatchObject({ time: 320, station: 2 })
  })
  it('counts a stop made exactly on time', () => expect(play(world, [start, ride(0, 0, 3)], timed(280))!.visited.size).toBe(4))
  it('offers no train that leaves too late', () => {
    const offered = (limit: number) => catchable(world, play(world, [start, ride(0, 0, 2)], timed(limit))!, 9).map(d => d.trip)
    expect(offered(500)).toEqual([0]) // staying on the same train
    expect(offered(700)).toEqual([0, 1])
  })
  it('predicts the same number of new stations as the ride gives', () => {
    const before = play(world, [start], timed(200))!
    expect(newStations(world, before, 0, 0, 3).size).toBe(3)
  })
  it('can wait out the clock, but only once and only with a limit', () => {
    const moves: Move[] = [start, ride(0, 0, 1), { kind: 'finish' }]
    expect(play(world, moves, timed(500))!.time).toBe(620)
    expect(() => play(world, moves)).toThrow('no time limit')
    expect(() => play(world, [...moves, { kind: 'finish' }], timed(500))).toThrow('Time is up')
    expect(() => play(world, [...moves, ride(1, 0, 1)], timed(500))).toThrow('cannot catch')
  })
  it('ends a walk early when time runs out', () => {
    expect(play(world, [start, ride(0, 0, 1), { kind: 'walk', to: 2 }], timed(200))).toMatchObject({ time: 320, station: 1 })
  })
})

it('counts only the goal stations', () => {
  expect([...play(world, [start, ride(0, 0, 3)], { goal: new Set([11, 13]), limit: null })!.visited]).toEqual([11, 13])
})

describe('recap', () => {
  it('puts every second in one of four piles', () => {
    const r = recap(world, [start, ride(0, 0, 1), { kind: 'walk', to: 2 }, ride(1, 0, 2), ])!
    // Boards at 120. New station 1 at 200. Walks until 500, waits until 720, new station 2, then 1 and 0 again.
    expect(r).toMatchObject({ collecting: 80, walking: 300, waiting: 220, repeats: 180, trains: 2 })
    expect(r.collecting + r.walking + r.waiting + r.repeats).toBe(r.state.time - r.state.boarded!)
    expect(r.losses.map(l => l.kind)).toEqual(['walk', 'wait', 'repeat'])
  })
  it('adds up under a time limit too', () => {
    for (const limit of [30, 150, 200, 500, 650, 800]) {
      const moves = [start, ride(0, 0, 3)]
      const r = recap(world, moves, timed(limit))!
      expect(r.collecting + r.walking + r.waiting + r.repeats).toBe(r.state.time - 120)
    }
  })
  it('has nothing to say before the first train', () => expect(recap(world, [start])).toBeNull())
})

it('knows which result is better', () => {
  const [full, hour] = CHALLENGES
  expect([beats(full, 5, 6), beats(full, 7, 6), beats(hour, 7, 6), beats(hour, 5, 6), beats(hour, 1, null)]).toEqual([true, false, true, false, true])
})
