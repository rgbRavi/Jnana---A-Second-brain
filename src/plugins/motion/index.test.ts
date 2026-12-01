// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createMotionApi, __resetMotionForTests } from '../../lib/motion/runtime'
import { resetPluginBudget } from '../../core/plugins/guard'
import type { PluginContext, PluginSettingsDefinition } from '../../lib/pluginApi'
import { eventBus } from '../../lib/eventBus'
import { __resetMomentsForTests } from '../../lib/motion/moments'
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
  __resetMomentsForTests()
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

  it('link thread: a burst of links (rename, boot re-sync) draws one thread, not dozens', () => {
    document.body.innerHTML =
      '<div data-anchor="editor" data-anchor-key="a"></div><div data-anchor="note" data-anchor-key="b"></div>'
    for (const [sel, left] of [['editor', 400], ['note', 20]] as const) {
      ;(document.querySelector(`[data-anchor="${sel}"]`) as HTMLElement).getBoundingClientRect = () =>
        ({ left, top: 100, width: 200, height: 40, right: left + 200, bottom: 140, x: left, y: 100 }) as DOMRect
    }
    settings.onChange!({ linkThread: true })
    for (let i = 0; i < 10; i++) eventBus.emit('link:created', { fromId: 'a', toId: 'b' })
    expect(layers()).toHaveLength(1)
  })

  it.each([
    ['folderCatch', 'note:moved', { noteId: 'n1', folderId: 'f1' }, '<div data-anchor="folder" data-anchor-key="f1"></div>'],
    ['newNoteBeacon', 'note:created', { id: 'n1' }, '<div data-anchor="note" data-anchor-key="n1"></div>'],
    ['starPop', 'note:favourited', { noteId: 'n1', on: true }, '<div data-anchor="note" data-anchor-key="n1"></div>'],
    ['tagTick', 'note:tagged', { id: 'n1', tags: [] }, '<div data-anchor="note" data-anchor-key="n1"></div>'],
    ['paneArrive', 'pane:opened', { noteId: 'n1' }, '<div data-anchor="editor" data-anchor-key="n1"></div>'],
    ['backFromTrash', 'note:restored', { id: 'n1' }, '<main data-anchor="main"></main><a data-anchor="sidebar.notes"></a>'],
    ['contextSwitch', 'vault:switched', { id: 'v1' }, '<main data-anchor="main"></main>'],
    ['contextSwitch', 'workspace:scoped', { id: null }, '<main data-anchor="main"></main>'],
    ['folderSlide', 'folder:moved', { id: 'f1', parentId: null }, '<div data-anchor="folder" data-anchor-key="f1"></div>'],
    ['quizSparkle', 'quiz:completed', { total: 3, max: 4 }, '<main data-anchor="main"></main>'],
    ['snappedThread', 'link:removed', { fromId: 'n1', toId: 'n2' }, '<div data-anchor="editor" data-anchor-key="n1"></div>'],
  ])('%s plays on %s once switched on, and not before', (key, moment, payload, html) => {
    document.body.innerHTML = html
    document.querySelectorAll('[data-anchor]').forEach((el, i) => {
      ;(el as HTMLElement).getBoundingClientRect = () =>
        ({ left: 100 + i * 300, top: 100, width: 200, height: 40, right: 300 + i * 300, bottom: 140, x: 100, y: 100 }) as DOMRect
    })
    const spy = Element.prototype.animate as unknown as ReturnType<typeof vi.fn>
    eventBus.emit(moment, payload)
    vi.advanceTimersByTime(200)
    expect(spy).not.toHaveBeenCalled()
    settings.onChange!({ [key]: true })
    eventBus.emit(moment, payload)
    vi.advanceTimersByTime(200)
    expect(spy).toHaveBeenCalled()
  })

  it('bulk events (tagging 20 notes at once) play a few, not all — under the budget', () => {
    document.body.innerHTML = '<div data-anchor="note" data-anchor-key="n1"></div>'
    ;(document.querySelector('[data-anchor]') as HTMLElement).getBoundingClientRect = () =>
      ({ left: 100, top: 100, width: 200, height: 40, right: 300, bottom: 140, x: 100, y: 100 }) as DOMRect
    const spy = Element.prototype.animate as unknown as ReturnType<typeof vi.fn>
    settings.onChange!({ tagTick: true })
    for (let i = 0; i < 20; i++) eventBus.emit('note:tagged', { id: 'n1', tags: [] })
    expect(spy.mock.calls.length).toBe(1)
  })

  it('registers the toggle and the start-after choice', () => {
    const keys = settings.fields.map((f) => f.key)
    expect(keys).toContain('constellation')
    const after = settings.fields.find((f) => f.key === 'constellationAfter')!
    expect(after.default).toBe('2')
    expect(after.options!.map((o) => o.value)).toEqual(['1', '2', '5', '10'])
  })
})
