Warning: fs was declared with const; use let for reassignable variables.
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  isSupabaseConfigured,
  onAuthStateChangedSubscription,
  resetPassword as sendPasswordReset,
  signIn as signInOwner,
  signOut as signOutOwner,
} from './authService.js'
import { AuthContext } from './authContext.js'

export function AuthProvider({ children }) {
  const authEnabled = isSupabaseConfigured()
  const [authState, setAuthState] = useState({
    status: authEnabled ? 'loading' : 'disabled',
    user: null,
    error: null,
  })
  const [listenerAttempt, setListenerAttempt] = useState(0)

  useEffect(() => {
    if (!authEnabled) return undefined
    return onAuthStateChangedSubscription(
      (user) => setAuthState({ status: user ? 'authenticated' : 'unauthenticated', user, error: null }),
      (error) => setAuthState({ status: 'error', user: null, error }),
    )
  }, [authEnabled, listenerAttempt])

  const signIn = useCallback((email, password) => signInOwner(email, password), [])
  const signOut = useCallback(() => signOutOwner(), [])
  const resetPassword = useCallback((email) => sendPasswordReset(email), [])
  const retryAuth = useCallback(() => {
    setAuthState({ status: 'loading', user: null, error: null })
    setListenerAttempt((attempt) => attempt + 1)
  }, [])

  const value = useMemo(() => ({
    ...authState, authEnabled, signIn, signOut, resetPassword, retryAuth,
  }), [authState, authEnabled, signIn, signOut, resetPassword, retryAuth])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
