// Fountain (https://fountain.io) import and export. Fountain is the plain-text
// screenplay format that nearly every screenwriting tool can read and write.

import { SCENE_PREFIX_RE } from '../editor/kinds'
import { type Line, type Run, type ScriptData, type TitlePage, emptyTitlePage, mergeRuns, normalizeLine, runsText } from './model'

// ── inline emphasis ────────────────────────────────────────────────────────

const ESCAPABLE = new Set(['*', '_', '\\'])

/** Parses Fountain emphasis: *italic*, **bold**, ***both***, _underline_. */
export function parseEmphasis(src: string): Run[] {
  const runs: Run[] = []
  let bold = false
  let italic = false
  let underline = false
  let buf = ''
  const flush = () => {
    if (buf) runs.push({ text: buf, ...(bold ? { bold } : {}), ...(italic ? { italic } : {}), ...(underline ? { underline } : {}) })
    buf = ''
  }
  // A marker only opens if a matching closer exists later, and only closes if it was opened.
  const hasCloser = (marker: string, from: number) => {
    let i = from
    while ((i = src.indexOf(marker, i)) !== -1) {
      if (src[i - 1] !== '\\' && src[i - 1] !== ' ') return true
      i += marker.length
    }
    return false
  }
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (ch === '\\' && ESCAPABLE.has(src[i + 1])) {
      buf += src[i + 1]
      i += 2
      continue
    }
    if (ch === '*') {
      let n = 1
      while (src[i + n] === '*' && n < 3) n++
      const marker = '*'.repeat(n)
      const wantBold = n >= 2
      const wantItalic = n === 1 || n === 3
      const closing = (!wantBold || bold) && (!wantItalic || italic)
      if (closing) {
        flush()
        if (wantBold) bold = false
        if (wantItalic) italic = false
        i += n
        continue
      }
      const opening = (!wantBold || !bold) && (!wantItalic || !italic)
      if (opening && src[i + n] !== undefined && src[i + n] !== ' ' && hasCloser(marker, i + n + 1)) {
        flush()
        if (wantBold) bold = true
        if (wantItalic) italic = true
        i += n
        continue
      }
      buf += marker
      i += n
      continue
    }
    if (ch === '_') {
      // Underscores inside a word (snake_case) are literal, as in Markdown.
      const wordBefore = /[A-Za-z0-9]/.test(src[i - 1] ?? '')
      const wordAfter = /[A-Za-z0-9]/.test(src[i + 1] ?? '')
      if (underline && !wordAfter) {
        flush()
        underline = false
        i++
        continue
      }
      if (!underline && !wordBefore && src[i + 1] !== undefined && src[i + 1] !== ' ' && hasCloser('_', i + 2)) {
        flush()
        underline = true
        i++
        continue
      }
    }
    buf += ch
    i++
  }
  flush()
  return mergeRuns(runs)
}

const escapeText = (text: string) => text.replace(/([*_\\])/g, '\\$1')

function serializeRuns(runs: Run[]): string {
  let out = ''
  const stars = (run: Run) => '*'.repeat((run.bold ? 2 : 0) + (run.italic ? 1 : 0))
  for (const run of runs) {
    // Emphasis cannot span a line break, so each line of a run is wrapped on its own.
    out += run.text
      .split('\n')
      .map((part) => {
        if (!part.trim()) return part
        // Markers must hug the text; keep surrounding whitespace outside them.
        const lead = /^\s*/.exec(part)![0]
        const trail = /\s*$/.exec(part)![0]
        let core = escapeText(part.slice(lead.length, part.length - trail.length))
        core = `${stars(run)}${core}${stars(run)}`
        if (run.underline) core = `_${core}_`
        return lead + core + trail
      })
      .join('\n')
  }
  return out
}

// ── import ─────────────────────────────────────────────────────────────────

const TITLE_KEYS: Record<string, keyof TitlePage> = {
  title: 'title',
  credit: 'credit',
  author: 'author',
  authors: 'author',
  'written by': 'author',
  source: 'source',
  'draft date': 'draftDate',
  date: 'draftDate',
  contact: 'contact',
  copyright: 'copyright',
}

const plain = (text: string) => runsText(parseEmphasis(text))

const isUpper = (text: string) => /[A-Z]/.test(text) && text === text.toUpperCase()

function parseTitlePage(lines: string[]): { titlePage: TitlePage; rest: number } {
  const titlePage = emptyTitlePage()
  if (lines.length === 0 || !/^[A-Za-z][A-Za-z ]*:/.test(lines[0])) return { titlePage, rest: 0 }
  const firstKey = lines[0].slice(0, lines[0].indexOf(':')).trim().toLowerCase()
  if (!(firstKey in TITLE_KEYS) && !/^(notes?|revision|format|version)$/.test(firstKey)) return { titlePage, rest: 0 }

  let i = 0
  let key: keyof TitlePage | null = null
  const values: Partial<Record<keyof TitlePage, string[]>> = {}
  for (; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim()) break
    const m = /^([A-Za-z][A-Za-z ]*):\s*(.*)$/.exec(line)
    if (m && !/^\s/.test(line)) {
      key = TITLE_KEYS[m[1].trim().toLowerCase()] ?? null
      if (key) (values[key] ??= []).push(...(m[2] ? [m[2]] : []))
    } else if (key) {
      values[key]!.push(line.trim())
    }
  }
  for (const k of Object.keys(values) as (keyof TitlePage)[]) {
    titlePage[k] = values[k]!.map(plain).join(k === 'contact' || k === 'source' ? '\n' : ' ').trim()
  }
  return { titlePage, rest: i }
}

/** Removes things that never appear on the page: boneyard comments and [[notes]]. */
function stripInvisible(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\[\[[\s\S]*?\]\]/g, '')
}

export function parseFountainBody(src: string): Line[] {
  const raw = src.split('\n').map((l) => l.replace(/\t/g, '    ').replace(/\s+$/, ''))
  const out: Line[] = []
  const blank = (i: number) => i < 0 || i >= raw.length || raw[i].trim() === ''
  const push = (kind: Line['kind'], text: string) => {
    const runs = parseEmphasis(text)
    if (runs.length > 0) out.push(normalizeLine({ kind, runs }))
  }

  let i = 0
  while (i < raw.length) {
    const line = raw[i].trim()
    if (!line) { i++; continue }

    // Structure that does not print: page breaks, sections, synopses.
    if (/^={3,}$/.test(line) || /^#+/.test(line) || /^=(?!=)/.test(line)) { i++; continue }

    const prevBlank = blank(i - 1)
    const nextBlank = blank(i + 1)

    // Centered: > text <
    if (/^>.*<$/.test(line)) {
      push('centered', line.slice(1, -1).trim())
      i++
      continue
    }
    // Forced transition: > text
    if (line.startsWith('>')) {
      push('transition', line.slice(1).trim())
      i++
      continue
    }
    // Scene heading, forced (.) or natural (INT./EXT.)
    if (/^\.[^.\s]/.test(line) || (prevBlank && nextBlank && SCENE_PREFIX_RE.test(line))) {
      const text = line.replace(/^\./, '').replace(/\s*#[^#]+#\s*$/, '')
      push('scene', text)
      i++
      continue
    }
    // Transition: all caps ending in TO:
    if (prevBlank && nextBlank && isUpper(line) && /TO:$/.test(line)) {
      push('transition', line)
      i++
      continue
    }
    // Character cue: forced (@), or an all-caps line directly followed by dialogue.
    const cue = line.replace(/\s*\^$/, '')
    const forcedCue = cue.startsWith('@')
    const cueName = cue.replace(/\([^)]*\)/g, '').trim()
    if (!line.startsWith('!') && prevBlank && !nextBlank && (forcedCue || (isUpper(cueName) && !/^[^A-Z]*$/.test(cueName)))) {
      push('character', forcedCue ? cue.slice(1) : cue)
      i++
      let speech: string[] = []
      const flushSpeech = () => {
        if (speech.length) push('dialogue', speech.join('\n'))
        speech = []
      }
      while (i < raw.length && raw[i].trim() !== '') {
        const d = raw[i].trim()
        if (/^\(.*\)$/.test(d)) {
          flushSpeech()
          push('parenthetical', d)
        } else {
          speech.push(d.replace(/^~/, ''))
        }
        i++
      }
      flushSpeech()
      continue
    }
    // Everything else is action. Consecutive lines belong to the same paragraph.
    const para: string[] = []
    while (i < raw.length && raw[i].trim() !== '') {
      const a = raw[i].trim()
      if (para.length > 0 && (/^>/.test(a) || /^\.[^.\s]/.test(a))) break
      para.push(a.replace(/^!/, '').replace(/^~/, ''))
      i++
    }
    push('action', para.join('\n'))
  }
  return out
}

export function parseFountain(source: string): ScriptData {
  const src = stripInvisible(source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'))
  const lines = src.split('\n')
  const { titlePage, rest } = parseTitlePage(lines)
  return { titlePage, lines: parseFountainBody(lines.slice(rest).join('\n')) }
}

// ── export ─────────────────────────────────────────────────────────────────

function titleValue(key: string, value: string): string {
  const parts = value.split('\n').map((p) => p.trim()).filter(Boolean)
  if (parts.length === 0) return ''
  if (parts.length === 1) return `${key}: ${parts[0]}\n`
  return `${key}:\n${parts.map((p) => `    ${p}`).join('\n')}\n`
}

export function serializeFountain(data: ScriptData): string {
  const t = data.titlePage
  let head = ''
  head += titleValue('Title', t.title)
  head += titleValue('Credit', t.credit || (t.author ? 'Written by' : ''))
  head += titleValue('Author', t.author)
  head += titleValue('Source', t.source)
  head += titleValue('Draft date', t.draftDate)
  head += titleValue('Contact', t.contact)
  head += titleValue('Copyright', t.copyright)

  const body: string[] = []
  let prev: Line['kind'] | null = null
  for (const raw of data.lines) {
    const line = normalizeLine(raw)
    const text = serializeRuns(line.runs)
    const flat = runsText(line.runs)
    if (!flat.trim()) continue
    const attached = (line.kind === 'dialogue' || line.kind === 'parenthetical') &&
      (prev === 'character' || prev === 'dialogue' || prev === 'parenthetical')
    if (body.length > 0 && !attached) body.push('')

    switch (line.kind) {
      case 'scene':
        body.push(SCENE_PREFIX_RE.test(flat) ? text : `.${text}`)
        break
      case 'character':
        body.push(/[a-z]/.test(flat.replace(/\([^)]*\)/g, '')) || !/[A-Z]/.test(flat) ? `@${text}` : text)
        break
      case 'transition':
        body.push(/TO:$/.test(flat) && isUpper(flat) ? text : `> ${text}`)
        break
      case 'centered':
        body.push(text.split('\n').map((l) => `> ${l} <`).join('\n'))
        break
      case 'dialogue':
      case 'parenthetical':
        // Without a character cue above it this would be read as action; that is the best Fountain can do.
        body.push(text)
        break
      default: {
        // Guard action that would otherwise be mistaken for another element.
        const first = flat.split('\n')[0]
        const looksSpecial = SCENE_PREFIX_RE.test(first) || /^[.>@#=~!]/.test(first) || (isUpper(first) && flat.includes('\n'))
        body.push(looksSpecial ? `!${text}` : text)
      }
    }
    prev = line.kind
  }
  const bodyText = body.join('\n')
  return `${head}${head ? '\n' : ''}${bodyText}\n`
}
