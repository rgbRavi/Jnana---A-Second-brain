// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { plural } from '../../../lib/plural'
import { findTool } from './toolRegistry'

const host = (url: string): string => {
  try { return new URL(url).host } catch { return url.slice(0, 60) }
}

/** A short human label for an agent step; the chip text in the chat and in run history. */
export function stepLabel(step: { tool: string; args?: Record<string, unknown>; result?: string }): string {
  const { tool } = step
  const a = step.args ?? {}
  const result = step.result ?? ''
  if (tool === 'rate_limit') return 'Waiting — rate limited'
  if (tool === 'web_search') {
    if (result.startsWith('Searched:')) return result.slice(0, 100)
    const k = result === 'No results.' ? 0 : (result.match(/^R\d+\. /gm) ?? []).length
    const query = String(a.query ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
    return `Searched: ${query}${k || result === 'No results.' ? ` (${plural(k, 'result')})` : ''}`
  }
  if (tool === 'read_page') {
    if (result.startsWith('Read page')) return result.slice(0, 100)
    const m = result.match(/<page n="(\d+)" url="([^"]*)"/)
    if (m) return `Read page ${m[1]} — ${host(m[2])}`
    if (typeof a.url === 'string' && a.url) return `Read ${host(a.url)}`
    if (a.result != null) return `Read result ${String(a.result)}`
    return tool
  }
  if (tool === 'save_file' && result.startsWith('Saved ')) return `Saved ${result.slice(6).replace(/\.$/, '').split(/[\\/]/).pop()}`
  const changed = tool === 'propose_edit' && result.match(/^Proposed a change to "(.*)" for review\.$/s)
  if (changed) return `Proposed a change: ${changed[1].slice(0, 48)}`
  const hint = String(a.query ?? a.note ?? a.title ?? a.from ?? '')
  // A plugin's model-facing name (com_acme_weather_forecast) means nothing to the user.
  const part = findTool(tool)
  const name = part && !part.id.startsWith('jnana.') ? part.label : tool
  return hint ? `${name}: ${hint.slice(0, 48)}` : name
}
