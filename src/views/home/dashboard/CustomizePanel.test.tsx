// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, afterEach, vi } from 'vitest'
import { act, render, renderHook, screen } from '@testing-library/react'
import { CustomizePanel } from './CustomizePanel'
import { useDashboardPrefs } from './useDashboardPrefs'
import { registerDashboardCard, unregisterDashboardCards } from '../../../lib/pluginContributions'

// The section registry reaches pdf.js through the media embeds; jsdom has no DOMMatrix.
vi.mock('../../../ui/media/PdfViewer', () => ({ PdfViewer: () => null }))
vi.mock('../../../ui/media/PdfThumbnail', () => ({ PdfThumbnail: () => null }))

describe('CustomizePanel with plugin cards', () => {
  afterEach(async () => {
    await act(async () => unregisterDashboardCards('p'))
  })

  it('lists a loaded plugin card by its title', () => {
    registerDashboardCard('p', { id: 'c', title: 'Reading streak', blocks: [] })
    render(<CustomizePanel onClose={() => {}} />)
    expect(screen.getByText('Reading streak')).toBeInTheDocument()
  })

  it('does not list a card whose plugin is not loaded', async () => {
    // Persist the card's grid entry (as a drag would), then unload the plugin:
    // the saved layout now holds a ghost entry that Customize must skip.
    registerDashboardCard('p', { id: 'c', title: 'Reading streak', blocks: [] })
    const { result } = renderHook(() => useDashboardPrefs())
    act(() => result.current.setGrid(result.current.active.grid))
    await act(async () => unregisterDashboardCards('p'))
    expect(result.current.active.grid.some((g) => g.i === 'plugin:p:c')).toBe(true)

    render(<CustomizePanel onClose={() => {}} />)
    expect(screen.queryByText('Reading streak')).toBeNull()
    expect(screen.queryByText(/plugin:/)).toBeNull()
  })
})
