// Line wrapping for monospaced text.
//
// The on-screen editor lets the browser wrap text, but page counts, page breaks
// and the PDF all need to know exactly where lines break. With a monospaced
// font that is just arithmetic, so this mirrors the browser's rules: break at
// spaces (trailing spaces hang past the edge), after hyphens, and as a last
// resort in the middle of an over-long word.

/** A line as `[start, end)` offsets into the text. Hanging spaces are excluded. */
export type LineRange = [number, number]

const isBreakableHyphen = (text: string, i: number, lineStart: number): boolean => {
  if (text[i] !== '-') return false
  const next = text[i + 1]
  if (next === undefined || next === '-' || next === ' ' || next === '\n' || (next >= '0' && next <= '9')) return false
  // A hyphen at the start of a word ("-ish", " -- ") is not a break opportunity.
  let j = i
  while (j > lineStart && text[j - 1] === '-') j--
  return j > lineStart && text[j - 1] !== ' '
}

function wrapSegment(text: string, segStart: number, segEnd: number, width: number, out: LineRange[]): void {
  let lineStart = segStart
  for (;;) {
    if (segEnd - lineStart <= width) {
      out.push([lineStart, segEnd])
      return
    }
    // Look for the last break opportunity that keeps the line within `width`.
    // A space may sit exactly at the edge (it hangs); a hyphen must fit on the line.
    let breakAt = -1 // index where the line's visible text ends
    let nextStart = -1
    for (let p = lineStart + width; p > lineStart; p--) {
      if (text[p] === ' ') {
        breakAt = p
        nextStart = p + 1
        break
      }
      if (p < lineStart + width && isBreakableHyphen(text, p, lineStart)) {
        breakAt = p + 1
        nextStart = p + 1
        break
      }
    }
    if (breakAt === -1) {
      // One unbroken word longer than the line: split it.
      out.push([lineStart, lineStart + width])
      lineStart += width
      continue
    }
    let end = breakAt
    while (end > lineStart && text[end - 1] === ' ') end--
    while (nextStart < segEnd && text[nextStart] === ' ') nextStart++
    out.push([lineStart, end])
    if (nextStart >= segEnd) return // only hanging spaces were left
    lineStart = nextStart
  }
}

/** Wraps `text` (which may contain `\n` for forced line breaks) to `width` characters. */
export function wrapText(text: string, width: number): LineRange[] {
  const out: LineRange[] = []
  let segStart = 0
  for (;;) {
    const nl = text.indexOf('\n', segStart)
    const segEnd = nl === -1 ? text.length : nl
    wrapSegment(text, segStart, segEnd, width, out)
    if (nl === -1) break
    segStart = nl + 1
  }
  return out
}
