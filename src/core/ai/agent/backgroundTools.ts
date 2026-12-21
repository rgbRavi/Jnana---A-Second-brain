// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Tool set for background agent runs: read-only native tools, optional web tools,
// and a create_note that writes into a review folder instead of staging a chat proposal.

import type { AiConfig } from '../../../types'
import { hasWebSearch } from '../config'
import type { AgentDefinition } from './agents'
import { NATIVE_TOOLS, type AgentTool } from './tools'
import { makeStagedNoteTool, type StagedNoteTarget } from './stagedNoteTool'
import { DEFAULT_WEB_LIMITS, WEB_AGENT_SYSTEM, createWebToolState, makeWebTools } from './webTools'

export { makeStagedNoteTool, type StagedNoteTarget }

export function backgroundTools(
  def: AgentDefinition,
  config: AiConfig,
  target: StagedNoteTarget,
  webBudgetTokens: number,
): { tools: AgentTool[]; systemExtra: string } {
  const tools = NATIVE_TOOLS.filter((t) => t.def.name !== 'create_note' && def.tools.includes(t.def.name) && !/^(append_to_note|set_note_tags|link_notes)$/.test(t.def.name))
  const web = def.tools.includes('web_search') && hasWebSearch(config)
  if (web) tools.push(...makeWebTools(createWebToolState([], 1), webBudgetTokens, def.limits))
  if (def.tools.includes('create_note')) tools.push(makeStagedNoteTool(target))
  // Told up front, the model spreads its research across the topic instead of running dry halfway.
  const budget = `You have ${def.limits.maxSearches ?? DEFAULT_WEB_LIMITS.maxSearches} web searches and ${def.limits.maxReads ?? DEFAULT_WEB_LIMITS.maxReads} page reads for this whole run; plan them across everything you need to cover.`
  return {
    tools,
    systemExtra: web ? `${WEB_AGENT_SYSTEM}\n${budget}` : "Web search isn't set up, so work from the user's notes only and say so in your final answer.",
  }
}
