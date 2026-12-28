import test, { after } from 'node:test';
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
after(async () => pool.end());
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

function resolveSchema(schema, document) {
  if (!schema?.$ref) return schema;
  return schema.$ref.slice(2).split('/').reduce((value, key) => value[key], document);
}

function assertSchemaMatches(value, schema, document, location = '$') {
  const resolved = resolveSchema(schema, document);
  if (resolved.type === 'object') {
    assert.ok(value && typeof value === 'object' && !Array.isArray(value), `${location} must be an object`);
    for (const key of resolved.required || []) {
      assert.ok(Object.hasOwn(value, key), `${location}.${key} is required`);
    }
    for (const [key, propertySchema] of Object.entries(resolved.properties || {})) {
      if (Object.hasOwn(value, key)) assertSchemaMatches(value[key], propertySchema, document, `${location}.${key}`);
    }
  } else if (resolved.type === 'string') {
    assert.equal(typeof value, 'string', `${location} must be a string`);
    if (resolved.minLength) assert.ok(value.length >= resolved.minLength, `${location} is too short`);
    if (resolved.pattern) assert.match(value, new RegExp(resolved.pattern), `${location} has an invalid format`);
    if (resolved.format === 'email') assert.match(value, /^\S+@\S+\.\S+$/, `${location} must be an email`);
  } else if (resolved.type === 'integer') {
    assert.ok(Number.isInteger(value), `${location} must be an integer`);
  } else if (resolved.type === 'number') {
    assert.equal(typeof value, 'number', `${location} must be a number`);
  } else if (resolved.type === 'boolean') {
    assert.equal(typeof value, 'boolean', `${location} must be a boolean`);
  } else if (resolved.type === 'array') {
    assert.ok(Array.isArray(value), `${location} must be an array`);
    if (resolved.items) value.forEach((item, index) => assertSchemaMatches(item, resolved.items, document, `${location}[${index}]`));
  }
  if (resolved.enum) assert.ok(resolved.enum.includes(value), `${location} is not an allowed value`);
}

function assertRequestMatchesContract(document, path, method, body) {
  const schema = document.paths[path]?.[method]?.requestBody?.content?.['application/json']?.schema;
  assert.ok(schema, `OpenAPI request schema missing for ${method.toUpperCase()} ${path}`);
  assertSchemaMatches(body, schema, document, '$request');
}

function assertResponseMatchesContract(document, path, method, status, body) {
  const response = document.paths[path]?.[method]?.responses?.[status];
  assert.ok(response, `OpenAPI response ${status} missing for ${method.toUpperCase()} ${path}`);
  const schema = response.content?.['application/json']?.schema;
  assert.ok(schema, `OpenAPI response schema missing for ${method.toUpperCase()} ${path} ${status}`);
  assertSchemaMatches(body, schema, document, '$response');
}

test('isolated customer, manager, room calendar, and admin integration workflow', async (t) => {
  const apiContract = (await request('/openapi.json')).data;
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
    await baselinePool.query(
      `WITH hotel AS (
         INSERT INTO hotels (name,city) VALUES ('Legacy Refund Hotel','Legacy City') RETURNING id
       ), room_type AS (
         INSERT INTO room_types (hotel_id,name,capacity,price)
         SELECT id,'Legacy Room',1,10 FROM hotel RETURNING id,hotel_id
       ), room AS (
         INSERT INTO rooms (hotel_id,room_type_id,room_number)
         SELECT hotel_id,id,'Legacy-1' FROM room_type RETURNING id
       ), booking AS (
         INSERT INTO bookings (reference,customer_id,room_id,check_in,check_out,guests,total,status)
         SELECT 'LEGACY-CANCELLED-PAID',
           (SELECT id FROM users WHERE email='preserved@grandstay.test'),
           id,CURRENT_DATE + 1,CURRENT_DATE + 2,1,10,'CANCELLED'
         FROM room RETURNING id
       )
       INSERT INTO payments (booking_id,provider_reference,status,amount)
       SELECT id,'LEGACY-CANCELLED-PAYMENT','SUCCEEDED',10 FROM booking`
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
      '003_secure_hotel_onboarding_admin.sql',
      '004_payment_refund_required.sql',
      '005_chapa_hosted_checkout.sql'
    ]);
    const legacyCancelledPayment = await baselinePool.query(
      "SELECT status FROM payments WHERE provider_reference='LEGACY-CANCELLED-PAYMENT'"
    );
    assert.equal(legacyCancelledPayment.rows[0].status, 'REFUND_REQUIRED');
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
    '003_secure_hotel_onboarding_admin.sql',
    '004_payment_refund_required.sql',
    '005_chapa_hosted_checkout.sql'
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
      path.join(temporaryMigrations, '006_test_failure.sql'),
      'CREATE TABLE migration_rollback_probe (id integer); SELECT 1 / 0;'
    );

    await assert.rejects(
      runMigrations({ databasePool: pool, directory: temporaryMigrations }),
      /006_test_failure\.sql failed and was rolled back/
    );
    const rollbackResult = await pool.query(
      `SELECT to_regclass('public.migration_rollback_probe') AS probe,
              EXISTS (SELECT 1 FROM schema_migrations WHERE filename='006_test_failure.sql') AS recorded`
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
    await pool.query(
      `DELETE FROM bookings WHERE customer_id=ANY($1::bigint[])
       OR room_id IN (SELECT id FROM rooms WHERE hotel_id=ANY($2::bigint[]))`,
      [[customerId, managerId, elevatedId, rejectedApplicantId].filter(Boolean), [hotelId, rejectedHotelId].filter(Boolean)]
    );
    const hotelIds = [hotelId, rejectedHotelId].filter(Boolean);
    if (hotelIds.length) await pool.query('DELETE FROM hotels WHERE id=ANY($1::bigint[])', [hotelIds]);
    const ids = [managerId, customerId, elevatedId, rejectedApplicantId].filter(Boolean);
    if (ids.length) await pool.query('DELETE FROM users WHERE id=ANY($1::bigint[])', [ids]);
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
    body: { email: 'admin@grandstay.test', password: process.env.INITIAL_ADMIN_PASSWORD }
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token;
  const managerToken = managerRegistration.data.token;
  const customerToken = customerRegistration.data.token;

  assert.equal((await request('/hotels/not-a-number')).status, 400);
  assert.equal((await request('/hotels/-1')).status, 400);
  assert.equal((await request('/hotels/0')).status, 400);
  assert.equal((await request('/hotels/1.5')).status, 400);
  assert.equal((await request('/hotels/9223372036854775808')).status, 400);
  assert.equal((await request('/hotels/9223372036854775807')).status, 404);
  assert.equal((await request('/admin/hotels/not-a-number', { token: adminToken })).status, 400);
  assert.equal((await request('/admin/hotels/9223372036854775807', { token: adminToken })).status, 404);
  assert.equal((await request('/hotels/not-a-number/approve', { token: adminToken, method: 'PATCH' })).status, 400);
  assert.equal((await request('/hotels/not-a-number/reject', { token: adminToken, method: 'PATCH', body: { reason: 'Invalid ID test' } })).status, 400);
  assert.equal((await request('/hotels/not-a-number', { token: managerToken, method: 'PATCH', body: {} })).status, 400);
  assert.equal((await request('/admin/users')).status, 401);
  assert.equal((await request('/admin/users', { token: 'invalid-token' })).status, 401);
  assert.equal((await request('/admin/users', { token: customerToken })).status, 403);
  assert.equal((await request('/admin/users', { token: managerToken })).status, 403);
  assert.equal((await request('/notifications/not-a-number/read', { token: customerToken, method: 'PATCH' })).status, 400);
  assert.equal((await request('/notifications/9223372036854775807/read', { token: customerToken, method: 'PATCH' })).status, 404);
  assert.equal((await request('/admin/users/not-a-number', { token: adminToken })).status, 400);
  assert.equal((await request('/admin/users/9223372036854775807', { token: adminToken })).status, 404);
  assert.equal((await request('/admin/users/not-a-number/role', { token: adminToken, method: 'PATCH', body: { role: 'ADMIN' } })).status, 400);
  assert.equal((await request('/admin/users/not-a-number/status', { token: adminToken, method: 'PATCH', body: { isActive: false } })).status, 400);
  assert.equal((await request('/room-types/not-a-number', { token: managerToken, method: 'PATCH', body: {} })).status, 400);
  assert.equal((await request('/room-types/not-a-number/rooms', { token: managerToken, method: 'POST', body: { count: 1 } })).status, 400);
  assert.equal((await request('/rooms/not-a-number', { token: managerToken, method: 'PATCH', body: {} })).status, 400);
  assert.equal((await request('/rooms/not-a-number/availability', { token: managerToken, method: 'PATCH', body: { date: dateOffset(1), isAvailable: false } })).status, 400);
  assert.equal((await request('/bookings/not-a-number', { token: customerToken })).status, 400);
  assert.equal((await request('/bookings/9223372036854775807', { token: customerToken })).status, 404);
  assert.equal((await request('/bookings/not-a-number/cancel', { token: customerToken, method: 'PATCH' })).status, 400);
  assert.equal((await request('/payments/not-a-number/verify', { token: customerToken, method: 'POST' })).status, 400);
  assert.equal((await request('/payments/9223372036854775807/verify', { token: customerToken, method: 'POST' })).status, 404);
  assert.equal((await request('/payments/9223372036854775807/cancel', { token: customerToken, method: 'POST' })).status, 404);
  assert.equal((await request('/admin/bookings?hotelId=9223372036854775808', { token: adminToken })).status, 400);
  assert.equal((await request('/rooms/availability?hotelId=bad&checkIn=2027-03-10&checkOut=2027-03-11', { token: customerToken })).status, 400);
  assert.equal((await request('/bookings', {
    method: 'POST', token: customerToken,
    body: { roomId: 'not-a-number', checkIn: '2027-03-10', checkOut: '2027-03-11', guests: 1 }
  })).status, 400);
  assert.equal((await request('/bookings', {
    method: 'POST', token: customerToken,
    body: { roomId: '9223372036854775808', checkIn: '2027-03-10', checkOut: '2027-03-11', guests: 1 }
  })).status, 400);
  assert.equal((await request('/bookings', {
    method: 'POST', token: customerToken,
    body: { roomId: '9223372036854775807', checkIn: '2027-03-10', checkOut: '2027-03-11', guests: 1 }
  })).status, 404);
  assert.equal((await request('/payments', {
    method: 'POST', token: customerToken, body: { bookingId: 'not-a-number' }
  })).status, 400);
  assert.equal((await request('/payments', {
    method: 'POST', token: customerToken, body: { bookingId: '9223372036854775808' }
  })).status, 400);
  assert.equal((await request('/payments', {
    method: 'POST', token: customerToken, body: { bookingId: '9223372036854775807' }
  })).status, 404);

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
  assert.equal((await request('/room-types/9223372036854775807', { token: managerToken, method: 'PATCH', body: {} })).status, 404);
  assert.equal((await request('/room-types/9223372036854775807/rooms', { token: managerToken, method: 'POST', body: { count: 1 } })).status, 404);
  assert.equal((await request('/rooms/9223372036854775807', { token: managerToken, method: 'PATCH', body: {} })).status, 404);
  assert.equal((await request('/rooms/9223372036854775807/availability', { token: managerToken, method: 'PATCH', body: { date: dateOffset(1), isAvailable: false } })).status, 404);
  assert.equal(approved.data.hotel.manager_id, managerId);
  assert.equal((await request('/auth/me', { token: managerToken })).data.user.role, 'HOTEL_MANAGER');
  const hotelDetail = await request(`/hotels/${hotelId}`);
  assert.equal(hotelDetail.status, 200);
  assertResponseMatchesContract(apiContract, '/hotels/{id}', 'get', hotelDetail.status, hotelDetail.data);
  assert.equal(hotelDetail.data.hotel.name, submitted.data.application.name);
  const managerHotelUpdate = await request(`/hotels/${hotelId}`, {
    method: 'PATCH', token: managerToken, body: { description: 'Updated by the assigned manager.' }
  });
  assert.equal(managerHotelUpdate.status, 200);
  const secondManagerLogin = await request('/auth/login', {
    method: 'POST',
    body: { email: 'manager2@grandstay.test', password: 'GrandStay2026!' }
  });
  assert.equal(secondManagerLogin.status, 200);
  assert.equal((await request(`/hotels/${hotelId}`, {
    method: 'PATCH', token: secondManagerLogin.data.token, body: { name: 'Unauthorized change' }
  })).status, 404);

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

  const bookingBody = { roomId: room.room_id, checkIn: firstNight, checkOut: dateOffset(10), guests: 2 };
  assertRequestMatchesContract(apiContract, '/bookings', 'post', bookingBody);
  const booking = await request('/bookings', {
    method: 'POST',
    token: customerToken,
    body: bookingBody
  });
  assert.equal(booking.status, 201);
  assertResponseMatchesContract(apiContract, '/bookings', 'post', booking.status, booking.data);
  assert.equal(Number(booking.data.booking.total), 550);

  const searchDates = `/hotels?checkIn=${firstNight}&checkOut=${dateOffset(10)}&guests=2`;
  const partialAvailability = await request(searchDates);
  assert.equal(partialAvailability.status, 200);
  assert.ok(partialAvailability.data.hotels.some((hotel) => String(hotel.id) === String(hotelId)));

  for (const unavailableRoom of [blockedRoom, rooms[2]]) {
    const blocked = await request(`/rooms/${unavailableRoom.room_id}/availability`, {
      method: 'PATCH',
      token: managerToken,
      body: { date: secondNight, isAvailable: false }
    });
    assert.equal(blocked.status, 200);
  }
  const noAvailability = await request(searchDates);
  assert.equal(noAvailability.status, 200);
  assert.ok(!noAvailability.data.hotels.some((hotel) => String(hotel.id) === String(hotelId)));
  const reopenRoom = await request(`/rooms/${rooms[2].room_id}/availability`, {
    method: 'PATCH',
    token: managerToken,
    body: { date: secondNight, isAvailable: true }
  });
  assert.equal(reopenRoom.status, 200);
  assert.ok((await request(searchDates)).data.hotels.some((hotel) => String(hotel.id) === String(hotelId)));

  const fullyBlockedDate = dateOffset(13);
  for (const availableRoom of rooms) {
    const blockRoom = await request(`/rooms/${availableRoom.room_id}/availability`, {
      method: 'PATCH',
      token: managerToken,
      body: { date: fullyBlockedDate, isAvailable: false }
    });
    assert.equal(blockRoom.status, 200);
  }
  const fullyBlockedSearch = await request(`/hotels?checkIn=${fullyBlockedDate}&checkOut=${dateOffset(14)}&guests=2`);
  assert.equal(fullyBlockedSearch.status, 200);
  assert.ok(!fullyBlockedSearch.data.hotels.some((hotel) => String(hotel.id) === String(hotelId)));
  const outsideBlockedDates = await request(`/hotels?checkIn=${dateOffset(14)}&checkOut=${dateOffset(15)}&guests=2`);
  assert.equal(outsideBlockedDates.status, 200);
  assert.ok(outsideBlockedDates.data.hotels.some((hotel) => String(hotel.id) === String(hotelId)));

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

  const paymentBody = { bookingId: booking.data.booking.id };
  assertRequestMatchesContract(apiContract, '/payments', 'post', paymentBody);
  const paymentStarted = await request('/payments', {
    method: 'POST',
    token: customerToken,
    body: paymentBody
  });
  assert.equal(paymentStarted.status, 201);
  assertResponseMatchesContract(apiContract, '/payments', 'post', paymentStarted.status, paymentStarted.data);
  const paymentCompleted = await request(`/payments/${paymentStarted.data.payment.id}/verify`, {
    method: 'POST',
    token: customerToken
  });
  assert.equal(paymentCompleted.status, 200);
  assertResponseMatchesContract(apiContract, '/payments/{id}/verify', 'post', paymentCompleted.status, paymentCompleted.data);
  assert.equal(paymentCompleted.data.payment.status, 'SUCCEEDED');
  for (const availableRoom of [blockedRoom, rooms[2]]) {
    const reopened = await request(`/rooms/${availableRoom.room_id}/availability`, {
      method: 'PATCH',
      token: managerToken,
      body: { date: secondNight, isAvailable: true }
    });
    assert.equal(reopened.status, 200);
  }
  const confirmedAvailability = await request(`/rooms/availability?hotelId=${hotelId}&checkIn=${firstNight}&checkOut=${dateOffset(10)}&guests=2`);
  assert.equal(confirmedAvailability.status, 200);
  assert.ok(!confirmedAvailability.data.rooms.some((available) => String(available.room_id) === String(room.room_id)));
  assert.ok(confirmedAvailability.data.rooms.some((available) => String(available.room_id) === String(blockedRoom.room_id)));
  assert.equal((await request('/dashboard', { token: managerToken })).data.stats.revenue, '550.00');

  const paidCancellation = await request(`/bookings/${booking.data.booking.id}/cancel`, {
    method: 'PATCH',
    token: customerToken
  });
  assert.equal(paidCancellation.status, 200);
  assertResponseMatchesContract(apiContract, '/bookings/{id}/cancel', 'patch', paidCancellation.status, paidCancellation.data);
  const availabilityAfterCancel = await request(`/rooms/availability?hotelId=${hotelId}&checkIn=${firstNight}&checkOut=${dateOffset(10)}&guests=2`);
  assert.ok(availabilityAfterCancel.data.rooms.some((available) => String(available.room_id) === String(room.room_id)));
  const cancelledPayment = await pool.query('SELECT status,provider_reference FROM payments WHERE id=$1', [paymentStarted.data.payment.id]);
  assert.equal(cancelledPayment.rows[0].status, 'REFUND_REQUIRED');
  assert.equal(cancelledPayment.rows[0].provider_reference, paymentStarted.data.payment.provider_reference);
  const managerRevenueAfterCancel = await request('/dashboard', { token: managerToken });
  assert.equal(managerRevenueAfterCancel.data.stats.revenue, '0');
  const adminDashboardAfterCancel = await request('/dashboard', { token: adminToken });
  assert.ok(Number(adminDashboardAfterCancel.data.paymentSummary.refund_required_amount) >= 550);
  const hotelReport = await request('/admin/reports', { token: adminToken });
  assert.equal(Number(hotelReport.data.hotelPerformance.find((hotel) => String(hotel.id) === String(hotelId)).revenue), 0);

  const pendingBooking = await request('/bookings', {
    method: 'POST',
    token: customerToken,
    body: { roomId: rooms[2].room_id, checkIn: dateOffset(15), checkOut: dateOffset(16), guests: 2 }
  });
  assert.equal(pendingBooking.status, 201);
  const pendingPayment = await request('/payments', {
    method: 'POST',
    token: customerToken,
    body: { bookingId: pendingBooking.data.booking.id }
  });
  assert.equal(pendingPayment.status, 201);
  const pendingCancellation = await request(`/bookings/${pendingBooking.data.booking.id}/cancel`, {
    method: 'PATCH',
    token: customerToken
  });
  assert.equal(pendingCancellation.status, 200);
  const preservedPendingPayment = await pool.query('SELECT status FROM payments WHERE id=$1', [pendingPayment.data.payment.id]);
  assert.equal(preservedPendingPayment.rows[0].status, 'PENDING');

  const failedBooking = await request('/bookings', {
    method: 'POST',
    token: customerToken,
    body: { roomId: rooms[2].room_id, checkIn: dateOffset(18), checkOut: dateOffset(19), guests: 2 }
  });
  assert.equal(failedBooking.status, 201);
  const failedPayment = await request('/payments', {
    method: 'POST',
    token: customerToken,
    body: { bookingId: failedBooking.data.booking.id }
  });
  assert.equal(failedPayment.status, 201);
  await pool.query("UPDATE payments SET status='FAILED' WHERE id=$1", [failedPayment.data.payment.id]);
  await pool.query("UPDATE bookings SET status='EXPIRED' WHERE id=$1", [failedBooking.data.booking.id]);
  const failedCancellation = await request(`/bookings/${failedBooking.data.booking.id}/cancel`, {
    method: 'PATCH',
    token: customerToken
  });
  assert.equal(failedCancellation.status, 400);
  const failedPaymentState = await pool.query('SELECT status FROM payments WHERE id=$1', [failedPayment.data.payment.id]);
  assert.equal(failedPaymentState.rows[0].status, 'FAILED');

  const adminHotel = await request(`/admin/hotels/${hotelId}`, { token: adminToken });
  assert.equal(adminHotel.status, 200);
  const adminUser = await request(`/admin/users/${customerId}`, { token: adminToken });
  assert.equal(adminUser.status, 200);
  const adminBookings = await request(`/admin/bookings?search=${encodeURIComponent(booking.data.booking.reference)}&status=CANCELLED&paymentStatus=REFUND_REQUIRED`, { token: adminToken });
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
  assert.equal(settings.data.settings.currency, 'ETB');
});

test('authentication requests and responses conform to the published OpenAPI contract', async (t) => {
  const specificationResponse = await request('/openapi.json');
  assert.equal(specificationResponse.status, 200);
  const specification = specificationResponse.data;
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const email = `contract-${suffix}@grandstay.test`;
  const registrationBody = {
    name: 'Contract Guest',
    email,
    password: 'ContractPass2026!'
  };
  t.after(async () => {
    await pool.query('DELETE FROM users WHERE email=$1', [email]);
  });

  assertRequestMatchesContract(specification, '/auth/register', 'post', registrationBody);
  const registration = await request('/auth/register', { method: 'POST', body: registrationBody });
  assert.equal(registration.status, 201);
  assertResponseMatchesContract(specification, '/auth/register', 'post', registration.status, registration.data);

  const loginBody = { email, password: registrationBody.password };
  assertRequestMatchesContract(specification, '/auth/login', 'post', loginBody);
  const login = await request('/auth/login', { method: 'POST', body: loginBody });
  assert.equal(login.status, 200);
  assertResponseMatchesContract(specification, '/auth/login', 'post', login.status, login.data);

  const profileOperation = specification.paths['/auth/me'].get;
  assert.ok(profileOperation.security?.some((scheme) => scheme.bearerAuth));
  const profile = await request('/auth/me', { token: login.data.token });
  assert.equal(profile.status, 200);
  assertResponseMatchesContract(specification, '/auth/me', 'get', profile.status, profile.data);
});
