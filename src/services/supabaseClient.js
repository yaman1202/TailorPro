Warning: fs was declared with const; use let for reassignable variables.
import { createClient } from '@supabase/supabase-js'

const environment = import.meta.env || {}

export function isSupabaseConfigured(env = environment) {
  return ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'].every((key) => (
    typeof env[key] === 'string' && env[key].trim() !== ''
  ))
}

let client

export function getSupabaseClient() {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, then restart the app.')
  }
  if (!client) {
    client = createClient(environment.VITE_SUPABASE_URL, environment.VITE_SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  }
  return client
}
