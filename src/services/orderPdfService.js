import { jsPDF } from 'jspdf'
import { getOrderBalance, getPaidForOrder } from './orderAccounting.js'
import { getCurrencyLocale } from './formatters.js'

const PAGE = { width: 210, height: 297, margin: 14, footer: 14 }
const COLORS = {
  ink: [32, 47, 46],
  muted: [102, 118, 114],
  green: [28, 74, 65],
  pale: [237, 244, 241],
  line: [215, 225, 221],
  white: [255, 255, 255],
}

function money(value, currency = 'INR') {
  const amount = Number(value)
  const code = ['INR', 'USD', 'GBP', 'EUR'].includes(currency) ? currency : 'INR'
  return code + ' ' + new Intl.NumberFormat(getCurrencyLocale(code), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0)
}

function dateText(value) {
  if (!value) return 'Not provided'
  const parsed = new Date(String(value).length === 10 ? value + 'T12:00:00' : value)
  return Number.isNaN(parsed.getTime())
    ? String(value)
    : new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(parsed)
}

function safeFilename(orderId) {
  const safeId = String(orderId || 'order').replace(/[^A-Za-z0-9_-]/g, '_')
  return 'TailorPro_Order_' + safeId + '.pdf'
}

function itemsFor(order) {
  if (Array.isArray(order.items) && order.items.length) return order.items
  return [{
    garment: order.garment || 'Garment',
    quantity: order.quantity ?? 1,
    fabricDetails: order.fabricDetails || '',
    remarks: order.remarks || '',
    ...(order.measurementId ? { measurementId: order.measurementId } : {}),
  }]
}

function blobToJpegDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob)
    const image = new Image()
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = image.naturalWidth
        canvas.height = image.naturalHeight
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Image conversion is unavailable in this browser.')
        context.fillStyle = '#ffffff'
        context.fillRect(0, 0, canvas.width, canvas.height)
        context.drawImage(image, 0, 0)
        URL.revokeObjectURL(objectUrl)
        resolve(canvas.toDataURL('image/jpeg', 0.9))
      } catch (error) {
        URL.revokeObjectURL(objectUrl)
        reject(error)
      }
    }
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error('The attached measurement photo could not be prepared for the PDF.'))
    }
    image.src = objectUrl
  })
}

export async function downloadOrderPdf({
  order,
  customer,
  settings,
  payments = [],
  measurements = [],
  generatedAt = new Date(),
  loadPhoto = (path) => import('./orderMeasurementPhotos.js')
    .then(({ getOrderMeasurementPhotoBlob }) => getOrderMeasurementPhotoBlob(path)),
  savePdf = (document, filename) => document.save(filename),
}) {
  if (!order?.id) throw new Error('Select a valid order before downloading its PDF.')
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const width = PAGE.width
  const bottom = PAGE.height - PAGE.footer
  const items = itemsFor(order)
  const orderPayments = payments.filter((payment) => payment.orderId === order.id)
  const paid = getPaidForOrder(orderPayments, order.id)
  const remaining = getOrderBalance(order, orderPayments)
  const measurementById = new Map(measurements.map((measurement) => [measurement.id, measurement]))
  let y = PAGE.margin

  function pageBreak(required = 12) {
    if (y + required <= bottom) return
    pdf.addPage()
    y = PAGE.margin
  }

  function section(title) {
    pageBreak(15)
    pdf.setFillColor(...COLORS.pale)
    pdf.roundedRect(PAGE.margin, y, width - PAGE.margin * 2, 8, 1.5, 1.5, 'F')
    pdf.setTextColor(...COLORS.green)
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(9)
    pdf.text(title.toUpperCase(), PAGE.margin + 3, y + 5.3)
    y += 12
  }

  function field(label, value, options = {}) {
    const x = options.x ?? PAGE.margin
    const maxWidth = options.width ?? width - PAGE.margin * 2
    const text = value === undefined || value === null || value === '' ? 'Not provided' : String(value)
    const lineHeight = 4.4
    const lines = pdf.splitTextToSize(text, maxWidth)
    pageBreak(9)
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(8)
    pdf.setTextColor(...COLORS.muted)
    pdf.text(label, x, y)
    y += 4
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(9)
    pdf.setTextColor(...COLORS.ink)
    let offset = 0
    while (offset < lines.length) {
      const availableLines = Math.floor((bottom - y - 2) / lineHeight)
      if (availableLines < 1) {
        pdf.addPage()
        y = PAGE.margin
        continue
      }
      const chunk = lines.slice(offset, offset + availableLines)
      pdf.text(chunk, x, y)
      y += chunk.length * lineHeight
      offset += chunk.length
      if (offset < lines.length) {
        pdf.addPage()
        y = PAGE.margin
      }
    }
    y += 3
  }

  function fieldPair(left, right) {
    const columns = [
      { field: left, x: PAGE.margin, width: 82 },
      { field: right, x: 108, width: 85 },
    ].map(({ field: [label, value], x, width: columnWidth }) => ({
      label,
      value: value === undefined || value === null || value === '' ? 'Not provided' : String(value),
      x,
      width: columnWidth,
    }))
    const lineHeight = 4.4
    const contentLines = columns.map((column) => pdf.splitTextToSize(column.value, column.width))
    const rowHeight = Math.max(...contentLines.map((lines) => lines.length)) * lineHeight + 7
    pageBreak(rowHeight)

    columns.forEach((column, index) => {
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(8)
      pdf.setTextColor(...COLORS.muted)
      pdf.text(column.label, column.x, y)
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(9)
      pdf.setTextColor(...COLORS.ink)
      pdf.text(contentLines[index], column.x, y + 4)
    })
    y += rowHeight
  }

  function tableHeader(columns) {
    pageBreak(12)
    pdf.setFillColor(...COLORS.green)
    pdf.rect(PAGE.margin, y, width - PAGE.margin * 2, 8, 'F')
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(7.5)
    pdf.setTextColor(...COLORS.white)
    for (const column of columns) {
      pdf.text(column.label, column.x, y + 5.4)
    }
    y += 10
  }

  function drawFooter() {
    const pages = pdf.getNumberOfPages()
    for (let page = 1; page <= pages; page += 1) {
      pdf.setPage(page)
      pdf.setDrawColor(...COLORS.line)
      pdf.line(PAGE.margin, PAGE.height - 10, width - PAGE.margin, PAGE.height - 10)
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(7.5)
      pdf.setTextColor(...COLORS.muted)
      pdf.text('Generated by TailorPro · ' + dateText(generatedAt.toISOString()), PAGE.margin, PAGE.height - 5)
      pdf.text('Page ' + page + ' of ' + pages, width - PAGE.margin, PAGE.height - 5, { align: 'right' })
    }
  }

  pdf.setFillColor(...COLORS.green)
  pdf.rect(0, 0, width, 43, 'F')
  pdf.setTextColor(...COLORS.white)
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(17)
  pdf.text('TailorPro', PAGE.margin, 17)
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(8)
  pdf.text(settings?.businessName || 'ATELIER MANAGEMENT SYSTEM', PAGE.margin, 23)
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(12)
  pdf.text('Order Summary', PAGE.margin, 34)
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(8)
  pdf.text('Order ' + order.id, width - PAGE.margin, 18, { align: 'right' })
  pdf.text(dateText(generatedAt.toISOString()), width - PAGE.margin, 24, { align: 'right' })
  y = 51

  section('Order details')
  fieldPair(['Order number', order.id], ['Created', dateText(order.createdAt)])
  fieldPair(['Current status', order.status], ['Delivery date', dateText(order.dueDate)])

  section('Customer details')
  fieldPair(['Customer name', customer?.name || order.customer], ['Phone number', customer?.phone])
  field('Email', customer?.email)
  field('Address', [customer?.address, customer?.city].filter(Boolean).join(', '), { width: width - PAGE.margin * 2 })

  section('Garments and fabric')
  const itemColumns = [
    { label: 'GARMENT', x: PAGE.margin + 3 },
    { label: 'QTY', x: 90 },
    { label: 'FABRIC DETAILS', x: 110 },
    { label: 'TAILOR', x: 164 },
  ]
  tableHeader(itemColumns)
  for (const item of items) {
    const values = [
      String(item.garment || order.garment || 'Garment'),
      String(item.quantity ?? 1),
      String(item.fabricDetails || order.fabricDetails || 'Not provided'),
      String(order.tailor || 'Unassigned'),
    ]
    const positions = [itemColumns[0].x, itemColumns[1].x, itemColumns[2].x, itemColumns[3].x]
    const widths = [60, 15, 48, 28]
    const lines = values.map((value, index) => pdf.splitTextToSize(value, widths[index]))
    const rowHeight = Math.max(8, ...lines.map((part) => part.length * 3.7 + 3))
    if (y + rowHeight + 2 > bottom) {
      pdf.addPage()
      y = PAGE.margin
      tableHeader(itemColumns)
    }
    pdf.setDrawColor(...COLORS.line)
    pdf.line(PAGE.margin, y + rowHeight - 1, width - PAGE.margin, y + rowHeight - 1)
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(8)
    pdf.setTextColor(...COLORS.ink)
    lines.forEach((part, index) => pdf.text(part, positions[index], y + 3.5))
    y += rowHeight
    if (item.unitPrice != null) {
      field('Garment price', money(item.unitPrice, settings?.currency) + ' × ' + String(item.quantity ?? 1)
        + ' = ' + money(Number(item.unitPrice) * Number(item.quantity ?? 1), settings?.currency))
    }
    if (item.remarks) field('Garment notes', item.remarks)
  }
  if (order.remarks) field('Special instructions', order.remarks)

  section('Measurements')
  const hasItemMeasurements = items.some((item) => Object.keys(item.measurementValues || {}).length > 0)
  const printedProfiles = new Set()
  if (hasItemMeasurements) {
    for (const item of items) {
      const entries = Object.entries(item.measurementValues || {})
      if (!entries.length) continue
      field(item.garment + ' · ' + (item.measurementUnit || 'in'), entries.map(([name, value]) => `${name}: ${value} ${item.measurementUnit || 'in'}`).join(' · '))
    }
  }
  for (const item of items) {
    const profileId = item.measurementId || (!item.measurementValues && order.measurementId)
    if (!profileId || printedProfiles.has(profileId) || (hasItemMeasurements && item.measurementValues && Object.keys(item.measurementValues).length)) continue
    const profile = measurementById.get(profileId)
    if (!profile) continue
    printedProfiles.add(profileId)
    field('Profile', profile.garment + ' · Version ' + profile.version + ' · ' + (profile.unit || 'in'))
    const entries = Object.entries(profile.values || {})
    for (let index = 0; index < entries.length; index += 2) {
      const left = entries[index]
      const right = entries[index + 1]
      pageBreak(10)
      const valueText = (entry) => entry ? entry[0] + ': ' + entry[1] + ' ' + (profile.unit || 'in') : ''
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(8)
      pdf.setTextColor(...COLORS.ink)
      pdf.text(valueText(left), PAGE.margin + 1, y)
      if (right) pdf.text(valueText(right), 108, y)
      y += 5
    }
  }
  if (!hasItemMeasurements && printedProfiles.size === 0) {
    field('Profiles', 'No saved measurement profile is linked to this order.')
  }

  if (order.measurementPhoto?.path) {
    section('Attached measurement paper')
    const photo = await loadPhoto(order.measurementPhoto.path)
    const dataUrl = await blobToJpegDataUrl(photo)
    const dimensions = pdf.getImageProperties(dataUrl)
    const maxWidth = width - PAGE.margin * 2
    pageBreak(50)
    const maxHeight = Math.min(115, bottom - y - 3)
    const scale = Math.min(maxWidth / dimensions.width, maxHeight / dimensions.height)
    const imageWidth = dimensions.width * scale
    const imageHeight = dimensions.height * scale
    pdf.addImage(dataUrl, 'JPEG', PAGE.margin, y, imageWidth, imageHeight)
    y += imageHeight + 4
  }

  section('Payment details')
  const currency = settings?.currency || 'INR'
  fieldPair(['Total order amount', money(order.amount, currency)], ['Advance payment', money(order.advance || 0, currency)])
  fieldPair(['Total amount paid', money(paid, currency)], ['Remaining balance', money(remaining, currency)])
  const paymentStatus = order.status === 'Cancelled'
    ? 'Cancelled'
    : remaining <= 0 ? 'Paid in full' : paid > 0 ? 'Partially paid' : 'Unpaid'
  field('Payment status', paymentStatus)
  if (orderPayments.length) {
    const paymentColumns = [
      { label: 'DATE', x: PAGE.margin + 3 },
      { label: 'TYPE / METHOD', x: 63 },
      { label: 'AMOUNT', x: width - PAGE.margin - 3 },
    ]
    tableHeader(paymentColumns)
    for (const payment of orderPayments) {
      if (y + 8 > bottom) {
        pdf.addPage()
        y = PAGE.margin
        tableHeader(paymentColumns)
      }
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(8)
      pdf.setTextColor(...COLORS.ink)
      pdf.text(dateText(payment.date), PAGE.margin + 3, y)
      pdf.text(payment.type + ' · ' + payment.method, 63, y)
      pdf.text(money(payment.amount, currency), width - PAGE.margin - 3, y, { align: 'right' })
      y += 6
    }
  } else {
    field('Additional payments', 'No payments have been recorded.')
  }

  drawFooter()
  const filename = safeFilename(order.id)
  savePdf(pdf, filename)
  return filename
}
