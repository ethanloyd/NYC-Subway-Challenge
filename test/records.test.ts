import { describe, expect, it } from 'vitest'
import { lengthText } from '../src/run.ts'
import { LADDER, ordinal, PAST, placeOf, RECORD, scaled } from '../src/records.ts'

describe('leaderboard', () => {
  it('scales old times to 472 stations', () => {
    expect(lengthText(scaled(PAST[0]))).toBe('22h 21m') // 23h 16m for 491
    expect(lengthText(scaled(PAST[3]))).toBe('30h 10m') // 29h 47m for 466
    expect(scaled(PAST.at(-1)!)).toBe(RECORD)
  })
  it('puts the fastest first', () => {
    expect(LADDER.map(r => r.year)).toEqual([2026, 1973, 2016, 2015, 1967, 2023, 1966, 2013, 2009, 2006, 1989, 1988])
  })
  it('finds a place on the ladder', () => {
    expect(placeOf(RECORD - 1)).toBe(1)
    expect(placeOf(RECORD)).toBe(2)
    expect(placeOf(40 * 3600)).toBe(13)
    expect([1, 2, 3, 4, 11, 12, 13].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th'])
  })
})
