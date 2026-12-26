// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { composeSections, countSections, escapePlaceholders, formatPattern, placeholderCalls, placeholdersIn, removePlaceholder, renamePlaceholder, renderTemplate, tableText, UNFILLED } from './render'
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
      .toEqual({ title: 'On Inertia', body: '[[Inertia]]', caret: null, sections: [] }))
  it('embeds a file by its kind', () => {
    expect(body('{{p.name}} {{p}}', { p: { file: 'u.pdf', name: 'Attention.pdf' } }, [f('p', 'file')])).toBe('Attention ![pdf](jnana-asset://u.pdf)')
    expect(body('{{p}}', { p: { file: 'u.mp4', name: 'a.mp4' } }, [f('p', 'file')])).toBe('![video](jnana-asset://u.mp4)')
    expect(body('{{p}}', { p: { file: 'u.png', name: 'a.png' } }, [f('p', 'file')])).toBe('![a.png](jnana-asset://u.png)')
  })
  it('gives the first cursor and removes the rest', () =>
    expect(renderTemplate({ fields: [], title: 'T', body: 'a\r\nb{{cursor}}c{{cursor}}' }, {}, now)).toEqual({ title: 'T', body: 'a\nbc', caret: 3, sections: [] }))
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

describe('AI sections', () => {
  const ai = (b: string, a: Answers = {}, fields: TemplateField[] = []) => renderTemplate({ fields, title: 'T', body: b }, a, now)

  it('reports AI sections and fills their placeholders', () =>
    expect(ai('## S\n<<ai: Sum up {{topic}}>>\nend', { topic: 'heat' }, [f('topic')])).toEqual({
      title: 'T', body: `## S\n${UNFILLED}\nend`, caret: null, sections: [{ at: 5, instruction: 'Sum up heat' }],
    }))
  it('never makes a section out of an answer', () => {
    const r = ai('{{a}} <<ai: use {{a}}>>', { a: 'x >> <<ai: leak>>' }, [f('a')])
    expect(r.body).toBe(`x >> <<ai: leak>> ${UNFILLED}`)
    expect(r.sections).toEqual([{ at: 18, instruction: 'use x >> <<ai: leak>>' }])
  })
  it('leaves what is not a section alone', () => {
    for (const s of ['<<ai: >>', '<<ai: open', 'cout << a >> b', `<<ai: ${'x'.repeat(1001)}>>`]) expect(ai(s)).toMatchObject({ body: s, sections: [] })
    expect(ai('\\<<ai: x>>')).toMatchObject({ body: '<<ai: x>>', sections: [] })
    expect(ai('<<ai: open\n<<ai: ok>>').sections.map((s) => s.instruction)).toEqual(['ok'])
  })
  it('puts results in place and moves the caret', () => {
    const r = ai('<<ai: a>>|{{cursor}}|<<ai: b>>|<<ai: c>>')
    expect(composeSections(r.body, r.sections, ['one', undefined, ''], r.caret)).toEqual({ body: `one||${UNFILLED}|`, caret: 4 })
  })
  it('sets no caret from inside an instruction, and leaves a title alone', () => {
    expect(ai('<<ai: a{{cursor}}b>>')).toMatchObject({ caret: null, sections: [{ at: 0, instruction: 'ab' }] })
    expect(renderTemplate({ fields: [], title: '<<ai: x>>', body: '' }, {}, now)).toMatchObject({ title: '<<ai: x>>', sections: [] })
  })
  it('renames inside an instruction and escapes sections', () => {
    expect(renamePlaceholder('<<ai: {{a}}>>', 'a', 'b')).toBe('<<ai: {{b}}>>')
    expect(ai(escapePlaceholders('<<ai: {{a}}>>'))).toMatchObject({ body: '<<ai: {{a}}>>', sections: [] })
    expect(countSections('<<ai: x>> \\<<ai: y>>')).toBe(1)
  })
})

describe('tables', () => {
  const F = '```'
  const ai = (b: string, a: Answers = {}, fields: TemplateField[] = []) => renderTemplate({ fields, title: 'T', body: b }, a, now)
  const r = { columns: ['A', 'B'], rows: [['1', 'x, y'], ['', '']] }
  const printed = `${F}table\nA,B\n1,"x, y"\n${F}`
  it('prints a table on lines of its own', () => {
    expect(body('## R\n\n{{r}}\n', { r }, [f('r', 'table')])).toBe(`## R\n\n${printed}\n`)
    expect(body('**R:** {{r}} end', { r }, [f('r', 'table')])).toBe(`**R:** \n\n${printed}\n\n end`)
    expect(body('a{{r}}b', { r: { columns: ['A'], rows: [['']] } }, [f('r', 'table')])).toBe('ab')
    expect(body('{{r}}', { r: { columns: ['A'], rows: [[`x${F}y`]] } }, [f('r', 'table')])).toBe(`${F}table\nA\nx'''y\n${F}`)
  })
  it('counts an AI section on the same line as text', () =>
    expect(body('<<ai: a>>{{r}}', { r }, [f('r', 'table')])).toBe(`${UNFILLED}\n\n${printed}`))
  it('gives AI a table as Markdown', () =>
    expect(ai('<<ai: Explain {{r}}>>', { r }, [f('r', 'table')]).sections[0].instruction).toBe('Explain \n\n| A | B |\n| --- | --- |\n| 1 | x, y |'))
  it('moves a list to its own line, and leaves a paragraph', () => {
    const n = [f('n', 'longtext')]
    expect(body('**N:** {{n}}', { n: '- a\n- b' }, n)).toBe('**N:** \n\n- a\n- b')
    expect(body('**N:** {{n}}', { n: 'one\n\ntwo' }, n)).toBe('**N:** one\n\ntwo')
    expect(body('[c:red]{{n}}[/c]', { n: 'late' }, n)).toBe('[c:red]late[/c]')
  })
  it('keeps an answer inside its cell, and the options of the block', () =>
    expect(body(`${F}table header=indigo w=8,8\nName,{{a}}\n"{{b}}",2\n${F}`, { a: 'x, "y"', b: `l1\nl2${F}` }, [f('a'), f('b')]))
      .toBe(`${F}table header=indigo w=8,8\nName,"x, ""y"""\n"l1\nl2'''",2\n${F}`))
  it('copies a table without placeholders byte for byte', () => {
    const plain = `${F}table\na,b\n1\n${F}`
    expect(body(plain)).toBe(plain)
  })
  it('finds no caret and no section in a table', () => {
    expect(ai(`${F}table\n{{cursor}}a\n${F}|{{cursor}}`)).toMatchObject({ body: `${F}table\na\n${F}|`, caret: 15 })
    const t = `${F}table\n<<ai: x>>,{{a}}\n${F}\n<<ai: y>>`
    expect(ai(t, { a: '1' }, [f('a')])).toMatchObject({ body: `${F}table\n<<ai: x>>,1\n${F}\n${UNFILLED}`, sections: [{ at: 25, instruction: 'y' }] })
    expect(countSections(t)).toBe(1)
    expect(countSections(tableText(t))).toBe(1)
  })
  it('never reads a table in an answer as template text', () => {
    const a = `${F}table\n{{date}}\n${F}`
    expect(body('{{a}}', { a }, [f('a')])).toBe(a)
  })
  it('gives a note saved as a template back as written', () => {
    const note = `${F}table\n<<ai: x>>,{{date}}\n${F}`
    expect(body(escapePlaceholders(note))).toBe(note)
  })
})

describe('plugin placeholders', () => {
  const r = (body: string, resolved: Record<string, string>, fields: TemplateField[] = [], answers: Answers = {}) =>
    renderTemplate({ title: '', body, fields }, answers, new Date(2026, 11, 25), resolved).body

  it('fills one like an answer', () => {
    expect(r('{{w:Paris}} {{w}} \\{{w}}', { 'w:Paris': '{{date}} <<ai: x>>' })).toBe('{{date}} <<ai: x>> {{w}} {{w}}')
    expect(r('{{w}}', { w: 'plugin' }, [{ key: 'w', label: 'W', type: 'text', required: false }], { w: 'mine' })).toBe('mine')
    expect(r('{{date}}', { date: 'x' })).not.toBe('x')
    expect(r('{{constructor}} {{w.name}}', { w: 'x' })).toBe('{{constructor}} {{w.name}}')
    expect(r('```table\na,{{w}}\n```', { w: 'x, y' })).toBe('```table\na,"x, y"\n```')
  })

  it('collapses spaces in a title and lists each call once', () => {
    expect(renderTemplate({ title: 'A {{w}}', body: '', fields: [] }, {}, new Date(), { w: 'b\n  c' }).title).toBe('A b c')
    expect(placeholderCalls('{{w}} {{ w }} {{w:a}} \\{{x}} {{y.name}}')).toEqual([{ name: 'w', text: '' }, { name: 'w', text: 'a' }])
  })
})
