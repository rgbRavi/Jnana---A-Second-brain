// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Makes a note from a template: the note first, then its files, answers and
// workspace. Only a failed note rejects; a retry must not make a second one.

import { loadAiConfig } from '../../core/ai/config'
import { registerMediaRef } from '../../core/media'
import { classifyFile } from '../../core/media/classify'
import { setNoteFields } from '../../core/templates/noteFields'
import { PERIOD_KEY } from '../../core/templates/periodic'
import { reportUnfilled, resolvePlaceholders } from '../../core/templates/placeholders'
import { renderTemplate } from '../../core/templates/render'
import type { Answers, NoteTemplate } from '../../core/templates/template'
import { addWorkspaceNote } from '../../core/workspaces'
import { getWorkspaceScope } from '../../hooks/useWorkspaceScope'
import { log } from '../../lib/logger'
import { plural } from '../../lib/plural'
import { toast } from '../../lib/toast'
import type { Note } from '../../types'
import { setNoteMode } from '../../views/notes/working/noteModes'
import { viewStateByNote } from '../../views/notes/working/noteViewState'
import { openNoteInWorking } from '../../views/notes/working/useWorkingLayout'
import { fillNote } from './fillNote'

export interface MakeDeps {
  create: (title: string, content: string, id?: string) => Promise<Note>
  /** Re-saves so the automatic tags see the attached files. */
  update?: (id: string, title: string, content: string) => Promise<unknown>
  now?: Date
  /** A periodic note's period, kept with its answers so it is found again. */
  period?: string
}

export async function makeNoteFromTemplate(t: NoteTemplate, answers: Answers, deps: MakeDeps): Promise<Note> {
  const now = deps.now ?? new Date()
  const { values, failed } = await resolvePlaceholders(t, now)
  const { title, body, caret, sections } = renderTemplate(t, answers, now, values)
  const note = await deps.create(title, body)
  reportUnfilled(failed)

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
  if (t.fields.length || deps.period) {
    const kept = deps.period ? { ...answers, [PERIOD_KEY]: deps.period } : answers
    await attempt("its answers weren't saved", () => setNoteFields({ noteId: note.id, templateId: t.id, answers: kept }))
  }
  const workspace = getWorkspaceScope()
  if (workspace) await attempt("it wasn't added to the workspace", () => addWorkspaceNote(workspace, note.id))
  if (problems.size) toast.error(`The note was made, but ${[...problems].join(' and ')}.`)

  if (caret !== null) viewStateByNote.set(note.id, { anchor: caret, head: caret, scrollTop: 0 })
  setNoteMode(note.id, 'edit')
  if (sections.length) {
    const config = await loadAiConfig().catch(() => null)
    // Not awaited: the fill holds the note before this returns, so no editor opens on the unfilled text.
    if (config?.enabled && config.chatModel) void fillNote(note, { template: t, answers, title: note.title, body, sections, caret }, config)
    else toast.info(`AI is off, so ${plural(sections.length, 'section')} ${sections.length === 1 ? "wasn't" : "weren't"} filled.`)
  }
  openNoteInWorking(note.id, note.vaultId ?? undefined)
  return note
}
