// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Asks the user's model to draft a form-made tool from a plain-language description, or to
// revise the one in the form. Never saves: the caller shows the result in the form.
// The reply is untrusted: a draft never turns `local` on, never names a program, its options
// or folder, and never carries a key.

import type { AiConfig } from '../../../types'
import { getChatProvider } from '../provider'
import { validateUserTool, type UserTool } from './userTools'

const BAD_REPLY = "The model didn't return a tool. Try again or rephrase."

const SYSTEM = `You design tools that the AI agents in a note-taking app can use. Given the user's description, reply with ONLY one JSON object, no prose and no code fences, of this shape:
{"name": string (max 40 chars), "description": string (what it does, max 500 chars), "fields": [{"name": small letters, numbers and _, "description": string, "type": "text"|"number", "required": boolean}] (what the agent fills in, max 10), "action": one of the two below}
A web service: {"kind": "web", "method": "GET"|"POST"|"PUT"|"PATCH"|"DELETE", "url": string, "headers": [{"name": string, "value": string}], "body": string (JSON text, or "" for none; always "" for GET), "auth": {"in": "header"|"query", "name": string, "prefix": string (such as "Bearer ", or "")} (only when the service needs a key)}
A program on the user's computer: {"kind": "program", "input": "json"|"text" (what it reads on standard input; "text" takes exactly one field), "timeoutSec": integer 1-300}
Put {field_name} where a value goes, in the address after the site or inside a string of the body. Every field of a web tool must be used that way, and nothing else may be written in braces.
Use only services whose address you are sure of. Never write a key, token or password anywhere; when a key is needed, give "auth" and say in the description that a key is needed.
For a program, never name the program, its options or a folder: the user chooses them.
When given a current tool, revise it as the user asks: keep its kind and everything they did not ask to change, and reply with the whole updated tool.`

/** A header, address parameter or body property that holds a secret by its name. */
const KEY_NAME = /authorization|cookie|secret|passw|token(?!s)|api[-_]?key|(^|[-_])(key|auth|sig)$/i
/** Prefixes that are a scheme word, so can't be a secret. */
const SCHEME = /^(?:(?:Bearer|Token|Basic|ApiKey|Api-Key|Key|Bot)[ =]?)?$/i
const BLANK_ONLY = /^(\{\w+\})?$/

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const site = (url: string) => { try { return new URL(url).origin } catch { return undefined } }

/** A web action picked field by field, with anything that looks like a key taken out.
 *  `ownPrefix` is the user's own, which is kept even if unusual. */
function withoutKeys(a: Record<string, unknown>, ownPrefix?: string) {
  let auth: { in: 'header' | 'query'; name: string; prefix: string } | undefined
  if (a.auth) {
    const k = obj(a.auth)
    const prefix = str(k.prefix)
    auth = { in: k.in === 'query' ? 'query' : 'header', name: str(k.name), prefix: prefix === ownPrefix || SCHEME.test(prefix) ? prefix : '' }
  }

  const headers = list(a.headers)
    .map((x) => ({ name: str(obj(x).name), value: str(obj(x).value) }))
    .filter(({ name, value }) => {
      if (!KEY_NAME.test(name.trim())) return true
      const scheme = /^(Bearer|Token|Basic) /i.exec(value)?.[0] ?? ''
      auth ??= { in: 'header', name: name.trim(), prefix: scheme }
      return false
    })

  // by hand: URL would encode the {blanks}
  let url = str(a.url)
  const parts = /^([^?#]*)\?([^#]*)(.*)$/s.exec(url)
  if (parts) {
    const [, base, query, hash] = parts
    const kept = query.split('&').filter((p) => {
      const [name, ...value] = p.split('=')
      if (!KEY_NAME.test(name) || BLANK_ONLY.test(value.join('='))) return true
      auth ??= { in: 'query', name, prefix: '' }
      return false
    })
    url = base + (kept.length ? `?${kept.join('&')}` : '') + hash
  }

  let body = a.body && typeof a.body === 'object' ? JSON.stringify(a.body) : str(a.body)
  try {
    let found = false
    const clean = JSON.parse(body, (k, v) => {
      if (typeof v !== 'string' || !KEY_NAME.test(k) || BLANK_ONLY.test(v)) return v
      found = true
      return ''
    })
    if (found) body = JSON.stringify(clean)
  } catch { /* empty, or not JSON: the check says so */ }

  return { kind: 'web' as const, method: str(a.method), url, headers, body, ...(auth && { auth }) }
}

/** With `current`, the model revises that tool instead of starting over. A program draft comes
 *  back with an empty `program` unless `current` has one: the form asks for it. */
export async function draftUserTool(description: string, config: AiConfig, current?: UserTool): Promise<ReturnType<typeof validateUserTool>> {
  const own = current?.action
  const ownWeb = own?.kind === 'web' ? own : undefined
  const ownProgram = own?.kind === 'program' ? own : undefined

  let prompt = description
  if (current) {
    // by name: `current` may carry more, and a program's path and options stay here
    const action = ownWeb
      ? withoutKeys({ ...ownWeb }, ownWeb.auth?.prefix)
      : { kind: 'program', input: ownProgram?.input, timeoutSec: ownProgram?.timeoutSec }
    const { name, fields } = current
    prompt = `Current tool:\n${JSON.stringify({ name, description: current.description, fields, action })}\n\nChange requested:\n${description}`
  }
  const reply = await getChatProvider(config).complete(prompt, { system: SYSTEM, temperature: 0.2 })

  let raw: Record<string, unknown>
  try {
    raw = obj(JSON.parse(reply.match(/\{[\s\S]*\}/)?.[0] ?? ''))
  } catch {
    return { ok: false, errors: [BAD_REPLY] }
  }
  const a = obj(raw.action)
  const kind = own?.kind ?? a.kind
  if (a.kind !== kind || (kind !== 'web' && kind !== 'program')) return { ok: false, errors: [BAD_REPLY] }

  const program = ownProgram?.program ?? ''
  let action
  if (kind === 'web') {
    const web = withoutKeys(a, ownWeb?.auth?.prefix)
    const local = !!ownWeb?.local && site(ownWeb.url) !== undefined && site(ownWeb.url) === site(web.url)
    action = { ...web, local }
  } else {
    action = {
      kind,
      // a stand-in so the rest can be checked; taken out again below
      program: program || 'unchosen',
      args: ownProgram?.args ?? [],
      folder: ownProgram?.folder ?? '',
      input: a.input ?? ownProgram?.input,
      timeoutSec: a.timeoutSec ?? ownProgram?.timeoutSec ?? 60,
    }
  }

  const result = validateUserTool({ id: current?.id ?? '', name: raw.name, description: raw.description, fields: raw.fields, action })
  if (result.ok && result.tool.action.kind === 'program') result.tool.action.program = program
  return result
}
