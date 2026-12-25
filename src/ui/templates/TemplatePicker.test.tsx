// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) =>
    cmd === 'list_workspaces' ? [{ id: 'w1', name: 'Bio', icon: 'x', description: '', vaultId: 'vault-default', createdAt: 1, updatedAt: 1, template: 'course' }] : undefined),
}))
const navigate = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }))
const make = vi.fn().mockResolvedValue(undefined)
vi.mock('./makeNote', () => ({ makeNoteFromTemplate: (...a: unknown[]) => make(...a) }))
vi.mock('../../context/NotesContext', () => ({ useNotesContext: () => ({ notes: [], create: vi.fn(), update: vi.fn() }) }))

import { registerPluginTemplate, unregisterPluginTemplates } from '../../core/templates/templateStore'
import { setWorkspaceScope } from '../../hooks/useWorkspaceScope'
import { TemplatesHost } from './TemplatesHost'
import { openTemplates } from './templateUiStore'

const cards = () => Array.from(screen.getByRole('list', { name: 'Templates' }).querySelectorAll('li')).map((li) => li.textContent)

describe('TemplatePicker', () => {
  it('lists a workspace kind first, filters, and creates a fieldless template at once', async () => {
    setWorkspaceScope('w1')
    render(<TemplatesHost />)
    act(() => openTemplates({ view: 'pick' }))
    await waitFor(() => expect(cards()[0]).toContain('Lecture'))
    expect(cards()[1]).toContain('Assignment')

    const search = screen.getByRole('textbox', { name: 'Search templates' })
    fireEvent.change(search, { target: { value: 'experiment' } }) // only in a description
    expect(cards()).toHaveLength(1)
    fireEvent.change(search, { target: { value: 'daily' } })
    fireEvent.click(screen.getByRole('button', { name: /^(?!More for).*Daily/ }))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/notes'))
    expect(make.mock.calls[0][0]).toMatchObject({ id: 'builtin:daily' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens a template menu from its More button', () => {
    render(<TemplatesHost />)
    act(() => openTemplates({ view: 'pick' }))
    const more = screen.getByRole('button', { name: 'More for Daily' })
    expect(more.getAttribute('aria-haspopup')).toBe('menu')
    expect(more.getAttribute('title')).toBe('More for Daily')
    fireEvent.click(more)
    expect(screen.getByRole('menuitem', { name: 'Duplicate' })).toBeTruthy()
  })

  it("names a plugin template's plugin and offers only Duplicate and Export", () => {
    registerPluginTemplate('p', { id: 'a', name: 'Plugged', fields: [], title: 'x', body: '' })
    render(<TemplatesHost />)
    act(() => openTemplates({ view: 'pick' }))
    expect(screen.getByText('From p')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'More for Plugged' }))
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Duplicate', 'Export'])
    unregisterPluginTemplates('p')
  })
})
