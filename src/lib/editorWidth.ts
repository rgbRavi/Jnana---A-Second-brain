// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// src/lib/editorWidth.ts
//
// "Full width" preference for the note text column. Off by default (the column
// is capped at ~75ch and centred). Module store + useSyncExternalStore, backed by
// localStorage — same pattern as hooks/useComposerOptions.ts.

import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'jnana.editor.fullWidth.v1'

function load(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

let fullWidth = load()
const listeners = new Set<() => void>()

export function setFullWidth(on: boolean): void {
  fullWidth = on
  try {
    localStorage.setItem(STORAGE_KEY, on ? '1' : '0')
  } catch {
    /* storage unavailable: keep the in-memory value */
  }
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const getSnapshot = () => fullWidth

export function useFullWidth(): [boolean, (on: boolean) => void] {
  const value = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return [value, setFullWidth]
}
