// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import type { Annotation } from '../types'
import { useAnnotationHistory } from './useAnnotationHistory'

const ann = (id: string, content = '', kind = 'pdf_ink'): Annotation =>
  ({ id, noteId: 'n', mediaId: 'f.pdf', kind, position: '{"page":1}', content, createdAt: 0 }) as unknown as Annotation

/** In-memory stand-in for useAnnotations, with spies on the persistence calls. */
function useFakeBase() {
  const [annotations, setAnnotations] = useState<Annotation[]>([])
  const [spies] = useState(() => ({ create: vi.fn(), update: vi.fn(), updatePosition: vi.fn(), remove: vi.fn() }))
  return {
    spies,
    base: {
      annotations,
      loading: false,
      create: async (a: Annotation) => { spies.create(a); setAnnotations((p) => [...p, a]); return a },
      update: async (id: string, content: string) => { spies.update(id, content); setAnnotations((p) => p.map((a) => (a.id === id ? { ...a, content } : a))) },
      updatePosition: async (id: string, position: string) => { spies.updatePosition(id, position); setAnnotations((p) => p.map((a) => (a.id === id ? { ...a, position } : a))) },
      remove: async (id: string) => { spies.remove(id); setAnnotations((p) => p.filter((a) => a.id !== id)) },
    },
  }
}

function setup() {
  return renderHook(() => {
    const fake = useFakeBase()
    return { ...useAnnotationHistory(fake.base), spies: fake.spies }
  })
}

describe('useAnnotationHistory', () => {
  it('undoes and redoes a stroke and a deletion', async () => {
    const { result } = setup()
    await act(() => result.current.base.create(ann('a')))
    await act(() => result.current.base.remove('a'))
    expect(result.current.base.annotations).toHaveLength(0)

    await act(() => result.current.undo()) // restore the deleted stroke
    expect(result.current.base.annotations.map((a) => a.id)).toEqual(['a'])
    await act(() => result.current.undo()) // un-draw it
    expect(result.current.base.annotations).toHaveLength(0)
    expect(result.current.canUndo).toBe(false)

    await act(() => result.current.redo())
    await act(() => result.current.redo())
    expect(result.current.base.annotations).toHaveLength(0)
    expect(result.current.canRedo).toBe(false)
  })

  it('folds a new text box and its first commit into one step; an empty commit leaves nothing', async () => {
    const { result } = setup()
    await act(() => result.current.base.create(ann('t', '', 'pdf_text')))
    await act(() => result.current.base.update('t', 'hello'))
    await act(() => result.current.undo())
    expect(result.current.base.annotations).toHaveLength(0)
    await act(() => result.current.redo())
    expect(result.current.base.annotations[0].content).toBe('hello')

    await act(() => result.current.base.create(ann('e', '', 'pdf_text')))
    await act(() => result.current.base.remove('e')) // committed empty → box removed
    await act(() => result.current.undo())
    expect(result.current.base.annotations.map((a) => a.content)).toEqual([]) // undid 'hello' box, not a ghost 'e'
  })

  it('reverts moves, skips no-op edits, and a new action clears redo', async () => {
    const { result } = setup()
    await act(() => result.current.base.create(ann('t', 'x', 'pdf_text')))
    await act(() => result.current.base.updatePosition('t', '{"page":1,"x":5}'))
    await act(() => result.current.base.update('t', 'x')) // unchanged commit
    await act(() => result.current.undo())
    expect(result.current.base.annotations[0].position).toBe('{"page":1}')
    expect(result.current.canRedo).toBe(true)
    await act(() => result.current.base.create(ann('b')))
    expect(result.current.canRedo).toBe(false)
  })

  it('ignores a repeat remove of an id already gone (eraser drag)', async () => {
    const { result } = setup()
    await act(() => result.current.base.create(ann('a')))
    await act(async () => { await Promise.all([result.current.base.remove('a'), result.current.base.remove('a')]) })
    expect(result.current.spies.remove).toHaveBeenCalledTimes(1)
  })
})
