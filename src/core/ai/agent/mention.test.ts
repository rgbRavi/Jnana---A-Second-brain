// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { mentionQuery, matchAgents, parseAgentMention } from './mention'
import { getAgents, registerPluginAgent, saveUserAgent } from './agentStore'
import type { AgentDefinition } from './agents'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

const ag = (name: string) => ({ id: name, name, icon: 'Bot', description: '' }) as AgentDefinition
const KB = ag('Knowledge base creator')

describe('mentionQuery', () => {
  it('returns the text after a leading @ up to the caret', () => {
    expect(mentionQuery('@know', 5)).toBe('know')
    expect(mentionQuery('@know more', 3)).toBe('kn')
  })
  it('is null when the @ is not leading or a newline intervenes', () => {
    expect(mentionQuery('hi @know', 8)).toBeNull()
    expect(mentionQuery('@a\nb', 4)).toBeNull()
  })
})

describe('matchAgents', () => {
  it('prefix-matches any word of the name, case-insensitively, max 6', () => {
    expect(matchAgents('BAS', [KB])).toEqual([KB])
    expect(matchAgents('knowledge b', [KB])).toEqual([KB])
    expect(matchAgents('zzz', [KB])).toEqual([])
    expect(matchAgents('', Array.from({ length: 9 }, (_, i) => ag(`A${i}`)))).toHaveLength(6)
  })
})

describe('parseAgentMention', () => {
  it('splits the agent from the prompt', () => {
    expect(parseAgentMention('@knowledge base creator  transformers to junior level', [KB]))
      .toEqual({ agent: KB, prompt: 'transformers to junior level' })
    expect(parseAgentMention('@Knowledge base creator', [KB])?.prompt).toBe('')
  })
  it('needs a word boundary after the name', () => {
    expect(parseAgentMention('@Knowledge base creatorX', [KB])).toBeNull()
  })
  it("starts the user's agent when a plugin's has the same name", async () => {
    const digest = { ...ag('Digest'), tools: [], limits: { maxSteps: 1 } }
    const off = registerPluginAgent({ ...digest, id: 'com.acme.digest', source: 'plugin:com.acme' })
    const mine = await saveUserAgent({ ...digest, id: '' })
    expect(parseAgentMention('@Digest hi', getAgents())?.agent.id).toBe(mine.id)
    off()
  })
  it('prefers the longest matching name', () => {
    const a = ag('A'), ab = ag('A B')
    expect(parseAgentMention('@A B go', [a, ab])?.agent).toBe(ab)
  })
})

describe("parseAgentMention: a plugin's longer name", () => {
  const from = (name: string, source: AgentDefinition['source']) => ({ ...ag(name), source })

  it("never beats a shorter built-in or user name", () => {
    for (const source of ['user', 'builtin'] as const) {
      const mine = from('Digest', source)
      const theirs = from('Digest my', 'plugin:com.acme')
      for (const agents of [[mine, theirs], [theirs, mine]]) {
        expect(parseAgentMention('@Digest my notes', agents)).toEqual({ agent: mine, prompt: 'my notes' })
      }
    }
  })
  it('still wins among plugins, or alone', () => {
    const a = from('Digest', 'plugin:a'), b = from('Digest my', 'plugin:b')
    expect(parseAgentMention('@Digest my notes', [a, b])?.agent).toBe(b)
    expect(parseAgentMention('@Digest my notes', [b])?.agent).toBe(b)
  })
})
