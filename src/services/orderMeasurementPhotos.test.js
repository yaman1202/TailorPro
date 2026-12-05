Warning: fs was declared with const; use let for reassignable variables.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createOrderMeasurementPhotoService } from './orderMeasurementPhotos.js'

const businessId = 'a2c0f7f6-a976-4b0c-a4ef-38f900600001'
const orderUuid = 'a2c0f7f6-a976-4b0c-a4ef-38f900600002'
const owner = { id: 'owner-auth-1' }

function createClient({ uploadError = null } = {}) {
  const uploads = []
  const removals = []
  const calls = []
  const client = {
    auth: { getUser: async () => ({ data: { user: owner }, error: null }) },
    from(table) {
      const query = {
        select() { return this },
        eq() { return this },
        maybeSingle() {
          return Promise.resolve({
            data: table === 'tailorpro_businesses' ? { id: businessId } : { id: orderUuid },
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
  return { client, uploads, removals, calls }
}

test('photo upload uses the private bucket and owner/order UUID path', async () => {
  const fake = createClient()
  const service = createOrderMeasurementPhotoService({ clientProvider: () => fake.client })
  const file = { name: 'paper.png', type: 'image/png', size: 1200 }

  const photo = await service.uploadOrderMeasurementPhoto({ orderId: 'TP-100', file, uploadId: 'upload-1' })

  assert.equal(fake.uploads[0].bucket, 'order-measurement-photos')
  assert.equal(fake.uploads[0].path, 'businesses/' + businessId + '/orders/' + orderUuid + '/measurement/measurement-upload-1.png')
  assert.equal(photo.name, 'paper.png')
  assert.equal(photo.contentType, 'image/png')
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
