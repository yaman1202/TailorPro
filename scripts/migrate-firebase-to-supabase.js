import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { createClient } from '@supabase/supabase-js'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import process from 'node:process'
import { validateData } from '../src/services/validation.js'

const options = new Set(process.argv.slice(2))
const confirmed = options.has('--confirm')
const dryRun = options.has('--dry-run') || !confirmed
const businessId = process.env.FIREBASE_BUSINESS_ID
  || process.env.VITE_FIREBASE_BUSINESS_ID
  || 'tailorpro-dev-802c2'
const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID
const bucketName = process.env.FIREBASE_STORAGE_BUCKET || process.env.VITE_FIREBASE_STORAGE_BUCKET
const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const ownerUid = process.env.SUPABASE_OWNER_UID
const dataCollections = ['customers', 'measurements', 'orders', 'payments', 'staff', 'inventory']

function assertRequired(value, label) {
  if (!value || !String(value).trim()) throw new Error('Missing required setting: ' + label)
}

function cleanRecord(collection, record) {
  const output = { ...record }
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

async function readFirebaseWorkspace() {
  assertRequired(projectId, 'FIREBASE_PROJECT_ID or VITE_FIREBASE_PROJECT_ID')
  assertRequired(bucketName, 'FIREBASE_STORAGE_BUCKET or VITE_FIREBASE_STORAGE_BUCKET')
  const firebaseApp = getApps().find((app) => app.name === 'tailorpro-migration') || initializeApp({
    credential: applicationDefault(),
    projectId,
    storageBucket: bucketName,
  }, 'tailorpro-migration')
  const firestore = getFirestore(firebaseApp)
  const root = firestore.collection('businesses').doc(businessId)
  const [settingsSnapshot, ...collectionSnapshots] = await Promise.all([
    root.collection('settings').doc('business-profile').get(),
    ...dataCollections.map((collection) => root.collection(collection).get()),
  ])
  if (!settingsSnapshot.exists) throw new Error('Firebase is missing businesses/' + businessId + '/settings/business-profile.')
  const settings = { ...settingsSnapshot.data() }
  delete settings.id
  const data = Object.fromEntries(dataCollections.map((collection, index) => [
    collection,
    collectionSnapshots[index].docs.map((doc) => cleanRecord(collection, doc.data())),
  ]))
  data.settings = settings
  const validation = validateData(data, { allowLegacyMeasurements: true })
  if (!validation.valid) throw new Error('Firebase data did not pass TailorPro validation: ' + validation.errors.join(' '))

  const bucket = getStorage(firebaseApp).bucket(bucketName)
  const [files] = await bucket.getFiles({ prefix: 'businesses/' + businessId + '/orders/' })
  const photos = files.filter((file) => /\/measurement\/measurement-[A-Za-z0-9-]+\.(jpg|png|webp)$/.test(file.name))
  return { data, photos, bucket }
}

async function assertSupabaseTargetIsEmpty(client) {
  const business = await client.from('businesses').select('owner_uid,revision').eq('id', businessId).maybeSingle()
  if (business.error) throw business.error
  if (business.data && business.data.owner_uid !== ownerUid) {
    throw new Error('The Supabase business ID already belongs to a different owner. No data was written.')
  }
  if (business.data && Number(business.data.revision) !== 0) {
    throw new Error('The Supabase business is not empty. Review it before importing; no data was written.')
  }
  for (const table of [...dataCollections, 'order_items', 'business_settings']) {
    const idColumn = table === 'business_settings' ? 'business_id' : 'id'
    const query = await client.from(table).select(idColumn, { count: 'exact', head: true }).eq('business_id', businessId)
    if (query.error) throw query.error
    if ((query.count || 0) > 0) throw new Error('Supabase table ' + table + ' already has data. No data was written.')
  }
  return Number(business.data?.revision || 0)
}

async function verifyIds(client, table, expectedRecords) {
  const result = await client.from(table).select('id').eq('business_id', businessId)
  if (result.error) throw result.error
  const expected = expectedRecords.map((record) => record.id).sort()
  const actual = (result.data || []).map((record) => record.id).sort()
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error('Post-migration verification failed for ' + table + ': record IDs do not match.')
  }
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

async function main() {
  const { data, photos } = await readFirebaseWorkspace()
  const counts = Object.fromEntries(dataCollections.map((collection) => [collection, data[collection].length]))
  console.log('Firebase TailorPro source: ' + businessId)
  console.log('Source record counts: ' + JSON.stringify(counts))
  console.log('Measurement photos found: ' + photos.length)
  const photoPaths = new Set(photos.map((file) => file.name))
  for (const order of data.orders) {
    if (order.measurementPhoto?.path && !photoPaths.has(order.measurementPhoto.path)) {
      throw new Error('Order ' + order.id + ' refers to a measurement photo missing from Firebase Storage. No Supabase data was written.')
    }
  }
  if (dryRun) {
    console.log('Dry run only. No Supabase data or Storage files were written.')
    console.log('Set the Supabase server-only settings and rerun with --confirm to migrate.')
    return
  }

  assertRequired(supabaseUrl, 'SUPABASE_URL or VITE_SUPABASE_URL')
  assertRequired(supabaseServiceKey, 'SUPABASE_SERVICE_ROLE_KEY (server only)')
  assertRequired(ownerUid, 'SUPABASE_OWNER_UID')
  const supabase = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const expectedRevision = await assertSupabaseTargetIsEmpty(supabase)

  const copiedPhotoDigests = new Map()
  for (const file of photos) {
    const [[buffer], [metadata]] = await Promise.all([file.download(), file.getMetadata()])
    const contentType = metadata.contentType || 'application/octet-stream'
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) {
      throw new Error('Unsupported photo type at Firebase path ' + file.name + '. No Firebase files were changed.')
    }
    const uploaded = await supabase.storage.from('order-photos').upload(file.name, buffer, {
      contentType,
      upsert: true,
    })
    if (uploaded.error) throw new Error('Photo copy failed for ' + file.name + ': ' + uploaded.error.message)
    copiedPhotoDigests.set(file.name, sha256(buffer))
  }

  const save = await supabase.rpc('tailorpro_save_workspace', {
    p_business_id: businessId,
    p_expected_revision: expectedRevision,
    p_workspace: data,
    p_owner_uid: ownerUid,
  })
  if (save.error) throw new Error('Supabase database import failed: ' + save.error.message)

  for (const collection of dataCollections) await verifyIds(supabase, collection, data[collection])
  const expectedItems = data.orders.reduce((total, order) => total + (order.items?.length || 1), 0)
  const itemsResult = await supabase.from('order_items').select('id', { count: 'exact', head: true }).eq('business_id', businessId)
  if (itemsResult.error) throw itemsResult.error
  if ((itemsResult.count || 0) !== expectedItems) throw new Error('Post-migration verification failed for order items.')
  const settingsResult = await supabase.from('business_settings').select('business_id').eq('business_id', businessId).maybeSingle()
  if (settingsResult.error || !settingsResult.data) throw new Error('Post-migration verification failed for studio settings.')

  for (const file of photos) {
    const downloaded = await supabase.storage.from('order-photos').download(file.name)
    if (downloaded.error) throw new Error('Photo verification failed for ' + file.name + ': ' + downloaded.error.message)
    const bytes = Buffer.from(await downloaded.data.arrayBuffer())
    if (sha256(bytes) !== copiedPhotoDigests.get(file.name)) {
      throw new Error('Photo verification checksum mismatch at ' + file.name)
    }
  }

  console.log('Migration verified: all record IDs and order items match; all copied photo checksums match.')
  console.log('Firebase records and photos were left untouched.')
}

main().catch((error) => {
  console.error('Migration stopped: ' + (error?.message || 'Unexpected error.'))
  process.exitCode = 1
})
