// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createMotionApi, panicMotion, __resetMotionForTests } from '../../lib/motion/runtime'
import { resetPluginBudget } from '../../core/plugins/guard'
import { showConstellation, CONSTELLATIONS, SEGMENT_MS } from './constellation'

const PID = 'jnana.motion.test'
let animateSpy: ReturnType<typeof vi.fn>
let hidden = false

beforeEach(() => {
  vi.useFakeTimers()
  animateSpy = vi.fn(() => ({ cancel: vi.fn(), finished: new Promise(() => {}) }))
  Element.prototype.animate = animateSpy as unknown as Element['animate']
  hidden = false
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
})
afterEach(() => {
  __resetMotionForTests()
  resetPluginBudget(PID)
  document.body.innerHTML = ''
  vi.useRealTimers()
})

const layers = () => document.querySelectorAll(`[data-motion-layer="${PID}"]`)

describe('idle constellation', () => {
  it('draws one layer of 5 constellations of 4–7 dots', () => {
    showConstellation(createMotionApi(PID))
    expect(layers()).toHaveLength(1)
    const svgs = layers()[0].querySelectorAll('svg')
    expect(svgs).toHaveLength(CONSTELLATIONS)
    expect(CONSTELLATIONS).toBe(5)
    for (const svg of svgs) {
      const dots = svg.querySelectorAll('circle').length
      expect(dots).toBeGreaterThanOrEqual(4)
      expect(dots).toBeLessThanOrEqual(7)
    }
  })

  it('only animates nodes inside its own layer', () => {
    document.body.innerHTML = '<main data-anchor="main">app</main>'
    showConstellation(createMotionApi(PID))
    vi.advanceTimersByTime(SEGMENT_MS)
    const layer = layers()[0]
    expect(animateSpy.mock.contexts.length).toBeGreaterThan(0)
    for (const target of animateSpy.mock.contexts) expect(layer.contains(target as Node)).toBe(true)
  })

  it('twinkles each constellation as one unit, never a single dot (no SVG child repaints)', () => {
    showConstellation(createMotionApi(PID))
    vi.advanceTimersByTime(SEGMENT_MS)
    const tags = animateSpy.mock.contexts.map((t) => (t as Element).tagName.toLowerCase())
    expect(tags).not.toContain('circle')
    expect(tags).toContain('svg')
  })

  it('a segment tick stays under 20 animate calls', () => {
    showConstellation(createMotionApi(PID))
    const before = animateSpy.mock.calls.length
    vi.advanceTimersByTime(SEGMENT_MS)
    const tick = animateSpy.mock.calls.length - before
    expect(tick).toBeGreaterThan(0)
    expect(tick).toBeLessThanOrEqual(20)
  })

  it('skips ticks while the window is hidden', () => {
    showConstellation(createMotionApi(PID))
    hidden = true
    const before = animateSpy.mock.calls.length
    vi.advanceTimersByTime(SEGMENT_MS)
    expect(animateSpy.mock.calls.length).toBe(before)
    hidden = false
    vi.advanceTimersByTime(SEGMENT_MS)
    expect(animateSpy.mock.calls.length).toBeGreaterThan(before)
  })

  it('close fades out, then removes the layer and stops ticking', () => {
    const close = showConstellation(createMotionApi(PID))
    close()
    expect(layers()).toHaveLength(1)
    vi.advanceTimersByTime(400)
    expect(layers()).toHaveLength(0)
    const after = animateSpy.mock.calls.length
    vi.advanceTimersByTime(SEGMENT_MS)
    expect(animateSpy.mock.calls.length).toBe(after)
    expect(() => close()).not.toThrow()
  })

  it('close after panic removed the layer does not throw', () => {
    const close = showConstellation(createMotionApi(PID))
    panicMotion()
    expect(layers()).toHaveLength(0)
    expect(() => close()).not.toThrow()
  })
})
