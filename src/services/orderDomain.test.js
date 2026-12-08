import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canAcceptPayment,
  canDeleteOrder,
  getNonCancelledOrderValue,
  getOrderBalance,
  getOutstandingBalance,
  getPaidForOrder,
  getPaidInPeriod,
  getTotalOrderValue,
  getTotalPaid,
  normalizeMoney,
  validateOrderCreation,
  validateOrderUpdate,
  validatePayment,
} from './orderAccounting.js'
import {
  attachMeasurementPhotoToOrder,
  createOrderRecord,
  createOrderWithMeasurementPhoto,
  transitionOrder,
} from './orderWorkflow.js'

const payment = (overrides = {}) => ({
  id: 'pay-1',
  orderId: 'order-1',
  date: '2026-10-30',
  amount: 25,
  method: 'Cash',
  type: 'Advance',
  ...overrides,
})

test('new orders always start at New, whether or not a tailor is selected', () => {
  const withTailor = createOrderRecord({ tailor: 'Asha', status: 'Assigned' }, 'order-1', '2026-10-30')
  const withoutTailor = createOrderRecord({ tailor: '' }, 'order-2', '2026-10-30')

  assert.equal(withTailor.status, 'New')
  assert.equal(withoutTailor.status, 'New')
  const confirmedWithoutTailor = transitionOrder(withoutTailor, 'Confirmed')
  assert.equal(confirmedWithoutTailor.valid, true)
  assert.equal(transitionOrder(confirmedWithoutTailor.order, 'Assigned').valid, false)
  assert.equal(validateOrderCreation({ amount: 100, advance: 25 }).valid, true)
  assert.equal(validateOrderCreation({ amount: 100, advance: 101 }).valid, false)
  assert.equal(validateOrderCreation({ amount: 0, advance: 0 }).valid, false)
  const order = createOrderRecord({ id: 'ignored', amount: 100, advance: 25, tailor: 'Asha' }, 'order-3', '2026-10-30')
  const advanceValidation = validatePayment({ order, payments: [], amount: order.advance, method: 'Cash', type: 'Advance' })
  assert.equal(advanceValidation.valid, true)
  assert.equal(getOrderBalance(order, [payment({ orderId: order.id, amount: order.advance })]), 75)
})

test('transitions allow direct status selection with tailor assignment and keep terminal statuses closed', () => {
  let order = createOrderRecord({ tailor: 'Asha' }, 'order-1', '2026-10-30')
  assert.equal(transitionOrder(order, 'Stitching').valid, true)
  assert.equal(transitionOrder(order, 'Cancelled').valid, true)
  assert.equal(transitionOrder({ ...order, tailor: '' }, 'Stitching').valid, false)
  order = transitionOrder(order, 'Quality Check').order
  assert.equal(transitionOrder(order, 'Stitching').valid, true)
  order = transitionOrder(order, 'Ready').order
  order = transitionOrder(order, 'Completed').order
  assert.equal(transitionOrder(order, 'Cancelled').valid, false)
  assert.equal(transitionOrder(order, 'Stitching').valid, false)
})

test('payment totals and outstanding balances use cent precision and exclude cancelled orders', () => {
  const payments = [
    payment({ amount: 0.1 }),
    payment({ id: 'pay-2', amount: 0.2 }),
    payment({ id: 'orphan', orderId: 'deleted-order', amount: 50 }),
  ]
  const orders = [
    { id: 'order-1', amount: 1, status: 'Stitching' },
    { id: 'order-2', amount: 80, status: 'Cancelled' },
    { id: 'order-3', amount: 10, status: 'Completed' },
  ]

  assert.equal(getPaidForOrder(payments, 'order-1'), 0.3)
  assert.equal(normalizeMoney(0.1 + 0.2), 0.3)
  assert.equal(getOrderBalance(orders[0], payments), 0.7)
  assert.equal(getTotalPaid(payments), 50.3)
  assert.equal(getPaidInPeriod(payments, '2026-10'), 50.3)
  assert.equal(getTotalOrderValue(orders), 91)
  assert.equal(getNonCancelledOrderValue(orders), 11)
  assert.equal(getOrderBalance(orders[1], payments), 0)
  assert.equal(getOutstandingBalance(orders, payments), 10.7)
  assert.equal(canAcceptPayment(orders[2], payments), true)
  assert.equal(canAcceptPayment(orders[1], payments), false)
})

test('payment validation rejects invalid, over-balance, cancelled, and duplicate payments', () => {
  const order = { id: 'order-1', amount: 100, status: 'New' }
  const payments = [payment({ amount: 75 })]
  const validate = (overrides = {}) => validatePayment({
    order,
    payments,
    amount: 10,
    method: 'Cash',
    type: 'Partial',
    ...overrides,
  })

  assert.equal(validate().valid, true)
  assert.equal(validate({ amount: -1 }).valid, false)
  assert.equal(validate({ amount: 0 }).valid, false)
  assert.equal(validate({ amount: 25.01 }).valid, false)
  assert.equal(validate({ id: 'pay-1' }).valid, false)
  assert.equal(validate({ method: 'Crypto' }).valid, false)
  assert.equal(validate({ type: 'Refund' }).valid, false)
  assert.equal(validate({ order: null }).valid, false)
  assert.equal(validate({ order: { ...order, status: 'Cancelled' } }).valid, false)
  assert.equal(validate({ amount: 10.001 }).valid, true)
  assert.equal(validatePayment({ order, payments: [...payments, payment({ id: 'pay-2', amount: 25 })], amount: 1, method: 'Cash', type: 'Balance' }).valid, false)
  assert.equal(validatePayment({ order: { ...order, amount: 75 }, payments, amount: 0.01, method: 'Cash', type: 'Balance' }).valid, false)
})

test('order edits and deletion cannot detach or understate recorded payment history', () => {
  const order = { id: 'order-1', customerId: 'customer-1', amount: 100, status: 'Stitching', tailor: 'Asha' }
  const payments = [payment({ amount: 60 })]

  assert.equal(validateOrderUpdate(order, { ...order, amount: 59 }, payments).valid, false)
  assert.equal(validateOrderUpdate(order, { ...order, customerId: 'customer-2' }, payments).valid, false)
  assert.equal(validateOrderUpdate(order, { ...order, tailor: '' }, payments).valid, false)
  assert.equal(validateOrderUpdate(order, { ...order, advance: 20 }, payments).valid, false)
  assert.equal(validateOrderUpdate(order, { ...order, amount: 60 }, payments).valid, true)
  assert.equal(canDeleteOrder(order, payments), false)
  assert.equal(canDeleteOrder(order, []), true)
})


test('measurement photo failure keeps the order saved and retry only repeats photo attachment', async () => {
  const order = { id: 'retry-order', customerId: 'customer-1', status: 'New' }
  let createdCount = 0
  let paymentCount = 0
  let uploadCount = 0
  let savedOrder = null
  const initialPayment = { id: 'initial-payment' }

  const first = await createOrderWithMeasurementPhoto({
    order,
    initialPayment,
    photoFile: { name: 'measurements.jpg' },
    photoUploadId: 'photo-attempt-1',
    createOrder: async (record, payment) => {
      createdCount += 1
      if (payment) paymentCount += 1
      savedOrder = record
      return record
    },
    uploadPhoto: async () => {
      uploadCount += 1
      throw new Error('Supabase Storage rejected the upload.')
    },
    updateOrder: async (id, updates) => ({ ...savedOrder, id, ...updates }),
    getOrder: async () => savedOrder,
    deletePhoto: async () => {},
  })

  assert.equal(first.order.id, order.id)
  assert.equal(first.orderCreated, true)
  assert.equal(first.photoAttached, false)
  assert.match(first.error, /Supabase Storage rejected the upload/i)
  assert.equal(createdCount, 1)
  assert.equal(paymentCount, 1)
  assert.equal(uploadCount, 1)

  const retry = await attachMeasurementPhotoToOrder({
    orderId: order.id,
    file: { name: 'measurements.jpg' },
    uploadId: 'photo-attempt-1',
    uploadPhoto: async () => {
      uploadCount += 1
      return {
        path: 'businesses/business-1/orders/retry-order/measurement/measurement-photo-attempt-1.jpg',
        name: 'measurement-photo-attempt-1.jpg',
        contentType: 'image/jpeg',
        size: 42,
        uploadedAt: '2026-10-30T00:00:00.000Z',
      }
    },
    updateOrder: async (id, updates) => {
      savedOrder = { ...savedOrder, id, ...updates }
      return savedOrder
    },
    getOrder: async () => savedOrder,
    deletePhoto: async () => {},
  })

  assert.equal(retry.photoAttached, true)
  assert.equal(retry.order.measurementPhoto.name, 'measurement-photo-attempt-1.jpg')
  assert.equal(createdCount, 1)
  assert.equal(paymentCount, 1)
  assert.equal(uploadCount, 2)
})

test('photo metadata failure cleans up only after a read confirms the order was not linked', async () => {
  const deletedPaths = []
  const photo = {
    path: 'businesses/business-1/orders/retry-order/measurement/measurement-photo.jpg',
    name: 'measurement-photo.jpg',
    contentType: 'image/jpeg',
    size: 42,
    uploadedAt: '2026-10-30T00:00:00.000Z',
  }
  const result = await attachMeasurementPhotoToOrder({
    orderId: 'retry-order',
    file: { name: 'measurements.jpg' },
    uploadId: 'photo',
    uploadPhoto: async () => photo,
    updateOrder: async () => null,
    getOrder: async () => ({ id: 'retry-order' }),
    deletePhoto: async (path) => deletedPaths.push(path),
  })

  assert.equal(result.photoAttached, false)
  assert.deepEqual(deletedPaths, [photo.path])
  assert.match(result.error, /not linked/i)
})

test('uncertain Firestore photo-link status retains the file for a safe retry', async () => {
  const deletedPaths = []
  const result = await attachMeasurementPhotoToOrder({
    orderId: 'retry-order',
    file: { name: 'measurements.jpg' },
    uploadId: 'photo',
    uploadPhoto: async () => ({ path: 'photo-path', name: 'photo.jpg' }),
    updateOrder: async () => null,
    getOrder: async () => { throw new Error('Firestore is unavailable.') },
    deletePhoto: async (path) => deletedPaths.push(path),
  })

  assert.equal(result.photoAttached, false)
  assert.equal(result.uncertain, true)
  assert.deepEqual(deletedPaths, [])
  assert.match(result.error, /Retry safely/i)
})
