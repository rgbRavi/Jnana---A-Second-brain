// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useMemo, useSyncExternalStore } from 'react'
import { listWorkspaces, isArchived } from '../core/workspaces'
import { useActiveVaultId } from './useVaults'
import { eventBus } from '../lib/eventBus'
import { scopedLog } from '../lib/logger'
import { DEFAULT_VAULT_ID, type Workspace } from '../types'

// One shared workspace list for the whole app: every consumer reads the same
// module store, so N mounted components cost one `listWorkspaces()` per refresh.
interface State {
  all: Workspace[]
  loading: boolean
  error: boolean
}
const INITIAL: State = { all: [], loading: true, error: false }

let state: State = INITIAL
let seq = 0 // latest fetch wins; a reset bumps it so an in-flight load is dropped
let pending = false // a load is in flight (de-dupes the retry-on-subscribe)
const listeners = new Set<() => void>()

function set(next: State) {
  state = next
  listeners.forEach((l) => l())
}

async function load(): Promise<void> {
  const mine = ++seq
  pending = true
  try {
    const all = await listWorkspaces()
    if (mine === seq) set({ all, loading: false, error: false })
  } catch (e) {
    if (mine !== seq) return
    scopedLog('workspaces').error('Failed to load workspaces', e)
    // `all` keeps its last good value so a transient failure doesn't empty the UI.
    set({ ...state, loading: false, error: true })
  } finally {
    if (mine === seq) pending = false
  }
}

const onChanged = () => void load()

function subscribe(cb: () => void) {
  // First subscriber loads; a new subscriber after a failed load retries (once, even if many mount).
  if (listeners.size === 0) eventBus.on('workspace:changed', onChanged)
  if ((listeners.size === 0 || state.error) && !pending) void load()
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
    if (listeners.size === 0) {
      eventBus.off('workspace:changed', onChanged)
      seq++
      pending = false
      state = INITIAL // a later remount refetches from scratch
    }
  }
}

const getSnapshot = () => state

/** Loads the workspace list, scoped to the active vault (Obsidian-style — each
 *  vault has its own workspaces), refreshing on any `workspace:changed` event. */
export function useWorkspaces() {
  const { all, loading, error } = useSyncExternalStore(subscribe, getSnapshot)
  const activeVaultId = useActiveVaultId()

  const inVault = useMemo(
    () => all.filter((w) => (w.vaultId ?? DEFAULT_VAULT_ID) === activeVaultId),
    [all, activeVaultId],
  )
  const workspaces = useMemo(() => inVault.filter((w) => !isArchived(w)), [inVault])
  const archivedWorkspaces = useMemo(
    () => inVault.filter(isArchived).sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0)),
    [inVault],
  )

  // `allWorkspaces` (every vault) is for resolving cross-vault references —
  // the sidebar's pinned/open shortcuts and looking a workspace up by id when
  // opening it from another vault. `workspaces` (scoped, not archived) is for pick lists.
  return { workspaces, archivedWorkspaces, allWorkspaces: all, loading, error, refresh: load }
}
