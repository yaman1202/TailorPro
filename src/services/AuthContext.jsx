import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  isAuthConfigured,
  onAuthStateChangedSubscription,
  resetPassword as resetUserPassword,
  signIn as signInUser,
  signOut as signOutUser,
} from './authService.js'
import { AuthContext } from './authContext.js'

export function AuthProvider({ children }) {
  const authEnabled = isAuthConfigured()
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

  const signIn = useCallback((email, password) => signInUser(email, password), [])
  const signOutOwner = useCallback(() => signOutUser(), [])
  const resetPassword = useCallback((email) => resetUserPassword(email), [])
  const retryAuth = useCallback(() => {
    setAuthState({ status: 'loading', user: null, error: null })
    setListenerAttempt((attempt) => attempt + 1)
  }, [])

  const value = useMemo(() => ({
    ...authState,
    authEnabled,
    signIn,
    signOut: signOutOwner,
    resetPassword,
    retryAuth,
  }), [authState, authEnabled, signIn, signOutOwner, resetPassword, retryAuth])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
