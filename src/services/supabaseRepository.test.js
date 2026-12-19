import test from 'node:test'
import assert from 'node:assert/strict'
import { SupabaseRepository } from './supabaseRepository.js'

const businessId = 'b2c0f7f6-a976-4b0c-a4ef-38f900600001'
const customerUuid = 'b2c0f7f6-a976-4b0c-a4ef-38f900600002'
const orderUuid = 'b2c0f7f6-a976-4b0c-a4ef-38f900600003'
const owner = { id: 'b2c0f7f6-a976-4b0c-a4ef-38f900600004' }

function makeClient(rows = {}, onRpc = async () => ({ data: { business_id: businessId, revision: 1 }, error: null })) {
  return {
    auth: { getUser: async () => ({ data: { user: owner }, error: null }) },
    from(table) {
      let filters = {}
      const response = rows[table] || []
      const query = {
        select() { return this },
        eq(key, value) { filters[key] = value; return this },
        order() { return this },
        maybeSingle() {
          return Promise.resolve({
            data: response.find((row) => Object.entries(filters).every(([key, value]) => row[key] === value)) || null,
            error: null,
          })
        },
        then(resolve, reject) {
          const result = response.filter((row) => Object.entries(filters).every(([key, value]) => row[key] === value))
          return Promise.resolve({ data: result, error: null }).then(resolve, reject)
        },
      }
      return query
    },
    rpc(name, payload) { return onRpc(name, payload) },
  }
}

function workspaceRows() {
  return {
    tailorpro_businesses: [{ id: businessId, revision: 4, owner_uid: owner.id }],
    tailorpro_customers: [{
      business_id: businessId, id: customerUuid, legacy_id: 'customer-legacy',
      name: 'Asha Rao', phone: '9876543210', email: 'asha@example.com', archived: false,
    }],
    tailorpro_measurements: [],
    tailorpro_orders: [{
      business_id: businessId, id: orderUuid, legacy_id: 'TP-2401',
      customer_id: customerUuid, customer: 'Asha Rao', garment: 'Kurta', tailor: '',
      due_date: '2026-12-12', amount: '2400.00', advance: '400.00', status: 'New',
      order_date: '2026-12-05', measurement_id: null, quantity: '2',
      fabric_details: 'Cotton', remarks: 'Blue thread',
    }],
    tailorpro_order_items: [{
      business_id: businessId, order_id: orderUuid, position: 1, garment: 'Kurta',
      quantity: '2', unit_price: '1200.00', fabric_details: 'Cotton', remarks: 'Blue thread',
      measurement_values: { Waist: '30' }, measurement_unit: 'in', measurement_id: null,
    }],
    tailorpro_order_measurement_photos: [],
    tailorpro_payments: [{
      business_id: businessId, id: 'payment-uuid', legacy_id: 'payment-legacy',
      order_id: orderUuid, customer: 'Asha Rao', payment_date: '2026-12-05',
      amount: '400.00', method: 'UPI', type: 'Advance',
    }],
    tailorpro_staff: [],
    tailorpro_inventory: [],
    tailorpro_business_settings: [{
      business_id: businessId, business_name: 'Asha Tailors', owner: 'Asha Rao',
      email: 'asha@example.com', phone: '9876543210', address: '', currency: 'INR',
      reminders: true, low_stock_alerts: true,
    }],
  }
}

test('Supabase UUID relations map back to stable TailorPro legacy IDs', async () => {
  const repository = new SupabaseRepository({ clientProvider: () => makeClient(workspaceRows()) })

  const result = await repository.load()

  assert.equal(result.status, 'ready')
  assert.equal(result.revision, 4)
  assert.equal(result.data.customers[0].id, 'customer-legacy')
  assert.equal(result.data.orders[0].id, 'TP-2401')
  assert.equal(result.data.orders[0].customerId, 'customer-legacy')
  assert.equal(result.data.orders[0].items[0].quantity, 2)
  assert.equal(result.data.orders[0].items[0].unitPrice, 1200)
  assert.deepEqual(result.data.orders[0].items[0].measurementValues, { Waist: '30' })
  assert.equal(result.data.orders[0].items[0].measurementUnit, 'in')
  assert.equal(result.data.payments[0].orderId, 'TP-2401')
  assert.equal(result.data.settings.currency, 'INR')
})

test('workspace writes use the owner-checked atomic RPC and revision', async () => {
  let rpcCall
  const client = makeClient({}, async (name, payload) => {
    rpcCall = { name, payload }
    return { data: { business_id: businessId, revision: 9 }, error: null }
  })
  const repository = new SupabaseRepository({ clientProvider: () => client, workspaceBusinessId: businessId })
  const workspace = {
    customers: [], measurements: [],
    orders: [{ id: 'TP-2402', items: [{ garment: 'Blouse', quantity: 2, unitPrice: 950, measurementValues: { Bust: '34' }, measurementUnit: 'in' }] }],
    payments: [], staff: [], inventory: [], settings: {},
  }

  const revision = await repository.saveWorkspace(workspace, 8)

  assert.equal(revision, 9)
  assert.equal(rpcCall.name, 'tailorpro_save_workspace_with_item_details')
  assert.equal(rpcCall.payload.p_business_id, businessId)
  assert.equal(rpcCall.payload.p_expected_revision, 8)
  assert.equal(rpcCall.payload.p_workspace, workspace)
  assert.deepEqual(rpcCall.payload.p_workspace.orders[0].items[0].measurementValues, { Bust: '34' })
  assert.equal(rpcCall.payload.p_owner_uid, null)
  assert.equal(rpcCall.payload.p_import_mode, false)
})

test('unauthenticated workspace loading is rejected before database reads', async () => {
  const repository = new SupabaseRepository({
    clientProvider: () => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) } }),
  })

  await assert.rejects(repository.load(), /Sign in to your Supabase owner account/)
})

test('workspace loading rejects a Firebase UID before it reaches the owner_uid UUID column', async () => {
  let databaseReads = 0
  const repository = new SupabaseRepository({
    clientProvider: () => ({
      auth: { getUser: async () => ({ data: { user: { id: 'firebase-user-123' } }, error: null }) },
      from() { databaseReads += 1; throw new Error('database query should not run') },
    }),
  })

  await assert.rejects(repository.load(), /invalid Supabase UUID for owner_uid/)
  assert.equal(databaseReads, 0)
})

test('measurement photo RPC stores UUID metadata and the photo remains linked after reload', async () => {
  const rows = workspaceRows()
  let rpcCall
  const photo = {
    path: 'businesses/' + businessId + '/orders/' + orderUuid + '/measurement/measurement-upload-1.jpg',
    name: 'measurement.jpg',
    contentType: 'image/jpeg',
    size: 1024,
    uploadedAt: '2026-12-08T00:00:00.000Z',
  }
  const client = makeClient(rows, async (name, payload) => {
    rpcCall = { name, payload }
    rows.tailorpro_order_measurement_photos = [{
      business_id: payload.p_business_id,
      order_id: payload.p_order_id,
      object_path: payload.p_path,
      original_name: payload.p_name,
      content_type: payload.p_content_type,
      byte_size: payload.p_size,
      uploaded_at: payload.p_uploaded_at,
    }]
    return { data: { id: 'photo-row-id', ...photo }, error: null }
  })
  const repository = new SupabaseRepository({ clientProvider: () => client })

  const linked = await repository.updateOrder('TP-2401', { measurementPhoto: photo })
  const refreshed = await repository.load()

  assert.equal(rpcCall.name, 'tailorpro_link_order_photo')
  assert.equal(rpcCall.payload.p_business_id, businessId)
  assert.equal(rpcCall.payload.p_order_id, orderUuid)
  assert.equal(rpcCall.payload.p_owner_uid, null)
  assert.equal(linked.record.measurementPhoto.path, photo.path)
  assert.equal(refreshed.data.orders.find((order) => order.id === 'TP-2401').measurementPhoto.path, photo.path)
})

const kurta = { id: 'b2c0f7f6-a976-4b0c-a4ef-38f900600009', name: 'Kurta', archived: false }

test('garment saves normalize names, reuse duplicates and protect garments on old orders', async () => {
  const rows = workspaceRows()
  let calls = 0
  const client = makeClient(rows, async (name, payload) => {
    assert.equal(name, 'tailorpro_save_garment_library')
    assert.equal(payload.p_business_id, businessId)
    assert.equal(payload.p_expected_revision, 4 + calls++)
    assert.equal(payload.p_restore, null)
    rows.tailorpro_garment_types = payload.p_types.map(type => ({ ...type, business_id: businessId }))
    rows.tailorpro_businesses[0].revision++
    return { data: { revision: 4 + calls } }
  })
  const repo = new SupabaseRepository({ clientProvider: () => client })
  const add = name => repo.changeGarment('add', { name })
  for (const name of [' ', ' Lehenga ', 'SAREE   blouse', '__custom_garment__', 'a'.repeat(81)]) {
    await assert.rejects(add(name), /unique clothing name/)
  }
  const { record } = await add(' Kurta ')
  assert.equal(record.name, 'Kurta')
  assert.deepEqual((await add(' kurta ')).record, record)
  assert.equal(calls, 1)
  await assert.rejects(repo.changeGarment('rename', { id: record.id, name: 'New' }), /history/)
  await assert.rejects(repo.changeGarment('delete', record), /history/)
  const archived = await repo.changeGarment('archive', record)
  assert.equal(archived.data.garmentTypes[0].archived, true)
  assert.equal(archived.data.orders[0].items[0].garment, 'Kurta')
  await assert.rejects(add('kurta'), /archived/)
  const free = (await add(' New    style ')).record
  assert.equal(free.name, 'New style')
  await repo.changeGarment('rename', { id: free.id, name: 'Newer' })
  await repo.changeGarment('delete', free)
  assert.equal((await repo.load()).data.garmentTypes.length, 1)
})

test('a concurrent library addition reloads the winning type without overwriting other records', async () => {
  const rows = workspaceRows()
  let attempts = 0
  const client = makeClient(rows, async () => {
    attempts++
    rows.tailorpro_garment_types = [{ ...kurta, business_id: businessId }]
    rows.tailorpro_businesses[0].revision++
    return { error: { code: '40001', message: 'Conflict' } }
  })
  const repo = new SupabaseRepository({ clientProvider: () => client })
  const result = await repo.changeGarment('add', { name: ' KURTA ' })
  assert.deepEqual(result.record, kurta)
  assert.equal(attempts, 1)
})

test('restore includes the library atomically and older backups leave the library alone', async () => {
  const rows = workspaceRows()
  rows.tailorpro_garment_types = [{ ...kurta, business_id: businessId }]
  const calls = []
  const repo = new SupabaseRepository({ clientProvider: () => makeClient(rows, async (name, payload) => {
    calls.push({ name, payload })
    return { data: { revision: 5 } }
  }) })
  const { data } = await repo.exportBackup()
  assert.deepEqual(data.garmentTypes, [kurta])
  await repo.replaceData(data, { confirmed: true })
  assert.equal(calls[0].name, 'tailorpro_save_garment_library')
  assert.deepEqual(calls[0].payload.p_types, [kurta])
  assert.deepEqual(calls[0].payload.p_restore, data)
  const invalid = { ...data, garmentTypes: [kurta, { ...kurta, name: 'KURTA', id: orderUuid }] }
  await assert.rejects(repo.replaceData(invalid, { confirmed: true }), /already exists/)
  delete data.garmentTypes
  await repo.replaceData(data, { confirmed: true })
  assert.equal(calls.length, 2)
  assert.equal(calls[1].name, 'tailorpro_save_workspace_with_item_details')
})
