# Security maintenance

## Runtime dependency audit

`npm run audit:runtime` runs `npm audit --omit=dev --audit-level=moderate --json` with zero active advisory exceptions. Any moderate, high, or critical runtime vulnerability fails CI.

- The former temporary `picomatch` (`GHSA-fc5q-39xc-vjpf`) exception has been retired after the advisory was resolved upstream.
- Do not introduce user-controlled glob/file-pattern evaluation or weaken `scripts/audit-runtime.mjs` without an explicit, time-boxed owner approval.

## Application-level runtime protections

- **Rate limiting**: In-process `FixedWindowRateLimiter` protects blocked keys from capacity eviction (`MAX_KEYS`), returns `Retry-After` headers on `429 RATE_LIMITED`, caps external `/api/v1/health/*` probes at 60/min (loopback healthchecks stay unlimited), caps `/account-deletion` at 60/min, exempts `POST /api/v1/auth/logout`, and applies pre-Multer role/rate/ownership checks via `ImageUploadGuard`.
- **Bounded CPU/memory work**: `AuthCryptoService` (`scrypt`) and `ImagesService` (`sharp`) run behind bounded semaphores, PostgreSQL sets `idle_in_transaction_session_timeout = 30000`, and `/images/<uuid>.webp` enforces `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`.
- **Secrets handling**: Credentials, JWTs, OTPs, private environment files and SSH keys must never be committed or printed. See [auth](AUTH.md) and [deployment](DEPLOYMENT.md) for operational requirements.
