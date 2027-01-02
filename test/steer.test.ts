import { expect, test } from 'vitest'
import { beside, joinUp, soften, steer, densify, type XY } from '../src/steer.ts'

const far = (pts: XY[], s: XY) => Math.min(...densify(pts, 2).map(p => Math.hypot(p[0] - s[0], p[1] - s[1])))

test('a line keeps clear of a station it skips, and its ends stay put', () => {
  for (const s of [[500, 0], [500, 30], [500, -30]] as XY[]) {
    const line = steer([[0, 0], [1000, 0]], [s], 60)
    expect(far(line, s)).toBeGreaterThan(55)
    expect([line[0], line.at(-1)]).toEqual([[0, 0], [1000, 0]])
  }
})
test('an express stays on one side of the stations it skips', () => {
  const skipped: XY[] = [[400, 10], [800, -10], [1200, 10], [1600, -10]]
  const line = steer([[0, 0], [2000, 0]], skipped, 60), sides = line.filter(p => p[0] > 350 && p[0] < 1650).map(p => Math.sign(p[1]))
  expect(new Set(sides).size).toBe(1)
  for (const s of skipped) expect(far(line, s)).toBeGreaterThan(55)
})
test('a line with nothing to avoid is left alone', () => {
  const line: XY[] = [[0, 0], [1000, 0]]
  expect(steer(line, [[500, 300]], 60)).toBe(line)
})
test('stripes stay an even width apart round a corner', () => {
  expect(beside([[0, 0], [100, 0], [100, 100]], 10).map(p => p.map(Math.round))).toEqual([[0, 10], [90, 10], [90, 100]])
})
test('softening keeps the ends and drops a point that doubles back', () => {
  const line = soften([[0, 0], [-20, 0], [500, 0]])
  expect(line).toEqual([[0, 0], [500, 0]])
})
test('linked stations are joined by the shortest set of links', () => {
  expect(joinUp([[0, 0], [100, 0], [50, 0]])).toEqual([[0, 2], [2, 1]])
})
