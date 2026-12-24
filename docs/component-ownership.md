# Component ownership and dependency matrix

The components are modules in one deployable backend. API paths remain under `/api`; route and response compatibility is preserved. Teams can work independently on a component when they keep its public routes/contracts stable and avoid direct imports of another component's repository.

## Component responsibilities

| Component | API responsibility | Main data | Service rules / cross-cutting dependency | Frontend ownership |
| --- | --- | --- | --- | --- |
| Authentication | Register/login, current user/profile, admin user roles | `users` | Role is refreshed from PostgreSQL on authenticated requests; password hashing stays in its service | `AuthPage`, profile, shared auth context in `src/App.jsx` |
| Hotel Management | Public hotel search/details, manager hotel submission/profile, admin approval/details | `hotels`, `room_types` | Hotel ownership lookup is exposed through its service; hotel-review events are transactional | Hotel listing/details and manager hotel profile |
| Room Management | Search availability, manager inventory, type/unit CRUD, calendar/rate overrides | `rooms`, `room_types`, `room_availability` | Uses booking stay validation and hotel ownership service; changes lock owned room rows | `src/portals/manager/RoomTypeManagement.jsx`, `RoomCalendar.jsx` |
| Booking Management | Create/list/read/cancel reservations and customer dashboard | `bookings` | Date/capacity/cancellation rules; per-room transaction lock and PostgreSQL exclusion constraint | Customer dashboard/details and manager reservation details |
| Payment Management | Initiate and verify payment | `payments` | `PaymentPort` contract and server-side result verification | Existing checkout/confirmation screens |
| Notification Management | List and mark current user's notifications read | `notifications`, `audit_logs` | Event subscribers use the caller's transaction client when supplied | `NotificationsMenu` in `src/App.jsx` |
| Reporting & Analytics | Manager/admin dashboards, reports, user detail, informational settings | Aggregated views across platform tables | Manager report scope is resolved from the owning hotel; admin access is explicit | Existing manager/admin shells and admin detail pages |

## Dependency direction

| Caller | Allowed dependency | Purpose |
| --- | --- | --- |
| `api/server.js` | Component `index.js` modules | Compose and mount routers |
| Component routes | Same component services/repository | HTTP handling, business workflow, and data access |
| Room Management | Booking rules; Hotel Management ownership service | Reuse stay validation and enforce hotel ownership |
| Reporting & Analytics | Hotel Management ownership service | Scope manager data to the manager's property |
| Hotel/Booking/Payment components | Shared event API | Publish domain events without importing notification persistence |
| Notification Management | Shared event API and database pool | Subscribe to events and persist notifications/audit records |
| All repositories | Shared database pool | One PostgreSQL connection pool and transaction boundary |
| Payment Management | `PaymentPort` contract | Isolate provider-specific behavior |
| React portals | Shared frontend API helper | Consistent `/api` requests and bearer token handling |

Do not import a different component's repository. Cross-component data access should be exposed through a service or an application event. Preserve public API URLs and database safety invariants when a component changes.

## Suggested four-person work split

| Contributor | Primary ownership | Review focus |
| --- | --- | --- |
| A | Authentication and Booking Management | Access control, booking/cancellation lifecycle, customer portal |
| B | Hotel and Room Management | Manager ownership, schema changes, inventory/calendar correctness |
| C | Payment and Notification Management | Payment-provider contract, transaction/event behavior, audit trail |
| D | Reporting & Analytics, shared integration and docs | Role scoping, clean Compose tests, cross-component contract accuracy |

Keep one person accountable for integrating migrations/schema changes and reviewing cross-component API behavior. These are ownership suggestions, not separate services or independent release units.
