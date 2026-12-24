# Contributing

## Local checks

- `npm test` runs fast unit tests.
- `npm run build` verifies the React production bundle.
- `npm run test:integration` builds a separate Compose project, creates an isolated PostgreSQL test volume, seeds it, runs API/database workflows, checks the API/OpenAPI and Nginx web proxy, and tears down only that temporary project.

The integration suite requires Docker Desktop and PowerShell. It does not use or remove the regular `grandstay-db` volume. Do not point integration tests at development/demo data.

## Component changes

1. Put API routes and their controller workflows in the owning `api/components/<component>/routes.js`.
2. Keep business rules in that component's `service.js`; use its `repository.js` for persistence through the shared pool.
3. Add or preserve public endpoints in the OpenAPI inventory in `api/server.js`. Keep existing `/api` paths stable unless a migration is explicitly approved.
4. Reuse shared authentication, event, and payment contracts rather than creating a second pool or direct side-effect path.
5. Keep event-driven notifications/audit writes inside the originating transaction when the workflow is transactional.
6. Place extracted portal pages under `src/portals/{customer,manager,admin}/`; use `src/shared/api.js` for API calls.
7. Update architecture/component/screen documentation when responsibilities or visible workflows change.

Database changes belong in a new, sequentially numbered SQL file under `api/migrations/`; never edit an applied migration. Preserve existing records and constraints. Verify with a fresh isolated integration Compose run and a safe legacy-schema baseline; never clean or recreate the normal demo database to test migrations. Keep development/demo data changes in `api/seed.js`.
