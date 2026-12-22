// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The worker half of `ctx.ai`: runs the real bootstrap against a fake `self`.

import { describe, it, expect } from 'vitest'
import { makePluginAgentParts } from './agentParts'
import { BOOTSTRAP } from './workerHost'
import type { PluginAgentContext, PluginAgentOutput, PluginAgentRun, PluginAgentTool, PluginContext } from '../../lib/pluginApi'
import type { HostToWorker, WorkerToHost } from '../../lib/pluginWorkerProtocol'

const flush = () => new Promise((r) => setTimeout(r))

async function boot(granted: string[], init?: (ctx: PluginContext) => void) {
  const sent: WorkerToHost[] = []
  const self = {
    // Like a real port: what can't be cloned throws.
    postMessage: (m: WorkerToHost) => void sent.push(structuredClone(m)),
    onmessage: null as unknown as (e: { data: HostToWorker }) => void,
  }
  let ctx: PluginContext | undefined
  const mod = { default: { id: 'p', init: (c: PluginContext) => { ctx = c; init?.(c) } } }
  const source = BOOTSTRAP.replace('__PLUGIN_URL__', '""').replace('import(PLUGIN_URL)', 'loadPlugin()')
  new Function('self', 'loadPlugin', source)(self, async () => mod)
  const tell = async (data: HostToWorker) => {
    self.onmessage({ data })
    await flush()
  }
  await tell({ k: 'init', pluginId: 'p', granted })
  const of = <K extends WorkerToHost['k']>(k: K) =>
    sent.filter((m): m is Extract<WorkerToHost, { k: K }> => m.k === k)
  return { ctx: ctx!, tell, of }
}

const tool = (run: PluginAgentTool['run']): PluginAgentTool => ({
  id: 't', label: 'T', summary: 's', description: 'd', parameters: { type: 'object' }, run,
})
const call = (id: number, over: Partial<Extract<HostToWorker, { k: 'aiCall' }>> = {}): HostToWorker => ({
  k: 'aiCall', id, fn: 'run', partId: 't', arg: { a: 1 }, run: { vaultId: 'A', notes: false }, ...over,
})

describe('worker bootstrap: ctx.ai', () => {
  it('exists only with the ai grant', async () => {
    expect((await boot(['notes'])).ctx.ai).toBeUndefined()
    expect((await boot(['ai'])).ctx.ai).toBeDefined()
  })

  it('declares parts as data, listing the functions an output has', async () => {
    const output = { id: 'o', label: 'O', summary: 's', tool: 't', storage: 'item', approve() {}, preview: () => null }
    const { of } = await boot(['ai'], (ctx) => {
      ctx.ai!.registerTool(tool(() => 'x'))
      ctx.ai!.registerOutput(output as unknown as PluginAgentOutput)
      ctx.ai!.registerPermission({ id: 'go', label: 'Go', action: 'go' })
      ctx.ai!.registerAgent({ id: 'a', name: 'A', description: 'd', instructions: 'i', tools: ['t'] })
    })
    expect(of('aiPart').map((m) => [m.part, m.has])).toEqual([
      ['tool', []], ['output', ['preview', 'approve']], ['permission', []], ['agent', []],
    ])
    expect(of('aiPart')[0].def).toEqual({ id: 't', label: 'T', summary: 's', description: 'd', parameters: { type: 'object' } })
  })

  it('a part that is not plain data is logged, not thrown', async () => {
    const { of } = await boot(['ai'], (ctx) => {
      ctx.ai!.registerTool({ ...tool(() => 'x'), parameters: { type: 'object', n: 1n } })
      ctx.ai!.registerTool(undefined as unknown as PluginAgentTool)
      ctx.ai!.registerTool(null as unknown as PluginAgentTool)
    })
    expect(of('ready')).toHaveLength(1)
    expect(of('log').length).toBeGreaterThanOrEqual(2)
  })

  it('runs the tool, and aiAbort aborts only its signal', async () => {
    const runs: PluginAgentRun[] = []
    let args: unknown
    const { tell, of } = await boot(['ai'], (ctx) => ctx.ai!.registerTool(tool((a, run) => {
      args = a
      runs.push(run)
      return new Promise((resolve) => run.signal.addEventListener('abort', () => resolve('gave up')))
    })))
    await tell(call(1, { run: { vaultId: 'A', pages: [{ n: 1, url: 'https://a' }], notes: false } }))
    await tell(call(2))
    expect(args).toEqual({ a: 1 })
    expect(runs[0]).toMatchObject({ vaultId: 'A', pages: [{ n: 1, url: 'https://a' }] })
    await tell({ k: 'aiAbort', id: 1 })
    await tell({ k: 'aiAbort', id: 99 })
    expect(runs.map((r) => r.signal.aborted)).toEqual([true, false])
    expect(of('aiResult')).toEqual([{ k: 'aiResult', id: 1, ok: true, value: 'gave up' }])
  })

  it('run.emit and run.notes are rpcs carrying the call id; notes only when allowed', async () => {
    const runs: PluginAgentRun[] = []
    const { tell, of } = await boot(['ai'], (ctx) => ctx.ai!.registerTool(tool(async (_a, run) => {
      runs.push(run)
      return (await run.emit('o', { title: 'x' })).title
    })))
    await tell(call(1))
    await tell(call(2, { run: { vaultId: 'A', notes: true } }))
    expect(runs[0].notes).toBeUndefined()
    void runs[1].notes!.getAll()
    void runs[1].notes!.getById('n')
    void runs[1].notes!.search('q')
    const rpcs = of('rpc')
    expect(rpcs.map((m) => [m.ns, m.fn, m.args])).toEqual([
      ['aiRun', 'emit', [1, 'o', { title: 'x' }]],
      ['aiRun', 'emit', [2, 'o', { title: 'x' }]],
      ['aiRun', 'getAll', [2]],
      ['aiRun', 'getById', [2, 'n']],
      ['aiRun', 'search', [2, 'q']],
    ])
    await tell({ k: 'rpcResult', id: rpcs[0].id, ok: true, value: { title: 'x (2)' } })
    expect(of('aiResult')).toEqual([{ k: 'aiResult', id: 1, ok: true, value: 'x (2)' }])
  })

  it.each<[string, () => unknown]>([
    ['throws', () => { throw new Error('nope') }],
    ['throws something odd', () => { throw Object.assign(Object.create(null), { message: () => 1 }) }],
    ['returns something that cannot be cloned', () => () => 1],
  ])('answers ok: false when a tool %s', async (_what, run) => {
    const { tell, of } = await boot(['ai'], (ctx) => ctx.ai!.registerTool(tool(run as PluginAgentTool['run'])))
    await tell(call(1))
    expect(of('aiResult')).toEqual([{ k: 'aiResult', id: 1, ok: false, error: expect.any(String) }])
  })

  it('runs output functions on the output, and answers for one it does not have', async () => {
    const { tell, of } = await boot(['ai'], (ctx) => {
      ctx.ai!.registerTool(tool(() => 'x'))
      ctx.ai!.registerOutput({
        id: 't', label: 'same id as the tool', summary: 's', tool: 't', storage: 'item',
        approve() {},
        validate(p: unknown) { return { ok: true, value: [this.label, p] } },
      } as PluginAgentOutput)
    })
    await tell(call(1, { fn: 'validate', arg: 5, run: undefined }))
    await tell(call(2, { fn: 'approve', arg: 5, run: undefined }))
    await tell(call(3, { fn: 'preview', arg: 5, run: undefined }))
    await tell(call(4, { partId: 'missing' }))
    expect(of('aiResult')).toMatchObject([
      { id: 1, ok: true, value: { ok: true, value: ['same id as the tool', 5] } },
      { id: 2, ok: true },
      { id: 3, ok: false },
      { id: 4, ok: false },
    ])
  })

  it('offers exactly the methods an inline plugin gets', async () => {
    const { api } = makePluginAgentParts({
      pluginId: 'p', name: 'P', trusted: false, canReadNotes: false, ownsNoteKind: () => false,
    })
    expect(Object.keys((await boot(['ai'])).ctx.ai!).sort()).toEqual(Object.keys(api).sort())
  })

  it('declares limits, context, triggers and the editor section, and fires a trigger', async () => {
    const { of } = await boot(['ai'], ({ ai }) => {
      ai!.registerLimit({ id: 'calls', label: 'Calls', min: 1, max: 9, default: 3 })
      ai!.registerContext({ id: 'sky', label: 'Sky', summary: 's', collect: () => 'blue' })
      ai!.registerTrigger({ id: 'rain', label: 'It rains', summary: 's' })
      ai!.registerEditorSection({ title: 'Weather', fields: [{ key: 'city', label: 'City', type: 'text' }] })
      ai!.fireTrigger('rain', { text: 'soon' })
      ai!.fireTrigger('rain')
      ai!.fireTrigger('rain', { text: (() => 1) as unknown as string })
    })
    expect(of('aiPart').map((m) => [m.part, m.has])).toEqual([
      ['limit', []], ['context', ['collect']], ['trigger', []], ['section', []],
    ])
    expect(of('aiPart')[1].def).toEqual({ id: 'sky', label: 'Sky', summary: 's' })
    expect(of('aiFire')).toEqual([{ k: 'aiFire', id: 'rain', text: 'soon' }, { k: 'aiFire', id: 'rain' }, { k: 'aiFire', id: 'rain' }])
    expect(of('ready')).toHaveLength(1)
  })

  it('collect gets the vault, settings, signal and allowed notes, and nothing else', async () => {
    const runs: Parameters<PluginAgentContext['collect']>[0][] = []
    const { tell, of } = await boot(['ai'], (ctx) => ctx.ai!.registerContext({
      id: 'sky', label: 'Sky', summary: 's',
      collect(run) {
        runs.push(run)
        return runs.length === 1 ? this.label : new Promise(() => {})
      },
    }))
    const collect = (id: number, run: Partial<PluginAgentRun>, notes: boolean) =>
      tell(call(id, { fn: 'collect', partId: 'sky', arg: undefined, run: { vaultId: 'A', settings: run.settings, notes } }))
    await collect(1, { settings: { city: 'Pune' } }, false)
    await collect(2, {}, true)
    expect(of('aiResult')).toEqual([{ k: 'aiResult', id: 1, ok: true, value: 'Sky' }])
    expect(runs[0]).toEqual({ vaultId: 'A', settings: { city: 'Pune' }, signal: expect.any(AbortSignal) })
    expect(runs[1]).not.toHaveProperty('emit')
    expect(runs[1]).not.toHaveProperty('budget')
    expect(runs[1]).not.toHaveProperty('pages')
    expect(runs[1].settings).toEqual({})
    void runs[1].notes!.getAll()
    expect(of('rpc').map((m) => [m.ns, m.fn, m.args])).toEqual([['aiRun', 'getAll', [2]]])
    await tell({ k: 'aiAbort', id: 2 })
    expect(runs[1].signal.aborted).toBe(true)
  })

  it('a tool gets its settings, and run.budget asks the host', async () => {
    const runs: PluginAgentRun[] = []
    const { tell, of } = await boot(['ai'], (ctx) => ctx.ai!.registerTool(tool((_a, run) => {
      runs.push(run)
      return 'ok'
    })))
    await tell(call(1, { run: { vaultId: 'A', settings: { city: 'Pune' }, notes: false } }))
    await tell(call(2))
    expect(runs.map((r) => r.settings)).toEqual([{ city: 'Pune' }, {}])
    void runs[0].budget.get('calls')
    void runs[0].budget.take('calls')
    expect(of('rpc').map((m) => [m.ns, m.fn, m.args])).toEqual([
      ['aiRun', 'budget.get', [1, 'calls']], ['aiRun', 'budget.take', [1, 'calls']],
    ])
  })
})
