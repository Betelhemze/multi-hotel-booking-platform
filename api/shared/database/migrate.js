import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool as defaultPool } from './pool.js';

const migrationsDirectory = fileURLToPath(new URL('../../migrations/', import.meta.url));
const applicationTables = [
  'users',
  'hotels',
  'room_types',
  'rooms',
  'room_availability',
  'bookings',
  'payments',
  'notifications',
  'audit_logs'
];

const requiredColumns = {
  users: ['id', 'name', 'email', 'password_hash', 'role', 'created_at'],
  hotels: ['id', 'manager_id', 'manager_role', 'name', 'city', 'country', 'address', 'description', 'image_url', 'rating', 'status', 'created_at'],
  room_types: ['id', 'hotel_id', 'name', 'description', 'capacity', 'price', 'amenities'],
  rooms: ['id', 'hotel_id', 'room_type_id', 'room_number', 'is_active'],
  room_availability: ['room_id', 'date', 'is_available', 'price_override', 'updated_at'],
  bookings: ['id', 'reference', 'customer_id', 'room_id', 'check_in', 'check_out', 'guests', 'total', 'status', 'expires_at', 'created_at'],
  payments: ['id', 'booking_id', 'provider_reference', 'status', 'amount', 'created_at'],
  notifications: ['id', 'user_id', 'title', 'body', 'is_read', 'created_at'],
  audit_logs: ['id', 'actor_id', 'action', 'entity', 'entity_id', 'created_at']
};

const requiredConstraints = {
  users: ['users_pkey', 'users_email_key', 'users_role_check', 'users_id_role_key', 'users_id_role_unique'],
  hotels: ['hotels_pkey', 'hotels_manager_id_key', 'hotels_name_city_key', 'hotels_manager_role_check', 'hotels_rating_check', 'hotels_status_check', 'hotels_manager_id_fkey', 'hotels_manager_role_fk'],
  room_types: ['room_types_pkey', 'room_types_hotel_id_fkey', 'room_types_capacity_check', 'room_types_price_check'],
  rooms: ['rooms_pkey', 'rooms_hotel_id_room_number_key', 'rooms_hotel_id_fkey', 'rooms_room_type_id_fkey', 'rooms_hotel_room_type_fk'],
  room_availability: ['room_availability_pkey', 'room_availability_room_id_fkey', 'room_availability_price_override_check'],
  bookings: ['bookings_pkey', 'bookings_reference_key', 'bookings_customer_id_fkey', 'bookings_room_id_fkey', 'bookings_guests_check', 'bookings_total_check', 'bookings_status_check', 'bookings_check', 'bookings_no_overlap'],
  payments: ['payments_pkey', 'payments_booking_id_fkey', 'payments_provider_reference_key', 'payments_status_check'],
  notifications: ['notifications_pkey', 'notifications_user_id_fkey'],
  audit_logs: ['audit_logs_pkey', 'audit_logs_actor_id_fkey']
};

const requiredIndexes = ['bookings_customer_idx', 'bookings_room_dates_idx', 'room_types_hotel_id_id_uidx'];
const lockKey = [713842, 1];

function migrationVersion(fileName) {
  const match = /^(\d+)_.*\.sql$/.exec(fileName);
  if (!match) throw new Error(`Invalid migration filename "${fileName}". Expected a numbered name such as 001_initial_schema.sql.`);
  return Number(match[1]);
}

async function listMigrations(directory) {
  const files = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => ({ fileName: entry.name, version: migrationVersion(entry.name) }))
    .sort((a, b) => a.version - b.version);

  for (let index = 1; index < files.length; index += 1) {
    if (files[index - 1].version === files[index].version) {
      throw new Error(`Multiple migration files use version ${files[index].version}. Migration versions must be unique.`);
    }
  }

  return files;
}

async function verifyLegacySchema(client) {
  const tableResult = await client.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name = ANY($1::text[])`,
    [applicationTables]
  );
  const presentTables = new Set(tableResult.rows.map((row) => row.table_name));
  const problems = [];

  for (const table of applicationTables) {
    if (!presentTables.has(table)) problems.push(`missing table public.${table}`);
  }

  if (problems.length) {
    throw new Error(`Existing application schema is incomplete; initial migration was not baselined: ${problems.join('; ')}.`);
  }

  const columnResult = await client.query(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema='public' AND table_name = ANY($1::text[])`,
    [applicationTables]
  );
  const actualColumns = new Map();
  for (const row of columnResult.rows) {
    if (!actualColumns.has(row.table_name)) actualColumns.set(row.table_name, new Set());
    actualColumns.get(row.table_name).add(row.column_name);
  }

  for (const [table, columns] of Object.entries(requiredColumns)) {
    for (const column of columns) {
      if (!actualColumns.get(table)?.has(column)) problems.push(`missing column public.${table}.${column}`);
    }
  }

  const constraintResult = await client.query(
    `SELECT conrelid::regclass::text AS table_name, conname, contype, pg_get_constraintdef(oid) AS definition
     FROM pg_constraint WHERE connamespace='public'::regnamespace`
  );
  const actualConstraints = new Map(constraintResult.rows.map((row) => [row.conname, row]));
  for (const [table, constraints] of Object.entries(requiredConstraints)) {
    for (const constraint of constraints) {
      const actual = actualConstraints.get(constraint);
      if (!actual || actual.table_name !== table) problems.push(`missing constraint ${table}.${constraint}`);
    }
  }

  const overlap = actualConstraints.get('bookings_no_overlap');
  if (overlap && (
    overlap.contype !== 'x'
    || !/room_id/.test(overlap.definition)
    || !/daterange\(check_in, check_out/.test(overlap.definition)
    || !/&&/.test(overlap.definition)
    || !/status/.test(overlap.definition)
    || !/PENDING/.test(overlap.definition)
    || !/CONFIRMED/.test(overlap.definition)
  )) {
    problems.push('constraint bookings.bookings_no_overlap does not enforce room/date range exclusion');
  }

  const bookingDates = actualConstraints.get('bookings_check');
  if (bookingDates && !/check_out > check_in/.test(bookingDates.definition)) {
    problems.push('constraint bookings.bookings_check does not require check_out to be after check_in');
  }

  const managerRole = actualConstraints.get('hotels_manager_role_fk');
  if (managerRole && (
    !/FOREIGN KEY \(manager_id, manager_role\)/.test(managerRole.definition)
    || !/REFERENCES users\(id, role\)/.test(managerRole.definition)
  )) {
    problems.push('constraint hotels.hotels_manager_role_fk does not enforce manager ownership and role');
  }

  const roomTypeOwnership = actualConstraints.get('rooms_hotel_room_type_fk');
  if (roomTypeOwnership && (
    !/FOREIGN KEY \(hotel_id, room_type_id\)/.test(roomTypeOwnership.definition)
    || !/REFERENCES room_types\(hotel_id, id\)/.test(roomTypeOwnership.definition)
  )) {
    problems.push('constraint rooms.rooms_hotel_room_type_fk does not enforce hotel/room-type ownership');
  }

  const indexResult = await client.query(
    `SELECT indexname FROM pg_indexes WHERE schemaname='public' AND indexname = ANY($1::text[])`,
    [requiredIndexes]
  );
  const actualIndexes = new Set(indexResult.rows.map((row) => row.indexname));
  for (const index of requiredIndexes) {
    if (!actualIndexes.has(index)) problems.push(`missing index public.${index}`);
  }

  const extensionResult = await client.query(`SELECT 1 FROM pg_extension WHERE extname='btree_gist'`);
  if (extensionResult.rowCount === 0) problems.push('missing PostgreSQL extension btree_gist');

  if (problems.length) {
    throw new Error(`Existing application schema is incomplete or inconsistent; initial migration was not baselined: ${problems.join('; ')}.`);
  }
}

async function applyMigration(client, migration, directory) {
  const sql = await readFile(path.join(directory, migration.fileName), 'utf8');
  await client.query('BEGIN');
  try {
    await client.query(sql);
    await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [migration.fileName]);
    await client.query('COMMIT');
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      throw new AggregateError([error, rollbackError], `Migration ${migration.fileName} failed and its transaction could not be rolled back.`);
    }
    throw new Error(`Migration ${migration.fileName} failed and was rolled back: ${error.message}`, { cause: error });
  }
  console.log(`Applied migration ${migration.fileName}.`);
}

export async function runMigrations({ databasePool = defaultPool, directory = migrationsDirectory } = {}) {
  const migrations = await listMigrations(directory);
  if (!migrations.length) throw new Error(`No SQL migrations found in ${directory}.`);

  let client;
  try {
    client = await databasePool.connect();
  } catch (error) {
    throw new Error(`Could not connect to PostgreSQL: ${error.message}`, { cause: error });
  }

  let lockAcquired = false;
  try {
    await client.query('SELECT pg_advisory_lock($1, $2)', lockKey);
    lockAcquired = true;
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         filename TEXT PRIMARY KEY,
         applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`
    );

    const appliedResult = await client.query('SELECT filename FROM schema_migrations');
    const applied = new Set(appliedResult.rows.map((row) => row.filename));
    const migrationNames = new Set(migrations.map((migration) => migration.fileName));
    const unknown = [...applied].filter((fileName) => !migrationNames.has(fileName));
    if (unknown.length) throw new Error(`Database contains migrations not present in this application: ${unknown.join(', ')}.`);

    if (applied.size === 0) {
      const tablesResult = await client.query(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name = ANY($1::text[])`,
        [applicationTables]
      );
      if (tablesResult.rowCount > 0) {
        await verifyLegacySchema(client);
        await client.query('BEGIN');
        try {
          await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [migrations[0].fileName]);
          await client.query('COMMIT');
        } catch (error) {
          try {
            await client.query('ROLLBACK');
          } catch (rollbackError) {
            throw new AggregateError([error, rollbackError], 'Could not record the verified legacy schema baseline.');
          }
          throw error;
        }
        applied.add(migrations[0].fileName);
        console.log(`Baselined existing schema as migration ${migrations[0].fileName}; all expected tables, constraints, and indexes were verified.`);
      }
    } else if (!applied.has(migrations[0].fileName)) {
      throw new Error(`Migration history is inconsistent: ${migrations[0].fileName} is not recorded but later migrations are.`);
    }

    for (const migration of migrations) {
      if (applied.has(migration.fileName)) {
        console.log(`Skipped migration ${migration.fileName}; already recorded.`);
        continue;
      }
      await applyMigration(client, migration, directory);
    }
  } finally {
    if (lockAcquired) {
      try {
        await client.query('SELECT pg_advisory_unlock($1, $2)', lockKey);
      } catch (error) {
        console.error(`Could not release PostgreSQL migration lock: ${error.message}`);
      }
    }
    client.release();
  }
}
