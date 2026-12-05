import { getSupabaseClient } from './supabaseClient.js'

const MAX_PHOTO_BYTES = 10 * 1024 * 1024
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const bucketName = 'order-photos'

function usesSupabaseStorage() {
  return import.meta.env?.VITE_DATA_REPOSITORY === 'supabase'
}

function businessId() {
  return import.meta.env?.VITE_SUPABASE_BUSINESS_ID
    || import.meta.env?.VITE_FIREBASE_BUSINESS_ID
    || 'tailorpro-dev-802c2'
}

function assertOrderId(orderId) {
  if (typeof orderId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(orderId)) {
    throw new Error('Order ID is invalid for a measurement photo upload.')
  }
}

function assertPhotoPath(path) {
  const prefix = 'businesses/' + businessId() + '/orders/'
  if (typeof path !== 'string' || !path.startsWith(prefix)
    || !/^businesses\/[A-Za-z0-9_-]+\/orders\/[A-Za-z0-9_-]+\/measurement\/measurement-[A-Za-z0-9-]+\.(jpg|png|webp)$/.test(path)) {
    throw new Error('Measurement photo path is invalid.')
  }
}

export async function uploadOrderMeasurementPhoto({ orderId, file, uploadId }) {
  if (!usesSupabaseStorage()) {
    const legacy = await import('./firebase/orderMeasurementPhotos.js')
    return legacy.uploadOrderMeasurementPhoto({ orderId, file, uploadId })
  }
  assertOrderId(orderId)
  if (typeof uploadId !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(uploadId)) {
    throw new Error('Measurement photo upload ID is invalid.')
  }
  if (!file || !ALLOWED_TYPES.has(file.type) || !Number.isSafeInteger(file.size)
    || file.size <= 0 || file.size > MAX_PHOTO_BYTES) {
    throw new Error('Choose a JPG, PNG or WEBP image up to 10 MB.')
  }
  const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[file.type]
  const name = 'measurement-' + uploadId + '.' + extension
  const path = 'businesses/' + businessId() + '/orders/' + orderId + '/measurement/' + name
  const { data, error } = await getSupabaseClient().storage.from(bucketName).upload(path, file, {
    contentType: file.type,
    cacheControl: '3600',
    upsert: true,
  })
  if (error) throw new Error('Supabase Storage could not save the measurement photo: ' + error.message, { cause: error })
  return {
    path,
    name,
    contentType: file.type,
    size: file.size,
    uploadedAt: data?.created_at || new Date().toISOString(),
  }
}

export async function deleteOrderMeasurementPhoto(path) {
  if (!usesSupabaseStorage()) {
    const legacy = await import('./firebase/orderMeasurementPhotos.js')
    return legacy.deleteOrderMeasurementPhoto(path)
  }
  assertPhotoPath(path)
  const { error } = await getSupabaseClient().storage.from(bucketName).remove([path])
  if (error) throw new Error('Supabase Storage could not remove the measurement photo: ' + error.message, { cause: error })
}

export async function getOrderMeasurementPhotoBlob(path) {
  if (!usesSupabaseStorage()) {
    const legacy = await import('./firebase/orderMeasurementPhotos.js')
    return legacy.getOrderMeasurementPhotoBlob(path)
  }
  assertPhotoPath(path)
  const { data, error } = await getSupabaseClient().storage.from(bucketName).download(path)
  if (error) throw new Error('Supabase Storage could not load the measurement photo: ' + error.message, { cause: error })
  return data
}
