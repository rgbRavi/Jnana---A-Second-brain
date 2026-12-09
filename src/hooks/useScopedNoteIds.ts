// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useEffect, useState } from 'react'
import { eventBus } from '../lib/eventBus'
import { scopedLog } from '../lib/logger'
import { listWorkspaceNotes } from '../core/workspaces'
import { useWorkspaceScope } from './useWorkspaceScope'

const wlog = scopedLog('workspaces')
const NONE: ReadonlySet<string> = new Set()

/**
 * Resolves the app-wide workspace scope to a concrete note-id set. `noteIds` is
 * `null` ONLY when unscoped (All notes); while a scope's membership is still
 * loading it is an empty set with `loading: true`, so views never flash every
 * note. A load failure fails closed (empty set). Refreshes on membership /
 * deletion changes.
 */
export function useScopedNoteIds(): { workspaceId: string | null; noteIds: Set<string> | null; loading: boolean } {
  const workspaceId = useWorkspaceScope()
  const [loaded, setLoaded] = useState<{ id: string; ids: Set<string> } | null>(null)

  useEffect(() => {
    if (!workspaceId) { setLoaded(null); return }
    let active = true
    let seq = 0 // only the latest request may apply
    const load = () => {
      const mine = ++seq
      return listWorkspaceNotes(workspaceId)
        .then((rows) => { if (active && mine === seq) setLoaded({ id: workspaceId, ids: new Set(rows.map((r) => r.noteId)) }) })
        .catch((error) => {
          wlog.warn('workspace membership load failed', error)
          if (active && mine === seq) setLoaded({ id: workspaceId, ids: new Set() })
        })
    }
    load()
    eventBus.on('workspace:changed', load)
    eventBus.on('note:deleted', load)
    return () => {
      active = false
      eventBus.off('workspace:changed', load)
      eventBus.off('note:deleted', load)
    }
  }, [workspaceId])

  if (!workspaceId) return { workspaceId, noteIds: null, loading: false }
  const ready = loaded?.id === workspaceId
  return { workspaceId, noteIds: ready ? loaded.ids : (NONE as Set<string>), loading: !ready }
}
