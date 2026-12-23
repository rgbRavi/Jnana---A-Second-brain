// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Tool set for background agent runs: read-only native tools, optional web tools,
// and a create_note that writes into a review folder instead of staging a chat proposal.

import type { AiConfig } from '../../../types'
import { hasWebSearch } from '../config'
import type { AgentDefinition } from './agents'
import type { AgentTool } from './tools'
import { buildTools, type ToolEnv } from './toolRegistry'
import { makeStagedNoteTool, type StagedNoteTarget } from './stagedNoteTool'
import { DEFAULT_WEB_LIMITS, WEB_AGENT_SYSTEM, createWebToolState } from './webTools'

export { makeStagedNoteTool, type StagedNoteTarget }

export function backgroundTools(
  def: AgentDefinition,
  config: AiConfig,
  target: StagedNoteTarget,
  webBudgetTokens: number,
  permit?: ToolEnv['permit'],
  agents?: Pick<ToolEnv, 'startAgent' | 'startAgentBlocked'>,
  signal?: AbortSignal,
  files?: Pick<ToolEnv, 'runId' | 'onFileSaved' | 'vaultId' | 'onOutput'>,
): { tools: AgentTool[]; systemExtra: string } {
  const web = def.tools.includes('web_search') && hasWebSearch(config)
  // ponytail: web_search implies read_page (today's behaviour); drop once agents always pick both.
  const selected = web && !def.tools.includes('read_page') ? [...def.tools, 'read_page'] : def.tools
  const tools = buildTools(selected, {
    mode: 'agent',
    agentId: def.id,
    config,
    limits: def.limits,
    used: new Map(),
    extras: def.extras,
    staged: target,
    permit,
    signal,
    ...agents,
    ...files,
    web: web ? { state: createWebToolState([], 1), budgetTokens: webBudgetTokens } : undefined,
  })
  // Told up front, the model spreads its research across the topic instead of running dry halfway.
  const budget = `You have ${def.limits.maxSearches ?? DEFAULT_WEB_LIMITS.maxSearches} web searches and ${def.limits.maxReads ?? DEFAULT_WEB_LIMITS.maxReads} page reads for this whole run; plan them across everything you need to cover.`
  return {
    tools,
    systemExtra: web ? `${WEB_AGENT_SYSTEM}\n${budget}`
      : def.tools.includes('web_search') ? "Web search isn't set up, so work from the user's notes only and say so in your final answer." : '',
  }
}
