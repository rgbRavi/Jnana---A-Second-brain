// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Persists the floating composer's in-progress draft to localStorage so a crash,
// reload or window close doesn't lose it (useViewState is in-memory only).
// Keyed by the vault active at read/write time (non-reactive).

import { getActiveVaultId } from './activeVault'

export interface ComposerDraft {
  title: string
  content: string
  tags: string[]
  favourite: boolean
}

const PREFIX = 'jnana.composer.draft.'
const key = () => PREFIX + getActiveVaultId()

export const EMPTY_DRAFT: ComposerDraft = { title: '', content: '', tags: [], favourite: false }

export function loadComposerDraft(): ComposerDraft {
  try {
    const raw = localStorage.getItem(key())
    if (!raw) return EMPTY_DRAFT
    const d = JSON.parse(raw) as Partial<ComposerDraft>
    return {
      title: typeof d.title === 'string' ? d.title : '',
      content: typeof d.content === 'string' ? d.content : '',
      tags: Array.isArray(d.tags) ? d.tags.filter((t) => typeof t === 'string') : [],
      favourite: d.favourite === true,
    }
  } catch {
    return EMPTY_DRAFT
  }
}

let timer: ReturnType<typeof setTimeout> | undefined
// The key is captured when the draft is queued, so a vault switch before the
// debounce fires can't write the old vault's draft into the new one.
let pending: { key: string; draft: ComposerDraft } | undefined

function write(k: string, d: ComposerDraft) {
  try {
    if (!d.title && !d.content && d.tags.length === 0 && !d.favourite) localStorage.removeItem(k)
    else localStorage.setItem(k, JSON.stringify(d))
  } catch {
    /* storage unavailable — draft stays in memory only */
  }
}

/** Debounced (~300 ms) write. */
export function saveComposerDraft(d: ComposerDraft): void {
  pending = { key: key(), draft: d }
  clearTimeout(timer)
  timer = setTimeout(flushComposerDraft, 300)
}

/** Write any pending draft now (window close). */
export function flushComposerDraft(): void {
  clearTimeout(timer)
  timer = undefined
  if (pending) write(pending.key, pending.draft)
  pending = undefined
}

/** Drop the stored draft and cancel any queued write. */
export function clearComposerDraft(): void {
  clearTimeout(timer)
  timer = undefined
  pending = undefined
  try {
    localStorage.removeItem(key())
  } catch {
    /* storage unavailable */
  }
}
