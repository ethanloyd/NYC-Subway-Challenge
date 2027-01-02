import { describe, expect, it } from 'vitest'
import { believable, hopsIn, legs, sharedLine, timed, type Call, type Near } from '../src/london.ts'

// A line A-B-C-D-E-F, with a small loop D-X-Y-D on the side.
const near: Near = new Map()
const join = (a: string, b: string) => { for (const [p, q] of [[a, b], [b, a]]) near.set(p, (near.get(p) ?? new Set()).add(q)) }
for (const [a, b] of ['AB', 'BC', 'CD', 'DE', 'EF', 'DX', 'XY', 'YD']) join(a, b)
const hops = hopsIn(near)
const ride = (path: string, step = 100): Call[] => [...path].map((s, i) => [s, i * step])
const names = (parts: Call[][]) => parts.map(p => p.map(c => c[0]).join(''))

describe('London trains', () => {
  it('counts hops between stations', () => {
    expect([hops('A', 'A'), hops('A', 'C'), hops('A', 'Y'), hops('A', 'nowhere') > 9]).toEqual([0, 2, 4, true])
  })
  it('drops a stop the train had no time to reach', () => {
    const calls = ride('ABCD')
    calls.splice(2, 0, ['F', 110])
    expect(names([believable(calls, hops)])).toEqual(['ABCD'])
  })
  it('keeps a skipped station, as on a fast train', () => {
    expect(names([believable(ride('ABDE'), hops)])).toEqual(['ABDE'])
  })
  it('picks a train up again after losing it for a long time', () => {
    expect(believable([['A', 0], ['B', 100], ['F', 5000], ['E', 5100]], hops)).toHaveLength(4)
  })
  it('cuts a trip where the train turns round', () => {
    expect(names(legs(ride('ABCDEFEDCBABC'), hops))).toEqual(['ABCDEF', 'FEDCBA', 'ABC'])
  })
  it('cuts a trip on the loop at the end of the line', () => {
    expect(names(legs(ride('ABCDXYDCBA'), hops))).toEqual(['ABCDXY', 'YDCBA'])
  })
  it('tells lines that share tracks apart', () => {
    expect([sharedLine('017', ['Victoria']), sharedLine('412', ['Aldgate']), sharedLine('204', ['Paddington', 'Victoria']), sharedLine('266', ['Paddington']), sharedLine('203', ['Paddington']), sharedLine('203', ['Whitechapel'])])
      .toEqual(['district', 'metropolitan', 'circle', 'hammersmith-city', 'circle', 'hammersmith-city'])
  })
  it('works out when a train left the end of the line', () => {
    const stops = timed([['A', 0], ['B', 1000], ['C', 1100]], id => id.charCodeAt(0) - 65, () => 90, 20)
    expect(stops).toEqual([{ station: 0, arrive: 610, depart: 910 }, { station: 1, arrive: 1000, depart: 1020 }, { station: 2, arrive: 1100, depart: 1120 }])
  })
})
