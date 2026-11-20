// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'

const refresh = vi.fn()
let hook = { allWorkspaces: [] as unknown[], loading: false, error: true }
const openWs = vi.fn()
const setScope = vi.fn()
vi.mock('../../hooks/useActiveWorkspace', () => ({ openWorkspace: (id: string) => openWs(id), closeWorkspace: vi.fn() }))
vi.mock('../../hooks/useWorkspaceScope', () => ({ getWorkspaceScope: () => null, setWorkspaceScope: (v: unknown) => setScope(v) }))
vi.mock('../../hooks/useWorkspaces', () => ({ useWorkspaces: () => ({ ...hook, refresh }) }))
vi.mock('../../context/NotesContext', () => ({ useNotesContext: () => ({}) }))
vi.mock('../../hooks/useWorkspaceNotes', () => ({ useWorkspaceNotes: () => ({ notes: [] }) }))
vi.mock('../../ui/editor/NoteCreator', () => ({ openComposer: vi.fn() }))
vi.mock('../../ui/graph/GraphView', () => ({ GraphView: () => null }))
const notesMounts = vi.fn()
vi.mock('./WorkspaceNotes', async () => {
  const { useEffect } = await import('react')
  return { WorkspaceNotes: ({ workspaceId }: { workspaceId: string }) => { useEffect(() => { notesMounts(workspaceId) }, []); return null } }
})
vi.mock('./WorkspaceDashboard', () => ({ WorkspaceDashboard: () => null }))
vi.mock('./WorkspaceInsights', () => ({ WorkspaceInsights: () => null }))
vi.mock('./WorkspaceEditDialog', () => ({ WorkspaceEditDialog: () => null }))
vi.mock('./canvas/WorkspaceCanvasList', () => ({ WorkspaceCanvasList: () => null }))

import Workspace from './Workspace'
import { setWorkspaceTab } from './useWorkspaceTab'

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

describe('Workspace page archived', () => {
  const ws = (archivedAt: number | null) => ({
    id: 'x', name: 'X', description: '', icon: '', vaultId: 'default', updatedAt: 1, archivedAt,
  })

  it('an archived workspace is not opened or scoped, and offers Restore', () => {
    openWs.mockClear()
    setScope.mockClear()
    hook = { allWorkspaces: [ws(5)], loading: false, error: false }
    mount()
    expect(openWs).not.toHaveBeenCalled()
    expect(setScope).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Restore workspace' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Archive workspace' })).toBeNull()
  })

  it('an active workspace is opened and shows Archive', () => {
    openWs.mockClear()
    hook = { allWorkspaces: [ws(null)], loading: false, error: false }
    mount()
    expect(openWs).toHaveBeenCalledWith('x')
    expect(screen.getByRole('button', { name: 'Archive workspace' })).toBeTruthy()
  })
})

describe('Workspace page switching workspaces', () => {
  it('remounts the Notes tab body when the route param changes', () => {
    const w = (id: string) => ({ id, name: id, description: '', icon: '', vaultId: 'default', updatedAt: 1, archivedAt: null })
    hook = { allWorkspaces: [w('a'), w('b')], loading: false, error: false }
    setWorkspaceTab('a', 'notes')
    setWorkspaceTab('b', 'notes')
    notesMounts.mockClear()
    const Go = () => {
      const nav = useNavigate()
      return <button onClick={() => nav('/workspaces/b')}>go-b</button>
    }
    render(
      <MemoryRouter initialEntries={['/workspaces/a']}>
        <Go />
        <Routes>
          <Route path="/workspaces/:id" element={<Workspace />} />
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByText('go-b'))
    expect(notesMounts).toHaveBeenCalledTimes(2)
    expect(notesMounts).toHaveBeenLastCalledWith('b')
  })
})
