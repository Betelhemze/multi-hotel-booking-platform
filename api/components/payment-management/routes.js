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

export default router;
