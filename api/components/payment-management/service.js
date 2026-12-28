import { randomBytes, randomUUID } from 'node:crypto';
import { assertPaymentPort } from '../../contracts/payment-port.js';
import { loadPaymentConfiguration } from '../../shared/config/payment.js';

const chapaStatuses = new Map([
  ['SUCCESS', 'SUCCEEDED'],
  ['PENDING', 'PENDING'],
  ['FAILED', 'FAILED'],
  ['CANCELLED', 'CANCELLED'],
  ['INCOMPLETE', 'INCOMPLETE'],
  ['BLOCKED', 'BLOCKED'],
  ['AUTH_NEEDED', 'PENDING']
]);

export function etbToChapaMinorUnits(amount) {
  const text = String(amount);
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new Error('Payment amount must be a valid non-negative ETB amount');
  const minor = BigInt(match[1]) * 100n + BigInt((match[2] || '').padEnd(2, '0'));
  if (minor < 100n || minor > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Payment amount is outside Chapa supported limits');
  }
  return Number(minor);
}

function normalizeProviderStatus(status) {
  const normalized = chapaStatuses.get(String(status || '').toUpperCase());
  if (!normalized) throw new Error('Chapa returned an unsupported payment status');
  return normalized;
}

function paymentReferenceFromCheckoutUrl(checkoutUrl) {
  let url;
  try {
    url = new URL(checkoutUrl);
  } catch {
    throw new Error('Chapa returned an invalid checkout URL');
  }
  if (url.protocol !== 'https:' || url.hostname !== 'checkout.chapa.global' || url.username || url.password) {
    throw new Error('Chapa returned an untrusted checkout URL');
  }
  const reference = url.pathname.split('/').filter(Boolean).at(-1);
  if (!reference) throw new Error('Chapa returned a checkout URL without a payment reference');
  return reference;
}

export class MockPaymentProvider {
  async initiate() {
    return { reference: `MOCK-${randomUUID()}`, status: 'PENDING' };
  }

  async verify(reference) {
    if (!reference.startsWith('MOCK-')) throw new Error('Unsupported mock payment reference');
    const outcome = process.env.MOCK_PAYMENT_RESULT || 'success';
    if (!['success', 'failed'].includes(outcome)) throw new Error('MOCK_PAYMENT_RESULT must be success or failed');
    return { reference, status: outcome === 'success' ? 'SUCCEEDED' : 'FAILED' };
  }

  async cancel(reference) {
    if (!reference.startsWith('MOCK-')) throw new Error('Unsupported mock payment reference');
    return { reference, status: 'CANCELLED' };
  }
}

export class ChapaPaymentProvider {
  constructor({ apiBaseUrl = 'https://api.chapa.global', secretKey, fetchImpl = globalThis.fetch } = {}) {
    if (!secretKey) throw new Error('CHAPA_SECRET_KEY is required');
    if (typeof fetchImpl !== 'function') throw new TypeError('A Fetch-compatible implementation is required');
    this.apiBaseUrl = apiBaseUrl.replace(/\/+$/, '');
    this.secretKey = secretKey;
    this.fetchImpl = fetchImpl;
  }

  async request(path, { method = 'GET', body, idempotencyKey } = {}) {
    let response;
    try {
      response = await this.fetchImpl(`${this.apiBaseUrl}/v2${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(15000)
      });
    } catch {
      throw new Error('Could not reach the Chapa payment service');
    }

    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error('Chapa returned an invalid response');
    }
    if (!response.ok || result?.status !== 'success') {
      throw new Error(`Chapa payment request failed (HTTP ${response.status})`);
    }
    return result.data;
  }

  async initiate({ amountMinorUnits, currency, merchantReference, idempotencyKey, customer, bookingId, paymentId, returnUrl }) {
    const data = await this.request('/payments/hosted', {
      method: 'POST',
      idempotencyKey,
      body: {
        amount: amountMinorUnits,
        currency,
        merchant_reference: merchantReference,
        customer,
        return_url: returnUrl,
        meta: { booking_id: String(bookingId), payment_id: String(paymentId) },
        customization: {
          title: 'GrandStay booking',
          description: `Payment for reservation ${String(bookingId)}`
        }
      }
    });
    if (typeof data?.checkout_url !== 'string') throw new Error('Chapa did not return a checkout URL');
    return {
      reference: merchantReference,
      providerPaymentReference: paymentReferenceFromCheckoutUrl(data.checkout_url),
      checkoutUrl: data.checkout_url,
      status: 'PENDING'
    };
  }

  async verify(reference) {
    const data = await this.request(`/payments/${encodeURIComponent(reference)}/verify`);
    const amount = Number(data?.amount);
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Chapa returned an invalid payment amount');
    return {
      reference: data.chapa_reference,
      merchantReference: data.merchant_reference,
      providerPaymentReference: data.chapa_reference,
      amountMinorUnits: amount,
      currency: String(data.currency || '').toUpperCase(),
      mode: data.mode,
      status: normalizeProviderStatus(data.status)
    };
  }

  async cancel(reference) {
    const data = await this.request(`/payments/${encodeURIComponent(reference)}/cancel`, { method: 'PUT' });
    const amount = Number(data?.amount);
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Chapa returned an invalid payment amount');
    return {
      reference: data.chapa_reference,
      merchantReference: data.merchant_reference,
      providerPaymentReference: data.chapa_reference,
      amountMinorUnits: amount,
      currency: String(data.currency || '').toUpperCase(),
      status: normalizeProviderStatus(data.status)
    };
  }
}

export class PaymentAdapter {
  constructor(provider) {
    this.provider = assertPaymentPort(provider);
  }

  initiate(details) {
    return this.provider.initiate(details);
  }

  verify(reference) {
    return this.provider.verify(reference);
  }

  cancel(reference) {
    return this.provider.cancel(reference);
  }
}

export function createPaymentRuntime(environment = process.env) {
  const paymentConfiguration = loadPaymentConfiguration(environment);
  const provider = paymentConfiguration.provider === 'chapa'
    ? new ChapaPaymentProvider(paymentConfiguration.chapa)
    : new MockPaymentProvider();
  return {
    paymentAdapter: new PaymentAdapter(provider),
    paymentConfiguration
  };
}

let defaultRuntime;
function getDefaultRuntime() {
  if (!defaultRuntime) defaultRuntime = createPaymentRuntime();
  return defaultRuntime;
}

export const paymentAdapter = Object.freeze({
  initiate: (...args) => getDefaultRuntime().paymentAdapter.initiate(...args),
  verify: (...args) => getDefaultRuntime().paymentAdapter.verify(...args),
  cancel: (...args) => getDefaultRuntime().paymentAdapter.cancel(...args)
});

export function createMerchantReference() {
  return `GS${randomBytes(9).toString('hex')}`;
}
