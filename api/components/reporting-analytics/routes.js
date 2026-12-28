import express from 'express';
import { randomUUID } from 'node:crypto';
import { repository } from './repository.js';
import { allow, authenticate } from '../../shared/middleware/authentication.js';
import { asyncRoute, publicHotelFields } from '../../shared/http.js';
import { bookingReportScope } from './service.js';
import { managerHotel } from '../hotel-management/service.js';
import { ApplicationEvent, publish } from '../../shared/events/application-events.js';
import { isValidBigIntId, validateBigIntId } from '../../shared/validation.js';

const router = express.Router();
router.param('id', validateBigIntId);

router.get('/api/dashboard', authenticate, allow('HOTEL_MANAGER', 'ADMIN'), asyncRoute(async (req, res) => {
  if (req.user.role === 'ADMIN') {
    const [counts, paymentSummary, pending, activity] = await Promise.all([
      repository.query(`SELECT
        (SELECT count(*)::int FROM users) AS users,
        (SELECT count(*)::int FROM users WHERE role='CUSTOMER') AS customers,
        (SELECT count(*)::int FROM users WHERE role='HOTEL_MANAGER') AS managers,
        (SELECT count(*)::int FROM users WHERE role='ADMIN') AS admins,
        (SELECT count(*)::int FROM users WHERE is_active) AS active_users,
        (SELECT count(*)::int FROM hotels) AS hotels,
        (SELECT count(*)::int FROM hotels WHERE status='PENDING') AS pending_hotels,
        (SELECT count(*)::int FROM hotels WHERE status='APPROVED') AS approved_hotels,
        (SELECT count(*)::int FROM hotels WHERE status='REJECTED') AS rejected_hotels,
        (SELECT count(*)::int FROM bookings) AS bookings,
        (SELECT count(*)::int FROM bookings WHERE status='CONFIRMED') AS confirmed_bookings,
        (SELECT count(*)::int FROM bookings WHERE status='PENDING') AS pending_bookings,
        (SELECT count(*)::int FROM bookings WHERE status='CANCELLED') AS cancelled_bookings,
        (SELECT count(*)::int FROM bookings WHERE status='EXPIRED') AS expired_bookings`),
      repository.query(`SELECT
        count(*)::int AS total_count,
        count(*) FILTER (WHERE status='PENDING')::int AS pending_count,
        count(*) FILTER (WHERE status='SUCCEEDED')::int AS succeeded_count,
        count(*) FILTER (WHERE status='FAILED')::int AS failed_count,
        count(*) FILTER (WHERE status='REFUNDED')::int AS refunded_count,
        count(*) FILTER (WHERE status='REFUND_REQUIRED')::int AS refund_required_count,
        COALESCE(sum(amount) FILTER (WHERE status='SUCCEEDED'),0) AS succeeded_amount,
        COALESCE(sum(amount) FILTER (WHERE status='PENDING'),0) AS pending_amount,
        COALESCE(sum(amount) FILTER (WHERE status='REFUNDED'),0) AS refunded_amount,
        COALESCE(sum(amount) FILTER (WHERE status='REFUND_REQUIRED'),0) AS refund_required_amount
        FROM payments`),
      repository.query(`SELECT ${publicHotelFields},h.applicant_id,
        COALESCE(manager.name,applicant.name) AS manager_name,
        COALESCE(manager.email,applicant.email) AS manager_email
        FROM hotels h LEFT JOIN users manager ON manager.id=h.manager_id
        LEFT JOIN users applicant ON applicant.id=h.applicant_id
        WHERE h.status='PENDING' ORDER BY h.created_at LIMIT 10`),
      repository.query(`SELECT a.*,u.name AS actor_name FROM audit_logs a
        LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.created_at DESC LIMIT 8`)
    ]);
    return res.json({
      role: 'ADMIN',
      stats: { ...counts.rows[0], revenue: paymentSummary.rows[0].succeeded_amount },
      paymentSummary: paymentSummary.rows[0],
      pendingHotels: pending.rows,
      activity: activity.rows
    });
  }
  const hotel = await managerHotel(req.user.sub);
  if (!hotel) return res.json({ role: 'HOTEL_MANAGER', hotel: null, stats: {}, bookings: [] });
  const [stats, bookings, rooms] = await Promise.all([
    repository.query(
      `SELECT count(b.id)::int AS reservations,
        count(b.id) FILTER (WHERE b.status='CONFIRMED')::int AS confirmed,
        COALESCE(sum(b.total) FILTER (WHERE b.status='CONFIRMED'),0) AS revenue
       FROM bookings b JOIN rooms r ON r.id=b.room_id WHERE r.hotel_id=$1`,
      [hotel.id]
    ),
    repository.query(
      `SELECT b.*,u.name AS customer_name,rt.name AS room_type,r.room_number
       FROM bookings b JOIN rooms r ON r.id=b.room_id JOIN room_types rt ON rt.id=r.room_type_id
       JOIN users u ON u.id=b.customer_id WHERE r.hotel_id=$1 ORDER BY b.created_at DESC LIMIT 10`,
      [hotel.id]
    ),
    repository.query('SELECT count(*)::int AS count FROM rooms WHERE hotel_id=$1 AND is_active', [hotel.id])
  ]);
  res.json({ role: 'HOTEL_MANAGER', hotel, stats: { ...stats.rows[0], rooms: rooms.rows[0].count }, bookings: bookings.rows });
}));

router.get('/api/admin/users', authenticate, allow('ADMIN'), asyncRoute(async (_req, res) => {
  const search = typeof _req.query.search === 'string' ? _req.query.search.trim().slice(0, 100) : '';
  const role = typeof _req.query.role === 'string' ? _req.query.role.toUpperCase() : '';
  const active = typeof _req.query.active === 'string' ? _req.query.active : '';
  if (role && !['CUSTOMER', 'HOTEL_MANAGER', 'ADMIN'].includes(role)) {
    return res.status(400).json({ error: 'Invalid user role filter' });
  }
  if (active && !['true', 'false'].includes(active)) {
    return res.status(400).json({ error: 'Invalid account status filter' });
  }
  const params = [];
  const filters = [];
  if (search) {
    params.push(`%${search}%`);
    filters.push(`(u.name ILIKE $${params.length} OR u.email ILIKE $${params.length})`);
  }
  if (role) {
    params.push(role);
    filters.push(`u.role=$${params.length}`);
  }
  if (active) {
    params.push(active === 'true');
    filters.push(`u.is_active=$${params.length}`);
  }
  const { rows } = await repository.query(
    `SELECT u.id,u.name,u.email,u.role,u.is_active,u.created_at,
       (SELECT count(*)::int FROM bookings b WHERE b.customer_id=u.id) AS bookings,
       (SELECT count(*)::int FROM hotels h WHERE h.manager_id=u.id) AS managed_hotels
     FROM users u ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
     ORDER BY u.created_at DESC LIMIT 500`,
    params
  );
  res.json({ users: rows });
}));

router.get('/api/admin/users/:id', authenticate, allow('ADMIN'), asyncRoute(async (req, res) => {
  const userResult = await repository.query(
    `SELECT u.id,u.name,u.email,u.role,u.is_active,u.created_at,
       (SELECT count(*)::int FROM bookings b WHERE b.customer_id=u.id) AS bookings,
       (SELECT json_build_object('id',h.id,'name',h.name,'status',h.status)
        FROM hotels h WHERE h.manager_id=u.id LIMIT 1) AS managed_hotel,
       (SELECT json_agg(json_build_object('id',h.id,'name',h.name,'status',h.status,'rejection_reason',h.rejection_reason)
          ORDER BY h.created_at DESC)
        FROM hotels h WHERE h.applicant_id=u.id) AS hotel_applications
     FROM users u WHERE u.id=$1`,
    [req.params.id]
  );
  if (!userResult.rows[0]) return res.status(404).json({ error: 'User not found' });
  const { rows: bookings } = await repository.query(
    `SELECT b.id,b.reference,b.status,b.check_in,b.check_out,b.total,h.name AS hotel_name
     FROM bookings b JOIN rooms r ON r.id=b.room_id JOIN hotels h ON h.id=r.hotel_id
     WHERE b.customer_id=$1 ORDER BY b.created_at DESC LIMIT 20`,
    [req.params.id]
  );
  const { rows: activity } = await repository.query(
    `SELECT a.id,a.action,a.entity,a.entity_id,a.metadata,a.created_at
     FROM audit_logs a WHERE (a.entity='USER' AND a.entity_id=$1) OR a.actor_id=$1
     ORDER BY a.created_at DESC LIMIT 50`,
    [req.params.id]
  );
  res.json({ user: userResult.rows[0], bookings, activity });
}));

router.get('/api/admin/settings', authenticate, allow('ADMIN'), (_req, res) => {
  const chapaEnabled = (process.env.PAYMENT_PROVIDER || 'mock').trim().toLowerCase() === 'chapa';
  res.json({
    settings: {
      environment: process.env.NODE_ENV || 'development',
      paymentProvider: chapaEnabled ? 'Chapa Hosted Checkout' : 'GrandStay Mock Provider',
      paymentMode: chapaEnabled
        ? `Chapa ${process.env.CHAPA_MODE || 'test'} mode; server-side verification required`
        : 'simulated; no card details or real money are processed',
      currency: 'ETB',
      reservationHoldMinutes: 10,
      database: 'PostgreSQL',
      roles: ['CUSTOMER', 'HOTEL_MANAGER', 'ADMIN']
    }
  });
});

router.patch('/api/admin/users/:id/role', authenticate, allow('ADMIN'), asyncRoute(async (req, res) => {
  const { role } = req.body || {};
  if (!['CUSTOMER', 'HOTEL_MANAGER', 'ADMIN'].includes(role)) return res.status(400).json({ error: 'Invalid role' });
  if (role === 'HOTEL_MANAGER') {
    return res.status(409).json({ error: 'Hotel manager access is granted only when an administrator approves a hotel application' });
  }
  const client = await repository.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', [713842, 3]);
    const current = await client.query('SELECT id,name,email,role,is_active FROM users WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!current.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'User not found' });
    }
    const user = current.rows[0];
    if (user.role === role) {
      await client.query('ROLLBACK');
      return res.json({ user });
    }
    if (user.role === 'HOTEL_MANAGER') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Reassign or close the manager’s hotel before changing this role' });
    }
    if (user.role === 'ADMIN' && user.is_active && role !== 'ADMIN') {
      const remaining = await client.query("SELECT count(*)::int AS count FROM users WHERE role='ADMIN' AND is_active AND id<>$1", [user.id]);
      if (remaining.rows[0].count === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'The last active administrator cannot be demoted' });
      }
    }
    const updated = await client.query('UPDATE users SET role=$1 WHERE id=$2 RETURNING id,name,email,role,is_active', [role, req.params.id]);
    await publish(ApplicationEvent.ADMIN_USER_ROLE_UPDATED, {
      actorId: req.user.sub,
      userId: user.id,
      previousRole: user.role,
      newRole: role,
      eventKey: `admin-user-role:${user.id}:${user.role}:${role}:${randomUUID()}`
    }, { database: client });
    await client.query('COMMIT');
    res.json({ user: updated.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23503') return res.status(409).json({ error: 'An assigned hotel manager cannot change roles until their hotel is reassigned' });
    throw error;
  } finally {
    client.release();
  }
}));

router.patch('/api/admin/users/:id/status', authenticate, allow('ADMIN'), asyncRoute(async (req, res) => {
  const { isActive } = req.body || {};
  if (typeof isActive !== 'boolean') return res.status(400).json({ error: 'isActive must be true or false' });
  const client = await repository.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', [713842, 3]);
    const current = await client.query('SELECT id,name,email,role,is_active FROM users WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!current.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'User not found' });
    }
    const user = current.rows[0];
    if (user.is_active === isActive) {
      await client.query('ROLLBACK');
      return res.json({ user });
    }
    if (user.role === 'ADMIN' && user.is_active && !isActive) {
      const remaining = await client.query("SELECT count(*)::int AS count FROM users WHERE role='ADMIN' AND is_active AND id<>$1", [user.id]);
      if (remaining.rows[0].count === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'The last active administrator cannot be deactivated' });
      }
    }
    const updated = await client.query('UPDATE users SET is_active=$1 WHERE id=$2 RETURNING id,name,email,role,is_active', [isActive, req.params.id]);
    await publish(ApplicationEvent.ADMIN_USER_STATUS_UPDATED, {
      actorId: req.user.sub,
      userId: user.id,
      isActive,
      eventKey: `admin-user-status:${user.id}:${isActive}:${randomUUID()}`
    }, { database: client });
    await client.query('COMMIT');
    res.json({ user: updated.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

router.get('/api/admin/bookings', authenticate, allow('ADMIN'), asyncRoute(async (req, res) => {
  const { search = '', status = '', hotelId = '', from = '', to = '', paymentStatus = '' } = req.query;
  const bookingStatuses = ['PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED'];
  const paymentStatuses = ['PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'INCOMPLETE', 'BLOCKED', 'REFUNDED', 'REFUND_REQUIRED', 'UNPAID'];
  const validDate = (value) => {
    if (!value) return true;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  if ((status && !bookingStatuses.includes(status)) || (paymentStatus && !paymentStatuses.includes(paymentStatus))
    || (hotelId && !isValidBigIntId(hotelId)) || !validDate(from) || !validDate(to) || (from && to && from > to)) {
    return res.status(400).json({ error: 'Invalid booking filter' });
  }
  const params = [];
  const filters = [];
  const add = (value, expression, transform = (item) => item) => {
    if (!value) return;
    params.push(transform(value));
    filters.push(expression.replace('?', `$${params.length}`));
  };
  const normalizedSearch = typeof search === 'string' ? search.trim().slice(0, 100) : '';
  if (normalizedSearch) {
    params.push(`%${normalizedSearch}%`);
    const parameter = `$${params.length}`;
    filters.push(`(b.reference ILIKE ${parameter} OR customer.name ILIKE ${parameter}
      OR customer.email ILIKE ${parameter} OR h.name ILIKE ${parameter})`);
  }
  add(status, 'b.status=?');
  add(hotelId, 'h.id=?');
  add(from, 'b.check_in >= ?');
  add(to, 'b.check_in <= ?');
  if (paymentStatus) {
    params.push(paymentStatus);
    filters.push(`COALESCE(latest_payment.status,'UNPAID')=$${params.length}`);
  }
  const { rows } = await repository.query(
    `SELECT b.id,b.reference,b.status,b.check_in,b.check_out,b.guests,b.total,b.created_at,
       customer.id AS customer_id,customer.name AS customer_name,customer.email AS customer_email,
       h.id AS hotel_id,h.name AS hotel_name,rt.name AS room_type,r.room_number,
       COALESCE(latest_payment.status,'UNPAID') AS payment_status,latest_payment.amount AS payment_amount
     FROM bookings b JOIN users customer ON customer.id=b.customer_id
     JOIN rooms r ON r.id=b.room_id JOIN room_types rt ON rt.id=r.room_type_id
     JOIN hotels h ON h.id=r.hotel_id
     LEFT JOIN LATERAL (
       SELECT p.status,p.amount FROM payments p WHERE p.booking_id=b.id
       ORDER BY p.created_at DESC,p.id DESC LIMIT 1
     ) latest_payment ON TRUE
     ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
     ORDER BY b.created_at DESC LIMIT 500`,
    params
  );
  res.json({ bookings: rows });
}));

router.get('/api/admin/reports', authenticate, allow('ADMIN'), asyncRoute(async (_req, res) => {
  const [bookingsByMonth, registrationsByMonth, hotelPerformance, hotelApprovals, paymentSummary] = await Promise.all([
    repository.query(`SELECT to_char(date_trunc('month',created_at),'YYYY-MM') AS month,
      count(*)::int AS bookings,count(*) FILTER (WHERE status='CONFIRMED')::int AS confirmed,
      COALESCE(sum(total) FILTER (WHERE status='CONFIRMED'),0) AS confirmed_booking_total
      FROM bookings WHERE created_at >= date_trunc('month',now()) - interval '11 months'
      GROUP BY 1 ORDER BY 1`),
    repository.query(`SELECT to_char(date_trunc('month',created_at),'YYYY-MM') AS month,
      count(*) FILTER (WHERE role='CUSTOMER')::int AS customers,
      count(*) FILTER (WHERE role='HOTEL_MANAGER')::int AS managers,
      count(*) FILTER (WHERE role='ADMIN')::int AS admins
      FROM users WHERE created_at >= date_trunc('month',now()) - interval '11 months'
      GROUP BY 1 ORDER BY 1`),
    repository.query(`SELECT h.id,h.name,h.city,h.status,
      COALESCE((SELECT count(*)::int FROM bookings b JOIN rooms r ON r.id=b.room_id WHERE r.hotel_id=h.id),0) AS bookings,
      COALESCE((SELECT count(*)::int FROM bookings b JOIN rooms r ON r.id=b.room_id WHERE r.hotel_id=h.id AND b.status='CONFIRMED'),0) AS confirmed_bookings,
      COALESCE((SELECT sum(p.amount) FROM payments p JOIN bookings b ON b.id=p.booking_id JOIN rooms r ON r.id=b.room_id
        WHERE r.hotel_id=h.id AND p.status='SUCCEEDED'),0) AS revenue
      FROM hotels h ORDER BY revenue DESC,h.name LIMIT 100`),
    repository.query(`SELECT count(*) FILTER (WHERE status='PENDING')::int AS pending,
      count(*) FILTER (WHERE status='APPROVED')::int AS approved,
      count(*) FILTER (WHERE status='REJECTED')::int AS rejected FROM hotels`),
    repository.query(`SELECT count(*)::int AS total_count,
      count(*) FILTER (WHERE status='PENDING')::int AS pending_count,
      count(*) FILTER (WHERE status='SUCCEEDED')::int AS succeeded_count,
      count(*) FILTER (WHERE status='FAILED')::int AS failed_count,
      count(*) FILTER (WHERE status='REFUNDED')::int AS refunded_count,
      count(*) FILTER (WHERE status='REFUND_REQUIRED')::int AS refund_required_count,
      COALESCE(sum(amount) FILTER (WHERE status='SUCCEEDED'),0) AS succeeded_amount,
      COALESCE(sum(amount) FILTER (WHERE status='PENDING'),0) AS pending_amount,
      COALESCE(sum(amount) FILTER (WHERE status='REFUNDED'),0) AS refunded_amount,
      COALESCE(sum(amount) FILTER (WHERE status='REFUND_REQUIRED'),0) AS refund_required_amount
      FROM payments`)
  ]);
  res.json({
    bookingsByMonth: bookingsByMonth.rows,
    registrationsByMonth: registrationsByMonth.rows,
    hotelPerformance: hotelPerformance.rows,
    hotelApprovals: hotelApprovals.rows[0],
    paymentSummary: paymentSummary.rows[0]
  });
}));

router.get('/api/reports/bookings', authenticate, allow('HOTEL_MANAGER', 'ADMIN'), asyncRoute(async (req, res) => {
  const scope = await bookingReportScope(req.user.role, req.user.sub);
  if (!scope) return res.json({ bookings: [] });
  const { rows } = await repository.query(
    `SELECT b.reference,b.check_in,b.check_out,b.status,b.total,h.name AS hotel_name,u.name AS guest_name
     FROM bookings b JOIN rooms r ON r.id=b.room_id JOIN hotels h ON h.id=r.hotel_id
     JOIN users u ON u.id=b.customer_id ${scope.where} ORDER BY b.created_at DESC LIMIT 500`,
    scope.params
  );
  res.json({ bookings: rows });
}));

router.get('/api/admin/activity', authenticate, allow('ADMIN'), asyncRoute(async (_req, res) => {
  const { rows } = await repository.query(
    'SELECT a.*,u.name AS actor_name FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.created_at DESC LIMIT 200'
  );
  res.json({ activity: rows });
}));

export default router;
