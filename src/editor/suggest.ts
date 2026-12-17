// Autocomplete, the way screenwriting software does it: character names you
// have already used, locations and times of day in scene headings, common
// transitions — plus the element menu that Enter opens on a blank line.

import { type EditorState, Plugin, TextSelection } from 'prosemirror-state'
import { type EditorView } from 'prosemirror-view'
import { ySyncPluginKey } from 'y-prosemirror'
import {
  CHARACTER_EXTENSIONS, KINDS, KIND_ORDER, type Kind, SCENE_PREFIX_RE, TIMES_OF_DAY, TRANSITIONS, characterName,
} from './kinds'
import { applyKind, enter } from './commands'
import { suggestKey } from './keys'
import { kindOf, lineText, schema } from './schema'

type Mode = 'character' | 'extension' | 'prefix' | 'location' | 'time' | 'transition' | 'elements'

interface Item {
  label: string
  /** Text to insert in place of what has been typed so far. */
  insert?: string
  kind?: Kind
  hint?: string
}

interface Suggestions {
  mode: Mode
  items: Item[]
  /** Range of the document the chosen item replaces. */
  from: number
  to: number
  /** Nothing typed yet: the list is an offer, so Tab keeps its normal meaning. */
  passive: boolean
  /** Identifies this exact prompt, so a dismissed list stays dismissed. */
  token: string
}

interface SuggestState {
  active: Suggestions | null
  index: number
  dismissed: string | null
}

const SCENE_PREFIXES = ['INT. ', 'EXT. ', 'INT./EXT. ']
const isMac = typeof navigator !== 'undefined' && /Mac|iP(hone|ad|od)/.test(navigator.platform)

/** Character names used in the script, most likely next speaker first. */
function knownCharacters(state: EditorState, blockPos: number): string[] {
  const counts = new Map<string, number>()
  const before: string[] = []
  state.doc.forEach((node, pos) => {
    if (pos === blockPos || kindOf(node) !== 'character') return
    const name = characterName(lineText(node))
    if (!name) return
    counts.set(name, (counts.get(name) || 0) + 1)
    if (pos < blockPos) before.push(name)
  })
  // In a two-hander the next speaker is usually whoever spoke before the last one.
  const last = before[before.length - 1]
  let other: string | undefined
  for (let i = before.length - 2; i >= 0; i--) {
    if (before[i] !== last) {
      other = before[i]
      break
    }
  }
  const rank = (name: string) => (name === other ? 0 : name === last ? 1 : 2)
  return [...counts.keys()].sort((a, b) => rank(a) - rank(b) || counts.get(b)! - counts.get(a)! || a.localeCompare(b))
}

function knownLocations(state: EditorState, blockPos: number): string[] {
  const counts = new Map<string, number>()
  state.doc.forEach((node, pos) => {
    if (pos === blockPos || kindOf(node) !== 'scene') return
    const text = lineText(node).toUpperCase()
    const prefix = SCENE_PREFIX_RE.exec(text)
    const location = text.slice(prefix ? prefix[0].length : 0).replace(/^[.\s]+/, '').split(' - ')[0].trim()
    if (location) counts.set(location, (counts.get(location) || 0) + 1)
  })
  return [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || a.localeCompare(b))
}

function compute(state: EditorState): Suggestions | null {
  const sel = state.selection
  if (!sel.empty) return null
  const $pos = sel.$from
  const node = $pos.parent
  if (node.type !== schema.nodes.line || $pos.parentOffset !== node.content.size) return null
  const kind = kindOf(node)
  const blockPos = $pos.before()
  const start = blockPos + 1
  const cursor = $pos.pos
  const text = lineText(node).toUpperCase()
  if (text.includes('\n')) return null
  const make = (mode: Mode, labels: string[], fromOffset: number, query: string): Suggestions | null => {
    // Once what has been typed is already a complete entry, stay out of the way:
    // Enter must mean "next element", not "pick the longer name".
    if (labels.some((l) => l.trimEnd() === query.trimEnd())) return null
    const items = labels.filter((l) => l.startsWith(query)).slice(0, 8)
    if (items.length === 0) return null
    return {
      mode,
      items: items.map((label) => ({ label: label.trimEnd(), insert: label })),
      from: start + fromOffset,
      to: cursor,
      passive: query.length === 0,
      token: `${mode}:${text}`,
    }
  }

  if (kind === 'character') {
    const paren = text.lastIndexOf('(')
    if (paren !== -1 && !text.includes(')', paren)) {
      return make('extension', CHARACTER_EXTENSIONS.map((e) => `${e})`), paren + 1, text.slice(paren + 1))
    }
    if (text.length === 0) return null
    return make('character', knownCharacters(state, blockPos), 0, text)
  }

  if (kind === 'scene') {
    const prefix = SCENE_PREFIX_RE.exec(text)
    const afterPrefix = prefix ? text.slice(prefix[0].length) : ''
    if (!prefix || !/^[.\s]*\s/.test(afterPrefix)) return make('prefix', SCENE_PREFIXES, 0, text)
    const restOffset = text.length - afterPrefix.replace(/^[.\s]+/, '').length
    const rest = text.slice(restOffset)
    const dash = rest.lastIndexOf(' - ')
    if (dash !== -1) return make('time', TIMES_OF_DAY, restOffset + dash + 3, rest.slice(dash + 3))
    return make('location', knownLocations(state, blockPos), restOffset, rest)
  }

  if (kind === 'transition') return make('transition', TRANSITIONS, 0, text)
  return null
}

function elementMenu(state: EditorState): Suggestions {
  const pos = state.selection.from
  return {
    mode: 'elements',
    items: KIND_ORDER.map((kind, i) => ({ label: KINDS[kind].label, kind, hint: `${isMac ? '⌥' : 'Alt+'}${i + 1}` })),
    from: pos,
    to: pos,
    passive: false,
    token: 'menu',
  }
}

function accept(view: EditorView, s: Suggestions, item: Item, via: 'enter' | 'tab' | 'click'): void {
  const { state } = view
  const tr = state.tr
  const blockPos = state.selection.$from.before()

  if (s.mode === 'elements') {
    if (item.kind) applyKind(tr, blockPos, item.kind)
    view.dispatch(tr.scrollIntoView())
    view.focus()
    return
  }

  let insert = item.insert ?? item.label
  if (s.mode === 'location') insert += ' - ' // straight on to the time of day
  tr.insertText(insert, s.from, s.to)
  tr.setSelection(TextSelection.create(tr.doc, s.from + insert.length))
  view.dispatch(tr.scrollIntoView())
  view.focus()

  // Choosing with Enter finishes the element and moves on, as it would without the list.
  const completes = s.mode === 'character' || s.mode === 'extension' || s.mode === 'time' || s.mode === 'transition'
  if (via === 'enter' && completes) enter(view.state, view.dispatch)
}

class SuggestView {
  private dom: HTMLDivElement
  private rendered: Suggestions | null = null
  private onScroll = () => this.position()

  constructor(private view: EditorView) {
    this.dom = document.createElement('div')
    this.dom.className = 'cw-suggest'
    this.dom.setAttribute('role', 'listbox')
    this.dom.hidden = true
    document.body.appendChild(this.dom)
    window.addEventListener('scroll', this.onScroll, true)
    window.addEventListener('resize', this.onScroll)
    this.update(view)
  }

  update(view: EditorView): void {
    this.view = view
    const s = suggestKey.getState(view.state) as SuggestState | undefined
    if (!s?.active || !view.hasFocus()) {
      this.dom.hidden = true
      this.rendered = null
      return
    }
    if (this.rendered !== s.active) {
      this.rendered = s.active
      this.dom.replaceChildren(
        ...s.active.items.map((item, i) => {
          const row = document.createElement('div')
          row.className = 'cw-suggest-item'
          row.setAttribute('role', 'option')
          const label = document.createElement('span')
          label.textContent = item.label
          row.appendChild(label)
          if (item.hint) {
            const hint = document.createElement('kbd')
            hint.textContent = item.hint
            row.appendChild(hint)
          }
          // mousedown rather than click, so the editor never loses focus.
          row.addEventListener('mousedown', (event) => {
            event.preventDefault()
            const current = suggestKey.getState(this.view.state) as SuggestState | undefined
            if (current?.active) accept(this.view, current.active, current.active.items[i], 'click')
          })
          return row
        }),
      )
    }
    Array.from(this.dom.children).forEach((child, i) => {
      child.classList.toggle('is-selected', i === s.index)
      child.setAttribute('aria-selected', String(i === s.index))
    })
    this.dom.hidden = false
    this.position()
  }

  private position(): void {
    if (this.dom.hidden || !this.rendered) return
    let coords
    try {
      coords = this.view.coordsAtPos(Math.min(this.rendered.from, this.view.state.doc.content.size))
    } catch {
      return
    }
    const height = this.dom.offsetHeight
    const width = this.dom.offsetWidth
    const below = coords.bottom + 6
    const top = below + height > window.innerHeight - 8 ? coords.top - height - 6 : below
    this.dom.style.top = `${Math.max(8, top)}px`
    this.dom.style.left = `${Math.max(8, Math.min(coords.left, window.innerWidth - width - 8))}px`
  }

  destroy(): void {
    window.removeEventListener('scroll', this.onScroll, true)
    window.removeEventListener('resize', this.onScroll)
    this.dom.remove()
  }
}

export function suggestPlugin(): Plugin<SuggestState> {
  return new Plugin<SuggestState>({
    key: suggestKey,
    state: {
      init: () => ({ active: null, index: 0, dismissed: null }),
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(suggestKey) as { type: 'elements' | 'dismiss' | 'move'; delta?: number } | undefined
        if (meta?.type === 'elements') return { active: elementMenu(state), index: 0, dismissed: null }
        if (meta?.type === 'dismiss') return { active: null, index: 0, dismissed: prev.active?.token ?? prev.dismissed }
        if (meta?.type === 'move' && prev.active) {
          const n = prev.active.items.length
          return { ...prev, index: (prev.index + (meta.delta ?? 0) + n) % n }
        }
        if (!tr.docChanged && !tr.selectionSet) return prev
        if (prev.active?.mode === 'elements' && tr.getMeta(ySyncPluginKey)?.isChangeOrigin) {
          // A co-writer's edit elsewhere must not close the menu under your cursor.
          const $pos = state.selection.$from
          if (state.selection.empty && $pos.parent.type === schema.nodes.line && $pos.parent.content.size === 0) {
            return { ...prev, active: { ...prev.active, from: $pos.pos, to: $pos.pos } }
          }
        }
        const active = compute(state)
        if (!active) return { active: null, index: 0, dismissed: prev.dismissed }
        if (active.token === prev.dismissed) return { active: null, index: 0, dismissed: prev.dismissed }
        // Keep the highlighted row while the list is unchanged (e.g. a co-writer edits elsewhere).
        const same = prev.active && prev.active.token === active.token && prev.active.items.length === active.items.length
        return { active: same ? { ...active } : active, index: same ? prev.index : 0, dismissed: null }
      },
    },
    props: {
      handleKeyDown(view, event) {
        const s = suggestKey.getState(view.state) as SuggestState | undefined
        if (!s?.active || event.isComposing) return false
        const send = (meta: object) => view.dispatch(view.state.tr.setMeta(suggestKey, meta))
        switch (event.key) {
          case 'ArrowDown':
            send({ type: 'move', delta: 1 })
            return true
          case 'ArrowUp':
            send({ type: 'move', delta: -1 })
            return true
          case 'Escape':
            send({ type: 'dismiss' })
            return true
          case 'Enter':
            if (event.shiftKey) return false
            accept(view, s.active, s.active.items[s.index], 'enter')
            return true
          case 'Tab':
            if (event.shiftKey || (s.active.passive && s.active.mode !== 'elements')) return false
            accept(view, s.active, s.active.items[s.index], 'tab')
            return true
          default:
            return false
        }
      },
      handleDOMEvents: {
        blur(view) {
          const s = suggestKey.getState(view.state) as SuggestState | undefined
          if (s?.active) view.dispatch(view.state.tr.setMeta(suggestKey, { type: 'dismiss' }))
          return false
        },
      },
    },
    view: (view) => new SuggestView(view),
  })
}
