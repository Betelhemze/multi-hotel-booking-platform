import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidBigIntId } from './validation.js';

test('validates positive BIGINT identifiers without risking a database cast error', () => {
  assert.equal(isValidBigIntId('1'), true);
  assert.equal(isValidBigIntId('9223372036854775807'), true);
  assert.equal(isValidBigIntId(''), false);
  assert.equal(isValidBigIntId('abc'), false);
  assert.equal(isValidBigIntId('0'), false);
  assert.equal(isValidBigIntId('-1'), false);
  assert.equal(isValidBigIntId('9223372036854775808'), false);
});
