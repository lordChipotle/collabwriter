// Light / dark appearance. Follows the system until you choose one.

import { useCallback, useEffect, useState } from 'react'
import { loadPref, savePref } from './identity'

export type Theme = 'light' | 'dark'

const systemTheme = (): Theme => (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')

export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => loadPref<Theme | null>('theme', null) ?? systemTheme())
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  const toggle = useCallback(() => {
    setTheme((current) => {
      const next = current === 'dark' ? 'light' : 'dark'
      savePref('theme', next)
      return next
    })
  }, [])
  return [theme, toggle]
}
