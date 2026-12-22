// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The worker half of `ctx.ai`: runs the real bootstrap against a fake `self`.

import { describe, it, expect } from 'vitest'
import { BOOTSTRAP } from './workerHost'
import type { PluginAgentOutput, PluginAgentRun, PluginAgentTool, PluginContext } from '../../lib/pluginApi'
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
})
