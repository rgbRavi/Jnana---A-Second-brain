// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'

const saveUserAgent = vi.fn()
const setGranted = vi.fn()
const deleteUserAgent = vi.fn()
vi.mock('../../core/ai/agent/agentStore', () => ({
  saveUserAgent: (d: unknown) => saveUserAgent(d),
  isGranted: () => false,
  setGranted: (...a: unknown[]) => setGranted(...a),
  deleteUserAgent: (id: string) => deleteUserAgent(id),
}))
const saveTextFile = vi.fn()
vi.mock('../../core/saveCsv', () => ({ saveTextFile: (...a: unknown[]) => saveTextFile(...a) }))
const draftAgent = vi.fn()
vi.mock('../../core/ai/agent/draftAgent', () => ({ draftAgent: (...a: unknown[]) => draftAgent(...a) }))
vi.mock('../../core/ai/config', () => ({ loadAiConfig: () => Promise.resolve({ enabled: true }) }))
const showConfirmDialog = vi.fn()
vi.mock('../../lib/dialog', () => ({ showConfirmDialog: (...a: unknown[]) => showConfirmDialog(...a), getDialog: () => null }))

import { AgentEditorHost } from './AgentEditor'
import { openAgentEditor, closeAgentEditor } from './agentEditorStore'

const setup = async () => {
  render(<AgentEditorHost />)
  act(() => openAgentEditor())
  await screen.findByRole('dialog')
}

describe('AgentEditor', () => {
  beforeEach(() => {
    saveUserAgent.mockReset()
    draftAgent.mockReset()
    showConfirmDialog.mockReset()
    setGranted.mockReset()
    deleteUserAgent.mockReset()
    saveTextFile.mockReset()
    act(() => closeAgentEditor())
  })

  const mine = { id: 'user:1', version: 1, source: 'user', name: 'Mine', icon: 'Bot', description: '', instructions: 'Do it.', tools: ['search_notes'], scope: 'optional', output: 'answer', runs: ['chat'], limits: { maxSteps: 10 } } as const
  const openMine = async () => {
    render(<AgentEditorHost />)
    act(() => openAgentEditor(mine as never))
    await screen.findByRole('dialog')
  }

  it('saves the run-without-asking choice with the agent', async () => {
    saveUserAgent.mockImplementation(async (d: unknown) => d)
    await openMine()
    fireEvent.click(screen.getByRole('switch', { name: 'Allow to run without asking' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(setGranted).toHaveBeenCalledWith(expect.objectContaining({ id: 'user:1' }), true))
  })

  it('exports and deletes an existing agent', async () => {
    showConfirmDialog.mockResolvedValue(true)
    await openMine()
    fireEvent.click(screen.getByRole('button', { name: 'Export' }))
    await waitFor(() => expect(saveTextFile).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleteUserAgent).toHaveBeenCalledWith('user:1'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('puts Draft with AI under Instructions, then Tools, Limits and Permissions sections', async () => {
    await setup()
    const order = ['Instructions', 'Draft with AI', 'Tools', 'Limits', 'Permissions'].map((t) => screen.getAllByText(t)[0])
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    expect(screen.getByText('Asks before each run')).toBeTruthy()
  })

  it('a new agent has no Export or Delete', async () => {
    await setup()
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
  })

  it('Save with an empty name shows the error and does not save', async () => {
    await setup()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Name is required.')).toBeTruthy()
    expect(saveUserAgent).not.toHaveBeenCalled()
  })

  it('Draft fills the form and does not save', async () => {
    draftAgent.mockResolvedValue({
      ok: true,
      def: { id: '', version: 1, source: 'user', name: 'Glossary builder', icon: 'Bot', description: '', instructions: 'Do it.', tools: ['search_notes'], scope: 'optional', output: 'answer', runs: ['chat'], limits: { maxSteps: 10 } },
    })
    await setup()
    fireEvent.change(screen.getByLabelText('Draft with AI'), { target: { value: 'glossary' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Draft' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }))
    await waitFor(() => expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Glossary builder'))
    expect(saveUserAgent).not.toHaveBeenCalled()
  })

  it('on an existing agent, Revise sends the current form so the AI edits it', async () => {
    draftAgent.mockResolvedValue({ ok: true, def: { ...mine, instructions: 'Do it. Cite sources.' } })
    await openMine()
    fireEvent.change(screen.getByLabelText('Revise with AI'), { target: { value: 'cite sources' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Revise' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Revise' }))
    await waitFor(() => expect((screen.getByLabelText('Instructions') as HTMLTextAreaElement).value).toBe('Do it. Cite sources.'))
    expect(draftAgent).toHaveBeenCalledWith('cite sources', expect.anything(), expect.objectContaining({ name: 'Mine', instructions: 'Do it.' }))
  })

  it('shows draft errors inline and leaves the form alone', async () => {
    draftAgent.mockResolvedValue({ ok: false, errors: ['Bad reply.'] })
    await setup()
    fireEvent.change(screen.getByLabelText('Draft with AI'), { target: { value: 'x' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Draft' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }))
    expect(await screen.findByText('Bad reply.')).toBeTruthy()
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('')
  })

  it('shows the web search slider only while web_search is checked', async () => {
    await setup()
    expect(screen.queryByText('Max web searches')).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: /web_search/ }))
    expect(screen.getByText('Max web searches')).toBeTruthy()
    expect(screen.queryByText('Max page reads')).toBeNull()
  })

  it('focuses the Name field on open', async () => {
    await setup()
    expect(document.activeElement).toBe(screen.getByLabelText('Name'))
  })

  it('append_to_note is disabled', async () => {
    await setup()
    expect(screen.getByRole('switch', { name: /append_to_note/ })).toBeDisabled()
  })

  it('Esc with edits asks for confirmation', async () => {
    showConfirmDialog.mockResolvedValue(false)
    await setup()
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'X' } })
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(showConfirmDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'Discard changes?' })))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('Esc without edits closes at once', async () => {
    await setup()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(showConfirmDialog).not.toHaveBeenCalled()
  })
})
