// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const refresh = vi.fn()
let hook = { allWorkspaces: [] as never[], loading: false, error: true }
vi.mock('../../hooks/useWorkspaces', () => ({ useWorkspaces: () => ({ ...hook, refresh }) }))
vi.mock('../../context/NotesContext', () => ({ useNotesContext: () => ({}) }))
vi.mock('../../hooks/useWorkspaceNotes', () => ({ useWorkspaceNotes: () => ({ notes: [] }) }))
vi.mock('../../ui/editor/NoteCreator', () => ({ openComposer: vi.fn() }))
vi.mock('../../ui/graph/GraphView', () => ({ GraphView: () => null }))
vi.mock('./WorkspaceNotes', () => ({ WorkspaceNotes: () => null }))
vi.mock('./WorkspaceDashboard', () => ({ WorkspaceDashboard: () => null }))
vi.mock('./WorkspaceInsights', () => ({ WorkspaceInsights: () => null }))
vi.mock('./WorkspaceEditDialog', () => ({ WorkspaceEditDialog: () => null }))
vi.mock('./canvas/WorkspaceCanvasList', () => ({ WorkspaceCanvasList: () => null }))

import Workspace from './Workspace'

const mount = () =>
  render(
    <MemoryRouter initialEntries={['/workspaces/x']}>
      <Routes>
        <Route path="/workspaces/:id" element={<Workspace />} />
      </Routes>
    </MemoryRouter>,
  )

describe('Workspace page not-found', () => {
  it('under error offers retry instead of "deleted"', () => {
    hook = { allWorkspaces: [], loading: false, error: true }
    mount()
    expect(screen.queryByText(/may have been deleted/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('without error still says it no longer exists', () => {
    hook = { allWorkspaces: [], loading: false, error: false }
    mount()
    expect(screen.getByText(/may have been deleted/)).toBeTruthy()
  })
})
