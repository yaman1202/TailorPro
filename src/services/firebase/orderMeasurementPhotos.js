import { deleteObject, getBlob, getMetadata, ref, uploadBytes } from 'firebase/storage'
import { getAuth } from 'firebase/auth'
import firebaseApp from './firebaseApp.js'
import { FIREBASE_BUSINESS_ID } from './firebaseBusinessConfig.js'

const MAX_PHOTO_BYTES = 10 * 1024 * 1024
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

function assertSafeOrderId(orderId) {
  if (typeof orderId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(orderId)) {
    throw new Error('Order ID is invalid for a measurement photo upload.')
  }
}

function makeUploadId() {
  const suffix = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
  return suffix.replace(/[^A-Za-z0-9-]/g, '')
}

function explainStorageError(error) {
  const response = String(error?.customData?.serverResponse || '')
  if (error?.code === 'storage/bucket-not-found') {
    return new Error('The configured Firebase Storage bucket was not found. Create the project’s default Storage bucket, then retry.', { cause: error })
  }
  if (error?.code === 'storage/unauthorized' || /\b(402|403)\b/.test(response)) {
    return new Error('Firebase Storage rejected access. Cloud Storage for Firebase requires the Blaze plan, and the signed-in owner must pass the Storage Rules.', { cause: error })
  }
  return error
}

async function getAuthorizedStorage() {
  const auth = getAuth(firebaseApp)
  await auth.authStateReady()
  if (!auth.currentUser) throw new Error('Sign in as the TailorPro owner before uploading measurement photos.')
  const { getStorage } = await import('firebase/storage')
  return { storage: getStorage(firebaseApp), uid: auth.currentUser.uid }
}

export async function uploadOrderMeasurementPhoto({ orderId, file, uploadId = makeUploadId() }) {
  assertSafeOrderId(orderId)
  if (typeof uploadId !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(uploadId)) {
    throw new Error('Measurement photo upload ID is invalid.')
  }
  if (!file || !ALLOWED_TYPES.has(file.type) || !Number.isSafeInteger(file.size)
    || file.size <= 0 || file.size > MAX_PHOTO_BYTES) {
    throw new Error('Choose a JPG, PNG or WEBP image up to 10 MB.')
  }
  const { storage, uid } = await getAuthorizedStorage()
  const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[file.type]
  const name = `measurement-${uploadId}.${extension}`
  const path = `businesses/${FIREBASE_BUSINESS_ID}/orders/${orderId}/measurement/${name}`
  const objectRef = ref(storage, path)
  let existing
  try {
    existing = await getMetadata(objectRef)
  } catch (error) {
    if (error?.code !== 'storage/object-not-found') throw explainStorageError(error)
  }
  if (existing) {
    const metadata = existing.customMetadata || {}
    if (Number(existing.size) !== file.size || existing.contentType !== file.type
      || metadata.orderId !== orderId || metadata.uploadedBy !== uid) {
      throw new Error('A different measurement photo already exists for this upload ID. Keep the original photo selected and retry.')
    }
    return {
      path,
      name,
      contentType: file.type,
      size: file.size,
      uploadedAt: existing.timeCreated || new Date().toISOString(),
    }
  }

  try {
    const snapshot = await uploadBytes(objectRef, file, {
      contentType: file.type,
      customMetadata: { orderId, uploadedBy: uid },
    })
    return {
      path,
      name,
      contentType: file.type,
      size: file.size,
      uploadedAt: snapshot.metadata.timeCreated || new Date().toISOString(),
    }
  } catch (error) {
    throw explainStorageError(error)
  }
}

export async function deleteOrderMeasurementPhoto(path) {
  if (typeof path !== 'string' || !path.startsWith(`businesses/${FIREBASE_BUSINESS_ID}/orders/`)) return
  const { storage } = await getAuthorizedStorage()
  await deleteObject(ref(storage, path))
}

export async function getOrderMeasurementPhotoBlob(path) {
  if (typeof path !== 'string' || !path.startsWith(`businesses/${FIREBASE_BUSINESS_ID}/orders/`)) {
    throw new Error('Measurement photo path is invalid.')
  }
  const { storage } = await getAuthorizedStorage()
  return getBlob(ref(storage, path), MAX_PHOTO_BYTES)
}
