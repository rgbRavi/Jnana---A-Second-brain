// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('../../views/notes/working/useWorkingLayout', () => ({ openNoteInWorking: vi.fn() }))
const ctx = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock('../../context/NotesContext', () => ({ useNotesContext: () => ctx.value }))

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { MemoryRouter } from 'react-router-dom'
import { BUILTIN_TEMPLATES } from '../../core/templates/builtins'
import { toast } from '../../lib/toast'
import { openNoteInWorking } from '../../views/notes/working/useWorkingLayout'
import { TemplatesHost } from './TemplatesHost'
import { closeTemplates, getTemplateView, openTemplates } from './templateUiStore'

describe('TemplatesHost', () => {
  it.each([
    ['still loading', { loading: true, error: null }],
    ['failed to load', { loading: false, error: 'Could not load your notes.' }],
  ])('keeps the form and its answers when the notes %s', async (_name, unloaded) => {
    const create = vi.fn()
    ctx.value = { notes: [], create, update: vi.fn(), ...unloaded }
    vi.mocked(invoke).mockResolvedValue([])
    openTemplates({ view: 'form', template: BUILTIN_TEMPLATES[0], period: { key: 'day:2026-12-25', now: new Date(2026, 11, 25) } })
    render(<MemoryRouter><TemplatesHost /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/^Course/), { target: { value: 'ML' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Create' })) })
    expect(create).not.toHaveBeenCalled()
    expect(getTemplateView()).not.toBeNull()
    expect((screen.getByLabelText(/^Course/) as HTMLInputElement).value).toBe('ML')
    closeTemplates()
  })

  it('opens the note that took the period while the form was open', async () => {
    const create = vi.fn()
    const info = vi.spyOn(toast, 'info')
    ctx.value = { notes: [{ id: 'theirs', title: 'x', content: '', tags: [], createdAt: 1, updatedAt: 1 }], create, update: vi.fn() }
    vi.mocked(invoke).mockResolvedValue([{ noteId: 'theirs', templateId: 't', answers: { _period: 'day:2026-12-25' } }])
    openTemplates({ view: 'form', template: BUILTIN_TEMPLATES[0], period: { key: 'day:2026-12-25', now: new Date(2026, 11, 25) } })
    render(<MemoryRouter><TemplatesHost /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/^Course/), { target: { value: 'ML' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(openNoteInWorking).toHaveBeenCalledWith('theirs', undefined))
    expect(info).toHaveBeenCalledWith('That note already exists, so it was opened.')
    expect(create).not.toHaveBeenCalled()
    expect(getTemplateView()).toBeNull()
  })
})
