// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Agent and tool actions shared by the Agents panel menu and the agent editor.

import { exportAgentFile } from '../../core/ai/agent/agentDefinition'
import { deleteUserAgent } from '../../core/ai/agent/agentStore'
import type { AgentDefinition } from '../../core/ai/agent/agents'
import { deleteUserTool, exportUserTool, type UserTool } from '../../core/ai/agent/userTools'
import { saveTextFile } from '../../core/saveCsv'
import { showConfirmDialog } from '../../lib/dialog'
import { toast } from '../../lib/toast'

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'agent'

export async function exportAgent(def: AgentDefinition): Promise<void> {
  try {
    await saveTextFile(`${slug(def.name)}.agent.json`, exportAgentFile(def), {
      title: 'Export agent', filterName: 'Agent', extensions: ['json'],
    })
  } catch {
    toast.error("Couldn't export the agent.")
  }
}

/** Asks first; resolves true only when the agent was deleted. */
export async function deleteAgent(def: AgentDefinition): Promise<boolean> {
  const ok = await showConfirmDialog({
    title: 'Delete agent',
    message: `Delete ${def.name}? Chats that ran it keep their history.`,
    confirmLabel: 'Delete',
    danger: true,
  })
  if (!ok) return false
  try {
    await deleteUserAgent(def.id)
    return true
  } catch {
    toast.error("Couldn't delete the agent. Please try again.")
    return false
  }
}

export async function exportTool(tool: UserTool): Promise<void> {
  try {
    await saveTextFile(`${slug(tool.name)}.tool.json`, exportUserTool(tool), {
      title: 'Export tool', filterName: 'Tool', extensions: ['json'],
    })
  } catch {
    toast.error("Couldn't export the tool.")
  }
}

/** Asks first, naming the agents that use it. */
export async function deleteTool(tool: UserTool, usedBy: string[]): Promise<void> {
  const ok = await showConfirmDialog({
    title: 'Delete tool',
    message: `Delete ${tool.name}?${usedBy.length ? ` Used by: ${usedBy.join(', ')}.` : ''}`,
    confirmLabel: 'Delete',
    danger: true,
  })
  if (!ok) return
  try {
    await deleteUserTool(tool.id)
  } catch {
    toast.error("Couldn't delete the tool. Please try again.")
  }
}
