// Draws the picture you can share after a run: the route on a map, with the result.
export interface Picture {
  /** Such as "43 stations". */
  headline: string
  detail: string
  challenge: string
  day: string
  city: string
  credit: string
  parts: [name: string, seconds: number, colour: string][]
  land: { city: Path2D; other: Path2D; /** Lakes are cut out of the city's land. */ holes: boolean; lines: Map<string, Path2D> }
  legs: { colour: string | null; points: [number, number][] }[] // no colour means on foot
  stations: { x: number; y: number; got: boolean }[]
  lengthText: (seconds: number) => string
}
const W = 1080, H = 1350, TOP = 250, FOOT = 1060
const YELLOW = '#ffd400', DARK = '#16181d', SOFT = '#c3c6cd'

export function paintPicture(canvas: HTMLCanvasElement, p: Picture) {
  canvas.width = W
  canvas.height = H
  const c = canvas.getContext('2d')!
  const font = (weight: number, size: number) => { c.font = `${weight} ${size}px Archivo, sans-serif` }
  /** Write text, shrinking it if it would run off the picture. */
  const write = (text: string, x: number, y: number, weight: number, size: number, colour: string, room = W - 120) => {
    font(weight, size)
    const wide = c.measureText(text).width
    if (wide > room) font(weight, size * room / wide)
    c.fillStyle = colour
    c.fillText(text, x, y)
  }

  // The map, fitted around the route.
  const pts = p.legs.flatMap(l => l.points), xs = pts.map(q => q[0]), ys = pts.map(q => q[1])
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const scale = Math.min((W - 160) / Math.max(right - left, 4000), (FOOT - TOP - 130) / Math.max(bottom - top, 4000))
  c.fillStyle = '#a9d3ea'
  c.fillRect(0, 0, W, H)
  c.save()
  c.translate(W / 2, (TOP + FOOT) / 2)
  c.scale(scale, scale)
  c.translate(-(left + right) / 2, -(top + bottom) / 2)
  c.lineCap = c.lineJoin = 'round'
  c.lineWidth = 40
  for (const [path, colour] of [[p.land.other, '#e3e4df'], [p.land.city, '#f7f6f1']] as const) {
    c.fillStyle = c.strokeStyle = colour
    c.fill(path, p.land.holes ? 'evenodd' : 'nonzero')
    if (!p.land.holes) c.stroke(path)
  }
  c.globalAlpha = 0.25
  c.lineWidth = 4 / scale
  for (const [colour, path] of p.land.lines) { c.strokeStyle = colour; c.stroke(path) }
  c.globalAlpha = 1
  const trace = (points: [number, number][]) => { c.beginPath(); points.forEach(q => c.lineTo(...q)); c.stroke() }
  for (const { points } of p.legs) { c.strokeStyle = '#fff'; c.lineWidth = 18 / scale; trace(points) }
  for (const { colour, points } of p.legs) {
    c.strokeStyle = colour ?? '#2b7de9'
    c.lineWidth = (colour ? 11 : 7) / scale
    c.setLineDash(colour ? [] : [1 / scale, 13 / scale])
    trace(points)
  }
  c.setLineDash([])
  const dot = Math.max(3.5, Math.min(9, scale * 200)) / scale
  for (const s of p.stations) {
    c.beginPath()
    c.arc(s.x, s.y, s.got ? dot : dot * 0.6, 0, 7)
    c.fillStyle = s.got ? YELLOW : '#fff'
    c.strokeStyle = s.got ? DARK : '#8b909b'
    c.lineWidth = dot * 0.45
    c.fill()
    c.stroke()
  }
  c.restore()

  // Start and finish flags.
  c.textBaseline = 'middle'
  const at = ([x, y]: [number, number]) => [W / 2 + (x - (left + right) / 2) * scale, (TOP + FOOT) / 2 + (y - (top + bottom) / 2) * scale]
  const [sx, sy] = at(pts[0]), [ex, ey] = at(pts.at(-1)!)
  const near = Math.abs(sy - ey) < 50 && Math.abs(sx - ex) < 170
  for (const [text, x, y] of [['Start', sx, sy], ['Finish', ex, near ? ey + (ey < sy ? -50 : 50) : ey]] as [string, number, number][]) {
    font(800, 26)
    const w = c.measureText(text).width + 24, bx = x + 20 + w > W - 10 ? x - 20 - w : x + 20
    const by = Math.max(TOP + 30, Math.min(FOOT - 30, y))
    c.fillStyle = DARK
    c.beginPath()
    c.roundRect(bx, by - 21, w, 42, 10)
    c.fill()
    c.fillStyle = '#fff'
    c.fillText(text, bx + 12, by + 1)
  }

  // The words above and below.
  c.fillStyle = DARK
  c.fillRect(0, 0, W, TOP)
  c.fillRect(0, FOOT, W, H - FOOT)
  c.textBaseline = 'alphabetic'
  write(`${p.city === 'New York' ? 'NYC Subway Challenge' : p.city}: ${p.challenge}`, 60, 70, 800, 32, YELLOW)
  write(p.headline, 60, 155, 800, 80, '#fff')
  write(p.detail, 60, 212, 600, 34, SOFT)
  const sum = p.parts.reduce((n, q) => n + q[1], 0) || 1
  let x = 60
  p.parts.forEach(([name, seconds, colour], i) => {
    const w = (seconds / sum) * (W - 120), column = 60 + i * 245
    c.fillStyle = colour
    c.fillRect(x, FOOT + 40, w, 26)
    c.fillRect(column, FOOT + 100, 20, 20)
    x += w
    write(name, column + 30, FOOT + 118, 600, 26, SOFT, 200)
    write(p.lengthText(seconds), column, FOOT + 165, 800, 40, '#fff', 230)
  })
  write(`Real trains from ${p.day}. Play at ethanloyd.github.io/NYC-Subway-Challenge`, 60, FOOT + 222, 600, 25, '#fff')
  write(p.credit, 60, FOOT + 260, 400, 21, SOFT)
}
