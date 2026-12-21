// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AgentRun } from '../../core/ai/agent/agents'

const m = vi.hoisted(() => ({
  runs: [] as unknown[],
  agents: [] as unknown[],
  folders: [] as unknown[],
  resumeRun: vi.fn(async () => undefined),
  answerAsk: vi.fn(async () => undefined),
  discardRun: vi.fn(async () => undefined),
  listStagedNotes: vi.fn(),
  approveFolder: vi.fn(async () => true),
}))
vi.mock('../../hooks/useAgentRuns', () => ({ useAgentRuns: () => m.runs }))
vi.mock('../../hooks/useAgents', () => ({ useAgents: () => m.agents }))
vi.mock('../../hooks/useFolders', () => ({ useFolders: () => ({ folders: m.folders }) }))
vi.mock('../../context/NotesContext', () => ({ useNotesContext: () => ({ notes: [] }) }))
vi.mock('../../core/ai/agent/runManager', () => ({ resumeRun: m.resumeRun, discardRun: m.discardRun, answerAsk: m.answerAsk }))
vi.mock('../../core/agentRuns', () => ({ listStagedNotes: m.listStagedNotes }))
vi.mock('../../lib/dialog', () => ({ showConfirmDialog: vi.fn(async () => true) }))
vi.mock('../agents/ReviewNotes', () => ({ ReviewNotes: () => <div>review-notes</div>, approveFolder: m.approveFolder }))
vi.mock('../editor/MarkdownLite', () => ({ MarkdownLite: ({ content }: { content: string }) => <div>{content}</div> }))

import { AgentRunMessage } from './AgentRunMessage'

const agent = { id: 'a1', name: 'Knowledge base creator', icon: 'Bot', limits: { maxSteps: 10, maxNotes: 3 } }
const run = (p: Partial<AgentRun>): AgentRun => ({
  id: 'r1', agentId: 'a1', vaultId: 'v', prompt: 'p', status: 'done', steps: [], transcript: [], answer: '', error: null,
  reviewFolderId: null, conversationId: 'c1', skillIds: [], parentRunId: null, waitedOn: false, depth: 1, stepCount: 0, noteCount: 0, createdAt: 1, updatedAt: 1, ...p,
})

beforeEach(() => {
  vi.clearAllMocks()
  m.agents = [agent]
  m.folders = []
  m.runs = []
})

describe('AgentRunMessage', () => {
  it('shows a running run and its latest step thought', () => {
    m.runs = [run({ status: 'running', steps: [{ tool: 'search_notes', thought: 'Looking around.', at: 1 }] })]
    render(<AgentRunMessage runId="r1" />)
    expect(screen.getByText('Knowledge base creator')).toBeTruthy()
    expect(screen.getByText('Running…', { selector: '[data-status]' })).toBeTruthy()
    expect(screen.getByText('Looking around.')).toBeTruthy()
  })

  it('shows a step label', () => {
    m.runs = [run({ status: 'done', steps: [{ tool: 'web_search', thought: '', at: 1, label: 'Searched: q' }] })]
    render(<AgentRunMessage runId="r1" />)
    fireEvent.click(screen.getByText(/Worked through/))
    expect(screen.getByText('Searched: q')).toBeTruthy()
  })

  it('offers Resume and Discard for an interrupted run, and Resume resumes', () => {
    m.runs = [run({ status: 'interrupted' })]
    render(<AgentRunMessage runId="r1" />)
    expect(screen.getByText('Interrupted')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(m.resumeRun).toHaveBeenCalledWith('r1')
    expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy()
  })

  it('says the agent was deleted and disables Resume', () => {
    m.agents = []
    m.runs = [run({ status: 'interrupted' })]
    render(<AgentRunMessage runId="r1" />)
    expect(screen.getByText('This agent was deleted.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('says the run was removed when it is gone', () => {
    render(<AgentRunMessage runId="nope" />)
    expect(screen.getByText('This run was removed.')).toBeTruthy()
  })

  it('renders the answer and a review card with the staged count', async () => {
    m.runs = [run({ answer: 'All done.', reviewFolderId: 'f1' })]
    m.folders = [{ id: 'f1', agentRunId: 'r1' }]
    m.listStagedNotes.mockResolvedValue([{ id: 'a' }, { id: 'b' }, { id: 'c' }])
    render(<AgentRunMessage runId="r1" />)
    expect(screen.getByText('All done.')).toBeTruthy()
    await waitFor(() => expect(screen.getByText('3 notes waiting for review')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Approve all' }))
    expect(m.approveFolder).toHaveBeenCalled()
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(screen.getByText('review-notes')).toBeTruthy()
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: 'nearest' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }))
    expect(screen.queryByText('review-notes')).toBeNull()
  })

  describe('permission ask', () => {
    const ask = (canAlways: boolean) => run({ status: 'waiting', ask: { id: 'k', permissionId: 'p', action: 'open VS Code', canAlways } })

    it('shows the question and answers each way', () => {
      m.runs = [ask(true)]
      render(<AgentRunMessage runId="r1" />)
      expect(screen.getByText('Knowledge base creator wants to open VS Code.')).toBeTruthy()
      expect(screen.getByText('Waiting for your OK', { selector: '[data-status]' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Allow once' }))
      fireEvent.click(screen.getByRole('button', { name: 'Always allow' }))
      fireEvent.click(screen.getByRole('button', { name: 'Deny' }))
      expect(m.answerAsk.mock.calls).toEqual([['r1', 'k', 'once'], ['r1', 'k', 'always'], ['r1', 'k', 'deny']])
    })

    it('has no Always allow when it cannot be remembered', () => {
      m.runs = [ask(false)]
      render(<AgentRunMessage runId="r1" />)
      expect(screen.queryByRole('button', { name: 'Always allow' })).toBeNull()
    })
  })

  it('nests runs it started and names the one it waits on', () => {
    m.agents = [agent, { id: 'a2', name: 'Summarizer', icon: 'Bot', limits: { maxSteps: 10 } }]
    m.runs = [
      run({ id: 'r2', agentId: 'a2', status: 'running', parentRunId: 'r1', waitedOn: true, answer: 'child answer' }),
      run({ status: 'running' }),
    ]
    const { container } = render(<AgentRunMessage runId="r1" />)
    expect(screen.getByText('Waiting for Summarizer…', { selector: '[data-status]' })).toBeTruthy()
    expect(screen.getByText('Summarizer')).toBeTruthy()
    expect(screen.getByText('child answer')).toBeTruthy()
    expect(container.querySelectorAll('[data-status]')).toHaveLength(2)
  })
})
