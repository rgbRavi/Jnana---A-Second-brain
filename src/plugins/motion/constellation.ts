// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Idle screensaver: drifting constellations over a soft scrim. Built to be left
// running for hours — each constellation moves as ONE unit (transform/opacity
// only, compositor work), segments are chained by `every`, and nothing ticks
// while the window is hidden.

import type { MotionApi } from '../../lib/motion/runtime'

const SVG_NS = 'http://www.w3.org/2000/svg'
export const CONSTELLATIONS = 5
export const SEGMENT_MS = 8000
const FADE_IN_MS = 3000
const FADE_OUT_MS = 400
const SIZE = 220
const DRIFT = 90

const rand = (min: number, max: number) => min + Math.random() * (max - min)
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))

interface Star {
  svg: SVGSVGElement
  x: number
  y: number
  turn: number
}

/** 4–7 dots joined by one faint path, in a SIZE×SIZE box. */
function drawStar(): Star {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`)
  svg.setAttribute('width', String(SIZE))
  svg.setAttribute('height', String(SIZE))
  Object.assign(svg.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    overflow: 'visible',
    filter: 'drop-shadow(0 0 4px var(--accent))',
  })
  const n = 4 + Math.floor(Math.random() * 4)
  const pts = Array.from({ length: n }, () => [rand(16, SIZE - 16), rand(16, SIZE - 16)] as const)
  const line = document.createElementNS(SVG_NS, 'path')
  line.setAttribute('d', pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' '))
  line.setAttribute('fill', 'none')
  line.setAttribute('stroke-width', '1')
  Object.assign(line.style, { stroke: 'var(--accent)', strokeOpacity: '0.35' })
  svg.appendChild(line)
  pts.forEach(([x, y], i) => {
    const dot = document.createElementNS(SVG_NS, 'circle')
    dot.setAttribute('cx', x.toFixed(1))
    dot.setAttribute('cy', y.toFixed(1))
    dot.setAttribute('r', rand(1.5, 3).toFixed(1))
    Object.assign(dot.style, { fill: i % 2 ? 'var(--text-2)' : 'var(--accent)', opacity: '0.6' })
    svg.appendChild(dot)
  })
  const x = rand(0, Math.max(0, window.innerWidth - SIZE))
  const y = rand(0, Math.max(0, window.innerHeight - SIZE))
  return { svg, x, y, turn: rand(-8, 8) }
}

const at = (s: Star) => `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) rotate(${s.turn.toFixed(1)}deg)`

/** One segment: drift and twinkle every constellation as one unit (both on the
 *  `<svg>`, so the compositor does it — animating a child dot would repaint the
 *  whole filtered SVG every frame). 2 animate calls per constellation. */
function segment(motion: MotionApi, stars: Star[]): void {
  for (const s of stars) {
    const from = at(s)
    s.x = clamp(s.x + rand(-DRIFT, DRIFT), 0, Math.max(0, window.innerWidth - SIZE))
    s.y = clamp(s.y + rand(-DRIFT, DRIFT), 0, Math.max(0, window.innerHeight - SIZE))
    s.turn = clamp(s.turn + rand(-4, 4), -12, 12)
    const to = at(s)
    // End state in style first, so the drift holds after its animation ends.
    s.svg.style.transform = to
    motion.animate(s.svg, [{ transform: from }, { transform: to }], { duration: SEGMENT_MS, easing: 'ease-in-out' })
    motion.animate(s.svg, [{ opacity: 1 }, { opacity: 0.55 }, { opacity: 1 }], {
      duration: SEGMENT_MS / 2,
      delay: rand(0, SEGMENT_MS / 2),
      easing: 'ease-in-out',
    })
  }
}

/** Builds and starts the screensaver. Returns `close()`: fade out, remove the
 *  layer, stop ticking. Idempotent; safe after panic/unload already removed it. */
export function showConstellation(motion: MotionApi): () => void {
  const layer = motion.overlay()
  if (!layer) return () => {}
  const sky = document.createElement('div')
  Object.assign(sky.style, { position: 'absolute', inset: '0', background: 'var(--scrim)' })
  const stars = Array.from({ length: CONSTELLATIONS }, drawStar)
  for (const s of stars) {
    s.svg.style.transform = at(s)
    sky.appendChild(s.svg)
  }
  layer.appendChild(sky)
  motion.animate(sky, [{ opacity: 0 }, { opacity: 1 }], { duration: FADE_IN_MS, easing: 'ease-out' })
  segment(motion, stars)
  const stopTicks = motion.every(SEGMENT_MS, () => {
    if (!document.hidden) segment(motion, stars)
  })

  let closed = false
  return () => {
    if (closed) return
    closed = true
    stopTicks()
    sky.style.opacity = '0'
    motion.animate(sky, [{ opacity: 1 }, { opacity: 0 }], { duration: FADE_OUT_MS, easing: 'ease-in' })
    // ponytail: plain timer, not `finished` — the layer is click-through and
    // invisible by then, so a few ms either way costs nothing.
    setTimeout(() => layer.remove(), FADE_OUT_MS)
  }
}
