// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The "change list" output: small edits to existing notes, staged for the user to approve one by one.

import { createStagedItem } from '../../agentRuns'
import { noteDisplayTitle } from '../../../lib/noteTypes'
import { countOf, fitChange, type NoteChange } from './changeText'
import { limitValue, takeBudget } from './limits'
import { registerOutput } from './outputRegistry'
import type { ToolEnv, ToolPart } from './toolRegistry'
import { FatalToolError, type AgentTool, type ToolContext } from './tools'

export const CHANGE_KIND = 'jnana.change'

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
  return { noteId, find, replace, reason, runId } as ChangePayload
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
      const payload: ChangePayload = { noteId: note.id, find, replace, reason, runId: env.runId ?? '' }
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
      description: 'Propose a small edit to a note that already exists. Nothing changes until the user approves it.',
      parameters: {
        type: 'object',
        properties: {
          note: text("the note's id, or its exact title"),
          find: text('the text to replace, copied exactly from the note; it must be there only once. Leave out to add at the end of the note.'),
          replace: text('the new text; never empty'),
          reason: text('why, in a sentence or two'),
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
  preview: (value) => {
    const c = value as ChangePayload
    return { type: 'fields', rows: [{ label: 'Before', value: c.find }, { label: 'After', value: c.replace }, { label: 'Why', value: c.reason }] }
  },
})
