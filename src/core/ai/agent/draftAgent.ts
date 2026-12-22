// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Asks the user's model to draft an agent definition from a plain-language
// description, or to revise the agent in the editor form. Never saves: the caller
// shows the result in the form.

import type { AiConfig } from '../../../types'
import { getChatProvider } from '../provider'
import { agentToolCatalogue } from './toolRegistry'
import { listOutputs, outputForTool } from './outputRegistry'
import { validateAgentDefinition, withoutUserParts, type DefinitionResult } from './agentDefinition'
import type { AgentDefinition } from './agents'

const BAD_REPLY = "The model didn't return an agent definition. Try again or rephrase."

function systemPrompt(): string {
  // Output tools (create_note, create_quiz, save_file…) come from the outputs list, so they aren't offered as tools.
  const tools = agentToolCatalogue().filter((t) => t.available && !outputForTool(t.key))
    .map((t) => `- ${t.key}: ${t.summary}`)
    .join('\n')
  const outputs = listOutputs().map((o) => `- ${o.id}: ${o.label} — ${o.summary}`).join('\n')
  return `You design agents for a note-taking app. Given the user's description, reply with ONLY one JSON object, no prose and no code fences, of this shape:
{"name": string (max 60 chars), "icon": one of Bot|GraduationCap|BookOpen|Search|FlaskConical|PenLine|ListChecks|Lightbulb|Globe|Brain|Library|Sparkles, "description": string (one line), "instructions": string (the agent's system instructions), "tools": string[] (names from the tools list below), "outputs": string[] (ids from the outputs list below; [] = it only answers in the chat), "limits": {"maxSteps": integer 1-100, "maxNotes": integer 1-50 (only when outputs include jnana.note), "maxSearches": integer 1-50, "maxReads": integer 1-100 (only when using web_search/read_page)}}
Outputs are what the agent hands the user to review. Pick every output that matches what the agent should produce — an agent that makes quizzes uses jnana.quiz, one that writes notes uses jnana.note — and none if it only answers.
Pick the tools it needs. If it needs facts that won't be in the user's notes (exam papers, past questions, documentation, current events), include web_search and read_page.
In the instructions, never say or claim that the agent lacks a tool or access (no web, no notes); tell it what to do with the tools and outputs you picked.
When given a current agent, revise it as the user asks: keep everything they did not ask to change exactly as it is, word for word, and reply with the whole updated agent.
Outputs:
${outputs}
Tools:
${tools}`
}

export type AgentDraftInput = Pick<AgentDefinition, 'name' | 'icon' | 'description' | 'instructions' | 'tools' | 'outputs' | 'limits'>

/** With `current`, the model revises that agent instead of starting over. */
export async function draftAgent(description: string, config: AiConfig, current?: AgentDraftInput): Promise<DefinitionResult> {
  const prompt = current
    ? `Current agent:\n${JSON.stringify({ name: current.name, icon: current.icon, description: current.description, instructions: current.instructions, tools: current.tools, outputs: current.outputs, limits: current.limits })}\n\nChange requested:\n${description}`
    : description
  const reply = await getChatProvider(config).complete(prompt, { system: systemPrompt(), temperature: 0.2 })
  const block = reply.match(/\{[\s\S]*\}/)?.[0]
  if (!block) return { ok: false, errors: [BAD_REPLY] }
  try {
    const raw = JSON.parse(block)
    // A reply that names no outputs at all is an answer-only agent.
    if (raw && typeof raw === 'object' && raw.outputs === undefined && raw.output === undefined) raw.outputs = []
    return validateAgentDefinition(withoutUserParts(raw))
  } catch {
    return { ok: false, errors: [BAD_REPLY] }
  }
}
