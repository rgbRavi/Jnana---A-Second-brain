// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  runAgent: vi.fn(),
  createReviewFolder: vi.fn(),
  discardReviewFolder: vi.fn(),
  listStagedNotes: vi.fn(),
  saveAgentRun: vi.fn(),
  listAgentRuns: vi.fn(),
  deleteAgentRun: vi.fn(),
  markInterruptedRuns: vi.fn(),
  loadAiConfig: vi.fn(),
  getAllNotes: vi.fn(),
  listPresets: vi.fn(),
  saveConversation: vi.fn(),
  settings: { noteContextTokens: 1000, agentRunsAtOnce: 1 },
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))
vi.mock('./run', () => ({ runAgent: m.runAgent }))
vi.mock('../../chat', () => ({ saveConversation: m.saveConversation }))
vi.mock('../../agentRuns', () => ({
  createReviewFolder: m.createReviewFolder,
  discardReviewFolder: m.discardReviewFolder,
  listStagedNotes: m.listStagedNotes,
  saveAgentRun: m.saveAgentRun,
  listAgentRuns: m.listAgentRuns,
  deleteAgentRun: m.deleteAgentRun,
  markInterruptedRuns: m.markInterruptedRuns,
}))
vi.mock('../config', async (orig) => ({ ...(await orig<object>()), loadAiConfig: m.loadAiConfig }))
vi.mock('../../notes', () => ({ getAllNotes: m.getAllNotes }))
vi.mock('../../../lib/toast', () => ({ toast: m.toast }))
vi.mock('../../../hooks/useAdvancedAiSettings', () => ({ getAdvancedAiSettings: () => m.settings }))
vi.mock('../../aiWorkspace', async (orig) => ({ ...(await orig<object>()), listPresets: m.listPresets }))

import { __resetRunManagerForTests, cancelRun, cancelRunsForConversation, getRuns, initRunManager, isRateLimited, launchRun, resumeRun, runsAtOnce } from './runManager'

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const KB = 'builtin:knowledge-base'
const C = { conversationId: 'c1' }

beforeEach(() => {
  vi.clearAllMocks()
  __resetRunManagerForTests()
  m.settings.agentRunsAtOnce = 1
  m.listPresets.mockResolvedValue([])
  m.loadAiConfig.mockResolvedValue({ enabled: true, chatProvider: 'openai' })
  m.getAllNotes.mockResolvedValue([])
  m.createReviewFolder.mockResolvedValue({ id: 'f1' })
  m.saveAgentRun.mockResolvedValue(undefined)
  m.listAgentRuns.mockResolvedValue([])
  m.markInterruptedRuns.mockResolvedValue(0)
  m.listStagedNotes.mockResolvedValue([])
  m.runAgent.mockResolvedValue({ answer: 'ok', steps: [], proposals: [], reasoning: '' })
})

describe('runManager', () => {
  it('finishing a run never saves a conversation (a deleted chat must not come back)', async () => {
    await launchRun(KB, 'p', 'v', C)
    await flush()
    expect(getRuns()[0].status).toBe('done')
    expect(m.saveConversation).not.toHaveBeenCalled()
  })

  it('runs one at a time; a second launch queues and starts after', async () => {
    let release!: () => void
    m.runAgent.mockImplementationOnce(() => new Promise((r) => { release = () => r({ answer: 'a', steps: [1], proposals: [], reasoning: '' }) }))
    const a = await launchRun(KB, 'one', 'v', C)
    const b = await launchRun(KB, 'two', 'v', C)
    await flush()
    expect(m.runAgent).toHaveBeenCalledTimes(1)
    expect(getRuns().find((r) => r.id === b.id)!.status).toBe('queued')
    release()
    await flush()
    expect(m.runAgent).toHaveBeenCalledTimes(2)
    expect(getRuns().find((r) => r.id === a.id)!.status).toBe('done')
  })

  it('marks stale running runs interrupted on init', async () => {
    await initRunManager()
    expect(m.markInterruptedRuns.mock.invocationCallOrder[0]).toBeLessThan(m.listAgentRuns.mock.invocationCallOrder[0])
  })

  it('resume continues from the transcript with the remaining steps', async () => {
    const T = [{ role: 'user', content: 'x' }]
    m.listAgentRuns.mockResolvedValue([{ id: 'r1', agentId: KB, vaultId: 'v', prompt: 'p', status: 'interrupted', steps: [], transcript: T, answer: '', error: null, reviewFolderId: 'f1', stepCount: 15, noteCount: 0, createdAt: 1, updatedAt: 1 }])
    await initRunManager()
    await resumeRun('r1')
    await flush()
    expect(m.runAgent.mock.calls[0][4]).toMatchObject({ resume: T, maxSteps: 40 - 15 })
  })

  it('cancel keeps the review folder', async () => {
    m.runAgent.mockImplementationOnce((_c: unknown, _p: unknown, _h: unknown, _n: unknown, o: { signal: AbortSignal }) =>
      new Promise((r) => o.signal.addEventListener('abort', () => r({ answer: '', steps: [], proposals: [], reasoning: '' }))))
    const run = await launchRun(KB, 'p', 'v', C)
    await flush()
    cancelRun(run.id)
    await flush()
    expect(m.discardReviewFolder).not.toHaveBeenCalled()
    expect(getRuns()[0].status).toBe('cancelled')
  })

  it('a tool error that ends the run marks it failed with the message', async () => {
    m.runAgent.mockRejectedValueOnce(new Error('folder gone'))
    await launchRun(KB, 'p', 'v', C)
    await flush()
    expect(getRuns()[0]).toMatchObject({ status: 'failed', error: 'folder gone' })
    expect(m.toast.error).toHaveBeenCalled()
  })

  it('toasts honestly about how many notes were written', async () => {
    await launchRun(KB, 'p', 'v', C)
    await flush()
    expect(m.toast.success).toHaveBeenCalledWith(expect.stringMatching(/finished \u2014 no notes were written\.$/), undefined, expect.anything())
  })

  it('flags a run that never used tools', async () => {
    await launchRun(KB, 'p', 'v', C)
    await flush()
    expect(getRuns()[0].answer.startsWith('The model answered without using tools')).toBe(true)
  })

  it('runsAtOnce picks a provider default when automatic', () => {
    expect(runsAtOnce(0, 'ollama')).toBe(1)
    expect(runsAtOnce(0, 'openai')).toBe(3)
    expect(runsAtOnce(2, 'ollama')).toBe(2)
  })

  it('isRateLimited matches 429 provider errors', () => {
    expect(isRateLimited(new Error('AI provider returned 429: x'))).toBe(true)
    expect(isRateLimited(new Error('AI provider returned 429 Too Many Requests: x'))).toBe(true)
    expect(isRateLimited(new Error('boom'))).toBe(false)
  })

  it('starts up to the limit in parallel', async () => {
    m.settings.agentRunsAtOnce = 2
    m.runAgent.mockImplementation(() => new Promise(() => {}))
    await launchRun(KB, 'a', 'v', C); await launchRun(KB, 'b', 'v', C); await launchRun(KB, 'c', 'v', C)
    await flush()
    expect(getRuns().map((r) => r.status).sort()).toEqual(['queued', 'running', 'running'])
  })

  it("lowering the limit doesn't stop running runs", async () => {
    m.settings.agentRunsAtOnce = 2
    const rel: (() => void)[] = []
    m.runAgent.mockImplementation(() => new Promise((r) => { rel.push(() => r({ answer: 'a', steps: [], proposals: [], reasoning: '' })) }))
    await launchRun(KB, 'a', 'v', C); await launchRun(KB, 'b', 'v', C); const third = await launchRun(KB, 'c', 'v', C)
    await flush()
    m.settings.agentRunsAtOnce = 1
    expect(getRuns().filter((r) => r.status === 'running')).toHaveLength(2)
    rel[0](); await flush()
    expect(getRuns().find((r) => r.id === third.id)!.status).toBe('queued')
    rel[1](); await flush()
    expect(getRuns().find((r) => r.id === third.id)!.status).toBe('running')
  })

  describe('rate limits', () => {
    afterEach(() => { vi.useRealTimers() })

    it('retries a 429 from the transcript', async () => {
      vi.useFakeTimers()
      const T = [{ role: 'user', content: 'x' }]
      m.runAgent
        .mockImplementationOnce(async (_c: unknown, _p: unknown, _h: unknown, _n: unknown, o: { onCheckpoint: (t: unknown) => void }) => {
          o.onCheckpoint(T)
          throw new Error('AI provider returned 429: slow down')
        })
        .mockResolvedValueOnce({ answer: 'ok', steps: [], proposals: [], reasoning: '' })
      await launchRun(KB, 'p', 'v', C)
      await flush()
      expect(m.runAgent).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(15_000)
      await flush()
      expect(m.runAgent).toHaveBeenCalledTimes(2)
      expect(m.runAgent.mock.calls[1][4]).toMatchObject({ resume: T })
      const r = getRuns()[0]
      expect(r.status).toBe('done')
      expect(r.steps.some((s) => s.tool === 'rate_limit')).toBe(true)
    })

    it('cancel during backoff is immediate', async () => {
      vi.useFakeTimers()
      m.runAgent.mockRejectedValueOnce(new Error('AI provider returned 429: slow down'))
      const run = await launchRun(KB, 'p', 'v', C)
      await flush()
      cancelRun(run.id)
      await flush()
      expect(getRuns()[0].status).toBe('cancelled')
      expect(m.runAgent).toHaveBeenCalledTimes(1)
    })
  })

  it('cancelRunsForConversation cancels only that chat', async () => {
    m.settings.agentRunsAtOnce = 1
    m.runAgent.mockImplementation((_c: unknown, _p: unknown, _h: unknown, _n: unknown, o: { signal: AbortSignal }) =>
      new Promise((r) => o.signal.addEventListener('abort', () => r({ answer: '', steps: [], proposals: [], reasoning: '' }))))
    const a = await launchRun(KB, 'a', 'v', { conversationId: 'c1' })
    const b = await launchRun(KB, 'b', 'v', { conversationId: 'c1' })
    const o = await launchRun(KB, 'o', 'v', { conversationId: 'c2' })
    await flush()
    cancelRunsForConversation('c1')
    await flush()
    const st = (id: string) => getRuns().find((r) => r.id === id)!.status
    expect([st(a.id), st(b.id)]).toEqual(['cancelled', 'cancelled'])
    expect(st(o.id)).toBe('running')
  })

  it('skills prefix the system prompt', async () => {
    m.listPresets.mockResolvedValue([{ id: 's1', name: 'Terse', body: 'Be terse.' }])
    await launchRun(KB, 'p', 'v', { ...C, skillIds: ['s1', 'gone'] })
    await flush()
    const system = m.runAgent.mock.calls[0][4].system as string
    expect(system).toContain('Be terse.')
    expect(system.indexOf('Be terse.')).toBeLessThan(system.indexOf('You build a knowledge base'))
    expect(getRuns()[0]).toMatchObject({ conversationId: 'c1', skillIds: ['s1', 'gone'] })
  })

  it('stores a short label on each step, not args or results', async () => {
    m.runAgent.mockImplementationOnce(async (_c: unknown, _p: unknown, _h: unknown, _n: unknown, o: { onStep: (s: unknown) => void }) => {
      o.onStep({ tool: 'web_search', args: { query: 'q' }, result: 'R1. a', thought: 't' })
      return { answer: 'ok', steps: [], proposals: [], reasoning: '' }
    })
    await launchRun(KB, 'p', 'v', C)
    await flush()
    expect(getRuns()[0].steps[0]).toMatchObject({ tool: 'web_search', label: 'Searched: q (1 result)' })
    expect(getRuns()[0].steps[0]).not.toHaveProperty('result')
  })

  it('emits agent:openChat from the finish toast', async () => {
    m.runAgent.mockImplementationOnce(async (_c: unknown, _p: unknown, _h: unknown, _n: unknown, o: { onStep: (s: unknown) => void }) => {
      o.onStep({ tool: 'create_note', thought: 't' })
      return { answer: 'ok', steps: [], proposals: [], reasoning: '' }
    })
    await launchRun(KB, 'p', 'v', C)
    await flush()
    const action = m.toast.success.mock.calls[0][2]
    expect(action.label).toBe('Open chat')
  })
})
