// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

/// <reference path="../../types/jnana-plugin.d.ts" />

// Sample Agent — the reference plugin for `ctx.ai`: two tools, one output and an
// agent that uses them. Sandboxed (`"runtime": "worker"`) and plain ESM, so there
// is no build step.
//
// Ids here are local ones; Jnana stores them as `com.jnana.sample-agent.<id>`.

/** @type {Jnana.Plugin} */
const plugin = {
  id: 'com.jnana.sample-agent',
  name: 'Sample Agent',
  version: '1.0.0',

  /** @param {Jnana.PluginContext} ctx */
  init(ctx) {
    // Register in this order: an output names its tool, and an agent names both.
    // `?.` because older versions of Jnana have no `ctx.ai`.
    ctx.ai?.registerTool({
      id: 'vault_stats',
      label: 'Vault statistics',
      summary: 'Count the notes and words in the vault',
      description: 'Count the notes in the vault and the words in them.',
      parameters: { type: 'object', properties: {} },
      run: async (_args, run) => {
        // `run.notes` is the run's vault. It's absent without the `notes` permission.
        if (!run.notes) return 'This tool needs the notes permission.'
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
        const links = matches.filter((n) => n.title).map((n) => `- [[${n.title}]]`)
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

    ctx.ai?.registerAgent({
      id: 'digest-writer',
      name: 'Digest writer',
      icon: 'BookOpen',
      description: 'Gathers your notes on a topic into one linked note',
      instructions:
        'Find what the vault holds on the topic the user names, then call make_digest with that topic. ' +
        'If nothing matches, try a shorter or related word with search_notes before giving up.',
      // This plugin's tools by local id, Jnana's by name.
      tools: ['search_notes', 'vault_stats', 'make_digest'],
      outputs: ['digest'],
    })
  },
}

export default plugin
