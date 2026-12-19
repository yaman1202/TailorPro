import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, CalendarDays, Check, CircleDollarSign, Download, Image as ImageIcon, Scissors, UserRound } from 'lucide-react'
import useAppData from '../services/useAppData.jsx'
import { formatCurrency } from '../services/formatters.js'
import { getOrderBalance, getPaidForOrder } from '../services/orderAccounting.js'
import { getAllowedOrderStatuses, orderStatuses } from '../services/orderWorkflow.js'
import { Badge, Button, Card, PageHeading, Select } from '../components/UI.jsx'
import CompleteOrderModal from '../components/CompleteOrderModal.jsx'
import MeasurementPhotoPreview from '../components/MeasurementPhotoPreview.jsx'

export default function OrderDetails() {
  const { orderId } = useParams()
  const navigate = useNavigate()
  const { orders, customers, payments, transitionOrder, completeOrderWithPayment, measurements, settings } = useAppData()
  const [completionOpen, setCompletionOpen] = useState(false)
  const [completingOrder, setCompletingOrder] = useState(false)
  const [pdfBusy, setPdfBusy] = useState(false)
  const [pdfError, setPdfError] = useState('')
  const money = (value) => formatCurrency(value, settings.currency)
  const order = orders.find((item) => item.id === orderId)

  if (!order) {
    return (
      <PageHeading
        eyebrow="ORDER NOT FOUND"
        title="We couldn’t find that order."
        description="It may have been removed or the link may be incorrect."
        action={<Button variant="secondary" onClick={() => navigate('/orders')}>Back to orders</Button>}
      />
    )
  }

  const isCancelled = order.status === 'Cancelled'
  const orderPayments = payments.filter((payment) => payment.orderId === order.id)
  const orderItems = Array.isArray(order.items) && order.items.length ? order.items : [{
    garment: order.garment,
    quantity: order.quantity ?? 1,
    fabricDetails: order.fabricDetails || '',
    remarks: order.remarks || '',
    ...(order.measurementId ? { measurementId: order.measurementId } : {}),
  }]
  const paid = getPaidForOrder(payments, order.id)
  const remaining = getOrderBalance(order, payments)
  const relatedMeasurements = measurements.filter((item) => item.customerId === order.customerId)
  const linkedMeasurement = measurements.find((item) => item.id === order.measurementId)

  const downloadPdf = async () => {
    if (pdfBusy) return
    setPdfBusy(true)
    setPdfError('')
    try {
      const { downloadOrderPdf } = await import('../services/orderPdfService.js')
      await downloadOrderPdf({
        order,
        customer: customers.find((item) => item.id === order.customerId),
        payments,
        measurements,
        settings,
      })
    } catch (error) {
      setPdfError(error.message || 'The order PDF could not be generated.')
    } finally {
      setPdfBusy(false)
    }
  }

  const changeStatus = async (nextStatus) => {
    if (nextStatus === 'Completed') {
      setCompletionOpen(true)
      return
    }
    if (nextStatus === 'Cancelled' && !window.confirm(`Cancel order ${order.id}? Its payment history will remain in the ledger.`)) return
    await transitionOrder(order.id, nextStatus)
  }

  const confirmCompletion = async (method) => {
    if (completingOrder) return
    setCompletingOrder(true)
    const result = await completeOrderWithPayment(order.id, method)
    setCompletingOrder(false)
    if (result.record) {
      setCompletionOpen(false)
      return ''
    }
    return result.error
  }

  return (
    <>
      <Link className="back-link" to="/orders"><ArrowLeft size={15} />All orders</Link>
      <PageHeading
        eyebrow={`ORDER ${order.id}`}
        title={order.garment}
        description={`Created ${new Date(`${order.createdAt}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })} · ${order.customer}`}
        action={
          <div className="order-header-actions">
            <Select value={order.status} onChange={(event) => changeStatus(event.target.value)} aria-label="Update order status">
              {orderStatuses.map((status) => (
                <option key={status} disabled={!getAllowedOrderStatuses(order).includes(status)}>{status}</option>
              ))}
            </Select>
            <Button type="button" icon={Download} disabled={pdfBusy} onClick={downloadPdf}>
              {pdfBusy ? 'Preparing PDF…' : 'Download Order PDF'}
            </Button>
          </div>
        }
      />
      {pdfError && <p className="customer-feedback customer-feedback-error customer-feedback-inline" role="alert">{pdfError}</p>}

      <div className="detail-grid">
        <div className="detail-main">
          <Card>
            <div className="card-heading">
              <div><div className="eyebrow">ORDER PROGRESS</div><h2>Workroom timeline</h2></div>
              <Badge>{order.status}</Badge>
            </div>
            <div className="timeline">
              {orderStatuses.filter((status) => status !== 'Cancelled').map((status, index) => {
                const current = orderStatuses.indexOf(order.status)
                const done = !isCancelled && index < current
                const active = !isCancelled && status === order.status
                return (
                  <div key={status} className={`timeline-step ${done ? 'done' : ''} ${active ? 'active' : ''}`}>
                    <span className="timeline-mark">{done ? <Check size={14} /> : index + 1}</span>
                    <div>
                      <strong>{status}</strong>
                      {active && <small>Current stage</small>}
                    </div>
                    {active && <i />}
                  </div>
                )
              })}
              {isCancelled && (
                <div className="timeline-step timeline-step-cancelled">
                  <span className="timeline-mark">×</span>
                  <div>
                    <strong>Cancelled</strong>
                    <small>Order closed before completion</small>
                  </div>
                </div>
              )}
            </div>
          </Card>


          {order.measurementPhoto?.path && (
            <Card>
              <div className="card-heading">
                <div><div className="eyebrow">WORKROOM REFERENCE</div><h2>Handwritten measurements</h2></div>
                <ImageIcon size={18} />
              </div>
              <MeasurementPhotoPreview photo={order.measurementPhoto} />
            </Card>
          )}
          <Card>
            <div className="card-heading">
              <div><div className="eyebrow">GARMENT WORK</div><h2>{orderItems.length} {orderItems.length === 1 ? 'garment' : 'garments'} in this order</h2></div>
              <Scissors size={18} />
            </div>
            {orderItems.map((item, index) => (
              <section className="order-measurement" key={item.id || `${item.garment}-${index}`}>
                <div className="order-measurement-heading">
                  <strong>{item.garment} · Qty {item.quantity ?? 1}</strong>
                  {item.unitPrice != null && <span>{money(item.unitPrice * Number(item.quantity ?? 1))}</span>}
                </div>
                {item.unitPrice != null && <div className="detail-info"><span>Unit price</span><strong>{money(item.unitPrice)}</strong></div>}
                {item.fabricDetails && <div className="detail-info"><span>Fabric</span><strong>{item.fabricDetails}</strong></div>}
                {item.remarks && <div className="detail-info"><span>Stitching instructions</span><strong>{item.remarks}</strong></div>}
                {Object.keys(item.measurementValues || {}).length > 0 && (
                  <div className="order-measurement-values">
                    {Object.entries(item.measurementValues).map(([field, value]) => (
                      <span key={field}>{field}<strong>{value} {item.measurementUnit || 'in'}</strong></span>
                    ))}
                  </div>
                )}
              </section>
            ))}
          </Card>
          <Card>
            <div className="card-heading">
              <div><div className="eyebrow">PAYMENT ACTIVITY</div><h2>Payment history</h2></div>
              <Link className="text-link" to="/payments">Open ledger</Link>
            </div>
            {orderPayments.length ? orderPayments.map((payment) => (
              <div className="payment-history-row" key={payment.id}>
                <div className="payment-mark"><CircleDollarSign size={17} /></div>
                <div>
                  <strong>{payment.type} payment</strong>
                  <small>{payment.method} · {new Date(`${payment.date}T12:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</small>
                </div>
                <strong>{money(payment.amount)}</strong>
              </div>
            )) : <p className="form-hint">No payments have been recorded for this order yet.</p>}
          </Card>
        </div>

        <aside className="detail-aside">
          <Card className="detail-amount">
            <div className="eyebrow">ORDER VALUE</div>
            <strong>{money(order.amount)}</strong>
            <div className="balance-line"><span>Paid so far</span><strong>{money(paid)}</strong></div>
            <div className="balance-line">
              <span>{isCancelled ? 'Order status' : 'Balance due'}</span>
              <strong>{isCancelled ? 'Cancelled — closed' : money(remaining)}</strong>
            </div>
            <div className="balance-progress"><i style={{ width: `${Math.min(100, order.amount ? paid / order.amount * 100 : 0)}%` }} /></div>
            <Link className="button button-secondary full-button" to="/payments">Manage payments</Link>
          </Card>

          <Card>
            <div className="eyebrow">THE FITTING</div>
            <h2 className="small-card-title">Order details</h2>
            <div className="detail-info"><span><UserRound size={15} />Customer</span><strong>{order.customer}</strong></div>
            <div className="detail-info"><span><Scissors size={15} />Assigned to</span><strong>{order.tailor || 'Not assigned'}</strong></div>
            <div className="detail-info"><span><CalendarDays size={15} />Delivery date</span><strong>{new Date(`${order.dueDate}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</strong></div>
            <div className="detail-info"><span>Saved fitting profiles</span><strong>{relatedMeasurements.length}</strong></div>
            {linkedMeasurement ? (
              <section className="order-measurement">
                <div className="order-measurement-heading">
                  <strong>{linkedMeasurement.garment} · Version {linkedMeasurement.version}</strong>
                  <span>{linkedMeasurement.unit || 'in'}</span>
                </div>
                <div className="order-measurement-values">
                  {Object.entries(linkedMeasurement.values || {}).map(([field, value]) => (
                    <span key={field}>{field}<strong>{value} {linkedMeasurement.unit || 'in'}</strong></span>
                  ))}
                </div>
              </section>
            ) : (
              <p className="form-hint" style={{ marginTop: '12px' }}>No measurement profile is linked to this order. Existing customer history is unchanged.</p>
            )}
            <Link className="text-link detail-link" to={`/measurements?customerId=${encodeURIComponent(order.customerId)}&open=1`}>
              Record / view measurements
            </Link>
          </Card>
        </aside>
      </div>

      {completionOpen && (
        <CompleteOrderModal
          order={order}
          balance={remaining}
          money={money}
          busy={completingOrder}
          onClose={() => setCompletionOpen(false)}
          onConfirm={confirmCompletion}
        />
      )}
    </>
  )
}
