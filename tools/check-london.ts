// Checks London's recorded days: does each one turn into believable trips? Prints a short report for each day.
// Usage: node tools/check-london.ts
import { download, buildDay, recordings } from './london-days.ts'
import { csv, midnightOf } from './shared.ts'

const map = 'data/london/gtfs', folder = '.cache/london/days'
try { download(folder) } catch (err) { if (process.env.CI) throw err; console.warn('Could not reach GitHub, so using the days already here') }

const stations = csv(`${map}/stops.txt`).filter(s => !s.parent_station), index = new Map(stations.map((s, i) => [s.stop_id, i]))
const lineOf = new Map(csv(`${map}/trips.txt`).map(t => [t.trip_id, t.route_id])), next: [string, string, string][] = []
const plain = (id: string) => id.replace(/-p$/, '')
csv(`${map}/stop_times.txt`).forEach((s, i, all) => {
  if (all[i - 1]?.trip_id === s.trip_id) next.push([lineOf.get(s.trip_id)!, plain(all[i - 1].stop_id), plain(s.stop_id)])
})
const beside = new Set(next.flatMap(([line, a, b]) => [`${line} ${index.get(a)} ${index.get(b)}`, `${line} ${index.get(b)} ${index.get(a)}`]))
const clock = (t: number) => `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}`

for (const [date, parts] of recordings(folder)) {
  const day = buildDay(parts, midnightOf(date, 'Europe/London'), next, index)
  console.log(`\n${date}: ${day ? `${day.trips.length} trips` : 'not recorded from morning to midnight'}`)
  if (!day) continue
  const calls = stations.map(() => 0)
  for (const line of [...new Set(day.trips.map(t => t[0]))].sort()) {
    const trips = day.trips.filter(t => t[0] === line).map(t => t[1])
    let hops = 0, good = 0
    for (const t of trips) t.forEach((s, i) => {
      calls[s.station]++
      if (i) { hops++; if (beside.has(`${line} ${t[i - 1].station} ${s.station}`)) good++ }
    })
    const long = trips.map(t => t.length).sort((a, b) => a - b)[trips.length >> 1]
    console.log(`  ${line.padEnd(17)}${String(trips.length).padStart(5)} trips, usually ${long} stops, ${(100 * good / hops).toFixed(1)}% of hops go next door, ${clock(Math.min(...trips.map(t => t[0].depart)))} to ${clock(Math.max(...trips.map(t => t.at(-1)!.arrive)))}`)
  }
  console.log('  Without trains:', stations.filter((_, i) => !calls[i]).map(s => s.stop_name).join(', ') || 'none')
  console.log('  Fewest trains:', stations.map((s, i) => [calls[i], s.stop_name] as const).filter(c => c[0]).sort((a, b) => a[0] - b[0]).slice(0, 8).map(c => c.join(' ')).join(', '))
}
