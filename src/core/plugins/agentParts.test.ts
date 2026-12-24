// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { invoke } from '@tauri-apps/api/core'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve(null)) }))
vi.mock('../agentRuns', async (original) => ({
  ...(await original<object>()),
  createStagedNote: vi.fn(async () => ({})),
  createStagedItem: vi.fn(async () => ({})),
}))
vi.mock('../../lib/pluginLog', async (original) => ({ ...(await original<object>()), pluginLog: vi.fn() }))

import { makePluginAgentParts, MAX_RESULT_CHARS, PART_TIMEOUT_MS, RUN_TIMEOUT_MS, sanitizePreview, type AgentPartsHost } from './agentParts'
import { createStagedItem, createStagedNote } from '../agentRuns'
import { findOutput, listOutputs } from '../ai/agent/outputRegistry'
import { getAgents } from '../ai/agent/agentStore'
import { validateAgentDefinition } from '../ai/agent/agentDefinition'
import { decide, permissionFingerprint, RUN_WITHOUT_ASKING, setPermissionRows } from '../ai/agent/agentPermissions'
import { collectContext, findContext, listContexts, type ContextRun } from '../ai/agent/contextRegistry'
import { listEditorSections } from '../ai/agent/editorSections'
import { findLimit, listLimits } from '../ai/agent/limits'
import { findTrigger, listTriggers, onTrigger } from '../ai/agent/triggerRegistry'
import { makePluginNotesApi } from './notesApi'
import { makePluginMediaApi } from './mediaApi'
import { resetPluginBudget } from './guard'
import { FatalToolError } from '../ai/agent/tools'
import { buildTools, findTool, listTools, STOPPED, type ToolEnv } from '../ai/agent/toolRegistry'
import { findPermission, listPermissions } from '../ai/agent/permissions'
import type { ToolContext } from '../ai/agent/tools'
import { pluginLog } from '../../lib/pluginLog'
import { setActiveVaultId } from '../../lib/activeVault'
import type {
  PluginAgentContext, PluginAgentDefinition, PluginAgentDraft, PluginAgentOutput, PluginAgentRun, PluginAgentTool, PluginAiApi, PluginSettingField,
} from '../../lib/pluginApi'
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

describe('F1 / F2: permissions and targets', () => {
  it('refuses a targetLabel whose action has no {target}', () => {
    parts().api.registerPermission({ id: 'lookup', label: 'Look up', action: 'look up', targetLabel: 'city' })
    expect(findPermission(`${ID}.lookup`)).toBeUndefined()
    expect(warns()[0][1]).toContain('action must contain {target}')
  })

  it('refuses a targetArg for a permission without targets', () => {
    const { api } = parts()
    api.registerPermission({ id: 'go', label: 'Go', action: 'go' })
    api.registerTool(tool({ permissions: [{ id: 'go', targetArg: 'city' }] }))
    expect(findTool(KEY)).toBeUndefined()
    expect(warns()[0][1]).toContain('permission "go" has no targets')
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

  it('hands over the pages read, a live signal, and no outputs yet', async () => {
    let seen: unknown
    parts().api.registerTool(tool({
      run: async (_a, run) => {
        seen = [run.vaultId, run.pages, run.signal.aborted]
        return run.emit('card', { title: 'x' }).then(() => '', (e: Error) => e.message)
      },
    }))
    const web = { state: { urlN: new Map([['https://a', 1]]) }, budgetTokens: 1 } as unknown as ToolEnv['web']
    expect(await call({ web })).toBe('This tool has no output called "card".')
    expect(seen).toEqual(['A', [{ n: 1, url: 'https://a' }], false])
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

  it.each(['stop', 'timeout', 'plugin off'])('aborts run.signal on %s, not when the tool just finishes', async (how) => {
    vi.useFakeTimers()
    const signals: AbortSignal[] = []
    const p = parts()
    p.api.registerTool(tool({
      run: (args, run) => {
        signals.push(run.signal)
        return args.quick ? 'ok' : new Promise(() => {})
      },
    }))
    const stop = new AbortController()
    await call({ signal: stop.signal }, { quick: true })
    const result = call({ signal: stop.signal })
    await vi.advanceTimersByTimeAsync(0)
    if (how === 'stop') stop.abort()
    else if (how === 'timeout') await vi.advanceTimersByTimeAsync(RUN_TIMEOUT_MS)
    else p.dispose()
    await result
    expect(signals.map((s) => s.aborted)).toEqual([false, true])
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

const REFUSED = 'Use run.emit while an agent is using your tool, so the user can review it first.'

const output = (over: Partial<PluginAgentOutput> = {}): PluginAgentOutput => ({
  id: 'digest', label: 'Digests', summary: 'Weekly digests', tool: 'forecast', storage: { note: null }, ...over,
})
const item = (over: Partial<PluginAgentOutput> = {}) =>
  output({ id: 'deck', storage: 'item', approve: () => {}, ...over })
const staged = () => ({ folder: vi.fn(async () => 'f1'), maxNotes: 5, written: () => 0, onCreated: vi.fn() })
const fail = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** A tool with output `o` whose run emits `draft` and returns the title or the error. */
function emitting(o: PluginAgentOutput, draft: PluginAgentDraft, host: Partial<AgentPartsHost> = {}) {
  const p = parts(host)
  const run = vi.fn((_a: unknown, r: PluginAgentRun) => r.emit(o.id, draft).then((x) => x.title, fail))
  p.api.registerTool(tool({ run }))
  p.api.registerOutput(o)
  const onOutput = vi.fn()
  const target = staged()
  const built = build({ staged: target, onOutput })
  return { p, run, onOutput, target, go: () => built.run({}, ctx()) }
}

describe('registerOutput', () => {
  it('adds an output named after the plugin, and dispose removes it', () => {
    const p = parts()
    p.api.registerTool(tool())
    p.api.registerOutput(output())
    expect(findOutput(`${ID}.digest`)).toMatchObject({ tool: KEY, source: 'Weather', icon: 'Bot', storage: { note: null } })
    p.dispose()
    expect(findOutput(`${ID}.digest`)).toBeUndefined()
  })

  it("takes a built-in's tool by its exact name, and only one of its own", () => {
    const { api } = parts({ pluginId: 'jnana.x', trusted: true })
    api.registerTool(tool({ id: 'jnana.make_x', name: 'make_x' }))
    api.registerOutput(output({ id: 'jnana.x', tool: 'create_note' }))
    expect(findOutput('jnana.x')).toBeUndefined()
    api.registerOutput(output({ id: 'jnana.x', tool: 'make_x' }))
    expect(findOutput('jnana.x')?.tool).toBe('make_x')
  })

  it.each<[string, Partial<PluginAgentOutput>]>([
    ['an item without approve', { storage: 'item' }],
    ["storage 'action'", { storage: 'action' as never }],
    ['an unknown tool', { tool: 'nope' }],
    ['a dotted id', { id: 'a.b' }],
    ['a long label', { label: 'x'.repeat(41) }],
    ['a long summary', { summary: 'x'.repeat(121) }],
  ])('refuses %s', (_why, over) => {
    const { api } = parts()
    api.registerTool(tool())
    const before = listOutputs().length
    api.registerOutput(output(over))
    expect(listOutputs()).toHaveLength(before)
    expect(warns()).toHaveLength(1)
  })

  it('refuses a second output for a tool, and an 11th output', () => {
    const { api } = parts()
    const before = listOutputs().length
    api.registerTool(tool())
    api.registerOutput(output())
    api.registerOutput(output({ id: 'other' }))
    expect(listOutputs()).toHaveLength(before + 1)
    for (let i = 1; i < 11; i++) {
      api.registerTool(tool({ id: `t${i}` }))
      api.registerOutput(output({ id: `o${i}`, tool: `t${i}` }))
    }
    expect(listOutputs()).toHaveLength(before + 10)
  })
})

describe('run.emit', () => {
  it('stages a plain note', async () => {
    vi.mocked(createStagedNote).mockResolvedValueOnce({ id: 'n1' } as never)
    const t = emitting(output(), { title: 'Week', content: 'x', tags: ['a'] })
    expect(await t.go()).toBe('Week')
    expect(createStagedNote).toHaveBeenCalledWith('f1', 'Week', 'x', ['a'], undefined)
    expect(t.onOutput).toHaveBeenCalledExactlyOnceWith('n1')
  })

  it.each([new Error('A note titled "Week" already exists.'), 'A note titled "Week" already exists.'])(
    'adds a number to a taken title (%o)',
    async (rejection) => {
      vi.mocked(createStagedNote).mockRejectedValueOnce(rejection)
      expect(await emitting(output(), { title: 'Week' }).go()).toBe('Week (2)')
      expect(createStagedNote).toHaveBeenLastCalledWith('f1', 'Week (2)', '', [], undefined)
    },
  )

  it('gives up after (5)', async () => {
    for (let i = 0; i < 5; i++) vi.mocked(createStagedNote).mockRejectedValueOnce('already exists')
    const t = emitting(output(), { title: 'Week' })
    expect(await t.go()).toBe('already exists')
    expect(createStagedNote).toHaveBeenCalledTimes(5)
    expect(vi.mocked(createStagedNote).mock.calls[4][1]).toBe('Week (5)')
    expect(t.onOutput).not.toHaveBeenCalled()
  })

  it('stages an item after validate', async () => {
    const validate = vi.fn(async () => ({ ok: true as const, value: { cards: 2 } }))
    const t = emitting(item({ validate }), { title: 'Deck', payload: { cards: '2' } })
    expect(await t.go()).toBe('Deck')
    expect(validate).toHaveBeenCalledWith({ cards: '2' })
    expect(createStagedItem).toHaveBeenCalledWith('f1', `${ID}.deck`, 'Deck', { cards: 2 })
  })

  it('an invalid payload stages nothing', async () => {
    const t = emitting(item({ validate: () => ({ ok: false, error: 'no cards' }) }), { title: 'Deck' })
    expect(await t.go()).toBe('no cards')
    expect(createStagedItem).not.toHaveBeenCalled()
    expect(t.target.folder).not.toHaveBeenCalled()
  })

  it.each<[string, PluginAgentOutput, PluginAgentDraft, string]>([
    ['an empty title', output(), { title: '  ' }, 'A draft needs a title.'],
    ['a huge draft', output(), { title: 'x', content: 'x'.repeat(1_000_000) }, 'That draft is too big.'],
    ["someone else's note kind", output({ storage: { note: 'quiz' } }), { title: 'x' }, 'This plugin has no note type called "quiz".'],
  ])('refuses %s', async (_why, o, draft, message) => {
    expect(await emitting(o, draft).go()).toBe(message)
    expect(createStagedNote).not.toHaveBeenCalled()
  })

  it("refuses another tool's output and an unknown one", async () => {
    const { api } = parts()
    api.registerTool(tool({
      id: 'other',
      run: async (_a, r) => [await r.emit('digest', { title: 'x' }).catch(fail), await r.emit('nope', { title: 'x' }).catch(fail)].join('|'),
    }))
    api.registerTool(tool())
    api.registerOutput(output())
    expect(await build({ staged: staged() }, `${ID}.other`).run({}, ctx()))
      .toBe('This tool has no output called "digest".|This tool has no output called "nope".')
    expect(createStagedNote).not.toHaveBeenCalled()
  })

  it('refuses an emit after the call has ended', async () => {
    let kept: PluginAgentRun | undefined
    const { api } = parts()
    api.registerTool(tool({ run: (_a, r) => ((kept = r), 'done') }))
    api.registerOutput(output())
    await call({ staged: staged() })
    await expect(kept!.emit('digest', { title: 'x' })).rejects.toThrow('This tool call has already ended.')
    expect(createStagedNote).not.toHaveBeenCalled()
  })

  it('stops at the cap before doing the work', async () => {
    const t = emitting(output(), { title: 'Week' })
    for (let i = 0; i < 5; i++) await t.go()
    expect(await t.go()).toBe('Limit reached (5). Stop creating these and give your final answer.')
    expect(t.run).toHaveBeenCalledTimes(5)
  })

  it('holds the cap inside one call too', async () => {
    const { api } = parts()
    api.registerTool(tool({
      run: async (_a, r) => {
        const all = await Promise.all(Array.from({ length: 6 }, () => r.emit('digest', { title: 'x' }).then(() => 'ok', () => 'no')))
        return all.join()
      },
    }))
    api.registerOutput(output())
    expect(await call({ staged: staged() })).toBe('ok,ok,ok,ok,ok,no')
    expect(createStagedNote).toHaveBeenCalledTimes(5)
  })

  it('a missing review folder ends the run', async () => {
    vi.mocked(createStagedNote).mockRejectedValueOnce('The review folder no longer exists, so the note was not created.')
    const t = emitting(output(), { title: 'Week' }) // the plugin catches the error and returns text
    await expect(t.go()).rejects.toThrow(FatalToolError)
  })
})

describe('output parts run by the host', () => {
  const register = (over: Partial<PluginAgentOutput>) => {
    const p = parts()
    p.api.registerTool(tool())
    p.api.registerOutput(item(over))
    return { p, out: findOutput(`${ID}.deck`)! }
  }

  it('validate, preview and approve time out, built-ins too', async () => {
    vi.useFakeTimers()
    const hang = () => new Promise<never>(() => {})
    const { out } = register({ validate: hang, preview: hang, approve: hang })
    const results = Promise.all([out.validate!(1), out.preview!(1), out.approve!(1)].map((r) => (r as Promise<unknown>).catch(fail)))
    await vi.advanceTimersByTimeAsync(PART_TIMEOUT_MS)
    expect(await results).toEqual(Array(3).fill('it took too long.'))
    expect(PART_TIMEOUT_MS).toBe(10_000)
  })

  it('without validate or preview, the payload passes and the preview is empty', async () => {
    const { out } = register({})
    expect(await out.validate!({ a: 1 })).toEqual({ ok: true, value: { a: 1 } })
    expect(await out.preview!({ a: 1 })).toEqual({ type: 'fields', rows: [] })
  })

  it('allows direct writes while approving, even with a run in flight', async () => {
    const notes = makePluginNotesApi(ID)
    let finish = () => {}
    let during: Promise<unknown> | undefined
    const { p, out } = register({
      approve: () => {
        during = notes.create('t')
        return new Promise<void>((r) => (finish = r))
      },
    })
    let settle = () => {}
    p.api.registerTool(tool({ id: 'slow', run: () => new Promise((r) => (settle = () => r('done'))) }))
    const running = build({}, `${ID}.slow`).run({}, ctx())
    await expect(notes.create('t')).rejects.toThrow(REFUSED)
    vi.mocked(invoke).mockResolvedValue({ title: 't' })
    const approving = out.approve!(1)
    await expect(during).resolves.toBeDefined()
    finish()
    await approving
    await expect(notes.create('t')).rejects.toThrow(REFUSED)
    settle()
    await running
  })

  it('dispose releases a call that never settled, and it cannot lower a new count (F3)', async () => {
    const notes = makePluginNotesApi(ID)
    const settlers: Array<() => void> = []
    const hang = () => {
      const p = parts()
      p.api.registerTool(tool({ run: () => new Promise((r) => settlers.push(() => r('late'))) }))
      return { p, result: call() }
    }
    const old = hang()
    old.p.dispose()
    await old.result
    vi.mocked(invoke).mockResolvedValue({ title: 't' })
    await expect(notes.create('t')).resolves.toBeDefined()
    const fresh = hang()
    settlers[0]()
    await new Promise((r) => setTimeout(r))
    await expect(notes.create('t')).rejects.toThrow(REFUSED)
    settlers[1]()
    await fresh.result
    await expect(notes.create('t')).resolves.toBeDefined()
  })
})

describe('sanitizePreview', () => {
  it('keeps markdown and fields, with strings only', () => {
    expect(sanitizePreview({ type: 'markdown', text: 'hi', extra: 1 })).toEqual({ type: 'markdown', text: 'hi' })
    expect(sanitizePreview({ type: 'fields', rows: [{ label: 'n', value: 3 }, null] }))
      .toEqual({ type: 'fields', rows: [{ label: 'n', value: '3' }, { label: '', value: '' }] })
  })

  it('caps rows and text', () => {
    const rows = sanitizePreview({ type: 'fields', rows: Array(60).fill({ label: 'a', value: 'x'.repeat(30_000) }) })
    expect(rows.type === 'fields' && [rows.rows.length, rows.rows[0].value.length]).toEqual([50, 20_000])
    const md = sanitizePreview({ type: 'markdown', text: 'x'.repeat(30_000) })
    expect(md.type === 'markdown' && md.text.length).toBe(20_000)
  })

  it.each([{ type: 'noteView' }, null, 'x', { type: 'html', text: '<b>' }])('turns %o into empty fields', (raw) => {
    expect(sanitizePreview(raw)).toEqual({ type: 'fields', rows: [] })
  })
})

describe('registerAgent', () => {
  const agent = (over: Partial<PluginAgentDefinition> = {}): PluginAgentDefinition => ({
    id: 'writer', name: 'Writer', description: 'Writes', instructions: 'Write a digest.',
    tools: ['make_digest', 'search_notes'], outputs: ['digest'], ...over,
  })
  const withDigest = (over: Partial<AgentPartsHost> = {}) => {
    const p = parts(over)
    p.api.registerTool(tool({ id: 'make_digest' }))
    p.api.registerOutput({ id: 'digest', label: 'Digest', summary: 'A digest', tool: 'make_digest', storage: 'item', approve: async () => {} })
    return p
  }
  const mine = () => getAgents().filter((a) => a.source === `plugin:${ID}`)

  it('stores full ids, the plugin as source and 20 steps; dispose removes it', () => {
    const p = withDigest()
    p.api.registerAgent(agent())
    expect(mine()).toEqual([expect.objectContaining({
      id: `${ID}.writer`,
      source: `plugin:${ID}`,
      tools: [`${ID}.make_digest`, 'search_notes'],
      outputs: [`${ID}.digest`],
      limits: { maxSteps: 20 },
    })])
    expect(validateAgentDefinition(mine()[0]).ok).toBe(true)
    p.dispose()
    expect(mine()).toEqual([])
  })

  it('derives outputs from the tools when none are listed', () => {
    withDigest().api.registerAgent(agent({ outputs: undefined }))
    expect(mine()[0]).toMatchObject({ outputs: [`${ID}.digest`], tools: [`${ID}.make_digest`, 'search_notes'] })
  })

  it.each<[string, Partial<PluginAgentDefinition>, RegExp]>([
    ['a dotted id', { id: 'a.b' }, /its id/],
    ['a blank instructions', { instructions: ' ' }, /Instructions are required/],
    ['zero steps', { limits: { maxSteps: 0 } }, /Max steps/],
    ["a built-in agent's name", { name: 'knowledge BASE creator' }, /built-in agent/],
    ["another plugin's tool", { tools: ['com.other.tool'] }, /com\.other\.tool/],
    ["another plugin's output", { outputs: ['com.other.out'] }, /com\.other\.out/],
  ])('refuses %s and logs why', (_why, over, reason) => {
    withDigest().api.registerAgent(agent(over))
    expect(mine()).toEqual([])
    expect(warns()).toHaveLength(1)
    expect(warns()[0][1]).toMatch(reason)
  })

  it('refuses the same id twice and an 11th agent', () => {
    const { api } = withDigest()
    api.registerAgent(agent())
    api.registerAgent(agent())
    for (let i = 1; i < 11; i++) api.registerAgent(agent({ id: `a${i}` }))
    expect(mine()).toHaveLength(10)
    expect(warns()).toHaveLength(2)
  })
})

describe('final review: permissions, names and caps', () => {
  const targeted = { id: 'look', label: 'Look up', action: 'look up {target}', targetLabel: 'city' }

  it('refuses a targeted permission used without targetArg', () => {
    const { api } = parts()
    api.registerPermission(targeted)
    api.registerTool(tool({ permissions: [{ id: 'look' }] }))
    api.registerTool(tool({ id: 'empty', permissions: [{ id: 'look', targetArg: '' }] }))
    expect(findTool(KEY)).toBeUndefined()
    expect(findTool(`${ID}.empty`)).toBeUndefined()
    expect(warns()[0][1]).toContain('needs targetArg')
  })

  it.each(['Jnana', '  jNaNa  ', 'Wea\u202Ether', 'Weather\nJnana', 'x'.repeat(41), '   '])(
    'shows the plugin id instead of the name %o',
    (name) => {
      const { api } = parts({ name })
      api.registerPermission(targeted)
      api.registerTool(tool())
      api.registerOutput({ id: 'digest', label: 'D', summary: 's', tool: 'forecast', storage: { note: null } })
      expect(findTool(KEY)!.source).toBe(ID)
      expect(findOutput(`${ID}.digest`)!.source).toBe(ID)
      expect(findPermission(`${ID}.look`)).toMatchObject({ source: ID })
      expect(findPermission(`${ID}.look`)!.describe('Pune')).toBe(`look up Pune (${ID} plugin)`)
    },
  )

  it('keeps a non-English name and labels', () => {
    const { api } = parts({ name: '\u05DE\u05D6\u05D2 \u05D0\u05D5\u05D5\u05D9\u05E8' })
    api.registerTool(tool({ label: '\u0645\u06CC\u200C\u0634\u0648\u062F', description: 'two\nlines' }))
    expect(findTool(KEY)).toMatchObject({ source: '\u05DE\u05D6\u05D2 \u05D0\u05D5\u05D5\u05D9\u05E8', label: '\u0645\u06CC\u200C\u0634\u0648\u062F' })
  })

  it.each(['a\nb', 'a\u202Eb', 'a\u2066b', 'a\u0007b'])('refuses %o in text the user reads', (text) => {
    const { api } = parts()
    api.registerTool(tool({ label: text }))
    api.registerTool(tool({ summary: text }))
    api.registerPermission({ id: 'a', label: text, action: 'go' })
    api.registerPermission({ id: 'b', label: 'x', action: text })
    api.registerAgent({ id: 'n', name: text, description: 'd', instructions: 'i', tools: [] })
    api.registerAgent({ id: 'd', name: 'N', description: text, instructions: 'i', tools: [] })
    expect(findTool(KEY)).toBeUndefined()
    expect(findPermission(`${ID}.a`) ?? findPermission(`${ID}.b`)).toBeUndefined()
    expect(getAgents().filter((a) => a.source === `plugin:${ID}`)).toEqual([])
    expect(warns()).toHaveLength(6)
  })

  it('refuses a target with control characters, and a draft title with them', async () => {
    const { api } = parts()
    api.registerPermission(targeted)
    api.registerTool(tool({ permissions: [{ id: 'look', targetArg: 'city' }] }))
    const permit = vi.fn(async () => 'allow' as const)
    expect(await call({ permit }, { city: 'Pu\u202Ene' })).toBe('city has control characters.')
    expect(permit).not.toHaveBeenCalled()
  })

  it('sees through spacing in a built-in agent name', () => {
    parts().api.registerAgent({ id: 'w', name: 'Knowledge  base\u00A0creator', description: 'd', instructions: 'i', tools: [] })
    expect(getAgents().filter((a) => a.source === `plugin:${ID}`)).toEqual([])
    expect(warns()[0][1]).toContain('built-in agent')
  })

  it.each<[string, PluginAgentOutput, PluginAgentDraft, string]>([
    ['a long title', output(), { title: 'x'.repeat(201) }, 'A title can be at most 200 characters.'],
    ['a title with control characters', output(), { title: 'a\u202Eb' }, 'A title cannot contain control characters.'],
    ['an oversize value from validate', item({ validate: () => ({ ok: true, value: 'x'.repeat(1_000_001) }) }), { title: 'x' }, 'That draft is too big.'],
  ])('refuses %s', async (_why, o, draft, message) => {
    expect(await emitting(o, draft).go()).toBe(message)
    expect(createStagedNote).not.toHaveBeenCalled()
    expect(createStagedItem).not.toHaveBeenCalled()
  })

  it("a plugin's own 'no longer exists' error does not end the run", async () => {
    const t = emitting(item({ validate: () => ({ ok: false, error: 'Card 3 no longer exists' }) }), { title: 'Deck' })
    expect(await t.go()).toBe('Card 3 no longer exists')
  })

  it.each(['item', 'folder'])('a review folder lost at %s still ends the run', async (where) => {
    const gone = 'The review folder no longer exists.'
    const t = emitting(item(), { title: 'Deck' })
    if (where === 'item') vi.mocked(createStagedItem).mockRejectedValueOnce(gone)
    else t.target.folder.mockRejectedValueOnce(gone)
    await expect(t.go()).rejects.toThrow(FatalToolError)
  })
})

const limit = (over: object = {}) => ({ id: 'calls', label: 'Max calls', min: 0, max: 5, default: 2, ...over })
const context = (over: Partial<PluginAgentContext> = {}): PluginAgentContext =>
  ({ id: 'sky', label: 'The sky', summary: 'What it looks like', collect: () => 'blue', ...over })
const trigger = (over: object = {}) => ({ id: 'rain', label: 'It rains', summary: 'Sends the forecast', ...over })
const section = (fields: unknown = [{ key: 'city', label: 'City', type: 'text', default: 'Pune' }], title = 'Weather') =>
  ({ title, fields: fields as PluginSettingField[] })

describe('limits, context, triggers and editor sections', () => {
  const count = () => listLimits().length + listContexts().length + listTriggers().length + listEditorSections().length

  it('are stored under the plugin, named after it, and gone after dispose', () => {
    const before = count()
    const p = parts()
    p.api.registerLimit(limit())
    p.api.registerContext(context())
    p.api.registerTrigger(trigger())
    p.api.registerEditorSection(section())
    expect(findLimit(`${ID}.calls`)).toMatchObject({ source: 'Weather', label: 'Max calls', min: 0, max: 5, default: 2 })
    expect(findContext(`${ID}.sky`)).toMatchObject({ source: 'Weather', label: 'The sky' })
    expect(findTrigger(`${ID}.rain`)).toEqual({ id: `${ID}.rain`, label: 'It rains', summary: 'Sends the forecast', source: 'Weather' })
    expect(listEditorSections()).toEqual([expect.objectContaining({ pluginId: ID, title: 'Weather', source: 'Weather' })])
    p.dispose()
    expect(count()).toBe(before)
  })

  it('formats a limit with or without a unit', () => {
    const { api } = parts()
    api.registerLimit(limit({ unit: 'lookups' }))
    api.registerLimit(limit({ id: 'plain' }))
    expect(findLimit(`${ID}.calls`)!.format(3)).toBe('3 lookups')
    expect(findLimit(`${ID}.plain`)!.format(3)).toBe('Max calls: 3')
  })

  it.each<[string, (api: PluginAiApi) => void]>([
    ['a limit with a dotted id', (a) => a.registerLimit(limit({ id: 'a.b' }))],
    ["Jnana's limit id", (a) => a.registerLimit(limit({ id: 'maxSteps' }))],
    ['a limit with a long label', (a) => a.registerLimit(limit({ label: 'x'.repeat(41) }))],
    ['a limit with a long unit', (a) => a.registerLimit(limit({ unit: 'x'.repeat(21) }))],
    ['a limit with control characters', (a) => a.registerLimit(limit({ unit: 'a\u202Eb' }))],
    ['min over max', (a) => a.registerLimit(limit({ min: 6 }))],
    ['a default outside the range', (a) => a.registerLimit(limit({ default: 6 }))],
    ['a negative min', (a) => a.registerLimit(limit({ min: -1 }))],
    ['a huge max', (a) => a.registerLimit(limit({ max: 10_001 }))],
    ['a fraction', (a) => a.registerLimit(limit({ default: 1.5 }))],
    ['a limit that is nothing', (a) => a.registerLimit(undefined as never)],
    ["Jnana's context id", (a) => a.registerContext(context({ id: 'jnana.openNote' }))],
    ['a context with a long summary', (a) => a.registerContext(context({ summary: 'x'.repeat(121) }))],
    ['a context with control characters', (a) => a.registerContext(context({ label: 'a\nb' }))],
    ['a context without collect', (a) => a.registerContext(context({ collect: undefined }))],
    ["Jnana's trigger id", (a) => a.registerTrigger(trigger({ id: 'jnana.quizFinished' }))],
    ['a trigger with a long label', (a) => a.registerTrigger(trigger({ label: 'x'.repeat(41) }))],
    ['a trigger with control characters', (a) => a.registerTrigger(trigger({ summary: 'a\u0007' }))],
    ['a section with a long title', (a) => a.registerEditorSection(section(undefined, 'x'.repeat(41)))],
  ])('refuses %s with a log', (_why, add) => {
    const before = count()
    expect(() => add(parts().api)).not.toThrow()
    expect(count()).toBe(before)
    expect(warns()).toHaveLength(1)
  })

  it('refuses the 11th limit, context and trigger, repeats, and a second section', () => {
    const { api } = parts()
    const before = count()
    for (let i = 0; i < 11; i++) {
      api.registerLimit(limit({ id: `l${i}` }))
      api.registerContext(context({ id: `c${i}` }))
      api.registerTrigger(trigger({ id: `t${i}` }))
    }
    expect(count()).toBe(before + 30)
    api.registerEditorSection(section())
    api.registerEditorSection(section())
    expect(count()).toBe(before + 31)
    expect(warns()).toHaveLength(4)
    const other = parts({ pluginId: 'com.acme.other' })
    other.api.registerLimit(limit())
    other.api.registerLimit(limit())
    expect(warns()).toHaveLength(5)
    resetPluginBudget('com.acme.other')
  })

  const field = (over: object = {}) => ({ key: 'a', label: 'A', type: 'text', ...over })
  it.each<[string, unknown]>([
    ['no list', 'x'],
    ['no fields', []],
    ['13 fields', Array.from({ length: 13 }, (_, i) => field({ key: `k${i}` }))],
    ['a repeated key', [field(), field()]],
    ['a bad key', [field({ key: 'a.b' })]],
    ['a long key', [field({ key: 'x'.repeat(41) })]],
    ['an unknown type', [field({ type: 'html' })]],
    ['a long label', [field({ label: 'x'.repeat(41) })]],
    ['a long hint', [field({ hint: 'x'.repeat(201) })]],
    ['a hint with control characters', [field({ hint: 'a\u202Eb' })]],
    ['a select without options', [field({ type: 'select' })]],
    ['a select with empty options', [field({ type: 'select', options: [] })]],
    ['51 options', [field({ type: 'select', options: Array.from({ length: 51 }, (_, i) => ({ value: `${i}`, label: 'x' })) })]],
    ['a long option', [field({ type: 'select', options: [{ value: 'x'.repeat(101), label: 'x' }] })]],
    ['an option without a label', [field({ type: 'select', options: [{ value: 'x' }] })]],
    ['a default that is no option', [field({ type: 'select', options: [{ value: 'x', label: 'X' }], default: 'y' })]],
    ['a text default on a toggle', [field({ type: 'toggle', default: 'yes' })]],
    ['a number default on text', [field({ default: 3 })]],
    ['a long text default', [field({ default: 'x'.repeat(2001) })]],
    ['a number default out of range', [field({ type: 'number', min: 1, max: 5, default: 6 })]],
    ['number bounds the wrong way round', [field({ type: 'number', min: 5, max: 1 })]],
    ['a bound that is no number', [field({ type: 'number', max: Infinity })]],
    ['a step of 0', [field({ type: 'number', step: 0 })]],
  ])('refuses a section with %s', (_why, fields) => {
    parts().api.registerEditorSection(section(fields))
    expect(listEditorSections()).toEqual([])
    expect(warns()).toHaveLength(1)
  })

  it('keeps a copy of the fields', () => {
    const fields = [field({ type: 'select', options: [{ value: '', label: 'None' }, { value: 'x', label: 'X' }], default: 'x' })]
    parts().api.registerEditorSection(section(fields))
    fields[0].label = 'a\u202Eb'
    ;(fields[0] as unknown as PluginSettingField).options!.length = 0
    expect(listEditorSections()[0].fields).toEqual([
      { key: 'a', label: 'A', type: 'select', options: [{ value: '', label: 'None' }, { value: 'x', label: 'X' }], default: 'x' },
    ])
  })
})

describe('run.budget and run.settings', () => {
  it.each(['nope', 'maxNotes', 'com.other.calls'])('refuses a tool with the limit %s', (name) => {
    parts().api.registerTool(tool({ limits: [name] }))
    expect(findTool(KEY)).toBeUndefined()
    expect(warns()).toHaveLength(1)
  })

  it("shares a limit between the plugin's tools within a run, not between runs", async () => {
    const { api } = parts()
    const run = async (_a: unknown, r: PluginAgentRun) => `${await r.budget.take('calls')} ${JSON.stringify(await r.budget.get('calls'))}`
    api.registerLimit(limit())
    api.registerTool(tool({ limits: ['calls'], run }))
    api.registerTool(tool({ id: 'other', limits: ['calls'], run }))
    expect(findTool(KEY)!.limits).toEqual([`${ID}.calls`])
    // `used` is left out on purpose: a run without it must still count.
    const go = (e: ToolEnv) => {
      const [a, b] = buildTools([KEY, `${ID}.other`], e)
      return async () => [await a.run({}, ctx()), await b.run({}, ctx()), await a.run({}, ctx())]
    }
    const first = ['true {"used":1,"max":2}', 'true {"used":2,"max":2}', 'false {"used":2,"max":2}']
    expect(await go(env())()).toEqual(first)
    expect(await go(env())()).toEqual(first)
    expect((await go(env({ limits: { maxSteps: 5, [`${ID}.calls`]: 1 } }))())[1]).toBe('false {"used":1,"max":1}')
  })

  it("rejects a limit the tool doesn't list, and any use after the call", async () => {
    const { api } = parts()
    let kept: PluginAgentRun | undefined
    api.registerLimit(limit())
    api.registerLimit(limit({ id: 'other' }))
    api.registerTool(tool({
      limits: ['calls'],
      run: async (_a, r) => {
        kept = r
        return [await r.budget.take('other').catch(fail), await r.budget.get('maxSteps').catch(fail)].join('|')
      },
    }))
    expect(await call()).toBe('This tool has no limit called "other".|This tool has no limit called "maxSteps".')
    await expect(kept!.budget.take('calls')).rejects.toThrow('This tool call has already ended.')
    await expect(kept!.budget.get('calls')).rejects.toThrow('This tool call has already ended.')
  })

  it("gives the plugin's own settings only, defaults filled in, fresh each call", async () => {
    const { api } = parts()
    const seen: PluginAgentRun['settings'][] = []
    api.registerTool(tool({ run: (_a, r) => { seen.push({ ...r.settings }); r.settings.city = 'changed'; return '' } }))
    const extras = { [ID]: { city: 'Goa', stray: 1 }, 'com.other': { city: 'secret' } }
    await call({ extras })
    api.registerEditorSection(section([{ key: 'city', label: 'City', type: 'text' }, { key: 'days', label: 'Days', type: 'number', default: 3 }]))
    await call({ extras })
    await call({ extras: { 'com.other': { city: 'secret' } } })
    expect(seen).toEqual([{}, { city: 'Goa', days: 3 }, { city: '', days: 3 }])
    expect(extras[ID].city).toBe('Goa')
  })
})

describe('collecting context', () => {
  const run = (over: Partial<ContextRun> = {}): ContextRun =>
    ({ vaultId: 'A', agentId: 'x', notes: [note('a1', 'A'), note('b1', 'B')], signal: new AbortController().signal, ...over })
  const collect = (over: Partial<ContextRun> = {}) => collectContext([`${ID}.sky`], run(over))

  it("hands over copies of the run's vault's notes and the plugin's settings", async () => {
    const { api } = parts()
    const given = run({ extras: { [ID]: { city: 'Goa' }, 'com.other': { city: 'secret' } } })
    api.registerEditorSection(section())
    api.registerContext(context({
      collect: async (r) => {
        const notes = await r.notes!.getAll()
        notes[0].title = 'changed'
        return JSON.stringify([r.vaultId, notes.length, await r.notes!.getById('b1') ?? null, r.settings, r.signal.aborted, Object.keys(r).sort()])
      },
    }))
    expect(await collectContext([`${ID}.sky`], given))
      .toContain('["A",1,null,{"city":"Goa"},false,["notes","settings","signal","vaultId"]]')
    expect(given.notes[0].title).toBe('a1')
  })

  it('has no notes without the notes permission', async () => {
    parts({ canReadNotes: false }).api.registerContext(context({ collect: (r) => String(r.notes) }))
    expect(await collect()).toContain('\nundefined\n')
  })

  it.each([5, null, { a: 1 }, ['x']])('a result of %o is a failure', async (result) => {
    parts().api.registerContext(context({ collect: () => result as unknown as string }))
    expect(await collect()).toContain('Not available: The sky.')
  })

  it('gives up after 10 seconds, or when the run is stopped, and says so to the plugin', async () => {
    vi.useFakeTimers()
    const signals: AbortSignal[] = []
    parts().api.registerContext(context({ collect: (r) => { signals.push(r.signal); return new Promise(() => {}) } }))
    const slow = collect()
    await vi.advanceTimersByTimeAsync(PART_TIMEOUT_MS)
    expect(await slow).toContain('Not available: The sky.')
    const stop = new AbortController()
    const stopped = collect({ signal: stop.signal })
    await vi.advanceTimersByTimeAsync(0)
    stop.abort()
    expect(await stopped).toContain('Not available: The sky.')
    expect(signals.map((s) => s.aborted)).toEqual([true, true])
  })

  it('refuses direct note writes while it runs', async () => {
    const notes = makePluginNotesApi(ID)
    parts().api.registerContext(context({ collect: () => notes.create('t').then(() => 'made', fail) }))
    expect(await collect()).toContain(REFUSED)
  })
})

describe('fireTrigger', () => {
  const fired = vi.fn()
  let off: () => void
  beforeEach(() => { off = onTrigger((part, text) => fired(part.id, text)) })
  afterEach(() => { off(); fired.mockClear() })

  it("fires the plugin's own trigger, with text only when it is a string", () => {
    const { api } = parts()
    api.registerTrigger(trigger())
    api.fireTrigger('rain', { text: 'soon' })
    api.fireTrigger('rain')
    api.fireTrigger('rain', { text: { a: 1 } as unknown as string })
    expect(fired.mock.calls).toEqual([[`${ID}.rain`, 'soon'], [`${ID}.rain`, ''], [`${ID}.rain`, '']])
  })

  it("refuses anyone else's trigger, without logging the text", () => {
    parts({ pluginId: 'com.acme.other' }).api.registerTrigger(trigger())
    const { api } = parts()
    for (const id of ['rain', 'com.acme.other.rain', 'jnana.quizFinished']) api.fireTrigger(id, { text: 'private' })
    expect(fired).not.toHaveBeenCalled()
    expect(warns()).toHaveLength(3)
    expect(JSON.stringify(warns())).not.toContain('private')
    resetPluginBudget('com.acme.other')
  })

  it('is charged, and does nothing after dispose', () => {
    const p = parts()
    p.api.registerTrigger(trigger())
    for (let i = 0; i < 110; i++) p.api.fireTrigger('rain')
    expect(fired.mock.calls.length).toBeLessThan(110)
    resetPluginBudget(ID)
    fired.mockClear()
    p.dispose()
    p.api.fireTrigger('rain')
    expect(fired).not.toHaveBeenCalled()
  })

  it("is ignored while an agent is using one of the plugin's functions", async () => {
    const { api } = parts()
    api.registerTrigger(trigger())
    api.registerTool(tool({ run: () => { api.fireTrigger('rain', { text: 'private' }); return 'ok' } }))
    expect(await call()).toBe('ok')
    expect(fired).not.toHaveBeenCalled()
    expect(warns()).toHaveLength(1)
    expect(JSON.stringify(warns())).not.toContain('private')
    await new Promise((r) => setTimeout(r))
    api.fireTrigger('rain')
    expect(fired).toHaveBeenCalledOnce()
  })

  it('a built-in still fires then: the user can finish a quiz while an agent makes one', async () => {
    const { api } = parts({ trusted: true })
    api.registerTrigger(trigger())
    api.registerTool(tool({ run: () => { api.fireTrigger('rain', { text: 'marks' }); return 'ok' } }))
    expect(await call()).toBe('ok')
    expect(fired.mock.calls).toEqual([[`${ID}.rain`, 'marks']])
  })
})

describe('agents with context, triggers and limits', () => {
  const agent = (over: Partial<PluginAgentDefinition> = {}): PluginAgentDefinition =>
    ({ id: 'writer', name: 'Writer', description: 'Writes', instructions: 'Write.', tools: [], ...over })
  const mine = () => getAgents().find((a) => a.source === `plugin:${ID}`)
  const withParts = () => {
    const p = parts()
    p.api.registerLimit(limit())
    p.api.registerContext(context())
    p.api.registerTrigger(trigger())
    return p
  }

  it("may list its own and Jnana's, and arrives at Ask", () => {
    withParts().api.registerAgent(agent({
      context: ['sky', 'jnana.openNote'], triggers: ['rain', 'jnana.quizFinished'], limits: { maxSteps: 9, calls: 4 },
    }))
    expect(mine()).toMatchObject({
      context: [`${ID}.sky`, 'jnana.openNote'],
      triggers: [`${ID}.rain`, 'jnana.quizFinished'],
      limits: { maxSteps: 9, [`${ID}.calls`]: 4 },
    })
    expect(decide(mine()!, RUN_WITHOUT_ASKING)).toBe('ask')
  })

  it('an update that adds a trigger voids Run without asking', async () => {
    const old = withParts()
    old.api.registerAgent(agent())
    const fingerprint = permissionFingerprint(mine()!, RUN_WITHOUT_ASKING)
    await setPermissionRows(mine()!.id, RUN_WITHOUT_ASKING, [{ target: '*', label: '', decision: 'allow', fingerprint }])
    expect(decide(mine()!, RUN_WITHOUT_ASKING)).toBe('allow')
    old.dispose()
    withParts().api.registerAgent(agent({ triggers: ['rain'] }))
    expect(decide(mine()!, RUN_WITHOUT_ASKING)).toBe('ask')
    await setPermissionRows(mine()!.id, RUN_WITHOUT_ASKING, [])
  })

  it.each<[string, Partial<PluginAgentDefinition>]>([
    ["another plugin's context", { context: ['com.other.sky'] }],
    ['an unknown context', { context: ['nope'] }],
    ["another plugin's trigger", { triggers: ['com.other.rain'] }],
    ['a trigger list that is no list', { triggers: 'rain' as never }],
    ['a limit out of range', { limits: { calls: 6 } }],
  ])('refuses %s', (_why, over) => {
    withParts().api.registerAgent(agent(over))
    expect(mine()).toBeUndefined()
    expect(warns()).toHaveLength(1)
  })
})
