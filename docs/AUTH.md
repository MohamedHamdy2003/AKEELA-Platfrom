# Feature 01 — Authentication and My Profile

Implemented scope: the 14 routes in Feature 01 of the root API documents (including Customer self-deletion `DELETE /api/v1/me`, credential-authenticated `POST /api/v1/auth/delete-account`, and the public Google Play web deletion page `GET /account-deletion`). Features 01–18 are implemented; see [STATUS.md](STATUS.md) for current scope.

## Approved decisions

| Item              | Implementation                                                                                                                |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| IDs               | PostgreSQL BIGINT and decimal-string API IDs; UUID session IDs                                                                |
| Registration      | Customer or Restaurant only; one transaction creates the user, matching profile, and verification challenge                   |
| Restaurant fields | Required title, address, coordinates, opens_at, closes_at; optional description/mobile image URL                              |
| Email             | Real Gmail SMTP from environment; Mailpit is isolated test mail only; no phone OTP                                            |
| Password          | 8–128 characters with at least one letter and one digit; salted scrypt N=65536, r=8, p=2 (bounded concurrency); no truncation |
| Access token      | HS256 JWT; 900-second default; issuer, audience, signature, expiry, account and live session checked                          |
| Refresh session   | 30-day absolute expiry; opaque random token, SHA-256 hash only in DB; rotate once under lock; higher refresh burst budget     |
| OTP               | 6 random digits, purpose/user-bound keyed hash; 600 seconds, 5 attempts, 60-second resend cooldown                            |
| Rate limits       | 60 requests/IP and 10/account per 900s on auth routes (`/auth/logout` exempted; `/auth/refresh` 180/IP); eviction-safe        |
| Images            | `PATCH /me` accepts text fields (`full_name`, `phone`) only; Feature 15 handles Customer avatar upload/delete; see IMAGES.md  |

Lifetimes and request/OTP limits are environment settings. Password length and six-digit OTP format are part of the API contract. Refresh tokens are currently JSON request/response values, not cookies. Browser sessions use the tab-scoped storage policy below; cookies/CSRF remain a separate transport decision.

Rate limits apply across auth actions and across IPs for the same normalized email. The counters are process-local and reset on restart; this is an explicit single-process initial deployment choice. Persistent OTP attempt/cooldown checks remain in PostgreSQL. Multiple API instances require shared rate-limit storage before scaling. Never log codes or raw tokens.

Auth uses a global APP_GUARD with a common PublicRoute opt-out and CurrentActor decorator. Request context contains only user/session IDs; protected routes do not need reverse module imports or carry password hashes.

## Persistence and transaction behavior

### Browser reloads

The owner now requires login to survive refresh in Admin, Restaurant and Delivery. This replaces the earlier memory-only browser choice; the backend/mobile JSON contract is unchanged.

- Each app saves only its token pair in sessionStorage, keyed by role and API base URL. It is scoped to the origin and tab, not shared SSO or a remember-me across browser sessions. Do not save passwords, OTPs or account/profile data. Existing CSP and same-origin assets remain required; sessionStorage is JavaScript-accessible, not an HttpOnly cookie.
- Startup shows a loading state, checks `/me` and validates the role before rendering the workspace. Expired access uses the existing single-flight refresh; rotated tokens replace the saved pair before retries. The current path route is preserved. No new server session or extended expiry is created by reload.
- Logout, password change and confirmed 401/403 session failure clear the saved pair. Logout during a request cannot restore the old session or clear a newer login. Transient network/5xx failures retain the pair and show retry instead of silently logging out.
- Dashboard logout requires confirmation in all three browser apps. Cancel/Escape does not call `/auth/logout`. Only confirmation sends the request; success clears the saved pair and returns to login. A failed request keeps the confirmation open for retry, unless the API has already confirmed that the session is invalid. This changes browser interaction only; logout still revokes the current session, not every device.
- Blocked storage falls back to memory-only behavior; malformed saved data is removed safely. Closing a tab normally ends its storage lifetime; browser restore/duplicate-tab features can copy it. Tokens remain governed by server expiry/revocation. Simultaneous refresh of a duplicated session across tabs is not coordinated and may require login in one tab; no cross-tab session sharing is promised. A lost response during server token rotation can also require login.
- Shared storage/bootstrap helpers live in packages/portal; both HTTP clients implement the same lifecycle. Do not move tokens to localStorage, cookies or a shared domain without a new decision.

The initial migration creates only seven business/auth tables: users, customer_profiles, restaurant_profiles, delivery_company_profiles, admin_profiles, auth_challenges, and auth_sessions, plus TypeORM's migration tracking table. Company/Admin profiles support the shared `/me` response; their public creation endpoints do not exist.

Owning modules expose services, and Auth orchestrates their calls with an explicit transaction EntityManager. User-row locks come before challenge/session locks. Password changes/resets revoke all sessions under the same user lock used by login/refresh. Failed OTP attempts commit before the API returns an error; successful verification/reset consumes the code atomically. Sending mail happens after commit, outside database locks.

If registration email delivery fails, the account stays saved and the 201 response asks the user to resend after cooldown. Outside `NODE_ENV=test`, OTP delivery runs asynchronously after transaction commit so slow SMTP failover cannot block HTTP responses. Forgot-password and resend return the same generic message for unknown/ineligible accounts. No code is returned in JSON. New OTPs replace the previous challenge and differ from the previous code.

Logout is exempt from `AuthRateLimitGuard` and revokes the current session immediately, including existing access JWTs. Refresh uses the remaining absolute session lifetime. Concurrent use of one refresh token has one winner; the other request receives 401. Password change returns `401 INVALID_CURRENT_PASSWORD` on a wrong current password (distinct from session expiry `UNAUTHORIZED`) and invalidates pending password-reset challenges. Password reset verifies `is_verified` automatically once the email OTP succeeds and acquires the user row lock before updating password/sessions.

Customer self-deletion (`DELETE /api/v1/me`, credential-authenticated `POST /api/v1/auth/delete-account`, plus the public bilingual web form at `GET /account-deletion` for Google Play / App Store compliance) requires the current password, is rate-limited by `AuthRateLimitGuard`, rejects non-Customer roles (`403`) and accounts with active orders (`Pending`/`Accepted`/`Picked_Up`, `409 ACTIVE_ORDER_EXISTS`), immediately removes carts, saved addresses, FCM device tokens, managed avatar files, OTP challenges, and all auth sessions, and either hard-deletes zero-order customer records or irreversibly anonymizes PII (`deleted_at` stamped, email/phone freed for future registration, Admin list excludes deleted rows by default, Admin reactivation blocked with `409`) when historical orders exist.

Pending/Suspended restaurant owners with verified email and active accounts may log in and GET `/me`. PATCH `/me` is denied unless activation is Active, checked from PostgreSQL even for old sessions. Restaurant profile/dashboard routes are implemented; Pending/Suspended owners may read but cannot edit profiles.

## Local setup

```sh
npm ci
npm run setup:local
docker compose up -d postgres mailpit
npm run migration:run
npm run start:dev
```

`setup:local` generates `apps/api/.env` with separate local secrets and never overwrites an existing `apps/api/.env`. PostgreSQL is on localhost:15432 (override `LOCAL_POSTGRES_PORT` and DATABASE_URL together). SMTP is localhost:11025; Mailpit UI is [localhost:18025](http://localhost:18025). Mailpit is for local testing only.

Register a customer through `POST /api/v1/auth/register`, read its code in Mailpit, verify through `/auth/verify-email`, then log in through `/auth/login`. Use `Authorization: Bearer <access_token>` for `/me`. See the root request/response file for payloads; do not store tokens in documentation.

## Tests

```sh
npm run check
docker compose exec -T postgres createdb -U akeela akeela_auth_test
npm run test:integration
```

Create the test database once; `createdb` reports an error if it already exists. `TEST_DATABASE_URL` must name a dedicated local database ending in `_test`. Integration tests truncate only that database's application tables, verify rollback/reapply, and use actual SMTP delivery to local Mailpit. They override SMTP to localhost and never send through production SMTP. Do not run concurrent integration suites against the same database.

Tests cover validation, roles/profiles, duplicate rollback, OTP expiry/attempts/reuse, concurrent verification/refresh, JWT checks, logout, password change/reset, account/restaurant activation checks, BIGINT precision, database constraints, SMTP failure, and migration reversibility.

## Deployment readiness

- `apps/api/Dockerfile` builds a compiled, non-root runtime with production dependencies only. No secrets or image files are baked into it.
- Production Compose connects API and PostgreSQL privately, exposes only Caddy HTTP/HTTPS, and persists PostgreSQL/images/Caddy state. Feature 15 uploads are served publicly through Caddy; see IMAGES.md.
- `TRUST_PROXY=true` trusts exactly one Caddy hop; keep the API unpublished so clients cannot bypass the proxy or spoof rate-limit IPs.
- Production SMTP requires TLS. JWT and OTP keys must be different random secrets of at least 32 characters. No built-in production fallback secrets exist.
- `npm run migration:run:prod` runs compiled migrations explicitly. Application startup never runs them. See [DEPLOYMENT.md](DEPLOYMENT.md) for the live Hostinger VPS setup.

## Password policy & SMTP reference

New password policy applies at registration, reset, and password change. Login and current-password checks keep accepting existing valid credentials; they do not rewrite stored hashes. The approved minimum is eight characters with a letter and a digit (including Unicode letters/digits); maximum remains 128.

Real multi-provider SMTP configuration and connectivity checks are in [GMAIL.md](GMAIL.md). The Bruno collection is in [BRUNO.md](BRUNO.md). Future feature agents update requests and concise docs together. Main promotions always require explicit owner approval.

## Compose Admin initialization

Production init runs pending migrations, then the same create:admin:prod CLI. The CLI now returns success without modifications if an Admin exists; it never resets that account from changed ADMIN_* values. Initial creation requires ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_FULL_NAME and ADMIN_PHONE and uses the existing password/phone rules. Transactions and an advisory lock prevent concurrent duplicate creation. Empty values fail safely only when no Admin exists. Default ADMIN_VERIFIED=true; no company/customer is seeded. See [deployment](DEPLOYMENT.md).
