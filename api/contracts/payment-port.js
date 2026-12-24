export function assertPaymentPort(provider) {
  if (!provider || typeof provider.initiate !== 'function' || typeof provider.verify !== 'function') {
    throw new TypeError('Payment providers must implement initiate(details) and verify(reference)');
  }
  return provider;
}
