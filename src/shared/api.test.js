import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api.js';

describe('api helper', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends JSON requests with the stored bearer token', async () => {
    localStorage.setItem('grandstay-token', 'session-token');
    fetch.mockResolvedValue({
      ok: true,
      json: async () => ({ booking: { id: '12' } })
    });

    await expect(api('/bookings', {
      method: 'POST',
      body: { roomId: 3 },
      headers: { 'X-Request-Source': 'test' }
    })).resolves.toEqual({ booking: { id: '12' } });

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = fetch.mock.calls[0];
    expect(url).toMatch(/\/api\/bookings$/);
    expect(options.headers).toMatchObject({
      'Content-Type': 'application/json',
      Authorization: 'Bearer session-token',
      'X-Request-Source': 'test'
    });
    expect(options.body).toBe(JSON.stringify({ roomId: 3 }));
  });

  it('surfaces API errors and uses a safe message for non-JSON responses', async () => {
    fetch.mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: 'Access denied' })
    });
    await expect(api('/admin/users')).rejects.toThrow('Access denied');

    fetch.mockResolvedValueOnce({
      ok: false,
      json: async () => { throw new Error('invalid JSON'); }
    });
    await expect(api('/admin/users')).rejects.toThrow('Request failed. Please try again.');
  });
});
