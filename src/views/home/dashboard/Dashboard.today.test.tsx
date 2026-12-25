// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => localStorage.setItem('jnana.dashboard.prefs', JSON.stringify({ layouts: [], activeLayoutId: 'student' })))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => []) }))
vi.mock('../../../ui/templates/openPeriodNote', () => ({ openPeriodNote: vi.fn(async () => 'form') }))
const ctx = vi.hoisted(() => ({ notes: [], create: () => {}, update: () => {}, loading: true, error: null }))
vi.mock('../../../context/NotesContext', () => ({ useNotesContext: () => ctx }))
vi.mock('./useDashboardData', () => ({
  useDashboardData: () => ({ loading: true, notes: [], totals: { notes: 0, connections: 0 }, failedParts: [], tasks: [], continueLearning: [], activity: [], refresh: vi.fn() }),
}))

import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { openPeriodNote } from '../../../ui/templates/openPeriodNote'
import { Dashboard } from './Dashboard'

describe("Today's note", () => {
  // jsdom has no layout: the grid draws nothing until it has a width.
  beforeAll(() => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200)
  })

  it('is a quick action for the daily note', () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: "Today's note" }))
    expect(openPeriodNote).toHaveBeenCalledWith('day', expect.objectContaining({ loading: true, error: null }))
  })
})
