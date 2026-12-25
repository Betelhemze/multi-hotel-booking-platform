export function assertPaymentPort(provider) {
  if (!provider || typeof provider.initiate !== 'function' || typeof provider.verify !== 'function' || typeof provider.cancel !== 'function') {
    throw new TypeError('Payment providers must implement initiate(details), verify(reference), and cancel(reference)');
  }
  return provider;
}
