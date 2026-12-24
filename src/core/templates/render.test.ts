// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { escapePlaceholders, formatPattern, placeholdersIn, removePlaceholder, renamePlaceholder, renderTemplate } from './render'
import type { Answers, FieldType, TemplateField } from './template'

const f = (key: string, type: FieldType = 'text'): TemplateField => ({ key, label: key, type, required: false })
const now = new Date(2026, 11, 24, 9, 5)
const body = (b: string, a: Answers = {}, fields: TemplateField[] = []) => renderTemplate({ fields, title: 'T', body: b }, a, now).body

describe('renderTemplate', () => {
  it('fills fields and built-ins', () => {
    expect(body('{{ course }} on {{date:YYYY-MM-DD}} at {{time}}', { course: 'ML' }, [f('course')])).toBe('ML on 2026-12-24 at 09:05')
    expect(body('# {{title}}')).toBe('# T')
  })
  it('keeps a date answer on its own day in any time zone', () =>
    expect(body('{{d:D MMM YYYY}}', { d: '2026-12-24' }, [f('d', 'date')])).toBe('24 Dec 2026'))
  it('never reads an answer as syntax', () =>
    expect(body('{{a}}|{{b}}', { a: '{{date}}', b: '$& $1' }, [f('a'), f('b')])).toBe('{{date}}|$& $1'))
  it('leaves LaTeX and unknown keys alone, and unescapes', () => {
    expect(body('$\\frac{{a}}{b}$ x^{{2}}')).toBe('$\\frac{{a}}{b}$ x^{{2}}')
    expect(body('\\{{date}}')).toBe('{{date}}')
  })
  it('links a note in the body and names it in the title', () =>
    expect(renderTemplate({ fields: [f('n', 'note')], title: 'On {{n}}', body: '{{n}}' }, { n: { noteId: '1', title: 'Inertia' } }, now))
      .toEqual({ title: 'On Inertia', body: '[[Inertia]]', caret: null }))
  it('embeds a file by its kind', () => {
    expect(body('{{p.name}} {{p}}', { p: { file: 'u.pdf', name: 'Attention.pdf' } }, [f('p', 'file')])).toBe('Attention ![pdf](jnana-asset://u.pdf)')
    expect(body('{{p}}', { p: { file: 'u.mp4', name: 'a.mp4' } }, [f('p', 'file')])).toBe('![video](jnana-asset://u.mp4)')
    expect(body('{{p}}', { p: { file: 'u.png', name: 'a.png' } }, [f('p', 'file')])).toBe('![a.png](jnana-asset://u.png)')
  })
  it('gives the first cursor and removes the rest', () =>
    expect(renderTemplate({ fields: [], title: 'T', body: 'a\r\nb{{cursor}}c{{cursor}}' }, {}, now)).toEqual({ title: 'T', body: 'a\nbc', caret: 3 }))
  it('puts the caret after longer replacements', () =>
    expect(renderTemplate({ fields: [f('a')], title: 'T', body: '{{a}}|{{cursor}}' }, { a: 'longanswer' }, now).caret).toBe(11))
  it('tidies a title with an empty field', () => {
    const t = { fields: [f('course'), f('number', 'number')], title: '{{course}} — Lecture {{number}}', body: '' }
    expect(renderTemplate(t, { number: 7 }, now).title).toBe('Lecture 7')
    expect(renderTemplate(t, { course: 'ML' }, now).title).toBe('ML — Lecture')
  })
})

describe('placeholders', () => {
  it('renames, removes and escapes placeholders', () => {
    expect(renamePlaceholder('{{a}} {{ a:YYYY }} {{a.name}} \\{{a}} {{ab}}', 'a', 'z')).toBe('{{z}} {{z:YYYY}} {{z.name}} \\{{a}} {{ab}}')
    expect(removePlaceholder('x {{a}} {{ab}}', 'a')).toBe('x  {{ab}}')
    expect(body(escapePlaceholders('{{date}} \\{{x}}'))).toBe('{{date}} \\{{x}}')
    expect(placeholdersIn('{{b}} {{a.name}} {{b}} \\{{c}}')).toEqual(['b', 'a'])
  })
  it('formats every token and keeps [text]', () =>
    expect(formatPattern(new Date(2026, 0, 4, 15, 7, 9), 'dddd ddd DD MMMM MM M YY [Day] h hh H mm ss A'))
      .toBe('Sunday Sun 04 January 01 1 26 Day 3 03 15 07 09 PM'))
})
