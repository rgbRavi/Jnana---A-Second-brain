// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// App-wide workspace scope: a workspace id, or null = "All notes". Persisted
// module store (localStorage + useSyncExternalStore), mirroring useActiveWorkspace.
// Deliberately no migration from the legacy 'jnana.ai.scope' key.

import { useSyncExternalStore } from 'react'
import type { Workspace } from '../types'
import { eventBus } from '../lib/eventBus'

const STORAGE_KEY = 'jnana.workspace.scope.v1'

function load(): string | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === 'string' ? parsed : null
  } catch {
    return null
  }
}

let state: string | null = load()
const listeners = new Set<() => void>()

export function getWorkspaceScope(): string | null {
  return state
}

export function setWorkspaceScope(id: string | null): void {
  if (id === state) return
  state = id
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(id))
  } catch {
    /* storage unavailable */
  }
  listeners.forEach((l) => l())
  // `workspace:changed` means a workspace was edited; this is the switch (a motion moment).
  eventBus.emit('workspace:scoped', { id })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useWorkspaceScope(): string | null {
  return useSyncExternalStore(subscribe, getWorkspaceScope, getWorkspaceScope)
}

/** The scope if its workspace exists in the active vault, else null (All notes). */
export function resolveScope(
  scopeId: string | null,
  workspaces: Pick<Workspace, 'id' | 'vaultId'>[],
  activeVaultId: string,
): string | null {
  return scopeId && workspaces.some((w) => w.id === scopeId && w.vaultId === activeVaultId)
    ? scopeId
    : null
}
