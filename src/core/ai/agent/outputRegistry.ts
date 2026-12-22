// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// One registry of agent outputs: what an agent can hand the user (notes, files, ...). Each names the tool that produces it.

export type PreviewSpec =
  | { type: 'markdown'; text: string }
  | { type: 'fields'; rows: { label: string; value: string }[] }
  | { type: 'noteView' }
export type MaybePromise<T> = T | Promise<T>
export type Validated = { ok: true; value: unknown } | { ok: false; error: string }

export interface OutputPart {
  id: string
  /** editor copy, plural */
  label: string
  /** one line under the toggle */
  summary: string
  /** lucide name */
  icon: string
  /** the tool that produces it */
  tool: string
  storage: { note: string | null } | 'item' | 'action'
  /** items only */
  validate?(payload: unknown): MaybePromise<Validated>
  preview?(value: unknown): MaybePromise<PreviewSpec>
  approve?(value: unknown): Promise<void>
  /** the plugin's name; absent for Jnana's own */
  source?: string
}

export const OUTPUT_CAP = 5

const registry: OutputPart[] = []

export function registerOutput(part: OutputPart): () => void {
  if (registry.some((o) => o.id === part.id)) throw new Error(`Output already registered: ${part.id}`)
  registry.push(part)
  return () => {
    const i = registry.indexOf(part)
    if (i >= 0) registry.splice(i, 1)
  }
}

export const findOutput = (id: string): OutputPart | undefined => registry.find((o) => o.id === id)
export const listOutputs = (): OutputPart[] => [...registry]
export const outputForTool = (tool: string): OutputPart | undefined => registry.find((o) => o.tool === tool)

registerOutput({ id: 'jnana.note', label: 'Notes', summary: 'Write notes for you to review', icon: 'FileText', tool: 'create_note', storage: { note: null } })
registerOutput({ id: 'jnana.file', label: 'Files on your computer', summary: 'Save files into folders you allow', icon: 'FileCode', tool: 'save_file', storage: 'action' })
