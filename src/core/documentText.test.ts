// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import { documentXmlToText } from './documentText'

const docx = (body: string) =>
  `<w:document xmlns:w="w" xmlns:mc="mc"><w:body>${body}<w:sectPr/></w:body></w:document>`
const p = (text: string, props = '') => `<w:p>${props && `<w:pPr>${props}</w:pPr>`}<w:r><w:t>${text}</w:t></w:r></w:p>`
const item = (text: string, level: number) => p(text, `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr>`)

const odt = (body: string) =>
  `<office:document-content xmlns:office="o" xmlns:text="t" xmlns:table="b"><office:body><office:text>${body}</office:text></office:body></office:document-content>`

describe('documentXmlToText', () => {
  it('reads DOCX paragraphs, lists and tables', () => {
    const cell = (t: string) => `<w:tc>${p(t)}</w:tc>`
    const table = `<w:tbl><w:tr>${cell('a')}${cell('b')}</w:tr><w:tr>${cell('1')}<w:sdt><w:sdtContent>${cell('2')}</w:sdtContent></w:sdt></w:tr></w:tbl>`
    expect(documentXmlToText(docx(p('Title &amp; more') + p('') + item('one', 0) + item('sub', 1) + p('End') + table))).toBe(
      'Title & more\n\n- one\n  - sub\n\nEnd\n\na | b\n1 | 2',
    )
  })

  it('keeps tabs and breaks, and drops deleted text, field codes and the text-box duplicate', () => {
    const body =
      '<w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr>' +
      '<w:r><w:t xml:space="preserve">A </w:t><w:tab/><w:t>B</w:t><w:br/><w:t>C</w:t></w:r>' +
      '<w:del><w:r><w:delText>gone</w:delText></w:r></w:del><w:r><w:instrText>PAGE</w:instrText></w:r>' +
      '<mc:AlternateContent><mc:Choice><w:r><w:t>!</w:t></w:r></mc:Choice><mc:Fallback><w:r><w:t>!</w:t></w:r></mc:Fallback></mc:AlternateContent></w:p>'
    expect(documentXmlToText(docx(body))).toBe('A \tB\nC!')
  })

  it('reads ODT headings, spans, lists and tables', () => {
    const body =
      '<text:h>Head</text:h><text:p>One\n <text:span>two</text:span><text:s text:c="2"/>three</text:p>' +
      '<text:list><text:list-item><text:p>x</text:p><text:list><text:list-item><text:p>y</text:p></text:list-item></text:list></text:list-item></text:list>' +
      '<table:table><table:table-row><table:table-cell><text:p>a</text:p></table:table-cell><table:table-cell><text:p>b</text:p></table:table-cell></table:table-row></table:table>'
    expect(documentXmlToText(odt(body))).toBe('Head\n\nOne two  three\n\n- x\n  - y\na | b')
  })

  it('rejects XML that will not parse', () => {
    expect(() => documentXmlToText('<w:document>')).toThrow()
  })
})
