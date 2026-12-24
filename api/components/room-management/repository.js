import { pool } from '../../shared/database/pool.js';

export const repository = {
  query: (...args) => pool.query(...args),
  connect: () => pool.connect()
};
