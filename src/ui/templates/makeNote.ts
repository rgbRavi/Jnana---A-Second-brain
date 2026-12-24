// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Makes a note from a template: the note first, then its files, answers and
// workspace. Only a failed note rejects; a retry must not make a second one.

import { registerMediaRef } from '../../core/media'
import { classifyFile } from '../../core/media/classify'
import { setNoteFields } from '../../core/templates/noteFields'
import { renderTemplate } from '../../core/templates/render'
import type { Answers, NoteTemplate } from '../../core/templates/template'
import { addWorkspaceNote } from '../../core/workspaces'
import { getWorkspaceScope } from '../../hooks/useWorkspaceScope'
import { log } from '../../lib/logger'
import { toast } from '../../lib/toast'
import type { Note } from '../../types'
import { setNoteMode } from '../../views/notes/working/noteModes'
import { viewStateByNote } from '../../views/notes/working/noteViewState'
import { openNoteInWorking } from '../../views/notes/working/useWorkingLayout'

export interface MakeDeps {
  create: (title: string, content: string, id?: string) => Promise<Note>
  /** Re-saves so the automatic tags see the attached files. */
  update?: (id: string, title: string, content: string) => Promise<unknown>
  now?: Date
}

export async function makeNoteFromTemplate(t: NoteTemplate, answers: Answers, deps: MakeDeps): Promise<Note> {
  const { title, body, caret } = renderTemplate(t, answers, deps.now ?? new Date())
  const note = await deps.create(title, body)

  const problems = new Set<string>()
  const attempt = async (problem: string, work: () => Promise<unknown>) => {
    try {
      await work()
    } catch (e) {
      log.warn('A step after making a note from a template failed', { noteId: note.id, problem, error: String(e) })
      problems.add(problem)
    }
  }

  const files = t.fields.flatMap((f) => {
    const v = answers[f.key]
    return f.type === 'file' && v && typeof v === 'object' && 'file' in v ? [v] : []
  })
  for (const f of files) {
    await attempt("a file wasn't tagged", () => registerMediaRef(note.id, classifyFile(f.name) ?? 'document', f.file))
  }
  if (files.length && deps.update) await attempt("a file wasn't tagged", () => deps.update!(note.id, note.title, body))
  if (t.fields.length) {
    await attempt("its answers weren't saved", () => setNoteFields({ noteId: note.id, templateId: t.id, answers }))
  }
  const workspace = getWorkspaceScope()
  if (workspace) await attempt("it wasn't added to the workspace", () => addWorkspaceNote(workspace, note.id))
  if (problems.size) toast.error(`The note was made, but ${[...problems].join(' and ')}.`)

  if (caret !== null) viewStateByNote.set(note.id, { anchor: caret, head: caret, scrollTop: 0 })
  setNoteMode(note.id, 'edit')
  openNoteInWorking(note.id, note.vaultId ?? undefined)
  return note
}
