Warning: fs was declared with const; use let for reassignable variables.
import assert from 'node:assert/strict'
import test from 'node:test'
import { SupabaseRepository } from './supabaseRepository.js'
import { createDataRepository } from './repositoryFactory.js'

test('TailorPro always creates the Supabase repository', () => {
  const repository = createDataRepository()
  assert.ok(repository instanceof SupabaseRepository)
})

test('the Supabase repository accepts an injected client provider for isolated checks', () => {
  const clientProvider = () => ({})
  const repository = createDataRepository({ clientProvider })
  assert.ok(repository instanceof SupabaseRepository)
  assert.equal(repository.clientProvider, clientProvider)
})
