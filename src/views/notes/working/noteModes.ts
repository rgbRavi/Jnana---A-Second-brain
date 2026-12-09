// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

export type NoteMode = 'edit' | 'read'
/** Read/Edit per note, so a tab switch (which unmounts the pane) doesn't reset it.
 *  Persisted (oldest entries pruned past the cap) so it survives a restart. */
const MODES_KEY = 'jnana.working.modes.v1'
const MODES_CAP = 200
const modeByNote = new Map<string, NoteMode>(loadModes())

function loadModes(): [string, NoteMode][] {
  try {
    const parsed = JSON.parse(localStorage.getItem(MODES_KEY) ?? '[]') as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (e): e is [string, NoteMode] => Array.isArray(e) && typeof e[0] === 'string' && (e[1] === 'edit' || e[1] === 'read'),
    )
  } catch {
    return []
  }
}

export function setNoteMode(id: string, m: NoteMode) {
  modeByNote.delete(id)
  modeByNote.set(id, m)
  for (const k of modeByNote.keys()) {
    if (modeByNote.size <= MODES_CAP) break
    modeByNote.delete(k)
  }
  try {
    localStorage.setItem(MODES_KEY, JSON.stringify([...modeByNote]))
  } catch {
    /* storage unavailable: keep the in-memory value */
  }
}

/** The mode a Desk pane opens this note in. Set it before opening a note to choose. */
export function noteMode(id: string): NoteMode {
  return modeByNote.get(id) ?? 'edit'
}
