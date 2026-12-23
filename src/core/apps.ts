// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Opening apps, files and folders for agents. Rust re-checks everything: nothing here runs code.

import { open } from '@tauri-apps/plugin-dialog'
import { invoke } from './ipc'

export interface AppEntry { name: string; path: string }

let apps: Promise<AppEntry[]> | null = null

/** Installed apps found on this computer; scanned once per session. */
export function listApps(): Promise<AppEntry[]> {
  apps ??= invoke<AppEntry[]>('list_apps').catch((e) => {
    apps = null
    throw e
  })
  return apps
}

/** Exact name, then a name the user gave in the editor, then one unique partial match. Ambiguous → undefined. */
export async function resolveApp(name: string, named: { target: string; label: string }[]): Promise<AppEntry | undefined> {
  const q = name.trim().toLowerCase()
  if (!q) return undefined
  const found = await listApps().catch(() => [] as AppEntry[])
  const mine = named.map((n) => ({ name: n.label, path: n.target }))
  const exact = found.find((a) => a.name.toLowerCase() === q) ?? mine.find((a) => a.name.toLowerCase() === q)
  if (exact) return exact
  const partial = [...mine, ...found].filter((a) => a.name.toLowerCase().includes(q))
  return new Set(partial.map((a) => a.path.toLowerCase())).size === 1 ? partial[0] : undefined
}

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2)
const exeStem = (path: string) => (path.split(/[\\/]/).pop() ?? '').replace(/\.[^.]*$/, '')

/** Display names to suggest when `name` resolves to no app (or several): best matches first. */
export async function closestApps(name: string, named: { target: string; label: string }[], limit = 5): Promise<string[]> {
  const q = name.trim().toLowerCase()
  const qw = new Set(words(q))
  const found = await listApps().catch(() => [] as AppEntry[])
  const all = [...named.map((n) => ({ name: n.label, path: n.target, mine: 1 })), ...found.map((a) => ({ ...a, mine: 0 }))]
  const scored = all.map((a) => {
    const n = a.name.toLowerCase()
    const own = new Set([...words(n), ...words(exeStem(a.path))])
    return { name: a.name, rank: [+(!!q && n.includes(q)), +(!!n && q.includes(n)), [...qw].filter((w) => own.has(w)).length, a.mine] }
  })
  scored.sort((a, b) => {
    for (let i = 0; i < a.rank.length; i++) if (a.rank[i] !== b.rank[i]) return b.rank[i] - a.rank[i]
    return a.name.localeCompare(b.name)
  })
  return [...new Set(scored.map((s) => s.name))].slice(0, limit)
}

/** Canonical path (`..` and links resolved); rejects missing paths and programs/scripts. */
export const resolveOpenPath = (path: string) => invoke<string>('resolve_open_path', { path })
/** An app's path in the form `listApps` returns; rejects anything that isn't an app. */
export const resolveAppPath = (path: string) => invoke<string>('resolve_app_path', { path })

const isMac = () => typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || '')

/** Let the user pick an app; null if they cancel. A bad pick rejects with Rust's message. */
export async function pickApp(): Promise<{ path: string; name: string } | null> {
  const mac = isMac() // .app bundles are folders
  const picked = await open({ multiple: false, directory: mac, filters: mac ? undefined : [{ name: 'Apps', extensions: ['exe'] }] })
  if (typeof picked !== 'string') return null
  const path = await resolveAppPath(picked)
  return { path, name: (path.split(/[\\/]/).pop() ?? path).replace(/\.(exe|app)$/i, '') }
}

/** Let the user pick any file (a program or script for a tool); null if they cancel. */
export async function pickFile(): Promise<string | null> {
  const picked = await open({ multiple: false })
  return typeof picked === 'string' ? picked : null
}

/** Let the user pick a folder; null if they cancel. */
export async function pickFolder(): Promise<string | null> {
  const picked = await open({ multiple: false, directory: true })
  return typeof picked === 'string' ? resolveOpenPath(picked) : null
}

export const openApp =(path: string, arg?: string) => invoke<void>('open_app', { path, arg: arg ?? null })
export const openPath = (path: string) => invoke<void>('open_path', { path })

/** Where a save would land (existing folder, canonical) and whether it replaces a file; rejects programs/scripts and links. */
export const resolveSavePath = (path: string) => invoke<{ path: string; exists: boolean }>('resolve_save_path', { path })
/** A file an agent saved, kept on the run's step so the user can open or undo it. */
export interface SavedFile { path: string; created: boolean; hash: string; backup?: string; undone?: boolean }

/** Save UTF-8 text; Rust re-checks the path, refuses to replace a file unless `overwrite`, and backs up what it replaces. */
export const saveFile = (path: string, content: string, overwrite: boolean, maxBytes: number, runId: string) =>
  invoke<{ hash: string; backup: string | null }>('save_file', { path, content, overwrite, maxBytes, runId })
/** Put back what the save replaced, or delete the file it created — Rust refuses if the file changed since. */
export const undoSavedFile = (f: SavedFile) => invoke<void>('undo_saved_file', { path: f.path, hash: f.hash, backup: f.backup ?? null })
/** Drop the backups a run's saves made (its files can no longer be undone). */
export const deleteFileBackups = (runId: string) => invoke<void>('delete_file_backups', { runId })
