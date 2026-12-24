// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const m = vi.hoisted(() => ({ convs: [] as unknown[], runs: [] as unknown[], agents: null as unknown[] | null }))
vi.mock('../../hooks/useAgents', async (orig) => {
  const real = await orig<{ useAgents: () => unknown[] }>()
  return { useAgents: () => m.agents ?? real.useAgents() }
})
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }))
vi.mock('../../core/chat', () => ({ listConversations: vi.fn(async () => m.convs) }))
vi.mock('../../hooks/useAgentRuns', () => ({ useAgentRuns: () => m.runs }))
vi.mock('../../hooks/useVaults', () => ({ useActiveVaultId: () => 'v1' }))
vi.mock('../../core/agentRuns', () => ({ listStagedNotes: vi.fn(async () => []), listStagedItems: vi.fn(async () => []) }))
vi.mock('../../core/saveCsv', () => ({ saveTextFile: vi.fn() }))
vi.mock('../../core/ai/agent/agentStore', async (orig) => ({
  ...(await orig<object>()),
  saveUserAgent: vi.fn(),
}))
const confirm = vi.hoisted(() => vi.fn())
vi.mock('../../lib/dialog', async (orig) => ({ ...(await orig<object>()), showConfirmDialog: confirm }))
vi.mock('../../lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))

import { AgentsPanel } from './AgentsPanel'
import { pluginRegistry } from '../../lib/pluginRegistry'
import { isGranted, saveUserAgent, setGranted } from '../../core/ai/agent/agentStore'
import '../../core/ai/agent/builtinContext'
import { registerTrigger } from '../../core/ai/agent/triggerRegistry'
import { listStagedNotes } from '../../core/agentRuns'
import { toast } from '../../lib/toast'
import { eventBus } from '../../lib/eventBus'
import { invoke } from '@tauri-apps/api/core'
import { loadUserTools, type UserTool } from '../../core/ai/agent/userTools'
import { saveTextFile } from '../../core/saveCsv'
import * as toolStore from '../agents/toolEditorStore'

describe('AgentsPanel', () => {
  beforeEach(() => {
    m.convs = []
    m.runs = []
    m.agents = null
    localStorage.clear()
    vi.clearAllMocks()
  })

  const user = (n: number, name: string) => ({ id: `user:${n}`, name, icon: 'bot', source: 'user', tools: [], limits: { maxSteps: 10 } })
  const names = () => [...document.querySelectorAll('[data-agent-row]')].map((li) => li.querySelector('span')!.textContent)

  it("keeps a user agent's menu short; export, grant and delete live in the editor", () => {
    m.agents = [user(1, 'Mine')]
    render(<AgentsPanel />)
    fireEvent.contextMenu(screen.getByText('Mine').closest('li')!)
    expect(screen.getByText('Edit')).toBeTruthy()
    expect(screen.getByText('Duplicate')).toBeTruthy()
    expect(screen.queryByText('Export')).toBeNull()
    expect(screen.queryByText('Allow to run without asking')).toBeNull()
    expect(screen.queryByText('Delete')).toBeNull()
  })

  it('marks a plugin agent and gives it no editor', () => {
    vi.spyOn(pluginRegistry, 'get').mockReturnValue({ name: 'Weather' } as never)
    m.agents = [{ ...user(1, 'Writer'), source: 'plugin:com.acme.weather' }]
    render(<AgentsPanel />)
    expect(screen.getByText('Plugin').getAttribute('title')).toBe('From Weather')
    fireEvent.contextMenu(screen.getByText('Writer').closest('li')!)
    for (const label of ['Pin to top', 'Duplicate to edit', 'Export', 'Allow to run without asking']) {
      expect(screen.getByText(label)).toBeTruthy()
    }
    expect(screen.queryByText('Edit')).toBeNull()
  })

  describe('Allow to run without asking', () => {
    const plugin = (id: string, more: object = {}) => ({ ...user(1, 'Coach'), id, source: 'plugin:com.acme', ...more }) as never
    const press = async (def: never) => {
      m.agents = [def]
      const { unmount } = render(<AgentsPanel />)
      fireEvent.contextMenu(screen.getByText('Coach').closest('li')!)
      fireEvent.click(screen.getByText('Allow to run without asking'))
      await new Promise((r) => setTimeout(r, 0))
      unmount()
    }

    it('says what starts the agent and what each run sends before it is allowed', async () => {
      const offs = [
        registerTrigger({ id: 'jnana.quizFinished', label: 'You finish a quiz', summary: '', source: 'Quiz' }),
        registerTrigger({ id: 'com.acme.mail', label: 'New mail', summary: '', source: 'Acme' }),
      ]
      const def = plugin('p:1', { triggers: ['jnana.quizFinished', 'com.acme.mail'], context: ['jnana.today'] })
      confirm.mockResolvedValue(false)
      await press(def)
      expect(confirm).toHaveBeenCalledWith({
        title: 'Let Coach run without asking?',
        message: 'It will start by itself when: You finish a quiz, New mail (Acme), up to 5 times a day. Each run also sends: Today.',
        confirmLabel: 'Allow',
      })
      expect(isGranted(def)).toBe(false)
      confirm.mockResolvedValue(true)
      await press(def)
      expect(isGranted(def)).toBe(true)
      confirm.mockClear()
      await press(def)
      expect(confirm).not.toHaveBeenCalled()
      expect(isGranted(def)).toBe(false)
      offs.forEach((off) => off())
    })

    it('leaves out the part that does not apply', async () => {
      confirm.mockResolvedValue(false)
      await press(plugin('p:2', { context: ['jnana.today'] }))
      expect(confirm.mock.calls[0][0].message).toBe('Each run also sends: Today.')
      // an id nobody has registered yet: its plugin may come back on
      await press(plugin('p:2', { triggers: ['com.gone.t'], limits: { maxSteps: 5, maxAutoStarts: 1 } }))
      expect(confirm.mock.calls[1][0].message).toBe('It will start by itself when: com.gone.t, up to 1 time a day.')
    })

    it('stays one click for an agent with neither', async () => {
      const def = plugin('p:3')
      await press(def)
      expect(confirm).not.toHaveBeenCalled()
      expect(isGranted(def)).toBe(true)
      await setGranted(def, false)
    })
  })

  it('click mentions the agent in the composer instead of opening the menu', () => {
    const drop = document.createElement('div')
    drop.setAttribute('data-agent-drop', '')
    document.body.appendChild(drop)
    const h = vi.fn()
    eventBus.on('agent:insertMention', h)
    render(<AgentsPanel />)
    fireEvent.click(screen.getByText('Knowledge base creator').closest('li')!)
    expect(h).toHaveBeenCalledWith({ name: 'Knowledge base creator' })
    expect(screen.queryByText('Duplicate to edit')).toBeNull()
    eventBus.off('agent:insertMention', h)
    drop.remove()
  })

  it('click with no chat open says where to go', () => {
    render(<AgentsPanel />)
    fireEvent.click(screen.getByText('Knowledge base creator').closest('li')!)
    expect(toast.info).toHaveBeenCalled()
  })

  it('drags an agent onto the composer to mention it; the click ending the drag adds nothing', async () => {
    const drop = document.createElement('div')
    drop.setAttribute('data-agent-drop', '')
    document.body.appendChild(drop)
    const orig = document.elementFromPoint
    document.elementFromPoint = () => drop
    const h = vi.fn()
    eventBus.on('agent:insertMention', h)
    render(<AgentsPanel />)
    const row = screen.getByText('Knowledge base creator').closest('li')!
    fireEvent.pointerDown(row, { clientX: 10, clientY: 10, button: 0, pointerId: 1 })
    fireEvent.pointerMove(window, { clientX: 60, clientY: 40, pointerId: 1 })
    fireEvent.pointerUp(window, { clientX: 60, clientY: 40, pointerId: 1 })
    expect(h).toHaveBeenCalledWith({ name: 'Knowledge base creator' })
    fireEvent.click(row)
    expect(h).toHaveBeenCalledTimes(1)
    await new Promise((r) => setTimeout(r, 0))
    fireEvent.click(row)
    expect(h).toHaveBeenCalledTimes(2)
    eventBus.off('agent:insertMention', h)
    document.elementFromPoint = orig
    drop.remove()
  })

  it('shows five agents, the rest behind Show more', () => {
    m.agents = Array.from({ length: 7 }, (_, i) => user(i, `Agent ${i}`))
    render(<AgentsPanel />)
    expect(names()).toHaveLength(5)
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more…' }))
    expect(names()).toHaveLength(7)
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }))
    expect(names()).toHaveLength(5)
  })

  it('sorts by name and keeps pinned agents on top', () => {
    m.agents = [user(1, 'Zeta'), user(2, 'Alpha'), user(3, 'Mid')]
    render(<AgentsPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Sort agents' }))
    fireEvent.click(screen.getByText('Name (A–Z)'))
    expect(names()).toEqual(['Alpha', 'Mid', 'Zeta'])
    fireEvent.contextMenu(screen.getByText('Zeta').closest('li')!)
    fireEvent.click(screen.getByText('Pin to top'))
    expect(names()).toEqual(['Zeta', 'Alpha', 'Mid'])
  })

  it('collapses the agent list and the chat list', async () => {
    m.convs = Array.from({ length: 7 }, (_, i) => ({ id: `c${i}`, mode: 'chat', title: `Chat ${i}`, updatedAt: 10 - i, agentId: 'builtin:knowledge-base' }))
    render(<AgentsPanel />)
    await screen.findByText('Chat 0')
    expect(screen.queryByText('Chat 6')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more…' }))
    expect(screen.getByText('Chat 6')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Agent chats/ }))
    expect(screen.queryByText('Chat 0')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Agents/ }))
    expect(screen.queryByText('Knowledge base creator')).toBeNull()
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

  it('right-clicking an agent row opens its menu', () => {
    render(<AgentsPanel />)
    fireEvent.contextMenu(screen.getByText('Knowledge base creator').closest('li')!)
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

describe('AgentsPanel: My tools', () => {
  const web: UserTool = {
    id: 'mytool:1', version: 1, name: 'Weather', description: 'Looks it up', fields: [],
    action: { kind: 'web', method: 'GET', url: 'https://api.example.com/w', headers: [], body: '', auth: { in: 'header', name: 'X-Token', prefix: '' }, local: false },
  }
  const program: UserTool = {
    id: 'mytool:2', version: 1, name: 'Script', description: 'Runs it', fields: [],
    action: { kind: 'program', program: 'C:\\a.exe', args: [], folder: '', input: 'json', timeoutSec: 60 },
  }
  let tools: UserTool[] = []
  const load = async (...list: UserTool[]) => {
    tools = list
    vi.mocked(invoke).mockImplementation(async (cmd) => cmd === 'list_user_tools'
      ? tools.map((t) => ({ id: t.id, definition: JSON.stringify(t), createdAt: 1, updatedAt: 1, hasKey: false, confirmed: t.action.kind === 'web' }))
      : null)
    await loadUserTools()
  }
  const row = (name: string) => screen.getByText(name).closest('li')!

  beforeEach(async () => {
    m.agents = null
    localStorage.clear()
    vi.clearAllMocks()
    toolStore.closeToolEditor()
    await load()
  })

  it('says there are none yet, and remembers being closed', () => {
    render(<AgentsPanel />)
    expect(screen.getByText('No tools yet. Make one to give your agents a new ability.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'My tools' }))
    expect(localStorage.getItem('jnana.agentsPanel.toolsOpen')).toBe('false')
    expect(screen.queryByRole('button', { name: 'New tool' })).toBeNull()
  })

  it('opens the form by click, Enter and Space', async () => {
    await load(web)
    render(<AgentsPanel />)
    for (const act of [() => fireEvent.click(row('Weather')), () => fireEvent.keyDown(row('Weather'), { key: 'Enter' }), () => fireEvent.keyDown(row('Weather'), { key: ' ' })]) {
      toolStore.closeToolEditor()
      act()
      expect(toolStore.getToolEditor()?.tool?.id).toBe('mytool:1')
    }
    fireEvent.click(screen.getByRole('button', { name: 'New tool' }))
    expect(toolStore.getToolEditor()?.tool).toBeUndefined()
  })

  it('offers Edit, Duplicate, Export and Delete on right-click and Shift+F10', async () => {
    await load(web)
    render(<AgentsPanel />)
    fireEvent.contextMenu(row('Weather'))
    for (const label of ['Edit', 'Duplicate', 'Export', 'Delete']) expect(screen.getByRole('menuitem', { name: label })).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }))
    expect(toolStore.getToolEditor()?.tool).toEqual({ ...web, id: '', name: 'Weather copy' })

    fireEvent.keyDown(row('Weather'), { key: 'F10', shiftKey: true })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Export' }))
    expect(vi.mocked(saveTextFile).mock.calls[0][0]).toBe('weather.tool.json')
    expect(vi.mocked(saveTextFile).mock.calls[0][1]).not.toContain('mytool:')
  })

  it('asks before deleting, naming the agents that use it', async () => {
    await load(web)
    m.agents = [{ id: 'user:1', name: 'Coach', icon: 'bot', source: 'user', tools: ['mytool:1'], limits: { maxSteps: 10 } }]
    render(<AgentsPanel />)
    const remove = () => { fireEvent.contextMenu(row('Weather')); fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' })) }
    confirm.mockResolvedValueOnce(false)
    remove()
    expect(confirm.mock.calls[0][0].message).toContain('Used by: Coach.')
    await new Promise((r) => setTimeout(r, 0))
    expect(invoke).not.toHaveBeenCalledWith('delete_user_tool', expect.anything(), undefined)
    confirm.mockResolvedValue(true)
    remove()
    await waitFor(() => expect(screen.queryByText('Weather')).toBeNull())
  })

  it('marks a tool that needs saving or a key', async () => {
    await load(web, program)
    render(<AgentsPanel />)
    expect(row('Weather').textContent).toContain('Needs a key')
    expect(row('Script').textContent).toContain('Needs saving')
  })

  it('opens an imported tool in the form, and refuses another file', async () => {
    const { container } = render(<AgentsPanel />)
    const input = container.querySelectorAll('input[type=file]')[1]
    fireEvent.change(input, { target: { files: [{ text: async () => 'nope' }] } })
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("This isn't a tool file."))
    fireEvent.change(input, { target: { files: [{ text: async () => JSON.stringify(web) }] } })
    await waitFor(() => expect(toolStore.getToolEditor()?.tool?.id).toBe(''))
  })
})
