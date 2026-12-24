import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { pool } from './shared/database/pool.js';

const email = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase() || '';
const password = process.env.INITIAL_ADMIN_PASSWORD || '';
const name = process.env.INITIAL_ADMIN_NAME?.trim() || 'GrandStay Administrator';

if (!/^\S+@\S+\.\S+$/.test(email) || password.length < 12) {
  throw new Error('Set a valid INITIAL_ADMIN_EMAIL and an INITIAL_ADMIN_PASSWORD of at least 12 characters.');
}

const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock($1, $2)', [713842, 2]);

  const existing = await client.query('SELECT id,role FROM users WHERE email=$1 FOR UPDATE', [email]);
  if (existing.rows[0] && existing.rows[0].role !== 'ADMIN') {
    throw new Error('The configured initial administrator email belongs to a non-administrator account.');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  if (existing.rows[0]) {
    await client.query(
      'UPDATE users SET name=$1,password_hash=$2 WHERE id=$3',
      [name, passwordHash, existing.rows[0].id]
    );
    console.log('Updated the configured administrator account.');
  } else {
    await client.query(
      `INSERT INTO users (name,email,password_hash,role)
       VALUES ($1,$2,$3,'ADMIN')`,
      [name, email, passwordHash]
    );
    console.log('Provisioned the configured administrator account.');
  }

  await client.query('COMMIT');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}
