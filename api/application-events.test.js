import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { publish, subscribe } from './application-events.js';

test('publishes events to async subscribers in order and supports unsubscribe', async () => {
  const eventName = `test-${randomUUID()}`;
  const calls = [];
  const context = { transaction: true };
  const unsubscribeFirst = subscribe(eventName, async (payload, receivedContext) => {
    await Promise.resolve();
    calls.push([payload.value, receivedContext.transaction]);
  });
  subscribe(eventName, (payload) => calls.push([payload.value + 1, true]));

  await publish(eventName, { value: 4 }, context);
  unsubscribeFirst();
  await publish(eventName, { value: 7 }, context);

  assert.deepEqual(calls, [[4, true], [5, true], [8, true]]);
});

test('propagates subscriber failures to the publisher', async () => {
  const eventName = `test-failure-${randomUUID()}`;
  subscribe(eventName, async () => { throw new Error('subscriber failed'); });
  await assert.rejects(publish(eventName, {}), /subscriber failed/);
});
