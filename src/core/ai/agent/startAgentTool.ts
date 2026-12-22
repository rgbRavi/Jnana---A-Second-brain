// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The `start_agent` tool a skill unlocks in Agent mode: a granted agent starts at once,
// anything else is staged as a proposal card the user confirms with Start.
import type { AgentTool } from './tools'
import type { AgentDefinition } from './agents'
import { alsoSends } from './contextRegistry'

export function makeStartAgentTool(opts: {
  agents: AgentDefinition[]
  isGranted: (d: AgentDefinition) => boolean
  launch: (agentId: string, prompt: string) => Promise<void>
}): AgentTool {
  const names = opts.agents.map((a) => a.name).join(', ')
  return {
    def: {
      name: 'start_agent',
      description: `Start a named agent on a task. Agents you may start: ${names}.`,
      parameters: {
        type: 'object',
        properties: {
          agent: { type: 'string', description: 'The agent name.' },
          prompt: { type: 'string', description: 'The task for the agent, in full.' },
        },
        required: ['agent', 'prompt'],
      },
    },
    async run(args, ctx) {
      const wanted = String(args.agent ?? '').trim().toLowerCase()
      const prompt = String(args.prompt ?? '').trim()
      const def = opts.agents.find((a) => a.name.toLowerCase() === wanted)
      if (!def) return `Unknown agent. You may start: ${names}.`
      if (opts.isGranted(def)) {
        await opts.launch(def.id, prompt)
        return `Started ${def.name}. Its progress shows in this chat.`
      }
      const sends = alsoSends(def.context)
      ctx.stage({ id: crypto.randomUUID(), kind: 'agent', agentId: def.id, prompt, summary: `Start ${def.name}: ${prompt.slice(0, 80)}${sends && ` — ${sends}`}` })
      return `Asked the user to confirm starting ${def.name}.`
    },
  }
}
