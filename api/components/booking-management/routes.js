import express from 'express';
import { randomUUID } from 'node:crypto';
import { repository } from './repository.js';
import { allow, authenticate } from '../../shared/middleware/authentication.js';
import { canCancelBooking, validateStay } from './service.js';
import { ApplicationEvent, publish } from '../../shared/events/application-events.js';
import { asyncRoute } from '../../shared/http.js';

const router = express.Router();

router.post('/api/bookings', authenticate, allow('CUSTOMER'), asyncRoute(async (req, res) => {
  const { roomId, checkIn, checkOut, guests } = req.body || {};
  const client = await repository.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [Number(roomId) || 0]);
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


export default router;
