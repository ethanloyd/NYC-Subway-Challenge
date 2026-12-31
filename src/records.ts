// Past Subway Challenge records, from https://en.wikipedia.org/wiki/Subway_Challenge
// The subway had a different number of stations each time, so times are scaled to be comparable.

export interface PastRecord { year: number; who: string; /** Left out when nobody wrote it down. */ stations?: number; seconds: number }
export type Rung = PastRecord & { /** The time after allowing for the number of stations. */ scaled: number }

const time = (h: number, m: number, s = 0) => h * 3600 + m * 60 + s
export const PAST: PastRecord[] = [
  { year: 1966, who: 'Michael Feldman and James Brown', stations: 491, seconds: time(23, 16) },
  { year: 1967, who: 'Morgan Chu and six others', stations: 475, seconds: time(22, 11, 30) },
  { year: 1973, who: 'Mayer Wiesen and Charles Emerson', stations: 462, seconds: time(21, 8, 30) },
  { year: 1988, who: 'Rich Temple, Phil Vanner and Tom Murphy', stations: 466, seconds: time(29, 47, 12) },
  { year: 1989, who: 'Kevin Foster', stations: 466, seconds: time(26, 21, 8) },
  { year: 2006, who: 'Stefan Karpinski and five others', stations: 468, seconds: time(24, 54, 3) },
  { year: 2009, who: 'Matt Ferrisi and Chris Solarz', stations: 468, seconds: time(22, 52, 36) },
  { year: 2013, who: 'Glen Bryant and five others', stations: 468, seconds: time(22, 26, 2) },
  { year: 2015, who: 'Matthew Ahn', stations: 468, seconds: time(21, 49, 35) },
  { year: 2016, who: 'Matthew Ahn', stations: 469, seconds: time(21, 28, 14) },
  { year: 2023, who: 'Kate Jones', stations: 472, seconds: time(22, 14, 10) },
  { year: 2026, who: 'Mohamed Abdelhamid', stations: 472, seconds: time(21, 14, 42) },
]
/** The time to beat today. */
export const RECORD = PAST.at(-1)!.seconds

/** The same pace over today's number of stations. */
export const scaled = (r: PastRecord, stations = 472) => (r.seconds * stations) / (r.stations ?? stations)

/** Fastest first. */
export const ladderOf = (past: PastRecord[], stations?: number): Rung[] =>
  past.map(r => ({ ...r, scaled: stations ? scaled(r, stations) : r.seconds })).sort((a, b) => a.scaled - b.scaled)
export const LADDER = ladderOf(PAST, 472)

/** Where a time would come among the past records, 1 being the best. */
export const placeOf = (seconds: number, ladder = LADDER) => 1 + ladder.filter(r => r.scaled <= seconds).length

export const ordinal = (n: number) =>
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
