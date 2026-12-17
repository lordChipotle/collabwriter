// Small shared UI pieces: icons, menus, dialogs, toasts, avatars.

import {
  type CSSProperties, type ReactNode, createContext, useCallback, useContext, useEffect, useRef, useState,
} from 'react'
import { createPortal } from 'react-dom'
import { initials } from '../identity'

// ── icons ──────────────────────────────────────────────────────────────────

const ICONS = {
  plus: 'M8 3v10M3 8h10',
  upload: 'M8 10.5V2.5M4.8 5.5 8 2.5l3.2 3M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2',
  download: 'M8 2.5v8M4.8 7.5 8 10.5l3.2-3M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  link: 'M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-.7.7M9.2 6.8a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l.7-.7',
  history: 'M2.5 8a5.5 5.5 0 1 0 1.7-4M2.5 2.8v2.7h2.7M8 5v3.2l2 1.3',
  file: 'M4 2.5h5l3 3v8H4zM9 2.5v3h3M6 8.5h4M6 11h4',
  trash: 'M3 4.5h10M6.5 4.5v-2h3v2M4.5 4.5l.5 9h6l.5-9M6.8 7v4M9.2 7v4',
  copy: 'M5.5 5.5v-3h8v8h-3M2.5 5.5h8v8h-8z',
  edit: 'M9.8 3.2l3 3M2.5 13.5l.7-3.3 7.3-7.3a1.4 1.4 0 0 1 2 0l.6.6a1.4 1.4 0 0 1 0 2l-7.3 7.3z',
  chevron: 'M4 6.2 8 10l4-3.8',
  undo: 'M6 3.5 3 6.5l3 3M3 6.5h6.2a3.3 3.3 0 0 1 0 6.6H7.5',
  redo: 'M10 3.5l3 3-3 3M13 6.5H6.8a3.3 3.3 0 0 0 0 6.6h1.7',
  moon: 'M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8z',
  sun: 'M8 5.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6zM8 1.5v1.4M8 13.1v1.4M1.5 8h1.4M13.1 8h1.4M3.4 3.4l1 1M11.6 11.6l1 1M12.6 3.4l-1 1M4.4 11.6l-1 1',
  sidebar: 'M2.5 3h11v10h-11zM6 3v10',
  check: 'M3 8.4 6.4 11.8 13 4.6',
  close: 'M4 4l8 8M12 4l-8 8',
  keyboard: 'M1.8 4h12.4v8H1.8zM4.2 6.6h.01M6.7 6.6h.01M9.3 6.6h.01M11.8 6.6h.01M5 9.4h6',
  hash: 'M6 2.5 5 13.5M11 2.5l-1 11M3 6h10.5M2.5 10H13',
  logout: 'M6.5 13.5h-3a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3M10.5 11l3-3-3-3M13.5 8H6.5',
  user: 'M8 8a2.7 2.7 0 1 0 0-5.4A2.7 2.7 0 0 0 8 8zM2.8 13.5a5.2 5.2 0 0 1 10.4 0',
} as const

export type IconName = keyof typeof ICONS

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  )
}

export function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#1f1d1a" />
      <path d="M9 8.5h10.5L23 12v11.5H9z" fill="#fbfaf7" />
      <path d="M12 14h8M12 17h8M12 20h5" stroke="#e5532d" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

// ── avatar ─────────────────────────────────────────────────────────────────

export function Avatar({ name, color, title, onClick }: { name: string; color: string; title?: string; onClick?: () => void }) {
  return (
    <button
      type="button"
      className="avatar"
      style={{ '--c': color } as CSSProperties}
      title={title ?? name}
      aria-label={title ?? name}
      onClick={onClick}
      onMouseDown={(e) => e.preventDefault()}
    >
      {initials(name)}
    </button>
  )
}

// ── menu ───────────────────────────────────────────────────────────────────

const MenuContext = createContext<() => void>(() => {})

export function Menu({
  trigger, children, align = 'start',
}: {
  trigger: (props: { onClick: () => void; 'aria-expanded': boolean; 'aria-haspopup': 'menu' }) => ReactNode
  children: ReactNode
  align?: 'start' | 'end'
}) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      const items = Array.from(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
      const current = items.indexOf(document.activeElement as HTMLElement)
      if (event.key === 'Escape') {
        setOpen(false)
        wrap.current?.querySelector<HTMLElement>('[aria-haspopup]')?.focus()
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const next = event.key === 'ArrowDown' ? current + 1 : current - 1
        items[(next + items.length) % items.length]?.focus()
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="menu-wrap" ref={wrap}>
      {trigger({ onClick: () => setOpen((o) => !o), 'aria-expanded': open, 'aria-haspopup': 'menu' })}
      {open && (
        <div className={`menu align-${align}`} role="menu">
          <MenuContext.Provider value={close}>{children}</MenuContext.Provider>
        </div>
      )}
    </div>
  )
}

export function MenuItem({
  icon, children, onSelect, danger, checked, hint,
}: {
  icon?: IconName
  children: ReactNode
  onSelect: () => void
  danger?: boolean
  checked?: boolean
  hint?: string
}) {
  const close = useContext(MenuContext)
  return (
    <button
      type="button"
      role="menuitem"
      className={`menu-item${danger ? ' is-danger' : ''}${checked ? ' is-checked' : ''}`}
      // Keep focus (and the selection) in the editor while choosing from a menu.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        close()
        onSelect()
      }}
    >
      {icon && <Icon name={checked ? 'check' : icon} />}
      {children}
      {hint && <kbd>{hint}</kbd>}
    </button>
  )
}

export const MenuSeparator = () => <div className="menu-sep" role="separator" />
export const MenuLabel = ({ children }: { children: ReactNode }) => <div className="menu-label">{children}</div>

// ── modal ──────────────────────────────────────────────────────────────────

const openModals: object[] = []

export function Modal({
  title, onClose, children, footer, wide,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const first = ref.current?.querySelector<HTMLElement>('[autofocus], input, textarea, button.btn-primary')
    ;(first ?? ref.current)?.focus()
    // Dialogs can stack (a confirmation over a dialog); Escape closes only the top one.
    const token = {}
    openModals.push(token)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && openModals[openModals.length - 1] === token) {
        event.stopImmediatePropagation()
        closeRef.current()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      openModals.splice(openModals.indexOf(token), 1)
      previous?.focus?.()
    }
  }, [])

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className={`modal${wide ? ' is-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        {children}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

/** A yes/no question before something that cannot be undone from the UI. */
export function ConfirmDialog({
  title, message, confirmLabel, onConfirm, onClose,
}: {
  title: string
  message: ReactNode
  confirmLabel: string
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-danger" onClick={onConfirm}>{confirmLabel}</button>
        </>
      }
    >
      <div className="modal-body"><p>{message}</p></div>
    </Modal>
  )
}

// ── toasts ─────────────────────────────────────────────────────────────────

interface ToastEntry { id: number; message: string; error: boolean }
type ToastFn = (message: string, options?: { error?: boolean }) => void
const ToastContext = createContext<ToastFn>(() => {})

export const useToast = () => useContext(ToastContext)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastEntry[]>([])
  const next = useRef(1)
  const toast = useCallback<ToastFn>((message, options) => {
    const id = next.current++
    setToasts((list) => [...list, { id, message, error: !!options?.error }])
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), options?.error ? 6000 : 2600)
  }, [])
  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast${t.error ? ' is-error' : ''}`}>{t.message}</div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

// ── misc ───────────────────────────────────────────────────────────────────

export function timeAgo(timestamp: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000))
  if (seconds < 45) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} hr ago`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export const formatDateTime = (timestamp: number): string =>
  new Date(timestamp).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
