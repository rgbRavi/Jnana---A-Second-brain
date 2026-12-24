// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import { listEditorSections, registerEditorSection, sectionValues, type EditorSection } from './editorSections'

const section: EditorSection = {
  pluginId: 'com.acme', title: 'Acme', source: 'Acme',
  fields: [
    { key: 'on', label: 'On', type: 'toggle' },
    { key: 'city', label: 'City', type: 'text', default: 'Pune' },
    { key: 'unit', label: 'Unit', type: 'select', default: 'c', options: [{ value: 'c', label: 'C' }, { value: 'f', label: 'F' }] },
    { key: 'days', label: 'Days', type: 'number', min: 1, max: 7 },
  ],
}

describe('editor sections', () => {
  it('keeps one section per plugin until it is removed', () => {
    const off = registerEditorSection(section)
    expect(listEditorSections()).toEqual([section])
    expect(() => registerEditorSection({ ...section, title: 'Other' })).toThrow()
    off()
    expect(listEditorSections()).toEqual([])
  })

  it('fills in the defaults', () => {
    expect(sectionValues(section, undefined)).toEqual({ on: false, city: 'Pune', unit: 'c', days: 1 })
  })

  it('a select without a default starts at its first option', () => {
    const s = { ...section, fields: [{ key: 'unit', label: 'Unit', type: 'select' as const, options: [{ value: 'c', label: 'C' }] }] }
    expect(sectionValues(s, undefined)).toEqual({ unit: 'c' })
  })

  it("reads this plugin's saved values only", () => {
    const extras = { 'com.acme': { on: true, city: '', unit: 'f', days: 3, stray: 'x' }, 'com.other': { city: 'Goa' } }
    expect(sectionValues(section, extras)).toEqual({ on: true, city: '', unit: 'f', days: 3 })
  })

  it('falls back to the default for a wrong type or an unknown option', () => {
    expect(sectionValues(section, { 'com.acme': { on: 'yes', city: 4, unit: 'k', days: '3' } })).toEqual({ on: false, city: 'Pune', unit: 'c', days: 1 })
  })

  it('keeps a saved number inside the range', () => {
    expect(sectionValues(section, { 'com.acme': { days: 99 } }).days).toBe(7)
    expect(sectionValues(section, { 'com.acme': { days: -3 } }).days).toBe(1)
  })
})
