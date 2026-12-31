// The challenges you can pick. Each one is the same game with a different goal or a time limit.
export interface Challenge {
  id: string
  name: string
  /** Only stations in this borough count: M, Bk, Bx or Q, as the MTA writes them. */
  borough?: string
  /** Only stations on these routes count. The other cities use this instead of boroughs. */
  routes?: string[]
  /** Seconds from your first train. The most stations wins. */
  limit?: number
}
export const CHALLENGES: Challenge[] = [
  { id: 'full', name: 'All stations' },
  { id: 'hour1', name: 'Most stations in 1 hour', limit: 3600 },
  { id: 'hour2', name: 'Most stations in 2 hours', limit: 7200 },
  { id: 'bronx', name: 'All of the Bronx', borough: 'Bx' },
  { id: 'queens', name: 'All of Queens', borough: 'Q' },
  { id: 'manhattan', name: 'All of Manhattan', borough: 'M' },
  { id: 'brooklyn', name: 'All of Brooklyn', borough: 'Bk' },
]
/** Does a station count in this challenge? */
export const includes = (c: Challenge, s: { borough?: string; routes?: string[] }) =>
  (!c.borough || s.borough === c.borough) && (!c.routes || c.routes.some(r => s.routes?.includes(r)))
/** With a time limit more stations is better. Without one, less time is better. */
export const beats = (c: Challenge, score: number, old: number | null) => old === null || (c.limit ? score > old : score < old)
