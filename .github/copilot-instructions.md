# Copilot Instructions – ArisLMS

## What this is
Loan management system for lenders/SACCOs: clients, loan products, loans, repayments, collateral, ledger/accounting, notifications (SMS/WhatsApp/email) and a client self-service portal.
`backend/` is a REST API (`/api/*`) consumed by the `frontend/` staff admin UI and client portal. Depends on PostgreSQL, optional S3, Twilio/SMS gateways, SMTP.

## Stack
- Backend: Node.js (CommonJS), Express 5, Sequelize 6 + PostgreSQL, Joi, JWT, Winston, Swagger (swagger-jsdoc), node-cron, `node:test`.
- Frontend: React 19 + Vite, CoreUI, React Router 7, TanStack Query, axios, Redux; ESLint + Prettier.
- Package manager: npm (separate `package.json` in `backend/` and `frontend/`).

## Commands
- Full test suite: `cd backend && npm test`
- Single file: `cd backend && node --test tests/<name>.test.js`
- Lint/format: `cd frontend && npm run lint` (backend has no linter)
- Local run: Postgres running + `backend/.env` (see `.env.example`); `cd backend && npm run dev` and `cd frontend && npm start` (Vite, :5173)

## Conventions (project-wide only)
- Layering: `routes/` → `controllers/` (HTTP only) → `services/` (business + DB logic) → `models/`.
- Fixed value sets live in `backend/enums/`; never hardcode status/type strings.
- Log with `config/logger` (Winston), never `console.log`.
- Read config via `process.env` loaded by `config/env.js`; never commit secrets or `.env`.
- Frontend calls the API only through `frontend/src/api/*Api.js` (shared `http.js` / `portalHttp.js`).
- Staff and client-portal auth are separate principals; never let one token type reach the other's routes.

## Boundaries
- Never edit `backend/uploads/`, `logs/`, `frontend/build/`, or `node_modules/`.
- Schema changes: update the model (applied by `sequelize.sync({ alter: true })`); add a script in `backend/scripts/` for data backfills or anything `alter` can't do.
- Don't serve uploads statically; files go through authenticated document endpoints.
- Ask before running seeders/migration scripts against a shared database.

## Definition of done
- `npm test` passes; new backend logic has a `node:test` test in `backend/tests/`.
- Frontend `npm run lint` clean for touched files.
- New/changed endpoints have `@openapi` docs and permission checks.
- `CHANGELOG.md` updated for user-visible changes.