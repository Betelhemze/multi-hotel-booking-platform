import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPaymentProviderImplemented, loadPaymentConfiguration } from './shared/config/payment.js';

test('payment configuration defaults to mock without requiring Chapa credentials', () => {
  const configuration = loadPaymentConfiguration({});
  assert.equal(configuration.provider, 'mock');
  assert.equal(configuration.chapaMode, 'test');
  assert.equal(configuration.frontendUrl, 'http://localhost:5173');
  assert.equal('chapa' in configuration, false);
  assert.equal(assertPaymentProviderImplemented(configuration), configuration);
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

test('valid Chapa test configuration is recognized but cannot silently use the mock adapter', () => {
  const configuration = loadPaymentConfiguration({
    PAYMENT_PROVIDER: 'chapa',
    CHAPA_MODE: 'test',
    CHAPA_SECRET_KEY: 'test-private-key',
    CHAPA_WEBHOOK_SECRET: 'test-webhook-secret'
  });
  assert.equal(configuration.provider, 'chapa');
  assert.equal(configuration.chapa.apiBaseUrl, 'https://api.chapa.global/v2');
  assert.throws(
    () => assertPaymentProviderImplemented(configuration),
    /Chapa is configured but its payment adapter is not implemented yet/
  );
});
