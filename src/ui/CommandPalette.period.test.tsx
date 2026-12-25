// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => []) }))
vi.mock('./templates/openPeriodNote', () => ({ openPeriodNote: vi.fn(async () => 'form') }))
// One object: a new notes array each render would rebuild the search index for ever.
const ctx = vi.hoisted(() => ({ notes: [], create: () => {}, update: () => {}, loading: false, error: null }))
vi.mock('../context/NotesContext', () => ({ useNotesContext: () => ctx }))

import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { eventBus } from '../lib/eventBus'
import { CommandPalette } from './CommandPalette'
import { openPeriodNote } from './templates/openPeriodNote'

describe('periodic note commands', () => {
  it.each([["Open today's note", 'day'], ["Open this week's note", 'week'], ["Open this month's note", 'month']])('%s', async (label, period) => {
    render(<MemoryRouter><CommandPalette /></MemoryRouter>)
    await act(async () => eventBus.emit('palette:open', {}))
    fireEvent.click(screen.getByText(label))
    expect(openPeriodNote).toHaveBeenLastCalledWith(period, expect.objectContaining({ notes: [], loading: false, error: null }))
  })
})
