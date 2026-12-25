// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { BUILTIN_TEMPLATES, orderFor } from './builtins'
import { countSections, placeholdersIn, renderTemplate } from './render'
import { validateTemplate } from './template'

describe('built-in templates', () => {
  it.each(BUILTIN_TEMPLATES.map((t) => [t.name, t] as const))('%s is sound', (_name, t) => {
    expect(validateTemplate(t)).toEqual({ ok: true, template: t })
    const used = placeholdersIn(`${t.title} ${t.body}`)
    const keys = t.fields.map((f) => f.key)
    expect(used).toEqual(expect.arrayContaining(keys))
    expect(used.filter((k) => !keys.includes(k) && !['title', 'date', 'time', 'cursor'].includes(k))).toEqual([])
    expect(t.body.split('{{cursor}}')).toHaveLength(2)
  })

  it('names a week by the day it is rendered for, after Daily', () => {
    const at = BUILTIN_TEMPLATES.findIndex((t) => t.id === 'builtin:daily')
    expect(BUILTIN_TEMPLATES.slice(at + 1, at + 3).map((t) => t.id)).toEqual(['builtin:weekly', 'builtin:monthly'])
    expect(renderTemplate(BUILTIN_TEMPLATES[at + 1], {}, new Date(2026, 11, 21)).title).toBe('Week of 2026-12-21')
  })

  it('has a Concept template that AI writes, first in a knowledge base', () => {
    const concept = orderFor(BUILTIN_TEMPLATES, 'kb')[0]
    expect(concept.id).toBe('builtin:concept')
    expect(countSections(concept.body)).toBe(5)
    expect(concept.body).toBe(`**Concept:** {{concept}}

{{cursor}}

## Definition

<<ai: Define {{concept}} in two or three plain sentences.>>

## Intuition

<<ai: Explain the idea behind {{concept}} with an everyday comparison.>>

## Example

<<ai: Work through one short, concrete example of {{concept}}.>>

## Pitfalls

<<ai: List two or three common mistakes about {{concept}}.>>

## Sources

<<ai: List the sources you used, by title and site. If you used none, write: None yet.>>
`)
  })

  it('gives Lab report a results table under its heading', () => {
    const lab = BUILTIN_TEMPLATES.find((t) => t.id === 'builtin:lab-report')!
    expect(lab.fields.find((f) => f.key === 'results')).toMatchObject({ type: 'table', columns: ['Measurement', 'Value', 'Unit', 'Notes'] })
    expect(lab.body.split('## Results\n\n{{results}}\n')).toHaveLength(2)
    expect(lab.body).not.toContain('**Results:**')
  })

  it('leaves the other bodies as they were', () => {
    expect(BUILTIN_TEMPLATES[0].body).toBe(`**Course:** {{course}}
**Number:** {{number}}
**Date:** {{on}}
**Topic:** {{topic}}

## Key ideas

{{cursor}}

## Notes


## Questions


## Summary

`)
  })

  it('puts the templates for a workspace kind first', () => {
    expect(orderFor(BUILTIN_TEMPLATES, 'course').slice(0, 4).map((t) => t.id))
      .toEqual(['builtin:lecture', 'builtin:assignment', 'builtin:exam-review', 'builtin:lab-report'])
    expect(orderFor(BUILTIN_TEMPLATES, null)).toEqual(BUILTIN_TEMPLATES)
  })
})
