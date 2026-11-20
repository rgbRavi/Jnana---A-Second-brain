// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Workspaces & collections — invoke wrappers over the Rust workspace commands.
// Mirrors core/aiWorkspace.ts. Mutations emit `workspace:changed` so any open
// view (sidebar, manager, workspace page) refreshes.

import { invoke } from './ipc'
import { eventBus } from '../lib/eventBus'
import { DEFAULT_VAULT_ID } from '../types'
import type { Collection, Note, Workspace, WorkspaceNote } from '../types'

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`

const changed = () => eventBus.emit('workspace:changed', null)

// ─── Workspaces ─────────────────────────────────────────

export function listWorkspaces(): Promise<Workspace[]> {
  return invoke<Workspace[]>('list_workspaces')
}

export async function saveWorkspace(workspace: Workspace): Promise<void> {
  await invoke('save_workspace', { workspace })
  changed()
}

export const isArchived = (ws: Pick<Workspace, 'archivedAt'>): boolean => ws.archivedAt != null

export function archiveWorkspace(ws: Workspace): Promise<void> {
  const now = Date.now()
  return saveWorkspace({ ...ws, archivedAt: now, updatedAt: now })
}

export function unarchiveWorkspace(ws: Workspace): Promise<void> {
  return saveWorkspace({ ...ws, archivedAt: null, updatedAt: Date.now() })
}

export async function deleteWorkspace(id: string): Promise<void> {
  await invoke('delete_workspace', { id })
  changed()
}

export interface WorkspaceCount {
  workspaceId: string
  count: number
}

export function listWorkspaceCounts(): Promise<WorkspaceCount[]> {
  return invoke<WorkspaceCount[]>('list_workspace_counts')
}

export function newWorkspace(vaultId: string): Workspace {
  const now = Date.now()
  return { id: newId(), name: '', icon: '📁', color: undefined, description: '', vaultId, createdAt: now, updatedAt: now }
}

// ─── Membership ─────────────────────────────────────────

export function listWorkspaceNotes(workspaceId: string): Promise<WorkspaceNote[]> {
  return invoke<WorkspaceNote[]>('list_workspace_notes', { workspaceId })
}

/** Every note's workspaces (name + vault), keyed by note id — one read per workspace. */
export async function noteWorkspaceNames(): Promise<Map<string, { name: string; vaultId: string }[]>> {
  const all = await listWorkspaces()
  const members = await Promise.all(all.map((ws) => listWorkspaceNotes(ws.id)))
  const map = new Map<string, { name: string; vaultId: string }[]>()
  all.forEach((ws, i) => {
    for (const { noteId } of members[i]) {
      const list = map.get(noteId) ?? []
      list.push({ name: ws.name, vaultId: ws.vaultId })
      map.set(noteId, list)
    }
  })
  return map
}

/** Names of the workspaces a note belongs to within its own vault, sorted. */
export function workspaceNamesFor(map: Map<string, { name: string; vaultId: string }[]>, note: Note): string[] {
  const vault = note.vaultId ?? DEFAULT_VAULT_ID
  return (map.get(note.id) ?? [])
    .filter((w) => w.vaultId === vault)
    .map((w) => w.name)
    .sort((a, b) => a.localeCompare(b, 'en'))
}

export async function addWorkspaceNote(workspaceId: string, noteId: string): Promise<void> {
  await invoke('add_workspace_note', { workspaceId, noteId })
  changed()
}

export async function addWorkspaceNotes(workspaceId: string, noteIds: string[]): Promise<void> {
  await invoke('add_workspace_notes', { workspaceId, noteIds })
  changed()
}

export async function removeWorkspaceNote(workspaceId: string, noteId: string): Promise<void> {
  await invoke('remove_workspace_note', { workspaceId, noteId })
  changed()
}

export async function setWorkspaceNotePinned(workspaceId: string, noteId: string, pinned: boolean): Promise<void> {
  await invoke('set_workspace_note_pinned', { workspaceId, noteId, pinned })
  changed()
}

export function listNoteWorkspaceIds(noteId: string): Promise<string[]> {
  return invoke<string[]>('list_note_workspace_ids', { noteId })
}

// ─── Collections ────────────────────────────────────────

export function listCollections(workspaceId: string): Promise<Collection[]> {
  return invoke<Collection[]>('list_collections', { workspaceId })
}

export async function saveCollection(collection: Collection): Promise<void> {
  await invoke('save_collection', { collection })
  changed()
}

export async function deleteCollection(id: string): Promise<void> {
  await invoke('delete_collection', { id })
  changed()
}

export function newCollection(workspaceId: string, name: string): Collection {
  return { id: newId(), workspaceId, name, createdAt: Date.now() }
}

export function listCollectionNoteIds(collectionId: string): Promise<string[]> {
  return invoke<string[]>('list_collection_note_ids', { collectionId })
}

export async function addCollectionNote(collectionId: string, noteId: string): Promise<void> {
  await invoke('add_collection_note', { collectionId, noteId })
  changed()
}

export async function removeCollectionNote(collectionId: string, noteId: string): Promise<void> {
  await invoke('remove_collection_note', { collectionId, noteId })
  changed()
}

/** Stable accent color for a workspace — its own color or one derived from the id. */
const PALETTE = ['#7c6af7', '#3fb950', '#e3b341', '#3ba7f7', '#f778ba', '#a371f7', '#56d4bc', '#ff8c42']
export function workspaceColor(ws: Pick<Workspace, 'id' | 'color'>): string {
  if (ws.color) return ws.color
  let h = 0
  for (let i = 0; i < ws.id.length; i++) h = (h * 31 + ws.id.charCodeAt(i)) >>> 0
  return PALETTE[h % PALETTE.length]
}
