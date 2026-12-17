import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { ApiError, api } from './api'
import { AppContext } from './app-context'
import { BrandMark, ToastProvider } from './components/ui'
import { ProfileForm } from './components/dialogs'
import { type CollabUser } from './editor/createEditor'
import { loadUser, saveUser } from './identity'
import { Dashboard } from './pages/Dashboard'
import { EditorPage } from './pages/EditorPage'
import { useRoute } from './router'
import { useTheme } from './theme'

type SessionState = { authRequired: boolean; authed: boolean }

export function App() {
  const [theme, toggleTheme] = useTheme()
  const [session, setSession] = useState<SessionState | null>(null)
  const [failed, setFailed] = useState(false)
  const [user, setUserState] = useState<CollabUser | null>(loadUser)
  const route = useRoute()

  const check = useCallback(() => {
    setFailed(false)
    api.session().then(setSession).catch(() => setFailed(true))
  }, [])
  useEffect(check, [check])

  const setUser = useCallback((next: CollabUser) => {
    saveUser(next)
    setUserState(next)
  }, [])

  const signOut = useCallback(() => {
    api.logout().finally(() => location.assign('/'))
  }, [])

  const context = useMemo(
    () => (user && session ? { user, setUser, theme, toggleTheme, authRequired: session.authRequired, signOut } : null),
    [user, session, setUser, theme, toggleTheme, signOut],
  )

  if (failed) {
    return (
      <div className="center-screen">
        <BrandMark />
        <h1>Can’t reach the server</h1>
        <p>CollabWriter could not connect. Check that the server is running and that you are online.</p>
        <button type="button" className="btn btn-primary" onClick={check}>Try again</button>
      </div>
    )
  }
  if (!session) {
    return <div className="center-screen"><div className="spinner" aria-label="Loading" /></div>
  }
  if (session.authRequired && !session.authed) {
    return <Login onDone={() => setSession({ authRequired: true, authed: true })} />
  }
  if (!user || !context) {
    return (
      <div className="center-screen">
        <div className="card">
          <div className="brand"><BrandMark /><span>CollabWriter</span></div>
          <div>
            <h1 style={{ fontSize: 19 }}>What should we call you?</h1>
            <p className="hint" style={{ marginTop: 4 }}>Your co-writers see this name next to your cursor.</p>
          </div>
          <ProfileForm submitLabel="Start writing" onSubmit={setUser} />
        </div>
      </div>
    )
  }

  return (
    <AppContext.Provider value={context}>
      <ToastProvider>
        {route.name === 'script' ? <EditorPage key={route.id} id={route.id} /> : <Dashboard />}
      </ToastProvider>
    </AppContext.Provider>
  )
}

function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api.login(password)
      onDone()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.')
      setBusy(false)
    }
  }

  return (
    <div className="center-screen">
      <form className="card" onSubmit={submit}>
        <div className="brand"><BrandMark /><span>CollabWriter</span></div>
        <div>
          <h1 style={{ fontSize: 19 }}>Enter the password</h1>
          <p className="hint" style={{ marginTop: 4 }}>This writing room is private. Ask whoever set it up for the password.</p>
        </div>
        <label className="field">
          <span>Password</span>
          <input
            className="input"
            type="password"
            autoFocus
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <div className="error-text" role="alert">{error}</div>}
        <button type="submit" className="btn btn-primary" disabled={busy || !password}>
          {busy ? 'Checking…' : 'Enter'}
        </button>
      </form>
    </div>
  )
}
