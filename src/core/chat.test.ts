// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'

const m = vi.hoisted(() => ({ invoke: vi.fn(async () => undefined), cancel: vi.fn() }))
vi.mock('./ipc', () => ({ invoke: m.invoke }))
vi.mock('./ai/agent/runManager', () => ({ cancelRunsForConversation: m.cancel }))

import { deleteConversation, setConversationAgent } from './chat'

describe('deleteConversation', () => {
  it('cancels the chat’s agent runs, then deletes it', async () => {
    await deleteConversation('c1')
    expect(m.cancel).toHaveBeenCalledWith('c1')
    expect(m.invoke).toHaveBeenCalledWith('delete_conversation', { id: 'c1' })
  })
})

describe('setConversationAgent', () => {
  it('passes the agent and where the run started', async () => {
    await setConversationAgent('c1', 'a1', 'note', 'n1')
    expect(m.invoke).toHaveBeenCalledWith('set_conversation_agent', { id: 'c1', agentId: 'a1', source: 'note', sourceRef: 'n1' })
  })
})
