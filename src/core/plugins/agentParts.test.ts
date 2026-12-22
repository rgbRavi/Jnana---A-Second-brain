// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { invoke } from '@tauri-apps/api/core'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve(null)) }))
vi.mock('../../lib/pluginLog', async (original) => ({ ...(await original<object>()), pluginLog: vi.fn() }))

import { makePluginAgentParts, MAX_RESULT_CHARS, RUN_TIMEOUT_MS, type AgentPartsHost } from './agentParts'
import { makePluginNotesApi } from './notesApi'
import { makePluginMediaApi } from './mediaApi'
import { resetPluginBudget } from './guard'
import { buildTools, findTool, listTools, STOPPED, type ToolEnv } from '../ai/agent/toolRegistry'
import { findPermission, listPermissions } from '../ai/agent/permissions'
import type { ToolContext } from '../ai/agent/tools'
import { pluginLog } from '../../lib/pluginLog'
import { setActiveVaultId } from '../../lib/activeVault'
import type { PluginAgentTool } from '../../lib/pluginApi'
import type { AiConfig, Note } from '../../types'

const ID = 'com.acme.weather'
const KEY = `${ID}.forecast`
const config = { enabled: true } as AiConfig
const made: Array<{ dispose(): void }> = []

function parts(over: Partial<AgentPartsHost> = {}) {
  const p = makePluginAgentParts({
    pluginId: ID, name: 'Weather', trusted: false, canReadNotes: true, ownsNoteKind: () => false, ...over,
  })
  made.push(p)
  return p
}

const tool = (over: Partial<PluginAgentTool> = {}): PluginAgentTool => ({
  id: 'forecast', label: 'Forecast', summary: 'The weather', description: 'Look up the weather',
  parameters: { type: 'object', properties: {} }, run: () => 'sunny', ...over,
})

const env = (over: Partial<ToolEnv> = {}): ToolEnv => ({ mode: 'agent', config, vaultId: 'A', ...over })
const ctx = (notes: Note[] = []): ToolContext => ({ config, notes, proposals: [], stage: vi.fn() })
const build = (over: Partial<ToolEnv> = {}, key = KEY) => buildTools([key], env(over))[0]
const call = (over: Partial<ToolEnv> = {}, args: Record<string, unknown> = {}, notes: Note[] = []) =>
  build(over).run(args, ctx(notes))
const warns = () => vi.mocked(pluginLog).mock.calls.filter((c) => c[0] === 'warn')
const note = (id: string, vaultId: string) => ({ id, vaultId, title: id, content: 'rain' }) as Note

beforeEach(() => {
  vi.clearAllMocks()
  resetPluginBudget(ID)
})

afterEach(() => {
  made.splice(0).forEach((p) => p.dispose())
  setActiveVaultId('default')
  vi.useRealTimers()
})

describe('registerTool', () => {
  it('registers <pluginId>.<id> with a provider-safe name', () => {
    parts().api.registerTool(tool())
    expect(findTool(KEY)).toMatchObject({ name: 'com_acme_weather_forecast', source: 'Weather' })
    expect(build().def).toEqual({
      name: 'com_acme_weather_forecast',
      description: 'Look up the weather',
      parameters: { type: 'object', properties: {} },
    })
  })

  it.each<[string, Partial<PluginAgentTool>]>([
    ['a dotted id', { id: 'a.b' }],
    ['a capital id', { id: 'A' }],
    ['an empty id', { id: '' }],
    ['a long label', { label: 'x'.repeat(41) }],
    ['a long summary', { summary: 'x'.repeat(121) }],
    ['a long description', { description: 'x'.repeat(1001) }],
    ['array parameters', { parameters: { type: 'array' } }],
    ['huge parameters', { parameters: { type: 'object', note: 'x'.repeat(8000) } }],
    ['no run', { run: undefined }],
    ['an unregistered permission', { permissions: [{ id: 'nope' }] }],
    ["Jnana's permission", { permissions: [{ id: 'jnana.openApp' }] }],
  ])('refuses %s and logs why', (_why, over) => {
    const before = listTools().length
    expect(() => parts().api.registerTool(tool(over))).not.toThrow()
    expect(listTools()).toHaveLength(before)
    expect(warns()).toHaveLength(1)
  })

  it('refuses a second tool with the same id, and a 21st tool', () => {
    const { api } = parts()
    const before = listTools().length
    api.registerTool(tool())
    api.registerTool(tool())
    expect(listTools()).toHaveLength(before + 1)
    for (let i = 1; i < 21; i++) api.registerTool(tool({ id: `t${i}` }))
    expect(listTools()).toHaveLength(before + 20)
    expect(warns()).toHaveLength(2)
  })

  it('a third-party plugin cannot pass name or a jnana. id', () => {
    const { api } = parts()
    const before = listTools().length
    api.registerTool(tool({ name: 'forecast' }))
    api.registerTool(tool({ id: 'jnana.forecast' }))
    expect(listTools()).toHaveLength(before)
    expect(warns()).toHaveLength(2)
  })

  it('a built-in may pass a full jnana. id and a name', () => {
    parts({ pluginId: 'jnana.weather', trusted: true }).api.registerTool(tool({ id: 'jnana.weather.f', name: 'get_weather' }))
    expect(findTool('jnana.weather.f')?.name).toBe('get_weather')
  })

  it('is agent-only', () => {
    parts().api.registerTool(tool())
    expect(findTool(KEY)!.make(env({ mode: 'chat' }))).toBeNull()
  })

  it('refuses registrations after dispose', () => {
    const p = parts()
    p.dispose()
    p.api.registerTool(tool())
    expect(findTool(KEY)).toBeUndefined()
  })
})

describe('registerPermission', () => {
  it('adds a permission that names the plugin, and dispose removes it', () => {
    const p = parts()
    p.api.registerPermission({ id: 'lookup', label: 'Look up', action: 'look up {target}', targetLabel: 'city' })
    const perm = findPermission(`${ID}.lookup`)!
    expect(perm.scoped).toBe(true)
    expect(perm.describe('Pune')).toBe('look up Pune (Weather plugin)')
    p.dispose()
    expect(findPermission(`${ID}.lookup`)).toBeUndefined()
  })

  it('refuses bad and repeated permissions, and an 11th', () => {
    const { api } = parts()
    const before = listPermissions().length
    api.registerPermission({ id: 'a.b', label: 'x', action: 'x' })
    api.registerPermission({ id: 'jnana.openApp', label: 'x', action: 'x' })
    api.registerPermission({ id: 'long', label: 'x'.repeat(41), action: 'x' })
    expect(listPermissions()).toHaveLength(before)
    for (let i = 0; i < 11; i++) api.registerPermission({ id: `p${i}`, label: 'x', action: 'x' })
    api.registerPermission({ id: 'p0', label: 'x', action: 'x' })
    expect(listPermissions()).toHaveLength(before + 10)
    expect(warns()).toHaveLength(5)
  })
})

describe('running a tool', () => {
  const guarded = (run = vi.fn(() => 'ok')) => {
    const { api } = parts()
    api.registerPermission({ id: 'lookup', label: 'Look up', action: 'look up {target}', targetLabel: 'city' })
    api.registerTool(tool({ permissions: [{ id: 'lookup', targetArg: 'city' }], run }))
    return run
  }

  it('asks with the plugin named', async () => {
    guarded()
    const permit = vi.fn(async () => 'allow' as const)
    expect(await call({ permit }, { city: ' Pune ' })).toBe('ok')
    expect(permit).toHaveBeenCalledWith({
      permissionId: `${ID}.lookup`,
      target: { key: 'Pune', label: 'Pune' },
      action: 'look up Pune (Weather plugin)',
    })
  })

  it.each<[Record<string, unknown>, string]>([
    [{}, 'city is required.'],
    [{ city: 5 }, 'city is required.'],
    [{ city: '  ' }, 'city is required.'],
    [{ city: 'x'.repeat(201) }, 'city is too long.'],
  ])('refuses when the target argument is bad: %o', async (args, message) => {
    const run = guarded()
    const permit = vi.fn(async () => 'allow' as const)
    expect(await call({ permit }, args)).toBe(message)
    expect(permit).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
  })

  it('needs an open vault', async () => {
    parts().api.registerTool(tool())
    expect(await call({ vaultId: undefined })).toBe('This tool needs an open vault.')
  })

  it("reads the run's vault, not the active one", async () => {
    setActiveVaultId('B')
    let seen: unknown
    parts().api.registerTool(tool({
      run: async (_a, run) => {
        seen = [
          (await run.notes!.getAll()).map((n) => n.id),
          await run.notes!.getById('b1'),
          (await run.notes!.search('RAIN')).map((n) => n.id),
        ]
        return ''
      },
    }))
    await call({}, {}, [note('a1', 'A'), note('b1', 'B')])
    expect(seen).toEqual([['a1'], undefined, ['a1']])
  })

  it('has no run.notes without the notes permission', async () => {
    parts({ canReadNotes: false }).api.registerTool(tool({ run: (_a, run) => String(run.notes) }))
    expect(await call()).toBe('undefined')
  })

  it('hands over the pages read, the signal, and no outputs yet', async () => {
    const stop = new AbortController()
    let seen: unknown
    parts().api.registerTool(tool({
      run: async (_a, run) => {
        seen = [run.vaultId, run.pages, run.signal]
        return run.emit('card', { title: 'x' }).then(() => '', (e: Error) => e.message)
      },
    }))
    const web = { state: { urlN: new Map([['https://a', 1]]) }, budgetTokens: 1 } as unknown as ToolEnv['web']
    expect(await call({ web, signal: stop.signal })).toBe('This tool has no output called "card".')
    expect(seen).toEqual(['A', [{ n: 1, url: 'https://a' }], stop.signal])
  })

  it('a thrown error goes back to the model', async () => {
    parts().api.registerTool(tool({ run: () => { throw new Error('boom') } }))
    expect(await call()).toBe('Tool failed: boom')
    expect(pluginLog).toHaveBeenCalledWith('error', expect.stringContaining('boom'), ID)
  })

  it('cuts a long result and returns a non-string as JSON', async () => {
    const { api } = parts()
    api.registerTool(tool({ run: () => 'x'.repeat(20_000) }))
    api.registerTool(tool({ id: 'data', run: () => ({ a: 1 }) as unknown as string }))
    expect(await call()).toBe('x'.repeat(MAX_RESULT_CHARS) + '\n[Result cut: too long]')
    expect(MAX_RESULT_CHARS).toBe(16_000)
    expect(await build({}, `${ID}.data`).run({}, ctx())).toBe('{"a":1}')
  })
})

describe('stopping a tool', () => {
  const hang = () => {
    let settle = () => {}
    const run = vi.fn(() => new Promise<string>((r) => (settle = () => r('late'))))
    const p = parts()
    p.api.registerTool(tool({ run }))
    return { p, run, settle: () => settle() }
  }

  it('stops waiting when the user stops the run', async () => {
    const { settle } = hang()
    const stop = new AbortController()
    const result = call({ signal: stop.signal })
    stop.abort()
    expect(await result).toBe(STOPPED)
    settle()
  })

  it('stops waiting after the timeout', async () => {
    vi.useFakeTimers()
    const { settle } = hang()
    const result = call()
    await vi.advanceTimersByTimeAsync(RUN_TIMEOUT_MS)
    expect(await result).toBe('Tool failed: it took too long.')
    expect(RUN_TIMEOUT_MS).toBe(300_000)
    settle()
  })

  it('a built-in has no timeout', async () => {
    vi.useFakeTimers()
    let settle = () => {}
    parts({ trusted: true }).api.registerTool(tool({ run: () => new Promise((r) => (settle = () => r('slow'))) }))
    const result = call()
    await vi.advanceTimersByTimeAsync(RUN_TIMEOUT_MS * 2)
    settle()
    expect(await result).toBe('slow')
  })

  it('turning the plugin off mid-call answers the run', async () => {
    const { p, run, settle } = hang()
    const built = build()
    const pending = built.run({}, ctx())
    p.dispose()
    expect(await pending).toBe('Tool failed: its plugin was turned off.')
    expect(await built.run({}, ctx())).toBe('Tool failed: its plugin was turned off.')
    expect(run).toHaveBeenCalledOnce()
    settle()
  })
})

describe('writes during a call', () => {
  const REFUSED = 'Use run.emit while an agent is using your tool, so the user can review it first.'

  it('refuses direct writes until the call settles', async () => {
    const notes = makePluginNotesApi(ID)
    const media = makePluginMediaApi(ID)
    const writes = () => [notes.create('t'), notes.saveContent('n', 'c'), media.write(new Uint8Array(1), 'png')]
    const messages = async () =>
      (await Promise.allSettled(writes())).map((r) => (r.status === 'rejected' ? (r.reason as Error).message : 'ok'))
    let settle = () => {}
    let during: Promise<string[]> | undefined
    parts().api.registerTool(tool({
      run: () => {
        during = messages() // synchronous: already counted before run is entered
        return new Promise((r) => (settle = () => r('done')))
      },
    }))
    const stop = new AbortController()
    const result = call({ signal: stop.signal })
    expect(await during).toEqual([REFUSED, REFUSED, REFUSED])
    stop.abort()
    await result
    // stopped, but the plugin's own code is still running
    await expect(notes.create('t')).rejects.toThrow(REFUSED)
    settle()
    await new Promise((r) => setTimeout(r))
    vi.mocked(invoke).mockResolvedValue({ title: 't' })
    await expect(notes.create('t')).resolves.toBeDefined()
  })
})
