import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, beforeEach, test } from 'node:test'
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing'
import { deleteDoc, doc, setDoc } from 'firebase/firestore'
import { deleteObject, getBytes, getMetadata, ref, uploadBytes } from 'firebase/storage'
import { FirestoreRepository } from '../firestoreRepository.js'

const PROJECT_ID = 'demo-tailorpro-rules'
const BUSINESS_ID = 'tailorpro-dev-802c2'
const OWNER_UID = 'tailorpro-storage-owner'
const ORDER_ID = 'ORDER-TEST-1'
const OBJECT_PATH = `businesses/${BUSINESS_ID}/orders/${ORDER_ID}/measurement/measurement-test-1.jpg`
const imageBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])

let testEnvironment

before(async () => {
  testEnvironment = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync(new URL('../../../firestore.rules', import.meta.url), 'utf8'),
      host: '127.0.0.1',
      port: 8080,
    },
    storage: {
      rules: readFileSync(new URL('../../../storage.rules', import.meta.url), 'utf8'),
      host: '127.0.0.1',
      port: 9199,
    },
  })
})

beforeEach(async () => {
  await testEnvironment.clearFirestore()
  await testEnvironment.clearStorage()
  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    const firestore = context.firestore()
    await setDoc(doc(firestore, 'businesses', BUSINESS_ID), { ownerUid: OWNER_UID })
    await setDoc(doc(firestore, 'businesses', BUSINESS_ID, 'orders', ORDER_ID), { id: ORDER_ID })
  })
})

after(async () => {
  await testEnvironment?.cleanup()
})

test('the business owner can upload and read an order measurement photo', async () => {
  const storage = testEnvironment.authenticatedContext(OWNER_UID).storage()
  const fileRef = ref(storage, OBJECT_PATH)

  await assertSucceeds(uploadBytes(fileRef, imageBytes, {
    contentType: 'image/jpeg',
    customMetadata: { orderId: ORDER_ID, uploadedBy: OWNER_UID },
  }))
  const metadata = await assertSucceeds(getMetadata(fileRef))
  assert.equal(metadata.size, imageBytes.length)
  assert.equal(metadata.contentType, 'image/jpeg')
})

test('deleting one order photo leaves every other order photo intact', async () => {
  const storage = testEnvironment.authenticatedContext(OWNER_UID).storage()
  const firstOrderPhoto = ref(storage, OBJECT_PATH)
  const secondOrderId = 'ORDER-TEST-2'
  const secondOrderPhoto = ref(storage, OBJECT_PATH.replace(ORDER_ID, secondOrderId).replace('measurement-test-1', 'measurement-test-2'))

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'businesses', BUSINESS_ID, 'orders', secondOrderId), { id: secondOrderId })
  })
  await assertSucceeds(uploadBytes(firstOrderPhoto, imageBytes, {
    contentType: 'image/jpeg',
    customMetadata: { orderId: ORDER_ID, uploadedBy: OWNER_UID },
  }))
  await assertSucceeds(uploadBytes(secondOrderPhoto, imageBytes, {
    contentType: 'image/jpeg',
    customMetadata: { orderId: secondOrderId, uploadedBy: OWNER_UID },
  }))

  await assertSucceeds(deleteObject(firstOrderPhoto))
  await assert.rejects(getBytes(firstOrderPhoto), (error) => error.code === 'storage/object-not-found')
  const remainingPhoto = await assertSucceeds(getBytes(secondOrderPhoto))
  assert.deepEqual([...new Uint8Array(remainingPhoto)], [...imageBytes])
})

test('an unauthenticated user cannot upload a measurement photo', async () => {
  const storage = testEnvironment.unauthenticatedContext().storage()
  const fileRef = ref(storage, OBJECT_PATH)

  await assertFails(uploadBytes(fileRef, imageBytes, {
    contentType: 'image/jpeg',
    customMetadata: { orderId: ORDER_ID, uploadedBy: OWNER_UID },
  }))
})

test('a signed-in non-owner cannot upload or read a measurement photo', async () => {
  const ownerStorage = testEnvironment.authenticatedContext(OWNER_UID).storage()
  const fileRef = ref(ownerStorage, OBJECT_PATH)
  await assertSucceeds(uploadBytes(fileRef, imageBytes, {
    contentType: 'image/jpeg',
    customMetadata: { orderId: ORDER_ID, uploadedBy: OWNER_UID },
  }))

  const otherStorage = testEnvironment.authenticatedContext('different-user').storage()
  const otherRef = ref(otherStorage, OBJECT_PATH)
  await assertFails(getMetadata(otherRef))
  await assertFails(uploadBytes(ref(otherStorage, OBJECT_PATH.replace('measurement-test-1', 'measurement-test-2')), imageBytes, {
    contentType: 'image/jpeg',
    customMetadata: { orderId: ORDER_ID, uploadedBy: 'different-user' },
  }))
})

test('the owner cannot upload an unsupported content type or mismatched order metadata', async () => {
  const storage = testEnvironment.authenticatedContext(OWNER_UID).storage()
  const unsupportedType = ref(storage, OBJECT_PATH.replace('.jpg', '.svg'))
  await assertFails(uploadBytes(unsupportedType, imageBytes, {
    contentType: 'image/svg+xml',
    customMetadata: { orderId: ORDER_ID, uploadedBy: OWNER_UID },
  }))

  const mismatchedMetadata = ref(storage, OBJECT_PATH.replace('measurement-test-1', 'measurement-test-2'))
  await assertFails(uploadBytes(mismatchedMetadata, imageBytes, {
    contentType: 'image/jpeg',
    customMetadata: { orderId: 'ANOTHER-ORDER', uploadedBy: OWNER_UID },
  }))
})


test('the order-first photo workflow persists order, payment, private upload, and metadata', async () => {
  const ownerContext = testEnvironment.authenticatedContext(OWNER_UID)
  const ownerFirestore = ownerContext.firestore()
  const order = {
    id: 'ORDER-E2E-1',
    customerId: 'e2e-customer',
    customer: 'Measurement Photo Customer',
    garment: 'Formal shirt',
    tailor: '',
    dueDate: '2026-12-15',
    amount: 800,
    advance: 100,
    status: 'New',
    createdAt: '2026-11-29',
  }
  const payment = {
    id: 'ORDER-E2E-ADVANCE',
    orderId: order.id,
    customer: order.customer,
    date: order.createdAt,
    amount: order.advance,
    method: 'Cash',
    type: 'Advance',
  }

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    const firestore = context.firestore()
    await deleteDoc(doc(firestore, 'businesses', BUSINESS_ID, 'orders', ORDER_ID))
    await setDoc(doc(firestore, 'businesses', BUSINESS_ID, 'workspaceMetadata', 'current'), { revision: 1 })
    await setDoc(doc(firestore, 'businesses', BUSINESS_ID, 'customers', order.customerId), {
      id: order.customerId,
      name: order.customer,
      phone: '555-0190',
      joined: order.createdAt,
    })
    await setDoc(doc(firestore, 'businesses', BUSINESS_ID, 'settings', 'business-profile'), {
      businessName: 'TailorPro Emulator Studio',
      owner: 'Test Owner',
      email: 'owner@example.com',
      phone: '555-0100',
      address: '',
      currency: 'INR',
      reminders: true,
      lowStockAlerts: true,
    })
  })

  const repository = new FirestoreRepository({
    firestoreProvider: () => ownerFirestore,
    currentUserProvider: () => ({ uid: OWNER_UID }),
  })
  const created = await repository.createOrder(order, payment)
  assert.equal(created.record.id, order.id)
  assert.equal(created.data.payments.some((entry) => entry.id === payment.id), true)

  const fileRef = ref(ownerContext.storage(), OBJECT_PATH.replace(ORDER_ID, order.id))
  const upload = await assertSucceeds(uploadBytes(fileRef, imageBytes, {
    contentType: 'image/jpeg',
    customMetadata: { orderId: order.id, uploadedBy: OWNER_UID },
  }))
  const photo = {
    path: `businesses/${BUSINESS_ID}/orders/${order.id}/measurement/measurement-test-1.jpg`,
    name: 'measurement-test-1.jpg',
    contentType: 'image/jpeg',
    size: imageBytes.length,
    uploadedAt: upload.metadata.timeCreated,
  }
  const linked = await repository.updateOrder(order.id, { measurementPhoto: photo })
  assert.deepEqual(linked.record.measurementPhoto, photo)

  const reloaded = await repository.load()
  assert.equal(reloaded.data.orders.filter((entry) => entry.id === order.id).length, 1)
  assert.deepEqual(reloaded.data.orders[0].measurementPhoto, photo)
  assert.equal(reloaded.data.payments.filter((entry) => entry.id === payment.id).length, 1)
  const retrieved = await assertSucceeds(getBytes(fileRef))
  assert.deepEqual([...new Uint8Array(retrieved)], [...imageBytes])

  const otherStorage = testEnvironment.authenticatedContext('different-user').storage()
  await assertFails(getBytes(ref(otherStorage, fileRef.fullPath)))
})


test('an owner cannot create a measurement photo for an order outside the business workspace', async () => {
  const storage = testEnvironment.authenticatedContext(OWNER_UID).storage()
  const unknownOrderId = 'ORDER-NOT-FOUND'
  const unknownOrderRef = ref(storage, OBJECT_PATH.replace(ORDER_ID, unknownOrderId))
  await assertFails(uploadBytes(unknownOrderRef, imageBytes, {
    contentType: 'image/jpeg',
    customMetadata: { orderId: unknownOrderId, uploadedBy: OWNER_UID },
  }))
})
