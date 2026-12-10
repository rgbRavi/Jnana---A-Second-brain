// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const m = vi.hoisted(() => ({ convs: [] as unknown[], runs: [] as unknown[] }))
vi.mock('../../core/chat', () => ({ listConversations: vi.fn(async () => m.convs) }))
vi.mock('../../hooks/useAgentRuns', () => ({ useAgentRuns: () => m.runs }))
vi.mock('../../hooks/useVaults', () => ({ useActiveVaultId: () => 'v1' }))
vi.mock('../../core/agentRuns', () => ({ listStagedNotes: vi.fn(async () => []) }))
vi.mock('../../core/saveCsv', () => ({ saveTextFile: vi.fn() }))
vi.mock('../../core/ai/agent/agentStore', async (orig) => ({
  ...(await orig<object>()),
  saveUserAgent: vi.fn(),
}))
vi.mock('../../lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))

import { AgentsPanel } from './AgentsPanel'
import { saveUserAgent } from '../../core/ai/agent/agentStore'
import { listStagedNotes } from '../../core/agentRuns'
import { toast } from '../../lib/toast'
import { eventBus } from '../../lib/eventBus'

describe('AgentsPanel', () => {
  beforeEach(() => {
    m.convs = []
    m.runs = []
    vi.clearAllMocks()
  })

  it('shows built-ins with a badge and no Delete in the menu', () => {
    render(<AgentsPanel />)
    const row = screen.getByText('Knowledge base creator').closest('li')!
    expect(row.textContent).toContain('Built-in')
    fireEvent.contextMenu(row)
    expect(screen.getByText('Duplicate to edit')).toBeTruthy()
    expect(screen.queryByText('Delete')).toBeNull()
  })

  it('lists only agent chats and opens one on click', async () => {
    m.convs = [
      { id: 'c1', mode: 'chat', title: 'KB chat', updatedAt: 2, agentId: 'builtin:knowledge-base' },
      { id: 'c2', mode: 'chat', title: 'Plain chat', updatedAt: 1, agentId: null },
    ]
    const h = vi.fn()
    eventBus.on('agent:openChat', h)
    render(<AgentsPanel />)
    fireEvent.click(await screen.findByText('KB chat'))
    expect(screen.queryByText('Plain chat')).toBeNull()
    expect(h).toHaveBeenCalledWith({ conversationId: 'c1' })
    eventBus.off('agent:openChat', h)
  })

  it('toasts validation errors for an invalid import and saves nothing', async () => {
    const { container } = render(<AgentsPanel />)
    const input = container.querySelector('input[type=file]') as HTMLInputElement
    const file = new File(['{"nope":1}'], 'x.json', { type: 'application/json' })
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(saveUserAgent).not.toHaveBeenCalled()
  })

  it('clicking an agent row opens its menu', () => {
    render(<AgentsPanel />)
    fireEvent.click(screen.getByText('Knowledge base creator').closest('li')!)
    expect(screen.getByText('Duplicate to edit')).toBeTruthy()
  })

  it('does not re-check staged notes when a done run only gains a step', async () => {
    m.convs = [{ id: 'c1', mode: 'chat', title: 'KB chat', updatedAt: 2, agentId: 'builtin:knowledge-base' }]
    const run = { id: 'r1', conversationId: 'c1', status: 'done', reviewFolderId: 'f1', createdAt: 1, steps: [] }
    m.runs = [run]
    const { rerender } = render(<AgentsPanel />)
    await screen.findByText('KB chat')
    await waitFor(() => expect(listStagedNotes).toHaveBeenCalledTimes(1))
    m.runs = [{ ...run, steps: [{}] }]
    rerender(<AgentsPanel />)
    await new Promise((r) => setTimeout(r, 20))
    expect(listStagedNotes).toHaveBeenCalledTimes(1)
  })
})
