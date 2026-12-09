// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Linking two notes draws a glowing thread from where the link was typed to
// where the link now lives: the new row under Links → Outgoing links (or the
// rail's Links button when that panel isn't showing, or the sidebar Notes link
// when the rail is hidden). If the linked note itself is on screen too, a second
// thread forks to it. A spark rides each tip; each target pulses as it lands.

import type { MotionApi } from '../../lib/motion/runtime'
import { arcPoints, type Box } from './paths'

const SVG_NS = 'http://www.w3.org/2000/svg'
const DRAW_MS = 650
const FADE_MS = 400
/** Total lifetime: draw, a short hold, fade. The layer is removed after this. */
export const THREAD_MS = DRAW_MS + 250 + FADE_MS

export function onScreen(el: Element): boolean {
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight
}

export function pick(motion: MotionApi, name: string, key?: string): HTMLElement | null {
  return motion.anchors(name, key).find(onScreen) ?? null
}

export const point = (x: number, y: number): Box => ({ left: x, top: y, width: 0, height: 0 })
export const centre = (r: DOMRect) => point(r.left + r.width / 2, r.top + r.height / 2)

/** Where the link was typed: the editor's native caret. Right after `]]` the
 *  link is a widget and the selection sits on the line element itself — a
 *  collapsed range there has no rects, so measure the node before the caret
 *  (its end), else the one after it (its start), else the line's left edge. */
export function caret(source: Element): Box | null {
  const sel = window.getSelection()
  const at = sel?.anchorNode
  if (!sel?.rangeCount || !at || !source.contains(at)) return null
  const range = sel.getRangeAt(0)
  const r = range.getClientRects()[0] ?? range.getBoundingClientRect()
  if (r && r.height > 0) return centre(r)
  if (!(at instanceof Element)) return null
  const rect = (n: Node | undefined) => {
    if (!n) return null
    if (n instanceof Element) return n.getBoundingClientRect()
    const nr = document.createRange()
    nr.selectNodeContents(n)
    return nr.getBoundingClientRect()
  }
  const before = rect(at.childNodes[sel.anchorOffset - 1])
  if (before && before.height > 0) return point(before.left + before.width, before.top + before.height / 2)
  const after = rect(at.childNodes[sel.anchorOffset])
  if (after && after.height > 0) return point(after.left, after.top + after.height / 2)
  const line = at.getBoundingClientRect()
  return line.height > 0 ? point(line.left, line.top + line.height / 2) : null
}

/** The point of `r` nearest to `p` — a thread lands on the target's facing edge. */
function nearest(r: DOMRect, p: Box): Box {
  return point(
    Math.max(r.left, Math.min(p.left, r.left + r.width)),
    Math.max(r.top, Math.min(p.top, r.top + r.height)),
  )
}

/** One thread + spark from `from` to `end`, pulsing `end` on arrival. 3 animate calls. */
function thread(motion: MotionApi, sky: SVGSVGElement, from: Box, end: HTMLElement): void {
  const e = end.getBoundingClientRect()
  const to = nearest(e, from)
  const dist = Math.hypot(to.left - from.left, to.top - from.top)
  const arc = arcPoints(from, to, 16, Math.min(120, dist * 0.25))

  const line = document.createElementNS(SVG_NS, 'path')
  line.setAttribute('d', arc.map((p, i) => `${i ? 'L' : 'M'}${from.left + p.x} ${from.top + p.y}`).join(' '))
  line.setAttribute('pathLength', '1')
  line.setAttribute('fill', 'none')
  line.setAttribute('stroke-width', '2')
  line.setAttribute('stroke-linecap', 'round')
  Object.assign(line.style, {
    stroke: 'var(--accent)',
    strokeDasharray: '1',
    strokeDashoffset: '1',
    filter: 'drop-shadow(0 0 3px var(--accent))',
  })
  const spark = document.createElementNS(SVG_NS, 'circle')
  spark.setAttribute('cx', String(from.left))
  spark.setAttribute('cy', String(from.top))
  spark.setAttribute('r', '4')
  Object.assign(spark.style, { fill: 'var(--accent)', filter: 'drop-shadow(0 0 6px var(--accent))' })
  sky.append(line, spark)

  const draw = { duration: DRAW_MS, easing: 'ease-in-out', fill: 'forwards' as const }
  motion.animate(line, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], draw)
  motion.animate(spark, arc.map((p) => ({ transform: `translate(${p.x}px, ${p.y}px)` })), draw)
  // ~8px of growth at most: 4% on a card or row, much less on something tall.
  const grow = Math.min(0.04, 8 / Math.max(e.width, e.height)).toFixed(3)
  motion.animate(end, [{ transform: 'scale(1)' }, { transform: `scale(${1 + Number(grow)})` }, { transform: 'scale(1)' }], {
    duration: 300,
    delay: DRAW_MS,
    easing: 'ease-out',
  })
}

export function linkThread(motion: MotionApi, fromId: string, toId: string): void {
  const source = pick(motion, 'editor', fromId) ?? pick(motion, 'note', fromId)
  if (!source) return
  const from = caret(source) ?? centre(source.getBoundingClientRect())

  const links =
    pick(motion, 'links.out', toId) ??
    pick(motion, 'links.outgoing') ??
    pick(motion, 'rail.links') ??
    pick(motion, 'rail') ??
    pick(motion, 'sidebar.notes')
  const note = pick(motion, 'note', toId) ?? pick(motion, 'editor', toId)
  const ends = [links, note].filter(
    (el, i, all): el is HTMLElement =>
      !!el && all.indexOf(el) === i && !el.contains(source) && !source.contains(el),
  )
  drawThreads(motion, from, ends)
}

/** Threads from `from` to each of `ends` in one overlay layer, faded and removed
 *  after THREAD_MS. ~3 animate calls per thread + 2. */
export function drawThreads(motion: MotionApi, from: Box, ends: HTMLElement[]): void {
  if (ends.length === 0) return
  const layer = motion.overlay()
  if (!layer) return
  const sky = document.createElementNS(SVG_NS, 'svg')
  sky.setAttribute('width', '100%')
  sky.setAttribute('height', '100%')
  Object.assign(sky.style, { position: 'absolute', inset: '0', overflow: 'visible' })
  layer.appendChild(sky)
  for (const end of ends) thread(motion, sky, from, end)
  motion.animate(sky, [{ opacity: 1 }, { opacity: 0 }], {
    duration: FADE_MS,
    delay: THREAD_MS - FADE_MS,
    fill: 'forwards',
  })
  // ponytail: fixed lifetime, like the runtime's clones — the layer is invisible
  // and click-through by then.
  setTimeout(() => layer.remove(), THREAD_MS)
}
