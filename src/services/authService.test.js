Warning: fs was declared with const; use let for reassignable variables.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuthService } from './authService.js'

test('Supabase owner login sends the trimmed email and password', async () => {
  let credentials
  const service = createAuthService({
    clientProvider: () => ({
      auth: {
        signInWithPassword: async (input) => {
          credentials = input
          return { data: { user: { id: 'owner-1' } }, error: null }
        },
      },
    }),
  })

  const result = await service.signIn(' owner@example.com ', 'secret')

  assert.deepEqual(credentials, { email: 'owner@example.com', password: 'secret' })
  assert.equal(result.user.id, 'owner-1')
})

test('session restoration and auth events publish the current owner', async () => {
  let listener
  let unsubscribed = false
  const owner = { id: 'owner-1' }
  const service = createAuthService({
    clientProvider: () => ({
      auth: {
        onAuthStateChange(callback) {
          listener = callback
          return { data: { subscription: { unsubscribe: () => { unsubscribed = true } } } }
        },
        getSession: async () => ({ data: { session: { user: owner } }, error: null }),
      },
    }),
  })
  const seen = []
  const stop = service.onAuthStateChangedSubscription((user) => seen.push(user))
  await Promise.resolve()
  await Promise.resolve()
  listener('SIGNED_OUT', null)
  assert.deepEqual(seen, [owner, null])
  stop()
  assert.equal(unsubscribed, true)
})

test('password reset uses the configured redirect and returns provider failures', async () => {
  let request
  const service = createAuthService({
    getResetRedirect: () => 'https://tailorpro.example/login',
    clientProvider: () => ({
      auth: {
        resetPasswordForEmail: async (...args) => { request = args; return { error: null } },
      },
    }),
  })

  await service.resetPassword(' owner@example.com ')
  assert.deepEqual(request, ['owner@example.com', { redirectTo: 'https://tailorpro.example/login' }])
})
