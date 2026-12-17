// The script list: open, create, import, rename, duplicate and delete scripts.

import { type DragEvent, type FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, type ScriptMeta, api } from '../api'
import { useApp } from '../app-context'
import { ProfileDialog } from '../components/dialogs'
import { BrandMark, ConfirmDialog, Icon, Menu, MenuItem, MenuSeparator, Modal, timeAgo, useToast } from '../components/ui'
import { IMPORT_ACCEPT, readScriptFile, scriptDataToState } from '../formats/files'
import { initials } from '../identity'
import { navigate, scriptPath } from '../router'

const message = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong.')

export function Dashboard() {
  const { user, theme, toggleTheme, authRequired, signOut } = useApp()
  const toast = useToast()
  const [scripts, setScripts] = useState<ScriptMeta[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [renaming, setRenaming] = useState<ScriptMeta | null>(null)
  const [deleting, setDeleting] = useState<ScriptMeta | null>(null)
  const [profileOpen, setProfileOpen] = useState(false)
  const [dropActive, setDropActive] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const load = useCallback(() => {
    api.listScripts().then(
      (list) => {
        setScripts(list)
        setLoadError('')
      },
      (err) => {
        if (err instanceof ApiError && err.status === 401) location.reload()
        else setLoadError(message(err))
      },
    )
  }, [])

  useEffect(() => {
    document.title = 'CollabWriter'
    load()
    // Pick up what a co-writer created or renamed while this tab was in the background.
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  const run = async (task: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    try {
      await task()
    } catch (err) {
      toast(message(err), { error: true })
    } finally {
      setBusy(false)
    }
  }

  const createNew = () => run(async () => {
    const script = await api.createScript('')
    navigate(scriptPath(script.id))
  })

  const importFile = (file: File) => run(async () => {
    const { title, data } = await readScriptFile(file)
    const script = await api.createScript(title, scriptDataToState(data))
    navigate(scriptPath(script.id))
  })

  const duplicate = (script: ScriptMeta) => run(async () => {
    await api.duplicateScript(script.id)
    toast('Copy created')
    load()
  })

  const confirmDelete = () => {
    const script = deleting
    if (!script) return
    setDeleting(null)
    run(async () => {
      await api.deleteScript(script.id)
      setScripts((list) => list?.filter((s) => s.id !== script.id) ?? null)
      toast('Script deleted')
    })
  }

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setDropActive(false)
    const file = event.dataTransfer.files[0]
    if (file) importFile(file)
  }

  const actions = (
    <div className="dash-actions">
      <button type="button" className="btn" disabled={busy} onClick={() => fileInput.current?.click()}>
        <Icon name="upload" />Import
      </button>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={createNew}>
        <Icon name="plus" />New script
      </button>
    </div>
  )

  return (
    <div
      className={`dash${dropActive ? ' drop-active' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDropActive(true)
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDropActive(false)
      }}
      onDrop={onDrop}
    >
      <header className="dash-bar">
        <div className="brand"><BrandMark /><span>CollabWriter</span></div>
        <div className="dash-bar-actions">
          <button type="button" className="icon-btn" onClick={toggleTheme} title={theme === 'dark' ? 'Switch to light' : 'Switch to dark'} aria-label="Toggle dark mode">
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
          <Menu
            align="end"
            trigger={(props) => (
              <button type="button" className="avatar" style={{ background: user.color }} title={user.name} aria-label="Account" {...props}>
                {initials(user.name)}
              </button>
            )}
          >
            <MenuItem icon="user" onSelect={() => setProfileOpen(true)}>Name and color…</MenuItem>
            {authRequired && (
              <>
                <MenuSeparator />
                <MenuItem icon="logout" onSelect={signOut}>Sign out</MenuItem>
              </>
            )}
          </Menu>
        </div>
      </header>

      <main className="dash-main">
        <div className="dash-head">
          <div>
            <h1>Scripts</h1>
            <p>Everything here is shared with whoever you write with.</p>
          </div>
          {scripts && scripts.length > 0 && actions}
        </div>

        {loadError && (
          <div className="empty">
            <h2>Couldn’t load your scripts</h2>
            <p>{loadError}</p>
            <button type="button" className="btn" onClick={load}>Try again</button>
          </div>
        )}

        {!loadError && scripts === null && <div className="center-screen" style={{ minHeight: 240 }}><div className="spinner" /></div>}

        {!loadError && scripts && scripts.length === 0 && (
          <div className="empty">
            <h2>Start your first script</h2>
            <p>Create a blank screenplay, or bring one in from Final Draft (.fdx) or Fountain. You can also drop a file anywhere on this page.</p>
            {actions}
          </div>
        )}

        {!loadError && scripts && scripts.length > 0 && (
          <div className="script-grid">
            {scripts.map((script) => (
              <article key={script.id} className="script-card">
                <button type="button" className="script-thumb" onClick={() => navigate(scriptPath(script.id))} aria-label={`Open ${script.title || 'Untitled'}`}>
                  <span className="script-thumb-title">{script.title || 'Untitled'}</span>
                  {script.author && (
                    <>
                      <span className="script-thumb-by">written by</span>
                      <span className="script-thumb-author">{script.author}</span>
                    </>
                  )}
                </button>
                <div className="script-info">
                  <div className="script-info-text">
                    <div className="script-name">{script.title || 'Untitled'}</div>
                    <div className="script-time">Edited {timeAgo(script.updatedAt)}</div>
                  </div>
                  <Menu
                    align="end"
                    trigger={(props) => (
                      <button type="button" className="icon-btn" aria-label={`Options for ${script.title || 'Untitled'}`} {...props}>
                        <Icon name="more" />
                      </button>
                    )}
                  >
                    <MenuItem icon="edit" onSelect={() => setRenaming(script)}>Rename…</MenuItem>
                    <MenuItem icon="copy" onSelect={() => duplicate(script)}>Duplicate</MenuItem>
                    <MenuSeparator />
                    <MenuItem icon="trash" danger onSelect={() => setDeleting(script)}>Delete…</MenuItem>
                  </Menu>
                </div>
              </article>
            ))}
          </div>
        )}
      </main>

      <input
        ref={fileInput}
        type="file"
        accept={IMPORT_ACCEPT}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) importFile(file)
        }}
      />

      {renaming && (
        <RenameDialog
          script={renaming}
          onClose={() => setRenaming(null)}
          onRenamed={(updated) => {
            setScripts((list) => list?.map((s) => (s.id === updated.id ? updated : s)) ?? null)
            setRenaming(null)
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete this script?"
          message={<>“{deleting.title || 'Untitled'}” will be removed for everyone who works on it.</>}
          confirmLabel="Delete script"
          onConfirm={confirmDelete}
          onClose={() => setDeleting(null)}
        />
      )}
      {profileOpen && <ProfileDialog onClose={() => setProfileOpen(false)} />}
    </div>
  )
}

function RenameDialog({ script, onClose, onRenamed }: { script: ScriptMeta; onClose: () => void; onRenamed: (script: ScriptMeta) => void }) {
  const toast = useToast()
  const [title, setTitle] = useState(script.title)
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      onRenamed(await api.renameScript(script.id, title.trim()))
    } catch (err) {
      toast(message(err), { error: true })
      setBusy(false)
    }
  }
  return (
    <Modal title="Rename script" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="modal-body">
          <label className="field">
            <span>Title</span>
            <input className="input" autoFocus value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} onFocus={(e) => e.target.select()} />
          </label>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>Rename</button>
        </div>
      </form>
    </Modal>
  )
}
