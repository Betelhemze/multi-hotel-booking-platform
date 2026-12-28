import express from 'express';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { repository as defaultRepository } from './repository.js';
import {
  createPaymentRuntime,
  createMerchantReference,
  etbToChapaMinorUnits
} from './service.js';
import { allow, authenticate } from '../../shared/middleware/authentication.js';
import { ApplicationEvent, publish } from '../../shared/events/application-events.js';
import { asyncRoute } from '../../shared/http.js';
import { isValidBigIntId, validateBigIntId } from '../../shared/validation.js';

const webhookEvents = new Map([
  ['payment.success', 'success'],
  ['payment.failed', 'failed'],
  ['payment.cancelled', 'cancelled'],
  ['payment.incomplete', 'incomplete'],
  ['payment.auth_needed', 'auth_needed'],
  ['payment.blocked', 'blocked']
]);
const finalPaymentStatuses = new Map([
  ['SUCCEEDED', 'SUCCEEDED'],
  ['FAILED', 'FAILED'],
  ['CANCELLED', 'CANCELLED'],
  ['INCOMPLETE', 'INCOMPLETE'],
  ['BLOCKED', 'BLOCKED']
]);

export function isValidChapaWebhookSignature(rawBody, received, secret) {
  if (!Buffer.isBuffer(rawBody) || typeof received !== 'string' || !/^[a-f\d]{64}$/i.test(received) || !secret) {
    return false;
  }
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const actual = Buffer.from(received, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function safePayment(payment) {
  return {
    id: payment.id,
    booking_id: payment.booking_id,
    provider: payment.provider,
    provider_reference: payment.provider_reference,
    merchant_reference: payment.merchant_reference,
    amount: payment.amount,
    currency: payment.currency,
    status: payment.status,
    checkout_url: payment.checkout_url
  };
}

function minorUnits(value) {
  const text = String(value ?? '');
  if (!/^(0|[1-9]\d*)$/.test(text)) return null;
  const amount = Number(text);
  return Number.isSafeInteger(amount) ? amount : null;
}

function providerResultMatches(payment, result, configuration) {
  return result
    && result.currency === payment.currency
    && result.amountMinorUnits === etbToChapaMinorUnits(payment.amount)
    && result.merchantReference === payment.merchant_reference
    && result.providerPaymentReference === payment.provider_payment_reference
    && (!result.mode || result.mode.toLowerCase() === configuration?.chapaMode);
}

async function settleVerifiedPayment(database, paymentId, providerResult, {
  webhookHash,
  webhookEvent,
  paymentConfiguration
} = {}) {
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query(
      `SELECT p.*,b.customer_id,b.status AS booking_status,b.reference AS booking_reference,b.expires_at,
        r.hotel_id,h.manager_id,h.name AS hotel_name
       FROM payments p JOIN bookings b ON b.id=p.booking_id JOIN rooms r ON r.id=b.room_id
       JOIN hotels h ON h.id=r.hotel_id WHERE p.id=$1 FOR UPDATE OF p,b`,
      [paymentId]
    );
    const payment = found.rows[0];
    if (!payment) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }

    if (webhookHash) {
      const receipt = await client.query(
        `INSERT INTO payment_webhook_events (body_sha256,event_type,merchant_reference)
         VALUES ($1,$2,$3) ON CONFLICT (body_sha256) DO NOTHING RETURNING body_sha256`,
        [webhookHash, webhookEvent, payment.merchant_reference]
      );
      if (!receipt.rowCount) {
        await client.query('COMMIT');
        return { duplicate: true, payment };
      }
    }

    if (payment.provider === 'chapa' && !providerResultMatches(payment, providerResult, paymentConfiguration)) {
      const error = new Error('Chapa payment verification did not match the stored payment');
      error.code = 'PAYMENT_MISMATCH';
      throw error;
    }

    if (payment.status !== 'PENDING') {
      await client.query('COMMIT');
      return { payment, bookingStatus: payment.booking_status };
    }

    if (providerResult.status === 'PENDING') {
      let booking = null;
      let bookingStatus = payment.booking_status;
      if (bookingStatus === 'PENDING' && new Date(payment.expires_at) <= new Date()) {
        const expired = await client.query(
          "UPDATE bookings SET status='EXPIRED' WHERE id=$1 AND status='PENDING' RETURNING *",
          [payment.booking_id]
        );
        booking = expired.rows[0];
        bookingStatus = booking ? booking.status : bookingStatus;
      }
      await client.query('COMMIT');
      return { payment, bookingStatus, booking };
    }

    let nextPaymentStatus = finalPaymentStatuses.get(providerResult.status);
    let nextBookingStatus = payment.booking_status;
    if (providerResult.status === 'SUCCEEDED') {
      const bookingCanConfirm = payment.booking_status === 'PENDING' && new Date(payment.expires_at) > new Date();
      nextPaymentStatus = bookingCanConfirm ? 'SUCCEEDED' : 'REFUND_REQUIRED';
      nextBookingStatus = bookingCanConfirm
        ? 'CONFIRMED'
        : payment.booking_status === 'PENDING' ? 'EXPIRED' : payment.booking_status;
    } else if (payment.booking_status === 'PENDING') {
      nextBookingStatus = 'EXPIRED';
    }

    await client.query(
      `UPDATE payments SET status=$1,
         provider_payment_reference=COALESCE($2,provider_payment_reference)
       WHERE id=$3 AND status='PENDING'`,
      [nextPaymentStatus, providerResult.providerPaymentReference || null, payment.id]
    );
    let booking;
    if (nextBookingStatus !== payment.booking_status) {
      const updated = await client.query(
        'UPDATE bookings SET status=$1 WHERE id=$2 AND status=$3 RETURNING *',
        [nextBookingStatus, payment.booking_id, payment.booking_status]
      );
      booking = updated.rows[0];
    } else {
      const current = await client.query('SELECT * FROM bookings WHERE id=$1', [payment.booking_id]);
      booking = current.rows[0];
    }

    if (nextPaymentStatus === 'SUCCEEDED') {
      await publish(ApplicationEvent.PAYMENT_SUCCEEDED, {
        actorId: payment.customer_id,
        customerId: payment.customer_id,
        managerId: payment.manager_id,
        hotelName: payment.hotel_name,
        bookingId: payment.booking_id,
        reference: payment.booking_reference
      }, { database: client });
    } else if (['FAILED', 'CANCELLED', 'INCOMPLETE', 'BLOCKED'].includes(nextPaymentStatus)) {
      await publish(ApplicationEvent.PAYMENT_FAILED, {
        actorId: payment.customer_id,
        customerId: payment.customer_id,
        managerId: payment.manager_id,
        hotelName: payment.hotel_name,
        bookingId: payment.booking_id,
        reference: payment.booking_reference
      }, { database: client });
    }

    const updatedPayment = await client.query('SELECT * FROM payments WHERE id=$1', [payment.id]);
    await client.query('COMMIT');
    return { payment: updatedPayment.rows[0], bookingStatus: nextBookingStatus, booking };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function makeChapaCustomer(name, email) {
  const [firstName, ...lastNames] = String(name || '').trim().split(/\s+/);
  return {
    first_name: firstName || 'Guest',
    last_name: lastNames.join(' ') || firstName || 'Guest',
    email
  };
}

export function createPaymentRouter({
  repository = defaultRepository,
  paymentAdapter,
  paymentConfiguration,
  authenticateMiddleware = authenticate,
  allowMiddleware = allow
} = {}) {
  const runtime = paymentAdapter && paymentConfiguration ? null : createPaymentRuntime();
  const activePaymentAdapter = paymentAdapter || runtime.paymentAdapter;
  const activePaymentConfiguration = paymentConfiguration || runtime.paymentConfiguration;
  const router = express.Router();
  router.param('id', validateBigIntId);

  router.post('/api/payments/chapa/webhook', asyncRoute(async (req, res) => {
    if (activePaymentConfiguration.provider !== 'chapa') return res.status(404).json({ error: 'Payment webhook is not enabled' });
    if (!Buffer.isBuffer(req.body)) return res.status(400).json({ error: 'Invalid webhook body' });
    if (!isValidChapaWebhookSignature(req.body, req.get('x-chapa-signature'), activePaymentConfiguration.chapa.webhookSecret)) {
      return res.status(401).json({ error: 'Invalid webhook signature' });
    }

    let event;
    try {
      event = JSON.parse(req.body.toString('utf8'));
    } catch {
      return res.status(400).json({ error: 'Invalid webhook JSON' });
    }
    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      return res.status(400).json({ error: 'Invalid webhook payload' });
    }
    if (event.webhook_type !== 'payment') return res.status(200).json({ received: true, ignored: true });
    if (!webhookEvents.has(event.event) || webhookEvents.get(event.event) !== event.status) {
      return res.status(400).json({ error: 'Unsupported payment event' });
    }
    if (event.mode && String(event.mode).toLowerCase() !== activePaymentConfiguration.chapaMode) {
      return res.status(400).json({ error: 'Webhook environment does not match this service' });
    }
    const eventAmount = minorUnits(event.amount);
    if (!event.merchant_reference || !event.chapa_reference || eventAmount === null || typeof event.currency !== 'string') {
      return res.status(400).json({ error: 'Incomplete payment webhook' });
    }
    const lookup = await repository.query(
      'SELECT * FROM payments WHERE provider=$1 AND merchant_reference=$2',
      ['chapa', event.merchant_reference]
    );
    const payment = lookup.rows[0];
    if (!payment) return res.status(404).json({ error: 'Payment not found' });

    const webhookMatches = payment.currency === event.currency.toUpperCase()
      && etbToChapaMinorUnits(payment.amount) === eventAmount
      && payment.merchant_reference === event.merchant_reference
      && payment.provider_payment_reference === event.chapa_reference;
    if (!webhookMatches) return res.status(422).json({ error: 'Webhook payment details do not match' });

    const bodyHash = createHash('sha256').update(req.body).digest('hex');
    const seen = await repository.query('SELECT 1 FROM payment_webhook_events WHERE body_sha256=$1', [bodyHash]);
    if (seen.rowCount) return res.status(200).json({ received: true, duplicate: true });

    let verification;
    try {
      verification = await activePaymentAdapter.verify(payment.provider_payment_reference || payment.merchant_reference);
    } catch {
      return res.status(502).json({ error: 'Payment provider verification is temporarily unavailable' });
    }
    let settled;
    try {
      settled = await settleVerifiedPayment(repository, payment.id, verification, {
        webhookHash: bodyHash,
        webhookEvent: event.event,
        paymentConfiguration: activePaymentConfiguration
      });
    } catch (error) {
      if (error.code === 'PAYMENT_MISMATCH') return res.status(422).json({ error: 'Verified payment details do not match' });
      throw error;
    }
    if (settled.notFound) return res.status(404).json({ error: 'Payment not found' });
    res.status(200).json({ received: true, duplicate: Boolean(settled.duplicate), status: settled.payment?.status });
  }));

  router.post('/api/payments', authenticateMiddleware, allowMiddleware('CUSTOMER'), asyncRoute(async (req, res) => {
    const bookingId = String(req.body?.bookingId ?? '');
    if (!isValidBigIntId(bookingId)) return res.status(400).json({ error: 'Invalid booking ID' });

    const client = await repository.connect();
    let payment;
    let booking;
    let reused = false;
    let amountMinorUnits;
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `SELECT b.*,u.name AS customer_name,u.email AS customer_email
         FROM bookings b JOIN users u ON u.id=b.customer_id
         WHERE b.id=$1 AND b.customer_id=$2 FOR UPDATE OF b`,
        [bookingId, req.user.sub]
      );
      booking = result.rows[0];
      if (!booking) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Booking not found' });
      }
      if (booking.status !== 'PENDING' || new Date(booking.expires_at) <= new Date()) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Reservation is not awaiting payment' });
      }
      if (activePaymentConfiguration.provider === 'chapa') {
        try {
          amountMinorUnits = etbToChapaMinorUnits(booking.total);
        } catch {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Reservation amount is not valid for Chapa checkout' });
        }
      }

      const existing = await client.query(
        `SELECT * FROM payments WHERE booking_id=$1 AND status='PENDING'
         ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE`,
        [booking.id]
      );
      if (existing.rows[0]) {
        if (existing.rows[0].provider !== activePaymentConfiguration.provider) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'A payment attempt already exists for this reservation' });
        }
        payment = existing.rows[0];
        reused = true;
        if (payment.checkout_url) {
          await client.query('COMMIT');
          return res.json({ payment: safePayment(payment), checkoutUrl: payment.checkout_url });
        }
      } else {
        const merchantReference = activePaymentConfiguration.provider === 'chapa' ? createMerchantReference() : null;
        const idempotencyKey = activePaymentConfiguration.provider === 'chapa' ? randomUUID() : null;
        const created = await client.query(
          `INSERT INTO payments
             (booking_id,provider_reference,amount,status,provider,currency,merchant_reference,idempotency_key)
           VALUES ($1,$2,$3,'PENDING',$4,'ETB',$5,$6) RETURNING *`,
          [booking.id, merchantReference || `INITIALIZING-${randomUUID()}`, booking.total,
            activePaymentConfiguration.provider, merchantReference, idempotencyKey]
        );
        payment = created.rows[0];
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    const initiated = await activePaymentAdapter.initiate(activePaymentConfiguration.provider === 'chapa'
      ? {
          amountMinorUnits,
          currency: payment.currency,
          merchantReference: payment.merchant_reference,
          idempotencyKey: payment.idempotency_key,
          customer: makeChapaCustomer(booking.customer_name, booking.customer_email),
          bookingId: booking.id,
          paymentId: payment.id,
          returnUrl: `${activePaymentConfiguration.chapa.frontendUrl}/payment/${booking.id}/return?paymentId=${payment.id}`
        }
      : { amount: payment.amount, bookingId: booking.id });

    const updated = await repository.query(
      `UPDATE payments SET provider_reference=$1,
         provider_payment_reference=$2,checkout_url=$3
       WHERE id=$4 AND status='PENDING' RETURNING *`,
      [initiated.reference, initiated.providerPaymentReference || null,
        initiated.checkoutUrl || null, payment.id]
    );
    const current = updated.rows[0] || payment;
    res.status(reused ? 200 : 201).json({
      payment: safePayment(current),
      ...(initiated.checkoutUrl ? { checkoutUrl: initiated.checkoutUrl } : {}),
      provider: activePaymentConfiguration.provider === 'chapa' ? 'Chapa' : 'GrandStay Mock Provider'
    });
  }));

  router.post('/api/payments/:id/verify', authenticateMiddleware, allowMiddleware('CUSTOMER'), asyncRoute(async (req, res) => {
    const initial = await repository.query(
      `SELECT p.*,b.customer_id,b.status AS booking_status,b.expires_at
       FROM payments p JOIN bookings b ON b.id=p.booking_id WHERE p.id=$1 AND b.customer_id=$2`,
      [req.params.id, req.user.sub]
    );
    const payment = initial.rows[0];
    if (!payment) return res.status(404).json({ error: 'Payment not found' });
    if (payment.status !== 'PENDING') {
      return res.json({ payment: safePayment(payment), booking: { status: payment.booking_status } });
    }

    let providerResult;
    try {
      providerResult = await activePaymentAdapter.verify(
        payment.provider === 'chapa'
          ? payment.provider_payment_reference || payment.merchant_reference
          : payment.provider_reference
      );
    } catch {
      return res.status(502).json({ error: 'Payment provider verification is temporarily unavailable' });
    }
    let settled;
    try {
      settled = await settleVerifiedPayment(repository, payment.id, providerResult, {
        paymentConfiguration: activePaymentConfiguration
      });
    } catch (error) {
      if (error.code === 'PAYMENT_MISMATCH') return res.status(502).json({ error: 'Payment provider verification did not match this reservation' });
      throw error;
    }
    if (settled.notFound) return res.status(404).json({ error: 'Payment not found' });
    if (payment.provider === 'chapa' && !providerResultMatches(payment, providerResult, activePaymentConfiguration)) {
      return res.status(502).json({ error: 'Payment provider verification did not match this reservation' });
    }
    res.json({
      payment: safePayment(settled.payment),
      booking: settled.booking || { status: settled.bookingStatus }
    });
  }));

  router.post('/api/payments/:id/cancel', authenticateMiddleware, allowMiddleware('CUSTOMER'), asyncRoute(async (req, res) => {
    const initial = await repository.query(
      `SELECT p.*,b.customer_id FROM payments p JOIN bookings b ON b.id=p.booking_id
       WHERE p.id=$1 AND b.customer_id=$2`,
      [req.params.id, req.user.sub]
    );
    const payment = initial.rows[0];
    if (!payment) return res.status(404).json({ error: 'Payment not found' });
    if (payment.status !== 'PENDING') {
      return res.status(409).json({ error: 'Payment has already been processed' });
    }

    let providerResult;
    try {
      providerResult = await activePaymentAdapter.cancel(
        payment.provider === 'chapa' ? payment.merchant_reference : payment.provider_reference
      );
      if (providerResult.status === 'SUCCEEDED') {
        providerResult = await activePaymentAdapter.verify(
          payment.provider_payment_reference || payment.merchant_reference || payment.provider_reference
        );
      }
    } catch {
      return res.status(502).json({ error: 'Payment cancellation could not be confirmed' });
    }

    let settled;
    try {
      settled = await settleVerifiedPayment(repository, payment.id, providerResult, {
        paymentConfiguration: activePaymentConfiguration
      });
    } catch (error) {
      if (error.code === 'PAYMENT_MISMATCH') return res.status(502).json({ error: 'Payment provider response did not match this reservation' });
      throw error;
    }
    if (settled.notFound) return res.status(404).json({ error: 'Payment not found' });
    if (payment.provider === 'chapa' && !providerResultMatches(payment, providerResult, activePaymentConfiguration)) {
      return res.status(502).json({ error: 'Payment provider response did not match this reservation' });
    }
    res.json({ payment: safePayment(settled.payment), booking: settled.booking || { status: settled.bookingStatus } });
  }));

  return router;
}
