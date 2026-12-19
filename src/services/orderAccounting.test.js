import assert from 'node:assert/strict'
import test from 'node:test'
import { getOrderItemsTotal, hasCompleteOrderItemPricing } from './orderAccounting.js'

test('per-garment prices calculate a rounded shared order total from quantity', () => {
  const items = [
    { garment: 'Blouse', quantity: 2, unitPrice: '1250.25' },
    { garment: 'Custom Lehenga Set', quantity: 1, unitPrice: 5400 },
  ]

  assert.equal(hasCompleteOrderItemPricing(items), true)
  assert.equal(getOrderItemsTotal(items), 7900.5)
})

test('missing or invalid line prices cannot calculate an itemized total', () => {
  assert.equal(hasCompleteOrderItemPricing([{ garment: 'Blouse', quantity: 1, unitPrice: '' }]), false)
  assert.equal(hasCompleteOrderItemPricing([{ garment: 'Blouse', quantity: 1, unitPrice: -5 }]), false)
  assert.equal(getOrderItemsTotal([{ garment: 'Blouse', quantity: 2, unitPrice: '' }]), 0)
})

test('item totals use the same two-decimal unit price stored in the database', () => {
  assert.equal(getOrderItemsTotal([{ garment: 'Blouse', quantity: 3, unitPrice: 1.005 }]), 3.03)
})
