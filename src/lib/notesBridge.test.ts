// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { publishNotesApi, getNotesApi, useNotesApi, type NotesApi } from './notesBridge'

const api = (): NotesApi => ({ notes: [], update: vi.fn() })

describe('notesBridge', () => {
  it('publishes and reads back the api', () => {
    const a = api()
    publishNotesApi(a)
    expect(getNotesApi()).toBe(a)
  })

  it('notifies subscribers on publish', () => {
    const { result } = renderHook(() => useNotesApi())
    const b = api()
    act(() => publishNotesApi(b))
    expect(result.current).toBe(b)
  })
})
