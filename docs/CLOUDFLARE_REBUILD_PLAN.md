# NY Atelier: Cloudflare rebuild plan

Status: **M0–M13 code merged; staging deployed (empty)** (2 December 2026). Owner: Benjamin. Builders: Claude and Codex, working from this file, `docs/AI_HANDOFF.md` and `docs/WORK_LOG.md`.

The goal is to move the whole system from Render (Laravel + Next.js + Postgres) to Cloudflare. The back end is rewritten in **TypeScript** as a **separate API Worker**, the data moves to **Cloudflare D1** (SQLite), files to **R2**, and the staff workspace, website and shop run on Workers too. Laravel and Postgres stay live, untouched, until the cut-over, and then stay available as a rollback for at least four weeks.

**Rules that never change during the rebuild**

1. **The live system keeps working.** Nothing in `apps/api` (Laravel) is deleted or changed for the rebuild. Bug fixes there are still allowed and must be copied to the new API in the same change.
2. **Same API, same answers.** Every route keeps its path, method, permissions, status codes and JSON shape, so the portal, website, shop and mobile app need no changes at cut-over. Renaming routes (for example dropping `demo/`) is a separate task, after cut-over.
3. **One module at a time, one assistant per module.** Claim a module in the tracker (section 12) before starting, on its own branch, and log it in `WORK_LOG.md` when you stop.
4. **A module is done only when its tests pass in CI.** No "should work". Port the Laravel tests first, then write the code.
5. **No secrets in this file, the work log or the repo.** Secrets go in `wrangler secret put` or the Cloudflare dashboard.

**Roles (agreed 29 November 2026)**

- **Codex builds.** It takes modules in order, one at a time, each on its own branch `rebuild/mN-name` from `rebuild/main`, and opens a pull request into `rebuild/main` when the module's tests pass in CI.
- **Claude reviews.** It checks each pull request against this plan, the Laravel source and the compatibility contract (section 5), runs the tests itself, and leaves findings on the PR. Codex fixes them on the same branch. Only after Claude approves, and Benjamin agrees, is the PR merged.
- Both work in the same folder on this Mac, so **only one edits the checkout at a time**. Codex builds; Claude reviews from a separate worktree (`git worktree add`) or from GitHub, never by editing Codex's branch directly.
- Hand-over happens through the tracker (section 12) and a `WORK_LOG.md` entry at the end of every session.

**Pinned versions for M0** (all at least two weeks old on 29 November 2026; bump only on purpose):
`hono 4.13.18`, `zod 4.6.7`, `drizzle-orm 0.45.4`, `drizzle-kit 0.31.11`, `wrangler 4.162.0`, `vitest 4.1.12` (the workers pool needs Vitest 4), `@cloudflare/vitest-pool-workers 0.23.0`, `@cloudflare/workers-types 5.20261115.1`, `typescript 5.9.3` (same major as the portal), `bcryptjs 3.0.3`, `@simplewebauthn/server 14.1.0` (M2). The M0 Worker compatibility date is pinned to **`2026-08-22`**, the maximum supported by the runtime bundled with `@cloudflare/vitest-pool-workers 0.23.0` (Claude review, 29 November). This pool package has been renamed/deprecated in favour of `@cloudflare/vitest-plugin`; a deliberate upgrade of the plugin and runtime date can follow M0. All package pins above remain unchanged. A first `npm install` with these in a fresh `apps/edge-api` failed with npm's `Cannot read properties of null (reading 'edgesOut')`; investigate it (clean npm cache, lockfile, peer ranges) rather than loosening the pins blindly.

---

## 1. What we have today (analysed 29 November 2026)

| Part | Today | Size |
|---|---|---|
| Back end | Laravel 13, PHP 8.4, Sanctum tokens, Laravel Passkeys, Apache (4 workers) on Render | ~6,300 lines in `apps/api/app`, 27 controllers, 7 models, 23 domain classes, 8 mails |
| Routes | `apps/api/routes/api.php` | ~95 routes, nearly all with a rate limit and a permission gate |
| Database | PostgreSQL 17 (Render free, expires) | 32 tables, ~34 MB locally (most of it 10,000 test customers and an 8 MB catalogue JSON row) |
| Files | `fittings` disk: local or R2 (S3 API); streamed through `StoredMedia` | fitting photos, order inspiration |
| Email | Microsoft Graph (`MicrosoftGraphTransport`), sent inside the request | 8 mail types |
| SMS | HTTP endpoint (`ORDER_UPDATE_SMS_*`), customer codes via `CUSTOMER_SMS_DRIVER` | |
| Maps | OSRM HTTP (`DeliveryRoutePlanner`) | |
| Staff workspace | Next.js 16 standalone (Node), proxies `/api/*` to Laravel at `API_BASE_URL`, serves the website and shop from `public/_sites`, stores the studio catalogue and size charts on **disk** (`NY_STUDIO_DATA_DIR`) | 24 API route files |
| Website, shop | Vite + React static builds | |
| Mobile app | Expo; calls `/api/customer/auth`, `/api/customer/consultations`, `/api/demo/orders`, `/api/shop/catalogue`, `/api/size-charts` | out of scope except the base URL |
| Tests | 271 PHPUnit (40 feature files), 97 portal unit tests, 38 Playwright E2E | CI on GitHub Actions |

**Database features the back end relies on** (these decide the design in section 3):

- 36 `DB::transaction` blocks and 29 `lockForUpdate` row locks (orders, stock, sales, salaries, catalogue, sign-in challenges).
- 97 JSON columns or JSON reads, 14 `selectRaw`, 5 `orderByRaw`.
- Unique keys used for duplicate-tap protection (`orders.request_id`, `studio_sales.id`, payment references).
- Rate limits per route (`ThrottlePerRoute`), cache for sign-in throttles and challenges.

**Tables** (Laravel internals marked ✗ are not carried over):

`customers`, `customer_measurements`, `customer_auth_events`, `customer_sign_in_challenges`, `passkeys`, `personal_access_tokens`, `users`, `staff_members`, `staff_activation_tokens`, `consultations`, `orders`, `order_items`, `order_events`, `order_attachments`, `fitting_attachments`, `delivery_zones`, `delivery_start_points`, `studio_catalogues`, `studio_catalogue_backups`, `studio_sales`, `size_chart_publications`, `salary_batches`, `salary_events`, `salary_payments`, and ✗ `cache`, `cache_locks`, `sessions`, `jobs`, `job_batches`, `failed_jobs`, `migrations`, `password_reset_tokens`.

---

## 2. Target architecture

```
                      Cloudflare (one account, Workers Paid $5/month)
 site.thenyatelier.com ──► ny-site   (Worker + static assets: website at /, shop at /shop)
                              │  /api/* ──service binding──►┐
 workspace.thenyatelier.com ► ny-portal (Next.js 16 via OpenNext)   │
                              │  /api/* ──service binding──►┤
 api.thenyatelier.com ──────► ny-api   (Hono, TypeScript) ◄─┘   ◄── mobile app
                                 ├─ D1  ny_atelier          (all data)
                                 ├─ R2  ny-atelier-media    (photos, attachments, backups)
                                 ├─ Durable Object StockLedger (sales and stock, one at a time)
                                 ├─ Queue ny-notify          (emails and SMS, with retries)
                                 ├─ Rate limiting binding    (per-route limits)
                                 └─ Cron trigger             (nightly backup, clean-ups)
```

- **Service bindings** let the site and portal call the API inside Cloudflare: no public hop, no extra cost. The caller binds to the named `InternalApi` entrypoint and uses `packages/shared/api-client.ts::forwardClientRequest(source, upstream)` to overwrite `X-NY-Client-IP` with the platform client IP. Only this private entrypoint accepts that forwarding header; the public API ignores it. Missing or malformed visitor IPs fail closed in staging/production, never into a shared anonymous bucket. Caller wiring belongs to M12; no front ends are changed in M0.
- **One subscription:** Workers Paid ($5/month) covers Workers, D1, R2 (10 GB free), Queues, Durable Objects, Cron and rate limiting at our size. No other plan is needed.

### Libraries (pin exact versions when added)

| Need | Library | Replaces |
|---|---|---|
| HTTP routing | `hono` | Laravel routes/controllers |
| Validation | `zod` | Laravel validation |
| Database | `drizzle-orm` + `drizzle-kit` (D1 driver) | Eloquent + migrations |
| Passkeys | `@simplewebauthn/server` | `laravel/passkeys` |
| Passwords | `bcryptjs 3.0.3`, bcrypt cost 12 with Laravel-compatible `$2y$` hashes (cost 4 in tests only) | `Hash` |
| Tests | `vitest` + `@cloudflare/vitest-pool-workers` (real D1/R2 in `workerd`) | PHPUnit |
| Emails | Plain TypeScript template functions (HTML + text) | Blade mail views |

---

## 3. Database: D1 (SQLite), and how we keep it safe

**Decision: D1.** D1 *is* SQLite, run by Cloudflare. Our tests already run Laravel on SQLite, so the schema fits. Postgres would need an outside provider (Neon) and Hyperdrive, which defeats "everything on Cloudflare".

D1 differs from Postgres in one important way: **no interactive transactions and no row locks**. A request cannot "read, think, then write" inside one locked transaction. All 36 transactions and 29 locks must be rewritten with these patterns:

| Laravel pattern | D1 pattern |
|---|---|
| `DB::transaction` with several writes | `db.batch([...])`: all statements succeed or none do |
| `lockForUpdate` then update | **Conditional write**: `UPDATE … SET …, version = version + 1 WHERE id = ? AND version = ?`; if 0 rows changed, return 409 "changed by someone else, refresh" (the portal already handles 409s) |
| Insert if not exists (duplicate taps) | `INSERT … ON CONFLICT(request_id) DO NOTHING`, then read the row |
| Stock decrement and sale (must never oversell) | The **StockLedger Durable Object**: one instance owns stock; it handles one sale at a time with real SQLite transactions, then writes the sale to D1 |
| Counters, "seen" markers | Single `UPDATE … SET x = x + 1` or `max()` |

Other rules:

- **Money** stays in integer minor units (`*_minor`), as today.
- **Dates** are ISO-8601 text in UTC with fixed millisecond precision (`2026-11-29T19:10:00.000Z`); dates without a time stay `YYYY-MM-DD`. All D1 timestamp writes use `src/db/dates.ts::isoUtc`. Legacy Laravel `Y-m-d H:i:s` values are parsed explicitly as UTC by `parseUtcTimestamp`, never in the host timezone.
- **JSON** columns are `TEXT` with `json()` checks; read with `json_extract` where Laravel used JSON queries.
- **Booleans** are `INTEGER 0/1`, mapped to `true/false` in the API.
- **Case-insensitive search** (Postgres `ilike`): `LIKE` with `COLLATE NOCASE`, plus lower-case search columns where needed (customer search).
- **IDs**: keep today's integer IDs and UUIDs exactly, so links, emails and tokens keep working after the move.
- **Size**: D1 allows 10 GB per database; we use well under 100 MB.
- **The studio catalogue** (one 8 MB JSON row today) is split into tables: `catalogue_products`, `catalogue_colours`, `catalogue_stock`, `catalogue_collections`, plus `catalogue_revisions`. D1 rows are capped at 2 MB, so this split is required, not optional.
- **Backups**: D1 Time Travel (restore any minute in the last 30 days) plus a nightly cron export to R2 (`backups/d1/YYYY-MM-DD.sql.gz`), kept 90 days.
- **Catalogue snapshots (Benjamin, 29 November 2026):** full catalogue backup payloads go to R2. `studio_catalogue_backups` keeps the original ID, summary and revision metadata, with `payload_key` replacing the oversized `payload`. The live `studio_catalogues.payload` becomes singleton settings only; products, colour visuals, variants and collections are reconstructed from the split tables in M8.

---

## 4. Repository layout

```
codebase/
  apps/api/        Laravel: unchanged until cut-over, then archived
  apps/edge-api/   NEW: the API Worker
    src/
      index.ts            Hono app, route table (mirrors routes/api.php)
      env.ts              bindings and settings types
      http/               errors (Laravel-shaped), rate limits, auth, permissions
      db/schema.ts        Drizzle schema (all tables)
      db/migrations/      generated SQL, applied with wrangler d1 migrations
      modules/<name>/     routes.ts, service.ts, serialize.ts per module (section 6)
      mail/               templates and the Microsoft Graph sender
      notify/             queue consumer (emails, SMS)
      stock/              StockLedger Durable Object
      cron.ts             nightly backup, clean-ups
    test/                 Vitest, ported from apps/api/tests
    wrangler.jsonc
  apps/portal/     Next.js: add the OpenNext Cloudflare adapter, swap disk storage for the API
  website/, rtw-store/   unchanged code; new ny-site Worker config serves their builds
  packages/shared/ NEW: types shared by API, portal and sites (order stages, roles, catalogue)
  scripts/migrate-to-d1/  NEW: Postgres → D1 export and check scripts
```

---

## 5. Compatibility contract (must match Laravel exactly)

Every ported route must match Laravel on:

1. **Path and method**, including `whereUuid` and `whereNumber` constraints (wrong shape → 404).
2. **Auth**: `Authorization: Bearer <id>|<token>`, the Sanctum format. Tokens are checked against `personal_access_tokens.token` = SHA-256 of the part after `|`, and must have the right ability (`customer` or staff). **Existing tokens keep working after the move**, so nobody is signed out.
3. **Permissions**: the `StaffAccess::PERMISSIONS` table is copied verbatim into `packages/shared/permissions.ts`; `can:staff.x` → `requirePermission('x')`.
4. **Errors**:
   - validation: `422 {"message": "...", "errors": {"field": ["..."]}}` with the same messages;
   - `abort(code, msg)`: `{"message": msg}`;
   - unauthenticated: `401 {"message": "Unauthenticated."}`;
   - forbidden: `403 {"message": "This action is unauthorized."}`;
   - throttled: `429` with a `Retry-After` header.
5. **Rate limits**: same numbers per route, counted per route and per user (or per IP when signed out), as `ThrottlePerRoute` does. **Hybrid decision (Benjamin, 29 November 2026):** ordinary per-minute route limits use Cloudflare's approximate per-location binding. Security limits are exact and global: customer start/login/verify/link/passkey login, staff login/activation/activate/forgot-password/reset-password, consultation token view/reply, password changes (added with M2 per Benjamin’s bcrypt admission rule), and identity/challenge lockouts used by CustomerSignIn and staff password reset. M0 uses atomic D1 writes in `rate_limit_counters`; no interactive transaction or read-then-write admission. Both paths use `http/rate-limit.ts` via `limit(c, name, max, perSeconds, { exact })`. Exact counters preserve Laravel's first-hit timer and Retry-After, and support hit/tooManyAttempts/clear; callers needing admission must use the atomic consume path rather than a separate check/hit pair. Lockout numbers and keys are ported with M2/M3. **Staff sign-in additions (Benjamin, 30 November 2026), deliberate differences from Laravel:** (a) unknown, inactive and invited staff emails still run one real-cost bcrypt check against a cached dummy hash, so reply time does not reveal which emails are staff; (b) besides Laravel's 5/minute per email+IP, an exact global limit of 10 attempts per normalized email per 15 minutes, checked before bcrypt, cleared by a successful sign-in or password reset, with `Retry-After`; unknown emails are counted the same way. Reason: staff accounts reach finances and payroll; at worst an attacker delays one account by 15 minutes, and reset still works.
6. **JSON shape**: the same keys, types, `null`s and ordering of lists. Each module has a `serialize.ts` that mirrors the PHP serializer, and a **contract test** comparing it with a recorded Laravel response (section 8).

---

## 6. Modules, in build order

Each module lists the Laravel sources to port and its tests. Estimates assume one assistant full-time.

| # | Module | Laravel sources | Routes | Tests to port | Est. |
|---|---|---|---|---|---|
| **M0** | Foundation | `bootstrap/app.php`, `ThrottlePerRoute`, `StaffAccess`, config/* | n/a | (new) | 3 d |
| **M1** | Public | `ShopCatalogueController`, `PublicShopCatalogue`, `SizeChartController` (read), `PublicConsultationController`, `ConsultationReplyController`, `ConsultationNotice`, `AppointmentMail` | `GET shop/catalogue`, `GET size-charts`, `POST consultations`, `POST consultations/{id}/view\|reply` | ShopCatalogue*, SizeChart*, PublicConsultation*, AppointmentEmailTest | 2 d |
| **M2** | Customer accounts | `CustomerSignIn`, `CustomerSms`, `CustomerAuthController`, `CustomerPasskeyController`, `CustomerOrderController`, `CustomerConsultationController`, sign-in mails | `customer/auth/*`, `customer/orders`, `customer/consultations/*` | CustomerAuth*, CustomerPassword*, Passkey*, CustomerOrderTest, CustomerConsultation* | 4 d |
| **M3** | Staff accounts & team | `StaffAuthController`, `StaffPasswordReset*`, `StaffInvitations`, `StaffTeam`, `DemoTeamController`, staff mails | `staff/auth/*`, `demo/staff/team/*` | StaffAuth*, StaffAccessTest, PasswordReset*, Team* | 3 d |
| **M4** | Customers & fittings | `DemoCustomerController`, `StoredMedia`, `config/fittings.php` | `demo/staff/customers/*` | Customer*, Fitting*, Measurement* | 3 d |
| **M5** | Orders core | `OrderWorkflow`, `OrderLocation`, `ShortReference`, `DemoStaffOrderController`, `DemoOrderWorkflowController`, `OrderAttachmentController`, `OrderInspiration`, `OrderCustomerNotice`, `OrderAlerts`, order mails, `config/order_workflows.php` | `demo/orders`, `demo/staff/orders*`, attachments | Order*, Workflow*, OrderSourceTest | 5 d |
| **M6** | Production & front desk | `ProductionController`, `OrderProduction`, `OrderProductionController`, `ProductionBrief`, `FrontDeskController` | `demo/staff/production/*`, brief, send-to-production, needs-alteration, front-desk/* | ProductionTest, FrontDesk*, Handover* | 3 d |
| **M7** | Deliveries | `DeliveryController`, `DeliverySettingsController`, `DeliveryRoutePlanner` | `demo/staff/deliveries/*`, couriers, courier, delivery-zone, delivery-settings/* | Delivery* | 3 d |
| **M8** | Studio sales & catalogue | `StudioSales`, `DemoStudioSaleController`, `CatalogueTransfer`, `CatalogueTransferController`, `SizeChartController` (write), portal `studio-catalogue-store.ts` and `size-chart-store.ts` | `demo/staff/studio/*`, `PUT size-charts` | StudioSale*, Catalogue*, SizeChart* | 5 d |
| **M9** | Consultations (staff) | `DemoConsultationController` | `demo/consultations/*`, `demo/staff/consultations` | Consultation* | 2 d |
| **M10** | Overview, finance, salaries | `OwnerOverviewController`, `FinanceOverviewController`, `DemoSalaryController` | overview, finances/overview, salaries/* | Overview*, Finance*, Salary* | 3 d |
| **M11** | Operations | console commands, `WordPressCatalogueImport`, `CatalogueTransfer` export | (scripts) | Command tests | 2 d |
| **M12** | Hosting | portal on OpenNext, `ny-site` Worker, domains, CI deploy | n/a | E2E against Cloudflare staging | 4 d |
| **M13** | Data move & cut-over | `scripts/migrate-to-d1` | n/a | Row counts, checksums, E2E | 2 d |

**Total: about 44 working days for one builder, or roughly 4–6 weeks with Claude and Codex working in parallel** on independent modules. After M0 and M1, the parallel-safe pairs are: M2 + M3, M4 + M7, M6 + M9, M8 + M10. M5 blocks M6, M7 and M8, so M5 is done by one builder before those start.

### Module details

**M0 Foundation** (blocks everything):
- `apps/edge-api` scaffold, `wrangler.jsonc` with D1, R2, Queue, Durable Object, rate-limit and cron bindings, and `staging` and `production` environments.
- Drizzle schema for **all** tables (section 1) and the first migration. Generate it from the Postgres schema (`php artisan schema:dump` as a reference), then check every column type against section 3.
- `http/errors.ts` (Laravel-shaped errors), `http/validate.ts` (zod → 422 with Laravel's messages), `http/auth.ts` (Sanctum-compatible tokens), `http/permissions.ts`, `http/rate-limit.ts`.
- Test harness: Vitest pool, a seeded test D1, `signInStaff(role)` and `signInCustomer()` helpers matching `tests/TestCase.php`.
- CI: add an `edge-api` job to `.github/workflows/ci.yml` (typecheck, lint, tests).
- `GET /healthz`.
- `scripts/record-contracts.sh` (used in section 7): runs a module's Laravel tests with a recorder middleware enabled only in testing, and writes scrubbed request/response pairs.
- Create the long-running branch `rebuild/main` from `main`.
- **Done when:** CI is green; a request with a real Sanctum token copied from staging is accepted.

**M1 Public, implementation contract (29 November 2026):**
- Public catalogue and size-chart reads use the normalized catalogue tables; `studio_catalogues.payload` holds singleton metadata (heroes), never a fallback monolithic inventory. Products use integer `price_minor` and nullable `offer_price_minor` (M1 migration `0001_public_reads`), other product metadata in `payload`; colour visuals are in `catalogue_colours.payload`; stock and collection ordering use the existing `sort_order`. M8/M13 must write/import this shape.
- Appointment reply HMAC uses the **literal** existing Laravel `APP_KEY` setting, including any `base64:` prefix. It is a secret and must be reused via environment settings at cut-over, never copied into code/logs. URL settings are `NY_STAFF_PORTAL_URL` and `NY_CUSTOMER_WEBSITE_URL`; local/test defaults match Laravel, while staging/production require configured HTTPS URLs and reject localhost. Queued appointment jobs contain only `{type,id,consultationId,version,kind}`; the consumer loads current data and renders the email in memory using the existing `MICROSOFT_GRAPH_*` settings. Missing/deleted or superseded versions are acknowledged without sending obsolete times. Recipient addresses, message bodies and reply tokens are never put on the queue. Provider calls are mocked in tests; no real messages are sent during building.
- The notify queue retries five times and then forwards to a per-environment dead-letter queue consumed by the same Worker. Migration `0002_notification_failures` retains opaque failure references (including producer enqueue failures), with no recipient/body/token/provider error. The DLQ consumer alerts the configured staff mailbox (`NOTIFICATION_ALERT_EMAIL`) through Graph, marks successful alerts and retries failed alerts; the nightly cron sweeps unalerted rows even after DLQ retries expire. M12 must configure that mailbox plus Graph and URL settings before deployment. No staff UI/API is added in M1.
- Contract recording forces `APP_DEBUG=false` in shell/environment/config and rejects nested exception/file/line/trace keys before writing. Re-recording replaces old hash files only after the test run succeeds; `scripts/contract-recorder/public-shapes.php` regenerates public assertions from M1.
- M1 ports public portions of the listed PHPUnit files. Staff chart writes remain M8; staff appointment transitions remain M9 and are seeded as test preconditions. The demo-customer reply guard scenario is explicitly a todo until its real route is ported in M9; an absent-route 404 is not counted as coverage. Core tests remain PHP-free; PHP-produced HMAC interoperability runs in the separate interop suite.

**M2 Customer accounts, special care:**
- Sign-in codes, magic links and lockouts use `RateLimiter` and cache today. In the Worker, store challenges in D1 (`customer_sign_in_challenges` already exists) and use the rate-limit binding for attempt limits.
- **Password decision (Benjamin via Claude, 29 November):** keep bcrypt for old and new passwords using pinned bcryptjs 3.0.3, cost 12 (cost 4 only in tests), output `$2y$` for Laravel rollback. Rehash only for a wrong algorithm/cost as Laravel needsRehash does; no algorithm conversion on sign-in. Hash only after exact admission checks and record cost-12 workerd CPU timing in the PR. Native Workers PBKDF2 is capped at 100,000 iterations, so the former native 600,000-iteration design is removed. Never log passwords or codes.
- Passkeys: port the stored credential format from `laravel/passkeys` so existing passkeys keep working; prove it with a test fixture.
- M2 adds `0003_customer_accounts` (single-use passkey ceremonies, encrypted delivery payload and verification claim nonce, passkey version guard) and `0004_customer_notifications` (generic opaque failure references). Claims and dependent account writes run as a guarded atomic D1 batch; no interactive transactions or row locks. Existing Laravel HMAC proofs retain the literal APP_KEY format, and Sanctum device tokens retain SHA-256 storage.
- Queue jobs hold only challenge/event references; code/link material is AES-GCM encrypted in D1 and rendered in consumer memory. Consumed/expired deliveries are skipped, and expired secret envelopes/ceremonies are cleaned by cron. `CUSTOMER_SIGN_IN_PAGE` must be configured to the real HTTPS API link page in staging/production; `CUSTOMER_SIGN_IN_LINK_BASE` defaults to `nyatelier://sign-in`. `CUSTOMER_PASSKEY_RP_ID`, `CUSTOMER_PASSKEY_ORIGINS` and optional `PASSKEYS_USER_HANDLE_SECRET` must preserve the current Laravel values at cut-over. No secrets belong in docs or examples.
- SMS remains off at launch (§13). New phone-code requests fail closed outside the isolated test array driver; the unsafe source log driver is not ported. Old valid phone proofs can still verify. No SMS provider is invented in M2.
- Customer order reads use the public serializer and `packages/shared/order-workflows.ts` (public definitions only); M5 owns order mutations and should reuse it. Staff consultation setup is seeded until M9, and staff-side token-boundary routes remain M3/M5. No later module’s write API is implemented here.
- `node scripts/benchmark-bcrypt.mjs` runs socket-free tests in the pool’s pinned workerd and is part of CI. Local cost-12 measurements on this Mac: about 186 ms CPU per hash and 186 ms per verify, averaged over five operations after subtracting an identical startup/warmup baseline. Includes process/runtime overhead; not a production edge measurement. It also verifies real ES256 registration/authentication and origin rejection in workerd.

**M3 Staff accounts & team, implementation contract (30 November 2026):**
- Staff login, activation, recovery and Team routes retain Laravel bodies/permissions, five attempts per email/IP, eight-hour Sanctum sessions, 72-hour invitations (configurable with `NY_STAFF_INVITATION_HOURS`), 60-minute recovery proofs and a 60-second resend cooldown. Shared role labels, assignable roles and home links mirror StaffAccess. Staff gate checks use the current account, and write batches also require the actor’s current version and unrevoked session.
- Migration `0005_staff_accounts` adds `users.staff_auth_version` and an internal mutation nonce. Each account mutation claims the observed version and gates its dependent writes in one D1 batch. Delayed login/activation/reset cannot undo later account changes. Deactivation removes all sessions and outstanding invitation/recovery mail; completed accounts reactivate with their existing password, pending accounts need a fresh invitation.
- Section 1 excludes Laravel’s framework `password_reset_tokens` table. M3 replaces that broker with `staff_password_resets`: SHA-256 of a random 256-bit proof, one outstanding proof per staff user, explicit UTC expiry/cooldown. No password algorithm change: real passwords reuse M2’s bcrypt helper. Outstanding Laravel broker recovery links are intentionally not imported; staff request a fresh link after cut-over. Existing staff activation hashes and Sanctum sessions retain their formats. Newly invited inactive accounts use an unusable password marker until activation rather than hashing a disposable random password.
- Staff notification jobs are only `{type,id,deliveryId}`. `staff_mail_deliveries` stores an AES-GCM envelope under APP_KEY; the consumer loads current account/proof state and renders Graph mail in memory, skipping expired/replaced/consumed links. Nightly cleanup removes expired recovery proofs and obsolete envelopes. The existing DLQ and opaque staff-alert flow also handles staff mail. No recipient, rendered body or bearer proof enters the queue or logs.
- Per section 5’s async-mail decision, the existing invitation response `delivery: sent` means accepted by the queue; it is not a provider-delivery receipt. Enqueue failure returns `failed` with the one-use fallback link and records an opaque alert reference. `MAIL_MAILER` supports `microsoft-graph`, `array` and `log` (the latter two never send or log mail); default is Graph remotely and array locally/in tests. SMTP is unavailable and fails closed. Graph credentials, APP_KEY and the configured HTTPS `NY_STAFF_PORTAL_URL` are required before remote delivery. No runtime credentials belong in documentation.
- Benjamin’s M2 carry-over is fixed: staging/production passkey options and verification require explicit RP ID and origins before any ceremony is stored or consumed. Web origins must be HTTPS and belong to the RP; explicitly configured Android signing-certificate origins remain supported. Local/test defaults are retained.
- M3 records 119 scrubbed source request/response pairs, extracts 63 staff shapes and records 28 exact validation goldens. Tests port the staff-account/team portions of the listed PHP files; directory data is seeded in tests, while M13 owns importing the real tailor directory. Endpoint assertions for customer records, orders, production, deliveries, catalogue, consultations, finances and payroll remain with M4–M10; absent routes are not counted as authorization coverage. Expected suite: 389 core + 7 isolated interop = 396 runnable cases, plus the existing M9 todo. Full native pool/CI success is not claimed locally.
- M4 records 66 scrubbed pairs (DemoCustomersTest, CustomerSearchTest, FittingDetailsTest, FittingStorageTest), extracts 59 shapes and records 53 exact validation goldens (`scripts/contract-recorder/customer-records-validation.php`, clock fixed at 30 November 2026). Validation runs through `src/http/laravel-validator.ts`, a small port of Laravel's rule engine (rule order, implicit rules, wildcard expansion, message wording), checked against every golden. Fittings save files to R2 first, then write the fitting and its attachment rows in one D1 batch tied to a Worker-only `customer_measurements.create_nonce`; a retry or race keeps one fitting and deletes the losing upload. **Deliberate differences from Laravel:** (a) new files are stored under `{customer}/{request_id}/{uuid}.{ext}` (Laravel used the fitting ID); existing paths are read unchanged under the `fittings/` prefix; (b) file type is read from the bytes for the nine allowed types only (M4V and other types are refused); (c) bodies over 61 MB are refused before parsing, with Laravel's 60 MB message, to protect Worker memory; (d) one byte range per request, as Safari sends; several ranges get the whole file; (e) the directory sorts names case-insensitively (`COLLATE NOCASE`); D1's `LOWER()` only folds A–Z, so accented letters match case-sensitively; (f) JSON replies add `Cache-Control: no-store, private`; whole numbers are stored and returned as `40`, not PHP's `40.0`.

**M5 Orders core, special care:**
- `OrderWorkflow` (408 lines) is the heart of the system. Port it to `modules/orders/workflow.ts` line by line, with the same stage keys and labels from `config/order_workflows.php` moved to `packages/shared/order-workflows.ts`.
- Each order update uses `orders.workflow_version` as the conditional-write guard.
- Emails and SMS go onto the `ny-notify` queue instead of being sent inside the request. The consumer retries up to 5 times, and the SMS idempotency key (`order-event-{id}`) is kept.
- **As built (M5):** 104 scrubbed pairs recorded, 83 shapes extracted (`scripts/contract-recorder/orders-shapes.php`) and 54 exact validation goldens (`orders-validation.php`). The workflow is a pure port in `src/modules/orders/workflow.ts`; each update is one D1 batch guarded by `workflow_version` and a Worker-only `orders.update_nonce`, so a race records one change and the loser gets 409; the same action key replays the first reply. Creation retries a clashing reference and returns the existing order for a repeated `request_id`. **Deliberate differences from Laravel:** (a) customer notices are queued, so `submitted` means the queue accepted them; enqueue or dead-letter failure sets `failed`, and a Worker-only `order_events.external_delivered_at` stops double sends; (b) courier pick-up alerts are one queued email per active courier, not one email to all; (c) a reference clash retries with a new code (Laravel returned 500); (d) events sort by `julianday(occurred_at)`; (e) the production-desk view flag stays off until M6 adds the production routes.

**M6 Production & front desk, as built:** 76 scrubbed pairs recorded (ProductionTest, ReceptionPackagingTest, OrderFlowNotificationsTest); 48 shapes extracted (`scripts/contract-recorder/production-shapes.php`). NY Production (`src/modules/production/`), the brief, send-to-production, needs-alteration and the front-desk bell (`src/modules/orders/production.ts`). Each change is one D1 batch guarded by the version (and state) the request read, with history and garment statuses written together; production routes use the production-desk view. **Deliberate differences from Laravel:** (a) staff hand-off emails (new in production, back from production, to package, sent back) are queued, one job per recipient, instead of one email to all production managers; (b) a "sent back" email is skipped if the order was sent to production again before it went out; (c) where Laravel waited on a row lock, a concurrent change gets 409 "This order has changed"; (d) the back-from-production email is sent only when the packing step is newly recorded, not on a replayed request; (e) the consultations-desk check in ProductionTest waits for M9.

**M7 Deliveries, as built:** 52 scrubbed pairs recorded (DeliveryTest, ReceptionPackagingTest); 41 shapes extracted (`scripts/contract-recorder/delivery-shapes.php`). Couriers, the order's courier and delivery area, delivery settings, and the courier's board, route, start, delivered, claim and postpone (`src/modules/deliveries/`). Route planning calls OSRM (`OSRM_URL`, default the public server) with a 12-second limit and falls back to nearest-first. Validator gains `after`, `before`, `distinct` and `gte`. **Deliberate differences from Laravel:** (a) where Laravel waited on a row lock, a concurrent change gets 409 "This order has changed" (a race to claim gets Laravel's own 409); (b) a duplicate zone name that slips past validation in a race gets the same 422 instead of a 500; (c) "today" and "+90 days" are measured in UTC (Accra); (d) whole-number coordinates are returned as `5`, not PHP's `5.0`.

**M8 Studio sales & catalogue, as built:** 62 scrubbed pairs recorded (DemoStudioSaleTest, CatalogueTransferTest, SizeChartPublicationTest; the m8 filter no longer matches M1's ShopCatalogueTest); 51 shapes extracted (`scripts/contract-recorder/studio-shapes.php`). The shared catalogue, quote, sales, the sales list and receipts, the WordPress transfer with undo, and saving size charts (`src/modules/studio/`). **Stock (Benjamin, 30 November): one D1 batch, not the StockLedger Durable Object.** A sale takes the catalogue revision the till reviewed, then `UPDATE catalogue_stock SET quantity=quantity-? WHERE id=? AND quantity>=?` for each line, then the order, its items and history, the receipt and the stock movements; every statement depends on the nonce the first one set, and a final check rolls the whole batch back if any decrement did not apply. The `STOCK_LEDGER` binding stays unused. Catalogue saves replace the split tables in one batch, with bound JSON in chunks under D1's value limit (a 10,000-product, 20,000-variant catalogue is tested). Worker-only migration `0008_studio_catalogue`: `studio_catalogues.update_nonce`, `catalogue_colours.listed` and `sort_order`, `catalogue_stock.payload` (the variant as saved; quantity always from the column) and a `catalogue_movements` table. Transfer backups go to R2 (`MEDIA`, `catalogue-backups/…`) with `payload_key` in the row. Validator gains `required_unless`, `required_if_accepted`, `accepted`, `gt`, `starts_with`, `url`, `distinct:ignore_case`, and `distinct` across a whole wildcard pattern (linear time). **Deliberate differences from Laravel:** (a) where Laravel waited on the catalogue lock, a sale or save that loses a race gets 409 ("Prices or stock changed…" / "The catalogue changed on another device…"), or the replayed receipt if it was the same checkout; (b) `updatedAt` is the stored ISO-8601 UTC time, not Postgres's `Y-m-d H:i:s`; (c) a variant's `quantity` always comes back as a whole number; (d) visuals and variants for products not in the catalogue are kept in the singleton payload and returned in place, but cannot be sold (as in Laravel); (e) the sales search lower-cases ASCII only (SQLite `LOWER`); (f) a replayed sale recorded by Laravel before cut-over replays only if its request hash matches the Worker's JSON encoding, otherwise 409. **M13 import:** fill `catalogue_stock.payload`, `catalogue_colours.listed/sort_order`, `catalogue_movements`, and upload existing backup payloads to R2.

**M9 Consultations, as built (Codex, 30 November):** 15 scrubbed pairs from exactly `DemoConsultationTest`, 15 shapes (`consultations-shapes.php`) and 21 exact validation goldens (`consultations-validation.php`). Staff list/confirm/propose and demo list/create/reply are in `src/modules/consultations/`, reusing the shared validator and orders’ viewer/noStore/unauthorized helpers. Migration `0009_consultation_nonce` adds a private nonce; creation, account linking and every consultation transition are atomic, version/status/nonce-guarded D1 batches. M1/M2 replies share that transition helper and serializers hide the nonce. The M1 website-to-demo-reply todo is now a real positive/negative route test; production-role desk denial is covered. **Deliberate differences:** (a) concurrent stale writes return Laravel’s 409 rather than waiting on a lock; (b) all JSON results add no-store/private; (c) list sorting uses UTC-aware `julianday(created_at)` across imported and canonical dates; (d) emails use M1’s reference-only queue, pinned to the winning version; superseded transitions cannot queue a notice for another version; (e) sample seeding remains test data, with M13 owning imports, and never links unrelated website requests to a demo account. Demo customer routes default off via `NY_DEMO_API_ENABLED`, as in Laravel. The validator now supports H:i, Laravel’s camel-case display names and its accepted boolean-true integer form, checked against the goldens. Expected native suite: 693 core + 7 interop, no todos; native execution/CI is pending due to sandbox restrictions.

**M10 Overview, finance & salaries, as built (Codex, 30 November):** 46 scrubbed pairs from exactly OwnerOverviewTest, FinanceOverviewTest and DemoSalaryTest; 41 shapes (`finance-shapes.php`) and 38 exact validation goldens (`finance-validation.php`). Reports and payroll live in `src/modules/finance/`, reusing viewer/noStore/unauthorized and the Laravel validator. Migration `0010_salary_nonce` adds a private salary-batch nonce. Creation and every state/payment/history write depend on that nonce in one D1 batch; version/status plus globally unique request IDs prevent duplicate history, cross-batch replays and overpayment races. API serializers omit the nonce, retain integer minor units, live totals and Laravel’s SQL-style timestamp strings. Report periods and previous-period comparisons use UTC/Accra calendar boundaries, receipts and payment dates, including every matching transaction; unsupported income and expense sources remain unknown rather than fabricated zeros. **Deliberate differences:** (a) a stale competing update gets 409 rather than waiting on a row lock; (b) JSON replies add no-store/private; (c) reports and detail views read coherent D1 batch snapshots, and timestamp comparisons/sorting use UTC-aware julianday across imported and canonical data; (d) linked order references are validated in deduplicated 90-binding chunks instead of a query for each of up to 5,000 lines. Associative entry/line arrays retain Laravel’s JSON shape. The validator gains `after_or_equal` against another field. Tests include a maximum-count sheet with short synthetic lines and fewer than 100 prepared statements; native Worker payload limits and timings remain unverified here. 20 PHP cases, 15 additional access/race/storage/size cases, 38 validation goldens and one contract test are added. Expected native suite after M9/M10: 767 core + 7 interop, no todos; native execution/CI awaits unrestricted checks. Nothing deployed.

**M8 Studio sales & catalogue, special care:**
- Stock must never go below zero, even with two tills selling the last item at once. Done with the guarded D1 batch above (Benjamin's decision), not the `StockLedger` Durable Object.
- The portal's disk storage (`NY_STUDIO_DATA_DIR`, `NY_SIZE_CHART_DATA_DIR`) moves into D1 behind the API. Workers have no lasting disk.

---

**M11 Operations, as built (Codex, 30 November):** The recorder filter selects exactly `BootstrapPreviewStaffTest`, `RestorePreviewCustomersTest`, `WordPressCatalogueImportTest` and `CatalogueTransferTest::test_export_command`; no M8 route cases are rerecorded. The testing-only console event recorder saves command names, scrubbed argument/option shapes and exit status, never console output (Laravel invitations print a usable setup link). Twelve scrubbed records yield ten command shapes via `operations-shapes.php`; command records/shapes now participate in the privacy checks. Tests were ported before implementation. Runtime code is in `src/modules/operations/`, with the Node entrypoint and private file helpers in `scripts/operations/`; see its README for flags and settings.

| Laravel command / operation | Cloudflare placement | Reason |
|---|---|---|
| `staff:bootstrap-preview` | Local script → `operations/staff.ts` | Explicit preview provisioning, never an unauthenticated HTTP setup route. Existing accounts, roles, passwords and sessions are preserved. |
| `staff:invite` | Local script → `operations/staff.ts` | Supports an initial owner without requiring an existing staff session. Normal authenticated team invitations remain M3. |
| `staff:restore-preview-customers` | Local script → `operations/customers.ts` | Explicit private input and empty local preview database; the durable marker prevents replay from recreating deleted records. This implements the command, not an actual M13 import. |
| `customers:generate-test` | Local script → `operations/customers.ts` | Synthetic load-test data must stay out of hosted environments. |
| `catalogue:import-wordpress` | Local script → `operations/wordpress.ts` | Reviewed local CSV/snapshot, preview before apply, explicit catalogue revision, no live WordPress fetch. |
| `catalogue:export-wordpress-transfer` | Local script → `operations/wordpress.ts` | Private exclusive file; M8 already owns the authenticated receiving/merge route. |
| Nightly database backup / retention | Existing `src/cron.ts` → `operations/backup.ts` | Scheduled whole-database export with one daily lease, gzip to private R2 and 90-day retention. |
| Framework sample `inspire` | Omitted | No application behavior to migrate. |

Migration `0011_operations` adds `operation_runs` for nonce-guarded leases and the durable preview-copy marker. Staff writes reuse `staff_mutation_nonce`; customer inserts, fittings, attachments and the restore marker commit in one guarded D1 batch. Restore verifies media paths, linkage, byte counts and SHA-256 before writing; R2 retries fill missing referenced objects without overwriting edits. Catalogue imports reuse M8 `writeCatalogue`, `loadCatalogue`, `phpArrays`, `visualKey` and `images`; exports are checked with the existing transfer merge. Existing variant IDs/counts/SKUs, movements and collections survive reimport; new uncounted variants remain unsellable. SKU conflict checks are linear. Transfers omit quantities/verification and private history.

**Deliberate differences from Laravel:** (a) all operator scripts target only local Wrangler D1/R2; preview bootstrap/restore also require explicit `NY_HOSTED_PREVIEW`. There is no remote flag or new public/staff Operations route; production provisioning/import execution stays an M12/M13 decision. CLI passwords come from a private file or the existing bootstrap environment setting, and pending setup links go to an exclusive mode-0600 file instead of console output. Active, differently typed and deactivated staff accounts cannot be reactivated or promoted by invitation. (b) A full pre-import catalogue backup goes to R2 with revision metadata in the winning D1 batch, compatible with M8 undo, replacing Laravel’s required filesystem `--backup` path. Losing saves remove their unused R2 backup and return a revision conflict rather than waiting on a row lock. No-op detection compares normalized object keys so split-table reconstruction does not force a redundant save. (c) Dates are canonical UTC; SQLite assigns future IDs without a Postgres sequence reset. The restore-once marker shares the D1 transaction rather than an independent cache. (d) Test generation uses synthetic names and runtime-generated fitting values, 100-row bounded batches, a nonce lease and the highest existing tagged suffix rather than a count, avoiding reference collisions after deletions. No customer measurements are committed. (e) The plan’s backup uses the official D1 polling export API rather than independent table scans, streams equal-sized five-MiB multipart gzip parts to `backups/d1/YYYY-MM-DD.sql.gz`, keeps 90 days and records opaque failures for the existing staff alert flow. It defaults off via `D1_BACKUPS_ENABLED`; private management settings are required. D1 exports can temporarily block queries; enabling and rehearsing backup/restore in a deployed environment needs Benjamin in M12/M13. No management credentials or signed download URLs are stored in failure rows/logs.

**Review fixes (Claude, 30 November):** the WordPress `text()` port now keeps a `<` followed by whitespace as text, as PHP `strip_tags` does (it had dropped text up to the next `>`), and a size or colour of "0" is skipped as empty, as in PHP. Two tests added. Full native suite: 811 core + 7 interop + 5 Node pass.

**Verification and limits:** typecheck, lint, Drizzle check, real workerd bcrypt/WebAuthn benchmark, PHP scrubber (13 checks), Node private-file/CLI tests (5) and Node service-bundle import pass. A temporary transactional SQLite/R2 harness passes 222 cases (42 M11 plus M8/M3/schema/policy regressions); it is supplemental, not native Worker validation, and is removed before commit. Expected native suite is 809 core + 7 interop + 5 Node cases, zero todos; `npm run test:all` was attempted but cannot start because localhost listen is denied (EPERM). Fetch failed DNS. Native D1/R2 multipart behavior, local Miniflare CLI persistence and remote CI must be checked by Claude; nothing has been pushed, deployed, exported/restored from live data or merged. M8’s full-catalogue rewrite and 50,000-variant timing limits remain. Stop after M11; M12 and M13 need Benjamin.

---

## 7. Steps for porting one module (the same every time)

1. Claim the module in section 12 (name, date, branch `rebuild/mN-name`) and add a `WORK_LOG.md` line.
2. Read the Laravel controller, domain classes, config and tests for the module.
3. **Record contracts**: run `scripts/record-contracts.sh mN` against local Laravel. It replays each test's requests and saves request/response pairs to `apps/edge-api/test/contracts/mN/*.json`. Tokens and personal data are scrubbed.
4. Port the PHPUnit tests to Vitest **first**, keeping test names (`test_x_y` → `it('x y')`), and watch them fail.
5. Write `schema` changes (if any), `service.ts`, `serialize.ts` and `routes.ts` until the tests and contract checks pass.
6. Run the whole edge-api suite and typecheck locally, then push the branch and get CI green.
7. Open a pull request into `rebuild/main` (the long-running rebuild branch, merged to `main` only at cut-over). The other assistant reviews it when possible.
8. Update section 12 (✅, test count, PR link) and the work log: what changed, what's not done, anything that differs from Laravel and why.

---

## 8. Testing strategy

| Layer | What | Where |
|---|---|---|
| Unit | Workflow rules, permissions, serializers, short codes | Vitest |
| API | Ported PHPUnit tests (target: all 271, same names) | Vitest + workerd, real D1 |
| Contract | Recorded Laravel responses vs. the new API (keys, types, status codes) | Vitest |
| Concurrency | Two sales of the last item at once; duplicate order taps; two staff editing one order | Vitest with parallel requests |
| End-to-end | The existing 38 Playwright tests, pointed at the Cloudflare staging stack | CI (M12) |
| Load | 50 simultaneous users browsing the shop and 10 staff working, for 10 minutes | k6 against staging, before cut-over |

**Cut-over gate:** all 271 ported tests, all contracts, all 38 E2E tests and the load test pass on staging.

---

## 9. Hosting the front ends (M12)

- **Staff workspace (`apps/portal`)**: add `@opennextjs/cloudflare` and a `wrangler.jsonc`. Replace `API_BASE_URL` fetches with the `API` service binding (one helper in `lib/public-api.ts` and the staff proxy), targeting entrypoint `InternalApi` and using `forwardClientRequest` for trusted visitor-IP forwarding. Remove the Node-only disk stores, which M8 moves into the API. `src/proxy.ts` site routing moves to the `ny-site` Worker. Check that Next 16 is supported by the adapter version we pin. If it isn't, stop and decide with Benjamin.
- **Website + shop (`ny-site`)**: a Worker with static assets: website build at `/`, shop build at `/shop/*`, SPA fallbacks to each `index.html`. `/api/*` goes to the API binding with the same allow-list as `public-sites.ts`. `robots.txt` and `sitemap.xml` move here from the portal.
- **Domains**: staging on `staging-site.`, `staging-workspace.` and `staging-api.thenyatelier.com` as Worker custom domains (Benjamin, 2 December; replaces the earlier `*.workers.dev` idea, whose names could not be known while the account was locked). `workers_dev` is off for all three staging Workers. Deploying adds only those three DNS names; the live records are untouched, and Cloudflare refuses a custom domain whose name already has a record. Staging passkeys use `staging-site.thenyatelier.com` as their own relying party, so they never mix with live passkeys; the mobile app's passkeys (webcredentials:thenyatelier.com) therefore cannot be tried on staging. At cut-over, `site.`, `workspace.` and a new `api.thenyatelier.com`. Cloudflare already runs the DNS.
- **Mobile app**: the API base URL changes to `https://api.thenyatelier.com` in the next app build. The old Render address forwards to it for 3 months.


**M12 Hosting, as built (Claude, 30 November): code only, nothing deployed.**
- **Staff workspace on OpenNext:** `@opennextjs/cloudflare` 1.20.17 (supports Next ≥16.4.5; the portal pins 16.4.6) and `wrangler` 4.162.0, pinned. `npm run cf:build` builds with webpack (as CI does) and a portal-local tracing root, because OpenNext finds the project by its lockfile. `apps/portal/wrangler.jsonc` has local, staging and production Workers (`ny-portal-*`) with the `API` service binding to `ny-api-*` entrypoint `InternalApi`. All 20 server-side API calls go through one helper, `src/lib/api-fetch.ts`: on Cloudflare (`NY_CLOUDFLARE=1`) it calls the binding and forwards the visitor IP with `forwardClientRequest`; elsewhere it calls `API_BASE_URL` as before. The health check asks the API Worker's `/healthz` (Laravel's `/up` on Render).
- **Website and shop (`apps/site`, Worker `ny-site-*`):** static assets with the Worker running first. The website is at `/` and the shop (built with base `/shop/`) under `/shop/`; each app's pages fall back to its own `index.html`. The routing, the public API allow-list (`/api/shop/catalogue`, `/api/size-charts`, `/api/consultations`, appointment replies, `/api/account/*`), customer sign-in cookies, robots.txt/sitemap.xml, cache headers and security headers are ported from the portal's `public-sites.ts`, `customer-session.ts` and `/api/public` routes. API calls use the binding with the visitor IP and fail closed (503) without it. `npm run build:sites && npm run assemble` lays out `dist/`.
- **CI:** a new "Public site Worker" job (typecheck, 9 tests, both site builds, assemble, `wrangler deploy --dry-run`); the portal job also runs `npm run cf:build`. New manual workflow `deploy-staging.yml` deploys the API (after remote D1 migrations), then the portal, then ny-site to staging. It refuses the placeholder D1 id.
- **End-to-end tests:** addresses are configurable (`E2E_WORKSPACE_URL`, `E2E_API_URL`, `E2E_SITE_URL`, `E2E_LOGINS_FILE`); the defaults stay local.
- **Checked locally:** the three Workers ran together under `wrangler dev`, with bindings connected. ny-site served website and shop pages, the catalogue and size charts through the binding, blocked staff API paths and hidden files, and set the headers. The portal signed in a throwaway local owner and loaded the session, owner overview, orders and finance overview through the binding. Customer sign-in start returned the API's own 503 because no email sender is configured locally.
- **Deliberate differences:** (a) `src/proxy.ts` is now `src/proxy.render.ts`, picked up through `pageExtensions` on Render and in local dev but left out of the Cloudflare build: OpenNext cannot bundle a Node proxy, and ny-site does that routing. (b) Hero photo/video upload answers 503 on Cloudflare ("add a link instead"): Workers have no disk, and these uploads already do not survive on Render. Moving them to R2 is a follow-up. Salary photo scanning stays macOS-only, as before. (c) The legacy carry-over reads of `.studio-data` (size charts, first catalogue) find no file on Workers and fall through to the API's data; M13 imports. (d) ny-site keeps no in-memory catalogue copy: with the trusted visitor IP, the API rate-limits each visitor separately. (e) M11 fix: the local Operations runner now uses Wrangler's `getPlatformProxy`; the Miniflare 5 alpha rejected its old options, so no command could start.
- **Needs Benjamin before staging works:**
  0. **Account (Benjamin, 30 November):** staging and production both go in the Japseyan Cloudflare account, where the domain was bought (a Worker's custom domain must be in the same account; bindings do not cross accounts). Its owner must give Benjamin's Cloudflare user access, switch on R2 and Workers Paid, and confirm thenyatelier.com is managed there. Nothing created yet.
  1. ✅ Done 2 December in the Japseyan account: D1 `ny_atelier-staging` (Western Europe; its id is in `apps/edge-api/wrangler.jsonc`), R2 `ny-atelier-media-staging` (eastern North America, the default; fine for staging, set a location for production), queues `ny-notify-staging` and `ny-notify-dead-staging`. Workers is still on the Free plan (10 ms CPU per request); the first staging deploy will show whether that is enough, and live needs Paid.
  2. Add the GitHub environment `staging` with secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. **Blocked 2 December:** Benjamin's role cannot grant Workers Scripts in a token; the owner must raise his role or make the token. Staging was deployed from Benjamin's Mac meanwhile.
  3. Enter the API's staging secrets with `wrangler secret put … --env staging`: at least `APP_KEY`, `PASSKEYS_USER_HANDLE_SECRET`, the Microsoft Graph four and `NOTIFICATION_ALERT_EMAIL`. The address settings (`NY_STAFF_PORTAL_URL`, `NY_CUSTOMER_WEBSITE_URL`, `CUSTOMER_SIGN_IN_PAGE`, the passkey RP ID and origins) are now plain vars in `apps/edge-api/wrangler.jsonc`.
  4. ~~Public staging API address~~ decided 2 December: staging uses its own subdomains of thenyatelier.com (below). Still open: whether to enable `D1_BACKUPS_ENABLED`.
  5. Run "Deploy staging", create staging test logins, and run the E2E suite against staging.
  6. Domains (`site.`, `workspace.`, `api.`) at cut-over.

---

## 10. Data move and cut-over (M13)

**Rehearse at least twice on staging before the real move.**

1. **Freeze notice**: tell staff the time (evening, about 1 hour). Website stays up; staff workspace shows "Updating, back at 9 pm".
2. Put Laravel in maintenance mode (`php artisan down`), so no new writes.
3. `scripts/migrate-to-d1/export.ts`: read Postgres table by table, convert types (section 3), split the catalogue JSON, and write SQL batches. Convert every timestamp to the same canonical D1 format via `isoUtc(parseUtcTimestamp(value))`; SQL timestamps without a timezone mean UTC. Date-only columns remain `YYYY-MM-DD`. With `--production`, it skips test customers (`account_reference` starting `LOADTEST-`) and everything linked to them; staging copies include them.
4. `wrangler d1 execute ny_atelier --remote --file …` for each batch.
5. `scripts/migrate-to-d1/verify.ts`: row counts per table, sums of money columns, a checksum of IDs and references, and 20 random orders compared field by field through both APIs. **Any mismatch: stop and roll back.**
6. Copy files from Render disk or R2 into `ny-atelier-media` (same keys).
7. Switch DNS (`site`, `workspace`, `api`) to the Workers. The TTL is already low on Cloudflare.
8. Smoke test: staff sign-in for each role, create a test order, a test sale (then void it), the website catalogue, a customer sign-in.
9. Keep Render and Postgres **running but read-only** for 4 weeks as the rollback.

**Rollback** (any time in the first 4 weeks): `scripts/migrate-to-d1/export-back.ts` copies D1 changes made since the cut-over back into Postgres, then DNS is switched back to Render. This is rehearsed once on staging too.

---

**M13 Data-move tooling and hero media, as built (Codex, 30 November): code only; no remote data touched.** The implementation is under `scripts/migrate-to-d1/`: `export.ts`, `verify.ts`, `export-back.ts`, shared pure `logic.ts`, explicit IO in `io.ts`, `run.mjs`, a separate typecheck and 30 Node tests. [The rehearsal README](../scripts/migrate-to-d1/README.md) gives staging export/import, verification and rollback steps. No new npm dependency or application schema migration was needed. CI runs migration typecheck/tests and lint includes the scripts. The first branch commit `f915c99` claimed M13 in documentation only, from cached `origin/rebuild/m12-hosting` `72c9a43` after fetch failed DNS; M12's branch is untouched.

- **Export:** one read-only repeatable-read psql session discovers reviewed source columns and reads the 24 Laravel tables in dependency order. Pure conversion uses the shared UTC helpers, preserves date-only strings/IDs/references/integer minor units, validates JSON/booleans/safe integers and initializes Worker-only nonces to NULL, staff auth version to 0 and passkey version to 1. M8 `replaceStatements` produces the exact split catalogue rows, including stock payloads, colours' listing/order, movements, collections and singleton/orphan data. Existing full catalogue backup payloads go to private artifact files with deterministic `catalogue-backups/migration-…json` keys; original IDs and metadata survive. An explicitly flagged R2 upload copies those objects before the SQL metadata import.
- **Deliberate storage/operational differences:** exports are private, exclusive mode-0600 files under a mode-0700 directory, with a checksummed manifest and retained original source baseline. SQL statements stay below 90,000 UTF-8 bytes; files below 1 MB and conservative encoded rows below 1.9 MB. Large individual rows are assembled from bounded SQL staging fragments, so an oversized JSON literal never exceeds D1's statement limit. The import refuses nonempty tables and ends with an FK assertion; the multi-file import is not globally atomic, so any partial failure requires discarding the inaccessible target. Auto-increment high-water marks include omitted source IDs, preventing new production rows from colliding with excluded rows during rollback. Source schema drift/oversized rows abort rather than silently dropping data.
- **Production filtering:** `--production` is independent of the destination, so the same filter can be rehearsed on staging. It follows FK, polymorphic session, sign-in destination and nested order-reference links from LOADTEST customers. A linked payroll batch is omitted as a whole, with events/payments; test-linked catalogue movements are removed from the singleton and backup snapshots. Existing stock counts are kept, not invented back. Excluded row counts are in the private manifest and must be reviewed alongside physical stock before production. Framework/cache/job/broker tables remain excluded as planned; pending mail is not replayed and recovery links must be requested again.
- **Verification/rollback:** table counts, BigInt money sums, SHA-256 IDs/reference checksums and full row digests are compared, then 20 random orders (all when fewer) are compared field by field through both authenticated APIs. Only timestamp encodings and object key order normalize; failed reads, missing fields, zero available orders or any mismatch stop the gate. Offline verification is explicit and cannot claim API success. Rollback requires the exact cut-over baseline and frozen D1 snapshot, compares all rows rather than relying on timestamps, reconstructs M8's live stock/catalogue and R2 backup JSON, and writes PostgreSQL upserts/deletes plus sequence restoration. Its transaction locks/guards the original PostgreSQL baseline; drift, missing backup objects, ID collisions with omitted rows or database constraints fail closed. The guard/content digest ignores only personal_access_tokens.last_used_at/updated_at, which authenticated verification reads themselves change. Private fitting/order media bytes and pending queues still need the separate operational copying/drain steps; no data-moving rehearsal or cut-over occurred.
- **Remote boundaries:** offline files are the default. Each remote reader/upload/application requires `--allow-remote`, explicit environment and its own action/freeze flags; source Postgres uses configured private PG/TLS settings, HTTP credentials come only from private environment settings, and provider/SQL errors and data are never printed. Wrangler child processes disable disk debug logs. Laravel maintenance may remain active with an operator-supplied bypass cookie for source GET comparison; no tool creates/prints a bypass or signs in. No script deploys, changes DNS, provisions resources or connects by default.
- **Optional hero upload implemented:** the existing catalogue-manager/same-origin portal route now sends raw File bodies through a known-length streaming R2 write, sniffing allowed image/video bytes, enforcing existing photo/video limits and cleaning up only its own losing object. Ordinary local Next.js keeps `public/uploads/heroes`; local multipart compatibility remains. Marketing uploads use generated `heroes/<uuid>.<ext>` keys, with no client filenames. Shared `packages/shared/hero-media.ts` serves only generated `/uploads/heroes/…` names through ny-site and the portal, with HEAD/ETag/single-range support and immutable caching; no fitting/order/backup key is public. Both Workers bind the existing environment's MEDIA bucket. Hosted upload URLs require the portal's `NY_WEBSITE_ORIGIN` HTTPS setting; staging needs Benjamin's real site origin before uploads work. This supersedes M12's deliberate 503 for Cloudflare hero uploads. Uploaded marketing assets are public by design, even while a draft is unpublished; automatic orphan collection is not implemented.

**Checks and remaining gates:** edge-api typecheck/lint/Drizzle check; migration typecheck/30 tests; portal tsc/lint/105 tests; site typecheck/10 tests pass. Two new native R2/FixedLengthStream tests are written/typechecked but cannot run: `npm run test:all` stops before collection at localhost listen EPERM. Expected API core count is 813 plus 7 interop, with 5 Operations and 30 migration Node cases; no native pass/CI claim is made. Fetch failed DNS; work is committed locally for Claude to run the native suite and OpenNext/R2 streaming/seek checks, then push/open a PR. M12 PR #13 remains green/unmerged per Benjamin. Staging provisioning, two staging rehearsals (one production-filtered), rollback rehearsal, schema comparison, media verification, E2E/load gates, maximum video-size validation and all live-data/DNS/deployment actions still need Benjamin. M8's catalogue rewrite and 50,000-variant timing limits remain.

**Claude's M13 review (30 November):** rehearsed the whole move locally against a throwaway Postgres 17 (real Laravel migrations, synthetic rows) and local D1: export, import with Wrangler, verification, changes, rollback applied back to Postgres, with and without `--production`. Fixed: (1) OpenNext reads every body into memory, so hero videos were not streamed on the Worker; uploads now run in `apps/portal/worker.ts` + `src/lib/hero-upload.ts` before OpenNext (95 MB upload, range read and refusal checked in local Wrangler); (2) rollback wrote `json` columns through `jsonb`, reordering catalogue visuals; (3) D1 snapshot pages of 10 rows could reach Cloudflare's API request limit, now 200 for ordinary tables. Full checks: 813 API + 7 interop + 5 operations + 30 migration, portal 105, site 10, typecheck/lint/Drizzle, `cf:build`, Render build keeps its proxy. Not run: the API-comparison gate and anything on staging or live (needs staging, and the Worker API reachable by the checker).

---

## 11. Costs

| | Now (Render, recommended paid) | After the rebuild |
|---|---|---|
| Hosting | $25 (Standard) or $7 (Starter) | $5 Workers Paid |
| Database | $6+ | included (D1) |
| Files | R2 (free up to 10 GB) | R2 (free up to 10 GB) |
| Rollback period (4 weeks) | n/a | keep Render as today |
| **Monthly** | **$13–31** | **~$5–6** |

---

## 12. Tracker (update this table when you start and finish a module)

| # | Module | Status | Builder | Branch / PR | Ported tests | Notes |
|---|---|---|---|---|---|---|
| M0 | Foundation | ✅ merged | Codex | [PR #1](https://github.com/ondec/NY-Atelier/pull/1) → `rebuild/main` (50cbde5) | 0 ported; 93 new | Reviewed by Claude; 10/10 checks green. Carried to the cut-over gate (§8): Postgres schema-dump comparison and real staging-token check. |
| M1 | Public | ✅ merged | Codex | [PR #2](https://github.com/ondec/NY-Atelier/pull/2) → `rebuild/main` (27ff3f5) | 16 scope-adapted; 97 new; 1 M9 todo | Reviewed by Claude; 204 tests + 2 interop pass; 10/10 checks green. Demo-customer reply guard stays todo until M9. |
| M2 | Customer accounts | ✅ merged | Codex | [PR #3](https://github.com/ondec/NY-Atelier/pull/3) → `rebuild/main` (2478b1d) | 36 scope-adapted; 41 new | Reviewed by Claude; 277 tests + 6 interop pass; 10/10 checks green. bcrypt cost 12 ≈ 190 ms CPU per hash/verify. RP/origin fail-closed carry-over addressed in M3. |
| M3 | Staff accounts & team | ✅ merged | Codex, Claude | [PR #4](https://github.com/ondec/NY-Atelier/pull/4) → `rebuild/main` (59579e7) | 112 core + 1 interop (Codex) + 7 core (Claude) | Reviewed by Claude; 396 tests + 7 interop pass; 10/10 checks green. Includes the staff sign-in protections in §5. Laravel reset links must be re-sent at cut-over. |
| M4 | Customers & fittings | ✅ merged | Claude | [PR #5](https://github.com/ondec/NY-Atelier/pull/5) → `rebuild/main` (2a0384f) | 4 Laravel files ported (21 cases) + 53 validation goldens + 20 new | Built by Claude (Codex out of credits); 490 tests + 7 interop pass; 10/10 checks green. Deliberate differences in §8. |
| M5 | Orders core | ✅ merged | Claude | [PR #6](https://github.com/ondec/NY-Atelier/pull/6) → `rebuild/main` (69e1187) | 104 recorded pairs, 83 shapes, 54 validation goldens + 40 new | Approved and merged by Benjamin. Deliberate differences in the as-built notes; nothing deployed. |
| M6 | Production & front desk | ✅ merged | Claude | [PR #7](https://github.com/ondec/NY-Atelier/pull/7) → `rebuild/main` (bb6a402) | 76 recorded pairs, 48 shapes + 15 new | Approved and merged by Benjamin. Deliberate differences in the as-built notes; nothing deployed. |
| M7 | Deliveries | ✅ merged | Claude | [PR #8](https://github.com/ondec/NY-Atelier/pull/8) → `rebuild/main` (3945867) | 52 recorded pairs, 41 shapes + 10 new | Approved and merged by Benjamin. Deliberate differences in the as-built notes; nothing deployed. |
| M8 | Studio sales & catalogue | ✅ merged | Claude | [PR #9](https://github.com/ondec/NY-Atelier/pull/9) → `rebuild/main` (72e3587) | 62 recorded pairs, 51 shapes; 3 Laravel files ported (39 tests incl. new race and storage checks) | Approved and merged by Benjamin. Deliberate differences in the as-built notes; nothing deployed. |
| M9 | Consultations (staff) | ✅ merged | Codex | [PR #10](https://github.com/ondec/NY-Atelier/pull/10) → `rebuild/main` (eb14ee6) | 44 added + M1 todo resolved; 15 pairs, 15 shapes, 21 validation goldens | Approved and merged by Benjamin; Claude ran the full native suite. Nothing deployed. |
| M10 | Overview, finance, salaries | ✅ merged | Codex | [PR #11](https://github.com/ondec/NY-Atelier/pull/11) → `rebuild/main` (5a75d89) | 74 added; 46 pairs, 41 shapes, 38 validation goldens | Approved and merged by Benjamin; Claude ran the full native suite. Nothing deployed. |
| M11 | Operations | ✅ merged | Codex | [PR #12](https://github.com/ondec/NY-Atelier/pull/12) → `rebuild/main` (1412688) | 44 core + 5 Node cases; 12 scrubbed records, 10 command shapes | Approved and merged by Benjamin. CLI runner fixed in M12 (Miniflare 5 options). Nothing deployed. |
| M12 | Hosting | ✅ merged (code) | Claude | [PR #13](https://github.com/ondec/NY-Atelier/pull/13), → `rebuild/main` (76f58be) | 9 ny-site tests, portal unit tests 97, Cloudflare bundle built in CI | Code only: portal on OpenNext with the API binding, new `apps/site` (ny-site) Worker, CI checks and a manual staging deploy. Checked locally with all three Workers. Staging needs Benjamin (see the M12 as-built note). Nothing deployed. |
| M13 | Data-move scripts (code only) | ✅ merged (code) | Codex | [PR #14](https://github.com/ondec/NY-Atelier/pull/14), → `rebuild/main` (77fc955) | 30 migration, portal 105, site 10, 2 native R2 cases (813 API total) | Reviewed, fixed and rehearsed locally by Claude. Nothing deployed or run against staging or live data. The cut-over itself needs staging first. |

Status keys: ⬜ not started · 🟨 in progress · 🟦 in review · ✅ done (CI green, merged into `rebuild/main`).

---

## 13. Decisions

Agreed with Benjamin, 29 November 2026:

1. **Cut-over: no time pressure.** Staff are not using the system yet, so the switch happens whenever M0–M12 pass the cut-over gate, with no maintenance window for staff. The freeze and smoke-test steps in section 10 still apply.
2. **Route names: keep them as they are** (`demo/…` included) through the cut-over, so nothing that calls them breaks. Cleaner names are an optional later task.
3. **SMS: none at launch.** Customers sign in with free email codes or passkeys, as today. An SMS provider (pay-as-you-go, no monthly fee) is added later behind the existing `CUSTOMER_SMS_DRIVER` switch; order-update SMS stays off until then. Tracked as `sms-provider` in `docs/IMPLEMENTATION_GAPS_CHECKLIST.json`.
4. **Test customers (`LOADTEST-` account references, about 10,000): copied to local and staging** for building and load testing. **Not copied to production**: the production export skips them, so nothing has to be deleted from the live database afterwards.
