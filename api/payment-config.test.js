import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPaymentConfiguration } from './shared/config/payment.js';

test('payment configuration defaults to mock without requiring Chapa credentials', () => {
  const configuration = loadPaymentConfiguration({});
  assert.equal(configuration.provider, 'mock');
  assert.equal(configuration.chapaMode, 'test');
  assert.equal(configuration.frontendUrl, 'http://localhost:5173');
  assert.equal('chapa' in configuration, false);
});

test('payment configuration rejects unknown providers and invalid Chapa modes', () => {
  assert.throws(
    () => loadPaymentConfiguration({ PAYMENT_PROVIDER: 'other' }),
    /PAYMENT_PROVIDER must be either "mock" or "chapa"/
  );
  assert.throws(
    () => loadPaymentConfiguration({ PAYMENT_PROVIDER: 'chapa', CHAPA_MODE: 'staging' }),
    /CHAPA_MODE must be either "test" or "live"/
  );
});

test('Chapa selection requires both server credentials without exposing their values', () => {
  assert.throws(
    () => loadPaymentConfiguration({ PAYMENT_PROVIDER: 'chapa', CHAPA_SECRET_KEY: 'secret-value' }),
    (error) => {
      assert.match(error.message, /CHAPA_WEBHOOK_SECRET/);
      assert.doesNotMatch(error.message, /secret-value/);
      return true;
    }
  );
});

test('valid Chapa test configuration is recognized', () => {
  const configuration = loadPaymentConfiguration({
    PAYMENT_PROVIDER: 'chapa',
    CHAPA_MODE: 'test',
    CHAPA_SECRET_KEY: 'test-private-key',
    CHAPA_WEBHOOK_SECRET: 'test-webhook-secret',
    FRONTEND_URL: 'https://multi-hotel-booking-platform.vercel.app'
  });
  assert.equal(configuration.provider, 'chapa');
  assert.equal(configuration.chapa.apiBaseUrl, 'https://api.chapa.global');
  assert.equal(configuration.chapa.frontendUrl, 'https://multi-hotel-booking-platform.vercel.app');
  assert.throws(
    () => loadPaymentConfiguration({
      PAYMENT_PROVIDER: 'chapa',
      CHAPA_SECRET_KEY: 'test-private-key',
      CHAPA_WEBHOOK_SECRET: 'test-webhook-secret',
      FRONTEND_URL: 'http://localhost:5173'
    }),
    /FRONTEND_URL must be a valid HTTPS URL/
  );
});
