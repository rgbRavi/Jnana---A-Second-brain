// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderHook, act, cleanup } from '@testing-library/react'
import type { Note } from '../types'

vi.mock('../core/notes', () => ({ getNote: vi.fn(async (id: string) => ({ id, title: 'T', content: '', tags: [] })) }))
vi.mock('../core/mirror', () => ({
  mirrorNote: vi.fn(() => Promise.resolve()),
  unmirrorNote: vi.fn(() => Promise.resolve()),
  remirror: vi.fn(() => Promise.resolve()),
  startupMirror: vi.fn(() => Promise.resolve()),
}))

import { mirrorNote, unmirrorNote, remirror, startupMirror } from '../core/mirror'
import { eventBus } from '../lib/eventBus'
import { setGeneralSettings } from './useGeneralSettings'
import { useMarkdownMirror } from './useMarkdownMirror'

const note = { id: 'n1', title: 'T', content: '', tags: [] } as unknown as Note

afterEach(() => {
  cleanup()
  setGeneralSettings({ mirrorDir: null })
  vi.clearAllMocks()
})

describe('useMarkdownMirror', () => {
  it('mirrors saves and deletes only while a folder is set', () => {
    setGeneralSettings({ mirrorDir: null })
    renderHook(() => useMarkdownMirror())
    eventBus.emit('note:saved', note)
    expect(mirrorNote).not.toHaveBeenCalled()

    act(() => setGeneralSettings({ mirrorDir: 'D:/m' }))
    eventBus.emit('note:saved', note)
    expect(mirrorNote).toHaveBeenCalledWith('D:/m', note)

    eventBus.emit('note:deleted', { id: 'n1' })
    expect(unmirrorNote).toHaveBeenCalledWith('D:/m', 'n1')

    act(() => setGeneralSettings({ mirrorDir: null }))
    eventBus.emit('note:saved', note)
    expect(mirrorNote).toHaveBeenCalledTimes(1)
  })

  it('converting a note to a canvas keeps its file (canvases are mirrored too)', () => {
    renderHook(() => useMarkdownMirror())
    act(() => setGeneralSettings({ mirrorDir: 'D:/m' }))
    eventBus.emit('note:kind-changed', { noteId: 'n1', kind: 'canvas', content: '{}' })
    expect(unmirrorNote).not.toHaveBeenCalled()
  })

  it('mirrors a note again when its template answers change', async () => {
    setGeneralSettings({ mirrorDir: 'D:/m' })
    renderHook(() => useMarkdownMirror())
    await act(async () => eventBus.emit('note:fields-changed', { noteId: 'n1' }))
    expect(mirrorNote).toHaveBeenCalledWith('D:/m', expect.objectContaining({ id: 'n1' }))
  })

  it('catches up once at startup when mirroring was already on', () => {
    setGeneralSettings({ mirrorDir: 'D:/m' })
    const { rerender } = renderHook(() => useMarkdownMirror())
    expect(startupMirror).toHaveBeenCalledTimes(1)
    expect(startupMirror).toHaveBeenCalledWith('D:/m')
    // Turning it on later (Settings runs its own first mirror) doesn't repeat it.
    act(() => setGeneralSettings({ mirrorDir: 'D:/other' }))
    rerender()
    expect(startupMirror).toHaveBeenCalledTimes(1)
  })

  it('re-mirrors once, debounced, after vault/folder changes', () => {
    vi.useFakeTimers()
    try {
      renderHook(() => useMarkdownMirror())
      eventBus.emit('folder:changed', { id: 'f' })
      vi.advanceTimersByTime(1000)
      expect(remirror).not.toHaveBeenCalled() // mirroring is off

      act(() => setGeneralSettings({ mirrorDir: 'D:/m' }))
      for (const e of ['vault:changed', 'vault:deleted', 'folder:changed', 'folder:deleted', 'folder:moved', 'note:moved']) {
        eventBus.emit(e, { id: 'x' })
        eventBus.emit(e, { id: 'x' })
        vi.advanceTimersByTime(1000)
      }
      expect(remirror).toHaveBeenCalledTimes(6)
      expect(remirror).toHaveBeenLastCalledWith('D:/m')
    } finally {
      vi.useRealTimers()
    }
  })
})
