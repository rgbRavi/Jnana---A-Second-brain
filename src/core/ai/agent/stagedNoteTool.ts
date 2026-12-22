// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// create_note for named agents: writes into the run's review folder instead of a chat proposal.

import type { Note } from '../../../types'
import { createStagedNote } from '../../agentRuns'
import { FatalToolError, type AgentTool } from './tools'

export type StagedNoteTarget = {
  /** The run's review folder, created on first use. */
  folder: () => Promise<string>
  maxNotes: number
  written: () => number
  onCreated: (n: Note) => void
}

const asTags = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean) : typeof v === 'string' && v.trim() ? v.split(/[,\n]/).map((s) => s.trim()).filter(Boolean) : []

export function makeStagedNoteTool(target: StagedNoteTarget): AgentTool {
  return {
    def: {
      name: 'create_note',
      description: 'Write a new note into the review folder for the user to review.',
      parameters: {
        type: 'object',
        properties: { title: { type: 'string' }, content: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } },
        required: ['title', 'content'],
      },
    },
    run: async (args) => {
      if (target.written() >= target.maxNotes) {
        return `Note limit reached (${target.maxNotes}). Stop creating notes and give your final answer.`
      }
      const title = String(args.title ?? '').trim() || 'Untitled'
      try {
        const note = await createStagedNote(await target.folder(), title, String(args.content ?? ''), asTags(args.tags))
        target.onCreated(note)
        return `Created "${title}" for review (${target.written()} of ${target.maxNotes}).`
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        if (msg.includes('no longer exists')) throw new FatalToolError(msg)
        return `Not created: ${msg}`
      }
    },
  }
}
