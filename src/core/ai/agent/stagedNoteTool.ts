// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// create_note for named agents: writes into the run's review folder instead of a chat proposal.

import type { Note } from '../../../types'
import { createStagedNote } from '../../agentRuns'
import { noteFromArgs, templateParams } from '../../templates/agentTemplate'
import { resolvePlaceholders } from '../../templates/placeholders'
import type { Answers, NoteTemplate } from '../../templates/template'
import { FatalToolError, type AgentTool } from './tools'

export type StagedNoteTarget = {
  /** The run's review folder, created on first use. */
  folder: () => Promise<string>
  maxNotes: number
  written: () => number
  onCreated: (n: Note) => void
  /** Notes are written through `at`; `get` returns something else once it has been changed. */
  template?: { get: () => NoteTemplate | undefined; at: NoteTemplate }
}

const CHANGED = 'The template was changed while this agent was running. Run it again.'

const asTags = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean) : typeof v === 'string' && v.trim() ? v.split(/[,\n]/).map((s) => s.trim()).filter(Boolean) : []

export function makeStagedNoteTool(target: StagedNoteTarget): AgentTool {
  const template = target.template
  // The model was shown this template's parameters, so nothing is stored once it has moved on.
  const checkTemplate = () => {
    if (template && template.get() !== template.at) throw new FatalToolError(CHANGED)
  }
  // Notes of this run aren't live yet, so a note field can't find them in ctx.notes.
  // shortcut: a resumed run forgets the ones made before it stopped; read the review folder if that bites.
  const made: { id: string; title: string }[] = []
  const params = template && templateParams(template.at)
  const description = 'Write a new note into the review folder for the user to review.'
  return {
    def: {
      name: 'create_note',
      description: template ? `${description}\nNotes follow the template "${template.at.name}". Its outline:\n${template.at.body.slice(0, 2000)}` : description,
      parameters: params
        ? { type: 'object', properties: params.properties, required: params.required }
        : {
            type: 'object',
            properties: { title: { type: 'string' }, content: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } },
            required: ['title', 'content'],
          },
    },
    run: async (args, ctx) => {
      if (target.written() >= target.maxNotes) {
        return `Note limit reached (${target.maxNotes}). Stop creating notes and give your final answer.`
      }
      let title = String(args.title ?? '').trim()
      let content = String(args.content ?? '')
      let answers: Answers | undefined
      if (template) {
        checkTemplate()
        const findNote = (wanted: string) => {
          const lower = wanted.toLowerCase()
          const all = [...ctx.notes, ...made]
          return all.find((n) => n.id === wanted) ?? all.find((n) => (n.title ?? '').trim().toLowerCase() === lower)
        }
        const now = new Date()
        // A placeholder that fails stays as written, for the user to see in review.
        const { values } = await resolvePlaceholders(template.at, now)
        const built = noteFromArgs(template.at, args, findNote, now, values)
        if (!built.ok) return `Not created: ${built.error}`
        title = built.title
        content = built.content
        answers = built.answers
      }
      title ||= 'Untitled'
      try {
        const folder = await target.folder()
        checkTemplate()
        const note = template
          ? await createStagedNote(folder, title, content, asTags(args.tags), undefined, { templateId: template.at.id, answers: answers! })
          : await createStagedNote(folder, title, content, asTags(args.tags))
        made.push({ id: note?.id, title })
        target.onCreated(note)
        return `Created "${title}" for review (${target.written()} of ${target.maxNotes}).`
      } catch (e) {
        if (e instanceof FatalToolError) throw e
        const msg = e instanceof Error ? e.message : String(e)
        if (msg.includes('no longer exists')) throw new FatalToolError(msg)
        return `Not created: ${msg}`
      }
    },
  }
}
