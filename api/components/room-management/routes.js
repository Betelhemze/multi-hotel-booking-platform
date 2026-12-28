import express from 'express';
import { repository } from './repository.js';
import { allow, authenticate } from '../../shared/middleware/authentication.js';
import { validateStay } from '../booking-management/service.js';
import { asyncRoute } from '../../shared/http.js';
import { isValidRoomType, isValidRoomTypePatch } from './service.js';
import { managerHotel } from '../hotel-management/service.js';
import { isValidBigIntId, validateBigIntId } from '../../shared/validation.js';

const router = express.Router();
router.param('id', validateBigIntId);

router.get('/api/rooms/availability', asyncRoute(async (req, res) => {
  const { hotelId, checkIn, checkOut, guests = 1 } = req.query;
  if (hotelId && !isValidBigIntId(hotelId)) return res.status(400).json({ error: 'Invalid hotel ID' });
  const today = new Date().toISOString().slice(0, 10);
  const dateError = validateStay({ checkIn, checkOut, guests, capacity: Number.MAX_SAFE_INTEGER }, today);
  if (dateError) return res.status(400).json({ error: dateError });
  const { rows } = await repository.query(
    `SELECT r.id AS room_id,r.room_number,rt.id AS room_type_id,rt.name,rt.description,rt.capacity,
       COALESCE(rate.price_override,rt.price) AS price,rt.amenities
     FROM rooms r JOIN room_types rt ON rt.id=r.room_type_id JOIN hotels h ON h.id=r.hotel_id
     LEFT JOIN room_availability rate ON rate.room_id=r.id AND rate.date=$2::date
     WHERE h.id=$1 AND h.status='APPROVED' AND r.is_active AND rt.capacity >= $4
       AND NOT EXISTS (
         SELECT 1 FROM room_availability ra WHERE ra.room_id=r.id
           AND ra.date >= $2::date AND ra.date < $3::date AND ra.is_available=FALSE
       )
       AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.room_id=r.id AND b.status IN ('PENDING','CONFIRMED')
         AND (b.status='CONFIRMED' OR b.expires_at>now())
         AND daterange(b.check_in,b.check_out,'[)') && daterange($2::date,$3::date,'[)'))
     ORDER BY COALESCE(rate.price_override,rt.price)`,
    [hotelId, checkIn, checkOut, Number(guests)]
  );
  res.json({ rooms: rows });
}));

router.get('/api/rooms/calendar', authenticate, allow('HOTEL_MANAGER'), asyncRoute(async (req, res) => {
  const { startDate, endDate } = req.query;
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const toDate = (value) => new Date(`${value}T00:00:00.000Z`);
  if (!datePattern.test(startDate || '') || !datePattern.test(endDate || '')
    || !Number.isFinite(toDate(startDate).getTime()) || !Number.isFinite(toDate(endDate).getTime())
    || toDate(startDate).toISOString().slice(0, 10) !== startDate
    || toDate(endDate).toISOString().slice(0, 10) !== endDate
    || endDate < startDate
    || (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400000 > 30) {
    return res.status(400).json({ error: 'Choose a valid calendar range of up to 31 days' });
  }
  const hotel = await managerHotel(req.user.sub);
  if (!hotel) return res.status(404).json({ error: 'Hotel not found' });
  const { rows } = await repository.query(
    `SELECT r.id AS room_id,r.room_number,r.is_active AS room_active,rt.id AS room_type_id,rt.name AS room_type,
       days.date::date AS date,ra.price_override,COALESCE(ra.price_override,rt.price) AS price,
       (r.is_active AND ra.is_available IS DISTINCT FROM FALSE AND b.id IS NULL) AS is_available,
       (b.id IS NOT NULL) AS is_booked
     FROM rooms r JOIN room_types rt ON rt.id=r.room_type_id
     CROSS JOIN generate_series($2::date,$3::date,interval '1 day') AS days(date)
     LEFT JOIN room_availability ra ON ra.room_id=r.id AND ra.date=days.date::date
     LEFT JOIN bookings b ON b.room_id=r.id AND b.status IN ('PENDING','CONFIRMED')
       AND (b.status='CONFIRMED' OR b.expires_at>now())
       AND days.date::date >= b.check_in AND days.date::date < b.check_out
     WHERE r.hotel_id=$1
     ORDER BY rt.name,r.room_number,days.date`,
    [hotel.id, startDate, endDate]
  );
  res.json({ calendar: rows });
}));

router.post('/api/room-types', authenticate, allow('HOTEL_MANAGER'), asyncRoute(async (req, res) => {
  const hotel = await managerHotel(req.user.sub);
  const { name, description = '', capacity, price, amenities = [], unitCount = 1 } = req.body || {};
  if (!hotel || hotel.status !== 'APPROVED') return res.status(403).json({ error: 'An approved hotel is required' });
  if (!isValidRoomType({ name, capacity, price, unitCount })) {
    return res.status(400).json({ error: 'Enter a name, valid capacity, non-negative price, and between 1 and 50 units' });
  }
  const client = await repository.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      'INSERT INTO room_types (hotel_id,name,description,capacity,price,amenities) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
      [hotel.id, name.trim(), description, Number(capacity), Number(price), Array.isArray(amenities) ? amenities : []]
    );
    const roomType = result.rows[0];
    const roomResult = await client.query(
      `INSERT INTO rooms (hotel_id,room_type_id,room_number)
       SELECT $1,$2,'R' || $2::bigint::text || '-' || lpad(units.unit_number::text,2,'0')
       FROM generate_series(1,$3::int) AS units(unit_number) RETURNING id`,
      [hotel.id, roomType.id, Number(unitCount)]
    );
    await client.query('COMMIT');
    res.status(201).json({ roomType: { ...roomType, room_id: roomResult.rows[0].id }, roomsCreated: roomResult.rowCount });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

router.patch('/api/room-types/:id', authenticate, allow('HOTEL_MANAGER'), asyncRoute(async (req, res) => {
  const hotel = await managerHotel(req.user.sub);
  if (!hotel || hotel.status !== 'APPROVED') return res.status(403).json({ error: 'An approved hotel is required' });
  const { name, description, capacity, price, amenities } = req.body || {};
  if (!isValidRoomTypePatch({ name, capacity, price, amenities })) {
    return res.status(400).json({ error: 'Enter a valid name, positive capacity, non-negative price, and list of text amenities' });
  }
  const { rows } = await repository.query(
    `UPDATE room_types SET name=COALESCE($1,name),description=COALESCE($2,description),
      capacity=COALESCE($3,capacity),price=COALESCE($4,price),amenities=COALESCE($5,amenities)
     WHERE id=$6 AND hotel_id=$7 RETURNING *`,
    [name?.trim() || null, description ?? null, capacity === undefined ? null : Number(capacity),
      price === undefined ? null : Number(price), amenities ?? null, req.params.id, hotel.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Room type not found' });
  res.json({ roomType: rows[0] });
}));

router.delete('/api/room-types/:id', authenticate, allow('HOTEL_MANAGER'), asyncRoute(async (req, res) => {
  const hotel = await managerHotel(req.user.sub);
  if (!hotel || hotel.status !== 'APPROVED') return res.status(403).json({ error: 'An approved hotel is required' });
  const usage = await repository.query(
    `SELECT rt.id,
       EXISTS(SELECT 1 FROM rooms r JOIN bookings b ON b.room_id=r.id WHERE r.room_type_id=rt.id) AS has_bookings,
       EXISTS(SELECT 1 FROM rooms r WHERE r.room_type_id=rt.id AND r.is_active) AS has_active_rooms
     FROM room_types rt WHERE rt.id=$1 AND rt.hotel_id=$2`,
    [req.params.id, hotel.id]
  );
  if (!usage.rows[0]) return res.status(404).json({ error: 'Room type not found' });
  if (usage.rows[0].has_bookings || usage.rows[0].has_active_rooms) {
    return res.status(409).json({ error: 'This room type cannot be deleted while it has bookings or active rooms. Deactivate unused rooms first; booking history is retained.' });
  }
  await repository.query('DELETE FROM room_types WHERE id=$1 AND hotel_id=$2', [req.params.id, hotel.id]);
  res.json({ deleted: true });
}));

router.post('/api/room-types/:id/rooms', authenticate, allow('HOTEL_MANAGER'), asyncRoute(async (req, res) => {
  const hotel = await managerHotel(req.user.sub);
  const count = Number(req.body?.count);
  if (!hotel || hotel.status !== 'APPROVED') return res.status(403).json({ error: 'An approved hotel is required' });
  if (!Number.isInteger(count) || count < 1 || count > 50) return res.status(400).json({ error: 'Add between 1 and 50 rooms at a time' });
  const client = await repository.connect();
  try {
    await client.query('BEGIN');
    const type = await client.query('SELECT id FROM room_types WHERE id=$1 AND hotel_id=$2 FOR UPDATE', [req.params.id, hotel.id]);
    if (!type.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Room type not found' });
    }
    const { rows } = await client.query(
      `WITH sequence AS (
        SELECT COALESCE(MAX(substring(room_number from '[0-9]+$')::int),0) AS last_number
        FROM rooms WHERE hotel_id=$1 AND room_type_id=$2
          AND room_number ~ ('^R' || $2::text || '-[0-9]+$')
      )
      INSERT INTO rooms (hotel_id,room_type_id,room_number)
      SELECT $1,$2,'R' || $2::bigint::text || '-' || lpad((sequence.last_number + units.unit_number)::text,2,'0')
      FROM sequence CROSS JOIN generate_series(1,$3::int) AS units(unit_number) RETURNING *`,
      [hotel.id, req.params.id, count]
    );
    await client.query('COMMIT');
    res.status(201).json({ rooms: rows });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

router.get('/api/rooms/mine', authenticate, allow('HOTEL_MANAGER'), asyncRoute(async (req, res) => {
  const hotel = await managerHotel(req.user.sub);
  if (!hotel) return res.json({ rooms: [] });
  const { rows } = await repository.query(
    `SELECT r.id AS room_id,r.room_number,r.is_active,rt.* FROM rooms r
     JOIN room_types rt ON rt.id=r.room_type_id WHERE r.hotel_id=$1 ORDER BY rt.name,r.room_number`,
    [hotel.id]
  );
  res.json({ rooms: rows });
}));

router.patch('/api/rooms/:id', authenticate, allow('HOTEL_MANAGER'), asyncRoute(async (req, res) => {
  const hotel = await managerHotel(req.user.sub);
  const { price, isActive } = req.body || {};
  if (!hotel) return res.status(404).json({ error: 'Hotel not found' });
  const client = await repository.connect();
  try {
    await client.query('BEGIN');
    const room = await client.query('SELECT room_type_id FROM rooms WHERE id=$1 AND hotel_id=$2 FOR UPDATE', [req.params.id, hotel.id]);
    if (!room.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Room not found' });
    }
    if (price !== undefined) {
      if (!Number.isFinite(Number(price)) || Number(price) < 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Price must be zero or higher' });
      }
      await client.query('UPDATE room_types SET price=$1 WHERE id=$2', [Number(price), room.rows[0].room_type_id]);
    }
    const { rows } = await client.query(
      'UPDATE rooms SET is_active=COALESCE($1,is_active) WHERE id=$2 RETURNING *',
      [typeof isActive === 'boolean' ? isActive : null, req.params.id]
    );
    await client.query('COMMIT');
    res.json({ room: rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

router.patch('/api/rooms/:id/availability', authenticate, allow('HOTEL_MANAGER'), asyncRoute(async (req, res) => {
  const hotel = await managerHotel(req.user.sub);
  const { date, isAvailable, priceOverride } = req.body || {};
  const parsedDate = new Date(`${date}T00:00:00.000Z`);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date || '')
    && Number.isFinite(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === date;
  if (!hotel) return res.status(404).json({ error: 'Hotel not found' });
  if (!validDate || date < new Date().toISOString().slice(0, 10)) return res.status(400).json({ error: 'Choose a valid current or future date' });
  if (typeof isAvailable !== 'boolean') return res.status(400).json({ error: 'Availability must be true or false' });
  if (priceOverride !== undefined && priceOverride !== null && (!Number.isFinite(Number(priceOverride)) || Number(priceOverride) < 0)) {
    return res.status(400).json({ error: 'Date-specific price must be zero or higher' });
  }
  const client = await repository.connect();
  try {
    await client.query('BEGIN');
    const room = await client.query('SELECT id FROM rooms WHERE id=$1 AND hotel_id=$2 FOR UPDATE', [req.params.id, hotel.id]);
    if (!room.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Room not found' });
    }
    if (!isAvailable) {
      const booking = await client.query(
        `SELECT 1 FROM bookings WHERE room_id=$1 AND status IN ('PENDING','CONFIRMED')
         AND (status='CONFIRMED' OR expires_at>now()) AND $2::date >= check_in AND $2::date < check_out LIMIT 1`,
        [req.params.id, date]
      );
      if (booking.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'This date has an active reservation and cannot be blocked' });
      }
    }
    const hasPrice = Object.hasOwn(req.body || {}, 'priceOverride');
    const { rows } = await client.query(
      `INSERT INTO room_availability (room_id,date,is_available,price_override)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (room_id,date) DO UPDATE SET is_available=EXCLUDED.is_available,
         price_override=CASE WHEN $5 THEN EXCLUDED.price_override ELSE room_availability.price_override END,
         updated_at=now()
       RETURNING *`,
      [req.params.id, date, isAvailable, priceOverride ?? null, hasPrice]
    );
    await client.query('COMMIT');
    res.json({ availability: rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

export default router;
