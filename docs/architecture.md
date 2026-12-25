# GrandStay architecture

## Shape

GrandStay is a modular monolith: one React app, one Express process, one PostgreSQL database, and one Compose deployment. The component boundaries are code-level boundaries, not separately deployable microservices.

```mermaid
flowchart LR
  guest[Guest / Manager / Admin]
  browser[React app<br/>src/App.jsx + src/portals]
  nginx[Nginx web container<br/>same-origin /api proxy]
  root[Express composition root<br/>api/server.js]

  subgraph backend[Seven backend components]
    auth[Authentication]
    hotels[Hotel Management]
    rooms[Room Management]
    bookings[Booking Management]
    payments[Payment Management]
    notifications[Notification Management]
    reports[Reporting & Analytics]
  end

  shared[Shared infrastructure<br/>auth, DB pool, HTTP helpers, events]
  repositories[Component repositories]
  postgres[(PostgreSQL)]
  port[Payment provider port]
  mock[Mock provider]
  chapa[Chapa API v2 Hosted Checkout]

  guest -->|HTTPS / browser navigation| browser
  browser -->|JSON over same-origin /api<br/>Bearer JWT| nginx
  nginx -->|HTTP proxy| root
  root --> auth
  root --> hotels
  root --> rooms
  root --> bookings
  root --> payments
  root --> notifications
  root --> reports
  auth --> repositories
  hotels --> repositories
  rooms --> repositories
  bookings --> repositories
  payments --> repositories
  notifications --> repositories
  reports --> repositories
  backend -.-> shared
  repositories -->|node-postgres pool / SQL| postgres
  payments --> port
  port --> mock
  port --> chapa
  bookings -->|awaited in-process events| notifications
  payments -->|awaited in-process events| notifications
  hotels -->|awaited in-process events| notifications
```

## Request and booking workflow

1. React portal pages call the shared `src/shared/api.js` helper. It sends JSON to `/api`, attaching the signed-in user's bearer token when present.
2. The web container's Nginx configuration forwards `/api` to Express. Vite uses the same API prefix during local development.
3. `api/server.js` installs CORS, preserves raw webhook bytes before JSON parsing, documents the API, mounts each component router, and initializes the database. It owns process startup and the API/SPA fallback only.
4. Each component router authenticates/authorizes the request, runs its controller workflow and service rules, then uses its own repository adapter. All adapters share the same `api/shared/database/pool.js` pool.
5. Booking creation validates the stay and room capacity, locks the room in a PostgreSQL transaction, expires stale pending holds, checks per-date blocks and booking overlaps, computes the nightly total, and inserts the reservation. A GiST exclusion constraint remains the final protection against overlapping pending/confirmed reservations.
6. Payment initiation, cancellation, and verification run through `PaymentAdapter` and the `PaymentPort` contract. In Chapa mode, the API derives amount and customer details from PostgreSQL, redirects to Hosted Checkout, and verifies provider responses/webhooks before confirming a booking. The client does not decide whether the provider succeeded.
7. Booking, payment, cancellation, and hotel-review workflows publish awaited application events. Notification Management writes notifications and audit rows with the originating transaction client when one is supplied. The event bus is in-process and is not a durable queue.

## Component and folder map

| Area | Location | Responsibility |
| --- | --- | --- |
| Composition root | `api/server.js` | HTTP setup, router mounting, startup, fallback handling |
| Authentication | `api/components/authentication/` | Registration, login, current profile, password service |
| Hotel Management | `api/components/hotel-management/` | Hotel listings, manager profile, admin review |
| Room Management | `api/components/room-management/` | Room types/units, search availability, date calendar and rates |
| Booking Management | `api/components/booking-management/` | Reservation lifecycle, guest dashboard, cancellation rules |
| Payment Management | `api/components/payment-management/` | Payment initiation/verification and provider adapter |
| Notification Management | `api/components/notification-management/` | Notification API and event subscribers/audit side effects |
| Reporting & Analytics | `api/components/reporting-analytics/` | Manager/admin dashboards, users, settings, reports |
| Shared backend | `api/shared/` | One database pool, authentication middleware, HTTP helpers, event bus |
| Public contracts | `api/contracts/` | Provider-port boundary |
| Frontend shared | `src/shared/` | API client and common page feedback |
| Customer portal | `src/portals/customer/` | Customer dashboard and booking details |
| Manager portal | `src/portals/manager/` | Reservation details, inventory editor, calendar |
| Admin portal | `src/portals/admin/` | Hotel/user detail and safe settings views |
| Existing app shell | `src/App.jsx` | Main navigation, discovery, checkout, portal shells and existing screens |

Within each backend component, `routes.js` contains Express routes and their request/controller workflows, `service.js` contains domain rules/workflows, and `repository.js` binds data access to the shared pool. `index.js` is the router's public composition interface. Existing top-level `api/auth.js`, `api/db.js`, `api/application-events.js`, `api/booking-rules.js`, `api/payment-adapter.js`, and `api/event-handlers.js` remain as compatibility re-exports/entry points for existing imports.

## Communication and persistence guarantees

- Browser to API: same-origin HTTP JSON; JWT bearer authentication for protected routes.
- Component to component: direct JavaScript imports for shared domain rules, plus awaited in-process events for notification/audit reactions. No RPC or broker is used.
- Component to persistence: parameterized SQL through component repository adapters and one shared `pg.Pool`.
- Database invariants: manager/hotel ownership constraints, room/type ownership, booking exclusion constraints, and transactions supplement route-level validation.
- Payment provider: internal async JavaScript port; supports the server-configured mock adapter and Chapa API v2 Hosted Checkout.
- Integration testing: the PowerShell runner creates a random Compose project and a new, isolated test volume, runs seed/API/browser-proxy checks, and removes only that temporary project and volume.

## Known boundaries

The room calendar stores one date override per room/day. It is not a channel manager or external inventory synchronization system. The mock payment provider and in-memory event bus are demo implementations. The full 46-screen Stitch bundle is not fully reproduced; current implementation coverage is itemized in [`screen-coverage.md`](./screen-coverage.md).
