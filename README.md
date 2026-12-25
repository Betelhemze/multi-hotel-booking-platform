# GrandStay

GrandStay is a multi-hotel booking and management MVP with guest, hotel manager, and platform administrator portals. The visual language and the bundled hotel imagery are based on the supplied Stitch design system.

The current source tree is documented in [`docs/project-structure.md`](./docs/project-structure.md).

## Local development

Requirements: Node.js 20+, PostgreSQL 15+ (or Docker Desktop).

### Use a local PostgreSQL installation

1. Start PostgreSQL and create a development role and database. From `psql` as a PostgreSQL administrator:

   ```sql
   CREATE ROLE grandstay LOGIN PASSWORD 'choose-a-local-password';
   CREATE DATABASE grandstay OWNER grandstay;
   ```

   If the role already exists, set its password with `ALTER ROLE grandstay WITH PASSWORD 'choose-a-local-password';` instead.
2. Copy `.env.example` to `.env`. Set `DATABASE_URL` to the connection URL for that role/database, for example `postgresql://grandstay:choose-a-local-password@localhost:5432/grandstay`. Keep the URL-encoded form for any special characters in the password. Set a private `JWT_SECRET`; leave `DATABASE_SSL=false` for a local PostgreSQL server.
3. Install packages and run the migrations, then seed development data:

   ```powershell
   npm install
   npm run db:migrate
   npm run db:seed
   ```

4. Start the frontend and API with `npm run dev`, then open `http://localhost:5173`. The API is at `http://localhost:4000`; its health endpoint is `http://localhost:4000/api/health`.

Migrations run before the API listens, and can also be run manually with `npm run db:migrate`. On a database that already contains the original GrandStay schema but no migration history, the migration runner verifies all expected tables, columns, constraints, and indexes before safely recording the initial baseline. It does not drop or recreate existing data. An incomplete legacy schema stops migration and reports what needs attention.

Public sign-up always creates a customer. To provision a local administrator, set `INITIAL_ADMIN_EMAIL` and a unique `INITIAL_ADMIN_PASSWORD` of at least 12 characters in `.env`, then run `npm run db:admin`. This command hashes the password, updates an existing administrator for credential rotation, and refuses to overwrite a non-admin account. It does not create demo data. There is no default administrator password.

### Use Docker Compose

Run `docker compose up --build -d`, then `docker compose exec api npm run db:seed` and open `http://localhost:8080`. Compose starts PostgreSQL, the API, and the production-built web app. The API is also available directly at `http://localhost:4000`. The Compose database is separate from any PostgreSQL server installed on the host.

## Render PostgreSQL deployment

Create a Render PostgreSQL database and a Node web service for the API. Use the repository root as the service root, `npm ci` as the build command, and `npm start` as the start command. Set the web service's `DATABASE_URL` to the database's **Internal Database URL** when both services are in the same Render region; this keeps database traffic on Render's private network. Set `DATABASE_SSL=true` when the selected PostgreSQL endpoint requires TLS. The pool uses TLS with certificate verification disabled when that setting is enabled. Also configure a strong, private `JWT_SECRET`, let Render supply `PORT`, and set `CLIENT_ORIGIN` to the deployed Vercel origin (for example, `https://grandstay.example.com`). Multiple comma-separated browser origins are supported. For test checkout, use `PAYMENT_PROVIDER=chapa` with the Chapa test credentials and `FRONTEND_URL` set to the HTTPS Vercel origin; see [Payment provider configuration](#payment-provider-configuration). Keep the Chapa secrets on Render, not Vercel.

The API applies pending migrations before opening its HTTP listener. Migration 004 changes historical successful payments on already-cancelled bookings to `REFUND_REQUIRED` for manual follow-up; it does not claim that any refund has been issued. Configure `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` as private environment variables, then run `npm run db:admin` once from a Render one-off shell to provision the first administrator without inserting demo records. Re-run that command only when intentionally rotating the configured administrator credentials. Run `npm run db:migrate` manually when needed; never run the demo seed command in production. Do not put database credentials in source control. `.env` is ignored by Git; use Render's environment-variable settings for deployed secrets.

## Vercel frontend deployment

Import the repository into Vercel with the repository root (the directory containing `package.json` and `index.html`) as the Root Directory, `npm run build` as the Build Command, and `dist` as the Output Directory. The root `.vercelignore` excludes the Render backend's root-level `api/` directory, so Vercel cannot discover its Express files as serverless functions; the backend directory remains unchanged for Render. Add `VITE_API_URL` as an environment variable containing only the public Render API origin, with no trailing slash or `/api` suffix (for example, `https://grandstay-api.onrender.com`). The frontend adds `/api` to that origin. `vercel.json` rewrites nested frontend paths to the SPA entry point. In Render, set `CLIENT_ORIGIN` to the exact deployed Vercel origin so browser API calls pass CORS checks. Keep backend secrets such as `DATABASE_URL`, `JWT_SECRET`, and Chapa credentials out of Vercel and all `VITE_` variables.

For local development, leave `VITE_API_URL` unset; Vite continues to proxy `/api` to `http://localhost:4000`. The root `.env.example` has a blank `VITE_API_URL` placeholder for this optional override.

## Database change workflow

Do not edit a migration after it has been applied anywhere. Add the next sequentially numbered SQL file under `api/migrations/` (for example, `006_add_booking_field.sql`), test it against a fresh isolated database and an existing-schema baseline, and deploy it with the application. The migration runner takes a PostgreSQL advisory lock, wraps each file and its history record in one transaction, and skips migrations already present in `schema_migrations`. Keep demo data changes in `api/seed.js`, not in migrations.

## Development-only demo accounts

The following development accounts use `GrandStay2026!`:

| Role | Email |
| --- | --- |
| Hotel manager — Harborview | `manager@grandstay.test` |
| Hotel manager — Alpine Crest | `manager2@grandstay.test` |
| Customer | `guest@grandstay.test` |
| Customer | `guest2@grandstay.test` |
| Customer | `guest3@grandstay.test` |

Do not use these credentials, the integration-only administrator credentials, or the Compose database password outside local development. The mock payment provider never handles card details or real money. To demonstrate a failed payment, set `MOCK_PAYMENT_RESULT=failed` on the API server and restart it; payment verification is performed by the backend adapter.

## Payment provider configuration

The payment module supports the existing mock provider and Chapa API v2 Hosted Checkout. Room prices and booking totals are stored and displayed in ETB. Chapa expects amounts in integer cents, so a stored booking total of 125.50 ETB is initialized as 12550. The server loads the amount and customer details from PostgreSQL; it never accepts a price from the browser. Keep `PAYMENT_PROVIDER=mock` for local development, or choose `chapa` only when configured with Chapa **test-mode** credentials.

| Variable | Purpose |
| --- | --- |
| `PAYMENT_PROVIDER` | `mock` or `chapa`. Defaults to `mock`. |
| `CHAPA_MODE` | `test` or `live`. Keep `test`; live payments have not been enabled. |
| `CHAPA_SECRET_KEY` | Private Chapa API key; backend only. |
| `CHAPA_WEBHOOK_SECRET` | HMAC-SHA256 signing secret configured for the Chapa webhook. |
| `CHAPA_BASE_URL` | HTTPS API origin; defaults to `https://api.chapa.global`. The adapter appends `/v2`. |
| `FRONTEND_URL` | Frontend origin used for the Chapa return URL. |
| `CLIENT_ORIGIN` | Allowed frontend origin for API CORS; use the Vercel site URL on Render. |

To enable test checkout locally, set `PAYMENT_PROVIDER=chapa`, `CHAPA_MODE=test`, `CHAPA_SECRET_KEY`, `CHAPA_WEBHOOK_SECRET`, and `CHAPA_BASE_URL=https://api.chapa.global` in the backend environment. Chapa requires an HTTPS return URL, so use a public HTTPS frontend origin (for example, the Vercel URL) for `FRONTEND_URL`, even when running the API locally. On Render, set both `FRONTEND_URL` and `CLIENT_ORIGIN` to `https://multi-hotel-booking-platform.vercel.app`; keep the API key and webhook secret in Render's private environment settings. Do not place them in Vercel variables, `VITE_` variables, frontend source, logs, or Git.

Register this HTTPS URL in the Chapa dashboard, selecting the **Signature / x-chapa-signature** authentication method and using the same webhook secret as `CHAPA_WEBHOOK_SECRET`:

`https://multi-hotel-booking-platform.onrender.com/api/payments/chapa/webhook`

The webhook handler authenticates the exact raw request bytes, verifies the payment with Chapa, checks the merchant reference, Chapa reference, ETB amount, and mode against the stored payment, then applies the result transactionally. The frontend returns to `/payment/:bookingId/return?paymentId=...` and asks the backend to verify; the return query itself is never considered payment proof. The cancellation page likewise displays only the backend-verified status. Chapa cancellations/failures release pending bookings; paid-booking refunds are not automated and remain `REFUND_REQUIRED` until an actual refund is confirmed.

Tests use mock HTTP responses and do not need real Chapa credentials. Chapa v2 reference material: [Hosted Checkout](https://docs.chapa.global/docs/v2/integrations/accept-payment), [Verify Payments](https://docs.chapa.global/docs/v2/integrations/verify-payment), and [Webhook Overview](https://docs.chapa.global/docs/v2/integrations/webhooks).

## Included workflows

- Browse approved hotels, filter by rating, nightly price, and facilities, check dates and room capacity, create a pending booking, and complete payment through the selected mock or Chapa provider.
- Expire stale pending inventory during booking attempts; PostgreSQL exclusion constraints and per-room transaction locks protect against overlapping reservations.
- Enforce that each hotel has at most one assigned manager and each manager can manage at most one hotel, with manager role and hotel/room ownership constraints in the database and API.
- Customers may submit hotel applications from their dashboard. Administrator approval promotes the applicant and assigns the hotel in one transaction; rejection retains the application and reason without granting manager access.
- Cancel a customer's pending or confirmed booking before check-in; a successful payment on a cancelled booking is marked `REFUND_REQUIRED` until an actual refund workflow confirms completion.
- Submit a manager-owned hotel for review; admins approve or reject it and the manager receives an in-app notification.
- Managers update assigned hotel profiles, create or edit room types, add multiple physical room units, change base nightly rates, pause or activate rooms, and manage date-specific availability and price overrides from the calendar. Administrators review applications, manage users and account status, monitor hotels and bookings, view database-backed platform reports, and review immutable audit activity.
- Guests have a dedicated dashboard, booking list, and reservation detail/cancellation page. Managers can open reservation details. Admins have hotel and user detail pages plus a read-only system settings page.
- Export booking and report rows as CSV. PDF and Excel exports are not implemented.

## API and tests

- OpenAPI JSON: `GET /api/openapi.json`
- Health: `GET /api/health`
- Run unit tests: `npm test`
- Run a clean, isolated Docker integration suite: `npm run test:integration`
- Build the frontend: `npm run build`

The backend is a modular monolith, not seven separately deployed services. `api/server.js` is the composition root and mounts the seven component routers under `api/components/`. Each component has a route/controller module and a repository adapter that uses the one shared PostgreSQL pool. Shared authentication, HTTP helpers, event infrastructure, and public contracts live outside the domain components. Booking, payment, cancellation, and hotel-review operations publish awaited in-process application events. Notification and audit handlers consume those events using the same database transaction where the workflow is transactional; no external message broker is used.

The room availability interface is `GET /api/rooms/availability`; managers use `GET /api/rooms/calendar` and `PATCH /api/rooms/:id/availability` for date-level inventory and nightly-price overrides. Booking creation rechecks all dates under a transaction and room lock, prices each night from the effective rate, and remains protected by PostgreSQL's overlap exclusion constraint. `PaymentAdapter` implements the public payment-provider contract. The mock provider never handles card details or real money.

The frontend keeps its existing app shell and primary discovery/checkout screens in `src/App.jsx`; extracted customer, manager, and admin pages live under `src/portals/`, and API/feedback helpers live in `src/shared/`. The screen inventory and remaining Stitch-design differences are tracked in [`docs/screen-coverage.md`](./docs/screen-coverage.md).

The integration command builds and starts a uniquely named Compose project with a newly created test-only PostgreSQL volume, seeds it, runs API/database workflows, checks the API/OpenAPI and web proxy, then removes only that temporary project and volume. It does not stop or alter the normal `hotel` Compose project or its `grandstay-db` volume. Review deployment security, rate limiting, monitoring, secrets, and payment-provider credentials before any production use.

Architecture, component ownership/dependencies, API boundaries, and contribution rules are described in [`docs/architecture.md`](./docs/architecture.md), [`docs/component-ownership.md`](./docs/component-ownership.md), and [`CONTRIBUTING.md`](./CONTRIBUTING.md).
