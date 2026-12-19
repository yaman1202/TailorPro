import { getSupabaseClient } from './supabaseClient.js'

const MAX_PHOTO_BYTES = 10 * 1024 * 1024
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const BUCKET = 'order-measurement-photos'
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/

function assertOrderId(orderId) {
  if (typeof orderId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(orderId)) {
    throw new Error('Order ID is invalid for a measurement photo upload.')
  }
}

function assertUuid(value, label, message) {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new Error(message || `${label} is missing or is not a valid Supabase UUID.`)
  }
}

function assertPhotoFile(file) {
  if (!file || !ALLOWED_TYPES.has(file.type) || !Number.isSafeInteger(file.size)
    || file.size <= 0 || file.size > MAX_PHOTO_BYTES) {
    throw new Error('Choose a JPG, PNG or WEBP image up to 10 MB.')
  }
}

function parsePhotoPath(path) {
  if (typeof path !== 'string') throw new Error('Measurement photo path is invalid.')
  const [root, businessId, orders, orderId, folder, filename, ...extra] = path.split('/')
  const parts = filename?.split('.') || []
  if (root !== 'businesses' || orders !== 'orders' || folder !== 'measurement' || extra.length
    || !UUID.test(businessId || '') || !UUID.test(orderId || '')
    || parts.length !== 2 || !/^measurement-[A-Za-z0-9-]+$/.test(parts[0])
    || !['jpg', 'png', 'webp'].includes(parts[1])) {
    throw new Error('Measurement photo path is invalid.')
  }
  return { businessId, orderId }
}

export function createOrderMeasurementPhotoService({ clientProvider = getSupabaseClient } = {}) {
  async function getOwnerBusiness(client) {
    const userResult = await client.auth.getUser()
    if (userResult.error) throw userResult.error
    const user = userResult.data?.user
    if (!user) throw new Error('Sign in as the TailorPro owner before accessing measurement photos.')
    assertUuid(
      user.id,
      'Supabase owner UUID',
      'Your signed-in account is missing a valid Supabase owner UUID. Firebase UIDs cannot be used in the owner_uid UUID column.',
    )

    const result = await client.from('tailorpro_businesses')
      .select('id')
      .eq('owner_uid', user.id)
      .maybeSingle()
    if (result.error) throw result.error
    if (!result.data) throw new Error('Initialize the TailorPro business profile before adding measurement photos.')
    assertUuid(result.data.id, 'Supabase business UUID', 'The TailorPro business is missing a valid business UUID.')
    return result.data
  }

  async function getOrder(client, businessId, legacyOrderId) {
    const result = await client.from('tailorpro_orders')
      .select('id')
      .eq('business_id', businessId)
      .eq('legacy_id', legacyOrderId)
      .maybeSingle()
    if (result.error) throw result.error
    if (!result.data) throw new Error('Order was not found. Save the order before uploading its measurement photo.')
    assertUuid(result.data.id, 'Supabase order UUID', 'The saved order is missing a valid order UUID.')
    return result.data
  }

  async function assertOwnsPhotoPath(client, path) {
    const parsed = parsePhotoPath(path)
    const business = await getOwnerBusiness(client)
    if (business.id.toLowerCase() !== parsed.businessId.toLowerCase()) {
      throw new Error('This measurement photo does not belong to the signed-in owner.')
    }
    return business
  }

  async function uploadOrderMeasurementPhoto({ orderId, file, uploadId }) {
    assertOrderId(orderId)
    assertPhotoFile(file)
    if (typeof uploadId !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(uploadId)) {
      throw new Error('Measurement photo upload ID is invalid.')
    }

    const client = clientProvider()
    const business = await getOwnerBusiness(client)
    const order = await getOrder(client, business.id, orderId)
    const name = 'measurement-' + uploadId + '.' + EXTENSIONS[file.type]
    const path = 'businesses/' + business.id + '/orders/' + order.id + '/measurement/' + name
    const { data, error } = await client.storage.from(BUCKET).upload(path, file, {
      contentType: file.type,
      cacheControl: '3600',
      // New paths include a per-selection UUID. Create-only uploads need only
      // the scoped INSERT policy; Storage upsert also requires SELECT/UPDATE,
      // which are intentionally limited to photos already linked in metadata.
      upsert: false,
    })
    if (error) throw new Error('Supabase Storage could not save the measurement photo: ' + error.message, { cause: error })

    return {
      path,
      name: file.name || name,
      contentType: file.type,
      size: file.size,
      uploadedAt: data?.created_at || new Date().toISOString(),
    }
  }

  async function deleteOrderMeasurementPhoto(path) {
    const client = clientProvider()
    const business = await assertOwnsPhotoPath(client, path)
    const { error } = await client.storage.from(BUCKET).remove([path])
    if (error) throw new Error('Supabase Storage could not remove the measurement photo: ' + error.message, { cause: error })

    const unlinked = await client.rpc('tailorpro_unlink_order_photo', {
      p_business_id: business.id,
      p_path: path,
    })
    if (unlinked.error) {
      throw new Error('The photo file was removed, but its database link could not be cleared: ' + unlinked.error.message, { cause: unlinked.error })
    }
  }

  async function getOrderMeasurementPhotoBlob(path) {
    const client = clientProvider()
    await assertOwnsPhotoPath(client, path)
    const { data, error } = await client.storage.from(BUCKET).download(path)
    if (error) throw new Error('Supabase Storage could not load the measurement photo: ' + error.message, { cause: error })
    return data
  }

  return { uploadOrderMeasurementPhoto, deleteOrderMeasurementPhoto, getOrderMeasurementPhotoBlob }
}

const photoService = createOrderMeasurementPhotoService()
export const uploadOrderMeasurementPhoto = (...args) => photoService.uploadOrderMeasurementPhoto(...args)
export const deleteOrderMeasurementPhoto = (...args) => photoService.deleteOrderMeasurementPhoto(...args)
export const getOrderMeasurementPhotoBlob = (...args) => photoService.getOrderMeasurementPhotoBlob(...args)
