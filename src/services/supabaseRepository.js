import { cleanGarmentName, garmentInUse, garmentKey, garmentLibraryError } from '../data/measurementTemplates.js'
import { createBackup } from './backupService.js'
import { canAcceptPayment, getPaidForOrder, paymentMethods } from './orderAccounting.js'
import { getLocalDateKey } from './formatters.js'
import { transitionOrder as transitionOrderRecord } from './orderWorkflow.js'
import { validateData, validateDeletion, validateEntity, validatePaymentEntity, validateSettings } from './validation.js'
import { getSupabaseClient } from './supabaseClient.js'

const collections = ['customers', 'measurements', 'orders', 'payments', 'staff', 'inventory']
const tables = {
  businesses: 'tailorpro_businesses',
  garmentTypes: 'tailorpro_garment_types',
  customers: 'tailorpro_customers',
  measurements: 'tailorpro_measurements',
  orders: 'tailorpro_orders',
  orderItems: 'tailorpro_order_items',
  orderPhotos: 'tailorpro_order_measurement_photos',
  payments: 'tailorpro_payments',
  staff: 'tailorpro_staff',
  inventory: 'tailorpro_inventory',
  settings: 'tailorpro_business_settings',
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function requireUuid(value, field) {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new Error(`TailorPro cannot use a missing or invalid Supabase UUID for ${field}.`)
  }
}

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

function mapOrder(row, references, items, photo) {
  return {
    id: row.legacy_id,
    customerId: references.customers.get(row.customer_id),
    customer: row.customer,
    garment: row.garment,
    tailor: row.tailor || '',
    dueDate: row.due_date,
    amount: Number(row.amount),
    advance: Number(row.advance),
    status: row.status,
    createdAt: row.order_date,
    ...(row.measurement_id ? { measurementId: references.measurements.get(row.measurement_id) } : {}),
    ...(photo ? { measurementPhoto: photo } : {}),
    quantity: Number(row.quantity ?? 1),
    ...(row.fabric_details ? { fabricDetails: row.fabric_details } : {}),
    ...(row.remarks ? { remarks: row.remarks } : {}),
    items: items.length ? items : [{
      garment: row.garment,
      quantity: Number(row.quantity ?? 1),
      ...(row.fabric_details ? { fabricDetails: row.fabric_details } : {}),
      ...(row.remarks ? { remarks: row.remarks } : {}),
      ...(row.measurement_id ? { measurementId: references.measurements.get(row.measurement_id) } : {}),
    }],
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

export class SupabaseRepository {
  constructor({ clientProvider = getSupabaseClient, workspaceBusinessId = null } = {}) {
    this.clientProvider = clientProvider
    this.workspaceBusinessId = workspaceBusinessId
  }

  async load() {
    try {
      const client = this.clientProvider()
      const userResult = await client.auth.getUser()
      if (userResult.error) throw userResult.error
      const user = userResult.data?.user
      if (!user) {
        const error = new Error('Sign in to your Supabase owner account before loading TailorPro data.')
        error.code = 'unauthenticated'
        throw error
      }
      requireUuid(user.id, 'owner_uid')

      let businessQuery = client.from(tables.businesses).select('id, revision, owner_uid, legacy_business_id').eq('owner_uid', user.id)
      if (this.workspaceBusinessId) businessQuery = businessQuery.eq('id', this.workspaceBusinessId)
      const businessResult = await businessQuery.maybeSingle()
      checkResult(businessResult, 'load workspace')
      const business = businessResult.data
      if (!business) {
        this.workspaceBusinessId = null
        return {
          data: null,
          status: 'uninitialized',
          error: '',
          raw: null,
          revision: -1,
        }
      }
      this.workspaceBusinessId = business.id

      const tableRows = await Promise.all([...collections, 'garmentTypes'].map(async (name) => {
        const result = await client.from(tables[name]).select('*', { count: 'exact' }).eq('business_id', business.id)
        const records = checkResult(result, 'load ' + name) || []
        // Writes replace complete collections. Never submit a capped response as the whole set.
        if (result.count != null && result.count !== records.length) throw Error('Incomplete workspace response for ' + name + '.')
        return [name, records]
      }))
      const itemsResult = await client.from(tables.orderItems).select('*', { count: 'exact' }).eq('business_id', business.id).order('position', { ascending: true })
      const itemRows = checkResult(itemsResult, 'load order items') || []
      const photosResult = await client.from(tables.orderPhotos).select('*', { count: 'exact' }).eq('business_id', business.id)
      const photoRows = checkResult(photosResult, 'load order photos') || []
      if ((itemsResult.count != null && itemsResult.count !== itemRows.length)
        || (photosResult.count != null && photosResult.count !== photoRows.length)) {
        throw Error('Incomplete order details. Check the workspace response limit.')
      }
      const settingsResult = await client
        .from(tables.settings)
        .select('*')
        .eq('business_id', business.id)
        .maybeSingle()
      checkResult(settingsResult, 'load settings')
      const rows = Object.fromEntries(tableRows)
      const references = {
        customers: new Map(rows.customers.map((row) => [row.id, row.legacy_id])),
        measurements: new Map(rows.measurements.map((row) => [row.id, row.legacy_id])),
        orders: new Map(rows.orders.map((row) => [row.id, row.legacy_id])),
      }
      const itemsByOrder = new Map()
      for (const row of itemRows) {
        const list = itemsByOrder.get(row.order_id) || []
        list.push({
          garment: row.garment,
          quantity: Number(row.quantity),
          ...(row.unit_price !== null && row.unit_price !== undefined ? { unitPrice: Number(row.unit_price) } : {}),
          ...(row.fabric_details ? { fabricDetails: row.fabric_details } : {}),
          ...(row.remarks ? { remarks: row.remarks } : {}),
          ...(row.measurement_values && Object.keys(row.measurement_values).length ? { measurementValues: row.measurement_values } : {}),
          ...(row.measurement_unit ? { measurementUnit: row.measurement_unit } : {}),
          ...(row.measurement_id ? { measurementId: references.measurements.get(row.measurement_id) } : {}),
        })
        itemsByOrder.set(row.order_id, list)
      }
      const itemsByLegacyOrder = new Map([...itemsByOrder].map(([orderId, items]) => [references.orders.get(orderId), items]))
      const photosByLegacyOrder = new Map(photoRows.map((row) => [
        references.orders.get(row.order_id),
        {
          path: row.object_path,
          name: row.original_name,
          contentType: row.content_type,
          size: Number(row.byte_size),
          uploadedAt: row.uploaded_at,
        },
      ]))
      const data = {
        garmentTypes: rows.garmentTypes.map(({ id, name, archived }) => ({ id, name, archived })),
        customers: rows.customers.map((row) => ({
          id: row.legacy_id,
          name: row.name,
          phone: row.phone,
          ...(row.email ? { email: row.email } : {}),
          ...(row.address ? { address: row.address } : {}),
          ...(row.city ? { city: row.city } : {}),
          ...(row.joined ? { joined: row.joined } : {}),
          ...(row.archived ? { archived: true } : {}),
        })),
        measurements: rows.measurements.map((row) => ({
          id: row.legacy_id,
          customerId: references.customers.get(row.customer_id),
          customer: row.customer,
          garment: row.garment,
          date: row.measurement_date,
          version: row.version,
          unit: row.unit || 'in',
          values: row.values,
        })),
        orders: rows.orders.map((row) => ({
          ...mapOrder(row, references, itemsByLegacyOrder.get(row.legacy_id) || [], photosByLegacyOrder.get(row.legacy_id)),
        })),
        payments: rows.payments.map((row) => ({
          id: row.legacy_id,
          orderId: references.orders.get(row.order_id),
          customer: row.customer,
          date: row.payment_date,
          amount: Number(row.amount),
          method: row.method,
          type: row.type,
        })),
        staff: rows.staff.map((row) => ({
          id: row.legacy_id,
          name: row.name,
          role: row.role,
          phone: row.phone,
          email: row.email || '',
          active: row.active,
        })),
        inventory: rows.inventory.map((row) => ({
          id: row.legacy_id,
          name: row.name,
          category: row.category,
          sku: row.sku,
          reorderAt: Number(row.reorder_at),
          quantity: Number(row.quantity),
          price: Number(row.price),
          unit: row.unit,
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
    requireUuid(this.workspaceBusinessId, 'business_id')
    const client = this.clientProvider()
    const result = await client.rpc('tailorpro_save_workspace_with_item_details', {
      p_business_id: this.workspaceBusinessId,
      p_expected_revision: revision,
      p_workspace: data,
      p_owner_uid: null,
      p_legacy_business_id: null,
      p_import_mode: false,
    })
    const saved = checkResult(result, 'save workspace')
    this.workspaceBusinessId = saved?.business_id || this.workspaceBusinessId
    return Number(saved?.revision)
  }

  async saveLibrary(types, revision, restore = null) {
    requireUuid(this.workspaceBusinessId, 'business_id')
    const result = await this.clientProvider().rpc('tailorpro_save_garment_library', {
      p_business_id: this.workspaceBusinessId, p_expected_revision: revision,
      p_types: types, p_restore: restore,
    })
    checkResult(result, 'save clothing types')
  }

  async changeGarment(action, { id, name }) {
    return this.mutate('save clothing type', (data) => {
      this.requireInitialized(data)
      const types = data.garmentTypes
      const existing = types.find(item => item.id === id)
      const clean = cleanGarmentName(name)
      if (action === 'add') {
        const duplicate = types.find(item => garmentKey(item.name) === garmentKey(clean))
        if (duplicate && !duplicate.archived) return { data, record: duplicate, idempotent: true }
        if (duplicate) throw Error('This type is archived. Restore it in Settings.')
      } else {
        if (!existing || !['rename', 'delete', 'archive', 'restore'].includes(action)) {
          throw Error('Clothing type unavailable. Refresh and try again.')
        }
        if (['rename', 'delete'].includes(action) && garmentInUse(existing.name, data)) {
          throw Error('This type has history. Archive it instead.')
        }
      }
      const record = action === 'add'
        ? { name: clean, id: crypto.randomUUID(), archived: false }
        : { ...existing, ...(action === 'rename' ? { name: clean } : { archived: action === 'archive' }) }
      data.garmentTypes = types.filter(item => item.id !== record.id)
      if (action !== 'delete') data.garmentTypes.push(record)
      const error = garmentLibraryError(data.garmentTypes)
      if (error) throw Error(error)
      return { data, record, libraryOnly: true }
    })
  }

  async mutate(operation, callback) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const loaded = await this.load()
      const current = loaded.data ? structuredClone(loaded.data) : emptyWorkspace()
      try {
        const outcome = await callback(current)
        if (outcome.idempotent) return { ...outcome, data: current }
        if (outcome.libraryOnly || outcome.restoreLibrary) {
          await this.saveLibrary(outcome.data.garmentTypes, loaded.revision, outcome.restoreLibrary ? outcome.data : null)
        } else {
          await this.saveWorkspace(outcome.data, loaded.revision)
        }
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

  async linkOrderMeasurementPhoto(orderId, photo) {
    if (!this.workspaceBusinessId) {
      const loaded = await this.load()
      if (!loaded.data || !this.workspaceBusinessId) throw new Error('Save the order before linking its measurement photo.')
    }
    requireUuid(this.workspaceBusinessId, 'business_id')
    const client = this.clientProvider()
    const orderResult = await client.from(tables.orders)
      .select('id')
      .eq('business_id', this.workspaceBusinessId)
      .eq('legacy_id', orderId)
      .maybeSingle()
    checkResult(orderResult, 'find order for photo')
    if (!orderResult.data) throw new Error('The order was not found while saving its measurement photo.')
    requireUuid(orderResult.data.id, 'order_id')

    const result = await client.rpc('tailorpro_link_order_photo', {
      p_business_id: this.workspaceBusinessId,
      p_order_id: orderResult.data.id,
      p_path: photo.path,
      p_name: photo.name,
      p_content_type: photo.contentType,
      p_size: photo.size,
      p_uploaded_at: photo.uploadedAt,
      p_owner_uid: null,
    })
    checkResult(result, 'link order photo')
    const refreshed = await this.load()
    const record = refreshed.data?.orders.find((order) => order.id === orderId)
    if (!record?.measurementPhoto?.path) throw new Error('Supabase did not confirm the measurement photo link.')
    return { data: refreshed.data, record }
  }

  async updateOrder(id, updates) {
    if (Object.hasOwn(updates, 'measurementPhoto')) {
      if (Object.keys(updates).length !== 1 || !updates.measurementPhoto?.path) {
        throw new Error('A valid measurement photo is required to update the order photo link.')
      }
      return this.linkOrderMeasurementPhoto(id, updates.measurementPhoto)
    }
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
      const currentPhotoPaths = new Map(current.orders
        .filter((order) => order.measurementPhoto?.path)
        .map((order) => [order.id, order.measurementPhoto.path]))
      const nextPhotoPaths = new Map(validation.data.orders
        .filter((order) => order.measurementPhoto?.path)
        .map((order) => [order.id, order.measurementPhoto.path]))
      for (const [orderId, path] of currentPhotoPaths) {
        if (nextPhotoPaths.get(orderId) !== path) {
          throw new Error('JSON restore cannot remove or replace private measurement photos. Use the order photo workflow so Storage files are cleaned up safely.')
        }
      }
      for (const [orderId, path] of nextPhotoPaths) {
        if (currentPhotoPaths.get(orderId) !== path) {
          throw new Error('JSON restore cannot recreate private measurement photos. Use the Firebase migration runner or upload the photo again.')
        }
      }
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
      return { data: validation.data, restoreLibrary: data.garmentTypes !== undefined }
    })
  }

  async retrySave() {
    throw new Error('Supabase commits each workspace change atomically; there is no unsaved local change to retry.')
  }
}

export function createSupabaseRepository(options) {
  return new SupabaseRepository(options)
}
