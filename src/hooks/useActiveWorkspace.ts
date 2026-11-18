// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Open-workspace preferences: which workspaces are open in the sidebar (the
// active scope itself lives in useWorkspaceScope). Persisted
// module store (localStorage + useSyncExternalStore), same pattern as
// useSidebarPrefs.

import { useSyncExternalStore } from 'react'

export interface ActiveWorkspaceState {
  /** Workspaces the user has opened this session/run — shown in the sidebar's
   *  collapsible "Open workspaces" section until explicitly closed (×). */
  openWorkspaceIds: string[]
}

const STORAGE_KEY = 'jnana.workspace.active'
const DEFAULTS: ActiveWorkspaceState = { openWorkspaceIds: [] }

function load(): ActiveWorkspaceState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULTS
    // Workspace pinning was removed: fold any formerly pinned workspaces into
    // the open list so they stay in the sidebar (closable like any other).
    // Stored objects may still carry the removed `activeWorkspaceId`; it is dropped.
    const { pinnedWorkspaceIds = [], activeWorkspaceId: _legacy, ...saved } = JSON.parse(raw) as Partial<ActiveWorkspaceState> & {
      pinnedWorkspaceIds?: string[]
      activeWorkspaceId?: string | null
    }
    const open = saved.openWorkspaceIds ?? []
    return {
      ...DEFAULTS,
      ...saved,
      openWorkspaceIds: [...open, ...pinnedWorkspaceIds.filter((id) => !open.includes(id))],
    }
  } catch {
    return DEFAULTS
  }
}

let state: ActiveWorkspaceState = load()
const listeners = new Set<() => void>()

function commit(next: ActiveWorkspaceState) {
  state = next
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    /* storage unavailable */
  }
  listeners.forEach((l) => l())
}

/** Add a workspace to the "open" list (no-op if already there). Called on visit. */
export function openWorkspace(id: string): void {
  if (!id || state.openWorkspaceIds.includes(id)) return
  commit({ ...state, openWorkspaceIds: [...state.openWorkspaceIds, id] })
}

/** Remove a workspace from the "open" list (the sidebar ×, or the in-view Close). */
export function closeWorkspace(id: string): void {
  if (!state.openWorkspaceIds.includes(id)) return
  commit({ ...state, openWorkspaceIds: state.openWorkspaceIds.filter((x) => x !== id) })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const getSnapshot = () => state

export function useActiveWorkspace(): ActiveWorkspaceState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
