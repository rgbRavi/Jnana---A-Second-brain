// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// A plugin's section of the agent editor: form fields it describes as data, at most one section
// per plugin. The values are saved on the agent under extras[pluginId].

import type { PluginSettingField } from '../../../lib/pluginApi'
import type { AgentDefinition } from './agents'

export interface EditorSection { pluginId: string; title: string; source: string; fields: PluginSettingField[] }

const registry: EditorSection[] = []

export const listEditorSections = (): EditorSection[] => [...registry]

export function registerEditorSection(s: EditorSection): () => void {
  if (registry.some((x) => x.pluginId === s.pluginId)) throw new Error(`Editor section already registered: ${s.pluginId}`)
  registry.push(s)
  return () => {
    const i = registry.indexOf(s)
    if (i >= 0) registry.splice(i, 1)
  }
}

/** Is `v` the kind of value the field holds? */
export const fits = (f: PluginSettingField, v: unknown): v is string | number | boolean =>
  f.type === 'toggle' ? typeof v === 'boolean'
    : f.type === 'number' ? Number.isFinite(v)
      : f.type === 'select' ? !!f.options?.some((o) => o.value === v)
        : typeof v === 'string'

/** Saved values for the section's fields, defaults filled in (a select without one
 *  starts at its first option); wrong types and unknown options fall back to the default, and numbers are kept inside the field's range. */
export function sectionValues(s: EditorSection, extras: AgentDefinition['extras']): Record<string, string | number | boolean> {
  const saved = extras?.[s.pluginId]
  return Object.fromEntries(s.fields.map((f) => {
    const v = saved?.[f.key]
    if (typeof v === 'number' && fits(f, v)) return [f.key, Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, v))]
    return [f.key, fits(f, v) ? v : f.default ?? (f.type === 'toggle' ? false : f.type === 'number' ? (f.min ?? 0) : f.type === 'select' ? (f.options?.[0]?.value ?? '') : '')]
  }))
}
