// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { DEFAULT_WEB_LIMITS } from '../../core/ai/agent/webTools'
import { estimateRunTokens, type AgentDefinition } from '../../core/ai/agent/agents'
import { limitValue } from '../../core/ai/agent/limits'
import { findContext } from '../../core/ai/agent/contextRegistry'
import '../../core/ai/agent/builtinContext'
import { findTool, limitsFor } from '../../core/ai/agent/toolRegistry'
import { showConfirmDialog } from '../../lib/dialog'

/** The cost-and-safety confirmation before any named-agent run starts. */
export function confirmAgentLaunch(def: AgentDefinition): Promise<boolean> {
  const { maxSteps, maxNotes } = def.limits
  const parts = [`${maxSteps} steps`]
  if (maxNotes) parts.push(`${maxNotes} notes`)
  if (def.tools.includes('web_search')) {
    parts.push(`${def.limits.maxSearches ?? DEFAULT_WEB_LIMITS.maxSearches} web searches`)
    parts.push(`${def.limits.maxReads ?? DEFAULT_WEB_LIMITS.maxReads} page reads`)
  }
  for (const l of limitsFor(def)) if (l.id.includes('.')) parts.push(l.format(limitValue(def.limits, l.id)))
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]
  const k = Math.round(estimateRunTokens(def) / 1000)
  // A plugin that isn't sandboxed can't be held to review, so don't promise it for any plugin tool.
  const pluginTools = def.tools.some((t) => findTool(t)?.id.startsWith('jnana.') === false)
  const review = pluginTools
    ? 'New notes go to a review folder, but plugin tools can change things without review.'
    : 'New notes go to a review folder; nothing changes in your vault until you approve it.'
  const from = def.source?.startsWith('plugin:') ? ' This agent comes from a plugin.' : ''
  const context = (def.context ?? []).flatMap((id) => findContext(id)?.label ?? [])
  const sends = context.length ? ` It also sends: ${context.join(', ')}.` : ''
  return showConfirmDialog({
    title: `Run ${def.name}?`,
    message: `Up to ${list} — roughly ${k}k tokens on your model.${sends} ${review}${from}`,
    confirmLabel: 'Start',
  })
}
