// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Jnana's own tools, described as registry parts. Chat gets the native tools (proposal cards);
// named agents get the read tools, the staged create_note, the web tools and the open tools.

import { NATIVE_TOOLS, type AgentTool } from './tools'
import { makeWebTools } from './webTools'
import { makeStagedNoteTool } from './stagedNoteTool'
import { ToolInputError } from './permissions'
import { openApp, openPath, resolveApp, resolveOpenPath, type AppEntry } from '../../apps'
import type { ToolEnv, ToolPart } from './toolRegistry'

const native = (name: string): AgentTool => NATIVE_TOOLS.find((t) => t.def.name === name)!
const HINT = 'Changes to existing notes come in a later update.'

const part = (name: string, label: string, summary: string, extra: Partial<ToolPart> = {}): ToolPart => ({
  id: `jnana.${name}`,
  name,
  label,
  summary,
  source: 'Jnana',
  make: () => native(name),
  ...extra,
})
const chatOnly = (name: string) => (env: ToolEnv) => (env.mode === 'chat' ? native(name) : null)
const web = (i: number) => (env: ToolEnv) => (env.web ? makeWebTools(env.web.state, env.web.budgetTokens, env.limits)[i] : null)

// What the permission check resolved, keyed by the call's args object, so run opens exactly what was allowed.
const resolved = new WeakMap<Record<string, unknown>, { app?: AppEntry; path?: string }>()
const remember = (a: Record<string, unknown>) => {
  if (!resolved.has(a)) resolved.set(a, {})
  return resolved.get(a)!
}
const str = (a: Record<string, unknown>, k: string) => (typeof a[k] === 'string' ? (a[k] as string).trim() : '')
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

async function canonicalTarget(a: Record<string, unknown>, k: string) {
  const p = str(a, k)
  if (!p) return undefined
  try {
    remember(a).path = await resolveOpenPath(p)
  } catch (e) {
    throw new ToolInputError(errText(e))
  }
  return { key: remember(a).path!, label: remember(a).path! }
}

async function appTarget(a: Record<string, unknown>, env: ToolEnv) {
  const name = str(a, 'app')
  // Imported here: agentPermissions → toolRegistry → this module would be a load-order cycle.
  const { permissionRows } = await import('./agentPermissions')
  const named = env.agentId ? permissionRows(env.agentId, 'jnana.openApp').filter((r) => r.target !== '*') : []
  const app = await resolveApp(name, named)
  if (!app) throw new ToolInputError(`No app named "${name}" — name one of the apps this agent may open.`)
  remember(a).app = app
  return { key: app.path, label: app.name }
}

const NO_CODE = 'Programs, scripts and shortcuts are refused.'
const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required })
const agentOnly = (tool: AgentTool) => (env: ToolEnv) => (env.mode === 'chat' ? null : tool)

const openAppTool: AgentTool = {
  def: {
    name: 'open_app',
    description: `Open an app on the user's computer, optionally with a file or folder in it. ${NO_CODE}`,
    parameters: obj({
      app: { type: 'string', description: "the app's name, e.g. VS Code" },
      target: { type: 'string', description: 'optional full path of a file or folder to open in the app' },
    }, ['app']),
  },
  run: async (a) => {
    const r = resolved.get(a)
    if (!r?.app || (str(a, 'target') && !r.path)) return 'Name an app to open.'
    try {
      await openApp(r.app.path, r.path)
      return r.path ? `Opened ${r.path} in ${r.app.name}.` : `Opened ${r.app.name}.`
    } catch (e) {
      return errText(e)
    }
  },
}

const openPathTool: AgentTool = {
  def: {
    name: 'open_path',
    description: `Open a file or folder on the user's computer with its usual app. ${NO_CODE}`,
    parameters: obj({ path: { type: 'string', description: 'full path of the file or folder' } }, ['path']),
  },
  run: async (a) => {
    const p = resolved.get(a)?.path
    if (!p) return 'Give the full path to the file or folder.'
    try {
      await openPath(p)
      return `Opened ${p}.`
    } catch (e) {
      return errText(e)
    }
  },
}

export const BUILTIN_TOOLS: ToolPart[] = [
  part('search_notes', 'Search notes', 'Find notes by meaning or words', { core: true }),
  part('read_note', 'Read note', "Open a note's full text", { core: true }),
  part('recent_notes', 'Recent notes', 'List notes edited in the last few days'),
  part('graph_neighbors', 'Linked notes', 'See what links to and from a note'),
  part('create_note', 'Create note', 'Write a new note for review', {
    core: true,
    writes: true,
    make: (env) => (env.mode === 'chat' ? native('create_note') : env.staged ? makeStagedNoteTool(env.staged) : null),
  }),
  part('append_to_note', 'Add to a note', 'Append text to an existing note', { writes: true, agentUse: false, unavailableHint: HINT, make: chatOnly('append_to_note') }),
  part('set_note_tags', 'Set tags', "Change a note's tags", { writes: true, agentUse: false, unavailableHint: HINT, make: chatOnly('set_note_tags') }),
  part('link_notes', 'Link notes', 'Add a link between two notes', { writes: true, agentUse: false, unavailableHint: HINT, make: chatOnly('link_notes') }),
  part('web_search', 'Web search', 'Search the web', { core: true, make: web(0) }),
  part('read_page', 'Read web page', 'Read a page from search results or a link', { core: true, make: web(1) }),
  part('open_app', 'Open an app', 'Open an app on your computer, optionally with a file or folder', {
    make: agentOnly(openAppTool),
    permissions: [
      { id: 'jnana.openApp', target: appTarget },
      { id: 'jnana.openPath', target: (a) => canonicalTarget(a, 'target') },
    ],
  }),
  part('open_path', 'Open a file or folder', 'Open a file or folder with its usual app', {
    make: agentOnly(openPathTool),
    permissions: [{ id: 'jnana.openPath', target: (a) => canonicalTarget(a, 'path') }],
  }),
]
