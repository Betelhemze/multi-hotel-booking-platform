export function validateStay({ checkIn, checkOut, guests, capacity }, today = new Date().toISOString().slice(0, 10)) {
  if (!checkIn || !checkOut || !/^\d{4}-\d{2}-\d{2}$/.test(checkIn) || !/^\d{4}-\d{2}-\d{2}$/.test(checkOut)) {
    return 'Enter valid check-in and check-out dates';
  }
  const isRealDate = (value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  if (!isRealDate(checkIn) || !isRealDate(checkOut)) return 'Enter valid check-in and check-out dates';
  if (checkIn < today || checkOut <= checkIn) return 'Check-out must be after check-in and dates cannot be in the past';
  if (!Number.isInteger(Number(guests)) || Number(guests) < 1 || Number(guests) > Number(capacity)) return `Guest count must be between 1 and ${capacity}`;
  return null;
}

export function canCancelBooking(booking, today = new Date().toISOString().slice(0, 10)) {
  if (booking.status === 'PENDING') return true;
  const checkIn = booking.check_in instanceof Date
    ? booking.check_in.toISOString().slice(0, 10)
    : String(booking.check_in).slice(0, 10);
  return booking.status === 'CONFIRMED' && checkIn > today;
}
