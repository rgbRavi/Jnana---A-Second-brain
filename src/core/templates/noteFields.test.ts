// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import { invoke } from '@tauri-apps/api/core'
import { eventBus } from '../../lib/eventBus'
import { exportFields, getNoteFields, setNoteFields } from './noteFields'

describe('noteFields', () => {
  it('emits only after the write resolves', async () => {
    const heard = vi.fn()
    eventBus.on('note:fields-changed', heard)
    let done!: () => void
    vi.mocked(invoke).mockReturnValueOnce(new Promise<void>((r) => { done = r }))
    const write = setNoteFields({ noteId: 'n', templateId: 't', answers: {} })
    expect(heard).not.toHaveBeenCalled()
    done()
    await write
    expect(heard).toHaveBeenCalledWith({ noteId: 'n' })
    vi.mocked(invoke).mockRejectedValueOnce('no')
    await expect(setNoteFields({ noteId: 'n', templateId: 't', answers: {} })).rejects.toBe('no')
    expect(heard).toHaveBeenCalledTimes(1)
    eventBus.off('note:fields-changed', heard)
  })

  it('exports a table as CSV and leaves a blank one out', () =>
    expect(exportFields({ noteId: 'n', templateId: 't', answers: { r: { columns: ['A', 'B'], rows: [['1', 'x, y']] }, e: { columns: ['A'], rows: [] }, l: 'a\nb' } }, () => undefined).values)
      .toEqual([['r', 'A,B\n1,"x, y"'], ['l', 'a\nb']]))

  it('leaves the period out of an export', () =>
    expect(exportFields({ noteId: 'n', templateId: 't', answers: { _period: 'day:2026-12-25', course: 'ML' } }, () => undefined).values).toEqual([['course', 'ML']]))

  it('treats unreadable answers as none', async () => {
    vi.mocked(invoke).mockResolvedValue({ noteId: 'n', templateId: 't', answers: null })
    expect(await getNoteFields('n')).toBeNull()
  })
})
