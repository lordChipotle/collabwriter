// The document model. A screenplay is a flat list of lines; each line has a
// `kind` (scene heading, action, character…).
//
// Every element is the *same* node type and differs only by attribute. That
// matters for collaboration: changing a line from Action to Character is an
// attribute change on the existing line rather than a delete-and-recreate, so
// it never clobbers what a co-writer is typing into that line at the same time.

import { type MarkSpec, type Node as PMNode, type NodeSpec, Schema } from 'prosemirror-model'
import { type Kind, isKind } from './kinds'

const nodes: Record<string, NodeSpec> = {
  doc: { content: 'line+' },
  line: {
    content: 'inline*',
    group: 'block',
    attrs: { kind: { default: 'action' } },
    parseDOM: [
      {
        tag: 'p',
        getAttrs: (dom) => {
          const kind = (dom as HTMLElement).getAttribute('data-kind')
          return { kind: isKind(kind) ? kind : 'action' }
        },
      },
    ],
    toDOM: (node) => ['p', { class: `el el-${node.attrs.kind}`, 'data-kind': node.attrs.kind }, 0],
  },
  text: { group: 'inline' },
  hard_break: {
    inline: true,
    group: 'inline',
    selectable: false,
    parseDOM: [{ tag: 'br' }],
    toDOM: () => ['br'],
  },
}

const marks: Record<string, MarkSpec> = {
  bold: {
    parseDOM: [
      { tag: 'strong' },
      { tag: 'b', getAttrs: (dom) => (dom as HTMLElement).style.fontWeight !== 'normal' && null },
      { style: 'font-weight', getAttrs: (value) => /^(bold(er)?|[5-9]\d{2,})$/.test(value as string) && null },
    ],
    toDOM: () => ['strong', 0],
  },
  italic: {
    parseDOM: [{ tag: 'i' }, { tag: 'em' }, { style: 'font-style=italic' }],
    toDOM: () => ['em', 0],
  },
  underline: {
    parseDOM: [{ tag: 'u' }, { style: 'text-decoration', getAttrs: (value) => /underline/.test(value as string) && null }],
    toDOM: () => ['u', 0],
  },
}

export const schema = new Schema({ nodes, marks })

export const kindOf = (node: PMNode): Kind => (isKind(node.attrs.kind) ? node.attrs.kind : 'action')

/** Plain text of a line, with forced line breaks as "\n". Offsets match document positions. */
export const lineText = (node: PMNode): string => node.textBetween(0, node.content.size, undefined, '\n')
