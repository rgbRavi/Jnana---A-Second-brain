// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// One live copy of every `note_fields` row, shared by every caller. The rows
// include trashed and staged notes: join them with the live notes before showing.

import { useSyncExternalStore } from 'react'
import { listNoteFields, type NoteFields } from '../core/templates/noteFields'
import { eventBus } from '../lib/eventBus'
import { log } from '../lib/logger'

interface State { rows: NoteFields[]; loading: boolean; failed: boolean }

const EMPTY: State = { rows: [], loading: true, failed: false }
const RELOAD_MS = 200

let state = EMPTY
let timer: ReturnType<typeof setTimeout> | undefined
/** Only the newest load may land, and none after the last subscriber left. */
let latest = 0
const listeners = new Set<() => void>()

function publish(next: State) {
  state = next
  listeners.forEach((l) => l())
}

async function load() {
  const mine = ++latest
  try {
    const rows = await listNoteFields()
    if (mine === latest) publish({ rows, loading: false, failed: false })
  } catch (e) {
    log.warn("Couldn't read the saved answers", { error: String(e) })
    if (mine === latest) publish({ rows: state.rows, loading: false, failed: true })
  }
}

function reload() {
  if (!listeners.size) return
  timer ??= setTimeout(() => {
    timer = undefined
    void load()
  }, RELOAD_MS)
}

const afterRewrite = ({ done }: { done: Promise<boolean> }) => void done.then(reload)

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) {
    eventBus.on('note:fields-changed', reload)
    eventBus.on('review:changed', reload)
    eventBus.on('note:fields-rewriting', afterRewrite)
    void load()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    eventBus.off('note:fields-changed', reload)
    eventBus.off('review:changed', reload)
    eventBus.off('note:fields-rewriting', afterRewrite)
    clearTimeout(timer)
    timer = undefined
    latest++
    state = EMPTY
  }
}

const getSnapshot = () => state

const idle = () => () => {}

/** `enabled: false` neither loads nor keeps the copy alive. */
export function useNoteFieldRows(enabled = true): State {
  return useSyncExternalStore(enabled ? subscribe : idle, getSnapshot)
}
