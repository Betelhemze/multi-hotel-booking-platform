import { randomUUID } from 'node:crypto';
import { assertPaymentPort } from '../../contracts/payment-port.js';

export class MockPaymentProvider {
  async initiate({ amount }) {
    return { reference: `MOCK-${randomUUID()}`, amount, status: 'PENDING' };
  }

  async verify(reference) {
    if (!reference.startsWith('MOCK-')) throw new Error('Unsupported mock payment reference');
    const outcome = process.env.MOCK_PAYMENT_RESULT || 'success';
    if (!['success', 'failed'].includes(outcome)) throw new Error('MOCK_PAYMENT_RESULT must be success or failed');
    return { reference, status: outcome === 'success' ? 'SUCCEEDED' : 'FAILED' };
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
}

export const paymentAdapter = new PaymentAdapter(new MockPaymentProvider());
