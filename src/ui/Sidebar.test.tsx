// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Sidebar } from './Sidebar'
import { setSidebarPrefs } from '../hooks/useSidebarPrefs'
import { openWorkspace, closeWorkspace } from '../hooks/useActiveWorkspace'

const txMock = vi.hoisted(() => ({ jobs: [] as { id: string; status: string; noteTitle: string; filename: string; error?: string }[] }))
vi.mock('../context/TranscriptionContext', () => ({ useTranscription: () => ({ jobs: txMock.jobs }) }))
type WsRow = { id: string; name: string; archivedAt?: number | null }
// `all` = every vault; `scoped` = what useWorkspaces().workspaces returns (active vault, not archived).
const wsMock = vi.hoisted(() => ({ all: [] as WsRow[], scoped: [] as WsRow[] }))
vi.mock('../hooks/useWorkspaces', () => ({ useWorkspaces: () => ({ allWorkspaces: wsMock.all, workspaces: wsMock.scoped }) }))
vi.mock('../hooks/usePluginActions', () => ({ usePluginActions: () => [] }))
vi.mock('./editor/NoteCreator', () => ({ openComposer: vi.fn() }))

describe('Sidebar auto-hide', () => {
  it('rests as the icon rail, expands on hover, and the same button turns it off', () => {
    act(() => setSidebarPrefs({ collapsed: false, autoHide: false }))
    const { container } = render(<MemoryRouter><Sidebar /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'Auto-hide sidebar' }))
    const slot = container.firstElementChild as HTMLElement
    const aside = () => container.querySelector('aside')!
    expect(aside().className).toMatch(/collapsed/)
    expect(screen.queryByRole('button', { name: /Expand sidebar|Collapse sidebar/ })).toBeNull()
    fireEvent.mouseEnter(slot)
    expect(aside().className).not.toMatch(/collapsed/)
    fireEvent.click(screen.getByRole('button', { name: 'Auto-hide sidebar' }))
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeTruthy()
    act(() => setSidebarPrefs({ collapsed: false, autoHide: false }))
  })
})

describe('Sidebar open workspaces', () => {
  it('lists an open workspace but never an archived one', () => {
    wsMock.all = [
      { id: 'live', name: 'Live One' },
      { id: 'gone', name: 'Gone One', archivedAt: 5 },
    ]
    wsMock.scoped = [{ id: 'live', name: 'Live One' }]
    act(() => {
      openWorkspace('live')
      openWorkspace('gone')
    })
    render(<MemoryRouter><Sidebar /></MemoryRouter>)
    expect(screen.queryByText('Live One')).toBeTruthy()
    expect(screen.queryByText('Gone One')).toBeNull()
    act(() => {
      closeWorkspace('live')
      closeWorkspace('gone')
    })
    wsMock.all = []
    wsMock.scoped = []
  })

  it('hides an open workspace that belongs to another vault', () => {
    wsMock.all = [
      { id: 'here', name: 'This Vault WS' },
      { id: 'there', name: 'Other Vault WS' },
    ]
    wsMock.scoped = [{ id: 'here', name: 'This Vault WS' }]
    act(() => {
      openWorkspace('here')
      openWorkspace('there')
    })
    render(<MemoryRouter><Sidebar /></MemoryRouter>)
    expect(screen.queryByText('This Vault WS')).toBeTruthy()
    expect(screen.queryByText('Other Vault WS')).toBeNull()
    act(() => {
      closeWorkspace('here')
      closeWorkspace('there')
    })
    wsMock.all = []
    wsMock.scoped = []
  })
})

describe('Sidebar transcription toggle', () => {
  it('collapsed with only a failed job still has a glyph and an accessible name', () => {
    txMock.jobs = [{ id: 'j', status: 'error', noteTitle: 'N', filename: 'a.mp3', error: 'boom' }]
    act(() => setSidebarPrefs({ collapsed: true, autoHide: false }))
    render(<MemoryRouter><Sidebar /></MemoryRouter>)
    const btn = screen.getByRole('button', { name: '1 failed' })
    expect(btn.querySelector('svg')).toBeTruthy()
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(btn)
    expect(screen.getByText('boom')).toBeTruthy()
    txMock.jobs = []
    act(() => setSidebarPrefs({ collapsed: false, autoHide: false }))
  })
})
