// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createMotionApi, __resetMotionForTests, type MotionApi } from '../../lib/motion/runtime'
import { resetPluginBudget } from '../../core/plugins/guard'
import { eventBus } from '../../lib/eventBus'
import { MOTION_MOMENTS } from '../../lib/motion/moments'
import { setActiveVaultId, getActiveVaultId } from '../../lib/activeVault'
import { setWorkspaceScope } from '../../hooks/useWorkspaceScope'
import {
  folderCatch,
  newNoteBeacon,
  starPop,
  tagTick,
  paneArrive,
  backFromTrash,
  contextSwitch,
  folderSlide,
  quizSparkle,
  snappedThread,
  RENDER_WAIT_MS,
} from './small'

const PID = 'jnana.motion.test'
let animateSpy: ReturnType<typeof vi.fn>
let m: MotionApi

beforeEach(() => {
  vi.useFakeTimers()
  animateSpy = vi.fn(() => ({ cancel: vi.fn(), finished: new Promise(() => {}) }))
  Element.prototype.animate = animateSpy as unknown as Element['animate']
  m = createMotionApi(PID)
})
afterEach(() => {
  __resetMotionForTests()
  resetPluginBudget(PID)
  document.body.innerHTML = ''
  vi.useRealTimers()
})

function place(html: string): HTMLElement {
  document.body.insertAdjacentHTML('beforeend', html)
  const el = document.body.lastElementChild as HTMLElement
  el.getBoundingClientRect = () =>
    ({ left: 100, top: 100, width: 200, height: 40, right: 300, bottom: 140, x: 100, y: 100 }) as DOMRect
  return el
}
const animated = () => animateSpy.mock.contexts as Element[]
const keyframes = (el: Element) => animateSpy.mock.calls[animated().indexOf(el)][0] as Keyframe[]
const layers = () => document.querySelectorAll(`[data-motion-layer="${PID}"]`)

describe('small motion effects', () => {
  it('folder catch: the destination folder row flashes', () => {
    const row = place('<div data-anchor="folder" data-anchor-key="f1"></div>')
    folderCatch(m, 'f1')
    expect(animated()).toContain(row)
    expect(String(keyframes(row)[0].outline)).toContain('2px solid')
    folderCatch(m, null) // moved to the root: nothing to flash, no throw
  })

  it('new-note beacon: glows the new card once it has rendered', () => {
    newNoteBeacon(m, 'n1')
    const card = place('<div data-anchor="note" data-anchor-key="n1"></div>')
    expect(animated()).not.toContain(card)
    vi.advanceTimersByTime(RENDER_WAIT_MS)
    expect(animated()).toContain(card)
  })

  it('star pop: overshoots when starred, shrinks softly when unstarred', () => {
    const card = place('<div data-anchor="note" data-anchor-key="n1"></div>')
    starPop(m, 'n1', true)
    expect(keyframes(card).map((k) => k.transform)).toContain('scale(1.08)')
    animateSpy.mockClear()
    starPop(m, 'n1', false)
    expect(keyframes(card).map((k) => k.transform)).toContain('scale(0.96)')
  })

  it('tag tick: a tiny wiggle on the card', () => {
    const card = place('<div data-anchor="note" data-anchor-key="n1"></div>')
    tagTick(m, 'n1')
    expect(keyframes(card).map((k) => k.transform)).toContain('rotate(-2deg)')
  })

  it('pane arrive: the pane that got the note slides in with an accent ring, after it renders', () => {
    paneArrive(m, 'n1')
    const pane = place('<div data-anchor="editor" data-anchor-key="n1"></div>')
    vi.advanceTimersByTime(RENDER_WAIT_MS)
    const first = keyframes(pane)[0]
    expect(first).toMatchObject({ transform: 'translateY(10px)' })
    expect(first).toMatchObject({ outlineOffset: '-2px' })
    expect(String(first.outline)).toContain('2px solid')
  })

  it('back from Trash: a thread to the sidebar Notes link, which pulses', () => {
    place('<main data-anchor="main"></main>')
    const notes = place('<a data-anchor="sidebar.notes"></a>')
    notes.getBoundingClientRect = () =>
      ({ left: 10, top: 300, width: 120, height: 30, right: 130, bottom: 330, x: 10, y: 300 }) as DOMRect
    backFromTrash(m)
    expect(layers()).toHaveLength(1)
    expect(animated()).toContain(notes)
  })

  it('context switch: the main area fades back in', () => {
    const main = place('<main data-anchor="main"></main>')
    contextSwitch(m)
    expect(keyframes(main)[0]).toMatchObject({ opacity: 0.55 })
  })

  it('folder slide: the moved folder settles into its new parent after it renders', () => {
    folderSlide(m, 'f1')
    const row = place('<div data-anchor="folder" data-anchor-key="f1"></div>')
    vi.advanceTimersByTime(RENDER_WAIT_MS)
    expect(keyframes(row)[0]).toMatchObject({ transform: 'translateX(-14px)' })
  })

  it('quiz sparkle: more sparks for a better score, all in its own layer', () => {
    place('<main data-anchor="main"></main>')
    quizSparkle(m, 2, 10)
    const low = document.querySelectorAll('[data-spark]').length
    document.querySelectorAll(`[data-motion-layer]`).forEach((l) => l.remove())
    quizSparkle(m, 10, 10)
    const high = document.querySelectorAll('[data-spark]').length
    expect(high).toBeGreaterThan(low)
    expect(high).toBeLessThanOrEqual(16)
    for (const t of animated()) expect(t.closest('[data-motion-layer]')).not.toBeNull()
  })

  it('snapped thread: two halves fall away from where the link was', () => {
    place('<div data-anchor="editor" data-anchor-key="a"></div>')
    snappedThread(m, 'a')
    expect(layers()[0].querySelectorAll('path')).toHaveLength(2)
    vi.advanceTimersByTime(1000)
    expect(layers()).toHaveLength(0)
  })

  it('every effect is a no-op when its target is not on screen', () => {
    for (const run of [
      () => folderCatch(m, 'x'),
      () => newNoteBeacon(m, 'x'),
      () => starPop(m, 'x', true),
      () => tagTick(m, 'x'),
      () => paneArrive(m, 'x'),
      () => backFromTrash(m),
      () => contextSwitch(m),
      () => folderSlide(m, 'x'),
      () => snappedThread(m, 'x'),
    ])
      run()
    vi.advanceTimersByTime(RENDER_WAIT_MS)
    expect(animateSpy).not.toHaveBeenCalled()
    expect(layers()).toHaveLength(0)
  })
})

describe('switch moments', () => {
  it('switching vault emits vault:switched; switching workspace scope emits workspace:scoped', () => {
    const seen: string[] = []
    const onVault = () => seen.push('vault')
    const onScope = () => seen.push('scope')
    eventBus.on('vault:switched', onVault)
    eventBus.on('workspace:scoped', onScope)
    const before = getActiveVaultId()
    setActiveVaultId('test-vault-switch')
    setWorkspaceScope('ws-test')
    setWorkspaceScope(null)
    setActiveVaultId(before)
    eventBus.off('vault:switched', onVault)
    eventBus.off('workspace:scoped', onScope)
    expect(seen).toEqual(['vault', 'scope', 'scope', 'vault'])
  })

  it('new moments are labelled, and edit events are not called switches', () => {
    expect(MOTION_MOMENTS['link:removed']).toBeTruthy()
    expect(MOTION_MOMENTS['vault:switched']).toMatch(/switch/i)
    expect(MOTION_MOMENTS['workspace:scoped']).toMatch(/switch/i)
    expect(MOTION_MOMENTS['vault:changed']).not.toMatch(/switch/i)
    expect(MOTION_MOMENTS['workspace:changed']).not.toMatch(/switch/i)
  })
})
