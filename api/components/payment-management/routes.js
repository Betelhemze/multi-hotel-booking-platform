import express from 'express';
import { repository } from './repository.js';
import { allow, authenticate } from '../../shared/middleware/authentication.js';
import { paymentAdapter } from './service.js';
import { ApplicationEvent, publish } from '../../shared/events/application-events.js';
import { asyncRoute } from '../../shared/http.js';

const router = express.Router();

router.post('/api/payments', authenticate, allow('CUSTOMER'), asyncRoute(async (req, res) => {
  const { bookingId } = req.body || {};
  const bookingResult = await repository.query('SELECT * FROM bookings WHERE id=$1 AND customer_id=$2', [bookingId, req.user.sub]);
  const booking = bookingResult.rows[0];
  if (!booking || booking.status !== 'PENDING' || new Date(booking.expires_at) <= new Date()) return res.status(400).json({ error: 'Reservation is not awaiting payment' });
  const initiated = await paymentAdapter.initiate({ bookingId: booking.id, amount: booking.total });
  const { rows } = await repository.query(
    `INSERT INTO payments (booking_id,provider_reference,amount) VALUES ($1,$2,$3) RETURNING id,booking_id,provider_reference,amount,status`,
    [booking.id, initiated.reference, booking.total]
  );
  res.status(201).json({ payment: rows[0], provider: 'GrandStay Mock Provider' });
}));

router.post('/api/payments/:id/verify', authenticate, allow('CUSTOMER'), asyncRoute(async (req, res) => {
  const initialResult = await repository.query(
    `SELECT p.*,b.customer_id,b.status AS booking_status,b.reference,b.expires_at
     FROM payments p JOIN bookings b ON b.id=p.booking_id WHERE p.id=$1 AND b.customer_id=$2`,
    [req.params.id, req.user.sub]
  );
  const initialPayment = initialResult.rows[0];
  if (!initialPayment) return res.status(404).json({ error: 'Payment not found' });
  if (initialPayment.status !== 'PENDING' || initialPayment.booking_status !== 'PENDING' || new Date(initialPayment.expires_at) <= new Date()) {
    return res.status(409).json({ error: 'Payment or reservation has already been processed or expired' });
  }
  const providerResult = await paymentAdapter.verify(initialPayment.provider_reference);
  if (!['SUCCEEDED', 'FAILED'].includes(providerResult.status)) throw new Error('Payment provider returned an unsupported verification status');
  const client = await repository.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT p.*,b.customer_id,b.status AS booking_status,b.reference,b.expires_at,b.id AS booking_id,
        r.hotel_id,h.manager_id,h.name AS hotel_name
       FROM payments p JOIN bookings b ON b.id=p.booking_id JOIN rooms r ON r.id=b.room_id
       JOIN hotels h ON h.id=r.hotel_id WHERE p.id=$1 AND b.customer_id=$2 FOR UPDATE OF p,b`,
      [req.params.id, req.user.sub]
    );
    const payment = result.rows[0];
    if (!payment) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Payment not found' });
    }
    if (payment.status !== 'PENDING' || payment.booking_status !== 'PENDING' || new Date(payment.expires_at) <= new Date()) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Payment or reservation has already been processed or expired' });
    }
    const succeeded = providerResult.status === 'SUCCEEDED';
    const paymentStatus = succeeded ? 'SUCCEEDED' : 'FAILED';
    const bookingStatus = succeeded ? 'CONFIRMED' : 'EXPIRED';
    await client.query('UPDATE payments SET status=$1 WHERE id=$2', [paymentStatus, payment.id]);
    const updated = await client.query('UPDATE bookings SET status=$1 WHERE id=$2 RETURNING *', [bookingStatus, payment.booking_id]);
    const event = {
      actorId: req.user.sub,
      customerId: req.user.sub,
      managerId: payment.manager_id,
      hotelName: payment.hotel_name,
      bookingId: payment.booking_id,
      reference: payment.reference
    };
    await publish(succeeded ? ApplicationEvent.PAYMENT_SUCCEEDED : ApplicationEvent.PAYMENT_FAILED, event, { database: client });
    await client.query('COMMIT');
    res.json({ payment: { id: payment.id, status: paymentStatus }, booking: updated.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

export default router;
