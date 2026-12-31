export type P = [number, number]

// Turn latitude and longitude into metres from the middle of the map (y grows downwards, like a screen).
const LAT = 40.73, LON = -73.95, M = 111320
export const mapAround = (midLat: number, midLon: number) => (lat: number, lon: number): P =>
  [Math.round((lon - midLon) * M * Math.cos((midLat * Math.PI) / 180)), Math.round((midLat - lat) * M)]
export const toXY = mapAround(LAT, LON)

/** Drop points that are within `tolerance` metres of a straight line. */
export function simplify(p: P[], tolerance: number): P[] {
  if (p.length < 3) return p
  const [a, b] = [p[0], p[p.length - 1]], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy)
  let far = 0, k = 0
  for (let i = 1; i < p.length - 1; i++) {
    const ex = p[i][0] - a[0], ey = p[i][1] - a[1]
    const d = len ? Math.abs(ex * dy - ey * dx) / len : Math.hypot(ex, ey)
    if (d > far) { far = d; k = i }
  }
  return far < tolerance ? [a, b] : [...simplify(p.slice(0, k + 1), tolerance), ...simplify(p.slice(k), tolerance).slice(1)]
}
