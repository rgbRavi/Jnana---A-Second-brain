// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The host half of the worker runtime: what a worker plugin is allowed to do.
// jsdom has no Worker, so these drive the registry with a double that records the
// messages the host sends back — which is the part that matters, since every
// capability a worker has is one the host chose to answer.

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { pluginRegistry } from './pluginRegistry'
import { eventBus } from './eventBus'
import { listCommands, getSettingsDefinition, listBlockPanels, getFence, getDashboardCard } from './pluginContributions'
import { getPluginLog } from './pluginLog'
import { getPluginBackground, listPluginThemes } from './pluginThemes'
import { HEARTBEAT_MS, HEARTBEAT_MISSES, RENDER_TIMEOUT_MS } from './pluginWorkerProtocol'
import { isPluginEnabled, setPluginEnabledState } from './pluginEnabled'
import { listPluginActions, runPluginAction } from './pluginActions'
import { toast } from './toast'
import { createStagedItem, createStagedNote } from '../core/agentRuns'
import { isInAgentCall, PART_TIMEOUT_MS, RUN_TIMEOUT_MS } from '../core/plugins/agentParts'
import { getAgents } from '../core/ai/agent/agentStore'
import { collectContext, findContext } from '../core/ai/agent/contextRegistry'
import { listEditorSections } from '../core/ai/agent/editorSections'
import { findLimit } from '../core/ai/agent/limits'
import { findTrigger, onTrigger } from '../core/ai/agent/triggerRegistry'
import { findOutput } from '../core/ai/agent/outputRegistry'
import { findPermission } from '../core/ai/agent/permissions'
import { buildTools, findTool, STOPPED, type ToolEnv } from '../core/ai/agent/toolRegistry'
import type { AiConfig, Note } from '../types'
import type { HostToWorker, WorkerLike, WorkerToHost } from './pluginWorkerProtocol'

vi.mock('../core/plugins/storage', () => ({
  makePluginStorage: (pluginId: string) => ({
    get: async (key: string) => `${pluginId}:${key}`,
    set: async () => undefined,
    delete: async () => undefined,
    list: async () => ({}),
  }),
}))

vi.mock('../core/plugins/mediaApi', () => ({
  makePluginMediaApi: () => ({
    list: async () => [{ kind: 'image', label: 'a.png', source: 'asset', target: 'a.png' }],
    read: async () => new Uint8Array([1, 2]),
    write: async () => 'written.png',
  }),
}))

vi.mock('../core/agentRuns', async (original) => ({
  ...(await original<object>()),
  createStagedNote: vi.fn(async () => ({})),
  createStagedItem: vi.fn(async () => ({})),
}))

vi.mock('../core/plugins/notesApi', async (original) => ({
  ...(await original<object>()),
  makePluginNotesApi: () => ({
    getAll: async () => [{ id: 'n1' }],
    getById: async () => undefined,
    search: async () => [],
    create: async () => ({ id: 'n2' }),
    saveContent: async () => undefined,
  }),
}))

class FakeWorker implements WorkerLike {
  sent: HostToWorker[] = []
  terminated = false
  onmessage: ((event: { data: WorkerToHost }) => void) | null = null
  onerror: ((event: { message?: string }) => void) | null = null

  postMessage(message: HostToWorker) {
    this.sent.push(message)
  }

  terminate() {
    this.terminated = true
  }

  /** Pretend the worker said something. */
  say(message: WorkerToHost) {
    this.onmessage?.({ data: message })
  }

  /** The reply to RPC `id`, once the host's promise has settled. */
  async reply(id: number) {
    await vi.waitFor(() => {
      expect(this.sent.some((m) => m.k === 'rpcResult' && m.id === id)).toBe(true)
    })
    return this.sent.find((m) => m.k === 'rpcResult' && m.id === id) as Extract<
      HostToWorker,
      { k: 'rpcResult' }
    >
  }
}

const meta = (granted: string[] = []) => ({
  id: 'com.test.worker',
  name: 'Test Worker',
  version: '1.0.0',
  granted,
})

describe('worker plugin runtime', () => {
  beforeEach(() => {
    pluginRegistry.unregister('com.test.worker')
  })

  it('hands the worker its id and grant, and answers scoped storage calls', async () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(['notes']), w)

    expect(w.sent[0]).toEqual({ k: 'init', pluginId: 'com.test.worker', granted: ['notes'] })
    expect(pluginRegistry.isRegistered('com.test.worker')).toBe(true)

    w.say({ k: 'rpc', id: 1, ns: 'storage', fn: 'get', args: ['seen'] })
    // Storage is bound to this plugin's id host-side — the worker can't name another.
    expect(await w.reply(1)).toMatchObject({ ok: true, value: 'com.test.worker:seen' })
  })

  it('refuses notes calls when the permission was not granted', async () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta([]), w)

    w.say({ k: 'rpc', id: 7, ns: 'notes', fn: 'getAll', args: [] })

    const reply = await w.reply(7)
    expect(reply.ok).toBe(false)
    expect(reply).toMatchObject({ error: expect.stringContaining('notes permission') })
  })

  it('answers the whole notes surface when it was granted', async () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(['notes']), w)

    w.say({ k: 'rpc', id: 10, ns: 'notes', fn: 'search', args: ['plan'] })
    w.say({ k: 'rpc', id: 11, ns: 'notes', fn: 'create', args: ['New', 'body'] })

    expect((await w.reply(10)).ok).toBe(true)
    expect((await w.reply(11)).ok).toBe(true)
  })

  it('answers notes calls when it was granted', async () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(['notes']), w)

    w.say({ k: 'rpc', id: 2, ns: 'notes', fn: 'getAll', args: [] })

    expect(await w.reply(2)).toMatchObject({ ok: true, value: [{ id: 'n1' }] })
  })

  it('refuses an unknown API instead of ignoring it', async () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(['notes']), w)

    w.say({ k: 'rpc', id: 3, ns: 'fs', fn: 'readFile', args: ['/etc/passwd'] })

    expect(await w.reply(3)).toMatchObject({ ok: false, error: 'Unknown plugin API "fs.readFile".' })
  })

  it('forwards subscribed events once, and blocks core events it tries to emit', () => {
    const w = new FakeWorker()
    const saved = vi.fn()
    eventBus.on('note:saved', saved)
    pluginRegistry.registerWorker(meta(), w)

    // Subscribing twice must not double-forward.
    w.say({ k: 'subscribe', event: 'workspace:changed' })
    w.say({ k: 'subscribe', event: 'workspace:changed' })
    eventBus.emit('workspace:changed', { id: 'w1' })
    expect(w.sent.filter((m) => m.k === 'event')).toHaveLength(1)

    // Forging a core event is refused; its own namespace is not.
    w.say({ k: 'emit', event: 'note:saved', payload: { id: 'n1' } })
    expect(saved).not.toHaveBeenCalled()

    eventBus.off('note:saved', saved)
  })

  it('surfaces commands and routes their run back to the worker', () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)

    w.say({ k: 'command', id: 'test.ping', label: 'Ping' })
    const command = listCommands().find((c) => c.id === 'test.ping')
    expect(command?.label).toBe('Ping')

    command?.run()
    expect(w.sent).toContainEqual({ k: 'run', commandId: 'test.ping' })
  })

  it('renders a settings pane for a worker, and sends changes back to it', () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)

    // A worker has no UI at all, so it declares its settings as data.
    w.say({ k: 'settings', fields: [{ key: 'city', label: 'City', type: 'text', default: 'Oslo' }] })
    const definition = getSettingsDefinition('com.test.worker')
    expect(definition?.fields[0]).toMatchObject({ key: 'city', type: 'text' })

    definition?.onChange?.({ city: 'Lisbon' })
    expect(w.sent).toContainEqual({ k: 'settingsChanged', values: { city: 'Lisbon' } })
  })


  it('refuses media calls without the permission, and answers them with it', async () => {
    const denied = new FakeWorker()
    pluginRegistry.registerWorker(meta(['notes']), denied)
    denied.say({ k: 'rpc', id: 20, ns: 'media', fn: 'list', args: ['n1'] })
    // `notes` does not carry attachments — a scan is not prose.
    expect(await denied.reply(20)).toMatchObject({ ok: false, error: expect.stringContaining('attachments') })
    pluginRegistry.unregister('com.test.worker')

    const allowed = new FakeWorker()
    pluginRegistry.registerWorker(meta(['media']), allowed)
    allowed.say({ k: 'rpc', id: 21, ns: 'media', fn: 'read', args: ['a.png'] })
    expect((await allowed.reply(21)).ok).toBe(true)
  })

  it('docks a block panel for a worker and routes its button presses back', () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)

    w.say({ k: 'panel', id: 'test.panel', title: 'Test panel', blocks: [
      { type: 'text', text: 'hello' },
      { type: 'button', label: 'Go', actionId: 'go' },
      { type: 'html', text: '<script>x</script>' },
    ] })

    const panel = listBlockPanels().find((p) => p.id === 'test.panel')
    // The unknown block is dropped on the way in, not on the way out.
    expect(panel?.blocks).toHaveLength(2)

    panel?.onAction?.('go')
    expect(w.sent).toContainEqual({ k: 'action', panelId: 'test.panel', actionId: 'go' })

    pluginRegistry.unregister('com.test.worker')
    expect(listBlockPanels().find((p) => p.id === 'test.panel')).toBeUndefined()
  })

  it('puts a worker card on the dashboard and routes its button presses back', () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)

    w.say({ k: 'card', id: 'streak', title: 'Streak', blocks: [
      { type: 'text', text: '3 days' },
      { type: 'button', label: 'Reset', actionId: 'reset' },
    ] })

    const card = getDashboardCard('plugin:com.test.worker:streak')
    expect(card?.blocks).toHaveLength(2)

    card?.onAction?.('reset')
    expect(w.sent).toContainEqual({ k: 'cardAction', cardId: 'streak', actionId: 'reset' })

    pluginRegistry.unregister('com.test.worker')
    expect(getDashboardCard('plugin:com.test.worker:streak')).toBeUndefined()
  })

  it('rate-limits a worker that spams card updates', async () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)

    // The card lands first, so its absence afterwards proves the cutoff tore it down.
    w.say({ k: 'card', id: 'clock', title: 't', blocks: [] })
    expect(getDashboardCard('plugin:com.test.worker:clock')).toBeDefined()
    for (let i = 0; i < 400; i++) w.say({ k: 'card', id: 'clock', title: `t${i}`, blocks: [] })

    await vi.waitFor(() => {
      expect(pluginRegistry.isRegistered('com.test.worker')).toBe(false)
    })
    expect(getDashboardCard('plugin:com.test.worker:clock')).toBeUndefined()

    setPluginEnabledState('com.test.worker', true)
  })

  // Main-thread runtime, kept beside the worker case so both halves of the API sit together.
  it('gives a main-thread plugin a dashboard card and logs an onAction throw instead of letting it escape', () => {
    pluginRegistry.register(
      {
        id: 'com.test.inline',
        name: 'Inline',
        version: '1.0.0',
        init: (ctx) =>
          ctx.ui.registerDashboardCard({
            id: 'c',
            title: 'Inline card',
            blocks: [{ type: 'button', label: 'Boom', actionId: 'boom' }],
            onAction: () => {
              throw new Error('kaboom')
            },
          }),
      },
      { grantedPermissions: [] },
    )

    const card = getDashboardCard('plugin:com.test.inline:c')
    expect(card).toBeDefined()
    expect(() => card?.onAction?.('boom')).not.toThrow()
    expect(getPluginLog()).toContainEqual(
      expect.objectContaining({ level: 'error', pluginId: 'com.test.inline', message: expect.stringContaining('kaboom') }),
    )

    pluginRegistry.unregister('com.test.inline')
    expect(getDashboardCard('plugin:com.test.inline:c')).toBeUndefined()
  })

  it('renders a claimed fence by asking the worker, and gives up if it never answers', async () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)

    w.say({ k: 'fence', lang: 'testlang' })
    const fence = getFence('testlang')
    expect(fence?.pluginId).toBe('com.test.worker')

    const pending = fence!.render('body')
    const request = w.sent.find((m) => m.k === 'render') as Extract<HostToWorker, { k: 'render' }>
    expect(request).toMatchObject({ lang: 'testlang', source: 'body' })

    w.say({ k: 'renderResult', id: request.id, ok: true, blocks: [{ type: 'text', text: 'rendered' }] })
    expect(await pending).toEqual([{ type: 'text', text: 'rendered' }])

    // A render that fails resolves to no blocks — the fence falls back to code.
    const second = fence!.render('again')
    const secondReq = [...w.sent].reverse().find((m) => m.k === 'render') as Extract<HostToWorker, { k: 'render' }>
    w.say({ k: 'renderResult', id: secondReq.id, ok: false, error: 'boom' })
    expect(await second).toEqual([])

    pluginRegistry.unregister('com.test.worker')
    expect(getFence('testlang')).toBeUndefined()
  })

  it('times out a fence the worker never answers, rather than hanging the note', async () => {
    vi.useFakeTimers()
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)
    w.say({ k: 'fence', lang: 'slowlang' })

    const pending = getFence('slowlang')!.render('body')
    const assertion = expect(pending).rejects.toThrow(/too long/)
    await vi.advanceTimersByTimeAsync(RENDER_TIMEOUT_MS + 10)
    await assertion

    pluginRegistry.unregister('com.test.worker')
    vi.useRealTimers()
  })

  it('takes a theme and a backdrop from a worker, validated host-side', () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)

    w.say({ k: 'theme', theme: { id: 'nord', name: 'Nord', base: 'dark', tokens: { '--bg': '#2e3440', '--accent': 'url(https://evil/x)' } } })
    w.say({ k: 'background', background: { kind: 'gradient', speed: 30 } })

    const theme = listPluginThemes().find((t) => t.pluginId === 'com.test.worker')
    expect(theme?.name).toBe('Nord')
    // The sandbox can describe a theme; it cannot smuggle a remote request in one.
    expect(theme?.tokens['--accent']).toBeUndefined()
    expect(getPluginBackground()).toMatchObject({ kind: 'gradient', speed: 30 })

    pluginRegistry.unregister('com.test.worker')
    expect(listPluginThemes().some((t) => t.pluginId === 'com.test.worker')).toBe(false)
    expect(getPluginBackground()).toBeNull()
  })

  it('rate-limits a worker that spams registrations, not just its rpcs', async () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)

    // A worker redeclaring a panel in a loop makes no rpc at all, and answers
    // every heartbeat — `guard` and the watchdog both see a model citizen. The
    // cost is real though: each one re-sanitizes and notifies every subscriber.
    for (let i = 0; i < 400; i++) {
      w.say({ k: 'panel', id: 'spam.panel', title: `n${i}`, blocks: [{ type: 'text', text: 'x' }] })
    }

    // Refusals are silent to the worker by design (there is nobody to throw to),
    // so the evidence is that it stopped being applied and the plugin was cut off.
    await vi.waitFor(() => {
      expect(pluginRegistry.isRegistered('com.test.worker')).toBe(false)
    })
    expect(listBlockPanels().find((p) => p.id === 'spam.panel')).toBeUndefined()

    setPluginEnabledState('com.test.worker', true)
  })

  it('unregisters on a fatal load error, tearing its contributions down', () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)
    w.say({ k: 'command', id: 'doomed.cmd', label: 'Doomed' })

    w.say({ k: 'fatal', message: 'boom' })

    expect(pluginRegistry.isRegistered('com.test.worker')).toBe(false)
    expect(listCommands().find((c) => c.id === 'doomed.cmd')).toBeUndefined()
    expect(getSettingsDefinition('com.test.worker')).toBeUndefined()
  })

  it('terminates a worker that stops answering the heartbeat', () => {
    vi.useFakeTimers()
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)

    // A worker spinning in a loop makes no calls, so the rate limiter sees nothing
    // wrong — silence is the only symptom there is.
    vi.advanceTimersByTime(HEARTBEAT_MS * (HEARTBEAT_MISSES + 1))

    expect(w.sent.some((m) => m.k === 'ping')).toBe(true)
    expect(pluginRegistry.isRegistered('com.test.worker')).toBe(false)
    expect(isPluginEnabled('com.test.worker')).toBe(false)

    setPluginEnabledState('com.test.worker', true)
    vi.useRealTimers()
  })

  it('leaves a worker alone while it keeps answering', () => {
    vi.useFakeTimers()
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)

    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(HEARTBEAT_MS)
      const ping = [...w.sent].reverse().find((m) => m.k === 'ping')
      if (ping && ping.k === 'ping') w.say({ k: 'pong', n: ping.n })
    }

    expect(pluginRegistry.isRegistered('com.test.worker')).toBe(true)
    pluginRegistry.unregister('com.test.worker')
    vi.useRealTimers()
  })

  it('logs what destroy() throws, after the plugin is gone', () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)
    pluginRegistry.unregister('com.test.worker')
    w.say({ k: 'log', level: 'error', message: 'bad destroy' })
    expect(getPluginLog().some((l) => l.message.includes('destroy() failed: bad destroy'))).toBe(true)
    w.say({ k: 'bye' })
  })

  it('cannot switch off another plugin by emitting plugin:runaway', () => {
    pluginRegistry.register({ id: 'com.test.other', name: 'O', version: '1.0.0' })
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)
    w.say({ k: 'emit', event: 'plugin:runaway', payload: { pluginId: 'com.test.other' } })
    expect(pluginRegistry.isRegistered('com.test.other')).toBe(true)
    pluginRegistry.unregister('com.test.other')
    pluginRegistry.unregister('com.test.worker')
  })

  it('asks for destroy before terminating, and stops forwarding after', () => {
    const w = new FakeWorker()
    const dispose = vi.fn()
    pluginRegistry.registerWorker(meta(), w, dispose)
    w.say({ k: 'subscribe', event: 'workspace:changed' })

    pluginRegistry.unregister('com.test.worker')
    expect(w.sent).toContainEqual({ k: 'destroy' })
    expect(w.terminated).toBe(false)

    w.say({ k: 'bye' })
    expect(w.terminated).toBe(true)
    expect(dispose).toHaveBeenCalled()

    const before = w.sent.length
    eventBus.emit('workspace:changed', { id: 'w2' })
    expect(w.sent).toHaveLength(before)
  })

  it('draws a worker action in its slot and routes the click back with the target', () => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)

    w.say({ k: 'uiAction', id: 'count', slot: 'note.menu', label: 'Word count', icon: '🔢' })
    const item = listPluginActions('note.menu').find((a) => a.pluginId === 'com.test.worker')
    expect(item?.label).toBe('Word count')
    expect(item?.pluginName).toBe('Test Worker')

    runPluginAction(item!, { noteId: 'n1' })
    expect(w.sent).toContainEqual({ k: 'runAction', actionId: 'count', target: { noteId: 'n1' } })

    pluginRegistry.unregister('com.test.worker')
    expect(listPluginActions('note.menu').some((a) => a.pluginId === 'com.test.worker')).toBe(false)
    const sentBefore = w.sent.length
    runPluginAction(item!, { noteId: 'n1' })
    expect(w.sent).toHaveLength(sentBefore)
  })

  it('toasts when a worker action fails', () => {
    const error = vi.spyOn(toast, 'error')
    const w = new FakeWorker()
    pluginRegistry.registerWorker(meta(), w)
    w.say({ k: 'uiAction', id: 'count', slot: 'note.menu', label: 'Word count' })
    w.say({ k: 'actionFailed', actionId: 'count', message: 'boom' })
    expect(error).toHaveBeenCalledWith("Test Worker: that didn't work.")
    error.mockRestore()
  })
})

type AiCall = Extract<HostToWorker, { k: 'aiCall' }>

describe('ctx.ai from a worker', () => {
  const ID = 'com.test.worker'
  const OTHER = 'com.test.other'
  const KEY = `${ID}.forecast`
  const config = { enabled: true } as AiConfig
  const note = (id: string, vaultId: string) => ({ id, vaultId, title: id, content: 'rain' }) as Note
  const TOOL = {
    id: 'forecast', label: 'Forecast', summary: 's', description: 'd', parameters: { type: 'object', properties: {} },
  }
  const CARD = { id: 'card', label: 'Card', summary: 's', tool: 'forecast', storage: 'item' }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
    for (const id of [ID, OTHER, 'jnana', 'jnana.fake']) pluginRegistry.unregister(id)
  })

  const start = (granted = ['ai'], id = ID) => {
    const w = new FakeWorker()
    pluginRegistry.registerWorker({ ...meta(granted), id }, w)
    return w
  }
  const part = (w: FakeWorker, kind: string, def: unknown, has: unknown = []) =>
    w.say({ k: 'aiPart', part: kind, def, has } as WorkerToHost)
  const run = (over: Partial<ToolEnv> = {}, notes: Note[] = [], id = ID) =>
    buildTools([`${id}.forecast`], { mode: 'agent', config, vaultId: 'A', ...over })[0]
      .run({ city: 'Pune' }, { config, notes, proposals: [], stage: vi.fn() })
  const calls = (w: FakeWorker) => w.sent.filter((m): m is AiCall => m.k === 'aiCall')
  /** The `n`th aiCall the worker was sent. */
  const asked = async (w: FakeWorker, n = 0) => {
    await vi.waitFor(() => expect(calls(w).length).toBeGreaterThan(n))
    return calls(w)[n]
  }
  const staged = () => ({ folder: vi.fn(async () => 'f1') }) as unknown as ToolEnv['staged']
  const logged = (text: string) => getPluginLog().filter((l) => l.message.includes(text)).length
  const aiRun = (w: FakeWorker, id: number, fn: string, args: unknown) => {
    w.say({ k: 'rpc', id, ns: 'aiRun', fn, args } as WorkerToHost)
    return w.reply(id)
  }

  it('registers nothing without the ai grant, and says so', () => {
    const w = start(['notes'])
    const before = logged('Permission denied')
    part(w, 'tool', TOOL)
    expect(findTool(KEY)).toBeUndefined()
    expect(logged('Permission denied')).toBe(before + 1)
  })

  it.each(['jnana', 'jnana.fake'])('is refused to a worker called %s, which is not told it has it', (id) => {
    const w = start(['ai', 'notes'], id)
    expect(w.sent[0]).toMatchObject({ granted: ['notes'] })
    part(w, 'tool', TOOL)
    expect(findTool(`${id}.forecast`)).toBeUndefined()
    expect(getPluginLog()).toContainEqual(expect.objectContaining({
      pluginId: id, message: 'ctx.ai refused: ids starting with "jnana." are reserved',
    }))
  })

  it('sends a tool call to the worker and answers with its result', async () => {
    const w = start(['ai', 'notes'])
    part(w, 'tool', TOOL)
    const ok = run()
    const first = await asked(w)
    expect(first).toEqual({
      k: 'aiCall', id: first.id, fn: 'run', partId: 'forecast', arg: { city: 'Pune' },
      run: { vaultId: 'A', pages: undefined, notes: true },
    })
    w.say({ k: 'aiResult', id: first.id, ok: true, value: 'sunny' })
    expect(await ok).toBe('sunny')

    const bad = run()
    w.say({ k: 'aiResult', id: (await asked(w, 1)).id, ok: false, error: 'no signal' })
    expect(await bad).toBe('Tool failed: no signal')
    expect(isInAgentCall(ID)).toBe(false)
  })

  it('registers all four parts, and unregister takes them back', () => {
    const w = start()
    part(w, 'permission', { id: 'go', label: 'Go', action: 'go' })
    part(w, 'tool', { ...TOOL, permissions: [{ id: 'go' }] })
    part(w, 'output', CARD, ['approve'])
    part(w, 'agent', { id: 'helper', name: 'Worker helper', description: 'd', instructions: 'i', tools: ['forecast'] })
    const agent = () => getAgents().find((a) => a.id === `${ID}.helper`)
    expect([findPermission(`${ID}.go`), findTool(KEY), findOutput(`${ID}.card`), agent()]).not.toContain(undefined)
    pluginRegistry.unregister(ID)
    expect([findPermission(`${ID}.go`), findTool(KEY), findOutput(`${ID}.card`), agent()]).toEqual(Array(4).fill(undefined))
  })

  it('can never pass a jnana. id, a tool name, or a note type of its own', async () => {
    const w = start()
    part(w, 'tool', { ...TOOL, id: 'jnana.forecast' })
    part(w, 'tool', { ...TOOL, name: 'forecast' })
    expect(findTool('jnana.forecast')).toBeUndefined()
    expect(findTool(KEY)).toBeUndefined()

    part(w, 'tool', TOOL)
    part(w, 'output', { ...CARD, storage: { note: 'canvas' } })
    const result = run({ staged: staged() })
    const { id } = await asked(w)
    expect(await aiRun(w, 1, 'emit', [id, 'card', { title: 'x' }])).toMatchObject({ ok: false })
    expect(createStagedNote).not.toHaveBeenCalled()
    w.say({ k: 'aiResult', id, ok: true, value: 'ok' })
    await result
  })

  it('emit stages a draft only during its own call', async () => {
    const w = start()
    part(w, 'tool', TOOL)
    part(w, 'output', { ...CARD, storage: { note: null } })
    const other = start(['ai'], OTHER)
    part(other, 'tool', TOOL)

    const result = run({ staged: staged() })
    const { id } = await asked(w)
    const draft = { title: 'Pune', content: 'rain' }
    expect(await aiRun(w, 1, 'emit', [id, 'card', draft])).toMatchObject({ ok: true, value: { title: 'Pune' } })
    expect(createStagedNote).toHaveBeenCalledTimes(1)

    expect(await aiRun(other, 1, 'emit', [id, 'card', draft])).toMatchObject({ ok: false })
    expect(await aiRun(w, 2, 'emit', [id + 1, 'card', draft])).toMatchObject({ ok: false })
    expect(await aiRun(w, 3, 'emit', null)).toMatchObject({ ok: false })
    expect(await aiRun(w, 4, 'constructor', [id])).toMatchObject({ ok: false })
    w.say({ k: 'aiResult', id, ok: true, value: 'done' })
    expect(await result).toBe('done')
    expect(await aiRun(w, 5, 'emit', [id, 'card', draft])).toMatchObject({ ok: false, error: 'This tool call has already ended.' })
    expect(createStagedNote).toHaveBeenCalledTimes(1)
  })

  it("reads only the run's vault, and only with the notes grant", async () => {
    const notes = [note('a', 'A'), note('b', 'B')]
    const denied = start(['ai'])
    part(denied, 'tool', TOOL)
    void run({}, notes)
    const first = await asked(denied)
    expect(first.run?.notes).toBe(false)
    expect(await aiRun(denied, 1, 'getAll', [first.id])).toMatchObject({ ok: false, error: expect.stringContaining('notes permission') })
    pluginRegistry.unregister(ID)

    const w = start(['ai', 'notes'])
    part(w, 'tool', TOOL)
    void run({}, notes)
    const { id } = await asked(w)
    expect(await aiRun(w, 1, 'getAll', [id])).toMatchObject({ ok: true, value: [{ id: 'a' }] })
    expect(await aiRun(w, 2, 'getById', [id, 'b'])).toMatchObject({ ok: true, value: null })
    expect(await aiRun(w, 3, 'search', [id, 'rain'])).toMatchObject({ ok: true, value: [{ id: 'a' }] })
  })

  it('stopping sends aiAbort and answers at once; the late result changes nothing', async () => {
    const w = start(['ai', 'notes'])
    part(w, 'tool', TOOL)
    const stop = new AbortController()
    const result = run({ signal: stop.signal })
    const { id } = await asked(w)
    stop.abort()
    expect(await result).toBe(STOPPED)
    expect(w.sent.filter((m) => m.k === 'aiAbort')).toEqual([{ k: 'aiAbort', id }])
    expect(await aiRun(w, 1, 'getAll', [id])).toMatchObject({ ok: false })
    // Its code may still be running, so its direct writes stay refused until it answers.
    expect(isInAgentCall(ID)).toBe(true)
    w.say({ k: 'aiResult', id, ok: true, value: 'late' })
    await vi.waitFor(() => expect(isInAgentCall(ID)).toBe(false))
    w.say({ k: 'aiResult', id, ok: true, value: 'later still' })
  })

  it('a run or a preview that never answers times out and is aborted', async () => {
    vi.useFakeTimers()
    const w = start()
    // Answers pings, so only the call itself is stuck.
    const post = w.postMessage.bind(w)
    w.postMessage = (m) => {
      post(m)
      if (m.k === 'ping') w.say({ k: 'pong', n: m.n })
    }
    part(w, 'tool', TOOL)
    part(w, 'output', CARD, ['preview', 'approve'])
    const preview = expect(findOutput(`${ID}.card`)!.preview!({})).rejects.toThrow('too long')
    await vi.advanceTimersByTimeAsync(PART_TIMEOUT_MS)
    await preview
    expect(isInAgentCall(ID)).toBe(false)
    const result = run()
    await vi.advanceTimersByTimeAsync(RUN_TIMEOUT_MS)
    expect(await result).toBe('Tool failed: it took too long.')
    expect(w.sent.filter((m) => m.k === 'aiAbort').map((m) => m.id)).toEqual(calls(w).map((c) => c.id))
    pluginRegistry.unregister(ID)
  })

  it('validates, previews and approves an item through the worker', async () => {
    const w = start()
    part(w, 'tool', TOOL)
    part(w, 'output', CARD, ['validate', 'preview', 'approve', 'constructor'])
    const out = findOutput(`${ID}.card`)!

    const result = run({ staged: staged() })
    const { id } = await asked(w)
    const emitted = aiRun(w, 1, 'emit', [id, 'card', { title: 'Pune', payload: 1 }])
    const validate = await asked(w, 1)
    expect(validate).toMatchObject({ fn: 'validate', partId: 'card', arg: 1 })
    expect(validate.run).toBeUndefined()
    // A validate call is not a run: nothing can be emitted through its id.
    expect(await aiRun(w, 2, 'emit', [validate.id, 'card', { title: 'x' }])).toMatchObject({ ok: false })
    w.say({ k: 'aiResult', id: validate.id, ok: true, value: { ok: true, value: 2 } })
    expect(await emitted).toMatchObject({ ok: true })
    expect(createStagedItem).toHaveBeenCalledWith('f1', `${ID}.card`, 'Pune', 2)
    w.say({ k: 'aiResult', id, ok: true, value: 'ok' })
    await result

    const preview = out.preview!(2)
    w.say({ k: 'aiResult', id: (await asked(w, 2)).id, ok: true, value: { type: 'html', text: '<b>' } })
    expect(await preview).toEqual({ type: 'fields', rows: [] })
    const approve = out.approve!(2)
    const last = await asked(w, 3)
    expect(last).toMatchObject({ fn: 'approve', arg: 2 })
    w.say({ k: 'aiResult', id: last.id, ok: false, error: 'disk full' })
    await expect(approve).rejects.toThrow('disk full')
  })

  it('refuses an item output with no approve', () => {
    const w = start()
    part(w, 'tool', TOOL)
    part(w, 'output', { ...CARD, approve: 'yes' }, ['preview'])
    expect(findOutput(`${ID}.card`)).toBeUndefined()
  })

  it('answers when the plugin is turned off mid-call', async () => {
    const w = start()
    part(w, 'tool', TOOL)
    const result = run()
    await asked(w)
    pluginRegistry.unregister(ID)
    expect(await result).toBe('Tool failed: its plugin was turned off.')
    expect(isInAgentCall(ID)).toBe(false)
  })

  it('answers when the worker stops responding mid-call', async () => {
    vi.useFakeTimers()
    const w = start()
    part(w, 'tool', TOOL)
    const result = run()
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * (HEARTBEAT_MISSES + 1))
    expect(await result).toBe('Tool failed: its plugin was turned off.')
    expect(isInAgentCall(ID)).toBe(false)
    setPluginEnabledState(ID, true)
  })

  it('survives malformed messages', async () => {
    const w = start()
    const say = (m: unknown) => w.say(m as WorkerToHost)
    const hostile = { toString: 1, valueOf: 1 } // String() of this throws
    expect(() => {
      say(null)
      say('x')
      for (const kind of ['tool', 'output', 'permission', 'agent']) {
        for (const def of [null, undefined, 5, [], { id: hostile }]) part(w, kind, def, null)
      }
      for (const kind of ['x', 'constructor', '__proto__', null, hostile]) say({ k: 'aiPart', part: kind, def: TOOL, has: [] })
      say({ k: 'aiPart' })
      say({ k: 'aiResult', id: 999, ok: true, value: 'unasked' })
      say({ k: 'aiResult' })
    }).not.toThrow()
    expect(findTool(KEY)).toBeUndefined()
    expect(pluginRegistry.isRegistered(ID)).toBe(true)

    part(w, 'tool', TOOL, 'nonsense')
    const result = run()
    say({ k: 'aiResult', id: (await asked(w)).id, ok: false, error: hostile })
    expect(await result).toMatch(/^Tool failed: /)
    const long = run()
    say({ k: 'aiResult', id: (await asked(w, 1)).id, ok: false, error: 'x'.repeat(1e6) })
    expect((await long).length).toBeLessThan(2000)
  })

  it('a worker at every cap is not rate-limited, and one that spams parts is', () => {
    const w = start()
    const limited = logged('Rate limited')
    for (let i = 0; i < 20; i++) part(w, 'tool', { ...TOOL, id: `t${i}` })
    for (let i = 0; i < 10; i++) part(w, 'permission', { id: `p${i}`, label: 'x', action: 'x' })
    for (let i = 0; i < 10; i++) part(w, 'output', { ...CARD, id: `o${i}`, tool: `t${i}` }, ['approve'])
    for (let i = 0; i < 25; i++) part(w, 'permission', { id: `p${i % 10}`, label: 'x', action: 'x' })
    expect(findOutput(`${ID}.o9`)).toBeDefined()
    expect(logged('Rate limited')).toBe(limited)
    for (let i = 0; i < 200; i++) part(w, 'x', null)
    expect(pluginRegistry.isRegistered(ID)).toBe(false)
    setPluginEnabledState(ID, true)
  })

  describe('limits, context, triggers and settings', () => {
    const LIMIT = { id: 'calls', label: 'Calls', min: 1, max: 9, default: 2 }
    const SKY = { id: 'sky', label: 'Sky', summary: 's' }
    const RAIN = { id: 'rain', label: 'It rains', summary: 's' }
    const SECTION = { title: 'Weather', fields: [{ key: 'city', label: 'City', type: 'text', default: 'Pune' }] }
    const all = (w: FakeWorker) => {
      part(w, 'limit', LIMIT)
      part(w, 'context', SKY, ['collect'])
      part(w, 'trigger', RAIN)
      part(w, 'section', SECTION)
    }
    const found = () => [
      findLimit(`${ID}.calls`), findContext(`${ID}.sky`), findTrigger(`${ID}.rain`), listEditorSections().find((s) => s.pluginId === ID),
    ]
    const collect = (notes: Note[] = [], signal = new AbortController().signal, extras?: ToolEnv['extras']) =>
      collectContext([`${ID}.sky`], { vaultId: 'A', agentId: 'x', notes, extras, signal })
    const IN_CALL = 'an agent is using'

    it('registers all four, and unregister takes them back', () => {
      const w = start()
      all(w)
      expect(found()).not.toContain(undefined)
      expect(findContext(`${ID}.sky`)).toMatchObject({ label: 'Sky', source: 'Test Worker' })
      pluginRegistry.unregister(ID)
      expect(found()).toEqual(Array(4).fill(undefined))
    })

    it('terminating the worker takes them back and answers a collect in flight', async () => {
      vi.useFakeTimers()
      const w = start()
      all(w)
      const text = collect()
      pluginRegistry.unregister(ID)
      expect(await text).toContain('Not available: Sky.')
      expect(found()).toEqual(Array(4).fill(undefined))
      expect(isInAgentCall(ID)).toBe(false)
      await vi.advanceTimersByTimeAsync(1000)
      expect(w.terminated).toBe(true)
    })

    it('does nothing without the ai grant, and is charged for trying', () => {
      const fired = vi.fn()
      const off = onTrigger(fired)
      const w = start(['notes'])
      const denied = logged('Permission denied')
      all(w)
      w.say({ k: 'aiFire', id: 'rain', text: 'private' })
      expect(found()).toEqual(Array(4).fill(undefined))
      expect(fired).not.toHaveBeenCalled()
      expect(logged('Permission denied')).toBe(denied + 5)
      expect(logged('private')).toBe(0)
      for (let i = 0; i < 200; i++) w.say({ k: 'aiFire', id: 'rain' })
      expect(pluginRegistry.isRegistered(ID)).toBe(false)
      setPluginEnabledState(ID, true)
      off()
    })

    it('refuses a context that says it has no collect', () => {
      const w = start()
      part(w, 'context', { ...SKY, collect: 'yes' })
      part(w, 'context', SKY, 'collect')
      expect(findContext(`${ID}.sky`)).toBeUndefined()
    })

    it('collect crosses with its settings and reads notes, but cannot emit or use a budget', async () => {
      const w = start(['ai', 'notes'])
      all(w)
      part(w, 'tool', { ...TOOL, limits: ['calls'] })
      part(w, 'output', { ...CARD, storage: { note: null } })
      const text = collect([note('a', 'A'), note('b', 'B')], undefined, { [ID]: { city: 'Delhi' }, [OTHER]: { key: 'secret' } })
      const first = await asked(w)
      expect(first).toEqual({
        k: 'aiCall', id: first.id, fn: 'collect', partId: 'sky', arg: undefined,
        run: { vaultId: 'A', pages: undefined, settings: { city: 'Delhi' }, notes: true },
      })
      expect(await aiRun(w, 1, 'getAll', [first.id])).toMatchObject({ ok: true, value: [{ id: 'a' }] })
      const no = { ok: false, error: "Reading context can't do that." }
      expect(await aiRun(w, 2, 'emit', [first.id, 'card', { title: 'x' }])).toMatchObject(no)
      expect(await aiRun(w, 3, 'budget.get', [first.id, 'calls'])).toMatchObject(no)
      expect(await aiRun(w, 4, 'budget.take', [first.id, 'calls'])).toMatchObject(no)
      expect(createStagedNote).not.toHaveBeenCalled()
      w.say({ k: 'aiResult', id: first.id, ok: true, value: 'blue' })
      expect(await text).toContain('blue')
      expect(await aiRun(w, 5, 'getAll', [first.id])).toMatchObject({ ok: false, error: 'This tool call has already ended.' })
    })

    it('collect has no notes without the notes grant', async () => {
      const w = start()
      all(w)
      void collect([note('a', 'A')])
      const { id, run: sent } = await asked(w)
      expect(sent?.notes).toBe(false)
      expect(await aiRun(w, 1, 'getAll', [id])).toMatchObject({ ok: false, error: expect.stringContaining('notes permission') })
    })

    it.each([[{ toString: 1 }], [['blue']], [5], [null]])('a collect that answers %j is not available', async (value) => {
      const w = start()
      all(w)
      const text = collect()
      w.say({ k: 'aiResult', id: (await asked(w)).id, ok: true, value })
      expect(await text).toContain('Not available: Sky.')
    })

    it('a collect that never answers is not available after 10 seconds, and stays unreviewed until it does', async () => {
      vi.useFakeTimers()
      const w = start(['ai', 'notes'])
      all(w)
      let text: string | undefined
      void collect([note('a', 'A')]).then((t) => (text = t))
      await vi.advanceTimersByTimeAsync(PART_TIMEOUT_MS - 1)
      expect(text).toBeUndefined()
      await vi.advanceTimersByTimeAsync(1)
      expect(text).toContain('Not available: Sky.')
      const { id } = calls(w)[0]
      expect(w.sent.filter((m) => m.k === 'aiAbort')).toEqual([{ k: 'aiAbort', id }])
      vi.useRealTimers()
      expect(await aiRun(w, 1, 'getAll', [id])).toMatchObject({ ok: false, error: 'This tool call has already ended.' })
      expect(isInAgentCall(ID)).toBe(true)
      w.say({ k: 'aiResult', id, ok: true, value: 'late' })
      await vi.waitFor(() => expect(isInAgentCall(ID)).toBe(false))
      w.say({ k: 'aiResult', id, ok: true, value: 'later still' })
      expect(text).not.toContain('late')
    })

    it('stopping the run aborts a collect', async () => {
      const w = start()
      all(w)
      const stop = new AbortController()
      const text = collect([], stop.signal)
      const { id } = await asked(w)
      stop.abort()
      expect(await text).toContain('Not available: Sky.')
      expect(w.sent.filter((m) => m.k === 'aiAbort')).toEqual([{ k: 'aiAbort', id }])
      expect(isInAgentCall(ID)).toBe(true)
    })

    it('budget counts over the whole run, only for the limits its tool lists', async () => {
      const w = start()
      all(w)
      part(w, 'limit', { ...LIMIT, id: 'other' })
      part(w, 'tool', { ...TOOL, limits: ['calls'] })
      const env = { used: new Map<string, number>(), limits: { maxSteps: 9, [`${ID}.calls`]: 2 } }
      const one = run(env)
      const first = await asked(w)
      expect(first.run?.settings).toEqual({ city: 'Pune' })
      expect(await aiRun(w, 1, 'budget.take', [first.id, 'calls'])).toMatchObject({ ok: true, value: true })
      w.say({ k: 'aiResult', id: first.id, ok: true, value: 'x' })
      await one
      expect(await aiRun(w, 2, 'budget.take', [first.id, 'calls'])).toMatchObject({ ok: false, error: 'This tool call has already ended.' })

      void run(env)
      const { id } = await asked(w, 1)
      expect(await aiRun(w, 3, 'budget.take', [id, 'calls'])).toMatchObject({ ok: true, value: true })
      expect(await aiRun(w, 4, 'budget.take', [id, 'calls'])).toMatchObject({ ok: true, value: false })
      expect(await aiRun(w, 5, 'budget.get', [id, 'calls'])).toMatchObject({ ok: true, value: { used: 2, max: 2 } })
      const bad = ['other', 'maxSteps', undefined, { toString: 1 }]
      for (const [i, limitId] of bad.entries()) {
        expect(await aiRun(w, 10 + i, 'budget.take', [id, limitId])).toMatchObject({ ok: false })
      }
      expect(await aiRun(w, 20, 'budget.constructor', [id, 'calls'])).toMatchObject({ ok: false })
      expect([...env.used]).toEqual([[`${ID}.calls`, 2]])
    })

    describe('aiFire', () => {
      const fired = vi.fn()
      let off: () => void
      beforeEach(() => { off = onTrigger((p, text) => fired(p.id, text)) })
      afterEach(() => off())

      it("fires the worker's own trigger only, never logging the text", () => {
        const other = start(['ai'], OTHER)
        part(other, 'trigger', RAIN)
        const w = start()
        all(w)
        w.say({ k: 'aiFire', id: 'rain', text: 'private' })
        w.say({ k: 'aiFire', id: 'rain', text: { a: 1 } as unknown as string })
        for (const id of [`${OTHER}.rain`, `${ID}.rain`, 'jnana.quizFinished', 'x', undefined, null, { toString: 1 }]) {
          expect(() => w.say({ k: 'aiFire', id, text: 'private' } as WorkerToHost)).not.toThrow()
        }
        expect(fired.mock.calls).toEqual([[`${ID}.rain`, 'private'], [`${ID}.rain`, '']])
        expect(logged('private')).toBe(0)
      })

      it('is charged once per message', () => {
        vi.useFakeTimers() // the budget refills with time
        const w = start()
        part(w, 'trigger', RAIN)
        for (let i = 0; i < 110; i++) w.say({ k: 'aiFire', id: 'rain' })
        expect(fired).toHaveBeenCalledTimes(99) // a burst is 100, and registering took one
      })

      it('is refused while one of its functions runs for an agent', async () => {
        const w = start()
        all(w)
        const text = collect()
        const { id } = await asked(w)
        const refused = logged(IN_CALL)
        w.say({ k: 'aiFire', id: 'rain' })
        expect(fired).not.toHaveBeenCalled()
        expect(logged(IN_CALL)).toBe(refused + 1)
        w.say({ k: 'aiResult', id, ok: true, value: '' })
        expect(await text).toBe('')
        await vi.waitFor(() => expect(isInAgentCall(ID)).toBe(false))
        w.say({ k: 'aiFire', id: 'rain' })
        expect(fired).toHaveBeenCalledOnce()
      })
    })

    it('survives malformed parts', () => {
      const w = start()
      const hostile = { toString: 1, valueOf: 1 }
      expect(() => {
        for (const kind of ['limit', 'context', 'trigger', 'section']) {
          for (const def of [null, 5, [], { id: hostile, title: hostile, fields: hostile }]) part(w, kind, def, hostile)
        }
      }).not.toThrow()
      expect(found()).toEqual(Array(4).fill(undefined))
      expect(pluginRegistry.isRegistered(ID)).toBe(true)
    })
  })
})
