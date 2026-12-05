import {
  isFirebaseAuthConfigured,
  getAuthErrorMessage as getFirebaseAuthErrorMessage,
  isUnknownResetEmail as isFirebaseUnknownResetEmail,
} from './firebase/authHelpers.js'
import {
  onAuthStateChangedSubscription as onSupabaseAuthStateChanged,
  resetPassword as resetSupabasePassword,
  signIn as signInToSupabase,
  signOut as signOutFromSupabase,
  isSupabaseConfigured,
} from './supabaseAuth.js'
import {
  onAuthStateChangedSubscription as onFirebaseAuthStateChanged,
  sendPasswordResetEmail as resetFirebasePassword,
  signInWithEmailAndPassword as signInToFirebase,
  signOut as signOutFromFirebase,
} from './firebase/firebaseAuth.js'

export function usesSupabase() {
  return import.meta.env?.VITE_DATA_REPOSITORY === 'supabase'
}

export function isAuthConfigured() {
  return usesSupabase() ? isSupabaseConfigured() : isFirebaseAuthConfigured()
}

export const onAuthStateChangedSubscription = (...args) => (
  usesSupabase() ? onSupabaseAuthStateChanged(...args) : onFirebaseAuthStateChanged(...args)
)

export const signIn = (...args) => (
  usesSupabase() ? signInToSupabase(...args) : signInToFirebase(...args)
)

export const signOut = (...args) => (
  usesSupabase() ? signOutFromSupabase(...args) : signOutFromFirebase(...args)
)

export const resetPassword = (...args) => (
  usesSupabase() ? resetSupabasePassword(...args) : resetFirebasePassword(...args)
)

export function isUnknownResetEmail(error) {
  return isFirebaseUnknownResetEmail(error) || error?.code === 'user_not_found'
}

export function getAuthErrorMessage(error) {
  if (!usesSupabase()) return getFirebaseAuthErrorMessage(error)
  if (['invalid_credentials', 'invalid_grant', 'user_not_found', 'invalid_login_credentials'].includes(error?.code)) {
    return 'The email or password is incorrect.'
  }
  if (error?.code === 'email_not_confirmed') return 'Confirm your owner email before signing in.'
  if (error?.code === 'over_request_rate_limit') return 'Too many attempts. Wait a little while, then try again.'
  if (/fetch|network/i.test(error?.message || '')) return 'TailorPro could not reach Supabase. Check your connection and try again.'
  return error?.message || 'Authentication could not be completed. Please try again.'
}
