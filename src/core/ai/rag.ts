// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { invoke } from '../ipc'
import type { AiConfig, IndexStats, IndexTime, Note, RetrievalHit } from '../../types'
import { chunkNote, hasEmbeddableText } from './chunk'
import { getEmbeddingProvider } from './provider'
import { log } from '../../lib/logger'
import { getAttachmentText } from '../attachmentText'

/**
 * Chunks per `save_note_embeddings` call. Sized so one payload stays around a
 * megabyte even for a 3072-dimension model, well clear of the IPC limit.
 */
const EMBED_SAVE_BATCH = 16

/**
 * Embed a note's chunks and persist them to the local vector store.
 * Replaces any existing embeddings for the note (safe to call on every save).
 * Returns the number of chunks indexed.
 */
export async function indexNote(note: Note, config: AiConfig): Promise<number> {
  // Fold in any extracted attachment (PDF) text so it is embedded alongside the
  // note body. Best-effort: a lookup failure must not block indexing the note.
  let extra = ''
  try {
    extra = await getAttachmentText(note.id)
  } catch {
    extra = ''
  }
  const chunks = chunkNote(note, extra)

  if (chunks.length === 0) {
    // Note has no embeddable text — clear any stale vectors and stop.
    await removeNoteFromIndex(note.id)
    return 0
  }

  const vectors = await getEmbeddingProvider(config).embed(chunks.map((c) => c.chunkText))

  const payload = chunks.map((c, i) => ({
    chunkIndex: c.chunkIndex,
    chunkText: c.chunkText,
    vector: vectors[i] ?? [],
  }))

  // Tauri encodes command arguments as JSON, so every float crosses as ~20
  // characters of text: a long PDF note (hundreds of chunks × a 2048-dim model)
  // would build a single payload of tens of MB. Slice it instead — the first
  // call replaces the note's old vectors, the rest append — so peak memory and
  // message size stay bounded however long the note is.
  try {
    for (let i = 0; i < payload.length; i += EMBED_SAVE_BATCH) {
      await invoke('save_note_embeddings', {
        noteId: note.id,
        model: config.embeddingModel,
        chunks: payload.slice(i, i + EMBED_SAVE_BATCH),
        replace: i === 0,
      })
    }
  } catch (err) {
    // Slices aren't one transaction any more, so a failure partway through would
    // leave half a note indexed while its index timestamp says it's current —
    // silently degrading retrieval. Clear it so the note stays stale and retries.
    await removeNoteFromIndex(note.id).catch(() => {})
    throw err
  }
  return payload.length
}

export async function removeNoteFromIndex(noteId: string): Promise<void> {
  await invoke('delete_note_embeddings', { noteId })
}

/**
 * Optional retrieval scope: when set, every `retrieve()` is restricted to these
 * note ids. Used by the workspace AI scope (set while the AI view is mounted,
 * cleared on unmount). A module global so callers deep in the agent loop honor
 * it without threading a parameter through every call site.
 */
let retrievalScope: Set<string> | null = null

/** Restrict (or, with null, unrestrict) all subsequent retrievals to these note ids. */
export function setRetrievalScope(ids: Set<string> | null): void {
  // An empty set is a real scope (loading / failed / empty workspace): it matches nothing,
  // it must never widen to the whole vault.
  retrievalScope = ids
}

export function getRetrievalScope(): Set<string> | null {
  return retrievalScope
}

/**
 * Active-vault retrieval scope — a second, orthogonal constraint to
 * `retrievalScope` (workspace). Kept in sync app-wide with the active vault (set
 * in AppLayout) so RAG never surfaces notes from another vault. A hit must pass
 * BOTH scopes. Separate global (not folded into `retrievalScope`) so switching
 * the workspace scope on/off doesn't clobber the vault constraint.
 */
let vaultScope: Set<string> | null = null

/** Restrict (or, with null, unrestrict) all retrievals to the active vault's notes. */
export function setVaultScope(ids: Set<string> | null): void {
  // An empty vault is still a vault: an empty set matches nothing (null would search every vault).
  vaultScope = ids
}

/**
 * Semantic retrieval: embed the query and return the closest chunks.
 * This is the shared primitive every RAG feature (analyzer, link suggester,
 * quiz) builds on. When a retrieval scope is active, over-fetches and filters
 * to the scoped note ids (Rust search is global), then trims to `topK`.
 */
export async function retrieve(
  query: string,
  config: AiConfig,
  topK = 8,
  /** Search only these notes instead of the active vault (a background run's own vault). */
  within?: Set<string>,
): Promise<RetrievalHit[]> {
  if (!query.trim()) return []
  const [queryVector] = await getEmbeddingProvider(config).embed([query])
  if (!queryVector) return []

  // Two orthogonal constraints: the active vault and (optionally) a workspace.
  // A hit must satisfy both. Over-fetch when either is set, since Rust search is
  // global, then filter + trim to topK.
  const scope = retrievalScope
  const vault = within ?? vaultScope
  const constrained = scope || vault
  const hits = await invoke<RetrievalHit[]>('search_embeddings', {
    queryVector,
    topK: constrained ? Math.max(topK * 6, 48) : topK,
  })
  if (!constrained) return hits
  return hits
    .filter((h) => (!vault || vault.has(h.noteId)) && (!scope || scope.has(h.noteId)))
    .slice(0, topK)
}

export async function getIndexedNoteIds(): Promise<string[]> {
  return invoke<string[]>('get_indexed_note_ids')
}

/** Index size for one vault (chunks + notes). Every surface showing these is vault-scoped. */
export async function getIndexStats(vaultId: string): Promise<IndexStats> {
  return invoke<IndexStats>('get_index_stats', { vaultId })
}

/** When each indexed note was last embedded — used to detect stale notes. */
export async function getIndexTimes(): Promise<IndexTime[]> {
  return invoke<IndexTime[]>('get_index_times')
}

/**
 * Notes that need (re)indexing: have embeddable text but were never indexed,
 * or were edited (`updatedAt`) after their last embedding.
 */
export function staleNotes(notes: Note[], indexTimes: IndexTime[]): Note[] {
  const indexedAt = new Map(indexTimes.map((t) => [t.noteId, t.indexedAt]))
  return notes.filter((n) => {
    if (!hasEmbeddableText(n)) return false // nothing to embed
    const at = indexedAt.get(n.id)
    return at === undefined || (n.updatedAt ?? 0) > at
  })
}

/**
 * Transcribe a stored audio asset to text via the configured transcription
 * backend (OpenAI cloud or a local Whisper server). The host/key/model live
 * Rust-side; this just names the asset to transcribe.
 */
export async function transcribeAudio(filename: string): Promise<string> {
  return invoke<string>('transcribe_audio', { filename })
}

/** What a batch pass actually managed to do. */
export interface IndexBatchResult {
  indexed: number
  failed: number
  /** The first failure's message — usually the same provider error for all. */
  firstError?: string
}

/**
 * (Re)index a batch of notes — used for the initial backfill or after a
 * provider/model change. Embeds notes sequentially to stay within provider
 * rate limits and reports progress so the UI can show a bar.
 */
export async function indexNotes(
  notes: Note[],
  config: AiConfig,
  onProgress?: (done: number, total: number) => void,
): Promise<IndexBatchResult> {
  let done = 0
  const result: IndexBatchResult = { indexed: 0, failed: 0 }
  for (const note of notes) {
    try {
      await indexNote(note, config)
      result.indexed++
    } catch (err) {
      // Keep going — one unembeddable note shouldn't stop the batch — but
      // report it, so a caller can't announce a success that didn't happen.
      log.error(`[rag] failed to index note ${note.id}`, err)
      result.failed++
      result.firstError ??= err instanceof Error ? err.message : String(err)
    }
    onProgress?.(++done, notes.length)
  }
  return result
}
