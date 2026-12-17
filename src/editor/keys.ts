// Plugin keys live in their own module so commands and plugins can refer to
// each other without importing each other.

import { PluginKey } from 'prosemirror-state'

export const suggestKey = new PluginKey('cw-suggest')
export const paginationKey = new PluginKey('cw-pagination')
