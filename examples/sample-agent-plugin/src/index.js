// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

/// <reference path="../../types/jnana-plugin.d.ts" />

// Sample Agent — the reference plugin for `ctx.ai`: two tools, one output, a
// limit, something to read first, a trigger, editor settings and an agent.
// Sandboxed (`"runtime": "worker"`) and plain ESM, so there is no build step.
//
// Ids here are local ones; Jnana stores them as `com.jnana.sample-agent.<id>`.

/** @type {Jnana.Plugin} */
const plugin = {
  id: 'com.jnana.sample-agent',
  name: 'Sample Agent',
  version: '1.0.0',

  /** @param {Jnana.PluginContext} ctx */
  init(ctx) {
    // Register in this order: a limit before the tool that lists it, an output
    // after its tool, the agent last. `?.` because older versions of Jnana have no
    // `ctx.ai`, or one without the newer methods.
    ctx.ai?.registerLimit?.({ id: 'lookups', label: 'Statistics lookups', min: 1, max: 20, default: 5 })

    ctx.ai?.registerTool({
      id: 'vault_stats',
      label: 'Vault statistics',
      summary: 'Count the notes and words in the vault',
      description: 'Count the notes in the vault and the words in them.',
      parameters: { type: 'object', properties: {} },
      // Listing a limit Jnana doesn't know would get the tool refused.
      limits: ctx.ai.registerLimit ? ['lookups'] : [],
      run: async (_args, run) => {
        // `run.notes` is the run's vault. It's absent without the `notes` permission.
        if (!run.notes) return 'This tool needs the notes permission.'
        if (run.budget && !(await run.budget.take('lookups'))) return 'Lookup limit reached.'
        const notes = await run.notes.getAll()
        const words = notes.reduce((sum, n) => sum + n.content.split(/\s+/).filter(Boolean).length, 0)
        return `${notes.length} notes, ${words} words.`
      },
    })

    ctx.ai?.registerTool({
      id: 'make_digest',
      label: 'Make a digest',
      summary: 'A note linking every note on a topic',
      description: 'Create a note that links every note mentioning a topic. It waits for the user to review it.',
      parameters: {
        type: 'object',
        properties: { topic: { type: 'string', description: 'Word or phrase to look for' } },
        required: ['topic'],
      },
      run: async (args, run) => {
        const topic = String(args.topic ?? '').trim()
        if (!topic) return 'topic is required.'
        if (!run.notes) return 'This tool needs the notes permission.'
        const matches = await run.notes.search(topic)
        // Stop when asked: the user cancelled, time ran out or the plugin was turned off.
        if (run.signal.aborted) return 'Stopped.'
        const all = matches.filter((n) => n.title).map((n) => `- [[${n.title}]]`)
        const links = run.settings?.length === 'short' ? all.slice(0, 5) : all
        if (!links.length) return `No notes match "${topic}".`
        // Never `ctx.notes` here: `run.emit` leaves a draft for the user to approve.
        const { title } = await run.emit('digest', { title: `Digest: ${topic}`, content: links.join('\n') })
        return `Created "${title}" for review.`
      },
    })

    ctx.ai?.registerOutput({
      id: 'digest',
      label: 'Digests',
      summary: 'A note linking the notes on a topic',
      icon: 'BookOpen',
      tool: 'make_digest',
      storage: { note: null }, // a plain note
    })

    ctx.ai?.registerContext?.({
      id: 'recent-titles',
      label: 'Recent note titles',
      summary: 'Titles of your 10 most recently changed notes',
      collect: async (run) => {
        if (!run.notes) return ''
        const notes = await run.notes.getAll()
        return notes
          .filter((n) => n.title)
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 10)
          .map((n) => `- ${n.title}`)
          .join('\n')
      },
    })

    ctx.ai?.registerTrigger?.({
      id: 'digest-asked',
      label: 'You ask for a digest',
      summary: 'When you run "Start digest agents" from the command palette',
    })

    if (ctx.ai?.fireTrigger) {
      ctx.ui.registerCommand({
        id: 'sample-agent.digest',
        label: 'Start digest agents',
        run: () => ctx.ai?.fireTrigger('digest-asked'),
      })
    }

    // Read back in tools and `collect` as `run.settings`.
    ctx.ai?.registerEditorSection?.({
      title: 'Digest',
      fields: [
        {
          key: 'length',
          label: 'Length',
          hint: 'Short links at most 5 notes.',
          type: 'select',
          default: 'long',
          options: [{ value: 'short', label: 'Short' }, { value: 'long', label: 'Long' }],
        },
      ],
    })

    ctx.ai?.registerAgent({
      id: 'digest-writer',
      name: 'Digest writer',
      icon: 'BookOpen',
      description: 'Gathers your notes on a topic into one linked note',
      instructions:
        'Find what the vault holds on the topic the user names, then call make_digest with that topic. ' +
        'If no topic is named, pick one from the recent note titles. ' +
        'If nothing matches, try a shorter or related word with search_notes before giving up.',
      // This plugin's tools by local id, Jnana's by name.
      tools: ['search_notes', 'vault_stats', 'make_digest'],
      outputs: ['digest'],
      // No `triggers`: the user turns "You ask for a digest" on in a copy of the agent.
      context: ctx.ai.registerContext ? ['recent-titles'] : [],
    })
  },
}

export default plugin
