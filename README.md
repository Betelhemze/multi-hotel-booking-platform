# GrandStay: Multi-Hotel Booking and Management Platform

**Addis Ababa Science and Technology University**

**Department of Software Engineering**

**Software Component Design**

## Project team

| No. | Name | ID Number |
| --- | --- | --- |
| 1 | BASLIEL MESFIN AMARE | ETS0200/15 |
| 2 | BEAMLAK DEREJE MANDEFRO | ETS0204/15 |
| 3 | BETELHEM WONDALE ASSEFA | ETS0261/15 |
| 4 | BEIMNET MELESE KEBEDE | ETS0219/15 |

GrandStay is a web application for discovering hotels, booking rooms, and managing hotel operations. It supports three roles:

| Role | Main tasks |
| --- | --- |
| Customer | Search hotels and availability, book rooms, manage reservations, and receive notifications. |
| Hotel manager | Manage an assigned hotel, room types, rooms, prices, availability, and bookings. |
| Administrator | Review hotel applications and manage users, hotels, bookings, reports, and audit activity. |

The application uses a React and Vite frontend, an Express API, and PostgreSQL. Payments use the local mock provider by default; Chapa Hosted Checkout can be configured for test mode.

## Project documentation

| Document | What it covers |
| --- | --- |
| [Multi-Hotel Booking and Management Platform report](<./_MULTI-HOTEL BOOKING AND MANAGEMENT PLATFORM.pdf>) | Project goals, requirements, design, and implementation documentation. |
| [Architecture](./docs/architecture.md) | Application structure and runtime boundaries. |
| [Component ownership](./docs/component-ownership.md) | Responsibilities of the backend components. |
| [Project structure](./docs/project-structure.md) | Repository folders and their purpose. |
| [Screen coverage](./docs/screen-coverage.md) | Frontend screens and supported workflows. |
| [OpenAPI contract](./contracts/openapi.yaml) and [AsyncAPI contract](./contracts/asyncapi.yaml) | HTTP operations and in-process event payloads. |
| [View the Figma Design](https://www.figma.com/design/Yi1iSbSP0lKShL9UZqNqhM/GrandStay--UI-Design?node-id=0-1&t=ihskTu5vpCgDOpqo-1) | UI design mockups and screen layouts for the GrandStay platform. |

## Local development

Requirements: Node.js 20+ and PostgreSQL 15+ (or Docker Desktop). The contract validator requires Node.js 22.19+.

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

Copy `.env.example` to `.env` and set a URL-safe local `POSTGRES_PASSWORD` plus a strong `JWT_SECRET`. Then run `docker compose up --build -d`, run `docker compose exec api npm run db:seed`, and open `http://localhost:8080`. Compose starts PostgreSQL, the API, and the production-built web app. PostgreSQL, API, and web host ports can be changed in `.env` if local ports are occupied; PostgreSQL is published only on localhost. This is a local-development configuration, not a production deployment recipe.

## Render PostgreSQL deployment

Create a Render PostgreSQL database and a Node web service for the API. Use the repository root as the service root, `npm ci` as the build command, and `npm start` as the start command. Set the web service's `DATABASE_URL` to the database's **Internal Database URL** when both services are in the same Render region; this keeps database traffic on Render's private network. Set `DATABASE_SSL=true` when the selected PostgreSQL endpoint requires TLS. The pool uses TLS with certificate verification disabled when that setting is enabled. Also configure a strong, private `JWT_SECRET`, let Render supply `PORT`, and set `CLIENT_ORIGIN` to the deployed Vercel origin (for example, `https://grandstay.example.com`). Multiple comma-separated browser origins are supported. For test checkout, use `PAYMENT_PROVIDER=chapa` with the Chapa test credentials and `FRONTEND_URL` set to the HTTPS Vercel origin; see [Payment provider configuration](#payment-provider-configuration). Keep the Chapa secrets on Render, not Vercel.

The API applies pending migrations before opening its HTTP listener. Migration 004 changes historical successful payments on already-cancelled bookings to `REFUND_REQUIRED` for manual follow-up; it does not claim that any refund has been issued. Configure `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` as private environment variables, then run `npm run db:admin` once from a Render one-off shell to provision the first administrator without inserting demo records. Re-run that command only when intentionally rotating the configured administrator credentials. Run `npm run db:migrate` manually when needed; never run the demo seed command in production. Do not put database credentials in source control. `.env` is ignored by Git; use Render's environment-variable settings for deployed secrets.

## Vercel frontend deployment

Import the repository into Vercel with the repository root (the directory containing `package.json` and `index.html`) as the Root Directory, `npm run build` as the Build Command, and `dist` as the Output Directory. The root `.vercelignore` excludes the Render backend's root-level `api/` directory, so Vercel cannot discover its Express files as serverless functions; the backend directory remains unchanged for Render. Add `VITE_API_URL` as an environment variable containing only the public Render API origin, with no trailing slash or `/api` suffix (for example, `https://grandstay-api.onrender.com`). The frontend adds `/api` to that origin. `vercel.json` rewrites nested frontend paths to the SPA entry point. In Render, set `CLIENT_ORIGIN` to the exact deployed Vercel origin so browser API calls pass CORS checks. Keep backend secrets such as `DATABASE_URL`, `JWT_SECRET`, and Chapa credentials out of Vercel and all `VITE_` variables.

For local development, leave `VITE_API_URL` unset; Vite continues to proxy `/api` to `http://localhost:4000`. The root `.env.example` has a blank `VITE_API_URL` placeholder for this optional override.

## Payment provider configuration

The payment module supports mock payments and Chapa API v2 Hosted Checkout. Booking amounts are read from PostgreSQL and handled in ETB; the backend verifies payment results. Use `PAYMENT_PROVIDER=mock` for local development or configure Chapa with test credentials before setting it to `chapa`.

| Variable | Purpose |
| --- | --- |
| `PAYMENT_PROVIDER` | `mock` or `chapa`. Defaults to `mock`. |
| `CHAPA_MODE` | `test` or `live`. Keep `test`; live payments have not been enabled. |
| `CHAPA_SECRET_KEY` | Private Chapa API key; backend only. |
| `CHAPA_WEBHOOK_SECRET` | HMAC-SHA256 signing secret configured for the Chapa webhook. |
| `CHAPA_BASE_URL` | HTTPS API origin; defaults to `https://api.chapa.global`. The adapter appends `/v2`. |
| `FRONTEND_URL` | Frontend origin used for the Chapa return URL. |
| `CLIENT_ORIGIN` | Allowed frontend origin for API CORS; use the Vercel site URL on Render. |

For test checkout, configure `PAYMENT_PROVIDER=chapa`, `CHAPA_MODE=test`, `CHAPA_SECRET_KEY`, `CHAPA_WEBHOOK_SECRET`, and `CHAPA_BASE_URL=https://api.chapa.global` on the backend. Set `FRONTEND_URL` and `CLIENT_ORIGIN` to the frontend origin. Chapa secrets belong only in the backend's private environment settings, never in Vercel variables, `VITE_` variables, frontend source, or Git.

Register this HTTPS URL in the Chapa dashboard, selecting the **Signature / x-chapa-signature** authentication method and using the same webhook secret as `CHAPA_WEBHOOK_SECRET`:

`https://multi-hotel-booking-platform.onrender.com/api/payments/chapa/webhook`

The webhook handler verifies the signature and confirms payment with Chapa before updating the stored payment. The frontend also asks the backend to verify returned payments; a browser redirect alone is not proof of payment. Refunds are not automated.

Tests use mock HTTP responses and do not need real Chapa credentials. Chapa v2 reference material: [Hosted Checkout](https://docs.chapa.global/docs/v2/integrations/accept-payment), [Verify Payments](https://docs.chapa.global/docs/v2/integrations/verify-payment), and [Webhook Overview](https://docs.chapa.global/docs/v2/integrations/webhooks).

## Main features

- Browse hotels, check availability, book rooms, and manage reservations.
- Customer hotel applications and administrator review/approval.
- Manager tools for hotel profiles, rooms, prices, availability, and bookings.
- Administrator tools for users, hotels, bookings, reports, and audit activity.
- In-app notifications and CSV exports.

## API and tests

- OpenAPI JSON: `GET /api/openapi.json`
- Health: `GET /api/health`
- Run unit tests: `npm test`
- Run backend tests: `npm run test:backend`
- Run frontend tests: `npm run test:frontend`
- Validate the OpenAPI and AsyncAPI contracts: `npm run contracts:validate`
- Run a clean, isolated Docker integration suite: `npm run test:integration`
- Build the frontend: `npm run build`

The application is a modular monolith with a React/Vite frontend, Node.js/Express API, and PostgreSQL database. See [architecture](./docs/architecture.md), [component ownership](./docs/component-ownership.md), [project structure](./docs/project-structure.md), and [screen coverage](./docs/screen-coverage.md) for technical details.

Contribution guidelines are in [`CONTRIBUTING.md`](./CONTRIBUTING.md).
