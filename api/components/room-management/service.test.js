import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidRoomType, isValidRoomTypePatch } from './service.js';

test('room type creation validates capacity, price, and unit limits', () => {
  assert.equal(isValidRoomType({ name: 'Suite', capacity: 2, price: 180, unitCount: 3 }), true);
  assert.equal(isValidRoomType({ name: 'Suite', capacity: 0, price: 180, unitCount: 3 }), false);
  assert.equal(isValidRoomType({ name: 'Suite', capacity: 2, price: -1, unitCount: 3 }), false);
  assert.equal(isValidRoomType({ name: 'Suite', capacity: 2, price: 180, unitCount: 51 }), false);
});

test('room type updates reject invalid partial fields and accept omitted fields', () => {
  assert.equal(isValidRoomTypePatch({ price: 0 }), true);
  assert.equal(isValidRoomTypePatch({ name: ' ' }), false);
  assert.equal(isValidRoomTypePatch({ amenities: 'Wi-Fi' }), false);
});
