import { pool } from '../../shared/database/pool.js';
import { ApplicationEvent, publish, subscribe } from '../../shared/events/application-events.js';

async function notify(database, userId, title, body, eventKey = null) {
  if (!userId) return;
  await database.query(
    `INSERT INTO notifications (user_id,title,body,event_key)
     VALUES ($1,$2,$3,$4) ON CONFLICT (event_key) DO NOTHING`,
    [userId, title, body, eventKey]
  );
}

async function audit(database, actorId, action, entity, entityId, metadata = {}, eventKey = null) {
  await database.query(
    `INSERT INTO audit_logs (actor_id,action,entity,entity_id,metadata,event_key)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (event_key) DO NOTHING`,
    [actorId, action, entity, entityId, metadata, eventKey]
  );
}

function databaseFor(context) {
  return context.database || pool;
}

subscribe(ApplicationEvent.BOOKING_CREATED, async (event, context) => {
  const database = databaseFor(context);
  await notify(database, event.customerId, 'Reservation started', `Complete the mock payment for ${event.reference} within 10 minutes.`, `booking-created:${event.bookingId}:customer`);
  await notify(database, event.managerId, 'New reservation request', `${event.reference} is awaiting payment.`, `booking-created:${event.bookingId}:manager`);
  await audit(database, event.actorId, 'CREATED', 'BOOKING', event.bookingId, {}, `booking-created:${event.bookingId}:audit`);
});

subscribe(ApplicationEvent.PAYMENT_SUCCEEDED, async (event, context) => {
  const database = databaseFor(context);
  await audit(database, event.actorId, 'PAYMENT_SUCCEEDED', 'BOOKING', event.bookingId, {}, `payment-succeeded:${event.bookingId}`);
  await publish(ApplicationEvent.BOOKING_CONFIRMED, event, context);
});

subscribe(ApplicationEvent.BOOKING_CONFIRMED, async (event, context) => {
  const database = databaseFor(context);
  await notify(database, event.customerId, 'Booking confirmed', `${event.reference} at ${event.hotelName} is confirmed.`, `booking-confirmed:${event.bookingId}:customer`);
  await notify(database, event.managerId, 'Booking confirmed', `${event.reference} has been paid and confirmed.`, `booking-confirmed:${event.bookingId}:manager`);
});

subscribe(ApplicationEvent.PAYMENT_FAILED, async (event, context) => {
  const database = databaseFor(context);
  await notify(database, event.customerId, 'Payment unsuccessful', `${event.reference} could not be paid. Please try a new reservation.`, `payment-failed:${event.bookingId}:customer`);
  await audit(database, event.actorId, 'PAYMENT_FAILED', 'BOOKING', event.bookingId, {}, `payment-failed:${event.bookingId}:audit`);
});

subscribe(ApplicationEvent.BOOKING_CANCELLED, async (event, context) => {
  const database = databaseFor(context);
  await notify(database, event.customerId, 'Reservation cancelled', `${event.reference} has been cancelled.`, `booking-cancelled:${event.bookingId}:customer`);
  await notify(database, event.managerId, 'Reservation cancelled', `${event.reference} at ${event.hotelName} was cancelled.`, `booking-cancelled:${event.bookingId}:manager`);
  await audit(database, event.actorId, 'CANCELLED', 'BOOKING', event.bookingId, {}, `booking-cancelled:${event.bookingId}:audit`);
});

subscribe(ApplicationEvent.HOTEL_SUBMITTED, async (event, context) => {
  const database = databaseFor(context);
  const admins = await database.query("SELECT id FROM users WHERE role='ADMIN' AND is_active=TRUE");
  for (const admin of admins.rows) {
    await notify(database, admin.id, 'Hotel submitted for review', `${event.name} in ${event.city} is awaiting approval.`, `hotel-submitted:${event.hotelId}:admin:${admin.id}`);
  }
  await notify(database, event.applicantId || event.managerId, 'Application received', `${event.name} is pending platform administrator review.`, `hotel-submitted:${event.hotelId}:applicant`);
  await audit(database, event.actorId, 'HOTEL_APPLICATION_SUBMITTED', 'HOTEL', event.hotelId, {
    applicantId: event.applicantId || event.managerId,
    name: event.name,
    description: `${event.name} was submitted for hotel review.`
  }, `hotel-submitted:${event.hotelId}:audit`);
});

subscribe(ApplicationEvent.HOTEL_APPROVED, async (event, context) => {
  const database = databaseFor(context);
  await notify(database, event.managerId, 'Hotel application approved', `${event.name} is now listed on GrandStay. Manager access is enabled.`, `hotel-approved:${event.hotelId}:applicant`);
  await notify(database, event.managerId, 'Hotel manager access enabled', `Your account can now manage ${event.name}.`, `manager-role-assigned:${event.hotelId}`);
  await audit(database, event.actorId, 'HOTEL_APPLICATION_APPROVED', 'HOTEL', event.hotelId, {
    managerId: event.managerId,
    name: event.name,
    description: `${event.name} was approved and assigned to a hotel manager.`
  }, `hotel-approved:${event.hotelId}:audit`);
});

subscribe(ApplicationEvent.HOTEL_REJECTED, async (event, context) => {
  const database = databaseFor(context);
  await notify(database, event.applicantId || event.managerId, 'Hotel application rejected', event.reason, `hotel-rejected:${event.hotelId}:applicant`);
  await audit(database, event.actorId, 'HOTEL_APPLICATION_REJECTED', 'HOTEL', event.hotelId, {
    applicantId: event.applicantId || event.managerId,
    reason: event.reason,
    description: `${event.name} was rejected: ${event.reason}`
  }, `hotel-rejected:${event.hotelId}:audit`);
});

subscribe(ApplicationEvent.ADMIN_USER_ROLE_UPDATED, async (event, context) => {
  const database = databaseFor(context);
  await notify(database, event.userId, 'Account role updated', `Your GrandStay role was changed to ${event.newRole}.`, `${event.eventKey}:user`);
  await audit(database, event.actorId, 'USER_ROLE_UPDATED', 'USER', event.userId, {
    previousRole: event.previousRole,
    newRole: event.newRole,
    description: `Role changed from ${event.previousRole} to ${event.newRole}.`
  }, `${event.eventKey}:audit`);
});

subscribe(ApplicationEvent.ADMIN_USER_STATUS_UPDATED, async (event, context) => {
  const database = databaseFor(context);
  await notify(database, event.userId, event.isActive ? 'Account activated' : 'Account deactivated',
    event.isActive ? 'Your GrandStay account is active again.' : 'Your GrandStay account has been deactivated.',
    `${event.eventKey}:user`);
  await audit(database, event.actorId, event.isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED', 'USER', event.userId, {
    isActive: event.isActive,
    description: `Account ${event.isActive ? 'activated' : 'deactivated'}.`
  }, `${event.eventKey}:audit`);
});
