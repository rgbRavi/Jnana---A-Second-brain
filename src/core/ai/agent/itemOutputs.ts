// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Outputs that are drafts of Jnana's own items: agents and skills, staged for the user to approve.

import { createStagedItem } from '../../agentRuns'
import { newPreset, savePreset } from '../../aiWorkspace'
import { validateAgentDefinition, withoutUserParts } from './agentDefinition'
import { OUTPUT_CAP, registerOutput } from './outputRegistry'
import type { ToolEnv, ToolPart } from './toolRegistry'
import { FatalToolError, type AgentTool } from './tools'

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required })

// The counter lives in the closure, so it is per run.
function creator(env: ToolEnv, def: AgentTool['def'], run: (a: Record<string, unknown>) => Promise<string>): AgentTool | null {
  if (env.mode !== 'agent' || !env.staged) return null
  let made = 0
  return {
    def,
    run: async (a) => {
      if (made >= OUTPUT_CAP) return `Limit reached (${OUTPUT_CAP}). Stop creating these and give your final answer.`
      let r: string
      try {
        r = await run(a)
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        if (msg.includes('no longer exists')) throw new FatalToolError(msg)
        return `Not created: ${msg}`
      }
      if (r.startsWith('Created')) { made++; env.onOutput?.() }
      return r
    },
  }
}

const createAgent = (env: ToolEnv) => creator(env, {
  name: 'create_agent',
  description: 'Draft a new agent for the user to review. It is only saved once they approve it.',
  parameters: obj({
    name: { type: 'string' },
    description: { type: 'string' },
    instructions: { type: 'string', description: 'what the agent does and how' },
    tools: { type: 'array', items: { type: 'string' }, description: 'tool names the agent may use' },
    outputs: { type: 'array', items: { type: 'string' }, description: 'output ids, e.g. jnana.note' },
    limits: { type: 'object', properties: { maxSteps: { type: 'number' } } },
  }, ['name', 'instructions', 'tools']),
}, async (a) => {
  const v = validateAgentDefinition(withoutUserParts({ ...a, outputs: a.outputs ?? [], limits: { maxSteps: 20, ...(a.limits as object) } }))
  if (!v.ok) return `Not created: ${v.errors.join(' ')}`
  const { id: _id, source: _source, ...rest } = v.def
  await createStagedItem(await env.staged!.folder(), 'jnana.agent', v.def.name, rest)
  return `Created agent "${v.def.name}" for review.`
})

const createSkill = (env: ToolEnv) => creator(env, {
  name: 'create_skill',
  description: 'Draft a new skill (reusable instructions) for the user to review. It is only saved once they approve it.',
  parameters: obj({ name: { type: 'string' }, description: { type: 'string' }, body: { type: 'string', description: 'the skill instructions' } }, ['name', 'body']),
}, async (a) => {
  const name = str(a.name), body = str(a.body)
  if (!name || !body) return 'Not created: a skill needs a name and instructions.'
  await createStagedItem(await env.staged!.folder(), 'jnana.skill', name, { name, description: str(a.description), body })
  return `Created skill "${name}" for review.`
})

const tool = (name: string, label: string, summary: string, make: ToolPart['make']): ToolPart =>
  ({ id: `jnana.${name}`, name, label, summary, source: 'Jnana', writes: true, make })

export const ITEM_TOOLS: ToolPart[] = [
  tool('create_agent', 'Create agent', 'Draft a new agent for you to review', createAgent),
  tool('create_skill', 'Create skill', 'Draft a new skill for you to review', createSkill),
]

// Set by toolRegistry: importing it here would be a cycle (it imports builtinTools, which imports this).
let toolLabel: (key: string) => string | undefined = () => undefined
export const setToolLabeler = (f: typeof toolLabel) => { toolLabel = f }
const labels = (keys: string[]) => keys.map((k) => toolLabel(k) ?? k).join(', ')

registerOutput({
  id: 'jnana.agent', label: 'Agents', summary: 'Draft new agents for you to review', icon: 'Bot', tool: 'create_agent', storage: 'item',
  validate: (p) => {
    const v = validateAgentDefinition(withoutUserParts(p))
    return v.ok ? { ok: true, value: v.def } : { ok: false, error: v.errors.join(' ') }
  },
  preview: (value) => {
    const d = value as ReturnType<typeof validateAgentDefinition> extends infer R ? (R extends { def: infer D } ? D : never) : never
    return {
      type: 'fields',
      rows: [
        { label: 'Name', value: d.name },
        { label: 'Description', value: d.description },
        { label: 'Tools', value: labels(d.tools) },
        { label: 'Outputs', value: d.outputs.length ? labels(d.outputs) : 'Answer only' },
        { label: 'Instructions', value: d.instructions },
      ],
    }
  },
  approve: async (value) => {
    const v = validateAgentDefinition(withoutUserParts(value))
    if (!v.ok) throw new Error(v.errors.join(' '))
    // lazy: agentStore -> toolRegistry -> builtinTools -> here would be an import cycle
    const { saveUserAgent } = await import('./agentStore')
    await saveUserAgent({ ...v.def, id: '', source: 'user' })
  },
})

const skillOf = (p: unknown) => {
  const r = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
  return { name: str(r.name), description: str(r.description), body: str(r.body) }
}

registerOutput({
  id: 'jnana.skill', label: 'Skills', summary: 'Draft new skills for you to review', icon: 'Sparkles', tool: 'create_skill', storage: 'item',
  validate: (p) => {
    const s = skillOf(p)
    return s.name && s.body ? { ok: true, value: s } : { ok: false, error: 'A skill needs a name and instructions.' }
  },
  preview: (value) => {
    const s = skillOf(value)
    return { type: 'fields', rows: [{ label: 'Name', value: s.name }, { label: 'Description', value: s.description }, { label: 'Instructions', value: s.body }] }
  },
  approve: async (value) => {
    const s = skillOf(value)
    if (!s.name || !s.body) throw new Error('A skill needs a name and instructions.')
    await savePreset({ ...newPreset('skill'), ...s })
  },
})
