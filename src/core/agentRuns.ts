// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Rust-calling service for agent review folders (staged notes) and persisted
// background-run records. Run rows travel with steps/transcript as JSON strings.

import { invoke } from './ipc'
import { DEFAULT_VAULT_ID, type Folder, type Note } from '../types'
import type { AgentRun } from './ai/agent/agents'
import type { Answers } from './templates/template'
import { eventBus } from '../lib/eventBus'
import { toast } from '../lib/toast'
import { log } from '../lib/logger'
import { listFolders } from './folders'
import { inferTags, isAutoTag } from './tags'
import { saveNote } from './notes'
import { findOutput } from './ai/agent/outputRegistry'
import { plural } from '../lib/plural'
import { whileApproving } from '../lib/approving'

export async function createReviewFolder(vaultId: string, name: string, runId: string): Promise<Folder> {
  const f = await invoke<Folder>('create_review_folder', { vaultId, name, runId })
  eventBus.emit('folder:changed', { id: f.id })
  return f
}

/** `fields`: the template answers kept with the note. No `note:fields-changed`: it isn't live,
 *  and the mirror must not write it (approval's `note:saved` does). */
export async function createStagedNote(folderId: string, title: string, content: string, tags: string[], kind?: string, fields?: { templateId: string; answers: Answers }): Promise<Note> {
  const n = await invoke<Note>('create_staged_note', { folderId, title, content, tags, kind, fields })
  eventBus.emit('review:changed', { folderId })
  return n
}

/** Non-note agent output held in a review folder; `payload` is JSON owned by the producer. */
export interface StagedItem { id: string; folderId: string; kind: string; title: string; payload: string; createdAt: number }

export async function createStagedItem(folderId: string, kind: string, title: string, payload: unknown): Promise<StagedItem> {
  const item = await invoke<StagedItem>('create_staged_item', { folderId, kind, title, payload: JSON.stringify(payload) })
  eventBus.emit('review:changed', { folderId })
  return item
}

export function listStagedItems(folderId: string): Promise<StagedItem[]> {
  return invoke<StagedItem[]>('list_staged_items', { folderId })
}

export async function deleteStagedItem(id: string, folderId: string): Promise<void> {
  await invoke<void>('delete_staged_item', { id })
  eventBus.emit('review:changed', { folderId })
}

/** Thrown by an output's approve when the item should wait and the others go on. */
export class LeftForReview extends Error {
  /** true: the note is being edited; false: the change no longer fits */
  readonly editing: boolean
  constructor(message: string, editing = false) {
    super(message)
    this.editing = editing
  }
}

/** Approve every staged item in order; one that can't be approved stops the run (earlier ones stay approved),
 *  except those left for review, which are counted in the error at the end.
 *  `then` (the notes' approval) runs under the same one-at-a-time guard; false = already being approved, nothing done. */
export async function approveReviewItems(folderId: string, then?: () => Promise<unknown>): Promise<boolean> {
  return whileApproving(folderId, async () => {
    await approveItems(folderId)
    await then?.()
  })
}

/** Approve one staged item, under the same one-at-a-time guard. */
export function approveReviewItem(item: StagedItem): Promise<boolean> {
  return whileApproving(item.folderId, () => approveItem(item))
}

async function approveItem(item: StagedItem): Promise<void> {
  const out = findOutput(item.kind)
  const v = await out?.validate?.(JSON.parse(item.payload))
  if (!out?.approve || !v) {
    throw new Error(`"${item.title}" can't be approved: the plugin that made it isn't running. Turn it on, or discard the item.`)
  }
  if (!v.ok) throw new Error(`"${item.title}" can't be approved: ${v.error}`)
  try {
    await out.approve(v.value)
  } catch (e) {
    if (e instanceof LeftForReview) throw e
    throw new Error(`"${item.title}" can't be approved: ${e instanceof Error ? e.message : String(e)}`)
  }
  await deleteStagedItem(item.id, item.folderId).catch((e) => {
    log.error('Removing an approved item failed', e)
    throw new Error(`"${item.title}" was approved, but it's still in this list. Skip or discard it.`)
  })
}

async function approveItems(folderId: string): Promise<void> {
  const left: LeftForReview[] = []
  for (const item of await listStagedItems(folderId)) {
    try {
      await approveItem(item)
    } catch (e) {
      if (!(e instanceof LeftForReview)) throw e
      left.push(e)
    }
  }
  if (left.length) throw new Error(leftMessage(left))
}

function leftMessage(left: LeftForReview[]): string {
  const n = left.length
  if (n === 1) return `1 change was left: ${left[0].message} Skip it, or approve again.`
  const held = left.filter((e) => e.editing).length
  const stale = n - held
  const why = !held ? 'they no longer fit'
    : !stale ? "they are in notes you're editing"
      : `${stale} no longer ${stale === 1 ? 'fits' : 'fit'}, ${held} ${held === 1 ? "is in a note" : "are in notes"} you're editing`
  return `${n} changes were left: ${why}. Skip them, or approve again.`
}

const KIND_WORDS: [string, string, string][] = [['note', 'note', 'notes'], ['quiz', 'quiz', 'quizzes'], ['jnana.agent', 'agent', 'agents'], ['jnana.skill', 'skill', 'skills'], ['jnana.change', 'change', 'changes']]

/** "2 notes, 1 quiz, 1 agent" — what a review folder holds. Quiz notes count as quizzes. */
export function reviewSummary(notes: Pick<Note, 'kind'>[], items: Pick<StagedItem, 'kind'>[]): string {
  const counts: Record<string, number> = {}
  for (const n of notes) { const k = n.kind === 'quiz' ? 'quiz' : 'note'; counts[k] = (counts[k] ?? 0) + 1 }
  for (const i of items) counts[i.kind] = (counts[i.kind] ?? 0) + 1
  const parts = KIND_WORDS.filter(([k]) => counts[k]).map(([k, one, many]) => plural(counts[k], one, many))
  const other = Object.keys(counts).filter((k) => !KIND_WORDS.some(([w]) => w === k)).reduce((n, k) => n + counts[k], 0)
  if (other) parts.push(plural(other, 'other item', 'other items'))
  return parts.join(', ')
}

export function listStagedNotes(folderId: string): Promise<Note[]> {
  return invoke<Note[]>('list_staged_notes', { folderId })
}

export async function approveReviewFolder(folderId: string): Promise<Note[]> {
  const approved = await invoke<Note[]>('approve_review_folder', { folderId })
  const notes: Note[] = []
  for (const note of approved) {
    try {
      const auto = await inferTags(note)
      // saveNote emits note:saved itself.
      notes.push(await saveNote({ ...note, tags: [...auto, ...note.tags.filter((t) => !isAutoTag(t))] }))
    } catch (e) {
      log.error('Tagging approved note failed', e)
      eventBus.emit('note:saved', note)
      notes.push(note)
    }
  }
  // Nothing approved into it: Rust removed the folder (unless the user had filed things there — a reload keeps it).
  eventBus.emit(approved.length ? 'folder:changed' : 'folder:deleted', { id: folderId })
  eventBus.emit('review:changed', { folderId })
  return notes
}

export async function discardStagedNote(id: string, folderId: string): Promise<void> {
  await invoke<void>('discard_staged_note', { id })
  eventBus.emit('review:changed', { folderId })
}

export async function discardReviewFolder(folderId: string): Promise<number> {
  const n = await invoke<number>('discard_review_folder', { folderId })
  eventBus.emit('folder:deleted', { id: folderId })
  eventBus.emit('review:changed', { folderId })
  return n
}

export function expireReviewFolders(): Promise<number> {
  return invoke<number>('expire_review_folders')
}

type WireRun = Omit<AgentRun, 'steps' | 'transcript' | 'skillIds' | 'ask'> & { steps: string; transcript: string; skillIds?: string; conversationId?: string | null }

export async function saveAgentRun(run: AgentRun): Promise<void> {
  const { ask: _ask, ...rest } = run
  const wire: WireRun = { ...rest, steps: JSON.stringify(run.steps), transcript: JSON.stringify(run.transcript), skillIds: JSON.stringify(run.skillIds) }
  await invoke<void>('save_agent_run', { run: wire })
}

function parseSkillIds(raw: string | undefined): string[] {
  try {
    const v = JSON.parse(raw ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export async function listAgentRuns(): Promise<AgentRun[]> {
  const rows = await invoke<WireRun[]>('list_agent_runs')
  return rows.map((r) => ({
    ...r, steps: JSON.parse(r.steps), transcript: JSON.parse(r.transcript),
    conversationId: r.conversationId ?? null, skillIds: parseSkillIds(r.skillIds),
    parentRunId: r.parentRunId ?? null, waitedOn: r.waitedOn ?? false, depth: r.depth ?? 1,
  }))
}

export async function deleteAgentRun(id: string): Promise<void> {
  await invoke<void>('delete_agent_run', { id })
}

export function markInterruptedRuns(): Promise<number> {
  return invoke<number>('mark_interrupted_runs')
}

export const isReviewFolder = (f: Folder): boolean => f.reviewExpiresAt != null

const DAY = 86_400_000
export const reviewDaysLeft = (expiresAt: number, now: number): number =>
  Math.max(0, Math.ceil((expiresAt - now) / DAY))

/** Staged notes whose title (trimmed, case-insensitive) matches a live note in the same vault. */
export function titleClashes(staged: Note[], live: Note[]): Note[] {
  const key = (n: Note) => `${n.vaultId ?? DEFAULT_VAULT_ID}\u0000${n.title.trim().toLowerCase()}`
  const taken = new Set(live.map(key))
  return staged.filter((n) => taken.has(key(n)))
}

/** Expire overdue review folders (notes go to Trash) and warn about ones expiring soon. Never throws. */
export async function runReviewSweep(now = Date.now()): Promise<void> {
  try {
    const n = await expireReviewFolders()
    if (n > 0) {
      toast.info(n === 1
        ? '1 unapproved review folder expired \u2014 its new notes are in Trash.'
        : `${n} unapproved review folders expired \u2014 their new notes are in Trash.`)
    }
    const soon = (await listFolders()).filter(
      (f) => isReviewFolder(f) && reviewDaysLeft(f.reviewExpiresAt as number, now) <= 3,
    ).length
    if (soon > 0) toast.info(soon === 1 ? '1 review folder expires within 3 days.' : `${soon} review folders expire within 3 days.`)
  } catch (e) {
    log.error('Review folder sweep failed', e)
  }
}
