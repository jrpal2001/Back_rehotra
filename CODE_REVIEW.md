# Senior Backend Engineer Code Review — `src/`

**Scope:** Bugs, security, and optimization across the Rehotra backend.

---

## Critical — Security

### 1. IDOR: Tenant data accessible by any authenticated user

**Where:** `src/controllers/rent.controller.js`, `src/routes/auth/user.routes.js`

**Issue:** These endpoints take `tenantId` (or similar) from the URL but **do not verify** that the logged-in user is allowed to access that tenant:

| Endpoint | Handler | Risk |
|----------|---------|------|
| `GET /auth/current/:tenantId` | `getCurrentRent` | Any user can read any tenant’s current rent (amounts, due dates, payments). |
| `POST /auth/generate-next/:tenantId` | `generateNextMonthRent` | Any user can trigger next-month rent generation for any tenant. |
| `GET /auth/rent/shared-flat-history/:tenantId` | `getSharedFlatRentHistory` | Any user can read any tenant’s flat rent history. |

**Fix:** After resolving the tenant, enforce access:

- **Tenant role:** allow only when `req.user._id.toString() === tenantId` (or equivalent).
- **Owner role:** allow only when the tenant’s building/flat is owned by `req.user._id`.
- **Manager role:** allow only when the tenant’s building/flat is in the manager’s assigned properties.

Apply the same principle to any other endpoint that takes a tenant (or resource) ID from params/query and returns sensitive data.

---

### 2. IDOR: Dashboard flats by building

**Where:** `src/controllers/flat/flat.controller.js` — `getDashboardAllFlats`

**Issue:** The handler uses `buildingId` from params and only checks that the building exists. It **does not** check that `req.user` is the building’s owner or an assigned manager. Any authenticated user can call:

`GET /flat/dashboard/flats/:buildingId`

with an arbitrary `buildingId` and get the full list of flats, tenants, due dates, and payment status for that building.

**Fix:** After loading the building, enforce:

- **Owner:** `building.owner.toString() === req.user._id.toString()`
- **Manager:** building is in the manager’s `assignedProperties` (or equivalent).

Return 403 if the user is neither the owner nor an assigned manager.

---

### 3. No rate limiting on auth and sensitive routes

**Where:** `src/app.js`, auth routes (e.g. login, OTP, register)

**Issue:** No rate limiting on:

- OTP send/verify (brute-force or OTP abuse).
- Login (brute-force).
- Password/OTP reset flows if any.

**Fix:** Add a rate-limiting middleware (e.g. `express-rate-limit`) for:

- `/auth/*` (stricter for OTP/login).
- Optionally a general API limit for other routes.

---

### 4. Regex from user input (ReDoS / unexpected behavior)

**Where:** e.g. `src/controllers/flat/flat.controller.js` (getDashboardAllFlats), `src/controllers/common.controller.js`

**Issue:** User-controlled `search` (and similar) is passed into `$regex` with only `$options: "i"`. Malicious or complex input can:

- Cause ReDoS (catastrophic backtracking).
- Change match semantics (e.g. `.`, `*`, `(`, `)`).

**Example:**  
`query.flatNumber = { $regex: flatNo, $options: "i" };`  
`searchRegex = { $regex: search.trim(), $options: "i" };`

**Fix:** Escape regex metacharacters before using in `$regex`, or use a small allowlist of safe characters and reject the rest. Prefer a dedicated escape function or a library (e.g. `escape-string-regexp`) so that user input is treated as literal text.

---

## High — Bugs

### 5. Wrong field names in Rent query and response

**Where:** `src/controllers/rent.controller.js` — `getSharedFlatRentHistory` (around 1667–1692)

**Issue:** The code queries and maps Rent using **`periodStart`** and **`periodEnd`**, but the Rent model defines **`rentStartDate`** and **`rentEndDate`**. So:

- The `$or` condition on `periodStart` / `periodEnd` never matches.
- The query effectively only uses `createdAt`.
- The response maps `rent.periodStart` / `rent.periodEnd`, which are undefined.

**Fix:** Use the actual schema fields everywhere:

- In the query: `rentStartDate` / `rentEndDate` (with overlap logic, e.g. rent period overlaps `[stayStartDate, stayEndDate]`).
- In the response: `rent.rentStartDate`, `rent.rentEndDate`.
- In `.sort()`: use `rentStartDate` (or `rentEndDate`) instead of `periodStart`.

---

### 6. Possible double error handling with asyncHandler

**Where:** Handlers wrapped in `asyncHandler` that also have an inner `try/catch` and send a response (e.g. `getDashboardAllFlats`).

**Issue:** If the inner `catch` does not rethrow or call `next(err)`, the error is swallowed and the global error handler is never used. If it both sends a response and calls `next(err)`, you can get “headers already sent” or double responses.

**Fix:** In handlers wrapped with `asyncHandler`:

- Either: use only the global error handler (no inner try/catch; let errors bubble).
- Or: in the inner catch, send the response **or** call `next(err)`, and ensure you never do both for the same error.

---

### 7. Pagination limit unbounded

**Where:** e.g. `getDashboardAllFlats`, other list endpoints using `limit` from query.

**Issue:** `limit` is taken from `req.query` (e.g. `limit = 10`) with no maximum. A client can send `limit=999999` and force a very large query and response.

**Fix:** Cap `limit` (e.g. `Math.min(Number(limit) || 10, 100)`) and optionally validate with Joi or similar.

---

## Medium — Security / Hardening

### 8. ObjectId validation not applied everywhere

**Where:** Various controllers using `req.params.tenantId`, `req.params.buildingId`, `req.params.id`, etc.

**Issue:** Some handlers validate with `mongoose.Types.ObjectId.isValid(id)` (e.g. getDashboardAllFlats); others pass IDs directly to `findById`. Invalid IDs can cause unnecessary DB calls or confusing errors.

**Fix:** Validate every ID from params/query before use (e.g. `ObjectId.isValid` and optionally `new ObjectId(id)`), and return 400 for invalid IDs.

---

### 9. Tenant ID not validated in rent controller

**Where:** `getCurrentRent`, `ensureCurrentRent` (when called from HTTP), `generateNextMonthRent`, `getSharedFlatRentHistory`

**Issue:** `tenantId` from params is used in `findById` and elsewhere without checking that it is a valid ObjectId. Malformed IDs can lead to 500 or inconsistent behavior.

**Fix:** At the start of each handler, if `!mongoose.Types.ObjectId.isValid(tenantId)` return 400 with a clear message.

---

### 10. Payment date validation commented out

**Where:** `src/controllers/rent.controller.js` — `addPayment` (commented block ~839–857)

**Issue:** Business rules (payment date not before rent start, not more than 7 days in the future) are disabled. Backdating or far-future dates can create inconsistent or exploitable data.

**Fix:** Re-enable and enforce payment date rules (and log why they were disabled if there was a temporary reason).

---

## Medium — Optimization

### 11. N+1 queries in getDashboardAllFlats

**Where:** `src/controllers/flat/flat.controller.js` — `getDashboardAllFlats`

**Issue:** For **each** flat in the current page, the code does a separate `Rent.find({ flat, tenant, status: "Active" })`. With 10 flats per page that’s 1 + 10 Rent queries (plus other work).

**Fix:** Fetch all rents for the current page’s flat IDs (and tenant IDs) in one or two queries, then group in memory by flat/tenant. For example:

- One query: `Rent.find({ flat: { $in: flatIds }, status: "Active" }).lean()`.
- Build a map `flatId -> [rents]` (and/or `(flatId, tenantId) -> rents`) and use it inside the loop instead of per-flat `Rent.find`.

---

### 12. Missing compound index for common Rent queries

**Where:** `src/models/rent.model.js`

**Issue:** Rent is often queried by `tenant + flat + status`, and by `flat + tenant + status`, and by due date / status for cron. The existing indexes are `{ tenant, flat, month, year }` and `{ status }`. Queries that filter by `status` and then sort by `rentStartDate` or filter by `rentDueDate` may not be fully covered.

**Fix:** Add compound indexes for the main access patterns, e.g.:

- `{ tenant: 1, flat: 1, status: 1, rentStartDate: -1 }`
- `{ flat: 1, tenant: 1, status: 1 }`
- For cron: `{ status: 1, rentDueDate: 1 }` (or as needed by the actual query).

Measure with explain before/after to avoid over-indexing.

---

### 13. parseInt without radix

**Where:** e.g. `src/controllers/flat/flat.controller.js`: `parseInt(minRent)`, `parseInt(maxRent)`, etc.

**Issue:** `parseInt(x)` without radix can in theory be ambiguous (e.g. legacy octal). Good practice is to always use base 10 for user input.

**Fix:** Use `parseInt(value, 10)` (or `Number(value)` where a number is expected and you handle NaN).

---

## Low / Consistency

### 14. Inconsistent error response shape

**Where:** `verifyJWT` in `AdminauthMiddlewares.js` sends `{ success: false, message, statusCode }`; other parts of the app may use `ApiResponse.error` or `ApiError`. Clients may expect a single error format.

**Fix:** Standardize error responses (e.g. always use ApiResponse/ApiError and a shared format for message, code, and optional details).

---

### 15. Health check leaks env hint

**Where:** `src/app.js`: `message: \`${process.env.PORT}Rehotra Server is working!! \``

**Issue:** Typo (PORT concatenated with no space) and exposing PORT in response is unnecessary; in some setups it can be considered minor info leakage.

**Fix:** Use a fixed message like `"Rehotra Server is working"` and avoid echoing env in the response.

---

### 16. DB seed on every connect

**Where:** `src/config/db.js`: `await seedAdmin()` on every `connectDB()`.

**Issue:** Seeding on every connection can be risky (duplicate admins, unnecessary writes) unless the seed is idempotent and safe to run repeatedly.

**Fix:** Ensure the admin seed is idempotent (e.g. “create if not exists”) or run seeding only in a dedicated setup/migration step, not on every app start.

---

## Summary

| Severity | Count | Focus |
|----------|--------|--------|
| Critical | 4 | IDOR on tenant/building data; no rate limit; regex from user input |
| High | 3 | Wrong Rent field names in shared history; asyncHandler + try/catch; unbounded limit |
| Medium | 5 | ObjectId validation; payment date rules; N+1; indexes; parseInt radix |
| Low | 3 | Error shape; health check message; seed on connect |

**Recommended order of work:** Fix IDOR and Rent field-name bug first, then add authorization checks and rate limiting, then payment date and validation, then N+1 and indexes.
