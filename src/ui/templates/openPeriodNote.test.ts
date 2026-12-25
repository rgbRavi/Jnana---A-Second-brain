// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('../../views/notes/working/useWorkingLayout', () => ({ openNoteInWorking: vi.fn() }))

import { invoke } from '@tauri-apps/api/core'
import { periodKey } from '../../core/templates/periodic'
import { setGeneralSettings } from '../../hooks/useGeneralSettings'
import { toast } from '../../lib/toast'
import type { Note } from '../../types'
import { openNoteInWorking } from '../../views/notes/working/useWorkingLayout'
import { openPeriodNote } from './openPeriodNote'
import { closeTemplates, getTemplateView } from './templateUiStore'

let notes: Note[]
let rows: { noteId: string; templateId: string; answers: Record<string, string> }[]
const create = vi.fn(async (title: string, content: string) => {
  const note = { id: `n${notes.length}`, title, content, tags: [], createdAt: notes.length + 1, updatedAt: 1 } as Note
  notes.push(note)
  return note
})
const serve = () =>
  vi.mocked(invoke).mockImplementation((async (cmd: string, args: { noteId: string; templateId: string; answers: Record<string, string> }) => {
    if (cmd === 'set_note_fields') rows.push({ noteId: args.noteId, templateId: args.templateId, answers: args.answers })
    return cmd === 'list_note_fields' ? rows : undefined
  }) as never)
const ready = { loading: false, error: null }
const today = () => periodKey('day', new Date(), 'monday')
const row = (noteId: string) => ({ noteId, templateId: 'builtin:daily', answers: { _period: today() } })

beforeEach(() => {
  notes = []
  rows = []
  create.mockClear()
  vi.mocked(openNoteInWorking).mockClear()
  vi.mocked(invoke).mockReset()
  serve()
  setGeneralSettings({ periodTemplates: { day: 'builtin:daily', week: 'builtin:weekly', month: 'builtin:monthly' } })
  closeTemplates()
})

describe('openPeriodNote', () => {
  it('makes one note however often it is asked, then opens it', async () => {
    const first = openPeriodNote('day', { notes, create, ...ready })
    const second = openPeriodNote('day', { notes, create, ...ready })
    expect(await Promise.all([first, second])).toEqual(['opened', 'opened'])
    expect(create).toHaveBeenCalledTimes(1)
    vi.mocked(openNoteInWorking).mockClear()
    expect(await openPeriodNote('day', { notes, create, ...ready })).toBe('opened')
    expect(create).toHaveBeenCalledTimes(1)
    expect(openNoteInWorking).toHaveBeenCalledWith('n0', undefined)
  })

  it('makes a new one when the note is in Trash or in another vault', async () => {
    notes = [{ id: 'other', vaultId: 'v2', title: '', content: '', tags: [], createdAt: 1, updatedAt: 1 } as Note]
    rows = [row('trashed'), row('other')]
    expect(await openPeriodNote('day', { notes, create, ...ready })).toBe('opened')
    expect(create).toHaveBeenCalledTimes(1)
    expect(openNoteInWorking).not.toHaveBeenCalledWith('other', expect.anything())
  })

  it('does nothing while the notes load, and opens the note on the next press', async () => {
    const info = vi.spyOn(toast, 'info')
    rows = [row('theirs')]
    expect(await openPeriodNote('day', { notes: [], create, loading: true, error: null })).toBe('failed')
    expect(info).toHaveBeenCalledWith('Your notes are still loading. Try again in a moment.')
    expect(invoke).not.toHaveBeenCalled()
    notes = [{ id: 'theirs', title: '', content: '', tags: [], createdAt: 1, updatedAt: 1 } as Note]
    expect(await openPeriodNote('day', { notes, create, ...ready })).toBe('opened')
    expect(openNoteInWorking).toHaveBeenCalledWith('theirs', undefined)
    expect(create).not.toHaveBeenCalled()
  })

  it('makes nothing when the notes failed to load', async () => {
    const error = vi.spyOn(toast, 'error')
    expect(await openPeriodNote('day', { notes: [], create, loading: false, error: 'Could not load your notes.' })).toBe('failed')
    expect(error).toHaveBeenCalledWith("Couldn't look for the note.")
    expect(create).not.toHaveBeenCalled()
  })

  it('opens the form for a template with fields, once', async () => {
    setGeneralSettings({ periodTemplates: { day: 'builtin:lecture', week: 'builtin:weekly', month: 'builtin:monthly' } })
    expect(await openPeriodNote('day', { notes, create, ...ready })).toBe('form')
    const view = getTemplateView()
    expect(view).toMatchObject({ view: 'form', period: { key: today() } })
    expect(await openPeriodNote('day', { notes, create, ...ready })).toBe('form')
    expect(getTemplateView()).toBe(view)
    expect(create).not.toHaveBeenCalled()
  })

  it('makes nothing when the answers cannot be read or the template is gone', async () => {
    const error = vi.spyOn(toast, 'error')
    vi.mocked(invoke).mockRejectedValue('no')
    expect(await openPeriodNote('day', { notes, create, ...ready })).toBe('failed')
    expect(error).toHaveBeenCalledWith("Couldn't look for the note.")
    serve()
    setGeneralSettings({ periodTemplates: { day: 'user:gone', week: 'builtin:weekly', month: 'builtin:monthly' } })
    expect(await openPeriodNote('day', { notes, create, ...ready })).toBe('failed')
    expect(error).toHaveBeenCalledWith('The template for this note is gone. Pick another in Settings → General.')
    expect(create).not.toHaveBeenCalled()
  })
})
