// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { estimateRunTokens, type AgentDefinition } from '../../core/ai/agent/agents'
import { showConfirmDialog } from '../../lib/dialog'

/** The cost-and-safety confirmation before any named-agent run starts. */
export function confirmAgentLaunch(def: AgentDefinition): Promise<boolean> {
  const { maxSteps, maxNotes } = def.limits
  const k = Math.round(estimateRunTokens(def) / 1000)
  return showConfirmDialog({
    title: `Run ${def.name}?`,
    message: `Up to ${maxSteps} steps${maxNotes ? ` and ${maxNotes} notes` : ''} — roughly ${k}k tokens on your model. New notes go to a review folder; nothing changes in your vault until you approve it.`,
    confirmLabel: 'Start',
  })
}
