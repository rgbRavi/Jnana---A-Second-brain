// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { BUILTIN_TEMPLATES, orderFor } from './builtins'
import { placeholdersIn } from './render'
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

  it('puts the templates for a workspace kind first', () => {
    expect(orderFor(BUILTIN_TEMPLATES, 'course').slice(0, 4).map((t) => t.id))
      .toEqual(['builtin:lecture', 'builtin:assignment', 'builtin:exam-review', 'builtin:lab-report'])
    expect(orderFor(BUILTIN_TEMPLATES, null)).toEqual(BUILTIN_TEMPLATES)
  })
})
