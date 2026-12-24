// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { DEFAULT_WEB_LIMITS } from '../../core/ai/agent/webTools'
import { estimateRunTokens, type AgentDefinition } from '../../core/ai/agent/agents'
import { limitValue } from '../../core/ai/agent/limits'
import { alsoSends } from '../../core/ai/agent/contextRegistry'
import '../../core/ai/agent/builtinContext'
import { findTool, limitsFor } from '../../core/ai/agent/toolRegistry'
import { lastOpenNoteId } from '../../lib/activeNote'
import { getActiveVaultId, noteInVault } from '../../lib/activeVault'
import { showConfirmDialog } from '../../lib/dialog'
import { getNotesApi } from '../../lib/notesBridge'
import { noteDisplayTitle } from '../../lib/noteTypes'

/** Names the note itself, so a wrong one is seen before it is sent. */
function openNoteNames(context: string[] | undefined, vaultId: string): Record<string, string> {
  const id = lastOpenNoteId(vaultId)
  const note = getNotesApi()?.notes.find((n) => n.id === id && noteInVault(n, vaultId))
  const title = note ? `"${noteDisplayTitle(note)}"` : 'none yet'
  return {
    'jnana.openNote': `The note you last had open (${title})`,
    // On its own, "that note" would name nothing.
    ...(!context?.includes('jnana.openNote') && { 'jnana.openFolder': `Notes in that note's folder (the note you last had open: ${title})` }),
  }
}

/** The cost-and-safety confirmation before any named-agent run starts. `event`: the trigger whose text
 *  the run gets. `vaultId`: the run's, when it may not be the active one. */
export function confirmAgentLaunch(def: AgentDefinition, event?: string, vaultId = getActiveVaultId()): Promise<boolean> {
  const { maxSteps, maxNotes } = def.limits
  const parts = [`${maxSteps} steps`]
  if (maxNotes) parts.push(`${maxNotes} notes`)
  if (def.tools.includes('propose_edit')) parts.push(`${limitValue(def.limits, 'maxChanges')} changes`)
  if (def.tools.includes('web_search')) {
    parts.push(`${def.limits.maxSearches ?? DEFAULT_WEB_LIMITS.maxSearches} web searches`)
    parts.push(`${def.limits.maxReads ?? DEFAULT_WEB_LIMITS.maxReads} page reads`)
  }
  for (const l of limitsFor(def)) if (l.id.includes('.')) parts.push(l.format(limitValue(def.limits, l.id)))
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]
  const k = Math.round(estimateRunTokens(def) / 1000)
  // Plugin tools and tools made with a form can't be held to review, so don't promise it for them.
  const pluginTools = def.tools.some((t) => findTool(t)?.id.startsWith('jnana.') === false)
  const made = def.tools.includes('propose_edit') ? 'New notes and proposed changes' : 'New notes'
  const review = pluginTools
    ? `${made} go to a review folder, but some of its tools can change things without review.`
    : `${made} go to a review folder; nothing changes in your vault until you approve it.`
  const from = def.source?.startsWith('plugin:') ? ' This agent comes from a plugin.' : ''
  const sends = alsoSends(def.context, { event, names: openNoteNames(def.context, vaultId) })
  return showConfirmDialog({
    title: `Run ${def.name}?`,
    message: `Up to ${list} — roughly ${k}k tokens on your model.${sends && ` ${sends}`} ${review}${from}`,
    confirmLabel: 'Start',
  })
}
