// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Ten small Jnana Motion effects. Each answers "did that happen?" or "where did
// that go?" in one or a few animate calls, and is a no-op when its target isn't
// on screen. Real UI always springs back (the runtime forces `fill: 'none'`).

import type { MotionApi } from '../../lib/motion/runtime'
import { caret, centre, drawThreads, pick } from './linkThread'

const SVG_NS = 'http://www.w3.org/2000/svg'
/** A note/pane/folder row that the event just created or moved re-renders a
 *  beat later; look for it after this. */
export const RENDER_WAIT_MS = 150

const later = (fn: () => void) => setTimeout(fn, RENDER_WAIT_MS)
/** WAAPI keyframes want a concrete colour, not `var()`. */
const accent = () => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || 'currentColor'

/** 1. A note moved into a folder: that folder's row catches it. */
export function folderCatch(motion: MotionApi, folderId: string | null | undefined): void {
  if (!folderId) return
  const row = pick(motion, 'folder', folderId)
  if (!row) return
  motion.animate(
    row,
    [
      { transform: 'scale(1)', outline: `2px solid ${accent()}`, outlineOffset: '-2px' },
      { transform: 'scale(1.05)', offset: 0.35 },
      { transform: 'scale(1)', outline: '2px solid transparent', outlineOffset: '-2px' },
    ],
    { duration: 420, easing: 'ease-out' },
  )
}

/** 2. A new note: its card glows once, so you can spot where it landed. */
export function newNoteBeacon(motion: MotionApi, noteId: string): void {
  later(() => {
    const card = pick(motion, 'note', noteId)
    if (!card) return
    motion.animate(card, [{ boxShadow: `0 0 0 0 ${accent()}` }, { boxShadow: '0 0 0 12px transparent' }], {
      duration: 800,
      easing: 'ease-out',
    })
  })
}

/** 3. Starred: an overshoot pop. Unstarred: a soft shrink. */
export function starPop(motion: MotionApi, noteId: string, on: boolean): void {
  const card = pick(motion, 'note', noteId)
  if (!card) return
  const frames = on
    ? ['scale(1)', 'scale(1.08)', 'scale(0.98)', 'scale(1)']
    : ['scale(1)', 'scale(0.96)', 'scale(1)']
  motion.animate(card, frames.map((transform) => ({ transform })), {
    duration: on ? 380 : 220,
    easing: 'ease-out',
  })
}

/** 4. Tags saved: a tiny wiggle. */
export function tagTick(motion: MotionApi, noteId: string): void {
  const card = pick(motion, 'note', noteId)
  if (!card) return
  motion.animate(card, ['rotate(0deg)', 'rotate(-2deg)', 'rotate(2deg)', 'rotate(0deg)'].map((transform) => ({ transform })), {
    duration: 300,
    easing: 'ease-in-out',
  })
}

// Rings are outlines, not inset shadows: an outline paints above the element's
// children, so an opaque editor/row background can't hide it.

/** 5. A note opened onto the Desk: the pane that received it slides in
 *  inside a fading accent ring, so your eye goes to the right split. */
export function paneArrive(motion: MotionApi, noteId: string): void {
  later(() => {
    const pane = pick(motion, 'editor', noteId)
    if (!pane) return
    motion.animate(
      pane,
      [
        { opacity: 0.4, transform: 'translateY(10px)', outline: `2px solid ${accent()}`, outlineOffset: '-2px' },
        { opacity: 1, transform: 'none', offset: 0.45 },
        { opacity: 1, transform: 'none', outline: '2px solid transparent', outlineOffset: '-2px' },
      ],
      { duration: 700, easing: 'ease-out' },
    )
  })
}

/** 6. Restored from Trash: a thread back to the sidebar Notes link. */
export function backFromTrash(motion: MotionApi): void {
  const source = pick(motion, 'trash') ?? pick(motion, 'main')
  const notes = pick(motion, 'sidebar.notes')
  if (!source || !notes) return
  drawThreads(motion, centre(source.getBoundingClientRect()), [notes])
}

/** 7. Switched vault or workspace scope: the content fades back in. */
export function contextSwitch(motion: MotionApi): void {
  const main = pick(motion, 'main')
  if (!main) return
  motion.animate(main, [{ opacity: 0.55 }, { opacity: 1 }], { duration: 320, easing: 'ease-out' })
  const sidebar = pick(motion, 'sidebar')
  if (sidebar) motion.animate(sidebar, [{ opacity: 0.7 }, { opacity: 1 }], { duration: 320, easing: 'ease-out' })
}

/** 8. A folder moved: its row settles into its new parent. */
export function folderSlide(motion: MotionApi, folderId: string): void {
  later(() => {
    const row = pick(motion, 'folder', folderId)
    if (!row) return
    motion.animate(
      row,
      [
        { transform: 'translateX(-14px)', opacity: 0.5 },
        { transform: 'translateX(3px)', opacity: 1, offset: 0.7 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 360, easing: 'ease-out' },
    )
  })
}

/** 9. Quiz finished: a sparkle burst that grows with the score (6–16 sparks). */
export function quizSparkle(motion: MotionApi, total: number, max: number): void {
  const ratio = max > 0 ? Math.max(0, Math.min(1, total / max)) : 0
  const main = pick(motion, 'main')
  const at = main
    ? centre(main.getBoundingClientRect())
    : { left: window.innerWidth / 2, top: window.innerHeight / 2, width: 0, height: 0 }
  const layer = motion.overlay()
  if (!layer) return
  const n = 6 + Math.round(ratio * 10)
  const colours = ['var(--accent)', 'var(--success)', 'var(--star)']
  for (let i = 0; i < n; i++) {
    const spark = document.createElement('div')
    spark.dataset.spark = ''
    Object.assign(spark.style, {
      position: 'absolute',
      left: `${at.left - 3}px`,
      top: `${at.top - 3}px`,
      width: '6px',
      height: '6px',
      borderRadius: '50%',
      background: colours[i % colours.length],
    })
    layer.appendChild(spark)
    const angle = (i / n) * Math.PI * 2 + Math.random() * 0.4
    const reach = 60 + ratio * 120 + Math.random() * 30
    motion.animate(
      spark,
      [
        { transform: 'translate(0, 0) scale(1)', opacity: 1 },
        { transform: `translate(${Math.cos(angle) * reach}px, ${Math.sin(angle) * reach}px) scale(0.2)`, opacity: 0 },
      ],
      { duration: 700 + Math.random() * 300, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'forwards' },
    )
  }
  setTimeout(() => layer.remove(), 1100)
}

/** 10. A [[link]] removed by an edit: a short thread snaps where you typed. */
export function snappedThread(motion: MotionApi, fromId: string): void {
  const source = pick(motion, 'editor', fromId) ?? pick(motion, 'note', fromId)
  if (!source) return
  const at = caret(source) ?? centre(source.getBoundingClientRect())
  const layer = motion.overlay()
  if (!layer) return
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('width', '100%')
  svg.setAttribute('height', '100%')
  Object.assign(svg.style, { position: 'absolute', inset: '0', overflow: 'visible' })
  layer.appendChild(svg)
  for (const side of [-1, 1]) {
    const half = document.createElementNS(SVG_NS, 'path')
    half.setAttribute('d', `M${at.left + side * 2} ${at.top} L${at.left + side * 34} ${at.top}`)
    half.setAttribute('fill', 'none')
    half.setAttribute('stroke-width', '2')
    half.setAttribute('stroke-linecap', 'round')
    // Each half pivots on its broken end.
    Object.assign(half.style, {
      stroke: 'var(--danger)',
      transformBox: 'fill-box',
      transformOrigin: side < 0 ? 'right center' : 'left center',
    })
    svg.appendChild(half)
    motion.animate(
      half,
      [
        { transform: 'none', opacity: 1 },
        { transform: `translate(${side * 6}px, 34px) rotate(${side * 35}deg)`, opacity: 0 },
      ],
      { duration: 650, delay: 120, easing: 'ease-in', fill: 'forwards' },
    )
  }
  setTimeout(() => layer.remove(), 900)
}
