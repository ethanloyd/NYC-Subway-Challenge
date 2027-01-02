import { CITIES, type City } from './cities.ts'
import { ordinal, placeOf } from './records.ts'
import '@fontsource/archivo/latin-400.css'
import '@fontsource/archivo/latin-600.css'
import '@fontsource/archivo/latin-800.css'
import { beats, includes, type Challenge } from './challenges.ts'
import type { Stop } from './clean.ts'
import { paintPicture } from './picture.ts'
import { recap, type Loss } from './recap.ts'
import { clockText, whereIs } from './replay.ts'
import { beside, joinUp, soften, steer } from './steer.ts'
import { buildDepartures, catchable, lengthText, newStations, play, type Departure, type Move, timeToPlatform, type RunState, type Walk, type World, idleLines, lead, leadText, fitting, realign, deadline, runsFrom, DEFAULT_RULES, type Rules } from './run.ts'

type XY = [number, number]
interface Station { name: string; x: number; y: number; group: number; credit: number; borough?: string; routes?: string[] }
interface Trip { letter: string; /** What people call it, such as "A" or "Red Line". */ name: string; colour: string; stops: Stop[] }
interface Day { date: string; midnight: number; next: string; nextMidnight: number; closed: string[]; gaps?: { lines: string; /** Set when one line had no trains. */ line?: string; from: number; to: number }[] }
interface Track { colours: string[]; pts: XY[]; dist: number[] }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const canvas = $<HTMLCanvasElement>('map')
const ctx = canvas.getContext('2d')!
const MORNING = 9 * 3600
const MIDNIGHT = 24 * 3600 // the latest a run can start; the recording goes on into the next day
const CITY = 'subway-city'
const WARMUP = 1800 // seconds of a run before its pace means much

// The website reads the files next to it. The phone apps read the website's, to get new days, and
// fall back to the copy inside the app when there's no internet.
const FORMAT = 2
const SITE = 'https://ethanloyd.github.io/NYC-Subway-Challenge/data'
const inApp = !!(window as { Capacitor?: { isNativePlatform(): boolean } }).Capacitor?.isNativePlatform()
let home = './data', offline = false, outdated = false

const load = async (name: string, fresh = false) => {
  const r = await fetch(`${home}/${city.folder}${name}.json`, fresh ? { cache: 'no-cache' } : {})
  if (!r.ok) throw new Error(`${name}: ${r.status}`)
  return r.json()
}

// ---- the city ----
const remember = (id: string) => { try { localStorage.setItem(CITY, id) } catch { /* private browsing */ } }
/** The city in the link, or the one played last, or New York. */
function pickCity(): City {
  const linked = CITIES.find(c => c.id === new URLSearchParams(location.search).get('city'))
  if (linked) remember(linked.id)
  let last: string | null = null
  try { last = localStorage.getItem(CITY) } catch { /* private browsing */ }
  return linked ?? CITIES.find(c => c.id === last) ?? CITIES[0]
}
let city = pickCity()
/** Each city keeps its own run and best results. New York's keep the names they had before there were others. */
const key = (name: string) => (city.folder ? `${name}-${city.id}` : name)

// ---- state ----
let stations: Station[] = [], trips: Trip[] = [], endOfDay = 86400, total = 472, date = ''
let days: Day[] = [], routes: Record<string, [letter: string, colour: string, name?: string]> = {}
let world: World
let challenge: Challenge = city.challenges[0], rules: Rules = DEFAULT_RULES, open = new Set<number>() // open: stations with trains that day
let top: number | null = null // your best result in this challenge
type GameWorld = World & { trips: Trip[] }
const tracks = new Map<string, Track>()
const linePaths = new Map<string, Path2D>()
const cityLand = new Path2D(), otherLand = new Path2D()
let holes = false // the land has lakes cut out of it
const boroughs: { name: string; x: number; y: number }[] = []
/** One place on the map: a station, or several joined by a free transfer. */
interface Place { group: number; names: string[]; x: number; y: number; parts: Station[]; lines: [string, string][] }
let places: Place[] = [] // busiest first, so big stations get their names drawn first
let time = city.start, playing = false, speed = 60, picked: number | null = null
// The run: the list of moves so far, where they lead, the ride under way, and the train being considered.
let moves: Move[] = [], run: RunState | null = null
let riding: { trip: number; from: number; to: number } | null = null
let walking: { to: number; start: number; end: number; path: number[]; dist: number[]; run: boolean } | null = null
let choice: Departure | null = null, listed = 6, choosingWalk: 'walk' | 'run' | null = null, only: string | null = null // show just this line's trains
let scale = 0.02, midX = 0, midY = 0 // pixels per metre, and the map point in the middle of the screen
let width = 0, height = 0

// ---- the lines on the map ----
// The MTA counts these two as one station with a free transfer, but its timetable files leave the link out.
// This only draws the connector: the rules still treat it as a walk.
const ALSO_LINKED: Record<string, string[][]> = { nyc: [['South Ferry', 'Whitehall St-South Ferry']] }
interface Lane { from: number; to: number; /** The real track, with its corners rounded. */ pts: XY[]; skips: XY[]; lines: [letter: string, colour: string][] }
let lanes = new Map<string, Lane>() // by the same key as tracks, pointing the way the line heads south
/** Everything drawn for one zoom level. Small zoom steps share one, so zooming rarely has to work it out again. */
interface Drawn { scale: number; tracks: Map<string, Track>; paths: Map<string, Path2D> }
const drawn = new Map<number, Drawn>()

/** Which lines share each piece of track, and which stations it passes without stopping. */
function findLanes() {
  const used = new Map<string, Map<string, number>>(), longest = new Map<string, Trip>()
  for (const t of trips) {
    if (!t.stops.length) continue
    const id = `${t.letter.replace(/^(\d|F)X$/, '$1')},${t.colour}` // a 6X is a 6 that skips more stops
    if (t.stops.length > (longest.get(id)?.stops.length ?? 0)) longest.set(id, t)
    for (let i = 1; i < t.stops.length; i++) {
      const a = t.stops[i - 1].station, b = t.stops[i].station, k = a < b ? `${a},${b}` : `${b},${a}`
      if (!used.has(k)) used.set(k, new Map())
      used.get(k)!.set(id, (used.get(k)!.get(id) ?? 0) + 1)
    }
  }
  // Stripes keep their order along a line only if every piece of it points the same way, so point them all south.
  const order = new Map([...longest].map(([id, t]) => {
    const list = t.stops.map(s => s.station)
    return [id, stations[list[0]].y > stations[list.at(-1)!].y ? list.reverse() : list]
  }))
  const busiest = new Map<string, number>() // each line's trains on its busiest piece of track
  for (const counts of used.values()) for (const [id, n] of counts) busiest.set(id, Math.max(n, busiest.get(id) ?? 0))
  lanes = new Map()
  for (const [k, t] of tracks) {
    if (!t.colours.length) continue
    const [a, b] = k.split(',').map(Number), counts = [...(used.get(k) ?? [])], most = Math.max(0, ...counts.map(c => c[1]))
    // A line gets a stripe where it runs for much of the day, not only at night.
    const ids = counts.filter(([, n]) => n >= most * 0.35).map(([id]) => id).sort()
    const lines = ids.length ? ids.map(id => id.split(',') as [string, string]) : t.colours.map((c): [string, string] => ['', c])
    const way = ids.map(id => order.get(id)!).find(o => o.includes(a) && o.includes(b))
    const flip = way ? way.indexOf(a) > way.indexOf(b) : stations[a].y > stations[b].y
    const pts = soften(flip ? [...t.pts].reverse() : t.pts)
    const skips = stations.filter((s, i) => i !== a && i !== b && s.group !== stations[a].group && s.group !== stations[b].group &&
      pts.some((p, j) => j > 0 && nearLine(s, pts[j - 1], p) < 400)).map((s): XY => [s.x, s.y])
    // A few trains a day that run past stations their line serves would only add a second line beside it.
    const odd = ids.length > 0 && counts.every(([id, n]) => n < busiest.get(id)! * 0.2)
    if (odd && skips.some(([x, y]) => pts.some((p, j) => j > 0 && nearLine({ x, y }, pts[j - 1], p) < 60))) continue
    lanes.set(k, { from: flip ? b : a, to: flip ? a : b, pts, skips, lines })
  }
  drawn.clear()
}
function nearLine(s: { x: number; y: number }, a: XY, b: XY): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((s.x - a[0]) * dx + (s.y - a[1]) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(a[0] + t * dx - s.x, a[1] + t * dy - s.y)
}
/** How wide one line's stripe is in pixels, with the thin gap beside it. */
const stripe = (scale: number) => Math.min(5.5, 1.2 + scale * 30)
const dotSize = (scale: number) => Math.max(1.6, Math.min(6.5, scale * 110)), ringSize = (scale: number) => Math.min(2.5, 0.8 + scale * 25)

function measured(pts: XY[], colours: string[]): Track {
  const dist = [0]
  for (let i = 1; i < pts.length; i++) dist.push(dist[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  return { colours, pts, dist }
}

/** Bend the lines and lay out their stripes for about this zoom. */
function drawing(): Drawn {
  const level = Math.round(Math.log(scale) / Math.log(1.12)), ready = drawn.get(level)
  if (ready) return ready
  const at = 1.12 ** level, wide = stripe(at) / at, out: Drawn = { scale: at, tracks: new Map(), paths: new Map() }
  for (const [k, { from, to, pts, skips, lines }] of lanes) {
    const clear = Math.min(220, (dotSize(at) + ringSize(at) + lines.length * stripe(at) / 2 + Math.min(3, at * 40)) / at)
    const way = steer(pts, skips, clear)
    out.tracks.set(k, measured(from < to ? way : [...way].reverse(), []))
    lines.forEach(([, colour], i) => {
      if (!out.paths.has(colour)) out.paths.set(colour, new Path2D())
      const path = out.paths.get(colour)!
      beside(way, (i - (lines.length - 1) / 2) * wide).forEach((p, j) => (j ? path.lineTo(...p) : path.moveTo(...p)))
    })
  }
  if (drawn.size > 40) drawn.clear()
  drawn.set(level, out)
  return out
}
/** The track between two stations as it's drawn. */
const trackOf = (k: string): Track => drawing().tracks.get(k) ?? tracks.get(k)!

/** Black connectors between stations joined by a free transfer. */
function paintLinks(ctx: CanvasRenderingContext2D, visible: Place[], faded: (p: Place) => boolean) {
  const sets: [Station[], boolean][] = visible.filter(p => p.parts.length > 1).map(p => [p.parts, faded(p)])
  for (const names of ALSO_LINKED[city.id] ?? []) {
    const parts = names.flatMap(n => stations.find(s => s.name === n) ?? [])
    sets.push([parts, places.some(p => p.parts.includes(parts[0]) && faded(p))])
  }
  for (const [parts, dim] of sets) {
    const spots = parts.map(s => toScreen(s.x, s.y)), links = joinUp(spots)
    ctx.globalAlpha = dim ? 0.16 : 1
    for (const [colour, w] of [['#fff', 7], ['#16181d', 3.5]] as const) {
      ctx.strokeStyle = colour
      ctx.lineWidth = w * Math.min(1, scale * 9)
      ctx.beginPath()
      for (const [a, b] of links) { ctx.moveTo(...spots[a]); ctx.lineTo(...spots[b]) }
      ctx.stroke()
    }
  }
  ctx.globalAlpha = 1
}

// ---- drawing ----
const toScreen = (x: number, y: number): XY => [(x - midX) * scale + width / 2, (y - midY) * scale + height / 2]

function pointOn(from: number, to: number, along: number): { x: number; y: number; angle: number } {
  const t = trackOf(from < to ? `${from},${to}` : `${to},${from}`)
  const total = t.dist[t.dist.length - 1]
  const d = (from < to ? along : 1 - along) * total
  let i = 1
  while (i < t.dist.length - 1 && t.dist[i] < d) i++
  const [a, b] = [t.pts[i - 1], t.pts[i]]
  const f = (d - t.dist[i - 1]) / (t.dist[i] - t.dist[i - 1] || 1)
  const angle = Math.atan2(b[1] - a[1], b[0] - a[0]) + (from < to ? 0 : Math.PI) // the way the train is heading
  return { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, angle }
}

/** Black or white, whichever is easier to read on this colour. */
function inkOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16)
  return (n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 150 ? '#16181d' : '#fff'
}

// Land, track, stations and names only change when the map moves, so each group is painted once
// and kept as a picture. Only the trains are painted on every frame.
const under = document.createElement('canvas'), over = document.createElement('canvas')
let underKey = '', overKey = '', fonts = 0
document.fonts.ready.then(() => fonts++)

/** The train you're on, or thinking about, and the stops you'd ride between. Everything else fades. */
function focus(): { trip: number; from: number; to: number } | null {
  if (riding) return riding
  return choice && { trip: choice.trip, from: choice.stop, to: trips[choice.trip].stops.length - 1 }
}

function draw() {
  const css = getComputedStyle(document.documentElement)
  const [bg, ink, soft, water, away] = ['--bg', '--ink', '--soft', '--water', '--away'].map(v => css.getPropertyValue(v))
  const ratio = canvas.width / width
  const seen = visitedNow()
  const view = [midX, midY, scale, canvas.width, canvas.height, bg, fonts, ...Object.values(focus() ?? {})].join()
  if (view !== underKey) { underKey = view; paintUnder(layer(under, ratio), bg, water, away, soft) }
  const topView = [view, picked, seen.size, scale > 0.085 && Math.floor(time / 900)].join() // line badges follow the time of day
  if (topView !== overKey) { overKey = topView; paintOver(layer(over, ratio), bg, ink, seen) }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.drawImage(under, 0, 0)
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  drawTrains(bg)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.drawImage(over, 0, 0)
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  if (walking) drawWalker()
  $('clock').textContent = clockText(time)
  $('day').textContent = !run ? '' : lengthText(elapsed()) + (challenge.limit ? ` / ${lengthText(challenge.limit)}` : challenge.id === 'full' ? ` / ${lengthText(city.record)} record` : '')
  if (run) showPace(seen.size)
  showPlace(seen.size)
  $('count').hidden = !run
  $('done').textContent = String(seen.size)
  $('total').textContent = String(total)
  $('of').hidden = !!challenge.limit
  const bar = $<HTMLProgressElement>('share')
  bar.max = challenge.limit ?? total
  bar.value = challenge.limit ? elapsed() : seen.size
}

/** How you're doing against the record. The mark on the bar is where a steady record run would be by now. */
function showPace(done: number) {
  const spent = elapsed(), pace = $('pace'), full = challenge.id === 'full', target = full ? city.record : challenge.limit ? null : top
  $('mark').hidden = target === null
  if (target) $('mark').style.left = `${Math.min(1, spent / target) * 100}%`
  let words = '', against = ''
  if (!spent) words = 'Starts with your first train'
  else if (challenge.limit) words = (spent < challenge.limit ? `${lengthText(Math.ceil((challenge.limit - spent) / 60) * 60)} left` : 'Time\'s up') + (top === null ? '' : `, your best is ${top}`)
  else if (done === total && !full) words = top !== null && spent > top ? `Your best is ${lengthText(top)}` : 'Your best yet!'
  else if (target === null) words = 'Your first try at this one'
  else if (!full) [words, against] = spent >= target ? [`${lengthText(spent - target)} over your best`, ''] : [leadText(lead(done, total, spent, target)), 'your best pace']
  else if (done === total) words = spent < city.record ? `Record beaten by ${lengthText(city.record - spent)}!` : `${lengthText(spent - city.record)} over the record`
  else if (spent >= city.record) words = `${lengthText(spent - city.record)} past the record`
  else [words, against] = [leadText(lead(done, total, spent, city.record)), 'record pace']
  if (pace.dataset.text === words) return // this runs on every frame
  pace.dataset.text = words
  pace.replaceChildren(make('b', words), ...(against ? [' ', make('i', '', 'mark'), against] : []))
}

// ---- the leaderboard ----
/** Your finishing time, or what it will be if you keep this pace. null until there's enough to go on. */
function forecast(done: number): number | null {
  const spent = elapsed()
  if (challenge.id !== 'full' || !run || !done || (done < total && spent < WARMUP)) return null
  return (spent / done) * total
}

/** Your best result on this device: seconds, or stations if the challenge has a time limit. */
const bestKey = (c: Challenge) => (key(c.id === 'full' ? 'subway-best' : `subway-best-${c.id}`))
const best = (c = challenge) => { try { return +(localStorage.getItem(bestKey(c)) ?? 0) || null } catch { return null } }

function showPlace(done: number) {
  const pace = forecast(done), text = pace === null ? '' : ordinal(placeOf(pace, city.ladder))
  if ($('place').textContent !== text) $('place').textContent = text
}

function showLadder() {
  const full = challenge.id === 'full'
  $('ranks-title').textContent = full ? 'Leaderboard' : 'Your best results'
  $('ranks-about').hidden = !full
  if (!full) {
    $('ranks-note').textContent = 'Kept on this device.'
    $('ladder').replaceChildren(...city.challenges.map(c => {
      const li = make('li', '', c === challenge ? 'rung you' : 'rung'), got = best(c)
      li.append(make('b'), label(c.name), make('time', got === null ? 'Not yet' : c.limit ? `${got} stations` : lengthText(got)))
      return li
    }))
    return $<HTMLDialogElement>('ranks').showModal()
  }
  const done = visitedNow().size, pace = forecast(done), finished = run !== null && done === total, top = best()
  type Rung = { who: string; detail: string; seconds: number; you?: boolean }
  const rungs: Rung[] = city.ladder.map(r => ({ who: r.who, detail: r.stations ? `${r.year}: ${lengthText(r.seconds)} for ${r.stations} stations` : String(r.year), seconds: r.scaled }))
  if (pace !== null) rungs.push({ who: 'You', detail: finished ? 'This run' : 'This run, if you keep up this pace', seconds: pace, you: true })
  if (top !== null && !(finished && Math.round(pace!) === top)) rungs.push({ who: 'Your best', detail: 'Finished run', seconds: top, you: true })
  rungs.sort((a, b) => a.seconds - b.seconds)
  const next = pace === null ? null : city.ladder.findLast(r => r.scaled <= pace)
  $('ranks-note').textContent = pace === null
    ? run ? 'Your place appears half an hour into your run.' : 'Start a run to see where you\'d place.'
    : `${finished ? 'You finished in' : 'You\'re on pace for'} ${ordinal(placeOf(pace, city.ladder))} place. ${next ? `Next to beat: ${next.who}, ${lengthText(pace - next.scaled)} faster.` : 'Nobody has been faster!'}`
  let place = 0
  $('ladder').replaceChildren(...rungs.map(r => {
    const extra = r.who === 'Your best' && pace !== null // only one of your rows takes a place
    if (!extra) place++
    const li = make('li', '', r.you ? 'rung you' : 'rung')
    li.append(make('b', extra ? '★' : String(place)), label(r.who, r.detail), make('time', lengthText(r.seconds)))
    return li
  }))
  $<HTMLDialogElement>('ranks').showModal()
  $('ladder').querySelector('.you')?.scrollIntoView({ block: 'nearest' })
}
$('rank').onclick = showLadder
const boxes = [...document.querySelectorAll('dialog')]
for (const box of boxes) {
  box.querySelector<HTMLElement>('[id$=-close]')!.onclick = () => box.close()
  box.onclick = e => { if (e.target === box) box.close() } // a tap outside the box
}

// ---- the challenges ----
/** Work out which stations count today. */
function setRules() {
  const goal = new Set(stations.filter(s => open.has(s.credit) && includes(challenge, s)).map(s => s.credit))
  total = goal.size
  rules = { goal: challenge.borough || challenge.routes ? goal : null, limit: challenge.limit ?? null }
  top = best()
  $<HTMLSelectElement>('what').value = challenge.id
  const shut = [...new Set(stations.filter(s => s.credit && !open.has(s.credit) && includes(challenge, s)).map(s => s.name))]
  $('say').textContent = [
    shut.length ? `Closed all day: ${shut.join(', ')}.${challenge.limit ? '' : ` You need the other ${total}.`}` : '',
    ...(days.find(d => d.date === date)!.gaps ?? []).map(g => g.line ? `No ${g.line} trains from ${clockText(g.from)} to ${clockText(g.to)}.` : `The recording is missing the ${g.lines[0] === '1' ? '1 to 7' : [...g.lines].join(', ')} trains from ${clockText(g.from)} to ${clockText(g.to)}.`),
  ].join(' ').trim()
}

/** Record attempts start at 2 AM. The short challenges are better in the morning, with more trains. */
const startTime = () => (challenge.id === 'full' ? city.start : MORNING)

/** Fit these stations on the screen. */
function show(list: Station[]) {
  const xs = list.map(s => s.x), ys = list.map(s => s.y)
  const [left, right, up, down] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  scale = Math.min((width - 40) / (right - left), (height - 40) / (down - up))
  midX = (left + right) / 2
  midY = (up + down) / 2
}

function choose(c: Challenge) {
  challenge = c
  picked = null
  setRules()
  moveTo(startTime())
  overKey = ''
  show(stations.filter(s => includes(c, s)))
  showBoard()
}
$<HTMLSelectElement>('what').onchange = e => choose(city.challenges.find(c => c.id === (e.target as HTMLSelectElement).value)!)

/** Is this run finished? */
const isOver = () => run !== null && run.boarded !== null && (challenge.limit ? run.time >= deadline(run) : run.visited.size === total)

// ---- the recap ----
const nameOf = (station: number) => stations[station].name
function lossText({ kind, from, to, trip }: Loss): string {
  if (kind === 'wait') return `Changing and waiting for the ${trips[trip!].name} at ${nameOf(from)}`
  if (kind === 'walk' || kind === 'run') return `${kind === 'run' ? 'Running' : 'Walking'} from ${nameOf(from)} to ${nameOf(to)}`
  return `The ${trips[trip!].name} from ${nameOf(from)} to ${nameOf(to)}, past stations you had`
}

let picture: File | null = null
async function showRecap() {
  const past = recap(world, moves, rules)
  if (!past) return
  const { state } = past, spent = state.time - state.boarded!, count = state.visited.size
  const whole = !challenge.limit && count === total
  const headline = `${whole ? `All ${count}` : count} ${count === 1 ? 'station' : 'stations'} in ${lengthText(spent)}`
  const parts: [string, number, string][] = [['New stations', past.collecting, '#ffd400'], ['Repeats', past.repeats, '#ff8a3c'], ['Waiting', past.waiting, '#8fb8ff'], [moves.some(m => m.kind === 'walk' && m.run) ? 'On foot' : 'Walking', past.walking, '#8bd48b']]
  const detail = `${past.trains} ${past.trains === 1 ? 'train' : 'trains'}, from ${nameOf(moves[0].kind === 'start' ? moves[0].station : 0)} to ${nameOf(state.station)}`
  $('recap-title').textContent = headline
  $('recap-detail').textContent = `${challenge.name}. ${detail}.`
  $('recap-say').textContent = ''
  const line = (parts: HTMLElement[], seconds: number) => { const li = make('li'); li.append(...parts, make('time', lengthText(seconds))); return li }
  $('split').replaceChildren(...parts.map(([name, seconds, colour]) => {
    const i = make('i')
    i.style.background = colour
    return line([i, make('span', name === 'Repeats' ? 'Riding past stations you had' : name === 'New stations' ? 'Riding to new stations' : name === 'Waiting' ? 'Changing and waiting' : name)], seconds)
  }))
  $('lost-title').hidden = !past.losses.length
  $('lost').replaceChildren(...past.losses.slice(0, 5).map(l => line([make('span', lossText(l))], l.seconds)))

  // The route, piece by piece, stopping where the run stopped.
  const legs: { colour: string | null; points: XY[] }[] = []
  let at = 0
  for (const m of moves) {
    if (m.kind === 'start') at = m.station
    else if (m.kind === 'walk') {
      const path = world.walks.get(at)!.find(w => w.to === m.to)!.path, points: XY[] = []
      for (let i = 0; i < path.length; i += 2) points.push([path[i], path[i + 1]])
      legs.push({ colour: null, points })
      at = m.to
    } else if (m.kind === 'ride') {
      const stops = trips[m.trip].stops, points: XY[] = []
      for (let i = m.from; i < m.to && stops[i + 1].arrive <= state.time; i++) {
        const [a, b] = [stops[i].station, stops[i + 1].station], pts = tracks.get(a < b ? `${a},${b}` : `${b},${a}`)!.pts
        points.push(...(a < b ? pts : [...pts].reverse()))
      }
      if (points.length) legs.push({ colour: trips[m.trip].colour, points })
      at = stops[m.to].station
    }
  }
  if (!legs.length) legs.push({ colour: null, points: [[stations[state.station].x, stations[state.station].y]] })
  await document.fonts.ready
  const c = document.createElement('canvas')
  paintPicture(c, {
    headline, detail, challenge: challenge.name, city: city.name, credit: city.credit, day: new Date(`${date}T12:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }), parts, legs, lengthText,
    land: { city: cityLand, other: otherLand, holes, lines: linePaths },
    stations: stations.filter(s => !rules.goal || rules.goal.has(s.credit)).map(s => ({ x: s.x, y: s.y, got: state.visited.has(s.credit) })),
  })
  const blob = await new Promise<Blob | null>(done => c.toBlob(done, 'image/png'))
  picture = blob && new File([blob], 'nyc-subway-challenge.png', { type: 'image/png' })
  const image = $<HTMLImageElement>('picture')
  URL.revokeObjectURL(image.src)
  if (picture) image.src = URL.createObjectURL(picture)
  image.alt = `Map of your route. ${headline}, ${detail}.`
  $('share-picture').textContent = canShare() ? 'Share picture' : 'Save picture'
  const box = $<HTMLDialogElement>('recap')
  if (!box.open) box.showModal()
  box.scrollTop = 0
}
const canShare = () => inApp || (!!picture && !!navigator.canShare?.({ files: [picture] }))

$('share-picture').onclick = async () => {
  if (!picture) return
  const text = `${$('recap-title').textContent} on the ${city.folder ? `${city.name} map of the ` : ''}NYC Subway Challenge`
  try {
    if (inApp) {
      // The apps can't share from the page itself, so save the picture and hand it to the phone.
      const [{ Share }, { Filesystem, Directory }] = await Promise.all([import('@capacitor/share'), import('@capacitor/filesystem')])
      const data = await new Promise<string>((done, no) => {
        const r = new FileReader()
        r.onload = () => done(String(r.result).split(',')[1])
        r.onerror = () => no(r.error)
        r.readAsDataURL(picture!)
      })
      const { uri } = await Filesystem.writeFile({ path: picture.name, data, directory: Directory.Cache })
      await Share.share({ title: 'NYC Subway Challenge', text, files: [uri] })
    } else if (canShare()) await navigator.share({ files: [picture], text })
    else {
      const a = document.createElement('a')
      a.href = $<HTMLImageElement>('picture').src
      a.download = picture.name
      a.click()
      $('recap-say').textContent = 'Saved to your downloads.'
    }
  } catch (err) {
    // Closing the share sheet also lands here, and that's fine.
    if (/abort|cancel/i.test(`${(err as Error).name} ${(err as Error).message}`)) return
    console.error(err)
    $('recap-say').textContent = 'The picture could not be shared. Take a screenshot instead.'
  }
}

// ---- the guide ----
function showGuide() {
  $('guide-short').hidden = run !== null
  $('guide-full').textContent = run ? 'Back to my run' : 'Explore the map first'
  $<HTMLDialogElement>('guide').showModal()
}
$('help').onclick = showGuide
$('guide').onclose = () => { try { localStorage.setItem('subway-guide', 'seen') } catch { /* private browsing */ } }
$('guide-full').onclick = () => $<HTMLDialogElement>('guide').close()
$('guide-short').onclick = () => {
  $<HTMLDialogElement>('guide').close()
  choose(city.challenges.find(c => c.id === 'hour1')!)
  const first = stations.find(s => s.name === city.first) ?? stations[0]
  picked = first.group
  scale = 0.045
  showBoard()
  keepInView(first, true)
}

/** Where you are on foot, somewhere along the route. */
function walkerAt(): { x: number; y: number } {
  const { path, dist, start, end } = walking!
  const d = Math.max(0, Math.min(1, (time - start) / (end - start))) * dist[dist.length - 1]
  let i = 1
  while (i < dist.length - 1 && dist[i] < d) i++
  const t = (d - dist[i - 1]) / (dist[i] - dist[i - 1] || 1), j = i * 2
  return { x: path[j - 2] + (path[j] - path[j - 2]) * t, y: path[j - 1] + (path[j + 1] - path[j - 1]) * t }
}

function drawWalker() {
  const at = walkerAt(), [x, y] = toScreen(at.x, at.y)
  ctx.strokeStyle = '#2b7de9'
  ctx.lineWidth = 4
  ctx.lineCap = 'round'
  ctx.setLineDash([1, 9])
  ctx.beginPath()
  const { path } = walking!
  for (let i = 0; i < path.length; i += 2) ctx.lineTo(...toScreen(path[i], path[i + 1]))
  ctx.stroke()
  ctx.setLineDash([])
  // A little person: a head and a body with a stride.
  const swing = Math.sin(time / (walking!.run ? 6 : 12)) * (walking!.run ? 8 : 5)
  for (const [colour, w] of [['#fff', 8], ['#16181d', 4]] as const) {
    ctx.strokeStyle = ctx.fillStyle = colour
    ctx.lineWidth = w
    ctx.beginPath()
    ctx.moveTo(x, y - 14)
    ctx.lineTo(x, y - 6)
    ctx.moveTo(x - swing, y + 4)
    ctx.lineTo(x, y - 6)
    ctx.lineTo(x + swing, y + 4)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(x, y - 21, w === 8 ? 6.5 : 4.5, 0, 7)
    ctx.fill()
  }
}

const trainSize = () => Math.max(4.5, Math.min(18, scale * 260))

/** Get a hidden canvas ready to paint, the same size as the visible one. */
function layer(c: HTMLCanvasElement, ratio: number): CanvasRenderingContext2D {
  c.width = canvas.width // setting the size also wipes it
  c.height = canvas.height
  const x = c.getContext('2d')!
  x.scale(ratio, ratio)
  return x
}

function paintUnder(ctx: CanvasRenderingContext2D, bg: string, water: string, away: string, soft: string) {
  ctx.fillStyle = water
  ctx.fillRect(0, 0, width, height)

  // Land, then track
  const inMetres = (paint: () => void) => {
    ctx.save()
    ctx.translate(width / 2, height / 2)
    ctx.scale(scale, scale)
    ctx.translate(-midX, -midY)
    ctx.lineCap = ctx.lineJoin = 'round'
    paint()
    ctx.restore()
  }
  inMetres(() => {
    ctx.lineWidth = 40 // closes hairline gaps where two shapes meet
    for (const [path, colour] of [[otherLand, away], [cityLand, bg]] as const) {
      ctx.fillStyle = ctx.strokeStyle = colour
      ctx.fill(path, holes ? 'evenodd' : 'nonzero')
      if (!holes) ctx.stroke(path)
    }
  })
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (scale < 0.05) {
    ctx.fillStyle = soft
    ctx.globalAlpha = 0.55
    ctx.font = `800 ${Math.max(14, Math.min(26, scale * 1000))}px Archivo, sans-serif`
    for (const b of boroughs) {
      // Manhattan is too narrow and busy for its name, so it sits beside the island.
      const narrow = b.name === 'Manhattan'
      ctx.textAlign = narrow ? 'right' : 'center'
      const [x, y] = toScreen(b.x - (narrow ? 3500 : 0), b.y)
      ctx.fillText(b.name, narrow && x > 0 ? Math.max(x, ctx.measureText(b.name).width + 6) : x, y)
    }
    ctx.globalAlpha = 1
  }
  inMetres(() => {
    const ride = focus()
    ctx.globalAlpha = ride ? 0.16 : 1
    // Each colour sits on a slightly wider pale line, so you can see which passes over which.
    for (const [colour, path] of drawing().paths) for (const [paint, w] of [[bg, 1.24], [colour, 0.76]] as const) {
      ctx.strokeStyle = paint
      ctx.lineWidth = w * stripe(scale) / scale
      if (paint !== bg || !ride) ctx.stroke(path)
    }
    if (!ride) return
    // The whole route of this train, then the part you ride on top, thicker.
    const { stops, colour } = trips[ride.trip]
    ctx.strokeStyle = colour
    for (const [from, to, alpha, wide] of [[0, stops.length - 1, 0.5, 1], [ride.from, ride.to, 1, 1.8]]) {
      ctx.globalAlpha = alpha
      ctx.lineWidth = wide * Math.min(6, 1.5 + scale * 40) / scale
      ctx.beginPath()
      for (let i = from; i < to; i++) {
        const [a, b] = [stops[i].station, stops[i + 1].station]
        trackOf(a < b ? `${a},${b}` : `${b},${a}`).pts.forEach((q, k) => (k ? ctx.lineTo(...q) : ctx.moveTo(...q)))
      }
      ctx.stroke()
    }
  })
  const ride = focus()
  if (ride) drawArrows(ctx, ride)
}

/** Arrowheads along the ride, pointing the way the train goes. They sit between stops, so no dot covers them. */
function drawArrows(ctx: CanvasRenderingContext2D, { trip, from, to }: { trip: number; from: number; to: number }) {
  const { stops } = trips[trip], size = Math.max(4, Math.min(7, scale * 130))
  let since = Infinity // pixels since the last arrow
  ctx.lineCap = ctx.lineJoin = 'round'
  for (let i = from; i < to; i++) {
    const a = stops[i].station, b = stops[i + 1].station
    const long = tracks.get(a < b ? `${a},${b}` : `${b},${a}`)!.dist.at(-1)! * scale
    const n = long < 18 || since + long / 2 < 34 ? 0 : Math.max(1, Math.floor(long / 60))
    since += long
    for (let k = 0; k < n; k++) {
      const p = pointOn(a, b, (k + 0.5) / n), [x, y] = toScreen(p.x, p.y)
      since = long / n / 2
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(p.angle)
      ctx.beginPath()
      ctx.moveTo(-size * 0.5, -size)
      ctx.lineTo(size * 0.5, 0)
      ctx.lineTo(-size * 0.5, size)
      for (const [colour, w] of [['#16181d', size * 0.55 + 3], ['#fff', size * 0.55]] as const) {
        ctx.strokeStyle = colour
        ctx.lineWidth = w
        ctx.stroke()
      }
      ctx.restore()
    }
  }
}

function drawTrains(bg: string) {
  // Trains run on the right-hand side of the line, so they don't cover the stations.
  const size = trainSize(), side = size * 0.5 + Math.min(6, scale * 100)
  const ride = focus(), mine = ride && trips[ride.trip]
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  let running = 0
  for (const t of trips) {
    const p = whereIs(t.stops, time)
    if (!p) continue
    running++
    let spot: { x: number; y: number; angle: number }
    if (p.kind === 'moving') spot = pointOn(p.from, p.to, p.along)
    else {
      // Waiting at a station: face the next stop, or away from the last one.
      const i = t.stops.findIndex(s => s.depart >= time), j = Math.max(i, 1)
      const last = i === t.stops.length - 1
      spot = pointOn(t.stops[last ? j - 1 : i].station, t.stops[last ? j : i + 1].station, last ? 1 : 0)
    }
    const at = toScreen(spot.x, spot.y)
    const x = at[0] - Math.sin(spot.angle) * side, y = at[1] + Math.cos(spot.angle) * side
    if (x < -20 || y < -20 || x > width + 20 || y > height + 20) continue
    ctx.save()
    ctx.translate(x, y)
    if (mine) {
      if (t === mine) ctx.scale(1.6, 1.6)
      else ctx.globalAlpha = 0.18
    }
    if (size < 12) ctx.rotate(spot.angle)
    ctx.fillStyle = t.colour
    ctx.strokeStyle = bg
    ctx.lineWidth = 1
    ctx.beginPath()
    const w = size < 12 ? size * 1.7 : size * 1.15
    ctx.roundRect(-w / 2, -size / 2, w, size, size * 0.28)
    ctx.fill()
    ctx.stroke()
    if (size >= 12) {
      ctx.fillStyle = inkOn(t.colour)
      ctx.font = `800 ${size * (t.letter.length > 1 ? 0.6 : 0.72)}px Archivo, sans-serif`
      ctx.fillText(t.letter, 0, size * 0.05)
    }
    ctx.restore()
  }

  canvas.dataset.running = String(running)
}

function paintOver(ctx: CanvasRenderingContext2D, bg: string, ink: string, seen: Set<number>) {
  ctx.textBaseline = 'middle'
  // Stations: a dark ring with a white middle, or yellow once collected. Free transfers are joined by a black connector.
  const size = trainSize(), dot = dotSize(scale), ring = ringSize(scale)
  const visible = places.filter(p => { const [x, y] = toScreen(p.x, p.y); return x > -60 && y > -60 && x < width + 60 && y < height + 60 })
  ctx.lineCap = ctx.lineJoin = 'round'
  const ride = focus()
  // The name each of its stops goes by. Joined stations can have several, such as Junius St and Livonia Av.
  const stopsAt = ride && new Map(trips[ride.trip].stops.slice(ride.from, ride.to + 1).map(({ station }) => [stations[station].group, stations[station].name]))
  const faded = (p: Place) => stopsAt !== null && !stopsAt.has(p.group)
  paintLinks(ctx, visible, faded)
  // Faded stations go first, so they never cover one your train stops at.
  for (const p of [...visible].sort((a, b) => +faded(b) - +faded(a))) {
    ctx.globalAlpha = faded(p) ? 0.16 : 1
    const spots = p.parts.map(s => toScreen(s.x, s.y)), on = p.group === picked
    const outline = (r: number, colour: string) => {
      ctx.fillStyle = colour
      ctx.beginPath()
      for (const s of spots) { ctx.moveTo(...s); ctx.arc(...s, r, 0, 7) }
      ctx.fill()
    }
    if (on) outline(dot + ring + 5, '#2b7de9')
    outline(dot + ring, '#16181d')
    outline(dot, '#fff')
    p.parts.forEach((s, i) => {
      const extra = rules.goal && !rules.goal.has(s.credit) // doesn't count in this challenge
      if (!seen.has(s.credit) && !extra) return
      ctx.fillStyle = extra ? '#a4a9b3' : '#ffd400'
      ctx.beginPath()
      ctx.arc(...spots[i], dot, 0, 7)
      ctx.fill()
    })
  }

  ctx.globalAlpha = 1

  // Names. Big stations go first and appear earlier, and a name is skipped if it has no room.
  const dots = visible.filter(p => !faded(p)).flatMap(p => p.parts.map(s => [...toScreen(s.x, s.y), p.group] as const))
  const used: [number, number, number, number][] = []
  const text = scale > 0.12 ? 14 : 13
  ctx.textAlign = 'left'
  ctx.lineWidth = 4
  const exit = riding ? stations[trips[riding.trip].stops[riding.to].station].group : null
  const first = (p: Place) => +(p.group === picked || p.group === exit)
  for (const p of [...visible].sort((a, b) => first(b) - first(a))) {
    const on = first(p) === 1
    if (faded(p) && !on) continue
    if (!on && scale < (stopsAt ? 0.03 : p.lines.length >= 6 ? 0.025 : p.lines.length >= 3 ? 0.04 : 0.055)) continue
    ctx.font = `${on || p.lines.length >= 6 ? 800 : 600} ${text}px Archivo, sans-serif`
    const badges = scale > 0.085 ? p.lines : [], tag = 17
    const called = stopsAt?.get(p.group), names = called ? [called] : p.names
    const w = Math.max(...names.map(n => ctx.measureText(n).width), badges.length * tag)
    const base = names.length * (text + 2) + 2, h = base + (badges.length ? tag : 0)
    const spots = p.parts.map(s => toScreen(s.x, s.y)), gap = dot + ring + 5 + (scale > 0.06 ? size * 0.9 : 0)
    const xs = spots.map(s => s[0]), ys = spots.map(s => s[1]), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
    const tries: [number, number][] = [
      [Math.max(...xs) + gap, cy - h / 2], [Math.min(...xs) - gap - w, cy - h / 2],
      [cx - w / 2, Math.min(...ys) - gap - h], [cx - w / 2, Math.max(...ys) + gap],
    ]
    const spot = tries.find(([x, y]) => !used.some(([a, b, c, d]) => x < a + c + 6 && a < x + w + 6 && y < b + d && b < y + h) &&
      !dots.some(([a, b, g]) => g !== p.group && a > x - dot - 3 && a < x + w + dot + 3 && b > y - dot - 1 && b < y + h + dot + 1)) ?? (on ? tries[0] : null)
    if (!spot) continue
    const [x, y] = spot
    used.push([x, y, w, h])
    ctx.strokeStyle = bg
    ctx.fillStyle = ink
    for (const paint of ['strokeText', 'fillText'] as const) names.forEach((n, i) => ctx[paint](n, x, y + text / 2 + 2 + i * (text + 2)))
    const idle = badges.length ? idleLines(world as GameWorld, p.group, badges.map(l => l[0]), time) : null
    badges.forEach(([letter, colour], i) => {
      ctx.globalAlpha = idle!.has(letter) ? 0.3 : 1
      ctx.fillStyle = colour
      ctx.beginPath()
      ctx.roundRect(x + i * tag, y + base, 15, 15, 4)
      ctx.fill()
      ctx.fillStyle = inkOn(colour)
      ctx.font = `800 ${letter.length > 1 ? 9 : 11}px Archivo, sans-serif`
      ctx.textAlign = 'center'
      ctx.fillText(letter, x + i * tag + 7.5, y + base + 8)
      ctx.textAlign = 'left'
    })
    ctx.globalAlpha = 1
  }
}

// ---- the run ----
/** Seconds on the challenge clock. It starts when your first train leaves. */
function elapsed(): number {
  const from = run?.boarded ?? (riding && trips[riding.trip].stops[riding.from].depart)
  return from === null ? 0 : Math.max(0, time - from)
}

/** Stations collected so far, including the ones passed on the ride under way. */
function visitedNow(): Set<number> {
  if (!run) return new Set()
  if (!riding) return run.visited
  const stops = trips[riding.trip].stops
  let at = riding.from - 1
  while (at < riding.to && stops[at + 1].arrive <= time) at++
  if (time < stops[riding.from].depart) return run.visited // still on the platform
  return new Set([...run.visited, ...newStations(world, run, riding.trip, riding.from, at)])
}

function save() {
  try {
    if (moves.length) localStorage.setItem(key('subway-run'), JSON.stringify({ date, moves, challenge: challenge.id }))
    else localStorage.removeItem(key('subway-run'))
  } catch { /* private browsing: the run just won't be remembered */ }
}

/** Set the clock and the timeline's knob. */
function moveTo(seconds: number) {
  time = seconds
  const knob = $<HTMLInputElement>('time')
  knob.value = String(time)
  knob.setAttribute('aria-valuetext', clockText(time))
}

/** Go to wherever the list of moves leads. */
function settle() {
  run = play(world, moves, rules)
  riding = walking = choice = choosingWalk = null
  only = null
  listed = 6
  if (run) {
    time = run.time
    picked = stations[run.station].group
    if (isOver()) {
      const score = challenge.limit ? run.visited.size : Math.round(run.time - run.boarded!)
      if (beats(challenge, score, top)) {
        top = score
        try { localStorage.setItem(bestKey(challenge), String(score)) } catch { /* private browsing */ }
      }
    }
  } else moveTo(Math.min(time, MIDNIGHT))
  document.body.classList.toggle('running', run !== null)
  save()
  setPlaying(false)
  if (run) keepInView(stations[run.station])
}

function startRun(group: number) {
  $('say').textContent = ''
  const station = stations.findIndex(s => s.group === group && s.credit)
  moves = [{ kind: 'start', station, time: Math.floor(time) }]
  setSpeed(300)
  scale = Math.max(scale, 0.045)
  settle()
}

function board(to: number) {
  riding = { trip: choice!.trip, from: choice!.stop, to }
  choice = null
  moves.push({ kind: 'ride', ...riding })
  $('say').textContent = ''
  save() // the ride is certain now, so a reload lands you at its end
  setPlaying(true)
}

function walkTo({ to, seconds, path }: Walk, run: boolean) {
  const dist = [0]
  for (let i = 2; i < path.length; i += 2) dist.push(dist[dist.length - 1] + Math.hypot(path[i] - path[i - 2], path[i + 1] - path[i - 1]))
  walking = { to, start: time, end: time + seconds, path, dist, run }
  choosingWalk = null
  moves.push({ kind: 'walk', to, ...(run && { run }) })
  save()
  setPlaying(true)
}

function undo() {
  moves.pop()
  if (!moves.length) picked = null
  settle()
}

function setSpeed(n: number) {
  speed = n
  $<HTMLSelectElement>('speed').value = String(n)
}

// ---- the panel ----
const make = (tag: string, text = '', cls = '') => {
  const e = document.createElement(tag)
  e.textContent = text
  e.className = cls
  return e
}
const badge = (t: Trip) => {
  const b = make('b', t.letter)
  b.style.background = t.colour
  b.style.color = inkOn(t.colour)
  return b
}
/** One line of the list. With an action it is a button, without one it is just text. */
function row(parts: HTMLElement[], action?: () => void) {
  const li = make('li'), line = make(action ? 'button' : 'div', '', 'row')
  line.append(...parts)
  if (action) line.onclick = action
  li.append(line)
  return li
}
const label = (main: string, extra = '') => {
  const s = make('span', main)
  if (extra) s.append(make('small', extra))
  return s
}
const groupName = (g: number) => places.find(p => p.group === g)!.names.join(' / ')
const changeText = (seconds: number) => (seconds ? `${lengthText(seconds)} to change` : run?.walked ? 'no change needed' : 'cross-platform change')
/** Where this train is heading from one of its stops. A train that will come back through here is going round the Loop first. */
const lastStop = (t: Trip, from: number) => city.loop && t.stops.some((s, i) => i > from && s.station === t.stops[from].station)
  ? city.loop : stations[t.stops[t.stops.length - 1].station].name

function showBoard() {
  const panel = $('board')
  panel.hidden = picked === null && !riding && !walking
  if (panel.hidden) return
  let title = '', note = '', rows: HTMLElement[] = [], buttons: [string, (() => void) | null][] = [] // a button with nothing to do is greyed out
  const here = run && stations[run.station].group

  if (riding && run) {
    const t = trips[riding.trip], exit = t.stops[riding.to], first = t.stops[riding.from]
    const next = t.stops.slice(riding.from, riding.to + 1).find(s => s.arrive > time) ?? exit
    title = time < first.depart ? `Waiting for the ${t.name}` : `On the ${t.name} to ${lastStop(t, riding.from)}`
    note = time < first.depart ? `It leaves at ${clockText(first.depart)}.` : `Next stop ${stations[next.station].name}. Getting off at ${stations[exit.station].name}, ${clockText(exit.arrive)}.`
    buttons = [['Skip ahead', () => settle()]]
  } else if (walking) {
    title = `${walking.run ? 'Running' : 'Walking'} to ${stations[walking.to].name}`
    note = `You reach the platform at ${clockText(walking.end)}.`
    buttons = [['Skip ahead', () => settle()]]
  } else if (run && picked === here && choosingWalk) {
    const from = run.station, running = choosingWalk === 'run', all = running ? runsFrom(world, from) : world.walks.get(from) ?? []
    title = `${running ? 'Run' : 'Walk'} to which station?`
    note = running ? 'Twice as fast as walking, up to half a mile. Then you need an hour to rest before you can run again. A run doesn\'t collect a station.'
      : 'Times follow real streets and include getting in and out. A walk doesn\'t collect a station.'
    rows = all.slice(0, listed).map(w => {
      const p = places.find(p => p.group === stations[w.to].group)!
      const left = new Set(p.parts.filter(s => s.credit && !run!.visited.has(s.credit) && (rules.goal?.has(s.credit) ?? true)).map(s => s.credit)).size
      const mark = make('b', left ? 'New' : '', left ? 'gain' : 'none')
      const lines = p.lines.map(l => l[0]).join(' '), saved = running ? world.walks.get(from)!.find(o => o.to === w.to)!.seconds - w.seconds : 0
      return row([mark, label(stations[w.to].name, running ? `${lines}, saves ${saved < 60 ? 'under 1m' : lengthText(saved)}` : lines), make('time', lengthText(w.seconds))], () => walkTo(w, running))
    })
    buttons = [['Back to trains', () => { choosingWalk = null; listed = 6; showBoard() }]]
    if (all.length > listed) buttons.push(['Farther', () => { listed += 6; showBoard() }])
  } else if (run && picked === here && choice) {
    const d = choice, t = trips[d.trip]
    title = `${t.name} toward ${lastStop(t, d.stop)}`
    note = `Where will you get off? Leaves at ${clockText(d.depart)}. The number is how many new stations you collect.`
    // With a time limit, show one stop past the end, for riding until time runs out.
    const end = deadline(run, d.depart), late = t.stops.findIndex((s, i) => i > d.stop && s.arrive > end)
    rows = t.stops.slice(d.stop + 1, late < 0 ? undefined : late + 1).map((s, i) => {
      const to = d.stop + 1 + i, n = newStations(world, run!, d.trip, d.stop, to).size
      return row([make('b', `+${n}`, n ? 'gain' : 'none'), label(stations[s.station].name, s.arrive > end ? 'Time runs out on the way' : ''), make('time', clockText(s.arrive))], () => board(to))
    })
    buttons = [['Back to trains', () => { choice = null; showBoard() }]]
  } else if (run && picked === here) {
    title = groupName(here!)
    const done = isOver()
    const took = run.boarded === null ? 0 : run.time - run.boarded
    const trains = done ? [] : catchable(world, run, listed + 1, only === null ? undefined : trip => trips[trip].letter === only)
    note = done
      ? challenge.limit ? `Time's up! You got ${run.visited.size} stations. ${run.visited.size === top ? 'That\'s your best so far.' : `Your best is ${top}.`}`
      : challenge.id !== 'full' ? `All ${total} stations in ${lengthText(took)}. ${Math.round(took) === top ? 'That\'s your best so far.' : `Your best is ${lengthText(top!)}.`}`
      : `All ${total} stations in ${lengthText(took)}. ${took < city.record ? `You beat the record of ${lengthText(city.record)}!` : `That's ${ordinal(placeOf(took, city.ladder))} on the leaderboard.`}`
      : trains.length ? `You are here and the clock is paused. ${only ? `Showing only the ${only}:` : 'Pick a train, or tap a line to see only its trains:'}` : only ? `No more ${only} trains here in this recording.` : challenge.limit ? 'No more trains leave before time runs out.' : 'No more trains in this recording. Undo to try another way.'
    rows = trains.slice(0, listed).map(d => {
      const t = trips[d.trip], n = newStations(world, run!, d.trip, d.stop, t.stops.length - 1).size
      return row([badge(t), label(lastStop(t, d.stop), `up to ${n} new${run!.boarded === null ? '' : d.trip === run!.lastTrip ? ', stay on this train' : `, ${changeText(timeToPlatform(world, run!, t.stops[d.stop].station))}`}`), make('time', clockText(d.depart))], () => { choice = d; showBoard(); panel.scrollTop = 0 })
    })
    if (trains.length > listed) buttons = [['Later trains', () => { listed += 6; showBoard() }]]
    if (done) buttons = [['See your recap', showRecap]]
    if (!done && challenge.limit && !trains.length && only === null) buttons.push(['Finish', () => { moves.push({ kind: 'finish' }); settle() }])
    if (!done && run.boarded !== null && world.walks.get(run.station)?.length) {
      const pick = (how: 'walk' | 'run') => () => { choosingWalk = how; listed = 6; showBoard(); panel.scrollTop = 0 }
      buttons.push(['Walk', pick('walk')])
      if (runsFrom(world, run.station).length) buttons.push(run.time < run.rested ? [`Run at ${clockText(run.rested)}`, null] : ['Run', pick('run')])
    }
  } else {
    title = groupName(picked!)
    const next = (world.departures.get(picked!) ?? []).filter(d => d.depart >= time).slice(0, 6)
    note = next.length ? (playing ? 'Next trains:' : 'Clock paused. Next trains:') : 'No more trains in this recording.'
    rows = next.map(d => row([badge(trips[d.trip]), label(lastStop(trips[d.trip], d.stop)), make('time', clockText(d.depart))]))
    if (run) buttons = [['Back to my station', () => { picked = here; keepInView(stations[run!.station]); showBoard() }]]
    else buttons = [[`Start here at ${clockText(time)}`, () => startRun(picked!)]]
  }

  // Buttons first on the free map so "Start" is easy to find; otherwise after the list.
  const actions = $('actions')
  $('name').textContent = title
  $('note').textContent = note
  $('next').replaceChildren(...rows)
  const lines = riding || walking || choice || choosingWalk ? [] : places.find(p => p.group === picked)!.lines
  const idle = lines.length ? idleLines(world as GameWorld, picked!, lines.map(l => l[0]), time) : new Map<string, number | null>()
  $('lines').replaceChildren(...lines.map(([letter, colour]) => {
    const b = badge({ letter, colour, name: letter, stops: [] })
    b.classList.toggle('off', idle.has(letter) && only !== letter)
    if (!run || picked !== here || lines.length < 2) return b
    const pick = make('button')
    pick.append(b)
    pick.ariaLabel = `Only ${letter} trains`
    pick.ariaPressed = String(only === letter)
    pick.onclick = () => { only = only === letter ? null : letter; listed = 6; showBoard() }
    return pick
  }))
  $('idle').textContent = idle.size > 3 ? `Faded lines aren't stopping here now.${run && picked === here ? ' Tap one to see when they do.' : ''}` : idle.size
    ? `Not stopping here now: ${[...idle].map(([letter, next]) => `${letter} (${next === null ? 'no more in this recording' : `next ${clockText(next)}`})`).join(', ')}.`
    : ''
  // While a train moves this runs twice a second. Keep the same buttons, or a tap that lands
  // just as they are replaced does nothing.
  while (actions.children.length > buttons.length) actions.lastChild!.remove()
  while (actions.children.length < buttons.length) actions.append(make('button'))
  buttons.forEach(([text, act], i) => {
    const b = actions.children[i] as HTMLButtonElement
    if (b.textContent !== text) b.textContent = text
    b.onclick = act
    b.disabled = !act
  })
  $('close').hidden = run !== null
}

function setPlaying(on: boolean) {
  playing = on
  $('play').textContent = on ? 'Pause' : 'Play'
  showBoard()
}

/** Slide the map if the panel would cover this station. */
function keepInView(s: Station, always = false) {
  const panel = $('board'), [sx, sy] = toScreen(s.x, s.y)
  const wide = width > 700
  const beside = !panel.hidden && panel.offsetLeft > 100 // a phone on its side: the panel is on the right
  const top = document.querySelector('header')!, below = top.offsetTop + top.offsetHeight
  const cx = beside ? panel.offsetLeft / 2 : wide ? width / 2 + 100 : width / 2
  const cy = beside ? (below + height) / 2 : panel.hidden || wide ? height / 2 : (below + panel.offsetTop) / 2
  const hidden = !panel.hidden && sy > panel.offsetTop - 30 && sx > panel.offsetLeft - 20 && sx < panel.offsetLeft + panel.offsetWidth + 20
  const underClock = sx < top.offsetLeft + top.offsetWidth + 15 && sy < below + 15
  const outside = sx < 30 || sx > width - 30 || sy < 110 || sy > height - 30
  if (!hidden && !outside && !underClock && !always) return
  midX = s.x - (cx - width / 2) / scale
  midY = s.y - (cy - height / 2) / scale
}

// ---- moving the map ----
function zoomAt(factor: number, sx = width / 2, sy = height / 2) {
  const next = Math.max(0.006, Math.min(0.4, scale * factor))
  midX += (sx - width / 2) * (1 / scale - 1 / next)
  midY += (sy - height / 2) * (1 / scale - 1 / next)
  scale = next
}

const fingers = new Map<number, XY>()
let moved = 0
const local = (e: PointerEvent | WheelEvent): XY => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]) || 1 }

canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId)
  if (!fingers.size) moved = 0
  fingers.set(e.pointerId, local(e))
})
canvas.addEventListener('pointermove', e => {
  const was = fingers.get(e.pointerId)
  if (!was) return
  const now = local(e), before = fingers.size === 2 ? spread() : 0
  fingers.set(e.pointerId, now)
  const share = 1 / fingers.size
  midX -= ((now[0] - was[0]) * share) / scale
  midY -= ((now[1] - was[1]) * share) / scale
  moved += Math.hypot(now[0] - was[0], now[1] - was[1])
  if (fingers.size === 2) {
    const [a, b] = [...fingers.values()]
    zoomAt(spread() / before, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
  }
})
canvas.addEventListener('pointerup', e => {
  const [x, y] = local(e)
  if (fingers.size === 1 && moved < 8) tap(x, y)
  fingers.delete(e.pointerId)
})
canvas.addEventListener('pointercancel', e => fingers.delete(e.pointerId))
canvas.addEventListener('wheel', e => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * 0.0015), ...local(e)) }, { passive: false })
canvas.addEventListener('keydown', e => {
  const step = 60 / scale
  if (e.key === '+' || e.key === '=') zoomAt(1.4)
  else if (e.key === '-') zoomAt(1 / 1.4)
  else if (e.key === 'ArrowLeft') midX -= step
  else if (e.key === 'ArrowRight') midX += step
  else if (e.key === 'ArrowUp') midY -= step
  else if (e.key === 'ArrowDown') midY += step
  else if (e.key === ' ' && !run) setPlaying(!playing)
  else return
  e.preventDefault()
})

/** Tapping a station stops the clock, which is how choices will work in the game. */
function tap(x: number, y: number) {
  if (riding || walking) return
  let best = 28, hit: number | null = null
  for (const s of stations) {
    const [a, b] = toScreen(s.x, s.y), d = Math.hypot(a - x, b - y)
    if (d < best) { best = d; hit = s.group }
  }
  if (hit === null && run) return
  picked = hit
  choice = choosingWalk = null
  if (hit === null) return showBoard()
  setPlaying(false)
  keepInView(stations.find(s => s.group === hit)!)
}

$('in').onclick = () => zoomAt(1.6)
$('out').onclick = () => zoomAt(1 / 1.6)
$('play').onclick = () => { if (time >= MIDNIGHT) moveTo(0); setPlaying(!playing) }
$('close').onclick = () => { picked = null; showBoard() }
$<HTMLSelectElement>('speed').onchange = e => { speed = +(e.target as HTMLSelectElement).value }
$('undo').onclick = undo
// Every city has its own map, trains and saved run, so start afresh.
$<HTMLSelectElement>('where').onchange = e => {
  const { value } = e.target as HTMLSelectElement
  remember(value)
  location.search = `?city=${value}`
}
$<HTMLSelectElement>('pick').onchange = async e => {
  const list = e.target as HTMLSelectElement
  list.disabled = true
  try { await openDay(days.find(d => d.date === list.value)!) }
  catch (err) {
    console.error(err)
    list.value = date
    $('say').textContent = 'That day did not load. Try again.'
  }
  list.disabled = false
}
let sure = 0
$('end').onclick = () => {
  // Ask twice, because a run can be hours of choices.
  if (Date.now() - sure > 4000) {
    sure = Date.now()
    $('end').textContent = 'Tap to confirm'
    setTimeout(() => { $('end').textContent = 'End run' }, 4000)
    return
  }
  sure = 0
  $('end').textContent = 'End run'
  void showRecap() // reads the moves before they go
  moves = []
  picked = null
  time = startTime()
  setSpeed(60)
  settle()
}
$<HTMLInputElement>('time').oninput = e => { moveTo(+(e.target as HTMLInputElement).value); showBoard() }

const watchSize = new ResizeObserver(() => {
  width = canvas.clientWidth
  height = canvas.clientHeight
  const ratio = Math.min(devicePixelRatio, 2)
  canvas.width = width * ratio
  canvas.height = height * ratio
})

// ---- start ----
/** Turn one day's file into trips. `shift` moves the second day's times to after the first midnight. */
const unpack = (file: [string, number[]][], shift: number): Trip[] => file.map(([route, flat]) => {
  const stops: Stop[] = []
  let last = shift
  for (let i = 0; i < flat.length; i += 3) {
    const arrive = last + flat[i + 1]
    last = arrive + flat[i + 2]
    stops.push({ station: flat[i], arrive, depart: last })
  }
  const [letter, colour, name = letter] = routes[route]
  return { letter, name, colour, stops }
})

/** Load a day's trains, the ones still out from the night before, and the day after so a run can cross midnight. */
async function openDay(day: Day) {
  const [today, tomorrow, night] = await Promise.all([load(`trips-${day.date}`), load(`trips-${day.next}`), load(`night-${day.date}`)])
  // Saved runs remember trains by their place in this list, so new kinds of train go on the end.
  trips = [...unpack(today, 0), ...unpack(tomorrow, day.nextMidnight - day.midnight), ...unpack(night, 0)]
  world = { ...world, trips, departures: buildDepartures(trips, stations) }
  date = day.date
  $<HTMLSelectElement>('pick').value = date
  open = new Set(trips.flatMap(t => t.stops.map(s => stations[s.station].credit)))
  setRules()

  findLanes()

  // Which lines really stop at each place: at least 20 times over the two days, so an odd detour doesn't count.
  const calls = new Map<number, Map<string, number>>()
  for (const t of trips) for (const s of t.stops) {
    const g = stations[s.station].group, key = `${t.letter},${t.colour}`
    if (!calls.has(g)) calls.set(g, new Map())
    calls.get(g)!.set(key, (calls.get(g)!.get(key) ?? 0) + 1)
  }
  places = [...new Set(stations.map(s => s.group))].map(group => {
    const parts = stations.filter(s => s.group === group)
    const lines = [...(calls.get(group) ?? [])].filter(([k, n]) => n >= 20 && !/^\dX/.test(k)).map(([k]) => k.split(',') as [string, string])
    lines.sort((a, b) => a[0].localeCompare(b[0]))
    const count = (n: string) => parts.filter(s => s.name === n).length
    const names = [...new Set(parts.map(s => s.name))].sort((a, b) => count(b) - count(a))
    return { group, names, parts, lines, x: parts.reduce((n, s) => n + s.x, 0) / parts.length, y: parts.reduce((n, s) => n + s.y, 0) / parts.length }
  }).sort((a, b) => b.lines.length - a.lines.length)

  endOfDay = trips.reduce((n, t) => Math.max(n, t.stops.at(-1)?.depart ?? 0), 0)
  overKey = '' // the lines at each station may differ, so repaint the names
  showBoard()
}

const dayName = (d: string) => {
  const [y, m, n] = d.split('-').map(Number)
  return new Date(y, m - 1, n).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
}

async function start() {
  let offered: City[] = [], away = ''
  // All the files must come from the same place, because they refer to each other by row number.
  const loadAll = async () => {
    // Which cities have trains today. A city drops out if its data couldn't be prepared.
    const r = await fetch(`${home}/cities.json`, { cache: 'no-cache' })
    if (!r.ok && r.status !== 404) throw new Error(`cities: ${r.status}`)
    const ready = r.ok ? await r.json() as string[] : []
    offered = CITIES.filter(c => !c.folder || ready.includes(c.id))
    if (!offered.includes(city)) { away = city.name; city = CITIES[0]; challenge = city.challenges[0]; time = city.start }
    return Promise.all([load('info', true), ...['stations', 'changes', 'tracks', 'land', 'walks'].map(n => load(n))])
  }
  let files: Awaited<ReturnType<typeof loadAll>> | null = null
  if (inApp && !sessionStorage.getItem('offline')) {
    home = SITE
    const tooSlow = new Promise<never>((_, no) => setTimeout(() => no(new Error('The website took too long')), 8000))
    try {
      files = await Promise.race([loadAll(), tooSlow])
      outdated = files[0][0].format !== FORMAT
      if (outdated) throw new Error('This app is too old for the new files')
    } catch (err) {
      console.warn(err)
      files = null
    }
  }
  sessionStorage.removeItem('offline')
  if (!files) {
    home = './data'
    offline = inApp
    files = await loadAll()
  }
  $('where').replaceChildren(...offered.map(c => {
    const o = document.createElement('option')
    o.value = c.id
    o.textContent = c.name
    return o
  }))
  $<HTMLSelectElement>('where').value = city.id
  $('guide-title').textContent = city.whole
  $('guide-about').textContent = `These are real trains from a real day in ${city.name}, sped up. Collect stations as fast as you can.`
  $('guide-note').textContent = city.note ?? ''
  $('guide-note').hidden = !city.note
  $('ranks-about').innerHTML = city.aboutRecords
  $('data-about').innerHTML = city.aboutData
  const [info, st, ch, tr, land, onFoot] = files
  routes = info[0].routes
  days = info[0].days
  stations = st.map(([name, x, y, group, credit, part]: [string, number, number, number, number, (string | string[])?]) =>
    ({ name, x, y, group, credit, ...(typeof part === 'string' ? { borough: part } : { routes: part }) }))
  world = {
    trips, stations,
    departures: new Map(),
    walks: new Map(),
    changes: new Map((ch as [number, number, number][]).map(([a, b, secs]) => [`${a},${b}`, secs])),
  }
  const addWalk = (from: number, walk: Walk) => {
    if (!world.walks.has(from)) world.walks.set(from, [])
    world.walks.get(from)!.push(walk)
  }
  for (const [a, b, seconds, both, path] of onFoot as [number, number, number, number, number[]][]) {
    addWalk(a, { to: b, seconds, path })
    if (!both) continue
    const back: number[] = []
    for (let i = path.length - 2; i >= 0; i -= 2) back.push(path[i], path[i + 1])
    addWalk(b, { to: a, seconds, path: back })
  }
  for (const list of world.walks.values()) list.sort((a, b) => a.seconds - b.seconds)
  for (const [a, b, colours, flat] of tr as [number, number, string[], number[]][]) {
    const pts: XY[] = []
    for (let i = 0; i < flat.length; i += 2) pts.push([flat[i], flat[i + 1]])
    const dist = [0]
    for (let i = 1; i < pts.length; i++) dist.push(dist[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    tracks.set(`${a},${b}`, { colours, pts, dist })
    for (const c of colours) {
      if (!linePaths.has(c)) linePaths.set(c, new Path2D())
      const path = linePaths.get(c)!
      pts.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)))
    }
  }
  const biggest = new Map<string, number>()
  for (const [name, flat] of land as [string, number[]][]) {
    const path = name ? cityLand : otherLand, outline = name === '+' || name === '~' // a piece of land, or a lake in it
    holes ||= outline
    let area = 0, sx = 0, sy = 0
    for (let i = 0; i < flat.length; i += 2) {
      if (i) path.lineTo(flat[i], flat[i + 1])
      else path.moveTo(flat[i], flat[i + 1])
      const j = (i + 2) % flat.length, cross = flat[i] * flat[j + 1] - flat[j] * flat[i + 1]
      area += cross / 2
      sx += (flat[i] + flat[j]) * cross
      sy += (flat[i + 1] + flat[j + 1]) * cross
    }
    path.closePath()
    if (name && !outline && Math.abs(area) > (biggest.get(name) ?? 0)) {
      if (biggest.has(name)) boroughs.splice(boroughs.findIndex(b => b.name === name), 1)
      biggest.set(name, Math.abs(area))
      boroughs.push({ name, x: sx / (6 * area), y: sy / (6 * area) }) // the balance point of the shape
    }
  }
  $('what').replaceChildren(...city.challenges.filter(c => stations.some(s => includes(c, s))).map(c => {
    const o = document.createElement('option')
    o.value = c.id
    o.textContent = c.name
    return o
  }))
  $('pick').replaceChildren(...[...days].reverse().map(d => {
    const o = document.createElement('option')
    o.value = d.date
    o.textContent = dayName(d.date) + (d.gaps?.length ? ' (gap)' : '')
    return o
  }))
  $('day').textContent = ''

  let kept: { date: string; moves: Move[]; challenge?: string } | null = null
  try { kept = JSON.parse(localStorage.getItem(key('subway-run')) ?? 'null') } catch { /* nothing usable was saved */ }
  challenge = city.challenges.find(c => c.id === kept?.challenge) ?? challenge
  const keptDay = days.find(d => d.date === kept?.date)
  try { await openDay(keptDay ?? days.findLast(d => !d.gaps?.length) ?? days[days.length - 1]) }
  catch (err) {
    if (home !== SITE) throw err
    // The connection dropped partway, so start again with the copy inside the app.
    sessionStorage.setItem('offline', '1')
    location.reload()
    return
  }

  watchSize.observe(canvas)
  width = canvas.clientWidth
  height = canvas.clientHeight
  show(stations)
  try {
    if (kept && keptDay) {
      moves = fitting(world, realign(world, kept.moves), rules)
      if (moves.length < Math.min(2, kept.moves.length)) throw new Error('None of the run fits')
      const lost = kept.moves.length - moves.length
      $('say').textContent = !lost ? '' : `The train data was corrected, so your last ${lost === 1 ? 'move was' : `${lost} moves were`} undone.`
      scale = Math.max(scale, 0.045)
      setSpeed(300)
      settle()
    }
  } catch {
    moves = []
    $('say').textContent = 'Your saved run no longer matches the train data, so it can\'t continue.'
  }
  if (kept && !keptDay) $('say').textContent = offline && !outdated
    ? `Your run on ${dayName(kept.date)} needs the internet. Connect and reopen the app to continue it.`
    : `Your run on ${dayName(kept.date)} is too old to continue. Pick a newer day.`
  else if (offline && !run) $('say').textContent = outdated
    ? 'Update the app to get new days. These are the ones saved in it.'
    : 'No connection, so these are the days saved in the app.'
  if (away) $('say').textContent = `${away} has no trains to play today, so here's New York. Your ${away} run is still saved.`
  if (!run) { time = startTime(); setPlaying(playing) }
  $('pick').hidden = $('what').hidden = false
  $('where').hidden = offered.length < 2
  let met = false
  try { met = !!localStorage.getItem('subway-guide') } catch { /* private browsing */ }
  if (!met && !kept) showGuide()

  let before = performance.now(), boardAt = 0
  const frame = (now: number) => {
    if (playing && !boxes.some(b => b.open)) { // an open box stops the clock
      const stop = run ? endOfDay : MIDNIGHT
      moveTo(Math.min(stop, time + (Math.min(now - before, 250) / 1000) * speed))
      if (time >= stop) setPlaying(false)
      const end = run ? deadline(run, riding ? trips[riding.trip].stops[riding.from].depart : undefined) : Infinity
      if (riding) {
        const t = trips[riding.trip], p = whereIs(t.stops, time)
        const at = p?.kind === 'moving' ? pointOn(p.from, p.to, p.along) : stations[p ? p.at : t.stops[riding.from].station]
        if (time >= t.stops[riding.from].depart) keepInView(at as Station, true)
        if (time >= Math.min(t.stops[riding.to].arrive, end)) settle()
      }
      if (walking) {
        keepInView(walkerAt() as Station, true)
        if (time >= Math.min(walking.end, end)) settle()
      }
      if ((picked !== null || riding || walking) && now - boardAt > 500) { boardAt = now; showBoard() }
    }
    before = now
    draw()
    requestAnimationFrame(frame)
  }
  moveTo(time)
  requestAnimationFrame(frame)
}

start().catch(err => {
  console.error(err)
  $('clock').textContent = 'No trains'
  $('day').textContent = 'The train data did not load. Reload the page to try again.'
})
