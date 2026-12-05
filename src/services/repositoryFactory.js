import { createSupabaseRepository } from './supabaseRepository.js'

export function createDataRepository(options) {
  return createSupabaseRepository(options)
}
