# M13 data-move tools — code only

Nothing here connects to a service on import or by default. No rehearsal, production read, upload, SQL application, deployment or DNS change was performed during this build. Benjamin runs the rehearsals after M12 is approved and staging is provisioned. Never point these rehearsal commands at Render/live Postgres or a production Cloudflare resource.

Run from the repository root with Node 22 and the locked `apps/edge-api` dependencies installed:

```sh
node scripts/migrate-to-d1/run.mjs export --help
node scripts/migrate-to-d1/run.mjs verify --help
node scripts/migrate-to-d1/run.mjs export-back --help
```

The `.ts` entrypoints use the existing esbuild toolchain through `run.mjs`; no extra driver/package or TypeScript loader is installed. `logic.ts` is pure conversion/verification/rollback planning. `io.ts` is the thin, explicit psql/HTTP/R2 boundary. Tests only use synthetic in-memory data, local private temporary artifacts and mocked fetch; they never start Postgres or contact a service.

## Private inputs and outputs

A source snapshot is `{version:1,capturedAt,columns,tables}`: the 24 reviewed Laravel tables, with each table's PostgreSQL column data types and rows. `export --read-postgres` creates this in memory using one `REPEATABLE READ READ ONLY` transaction, UTC timezone, table-by-table output and schema discovery. It uses row_to_json/json_build_object so PostgreSQL JSON visual/associative-key order survives; it never coerces source JSON to jsonb before export. It requires `--allow-remote --environment staging|production --source-frozen` as well as explicitly configured `PGHOST`, `PGDATABASE`, `PGUSER` and TLS `PGSSLMODE`. Use a private PG pass/service file or private environment for authentication; never put a connection URI, password or API credential on the command line or in Git. Offline `--input` takes that same snapshot format.

`export --out <new directory>` writes a mode-0700 directory containing exclusive mode-0600 files: `bundle.json` (original baseline plus converted rows), `manifest.json` (checksums, excluded counts, file order, `cutoverAt`), ordered `sql/*.sql` and `r2/catalogue-backups/*.json`. This is private operational data, not a fixture or a log. Preserve it through the four-week rollback period. Keep artifacts under ignored `apps/edge-api/.wrangler/`, or an encrypted private directory outside Git. Existing outputs are never overwritten. `export --check-artifacts --bundle <directory>` validates all file checksums without connecting anywhere. Do not edit a bundle/SQL file to bypass a failed check; correct the source or tooling and produce a new bundle.

## What is converted

- Every SQL timestamp passes through `isoUtc(parseUtcTimestamp(...))`; PostgreSQL's timezone-free `T` spelling is explicitly treated as UTC first. Sub-millisecond precision is deliberately reduced to the plan's fixed milliseconds. Date-only columns remain valid `YYYY-MM-DD`; consultation time strings remain time strings. Invalid dates, unsafe integers, malformed JSON, unknown source columns and broken relationships stop the export.
- Money columns remain exact integer minor units. Booleans become 0/1, JSON becomes text and existing integer/UUID IDs and references remain unchanged. Worker-only nonce columns start NULL, staff auth version starts 0, passkey version starts 1, and delivery-only envelopes start NULL. No pending mail is requeued. Laravel broker recovery links are not migrated (M3); request fresh links after either cut-over.
- The catalogue split calls M8's `replaceStatements`; reconstruction calls M8's `loadCatalogue`. This preserves `catalogue_stock.payload`, live counts, `catalogue_colours.listed/sort_order`, collection/movement order and singleton/orphan data. Full existing backup payloads receive deterministic content-addressed `catalogue-backups/migration-…json` keys; original backup IDs/revisions/summary/restored state remain in D1. Upload artifacts before importing their metadata.
- SQL statements stay below 90,000 UTF-8 bytes and files below 1,000,000 bytes, with no bound parameters. Rows above a conservative 1,900,000-byte budget fail. A single large row is assembled from bounded fragments in `__ny_m13_chunks`, then inserted and the fragments deleted. Each file remains below the documented D1 statement/import limits; no one-statement 8-MB catalogue literal is emitted. See https://developers.cloudflare.com/d1/platform/limits/ and https://developers.cloudflare.com/d1/best-practices/import-export-data/ .
- Import requires empty migrated tables; it never truncates or upserts an existing target. Files are ordered by foreign-key dependencies and finish with an integrity assertion. **The entire multi-file import is not one atomic transaction.** A failed/partial import must remain inaccessible and be discarded/recreated before another attempt; do not continue to the next file. Staging fragments/guards are dropped on success. SQL also raises SQLite auto-increment high-water marks to at least the original source maxima, including omitted IDs.
- `--production` is a data filter, independent of the destination environment; rehearse it on staging too. It removes `LOADTEST-` customers and all FK dependents, their polymorphic sessions and destination-linked pending sign-in challenges; linked payroll batches (and events/payments) are omitted as a whole when any line references an omitted order. Test-linked stock movements are removed from the singleton and backups; reviewed stock quantities are preserved, not guessed back. Review `manifest.excluded` and physical stock counts before production. Mixed payroll batches are not silently shortened.

## Exact staging rehearsal

Perform this twice against disposable **staging** databases/buckets, including one `--production`-filtered rehearsal and one rollback. These are instructions for Benjamin, not permission for an assistant to execute them.

1. Finish M12 prerequisites: approve/merge hosting code, provision staging D1/R2/queues, set the real staging D1 ID and private API settings, then deploy by the approved staging workflow. Prepare a separate staging Laravel API/Postgres clone and a staging media copy. Both staging APIs must use matching private compatibility settings (`APP_KEY` literal, passkey RP/origins/user-handle configuration). Never reuse a live source URL/PG endpoint for this rehearsal. Keep mail disabled/mocked and staging unindexed.
2. Freeze all staging writers (staff sessions, jobs, scheduled writes and queue consumers) for the export/verification window. The tools cannot create a coherent snapshot across independently changing D1 queries. Laravel maintenance mode can stay on: configure its operator bypass privately and supply its cookie in `MIGRATION_LARAVEL_COOKIE` for the comparator. The tools issue only GETs to the Laravel API and never obtain or print a bypass credential. Full `artisan down` without a bypass blocks the API check and must cause the rehearsal to stop. Keep only the verification reader able to reach the frozen API.
3. Configure private shell settings: PostgreSQL settings above, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `MIGRATION_LARAVEL_TOKEN`, `MIGRATION_WORKER_TOKEN` (same staff role/permissions on both APIs), optional `MIGRATION_LARAVEL_COOKIE`, and the non-secret resource variables used below. `M13_LARAVEL_URL` and `M13_WORKER_URL` are the two **staging API origins**, without paths/credentials/query strings. Do not echo/export these values to a shared log. The token inputs are existing staging sessions; the tool never signs in or creates accounts.
4. From the repository root, prepare a new private run directory. Pick a different suffix for rehearsal 2:

```sh
umask 077
export WRANGLER_WRITE_LOGS=false WRANGLER_LOG_SANITIZE=true WRANGLER_SEND_METRICS=false
export M13_PRIVATE="$PWD/apps/edge-api/.wrangler/m13-rehearsal-1"
mkdir -p "$M13_PRIVATE"
node scripts/migrate-to-d1/run.mjs export --read-postgres --source-frozen --allow-remote --environment staging --out "$M13_PRIVATE/export"
node scripts/migrate-to-d1/run.mjs export --check-artifacts --bundle "$M13_PRIVATE/export"
```

For the production-filter rehearsal, add `--production` to the export invocation, still with `--environment staging` and staging credentials. Inspect only private artifacts. The original source baseline is retained even when the target is filtered, so rollback preserves omitted original test rows.

5. Upload catalogue backups, explicitly, to the existing private staging bucket:

```sh
node scripts/migrate-to-d1/run.mjs export --upload-r2 --bundle "$M13_PRIVATE/export" --allow-remote --environment staging --bucket ny-atelier-media-staging
```

6. Apply schema migrations to a **fresh empty staging target**, then each data file in order. `M13_DATABASE_ID` must be that disposable staging database's ID, never the placeholder or a production ID. Stop on the first error. Suppress raw command output/provider errors; do not publish SQL/data logs. Wrangler's sanitized debug behavior is not a substitute for keeping operational artifacts private.

```sh
(cd apps/edge-api && node node_modules/wrangler/bin/wrangler.js d1 migrations apply DB --remote --env staging)
m13_import_failed=0
for m13_sql in "$M13_PRIVATE"/export/sql/*.sql; do
  node apps/edge-api/node_modules/wrangler/bin/wrangler.js d1 execute "$M13_DATABASE_ID" --remote --env staging --file "$m13_sql" --yes >/dev/null 2>&1 || { m13_import_failed=1; break; }
done
test "$m13_import_failed" -eq 0
```

If any command failed, **stop here and discard the target**. Do not treat a later command's success as recovery. Do not run this loop in CI.

7. Copy the separately staged fitting/order media into private R2, preserving each database `path` under the Worker's `fittings/` prefix for both fitting and order attachments (order paths already carry an `orders/` subpath; see `records/media.ts` and `orders/attachments.ts`). Copy legacy marketing files, if any, separately to `heroes/<uuid>.<extension>` and update their published links by the approved catalogue flow. These scripts carry catalogue backup objects, not arbitrary disk uploads. Confirm referenced media is present before claiming a successful rehearsal.
8. Capture a frozen D1 snapshot and run the complete gate (default 20 random orders, or all if fewer). Every table count, exact money sum, ID/reference checksum and content digest must match. Every sampled order is compared field by field through both authenticated APIs; only timestamp encodings/object key order normalize. Missing/failed fields or non-2xx replies fail. `personal_access_tokens.last_used_at/updated_at` are excluded from the content/drift guard because verification reads themselves update them; token identity, hashes, abilities, expiry and every business field remain checked.

```sh
node scripts/migrate-to-d1/run.mjs verify --bundle "$M13_PRIVATE/export" --read-d1 --target-frozen --allow-remote --environment staging --database "$M13_DATABASE_ID" --capture "$M13_PRIVATE/d1-before.json" --compare-apis --samples 20 --laravel-url "$M13_LARAVEL_URL" --worker-url "$M13_WORKER_URL" --report "$M13_PRIVATE/verification.json"
```

Any mismatch exits nonzero: **do not cut over**. Zero available orders also fails the API gate; create appropriate synthetic rehearsal data before exporting. Offline replay is possible with `verify --bundle … --d1 … --offline --report …`; it deliberately does not claim that the API gate passed.
9. Allow a small set of staging-only test writes after verification: order changes, a POS sale/void, a changed stock count, a fitting/media change, a payroll change and a deletion of a disposable record. Stop writers again and rehearse rollback below. Run the existing E2E suite and media/range smoke checks on staging as part of the plan's separate cut-over gate. Neither these scripts nor an offline pass authorize DNS changes.

## Staging rollback rehearsal

Retain the original Laravel staging database frozen since its export, and use the exact `manifest.cutoverAt` as `M13_CUTOVER_AT`. The baseline diff covers updates without timestamps, new rows and deletions; a simple `updated_at >= cutover` scan would miss them. Current split stock/catalogue rows are reconstructed into Laravel JSON; full backup payloads are read back from R2. Worker-only nonce/version/delivery columns are excluded from PostgreSQL rows.

```sh
node scripts/migrate-to-d1/run.mjs export-back --bundle "$M13_PRIVATE/export" --read-d1 --target-frozen --download-r2 --allow-remote --environment staging --database "$M13_DATABASE_ID" --bucket ny-atelier-media-staging --since "$M13_CUTOVER_AT" --out "$M13_PRIVATE/rollback.sql"
```

Review this private SQL and take a staging Postgres backup. Then, with **staging rollback-destination** PG settings configured, run a second invocation with a new `--out` path and add `--apply-postgres`. It needs `--allow-remote --environment staging --target-frozen` and never applies by default. The generated transaction locks reviewed tables, checks the frozen source against the baseline, upserts parents before children, deletes children before parents, and restores PostgreSQL sequences. Drift, missing R2 backup payloads, foreign-key/uniqueness conflicts and ID collisions with omitted source rows fail closed; no automatic merge or data deletion resolves a conflict. PostgreSQL transaction failures roll back data changes. Sequence allocation is PostgreSQL's normal non-transactional behavior.

Copy changed private media back to the appropriate Laravel disks, preserving database paths; these database scripts do not claim to move fitting bytes. Pending Worker jobs/recovery deliveries are not translated into Laravel queues; drain/cancel them under the approved operational procedure and request fresh recovery links. Verify both APIs again against a **new source export of the rollback destination**, run the staging smoke/E2E tests, and only then release staging maintenance. Retain the private baseline/reports; do not commit them.

## Hero media follow-up included with M13

On Cloudflare the portal's `worker.ts` answers the authenticated, same-origin upload before OpenNext (which would buffer the body) and streams a raw File into private R2 `heroes/<uuid>.<ext>` through a `FixedLengthStream`, sniffs bytes and checks declared/actual size, rather than buffering a multipart video on a Worker. The normal local Next.js disk path remains. The portal and ny-site both bind the same environment's MEDIA bucket; only generated `/uploads/heroes/<uuid>.<jpg|png|webp|mp4|webm>` names can be read publicly. Reads support HEAD, ETag and a single byte range, with immutable caching. Fittings, orders and backup prefixes are never exposed. Uploaded marketing files are public by design, including before a hero draft is published; replacing/removing a hero does not garbage-collect its old object.

Set the portal's staging `NY_WEBSITE_ORIGIN` to the public staging site's actual HTTPS origin before testing uploads (also set it on ny-site for its sitemap). Hosted uploads fail closed while that setting or MEDIA is absent. Local Wrangler alone has an explicit local-origin fallback; ordinary local Next.js uses `public/uploads/heroes`. The R2 bucket remains private; no public bucket domain is required. Platform request limits still apply. A 95 MB upload and a range read were checked in local Wrangler; repeat both on staging, where the platform's own request limit also applies.
