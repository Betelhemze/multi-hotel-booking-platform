import test from 'node:test';
import assert from 'node:assert/strict';
import { canCancelBooking, validateStay } from './booking-rules.js';

test('validates stay dates and room capacity', () => {
  assert.equal(validateStay({ checkIn: '2027-03-10', checkOut: '2027-03-12', guests: 2, capacity: 2 }, '2027-03-01'), null);
  assert.match(validateStay({ checkIn: '2027-03-10', checkOut: '2027-03-10', guests: 1, capacity: 2 }, '2027-03-01'), /after check-in/);
  assert.match(validateStay({ checkIn: '2027-02-30', checkOut: '2027-03-02', guests: 1, capacity: 2 }, '2027-03-01'), /valid check-in/);
  assert.match(validateStay({ checkIn: '2027-03-10', checkOut: '2027-03-12', guests: 3, capacity: 2 }, '2027-03-01'), /between 1 and 2/);
  assert.match(validateStay({ checkIn: '2027-02-28', checkOut: '2027-03-02', guests: 1, capacity: 2 }, '2027-03-01'), /cannot be in the past/);
});

test('cancellation is allowed only for confirmed bookings before check-in', () => {
  assert.equal(canCancelBooking({ status: 'CONFIRMED', check_in: '2027-04-02' }, '2027-04-01'), true);
  assert.equal(canCancelBooking({ status: 'CONFIRMED', check_in: new Date('2027-04-02T00:00:00.000Z') }, '2027-04-01'), true);
  assert.equal(canCancelBooking({ status: 'CONFIRMED', check_in: '2027-04-01' }, '2027-04-01'), false);
  assert.equal(canCancelBooking({ status: 'PENDING', check_in: '2027-04-02' }, '2027-04-01'), true);
  assert.equal(canCancelBooking({ status: 'EXPIRED', check_in: '2027-04-02' }, '2027-04-01'), false);
});
