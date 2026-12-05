import { createFirestoreRepository } from './firestoreRepository.js'
import { createSupabaseRepository } from './supabaseRepository.js'

export function createDataRepository(selection = import.meta.env?.VITE_DATA_REPOSITORY) {
  if (selection === 'supabase') return createSupabaseRepository()
  if (selection !== 'firestore') {
    if (selection === undefined || selection === '') {
      throw new Error(
        'VITE_DATA_REPOSITORY must be explicitly set to "firestore" or "supabase". '
        + 'LocalStorage is disabled for TailorPro business data.',
      )
    }
    throw new Error(
      `Unsupported VITE_DATA_REPOSITORY value "${selection}". `
      + 'Supabase and Firestore are the only supported business data repositories; LocalStorage is disabled.',
    )
  }
  return createFirestoreRepository()
}
