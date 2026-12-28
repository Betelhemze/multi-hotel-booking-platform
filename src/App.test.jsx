import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from './App.jsx';
import { api } from './shared/api.js';

vi.mock('./shared/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: vi.fn()
}));

vi.mock('./portals/customer/CustomerDashboardPage.jsx', () => ({
  default: () => <main>Customer dashboard loaded</main>
}));

describe('protected portal routing', () => {
  beforeEach(() => {
    localStorage.clear();
    api.mockReset();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('redirects an unauthenticated visitor from the manager portal to login', async () => {
    render(<MemoryRouter initialEntries={['/manager']}><App /></MemoryRouter>);

    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeTruthy();
    expect(api).not.toHaveBeenCalled();
  });

  it('redirects a customer away from the manager portal to the customer dashboard', async () => {
    localStorage.setItem('grandstay-token', 'test-session');
    api.mockImplementation(async (path) => {
      if (path === '/auth/me') {
        return { user: { id: '42', name: 'Ada Guest', email: 'ada@example.test', role: 'CUSTOMER' } };
      }
      if (path === '/notifications') return { notifications: [] };
      throw new Error(`Unexpected API call: ${path}`);
    });

    render(<MemoryRouter initialEntries={['/manager']}><App /></MemoryRouter>);

    expect(await screen.findByText('Customer dashboard loaded')).toBeTruthy();
    expect(screen.queryByText('Manager portal')).toBeNull();
  });

  it('clears a rejected saved session and returns to login', async () => {
    localStorage.setItem('grandstay-token', 'expired-session');
    api.mockRejectedValueOnce(new Error('Invalid or expired session'));

    render(<MemoryRouter initialEntries={['/manager']}><App /></MemoryRouter>);

    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeTruthy();
    expect(localStorage.getItem('grandstay-token')).toBeNull();
  });

  it.each([
    ['HOTEL_MANAGER', 'Manager portal'],
    ['ADMIN', 'Admin portal']
  ])('shows the %s portal link for that role', async (role, label) => {
    localStorage.setItem('grandstay-token', 'test-session');
    api.mockImplementation(async (path) => {
      if (path === '/auth/me') {
        return { user: { id: '42', name: 'Ada Account', email: 'ada@example.test', role } };
      }
      if (path === '/notifications') return { notifications: [] };
      throw new Error(`Unexpected API call: ${path}`);
    });

    render(<MemoryRouter initialEntries={['/']}><App /></MemoryRouter>);

    expect(await screen.findByRole('link', { name: label })).toBeTruthy();
    expect(screen.queryByRole('link', { name: role === 'ADMIN' ? 'Manager portal' : 'Admin portal' })).toBeNull();
  });
});
