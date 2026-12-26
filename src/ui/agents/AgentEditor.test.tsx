// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, cleanup, within } from '@testing-library/react'

const saveUserAgent = vi.fn()
const setPermissionRows = vi.fn()
let stored: Record<string, unknown[]> = {}
const pickApp = vi.fn()
const deleteUserAgent = vi.fn()
vi.mock('../../core/ai/agent/agentStore', () => ({
  saveUserAgent: (d: unknown) => saveUserAgent(d),
  getAgents: () => [],
  deleteUserAgent: (id: string) => deleteUserAgent(id),
}))
vi.mock('../../core/ai/agent/agentPermissions', async (orig) => ({
  ...(await orig<typeof import('../../core/ai/agent/agentPermissions')>()),
  permissionRows: (_a: string, id: string) => stored[id] ?? [],
  setPermissionRows: (...a: unknown[]) => setPermissionRows(...a),
}))
vi.mock('../../core/apps', () => ({ pickApp: () => pickApp(), pickFolder: vi.fn() }))
const saveTextFile = vi.fn()
vi.mock('../../core/saveCsv', () => ({ saveTextFile: (...a: unknown[]) => saveTextFile(...a) }))
const draftAgent = vi.fn()
vi.mock('../../core/ai/agent/draftAgent', () => ({ draftAgent: (...a: unknown[]) => draftAgent(...a) }))
let aiConfig: Record<string, unknown> = { enabled: true }
vi.mock('../../core/ai/config', () => ({ loadAiConfig: () => Promise.resolve(aiConfig) }))
const toastError = vi.fn()
vi.mock('../../lib/toast', () => ({ toast: { error: (...a: unknown[]) => toastError(...a) } }))
const showConfirmDialog = vi.fn()
const showPromptDialog = vi.fn()
vi.mock('../../lib/dialog', () => ({
  showConfirmDialog: (...a: unknown[]) => showConfirmDialog(...a),
  showPromptDialog: (...a: unknown[]) => showPromptDialog(...a),
  getDialog: () => null,
}))

import { registerOutput } from '../../core/ai/agent/outputRegistry'
import { registerTool } from '../../core/ai/agent/toolRegistry'
import { registerLimit } from '../../core/ai/agent/limits'
import { registerPermission } from '../../core/ai/agent/permissions'
import { registerContext } from '../../core/ai/agent/contextRegistry'
import { registerTrigger } from '../../core/ai/agent/triggerRegistry'
import { registerEditorSection } from '../../core/ai/agent/editorSections'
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
    showPromptDialog.mockReset()
    setPermissionRows.mockReset()
    stored = {}
    pickApp.mockReset()
    deleteUserAgent.mockReset()
    saveTextFile.mockReset()
    aiConfig = { enabled: true }
    act(() => closeAgentEditor())
  })

  const mine = { id: 'user:1', version: 1, source: 'user', name: 'Mine', icon: 'Bot', description: '', instructions: 'Do it.', tools: ['search_notes'], scope: 'optional', outputs: [], runs: ['chat'], limits: { maxSteps: 10 } } as const
  const openMine = async () => {
    render(<AgentEditorHost />)
    act(() => openAgentEditor(mine as never))
    await screen.findByRole('dialog')
  }

  const choose = (name: RegExp | string, option: string) => {
    fireEvent.click(screen.getByRole('combobox', { name }))
    fireEvent.pointerDown(screen.getByRole('option', { name: option }))
  }

  it('calls a deleted form-made tool that, never by its id', async () => {
    render(<AgentEditorHost />)
    act(() => openAgentEditor({ ...mine, tools: ['mytool:0b9f6c1e'] } as never))
    await screen.findByRole('dialog')
    expect(screen.getByRole('switch', { name: /a tool that was deleted/i })).toBeChecked()
    expect(screen.queryByText(/mytool:/)).toBeNull()
  })

  it('saves Run without asking as an allow-all row', async () => {
    saveUserAgent.mockImplementation(async (d: unknown) => d)
    await openMine()
    choose(/^Run without asking/, 'Always allow')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(setPermissionRows).toHaveBeenCalledWith('user:1', 'jnana.runWithoutAsking', [expect.objectContaining({ target: '*', decision: 'allow' })]))
  })

  it('Open an app: any-ask by default, named list saved with a refuse-all row', async () => {
    saveUserAgent.mockImplementation(async (d: object) => ({ ...d, id: 'user:x' }))
    pickApp.mockResolvedValue({ path: 'C:/Code.exe', name: 'VS Code' })
    await setup()
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'X' } })
    fireEvent.change(screen.getByLabelText('Instructions'), { target: { value: 'Do it.' } })
    expect(screen.queryByRole('combobox', { name: /^Open an app/ })).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: /^Open an app/ }))
    expect(screen.getByRole('combobox', { name: /^Open an app/ })).toHaveTextContent('Any app — ask each time')
    expect(screen.getByText(/· 2 more/)).toBeInTheDocument()
    choose(/^Open an app/, 'Only the ones listed')
    fireEvent.click(screen.getByRole('button', { name: 'Add app…' }))
    await screen.findByText('VS Code')
    choose(/^VS Code decision/, 'Allow')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(setPermissionRows).toHaveBeenCalledWith('user:x', 'jnana.openApp', [
      expect.objectContaining({ target: '*', decision: 'refuse' }),
      expect.objectContaining({ target: 'C:/Code.exe', label: 'VS Code', decision: 'allow' }),
    ]))
  })

  it('rows from an Always click read as Any — ask each time with the entry listed, and save back unchanged', async () => {
    saveUserAgent.mockImplementation(async (d: unknown) => d)
    stored['jnana.openApp'] = [{ target: 'C:/Code.exe', label: 'VS Code', decision: 'allow', fingerprint: 'open_app' }]
    render(<AgentEditorHost />)
    act(() => openAgentEditor({ ...mine, tools: ['open_app'] } as never))
    await screen.findByRole('dialog')
    expect(screen.getByRole('combobox', { name: /^Open an app/ })).toHaveTextContent('Any app — ask each time')
    expect(screen.getByRole('combobox', { name: /^VS Code decision/ })).toHaveTextContent('Allow')
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(setPermissionRows).toHaveBeenCalledWith('user:1', 'jnana.openApp', [
      { target: 'C:/Code.exe', label: 'VS Code', decision: 'allow', fingerprint: 'open_app' },
    ]))
  })

  it('Any — always allow hides named entries and saves just the allow row', async () => {
    saveUserAgent.mockImplementation(async (d: unknown) => d)
    stored['jnana.openApp'] = [{ target: 'C:/Code.exe', label: 'VS Code', decision: 'ask', fingerprint: 'open_app' }]
    render(<AgentEditorHost />)
    act(() => openAgentEditor({ ...mine, tools: ['open_app'] } as never))
    await screen.findByRole('dialog')
    choose(/^Open an app/, 'Any app — always allow')
    expect(screen.queryByRole('combobox', { name: /^VS Code decision/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(setPermissionRows).toHaveBeenCalledWith('user:1', 'jnana.openApp', [
      expect.objectContaining({ target: '*', decision: 'allow' }),
    ]))
  })

  it('changing the limits resets Run without asking until it is allowed again', async () => {
    saveUserAgent.mockImplementation(async (d: unknown) => d)
    const { agentFingerprint } = await vi.importActual<typeof import('../../core/ai/agent/agentDefinition')>('../../core/ai/agent/agentDefinition')
    stored['jnana.runWithoutAsking'] = [{ target: '*', label: '', decision: 'allow', fingerprint: agentFingerprint(mine as never) }]
    await openMine()
    expect(screen.getByRole('combobox', { name: /^Run without asking/ })).toHaveTextContent('Always allow')
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Max steps' }), { key: 'ArrowRight' })
    expect(screen.getByRole('combobox', { name: /^Run without asking/ })).toHaveTextContent('Ask before each run')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(setPermissionRows).toHaveBeenCalledWith('user:1', 'jnana.runWithoutAsking', []))
  })

  it('Run without asking can be allowed again after a limit change', async () => {
    saveUserAgent.mockImplementation(async (d: unknown) => d)
    const { agentFingerprint } = await vi.importActual<typeof import('../../core/ai/agent/agentDefinition')>('../../core/ai/agent/agentDefinition')
    await openMine()
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Max steps' }), { key: 'ArrowRight' })
    choose(/^Run without asking/, 'Always allow')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(setPermissionRows).toHaveBeenCalledWith('user:1', 'jnana.runWithoutAsking', [
      expect.objectContaining({ target: '*', decision: 'allow', fingerprint: agentFingerprint({ ...mine, limits: { maxSteps: 11 } } as never) }),
    ]))
  })

  it('turning on a tool resets only the permissions it changes', async () => {
    const def = { ...mine, tools: ['open_app'] }
    stored['jnana.openApp'] = [{ target: '*', label: '', decision: 'allow', fingerprint: 'open_app' }]
    stored['jnana.openPath'] = [{ target: '*', label: '', decision: 'allow', fingerprint: 'open_app' }]
    render(<AgentEditorHost />)
    act(() => openAgentEditor(def as never))
    await screen.findByRole('dialog')
    expect(screen.getByRole('combobox', { name: /^Open an app/ })).toHaveTextContent('Any app — always allow')
    expect(screen.getByRole('combobox', { name: /^Open a file or folder/ })).toHaveTextContent('always allow')
    fireEvent.click(screen.getByRole('switch', { name: /^Open a file or folder/ }))
    expect(screen.getByRole('combobox', { name: /^Open an app/ })).toHaveTextContent('Any app — always allow')
    expect(screen.getByRole('combobox', { name: /^Open a file or folder/ })).toHaveTextContent('ask each time')
  })

  it('Save a file brings a Save files block: any folder, ask each time, with Add folder…', async () => {
    await setup()
    expect(screen.queryByRole('combobox', { name: /^Save files/ })).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: /^Files on your computer/ }))
    expect(screen.getByRole('combobox', { name: /^Save files/ })).toHaveTextContent('Any folder — ask each time')
    expect(screen.getByRole('button', { name: 'Add folder…' })).toBeInTheDocument()
  })

  it('turning the tool off hides its permission block', async () => {
    await setup()
    fireEvent.click(screen.getByRole('switch', { name: /^Open an app/ }))
    expect(screen.getByRole('combobox', { name: /^Open an app/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('switch', { name: /^Open an app/ }))
    expect(screen.queryByRole('combobox', { name: /^Open an app/ })).toBeNull()
  })

  it('a rejected pick adds nothing and says why', async () => {
    pickApp.mockRejectedValue(new Error("That isn't an app Jnana can open."))
    await setup()
    fireEvent.click(screen.getByRole('switch', { name: /^Open an app/ }))
    choose(/^Open an app/, 'Only the ones listed')
    fireEvent.click(screen.getByRole('button', { name: 'Add app…' }))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("That isn't an app Jnana can open."))
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
  })

  it('Cancel after a permission edit asks to discard', async () => {
    showConfirmDialog.mockResolvedValue(false)
    await openMine()
    choose(/^Run without asking/, 'Always allow')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(showConfirmDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'Discard changes?' })))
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
      def: { id: '', version: 1, source: 'user', name: 'Glossary builder', icon: 'Bot', description: '', instructions: 'Do it.', tools: ['search_notes'], scope: 'optional', outputs: [], runs: ['chat'], limits: { maxSteps: 10 } },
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
    expect(screen.getByText('Max web searches')).toBeTruthy()
    fireEvent.click(screen.getByRole('switch', { name: /^Web search/ }))
    expect(screen.queryByText('Max web searches')).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: /^Web search/ }))
    expect(screen.getByText('Max web searches')).toBeTruthy()
    expect(screen.getByText('Max page reads')).toBeTruthy()
  })

  it('shows the Max agents started slider only while start_agent is on', async () => {
    await setup()
    expect(screen.queryByText('Max agents started')).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: /^Start other agents/ }))
    expect(screen.getByText('Max agents started')).toBeTruthy()
    expect(screen.getByText(/3 agents/)).toBeTruthy()
  })

  it('shows the Max file size slider only while save_file is on, and saves it only then', async () => {
    saveUserAgent.mockImplementation(async (d: unknown) => d)
    await openMine()
    expect(screen.queryByText('Max file size')).toBeNull()
    expect(screen.queryByText(/MB files/)).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: /^Files on your computer/ }))
    expect(screen.getByText('Max file size')).toBeTruthy()
    expect(screen.getByText('5 MB')).toBeTruthy()
    expect(screen.getByText(/5 MB files/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saveUserAgent).toHaveBeenCalledWith(expect.objectContaining({ limits: { maxSteps: 10, maxFileMB: 5 } })))
  })

  describe('plugin limits', () => {
    const limit = { id: 'com.acme.calls', label: 'Max calls', min: 1, max: 5, default: 2, format: (n: number) => `${n} calls` }
    const register = () => {
      const offs = [registerLimit(limit), registerTool({ id: 'com.acme.t', label: 'Acme tool', summary: '', source: 'Acme', limits: [limit.id], make: () => null })]
      return () => offs.forEach((off) => off())
    }
    const open = async (def: unknown) => {
      render(<AgentEditorHost />)
      act(() => openAgentEditor(def as never))
      await screen.findByRole('dialog')
    }
    const save = async (limits: Record<string, number>) => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(saveUserAgent).toHaveBeenCalledWith(expect.objectContaining({ limits })))
    }

    it("shows a tool's plugin limit only while the tool is on", async () => {
      const off = register()
      saveUserAgent.mockImplementation(async (d: unknown) => d)
      await openMine()
      expect(screen.queryByText('Max calls')).toBeNull()
      fireEvent.click(screen.getByRole('switch', { name: /^Acme tool/ }))
      expect(screen.getByText('Max calls')).toBeTruthy()
      expect(screen.getByText(/10 steps · 2 calls/)).toBeTruthy()
      fireEvent.click(screen.getByRole('switch', { name: /^Acme tool/ }))
      expect(screen.queryByText('Max calls')).toBeNull()
      await save({ maxSteps: 10 })
      off()
    })

    it('keeps a saved limit whose plugin is off, also after a draft', async () => {
      saveUserAgent.mockImplementation(async (d: unknown) => d)
      draftAgent.mockResolvedValue({ ok: true, def: { ...mine, limits: { maxSteps: 12 } } })
      await open({ ...mine, limits: { maxSteps: 10, 'com.acme.calls': 7 } })
      fireEvent.change(screen.getByLabelText('Revise with AI'), { target: { value: 'change it' } })
      await waitFor(() => expect((screen.getByRole('button', { name: 'Revise' }) as HTMLButtonElement).disabled).toBe(false))
      fireEvent.click(screen.getByRole('button', { name: 'Revise' }))
      await screen.findByText(/12 steps/)
      await save({ maxSteps: 12, 'com.acme.calls': 7 })
    })

    it('saves a limit clamped into a range its plugin narrowed', async () => {
      const off = register()
      saveUserAgent.mockImplementation(async (d: unknown) => d)
      await open({ ...mine, tools: ['com.acme.t'], limits: { maxSteps: 10, 'com.acme.calls': 9 } })
      await save({ maxSteps: 10, 'com.acme.calls': 5 })
      off()
    })
  })

  it('focuses the Name field on open', async () => {
    await setup()
    expect(document.activeElement).toBe(screen.getByLabelText('Name'))
  })

  it('append_to_note is disabled', async () => {
    await setup()
    expect(screen.getByRole('switch', { name: /^Add to a note/ })).toBeDisabled()
  })

  const openWith = async (tools: string[]) => {
    render(<AgentEditorHost />)
    act(() => openAgentEditor({ ...mine, tools } as never))
    await screen.findByRole('dialog')
  }

  it('a new agent starts with the read-only core tools on and no output', async () => {
    await setup()
    for (const n of [/^Search notes/, /^Read note/, /^Web search/, /^Read web page/]) expect(screen.getByRole('switch', { name: n })).toBeChecked()
    expect(screen.getByRole('switch', { name: /^Notes/ })).not.toBeChecked()
    expect(screen.getByText('Answer only')).toBeInTheDocument()
    expect(screen.getByText('4 on')).toBeInTheDocument()
    expect(screen.getByText('It can always answer in the chat.')).toBeInTheDocument()
  })

  it('output tools are not listed under Tools', async () => {
    await setup()
    expect(screen.queryByRole('switch', { name: /^Create note/ })).toBeNull()
    expect(screen.queryByRole('switch', { name: /^Save a file/ })).toBeNull()
  })

  it('turning Notes on adds create_note and names it in the summary; off removes it', async () => {
    saveUserAgent.mockImplementation(async (d: unknown) => d)
    await openMine()
    fireEvent.click(screen.getByRole('switch', { name: /^Notes/ }))
    expect(screen.getByText('Max notes')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saveUserAgent).toHaveBeenCalledWith(expect.objectContaining({ tools: ['search_notes', 'create_note'], outputs: ['jnana.note'] })))
  })

  it('an agent with outputs: [jnana.note] opens with Notes on and Max notes', async () => {
    render(<AgentEditorHost />)
    act(() => openAgentEditor({ ...mine, tools: ['create_note'], outputs: ['jnana.note'] } as never))
    await screen.findByRole('dialog')
    expect(screen.getByRole('switch', { name: /^Notes/ })).toBeChecked()
    expect(screen.getByText('Max notes')).toBeTruthy()
  })

  it('turning Quizzes on adds create_quiz and jnana.quiz; unregistered tool disables it with a hint', async () => {
    saveUserAgent.mockImplementation(async (d: unknown) => d)
    const off = registerOutput({ id: 'jnana.quiz', label: 'Quizzes', summary: 'Make quizzes for you to review', icon: 'GraduationCap', tool: 'create_quiz', storage: { note: 'quiz' } })
    try {
      await openMine()
      expect(screen.getByRole('switch', { name: /^Quizzes/ })).toBeDisabled()
      expect(screen.getByText('Turn on the Quiz plugin to use this.')).toBeInTheDocument()
      const rm = registerTool({ id: 'jnana.create_quiz', name: 'create_quiz', label: 'Create quiz', summary: 's', source: 'Quiz', writes: true, make: () => null })
      cleanup()
      await openMine()
      fireEvent.click(screen.getByRole('switch', { name: /^Quizzes/ }))
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(saveUserAgent).toHaveBeenCalledWith(expect.objectContaining({ tools: ['search_notes', 'create_quiz'], outputs: ['jnana.quiz'] })))
      rm()
    } finally { off() }
  })

  it('Select all and Deselect all leave output tools alone', async () => {
    render(<AgentEditorHost />)
    act(() => openAgentEditor({ ...mine, tools: ['create_note'], outputs: ['jnana.note'] } as never))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    expect(screen.getByRole('switch', { name: /^Files on your computer/ })).not.toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Deselect all' }))
    expect(screen.getByRole('switch', { name: /^Notes/ })).toBeChecked()
  })

  it('More tools opens after a draft that uses a non-core tool', async () => {
    draftAgent.mockResolvedValue({ ok: true, def: { ...mine, tools: ['search_notes', 'recent_notes'] } })
    await setup()
    fireEvent.change(screen.getByLabelText('Draft with AI'), { target: { value: 'x' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Draft' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }))
    await waitFor(() => expect(screen.getByText('More tools (8)').closest('details')).toHaveAttribute('open'))
  })

  it('Select all keeps an already-checked unavailable tool', async () => {
    await openWith(['append_to_note'])
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    expect(screen.getByRole('switch', { name: /^Add to a note/ })).toBeChecked()
  })

  it('More tools opens when an existing agent uses one', async () => {
    await openWith(['recent_notes'])
    expect(screen.getByText('More tools (8)').closest('details')).toHaveAttribute('open')
  })

  it('Select all skips tools agents cannot use; Deselect all clears', async () => {
    await setup()
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    expect(screen.getByText('9 on')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: /^Add to a note/ })).not.toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Deselect all' }))
    expect(screen.getByText('0 on')).toBeInTheDocument()
  })

  it('warns local-model users past six tools', async () => {
    aiConfig = { enabled: true, chatProvider: 'ollama' }
    await setup()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Draft' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    expect(await screen.findByText('Local models work best with a few tools.')).toBeInTheDocument()
  })

  it('keeps unknown stored tools visible as Not available', async () => {
    await openWith(['search_notes', 'p.gone'])
    expect(screen.getByText('p.gone')).toBeInTheDocument()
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

  describe('plugin parts', () => {
    const offs: Array<() => void> = []
    const tool = (id: string, label: string, extra: object = {}) =>
      offs.push(registerTool({ id, label, summary: 's', source: 'Weather', make: () => null, ...extra }))
    const permission = (id: string, targetLabel?: string) =>
      offs.push(registerPermission({ id, label: 'Check weather', scoped: !!targetLabel, targetLabel, describe: () => 'check' }))
    afterEach(() => offs.splice(0).forEach((off) => off()))

    it('badges a plugin’s tool and output rows with its name, not Jnana’s own', async () => {
      tool('com.acme.forecast', 'Forecast')
      tool('com.acme.report', 'Report tool')
      offs.push(registerOutput({ id: 'com.acme.reports', label: 'Reports', summary: 's', icon: 'Bot', tool: 'com.acme.report', storage: { note: null }, source: 'Weather' }))
      await setup()
      expect(screen.getByRole('switch', { name: /^Forecast/ })).toHaveAccessibleName('ForecastWeather')
      expect(screen.getByRole('switch', { name: /^Reports/ })).toHaveAccessibleName('ReportsWeather')
      expect(screen.getByRole('switch', { name: /^Search notes/ })).toHaveAccessibleName('Search notes')
      expect(screen.getByRole('switch', { name: /^Notes/ })).toHaveAccessibleName('Notes')
    })

    it('shows a lock on a tool that needs a permission', async () => {
      permission('com.acme.check')
      tool('com.acme.forecast', 'Forecast', { permissions: [{ id: 'com.acme.check' }] })
      tool('com.acme.plain', 'Plain')
      await setup()
      const lock = within(screen.getByText('Forecast').closest('label')!).getByRole('img', { name: 'Needs a permission' })
      expect(lock).toHaveAttribute('title', 'Needs a permission')
      expect(within(screen.getByText('Plain').closest('label')!).queryByRole('img')).toBeNull()
    })

    it('keeps an unregistered output on as Not available, saves it unchanged, and removes it when switched off', async () => {
      saveUserAgent.mockImplementation(async (d: unknown) => d)
      const def = { ...mine, tools: ['com.acme.gone'], outputs: ['com.acme.lost'] }
      const open = async () => {
        render(<AgentEditorHost />)
        act(() => openAgentEditor(def as never))
        await screen.findByRole('dialog')
      }
      await open()
      expect(screen.getByRole('switch', { name: /^com\.acme\.lost.*Not available/ })).toBeChecked()
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(saveUserAgent).toHaveBeenLastCalledWith(expect.objectContaining({ tools: ['com.acme.gone'], outputs: ['com.acme.lost'] })))
      cleanup()
      await open()
      fireEvent.click(screen.getByRole('switch', { name: /^com\.acme\.lost/ }))
      expect(screen.queryByRole('switch', { name: /^com\.acme\.lost/ })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(saveUserAgent).toHaveBeenLastCalledWith(expect.objectContaining({ outputs: [] })))
    })

    const openWeather = async (targetLabel?: string) => {
      permission('com.acme.check', targetLabel)
      tool('com.acme.forecast', 'Forecast', { permissions: [{ id: 'com.acme.check' }] })
      await openWith(['com.acme.forecast'])
    }

    it('asks for a plugin’s target in a text prompt', async () => {
      saveUserAgent.mockImplementation(async (d: unknown) => d)
      await openWeather('city')
      const addCity = () => fireEvent.click(screen.getByRole('button', { name: 'Add city…' }))
      for (const answer of [null, '   ']) {
        showPromptDialog.mockResolvedValueOnce(answer)
        await act(async () => addCity())
        expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
      }
      showPromptDialog.mockResolvedValueOnce(' Pune ')
      await act(async () => addCity())
      expect(showPromptDialog).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Add city' }))
      expect(screen.getByRole('combobox', { name: /^Pune decision/ })).toHaveTextContent('Allow')
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(setPermissionRows).toHaveBeenCalledWith('user:1', 'com.acme.check', [
        expect.objectContaining({ target: 'Pune', label: 'Pune', decision: 'allow' }),
      ]))
    })

    it('never turns a typed * into the allow-any row', async () => {
      await openWeather('city')
      showPromptDialog.mockResolvedValueOnce('*')
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Add city…' })))
      expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
      expect(toastError).toHaveBeenCalled()
    })

    it.each(['app', 'agent'])('a plugin target called %s still gets the text prompt', async (label) => {
      await openWeather(label)
      showPromptDialog.mockResolvedValue(null)
      await act(async () => fireEvent.click(screen.getByRole('button', { name: `Add ${label}…` })))
      expect(showPromptDialog).toHaveBeenCalled()
      expect(pickApp).not.toHaveBeenCalled()
    })

    it('offers only two choices for an unscoped plugin permission', async () => {
      await openWeather()
      fireEvent.click(screen.getByRole('combobox', { name: /^Check weather/ }))
      expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Ask each time', 'Always allow'])
    })

    it('keeps the stored answer of a permission that registers while the editor is open', async () => {
      saveUserAgent.mockImplementation(async (d: unknown) => d)
      stored['com.acme.check'] = [{ target: '*', label: '', decision: 'allow', fingerprint: JSON.stringify(['com.acme.forecast', { action: 'check' }]) }]
      tool('com.acme.forecast', 'Forecast', { permissions: [{ id: 'com.acme.check' }] })
      await openWith(['com.acme.forecast'])
      permission('com.acme.check')
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed' } })
      expect(screen.getByRole('combobox', { name: /^Check weather/ })).toHaveTextContent('Always allow')
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(setPermissionRows).toHaveBeenCalledWith('user:1', 'com.acme.check', [
        expect.objectContaining({ target: '*', decision: 'allow' }),
      ]))
    })
  })
})

describe('AgentEditor: who a part comes from', () => {
  it('badges by id, not by name, and names the plugin on its permission rows', async () => {
    const offs = [
      registerPermission({ id: 'com.p.save', label: 'Save files', source: 'Jnana Tools', scoped: false, describe: () => 'save' }),
      registerTool({ id: 'com.p.tool', label: 'Theirs', summary: 's', source: 'Jnana', permissions: [{ id: 'com.p.save' }], make: () => null }),
      registerTool({ id: 'jnana.q.make', name: 'make_q', label: 'Ours', summary: 's', source: 'Quiz', make: () => null }),
    ]
    render(<AgentEditorHost />)
    act(() => openAgentEditor({ id: 'user:2', version: 1, source: 'user', name: 'M', icon: 'Bot', description: '', instructions: 'x', tools: ['com.p.tool', 'make_q'], scope: 'optional', outputs: [], runs: ['chat'], limits: { maxSteps: 10 } }))
    await screen.findByRole('dialog')
    expect(screen.getByRole('switch', { name: /Theirs/ }).closest('div')!.parentElement!.textContent).toContain('Jnana')
    expect(screen.queryByText('Quiz')).toBeNull()
    expect(screen.getByRole('combobox', { name: /^Save files \(Jnana Tools plugin\)/ })).toBeTruthy()
    expect(screen.getByText('Jnana Tools')).toBeTruthy()
    act(() => closeAgentEditor())
    offs.forEach((o) => o())
  })
})

describe('AgentEditor: context, triggers and plugin settings', () => {
  const offs: Array<() => void> = []
  beforeEach(() => {
    saveUserAgent.mockReset().mockImplementation(async (d: unknown) => d)
    setPermissionRows.mockReset()
    draftAgent.mockReset()
    stored = {}
    aiConfig = { enabled: true }
    act(() => closeAgentEditor())
  })
  afterEach(() => offs.splice(0).forEach((off) => off()))

  // As the validator writes it, so an unchanged save compares equal.
  const base = { id: 'user:1', version: 1, source: 'user', name: 'Mine', icon: 'Bot', description: '', instructions: 'Do it.', tools: ['search_notes'], scope: 'optional', outputs: [], runs: ['chat', 'background'], limits: { maxSteps: 10 } }
  const open = async (def?: object) => {
    render(<AgentEditorHost />)
    act(() => openAgentEditor(def as never))
    await screen.findByRole('dialog')
  }
  const summary = (title: string) => screen.getByText(title).closest('summary')!
  const expand = async (title: string) => {
    fireEvent.click(summary(title))
    await waitFor(() => expect(summary(title).parentElement!.querySelector('[role="switch"]')).not.toBeNull())
  }
  const saved = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saveUserAgent).toHaveBeenCalled())
    return saveUserAgent.mock.calls[0][0] as Record<string, any>
  }
  const trigger = (id: string, label: string, source?: string) => offs.push(registerTrigger({ id, label, summary: `about ${id}`, source }))
  const context = (id: string, label: string, source?: string) => offs.push(registerContext({ id, label, summary: `about ${id}`, source, collect: () => '' }))
  const fingerprint = async (def: object) => {
    const { agentFingerprint } = await vi.importActual<typeof import('../../core/ai/agent/agentDefinition')>('../../core/ai/agent/agentDefinition')
    return agentFingerprint(def as never)
  }
  const acme = () => {
    offs.push(
      registerTool({ id: 'com.acme.t', label: 'Acme tool', summary: 's', source: 'Acme', make: () => null }),
      registerEditorSection({ pluginId: 'com.acme', title: 'Acme settings', source: 'Acme', fields: [
        { key: 'city', label: 'City', type: 'text', default: 'Pune' },
        { key: 'loud', label: 'Loud', type: 'toggle' },
      ] }),
    )
  }

  it('lists what it reads first and when it starts, with counts, badges and a cap of five', async () => {
    for (let i = 1; i <= 3; i++) context(`com.acme.c${i}`, `Extra ${i}`, 'Acme')
    for (let i = 1; i <= 6; i++) trigger(`com.acme.g${i}`, `Event ${i}`, 'Acme')
    await open()
    expect(summary('What it reads first').parentElement).not.toHaveAttribute('open')
    expect(summary('What it reads first')).toHaveTextContent('Nothing extra')
    expect(summary('When it starts')).toHaveTextContent('Only when you start it')
    await expand('What it reads first')
    expect(screen.getByRole('switch', { name: /^The note you last had open/ })).toHaveAccessibleName('The note you last had open')
    expect(screen.getByText('The full text of that note')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: /^Extra 1/ })).toHaveAccessibleName('Extra 1Acme')
    await expand('When it starts')
    expect(screen.getByText('It asks you first unless "Run without asking" is set to Always allow.')).toBeInTheDocument()
    expect(screen.getByText('about com.acme.g1')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: /^Event 1/ })).toHaveAccessibleName('Event 1Acme')
    for (let i = 1; i <= 5; i++) {
      expect(screen.queryByText(/^You can pick up to 5\./)).toBeNull()
      fireEvent.click(screen.getByRole('switch', { name: new RegExp(`^Event ${i}`) }))
    }
    expect(screen.getByText('You can pick up to 5. It asks you first unless "Run without asking" is set to Always allow.')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: /^Event 6/ })).toBeDisabled()
    expect(screen.getByRole('switch', { name: /^Event 5/ })).toBeEnabled()
    expect(summary('When it starts')).toHaveTextContent('5 on')
  })

  it('has no When it starts section when there is nothing to list', async () => {
    await open()
    expect(screen.getByText('What it reads first')).toBeInTheDocument()
    expect(screen.queryByText('When it starts')).toBeNull()
  })

  it('keeps unregistered ids as Not available until they are switched off', async () => {
    const def = { ...base, context: ['com.gone.c'], triggers: ['com.gone.t'] }
    await open(def)
    await expand('What it reads first')
    await expand('When it starts')
    expect(screen.getByRole('switch', { name: /^com\.gone\.c.*Not available/ })).toBeChecked()
    expect(screen.getByRole('switch', { name: /^com\.gone\.t.*Not available/ })).toBeChecked()
    expect(await saved()).toMatchObject({ context: ['com.gone.c'], triggers: ['com.gone.t'], limits: { maxSteps: 10, maxAutoStarts: 5 } })
    cleanup()
    act(() => closeAgentEditor())
    saveUserAgent.mockClear()
    await open(def)
    await expand('What it reads first')
    fireEvent.click(screen.getByRole('switch', { name: /^com\.gone\.c/ }))
    expect(screen.queryByRole('switch', { name: /^com\.gone\.c/ })).toBeNull()
    await expand('When it starts')
    fireEvent.click(screen.getByRole('switch', { name: /^com\.gone\.t/ }))
    expect(screen.queryByText('When it starts')).toBeNull()
    const d = await saved()
    expect(d.context).toBeUndefined()
    expect(d.triggers).toBeUndefined()
    expect(d.limits).toEqual({ maxSteps: 10 })
  })

  it('switching a trigger on puts Run without asking back to Ask and offers the daily limit', async () => {
    trigger('com.acme.g1', 'Event 1')
    stored['jnana.runWithoutAsking'] = [{ target: '*', label: '', decision: 'allow', fingerprint: await fingerprint(base) }]
    await open(base)
    expect(screen.getByRole('combobox', { name: /^Run without asking/ })).toHaveTextContent('Always allow')
    expect(screen.queryByText('Max automatic starts a day')).toBeNull()
    await expand('When it starts')
    fireEvent.click(screen.getByRole('switch', { name: /^Event 1/ }))
    expect(screen.getByRole('combobox', { name: /^Run without asking/ })).toHaveTextContent('Ask before each run')
    expect(screen.getByRole('slider', { name: 'Max automatic starts a day' })).toBeInTheDocument()
  })

  it('saving an unchanged agent keeps its parts, its limit and its Allow', async () => {
    acme()
    const def = { ...base, tools: ['com.acme.t'], context: ['jnana.today'], triggers: ['com.gone.t'], extras: { 'com.acme': { city: 'Goa' } }, limits: { maxSteps: 10, maxAutoStarts: 9 } }
    const fp = await fingerprint(def)
    stored['jnana.runWithoutAsking'] = [{ target: '*', label: '', decision: 'allow', fingerprint: fp }]
    await open(def)
    expect(screen.getByRole('combobox', { name: /^Run without asking/ })).toHaveTextContent('Always allow')
    expect(await saved()).toEqual(def)
    await waitFor(() => expect(setPermissionRows).toHaveBeenCalledWith('user:1', 'jnana.runWithoutAsking', [
      expect.objectContaining({ target: '*', decision: 'allow', fingerprint: fp }),
    ]))
  })

  it('an agent with none of these saves as it was, also with a plugin section showing', async () => {
    acme()
    const def = { ...base, tools: ['com.acme.t'] }
    await open(def)
    expect(screen.getByRole('textbox', { name: 'City' })).toHaveValue('Pune')
    expect(await saved()).toStrictEqual(def)
  })

  it("shows a plugin's section only while the agent uses that plugin, and keeps its values", async () => {
    acme()
    offs.push(registerTool({ id: 'com.acme.tools.x', label: 'Other plugin tool', summary: 's', source: 'Other', make: () => null }))
    await open(base)
    expect(screen.queryByText('Acme settings')).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: /^Other plugin tool/ }))
    expect(screen.queryByText('Acme settings')).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: /^Acme tool/ }))
    expect(summary('Acme settings').parentElement).not.toHaveAttribute('open')
    const city = screen.getByRole('textbox', { name: 'City' })
    expect(city).toHaveAttribute('maxLength', '2000')
    fireEvent.change(city, { target: { value: 'Goa' } })
    fireEvent.click(screen.getByRole('switch', { name: /^Acme tool/ }))
    expect(screen.queryByText('Acme settings')).toBeNull()
    expect((await saved()).extras).toEqual({ 'com.acme': { city: 'Goa' } })
  })

  it.each([
    ['an output', { outputs: ['com.acme.o'] }],
    ['a context', { context: ['com.acme.c'] }],
    ['a trigger', { triggers: ['com.acme.g'] }],
  ])("shows a plugin's section for %s of that plugin", async (_what, part) => {
    acme()
    await open({ ...base, ...part })
    expect(screen.getByText('Acme settings')).toBeInTheDocument()
  })

  it('keeps saved settings while the plugin is off', async () => {
    const def = { ...base, tools: ['com.acme.t'], extras: { 'com.acme': { city: 'Goa' } } }
    await open(def)
    expect(await saved()).toEqual(def)
  })

  it('Revise with AI keeps context, triggers, extras and plugin limits', async () => {
    acme()
    offs.push(registerLimit({ id: 'com.acme.calls', label: 'Max calls', min: 1, max: 5, default: 2, format: (n) => `${n} calls` }))
    offs.push(registerTool({ id: 'com.acme.l', label: 'Limited', summary: 's', source: 'Acme', limits: ['com.acme.calls'], make: () => null }))
    const parts = { context: ['jnana.today'], triggers: ['com.acme.g'], extras: { 'com.acme': { city: 'Goa' } } }
    const limits = { maxSteps: 10, maxAutoStarts: 9, 'com.acme.calls': 4 }
    draftAgent.mockResolvedValue({ ok: true, def: { ...base, tools: ['com.acme.l'], limits: { maxSteps: 12 } } })
    await open({ ...base, tools: ['com.acme.l'], ...parts, limits })
    fireEvent.change(screen.getByLabelText('Revise with AI'), { target: { value: 'change it' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Revise' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Revise' }))
    await screen.findByText(/12 steps/)
    expect(await saved()).toMatchObject({ ...parts, limits: { ...limits, maxSteps: 12 } })
  })

  it('a first draft leaves them empty', async () => {
    draftAgent.mockResolvedValue({ ok: true, def: base })
    await open()
    fireEvent.change(screen.getByLabelText('Draft with AI'), { target: { value: 'x' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Draft' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }))
    await screen.findByLabelText('Revise with AI')
    const d = await saved()
    for (const k of ['context', 'triggers', 'extras']) expect(d).not.toHaveProperty(k)
  })
})

describe('AgentEditor template', () => {
  const agent = { id: 'user:1', version: 1, source: 'user', name: 'Mine', icon: 'Bot', description: '', instructions: 'Do it.', tools: ['create_note'], scope: 'optional', outputs: ['jnana.note'], runs: ['chat'], limits: { maxSteps: 10 } }
  const open = async (more: object = {}) => {
    render(<AgentEditorHost />)
    act(() => openAgentEditor({ ...agent, ...more } as never))
    await screen.findByRole('dialog')
  }
  const select = () => screen.queryByRole('combobox', { name: /^Write notes with/ })
  const pick = (option: string) => {
    fireEvent.click(select()!)
    fireEvent.pointerDown(screen.getByRole('option', { name: option }))
  }
  const saved = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saveUserAgent).toHaveBeenCalled())
    return saveUserAgent.mock.calls[0][0] as { template?: string }
  }

  beforeEach(() => {
    saveUserAgent.mockReset().mockImplementation(async (d) => d)
    draftAgent.mockReset()
    aiConfig = { enabled: true }
    act(() => closeAgentEditor())
  })
  afterEach(cleanup)

  it('saves the chosen template, and No template clears it', async () => {
    await open({ template: 'builtin:lecture' })
    pick('No template')
    pick('Concept')
    expect((await saved()).template).toBe('builtin:concept')
  })

  it('saves no template when none is chosen', async () => {
    await open({ template: 'builtin:lecture' })
    pick('No template')
    expect((await saved()).template).toBeUndefined()
  })

  it('hides the select while Notes is off', async () => {
    await open()
    fireEvent.click(screen.getByRole('switch', { name: /^Notes/ }))
    expect(select()).toBeNull()
  })

  it('keeps a template that is not here', async () => {
    await open({ template: 'user:gone' })
    expect(select()!.textContent).toContain('Not available')
    expect((await saved()).template).toBe('user:gone')
  })

  it("keeps the user's choice through a draft", async () => {
    draftAgent.mockResolvedValue({ ok: true, def: { ...agent, instructions: 'New.' } })
    await open({ template: 'builtin:lecture' })
    fireEvent.change(screen.getByLabelText(/with AI$/), { target: { value: 'tidy' } })
    await waitFor(() => expect((screen.getByRole('button', { name: 'Revise' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Revise' }))
    await waitFor(() => expect((screen.getByLabelText('Instructions') as HTMLTextAreaElement).value).toBe('New.'))
    expect((await saved()).template).toBe('builtin:lecture')
  })
})
