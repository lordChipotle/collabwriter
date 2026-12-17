// Editing commands: what Enter, Tab and the element shortcuts do.
//
// The flow follows the conventions screenwriters already know from Final Draft
// and WriterDuet: Enter moves on to whatever element naturally comes next, Tab
// switches the type of the current line.

import { type Command, type EditorState, type Selection, TextSelection, type Transaction } from 'prosemirror-state'
import { InputRule } from 'prosemirror-inputrules'
import { KINDS, type Kind, NEXT_ON_ENTER, SHIFT_TAB_CYCLE, TAB_CYCLE } from './kinds'
import { kindOf, lineText, schema } from './schema'
import { suggestKey } from './keys'

const lineType = schema.nodes.line

const EMPTY_PARENS = /^\(\s*\)$/

/** A line counts as empty if it has no text, or is a parenthetical holding only "()". */
const isBlank = (kind: Kind, text: string) => text.length === 0 || (kind === 'parenthetical' && EMPTY_PARENS.test(text))

// ── changing a line's element type ─────────────────────────────────────────

function uppercaseLine(tr: Transaction, blockPos: number): void {
  const node = tr.doc.nodeAt(blockPos)
  if (!node) return
  const edits: { from: number; to: number; node: ReturnType<typeof schema.text> }[] = []
  node.forEach((child, offset) => {
    if (child.isText && child.text && child.text !== child.text.toUpperCase()) {
      const from = blockPos + 1 + offset
      edits.push({ from, to: from + child.nodeSize, node: schema.text(child.text.toUpperCase(), child.marks) })
    }
  })
  for (const edit of edits.reverse()) tr.replaceWith(edit.from, edit.to, edit.node)
}

/**
 * Sets the element type of the line at `blockPos`, and applies the conventions
 * that come with it: capitals for headings and names, parentheses for parentheticals.
 */
export function applyKind(tr: Transaction, blockPos: number, kind: Kind): void {
  const before = tr.doc.nodeAt(blockPos)
  if (!before || before.type !== lineType) return
  const prev = kindOf(before)
  // Restore the cursor afterwards: replacing text would otherwise push it to the end of the line.
  const sel = tr.selection
  const cursorInBlock = sel.empty && sel.$from.depth >= 1 && sel.$from.before(1) === blockPos ? sel.$from.parentOffset : null
  let offsetShift = 0

  if (prev !== kind) tr.setNodeMarkup(blockPos, undefined, { ...before.attrs, kind })

  if (prev === 'parenthetical' && kind !== 'parenthetical') {
    const text = lineText(tr.doc.nodeAt(blockPos)!)
    if (text.endsWith(')')) tr.delete(blockPos + text.length, blockPos + 1 + text.length)
    if (text.startsWith('(')) {
      tr.delete(blockPos + 1, blockPos + 2)
      offsetShift -= 1
    }
  }
  if (kind === 'parenthetical') {
    const text = lineText(tr.doc.nodeAt(blockPos)!)
    if (!text.endsWith(')') || text.length === 0) tr.insertText(')', blockPos + 1 + text.length)
    if (!text.startsWith('(')) {
      tr.insertText('(', blockPos + 1)
      offsetShift += 1
    }
  }
  if (KINDS[kind].upper) uppercaseLine(tr, blockPos)

  if (cursorInBlock !== null) {
    const node = tr.doc.nodeAt(blockPos)!
    let offset = Math.max(0, Math.min(node.content.size, cursorInBlock + offsetShift))
    // Keep the cursor inside the parentheses rather than after the closing one.
    if (kind === 'parenthetical') offset = Math.max(1, Math.min(node.content.size - 1, offset))
    tr.setSelection(TextSelection.create(tr.doc, blockPos + 1 + offset))
  }
}

/** Sets the element type of every line touched by the selection. */
export function setKind(kind: Kind): Command {
  return (state, dispatch) => {
    const targets: number[] = []
    state.doc.nodesBetween(state.selection.from, state.selection.to, (node, pos) => {
      if (node.type === lineType) targets.push(pos)
      return false
    })
    if (targets.length === 0) return false
    if (dispatch) {
      const tr = state.tr
      for (const pos of targets.reverse()) applyKind(tr, pos, kind)
      dispatch(tr.scrollIntoView())
    }
    return true
  }
}

// ── what the keys will do ──────────────────────────────────────────────────

export type KeyIntent =
  | { type: 'convert'; kind: Kind }
  | { type: 'insert'; kind: Kind }
  | { type: 'split'; kind: Kind }
  | { type: 'time' }
  | { type: 'menu' }
  | { type: 'none' }

function context({ $from, $to }: Selection) {
  const node = $from.parent
  if (node.type !== lineType) return null
  const kind = kindOf(node)
  const text = lineText(node)
  return {
    node,
    kind,
    text,
    blockPos: $from.before(),
    blank: isBlank(kind, text),
    atStart: $from.parentOffset === 0,
    atEnd: $from.sameParent($to) && $to.parentOffset === node.content.size,
    singleLine: $from.sameParent($to),
  }
}

function enterIntentAt(selection: Selection): KeyIntent {
  const c = context(selection)
  if (!c) return { type: 'none' }
  if (c.blank) {
    if (c.kind === 'action') return { type: 'menu' }
    return { type: 'convert', kind: c.kind === 'parenthetical' ? 'dialogue' : 'action' }
  }
  if (c.kind === 'parenthetical') return { type: 'insert', kind: 'dialogue' }
  if (c.atEnd) return { type: 'insert', kind: NEXT_ON_ENTER[c.kind] }
  // Splitting body text keeps its type; splitting a heading or cue starts what follows it.
  const keeps = c.kind === 'action' || c.kind === 'dialogue' || c.kind === 'centered'
  return { type: 'split', kind: keeps ? c.kind : NEXT_ON_ENTER[c.kind] }
}

export const enterIntent = (state: EditorState): KeyIntent => enterIntentAt(state.selection)

export function tabIntent(state: EditorState): KeyIntent {
  const c = context(state.selection)
  if (!c || !c.singleLine) return { type: 'none' }
  if (c.blank) return { type: 'convert', kind: TAB_CYCLE[c.kind] }
  switch (c.kind) {
    case 'scene':
      return / - /.test(c.text) || /\s-\s*$/.test(c.text) ? { type: 'none' } : { type: 'time' }
    case 'action':
      // A short line typed as action is often a character name: let Tab fix it up.
      return c.text.length <= 40 && !c.text.includes('\n') ? { type: 'convert', kind: 'character' } : { type: 'none' }
    case 'character':
      return { type: 'insert', kind: 'parenthetical' }
    case 'dialogue':
      return c.atEnd ? { type: 'insert', kind: 'parenthetical' } : { type: 'none' }
    case 'parenthetical':
      return { type: 'insert', kind: 'dialogue' }
    case 'transition':
      return { type: 'convert', kind: 'scene' }
    default:
      return { type: 'convert', kind: 'action' }
  }
}

export function describeIntent(intent: KeyIntent): string | null {
  switch (intent.type) {
    case 'convert':
    case 'insert':
    case 'split':
      return KINDS[intent.kind].label
    case 'time':
      return 'Time of day'
    case 'menu':
      return 'Element menu'
    default:
      return null
  }
}

// ── Enter / Tab ────────────────────────────────────────────────────────────

/** Adds a new line of `kind` after the line at `blockPos` and moves the cursor into it. */
function insertLineAfter(tr: Transaction, blockPos: number, kind: Kind): void {
  const node = tr.doc.nodeAt(blockPos)!
  const end = blockPos + node.nodeSize
  // Step into an existing empty line of the right type instead of stacking up blanks.
  const next = end < tr.doc.content.size ? tr.doc.nodeAt(end) : null
  if (next && next.type === lineType && kindOf(next) === kind && isBlank(kind, lineText(next))) {
    tr.setSelection(TextSelection.create(tr.doc, end + (kind === 'parenthetical' && next.content.size > 0 ? 2 : 1)))
    return
  }
  if (kind === 'parenthetical') {
    tr.insert(end, lineType.create({ kind }, schema.text('()')))
    tr.setSelection(TextSelection.create(tr.doc, end + 2))
  } else {
    tr.insert(end, lineType.create({ kind }))
    tr.setSelection(TextSelection.create(tr.doc, end + 1))
  }
}

export const enter: Command = (state, dispatch) => {
  if (state.selection.$from.parent.type !== lineType) return false
  if (!dispatch) return true

  // Typing Enter over a selection replaces it, so decide what to do from the
  // document as it is once the selected text is gone.
  const tr = state.tr
  if (!state.selection.empty) tr.deleteSelection()
  const $pos = tr.selection.$from
  if ($pos.parent.type !== lineType) return false
  const intent = enterIntentAt(tr.selection)
  const blockPos = $pos.before()

  switch (intent.type) {
    case 'menu':
      tr.setMeta(suggestKey, { type: 'elements' })
      break
    case 'convert':
      applyKind(tr, blockPos, intent.kind)
      break
    case 'insert': {
      const node = $pos.parent
      if (kindOf(node) === 'parenthetical') {
        // Enter anywhere in a parenthetical continues to the dialogue below it.
        const end = blockPos + node.nodeSize
        const next = end < tr.doc.content.size ? tr.doc.nodeAt(end) : null
        if (next && kindOf(next) === 'dialogue') {
          tr.setSelection(TextSelection.create(tr.doc, end + 1))
          break
        }
      }
      insertLineAfter(tr, blockPos, intent.kind)
      break
    }
    case 'split':
      if ($pos.parentOffset === 0) {
        // At the very start of a line: open a blank line above and stay with the text.
        const kind = kindOf($pos.parent)
        tr.insert(blockPos, lineType.create({ kind: kind === 'dialogue' ? 'dialogue' : 'action' }))
      } else {
        tr.split($pos.pos, 1, [{ type: lineType, attrs: { kind: intent.kind } }])
      }
      break
    default:
      return false
  }
  dispatch(tr.scrollIntoView())
  return true
}

export const tab: Command = (state, dispatch) => {
  const c = context(state.selection)
  if (!c) return false
  const intent = tabIntent(state)
  // Always swallow Tab so focus never jumps out of the page.
  if (!dispatch || intent.type === 'none') return true
  const tr = state.tr
  switch (intent.type) {
    case 'convert':
      applyKind(tr, c.blockPos, intent.kind)
      break
    case 'insert':
      insertLineAfter(tr, c.blockPos, intent.kind)
      break
    case 'time': {
      const end = c.blockPos + 1 + c.node.content.size
      tr.insertText(c.text.endsWith(' ') ? '- ' : ' - ', end)
      tr.setSelection(TextSelection.create(tr.doc, c.blockPos + 1 + tr.doc.nodeAt(c.blockPos)!.content.size))
      break
    }
    default:
      return true
  }
  dispatch(tr.scrollIntoView())
  return true
}

export const shiftTab: Command = (state, dispatch) => {
  const c = context(state.selection)
  if (!c) return false
  if (!dispatch || !c.singleLine) return true
  const tr = state.tr
  applyKind(tr, c.blockPos, SHIFT_TAB_CYCLE[c.kind])
  dispatch(tr.scrollIntoView())
  return true
}

/** Backspace on an emptied parenthetical or a leading blank element resets it instead of leaving debris. */
export const backspace: Command = (state, dispatch) => {
  if (!state.selection.empty) return false
  const c = context(state.selection)
  if (!c) return false
  const emptyParens = c.kind === 'parenthetical' && EMPTY_PARENS.test(c.text)
  const firstAndBlank = c.blockPos === 0 && c.node.content.size === 0 && c.kind !== 'action'
  if (!emptyParens && !firstAndBlank) return false
  if (dispatch) {
    const tr = state.tr
    applyKind(tr, c.blockPos, emptyParens ? 'dialogue' : 'action')
    dispatch(tr.scrollIntoView())
  }
  return true
}

export const hardBreak: Command = (state, dispatch) => {
  if (state.selection.$from.parent.type !== lineType) return false
  if (dispatch) dispatch(state.tr.replaceSelectionWith(schema.nodes.hard_break.create()).scrollIntoView())
  return true
}

// ── recognising elements as you type ───────────────────────────────────────

function convertRule(pattern: RegExp, from: Kind[], to: Kind, keepTyped = true): InputRule {
  return new InputRule(pattern, (state, match, start, end) => {
    const $start = state.doc.resolve(start)
    if ($start.parent.type !== lineType || !from.includes(kindOf($start.parent))) return null
    const tr = state.tr
    if (keepTyped) tr.insertText(match[0], start, end)
    applyKind(tr, $start.before(), to)
    return tr
  })
}

export const screenplayInputRules: InputRule[] = [
  // "int. " / "ext. " at the start of an action line becomes a scene heading.
  convertRule(/^(?:int\.?\/ext\.?|ext\.?\/int\.?|i\/e\.?|int\.?|ext\.?|est\.) $/i, ['action'], 'scene'),
  // "(" at the start of empty dialogue becomes a parenthetical.
  convertRule(/^\($/, ['dialogue'], 'parenthetical', false),
  // "CUT TO:" and friends become transitions.
  convertRule(/^[A-Z][A-Z ]* TO:$/, ['action'], 'transition'),
  convertRule(/^(?:FADE OUT|FADE TO BLACK|CUT TO BLACK)\.$/, ['action'], 'transition'),
]
