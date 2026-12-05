Warning: fs was declared with const; use let for reassignable variables.
import { createSupabaseRepository } from './supabaseRepository.js'

export function createDataRepository(options) {
  return createSupabaseRepository(options)
}
