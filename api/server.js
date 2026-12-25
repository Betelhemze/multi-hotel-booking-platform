import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './shared/database/pool.js';
import { runMigrations } from './shared/database/migrate.js';
import { loadPaymentConfiguration } from './shared/config/payment.js';
import { asyncRoute } from './shared/http.js';
import './components/notification-management/service.js';
import authentication from './components/authentication/index.js';
import hotelManagement from './components/hotel-management/index.js';
import roomManagement from './components/room-management/index.js';
import bookingManagement from './components/booking-management/index.js';
import paymentManagement from './components/payment-management/index.js';
import notificationManagement from './components/notification-management/index.js';
import reportingAnalytics from './components/reporting-analytics/index.js';

if (!process.env.JWT_SECRET) throw new Error('Set JWT_SECRET before starting the API');
const paymentConfiguration = loadPaymentConfiguration();

const app = express();
const port = Number(process.env.PORT || 4000);
const clientOrigin = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
app.use(cors({ origin: clientOrigin.split(',').map((value) => value.trim()) }));
app.use('/api/payments/chapa/webhook', express.raw({ type: 'application/json', limit: '1mb' }));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', asyncRoute(async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok' });
}));

app.get('/api/openapi.json', (_req, res) => res.json({
  openapi: '3.0.3',
  info: { title: 'GrandStay API', version: '1.0.0', description: 'Multi-hotel booking platform API' },
  servers: [{ url: '/api' }],
  components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
  paths: Object.fromEntries([
    ['/health', ['get']],
    ['/auth/register', ['post']], ['/auth/login', ['post']], ['/auth/me', ['get', 'patch']],
    ['/hotels', ['get', 'post']], ['/hotels/mine', ['get']], ['/hotels/applications', ['post']], ['/hotels/applications/mine', ['get']], ['/hotels/{id}', ['get', 'patch']],
    ['/hotels/{id}/approve', ['patch']], ['/hotels/{id}/reject', ['patch']],
    ['/rooms/availability', ['get']], ['/rooms/calendar', ['get']], ['/room-types', ['post']],
    ['/room-types/{id}', ['patch', 'delete']], ['/room-types/{id}/rooms', ['post']],
    ['/rooms/mine', ['get']], ['/rooms/{id}', ['patch']], ['/rooms/{id}/availability', ['patch']],
    ['/bookings', ['post']], ['/bookings/my', ['get']], ['/bookings/{id}', ['get']], ['/bookings/{id}/cancel', ['patch']],
    ['/payments', ['post']], ['/payments/{id}/verify', ['post']], ['/payments/{id}/cancel', ['post']],
    ['/payments/chapa/webhook', ['post']],
    ['/notifications', ['get']], ['/notifications/{id}/read', ['patch']],
    ['/dashboard', ['get']], ['/customer/dashboard', ['get']], ['/admin/hotels', ['get']], ['/admin/hotels/{id}', ['get']], ['/admin/users', ['get']],
    ['/admin/users/{id}', ['get']], ['/admin/settings', ['get']],
    ['/admin/users/{id}/role', ['patch']], ['/admin/users/{id}/status', ['patch']],
    ['/admin/bookings', ['get']], ['/admin/reports', ['get']],
    ['/reports/bookings', ['get']], ['/admin/activity', ['get']]
  ].map(([pathName, methods]) => [pathName, Object.fromEntries(methods.map((method) => [method, { responses: { 200: { description: 'Successful response' } } }]))]))
}));

app.use(authentication);
app.use(hotelManagement);
app.use(roomManagement);
app.use(bookingManagement);
app.use(paymentManagement);
app.use(notificationManagement);
app.use(reportingAnalytics);

app.use('/api', (_req, res) => res.status(404).json({ error: 'API endpoint not found' }));
const root = path.dirname(fileURLToPath(import.meta.url));
const distPath = path.join(root, '..', 'dist');
const indexPath = path.join(distPath, 'index.html');
if (existsSync(indexPath)) {
  app.use(express.static(distPath));
  app.get('*', (_req, res) => res.sendFile(indexPath));
}
app.use((_req, res) => res.status(404).json({ error: 'Route not found' }));

app.use((error, _req, res, _next) => {
  console.error(error);
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500 ? error.status : 500;
  res.status(status).json({ error: status === 500 ? 'An unexpected server error occurred' : 'Invalid request' });
});

await runMigrations();
const server = app.listen(port, () => console.log(`GrandStay API listening on http://localhost:${port}`));

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down GrandStay API.`);
  server.close(async (error) => {
    if (error) console.error(`Could not close the HTTP server cleanly: ${error.message}`);
    try {
      await pool.end();
      process.exitCode = error ? 1 : 0;
    } catch (poolError) {
      console.error(`Could not close the PostgreSQL pool cleanly: ${poolError.message}`);
      process.exitCode = 1;
    }
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
