// The trial map's geometry: lines bend around stations they skip, and lines that share a track run side by side.
// Everything is in metres. Real positions stay put; only the drawn line moves, and only near a station it skips.
export type XY = [number, number]

const gap = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1])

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
  const kept = pts.filter((p, i) => {
    if (i === 0 || i === pts.length - 1) return true
    const [a, b] = [pts[i - 1], pts[i + 1]], back = (p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1]) < 0
    return !(back && ends.some(e => gap(p, e) < 80))
  })
  // Cut each corner twice. The ends stay where they are.
  let line = kept
  for (let round = 0; round < 2; round++) {
    line = line.flatMap((p, i): XY[] => {
      if (i === 0 || i === line.length - 1) return [p]
      const toward = (q: XY): XY => { const f = Math.min(0.25, 60 / (gap(p, q) || 1)); return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f] }
      return [toward(line[i - 1]), toward(line[i + 1])]
    })
  }
  return line
}

/** Bend a line so it stays `clear` away from each station it skips. Its two ends don't move. */
export function steer(pts: XY[], skipped: XY[], clear: number): XY[] {
  const near = skipped.filter(s => densify(pts, clear / 4).some(p => gap(p, s) < clear))
  if (!near.length) return pts
  let line = densify(pts, clear / 6)
  const [head, tail] = [line[0], line.at(-1)!]
  // Push points out of each station's circle, then pull the line smooth. Repeating the two settles on a soft curve.
  for (let round = 0; round < 60; round++) {
    line = line.map((p, i) => i === 0 || i === line.length - 1 ? p : [
      (line[i - 1][0] + 2 * p[0] + line[i + 1][0]) / 4, (line[i - 1][1] + 2 * p[1] + line[i + 1][1]) / 4] as XY)
    for (const s of near) {
      // The whole line goes round on the side it already passes, so points never split around the station.
      let at = 0
      line.forEach((p, i) => { if (gap(p, s) < gap(line[at], s)) at = i })
      const a = line[Math.max(0, at - 1)], b = line[Math.min(line.length - 1, at + 1)], long = gap(a, b) || 1
      const nx = -(b[1] - a[1]) / long, ny = (b[0] - a[0]) / long
      const side = (line[at][0] - s[0]) * nx + (line[at][1] - s[1]) * ny < 0 ? -1 : 1
      line = line.map((p, i) => {
        const d = gap(p, s)
        if (d >= clear || i === 0 || i === line.length - 1) return p
        // Slide outwards until the point is on the circle.
        const ox = p[0] - s[0], oy = p[1] - s[1], along = ox * nx * side + oy * ny * side
        const out = -along + Math.sqrt(Math.max(0, along * along + clear * clear - d * d))
        return [p[0] + nx * side * out, p[1] + ny * side * out]
      })
    }
  }
  line[0] = head
  line[line.length - 1] = tail
  return line
}

/** The same line, moved sideways by `by`. Corners are mitred, so stripes stay an even width apart. */
export function beside(pts: XY[], by: number): XY[] {
  if (!by) return pts
  const clean = pts.filter((p, i) => !i || gap(p, pts[i - 1]) > 0.01)
  const normal = (a: XY, b: XY): XY => { const d = gap(a, b) || 1; return [-(b[1] - a[1]) / d, (b[0] - a[0]) / d] }
  return clean.map((p, i) => {
    const m = i ? normal(clean[i - 1], p) : null, n = i < clean.length - 1 ? normal(p, clean[i + 1]) : null
    if (!m || !n) { const e = (m ?? n)!; return [p[0] + e[0] * by, p[1] + e[1] * by] }
    const sx = m[0] + n[0], sy = m[1] + n[1], k = Math.min(2, 2 / Math.max(0.01, sx * sx + sy * sy))
    return [p[0] + sx * k * by, p[1] + sy * k * by]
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
