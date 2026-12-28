import express from 'express';
import { randomUUID } from 'node:crypto';
import { repository } from './repository.js';
import { allow, authenticate } from '../../shared/middleware/authentication.js';
import { canCancelBooking, validateStay } from './service.js';
import { ApplicationEvent, publish } from '../../shared/events/application-events.js';
import { asyncRoute } from '../../shared/http.js';
import { isValidBigIntId, validateBigIntId } from '../../shared/validation.js';

const router = express.Router();
router.param('id', validateBigIntId);

router.post('/api/bookings', authenticate, allow('CUSTOMER'), asyncRoute(async (req, res) => {
  const { roomId, checkIn, checkOut, guests } = req.body || {};
  const normalizedRoomId = typeof roomId === 'number' && Number.isSafeInteger(roomId) ? String(roomId) : roomId;
  if (!isValidBigIntId(normalizedRoomId)) return res.status(400).json({ error: 'Invalid room ID' });
  const client = await repository.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [normalizedRoomId]);
    await client.query("UPDATE bookings SET status='EXPIRED' WHERE room_id=$1 AND status='PENDING' AND expires_at<=now()", [roomId]);
    const found = await client.query(
      `SELECT r.id,r.hotel_id,rt.capacity,rt.price,h.manager_id,h.status AS hotel_status
       FROM rooms r JOIN room_types rt ON rt.id=r.room_type_id JOIN hotels h ON h.id=r.hotel_id
       WHERE r.id=$1 AND r.is_active FOR UPDATE OF r`,
      [roomId]
    );
    const room = found.rows[0];
    if (!room || room.hotel_status !== 'APPROVED') {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'This room is not available for booking' });
    }
    const error = validateStay({ checkIn, checkOut, guests, capacity: room.capacity });
    if (error) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error });
    }
    const blocked = await client.query(
      `SELECT 1 FROM room_availability WHERE room_id=$1 AND date >= $2::date
       AND date < $3::date AND is_available=FALSE LIMIT 1`,
      [roomId, checkIn, checkOut]
    );
    if (blocked.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This room is unavailable for one or more dates in your stay' });
    }
    const overlap = await client.query(
      `SELECT 1 FROM bookings WHERE room_id=$1 AND status IN ('PENDING','CONFIRMED')
       AND (status='CONFIRMED' OR expires_at>now())
       AND daterange(check_in,check_out,'[)') && daterange($2::date,$3::date,'[)')`,
      [roomId, checkIn, checkOut]
    );
    if (overlap.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This room was just booked for those dates. Please choose another stay.' });
    }
    const pricedNights = await client.query(
      `SELECT COALESCE(SUM(COALESCE(ra.price_override,$4::numeric)),0) AS total
       FROM generate_series($2::date,$3::date - 1,interval '1 day') AS stay_date(date)
       LEFT JOIN room_availability ra ON ra.room_id=$1 AND ra.date=stay_date.date::date`,
      [roomId, checkIn, checkOut, room.price]
    );
    const reference = `GS-${new Date().getUTCFullYear()}-${randomUUID().slice(0, 6).toUpperCase()}`;
    const created = await client.query(
      `INSERT INTO bookings (reference,customer_id,room_id,check_in,check_out,guests,total)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [reference, req.user.sub, roomId, checkIn, checkOut, Number(guests), Number(pricedNights.rows[0].total)]
    );
    await publish(ApplicationEvent.BOOKING_CREATED, {
      actorId: req.user.sub,
      customerId: req.user.sub,
      managerId: room.manager_id,
      bookingId: created.rows[0].id,
      reference
    }, { database: client });
    await client.query('COMMIT');
    res.status(201).json({ booking: created.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23P01') return res.status(409).json({ error: 'This room is no longer available for those dates' });
    throw error;
  } finally {
    client.release();
  }
}));

router.get('/api/bookings/my', authenticate, allow('CUSTOMER'), asyncRoute(async (req, res) => {
  const { rows } = await repository.query(
    `SELECT b.*,h.name AS hotel_name,h.city,rt.name AS room_type,r.room_number
     FROM bookings b JOIN rooms r ON r.id=b.room_id JOIN hotels h ON h.id=r.hotel_id
     JOIN room_types rt ON rt.id=r.room_type_id WHERE b.customer_id=$1 ORDER BY b.created_at DESC`,
    [req.user.sub]
  );
  res.json({ bookings: rows });
}));

router.get('/api/bookings/:id', authenticate, asyncRoute(async (req, res) => {
  const result = await repository.query(
    `SELECT b.*,h.name AS hotel_name,h.city,h.address,rt.name AS room_type,r.room_number,u.name AS customer_name,u.email AS customer_email,h.manager_id
     FROM bookings b JOIN rooms r ON r.id=b.room_id JOIN hotels h ON h.id=r.hotel_id
     JOIN room_types rt ON rt.id=r.room_type_id JOIN users u ON u.id=b.customer_id WHERE b.id=$1`,
    [req.params.id]
  );
  const booking = result.rows[0];
  if (!booking) return res.status(404).json({ error: 'Booking not found' });
  if (req.user.role === 'CUSTOMER' && String(booking.customer_id) !== String(req.user.sub)) return res.status(404).json({ error: 'Booking not found' });
  if (req.user.role === 'HOTEL_MANAGER' && String(booking.manager_id) !== String(req.user.sub)) return res.status(404).json({ error: 'Booking not found' });
  if (!['CUSTOMER', 'HOTEL_MANAGER', 'ADMIN'].includes(req.user.role)) return res.status(403).json({ error: 'Not authorized' });
  delete booking.manager_id;
  res.json({ booking });
}));

router.patch('/api/bookings/:id/cancel', authenticate, allow('CUSTOMER'), asyncRoute(async (req, res) => {
  const client = await repository.connect();
  try {
    await client.query('BEGIN');
    const bookingResult = await client.query(
      'SELECT * FROM bookings WHERE id=$1 AND customer_id=$2 FOR UPDATE',
      [req.params.id, req.user.sub]
    );
    const booking = bookingResult.rows[0];
    if (!booking) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Booking not found' });
    }
    if (!canCancelBooking(booking)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Reservations can only be cancelled before check-in day' });
    }
    const result = await client.query(
      "UPDATE bookings SET status='CANCELLED' WHERE id=$1 AND status IN ('PENDING','CONFIRMED') RETURNING *",
      [booking.id]
    );
    if (!result.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Reservation status changed; refresh and try again' });
    }
    await client.query(
      "UPDATE payments SET status='REFUND_REQUIRED' WHERE booking_id=$1 AND status='SUCCEEDED'",
      [booking.id]
    );
    const details = await client.query(
      'SELECT h.manager_id,h.name FROM rooms r JOIN hotels h ON h.id=r.hotel_id WHERE r.id=$1',
      [booking.room_id]
    );
    await publish(ApplicationEvent.BOOKING_CANCELLED, {
      actorId: req.user.sub,
      customerId: req.user.sub,
      managerId: details.rows[0].manager_id,
      hotelName: details.rows[0].name,
      bookingId: booking.id,
      reference: booking.reference
    }, { database: client });
    await client.query('COMMIT');
    res.json({ booking: result.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

router.get('/api/customer/dashboard', authenticate, allow('CUSTOMER'), asyncRoute(async (req, res) => {
  const [counts, bookings, application] = await Promise.all([
    repository.query(
      `SELECT count(*)::int AS total,
         count(*) FILTER (WHERE status='CONFIRMED' AND check_out >= CURRENT_DATE)::int AS upcoming,
         count(*) FILTER (WHERE status='CONFIRMED')::int AS confirmed
       FROM bookings WHERE customer_id=$1`,
      [req.user.sub]
    ),
    repository.query(
      `SELECT b.*,h.name AS hotel_name,h.city,rt.name AS room_type,r.room_number
       FROM bookings b JOIN rooms r ON r.id=b.room_id JOIN hotels h ON h.id=r.hotel_id
       JOIN room_types rt ON rt.id=r.room_type_id
       WHERE b.customer_id=$1 ORDER BY b.created_at DESC LIMIT 10`,
      [req.user.sub]
    ),
    repository.query(
      `SELECT id,name,city,country,status,rejection_reason,created_at,reviewed_at
       FROM hotels WHERE applicant_id=$1 ORDER BY created_at DESC LIMIT 1`,
      [req.user.sub]
    )
  ]);
  res.json({ stats: counts.rows[0], bookings: bookings.rows, hotelApplication: application.rows[0] || null });
}));

export default router;
