import assert from 'node:assert/strict'
import test from 'node:test'
import { createOrderMeasurementPhotoService } from './orderMeasurementPhotos.js'

const businessId = 'a2c0f7f6-a976-4b0c-a4ef-38f900600001'
const orderUuid = 'a2c0f7f6-a976-4b0c-a4ef-38f900600002'
const owner = { id: 'a2c0f7f6-a976-4b0c-a4ef-38f900600003' }

function createClient({ uploadError = null, authUser = owner, business = { id: businessId }, order = { id: orderUuid } } = {}) {
  const uploads = []
  const removals = []
  const calls = []
  const lookups = []
  const client = {
    auth: { getUser: async () => ({ data: { user: authUser }, error: null }) },
    from(table) {
      const filters = {}
      const query = {
        select() { return this },
        eq(field, value) { filters[field] = value; return this },
        maybeSingle() {
          lookups.push({ table, filters: { ...filters } })
          return Promise.resolve({
            data: table === 'tailorpro_businesses' ? business : order,
            error: null,
          })
        },
      }
      return query
    },
    storage: {
      from(bucket) {
        return {
          upload: async (path, file, options) => {
            uploads.push({ bucket, path, file, options })
            return { data: { created_at: '2026-12-05T00:00:00.000Z' }, error: uploadError }
          },
          remove: async (paths) => {
            removals.push({ bucket, paths })
            return { error: null }
          },
          download: async () => ({ data: new Blob(['photo']), error: null }),
        }
      },
    },
    rpc: async (name, payload) => {
      calls.push({ name, payload })
      return { error: null }
    },
  }
  return { client, uploads, removals, calls, lookups }
}

test('photo upload uses the private bucket and owner/order UUID path', async () => {
  const fake = createClient()
  const service = createOrderMeasurementPhotoService({ clientProvider: () => fake.client })
  const file = { name: 'paper.png', type: 'image/png', size: 1200 }

  const photo = await service.uploadOrderMeasurementPhoto({ orderId: 'TP-100', file, uploadId: 'upload-1' })

  assert.equal(fake.uploads[0].bucket, 'order-measurement-photos')
  assert.equal(fake.uploads[0].path, 'businesses/' + businessId + '/orders/' + orderUuid + '/measurement/measurement-upload-1.png')
  assert.deepEqual(fake.uploads[0].options, {
    contentType: 'image/png',
    cacheControl: '3600',
    upsert: false,
  })
  assert.deepEqual(fake.lookups[0], { table: 'tailorpro_businesses', filters: { owner_uid: owner.id } })
  assert.equal(photo.name, 'paper.png')
  assert.equal(photo.contentType, 'image/png')
})

test('photo upload rejects a missing owner UUID before querying UUID columns', async () => {
  const fake = createClient({ authUser: { id: '' } })
  const service = createOrderMeasurementPhotoService({ clientProvider: () => fake.client })

  await assert.rejects(
    service.uploadOrderMeasurementPhoto({ orderId: 'TP-100', file: { type: 'image/png', size: 100 }, uploadId: 'upload-1' }),
    /valid Supabase owner UUID.*owner_uid UUID column/i,
  )
  assert.deepEqual(fake.lookups, [])
  assert.deepEqual(fake.uploads, [])
})

test('Firebase UID is not cast to owner_uid; the signed-in Supabase owner UUID is the mapping key', async () => {
  const fake = createClient({ authUser: { id: 'firebase-user-123' } })
  const service = createOrderMeasurementPhotoService({ clientProvider: () => fake.client })

  await assert.rejects(
    service.uploadOrderMeasurementPhoto({ orderId: 'TP-100', file: { type: 'image/png', size: 100 }, uploadId: 'upload-1' }),
    /valid Supabase owner UUID.*Firebase UIDs cannot be used/i,
  )
  assert.deepEqual(fake.lookups, [])
  assert.deepEqual(fake.uploads, [])
})

test('photo upload rejects a missing business UUID before looking up or uploading an order', async () => {
  const fake = createClient({ business: { id: '' } })
  const service = createOrderMeasurementPhotoService({ clientProvider: () => fake.client })

  await assert.rejects(
    service.uploadOrderMeasurementPhoto({ orderId: 'TP-100', file: { type: 'image/png', size: 100 }, uploadId: 'upload-1' }),
    /missing a valid business UUID/i,
  )
  assert.equal(fake.lookups.length, 1)
  assert.equal(fake.lookups[0].table, 'tailorpro_businesses')
  assert.deepEqual(fake.uploads, [])
})

test('photo upload rejects an order without a valid UUID before Storage upload', async () => {
  const fake = createClient({ order: { id: '' } })
  const service = createOrderMeasurementPhotoService({ clientProvider: () => fake.client })

  await assert.rejects(
    service.uploadOrderMeasurementPhoto({ orderId: 'TP-100', file: { type: 'image/png', size: 100 }, uploadId: 'upload-1' }),
    /saved order is missing a valid order UUID/i,
  )
  assert.equal(fake.lookups[1].table, 'tailorpro_orders')
  assert.deepEqual(fake.uploads, [])
})

test('photo upload rejects disallowed types before contacting Supabase', async () => {
  let calls = 0
  const service = createOrderMeasurementPhotoService({ clientProvider: () => { calls += 1; return {} } })

  await assert.rejects(
    service.uploadOrderMeasurementPhoto({
      orderId: 'TP-100',
      file: { name: 'bad.svg', type: 'image/svg+xml', size: 20 },
      uploadId: 'upload-1',
    }),
    /Choose a JPG, PNG or WEBP image/,
  )
  assert.equal(calls, 0)
})

test('photo deletion removes only the requested object and unlinks its metadata', async () => {
  const fake = createClient()
  const service = createOrderMeasurementPhotoService({ clientProvider: () => fake.client })
  const path = 'businesses/' + businessId + '/orders/' + orderUuid + '/measurement/measurement-one.jpg'

  await service.deleteOrderMeasurementPhoto(path)

  assert.deepEqual(fake.removals, [{ bucket: 'order-measurement-photos', paths: [path] }])
  assert.deepEqual(fake.calls, [{
    name: 'tailorpro_unlink_order_photo',
    payload: { p_business_id: businessId, p_path: path },
  }])
})

test('private photo reads return the downloaded object blob', async () => {
  const fake = createClient()
  const service = createOrderMeasurementPhotoService({ clientProvider: () => fake.client })
  const path = 'businesses/' + businessId + '/orders/' + orderUuid + '/measurement/measurement-one.jpg'

  const blob = await service.getOrderMeasurementPhotoBlob(path)

  assert.equal(await blob.text(), 'photo')
})
