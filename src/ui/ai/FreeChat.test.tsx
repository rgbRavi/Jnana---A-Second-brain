// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const m = vi.hoisted(() => ({
  runs: [] as unknown[],
  agents: [] as unknown[],
  launchRun: vi.fn(),
  confirm: vi.fn(),
  streamChat: vi.fn(),
}))
vi.mock('@tauri-apps/api/core', async (orig) => ({ ...(await orig<object>()), invoke: vi.fn().mockRejectedValue(new Error('no rust')) }))
vi.mock('../../core/ai', async (orig) => ({ ...(await orig<object>()), streamChat: m.streamChat }))
vi.mock('../../core/ai/agent/runManager', () => ({
  getRuns: () => m.runs, subscribeRuns: () => () => {}, isRunActive: () => false,
  launchRun: m.launchRun, cancelRunsForConversation: vi.fn(),
}))
vi.mock('../../hooks/useAgentRuns', () => ({ useAgentRuns: () => m.runs }))
vi.mock('../../hooks/useAgents', () => ({ useAgents: () => m.agents }))
vi.mock('../agents/confirmLaunch', () => ({ confirmAgentLaunch: m.confirm }))
vi.mock('../../context/NotesContext', () => ({ useNotesContext: () => ({ create: vi.fn(), update: vi.fn() }) }))
vi.mock('./AgentRunMessage', () => ({ AgentRunMessage: () => null }))
vi.mock('./ChatComposer', () => ({
  ImageThumb: () => null,
  ChatComposer: (p: { value: string; onChange: (v: string) => void; onSend: () => void }) => (
    <>
      <input aria-label="msg" value={p.value} onChange={(e) => p.onChange(e.target.value)} />
      <button onClick={p.onSend}>send</button>
    </>
  ),
}))

import { FreeChat } from './FreeChat'
import { setViewState } from '../../hooks/useViewState'
import { defaultConfig } from '../../core/ai/config'

const QUIZ = { id: 'user:quiz', name: 'GATE PYQ Quiz Maker', description: '', tools: [], outputs: [], limits: { maxSteps: 5 } }
const OTHER = { id: 'user:other', name: 'Other', description: '', tools: [], outputs: [], limits: { maxSteps: 5 } }
const run = (over: object = {}) => ({ id: 'r1', agentId: QUIZ.id, prompt: 'make a quiz', answer: 'Which subject?', status: 'done', ...over })
const thread = [
  { role: 'user', content: '@GATE PYQ Quiz Maker make a quiz' },
  { role: 'assistant', content: '', agentRunId: 'r1' },
]

const chat = () => render(
  <MemoryRouter>
    <FreeChat config={{ ...defaultConfig(), enabled: true }} notes={[]} onOpenNote={vi.fn()} onReindexAll={vi.fn()} />
  </MemoryRouter>,
)
const say = async (text: string) => {
  fireEvent.change(screen.getByLabelText('msg'), { target: { value: text } })
  await act(async () => { fireEvent.click(screen.getByText('send')) })
}
const chip = () => screen.queryByText('Replying to GATE PYQ Quiz Maker')
const start = (messages: object[] = thread) => {
  chat()
  act(() => setViewState('ai.free.messages', messages))
}

beforeEach(() => {
  m.agents = [QUIZ, OTHER]
  m.runs = [run()]
  m.launchRun.mockReset().mockResolvedValue({ id: 'r2' })
  m.confirm.mockReset().mockResolvedValue(true)
  m.streamChat.mockReset().mockResolvedValue({ answer: 'hi', reasoning: '' })
  Element.prototype.scrollTo ??= () => {}
})
afterEach(() => { cleanup(); setViewState('ai.free.messages', []); setViewState('ai.free.input', '') })

describe('replying to an agent', () => {
  it('a plain message continues the agent, with history and no confirmation', async () => {
    start()
    expect(chip()).toBeTruthy()
    await say('engineering mathematics')
    expect(m.launchRun).toHaveBeenCalledWith(QUIZ.id, 'engineering mathematics', expect.anything(), expect.objectContaining({
      history: [{ role: 'user', content: 'make a quiz' }, { role: 'assistant', content: 'Which subject?' }],
    }))
    expect(m.confirm).not.toHaveBeenCalled()
    expect(m.streamChat).not.toHaveBeenCalled()
  })

  it('× sends to Jnana instead', async () => {
    start()
    fireEvent.click(screen.getByRole('button', { name: 'Talk to Jnana instead' }))
    expect(chip()).toBeNull()
    await say('hello')
    expect(m.launchRun).not.toHaveBeenCalled()
    expect(m.streamChat).toHaveBeenCalled()
  })

  it('an explicit @mention still wins', async () => {
    start()
    await say('@Other do x')
    expect(m.launchRun).toHaveBeenCalledWith(OTHER.id, 'do x', expect.anything(), expect.not.objectContaining({ history: expect.anything() }))
    expect(m.confirm).toHaveBeenCalled()
  })

  it('no chip after a failed run or a normal reply', () => {
    m.runs = [run({ status: 'failed' })]
    start()
    expect(chip()).toBeNull()
    act(() => setViewState('ai.free.messages', [...thread, { role: 'user', content: 'q' }, { role: 'assistant', content: 'a' }]))
    m.runs = [run()]
    expect(chip()).toBeNull()
  })
})
