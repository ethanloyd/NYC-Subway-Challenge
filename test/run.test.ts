import { describe, expect, it } from 'vitest'
import { buildDepartures, catchable, fitting, idleLines, lead, leadText, lengthText, newStations, play, realign, RUN_REST, runsFrom, type Move, type World } from '../src/run.ts'

// A tiny subway. Stations 0-1-2-3 on a line, and 4 is joined to 2 by a passage.
// 5 is on Staten Island. 3 and 6 are two halves of one official station.
const stations = [[0, 10], [1, 11], [2, 12], [3, 13], [2, 14], [5, 0], [6, 13]].map(([group, credit]) => ({ group, credit }))
const trip = (...s: [number, number][]) => ({ stops: s.map(([station, t]) => ({ station, arrive: t, depart: t + 20 })) })
const trips = [
  trip([0, 100], [1, 200], [2, 300], [3, 400]), // 0: local
  trip([0, 150], [3, 350]), //                     1: express
  trip([4, 400], [6, 900]), //                     2: too soon after the local to change to
  trip([4, 700], [6, 1200]), //                    3: catchable
  trip([2, 310], [1, 500]), //                     4: leaves 30 seconds after the local arrives
]
const world: World = { trips, stations, departures: buildDepartures(trips, stations), changes: new Map([['2,4', 300], ['2,2', 0]]), walks: new Map([[1, [{ to: 4, seconds: 460, path: [0, 0, 300, 0] }]]]) }
const start: Move = { kind: 'start', station: 0, time: 0 }
const ride = (trip: number, from: number, to: number): Move => ({ kind: 'ride', trip, from, to })

describe('play', () => {
  it('counts every stop the train makes, including where you got on', () => {
    const s = play(world, [start, ride(0, 0, 2)])!
    expect([...s.visited]).toEqual([10, 11, 12])
    expect(s).toMatchObject({ station: 2, time: 300, boarded: 120 })
  })
  it('does not count stations an express skips', () => {
    expect([...play(world, [start, ride(1, 0, 1)])!.visited]).toEqual([10, 13])
  })
  it('counts nothing until you ride', () => expect(play(world, [start])!.visited.size).toBe(0))
  it('counts two halves of one official station once', () => {
    const s = play(world, [start, ride(0, 0, 2), ride(3, 0, 1)])!
    expect([...s.visited]).toEqual([10, 11, 12, 14, 13])
    expect(newStations(world, play(world, [start, ride(0, 0, 3)])!, 3, 0, 1)).toEqual(new Set([14]))
  })
  it('needs time to walk to another platform', () => {
    expect(() => play(world, [start, ride(0, 0, 2), ride(2, 0, 1)])).toThrow('cannot catch')
  })
  it('uses a zero-second change where the MTA lists one', () => {
    expect(play(world, [start, ride(0, 0, 2), ride(4, 0, 1)])!.time).toBe(500)
  })
  it('lets you stay on the same train', () => {
    expect(play(world, [start, ride(0, 0, 1), ride(0, 1, 3)])!.time).toBe(400)
  })
  it('refuses trains from somewhere else, trains that left, riding backwards and Staten Island', () => {
    expect(() => play(world, [start, ride(3, 0, 1)])).toThrow('cannot catch')
    expect(() => play(world, [{ ...start, time: 500 }, ride(0, 0, 1)])).toThrow('cannot catch')
    expect(() => play(world, [start, ride(0, 2, 1)])).toThrow('does not exist')
    expect(() => play(world, [{ kind: 'start', station: 5, time: 0 }])).toThrow('counts')
  })
})

it('lists only trains you can catch, earliest first', () => {
  const at2 = play(world, [start, ride(0, 0, 2)])!
  expect(catchable(world, at2, 9).map(d => d.trip)).toEqual([0, 4, 3])
  expect(catchable(world, at2, 1)).toHaveLength(1)
})

it('writes lengths of time', () => {
  expect(lengthText(59 * 60)).toBe('59m')
  expect(lengthText(21 * 3600 + 14 * 60 + 42)).toBe('21h 14m')
})

describe('walking', () => {
  const walk: Move = { kind: 'walk', to: 4 }
  it('takes time, collects nothing, and gets you to the platform', () => {
    const s = play(world, [start, ride(0, 0, 1), walk])!
    expect(s).toMatchObject({ station: 4, time: 660 })
    expect([...s.visited]).toEqual([10, 11])
    // Trip 3 leaves 60 seconds later. No extra change time is needed after a walk.
    expect(play(world, [start, ride(0, 0, 1), walk, ride(3, 0, 1)])!.time).toBe(1200)
  })
  it('means you have left the train you were on', () => {
    expect(play(world, [start, ride(0, 0, 1), walk])!.lastTrip).toBeNull()
  })
  it('is refused when too far, or before the first train', () => {
    expect(() => play(world, [start, ride(0, 0, 2), { kind: 'walk', to: 0 }])).toThrow('too far')
    expect(() => play(world, [{ ...start, station: 1 }, walk])).toThrow('starts with a train')
  })
})

describe('running', () => {
  // The walk from 1 to 4 is 460 seconds: 180 in the stations and 280 on the street, which running halves.
  const run: Move = { kind: 'walk', to: 4, run: true }, walk: Move = { kind: 'walk', to: 4 }
  const both = { ...world, walks: new Map([...world.walks, [4, [{ to: 1, seconds: 460, path: [300, 0, 0, 0] }]]]) }
  const back: Move = { kind: 'walk', to: 1 }, backRun: Move = { ...back, run: true }
  it('halves the time on the street, but not in the stations, and collects nothing', () => {
    const s = play(world, [start, ride(0, 0, 1), run])!
    expect(s).toMatchObject({ station: 4, time: 200 + 180 + 140, walked: true, rested: 520 + RUN_REST })
    expect([...s.visited]).toEqual([10, 11])
  })
  it('needs an hour of rest, while walking is always allowed', () => {
    expect(() => play(both, [start, ride(0, 0, 1), run, backRun])).toThrow('once an hour')
    expect(play(both, [start, ride(0, 0, 1), run, back])).toMatchObject({ station: 1, time: 980, rested: 520 + RUN_REST })
    const there: Move[] = [start, ride(0, 0, 1), run]
    for (let i = 0; i < 4; i++) there.push(back, walk) // 8 walks of 460 seconds pass the hour
    expect(play(both, [...there, backRun])!.station).toBe(1)
    expect(() => play(both, [...there.slice(0, -1), run])).toThrow('once an hour')
  })
  it('is only for walks up to 800 metres', () => {
    const at = (seconds: number) => runsFrom({ ...world, walks: new Map([[1, [{ to: 4, seconds, path: [] }]]]) }, 1)
    expect(at(180 + 615)).toHaveLength(1) // 799.5 metres at 1.3 metres a second
    expect(at(180 + 616)).toHaveLength(0)
    expect(() => play({ ...world, walks: new Map([[1, [{ to: 4, seconds: 900, path: [] }]]]) }, [start, ride(0, 0, 1), run])).toThrow('too far to run')
  })
  it('stops when a time limit runs out', () => {
    expect(play(world, [start, ride(0, 0, 1), run], { goal: null, limit: 300 })).toMatchObject({ station: 1, time: 420 })
  })
  it('leaves runs saved before it existed exactly as they were', () => {
    const saved = JSON.parse('[{"kind":"start","station":0,"time":0},{"kind":"ride","trip":0,"from":0,"to":1},{"kind":"walk","to":4},{"kind":"ride","trip":3,"from":0,"to":1}]') as Move[]
    expect(realign(world, saved)).toEqual(saved)
    expect(fitting(world, saved)).toEqual(saved)
    expect(play(world, saved)).toMatchObject({ station: 6, time: 1200, rested: 0 })
  })
  it('is remembered when a run is saved and opened again', () => {
    const moves = JSON.parse(JSON.stringify([start, ride(0, 0, 1), run])) as Move[]
    expect(play(world, fitting(world, realign(world, moves)))!.time).toBe(520)
  })
})

describe('record pace', () => {
  it('compares with a steady run at the record', () => {
    expect(lead(236, 472, 36000, 72000)).toBe(0) // half the stations in half the time
    expect(leadText(lead(236, 472, 32400, 72000))).toBe('1h 00m ahead of')
    expect(leadText(lead(118, 472, 18720, 72000))).toBe('12m behind')
  })
  it('calls a gap of less than one station level', () => expect(leadText(-179)).toBe('Level with'))
})

describe('idle lines', () => {
  const letters = ['A', 'B', 'C']
  const later = [{ letter: 'A', ...trip([0, 100], [1, 200]) }, { letter: 'B', ...trip([0, 5000], [1, 5100]) }]
  const w = { ...world, trips: later, departures: buildDepartures(later, stations) }
  it('names lines with no train within the hour, and when they return', () => {
    expect([...idleLines(w, 0, letters, 0)]).toEqual([['B', 5020], ['C', null]])
    expect([...idleLines(w, 0, letters, 130)]).toEqual([['A', null], ['B', 5020], ['C', null]])
    expect([...idleLines(w, 0, ['B'], 1500)]).toEqual([])
  })
})

describe('saved runs after a data fix', () => {
  // Trip 0 got its first stop back, so every place in it moved along by one.
  const fixed = [trip([5, 0], [0, 100], [1, 200], [2, 300], [3, 400]), ...trips.slice(1)]
  const w = { ...world, trips: fixed, departures: buildDepartures(fixed, stations) }
  it('slides a ride to where the player was standing', () => {
    const moves = realign(w, [start, ride(0, 0, 2)])
    expect(moves).toEqual([start, ride(0, 1, 3)])
    expect(play(w, moves)!.station).toBe(2)
  })
  it('leaves other rides alone', () => expect(realign(world, [start, ride(1, 0, 1)])).toEqual([start, ride(1, 0, 1)]))
  it('keeps the part of a run that still fits', () => {
    expect(fitting(world, [start, ride(0, 0, 2), ride(2, 0, 1)])).toEqual([start, ride(0, 0, 2)])
  })
})
