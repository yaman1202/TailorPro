Warning: fs was declared with const; use let for reassignable variables.
import { useEffect, useMemo, useState } from 'react'
import { Camera, ImagePlus, Plus, Ruler, Trash2, UserCheck, X } from 'lucide-react'
import useAppData from '../services/useAppData.jsx'
import { getLocalDateKey } from '../services/formatters.js'
import { createOrderId, normalizeMoney, paymentMethods } from '../services/orderAccounting.js'
import {
  attachMeasurementPhotoToOrder,
  createOrderRecord,
  createOrderWithMeasurementPhoto,
} from '../services/orderWorkflow.js'
import { Button, FormField, Modal, Select } from './UI.jsx'
import { getMeasurementGarmentsForOrder, measurementFields } from '../data/measurementTemplates.js'
import { validateEntity } from '../services/validation.js'
import MeasurementPhotoPreview from './MeasurementPhotoPreview.jsx'

const garments = [
  'Shirt',
  'Formal shirt',
  'Trouser',
  'Suit/Blazer',
  'Two-piece suit',
  'Kurta',
  'Blouse',
  'Suit',
  'Dress',
  'Anarkali suit',
  'Evening dress',
]

const emptyCustomer = { name: '', phone: '', email: '', address: '', city: '' }

function createPhotoUploadId() {
  const suffix = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
  return suffix.replace(/[^A-Za-z0-9-]/g, '')
}

async function uploadOrderPhoto(values) {
  const { uploadOrderMeasurementPhoto } = await import('../services/orderMeasurementPhotos.js')
  return uploadOrderMeasurementPhoto(values)
}

async function deleteOrderPhoto(path) {
  const { deleteOrderMeasurementPhoto } = await import('../services/orderMeasurementPhotos.js')
  return deleteOrderMeasurementPhoto(path)
}

function getInitialForm(editing, presetCustomer) {
  if (editing) {
    return {
      customerId: editing.customerId,
      garment: editing.garment,
      measurementId: editing.measurementId || '',
      tailor: editing.tailor || '',
      dueDate: editing.dueDate,
      amount: editing.amount,
      advance: editing.advance,
      quantity: editing.quantity ?? 1,
      fabricDetails: editing.fabricDetails || '',
      remarks: editing.remarks || '',
    }
  }
  return {
    customerId: presetCustomer?.id || '',
    garment: 'Formal shirt',
    measurementId: '',
    tailor: '',
    dueDate: '',
    amount: '',
    advance: '',
    quantity: 1,
    fabricDetails: '',
    remarks: '',
  }
}

export default function OrderFormModal({ editing = null, presetCustomer = null, onClose, onSuccess }) {
  const {
    orders,
    customers,
    measurements,
    staff,
    payments,
    inventory = [],
    settings,
    createCustomer,
    createOrder,
    getOrder,
    updateOrder,
  } = useAppData()

  const [orderOperation] = useState(() => ({ id: createOrderId(), createdAt: getLocalDateKey() }))
  const [form, setForm] = useState(() => getInitialForm(editing, presetCustomer))
  const [additionalItems, setAdditionalItems] = useState(() => (
    Array.isArray(editing?.items) ? editing.items.slice(1).map((item) => ({ ...item })) : []
  ))
  const [measurementUnit, setMeasurementUnit] = useState('in')
  const [measurementValues, setMeasurementValues] = useState({})
  const [customFieldName, setCustomFieldName] = useState('')
  const [advanceMethod, setAdvanceMethod] = useState('Cash')
  const [newCustomer, setNewCustomer] = useState(emptyCustomer)
  const [createdCustomer, setCreatedCustomer] = useState(null)
  const [savingCustomer, setSavingCustomer] = useState(false)
  const [customerFeedback, setCustomerFeedback] = useState(null)
  const [orderFeedback, setOrderFeedback] = useState('')
  const [savingOrder, setSavingOrder] = useState(false)
  const [savedOrder, setSavedOrder] = useState(null)
  const [savedOrderCustomer, setSavedOrderCustomer] = useState(null)
  const [measurementPhoto, setMeasurementPhoto] = useState(null)
  const [measurementPhotoUploadId, setMeasurementPhotoUploadId] = useState('')
  const [measurementPhotoError, setMeasurementPhotoError] = useState('')
  const measurementPhotoPreview = useMemo(() => (
    measurementPhoto ? URL.createObjectURL(measurementPhoto) : ''
  ), [measurementPhoto])

  const activePresetCustomer = presetCustomer || createdCustomer
  const selectedCustomerId = editing ? form.customerId : activePresetCustomer?.id || ''
  const isNewCustomerMode = !editing && !activePresetCustomer
  const today = getLocalDateKey()
  const normalizePhoneDigits = (phone) => String(phone || '').replace(/\D/g, '')
  const enteredDigits = normalizePhoneDigits(newCustomer.phone)
  const duplicatePhoneCustomer = enteredDigits.length >= 6
    ? customers.find((customer) => normalizePhoneDigits(customer.phone) === enteredDigits)
    : null

  const availableMeasurements = selectedCustomerId
    ? measurements
      .filter((profile) => profile.customerId === selectedCustomerId && getMeasurementGarmentsForOrder(form.garment).includes(profile.garment))
      .sort((left, right) => Number(right.version) - Number(left.version))
    : []

  const measurementGarment = getMeasurementGarmentsForOrder(form.garment)
    .find((garment) => measurementFields[garment])
  const currentMeasurementFields = measurementFields[measurementGarment] || []
  const customMeasurementFields = Object.keys(measurementValues).filter((field) => !currentMeasurementFields.includes(field))

  useEffect(() => {
    if (!measurementPhotoPreview) return undefined
    return () => URL.revokeObjectURL(measurementPhotoPreview)
  }, [measurementPhotoPreview])

  const handleMeasurementPhotoChange = (event) => {
    const file = event.target.files?.[0] || null
    setMeasurementPhotoError('')
    event.target.value = ''
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setMeasurementPhotoError('Choose a JPG, PNG or WEBP image.')
      return
    }
    if (file.size <= 0 || file.size > 10 * 1024 * 1024) {
      setMeasurementPhotoError('Photo must be greater than 0 bytes and 10 MB or smaller.')
      return
    }
    setMeasurementPhoto(file)
    setMeasurementPhotoUploadId(createPhotoUploadId())
  }

  const closeModal = () => {
    if (savedOrder && !savedOrder.measurementPhoto?.path
      && !window.confirm(`Order ${savedOrder.id} is saved, but its selected measurement photo is not attached. Close without the photo?`)) return
    if (savedOrder && savedOrderCustomer) onSuccess?.(savedOrder, savedOrderCustomer)
    onClose()
  }

  const addCustomMeasurementField = () => {
    const label = customFieldName.trim()
    if (!label) {
      setOrderFeedback('Enter a name for the custom measurement field.')
      return
    }
    const existingKeys = new Set([...currentMeasurementFields, ...customMeasurementFields].map((field) => field.toLocaleLowerCase()))
    if (existingKeys.has(label.toLocaleLowerCase())) {
      setOrderFeedback('A measurement field with that name already exists.')
      return
    }
    if (currentMeasurementFields.length + customMeasurementFields.length >= 32) {
      setOrderFeedback('A measurement profile cannot contain more than 32 fields.')
      return
    }
    setOrderFeedback('')
    setMeasurementValues((current) => ({ ...current, [label]: '' }))
    setCustomFieldName('')
  }

  const removeCustomMeasurementField = (field) => {
    setMeasurementValues((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== field)))
  }

  const buildTrimmedCustomer = () => {
    const values = Object.fromEntries(Object.entries(newCustomer).map(([field, value]) => [field, value.trim()]))
    return { values, joined: today }
  }

  const addCustomerFromOrder = async () => {
    if (savingCustomer || savingOrder) return
    const { values, joined } = buildTrimmedCustomer()
    const candidate = { ...values, id: 'pending-customer', joined }
    const validation = validateEntity('customers', candidate, { customers, orders, measurements, payments, staff, inventory })
    if (!validation.valid) {
      setCustomerFeedback({ type: 'error', text: validation.error })
      return
    }

    setSavingCustomer(true)
    setCustomerFeedback(null)
    setOrderFeedback('')
    try {
      const { record, error } = await createCustomer({ ...values, id: `c-${orderOperation.id}`, joined })
      if (!record) {
        setCustomerFeedback({ type: 'error', text: error || 'Customer could not be saved. Check the repository status and try again.' })
        return
      }
      setCreatedCustomer(record)
      setForm((current) => ({ ...current, customerId: record.id, measurementId: '' }))
      setNewCustomer(emptyCustomer)
      setCustomerFeedback({ type: 'success', text: `${record.name} was saved for this order.` })
    } finally {
      setSavingCustomer(false)
    }
  }

  const save = async (event) => {
    event.preventDefault()
    if (savingOrder || savingCustomer) return
    setSavingOrder(true)
    setOrderFeedback('')
    setMeasurementPhotoError('')
    setCustomerFeedback((current) => (current?.type === 'success' ? current : null))

    if (savedOrder) {
      const retry = await attachMeasurementPhotoToOrder({
        orderId: savedOrder.id,
        file: measurementPhoto,
        uploadId: measurementPhotoUploadId,
        uploadPhoto: uploadOrderPhoto,
        updateOrder,
        getOrder,
        deletePhoto: deleteOrderPhoto,
      })
      if (retry.photoAttached) {
        if (savedOrder.measurementPhoto?.path
          && savedOrder.measurementPhoto.path !== retry.order?.measurementPhoto?.path) {
          try {
            await deleteOrderPhoto(savedOrder.measurementPhoto.path)
          } catch (cleanupError) {
            setOrderFeedback('The replacement photo is attached, but the previous private photo could not be removed at '
              + savedOrder.measurementPhoto.path + '. Retry cleanup or remove that object in Supabase Storage. '
              + (cleanupError.message || ''))
            setSavingOrder(false)
            return
          }
        }
        onSuccess?.(retry.order, savedOrderCustomer)
        onClose()
      } else {
        setOrderFeedback(retry.error || 'The order is saved, but its measurement photo could not be linked. Retry safely.')
      }
      setSavingOrder(false)
      return
    }

    const baseData = { customers, measurements, orders, payments, staff, inventory }
    let targetCustomer = editing
      ? customers.find((item) => item.id === form.customerId)
      : activePresetCustomer
    let pendingCustomerValues = null

    if (!editing && !targetCustomer) {
      const { values, joined } = buildTrimmedCustomer()
      const candidate = { ...values, id: 'pending-customer', joined }
      const customerValidation = validateEntity('customers', candidate, baseData)
      if (!customerValidation.valid) {
        setCustomerFeedback({ type: 'error', text: customerValidation.error })
        setSavingOrder(false)
        return
      }
      targetCustomer = candidate
      pendingCustomerValues = { ...values, joined }
    }

    if (!targetCustomer) {
      setOrderFeedback('Select a customer before saving this order.')
      setSavingOrder(false)
      return
    }

    if (!editing && targetCustomer.archived) {
      setOrderFeedback('Cannot create a new order for an archived customer. Restore the customer first.')
      setSavingOrder(false)
      return
    }

    const templateFields = measurementFields[measurementGarment] || []
    const allFields = [...templateFields, ...customMeasurementFields]
    const hasMeasurementInput = !editing && allFields.some((field) => String(measurementValues[field] || '').trim() !== '')
    let newMeasurement
    if (hasMeasurementInput) {
      const version = measurements
        .filter((profile) => profile.customerId === targetCustomer.id && profile.garment === measurementGarment)
        .reduce((max, profile) => Math.max(max, profile.version || 0), 0) + 1
      newMeasurement = {
        id: `m-${orderOperation.id}`,
        customerId: targetCustomer.id,
        customer: targetCustomer.name,
        garment: measurementGarment,
        date: orderOperation.createdAt,
        version,
        unit: measurementUnit,
        values: Object.fromEntries(
          allFields
            .map((field) => [field, String(measurementValues[field] || '').trim()])
            .filter(([, value]) => value !== ''),
        ),
      }
      const validationData = pendingCustomerValues
        ? { ...baseData, customers: [targetCustomer, ...customers] }
        : baseData
      const measurementValidation = validateEntity('measurements', newMeasurement, validationData)
      if (!measurementValidation.valid) {
        setOrderFeedback(measurementValidation.error)
        setSavingOrder(false)
        return
      }
    }

    const orderValues = {
      customerId: targetCustomer.id,
      customer: targetCustomer.name,
      garment: form.garment,
      ...((newMeasurement?.id || form.measurementId) ? { measurementId: newMeasurement?.id || form.measurementId } : {}),
      tailor: form.tailor,
      dueDate: form.dueDate,
      amount: normalizeMoney(form.amount),
      advance: normalizeMoney(form.advance || 0),
      quantity: Number(form.quantity || 1),
      fabricDetails: form.fabricDetails.trim(),
      remarks: form.remarks.trim(),
      items: [
        {
          garment: form.garment,
          quantity: Number(form.quantity || 1),
          fabricDetails: form.fabricDetails.trim(),
          remarks: form.remarks.trim(),
          ...((newMeasurement?.id || form.measurementId) ? { measurementId: newMeasurement?.id || form.measurementId } : {}),
        },
        ...additionalItems.map((item) => ({
          garment: item.garment,
          quantity: Number(item.quantity || 1),
          fabricDetails: String(item.fabricDetails || '').trim(),
          remarks: String(item.remarks || '').trim(),
          ...(item.measurementId ? { measurementId: item.measurementId } : {}),
        })),
      ],
    }

    if (editing) {
      const validation = validateEntity('orders', { ...editing, ...orderValues }, baseData, { existing: editing })
      if (!validation.valid) {
        setOrderFeedback(validation.error)
        setSavingOrder(false)
        return
      }
      const updated = await updateOrder(editing.id, orderValues)
      if (!updated) {
        setOrderFeedback('Order could not be updated. Review any repository error banner and retry.')
        setSavingOrder(false)
        return
      }
      if (measurementPhoto) {
        const photoResult = await attachMeasurementPhotoToOrder({
          orderId: editing.id,
          file: measurementPhoto,
          uploadId: measurementPhotoUploadId,
          uploadPhoto: uploadOrderPhoto,
          updateOrder,
          getOrder,
          deletePhoto: deleteOrderPhoto,
        })
        if (!photoResult.photoAttached) {
          setSavedOrder(updated)
          setSavedOrderCustomer(targetCustomer)
          setOrderFeedback('Order details are saved, but the new measurement photo was not attached. Retry the photo upload; the existing photo remains linked until replacement succeeds. ' + photoResult.error)
          setSavingOrder(false)
          return
        }
        if (editing.measurementPhoto?.path && editing.measurementPhoto.path !== photoResult.order?.measurementPhoto?.path) {
          try {
            await deleteOrderPhoto(editing.measurementPhoto.path)
          } catch (cleanupError) {
            setSavedOrder({ ...photoResult.order, measurementPhoto: editing.measurementPhoto })
            setSavedOrderCustomer(targetCustomer)
            setOrderFeedback('The replacement photo is attached, but the previous private photo could not be removed at '
              + editing.measurementPhoto.path + '. Retry cleanup or remove that object in Supabase Storage. '
              + (cleanupError.message || ''))
            setSavingOrder(false)
            return
          }
        }
        onSuccess?.(photoResult.order, targetCustomer)
        onClose()
        setSavingOrder(false)
        return
      }
      onSuccess?.(updated, targetCustomer)
      onClose()
      setSavingOrder(false)
      return
    }

    const id = orderOperation.id
    const order = createOrderRecord(orderValues, id, orderOperation.createdAt)
    const validationData = {
      ...baseData,
      customers: pendingCustomerValues ? [targetCustomer, ...customers] : customers,
      measurements: newMeasurement ? [newMeasurement, ...measurements] : measurements,
    }
    const orderValidation = validateEntity('orders', order, validationData)
    if (!orderValidation.valid) {
      setOrderFeedback(orderValidation.error)
      setSavingOrder(false)
      return
    }

    if (orderValues.advance > 0) {
      const paymentValidation = validateEntity('payments', {
        id: 'pending-advance',
        orderId: id,
        customer: targetCustomer.name,
        date: today,
        amount: orderValues.advance,
        method: advanceMethod,
        type: 'Advance',
      }, { ...validationData, orders: [order, ...orders] })
      if (!paymentValidation.valid) {
        setOrderFeedback(paymentValidation.error)
        setSavingOrder(false)
        return
      }
    }

    if (pendingCustomerValues) {
      const { record, error } = await createCustomer({ ...pendingCustomerValues, id: `c-${orderOperation.id}` })
      if (!record) {
        setCustomerFeedback({ type: 'error', text: error || 'Customer could not be saved. Check the repository status and try again.' })
        setSavingOrder(false)
        return
      }
      setCreatedCustomer(record)
      setForm((current) => ({ ...current, customerId: record.id }))
      targetCustomer = record
      order.customerId = record.id
      order.customer = record.name
      if (newMeasurement) {
        newMeasurement = {
          ...newMeasurement,
          customerId: record.id,
          customer: record.name,
        }
      }
    }

    const initialPayment = orderValues.advance > 0
      ? {
        id: `p-${id}`,
        orderId: id,
        customer: targetCustomer.name,
        date: orderOperation.createdAt,
        amount: orderValues.advance,
        method: advanceMethod,
        type: 'Advance',
      }
      : undefined

    const result = await createOrderWithMeasurementPhoto({
      order,
      initialPayment,
      measurement: newMeasurement,
      photoFile: measurementPhoto,
      photoUploadId: measurementPhotoUploadId,
      createOrder,
      updateOrder,
      getOrder,
      uploadPhoto: uploadOrderPhoto,
      deletePhoto: deleteOrderPhoto,
    })
    if (!result.order) {
      setOrderFeedback(result.error || 'Order could not be saved. Review any repository error notice and retry.')
      setSavingOrder(false)
      return
    }
    if (result.photoSkipped || result.photoAttached) {
      onSuccess?.(result.order, targetCustomer)
      onClose()
      setSavingOrder(false)
      return
    }

    setSavedOrder(result.order)
    setSavedOrderCustomer(targetCustomer)
    setOrderFeedback(
      `Order ${result.order.id} was saved, but its measurement photo was not saved. ${result.error} Retry the photo upload or close this form; the order will not be created again.`,
    )
    setSavingOrder(false)
  }

  return (
    <Modal
      title={savedOrder ? 'Order saved' : editing ? 'Edit order' : 'Create an order'}
      description={savedOrder
        ? 'Your order is saved. Retry the measurement photo upload or close this form.'
        : editing
          ? 'Make a note of the details and we’ll take it from here.'
          : presetCustomer
            ? `Creating a new order for ${presetCustomer.name}.`
            : 'Add the new customer details and order information together.'
      }
      onClose={closeModal}
      wide
    >
      <form className="form-stack" onSubmit={save}>
        {savedOrder ? (
          <section className="order-inline-measurements order-photo-retry" role="status">
            <div className="order-inline-measurements-heading">
              <span className="measurement-record-icon"><Camera size={17} /></span>
              <div>
                <strong>Order {savedOrder.id} is saved</strong>
                <small>The order and its payment details are already saved. Retry will only upload and attach this photo.</small>
              </div>
            </div>
            {measurementPhotoPreview && (
              <div className="measurement-photo-selected">
                <img src={measurementPhotoPreview} alt="Selected handwritten measurement sheet" className="measurement-photo-local-preview" />
                <div className="measurement-photo-file-details">
                  <span>{measurementPhoto?.name}</span>
                  <small>{((measurementPhoto?.size || 0) / 1024 / 1024).toFixed(2)} MB</small>
                </div>
              </div>
            )}
          </section>
        ) : (
          <div className="form-grid">
          {editing ? (
            <FormField label="Customer">
              <Select
                required
                disabled={Boolean(payments.some((payment) => payment.orderId === editing.id))}
                value={form.customerId}
                onChange={(event) => {
                  const customerId = event.target.value
                  setForm({ ...form, customerId, measurementId: '' })
                  setMeasurementValues({})
                }}
              >
                <option value="">Select a customer</option>
                {customers
                  .filter((customer) => !customer.archived || editing.customerId === customer.id)
                  .map((customer) => (
                    <option key={customer.id} value={customer.id}>{customer.name}</option>
                  ))}
              </Select>
              {payments.some((payment) => payment.orderId === editing.id) && (
                <small className="field-note">Customer is locked after payments are recorded.</small>
              )}
            </FormField>
          ) : isNewCustomerMode ? (
            <div className="inline-customer-create">
              <div className="inline-customer-heading">
                <strong>New customer</strong>
                <small>Required: name and phone number. Saving creates the customer and their order.</small>
              </div>
              <div className="form-grid">
                <FormField label="Customer name">
                  <input
                    required
                    autoFocus
                    value={newCustomer.name}
                    onChange={(event) => setNewCustomer({ ...newCustomer, name: event.target.value })}
                    placeholder="Full name"
                  />
                </FormField>
                <FormField label="Phone number">
                  <input
                    required
                    type="tel"
                    value={newCustomer.phone}
                    onChange={(event) => setNewCustomer({ ...newCustomer, phone: event.target.value })}
                    placeholder="Phone number"
                  />
                </FormField>
                <FormField label="Email address">
                  <input
                    type="email"
                    value={newCustomer.email}
                    onChange={(event) => setNewCustomer({ ...newCustomer, email: event.target.value })}
                    placeholder="Optional"
                  />
                </FormField>
                <FormField label="City">
                  <input
                    value={newCustomer.city}
                    onChange={(event) => setNewCustomer({ ...newCustomer, city: event.target.value })}
                    placeholder="Optional"
                  />
                </FormField>
                <FormField label="Address">
                  <input
                    value={newCustomer.address}
                    onChange={(event) => setNewCustomer({ ...newCustomer, address: event.target.value })}
                    placeholder="Optional"
                  />
                </FormField>
              </div>
              {duplicatePhoneCustomer && (
                <p className="field-note" role="status">
                  Note: phone number matches existing customer {duplicatePhoneCustomer.name} ({duplicatePhoneCustomer.phone}).
                </p>
              )}
              {customerFeedback && (
                <p
                  className={`customer-feedback customer-feedback-${customerFeedback.type}`}
                  role={customerFeedback.type === 'error' ? 'alert' : 'status'}
                >
                  {customerFeedback.text}
                </p>
              )}
              <div>
                <Button type="button" variant="secondary" disabled={savingCustomer || savingOrder} onClick={addCustomerFromOrder}>
                  {savingCustomer ? 'Saving customer…' : 'Save customer first'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="selected-customer-banner">
              <span className="selected-customer-icon"><UserCheck size={17} /></span>
              <div>
                <strong>{activePresetCustomer.name}</strong>
                <small>
                  {[activePresetCustomer.phone, activePresetCustomer.city].filter(Boolean).join(' · ')}
                </small>
              </div>
            </div>
          )}

          {customerFeedback?.type === 'success' && !isNewCustomerMode && (
            <p className="customer-feedback customer-feedback-success selected-customer-feedback" role="status">
              {customerFeedback.text}
            </p>
          )}

          <FormField label="Garment type">
            <Select
              value={form.garment}
              onChange={(event) => {
                setForm({ ...form, garment: event.target.value, measurementId: '' })
                setMeasurementValues({})
              }}
            >
              {garments.map((garment) => <option key={garment}>{garment}</option>)}
            </Select>
          </FormField>

          <FormField label="Quantity">
            <input
              type="number"
              min="1"
              step="1"
              required
              value={form.quantity}
              onChange={(event) => setForm({ ...form, quantity: event.target.value })}
            />
          </FormField>

          <FormField label="Fabric details">
            <input
              value={form.fabricDetails}
              onChange={(event) => setForm({ ...form, fabricDetails: event.target.value })}
              placeholder="Fabric, colour, or material"
            />
          </FormField>

          <FormField label="Special instructions or remarks" className="field-full">
            <textarea
              rows="2"
              value={form.remarks}
              onChange={(event) => setForm({ ...form, remarks: event.target.value })}
              placeholder="Optional notes for the workroom"
            />
          </FormField>

          <section className="order-inline-measurements field-full">
            <div className="order-inline-measurements-heading">
              <span className="measurement-record-icon"><Plus size={17} /></span>
              <div>
                <strong>Additional garments</strong>
                <small>Add other garments to this order. The order total and payment ledger remain shared.</small>
              </div>
            </div>
            {additionalItems.map((item, index) => {
              const profiles = measurements
                .filter((profile) => profile.customerId === selectedCustomerId
                  && getMeasurementGarmentsForOrder(item.garment || '').includes(profile.garment))
                .sort((left, right) => Number(right.version) - Number(left.version))
              return (
                <div className="form-grid" key={item.id || index}>
                  <FormField label={'Garment ' + (index + 2)}>
                    <Select
                      value={item.garment || garments[0]}
                      onChange={(event) => setAdditionalItems((current) => current.map((entry, itemIndex) => (
                        itemIndex === index ? { ...entry, garment: event.target.value, measurementId: '' } : entry
                      )))}
                    >
                      {garments.map((garment) => <option key={garment}>{garment}</option>)}
                    </Select>
                  </FormField>
                  <FormField label="Quantity">
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={item.quantity || 1}
                      onChange={(event) => setAdditionalItems((current) => current.map((entry, itemIndex) => (
                        itemIndex === index ? { ...entry, quantity: event.target.value } : entry
                      )))}
                    />
                  </FormField>
                  <FormField label="Fabric details">
                    <input
                      value={item.fabricDetails || ''}
                      onChange={(event) => setAdditionalItems((current) => current.map((entry, itemIndex) => (
                        itemIndex === index ? { ...entry, fabricDetails: event.target.value } : entry
                      )))}
                    />
                  </FormField>
                  <FormField label="Measurement profile">
                    <Select
                      value={item.measurementId || ''}
                      onChange={(event) => setAdditionalItems((current) => current.map((entry, itemIndex) => (
                        itemIndex === index ? { ...entry, measurementId: event.target.value } : entry
                      )))}
                    >
                      <option value="">No profile linked</option>
                      {profiles.map((profile) => (
                        <option key={profile.id} value={profile.id}>
                          Version {profile.version} · {profile.garment} · {profile.unit || 'in'}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                  <FormField label="Remarks" className="field-full">
                    <textarea
                      rows="2"
                      value={item.remarks || ''}
                      onChange={(event) => setAdditionalItems((current) => current.map((entry, itemIndex) => (
                        itemIndex === index ? { ...entry, remarks: event.target.value } : entry
                      )))}
                    />
                  </FormField>
                  <div className="field-full">
                    <Button
                      type="button"
                      variant="secondary"
                      icon={Trash2}
                      onClick={() => setAdditionalItems((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                    >
                      Remove garment
                    </Button>
                  </div>
                </div>
              )
            })}
            <Button
              type="button"
              variant="secondary"
              icon={Plus}
              onClick={() => setAdditionalItems((current) => [...current, {
                garment: garments[0],
                quantity: 1,
                fabricDetails: '',
                remarks: '',
                measurementId: '',
              }])}
            >
              Add another garment
            </Button>
          </section>

          {(editing || activePresetCustomer) && (
            <FormField label="Previous measurement profile">
              <Select value={form.measurementId || ''} onChange={(event) => setForm({ ...form, measurementId: event.target.value })}>
                <option value="">No profile linked</option>
                {availableMeasurements.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    Version {profile.version} · {profile.garment} · {profile.unit || 'in'}
                  </option>
                ))}
              </Select>
              {availableMeasurements.length === 0 && selectedCustomerId && (
                <small className="field-note">No saved profile for this customer and garment yet.</small>
              )}
            </FormField>
          )}


          {!savedOrder && (
            <section className="order-inline-measurements order-measurement-photo-section">
              <div className="order-inline-measurements-heading">
                <span className="measurement-record-icon"><Camera size={17} /></span>
                <div>
                  <strong>Handwritten measurement sheet</strong>
                  <small>Take a photo of the handwritten measurements or choose an existing image. Optional, one photo per order.</small>
                </div>
              </div>
              {editing?.measurementPhoto?.path && !measurementPhoto && (
                <div className="order-photo-current">
                  <p className="field-note">Current photo</p>
                  <MeasurementPhotoPreview photo={editing.measurementPhoto} />
                </div>
              )}
              <input
                id="order-measurement-camera"
                className="measurement-photo-input"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                onChange={handleMeasurementPhotoChange}
              />
              <input
                id="order-measurement-file"
                className="measurement-photo-input"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleMeasurementPhotoChange}
              />
              <div className="measurement-photo-actions">
                <label className="button button-secondary" htmlFor="order-measurement-camera"><Camera size={15} /> Take photo</label>
                <label className="button button-secondary" htmlFor="order-measurement-file"><ImagePlus size={15} /> Upload from device</label>
              </div>
              {measurementPhoto && (
                <div className="measurement-photo-selected">
                  {measurementPhotoPreview && <img src={measurementPhotoPreview} alt="Selected handwritten measurement sheet" className="measurement-photo-local-preview" />}
                  <div className="measurement-photo-file-details">
                    <span>{measurementPhoto.name}</span>
                    <small>{(measurementPhoto.size / 1024 / 1024).toFixed(2)} MB</small>
                  </div>
                  <button type="button" className="icon-button" aria-label="Remove selected measurement photo" disabled={Boolean(savedOrder && !savedOrder.measurementPhoto?.path)} onClick={() => setMeasurementPhoto(null)}><X size={15} /></button>
                </div>
              )}
              {measurementPhotoError && <p className="customer-feedback customer-feedback-error" role="alert">{measurementPhotoError}</p>}
            </section>
          )}

          {!editing && (
            <section className="order-inline-measurements">
              <div className="order-inline-measurements-heading">
                <span className="measurement-record-icon"><Ruler size={17} /></span>
                <div>
                  <strong>Measurements · {measurementGarment}</strong>
                  <small>Optional. Enter any garment measurements to save a new linked profile with this order.</small>
                </div>
              </div>
              <FormField label="Measurement unit">
                <Select value={measurementUnit} onChange={(event) => setMeasurementUnit(event.target.value)}>
                  <option value="in">Inches (in)</option>
                  <option value="cm">Centimetres (cm)</option>
                </Select>
              </FormField>
              <div className="measurement-fields">
                {currentMeasurementFields.map((field) => (
                  <FormField key={field} label={field}>
                    <div className="unit-input">
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={measurementValues[field] || ''}
                        onChange={(event) => setMeasurementValues((current) => ({ ...current, [field]: event.target.value }))}
                        placeholder="0.0"
                      />
                      <span>{measurementUnit}</span>
                    </div>
                  </FormField>
                ))}
              </div>
              <div className="custom-measurements">
                <div className="custom-measurements-heading"><div><strong>Custom measurements</strong><small>Optional shop-specific fitting detail.</small></div></div>
                <div className="custom-field-add">
                  <input
                    aria-label="Custom measurement name"
                    value={customFieldName}
                    onChange={(event) => setCustomFieldName(event.target.value)}
                    placeholder="e.g. Shoulder to waist"
                  />
                  <Button type="button" variant="secondary" onClick={addCustomMeasurementField}><Plus size={14} />Add field</Button>
                </div>
                {customMeasurementFields.map((field) => (
                  <div className="custom-field-row" key={field}>
                    <FormField label={field}>
                      <div className="unit-input">
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={measurementValues[field] || ''}
                          onChange={(event) => setMeasurementValues((current) => ({ ...current, [field]: event.target.value }))}
                          placeholder="0.0"
                        />
                        <span>{measurementUnit}</span>
                      </div>
                    </FormField>
                    <button type="button" className="icon-button" aria-label={`Remove ${field}`} onClick={() => removeCustomMeasurementField(field)}><Trash2 size={15} /></button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <FormField label="Assign tailor">
            <Select value={form.tailor} onChange={(event) => setForm({ ...form, tailor: event.target.value })}>
              <option value="">Unassigned</option>
              {staff
                .filter((member) => member.active || member.name === editing?.tailor)
                .map((member) => (
                  <option key={member.id} value={member.name}>
                    {member.active ? member.name : `${member.name} (Away)`}
                  </option>
                ))}
            </Select>
          </FormField>
          <FormField label="Delivery date">
            <input
              type="date"
              required
              min={!editing ? today : undefined}
              value={form.dueDate}
              onChange={(event) => setForm({ ...form, dueDate: event.target.value })}
            />
          </FormField>
          <FormField label={`Order total (${settings.currency})`}>
            <input
              type="number"
              required
              min="0.01"
              step="0.01"
              value={form.amount}
              onChange={(event) => setForm({ ...form, amount: event.target.value })}
              placeholder="0"
            />
          </FormField>
          <FormField label={editing ? `Advance recorded (${settings.currency})` : `Advance payment (${settings.currency})`}>
            <input
              type="number"
              min="0"
              step="0.01"
              max={form.amount || undefined}
              disabled={Boolean(editing)}
              value={form.advance}
              onChange={(event) => setForm({ ...form, advance: event.target.value })}
              placeholder="0"
            />
            {editing && <small className="field-note">Record additional payments in Payments to preserve the ledger.</small>}
          </FormField>
          {!editing && (
            <FormField label="Advance payment method">
              <Select
                value={advanceMethod}
                disabled={!(Number(form.advance || 0) > 0)}
                onChange={(event) => setAdvanceMethod(event.target.value)}
              >
                {paymentMethods.map((method) => <option key={method}>{method}</option>)}
              </Select>
            </FormField>
          )}
          </div>
        )}

        {orderFeedback && (
          <p className="customer-feedback customer-feedback-error" role="alert">
            {orderFeedback}
          </p>
        )}

        {savingOrder && measurementPhoto && (
          <div className="measurement-upload-progress" role="status" aria-live="polite">
            <span>Uploading the measurement photo securely…</span>
            <progress aria-label="Measurement photo upload in progress" />
          </div>
        )}

        <div className="modal-actions">
          <Button type="button" variant="secondary" disabled={savingOrder || savingCustomer} onClick={closeModal}>
            {savedOrder ? 'Close' : 'Cancel'}
          </Button>
          <Button type="submit" disabled={savingOrder || savingCustomer || (savedOrder && !measurementPhoto)}>
            {savingOrder ? (measurementPhoto ? 'Saving order and photo…' : 'Saving order…') : savedOrder ? 'Retry photo upload' : editing ? 'Save changes' : 'Create order'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
