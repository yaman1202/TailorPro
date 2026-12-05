Warning: fs was declared with const; use let for reassignable variables.
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient.js'

export { isSupabaseConfigured }

export function createAuthService({
  clientProvider = getSupabaseClient,
  getResetRedirect = () => window.location.origin + '/login',
} = {}) {
  async function signIn(email, password) {
    const { data, error } = await clientProvider().auth.signInWithPassword({
      email: email.trim(),
      password,
    })
    if (error) throw error
    return data
  }

  async function signOut() {
    const { error } = await clientProvider().auth.signOut()
    if (error) throw error
  }

  async function resetPassword(email) {
    const { error } = await clientProvider().auth.resetPasswordForEmail(email.trim(), {
      redirectTo: getResetRedirect(),
    })
    if (error) throw error
  }

  function onAuthStateChangedSubscription(onUser, onError = () => {}) {
    let cancelled = false
    let authEventVersion = 0
    let subscription
    try {
      const client = clientProvider()
      const listener = client.auth.onAuthStateChange((_event, session) => {
        authEventVersion += 1
        if (!cancelled) onUser(session?.user || null)
      })
      subscription = listener.data.subscription
      const versionAtRead = authEventVersion
      client.auth.getSession()
        .then(({ data, error }) => {
          if (cancelled || authEventVersion !== versionAtRead) return
          if (error) onError(error)
          else onUser(data.session?.user || null)
        })
        .catch((error) => { if (!cancelled) onError(error) })
    } catch (error) {
      onError(error)
    }
    return () => {
      cancelled = true
      subscription?.unsubscribe()
    }
  }

  return { signIn, signOut, resetPassword, onAuthStateChangedSubscription }
}

const defaultService = createAuthService()
export const signIn = (...args) => defaultService.signIn(...args)
export const signOut = (...args) => defaultService.signOut(...args)
export const resetPassword = (...args) => defaultService.resetPassword(...args)
export const onAuthStateChangedSubscription = (...args) => defaultService.onAuthStateChangedSubscription(...args)

export function isUnknownResetEmail(error) {
  return ['user_not_found', 'email_not_found'].includes(error?.code)
}

export function getAuthErrorMessage(error) {
  if (['invalid_credentials', 'invalid_grant', 'user_not_found', 'invalid_login_credentials'].includes(error?.code)) {
    return 'The email or password is incorrect.'
  }
  if (error?.code === 'email_not_confirmed') return 'Confirm your owner email before signing in.'
  if (error?.code === 'over_request_rate_limit') return 'Too many attempts. Wait a little while, then try again.'
  if (/fetch|network/i.test(error?.message || '')) return 'TailorPro could not reach Supabase. Check your connection and try again.'
  return error?.message || 'Authentication could not be completed. Please try again.'
}
