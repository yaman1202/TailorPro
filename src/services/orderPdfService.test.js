import test from 'node:test'
import assert from 'node:assert/strict'
import { downloadOrderPdf } from './orderPdfService.js'

function makeOrder(remarks = '') {
  return {
    id: 'ORDER-42 / A',
    customerId: 'customer-1',
    customer: 'Asha Rao',
    garment: 'Kurta',
    tailor: 'Ravi',
    dueDate: '2026-12-12',
    amount: 2400,
    advance: 400,
    status: 'New',
    createdAt: '2026-12-05',
    quantity: 2,
    fabricDetails: 'Cotton',
    remarks,
    items: [{ garment: 'Kurta', quantity: 2, fabricDetails: 'Cotton', measurementId: 'measure-1' }],
  }
}

test('order PDF download builds an A4 document with a safe order filename', async () => {
  let saved
  const filename = await downloadOrderPdf({
    order: makeOrder(),
    customer: { name: 'Asha Rao', phone: '9876543210', email: 'asha@example.com', address: 'Pune', city: 'Maharashtra' },
    settings: { businessName: 'Asha Atelier', currency: 'USD' },
    payments: [{ id: 'payment-1', orderId: 'ORDER-42 / A', date: '2026-12-05', amount: 400, method: 'UPI', type: 'Advance' }],
    measurements: [{ id: 'measure-1', garment: 'Kurta', version: 2, unit: 'in', values: { Chest: 38, Sleeve: 24 } }],
    generatedAt: new Date('2026-12-05T12:00:00.000Z'),
    savePdf: (document, name) => { saved = { document, name } },
  })

  assert.equal(filename, 'TailorPro_Order_ORDER-42___A.pdf')
  assert.equal(saved.name, filename)
  assert.ok(Math.abs(saved.document.internal.pageSize.getWidth() - 210) < 0.01)
  assert.ok(Math.abs(saved.document.internal.pageSize.getHeight() - 297) < 0.01)
  const output = saved.document.output()
  assert.ok(output.length > 1000)
  assert.match(output, /asha@example\.com/)
  assert.match(output, /USD 2,400\.00/)
  assert.match(output, /Asha Atelier/)
})

test('long order notes continue on a following PDF page', async () => {
  let savedDocument
  await downloadOrderPdf({
    order: makeOrder('Please keep each instruction visible. '.repeat(260)),
    customer: { name: 'Asha Rao', phone: '9876543210' },
    generatedAt: new Date('2026-12-05T12:00:00.000Z'),
    savePdf: (document) => { savedDocument = document },
  })

  assert.ok(savedDocument.internal.getNumberOfPages() > 1)
})

test('orders with a private photo surface retrieval errors instead of silently omitting the image', async () => {
  await assert.rejects(downloadOrderPdf({
    order: { ...makeOrder(), measurementPhoto: { path: 'businesses/test/orders/ORDER-42/measurement/photo.jpg' } },
    customer: { name: 'Asha Rao' },
    loadPhoto: async () => { throw new Error('Photo storage could not be reached.') },
    savePdf: () => assert.fail('A PDF with an inaccessible attached photo must not download as complete.'),
  }), /Photo storage could not be reached/)
})
