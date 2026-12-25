import test from 'node:test';
import assert from 'node:assert/strict';
import { MockPaymentProvider, PaymentAdapter } from './payment-adapter.js';

test('mock provider verifies payment outcomes from server configuration', async () => {
  const previous = process.env.MOCK_PAYMENT_RESULT;
  const provider = new MockPaymentProvider();
  try {
    process.env.MOCK_PAYMENT_RESULT = 'success';
    assert.equal((await provider.verify('MOCK-demo')).status, 'SUCCEEDED');
    process.env.MOCK_PAYMENT_RESULT = 'failed';
    assert.equal((await provider.verify('MOCK-demo')).status, 'FAILED');
    await assert.rejects(provider.verify('frontend-supplied-success'), /Unsupported mock payment reference/);
  } finally {
    if (previous === undefined) delete process.env.MOCK_PAYMENT_RESULT;
    else process.env.MOCK_PAYMENT_RESULT = previous;
  }
});

test('payment adapter rejects providers that do not satisfy the public port', () => {
  assert.throws(
    () => new PaymentAdapter({ initiate() {}, verify() {} }),
    /implement initiate\(details\), verify\(reference\), and cancel\(reference\)/
  );
});
