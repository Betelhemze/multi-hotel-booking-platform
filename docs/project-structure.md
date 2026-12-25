# GrandStay project structure

This tree reflects the current source layout. Generated `node_modules/` and `dist/` directories and the local secret-bearing `.env` file are omitted.

```text
hotel/
├── api/
│   ├── components/
│   │   ├── authentication/
│   │   │   ├── index.js
│   │   │   ├── repository.js
│   │   │   ├── routes.js
│   │   │   └── service.js
│   │   ├── booking-management/
│   │   │   ├── index.js
│   │   │   ├── repository.js
│   │   │   ├── routes.js
│   │   │   └── service.js
│   │   ├── hotel-management/
│   │   │   ├── index.js
│   │   │   ├── repository.js
│   │   │   ├── routes.js
│   │   │   └── service.js
│   │   ├── notification-management/
│   │   │   ├── index.js
│   │   │   ├── repository.js
│   │   │   ├── routes.js
│   │   │   └── service.js
│   │   ├── payment-management/
│   │   │   ├── index.js
│   │   │   ├── repository.js
│   │   │   ├── routes.js
│   │   │   └── service.js
│   │   ├── reporting-analytics/
│   │   │   ├── index.js
│   │   │   ├── repository.js
│   │   │   ├── routes.js
│   │   │   └── service.js
│   │   └── room-management/
│   │       ├── index.js
│   │       ├── repository.js
│   │       ├── routes.js
│   │       ├── service.js
│   │       └── service.test.js
│   ├── contracts/
│   │   └── payment-port.js
│   ├── migrations/
│   │   ├── 001_initial_schema.sql
│   │   ├── 002_recent_activity_indexes.sql
│   │   ├── 003_secure_hotel_onboarding_admin.sql
│   │   ├── 004_payment_refund_required.sql
│   │   └── 005_chapa_hosted_checkout.sql
│   ├── shared/
│   │   ├── database/
│   │   │   ├── migrate.js
│   │   │   └── pool.js
│   │   ├── events/
│   │   │   └── application-events.js
│   │   ├── middleware/
│   │   │   └── authentication.js
│   │   ├── http.js
│   │   └── validation.js
│   ├── application-events.js
│   ├── application-events.test.js
│   ├── auth.js
│   ├── booking-rules.js
│   ├── booking-rules.test.js
│   ├── db.js
│   ├── event-handlers.js
│   ├── integration.integration.js
│   ├── migrate.js
│   ├── payment-adapter.js
│   ├── payment-adapter.test.js
│   ├── payment-config.test.js
│   ├── provision-admin.js
│   ├── seed.js
│   └── server.js
├── docs/
│   ├── architecture.md
│   ├── component-ownership.md
│   ├── project-structure.md
│   └── screen-coverage.md
├── public/
│   └── images/
│       ├── alpine.png
│       ├── azure.png
│       ├── harborview.png
│       └── hero.png
├── scripts/
│   └── test-integration.ps1
├── src/
│   ├── portals/
│   │   ├── admin/
│   │   │   ├── HotelDetailsPage.jsx
│   │   │   ├── SystemSettingsPage.jsx
│   │   │   └── UserDetailsPage.jsx
│   │   ├── customer/
│   │   │   ├── BookingDetailPage.jsx
│   │   │   ├── CustomerDashboardPage.jsx
│   │   │   └── HotelApplicationPage.jsx
│   │   └── manager/
│   │       ├── ReservationDetailsPage.jsx
│   │       ├── RoomCalendar.jsx
│   │       └── RoomTypeManagement.jsx
│   ├── shared/
│   │   ├── config/
│   │   │   └── payment.js
│   │   ├── api.js
│   │   └── PageFeedback.jsx
│   ├── App.jsx
│   ├── main.jsx
│   ├── RevenueChart.jsx
│   └── styles.css
├── web/
│   ├── Dockerfile
│   └── nginx.conf
├── .dockerignore
├── .env.example
├── .gitignore
├── CONTRIBUTING.md
├── docker-compose.integration.yml
├── docker-compose.yml
├── Dockerfile
├── index.html
├── package.json
├── package-lock.json
├── postcss.config.js
├── README.md
├── tailwind.config.js
└── vite.config.js
```

## What the main directories contain

- `api/components/`: the seven backend component routers, services, and repository adapters.
- `api/shared/`: the shared PostgreSQL pool, authentication middleware, HTTP and BIGINT ID validation helpers, and application event bus.
- `api/shared/config/`: backend-only payment-provider and Chapa environment configuration.
- `api/migrations/`: ordered, transactional PostgreSQL migrations tracked in `schema_migrations`; migrations also safely baseline a verified pre-migration GrandStay schema. Migration 004 adds an explicit refund-required payment state; migration 005 adds Chapa Hosted Checkout metadata and webhook replay protection.
- `api/provision-admin.js`: one-off administrator bootstrap and credential rotation; separate from demo seeding.
- `api/seed.js`: local development/demo accounts and sample hotel, room, booking, and notification data.
- `api/contracts/`: public backend boundaries such as the payment-provider port.
- `src/portals/`: customer, manager, and administrator page modules.
- `src/shared/`: the frontend API client and common loading/error feedback.
- `public/images/`: local hotel and hero imagery.
- `docs/`: architecture, ownership, project structure, and screen coverage documentation.
- `scripts/`: repeatable PowerShell integration-test orchestration.
- `web/`: production Nginx image and configuration.
