// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Asks the user's model to draft an agent definition from a plain-language
// description. Never saves: the caller shows the result in the editor form.

import type { AiConfig } from '../../../types'
import { getChatProvider } from '../provider'
import { AGENT_TOOL_CATALOGUE, validateAgentDefinition, type DefinitionResult } from './agentDefinition'

const BAD_REPLY = "The model didn't return an agent definition. Try again or rephrase."

function systemPrompt(): string {
  const tools = AGENT_TOOL_CATALOGUE.filter((t) => t.available)
    .map((t) => `- ${t.name}: ${t.description}`)
    .join('\n')
  return `You design agents for a note-taking app. Given the user's description, reply with ONLY one JSON object, no prose and no code fences, of this shape:
{"name": string (max 60 chars), "icon": one of Bot|GraduationCap|BookOpen|Search|FlaskConical|PenLine|ListChecks|Lightbulb|Globe|Brain|Library|Sparkles, "description": string (one line), "instructions": string (the agent's system instructions), "tools": string[] (names from the list below), "output": "answer" | "notes", "limits": {"maxSteps": integer 1-100, "maxNotes": integer 1-50 (only when output is "notes"), "maxSearches": integer 1-50, "maxReads": integer 1-100 (only when using web_search/read_page)}}
Use "notes" only when the agent should write new notes for the user to review; otherwise "answer". Pick only the tools it needs.
Available tools:
${tools}`
}

export async function draftAgent(description: string, config: AiConfig): Promise<DefinitionResult> {
  const reply = await getChatProvider(config).complete(description, { system: systemPrompt(), temperature: 0.2 })
  const block = reply.match(/\{[\s\S]*\}/)?.[0]
  if (!block) return { ok: false, errors: [BAD_REPLY] }
  try {
    return validateAgentDefinition(JSON.parse(block))
  } catch {
    return { ok: false, errors: [BAD_REPLY] }
  }
}
