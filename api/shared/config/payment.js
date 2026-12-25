const paymentProviders = new Set(['mock', 'chapa']);
const chapaModes = new Set(['test', 'live']);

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
    const chapaBaseUrl = (environment.CHAPA_BASE_URL || 'https://api.chapa.global').trim().replace(/\/+$/, '');
    const missing = [];
    if (!chapaSecretKey) missing.push('CHAPA_SECRET_KEY');
    if (!chapaWebhookSecret) missing.push('CHAPA_WEBHOOK_SECRET');
    if (missing.length) {
      throw new Error(`Chapa is selected, but required environment variables are missing: ${missing.join(', ')}.`);
    }
    let apiUrl;
    let frontendUrl;
    try {
      apiUrl = new URL(chapaBaseUrl);
      frontendUrl = new URL(configuration.frontendUrl);
    } catch {
      throw new Error('CHAPA_BASE_URL and FRONTEND_URL must be valid absolute URLs.');
    }
    if (apiUrl.protocol !== 'https:' || apiUrl.pathname !== '/' || apiUrl.search || apiUrl.hash) {
      throw new Error('CHAPA_BASE_URL must be an HTTPS origin without a path or query.');
    }
    if (frontendUrl.protocol !== 'https:' || frontendUrl.username || frontendUrl.password) {
      throw new Error('FRONTEND_URL must be a valid HTTPS URL for Chapa checkout.');
    }

    configuration.chapa = Object.freeze({
      apiBaseUrl: chapaBaseUrl,
      secretKey: chapaSecretKey,
      webhookSecret: chapaWebhookSecret,
      frontendUrl: frontendUrl.origin
    });
  }

  return Object.freeze(configuration);
}
