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

/** Let the user pick a folder; null if they cancel. */
export async function pickFolder(): Promise<string | null> {
  const picked = await open({ multiple: false, directory: true })
  return typeof picked === 'string' ? resolveOpenPath(picked) : null
}

export const openApp =(path: string, arg?: string) => invoke<void>('open_app', { path, arg: arg ?? null })
export const openPath = (path: string) => invoke<void>('open_path', { path })
