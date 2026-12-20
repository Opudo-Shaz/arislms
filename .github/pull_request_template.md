## What changed
<!-- Short summary. Area: backend / frontend / portal / both. -->

## Why
<!-- Ticket, bug, or decision. Link the ADR if one applies. -->

## How it was verified
<!-- Tests and inputs, including edge cases. Call out behaviour changes. -->

## Checklist
- [ ] `cd backend && npm test` passes; tests added for new logic
- [ ] `cd frontend && npm run lint` clean
- [ ] New endpoints: `authenticate` + `requirePermission`, Joi validation, `@openapi` docs
- [ ] New permissions added to `backend/constants/permissions.js` and `frontend/src/constants/enums.js`
- [ ] Model/schema changes noted; backfill script added in `backend/scripts/` if needed
- [ ] New env vars added to `.env.example`
- [ ] `CHANGELOG.md` updated