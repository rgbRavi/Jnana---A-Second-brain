// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The "change list" output: small edits to existing notes, staged for the user to approve one by one.

import { createStagedItem, LeftForReview } from '../../agentRuns'
import { getAllNotes, saveNote } from '../../notes'
import { inferTags, isAutoTag } from '../../tags'
import { heldBy } from '../../../lib/noteEditHolds'
import { noteDisplayTitle } from '../../../lib/noteTypes'
import type { Note } from '../../../types'
import { applyEdit, countOf, fitChange, NEAR, type NoteChange, type TextEdit } from './changeText'
import { limitValue, takeBudget } from './limits'
import { registerOutput } from './outputRegistry'
import type { ToolEnv, ToolPart } from './toolRegistry'
import { FatalToolError, type AgentTool, type ToolContext } from './tools'

export const CHANGE_KIND = 'jnana.change'
export const OUTDATED = 'The note changed since, so this change no longer fits.'
export const EDITING = 'Finish editing this note first.'
export const NOTE_GONE = 'The note was deleted.'

export interface ChangePayload extends NoteChange { runId: string }

/** Why the texts of a change are refused; null = within the rules. */
function problem({ find, replace, reason }: Record<string, unknown>): string | null {
  if (typeof find !== 'string') return 'the text to replace must be text.'
  if (typeof replace !== 'string' || !replace) return 'the new text is empty. To remove something, include the text around it in both.'
  if (replace === find) return 'the new text is the same as the old.'
  if (typeof reason !== 'string' || !reason.trim()) return 'give a reason for the change.'
  if (find.length > 2000) return 'the text to replace is over 2,000 characters. Use a shorter piece.'
  if (replace.length > 4000) return 'the new text is over 4,000 characters. Propose a smaller change.'
  if (reason.length > 500) return 'the reason is over 500 characters.'
  return null
}

export function readChange(payload: unknown): ChangePayload | null {
  const r = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>
  const { noteId, find, replace, reason, runId } = r
  if (typeof noteId !== 'string' || !noteId || typeof runId !== 'string' || problem(r)) return null
  const n = r.near as Record<string, unknown> | undefined
  const side = (s: unknown) => typeof s === 'string' && s.length <= NEAR
  const near = n && side(n.before) && side(n.after) ? { before: n.before, after: n.after } : undefined
  return { noteId, find, replace, reason, runId, ...(near && { near }) } as ChangePayload
}

/** Trashed and staged notes aren't in getAllNotes, so they count as gone. */
const liveNote = async (id: string) => (await getAllNotes()).find((n) => n.id === id)

let writing: Promise<unknown> = Promise.resolve()

/** Gives a live note the text `work` returns (null = nothing to write); the result says why it couldn't.
 *  Working out tags takes a while, so the note may be typed in or saved meanwhile: it is checked again
 *  just before the save. One rewrite at a time, so two can't start from the same text.
 *  `owner`'s own hold doesn't count. */
export function rewriteNote(noteId: string, work: (note: Note) => string | null, owner = ''): Promise<'gone' | 'held' | 'changed' | null> {
  const rewrite = async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const note = await liveNote(noteId)
      if (!note) return 'gone'
      if (heldBy(noteId, owner)) return 'held'
      const content = work(note)
      if (content === null) return null
      const auto = await inferTags({ ...note, content })
      const now = await liveNote(noteId)
      if (!now) return 'gone'
      if (heldBy(noteId, owner)) return 'held'
      if (now.content !== note.content || now.kind !== note.kind) continue
      await saveNote({ ...now, content, tags: [...auto, ...now.tags.filter((t) => !isAutoTag(t))], updatedAt: Date.now() })
      return null
    }
    return 'changed'
  }
  const done = writing.then(rewrite)
  writing = done.catch(() => {})
  return done
}

async function approveChange(value: unknown): Promise<void> {
  const c = value as ChangePayload
  let applied = null as { title: string; edit: TextEdit } | null
  const failed = await rewriteNote(c.noteId, (note) => {
    applied = null
    const fit = note.kind ? null : fitChange(note.content, c)
    if (fit?.state === 'already') return null
    if (fit?.state !== 'fits') throw new LeftForReview(OUTDATED)
    applied = { title: noteDisplayTitle(note), edit: fit.edit }
    return applyEdit(note.content, fit.edit)
  })
  if (failed) throw new LeftForReview(failed === 'gone' ? NOTE_GONE : failed === 'held' ? EDITING : OUTDATED, failed === 'held')
  if (!applied) return
  const { recordChange } = await import('./runManager') // it imports this file through the registry
  recordChange(c.runId, { id: crypto.randomUUID(), noteId: c.noteId, ...applied })
}

function makeChangeTool(env: ToolEnv): AgentTool | null {
  const staged = env.staged
  if (env.mode !== 'agent' || !staged) return null
  // Where the changes proposed in this run land, so two can't edit the same text.
  const taken: { noteId: string; at: number; end: number }[] = []
  const run = async (a: Record<string, unknown>, ctx: ToolContext): Promise<string> => {
    const wanted = String(a.note ?? '').trim()
    const lower = wanted.toLowerCase()
    const byId = ctx.notes.find((n) => n.id === wanted)
    const matches = byId ? [byId] : ctx.notes.filter((n) => wanted && (n.title ?? '').trim().toLowerCase() === lower)
    if (matches.length > 1) return `Two notes are called "${matches[0].title.trim()}". Use the note's id.`
    const note = matches[0]
    if (!note) return `Note not found: ${wanted}.`
    const title = noteDisplayTitle(note)
    if (note.kind) return `"${title}" isn't a text note, so it can't be changed this way.`

    // Never guess an addition from a missing `find`: a model that forgot it meant to replace something.
    if (!a.find && a.addToEnd !== true) return "Not proposed: find is missing. Put the exact text to replace in find. Only to add new text at the end of the note, set addToEnd to true."
    if (a.find && a.addToEnd === true) return 'Not proposed: use find to replace text, or addToEnd to add text, not both.'
    const raw = { find: a.find ?? '', replace: a.replace, reason: typeof a.reason === 'string' ? a.reason.trim() : '' }
    const why = problem(raw)
    if (why) return `Not proposed: ${why}`
    const { find, replace, reason } = raw as NoteChange
    const fit = fitChange(note.content, { find, replace })
    if (fit.state === 'already') return 'Not proposed: the note already says that.'
    if (fit.state === 'outdated') {
      return countOf(note.content, find)
        ? 'Not proposed: that text is in the note more than once. Include more of the text around it.'
        : "Not proposed: that text isn't in the note. Read the note again and copy it exactly."
    }
    // Additions at the end replace nothing, so they never overlap.
    const at = fit.edit.at
    const end = at + find.length
    if (find && taken.some((t) => t.noteId === note.id && at < t.end && t.at < end)) {
      return 'Not proposed: you already proposed a change to that text.'
    }
    if (!takeBudget(env, 'maxChanges')) {
      return `Limit reached (${limitValue(env.limits, 'maxChanges')}). Stop proposing changes and give your final answer.`
    }
    try {
      const payload: ChangePayload = { noteId: note.id, find, replace, reason, near: fit.edit.near, runId: env.runId ?? '' }
      await createStagedItem(await staged.folder(), CHANGE_KIND, title, payload)
    } catch (e) {
      env.used!.set('maxChanges', env.used!.get('maxChanges')! - 1)
      const msg = e instanceof Error ? e.message : String(e)
      if (msg.includes('no longer exists')) throw new FatalToolError(msg)
      return `Not proposed: ${msg}`
    }
    if (find) taken.push({ noteId: note.id, at, end })
    env.onOutput?.()
    return `Proposed a change to "${title}" for review.`
  }
  const text = (description: string) => ({ type: 'string', description })
  return {
    def: {
      name: 'propose_edit',
      description: 'Propose a small edit to a note that already exists: the text in find is replaced by the text in replace. Nothing changes until the user approves it.',
      parameters: {
        type: 'object',
        properties: {
          note: text("the note's id, or its exact title"),
          find: text('the text to replace, copied exactly from the note; it must be there only once. Needed for every correction.'),
          replace: text('the new text that takes its place; never empty. It must read correctly within the sentence.'),
          reason: text('why, in a sentence or two'),
          addToEnd: { type: 'boolean', description: 'true only to add new text at the end of the note instead of replacing any; then leave out find' },
        },
        required: ['note', 'replace', 'reason'],
      },
    },
    run,
  }
}

export const CHANGE_TOOL: ToolPart = {
  id: 'jnana.propose_edit',
  name: 'propose_edit',
  label: 'Propose a change',
  summary: 'Propose an edit to a note you already have',
  source: 'Jnana',
  writes: true,
  limits: ['maxChanges'],
  make: makeChangeTool,
}

const checked = (p: unknown) => {
  const c = readChange(p)
  return c ? { ok: true as const, value: c } : { ok: false as const, error: 'This change is incomplete.' }
}

registerOutput({
  id: CHANGE_KIND, label: 'Changes to your notes', summary: 'Propose edits to notes you already have, for you to approve',
  icon: 'PenLine', tool: 'propose_edit', storage: 'item',
  validate: checked,
  approve: approveChange,
  preview: (value) => {
    const c = value as ChangePayload
    return { type: 'fields', rows: [{ label: 'Before', value: c.find }, { label: 'After', value: c.replace }, { label: 'Why', value: c.reason }] }
  },
})
