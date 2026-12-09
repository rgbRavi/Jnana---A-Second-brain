// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The notes list + update, published by NotesProvider so components rendered in
// separate React roots (CodeMirror widgets) can read them without context.
// Same shape as activeNote.ts: a module value + useSyncExternalStore.

import { useSyncExternalStore } from 'react'
import type { Note } from '../types'

export interface NotesApi {
  notes: Note[]
  update: (id: string, title: string, content: string) => Promise<Note | undefined>
}

let current: NotesApi | null = null
const listeners = new Set<() => void>()

export function publishNotesApi(api: NotesApi): void {
  current = api
  listeners.forEach((l) => l())
}

export function getNotesApi(): NotesApi | null {
  return current
}

export function useNotesApi(): NotesApi | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    getNotesApi,
    getNotesApi,
  )
}
