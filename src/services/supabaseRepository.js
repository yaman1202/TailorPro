import { createBackup } from './backupService.js'
import { canAcceptPayment, getPaidForOrder, paymentMethods } from './orderAccounting.js'
import { getLocalDateKey } from './formatters.js'
import { transitionOrder as transitionOrderRecord } from './orderWorkflow.js'
import { validateData, validateDeletion, validateEntity, validatePaymentEntity, validateSettings } from './validation.js'
import { getSupabaseClient } from './supabaseClient.js'

const collections = ['customers', 'measurements', 'orders', 'payments', 'staff', 'inventory']
const businessId = import.meta.env?.VITE_SUPABASE_BUSINESS_ID
  || import.meta.env?.VITE_FIREBASE_BUSINESS_ID
  || 'tailorpro-dev-802c2'

function emptyWorkspace() {
  return {
    customers: [],
    measurements: [],
    orders: [],
    payments: [],
    staff: [],
    inventory: [],
    settings: null,
  }
}

function makeId(prefix) {
  const id = globalThis.crypto?.randomUUID?.() || (Date.now() + '-' + Math.random().toString(36).slice(2, 9))
  return prefix + '-' + id
}

function asError(error, operation) {
  if (error?.category) return error
  const code = String(error?.code || '')
  const message = error?.message || ('Unable to ' + operation + ' TailorPro data.')
  const result = new Error(message, { cause: error })
  result.name = 'SupabaseRepositoryError'
  result.category = code === '40001'
    ? 'conflict'
    : code === '42501' || code === 'PGRST301'
      ? 'permission-denied'
      : /network|fetch/i.test(message)
        ? 'network'
        : 'operation'
  result.code = code
  result.operation = operation
  return result
}

function checkResult(result, operation) {
  if (result?.error) throw asError(result.error, operation)
  return result?.data
}

function mapOrder(row) {
  return {
    id: row.id,
    customerId: row.customer_id,
    customer: row.customer,
    garment: row.garment,
    tailor: row.tailor || '',
    dueDate: row.due_date,
    amount: Number(row.amount),
    advance: Number(row.advance),
    status: row.status,
    createdAt: row.created_at,
    ...(row.measurement_id ? { measurementId: row.measurement_id } : {}),
    ...(row.measurement_photo ? { measurementPhoto: row.measurement_photo } : {}),
    quantity: Number(row.quantity ?? 1),
    ...(row.fabric_details ? { fabricDetails: row.fabric_details } : {}),
    ...(row.remarks ? { remarks: row.remarks } : {}),
    items: [],
  }
}

function mapSettings(row) {
  if (!row) return null
  return {
    businessName: row.business_name,
    owner: row.owner,
    email: row.email,
    phone: row.phone,
    address: row.address || '',
    currency: row.currency,
    reminders: row.reminders,
    lowStockAlerts: row.low_stock_alerts,
  }
}

function sameRecord(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

function withoutFields(record, fields) {
  const output = { ...record }
  for (const field of fields) delete output[field]
  return output
}

export class SupabaseRepository {
  constructor({ clientProvider = getSupabaseClient, workspaceBusinessId = businessId } = {}) {
    this.clientProvider = clientProvider
    this.workspaceBusinessId = workspaceBusinessId
  }

  async load() {
    try {
      const client = this.clientProvider()
      const businessResult = await client
        .from('businesses')
        .select('id, revision')
        .eq('id', this.workspaceBusinessId)
        .maybeSingle()
      checkResult(businessResult, 'load workspace')
      const business = businessResult.data
      if (!business) {
        return {
          data: null,
          status: 'uninitialized',
          error: 'No TailorPro workspace is visible for this account. Provision the business row for the Supabase Auth owner, and check VITE_SUPABASE_BUSINESS_ID.',
          raw: null,
          revision: -1,
        }
      }

      const tableRows = await Promise.all(collections.map(async (name) => {
        const result = await client.from(name).select('*').eq('business_id', this.workspaceBusinessId)
        return [name, checkResult(result, 'load ' + name) || []]
      }))
      const itemsResult = await client.from('order_items').select('*').eq('business_id', this.workspaceBusinessId).order('position', { ascending: true })
      const itemRows = checkResult(itemsResult, 'load order items') || []
      const itemsByOrder = new Map()
      for (const row of itemRows) {
        const list = itemsByOrder.get(row.order_id) || []
        list.push({
          garment: row.garment,
          quantity: Number(row.quantity),
          ...(row.fabric_details ? { fabricDetails: row.fabric_details } : {}),
          ...(row.remarks ? { remarks: row.remarks } : {}),
          ...(row.measurement_id ? { measurementId: row.measurement_id } : {}),
        })
        itemsByOrder.set(row.order_id, list)
      }
      const settingsResult = await client
        .from('business_settings')
        .select('*')
        .eq('business_id', this.workspaceBusinessId)
        .maybeSingle()
      checkResult(settingsResult, 'load settings')
      const rows = Object.fromEntries(tableRows)
      const data = {
        customers: rows.customers.map((row) => withoutFields(row, ['business_id'])),
        measurements: rows.measurements.map((row) => ({
          ...withoutFields(row, ['business_id', 'customer_id']),
          customerId: row.customer_id,
        })),
        orders: rows.orders.map((row) => ({
          ...mapOrder(row),
          items: itemsByOrder.get(row.id) || [{
            garment: row.garment,
            quantity: Number(row.quantity ?? 1),
            ...(row.fabric_details ? { fabricDetails: row.fabric_details } : {}),
            ...(row.remarks ? { remarks: row.remarks } : {}),
            ...(row.measurement_id ? { measurementId: row.measurement_id } : {}),
          }],
        })),
        payments: rows.payments.map((row) => ({
          ...withoutFields(row, ['business_id', 'order_id']),
          orderId: row.order_id,
          amount: Number(row.amount),
        })),
        staff: rows.staff.map((row) => withoutFields(row, ['business_id'])),
        inventory: rows.inventory.map((row) => ({
          ...withoutFields(row, ['business_id', 'reorder_at']),
          reorderAt: Number(row.reorder_at),
          quantity: Number(row.quantity),
          price: Number(row.price),
        })),
        settings: mapSettings(settingsResult.data),
      }
      const hasRows = collections.some((name) => data[name].length > 0)
      if (!hasRows && !data.settings) {
        return { data: null, status: 'uninitialized', error: '', raw: null, revision: Number(business.revision) }
      }
      if (!data.settings) throw new Error('Supabase contains TailorPro records but is missing business settings.')
      const validation = validateData(data, { allowLegacyMeasurements: true })
      if (!validation.valid) throw new Error('Supabase TailorPro data needs attention: ' + validation.errors.join(' '))
      return { data, status: 'ready', error: '', raw: null, revision: Number(business.revision) }
    } catch (error) {
      throw asError(error, 'load workspace')
    }
  }

  async saveWorkspace(data, revision) {
    const client = this.clientProvider()
    const result = await client.rpc('tailorpro_save_workspace', {
      p_business_id: this.workspaceBusinessId,
      p_expected_revision: revision,
      p_workspace: data,
      p_owner_uid: null,
    })
    return checkResult(result, 'save workspace')
  }

  async mutate(operation, callback) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const loaded = await this.load()
      const current = loaded.data ? structuredClone(loaded.data) : emptyWorkspace()
      try {
        const outcome = await callback(current)
        if (outcome.idempotent) return { ...outcome, data: current }
        await this.saveWorkspace(outcome.data, loaded.revision)
        const refreshed = await this.load()
        return { ...outcome, data: refreshed.data }
      } catch (error) {
        const repositoryError = asError(error, operation)
        if (repositoryError.category === 'conflict' && attempt < 2) continue
        throw repositoryError
      }
    }
    throw new Error('TailorPro could not save after repeated workspace conflicts. Reload and retry.')
  }

  requireInitialized(data) {
    if (!data.settings) throw new Error('Initialize the TailorPro business profile before adding or changing business data.')
  }

  async addRecord(collection, record) {
    if (!collections.includes(collection)) throw new TypeError('Unsupported data collection "' + collection + '".')
    if (collection === 'orders') return this.createOrder(record)
    if (collection === 'payments') return this.recordPayment(record)
    const nextRecord = { ...record, id: record.id || makeId(collection) }
    return this.mutate('create ' + collection, (current) => {
      this.requireInitialized(current)
      const existing = current[collection].find((item) => item.id === nextRecord.id)
      if (existing) {
        if (sameRecord(existing, nextRecord)) return { data: current, record: existing, idempotent: true }
        throw new Error(collection + ' already contains a record with ID "' + nextRecord.id + '".')
      }
      const validation = validateEntity(collection, nextRecord, current)
      if (!validation.valid) throw new Error(validation.error)
      return { data: validation.data, record: nextRecord }
    })
  }

  async updateRecord(collection, id, updates) {
    if (!collections.includes(collection)) throw new TypeError('Unsupported data collection "' + collection + '".')
    if (collection === 'orders') return this.updateOrder(id, updates)
    if (collection === 'payments') throw new Error('Payment ledger entries cannot be modified.')
    if (collection === 'measurements') throw new Error('Measurement history is immutable. Save a new measurement version instead.')
    return this.mutate('update ' + collection, (current) => {
      this.requireInitialized(current)
      const existing = current[collection].find((item) => item.id === id)
      if (!existing) throw new Error('No ' + collection + ' record exists with ID "' + id + '".')
      const validation = validateEntity(collection, { ...existing, ...updates, id }, current, { existing })
      if (!validation.valid) throw new Error(validation.error)
      return { data: validation.data, record: validation.data[collection].find((item) => item.id === id) }
    })
  }

  async deleteRecord(collection, id) {
    if (!collections.includes(collection)) throw new TypeError('Unsupported data collection "' + collection + '".')
    return this.mutate('delete ' + collection, (current) => {
      this.requireInitialized(current)
      const record = current[collection].find((item) => item.id === id)
      if (!record) throw new Error('No ' + collection + ' record exists with ID "' + id + '".')
      const deletion = validateDeletion(collection, record, current)
      if (!deletion.valid) throw new Error(deletion.error)
      return {
        data: { ...current, [collection]: current[collection].filter((item) => item.id !== id) },
        record,
      }
    })
  }

  async archiveCustomer(id, archived = true) {
    const result = await this.updateRecord('customers', id, { archived })
    return result.record
  }

  async createOrder(order, initialPayment, measurement) {
    const nextOrder = { ...order, id: order.id || makeId('orders') }
    const nextMeasurement = measurement ? { ...measurement, id: measurement.id || makeId('measurements') } : null
    const nextPayment = initialPayment ? { ...initialPayment, id: initialPayment.id || makeId('payments') } : null
    return this.mutate('create order', (current) => {
      this.requireInitialized(current)
      const existing = current.orders.find((item) => item.id === nextOrder.id)
      if (existing) {
        const expected = nextMeasurement ? { ...nextOrder, measurementId: nextMeasurement.id } : nextOrder
        if (sameRecord(existing, expected)) return { data: current, record: existing, idempotent: true }
        throw new Error('orders already contains a record with ID "' + nextOrder.id + '".')
      }
      let nextData = current
      if (nextMeasurement) {
        const measurementValidation = validateEntity('measurements', nextMeasurement, nextData)
        if (!measurementValidation.valid) throw new Error(measurementValidation.error)
        nextData = measurementValidation.data
        nextOrder.measurementId = nextMeasurement.id
      }
      const orderValidation = validateEntity('orders', nextOrder, nextData)
      if (!orderValidation.valid) throw new Error(orderValidation.error)
      if ((nextOrder.advance || 0) > 0 && !nextPayment) throw new Error('An order advance must be recorded with its initial payment.')
      nextData = orderValidation.data
      if (nextPayment) {
        if (Math.round(Number(nextPayment.amount) * 100) !== Math.round(Number(nextOrder.advance || 0) * 100)) {
          throw new Error('Initial payment amount must match the order advance.')
        }
        const paymentValidation = validateEntity('payments', nextPayment, nextData)
        if (!paymentValidation.valid) throw new Error(paymentValidation.error)
        nextData = paymentValidation.data
      }
      return { data: nextData, record: nextOrder, payment: nextPayment, measurement: nextMeasurement }
    })
  }

  async updateOrder(id, updates) {
    return this.mutate('update order', (current) => {
      this.requireInitialized(current)
      const existing = current.orders.find((item) => item.id === id)
      if (!existing) throw new Error('No orders record exists with ID "' + id + '".')
      if (updates.status !== undefined && updates.status !== existing.status) {
        throw new Error('Order status changes must use the transitionOrder operation.')
      }
      const fields = { ...updates }
      if (fields.measurementId === null) delete fields.measurementId
      const updated = { ...existing, ...fields, id: existing.id, status: existing.status }
      if (updates.measurementId === null) delete updated.measurementId
      const validation = validateEntity('orders', updated, current, { existing })
      if (!validation.valid) throw new Error(validation.error)
      return { data: validation.data, record: validation.data.orders.find((item) => item.id === id) }
    })
  }

  async transitionOrder(id, nextStatus) {
    return this.mutate('transition order', (current) => {
      this.requireInitialized(current)
      const existing = current.orders.find((item) => item.id === id)
      if (!existing) throw new Error('No orders record exists with ID "' + id + '".')
      if (nextStatus === 'Completed' && Math.round(getPaidForOrder(current.payments, id) * 100) < Math.round(Number(existing.amount) * 100)) {
        throw new Error('Record the full outstanding balance before completing this order.')
      }
      const transition = transitionOrderRecord(existing, nextStatus)
      if (!transition.valid) throw new Error(transition.error)
      const validation = validateEntity('orders', transition.order, current, { existing })
      if (!validation.valid) throw new Error(validation.error)
      return { data: validation.data, record: validation.data.orders.find((item) => item.id === id) }
    })
  }

  async completeOrderWithPayment(id, method) {
    return this.mutate('complete order and record payment', (current) => {
      this.requireInitialized(current)
      const order = current.orders.find((item) => item.id === id)
      if (!order) throw new Error('No orders record exists with ID "' + id + '".')
      const outstandingMinor = Math.round(Number(order.amount) * 100)
        - Math.round(getPaidForOrder(current.payments, id) * 100)
      let payment
      if (outstandingMinor > 0) {
        if (!paymentMethods.includes(method)) throw new Error('Select a supported payment method.')
        payment = {
          id: makeId('payments'),
          orderId: id,
          customer: order.customer,
          date: getLocalDateKey(),
          amount: outstandingMinor / 100,
          method,
          type: 'Balance',
        }
        const paymentValidation = validatePaymentEntity(payment, { order, payments: current.payments })
        if (!paymentValidation.valid) throw new Error(paymentValidation.error)
      }
      const nextPayments = payment ? [payment, ...current.payments] : current.payments
      if (Math.round(getPaidForOrder(nextPayments, id) * 100) !== Math.round(Number(order.amount) * 100)) {
        throw new Error('The order must be fully paid before it can be completed.')
      }
      const transition = transitionOrderRecord(order, 'Completed')
      if (!transition.valid) throw new Error(transition.error)
      const validation = validateEntity('orders', transition.order, current, { existing: order })
      if (!validation.valid) throw new Error(validation.error)
      return { data: { ...validation.data, payments: nextPayments }, record: transition.order, payment }
    })
  }

  async recordPayment(payment) {
    const nextPayment = { ...payment, id: payment.id || makeId('payments') }
    return this.mutate('record payment', (current) => {
      this.requireInitialized(current)
      const existing = current.payments.find((item) => item.id === nextPayment.id)
      if (existing) {
        if (sameRecord(existing, nextPayment)) return { data: current, record: existing, idempotent: true }
        throw new Error('Payment "' + nextPayment.id + '" is already recorded.')
      }
      const order = current.orders.find((item) => item.id === nextPayment.orderId)
      if (!order) throw new Error('Payment must reference an existing order.')
      const orderPayments = current.payments.filter((item) => item.orderId === order.id)
      if (!canAcceptPayment(order, orderPayments)) {
        throw new Error(order.status === 'Cancelled'
          ? 'Payments cannot be recorded for a cancelled order.'
          : 'This order has no outstanding balance or a supported status.')
      }
      const validation = validatePaymentEntity(nextPayment, { order, payments: current.payments })
      if (!validation.valid) throw new Error(validation.error)
      return { data: { ...current, payments: [nextPayment, ...current.payments] }, record: nextPayment }
    })
  }

  async updateSettings(updates) {
    return this.mutate('update settings', (current) => {
      const settings = { ...(current.settings || {}), ...updates }
      const validation = validateSettings(settings)
      if (!validation.valid) throw new Error(validation.error)
      return { data: { ...current, settings }, record: settings }
    })
  }

  async exportBackup() {
    const result = await this.load()
    if (result.status !== 'ready' || !result.data) throw new Error('Initialize the Supabase workspace before exporting a backup.')
    return createBackup(result.data)
  }

  async replaceData(data, { confirmed = false } = {}) {
    if (confirmed !== true) throw new Error('Workspace replacement must be explicitly confirmed.')
    const validation = validateData(data, { allowLegacyMeasurements: true })
    if (!validation.valid) throw new Error(validation.errors.join(' '))
    return this.mutate('replace workspace', (current) => {
      if (current.settings) {
        const orderIds = new Set(validation.data.orders.map((order) => order.id))
        const paymentIds = new Set(validation.data.payments.map((payment) => payment.id))
        const measurementIds = new Set(validation.data.measurements.map((measurement) => measurement.id))
        if (current.payments.some((payment) => !paymentIds.has(payment.id))) throw new Error('Payment history cannot be removed by a backup restore.')
        if (current.measurements.some((measurement) => !measurementIds.has(measurement.id))) throw new Error('Measurement history cannot be removed by a backup restore.')
        if (current.orders.some((order) => !orderIds.has(order.id) && current.payments.some((payment) => payment.orderId === order.id))) {
          throw new Error('Orders with payment history cannot be removed by a backup restore.')
        }
      }
      return { data: validation.data }
    })
  }

  async retrySave() {
    throw new Error('Supabase commits each workspace change atomically; there is no unsaved local change to retry.')
  }
}

export function createSupabaseRepository(options) {
  return new SupabaseRepository(options)
}
