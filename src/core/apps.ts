// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Opening apps, files and folders for agents. Rust re-checks everything: nothing here runs code.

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

/** Canonical path (`..` and links resolved); rejects missing paths and programs/scripts. */
export const resolveOpenPath = (path: string) => invoke<string>('resolve_open_path', { path })
export const openApp = (path: string, arg?: string) => invoke<void>('open_app', { path, arg: arg ?? null })
export const openPath = (path: string) => invoke<void>('open_path', { path })
