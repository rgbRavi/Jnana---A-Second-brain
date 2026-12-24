// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// src/core/ai/agent/run.ts
import { chatWithTools, type AgentMessage } from '../provider'
import { FatalToolError, type AgentTool, type ProposedAction, type ToolContext } from './tools'
import { buildTools } from './toolRegistry'
import type { AiConfig, Note } from '../../../types'

export interface AgentStep {
  /** The model's narration/reasoning for the round this step belongs to. */
  thought: string
  tool: string
  args: Record<string, unknown>
  result: string
}

export interface AgentRunResult {
  answer: string
  steps: AgentStep[]
  proposals: ProposedAction[]
  /** The model's own reasoning across every round (thinking models only), blank-line separated. */
  reasoning: string
}

const SYSTEM = `You are Jnana's note-taking agent, operating over the user's personal knowledge base.
- When the request is about the user's notes, ground claims in them with the tools — never invent note contents; search and read first.
- Search notes only when they bear on the request. If it's answered by web pages or attachments you were given, answer from those.
- Don't remark on what the user's notes do or don't cover (e.g. "your notes have nothing on this") unless they ask.
- IMPORTANT: every time you call a tool, also write one short sentence of reasoning in your reply text saying what you're about to do and why, so the user can follow your thinking. Never call tools silently.
- Writes (create_note, append_to_note, set_note_tags, link_notes) are only *proposed* and require the user's confirmation, so propose genuinely useful changes when appropriate.
- Don't propose creating a note that already exists (search first); prefer linking and reusing existing titles.
- When finished, stop calling tools and give a concise final answer, mentioning any actions you proposed.`

/**
 * Run the agent loop: the model calls tools (read immediately, writes staged as
 * proposals) until it produces a final answer or hits `maxSteps`. Extra tools
 * (e.g. MCP) can be passed in `opts.tools` and are merged with the native set.
 */
export async function runAgent(
  config: AiConfig,
  userText: string,
  history: AgentMessage[],
  notes: Note[],
  opts: {
    onStep?: (s: AgentStep) => void
    /** Each round's reasoning as it arrives (thinking models only). */
    onReasoning?: (r: string) => void
    maxSteps?: number
    extraTools?: AgentTool[]
    signal?: AbortSignal
    /** Rendered adaptive-rules block (buildRulesSystem) — inserted after SYSTEM and again before the final user turn. */
    rulesSystem?: string
    /** Appended to the system prompt (e.g. WEB_AGENT_SYSTEM). */
    systemExtra?: string
    /** The user's own system prompt — sent as the very first system turn, before SYSTEM. */
    leadingSystem?: string
    /** Replaces the native tool set (`extraTools` is still appended). */
    tools?: AgentTool[]
    /** Replaces the built-in SYSTEM prompt (`systemExtra` is still appended). */
    system?: string
    /** Continue from this transcript; userText, history, leadingSystem and rulesSystem are ignored. */
    resume?: AgentMessage[]
    /** Called with the full transcript after each round's tool results are appended. */
    onCheckpoint?: (messages: AgentMessage[]) => void
  } = {},
): Promise<AgentRunResult> {
  const tools = [...(opts.tools ?? buildTools('all', { mode: 'chat', config })), ...(opts.extraTools ?? [])]
  const maxSteps = opts.maxSteps ?? 8
  const byName = new Map(tools.map((t) => [t.def.name, t]))
  const toolDefs = tools.map((t) => t.def)

  const proposals: ProposedAction[] = []
  const steps: AgentStep[] = []
  const thoughts: string[] = []
  const think = (r: string | undefined) => {
    const t = r?.trim()
    if (!t) return
    thoughts.push(t)
    opts.onReasoning?.(t)
  }
  const reasoning = () => thoughts.join('\n\n')

  // De-duplicate staged writes so the model can't queue the same change twice.
  const seen = new Set<string>()
  const dedupeKey = (a: ProposedAction): string => {
    switch (a.kind) {
      case 'create':
        return `create:${(a.title ?? '').trim().toLowerCase()}`
      case 'link':
        return `link:${(a.sourceTitle ?? '').toLowerCase()}->${(a.targetTitle ?? '').toLowerCase()}`
      case 'tags':
        return `tags:${a.noteId}`
      case 'append':
        return `append:${a.noteId}:${(a.text ?? '').slice(0, 40)}`
      default:
        return a.id
    }
  }
  const ctx: ToolContext = {
    config,
    notes,
    proposals,
    stage: (a) => {
      const k = dedupeKey(a)
      if (seen.has(k)) return
      seen.add(k)
      proposals.push(a)
    },
  }

  const sys = opts.system ?? SYSTEM
  const messages: AgentMessage[] = opts.resume ? [...opts.resume] : [
    ...(opts.leadingSystem ? [{ role: 'system' as const, content: opts.leadingSystem }] : []),
    { role: 'system', content: opts.systemExtra ? `${sys}\n\n${opts.systemExtra}` : sys },
    ...(opts.rulesSystem ? [{ role: 'system' as const, content: opts.rulesSystem }] : []),
    ...history,
    { role: 'user', content: userText },
  ]
  // Tail-refresh: repeat rules right before the newest user turn.
  if (!opts.resume && opts.rulesSystem) messages.splice(messages.length - 1, 0, { role: 'system', content: opts.rulesSystem })

  for (let i = 0; i < maxSteps; i++) {
    if (opts.signal?.aborted) break
    const { content, reasoning: r, toolCalls } = await chatWithTools(config, messages, toolDefs)
    think(r)
    if (toolCalls.length === 0) {
      return { answer: content, steps, proposals, reasoning: reasoning() }
    }
    messages.push({ role: 'assistant', content, toolCalls })
    for (const call of toolCalls) {
      // Stopped: skip the round's remaining calls (no further model call follows).
      if (opts.signal?.aborted) break
      const tool = byName.get(call.name)
      let result: string
      if (!tool) {
        result = `Unknown tool: ${call.name}`
      } else {
        try {
          result = await tool.run(call.args, ctx)
        } catch (e) {
          if (e instanceof FatalToolError) throw e
          result = `Tool error: ${e instanceof Error ? e.message : String(e)}`
        }
      }
      const step: AgentStep = { thought: content, tool: call.name, args: call.args, result }
      steps.push(step)
      opts.onStep?.(step)
      messages.push({ role: 'tool', content: result, toolCallId: call.id, name: call.name })
    }
    opts.onCheckpoint?.([...messages])
  }

  // Stopped by the user: no further model call — keep the steps and the last narration.
  if (opts.signal?.aborted) return { answer: steps[steps.length - 1]?.thought ?? '', steps, proposals, reasoning: reasoning() }

  // Reached the step cap — get a tool-free final answer.
  const final = await chatWithTools(
    config,
    [...messages, { role: 'user', content: 'Stop using tools and give your final answer now.' }],
    [],
  )
  think(final.reasoning)
  return {
    answer: final.content || '(The agent reached its step limit without a final answer.)',
    steps,
    proposals,
    reasoning: reasoning(),
  }
}
