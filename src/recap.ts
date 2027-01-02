// Looks back over a run: where did the time go? No drawing in here.
import { DEFAULT_RULES, step, type Move, type Rules, type RunState, type World } from './run.ts'

export interface Loss { kind: 'wait' | 'repeat' | 'walk' | 'run'; seconds: number; /** Where it happened, and where it led. */ from: number; to: number; trip: number | null }
export interface Recap {
  state: RunState
  /** Every second of the run is in exactly one of these four. */
  collecting: number
  repeats: number
  waiting: number
  walking: number // or running
  trains: number
  losses: Loss[]
}

export function recap(world: World, moves: Move[], rules: Rules = DEFAULT_RULES): Recap | null {
  let state: RunState | null = null
  const out = { collecting: 0, repeats: 0, waiting: 0, walking: 0, trains: 0 }, losses: Loss[] = []
  for (const m of moves) {
    const was: RunState | null = state
    state = step(world, was, m, rules)
    if (!was) continue
    if (m.kind === 'walk') {
      out.walking += state.time - was.time
      losses.push({ kind: m.run ? 'run' : 'walk', seconds: state.time - was.time, from: was.station, to: m.to, trip: null })
    } else if (m.kind === 'finish') out.waiting += state.time - was.time
    else if (m.kind === 'ride') {
      const stops = world.trips[m.trip].stops, seen = new Set(was.visited)
      const wait = was.boarded === null ? 0 : stops[m.from].depart - was.time
      out.waiting += wait
      if (m.trip !== was.lastTrip) out.trains++
      losses.push({ kind: 'wait', seconds: wait, from: was.station, to: was.station, trip: m.trip })
      let again = 0, last = stops[m.from].depart
      seen.add(world.stations[stops[m.from].station].credit)
      for (const s of stops.slice(m.from + 1, m.to + 1)) {
        const now = Math.min(s.arrive, state.time), credit = world.stations[s.station].credit
        if (state.visited.has(credit) && !seen.has(credit)) out.collecting += now - last
        else again += now - last
        seen.add(credit)
        last = now
      }
      out.repeats += again
      losses.push({ kind: 'repeat', seconds: again, from: stops[m.from].station, to: state.station, trip: m.trip })
    }
  }
  if (!state || state.boarded === null) return null
  return { ...out, state, losses: losses.filter(l => l.seconds >= 180).sort((a, b) => b.seconds - a.seconds) }
}
