---
applyTo: "backend/routes/**,backend/controllers/**,backend/dtos/**,backend/middleware/**"
---
# Backend API rules

- Mount new routers in `backend/server.js` under `/api/<kebab-case-resource>`.
- Every staff route uses `authenticate` then `requirePermission('<resource>:<action>')`; portal routes use `authenticateClient` instead.
- Add new permission strings to `backend/constants/permissions.js` and mirror them in `frontend/src/constants/enums.js`.
- Validate `:id` params with `validateIdParam()` from `middleware/validateIdParam.js`.
- Validate bodies with Joi schemas on a DTO class in `dtos/<resource>/` via `validateSync(req.body, Dto.createSchema)` (`utils/validationMiddleware.js`).
- Shape output with a `*ResponseDto`; never return raw models (no password hashes, tokens, secrets).
- Responses: `{ success: true, data }` on success, `{ success: false, message }` on error, with correct status (400/401/403/404/409/500).
- Controllers stay thin: no Sequelize queries; call a service in `services/`.
- Wrap handlers in try/catch and log `logger.error(\`<Controller>.<method> Error: ...\`)`.
- Document each route with an `@openapi` JSDoc block (path, summary, tags).
- Record sensitive state changes with `utils/auditLogger.js`.
- Routes needing the raw body (webhooks) must be mounted before `express.json()`.