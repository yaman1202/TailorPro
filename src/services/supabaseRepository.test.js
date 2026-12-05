import test from 'node:test'
import assert from 'node:assert/strict'
import { SupabaseRepository } from './supabaseRepository.js'

function makeClient(rows, onRpc = () => ({ data: 1, error: null })) {
  return {
    from(table) {
      const response = { data: rows[table] || [], error: null }
      const query = {
        select() { return this },
        eq() { return this },
        order() { return this },
        maybeSingle() {
          return Promise.resolve({ ...response, data: response.data[0] || null })
        },
        then(resolve, reject) {
          return Promise.resolve(response).then(resolve, reject)
        },
      }
      return query
    },
    rpc(name, payload) {
      return onRpc(name, payload)
    },
  }
}

test('Supabase repository maps workspace rows to the canonical TailorPro order shape', async () => {
  const client = makeClient({
    businesses: [{ id: 'studio-1', revision: 4 }],
    customers: [{ business_id: 'studio-1', id: 'customer-1', name: 'Asha Rao', phone: '9876543210', archived: false }],
    measurements: [],
    orders: [{
      business_id: 'studio-1',
      id: 'order-1',
      customer_id: 'customer-1',
      customer: 'Asha Rao',
      garment: 'Kurta',
      tailor: '',
      due_date: '2026-12-12',
      amount: '2400.00',
      advance: '400.00',
      status: 'New',
      created_at: '2026-12-05',
      measurement_id: null,
      measurement_photo: null,
      quantity: '2',
      fabric_details: 'Cotton',
      remarks: 'Blue thread',
    }],
    order_items: [{
      business_id: 'studio-1',
      id: 'order-1:1',
      order_id: 'order-1',
      customer_id: 'customer-1',
      position: 1,
      garment: 'Kurta',
      quantity: '2',
      fabric_details: 'Cotton',
      remarks: 'Blue thread',
      measurement_id: null,
    }],
    payments: [{
      business_id: 'studio-1',
      id: 'payment-1',
      order_id: 'order-1',
      customer: 'Asha Rao',
      date: '2026-12-05',
      amount: '400.00',
      method: 'UPI',
      type: 'Advance',
    }],
    staff: [],
    inventory: [],
    business_settings: [{
      business_id: 'studio-1',
      business_name: 'Asha Tailors',
      owner: 'Asha Rao',
      email: 'asha@example.com',
      phone: '9876543210',
      address: '',
      currency: 'INR',
      reminders: true,
      low_stock_alerts: true,
    }],
  })
  const repository = new SupabaseRepository({ clientProvider: () => client, workspaceBusinessId: 'studio-1' })

  const result = await repository.load()

  assert.equal(result.status, 'ready')
  assert.equal(result.revision, 4)
  assert.deepEqual(result.data.orders[0].items, [{
    garment: 'Kurta',
    quantity: 2,
    fabricDetails: 'Cotton',
    remarks: 'Blue thread',
  }])
  assert.equal(result.data.payments[0].orderId, 'order-1')
  assert.equal(result.data.inventory.length, 0)
  assert.equal(result.data.settings.currency, 'INR')
})

test('Supabase repository saves through the atomic workspace RPC with its revision', async () => {
  let rpcCall
  const client = makeClient({}, (name, payload) => {
    rpcCall = { name, payload }
    return Promise.resolve({ data: 9, error: null })
  })
  const repository = new SupabaseRepository({ clientProvider: () => client, workspaceBusinessId: 'studio-1' })
  const workspace = { customers: [], measurements: [], orders: [], payments: [], staff: [], inventory: [], settings: null }

  const revision = await repository.saveWorkspace(workspace, 8)

  assert.equal(revision, 9)
  assert.equal(rpcCall.name, 'tailorpro_save_workspace')
  assert.equal(rpcCall.payload.p_business_id, 'studio-1')
  assert.equal(rpcCall.payload.p_expected_revision, 8)
  assert.equal(rpcCall.payload.p_workspace, workspace)
  assert.equal(rpcCall.payload.p_owner_uid, null)
})
