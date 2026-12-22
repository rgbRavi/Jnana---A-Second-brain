// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('../../core/agentRuns', () => ({ createStagedNote: vi.fn(async () => ({})) }))
vi.mock('../../core/ai/config', async (original) => ({ ...(await original<object>()), loadAiConfig: vi.fn(async () => ({})) }))
vi.mock('../../core/ai/quiz', () => ({ generateQuiz: vi.fn() }))
vi.mock('../../core/ai/quizOpen', () => ({ generateOpenQuiz: vi.fn() }))

import { createStagedNote } from '../../core/agentRuns'
import { agentFingerprint, validateAgentDefinition } from '../../core/ai/agent/agentDefinition'
import { findOutput } from '../../core/ai/agent/outputRegistry'
import { findTool, toolKey, type ToolEnv } from '../../core/ai/agent/toolRegistry'
import { generateQuiz } from '../../core/ai/quiz'
import { generateOpenQuiz } from '../../core/ai/quizOpen'
import { FatalToolError } from '../../core/ai/agent/tools'
import { makePluginAgentParts } from '../../core/plugins/agentParts'
import { resetPluginBudget } from '../../core/plugins/guard'
import { registerQuizAgentParts } from './agentTool'

const q = (i: number) => ({ format: 'mcq', prompt: `Q${i}`, options: ['a', 'b'], answer: 0 }) as never
const env = (over: Partial<ToolEnv> = {}) =>
  ({ mode: 'agent', config: {}, staged: { folder: async () => 'f1' }, vaultId: 'v1', onOutput: vi.fn(), ...over }) as unknown as ToolEnv
const ctx = { notes: [], config: {} } as never

function register() {
  const parts = makePluginAgentParts({ pluginId: 'jnana.quiz', name: 'Quiz', trusted: true, canReadNotes: true, ownsNoteKind: (k) => k === 'quiz' })
  registerQuizAgentParts(parts.api, 'quiz')
  return () => parts.dispose()
}

let off: () => void
beforeEach(() => { vi.clearAllMocks(); resetPluginBudget('jnana.quiz'); off = register() })
afterEach(() => off())

describe('create_quiz', () => {
  it('stages a quiz note from notes', async () => {
    vi.mocked(generateQuiz).mockResolvedValue({ questions: [q(1), q(2), q(3)] } as never)
    const e = env()
    const t = findTool('create_quiz')!.make(e)!
    const r = await t.run({ topic: 'Photosynthesis' }, ctx)
    expect(r).toBe('Created quiz "Quiz — Photosynthesis" with 3 questions for review.')
    const [folder, title, content, , kind] = vi.mocked(createStagedNote).mock.calls[0]
    expect([folder, title, kind]).toEqual(['f1', 'Quiz — Photosynthesis', 'quiz'])
    expect(JSON.parse(content).questions).toHaveLength(3)
    expect(e.onOutput).toHaveBeenCalled()
  })
  it('uses open generation for knowledge', async () => {
    vi.mocked(generateOpenQuiz).mockResolvedValue({ questions: [q(1)] } as never)
    await findTool('create_quiz')!.make(env())!.run({ topic: 'Rome', from: 'knowledge' }, ctx)
    expect(vi.mocked(generateOpenQuiz).mock.calls[0][0]).toEqual({ origin: 'ai', topic: 'Rome', links: [] })
  })
  it('stages nothing when no questions', async () => {
    vi.mocked(generateQuiz).mockResolvedValue({ questions: [], reason: 'no-notes' } as never)
    const r = await findTool('create_quiz')!.make(env())!.run({ topic: 'X' }, ctx)
    expect(r).toBe('No quiz made: no-notes.')
    expect(createStagedNote).not.toHaveBeenCalled()
  })
  it('is agent-only and needs a vault', async () => {
    expect(findTool('create_quiz')!.make(env({ mode: 'chat' } as never))).toBeNull()
    const r = await findTool('create_quiz')!.make(env({ vaultId: undefined }))!.run({ topic: 'X' }, ctx)
    expect(r).toMatch(/vault/)
  })
  it('retries a taken title with a number', async () => {
    vi.mocked(generateQuiz).mockResolvedValue({ questions: [q(1)] } as never)
    vi.mocked(createStagedNote).mockRejectedValueOnce(new Error('A note titled "Quiz — X" already exists'))
    const r = await findTool('create_quiz')!.make(env())!.run({ topic: 'X' }, ctx)
    expect(r).toContain('Quiz — X (2)')
    expect(vi.mocked(createStagedNote).mock.calls[1][1]).toBe('Quiz — X (2)')
  })
  const webEnv = (read: string[]) =>
    env({ web: { state: { urlN: new Map(read.map((u, i) => [u, i + 1])) }, budgetTokens: 1000 } } as never)
  it('builds from the web using only links this run read', async () => {
    vi.mocked(generateOpenQuiz).mockResolvedValue({ questions: [q(1)] } as never)
    const t = findTool('create_quiz')!.make(webEnv(['https://a.com/pyq']))!
    await t.run({ topic: 'GATE', from: 'web', links: ['https://A.com/pyq', 'https://b.com/unread'] }, ctx)
    expect(vi.mocked(generateOpenQuiz).mock.calls[0][0]).toEqual({ origin: 'web', topic: 'GATE', links: ['https://A.com/pyq'] })
  })
  it('uses the pages read this run when no links are given', async () => {
    vi.mocked(generateOpenQuiz).mockResolvedValue({ questions: [q(1)] } as never)
    // two read_page calls; the first redirected, so its requested and final url share a number
    const urlN = new Map([['https://a.com/old', 1], ['https://a.com/new', 1], ['https://b.com/', 2]])
    const t = findTool('create_quiz')!.make(env({ web: { state: { urlN } } } as never))!
    await t.run({ topic: 'GATE', from: 'web' }, ctx)
    await t.run({ topic: 'GATE', from: 'web', links: [] }, ctx)
    await t.run({ topic: 'GATE', from: 'web', links: [2, '1'] }, ctx)
    expect(vi.mocked(generateOpenQuiz).mock.calls.map((c) => c[0].links)).toEqual([
      ['https://a.com/old', 'https://b.com/'],
      ['https://a.com/old', 'https://b.com/'],
      ['https://b.com/', 'https://a.com/old'],
    ])
  })
  it('refuses web when nothing was read', async () => {
    const r = await findTool('create_quiz')!.make(webEnv([]))!.run({ topic: 'GATE', from: 'web' }, ctx)
    expect(r).toBe('No quiz made: read the pages with read_page first, then pass their links.')
    expect(generateOpenQuiz).not.toHaveBeenCalled()
  })
  it('refuses web when no link was read', async () => {
    const t = findTool('create_quiz')!.make(webEnv([]))!
    const r = await t.run({ topic: 'GATE', from: 'web', links: ['https://b.com/unread'] }, ctx)
    expect(r).toBe('No quiz made: read the pages with read_page first, then pass their links.')
    expect(generateOpenQuiz).not.toHaveBeenCalled()
  })
  it('refuses web without web tools', async () => {
    const r = await findTool('create_quiz')!.make(env())!.run({ topic: 'GATE', from: 'web' }, ctx)
    expect(r).toBe("No quiz made: web search isn't set up for this agent.")
    expect(generateOpenQuiz).not.toHaveBeenCalled()
  })
  it('retries a taken title rejected as a string', async () => {
    vi.mocked(generateQuiz).mockResolvedValue({ questions: [q(1)] } as never)
    vi.mocked(createStagedNote).mockRejectedValueOnce('A note titled "Quiz — X" already exists. Pick another.')
    const r = await findTool('create_quiz')!.make(env())!.run({ topic: 'X' }, ctx)
    expect(r).toContain('Quiz — X (2)')
  })
  it('throws fatal when the folder is gone', async () => {
    vi.mocked(generateQuiz).mockResolvedValue({ questions: [q(1)] } as never)
    vi.mocked(createStagedNote).mockRejectedValueOnce(new Error('Review folder no longer exists'))
    await expect(findTool('create_quiz')!.make(env())!.run({ topic: 'X' }, ctx)).rejects.toBeInstanceOf(FatalToolError)
  })
  it('reports provider errors', async () => {
    vi.mocked(generateQuiz).mockRejectedValue(new Error('boom'))
    expect(await findTool('create_quiz')!.make(env())!.run({ topic: 'X' }, ctx)).toBe('No quiz made: boom')
  })
  it('unregisters cleanly', () => {
    expect(findOutput('jnana.quiz')).toBeDefined()
    off()
    expect(findTool('create_quiz')).toBeUndefined()
    expect(findOutput('jnana.quiz')).toBeUndefined()
    expect(validateAgentDefinition({ name: 'A', description: '', instructions: 'x', tools: [], outputs: ['jnana.quiz'], limits: { maxSteps: 5 } }).ok).toBe(true)
    off = register()
  })
  it('keeps its stored names', () => {
    expect(toolKey(findTool('create_quiz')!)).toBe('create_quiz')
    expect(findOutput('jnana.quiz')?.tool).toBe('create_quiz')
    const r = validateAgentDefinition({ name: 'A', description: 'd', instructions: 'x', tools: ['create_quiz'], output: 'answer', limits: { maxSteps: 20 } })
    expect(r.ok ? agentFingerprint(r.def) : r.errors).toBe('[["create_quiz"],20,null,null,null]')
  })
})
