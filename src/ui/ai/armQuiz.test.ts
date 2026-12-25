// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import { emptyFocus, type FocusState } from '../../core/ai/focusedScope'
import { clearViewState, getViewState, setViewState } from '../../hooks/useViewState'
import { toast } from '../../lib/toast'
import type { Note } from '../../types'
import { armQuiz } from './armQuiz'

const note = (id: string, extra: Partial<Note> = {}) => ({ id, title: id, content: '', tags: [], createdAt: 0, updatedAt: 0, ...extra }) as Note
const armed = () => getViewState<FocusState>('ai.free.focus')

beforeEach(() => {
  clearViewState()
  vi.restoreAllMocks()
})

describe('armQuiz', () => {
  it('takes the first 40 in the given order and says so once', () => {
    const info = vi.spyOn(toast, 'info')
    armQuiz(Array.from({ length: 41 }, (_, i) => note(`n${40 - i}`)))
    expect(armed()!.selectedNotes.map((n) => n.id)).toEqual(Array.from({ length: 40 }, (_, i) => `n${40 - i}`))
    expect(armed()).toMatchObject({ action: 'quiz', scopeKind: 'note' })
    expect(info).toHaveBeenCalledTimes(1)
  })
  it('leaves typed notes out and drops an earlier topic', () => {
    setViewState<FocusState>('ai.free.focus', { ...emptyFocus(), topicPhrase: 'old' })
    armQuiz([note('a', { title: ' ' }), note('c', { kind: 'canvas' })])
    expect(armed()!.selectedNotes).toEqual([{ id: 'a', title: 'Untitled' }])
    expect(armed()!.topicPhrase).toBe('')
  })
  it('arms nothing when no note has text', () => {
    const info = vi.spyOn(toast, 'info')
    expect(armQuiz([note('c', { kind: 'canvas' })])).toBe(false)
    expect(armed()).toBeUndefined()
    expect(info).toHaveBeenCalledWith('None of these notes has text to quiz on.')
  })
})
