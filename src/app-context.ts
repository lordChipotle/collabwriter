import { createContext, useContext } from 'react'
import { type CollabUser } from './editor/createEditor'
import { type Theme } from './theme'

export interface AppContextValue {
  user: CollabUser
  setUser: (user: CollabUser) => void
  theme: Theme
  toggleTheme: () => void
  /** Whether this server is password-protected (so "sign out" makes sense). */
  authRequired: boolean
  signOut: () => void
}

export const AppContext = createContext<AppContextValue | null>(null)

export function useApp(): AppContextValue {
  const value = useContext(AppContext)
  if (!value) throw new Error('useApp must be used inside <App>')
  return value
}
