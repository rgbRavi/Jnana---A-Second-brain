// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Asks the user's model to draft an agent definition from a plain-language
// description, or to revise the agent in the editor form. Never saves: the caller
// shows the result in the form.

import type { AiConfig } from '../../../types'
import { getChatProvider } from '../provider'
import { agentToolCatalogue } from './toolRegistry'
import { validateAgentDefinition, type DefinitionResult } from './agentDefinition'
import type { AgentDefinition } from './agents'

const BAD_REPLY = "The model didn't return an agent definition. Try again or rephrase."

function systemPrompt(): string {
  const tools = agentToolCatalogue().filter((t) => t.available)
    .map((t) => `- ${t.key}: ${t.summary}`)
    .join('\n')
  return `You design agents for a note-taking app. Given the user's description, reply with ONLY one JSON object, no prose and no code fences, of this shape:
{"name": string (max 60 chars), "icon": one of Bot|GraduationCap|BookOpen|Search|FlaskConical|PenLine|ListChecks|Lightbulb|Globe|Brain|Library|Sparkles, "description": string (one line), "instructions": string (the agent's system instructions), "tools": string[] (names from the list below), "outputs": string[] (any of jnana.note, jnana.quiz, jnana.agent, jnana.skill, jnana.file; [] = answer only), "limits": {"maxSteps": integer 1-100, "maxNotes": integer 1-50 (only when outputs include jnana.note), "maxSearches": integer 1-50, "maxReads": integer 1-100 (only when using web_search/read_page)}}
Use jnana.note only when the agent should write new notes for the user to review; otherwise leave outputs empty. Pick only the tools it needs.
When given a current agent, revise it as the user asks: keep everything they did not ask to change exactly as it is, word for word, and reply with the whole updated agent.
Available tools:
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
    return validateAgentDefinition(JSON.parse(block))
  } catch {
    return { ok: false, errors: [BAD_REPLY] }
  }
}
