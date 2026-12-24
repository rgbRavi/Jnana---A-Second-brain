// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { noteFromArgs, templateParams } from './agentTemplate'
import type { NoteTemplate } from './template'

const t: NoteTemplate = {
  id: 'user:1', version: 1, source: 'user', name: 'Lab', icon: 'x', description: '',
  fields: [
    { key: 'course', label: 'Course', type: 'text', required: true },
    { key: 'year', label: 'Year', type: 'number', required: false },
    { key: 'on', label: 'Date', type: 'date', required: true, default: 'today' },
    { key: 'kind', label: 'Kind', type: 'choice', required: false, options: ['Essay', 'Story'] },
    { key: 'main_text', label: 'Related', type: 'note', required: false },
    { key: 'paper', label: 'PDF', type: 'file', required: true },
  ],
  title: '{{course}} lab',
  body: 'On {{on:YYYY-MM-DD}} {{main_text}} {{paper}}\n<<ai: Sum up {{course}}>>\n{{cursor}}\nend',
}
const now = new Date(2026, 11, 24)
const find = (wanted: string) => (wanted === 'Heat' || wanted === 'n1' ? { id: 'n1', title: 'Heat' } : wanted === 'n2' ? { id: 'n2', title: 'Untitled' } : undefined)
const ok = { course: 'ML', section_1: 'Summed.' }
const from = (args: Record<string, unknown>, template = t) => noteFromArgs(template, args, find, now)

describe('templateParams', () => {
  it('asks for each field, section and the main text, but no file', () => {
    const p = templateParams(t)
    expect(Object.keys(p.properties)).toEqual(['course', 'year', 'on', 'kind', 'main_text', 'section_1', 'main_text_2', 'title', 'tags'])
    expect(p.properties).toMatchObject({
      course: { type: 'string', description: 'Course' },
      year: { type: 'number', description: 'Year' },
      on: { type: 'string', description: 'Date (YYYY-MM-DD)' },
      kind: { type: 'string', enum: ['Essay', 'Story'] },
      main_text: { type: 'string', description: 'Related: Title of an existing note' },
      section_1: { type: 'string', description: 'Sum up {{course}}' },
      title: { type: 'string', description: "Leave out to use the template's own title. Give one only if that title is taken." },
      tags: { type: 'array', items: { type: 'string' } },
    })
    expect(p.required).toEqual(['course', 'section_1'])
    expect(p.mainText).toBe('main_text_2')
    expect(p.sections).toEqual(['section_1'])
  })

  it('requires the main text only when there is nothing else to give', () => {
    const bare = { ...t, fields: [], body: 'x' }
    expect(templateParams(bare).required).toEqual(['main_text'])
    expect(from({}, bare)).toEqual({ ok: false, error: 'main_text is required.' })
  })
})

describe('noteFromArgs', () => {
  it('renders the note and keeps the answers', () =>
    expect(from({ ...ok, year: '2026', kind: 'story', main_text: 'Heat', main_text_2: 'More.' })).toEqual({
      ok: true,
      title: 'ML lab',
      content: 'On 2026-12-24 [[Heat]] \nSummed.\nMore.\nend',
      answers: { course: 'ML', year: 2026, on: '2026-12-24', kind: 'Story', main_text: { noteId: 'n1', title: 'Heat' } },
    }))

  it('takes a given title, also for {{title}} in the body', () =>
    expect(from({ title: 'Other', main_text: 'm' }, { ...t, fields: [], body: '# {{title}}' })).toMatchObject({ ok: true, title: 'Other', content: '# Other\n\nm' }))

  it.each([
    [{ on: '2026-02-30' }, 'on must be a date, YYYY-MM-DD.'],
    [{ year: 'abc' }, 'year must be a number.'],
    [{ kind: 'Poem' }, 'kind must be one of: Essay, Story.'],
    [{ main_text: 'Nope' }, 'main_text must be the title of an existing note.'],
    [{ main_text: 'n2' }, 'main_text must be the title of an existing note.'],
    [{ course: ' ' }, 'course is required.'],
    [{ section_1: ' ' }, 'section_1 is required.'],
    [{ course: undefined, year: 'abc' }, 'course is required; year must be a number.'],
  ])('refuses %j', (bad, error) => expect(from({ ...ok, ...bad })).toEqual({ ok: false, error }))

  it('keeps an argument as text, and puts main text at the end without a cursor', () => {
    const r = from({ ...ok, course: '{{date}} <<ai: x>>', main_text_2: '{{time}}' }, { ...t, body: '{{course}}\n<<ai: s>>\n' })
    expect(r).toMatchObject({ ok: true, content: '{{date}} <<ai: x>>\nSummed.\n\n{{time}}' })
  })
})
