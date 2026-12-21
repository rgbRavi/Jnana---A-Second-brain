// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Jnana's own tools, described as registry parts. Chat gets the native tools (proposal cards);
// named agents get the read tools, the staged create_note and the web tools.

import { NATIVE_TOOLS, type AgentTool } from './tools'
import { makeWebTools } from './webTools'
import { makeStagedNoteTool } from './stagedNoteTool'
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
]
