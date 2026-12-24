import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const connectionString = process.env.DATABASE_URL?.trim();
if (!connectionString) {
  throw new Error('DATABASE_URL is required. Set it to the PostgreSQL connection URL before starting the application.');
}

const sslEnabled = process.env.DATABASE_SSL === 'true';

export const pool = new pg.Pool({
  connectionString,
  ssl: sslEnabled ? { rejectUnauthorized: false } : undefined
});
