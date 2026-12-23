// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import type { AiConfig } from '../../../types'
import { NATIVE_TOOLS } from './tools'
import { createWebToolState } from './webTools'
import { BUILTIN_TOOLS } from './builtinTools'
import { agentToolCatalogue, buildTools, findTool, listTools, modelSafeName, registerTool, toolKey, ToolInputError, type ToolEnv } from './toolRegistry'

vi.mock('../../agentRuns', () => ({ createStagedNote: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

const config = { enabled: true } as AiConfig
const target = () => ({ folder: async () => 'f', maxNotes: 5, written: () => 0, onCreated: vi.fn() })

describe('toolRegistry', () => {
  it('rejects an explicit tool name the model API would refuse', () => {
    expect(() => registerTool({ id: 'p.bad', name: 'has space', label: 'B', summary: 's', source: 'P', make: () => null })).toThrow('Invalid tool name: has space')
  })
  it('lists Jnana tools under their existing names, in order', () => {
    expect(listTools().map((t) => t.name)).toEqual(['search_notes','read_note','recent_notes','graph_neighbors','create_note','append_to_note','set_note_tags','link_notes','web_search','read_page','open_app','open_path','save_file','start_agent','create_agent','create_skill','propose_edit'])
  })
  it('chat mode builds exactly the native tools in native order', () => {
    expect(buildTools('all', { mode: 'chat', config }).map((t) => t.def.name)).toEqual(NATIVE_TOOLS.map((t) => t.def.name))
    expect(buildTools(['create_note'], { mode: 'chat', config })[0]).toBe(NATIVE_TOOLS.find((t) => t.def.name === 'create_note'))
  })
  it('agent mode drops chat-only write tools and stages create_note', () => {
    const names = buildTools('all', { mode: 'agent', config, staged: target() }).map((t) => t.def.name)
    expect(names).toEqual(['search_notes','read_note','recent_notes','graph_neighbors','create_note','open_app','open_path','save_file','create_agent','create_skill','propose_edit'])
    expect(buildTools(['create_note'], { mode: 'agent', config, staged: target() })[0].def.description).toMatch(/review folder/)
  })
  it('web tools only with env.web', () => {
    expect(buildTools(['web_search','read_page'], { mode: 'agent', config }).length).toBe(0)
    const env = { mode: 'agent' as const, config, web: { state: createWebToolState([], 1), budgetTokens: 1000 } }
    expect(buildTools(['web_search','read_page'], env).map((t) => t.def.name)).toEqual(['web_search','read_page'])
  })
  it('skips unknown keys', () => {
    expect(buildTools(['nope','search_notes'], { mode: 'chat', config }).map((t) => t.def.name)).toEqual(['search_notes'])
  })
  it('finds by name or id', () => {
    expect(findTool('search_notes')?.id).toBe('jnana.search_notes')
    expect(findTool('jnana.search_notes')?.name).toBe('search_notes')
  })
  it('derives safe, unique model names for other tools', () => {
    const off = registerTool({ id: 'jnana.quiz.create_quiz', label: 'Q', summary: 's', source: 'Quiz', make: () => null })
    expect(findTool('jnana.quiz.create_quiz')?.name).toBe('jnana_quiz_create_quiz')
    off()
    expect(findTool('jnana.quiz.create_quiz')).toBeUndefined()
    expect(modelSafeName('a.b', new Set(['a_b']))).toBe('a_b_2')
    expect(modelSafeName('x'.repeat(80), new Set())).toHaveLength(64)
    expect(modelSafeName('p.t', new Set())).toMatch(/^[a-zA-Z0-9_-]{1,64}$/)
  })
  it('rejects a duplicate id', () => {
    expect(() => registerTool({ ...BUILTIN_TOOLS[0] })).toThrow()
  })
  it('toolKey: Jnana tools by name, others by id', () => {
    const off = registerTool({ id: 'p.thing', label: 'T', summary: 's', source: 'P', make: () => null })
    expect(toolKey(findTool('p.thing')!)).toBe('p.thing')
    expect(toolKey(findTool('search_notes')!)).toBe('search_notes')
    off()
  })
  it('catalogue: core, writes and availability', () => {
    const by = Object.fromEntries(agentToolCatalogue().map((t) => [t.key, t]))
    expect(by.search_notes).toMatchObject({ core: true, available: true, label: 'Search notes' })
    expect(by.read_page.core).toBe(true)
    expect(by.recent_notes.core).toBe(false)
    expect(by.append_to_note).toMatchObject({ writes: true, available: false })
  })

  describe('open_app / open_path', () => {
    const code = { name: 'Microsoft VS Code', path: 'C:/P/Microsoft VS Code/Code.exe' }
    beforeEach(() => {
      vi.mocked(invoke).mockImplementation(async (cmd, args) => {
        if (cmd === 'list_apps') return [code]
        if (cmd === 'resolve_open_path') {
          const p = (args as { path: string }).path
          if (p.endsWith('.exe')) throw "Jnana doesn't open programs or scripts."
          return p.replace('/x/../', '/')
        }
        return undefined
      })
    })
    const agentEnv = (permit: ToolEnv['permit']): ToolEnv => ({ mode: 'agent', agentId: 'a1', config, permit })

    it('are agent-only', () => {
      expect(buildTools(['open_app', 'open_path'], { mode: 'chat', config })).toEqual([])
      expect(buildTools(['open_app', 'open_path'], agentEnv(undefined)).map((t) => t.def.name)).toEqual(['open_app', 'open_path'])
    })
    it('open_app asks for the resolved app, and for the path only when given', async () => {
      const permit = vi.fn(async () => 'allow' as const)
      const [tool] = buildTools(['open_app'], agentEnv(permit))
      expect(await tool.run({ app: 'vs code' }, {} as never)).toBe('Opened Microsoft VS Code.')
      expect(permit).toHaveBeenCalledTimes(1)
      expect(permit).toHaveBeenCalledWith(expect.objectContaining({ permissionId: 'jnana.openApp', target: { key: code.path, label: 'Microsoft VS Code' } }))
      expect(invoke).toHaveBeenCalledWith('open_app', { path: code.path, arg: null })
      permit.mockClear()
      await tool.run({ app: 'vs code', target: 'C:/N/x/../a.md' }, {} as never)
      expect(permit.mock.calls.map((c) => (c as unknown as [{ permissionId: string }])[0].permissionId)).toEqual(['jnana.openApp', 'jnana.openPath'])
      expect(permit).toHaveBeenLastCalledWith(expect.objectContaining({ target: { key: 'C:/N/a.md', label: 'C:/N/a.md' } }))
      expect(invoke).toHaveBeenCalledWith('open_app', { path: code.path, arg: 'C:/N/a.md' })
    })
    it('an unknown app goes back to the model without asking', async () => {
      const permit = vi.fn(async () => 'allow' as const)
      const [tool] = buildTools(['open_app'], agentEnv(permit))
      expect(await tool.run({ app: 'nope' }, {} as never)).toBe('No app named "nope". Apps this agent can open include: Microsoft VS Code.')
      expect(await tool.run({ app: 'Visual Studio Code' }, {} as never)).toBe('No app named "Visual Studio Code". Apps this agent can open include: Microsoft VS Code.')
      expect(permit).not.toHaveBeenCalled()
    })
    it('a name that matches several apps lists them', async () => {
      const { setPermissionRows } = await import('./agentPermissions')
      await setPermissionRows('a1', 'jnana.openApp', [{ target: 'C:/P/Insiders/Code - Insiders.exe', label: 'VS Code Insiders', decision: 'ask', fingerprint: 'open_app' }])
      try {
        const permit = vi.fn(async () => 'allow' as const)
        const [tool] = buildTools(['open_app'], agentEnv(permit))
        expect(await tool.run({ app: 'code' }, {} as never)).toBe('"code" matches several apps: VS Code Insiders, Microsoft VS Code. Use the full name.')
        expect(permit).not.toHaveBeenCalled()
      } finally {
        await setPermissionRows('a1', 'jnana.openApp', [])
      }
    })
    it('open_path opens the canonical path; refusals reach the model', async () => {
      const permit = vi.fn(async () => 'allow' as const)
      const [tool] = buildTools(['open_path'], agentEnv(permit))
      expect(await tool.run({ path: 'C:/N/x/../a.md' }, {} as never)).toBe('Opened C:/N/a.md.')
      expect(invoke).toHaveBeenCalledWith('open_path', { path: 'C:/N/a.md' })
      expect(await tool.run({ path: 'C:/N/run.exe' }, {} as never)).toBe("Jnana doesn't open programs or scripts.")
      expect(permit).toHaveBeenCalledTimes(1)
    })
    it('a denied open opens nothing', async () => {
      vi.mocked(invoke).mockClear()
      const [tool] = buildTools(['open_path'], agentEnv(async () => 'deny'))
      expect(await tool.run({ path: 'C:/N/a.md' }, {} as never)).toBe('The user declined: open C:/N/a.md.')
      expect(vi.mocked(invoke).mock.calls.some(([c]) => c === 'open_path')).toBe(false)
    })
  })

  describe('save_file', () => {
    const P = 'C:/Code/hello.cpp'
    const FIVE_MB = 5 * 1024 * 1024
    let exists = false
    const onFileSaved = vi.fn()
    beforeEach(() => {
      exists = false
      onFileSaved.mockReset()
      vi.mocked(invoke).mockReset()
      vi.mocked(invoke).mockImplementation(async (cmd, args) => {
        if (cmd === 'resolve_save_path') {
          if ((args as { path: string }).path.endsWith('.exe')) throw "Jnana doesn't save programs or scripts."
          return { path: P, exists }
        }
        if (cmd === 'save_file') return { hash: 'h1', backup: exists ? 'run1-1' : null }
        return undefined
      })
    })
    const agentEnv = (permit: ToolEnv['permit'], limits?: ToolEnv['limits']): ToolEnv => ({ mode: 'agent', agentId: 'a1', config, permit, runId: 'run1', onFileSaved, limits })
    const saves = () => vi.mocked(invoke).mock.calls.filter(([c]) => c === 'save_file')

    it('is agent-only, a write tool in More tools', () => {
      expect(buildTools(['save_file'], { mode: 'chat', config })).toEqual([])
      const [tool] = buildTools(['save_file'], agentEnv(undefined))
      expect(tool.def.name).toBe('save_file')
      expect(tool.def.description).toBe("Save text or code to a file on the user's computer (full path, e.g. C:\\Code\\hello.cpp). The folder must already exist. Can't save programs or scripts. Use open_app with target to open it afterwards.")
      expect(agentToolCatalogue().find((t) => t.key === 'save_file')).toMatchObject({ label: 'Save a file', summary: 'Save text or code to a file in a folder you allow', core: false, writes: true, available: true })
    })
    it('a new file asks for jnana.saveFile on the canonical path, then saves', async () => {
      const permit = vi.fn(async () => 'allow' as const)
      const [tool] = buildTools(['save_file'], agentEnv(permit))
      expect(await tool.run({ path: 'C:/Code/x/../hello.cpp', content: 'int main() {}' }, {} as never)).toBe(`Saved ${P}.`)
      expect(permit).toHaveBeenCalledTimes(1)
      const req = (permit.mock.calls[0] as unknown as [Record<string, unknown>])[0]
      expect(req).toMatchObject({ permissionId: 'jnana.saveFile', target: { key: P, label: P }, action: `save ${P}` })
      expect(req.forceAsk).toBeFalsy()
      expect(saves()).toEqual([['save_file', { path: P, content: 'int main() {}', overwrite: false, maxBytes: FIVE_MB, runId: 'run1' }]])
      expect(onFileSaved).toHaveBeenCalledWith({ path: P, created: true, hash: 'h1' })
    })
    it('the ask carries the content as a preview with its UTF-8 size', async () => {
      const permit = vi.fn(async () => 'allow' as const)
      const [tool] = buildTools(['save_file'], agentEnv(permit))
      await tool.run({ path: P, content: 'π = 3\n' }, {} as never)
      const req = (permit.mock.calls[0] as unknown as [{ target: { preview: unknown } }])[0]
      expect(req.target.preview).toEqual({ text: 'π = 3\n', bytes: 7 })
    })
    it("passes the agent's max file size", async () => {
      const [tool] = buildTools(['save_file'], agentEnv(async () => 'allow', { maxSteps: 5, maxFileMB: 2 }))
      await tool.run({ path: P, content: 'x' }, {} as never)
      expect(saves()[0][1]).toMatchObject({ maxBytes: 2 * 1024 * 1024 })
    })
    it('replacing a file always asks, once only, and says so', async () => {
      exists = true
      const permit = vi.fn(async () => 'allow' as const)
      const [tool] = buildTools(['save_file'], agentEnv(permit))
      expect(await tool.run({ path: P, content: 'v2' }, {} as never)).toBe(`Saved ${P}.`)
      expect(permit).toHaveBeenCalledWith(expect.objectContaining({
        permissionId: 'jnana.saveFile', forceAsk: true, canAlways: false,
        target: expect.objectContaining({ key: P, label: `${P} (replaces the existing file)` }),
      }))
      expect(saves()).toEqual([['save_file', { path: P, content: 'v2', overwrite: true, maxBytes: FIVE_MB, runId: 'run1' }]])
      expect(onFileSaved).toHaveBeenCalledWith({ path: P, created: false, hash: 'h1', backup: 'run1-1' })
    })
    it('a Rust refusal goes back to the model without asking', async () => {
      const permit = vi.fn(async () => 'allow' as const)
      const [tool] = buildTools(['save_file'], agentEnv(permit))
      expect(await tool.run({ path: 'C:/Code/run.exe', content: 'x' }, {} as never)).toBe("Jnana doesn't save programs or scripts.")
      expect(permit).not.toHaveBeenCalled()
      expect(saves()).toEqual([])
    })
    it('declined saves nothing; a failed write reports the error and records nothing', async () => {
      const [denied] = buildTools(['save_file'], agentEnv(async () => 'deny'))
      expect(await denied.run({ path: P, content: 'x' }, {} as never)).toBe(`The user declined: save ${P}.`)
      expect(saves()).toEqual([])
      const [tool] = buildTools(['save_file'], agentEnv(async () => 'allow'))
      vi.mocked(invoke).mockImplementation(async (cmd) => {
        if (cmd === 'resolve_save_path') return { path: P, exists: false }
        throw 'That file already exists.'
      })
      expect(await tool.run({ path: P, content: 'x' }, {} as never)).toBe('That file already exists.')
      expect(onFileSaved).not.toHaveBeenCalled()
    })
  })

  describe('permissions', () => {
    const run = vi.fn(async () => 'ran')
    const call = async (target: (a: Record<string, unknown>) => Promise<{ key: string; label: string } | undefined>, permit?: ToolEnv['permit']) => {
      const off = registerTool({ id: 'p.opener', label: 'O', summary: 's', source: 'P', permissions: [{ id: 'jnana.openApp', target }], make: () => ({ def: { name: 'p_opener', description: '', parameters: { type: 'object', properties: {} } } as never, run }) })
      try {
        const [tool] = buildTools(['p.opener'], { mode: 'agent', config, permit })
        return await tool.run({ app: 'Spotify' }, {} as never)
      } finally { off() }
    }
    const t = async (a: Record<string, unknown>) => ({ key: String(a.app), label: String(a.app) })
    it('runs only on allow, with exact messages', async () => {
      run.mockClear()
      expect(await call(t, async () => 'allow')).toBe('ran')
      expect(await call(t, async () => 'deny')).toBe('The user declined: open Spotify.')
      // a refusal never echoes the resolved target (a canonical path can reveal where a link points)
      expect(await call(t, async () => 'refuse')).toBe("Not allowed: that is outside this agent's permissions.")
      expect(run).toHaveBeenCalledTimes(1)
    })
    it('a run stopped while the permit was pending never acts', async () => {
      run.mockClear()
      const ctrl = new AbortController()
      const off = registerTool({ id: 'p.stop', label: 'O', summary: 's', source: 'P', permissions: [{ id: 'jnana.openApp' }], make: () => ({ def: { name: 'p_stop', description: '', parameters: { type: 'object', properties: {} } } as never, run }) })
      try {
        const [tool] = buildTools(['p.stop'], { mode: 'agent', config, signal: ctrl.signal, permit: async () => { ctrl.abort(); return 'allow' } })
        expect(await tool.run({}, {} as never)).toBe('The run was stopped.')
      } finally { off() }
      expect(run).not.toHaveBeenCalled()
    })
    it('denies without a permit hook', async () => {
      expect(await call(t)).toBe('The user declined: open Spotify.')
    })
    it('ToolInputError goes to the model, permit not called', async () => {
      const permit = vi.fn(async () => 'allow' as const)
      expect(await call(async () => { throw new ToolInputError('No app named X.') }, permit)).toBe('No app named X.')
      expect(permit).not.toHaveBeenCalled()
    })
    it('skips a need whose target resolves to undefined', async () => {
      const permit = vi.fn(async () => 'deny' as const)
      expect(await call(async () => undefined, permit)).toBe('ran')
      expect(permit).not.toHaveBeenCalled()
    })
  })
})

describe('the any-target key', () => {
  it('a call that resolves to "*" is refused without asking', async () => {
    const run = vi.fn(async () => 'ran')
    const off = registerTool({
      id: 't.star', label: 'S', summary: 's', source: 'P',
      permissions: [{ id: 't.look', target: async () => ({ key: '*', label: '*' }) }],
      make: () => ({ def: { name: 't_star', description: '', parameters: { type: 'object', properties: {} } }, run }),
    })
    const permit = vi.fn(async () => 'allow' as const)
    const out = await buildTools(['t.star'], { mode: 'agent', config, permit })[0].run({}, undefined as never)
    expect(out).toBe('Not allowed: "*" can\'t be used as a target.')
    expect(permit).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
    off()
  })
})
