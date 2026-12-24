import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, copyFile, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { pool } from './db.js';
import { runMigrations } from './shared/database/migrate.js';

if (process.env.INTEGRATION_TESTS_ENABLED !== 'true' || !/grandstay_test/.test(process.env.DATABASE_URL || '')) {
  throw new Error('Integration tests require the isolated grandstay_test database from docker-compose.integration.yml.');
}

const apiUrl = 'http://127.0.0.1:4000/api';
const dateOffset = (days) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

async function request(path, { token, method = 'GET', body } = {}) {
  const response = await fetch(`${apiUrl}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await response.json();
  return { status: response.status, data };
}

test('isolated customer, manager, room calendar, and admin integration workflow', async (t) => {
  const seededCounts = await pool.query(
    `SELECT
       (SELECT count(*)::int FROM users WHERE email = ANY($1::text[])) AS users,
       (SELECT count(*)::int FROM hotels WHERE name = ANY($2::text[])) AS hotels,
       (SELECT count(*)::int FROM room_types rt JOIN hotels h ON h.id=rt.hotel_id WHERE h.name = ANY($2::text[])) AS room_types,
       (SELECT count(*)::int FROM rooms r JOIN hotels h ON h.id=r.hotel_id WHERE h.name = ANY($2::text[])) AS rooms,
       (SELECT count(*)::int FROM bookings WHERE reference = ANY($3::text[])) AS bookings,
       (SELECT count(*)::int FROM payments WHERE provider_reference = ANY($4::text[])) AS payments,
       (SELECT count(*)::int FROM notifications WHERE title = ANY($5::text[])) AS notifications,
       (SELECT count(*)::int FROM audit_logs WHERE action='DEMO_DATA_SEEDED' AND entity='PLATFORM') AS seed_audits`,
    [
      ['admin@grandstay.test', 'manager@grandstay.test', 'manager2@grandstay.test', 'guest@grandstay.test', 'guest2@grandstay.test', 'guest3@grandstay.test'],
      ['The Harborview Grand', 'Alpine Crest Lodge', 'Azure Bay Resort'],
      [`GS-${new Date().getUTCFullYear()}-1001`, `GS-${new Date().getUTCFullYear()}-1002`],
      [`MOCK-SEED-GS-${new Date().getUTCFullYear()}-1001`, `MOCK-SEED-GS-${new Date().getUTCFullYear()}-1002`],
      ['Booking confirmed', 'Upcoming reservation', 'Reservation cancelled', 'Platform seed ready']
    ]
  );
  assert.deepEqual(seededCounts.rows[0], {
    users: 6,
    hotels: 3,
    room_types: 9,
    rooms: 27,
    bookings: 2,
    payments: 2,
    notifications: 3,
    seed_audits: 0
  });

  const baselineDatabase = 'grandstay_baseline_test';
  let baselineDatabaseCreated = false;
  const baselineUrl = new URL(process.env.DATABASE_URL);
  baselineUrl.pathname = `/${baselineDatabase}`;
  const baselinePool = new pg.Pool({
    connectionString: baselineUrl.toString(),
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined
  });
  try {
    await pool.query(`CREATE DATABASE ${baselineDatabase}`);
    baselineDatabaseCreated = true;
    const migrationsDirectory = fileURLToPath(new URL('./migrations/', import.meta.url));
    const initialSchema = await readFile(path.join(migrationsDirectory, '001_initial_schema.sql'), 'utf8');
    await baselinePool.query(initialSchema);
    await baselinePool.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ('Preserved Legacy User', 'preserved@grandstay.test', 'test-hash', 'CUSTOMER')`
    );

    await runMigrations({ databasePool: baselinePool });
    const baselineRows = await baselinePool.query(
      `SELECT (SELECT count(*)::int FROM users WHERE email='preserved@grandstay.test') AS preserved_users,
              (SELECT array_agg(filename ORDER BY filename) FROM schema_migrations) AS migrations`
    );
    assert.equal(baselineRows.rows[0].preserved_users, 1);
    assert.deepEqual(baselineRows.rows[0].migrations, [
      '001_initial_schema.sql',
      '002_recent_activity_indexes.sql',
      '003_secure_hotel_onboarding_admin.sql'
    ]);
    await runMigrations({ databasePool: baselinePool });
    const rerunBaseline = await baselinePool.query(
      `SELECT count(*)::int AS preserved_users FROM users WHERE email='preserved@grandstay.test'`
    );
    assert.equal(rerunBaseline.rows[0].preserved_users, 1);
  } finally {
    await baselinePool.end();
    if (baselineDatabaseCreated) await pool.query(`DROP DATABASE ${baselineDatabase}`);
  }

  const migrationRecords = await pool.query('SELECT filename FROM schema_migrations ORDER BY filename');
  assert.deepEqual(migrationRecords.rows.map((row) => row.filename), [
    '001_initial_schema.sql',
    '002_recent_activity_indexes.sql',
    '003_secure_hotel_onboarding_admin.sql'
  ]);

  await runMigrations();
  const rerunRecords = await pool.query('SELECT filename FROM schema_migrations ORDER BY filename');
  assert.deepEqual(rerunRecords.rows, migrationRecords.rows);

  const migrationsDirectory = fileURLToPath(new URL('./migrations/', import.meta.url));
  const temporaryMigrations = await mkdtemp(path.join(os.tmpdir(), 'grandstay-migrations-'));
  try {
    for (const fileName of await readdir(migrationsDirectory)) {
      if (fileName.endsWith('.sql')) {
        await copyFile(path.join(migrationsDirectory, fileName), path.join(temporaryMigrations, fileName));
      }
    }
    await writeFile(
      path.join(temporaryMigrations, '004_test_failure.sql'),
      'CREATE TABLE migration_rollback_probe (id integer); SELECT 1 / 0;'
    );

    await assert.rejects(
      runMigrations({ databasePool: pool, directory: temporaryMigrations }),
      /004_test_failure\.sql failed and was rolled back/
    );
    const rollbackResult = await pool.query(
      `SELECT to_regclass('public.migration_rollback_probe') AS probe,
              EXISTS (SELECT 1 FROM schema_migrations WHERE filename='004_test_failure.sql') AS recorded`
    );
    assert.equal(rollbackResult.rows[0].probe, null);
    assert.equal(rollbackResult.rows[0].recorded, false);
  } finally {
    await rm(temporaryMigrations, { recursive: true, force: true });
  }

  const incompleteDatabase = 'grandstay_incomplete_test';
  let incompleteDatabaseCreated = false;
  const incompleteUrl = new URL(process.env.DATABASE_URL);
  incompleteUrl.pathname = `/${incompleteDatabase}`;
  const incompletePool = new pg.Pool({
    connectionString: incompleteUrl.toString(),
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined
  });
  try {
    await pool.query(`CREATE DATABASE ${incompleteDatabase}`);
    incompleteDatabaseCreated = true;
    await incompletePool.query('CREATE TABLE users (id BIGINT PRIMARY KEY)');
    await assert.rejects(
      runMigrations({ databasePool: incompletePool }),
      /Existing application schema is incomplete/
    );
    const unbaselined = await incompletePool.query('SELECT count(*)::int AS count FROM schema_migrations');
    assert.equal(unbaselined.rows[0].count, 0);

    const failedStartup = spawnSync(process.execPath, ['api/server.js'], {
      cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
      env: {
        ...process.env,
        DATABASE_URL: incompleteUrl.toString(),
        PORT: '0'
      },
      encoding: 'utf8',
      timeout: 15000
    });
    assert.notEqual(failedStartup.status, 0, failedStartup.stdout + failedStartup.stderr);
    assert.match(failedStartup.stdout + failedStartup.stderr, /Existing application schema is incomplete/);
    assert.doesNotMatch(failedStartup.stdout + failedStartup.stderr, /GrandStay API listening/);
  } finally {
    await incompletePool.end();
    if (incompleteDatabaseCreated) await pool.query(`DROP DATABASE ${incompleteDatabase}`);
  }

  let managerId;
  let customerId;
  let elevatedId;
  let rejectedApplicantId;
  let hotelId;
  let rejectedHotelId;
  let roomTypeId;
  t.after(async () => {
    try {
      await pool.query(
        `DELETE FROM bookings WHERE customer_id=ANY($1::bigint[])
         OR room_id IN (SELECT id FROM rooms WHERE hotel_id=ANY($2::bigint[]))`,
        [[customerId, managerId, elevatedId, rejectedApplicantId].filter(Boolean), [hotelId, rejectedHotelId].filter(Boolean)]
      );
      const hotelIds = [hotelId, rejectedHotelId].filter(Boolean);
      if (hotelIds.length) await pool.query('DELETE FROM hotels WHERE id=ANY($1::bigint[])', [hotelIds]);
      const ids = [managerId, customerId, elevatedId, rejectedApplicantId].filter(Boolean);
      if (ids.length) await pool.query('DELETE FROM users WHERE id=ANY($1::bigint[])', [ids]);
    } finally {
      await pool.end();
    }
  });

  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const managerRegistration = await request('/auth/register', {
    method: 'POST',
    body: { name: 'Integration Manager', email: `manager-${suffix}@grandstay.test`, password: 'IntegrationPass2026!', role: 'HOTEL_MANAGER' }
  });
  assert.equal(managerRegistration.status, 201);
  assert.equal(managerRegistration.data.user.role, 'CUSTOMER');
  managerId = managerRegistration.data.user.id;

  const customerRegistration = await request('/auth/register', {
    method: 'POST',
    body: { name: 'Integration Guest', email: `guest-${suffix}@grandstay.test`, password: 'IntegrationPass2026!', role: 'ADMIN' }
  });
  assert.equal(customerRegistration.status, 201);
  assert.equal(customerRegistration.data.user.role, 'CUSTOMER');
  customerId = customerRegistration.data.user.id;

  const elevatedRegistration = await request('/auth/register', {
    method: 'POST',
    body: { name: 'Integration Elevated', email: `elevated-${suffix}@grandstay.test`, password: 'IntegrationPass2026!', role: 'ADMIN' }
  });
  assert.equal(elevatedRegistration.status, 201);
  assert.equal(elevatedRegistration.data.user.role, 'CUSTOMER');
  elevatedId = elevatedRegistration.data.user.id;

  const rejectedRegistration = await request('/auth/register', {
    method: 'POST',
    body: { name: 'Rejected Applicant', email: `rejected-${suffix}@grandstay.test`, password: 'IntegrationPass2026!' }
  });
  assert.equal(rejectedRegistration.status, 201);
  rejectedApplicantId = rejectedRegistration.data.user.id;

  const adminLogin = await request('/auth/login', {
    method: 'POST',
    body: { email: 'admin@grandstay.test', password: 'GrandStay2026!' }
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token;
  const managerToken = managerRegistration.data.token;
  const customerToken = customerRegistration.data.token;

  const managerAccessBeforeApproval = await request('/rooms/mine', { token: managerToken });
  assert.equal(managerAccessBeforeApproval.status, 403);
  const submitted = await request('/hotels/applications', {
    method: 'POST',
    token: managerToken,
    body: { name: `Integration Hotel ${suffix}`, city: 'Test City', address: '1 Integration Way' }
  });
  assert.equal(submitted.status, 201);
  hotelId = submitted.data.application.id;
  const applicationStatus = await request('/hotels/applications/mine', { token: managerToken });
  assert.equal(applicationStatus.status, 200);
  assert.equal(applicationStatus.data.applications[0].status, 'PENDING');
  const duplicateApplication = await request('/hotels/applications', {
    method: 'POST', token: managerToken,
    body: { name: `Duplicate Hotel ${suffix}`, city: 'Test City' }
  });
  assert.equal(duplicateApplication.status, 409);
  const directManagerRole = await request(`/admin/users/${customerId}/role`, {
    method: 'PATCH', token: adminToken, body: { role: 'HOTEL_MANAGER' }
  });
  assert.equal(directManagerRole.status, 409);

  const rejected = await request('/hotels/applications', {
    method: 'POST', token: rejectedRegistration.data.token,
    body: { name: `Rejected Hotel ${suffix}`, city: 'Test City' }
  });
  assert.equal(rejected.status, 201);
  rejectedHotelId = rejected.data.application.id;
  const rejectedDecision = await request(`/hotels/${rejectedHotelId}/reject`, {
    method: 'PATCH', token: adminToken, body: { reason: 'Missing required operating details.' }
  });
  assert.equal(rejectedDecision.status, 200);
  const rejectedStatus = await request('/hotels/applications/mine', { token: rejectedRegistration.data.token });
  assert.equal(rejectedStatus.data.applications[0].status, 'REJECTED');
  assert.equal(rejectedStatus.data.applications[0].rejection_reason, 'Missing required operating details.');
  assert.equal((await request('/rooms/mine', { token: rejectedRegistration.data.token })).status, 403);

  const approved = await request(`/hotels/${hotelId}/approve`, { method: 'PATCH', token: adminToken, body: {} });
  assert.equal(approved.status, 200);
  assert.equal(approved.data.hotel.manager_id, managerId);
  assert.equal((await request('/auth/me', { token: managerToken })).data.user.role, 'HOTEL_MANAGER');

  const createdType = await request('/room-types', {
    method: 'POST',
    token: managerToken,
    body: { name: 'Integration Suite', capacity: 2, price: 180, unitCount: 2, amenities: ['Wi-Fi'] }
  });
  assert.equal(createdType.status, 201, JSON.stringify(createdType.data));
  assert.equal(createdType.data.roomsCreated, 2);
  roomTypeId = createdType.data.roomType.id;
  const typeEdit = await request(`/room-types/${roomTypeId}`, {
    method: 'PATCH',
    token: managerToken,
    body: { name: 'Updated Suite', capacity: 3, price: 190, amenities: ['Wi-Fi', 'Breakfast'] }
  });
  assert.equal(typeEdit.status, 200);
  assert.equal(typeEdit.data.roomType.name, 'Updated Suite');

  const additionalUnits = await request(`/room-types/${roomTypeId}/rooms`, {
    method: 'POST',
    token: managerToken,
    body: { count: 1 }
  });
  assert.equal(additionalUnits.status, 201);
  assert.equal(additionalUnits.data.rooms.length, 1);
  const ownedRooms = await request('/rooms/mine', { token: managerToken });
  const rooms = ownedRooms.data.rooms.filter((room) => String(room.id) === String(roomTypeId));
  assert.equal(rooms.length, 3);
  const room = rooms[0];

  const firstNight = dateOffset(8);
  const secondNight = dateOffset(9);
  for (const [date, priceOverride] of [[firstNight, 250], [secondNight, 300]]) {
    const saved = await request(`/rooms/${room.room_id}/availability`, {
      method: 'PATCH',
      token: managerToken,
      body: { date, isAvailable: true, priceOverride }
    });
    assert.equal(saved.status, 200);
  }
  const blockedDate = dateOffset(12);
  const blockedRoom = rooms[1];
  const block = await request(`/rooms/${blockedRoom.room_id}/availability`, {
    method: 'PATCH',
    token: managerToken,
    body: { date: blockedDate, isAvailable: false, priceOverride: null }
  });
  assert.equal(block.status, 200);

  const calendar = await request(`/rooms/calendar?startDate=${firstNight}&endDate=${blockedDate}`, { token: managerToken });
  assert.equal(calendar.status, 200);
  assert.ok(calendar.data.calendar.some((item) => String(item.room_id) === String(blockedRoom.room_id) && item.date.slice(0, 10) === blockedDate && item.is_available === false));

  const booking = await request('/bookings', {
    method: 'POST',
    token: customerToken,
    body: { roomId: room.room_id, checkIn: firstNight, checkOut: dateOffset(10), guests: 2 }
  });
  assert.equal(booking.status, 201);
  assert.equal(Number(booking.data.booking.total), 550);

  const detail = await request(`/bookings/${booking.data.booking.id}`, { token: customerToken });
  assert.equal(detail.status, 200);
  assert.equal(detail.data.booking.hotel_name, submitted.data.application.name);
  const managerDetail = await request(`/bookings/${booking.data.booking.id}`, { token: managerToken });
  assert.equal(managerDetail.status, 200);
  const customerDashboard = await request('/customer/dashboard', { token: customerToken });
  assert.equal(customerDashboard.status, 200);
  assert.equal(customerDashboard.data.bookings[0].reference, booking.data.booking.reference);

  const blockBookedNight = await request(`/rooms/${room.room_id}/availability`, {
    method: 'PATCH',
    token: managerToken,
    body: { date: firstNight, isAvailable: false }
  });
  assert.equal(blockBookedNight.status, 409);
  const unsafeDelete = await request(`/room-types/${roomTypeId}`, { method: 'DELETE', token: managerToken });
  assert.equal(unsafeDelete.status, 409);

  const adminHotel = await request(`/admin/hotels/${hotelId}`, { token: adminToken });
  assert.equal(adminHotel.status, 200);
  const adminUser = await request(`/admin/users/${customerId}`, { token: adminToken });
  assert.equal(adminUser.status, 200);
  const adminBookings = await request(`/admin/bookings?search=${encodeURIComponent(booking.data.booking.reference)}&status=PENDING`, { token: adminToken });
  assert.equal(adminBookings.status, 200);
  assert.equal(adminBookings.data.bookings.length, 1);
  const dateFilteredBookings = await request(`/admin/bookings?from=${firstNight}&to=${firstNight}`, { token: adminToken });
  assert.equal(dateFilteredBookings.data.bookings.length, 1);
  const adminReports = await request('/admin/reports', { token: adminToken });
  assert.equal(adminReports.status, 200);
  assert.ok(Array.isArray(adminReports.data.bookingsByMonth));
  const promoted = await request(`/admin/users/${elevatedId}/role`, {
    method: 'PATCH', token: adminToken, body: { role: 'ADMIN' }
  });
  assert.equal(promoted.status, 200);
  assert.equal(promoted.data.user.role, 'ADMIN');
  const deactivated = await request(`/admin/users/${elevatedId}/status`, {
    method: 'PATCH', token: adminToken, body: { isActive: false }
  });
  assert.equal(deactivated.status, 200);
  assert.equal((await request('/auth/me', { token: elevatedRegistration.data.token })).status, 401);
  assert.equal((await request('/auth/login', {
    method: 'POST', body: { email: `elevated-${suffix}@grandstay.test`, password: 'IntegrationPass2026!' }
  })).status, 403);
  const lastAdminDeactivation = await request(`/admin/users/${adminLogin.data.user.id}/status`, {
    method: 'PATCH', token: adminToken, body: { isActive: false }
  });
  assert.equal(lastAdminDeactivation.status, 409);
  const audit = await pool.query(
    `SELECT count(*)::int AS count FROM audit_logs
     WHERE entity='USER' AND entity_id=$1 AND action IN ('USER_ROLE_UPDATED','USER_DEACTIVATED')`,
    [elevatedId]
  );
  assert.equal(audit.rows[0].count, 2);
  const settings = await request('/admin/settings', { token: adminToken });
  assert.equal(settings.status, 200);
  assert.equal(settings.data.settings.currency, 'USD');
});
