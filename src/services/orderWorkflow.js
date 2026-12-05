Warning: fs was declared with const; use let for reassignable variables.
import { getLocalDateKey } from './formatters.js'

export const orderStatuses = ['New', 'Confirmed', 'Assigned', 'Stitching', 'Quality Check', 'Ready', 'Completed', 'Cancelled']
export const terminalOrderStatuses = ['Completed', 'Cancelled']
export const activeOrderStatuses = orderStatuses.filter((status) => !terminalOrderStatuses.includes(status))

export function requiresTailorForOrder(order) {
  return ['Assigned', 'Stitching', 'Quality Check', 'Ready', 'Completed'].includes(order?.status)
}

export function canTransitionOrder(order, nextStatus) {
  if (!order || !orderStatuses.includes(order.status) || !orderStatuses.includes(nextStatus) || order.status === nextStatus) return false
  if (terminalOrderStatuses.includes(order.status)) return false
  if (nextStatus === 'Cancelled') return true
  return !requiresTailorForOrder({ status: nextStatus }) || Boolean(order.tailor?.trim())
}

export function createOrderRecord(values, id, createdAt = getLocalDateKey()) {
  return { ...values, id, status: 'New', createdAt }
}

function errorMessage(error, fallback) {
  return typeof error?.message === 'string' && error.message.trim() ? error.message : fallback
}

export async function attachMeasurementPhotoToOrder({
  orderId,
  file,
  uploadId,
  uploadPhoto,
  updateOrder,
  getOrder,
  deletePhoto,
}) {
  let photo
  try {
    photo = await uploadPhoto({ orderId, file, uploadId })
  } catch (error) {
    return {
      order: null,
      photoAttached: false,
      error: errorMessage(error, 'Measurement photo could not be uploaded. Retry the photo upload.'),
    }
  }

  let updatedOrder
  let updateError
  try {
    updatedOrder = await updateOrder(orderId, { measurementPhoto: photo })
  } catch (error) {
    updateError = error
  }
  if (updatedOrder) return { order: updatedOrder, photoAttached: true, error: '' }

  let currentOrder
  try {
    currentOrder = await getOrder(orderId)
  } catch (error) {
    return {
      order: null,
      photo,
      photoAttached: false,
      uncertain: true,
      error: `The order is saved, but TailorPro could not confirm whether its photo was linked. Retry safely; the same private object will be reused at ${photo.path}. ${errorMessage(updateError || error, 'The link status could not be checked.')}`,
    }
  }
  if (currentOrder?.measurementPhoto?.path === photo.path) {
    return { order: currentOrder, photoAttached: true, error: '' }
  }

  let cleanupError
  try {
    await deletePhoto(photo.path)
  } catch (error) {
    cleanupError = error
  }
  const updateMessage = errorMessage(updateError, 'TailorPro could not save the photo metadata.')
  const cleanupMessage = cleanupError
    ? ` The uploaded file could not be removed yet; its private object remains at ${photo.path}. Retry to reuse it or remove it after confirming the link status. ${errorMessage(cleanupError, '')}`
    : ''
  return {
    order: currentOrder || null,
    photo,
    photoAttached: false,
    error: `The order is saved, but its measurement photo was not linked. ${updateMessage}${cleanupMessage}`,
  }
}

export async function createOrderWithMeasurementPhoto({
  order,
  initialPayment,
  measurement,
  photoFile,
  photoUploadId,
  createOrder,
  updateOrder,
  getOrder,
  uploadPhoto,
  deletePhoto,
}) {
  let createdOrder
  try {
    createdOrder = await createOrder(order, initialPayment, measurement)
  } catch (error) {
    return {
      order: null,
      photoAttached: false,
      error: errorMessage(error, 'Order could not be saved. Review the repository error and retry.'),
    }
  }
  if (!createdOrder) {
    return { order: null, photoAttached: false, error: 'Order could not be saved. Review the repository error and retry.' }
  }
  if (!photoFile) return { order: createdOrder, photoAttached: false, photoSkipped: true, error: '' }

  const photoResult = await attachMeasurementPhotoToOrder({
    orderId: createdOrder.id,
    file: photoFile,
    uploadId: photoUploadId,
    uploadPhoto,
    updateOrder,
    getOrder,
    deletePhoto,
  })
  return { ...photoResult, order: photoResult.order || createdOrder, orderCreated: true }
}

export function transitionOrder(order, nextStatus) {
  if (!canTransitionOrder(order, nextStatus)) {
    if (order && orderStatuses.includes(nextStatus)
      && requiresTailorForOrder({ status: nextStatus })
      && !order.tailor?.trim()) {
      return { valid: false, error: `This status requires a tailor assignment before the order can move to "${nextStatus}".` }
    }
    return { valid: false, error: `That status change is not allowed from "${order?.status || 'unknown'}".` }
  }
  return { valid: true, order: { ...order, status: nextStatus } }
}

export function isTerminalOrder(order) {
  return terminalOrderStatuses.includes(order.status)
}

export function isCancelledOrder(order) {
  return order?.status === 'Cancelled'
}

export function isActiveOrder(order) {
  return Boolean(order && activeOrderStatuses.includes(order.status))
}

export function getAllowedOrderStatuses(order) {
  return orderStatuses.filter((status) => status === order.status || canTransitionOrder(order, status))
}
