Warning: fs was declared with const; use let for reassignable variables.
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { createClient } from '@supabase/supabase-js'
import { Buffer } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { validateData } from '../src/services/validation.js'

const args = process.argv.slice(2)
const confirmed = args.includes('--confirm')
const explicitDryRun = args.includes('--dry-run')
const reportArg = args.findIndex((arg) => arg === '--report')
const reportPath = resolve(reportArg >= 0
  ? (args[reportArg + 1] || 'tailorpro-migration-report.json')
  : 'tailorpro-migration-report.json')
const PHOTO_BUCKET = 'order-measurement-photos'
const MAX_PHOTO_BYTES = 10 * 1024 * 1024
const dataCollections = ['customers', 'measurements', 'orders', 'payments', 'staff', 'inventory']
const legacyBusinessId = process.env.FIREBASE_BUSINESS_ID
const firebaseProjectId = process.env.FIREBASE_PROJECT_ID
const firebaseBucketName = process.env.FIREBASE_STORAGE_BUCKET
const credentialPath = process.env.GOOGLE_APPLICATION_CREDENTIALS
const supabaseUrl = process.env.SUPABASE_URL
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const ownerUid = process.env.SUPABASE_OWNER_UID
let stage = 'source setup'

function requireEnv(value, name) {
  if (!value || !String(value).trim()) throw new Error('Missing required environment variable: ' + name)
  return String(value).trim()
}

function cleanRecord(collection, record, documentId) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new Error('A Firebase ' + collection + ' record is not an object.')
  }
  if (record.id && record.id !== documentId) {
    throw new Error('A Firebase ' + collection + ' document ID does not match its stored ID.')
  }
  const output = { ...record, id: documentId }
  if (collection === 'measurements') delete output.versionKeyId
  if (collection === 'orders') {
    delete output.paidMinorUnits
    delete output.paymentCount
    if (!Array.isArray(output.items) || output.items.length === 0) {
      output.items = [{
        garment: output.garment,
        quantity: output.quantity ?? 1,
        fabricDetails: output.fabricDetails || '',
        remarks: output.remarks || '',
        ...(output.measurementId ? { measurementId: output.measurementId } : {}),
      }]
    }
  }
  return output
}

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function extensionFor(contentType) {
  return { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[contentType]
}

function photoPathBelongsToOrder(path, businessId, orderId) {
  const parts = String(path || '').split('/')
  const filename = (parts[5] || '').split('.')
  return parts.length === 6
    && parts[0] === 'businesses'
    && parts[1] === businessId
    && parts[2] === 'orders'
    && parts[3] === orderId
    && parts[4] === 'measurement'
    && filename.length === 2
    && filename[0].startsWith('measurement-')
    && /^[A-Za-z0-9-]+$/.test(filename[0].slice('measurement-'.length))
    && ['jpg', 'png', 'webp'].includes(filename[1])
}

async function readFirebaseWorkspace() {
  requireEnv(credentialPath, 'GOOGLE_APPLICATION_CREDENTIALS')
  requireEnv(firebaseProjectId, 'FIREBASE_PROJECT_ID')
  requireEnv(firebaseBucketName, 'FIREBASE_STORAGE_BUCKET')
  requireEnv(legacyBusinessId, 'FIREBASE_BUSINESS_ID')

  const firebaseApp = getApps().find((app) => app.name === 'tailorpro-migration') || initializeApp({
    credential: applicationDefault(),
    projectId: firebaseProjectId,
    storageBucket: firebaseBucketName,
  }, 'tailorpro-migration')
  const firestore = getFirestore(firebaseApp)
  const root = firestore.collection('businesses').doc(legacyBusinessId)
  const [settingsSnapshot, ...collectionSnapshots] = await Promise.all([
    root.collection('settings').doc('business-profile').get(),
    ...dataCollections.map((collection) => root.collection(collection).get()),
  ])
  if (!settingsSnapshot.exists) throw new Error('Firebase business-profile settings are missing.')
  const settings = { ...settingsSnapshot.data() }
  delete settings.id
  const data = Object.fromEntries(dataCollections.map((collection, index) => [
    collection,
    collectionSnapshots[index].docs.map((doc) => cleanRecord(collection, doc.data(), doc.id)),
  ]))
  data.settings = settings

  const validation = validateData(data, { allowLegacyMeasurements: true })
  if (!validation.valid) throw new Error('Firebase workspace validation failed. No data was written; review the local records against TailorPro validation rules.')

  const bucket = getStorage(firebaseApp).bucket(firebaseBucketName)
  const photos = []
  for (const order of data.orders) {
    const sourcePath = order.measurementPhoto?.path
    if (!sourcePath) continue
    if (!photoPathBelongsToOrder(sourcePath, legacyBusinessId, String(order.id))) {
      throw new Error('A linked Firebase measurement photo has an invalid order path.')
    }
    const file = bucket.file(sourcePath)
    const [exists] = await file.exists()
    if (!exists) throw new Error('A linked Firebase measurement photo is missing from Storage.')
    const [metadata] = await file.getMetadata()
    const [buffer] = await file.download()
    const fallbackType = {
      jpg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
    }[(sourcePath.split('/').pop() || '').split('.').pop().toLowerCase()]
    const contentType = metadata.contentType || fallbackType
    if (!extensionFor(contentType) || buffer.length <= 0 || buffer.length > MAX_PHOTO_BYTES) {
      throw new Error('A linked Firebase measurement photo has an unsupported format or size.')
    }
    photos.push({
      orderId: order.id,
      sourcePath,
      bytes: Buffer.from(buffer),
      contentType,
      byteSize: buffer.length,
      originalName: String(order.measurementPhoto.name || sourcePath.split('/').pop()).slice(0, 255),
      uploadedAt: metadata.timeCreated || new Date().toISOString(),
      sha256: digest(buffer),
    })
  }
  return { data, photos }
}

async function assertSupabaseTargetIsEmpty(client) {
  const byOwner = await client.from('tailorpro_businesses')
    .select('id').eq('owner_uid', ownerUid).limit(1)
  if (byOwner.error) throw byOwner.error
  const byLegacy = await client.from('tailorpro_businesses')
    .select('id').eq('legacy_business_id', legacyBusinessId).limit(1)
  if (byLegacy.error) throw byLegacy.error
  if ((byOwner.data || []).length || (byLegacy.data || []).length) {
    throw new Error('A Supabase business already exists for this owner or Firebase source. No data was written.')
  }
}

async function writeReport(report) {
  await mkdir(dirname(reportPath), { recursive: true })
  await writeFile(reportPath, JSON.stringify(report, null, 2), { mode: 0o600 })
}

async function removeStagedObjects(client, paths) {
  const pending = []
  for (let offset = 0; offset < paths.length; offset += 100) {
    const batch = paths.slice(offset, offset + 100)
    try {
      const result = await client.storage.from(PHOTO_BUCKET).remove(batch)
      if (result.error) pending.push(...batch)
    } catch {
      pending.push(...batch)
    }
  }
  return pending
}

async function main() {
  if (confirmed && explicitDryRun) throw new Error('Choose either --dry-run or --confirm, not both.')
  const isDryRun = !confirmed
  const { data, photos } = await readFirebaseWorkspace()
  const counts = Object.fromEntries(dataCollections.map((collection) => [collection, data[collection].length]))
  counts.orderItems = data.orders.reduce((total, order) => total + (order.items?.length || 1), 0)
  counts.businesses = 1
  counts.profiles = 1
  counts.businessSettings = 1

  console.log('Validated the Firebase TailorPro workspace.')
  console.log('Source record counts: ' + JSON.stringify(counts))
  console.log('Linked order measurement photos: ' + photos.length)
  if (isDryRun) {
    await writeReport({ status: 'dry-run', generatedAt: new Date().toISOString(), counts, linkedPhotos: photos.length })
    console.log('Dry run only. No Supabase database rows or Storage objects were written.')
    console.log('Count-only report: ' + reportPath)
    return
  }

  stage = 'Supabase configuration'
  requireEnv(supabaseUrl, 'SUPABASE_URL')
  requireEnv(supabaseServiceRoleKey, 'SUPABASE_SERVICE_ROLE_KEY')
  requireEnv(ownerUid, 'SUPABASE_OWNER_UID')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ownerUid)) {
    throw new Error('SUPABASE_OWNER_UID must be the UUID of the pre-created Supabase Auth owner.')
  }
  const supabase = createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  stage = 'empty-target preflight'
  await assertSupabaseTargetIsEmpty(supabase)

  const businessUuid = randomUUID()
  const orderUuids = new Map(data.orders.map((order) => [order.id, randomUUID()]))
  const importedPhotos = photos.map((photo) => ({
    orderId: photo.orderId,
    objectPath: 'businesses/' + businessUuid + '/orders/' + orderUuids.get(photo.orderId)
      + '/measurement/measurement-migrated-' + randomUUID() + '.' + extensionFor(photo.contentType),
    originalName: photo.originalName,
    contentType: photo.contentType,
    byteSize: photo.byteSize,
    uploadedAt: photo.uploadedAt,
  }))
  const migrationWorkspace = {
    ...data,
    orders: data.orders.map((order) => ({ ...order, supabaseId: orderUuids.get(order.id) })),
    orderMeasurementPhotos: importedPhotos,
  }
  const uploadedPaths = []
  let databaseCommitted = false

  try {
    stage = 'private photo upload'
    for (let index = 0; index < photos.length; index += 1) {
      const targetPath = importedPhotos[index].objectPath
      uploadedPaths.push(targetPath)
      const result = await supabase.storage.from(PHOTO_BUCKET).upload(
        targetPath,
        photos[index].bytes,
        { contentType: photos[index].contentType, upsert: false },
      )
      if (result.error) throw result.error
    }

    stage = 'atomic PostgreSQL import'
    const save = await supabase.rpc('tailorpro_save_workspace', {
      p_business_id: businessUuid,
      p_expected_revision: -1,
      p_workspace: migrationWorkspace,
      p_owner_uid: ownerUid,
      p_legacy_business_id: legacyBusinessId,
      p_import_mode: true,
    })
    if (save.error) {
      const probe = await supabase.from('tailorpro_businesses')
        .select('id,owner_uid,legacy_business_id')
        .eq('id', businessUuid)
        .maybeSingle()
      if (probe.error || probe.data?.owner_uid === ownerUid) databaseCommitted = true
      throw save.error
    }
    databaseCommitted = true

    stage = 'record and relationship verification'
    const tableFor = {
      customers: 'tailorpro_customers',
      measurements: 'tailorpro_measurements',
      orders: 'tailorpro_orders',
      payments: 'tailorpro_payments',
      staff: 'tailorpro_staff',
      inventory: 'tailorpro_inventory',
    }
    for (const collection of dataCollections) {
      const result = await supabase.from(tableFor[collection])
        .select('legacy_id').eq('business_id', businessUuid)
      if (result.error) throw result.error
      const expected = data[collection].map((record) => record.id).sort()
      const actual = (result.data || []).map((record) => record.legacy_id).sort()
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        throw new Error('Record verification failed for ' + collection + '.')
      }
    }
    const ordersResult = await supabase.from('tailorpro_orders')
      .select('id,legacy_id').eq('business_id', businessUuid)
    if (ordersResult.error) throw ordersResult.error
    for (const order of ordersResult.data || []) {
      if (orderUuids.get(order.legacy_id) !== order.id) throw new Error('Order UUID mapping verification failed.')
    }
    const itemResult = await supabase.from('tailorpro_order_items')
      .select('id', { count: 'exact', head: true }).eq('business_id', businessUuid)
    if (itemResult.error || (itemResult.count || 0) !== counts.orderItems) throw new Error('Order item count verification failed.')
    const photoResult = await supabase.from('tailorpro_order_measurement_photos')
      .select('object_path').eq('business_id', businessUuid)
    if (photoResult.error || (photoResult.data || []).length !== photos.length) throw new Error('Photo metadata verification failed.')
    const settingsResult = await supabase.from('tailorpro_business_settings')
      .select('business_id').eq('business_id', businessUuid).maybeSingle()
    if (settingsResult.error || !settingsResult.data) throw new Error('Business settings verification failed.')
    const profileResult = await supabase.from('tailorpro_profiles')
      .select('user_id').eq('business_id', businessUuid).eq('user_id', ownerUid).maybeSingle()
    if (profileResult.error || !profileResult.data) throw new Error('Owner profile verification failed.')

    stage = 'photo checksum verification'
    for (let index = 0; index < photos.length; index += 1) {
      const result = await supabase.storage.from(PHOTO_BUCKET).download(importedPhotos[index].objectPath)
      if (result.error) throw result.error
      const downloaded = Buffer.from(await result.data.arrayBuffer())
      if (digest(downloaded) !== photos[index].sha256) throw new Error('A copied photo checksum did not match its Firebase source.')
    }

    await writeReport({
      status: 'verified',
      generatedAt: new Date().toISOString(),
      counts: { ...counts, orderMeasurementPhotos: photos.length },
      firebaseSourcePreserved: true,
    })
    console.log('Supabase import verified. Firebase records and photos were left untouched.')
    console.log('Count-only report: ' + reportPath)
  } catch (error) {
    let pendingObjectPaths = []
    if (!databaseCommitted && uploadedPaths.length) {
      pendingObjectPaths = await removeStagedObjects(supabase, uploadedPaths)
    }
    await writeReport({
      status: databaseCommitted ? 'partial-review-required' : 'failed',
      generatedAt: new Date().toISOString(),
      stage,
      counts,
      linkedPhotos: photos.length,
      firebaseSourcePreserved: true,
      ...(databaseCommitted ? { targetBusinessUuid: businessUuid } : {}),
      ...(pendingObjectPaths.length ? { stagedObjectsNeedingCleanup: pendingObjectPaths } : {}),
    })
    if (databaseCommitted) {
      throw new Error('Supabase import committed but verification failed at ' + stage + '. Do not rerun; review the count-only report and target. Firebase remains unchanged.', { cause: error })
    }
    throw new Error('Migration stopped at ' + stage + ': ' + (error?.message || 'Operation failed.'), { cause: error })
  }
}

main().catch((error) => {
  console.error('Migration stopped: ' + (error?.message || 'Unexpected error.'))
  process.exitCode = 1
})
