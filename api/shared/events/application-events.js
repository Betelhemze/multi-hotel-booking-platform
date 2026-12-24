const listeners = new Map();

export const ApplicationEvent = Object.freeze({
  BOOKING_CREATED: 'BookingCreated',
  BOOKING_CONFIRMED: 'BookingConfirmed',
  PAYMENT_SUCCEEDED: 'PaymentSucceeded',
  PAYMENT_FAILED: 'PaymentFailed',
  BOOKING_CANCELLED: 'BookingCancelled',
  HOTEL_APPROVED: 'HotelApproved',
  HOTEL_REJECTED: 'HotelRejected',
  HOTEL_SUBMITTED: 'HotelSubmitted',
  ADMIN_USER_ROLE_UPDATED: 'AdminUserRoleUpdated',
  ADMIN_USER_STATUS_UPDATED: 'AdminUserStatusUpdated'
});

export function subscribe(eventName, handler) {
  if (typeof handler !== 'function') throw new TypeError('Event handler must be a function');
  const handlers = listeners.get(eventName) || new Set();
  handlers.add(handler);
  listeners.set(eventName, handlers);
  return () => handlers.delete(handler);
}

export async function publish(eventName, payload, context = {}) {
  for (const handler of listeners.get(eventName) || []) {
    await handler(payload, context);
  }
}
