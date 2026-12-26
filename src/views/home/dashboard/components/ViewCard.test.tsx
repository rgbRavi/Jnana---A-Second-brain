// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { MemoryRouter } from 'react-router-dom'
import { DEFAULT_SORT } from '../../../../core/templates/answerRows'
import { saveAnswerView } from '../../../../core/templates/answerViews'
import { getViewState } from '../../../../hooks/useViewState'
import type { Note } from '../../../../types'
import type { DashboardActions } from '../sections'
import type { DashboardData } from '../useDashboardData'
import { ViewCard } from './ViewCard'

const notes = Array.from({ length: 9 }, (_, i) => ({ id: `n${i}`, title: `Lecture ${i}`, content: '', tags: [], createdAt: i, updatedAt: i }) as Note)
const rows = notes.map((n, i) => ({ noteId: n.id, templateId: 'builtin:lecture', answers: { course: 'ML', number: i + 100 } }))
const actions = { openNote: vi.fn() } as unknown as DashboardActions
const data = { loading: false, notes } as unknown as DashboardData

beforeEach(() => {
  localStorage.clear()
  vi.mocked(invoke).mockReset().mockResolvedValue(rows)
})

describe('ViewCard', () => {
  it('shows the first 8 rows with the sorted value, opens a note and the table', async () => {
    const view = saveAnswerView({ name: 'ML', templateId: 'builtin:lecture', filters: [], sort: { key: 'number', order: 'asc' }, onHome: true })
    render(<MemoryRouter><ViewCard viewId={view.id} data={data} actions={actions} /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('Lecture 0')).toBeTruthy())
    expect(screen.getAllByText(/^Lecture \d$/)).toHaveLength(8)
    expect(screen.getByText('107')).toBeTruthy()
    fireEvent.click(screen.getByText('Lecture 0'))
    expect(actions.openNote).toHaveBeenCalledWith(notes[0])
    fireEvent.click(screen.getByRole('button', { name: 'Open table' }))
    expect(getViewState('notes.answerTable')).toMatchObject({ viewId: view.id })
  })

  it('says when there is nothing', async () => {
    vi.mocked(invoke).mockResolvedValue([])
    const view = saveAnswerView({ name: 'ML', templateId: 'builtin:lecture', filters: [], sort: DEFAULT_SORT, onHome: true })
    render(<MemoryRouter><ViewCard viewId={view.id} data={data} actions={actions} /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('Nothing here yet.')).toBeTruthy())
  })
})
