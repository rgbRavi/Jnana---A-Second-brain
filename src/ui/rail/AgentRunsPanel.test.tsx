// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const m = vi.hoisted(() => ({ runs: [] as unknown[] }))
vi.mock('../../core/ai/agent/runManager', () => ({
  launchRun: vi.fn().mockResolvedValue({}),
  cancelRun: vi.fn(),
  resumeRun: vi.fn().mockResolvedValue(undefined),
  discardRun: vi.fn().mockResolvedValue(undefined),
  forgetRun: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('../../hooks/useAgentRuns', () => ({ useAgentRuns: () => m.runs }))
vi.mock('../../hooks/useFolders', () => ({ useFolders: () => ({ folders: [] }) }))
vi.mock('../../hooks/useVaults', () => ({ getActiveVaultId: () => 'v1' }))
vi.mock('../agents/ReviewNotes', () => ({ ReviewNotes: () => null }))
vi.mock('../../lib/dialog', () => ({ showConfirmDialog: vi.fn() }))

import { AgentRunsPanel } from './AgentRunsPanel'
import { launchRun } from '../../core/ai/agent/runManager'
import { showConfirmDialog } from '../../lib/dialog'

const run = (status: string) => ({
  id: 'r1', agentId: 'builtin:knowledge-base', vaultId: 'v1', prompt: 'p', status,
  steps: [{ tool: 'web_search', thought: 'looking', at: 1 }], answer: '', error: null,
  reviewFolderId: null, stepCount: 1, noteCount: 0,
})

describe('AgentRunsPanel', () => {
  beforeEach(() => {
    m.runs = []
    vi.clearAllMocks()
  })

  it('launches after confirm', async () => {
    vi.mocked(showConfirmDialog).mockResolvedValue(true)
    render(<AgentRunsPanel />)
    fireEvent.change(screen.getByPlaceholderText(/what should it/i), { target: { value: 'Teach me transformers' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(launchRun).toHaveBeenCalledWith('builtin:knowledge-base', 'Teach me transformers', 'v1', { conversationId: expect.any(String) }))
    const arg = vi.mocked(showConfirmDialog).mock.calls[0][0] as { message: string }
    expect(arg.message).toContain('40 steps')
    expect(arg.message).toContain('12 notes')
  })

  it('does nothing when the confirm is cancelled', async () => {
    vi.mocked(showConfirmDialog).mockResolvedValue(false)
    render(<AgentRunsPanel />)
    fireEvent.change(screen.getByPlaceholderText(/what should it/i), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(showConfirmDialog).toHaveBeenCalled())
    expect(launchRun).not.toHaveBeenCalled()
  })

  it('disables Start while the prompt is blank', () => {
    render(<AgentRunsPanel />)
    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled()
  })

  it('shows Resume and Discard for an interrupted run', () => {
    m.runs = [run('interrupted')]
    render(<AgentRunsPanel />)
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy()
  })

  it('shows Cancel for a running run', () => {
    m.runs = [run('running')]
    render(<AgentRunsPanel />)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
    expect(screen.getByText('Running')).toBeTruthy()
  })
})
