import { repository } from './repository.js';

export async function managerHotel(managerId, database = repository) {
  const result = await database.query('SELECT * FROM hotels WHERE manager_id=$1', [managerId]);
  return result.rows[0] || null;
}
