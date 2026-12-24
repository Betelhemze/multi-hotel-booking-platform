const paymentProviders = new Set(['mock', 'chapa']);
const chapaModes = new Set(['test', 'live']);
const chapaApiBaseUrl = 'https://api.chapa.global/v2';

export function loadPaymentConfiguration(environment = process.env) {
  const provider = (environment.PAYMENT_PROVIDER || 'mock').trim().toLowerCase();
  if (!paymentProviders.has(provider)) {
    throw new Error('PAYMENT_PROVIDER must be either "mock" or "chapa".');
  }

  const chapaMode = (environment.CHAPA_MODE || 'test').trim().toLowerCase();
  if (!chapaModes.has(chapaMode)) {
    throw new Error('CHAPA_MODE must be either "test" or "live".');
  }

  const configuration = {
    provider,
    chapaMode,
    frontendUrl: (environment.FRONTEND_URL || 'http://localhost:5173').trim()
  };

  if (provider === 'chapa') {
    const chapaSecretKey = environment.CHAPA_SECRET_KEY?.trim();
    const chapaWebhookSecret = environment.CHAPA_WEBHOOK_SECRET?.trim();
    const missing = [];
    if (!chapaSecretKey) missing.push('CHAPA_SECRET_KEY');
    if (!chapaWebhookSecret) missing.push('CHAPA_WEBHOOK_SECRET');
    if (missing.length) {
      throw new Error(`Chapa is selected, but required environment variables are missing: ${missing.join(', ')}.`);
    }

    configuration.chapa = Object.freeze({
      apiBaseUrl: chapaApiBaseUrl,
      secretKey: chapaSecretKey,
      webhookSecret: chapaWebhookSecret
    });
  }

  return Object.freeze(configuration);
}

export function assertPaymentProviderImplemented(configuration) {
  if (configuration.provider === 'chapa') {
    throw new Error('Chapa is configured but its payment adapter is not implemented yet. Set PAYMENT_PROVIDER=mock until the integration is complete.');
  }
  return configuration;
}
