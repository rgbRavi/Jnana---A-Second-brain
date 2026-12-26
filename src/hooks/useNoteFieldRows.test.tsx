// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import { act, renderHook, waitFor } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { eventBus } from '../lib/eventBus'
import { useNoteFieldRows } from './useNoteFieldRows'

const rows = [{ noteId: 'a', templateId: 't', answers: {} }]
const calls = () => vi.mocked(invoke).mock.calls.filter((c) => c[0] === 'list_note_fields').length
const wait = () => act(() => new Promise<void>((r) => setTimeout(r, 300)))

beforeEach(() => {
  vi.mocked(invoke).mockReset().mockResolvedValue(rows)
})

describe('useNoteFieldRows', () => {
  it('loads once for two callers and reloads once for a burst of changes', async () => {
    const a = renderHook(() => useNoteFieldRows())
    const b = renderHook(() => useNoteFieldRows())
    await waitFor(() => expect(a.result.current.rows).toEqual(rows))
    expect(b.result.current).toBe(a.result.current)
    expect(calls()).toBe(1)
    act(() => { for (let i = 0; i < 3; i++) eventBus.emit('note:fields-changed', { noteId: 'a' }) })
    await wait()
    expect(calls()).toBe(2)
    act(() => eventBus.emit('review:changed', {}))
    await wait()
    expect(calls()).toBe(3)
    a.unmount()
    b.unmount()
  })
  it('keeps the rows when a reload fails', async () => {
    const h = renderHook(() => useNoteFieldRows())
    await waitFor(() => expect(h.result.current.rows).toEqual(rows))
    vi.mocked(invoke).mockRejectedValue('no')
    act(() => eventBus.emit('review:changed', {}))
    await waitFor(() => expect(h.result.current.failed).toBe(true))
    expect(h.result.current.rows).toEqual(rows)
    h.unmount()
  })
})
