import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient.js'

export { isSupabaseConfigured }

export async function signIn(email, password) {
  const { data, error } = await getSupabaseClient().auth.signInWithPassword({
    email: email.trim(),
    password,
  })
  if (error) throw error
  return data
}

export async function signOut() {
  const { error } = await getSupabaseClient().auth.signOut()
  if (error) throw error
}

export async function resetPassword(email) {
  const { error } = await getSupabaseClient().auth.resetPasswordForEmail(email.trim(), {
    redirectTo: window.location.origin + '/login',
  })
  if (error) throw error
}

export function onAuthStateChangedSubscription(onUser, onError) {
  let cancelled = false
  let subscription
  try {
    const client = getSupabaseClient()
    const listener = client.auth.onAuthStateChange((_event, session) => {
      if (!cancelled) onUser(session?.user || null)
    })
    subscription = listener.data.subscription
    client.auth.getSession()
      .then(({ data, error }) => {
        if (cancelled) return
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
