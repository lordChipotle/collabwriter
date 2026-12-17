import { describe, expect, it } from 'vitest'
import { parseEmphasis, parseFountain, serializeFountain } from '../src/formats/fountain'
import { type Line, runsText } from '../src/formats/model'

const SAMPLE = `Title: Big Fish
Credit: Written by
Author: John August
Draft date: 5/1/2003
Contact:
    Somewhere St.
    john@example.com

FADE IN:

INT. KITCHEN - DAY

Sam pours coffee. It is *very* hot.

SAM
(quietly)
Morning.
Is anyone **up**?

ALEX (O.S.)
No.

.A FORCED HEADING

> SMASH CUT TO:

EXT. STREET - NIGHT

> THE END <
`

const shape = (lines: Line[]) => lines.map((l) => [l.kind, runsText(l.runs)])

describe('parseFountain', () => {
  const script = parseFountain(SAMPLE)

  it('reads the title page', () => {
    expect(script.titlePage).toMatchObject({
      title: 'Big Fish',
      credit: 'Written by',
      author: 'John August',
      draftDate: '5/1/2003',
      contact: 'Somewhere St.\njohn@example.com',
    })
  })

  it('recognises every element', () => {
    expect(shape(script.lines)).toEqual([
      ['action', 'FADE IN:'],
      ['scene', 'INT. KITCHEN - DAY'],
      ['action', 'Sam pours coffee. It is very hot.'],
      ['character', 'SAM'],
      ['parenthetical', '(quietly)'],
      ['dialogue', 'Morning.\nIs anyone up?'],
      ['character', 'ALEX (O.S.)'],
      ['dialogue', 'No.'],
      ['scene', 'A FORCED HEADING'],
      ['transition', 'SMASH CUT TO:'],
      ['scene', 'EXT. STREET - NIGHT'],
      ['centered', 'THE END'],
    ])
  })

  it('keeps emphasis', () => {
    expect(script.lines[2].runs).toEqual([{ text: 'Sam pours coffee. It is ' }, { text: 'very', italic: true }, { text: ' hot.' }])
    expect(script.lines[5].runs).toEqual([{ text: 'Morning.\nIs anyone ' }, { text: 'up', bold: true }, { text: '?' }])
  })

  it('ignores notes, boneyard, sections and synopses', () => {
    const parsed = parseFountain('# Act One\n\n= The setup.\n\nSam waits. [[fix this]]\n\n/* cut\nall of this */\n\nSam leaves.\n')
    expect(shape(parsed.lines)).toEqual([['action', 'Sam waits.'], ['action', 'Sam leaves.']])
  })

  it('does not mistake a script without a title page for one', () => {
    expect(shape(parseFountain('FADE IN:\n\nINT. ROOM - DAY\n').lines)).toEqual([['action', 'FADE IN:'], ['scene', 'INT. ROOM - DAY']])
  })
})

describe('parseEmphasis', () => {
  it('handles nesting and escapes', () => {
    expect(parseEmphasis('***both*** and _under_')).toEqual([{ text: 'both', bold: true, italic: true }, { text: ' and ' }, { text: 'under', underline: true }])
    expect(parseEmphasis('5 \\* 3 * 2')).toEqual([{ text: '5 * 3 * 2' }])
    expect(parseEmphasis('snake_case_name')).toEqual([{ text: 'snake_case_name' }])
  })
})

describe('serializeFountain', () => {
  it('round-trips', () => {
    const first = parseFountain(SAMPLE)
    const second = parseFountain(serializeFountain(first))
    expect(second.titlePage).toEqual(first.titlePage)
    expect(second.lines).toEqual(first.lines)
  })

  it('protects text that would be misread', () => {
    const out = serializeFountain({
      titlePage: { title: '', credit: '', author: '', source: '', draftDate: '', contact: '', copyright: '' },
      lines: [
        { kind: 'scene', runs: [{ text: 'the lobby' }] },
        { kind: 'character', runs: [{ text: 'McCoy' }] },
        { kind: 'dialogue', runs: [{ text: 'It costs 5 * 3.' }] },
        { kind: 'transition', runs: [{ text: 'fade out.' }] },
        { kind: 'action', runs: [{ text: 'INT. is how headings start.' }] },
      ],
    })
    expect(out).toBe('.THE LOBBY\n\nMCCOY\nIt costs 5 \\* 3.\n\n> FADE OUT.\n\n!INT. is how headings start.\n')
    expect(shape(parseFountain(out).lines)).toEqual([
      ['scene', 'THE LOBBY'],
      ['character', 'MCCOY'],
      ['dialogue', 'It costs 5 * 3.'],
      ['transition', 'FADE OUT.'],
      ['action', 'INT. is how headings start.'],
    ])
  })
})
