import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

let databasePool;

function getPool() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL is required. Set it to the PostgreSQL connection URL before starting the application.');
  }
  if (!databasePool) {
    databasePool = new pg.Pool({
      connectionString,
      ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined
    });
  }
  return databasePool;
}

export const pool = {
  query: (...args) => getPool().query(...args),
  connect: (...args) => getPool().connect(...args),
  end: () => databasePool?.end() ?? Promise.resolve()
};
