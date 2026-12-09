// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'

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
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))
vi.mock('./run', () => ({ runAgent: m.runAgent }))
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
vi.mock('../../../hooks/useAdvancedAiSettings', () => ({ getAdvancedAiSettings: () => ({ noteContextTokens: 1000 }) }))

import { __resetRunManagerForTests, cancelRun, getRuns, initRunManager, launchRun, resumeRun } from './runManager'

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const KB = 'builtin:knowledge-base'

beforeEach(() => {
  vi.clearAllMocks()
  __resetRunManagerForTests()
  m.loadAiConfig.mockResolvedValue({ enabled: true })
  m.getAllNotes.mockResolvedValue([])
  m.createReviewFolder.mockResolvedValue({ id: 'f1' })
  m.saveAgentRun.mockResolvedValue(undefined)
  m.listAgentRuns.mockResolvedValue([])
  m.markInterruptedRuns.mockResolvedValue(0)
  m.listStagedNotes.mockResolvedValue([])
  m.runAgent.mockResolvedValue({ answer: 'ok', steps: [], proposals: [], reasoning: '' })
})

describe('runManager', () => {
  it('runs one at a time; a second launch queues and starts after', async () => {
    let release!: () => void
    m.runAgent.mockImplementationOnce(() => new Promise((r) => { release = () => r({ answer: 'a', steps: [1], proposals: [], reasoning: '' }) }))
    const a = await launchRun(KB, 'one', 'v')
    const b = await launchRun(KB, 'two', 'v')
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
    const run = await launchRun(KB, 'p', 'v')
    await flush()
    cancelRun(run.id)
    await flush()
    expect(m.discardReviewFolder).not.toHaveBeenCalled()
    expect(getRuns()[0].status).toBe('cancelled')
  })

  it('a tool error that ends the run marks it failed with the message', async () => {
    m.runAgent.mockRejectedValueOnce(new Error('folder gone'))
    await launchRun(KB, 'p', 'v')
    await flush()
    expect(getRuns()[0]).toMatchObject({ status: 'failed', error: 'folder gone' })
    expect(m.toast.error).toHaveBeenCalled()
  })

  it('toasts honestly about how many notes were written', async () => {
    await launchRun(KB, 'p', 'v')
    await flush()
    expect(m.toast.success).toHaveBeenCalledWith(expect.stringMatching(/finished \u2014 no notes were written\.$/))
  })

  it('flags a run that never used tools', async () => {
    await launchRun(KB, 'p', 'v')
    await flush()
    expect(getRuns()[0].answer.startsWith('The model answered without using tools')).toBe(true)
  })
})
