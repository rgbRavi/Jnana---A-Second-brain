// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AgentRun, AppliedChange } from '../../core/ai/agent/agents'

const m = vi.hoisted(() => ({
  runs: [] as unknown[],
  agents: [] as unknown[],
  folders: [] as unknown[],
  notes: [] as unknown[],
  resumeRun: vi.fn(async () => undefined),
  answerAsk: vi.fn(async () => undefined),
  discardRun: vi.fn(async () => undefined),
  listStagedNotes: vi.fn(),
  listStagedItems: vi.fn(async (..._a: unknown[]): Promise<unknown[]> => []),
  approveFolder: vi.fn(async () => true),
  undoRunFile: vi.fn(async (..._a: unknown[]) => undefined),
  undoRunChange: vi.fn(async (..._a: unknown[]) => undefined),
  openPath: vi.fn(async (..._a: unknown[]) => undefined),
  confirm: vi.fn(async (..._a: unknown[]) => true),
  toastError: vi.fn(),
}))
vi.mock('../../hooks/useAgentRuns', () => ({ useAgentRuns: () => m.runs }))
vi.mock('../../hooks/useAgents', () => ({ useAgents: () => m.agents }))
vi.mock('../../hooks/useFolders', () => ({ useFolders: () => ({ folders: m.folders }) }))
vi.mock('../../context/NotesContext', () => ({ useNotesContext: () => ({ notes: m.notes }) }))
vi.mock('../../core/ai/agent/runManager', () => ({ resumeRun: m.resumeRun, discardRun: m.discardRun, answerAsk: m.answerAsk, undoRunFile: m.undoRunFile, undoRunChange: m.undoRunChange }))
vi.mock('../../core/apps', () => ({ openPath: m.openPath }))
vi.mock('../../lib/toast', () => ({ toast: { error: m.toastError } }))
vi.mock('../../core/agentRuns', async (orig) => ({ reviewSummary: (await orig<typeof import('../../core/agentRuns')>()).reviewSummary, listStagedNotes: m.listStagedNotes, listStagedItems: m.listStagedItems }))
vi.mock('../../lib/dialog', () => ({ showConfirmDialog: m.confirm }))
vi.mock('../agents/ReviewNotes', () => ({ ReviewNotes: () => <div>review-notes</div>, approveFolder: m.approveFolder }))
vi.mock('../editor/MarkdownLite', () => ({ MarkdownLite: ({ content }: { content: string }) => <div>{content}</div> }))

import { AgentRunMessage } from './AgentRunMessage'
import { whileApproving } from '../../lib/approving'
import { eventBus } from '../../lib/eventBus'

const agent = { id: 'a1', name: 'Knowledge base creator', icon: 'Bot', limits: { maxSteps: 10, maxNotes: 3 } }
const run = (p: Partial<AgentRun>): AgentRun => ({
  id: 'r1', agentId: 'a1', vaultId: 'v', prompt: 'p', status: 'done', steps: [], transcript: [], answer: '', error: null,
  reviewFolderId: null, conversationId: 'c1', skillIds: [], parentRunId: null, waitedOn: false, depth: 1, stepCount: 0, noteCount: 0, createdAt: 1, updatedAt: 1, ...p,
})

beforeEach(() => {
  vi.clearAllMocks()
  m.agents = [agent]
  m.folders = []
  m.notes = []
  m.runs = []
  m.listStagedItems.mockResolvedValue([])
})

describe('AgentRunMessage: approved notes', () => {
  const step = (noteIds?: string[]) => ({ tool: 'create_note', thought: '', at: 1, ...(noteIds && { noteIds }) })
  const note = (id: string, folderId: string | null) => ({ id, title: `Note ${id}`, content: '', folderId, vaultId: 'v' })

  it('opens each note, also one moved elsewhere since, and shows the folder', () => {
    m.listStagedNotes.mockResolvedValue([])
    m.folders = [{ id: 'f1', name: 'Topic', vaultId: 'v' }]
    // n3 was never approved; "mine" is the user's own note, filed there later.
    m.notes = [note('n1', 'f1'), note('n2', null), note('mine', 'f1')]
    m.runs = [run({ reviewFolderId: 'f1', steps: [step(['n1']), step(['n2', 'n3'])] })]
    const open = vi.fn(), reveal = vi.fn()
    eventBus.on('note:navigate', open)
    eventBus.on('explorer:reveal', reveal)
    render(<AgentRunMessage runId="r1" />)
    expect(screen.getByText('2 notes approved')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Open Note mine' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open Note n2' }))
    expect(open).toHaveBeenCalledWith(m.notes[1])
    fireEvent.click(screen.getByRole('button', { name: 'Show folder' }))
    expect(reveal).toHaveBeenCalledWith({ folderId: 'f1', vaultId: 'v' })
    eventBus.off('note:navigate', open)
    eventBus.off('explorer:reveal', reveal)
  })

  it('a run from before notes were recorded lists what is in its folder', () => {
    m.listStagedNotes.mockResolvedValue([])
    m.folders = [{ id: 'f1', name: 'Topic', vaultId: 'v' }]
    m.notes = [note('n1', 'f1'), note('n2', null)]
    m.runs = [run({ reviewFolderId: 'f1', steps: [step()] })]
    render(<AgentRunMessage runId="r1" />)
    expect(screen.getByText('1 note approved')).toBeTruthy()
  })

  it('shows nothing while the notes still wait', () => {
    m.listStagedNotes.mockResolvedValue([])
    m.folders = [{ id: 'f1', name: 'Topic', vaultId: 'v', reviewExpiresAt: 5 }]
    m.runs = [run({ reviewFolderId: 'f1', steps: [step(['n1'])] })]
    render(<AgentRunMessage runId="r1" />)
    expect(screen.queryByRole('group', { name: 'Approved notes' })).toBeNull()
  })
})

describe('AgentRunMessage: approved changes', () => {
  const change = (id: string, p: Partial<AppliedChange> = {}): AppliedChange => ({ id, noteId: 'n1', title: 'Old name', edit: { at: 0, from: '1686', to: '1687' }, ...p })
  const withChanges = (...groups: AppliedChange[][]) => {
    m.listStagedNotes.mockResolvedValue([])
    m.notes = [{ id: 'n1', title: 'Newton', content: '', folderId: null, vaultId: 'v' }]
    m.runs = [run({ steps: groups.map((changes) => ({ tool: 'propose_edit', thought: '', at: 1, changes })) })]
  }
  const group = () => screen.getByRole('group', { name: 'Approved changes' })

  it('shows the part that differs when it comes late in a long text', () => {
    const start = 'Newton published his laws of motion in the Principia of '
    withChanges([change('c1', { edit: { at: 0, from: `${start}1686`, to: `${start}1687` } })])
    render(<AgentRunMessage runId="r1" />)
    expect(screen.getByText('…rincipia of 1686 → …rincipia of 1687')).toBeTruthy()
  })
  it('lists each with the live title and a short old → new, and opens the note', () => {
    const long = `a\n\nb\u200B ${'x'.repeat(34)}\u{1F600}tail`
    withChanges(
      [change('c1'), change('c2', { edit: { at: 0, from: '\n\n', to: '\n\nMore' } })],
      [change('c3', { edit: { at: 0, from: long, to: ' z\n' }, undone: true })],
    )
    const open = vi.fn()
    eventBus.on('note:navigate', open)
    render(<AgentRunMessage runId="r1" />)
    expect(screen.getByText('3 changes approved')).toBeTruthy()
    expect(screen.getAllByText('Newton')).toHaveLength(3)
    expect(screen.getByText('1686 → 1687')).toBeTruthy()
    expect(screen.getByText('Added: More')).toBeTruthy()
    // hidden characters spelled out, line breaks as spaces, 40 characters, the emoji kept whole
    expect(group().textContent).toContain(`a b\\u{200B} ${'x'.repeat(28)}… → z`)
    expect(screen.getAllByRole('button', { name: 'Undo change to Newton' })).toHaveLength(2)
    // one button for the note, last in the group
    const buttons = [...group().querySelectorAll('button')]
    expect(buttons.filter((b) => b.textContent!.startsWith('Open'))).toEqual([buttons[buttons.length - 1]])
    fireEvent.click(screen.getByRole('button', { name: 'Open note' }))
    expect(open).toHaveBeenCalledWith(m.notes[0])
    eventBus.off('note:navigate', open)
  })

  it('asks before undoing, disables Undo while it works, and toasts a failure', async () => {
    withChanges([change('c1')])
    m.confirm.mockResolvedValueOnce(false)
    render(<AgentRunMessage runId="r1" />)
    expect(screen.getByText('1 change approved')).toBeTruthy()
    const button = screen.getByRole('button', { name: 'Undo change to Newton' }) as HTMLButtonElement
    fireEvent.click(button)
    expect(m.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Undo this change to Newton?' }))
    await waitFor(() => expect(button.disabled).toBe(false))
    expect(m.undoRunChange).not.toHaveBeenCalled()

    let fail!: (e: Error) => void
    m.undoRunChange.mockImplementationOnce(() => new Promise<undefined>((_, r) => { fail = r }))
    fireEvent.click(button)
    await waitFor(() => expect(m.undoRunChange).toHaveBeenCalledWith('r1', 'c1'))
    expect(button.disabled).toBe(true)
    fail(new Error("The note changed since, so this can't be undone."))
    await waitFor(() => expect(m.toastError).toHaveBeenCalledWith("The note changed since, so this can't be undone."))
    expect(button.disabled).toBe(false)
  })

  it('says Undone, and keeps the row of a deleted note without Undo', () => {
    withChanges([change('c1', { undone: true }), change('c2', { noteId: 'gone' })])
    render(<AgentRunMessage runId="r1" />)
    expect(screen.getByText('Undone')).toBeTruthy()
    expect(screen.getByText('Old name')).toBeTruthy()
    expect(screen.getByText('Note deleted')).toBeTruthy()
    expect([...group().querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Open note'])
  })

  it('names the notes when there are several', () => {
    withChanges([change('c1'), change('c2', { noteId: 'n2' })])
    m.notes = [...m.notes, { id: 'n2', title: 'Hooke', content: '', folderId: null, vaultId: 'v' }]
    render(<AgentRunMessage runId="r1" />)
    expect(screen.getAllByRole('button', { name: /^Open/ }).map((b) => b.textContent)).toEqual(['Open note: Newton', 'Open note: Hooke'])
  })

  it('shows five, then all', () => {
    withChanges(Array.from({ length: 7 }, (_, i) => change(`c${i}`)))
    render(<AgentRunMessage runId="r1" />)
    expect(screen.getByText('7 changes approved')).toBeTruthy()
    expect(screen.getAllByText('1686 → 1687')).toHaveLength(5)
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(screen.getAllByText('1686 → 1687')).toHaveLength(7)
  })
})

describe('AgentRunMessage', () => {
  it('disables Approve all while an approve runs for its folder', async () => {
    m.folders = [{ id: 'f1' }]
    m.runs = [run({ reviewFolderId: 'f1' })]
    m.listStagedNotes.mockResolvedValue([{ id: 'n1' }])
    render(<AgentRunMessage runId="r1" />)
    const button = (await screen.findByRole('button', { name: 'Approve all' })) as HTMLButtonElement
    let finish!: () => void
    const running = whileApproving('f1', () => new Promise<void>((r) => { finish = r }))
    await waitFor(() => expect(button.disabled).toBe(true))
    finish()
    await running
    await waitFor(() => expect(button.disabled).toBe(false))
  })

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

  it("says a plugin's agent is not available, not deleted, while its plugin is off", () => {
    m.agents = []
    m.runs = [run({ agentId: 'com.acme.writer' })]
    render(<AgentRunMessage runId="r1" />)
    expect(screen.getByText("This agent isn't available. Its plugin may be off.")).toBeTruthy()
  })

  it('says the agent was deleted and disables Resume', () => {
    m.agents = []
    m.runs = [run({ agentId: 'user:a1', status: 'interrupted' })]
    render(<AgentRunMessage runId="r1" />)
    expect(screen.getByText('This agent was deleted.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('counts notes, quizzes and agents in the review line', async () => {
    m.runs = [run({ reviewFolderId: 'f1' })]
    m.folders = [{ id: 'f1', agentRunId: 'r1' }]
    m.listStagedNotes.mockResolvedValue([{ id: 'a' }, { id: 'b', kind: 'quiz' }])
    m.listStagedItems.mockResolvedValue([{ kind: 'jnana.agent' }])
    render(<AgentRunMessage runId="r1" />)
    await waitFor(() => expect(screen.getByText('1 note, 1 quiz, 1 agent waiting for review')).toBeTruthy())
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
    it('says what the agent it would start also sends', () => {
      m.runs = [run({ status: 'waiting', ask: { id: 'k', permissionId: 'jnana.startAgent', action: 'start Drafter', canAlways: true, sends: 'It also sends: Today.' } })]
      render(<AgentRunMessage runId="r1" />)
      expect(screen.getByRole('group', { name: 'Permission request' }).textContent).toMatch(/wants to start Drafter\. It also sends: Today\./)
    })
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

    it('previews the content: 20 lines, line count and size, Show all / Show less', () => {
      const text = Array.from({ length: 25 }, (_, i) => `line ${i + 1}`).join('\n')
      m.runs = [run({ status: 'waiting', ask: { id: 'k', permissionId: 'jnana.saveFile', action: 'save C:/a.cpp', canAlways: true, target: { key: 'C:/a.cpp', label: 'C:/a.cpp', preview: { text, bytes: 3277 } } } })]
      const { container } = render(<AgentRunMessage runId="r1" />)
      const pre = () => container.querySelector('pre')!.textContent
      expect(pre()).toBe(text.split('\n').slice(0, 20).join('\n'))
      expect(screen.getByText('25 lines · 3.2 KB')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
      expect(pre()).toBe(text)
      fireEvent.click(screen.getByRole('button', { name: 'Show less' }))
      expect(pre()).toBe(text.split('\n').slice(0, 20).join('\n'))
    })

    it('shows short content whole, as plain text, with no Show all', () => {
      m.runs = [run({ status: 'waiting', ask: { id: 'k', permissionId: 'jnana.saveFile', action: 'save C:/a.html', canAlways: true, target: { key: 'C:/a.html', label: 'C:/a.html', preview: { text: '<b>hi</b>', bytes: 9 } } } })]
      const { container } = render(<AgentRunMessage runId="r1" />)
      expect(container.querySelector('pre')!.textContent).toBe('<b>hi</b>')
      expect(container.querySelector('b')).toBeNull()
      expect(screen.getByText('1 line · 9 B')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull()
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

  describe('saved files', () => {
    const P = 'C:/Code/hello.cpp'
    const saved = (file: object, status: AgentRun['status'] = 'done') => run({ status, steps: [
      { tool: 'search_notes', thought: '', at: 1 },
      { tool: 'save_file', thought: '', at: 2, label: 'Saved hello.cpp', file: { path: P, created: true, hash: 'h', ...file } },
    ] })

    it('lists each file; Open opens it', () => {
      m.runs = [saved({})]
      render(<AgentRunMessage runId="r1" />)
      expect(screen.getByText('Files')).toBeTruthy()
      expect(screen.getByText('hello.cpp').getAttribute('title')).toBe(P)
      expect(screen.getByText('new')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Open' }))
      expect(m.openPath).toHaveBeenCalledWith(P)
    })

    it('Undo confirms, then undoes that step', async () => {
      m.runs = [saved({})]
      render(<AgentRunMessage runId="r1" />)
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
      await waitFor(() => expect(m.undoRunFile).toHaveBeenCalledWith('r1', 1))
      expect(m.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Delete hello.cpp?' }))
    })

    it('a replaced file asks to restore; declining does nothing', async () => {
      m.runs = [saved({ created: false, backup: 'r1-1' })]
      m.confirm.mockResolvedValueOnce(false)
      render(<AgentRunMessage runId="r1" />)
      expect(screen.getByText('replaced')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
      await waitFor(() => expect(m.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Restore the previous hello.cpp?' })))
      expect(m.undoRunFile).not.toHaveBeenCalled()
    })

    it('an undone file says Undone instead of the buttons', () => {
      m.runs = [saved({ undone: true })]
      render(<AgentRunMessage runId="r1" />)
      expect(screen.getByText('Undone')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Open' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    })

    it('a failed Undo toasts the reason and keeps the buttons', async () => {
      m.runs = [saved({})]
      m.undoRunFile.mockRejectedValueOnce('That file changed since the agent saved it.')
      render(<AgentRunMessage runId="r1" />)
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
      await waitFor(() => expect(m.toastError).toHaveBeenCalledWith('That file changed since the agent saved it.'))
      expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy()
    })

    it('a failed Open toasts the reason', async () => {
      m.runs = [saved({})]
      m.openPath.mockRejectedValueOnce("That file or folder doesn't exist.")
      render(<AgentRunMessage runId="r1" />)
      fireEvent.click(screen.getByRole('button', { name: 'Open' }))
      await waitFor(() => expect(m.toastError).toHaveBeenCalledWith("That file or folder doesn't exist."))
    })

    it('hides Undo while the run is still running', () => {
      m.runs = [saved({}, 'running')]
      render(<AgentRunMessage runId="r1" />)
      expect(screen.getByRole('button', { name: 'Open' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    })
  })
})
