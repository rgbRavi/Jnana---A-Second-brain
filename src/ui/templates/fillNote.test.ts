// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ note: null as null | { id: string; content: string; title: string; tags: string[] }, save: vi.fn(), fill: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('../../core/notes', async (orig) => ({
  ...(await orig<object>()),
  getAllNotes: vi.fn(async () => (h.note ? [{ ...h.note }] : [])),
  saveNote: h.save,
}))
vi.mock('../../core/tags', async (orig) => ({ ...(await orig<object>()), inferTags: vi.fn(async () => []) }))
vi.mock('../../core/templates/fillSections', () => ({ fillSections: h.fill }))

import type { FillCallbacks } from '../../core/templates/fillSections'
import { renderTemplate, UNFILLED } from '../../core/templates/render'
import { eventBus } from '../../lib/eventBus'
import { heldBy, setEditHold } from '../../lib/noteEditHolds'
import { stopNoteFill, useNoteFill } from '../../lib/noteFills'
import { toast } from '../../lib/toast'
import type { AiConfig, Note } from '../../types'
import { viewStateByNote } from '../../views/notes/working/noteViewState'
import { act, renderHook } from '@testing-library/react'
import { fillNote } from './fillNote'

const rendered = renderTemplate({ fields: [], title: 'T', body: '<<ai: a>>\n<<ai: b>>\n{{cursor}}end' }, {}, new Date())
const request = { template: { name: 'T', fields: [] }, answers: {}, ...rendered }
const note = { id: 'n1', title: 'T', content: rendered.body, tags: [] } as unknown as Note
const body = (a: string, b: string) => `${a}\n${b}\nend`
const fill = () => fillNote(note, request, {} as AiConfig)
const script = (run: (cb: FillCallbacks) => Promise<void>, warnings: string[] = []) =>
  h.fill.mockImplementation(async (_r: unknown, _c: unknown, cb: FillCallbacks) => {
    await run(cb)
    return { warnings }
  })
let error: ReturnType<typeof vi.spyOn>
let info: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  h.note = { id: 'n1', title: 'T', content: rendered.body, tags: [] }
  h.save.mockReset().mockImplementation(async (n) => { h.note = n; return n })
  h.fill.mockReset()
  viewStateByNote.clear()
  error = vi.spyOn(toast, 'error')
  info = vi.spyOn(toast, 'info')
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})
const released = () => {
  expect(heldBy('n1', '')).toBeNull()
  expect(renderHook(() => useNoteFill('n1')).result.current).toBeNull()
}

describe('fillNote', () => {
  it('holds the note at once, saves each section and moves the caret', async () => {
    const saved: string[] = []
    script(async (cb) => {
      await cb.onSection(['one', undefined])
      saved.push(h.note!.content)
      await cb.onSection(['one', 'two'])
      saved.push(h.note!.content)
    }, ['careful'])
    const done = fill()
    expect(heldBy('n1', '')).toBe('fill')
    await done
    expect(saved).toEqual([body('one', UNFILLED), body('one', 'two')])
    expect(viewStateByNote.get('n1')).toMatchObject({ anchor: 8, head: 8 })
    expect(info).toHaveBeenCalledWith('careful')
    expect(error).not.toHaveBeenCalled()
    released()
  })

  it('shows the live text', async () => {
    vi.useFakeTimers()
    let finish = () => {}
    script(async (cb) => {
      cb.onText(['on', undefined])
      await new Promise<void>((r) => { finish = r })
    })
    const view = renderHook(() => useNoteFill('n1'))
    let done!: Promise<void>
    await act(async () => { done = fill() })
    await act(() => vi.advanceTimersByTimeAsync(100))
    expect(view.result.current).toEqual({ text: body('on', UNFILLED), done: 0, total: 2 })
    finish()
    await act(async () => { await vi.advanceTimersByTimeAsync(100); await done })
    expect(view.result.current).toBeNull()
  })

  it('keeps the partial text when stopped', async () => {
    script(async (cb) => {
      cb.onText(['par', undefined])
      stopNoteFill('n1')
      expect(cb.signal.aborted).toBe(true)
      await cb.onSection(['par', undefined])
    })
    await fill()
    expect(h.note!.content).toBe(body('par', UNFILLED))
    expect(viewStateByNote.get('n1')).toMatchObject({ anchor: 'par'.length + UNFILLED.length + 2 })
    released()
  })

  it('stops and keeps a change made from outside', async () => {
    script(async (cb) => {
      h.note = { ...h.note!, content: 'renamed [[link]]' }
      await cb.onSection(['one', undefined])
      expect(cb.signal.aborted).toBe(true)
      await cb.onSection(['one', 'two'])
    })
    await fill()
    expect(h.save).not.toHaveBeenCalled()
    expect(h.note!.content).toBe('renamed [[link]]')
    expect(info).toHaveBeenCalledWith('The note changed, so AI stopped filling it.')
    released()
  })

  it('cancels at once and saves nothing when the note is trashed', async () => {
    script(async (cb) => {
      h.note = null
      eventBus.emit('note:deleted', { id: 'n1' })
      expect(cb.signal.aborted).toBe(true)
      await cb.onSection(['par', undefined])
    })
    await fill()
    expect(h.save).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
    released()
  })

  it('aborts silently when the note is gone at save time', async () => {
    script(async (cb) => {
      h.note = null
      await cb.onSection(['one', undefined])
      expect(cb.signal.aborted).toBe(true)
    })
    await fill()
    expect(h.save).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    released()
  })

  it('waits for a pane to let go', async () => {
    vi.useFakeTimers()
    script(async (cb) => cb.onSection(['one', undefined]))
    setEditHold('n1', 'pane-1', 'pane', true)
    const done = fill()
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.save).not.toHaveBeenCalled()
    setEditHold('n1', 'pane-1', 'pane', false)
    await vi.advanceTimersByTimeAsync(600)
    await done
    expect(h.note!.content).toBe(body('one', UNFILLED))
    released()
  })

  it('gives up after 20 tries', async () => {
    vi.useFakeTimers()
    script(async (cb) => cb.onSection(['one', undefined]))
    setEditHold('n1', 'pane-1', 'pane', true)
    const done = fill()
    await vi.advanceTimersByTimeAsync(11_000)
    await done
    expect(error).toHaveBeenCalledWith("Couldn't save what AI wrote.")
    expect(h.save).not.toHaveBeenCalled()
    setEditHold('n1', 'pane-1', 'pane', false)
    released()
  })

  it('says so when the save fails', async () => {
    h.save.mockRejectedValue('disk')
    script(async (cb) => {
      await cb.onSection(['one', undefined])
      expect(cb.signal.aborted).toBe(true)
    })
    await fill()
    expect(error).toHaveBeenCalledWith("Couldn't save what AI wrote.")
    released()
  })

  it('reports a model error once, keeps the finished section and never rejects', async () => {
    script(async (cb) => {
      await cb.onSection(['one', undefined])
      throw new Error('boom')
    })
    await expect(fill()).resolves.toBeUndefined()
    expect(error).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledWith("AI couldn't fill the rest of the note: boom")
    expect(h.note!.content).toBe(body('one', UNFILLED))
    released()
  })
})
