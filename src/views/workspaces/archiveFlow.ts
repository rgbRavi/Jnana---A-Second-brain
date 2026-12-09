// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { archiveWorkspace, unarchiveWorkspace } from '../../core/workspaces'
import { closeWorkspace } from '../../hooks/useActiveWorkspace'
import { getWorkspaceScope, setWorkspaceScope } from '../../hooks/useWorkspaceScope'
import { toast } from '../../lib/toast'
import type { Workspace } from '../../types'

/** Restore an archived workspace; a failed write toasts. */
export function restoreWorkspace(ws: Workspace): void {
  unarchiveWorkspace(ws).catch(() => toast.error(`Couldn't restore "${ws.name}".`))
}

/** Archive (reversible, so no confirm): leave the sidebar and the scope, then offer Undo.
 *  Returns false when the write failed, so callers don't navigate away. */
export async function archiveWithUndo(ws: Workspace): Promise<boolean> {
  try {
    await archiveWorkspace(ws)
  } catch {
    toast.error(`Couldn't archive "${ws.name}".`)
    return false
  }
  closeWorkspace(ws.id)
  if (getWorkspaceScope() === ws.id) setWorkspaceScope(null)
  toast.success(`Archived "${ws.name}"`, 6000, { label: 'Undo', onClick: () => restoreWorkspace(ws) })
  return true
}
