// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Permissions an agent can be granted. Tools declare which they need; the host checks before running.

export interface PermissionPart {
  id: string
  label: string
  scoped: boolean
  /** the plugin that added it; absent on Jnana's own */
  source?: string
  /** what a scoped entry names: 'app', 'folder', 'agent' */
  targetLabel?: string
  describe(targetLabel?: string): string
  /** does a granted entry cover this target? default: equal keys */
  matches?(target: string, entry: string): boolean
}

/** Thrown by a permission target resolver; the message goes back to the model. */
export class ToolInputError extends Error {}

const registry: PermissionPart[] = []

export function registerPermission(p: PermissionPart): () => void {
  if (registry.some((x) => x.id === p.id)) throw new Error(`Permission already registered: ${p.id}`)
  registry.push(p)
  return () => {
    const i = registry.indexOf(p)
    if (i >= 0) registry.splice(i, 1)
  }
}

export const findPermission = (id: string): PermissionPart | undefined => registry.find((p) => p.id === id)
export const listPermissions = (): PermissionPart[] => [...registry]

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')

export function pathInside(target: string, entry: string): boolean {
  let t = norm(target)
  let e = norm(entry)
  if (/^[a-zA-Z]:/.test(t) || /^[a-zA-Z]:/.test(e)) {
    t = t.toLowerCase()
    e = e.toLowerCase()
  }
  return t === e || t.startsWith(e + '/')
}

registerPermission({ id: 'jnana.runWithoutAsking', label: 'Run without asking', scoped: false, describe: () => 'start without asking' })
registerPermission({ id: 'jnana.openApp', label: 'Open an app', scoped: true, targetLabel: 'app', describe: (l) => `open ${l}` })
registerPermission({ id: 'jnana.openPath', label: 'Open a file or folder', scoped: true, targetLabel: 'folder', describe: (l) => `open ${l}`, matches: pathInside })
registerPermission({ id: 'jnana.saveFile', label: 'Save files', scoped: true, targetLabel: 'folder', describe: (l) => `save ${l}`, matches: pathInside })
registerPermission({ id: 'jnana.startAgent', label: 'Start other agents', scoped: true, targetLabel: 'agent', describe: (l) => `start ${l}` })
