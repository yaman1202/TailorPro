// Read-only inventory. Run server-side with node --env-file=.env.migration scripts/preview-cleanup.js
import process from 'node:process'
import { isDeepStrictEqual } from 'node:util'
import { initialData as fixtures } from '../src/data/testFixtures.js'
import { createClient } from '@supabase/supabase-js'

const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, SUPABASE_OWNER_UID: owner } = process.env
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const bucket = 'order-measurement-photos'
async function preview() {
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url) || !uuid.test(owner) || !key) throw Error('configuration')
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  async function scope() {
    const { data, error } = await client.from('tailorpro_businesses').select('id,revision')
      .eq('owner_uid', owner).single()
    if (error || !uuid.test(data?.id)) throw Error('workspace verification', { cause: error })
    return data
  }
  const { id, revision } = await scope()
  const counts = {}
  for (const name of ['customers', 'measurements', 'orders', 'order_items', 'payments', 'order_measurement_photos']) {
    const { error, count } = await client.from('tailorpro_' + name).select('id', { count: 'exact', head: true }).eq('business_id', id)
    if (error || count == null) throw Error(name, { cause: error })
    counts[name] = count
  }
  // Compare only the known fixture IDs. Count dependencies without printing customer data.
  async function rows(name, fields, filter, ids) {
    if (!ids.length) return []
    const { data, error } = await client.from('tailorpro_' + name).select(fields)
      .eq('business_id', id).in(filter, ids)
    if (error || data.length >= 1000) throw Error(name, { cause: error })
    return data
  }
  // The original fixtures used dateOffset() from the day the workspace was seeded.
  // Require a consistent relative date shift across each matching family.
  const shifts = new Map()
  const matches = {}
  const matchingIds = {}
  for (const name of ['customers', 'measurements', 'orders', 'payments']) {
    const expected = fixtures[name]
    const candidates = await rows(name, '*', 'legacy_id', expected.map(row => row.id))
    matchingIds[name] = candidates.length
    const columns = { id: 'legacy_id', date: name === 'payments' ? 'payment_date' : 'measurement_date',
      createdAt: 'order_date', dueDate: 'due_date' }
    matches[name] = candidates.filter(row => {
      const original = expected.find(item => item.id === row.legacy_id)
      const dates = ['joined', 'date', 'createdAt', 'dueDate'].filter(key => key in original)
      const offsets = dates.map(key => Date.parse(row[columns[key] || key]) - Date.parse(original[key]))
      if (offsets.some(offset => !Number.isFinite(offset) || offset !== offsets[0])) return false
      shifts.set(row.id, offsets[0])
      return Object.entries(original).every(([field, value]) => {
        if (dates.includes(field)) return true
        if (field === 'customerId' || field === 'orderId') {
          const customer = field === 'customerId'
          return matches[customer ? 'customers' : 'orders'].some(parent =>
            parent.legacy_id === value && shifts.get(parent.id) === offsets[0] && parent.id === row[customer ? 'customer_id' : 'order_id'])
        }
        return isDeepStrictEqual(row[columns[field] || field], value)
      })
    })
  }
  const customerIds = matches.customers.map(row => row.id)
  const orders = await rows('orders', 'id', 'customer_id', customerIds)
  const orderIds = orders.map(row => row.id)
  const related = { orders: orders.length,
    measurements: (await rows('measurements', 'id', 'customer_id', customerIds)).length }
  for (const table of ['order_items', 'payments', 'order_measurement_photos']) {
    related[table] = (await rows(table, 'id', 'order_id', orderIds)).length
  }
  const fixtureFieldMatches = Object.fromEntries(Object.entries(matches).map(([name, list]) => [name, list.length]))
  const links = await client.from('tailorpro_order_measurement_photos').select('object_path').eq('business_id', id)
  if (links.error || links.data.length !== counts.order_measurement_photos) throw Error('photo scope')
  const paths = new Set(links.data.map(row => row.object_path))
  const folders = ['businesses/' + id]
  let objects = 0
  while (folders.length) {
    const path = folders.pop()
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await client.storage.from(bucket).list(path, { limit: 100, offset, sortBy: { column: 'name', order: 'asc' } })
      if (error) throw Error('Storage inventory', { cause: error })
      for (const entry of data) {
        if (entry.id) { objects++; paths.delete(path + '/' + entry.name) }
        else if (!entry.name || /[/\\]|^\.{1,2}$/.test(entry.name)) throw Error('unexpected folder')
        else folders.push(path + '/' + entry.name)
      }
      if (data.length < 100) break
    }
  }
  const recheck = await scope()
  if (id !== recheck.id || revision !== recheck.revision) throw Error('workspace changed, rerun preview')
  console.log(JSON.stringify({ project: new URL(url).hostname, business: id, revision, counts, privateObjects: objects,
    missingFiles: paths.size, unlinkedFiles: objects - counts.order_measurement_photos + paths.size,
    matchingIds, fixtureFieldMatches, matchingDateGroups: new Set(Object.values(matches).flat().map(r => shifts.get(r.id))).size, relatedToMatchingCustomers: related,
    confirmedDemo: 0, eligibleForDeletion: 0, classification: 'No verified demo manifest. Treat all rows and files as unclassified and preserve them.' }, null, 2))
}
preview().catch((error) => {
  const code = String(error.cause?.code || '')
  console.error('Preview stopped.', error.cause ? error.message : 'Check connection, scope and configuration.', /^[A-Z0-9_]{3,12}$/.test(code) ? code : '')
  process.exitCode = 1
})
