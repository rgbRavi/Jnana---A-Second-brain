// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createMotionApi, __resetMotionForTests } from '../../lib/motion/runtime'
import { resetPluginBudget } from '../../core/plugins/guard'
import type { PluginContext, PluginSettingsDefinition } from '../../lib/pluginApi'
import { motionPlugin } from './index'

const PID = 'jnana.motion'
let settings: PluginSettingsDefinition

beforeEach(async () => {
  vi.useFakeTimers()
  Element.prototype.animate = vi.fn(() => ({ cancel: vi.fn(), finished: new Promise(() => {}) })) as unknown as Element['animate']
  const ctx = {
    motion: createMotionApi(PID, { builtin: true }),
    ui: { registerSettings: (d: PluginSettingsDefinition) => (settings = d) },
    storage: { get: async () => ({}) },
  } as unknown as PluginContext
  await motionPlugin.init!(ctx)
})
afterEach(() => {
  __resetMotionForTests()
  resetPluginBudget(PID)
  document.body.innerHTML = ''
  vi.useRealTimers()
})

const layers = () => document.querySelectorAll(`[data-motion-layer="${PID}"]`)
const MIN = 60_000

describe('idle constellation setting', () => {
  it('shows after the chosen idle time and closes on input', () => {
    settings.onChange!({ constellation: true, constellationAfter: '1' })
    vi.advanceTimersByTime(MIN - 1)
    expect(layers()).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(layers()).toHaveLength(1)
    window.dispatchEvent(new Event('keydown'))
    vi.advanceTimersByTime(400)
    expect(layers()).toHaveLength(0)
  })

  it('turning it off mid-show closes it and stops the trigger', () => {
    settings.onChange!({ constellation: true, constellationAfter: '1' })
    vi.advanceTimersByTime(MIN)
    expect(layers()).toHaveLength(1)
    settings.onChange!({ constellation: false, constellationAfter: '1' })
    vi.advanceTimersByTime(400)
    expect(layers()).toHaveLength(0)
    vi.advanceTimersByTime(10 * MIN)
    expect(layers()).toHaveLength(0)
  })

  it('changing minutes re-arms with the new delay', () => {
    settings.onChange!({ constellation: true, constellationAfter: '10' })
    settings.onChange!({ constellation: true, constellationAfter: '1' })
    vi.advanceTimersByTime(MIN)
    expect(layers()).toHaveLength(1)
  })

  it('closes on input even if reduced motion turned on mid-show', () => {
    settings.onChange!({ constellation: true, constellationAfter: '1' })
    vi.advanceTimersByTime(MIN)
    document.documentElement.style.setProperty('--motion-scale', '0')
    window.dispatchEvent(new Event('keydown'))
    vi.advanceTimersByTime(400)
    document.documentElement.style.removeProperty('--motion-scale')
    expect(layers()).toHaveLength(0)
  })

  it('stays away while a video or recording is playing', () => {
    document.body.innerHTML = '<video></video>'
    Object.defineProperty(document.querySelector('video')!, 'paused', { get: () => false })
    settings.onChange!({ constellation: true, constellationAfter: '1' })
    vi.advanceTimersByTime(MIN)
    expect(layers()).toHaveLength(0)
  })

  it('stays away while an embed (e.g. YouTube) has focus', () => {
    document.body.innerHTML = '<iframe></iframe>'
    document.querySelector('iframe')!.focus()
    expect(document.activeElement?.tagName).toBe('IFRAME')
    settings.onChange!({ constellation: true, constellationAfter: '1' })
    vi.advanceTimersByTime(MIN)
    expect(layers()).toHaveLength(0)
  })

  it('registers the toggle and the start-after choice', () => {
    const keys = settings.fields.map((f) => f.key)
    expect(keys).toContain('constellation')
    const after = settings.fields.find((f) => f.key === 'constellationAfter')!
    expect(after.default).toBe('2')
    expect(after.options!.map((o) => o.value)).toEqual(['1', '2', '5', '10'])
  })
})
