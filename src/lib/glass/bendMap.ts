// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

/** Maps are drawn at this fraction of the surface: full size cuts scrolling from 60 to about 25 fps. */
export const MAP_SCALE = 0.5
/** Width in px of the bending band. The filter's scale equals it, so the largest shift is half of it. */
export const EDGE = 20

export function edgeFor(w: number, h: number): number {
  return Math.min(EDGE, Math.floor(Math.min(w, h) / 2))
}

/** By engine, not `@supports`: WebKit claims SVG filters in `backdrop-filter`, then draws nothing. */
export function canBend(ua: string = navigator.userAgent): boolean {
  return /Chrome\//.test(ua)
}

/** RGBA displacement map of a rounded rectangle: R and G hold the x and y shift,
 *  128 is none. Each edge samples from further inside. */
export function bendPixels(w: number, h: number, radius: number, edge: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4)
  // At least `edge`, so square corners don't crease along the diagonal.
  const r = Math.min(Math.max(radius, edge), Math.min(w, h) / 2)
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const px = x + 0.5 - w / 2
      const py = y + 0.5 - h / 2
      const qx = Math.abs(px) - (w / 2 - r)
      const qy = Math.abs(py) - (h / 2 - r)
      let d: number
      let nx = 0
      let ny = 0
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy)
        d = r - len
        nx = qx / len
        ny = qy / len
      } else {
        d = r - Math.max(qx, qy)
        if (qx > qy) nx = 1
        else ny = 1
      }
      const k = d < edge ? (1 - Math.max(d, 0) / edge) ** 2 : 0
      data[i] = 128 - Math.sign(px) * nx * k * 127
      data[i + 1] = 128 - Math.sign(py) * ny * k * 127
      data[i + 2] = 128
      data[i + 3] = 255
    }
  }
  return data
}
