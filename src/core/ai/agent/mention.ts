// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import type { AgentDefinition } from './agents'

/** Text after a leading `@` when the caret sits inside that token, else null. */
export function mentionQuery(text: string, caret: number): string | null {
  if (!text.startsWith('@') || caret < 1) return null
  const q = text.slice(1, caret)
  return q.includes('\n') ? null : q
}

/** Case-insensitive prefix match on any word of the name; at most 6. */
export function matchAgents(query: string, agents: AgentDefinition[]): AgentDefinition[] {
  const q = query.toLowerCase()
  return agents.filter((a) => { const n = a.name.toLowerCase(); return n.startsWith(q) || n.split(/\s+/).some((w) => w.startsWith(q)) }).slice(0, 6)
}

const fromPlugin = (a: AgentDefinition) => !!a.source?.startsWith('plugin:')

/** `@<full name>` + whitespace/end at the start of the message; a user's or built-in agent beats a
 *  plugin's, then the longest name wins. */
export function parseAgentMention(text: string, agents: AgentDefinition[]): { agent: AgentDefinition; prompt: string } | null {
  const lower = text.toLowerCase()
  let best: AgentDefinition | null = null
  for (const a of agents) {
    const head = `@${a.name.toLowerCase()}`
    if (!lower.startsWith(head) || (text.length > head.length && !/\s/.test(text[head.length]))) continue
    if (!best || (fromPlugin(a) === fromPlugin(best) ? a.name.length > best.name.length : fromPlugin(best))) best = a
  }
  return best ? { agent: best, prompt: text.slice(best.name.length + 1).trim() } : null
}

/** `@<name> ` (one space) at the start of the text for a known agent → the agent and the text after it. */
export function leadingAgentMention(text: string, agents: AgentDefinition[]): { agent: AgentDefinition; rest: string } | null {
  const m = parseAgentMention(text, agents)
  return m && text[m.agent.name.length + 1] === ' ' ? { agent: m.agent, rest: text.slice(m.agent.name.length + 2) } : null
}
