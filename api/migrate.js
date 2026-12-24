import { pool } from './shared/database/pool.js';
import { runMigrations } from './shared/database/migrate.js';

try {
  await runMigrations();
} catch (error) {
  console.error(`Database migrations failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
