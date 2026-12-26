// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Who holds unsaved edits on which note (a Desk pane or an embed editor), so two
// editors never write the same note at once. Module value + useSyncExternalStore.

import { useSyncExternalStore } from 'react'

export type HoldKind = 'pane' | 'embed' | 'fill'

// noteId -> (ownerId -> kind). Replaced immutably so snapshots are stable.
let holds = new Map<string, Map<string, HoldKind>>()
let activeEmbed: string | null = null
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function setEditHold(noteId: string, ownerId: string, kind: HoldKind, held: boolean): void {
  const cur = holds.get(noteId)
  if (held === (cur?.get(ownerId) === kind)) return
  const owners = new Map(cur)
  if (held) owners.set(ownerId, kind)
  else owners.delete(ownerId)
  holds = new Map(holds)
  if (owners.size) holds.set(noteId, owners)
  else holds.delete(noteId)
  emit()
}

/** Kind of hold on a note by anyone other than `exceptOwner` (embed wins). */
export function heldBy(noteId: string, exceptOwner: string): HoldKind | null {
  let found: HoldKind | null = null
  holds.get(noteId)?.forEach((kind, owner) => {
    if (owner === exceptOwner) return
    if (kind === 'embed' || !found) found = kind
  })
  return found
}

export function useHeldBy(noteId: string, exceptOwner: string): HoldKind | null {
  return useSyncExternalStore(subscribe, () => heldBy(noteId, exceptOwner), () => null)
}

/** One embed editor app-wide: claiming makes every other embed go read-only. */
export function claimActiveEmbed(ownerId: string): void {
  if (activeEmbed === ownerId) return
  activeEmbed = ownerId
  emit()
}

export function useActiveEmbed(): string | null {
  return useSyncExternalStore(subscribe, () => activeEmbed, () => null)
}
