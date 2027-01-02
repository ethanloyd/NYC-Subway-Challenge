// How the map's lines are drawn: they bend around stations they skip, and lines that share a track run side by side.
// Everything is in metres. Stations stay in their real places; only the drawn line moves, and only where it has to.
export type XY = [number, number]

const gap = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1])
const ease = (t: number) => { const k = Math.max(0, Math.min(1, t)); return k * k * (3 - 2 * k) }

/** Add points so that no two are further apart than `step`. */
export function densify(pts: XY[], step: number): XY[] {
  const out: XY[] = [pts[0]]
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]], n = Math.max(1, Math.ceil(gap(a, b) / step))
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n])
  }
  return out
}

/** Round the corners off a track, after dropping the points that double back beside a station. */
export function soften(pts: XY[]): XY[] {
  const ends = [pts[0], pts.at(-1)!]
  let line = pts.filter((p, i) => {
    if (i === 0 || i === pts.length - 1) return true
    const [a, b] = [pts[i - 1], pts[i + 1]], back = (p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1]) < 0
    return !(back && ends.some(e => gap(p, e) < 150))
  })
  // Cut each corner twice. The ends stay where they are.
  for (let round = 0; round < 2; round++) {
    line = line.flatMap((p, i): XY[] => {
      if (i === 0 || i === line.length - 1) return [p]
      const toward = (q: XY): XY => { const f = Math.min(0.25, 60 / (gap(p, q) || 1)); return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f] }
      return [toward(line[i - 1]), toward(line[i + 1])]
    })
  }
  return line
}

/** Bend a line so it stays `clear` away from each station it skips. It passes them all on the same side, and keeps
 *  its distance between them, so an express runs beside the local instead of weaving. Its two ends don't move,
 *  so a station right beside one of them can't be avoided. */
export function steer(pts: XY[], skipped: XY[], clear: number): XY[] {
  if (!skipped.length) return pts
  const far = [0]
  for (let i = 1; i < pts.length; i++) far.push(far[i - 1] + gap(pts[i], pts[i - 1]))
  const long = far.at(-1)!
  clear = Math.min(clear, long * 0.22) // a short hop has no room for a wide bend
  // How far along the line each station is, and how far to its side. Sideways is measured the way `beside` does.
  const near = skipped.map(s => {
    let best = { d: Infinity, at: 0, off: 0 }
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1
      const t = Math.max(0, Math.min(1, ((s[0] - a[0]) * dx + (s[1] - a[1]) * dy) / (l * l)))
      const px = s[0] - a[0] - t * dx, py = s[1] - a[1] - t * dy, d = Math.hypot(px, py)
      if (d < best.d) best = { d, at: far[i - 1] + t * l, off: d * (px * -dy + py * dx < 0 ? -1 : 1) }
    }
    return best
  })
  const close = near.filter(s => s.d < clear && s.at > clear && long - s.at > clear).sort((a, b) => a.at - b.at)
  if (!close.length) return pts
  const ramp = Math.min(long / 2, clear * 3)
  const line = densify(pts, Math.max(8, Math.min(clear / 3, long / 12)))
  const along = [0]
  for (let i = 1; i < line.length; i++) along.push(along[i - 1] + gap(line[i], line[i - 1]))
  let best: XY[] = pts, least = Infinity
  for (const side of [1, -1]) {
    const marks = close.map(s => ({ at: s.at, off: s.off + side * clear }))
    const shift = (d: number): number => {
      const i = marks.findIndex(m => m.at >= d)
      // The line leaves its real path as it pulls away from one end, and is back on it by the other.
      const ends = Math.min(ease(d / Math.min(ramp, marks[0].at || 1)), ease((long - d) / Math.min(ramp, long - marks.at(-1)!.at || 1)))
      if (i === 0) return marks[0].off * ends
      if (i < 0) return marks.at(-1)!.off * ends
      const [a, b] = [marks[i - 1], marks[i]]
      return (a.off + (b.off - a.off) * ease((d - a.at) / (b.at - a.at || 1))) * ends
    }
    let moved = beside(line, along.map(shift))
    // Pull it smooth, which undoes any little loop where the line was pushed towards the inside of a bend.
    for (let round = 0; round < 6; round++) moved = moved.map((p, i) => i === 0 || i === moved.length - 1 ? p
      : [(moved[i - 1][0] + 2 * p[0] + moved[i + 1][0]) / 4, (moved[i - 1][1] + 2 * p[1] + moved[i + 1][1]) / 4])
    // Keep the side that stays clearest of every station, and then the one that moves least.
    const cost = near.filter(s => close.includes(s) || s.d >= clear).map(s => skipped[near.indexOf(s)]).reduce((n, s) => n + Math.max(0, clear - Math.min(...moved.map(p => gap(p, s)))), 0) * 20 +
      marks.reduce((n, m) => n + Math.abs(m.off), 0) / marks.length + (side < 0 ? clear * 0.2 : 0)
    if (cost < least) { least = cost; best = moved }
  }
  return best
}

/** The same line, moved sideways: by one distance, or by a different one at each point. Corners are mitred, so
 *  stripes stay an even width apart. */
export function beside(pts: XY[], by: number | number[]): XY[] {
  if (!by) return pts
  const normal = (a: XY, b: XY): XY | null => { const d = gap(a, b); return d > 0.01 ? [-(b[1] - a[1]) / d, (b[0] - a[0]) / d] : null }
  return pts.map((p, i): XY => {
    const d = typeof by === 'number' ? by : by[i]
    const m = i ? normal(pts[i - 1], p) : null, n = i < pts.length - 1 ? normal(p, pts[i + 1]) : null
    if (!m || !n) { const e = m ?? n ?? [0, 0]; return [p[0] + e[0] * d, p[1] + e[1] * d] }
    const sx = m[0] + n[0], sy = m[1] + n[1], k = Math.min(2, 2 / Math.max(0.01, sx * sx + sy * sy))
    return [p[0] + sx * k * d, p[1] + sy * k * d]
  })
}

/** The shortest set of links that joins every point, as pairs of row numbers. */
export function joinUp(spots: XY[]): [number, number][] {
  const links: [number, number][] = [], inside = [0]
  while (inside.length < spots.length) {
    let best: [number, number] = [0, 0], d = Infinity
    for (const a of inside) spots.forEach((s, b) => { if (!inside.includes(b) && gap(spots[a], s) < d) { d = gap(spots[a], s); best = [a, b] } })
    links.push(best)
    inside.push(best[1])
  }
  return links
}
