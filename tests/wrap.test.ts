import { describe, expect, it } from 'vitest'
import { wrapText } from '../src/editor/wrap'

const lines = (text: string, width: number) => wrapText(text, width).map(([a, b]) => text.slice(a, b))

describe('wrapText', () => {
  it('keeps short text on one line', () => {
    expect(lines('Hello there.', 20)).toEqual(['Hello there.'])
    expect(lines('', 20)).toEqual([''])
  })

  it('fits a line of exactly the width', () => {
    expect(lines('a'.repeat(60), 60)).toEqual(['a'.repeat(60)])
    expect(lines('a'.repeat(61), 60)).toEqual(['a'.repeat(60), 'a'])
  })

  it('breaks at spaces and lets a trailing space hang', () => {
    expect(lines('the quick brown fox', 10)).toEqual(['the quick', 'brown fox'])
    // "0123456789" is exactly 10 wide; the space after it hangs rather than wrapping.
    expect(lines('0123456789 next', 10)).toEqual(['0123456789', 'next'])
  })

  it('does not start a new line for trailing spaces alone', () => {
    expect(lines('0123456789   ', 10)).toEqual(['0123456789'])
  })

  it('breaks after a hyphen inside a word', () => {
    expect(lines('a well-known fact', 8)).toEqual(['a well-', 'known', 'fact'])
  })

  it('does not break inside a double dash', () => {
    expect(lines('wait--stop now', 6)).toEqual(['wait--', 'stop', 'now'])
  })

  it('honours forced line breaks', () => {
    expect(lines('one\ntwo three\n\nfour', 5)).toEqual(['one', 'two', 'three', '', 'four'])
  })

  it('reports offsets into the original text', () => {
    const text = 'alpha beta gamma'
    expect(wrapText(text, 6)).toEqual([[0, 5], [6, 10], [11, 16]])
  })
})
