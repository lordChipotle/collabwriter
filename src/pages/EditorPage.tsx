// The writing room: the page itself, the toolbar, the scene list and the
// status bar, all wired to one shared script.

import { toggleMark } from 'prosemirror-commands'
import { type Command } from 'prosemirror-state'
import { type EditorView } from 'prosemirror-view'
import { type CSSProperties, type DragEvent, useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { redoCommand, relativePositionToAbsolutePosition, undoCommand, ySyncPluginKey } from 'y-prosemirror'
import * as Y from 'yjs'
import { ApiError, api } from '../api'
import { useApp } from '../app-context'
import { type Collaborator, ScriptSession } from '../collab/session'
import { HistoryDialog } from '../components/HistoryDialog'
import { ProfileDialog, ShareDialog, ShortcutsDialog, TitlePageDialog, shortcutLabels } from '../components/dialogs'
import { Avatar, BrandMark, Icon, Menu, MenuItem, MenuLabel, MenuSeparator, useToast } from '../components/ui'
import { setKind } from '../editor/commands'
import { createEditor } from '../editor/createEditor'
import { KINDS, KIND_ORDER } from '../editor/kinds'
import { type CursorInfo, type Outline, computeCursorInfo, computeOutline, jumpTo, moveScene } from '../editor/outline'
import { schema } from '../editor/schema'
import { serializeFdx } from '../formats/fdx'
import { downloadFile } from '../formats/files'
import { serializeFountain } from '../formats/fountain'
import { type ScriptData, docToLines, fileBaseName } from '../formats/model'
import { loadPref, savePref } from '../identity'
import { navigate } from '../router'

type Phase = 'loading' | 'ready' | 'notfound'

export function EditorPage({ id }: { id: string }) {
  const { user } = useApp()
  const [state, setState] = useState<{ session: ScriptSession | null; phase: Phase }>({ session: null, phase: 'loading' })
  const userRef = useRef(user)
  userRef.current = user

  useEffect(() => {
    let cancelled = false
    const session = new ScriptSession(id, userRef.current)
    setState({ session, phase: 'loading' })
    ;(async () => {
      try {
        await api.getScript(id)
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiError && err.status === 404) return setState({ session, phase: 'notfound' })
        if (err instanceof ApiError && err.status === 401) return location.reload()
        // Offline: carry on and open the copy kept in this browser, if there is one.
      }
      await session.ready()
      if (!cancelled) setState({ session, phase: 'ready' })
    })()
    return () => {
      cancelled = true
      session.destroy()
    }
  }, [id])

  useEffect(() => {
    state.session?.setUser(user)
  }, [state.session, user])

  if (state.phase === 'notfound') {
    return (
      <div className="center-screen">
        <BrandMark />
        <h1>Script not found</h1>
        <p>This script does not exist, or it has been deleted.</p>
        <button type="button" className="btn btn-primary" onClick={() => navigate('/')}>Back to scripts</button>
      </div>
    )
  }
  if (state.phase === 'loading' || !state.session) {
    return (
      <div className="center-screen">
        <div className="spinner" aria-hidden="true" />
        <p>Opening script…</p>
      </div>
    )
  }
  return <Workspace session={state.session} />
}

type DialogName = 'share' | 'title' | 'history' | 'shortcuts' | 'profile'

const SHEET_WIDTH_PX = 816
const ZOOM_STEPS = [0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75]

function Workspace({ session }: { session: ScriptSession }) {
  const { user, theme, toggleTheme } = useApp()
  const toast = useToast()
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  useEffect(() => session.subscribe(rerender), [session])

  const mountRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const [cursor, setCursor] = useState<CursorInfo | null>(null)
  const [outline, setOutline] = useState<Outline>({ scenes: [], pages: 1, words: 0 })
  const [dialog, setDialog] = useState<DialogName | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(() => loadPref('sidebar', true) && window.innerWidth > 760)
  const [sceneNumbers, setSceneNumbers] = useState(() => loadPref('sceneNumbers', false))
  const [zoom, setZoom] = useState(() => loadPref('zoom', window.innerWidth >= 1500 ? 1.15 : 1))
  /** The largest zoom at which the whole page width still fits in the window. */
  const [fit, setFit] = useState(2)
  const [exporting, setExporting] = useState(false)

  // ── the editor ─────────────────────────────────────────────────────────
  useEffect(() => {
    let frame = 0
    let timer = 0
    const view = createEditor({
      mount: mountRef.current!,
      fragment: session.fragment,
      awareness: session.awareness,
      onUpdate: (v, docChanged) => {
        // Cursor-level state once a frame at most; the scene list and counts a
        // few times a second, even while someone types without pausing.
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => setCursor(computeCursorInfo(v.state)))
        if (docChanged && !timer) {
          timer = window.setTimeout(() => {
            timer = 0
            setOutline(computeOutline(v.state))
          }, 200)
        }
      },
    })
    viewRef.current = view
    setCursor(computeCursorInfo(view.state))
    setOutline(computeOutline(view.state))
    view.focus()
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      viewRef.current = null
      view.destroy()
    }
  }, [session])

  const run = useCallback((command: Command) => {
    const view = viewRef.current
    if (!view) return
    command(view.state, view.dispatch, view)
    view.focus()
  }, [])

  // ── zoom: never let the page be wider than the window ───────────────────
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const update = () => setFit((canvas.clientWidth - 16) / SHEET_WIDTH_PX)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])
  const effectiveZoom = Math.max(0.3, Math.min(zoom, fit))
  const stepZoom = (direction: 1 | -1) => {
    const index = ZOOM_STEPS.reduce((best, z, i) => (Math.abs(z - zoom) < Math.abs(ZOOM_STEPS[best] - zoom) ? i : best), 0)
    const next = ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, index + direction))]
    setZoom(next)
    savePref('zoom', next)
  }

  // ── title ──────────────────────────────────────────────────────────────
  const title = String(session.meta.get('title') ?? '')
  useEffect(() => {
    document.title = `${title || 'Untitled'} — CollabWriter`
  }, [title])

  // ── export ─────────────────────────────────────────────────────────────
  const scriptData = (): ScriptData | null => {
    const view = viewRef.current
    return view ? { titlePage: session.titlePage(), lines: docToLines(view.state.doc) } : null
  }
  const exportAs = useCallback(async (format: 'pdf' | 'fountain' | 'fdx') => {
    const data = scriptData()
    if (!data || exporting) return
    const base = fileBaseName(data.titlePage.title)
    setExporting(true)
    try {
      if (format === 'pdf') {
        const { renderPdf } = await import('../formats/pdf')
        downloadFile(`${base}.pdf`, await renderPdf(data) as BlobPart, 'application/pdf')
      } else if (format === 'fountain') {
        downloadFile(`${base}.fountain`, serializeFountain(data), 'text/plain;charset=utf-8')
      } else {
        downloadFile(`${base}.fdx`, serializeFdx(data), 'application/xml;charset=utf-8')
      }
    } catch (err) {
      console.error(err)
      toast('The export failed. Please try again.', { error: true })
    } finally {
      setExporting(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exporting, session, toast])

  // ── app-level shortcuts ────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const key = event.key.toLowerCase()
      if (key === 's') {
        event.preventDefault()
        toast(session.status === 'connected' ? 'Saved — every change is saved as you type.' : 'Saved on this device. It will sync when you are back online.')
      } else if (key === 'p') {
        event.preventDefault()
        exportAs('pdf')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [exportAs, session, toast])

  // ── collaborators ──────────────────────────────────────────────────────
  const people = session.collaborators()
  const others = people.filter((p) => !p.isSelf)
  const jumpToPerson = (person: Collaborator) => {
    const view = viewRef.current
    const head = (session.awareness.getStates().get(person.clientId) as { cursor?: { head?: unknown } } | undefined)?.cursor?.head
    if (!view || !head) return toast(`${person.name} has not placed their cursor yet.`)
    const sync = ySyncPluginKey.getState(view.state)
    const pos = relativePositionToAbsolutePosition(session.doc, session.fragment, Y.createRelativePositionFromJSON(head), sync.binding.mapping)
    if (pos === null) return
    const dom = view.domAtPos(Math.min(pos, view.state.doc.content.size)).node
    const element = dom instanceof HTMLElement ? dom : dom.parentElement
    element?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }

  // ── scene list drag and drop ───────────────────────────────────────────
  const [drag, setDrag] = useState<{ from: number; over: number | null; after: boolean } | null>(null)
  const onSceneDragOver = (event: DragEvent<HTMLButtonElement>, pos: number) => {
    if (!drag) return
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    const after = event.clientY > rect.top + rect.height / 2
    if (drag.over !== pos || drag.after !== after) setDrag({ ...drag, over: pos, after })
  }
  const onSceneDrop = (event: DragEvent) => {
    event.preventDefault()
    const view = viewRef.current
    if (view && drag && drag.over !== null) {
      const index = outline.scenes.findIndex((s) => s.pos === drag.over)
      const before = drag.after ? outline.scenes[index + 1]?.pos ?? null : drag.over
      // The list may lag the document by a moment; recompute so positions are current.
      const fresh = computeOutline(view.state)
      if (fresh.scenes.some((s) => s.pos === drag.from) && (before === null || fresh.scenes.some((s) => s.pos === before))) {
        moveScene(view, drag.from, before)
      }
    }
    setDrag(null)
  }

  const statusClass = session.status === 'connected' ? 'is-connected' : session.status === 'offline' ? 'is-offline' : 'is-connecting'
  const statusText = session.status === 'connected' ? 'Saved' : session.status === 'offline' ? 'Offline' : 'Connecting…'
  const statusTitle =
    session.status === 'connected'
      ? 'Connected. Every change is saved and shared as you type.'
      : session.status === 'offline'
        ? 'You are offline. Keep writing — your changes are kept on this device and will sync when the connection returns.'
        : 'Connecting to the server…'

  const problem = session.problem
  useEffect(() => {
    if (problem === 'unauthorized') location.reload() // the password changed: back to the sign-in screen
  }, [problem])

  const view = viewRef.current

  return (
    <div className={`workspace${sceneNumbers ? ' show-scene-numbers' : ''}`}>
      <header className="topbar">
        <div className="topbar-left">
          <button type="button" className="brand" onClick={() => navigate('/')} title="All scripts" aria-label="Back to all scripts">
            <BrandMark />
          </button>
          <input
            className="title-input"
            value={title}
            placeholder="Untitled script"
            aria-label="Script title"
            maxLength={200}
            onChange={(e) => session.setTitleField('title', e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Escape') viewRef.current?.focus()
            }}
          />
          <span className={`status ${statusClass}`} title={statusTitle} role="status">
            <span className="status-dot" />
            <span className="status-text">{statusText}</span>
          </span>
        </div>

        <div className="topbar-center" role="toolbar" aria-label="Formatting">
          <button
            type="button"
            className={`icon-btn${sidebarOpen ? ' is-active' : ''}`}
            title="Scenes"
            aria-label="Toggle scene list"
            aria-pressed={sidebarOpen}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setSidebarOpen(!sidebarOpen)
              savePref('sidebar', !sidebarOpen)
            }}
          >
            <Icon name="sidebar" />
          </button>
          <span className="topbar-divider" />
          <Menu
            trigger={(props) => (
              <button type="button" className="element-select" title="Element type" onMouseDown={(e) => e.preventDefault()} {...props}>
                <span>{cursor?.kind ? KINDS[cursor.kind].label : 'Mixed'}</span>
                <Icon name="chevron" />
              </button>
            )}
          >
            {KIND_ORDER.map((kind, i) => (
              <MenuItem key={kind} checked={cursor?.kind === kind} hint={`${shortcutLabels.alt}${i + 1}`} onSelect={() => run(setKind(kind))}>
                {KINDS[kind].label}
              </MenuItem>
            ))}
          </Menu>
          <span className="topbar-divider hide-narrow" />
          {(['bold', 'italic', 'underline'] as const).map((name) => (
            <button
              key={name}
              type="button"
              className={`icon-btn hide-narrow${cursor?.[name] ? ' is-active' : ''}`}
              title={`${name[0].toUpperCase()}${name.slice(1)} (${shortcutLabels.mod}${name[0].toUpperCase()})`}
              aria-label={name}
              aria-pressed={!!cursor?.[name]}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => run(toggleMark(schema.marks[name]))}
            >
              <span className="glyph" style={glyphStyle[name]}>{name[0].toUpperCase()}</span>
            </button>
          ))}
          <span className="topbar-divider hide-narrow" />
          <button type="button" className="icon-btn hide-narrow" title={`Undo (${shortcutLabels.mod}Z)`} aria-label="Undo" onMouseDown={(e) => e.preventDefault()} onClick={() => run(undoCommand)}>
            <Icon name="undo" />
          </button>
          <button type="button" className="icon-btn hide-narrow" title="Redo" aria-label="Redo" onMouseDown={(e) => e.preventDefault()} onClick={() => run(redoCommand)}>
            <Icon name="redo" />
          </button>
        </div>

        <div className="topbar-right">
          <div className="avatar-stack" aria-label="People in this script">
            {others.slice(0, 4).map((person) => (
              <Avatar key={person.clientId} name={person.name} color={person.color} title={`${person.name} — click to find their cursor`} onClick={() => jumpToPerson(person)} />
            ))}
            {others.length > 4 && <span className="avatar avatar-more" title={others.slice(4).map((p) => p.name).join(', ')}>+{others.length - 4}</span>}
            <Avatar name={user.name} color={user.color} title={`${user.name} (you) — change name or color`} onClick={() => setDialog('profile')} />
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setDialog('share')}>
            <Icon name="link" /><span className="share-label">Share</span>
          </button>
          <Menu
            align="end"
            trigger={(props) => (
              <button type="button" className="icon-btn" aria-label="More" title="More" {...props}>
                <Icon name="more" />
              </button>
            )}
          >
            <MenuItem icon="file" onSelect={() => setDialog('title')}>Title page…</MenuItem>
            <MenuItem icon="history" onSelect={() => setDialog('history')}>Version history…</MenuItem>
            <MenuSeparator />
            <MenuLabel>Export</MenuLabel>
            <MenuItem icon="download" hint={`${shortcutLabels.mod}P`} onSelect={() => exportAs('pdf')}>PDF</MenuItem>
            <MenuItem icon="download" onSelect={() => exportAs('fdx')}>Final Draft (.fdx)</MenuItem>
            <MenuItem icon="download" onSelect={() => exportAs('fountain')}>Fountain (.fountain)</MenuItem>
            <MenuSeparator />
            <MenuItem
              icon="hash"
              checked={sceneNumbers}
              onSelect={() => {
                setSceneNumbers(!sceneNumbers)
                savePref('sceneNumbers', !sceneNumbers)
              }}
            >
              Scene numbers
            </MenuItem>
            <MenuItem icon={theme === 'dark' ? 'sun' : 'moon'} onSelect={toggleTheme}>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</MenuItem>
            <MenuItem icon="keyboard" onSelect={() => setDialog('shortcuts')}>Keyboard shortcuts</MenuItem>
          </Menu>
        </div>
      </header>

      <aside className={`sidebar${sidebarOpen ? '' : ' is-closed'}`} aria-label="Scenes">
        <div className="sidebar-head">
          <span>Scenes</span>
          <span>{outline.scenes.length || ''}</span>
        </div>
        {outline.scenes.length === 0 ? (
          <p className="sidebar-empty">Scene headings appear here as you write them. Type <strong>INT.</strong> or <strong>EXT.</strong> on a new line to start one.</p>
        ) : (
          <ol className="scene-list" onDragOver={(e) => drag && e.preventDefault()} onDrop={onSceneDrop}>
            {outline.scenes.map((scene) => {
              const dropClass = drag && drag.over === scene.pos && drag.from !== scene.pos ? (drag.after ? ' drop-after' : ' drop-before') : ''
              return (
                <li key={`${scene.number}:${scene.pos}`}>
                  <button
                    type="button"
                    draggable
                    className={`scene-item${cursor?.scenePos === scene.pos ? ' is-current' : ''}${drag?.from === scene.pos ? ' is-dragging' : ''}${dropClass}`}
                    title="Click to go to this scene. Drag to reorder."
                    onClick={() => viewRef.current && jumpTo(viewRef.current, scene.pos)}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('text/plain', scene.heading)
                      setDrag({ from: scene.pos, over: null, after: false })
                    }}
                    onDragOver={(e) => onSceneDragOver(e, scene.pos)}
                    onDragEnd={() => setDrag(null)}
                  >
                    <span className="scene-num">{scene.number}</span>
                    <span className="scene-heading">{scene.heading}</span>
                    <span className="scene-meta">p. {scene.page} · {scene.length} pg</span>
                  </button>
                </li>
              )
            })}
          </ol>
        )}
      </aside>

      <div className="canvas" ref={canvasRef}>
        <div className="canvas-inner">
          <div className="sheet" style={{ zoom: effectiveZoom } as CSSProperties} ref={mountRef} />
        </div>
      </div>

      <footer className="statusbar">
        <div className="statusbar-group">
          <span>Page <strong>{cursor?.page ?? 1}</strong> of <strong>{outline.pages}</strong></span>
          <span className="hide-narrow">{outline.scenes.length} {outline.scenes.length === 1 ? 'scene' : 'scenes'}</span>
          <span className="hide-narrow">{outline.words.toLocaleString()} words</span>
        </div>
        <div className="statusbar-group">
          {cursor?.enterHint && <span className="hide-narrow"><span className="key">Enter</span>{cursor.enterHint}</span>}
          {cursor?.tabHint && <span className="hide-narrow"><span className="key">Tab</span>{cursor.tabHint}</span>}
          <div className="zoom">
            <button type="button" aria-label="Zoom out" onClick={() => stepZoom(-1)}>−</button>
            <span>{Math.round(effectiveZoom * 100)}%</span>
            <button type="button" aria-label="Zoom in" onClick={() => stepZoom(1)}>+</button>
          </div>
        </div>
      </footer>

      {dialog === 'share' && <ShareDialog onClose={() => setDialog(null)} />}
      {dialog === 'title' && <TitlePageDialog session={session} onClose={() => setDialog(null)} />}
      {dialog === 'shortcuts' && <ShortcutsDialog onClose={() => setDialog(null)} />}
      {dialog === 'profile' && <ProfileDialog onClose={() => setDialog(null)} />}
      {dialog === 'history' && view && <HistoryDialog session={session} view={view} onClose={() => setDialog(null)} />}

      {session.problem === 'gone' && (
        <div className="modal-backdrop">
          <div className="modal" role="alertdialog" aria-label="Script deleted">
            <div className="modal-head"><h2>This script was deleted</h2></div>
            <div className="modal-body"><p>Someone deleted this script, so it can no longer be edited.</p></div>
            <div className="modal-foot">
              <button type="button" className="btn btn-primary" onClick={() => navigate('/')}>Back to scripts</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const glyphStyle: Record<'bold' | 'italic' | 'underline', CSSProperties> = {
  bold: { fontWeight: 700 },
  italic: { fontStyle: 'italic', fontWeight: 400 },
  underline: { textDecoration: 'underline', fontWeight: 400 },
}
