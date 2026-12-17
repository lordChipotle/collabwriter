import { describe, expect, it } from 'vitest'
import { type Kind, KINDS } from '../src/editor/kinds'
import { type MeasuredBlock, formatEighths, paginate } from '../src/editor/paginate'
import { wrapText } from '../src/editor/wrap'

const block = (kind: Kind, text: string): MeasuredBlock => ({ kind, text, lines: wrapText(text, KINDS[kind].width) })
/** A block of `n` lines, each a full-width word so it wraps predictably. */
const tall = (kind: Kind, n: number): MeasuredBlock => block(kind, Array.from({ length: n }, () => 'x'.repeat(KINDS[kind].width)).join(' '))

/** Every line of every block must be placed exactly once, in order, without overflowing a page. */
function check(blocks: MeasuredBlock[], L: number) {
  const result = paginate(blocks, L)
  const seen = blocks.map(() => 0)
  for (const page of result.pages) {
    expect(page.rows).toBeLessThanOrEqual(L)
    let row = page.contd ? 1 : 0
    for (const chunk of page.chunks) {
      expect(chunk.row).toBeGreaterThanOrEqual(row)
      expect(chunk.fromLine).toBe(seen[chunk.block])
      seen[chunk.block] = chunk.toLine
      row = chunk.row + (chunk.toLine - chunk.fromLine)
    }
    if (page.moreRow !== null) expect(page.moreRow).toBe(row)
  }
  blocks.forEach((b, i) => expect(seen[i]).toBe(b.lines.length))
  expect(result.breaks.length).toBe(result.pages.length - 1)
  return result
}

describe('paginate', () => {
  it('puts a short script on one page with standard spacing', () => {
    const result = check([
      block('scene', 'INT. KITCHEN - DAY'),
      block('action', 'Sam pours coffee.'),
      block('character', 'SAM'),
      block('parenthetical', '(quietly)'),
      block('dialogue', 'Morning.'),
      block('action', 'Nobody answers.'),
    ], 54)
    expect(result.pages).toHaveLength(1)
    // scene(0) · blank · action(2) · blank · character(4) · paren(5) · dialogue(6) · blank · action(8)
    expect(result.blockRow).toEqual([0, 2, 4, 5, 6, 8])
    expect(result.pages[0].rows).toBe(9)
  })

  it('gives scene headings two blank lines above', () => {
    const result = check([block('action', 'One.'), block('scene', 'EXT. STREET - NIGHT'), block('action', 'Two.')], 54)
    expect(result.blockRow).toEqual([0, 3, 5])
  })

  it('never leaves a scene heading alone at the bottom of a page', () => {
    // 8 rows used; heading would land on the last row with its action on the next page.
    const result = check([tall('action', 8), block('scene', 'INT. HALL - DAY'), block('action', 'Something happens.')], 11)
    expect(result.breaks).toHaveLength(1)
    expect(result.breaks[0]).toMatchObject({ block: 1, line: 0, page: 2 })
    expect(result.blockPage).toEqual([1, 2, 2])
    expect(result.blockRow[1]).toBe(0)
  })

  it('keeps a character cue with its dialogue', () => {
    const result = check([tall('action', 9), block('character', 'SAM'), block('dialogue', 'Hi.')], 11)
    expect(result.breaks[0]).toMatchObject({ block: 1, line: 0 })
    expect(result.blockPage).toEqual([1, 2, 2])
  })

  it('splits long action leaving at least two lines on each side', () => {
    const result = check([tall('action', 6), tall('action', 8)], 12)
    // 6 rows + blank = 7 used; 5 rows left; the second paragraph splits 5 / 3.
    expect(result.breaks[0]).toMatchObject({ block: 1, line: 5, page: 2, more: false, contd: null, filler: 0 })
    const second = check([tall('action', 9), tall('action', 3)], 12)
    // Only two rows left and three lines to place: too short to split, so it moves whole.
    expect(second.breaks[0]).toMatchObject({ block: 1, line: 0, filler: 3 })
  })

  it('marks dialogue that continues on the next page', () => {
    const result = check([tall('action', 4), block('character', 'SAM (V.O.)'), tall('dialogue', 8)], 12)
    // rows: action 0-3, blank, cue at 5, dialogue from 6; 6 rows left, one is (MORE).
    expect(result.breaks[0]).toMatchObject({ block: 2, line: 5, more: true, contd: "SAM (CONT'D)", filler: 0 })
    expect(result.pages[0].moreRow).toBe(11)
    expect(result.pages[1].contd).toBe("SAM (CONT'D)")
    expect(result.pages[1].chunks[0]).toMatchObject({ block: 2, fromLine: 5, toLine: 8, row: 1 })
  })

  it('handles an element longer than a whole page', () => {
    const result = check([tall('action', 30)], 12)
    expect(result.pages.length).toBe(3)
  })

  it('handles an empty script', () => {
    const result = paginate([], 54)
    expect(result.pages).toHaveLength(1)
    expect(result.breaks).toHaveLength(0)
  })

  it('stays consistent on a long, mixed script', () => {
    const blocks: MeasuredBlock[] = []
    for (let i = 0; i < 400; i++) {
      blocks.push(block('scene', `INT. ROOM ${i} - DAY`))
      blocks.push(tall('action', 1 + (i % 7)))
      blocks.push(block('character', 'ALEX'))
      if (i % 3 === 0) blocks.push(block('parenthetical', '(beat)'))
      blocks.push(tall('dialogue', 1 + (i % 9)))
      if (i % 5 === 0) blocks.push(block('transition', 'CUT TO:'))
    }
    const result = check(blocks, 54)
    expect(result.pages.length).toBeGreaterThan(50)
    // No page may end on a scene heading or a character cue.
    for (const page of result.pages.slice(0, -1)) {
      const last = page.chunks[page.chunks.length - 1]
      const kind = blocks[last.block].kind
      const finished = last.toLine === blocks[last.block].lines.length
      if (finished) expect(['scene', 'character', 'parenthetical']).not.toContain(kind)
    }
  })
})

describe('formatEighths', () => {
  it('formats scene lengths the way a breakdown does', () => {
    expect(formatEighths(3, 54)).toBe('1/8')
    expect(formatEighths(27, 54)).toBe('4/8')
    expect(formatEighths(54, 54)).toBe('1')
    expect(formatEighths(81, 54)).toBe('1 4/8')
  })
})
