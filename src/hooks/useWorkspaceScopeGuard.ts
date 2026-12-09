// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Drops the app-wide workspace scope when its workspace is deleted or lives in
// another vault. A just-created workspace becomes the scope before this hook's
// own list has refetched, so "absent from the snapshot" alone is not enough:
// we only clear on (a) wrong vault or archived, (b) seen earlier then gone, or (c) absent
// from the first loaded snapshot (stale id persisted from a previous run).

import { useLayoutEffect, useRef } from 'react'
import { isArchived } from '../core/workspaces'
import { useWorkspaces } from './useWorkspaces'
import { useActiveVaultId } from './useVaults'
import { useWorkspaceScope, setWorkspaceScope } from './useWorkspaceScope'

export function useWorkspaceScopeGuard(): void {
  const { allWorkspaces, loading, error } = useWorkspaces()
  const activeVaultId = useActiveVaultId()
  const scope = useWorkspaceScope()
  const seen = useRef<Set<string>>(new Set())
  const firstLoad = useRef(true)

  useLayoutEffect(() => {
    if (loading) return
    // A failed load says nothing about which workspaces exist: keep the scope and
    // leave `firstLoad` for the first *successful* snapshot. The one safe rule on the
    // last good list is wrong-vault (`vault_id` never changes after create).
    if (error) {
      const known = scope ? allWorkspaces.find((w) => w.id === scope) : undefined
      if (known && (known.vaultId !== activeVaultId || isArchived(known))) setWorkspaceScope(null)
      return
    }
    const isFirst = firstLoad.current
    firstLoad.current = false
    if (scope) {
      const ws = allWorkspaces.find((w) => w.id === scope)
      const gone = !ws && (isFirst || seen.current.has(scope))
      if (gone || (ws && (ws.vaultId !== activeVaultId || isArchived(ws)))) setWorkspaceScope(null)
    }
    for (const w of allWorkspaces) seen.current.add(w.id)
  }, [allWorkspaces, loading, error, activeVaultId, scope])
}
