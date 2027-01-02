// What's different about each city. The rules, the map and the clock are the same everywhere.
import { CHALLENGES, type Challenge } from './challenges.ts'
import { ladderOf, PAST, RECORD, type PastRecord, type Rung } from './records.ts'

export interface City {
  id: string
  name: string
  /** Where its files are, inside the data folder. New York came first, so its files sit at the top. */
  folder: string
  /** What the full challenge asks for, such as "Ride the whole subway". */
  whole: string
  /** When a run at the full challenge usually sets off, in seconds after midnight. */
  start: number
  /** A good first station: the end of one line, so there's only one way to go. */
  first: string
  challenges: Challenge[]
  /** The time to beat, in seconds, and the runs on the leaderboard, fastest first. */
  record: number
  ladder: Rung[]
  /** The small print under the leaderboard and the map. Written by us, so it's safe to use as HTML. */
  aboutRecords: string
  aboutData: string
  /** The credit on the picture you can share. */
  credit: string
  /** Where trains turn round without ending their trip, as Chicago's do downtown. */
  loop?: string
  /** Shown in the guide when some of the trains aren't quite as recorded. */
  note?: string
}

const time = (h: number, m: number, s = 0) => h * 3600 + m * 60 + s
const timed: Challenge[] = CHALLENGES.filter(c => c.id === 'full' || c.limit)
const line = (id: string, name: string, routes: string[]): Challenge => ({ id, name: `All of the ${name} Line`, routes })
const run = (year: number, who: string, seconds: number): PastRecord => ({ year, who, seconds })

// All from https://www.transitruns.org, checked on December 31, 2026.
const BOSTON = [
  run(2026, 'samcwestby', time(7, 5, 25)),
  run(2026, 'liverdood00', time(7, 10, 10)),
  run(2026, 'Guillermo Peralta and Thiago Piovan', time(7, 12, 41)),
  run(2026, 'Scoredplane45', time(7, 20, 35)),
  run(2025, 'aquaticpotato and deltatug2', time(7, 21, 11)),
  run(2024, 'Asa and Tris', time(7, 31, 25)),
  run(2025, 'Blathers', time(7, 41, 53)),
  run(2025, 'cpma213', time(8, 17, 11)),
  run(2024, 'blair, cat and snow', time(9, 8, 52)),
  run(2024, 'Heshan de Silva-Weeramuni', time(9, 47, 34)),
]
const CHICAGO = [
  run(2026, 'Alex Swan and Robert Szot', time(8, 17, 53)),
  run(2026, 'BxM11', time(8, 20, 39)),
  run(2016, 'David Barber', time(8, 47, 58)),
  run(2016, 'Jack Brandtman', time(8, 51, 30)),
  run(2025, 'manningwu', time(8, 56, 31)),
  run(2012, 'Adham Fisher', time(8, 56, 33)),
  run(2025, 'Joabe Barbosa, James Barbosa and Matthew Plese', time(8, 58, 55)),
  run(2025, 'Ryan Hogan', time(9, 1, 5)),
  run(2013, 'Anton Karpovich', time(9, 8, 13)),
  run(2012, 'Tracy Swartz', time(9, 17, 59)),
]
const DC = [
  run(2026, 'Mars Law', time(7, 18, 24)),
  run(2026, 'Edan Goldenpine and Eoxygen', time(7, 21, 15)),
  run(2026, 'Andrew Vo, Anthony Vo, Charlie Costa, Cole Thomsen and Josh Hirschfeld', time(7, 22, 23)),
  run(2026, 'Michael Wolitz and Yordan Slanchev', time(7, 24, 2)),
  run(2026, 'Derek Ano, Fredy Morales and James Shewan', time(7, 34, 7)),
  run(2025, 'Airbus_737', time(7, 35, 40)),
  run(2026, 'belupaxito', time(7, 36, 12)),
  run(2026, 'Brett Warren and Martin Simpkins Jr', time(7, 37, 27)),
  run(2025, 'Michael Rivera', time(7, 38, 32)),
  run(2023, 'Zach Lincoln', time(7, 40, 5)),
]
// From https://en.wikipedia.org/wiki/Tube_Challenge, checked on January 2, 2027. The Tube has changed over the years,
// so each run covered a different number of stations.
const LONDON_PAST: PastRecord[] = [
  { ...run(1960, 'George Hurst and Jane Barwick', time(18, 35)), stations: 264 },
  { ...run(1964, 'A. Mortimer, J. P. Herting, D. Corke and G. Elliot', time(14, 17)), stations: 272 },
  { ...run(1967, 'Leslie Burwood', time(14, 33)), stations: 277 },
  { ...run(1969, 'Anthony Durkin and Peter Griffiths', time(16, 5)), stations: 277 },
  { ...run(1981, 'Colm Mulvany', time(17, 37)), stations: 277 },
  { ...run(1986, 'Robert Robinson and team', time(18, 41, 41)), stations: 272 },
  { ...run(1994, 'Robert Robinson and Tom McLaughlin', time(18, 18, 9)), stations: 270 },
  { ...run(2000, 'Robert Robinson and team', time(19, 57, 47)), stations: 272 },
  { ...run(2006, 'Håkan Wolgé and Lars Andersson', time(18, 25, 3)), stations: 275 },
  { ...run(2013, 'Geoff Marshall and Anthony Smith', time(16, 20, 27)), stations: 270 },
  { ...run(2015, 'Steve Wilson and Andi James', time(15, 45, 38)), stations: 270 },
  { ...run(2023, 'Arthur Phillips and team', time(18, 8, 13)), stations: 272 },
  { ...run(2024, 'Robin Otter and Thomas Sheat', time(17, 46, 48)), stations: 272 },
]
const LONDON = ladderOf(LONDON_PAST, 272)
const TRANSIT_RUNS = 'Some of the fastest runs on <a href="https://www.transitruns.org">TransitRuns</a>, as of December 2026. Stations have opened and closed over the years, so older times aren\'t an exact match. This isn\'t an official ranking.'
const STREETS = 'Streets and water © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, via Overture Maps.'

export const CITIES: City[] = [
  {
    id: 'nyc', name: 'New York', folder: '', whole: 'Ride the whole subway', first: 'Flushing-Main St',
    start: 2 * 3600, // about when recent record attempts set off from the Rockaways
    challenges: CHALLENGES, record: RECORD, ladder: ladderOf(PAST, 472),
    aboutRecords: 'Earlier records had more or fewer stations, so their times are scaled to 472: real time × 472 ÷ stations. History from <a href="https://en.wikipedia.org/wiki/Subway_Challenge">Wikipedia</a>. This isn\'t an official ranking.',
    aboutData: 'Train times from <a href="https://subwaydata.nyc">subwaydata.nyc</a>. Streets © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, via Overture Maps. Land from NYC City Planning, GSHHG and the US Census. A replay, not live. Not affiliated with the MTA.',
    credit: 'Trains: subwaydata.nyc. Streets © OpenStreetMap contributors. Not affiliated with the MTA.',
  },
  {
    id: 'boston', name: 'Boston', folder: 'boston/', whole: 'Ride the whole T', first: 'Wonderland', start: 5 * 3600,
    challenges: [...timed,
      line('red', 'Red', ['Red']), line('orange', 'Orange', ['Orange']), line('blue', 'Blue', ['Blue']),
      line('green', 'Green', ['Green-B', 'Green-C', 'Green-D', 'Green-E'])],
    record: BOSTON[0].seconds, ladder: ladderOf(BOSTON), aboutRecords: TRANSIT_RUNS,
    aboutData: `Train times and map data provided by <a href="https://www.mbta.com/developers/mbta-performance">MassDOT and the MBTA</a>. ${STREETS} A replay, not live. Not affiliated with the MBTA.`,
    credit: 'Data provided by MassDOT. Streets © OpenStreetMap contributors. Not affiliated with the MBTA.',
  },
  {
    id: 'chicago', name: 'Chicago', folder: 'chicago/', whole: 'Ride the whole "L"', first: '95th/Dan Ryan', start: 5 * 3600, loop: 'the Loop',
    challenges: [...timed,
      line('red', 'Red', ['Red']), line('blue', 'Blue', ['Blue']), line('brown', 'Brown', ['Brn']), line('green', 'Green', ['G']),
      line('orange', 'Orange', ['Org']), line('pink', 'Pink', ['Pink'])],
    record: CHICAGO[0].seconds, ladder: ladderOf(CHICAGO), aboutRecords: TRANSIT_RUNS,
    aboutData: `Data provided by Chicago Transit Authority. Train arrivals recorded by <a href="https://chicago-lamp.com">Chicago LAMP</a>. ${STREETS} A replay, not live. Not affiliated with the CTA.`,
    note: 'Chicago\'s recorded times are within about a minute. First and last stops are worked out from the timetable, and the Yellow Line isn\'t recorded, so it runs to its timetable.',
    credit: 'Data provided by Chicago Transit Authority. Streets © OpenStreetMap contributors. Not affiliated with the CTA.',
  },
  {
    id: 'dc', name: 'Washington, DC', folder: 'dc/', whole: 'Ride the whole Metro', first: 'Shady Grove', start: 5 * 3600,
    challenges: [...timed,
      line('red', 'Red', ['RED']), line('orange', 'Orange', ['ORANGE']), line('silver', 'Silver', ['SILVER']),
      line('blue', 'Blue', ['BLUE']), line('yellow', 'Yellow', ['YELLOW']), line('green', 'Green', ['GREEN'])],
    record: DC[0].seconds, ladder: ladderOf(DC), aboutRecords: TRANSIT_RUNS,
    aboutData: `Train data from <a href="https://developer.wmata.com">WMATA</a>. ${STREETS} Not live. Not affiliated with WMATA.`,
    // Take this out once the trains are recorded ones.
    note: 'Washington\'s trains aren\'t recorded yet, so they all run exactly to the timetable.',
    credit: 'Trains: WMATA. Streets © OpenStreetMap contributors. Not affiliated with WMATA.',
  },
  {
    id: 'london', name: 'London', folder: 'london/', whole: 'Ride the whole Tube', first: 'Brixton', start: 5 * 3600,
    challenges: [...timed,
      line('bakerloo', 'Bakerloo', ['bakerloo']), line('central', 'Central', ['central']), line('circle', 'Circle', ['circle']),
      line('district', 'District', ['district']), line('hammersmith-city', 'Hammersmith & City', ['hammersmith-city']),
      line('jubilee', 'Jubilee', ['jubilee']), line('metropolitan', 'Metropolitan', ['metropolitan']), line('northern', 'Northern', ['northern']),
      line('piccadilly', 'Piccadilly', ['piccadilly']), line('victoria', 'Victoria', ['victoria'])],
    // Some older runs were faster, over a different set of stations. They're named below the leaderboard, not ranked.
    record: time(17, 46, 48), ladder: LONDON.filter(r => r.scaled >= time(17, 46, 48)),
    aboutRecords: 'The record to beat is from 2024, on today\'s 272 stations. Other times are scaled: real time × 272 ÷ stations. Five older runs, from 1964, 1967, 1969, 2013 and 2015, were faster, but the Tube had different stations then, so they aren\'t ranked. History from <a href="https://en.wikipedia.org/wiki/Tube_Challenge">Wikipedia</a>. This isn\'t an official ranking.',
    aboutData: `Powered by TfL Open Data. Contains OS data © Crown copyright and database rights 2016 and Geomni UK Map data © and database rights 2019. We save TfL's live arrivals once a minute and rebuild the trains from them. ${STREETS} Tracks © OpenStreetMap contributors. A replay, not live. Not affiliated with TfL.`,
    note: 'London\'s times are within about a minute. We work out when trains leave, because TfL only says when they arrive.',
    credit: 'Powered by TfL Open Data. Streets © OpenStreetMap contributors. Not affiliated with TfL.',
  },
]
