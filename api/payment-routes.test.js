import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createHmac } from 'node:crypto';
import { createPaymentRouter } from './components/payment-management/routes.js';

const configuration = {
  provider: 'chapa',
  chapaMode: 'test',
  chapa: { frontendUrl: 'https://example.test', webhookSecret: 'test-webhook-secret' }
};
const paymentDetails = {
  id: 7,
  booking_id: 12,
  amount: '125.50',
  currency: 'ETB',
  status: 'PENDING',
  provider: 'chapa',
  provider_reference: 'GS123456789abcdef012',
  merchant_reference: 'GS123456789abcdef012',
  idempotency_key: 'attempt-key',
  provider_payment_reference: 'CHAPA-123',
  checkout_url: null
};
const verifiedSuccess = {
  status: 'SUCCEEDED',
  amountMinorUnits: 12550,
  currency: 'ETB',
  merchantReference: paymentDetails.merchant_reference,
  providerPaymentReference: paymentDetails.provider_payment_reference,
  mode: 'test'
};

class PaymentDatabase {
  constructor() {
    this.payment = { ...paymentDetails };
    this.booking = {
      id: '12',
      customer_id: '42',
      status: 'PENDING',
      booking_status: 'PENDING',
      reference: 'GS-2026-ABC123',
      total: '125.50',
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      customer_name: 'Ada Lovelace',
      customer_email: 'ada@example.test'
    };
    this.receipts = new Set();
  }

  paymentRow() {
    return {
      ...this.payment,
      customer_id: this.booking.customer_id,
      booking_status: this.booking.status,
      booking_reference: this.booking.reference,
      expires_at: this.booking.expires_at,
      manager_id: '77',
      hotel_name: 'Test Hotel'
    };
  }

  async query(sql, params = []) {
    if (sql.includes('SELECT * FROM payments WHERE provider=$1 AND merchant_reference=$2')) {
      const match = this.payment.provider === params[0] && this.payment.merchant_reference === params[1];
      return { rows: match ? [{ ...this.payment }] : [], rowCount: match ? 1 : 0 };
    }
    if (sql.includes('SELECT 1 FROM payment_webhook_events')) {
      const seen = this.receipts.has(params[0]);
      return { rows: seen ? [{}] : [], rowCount: seen ? 1 : 0 };
    }
    if (sql.includes('SELECT p.*,b.customer_id,b.status AS booking_status,b.expires_at')) {
      const found = this.payment.id === Number(params[0]) && this.booking.customer_id === params[1];
      return { rows: found ? [this.paymentRow()] : [], rowCount: found ? 1 : 0 };
    }
    if (sql.includes('UPDATE payments SET provider_reference=$1')) {
      Object.assign(this.payment, {
        provider_reference: params[0],
        provider_payment_reference: params[1],
        checkout_url: params[2]
      });
      return { rows: [{ ...this.payment }], rowCount: 1 };
    }
    throw new Error(`Unexpected repository query: ${sql}`);
  }

  async connect() {
    return {
      query: async (sql, params = []) => {
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT b.*,u.name AS customer_name')) {
          const found = this.booking.id === String(params[0]) && this.booking.customer_id === params[1];
          return { rows: found ? [{ ...this.booking }] : [], rowCount: found ? 1 : 0 };
        }
        if (sql.includes("SELECT * FROM payments WHERE booking_id=$1 AND status='PENDING'")) {
          const found = this.payment.booking_id === Number(params[0]) && this.payment.status === 'PENDING';
          return { rows: found ? [{ ...this.payment }] : [], rowCount: found ? 1 : 0 };
        }
        if (sql.includes('INSERT INTO payments')) {
          this.payment = {
            ...paymentDetails,
            id: 7,
            booking_id: Number(params[0]),
            provider_reference: params[1],
            amount: params[2],
            provider: params[3],
            merchant_reference: params[4],
            idempotency_key: params[5]
          };
          return { rows: [{ ...this.payment }], rowCount: 1 };
        }
        if (sql.includes('SELECT p.*,b.customer_id,b.status AS booking_status,b.reference AS booking_reference')) {
          const found = this.payment.id === Number(params[0]);
          return { rows: found ? [this.paymentRow()] : [], rowCount: found ? 1 : 0 };
        }
        if (sql.includes('INSERT INTO payment_webhook_events')) {
          const previous = this.receipts.has(params[0]);
          this.receipts.add(params[0]);
          return { rows: previous ? [] : [{ body_sha256: params[0] }], rowCount: previous ? 0 : 1 };
        }
        if (sql.includes("UPDATE payments SET status=$1")) {
          this.payment.status = params[0];
          this.payment.provider_payment_reference = params[1] || this.payment.provider_payment_reference;
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes("UPDATE bookings SET status=$1")) {
          this.booking.status = params[0];
          return { rows: [{ ...this.booking }], rowCount: 1 };
        }
        if (sql === 'SELECT * FROM payments WHERE id=$1') {
          return { rows: [{ ...this.payment }], rowCount: 1 };
        }
        if (sql === 'SELECT * FROM bookings WHERE id=$1') {
          return { rows: [{ ...this.booking }], rowCount: 1 };
        }
        throw new Error(`Unexpected transaction query: ${sql}`);
      },
      release() {}
    };
  }
}

async function startPaymentApi(t, database, { verification = verifiedSuccess, initiated } = {}) {
  let verificationCalls = 0;
  const adapter = {
    async initiate(details) {
      initiated?.(details);
      return {
        reference: details.merchantReference,
        providerPaymentReference: 'CHAPA-123',
        checkoutUrl: 'https://checkout.chapa.global/CHAPA-123',
        status: 'PENDING'
      };
    },
    async verify() {
      verificationCalls += 1;
      return verification;
    },
    async cancel() {
      return { ...verifiedSuccess, status: 'CANCELLED' };
    }
  };
  const app = express();
  app.use('/api/payments/chapa/webhook', express.raw({ type: 'application/json' }));
  app.use(express.json());
  app.use(createPaymentRouter({
    repository: database,
    paymentAdapter: adapter,
    paymentConfiguration: configuration,
    authenticateMiddleware: (req, _res, next) => {
      req.user = { sub: '42', role: 'CUSTOMER' };
      next();
    },
    allowMiddleware: () => (_req, _res, next) => next()
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  return {
    request: (path, { method = 'POST', body, rawBody, signature } = {}) => fetch(`http://127.0.0.1:${address.port}${path}`, {
      method,
      headers: {
        ...(rawBody ? { 'Content-Type': 'application/json', 'x-chapa-signature': signature } : { 'Content-Type': 'application/json' })
      },
      body: rawBody || (body ? JSON.stringify(body) : undefined)
    }),
    verificationCalls: () => verificationCalls
  };
}

function signedWebhook(overrides = {}) {
  const rawBody = Buffer.from(JSON.stringify({
    webhook_type: 'payment',
    event: 'payment.success',
    status: 'success',
    mode: 'test',
    amount: '12550',
    currency: 'ETB',
    merchant_reference: paymentDetails.merchant_reference,
    chapa_reference: paymentDetails.provider_payment_reference,
    ...overrides
  }));
  const signature = createHmac('sha256', configuration.chapa.webhookSecret).update(rawBody).digest('hex');
  return { rawBody, signature };
}

test('initializes customer-owned Chapa payment using the stored amount and unique reference', async (t) => {
  const database = new PaymentDatabase();
  database.payment.status = 'FAILED';
  let details;
  const api = await startPaymentApi(t, database, { initiated: (value) => { details = value; } });
  const response = await api.request('/api/payments', { body: { bookingId: 12, amount: 0 } });
  const result = await response.json();

  assert.equal(response.status, 201);
  assert.equal(details.amountMinorUnits, 12550);
  assert.equal(details.currency, 'ETB');
  assert.equal(details.customer.email, 'ada@example.test');
  assert.equal(details.merchantReference, database.payment.merchant_reference);
  assert.equal(details.idempotencyKey, database.payment.idempotency_key);
  assert.match(details.idempotencyKey, /^[\da-f-]{36}$/i);
  assert.equal(result.checkoutUrl, 'https://checkout.chapa.global/CHAPA-123');
});

test('does not allow a customer to initialize payment for another customer booking', async (t) => {
  const database = new PaymentDatabase();
  database.booking.customer_id = '99';
  let providerCalled = false;
  const api = await startPaymentApi(t, database, {
    initiated: () => { providerCalled = true; }
  });
  const response = await api.request('/api/payments', { body: { bookingId: 12 } });

  assert.equal(response.status, 404);
  assert.equal(providerCalled, false);
});

test('verifies successful payment before confirming the booking', async (t) => {
  const database = new PaymentDatabase();
  const api = await startPaymentApi(t, database);
  const response = await api.request('/api/payments/7/verify');
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.payment.status, 'SUCCEEDED');
  assert.equal(result.booking.status, 'CONFIRMED');
});

test('keeps payment and booking pending while Chapa reports a pending result', async (t) => {
  const database = new PaymentDatabase();
  const api = await startPaymentApi(t, database, {
    verification: { ...verifiedSuccess, status: 'PENDING' }
  });
  const response = await api.request('/api/payments/7/verify');
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.payment.status, 'PENDING');
  assert.equal(result.booking.status, 'PENDING');
});

for (const status of ['FAILED', 'CANCELLED']) {
  test(`verified ${status.toLowerCase()} payment releases the pending booking`, async (t) => {
    const database = new PaymentDatabase();
    const api = await startPaymentApi(t, database, { verification: { ...verifiedSuccess, status } });
    const response = await api.request('/api/payments/7/verify');
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.payment.status, status);
    assert.equal(result.booking.status, 'EXPIRED');
  });
}

for (const [mismatchName, mismatch] of [
  ['amount', { amountMinorUnits: 12549 }],
  ['merchant reference', { merchantReference: 'GS-wrong' }],
  ['Chapa reference', { providerPaymentReference: 'CHAPA-wrong' }]
]) {
  test(`rejects a mismatched provider ${mismatchName} without changing state`, async (t) => {
    const database = new PaymentDatabase();
    const api = await startPaymentApi(t, database, {
      verification: { ...verifiedSuccess, ...mismatch }
    });
    const response = await api.request('/api/payments/7/verify');

    assert.equal(response.status, 502);
    assert.equal(database.payment.status, 'PENDING');
    assert.equal(database.booking.status, 'PENDING');
  });
}

test('rejects invalid, misreferenced, or wrong-amount webhooks before provider verification', async (t) => {
  const database = new PaymentDatabase();
  const api = await startPaymentApi(t, database);
  const invalid = signedWebhook();
  const invalidSignature = await api.request('/api/payments/chapa/webhook', {
    rawBody: invalid.rawBody,
    signature: '0'.repeat(64)
  });
  assert.equal(invalidSignature.status, 401);

  for (const overrides of [
    { chapa_reference: 'CHAPA-WRONG' },
    { amount: '12549' }
  ]) {
    const payload = signedWebhook(overrides);
    const response = await api.request('/api/payments/chapa/webhook', {
      rawBody: payload.rawBody,
      signature: payload.signature
    });
    assert.equal(response.status, 422);
  }
  assert.equal(api.verificationCalls(), 0);
});

test('acknowledges duplicate signed webhook deliveries without settling twice', async (t) => {
  const database = new PaymentDatabase();
  const api = await startPaymentApi(t, database);
  const payload = signedWebhook();
  const request = () => api.request('/api/payments/chapa/webhook', {
    rawBody: payload.rawBody,
    signature: payload.signature
  });

  const first = await request();
  assert.equal(first.status, 200);
  assert.equal((await first.json()).status, 'SUCCEEDED');
  const duplicate = await request();
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).duplicate, true);
  assert.equal(api.verificationCalls(), 1);
  assert.equal(database.payment.status, 'SUCCEEDED');
  assert.equal(database.booking.status, 'CONFIRMED');
});
