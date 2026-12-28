import express from 'express';
import { repository } from './repository.js';
import { allow, authenticate } from '../../shared/middleware/authentication.js';
import { validateStay } from '../booking-management/service.js';
import { ApplicationEvent, publish } from '../../shared/events/application-events.js';
import { asyncRoute, hotelQuery, publicHotelFields } from '../../shared/http.js';
import { validateBigIntId } from '../../shared/validation.js';
import { managerHotel } from './service.js';

const router = express.Router();
router.param('id', validateBigIntId);

router.get('/api/hotels', asyncRoute(async (req, res) => {
  const { destination = '', checkIn, checkOut, guests } = req.query;
  if ((checkIn || checkOut) && validateStay({ checkIn, checkOut, guests: guests || 1, capacity: Number.MAX_SAFE_INTEGER })) {
    return res.status(400).json({ error: validateStay({ checkIn, checkOut, guests: guests || 1, capacity: Number.MAX_SAFE_INTEGER }) });
  }
  let sql = `${hotelQuery} WHERE h.status='APPROVED' AND ($1='' OR h.city ILIKE '%' || $1 || '%' OR h.name ILIKE '%' || $1 || '%')`;
  const params = [String(destination)];
  if (checkIn && checkOut && guests) {
    sql += ` AND EXISTS (
      SELECT 1 FROM rooms r JOIN room_types rt2 ON rt2.id=r.room_type_id
      WHERE r.hotel_id=h.id AND r.is_active AND rt2.capacity >= $4
      AND NOT EXISTS (
        SELECT 1 FROM room_availability ra WHERE ra.room_id=r.id
        AND ra.date >= $2::date AND ra.date < $3::date AND ra.is_available=FALSE
      )
      AND NOT EXISTS (
        SELECT 1 FROM bookings b WHERE b.room_id=r.id
        AND b.status IN ('PENDING','CONFIRMED')
        AND (b.status='CONFIRMED' OR b.expires_at > now())
        AND daterange(b.check_in,b.check_out,'[)') && daterange($2::date,$3::date,'[)')
      )
    )`;
    params.push(checkIn, checkOut, Number(guests));
  }
  sql += ' GROUP BY h.id ORDER BY h.rating DESC, h.name';
  const { rows } = await repository.query(sql, params);
  res.json({ hotels: rows });
}));

router.get('/api/hotels/mine', authenticate, allow('HOTEL_MANAGER'), asyncRoute(async (req, res) => {
  const { rows } = await repository.query(`${hotelQuery} WHERE h.manager_id=$1 GROUP BY h.id`, [req.user.sub]);
  res.json({ hotel: rows[0] || null });
}));

router.post('/api/hotels/applications', authenticate, allow('CUSTOMER'), asyncRoute(async (req, res) => {
  const { name, city, country = 'United States', address = '', description = '', imageUrl = '' } = req.body || {};
  if (typeof name !== 'string' || !name.trim() || typeof city !== 'string' || !city.trim()) {
    return res.status(400).json({ error: 'Hotel name and city are required' });
  }
  if (![country, address, description, imageUrl].every((value) => typeof value === 'string')) {
    return res.status(400).json({ error: 'Hotel details must be text' });
  }

  const client = await repository.connect();
  try {
    await client.query('BEGIN');
    const applicant = await client.query(
      'SELECT role,is_active FROM users WHERE id=$1 FOR UPDATE',
      [req.user.sub]
    );
    if (applicant.rows[0]?.role !== 'CUSTOMER' || !applicant.rows[0]?.is_active) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Only active customer accounts can apply to register a hotel' });
    }

    const { rows: existing } = await client.query(
      "SELECT id FROM hotels WHERE applicant_id=$1 AND status='PENDING' LIMIT 1",
      [req.user.sub]
    );
    if (existing[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'You already have a hotel application awaiting review' });
    }

    const { rows } = await client.query(
      `INSERT INTO hotels (applicant_id,name,city,country,address,description,image_url,status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'PENDING') RETURNING *`,
      [req.user.sub, name.trim(), city.trim(), country.trim(), address.trim(), description.trim(), imageUrl.trim()]
    );
    const hotel = rows[0];
    await publish(ApplicationEvent.HOTEL_SUBMITTED, {
      actorId: req.user.sub,
      applicantId: req.user.sub,
      hotelId: hotel.id,
      name: hotel.name,
      city: hotel.city
    }, { database: client });
    await client.query('COMMIT');
    res.status(201).json({ application: hotel });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505' && error.constraint === 'hotels_pending_applicant_uidx') {
      return res.status(409).json({ error: 'You already have a hotel application awaiting review' });
    }
    if (error.code === '23505' && error.constraint === 'hotels_name_city_key') {
      return res.status(409).json({ error: 'A hotel with this name already exists in that city' });
    }
    throw error;
  } finally {
    client.release();
  }
}));

router.get('/api/hotels/applications/mine', authenticate, allow('CUSTOMER'), asyncRoute(async (req, res) => {
  const { rows } = await repository.query(
    `SELECT id,name,city,country,address,description,status,rejection_reason,created_at,reviewed_at
     FROM hotels WHERE applicant_id=$1 ORDER BY created_at DESC`,
    [req.user.sub]
  );
  res.json({ applications: rows });
}));

router.get('/api/hotels/:id', asyncRoute(async (req, res) => {
  const { rows } = await repository.query(`${hotelQuery} WHERE h.id=$1 AND h.status='APPROVED' GROUP BY h.id`, [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Hotel not found' });
  res.json({ hotel: rows[0] });
}));

router.post('/api/hotels', authenticate, allow('HOTEL_MANAGER'), asyncRoute(async (req, res) => {
  const { name, city, country = 'United States', address = '', description = '', imageUrl = '' } = req.body || {};
  if (!name?.trim() || !city?.trim()) return res.status(400).json({ error: 'Hotel name and city are required' });
  const client = await repository.connect();
  try {
    await client.query('BEGIN');
    const existing = await managerHotel(req.user.sub, client);
    if (existing) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This manager already has an assigned hotel' });
    }
    const { rows } = await client.query(
      `INSERT INTO hotels (manager_id,name,city,country,address,description,image_url,status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'PENDING') RETURNING *`,
      [req.user.sub, name.trim(), city.trim(), country.trim(), address.trim(), description.trim(), imageUrl.trim()]
    );
    await publish(ApplicationEvent.HOTEL_SUBMITTED, {
      actorId: req.user.sub,
      applicantId: req.user.sub,
      hotelId: rows[0].id,
      name: rows[0].name,
      city: rows[0].city
    }, { database: client });
    await client.query('COMMIT');
    res.status(201).json({ hotel: rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505' && error.constraint === 'hotels_manager_id_key') {
      return res.status(409).json({ error: 'This manager already has an assigned hotel' });
    }
    throw error;
  } finally {
    client.release();
  }
}));

router.patch('/api/hotels/:id', authenticate, allow('HOTEL_MANAGER'), asyncRoute(async (req, res) => {
  const hotel = await managerHotel(req.user.sub);
  if (!hotel || String(hotel.id) !== req.params.id) return res.status(404).json({ error: 'Hotel not found' });
  const { name, city, address, description, imageUrl } = req.body || {};
  const { rows } = await repository.query(
    `UPDATE hotels SET name=COALESCE($1,name),city=COALESCE($2,city),address=COALESCE($3,address),
     description=COALESCE($4,description),image_url=COALESCE($5,image_url) WHERE id=$6 RETURNING *`,
    [name?.trim() || null, city?.trim() || null, address?.trim() || null, description?.trim() || null, imageUrl?.trim() || null, hotel.id]
  );
  res.json({ hotel: rows[0] });
}));

router.patch('/api/hotels/:id/approve', authenticate, allow('ADMIN'), asyncRoute(async (req, res) => {
  const client = await repository.connect();
  try {
    await client.query('BEGIN');
    const pending = await client.query(
      "SELECT * FROM hotels WHERE id=$1 AND status='PENDING' FOR UPDATE",
      [req.params.id]
    );
    if (!pending.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Pending hotel not found' });
    }
    const application = pending.rows[0];
    let managerId = application.manager_id;
    if (application.applicant_id && !managerId) {
      const assigned = await client.query(
        `UPDATE users SET role='HOTEL_MANAGER'
         WHERE id=$1 AND role='CUSTOMER' AND is_active=TRUE RETURNING id`,
        [application.applicant_id]
      );
      if (!assigned.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'The applicant is no longer an active customer and cannot be assigned as a manager' });
      }
      managerId = assigned.rows[0].id;
    }
    const result = await client.query(
      `UPDATE hotels SET manager_id=COALESCE(manager_id,$2),status='APPROVED',
         rejection_reason=NULL,reviewed_at=now()
       WHERE id=$1 RETURNING *`,
      [application.id, managerId]
    );
    const hotel = result.rows[0];
    await publish(ApplicationEvent.HOTEL_APPROVED, {
      actorId: req.user.sub,
      hotelId: hotel.id,
      managerId,
      name: hotel.name
    }, { database: client });
    await client.query('COMMIT');
    res.json({ hotel });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

router.patch('/api/hotels/:id/reject', authenticate, allow('ADMIN'), asyncRoute(async (req, res) => {
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!reason || reason.length > 1000) {
    return res.status(400).json({ error: 'Provide a rejection reason of at most 1000 characters' });
  }
  const client = await repository.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      "UPDATE hotels SET status='REJECTED',rejection_reason=$2,reviewed_at=now() WHERE id=$1 AND status='PENDING' RETURNING *",
      [req.params.id, reason]
    );
    if (!result.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Pending hotel not found' });
    }
    const hotel = result.rows[0];
    await publish(ApplicationEvent.HOTEL_REJECTED, {
      actorId: req.user.sub,
      hotelId: hotel.id,
      managerId: hotel.manager_id,
      applicantId: hotel.applicant_id,
      name: hotel.name,
      reason
    }, { database: client });
    await client.query('COMMIT');
    res.json({ hotel });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

router.get('/api/admin/hotels', authenticate, allow('ADMIN'), asyncRoute(async (_req, res) => {
  const status = typeof _req.query.status === 'string' ? _req.query.status.toUpperCase() : '';
  const search = typeof _req.query.search === 'string' ? _req.query.search.trim().slice(0, 100) : '';
  if (status && !['PENDING', 'APPROVED', 'REJECTED'].includes(status)) {
    return res.status(400).json({ error: 'Invalid hotel status filter' });
  }
  const params = [];
  const filters = [];
  if (status) {
    params.push(status);
    filters.push(`h.status=$${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    filters.push(`(h.name ILIKE $${params.length} OR h.city ILIKE $${params.length}
      OR applicant.name ILIKE $${params.length} OR applicant.email ILIKE $${params.length}
      OR manager.name ILIKE $${params.length} OR manager.email ILIKE $${params.length})`);
  }
  const { rows } = await repository.query(
    `SELECT ${publicHotelFields},h.applicant_id,h.rejection_reason,h.reviewed_at,
       COALESCE(manager.name,applicant.name) AS manager_name,
       COALESCE(manager.email,applicant.email) AS manager_email,
       applicant.name AS applicant_name,applicant.email AS applicant_email
     FROM hotels h
     LEFT JOIN users manager ON manager.id=h.manager_id
     LEFT JOIN users applicant ON applicant.id=h.applicant_id
     ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
     ORDER BY h.created_at DESC LIMIT 500`,
    params
  );
  res.json({ hotels: rows });
}));

router.get('/api/admin/hotels/:id', authenticate, allow('ADMIN'), asyncRoute(async (req, res) => {
  const { rows } = await repository.query(
    `SELECT h.*,COALESCE(manager.name,applicant.name) AS manager_name,
       COALESCE(manager.email,applicant.email) AS manager_email,
       applicant.name AS applicant_name,applicant.email AS applicant_email,
       COALESCE((SELECT json_agg(json_build_object(
         'id',rt.id,'name',rt.name,'description',rt.description,'capacity',rt.capacity,
         'price',rt.price,'amenities',rt.amenities,'units',
         (SELECT count(*)::int FROM rooms r WHERE r.room_type_id=rt.id)
       ) ORDER BY rt.name) FROM room_types rt WHERE rt.hotel_id=h.id),'[]') AS room_types
     FROM hotels h
     LEFT JOIN users manager ON manager.id=h.manager_id
     LEFT JOIN users applicant ON applicant.id=h.applicant_id
     WHERE h.id=$1`,
    [req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Hotel not found' });
  res.json({ hotel: rows[0] });
}));

export default router;
