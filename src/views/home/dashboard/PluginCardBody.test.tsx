// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { PluginCardBody } from './PluginCardBody'
import { registerDashboardCard, unregisterDashboardCards } from '../../../lib/pluginContributions'

describe('PluginCardBody', () => {
  afterEach(async () => {
    await act(async () => {
      unregisterDashboardCards('p')
      unregisterDashboardCards('other')
    })
  })

  it('keeps its DOM (and keyboard focus) when another plugin updates its card', async () => {
    registerDashboardCard('p', { id: 'c', title: 'Card', blocks: [{ type: 'button', label: 'Ping', actionId: 'ping' }], onAction: () => {} })
    render(<PluginCardBody cardKey="plugin:p:c" />)
    const button = screen.getByRole('button', { name: 'Ping' })
    button.focus()
    await act(async () => {
      registerDashboardCard('other', { id: 'clock', title: 'Clock', blocks: [{ type: 'text', text: 'tick' }] })
    })
    expect(screen.getByRole('button', { name: 'Ping' })).toBe(button)
    expect(document.activeElement).toBe(button)
  })

  it('renders the card blocks and sends button presses to the plugin', () => {
    const onAction = vi.fn()
    registerDashboardCard('p', {
      id: 'c',
      title: 'Card',
      blocks: [
        { type: 'text', text: 'Three days' },
        { type: 'button', label: 'Reset', actionId: 'reset' },
      ],
      onAction,
    })
    render(<PluginCardBody cardKey="plugin:p:c" />)
    expect(screen.getByText('Three days')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(onAction).toHaveBeenCalledWith('reset')
  })

  it('renders nothing for a card that is gone', async () => {
    registerDashboardCard('p', { id: 'c', title: 'Card', blocks: [{ type: 'text', text: 'here' }] })
    const { container } = render(<PluginCardBody cardKey="plugin:p:c" />)
    expect(screen.getByText('here')).toBeInTheDocument()
    await act(async () => unregisterDashboardCards('p'))
    expect(container).toBeEmptyDOMElement()
  })
})
