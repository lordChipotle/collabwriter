// The app's dialogs, apart from version history (which has its own file).

import { type CSSProperties, type FormEvent, useState } from 'react'
import { useApp } from '../app-context'
import { type ScriptSession } from '../collab/session'
import { type CollabUser } from '../editor/createEditor'
import { KINDS, KIND_ORDER } from '../editor/kinds'
import { type TitlePage } from '../formats/model'
import { USER_COLORS, randomColor } from '../identity'
import { Icon, Modal, useToast } from './ui'

// ── profile ────────────────────────────────────────────────────────────────

export function ProfileForm({
  initial, submitLabel, onSubmit,
}: {
  initial?: CollabUser
  submitLabel: string
  onSubmit: (user: CollabUser) => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [color, setColor] = useState(initial?.color ?? randomColor)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (name.trim()) onSubmit({ name: name.trim().slice(0, 30), color })
  }
  return (
    <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <label className="field">
        <span>Your name</span>
        <input className="input" autoFocus maxLength={30} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sam" />
      </label>
      <div className="field">
        <span>Cursor color</span>
        <div className="color-row" role="radiogroup" aria-label="Cursor color">
          {USER_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={c === color}
              aria-label={c}
              className={`swatch${c === color ? ' is-selected' : ''}`}
              style={{ '--c': c } as CSSProperties}
              onClick={() => setColor(c)}
            />
          ))}
        </div>
      </div>
      <button type="submit" className="btn btn-primary" disabled={!name.trim()}>{submitLabel}</button>
    </form>
  )
}

export function ProfileDialog({ onClose }: { onClose: () => void }) {
  const { user, setUser } = useApp()
  return (
    <Modal title="Your profile" onClose={onClose}>
      <div className="modal-body">
        <ProfileForm
          initial={user}
          submitLabel="Save"
          onSubmit={(next) => {
            setUser(next)
            onClose()
          }}
        />
      </div>
    </Modal>
  )
}

// ── share ──────────────────────────────────────────────────────────────────

export function ShareDialog({ onClose }: { onClose: () => void }) {
  const { authRequired } = useApp()
  const toast = useToast()
  const url = location.href
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      toast('Link copied')
    } catch {
      toast('Could not copy — select the link and copy it manually.', { error: true })
    }
  }
  return (
    <Modal title="Write together" onClose={onClose}>
      <div className="modal-body">
        <p>Send this link to your co-writer. When they open it you will both be in the same script, and see each other’s cursors and changes as they happen.</p>
        <div className="share-row">
          <input className="input" readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Link to this script" />
          <button type="button" className="btn btn-primary" onClick={copy}><Icon name="copy" />Copy</button>
        </div>
        <p className="hint">
          {authRequired
            ? 'They will also need the password for this CollabWriter server.'
            : 'Anyone who has this link and can reach this server can edit the script.'}
        </p>
      </div>
    </Modal>
  )
}

// ── title page ─────────────────────────────────────────────────────────────

export function TitlePageDialog({ session, onClose }: { session: ScriptSession; onClose: () => void }) {
  const page = session.titlePage()
  const field = (key: keyof TitlePage, label: string, placeholder = '', className = '') => (
    <label className={`field ${className}`}>
      <span>{label}</span>
      <input className="input" value={page[key]} placeholder={placeholder} onChange={(e) => session.setTitleField(key, e.target.value)} />
    </label>
  )
  return (
    <Modal
      title="Title page"
      onClose={onClose}
      footer={<button type="button" className="btn btn-primary" onClick={onClose}>Done</button>}
    >
      <div className="modal-body">
        <div className="form-grid">
          {field('title', 'Title', 'Untitled', 'span-2')}
          {field('credit', 'Credit', 'Written by')}
          {field('author', 'Author(s)', 'Your names')}
          {field('source', 'Based on', 'e.g. Based on the novel by…', 'span-2')}
          {field('draftDate', 'Draft date', 'e.g. First draft, March 2026')}
          {field('copyright', 'Copyright', '')}
          <label className="field span-2">
            <span>Contact</span>
            <textarea
              className="textarea"
              value={page.contact}
              placeholder={'Name\nemail@example.com\nPhone'}
              onChange={(e) => session.setTitleField('contact', e.target.value)}
            />
          </label>
        </div>
        <p className="hint">The title page is added as the first page when you export. Changes here are shared with your co-writers as you type.</p>
      </div>
    </Modal>
  )
}

// ── shortcuts ──────────────────────────────────────────────────────────────

const isMac = /Mac|iP(hone|ad|od)/.test(navigator.platform)
const mod = isMac ? '⌘' : 'Ctrl+'
const alt = isMac ? '⌥' : 'Alt+'

const Keys = ({ children }: { children: string }) => <span className="key">{children}</span>

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose}>
      <div className="modal-body">
        <div className="shortcuts">
          <h3>Writing</h3>
          <Row label="Finish the line and start the next element" keys="Enter" />
          <Row label="Change the element type of the line" keys="Tab" />
          <Row label="Change it back" keys="Shift+Tab" />
          <Row label="Element menu (on a blank action line)" keys="Enter" />
          <Row label="Line break inside an element" keys="Shift+Enter" />
          <span className="sc-label">Scene heading, automatically</span><span className="sc-keys">type <Keys>int.</Keys> or <Keys>ext.</Keys></span>
          <h3>Elements</h3>
          {KIND_ORDER.map((kind, i) => (
            <Row key={kind} label={KINDS[kind].label} keys={`${alt}${i + 1}`} />
          ))}
          <h3>Formatting</h3>
          <Row label="Bold" keys={`${mod}B`} />
          <Row label="Italic" keys={`${mod}I`} />
          <Row label="Underline" keys={`${mod}U`} />
          <Row label="Undo" keys={`${mod}Z`} />
          <Row label="Redo" keys={isMac ? '⇧⌘Z' : 'Ctrl+Y'} />
          <Row label="Export PDF" keys={`${mod}P`} />
        </div>
      </div>
    </Modal>
  )
}

const Row = ({ label, keys }: { label: string; keys: string }) => (
  <>
    <span className="sc-label">{label}</span>
    <span className="sc-keys"><Keys>{keys}</Keys></span>
  </>
)

export const shortcutLabels = { mod, alt, isMac }
