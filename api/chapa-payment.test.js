import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { ChapaPaymentProvider, etbToChapaMinorUnits } from './components/payment-management/service.js';
import { isValidChapaWebhookSignature } from './components/payment-management/routes.js';

const testSecret = 'chapa-test-secret';
const successData = {
  chapa_reference: 'CHAPA-123',
  merchant_reference: 'GS123456789abcdef012',
  amount: 12550,
  currency: 'ETB',
  status: 'SUCCESS'
};

test('converts stored ETB amounts into integer cents without rounding', () => {
  assert.equal(etbToChapaMinorUnits('125.50'), 12550);
  assert.equal(etbToChapaMinorUnits('1'), 100);
  assert.throws(() => etbToChapaMinorUnits('0.99'), /supported limits/);
  assert.throws(() => etbToChapaMinorUnits('1.001'), /valid non-negative ETB amount/);
});

test('initializes v2 hosted checkout with a server-generated idempotency key and ETB amount', async () => {
  let sent;
  const provider = new ChapaPaymentProvider({
    secretKey: testSecret,
    fetchImpl: async (url, options) => {
      sent = { url, options };
      return Response.json({
        status: 'success',
        data: { checkout_url: 'https://checkout.chapa.global/CHAPA-123' }
      });
    }
  });
  const initialized = await provider.initiate({
    amountMinorUnits: 12550,
    currency: 'ETB',
    merchantReference: successData.merchant_reference,
    idempotencyKey: 'unique-attempt-key',
    customer: { first_name: 'Ada', last_name: 'Guest', email: 'guest@example.test' },
    bookingId: 12,
    paymentId: 7,
    returnUrl: 'https://multi-hotel-booking-platform.vercel.app/payment/12/return?paymentId=7'
  });

  assert.equal(sent.url, 'https://api.chapa.global/v2/payments/hosted');
  assert.equal(sent.options.headers.Authorization, `Bearer ${testSecret}`);
  assert.equal(sent.options.headers['Idempotency-Key'], 'unique-attempt-key');
  const body = JSON.parse(sent.options.body);
  assert.equal(body.amount, 12550);
  assert.equal(body.currency, 'ETB');
  assert.equal(body.merchant_reference, successData.merchant_reference);
  assert.equal(body.return_url, 'https://multi-hotel-booking-platform.vercel.app/payment/12/return?paymentId=7');
  assert.deepEqual(initialized, {
    reference: successData.merchant_reference,
    providerPaymentReference: 'CHAPA-123',
    checkoutUrl: 'https://checkout.chapa.global/CHAPA-123',
    status: 'PENDING'
  });
});

test('verification normalizes provider result while retaining the references, amount, and currency', async () => {
  const provider = new ChapaPaymentProvider({
    secretKey: testSecret,
    fetchImpl: async (url) => {
      assert.equal(url, 'https://api.chapa.global/v2/payments/CHAPA-123/verify');
      return Response.json({ status: 'success', data: successData });
    }
  });
  assert.deepEqual(await provider.verify('CHAPA-123'), {
    reference: 'CHAPA-123',
    merchantReference: successData.merchant_reference,
    providerPaymentReference: 'CHAPA-123',
    amountMinorUnits: 12550,
    currency: 'ETB',
    mode: undefined,
    status: 'SUCCEEDED'
  });
});

test('cancels the pending hosted checkout using its merchant reference', async () => {
  let sent;
  const provider = new ChapaPaymentProvider({
    secretKey: testSecret,
    fetchImpl: async (url, options) => {
      sent = { url, options };
      return Response.json({
        status: 'success',
        data: { ...successData, status: 'CANCELLED' }
      });
    }
  });
  const cancelled = await provider.cancel(successData.merchant_reference);
  assert.equal(sent.url, `https://api.chapa.global/v2/payments/${successData.merchant_reference}/cancel`);
  assert.equal(sent.options.method, 'PUT');
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(cancelled.amountMinorUnits, 12550);
});

test('rejects untrusted checkout links and non-successful provider calls', async () => {
  const malicious = new ChapaPaymentProvider({
    secretKey: testSecret,
    fetchImpl: async () => Response.json({
      status: 'success',
      data: { checkout_url: 'https://attacker.example/checkout' }
    })
  });
  await assert.rejects(malicious.initiate({
    amountMinorUnits: 100,
    currency: 'ETB',
    merchantReference: 'GS123',
    idempotencyKey: 'unique',
    customer: { first_name: 'A', last_name: 'B', email: 'a@example.test' },
    bookingId: 1,
    paymentId: 1,
    returnUrl: 'https://example.test/return'
  }), /untrusted checkout URL/);

  const failed = new ChapaPaymentProvider({
    secretKey: testSecret,
    fetchImpl: async () => Response.json({ status: 'error', message: 'private provider detail' }, { status: 401 })
  });
  await assert.rejects(failed.verify('bad'), (error) => {
    assert.equal(error.message, 'Chapa payment request failed (HTTP 401)');
    assert.doesNotMatch(error.message, /private provider detail/);
    return true;
  });
});

test('validates Chapa signatures over the exact raw request bytes', () => {
  const body = Buffer.from('{"event":"payment.success"}');
  const signature = createHmac('sha256', testSecret).update(body).digest('hex');
  assert.equal(isValidChapaWebhookSignature(body, signature, testSecret), true);
  assert.equal(isValidChapaWebhookSignature(Buffer.from('{"event": "payment.success"}'), signature, testSecret), false);
  assert.equal(isValidChapaWebhookSignature(body, 'invalid', testSecret), false);
  assert.equal(isValidChapaWebhookSignature(body, signature, 'wrong-secret'), false);
});
