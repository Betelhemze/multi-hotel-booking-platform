import { managerHotel } from '../hotel-management/service.js';

export async function bookingReportScope(role, userId) {
  if (role === 'ADMIN') return { where: '', params: [] };
  const hotel = await managerHotel(userId);
  if (!hotel) return null;
  return { where: 'WHERE h.id=$1', params: [hotel.id] };
}
