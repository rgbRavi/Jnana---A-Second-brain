// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// What the templates modal shows. A module store, so the palette, the Desk and
// an editor widget can open it without React context.

import type { NoteTemplate } from '../../core/templates/template'

export type InsertInto = (body: string, caret: number | null) => void
export type TemplateView =
  | { view: 'pick'; insert?: InsertInto }
  | { view: 'form'; template: NoteTemplate; insert?: InsertInto; period?: { key: string; now: Date } }
  | { view: 'edit'; template?: NoteTemplate }

let state: (TemplateView & { key: number }) | null = null
let opener: HTMLElement | null = null
/** Kept so the editor can return to a picker that was opened by `/template`. */
let pickInsert: InsertInto | undefined
let nextKey = 1
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function subscribeTemplateView(l: () => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}
/** Stable between mutations, as useSyncExternalStore requires. */
export const getTemplateView = () => state

export function openTemplates(v: TemplateView): void {
  // Switching views keeps the element that opened the modal.
  if (!state) {
    opener = document.activeElement as HTMLElement | null
    pickInsert = undefined
  }
  if (v.view !== 'edit') pickInsert = v.insert
  state = { ...v, key: nextKey++ }
  emit()
}

export function backToPicker(): void {
  openTemplates({ view: 'pick', insert: pickInsert })
}

export function closeTemplates(): void {
  state = null
  emit()
}

export function restoreTemplateFocus(): void {
  if (opener?.isConnected) opener.focus()
  opener = null
}
