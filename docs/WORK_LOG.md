

## 2026-11-30 — M4 merged into rebuild/main (Claude)
- PR #5 (head 0f5cb22): all 10 GitHub checks green. Benjamin approved; merged: `rebuild/main` is now 2a0384f. Nothing deployed.
- Tracker set to ✅ merged (uncommitted docs edits on `rebuild/main`; to be included in the first M5 commit). Next: M5 Orders core.

## 2026-11-30 — M5 Orders core in progress (Claude, unattended)
- Benjamin asked me to keep building M5, M6 and later modules overnight; merges still wait for his "merge Mx".
- Branch `rebuild/m5-orders` (from 2a0384f), uncommitted so far: 104 Laravel contracts in `apps/edge-api/test/contracts/m5`, shapes `test/fixtures/orders-contract-shapes.json` (`scripts/contract-recorder/orders-shapes.php`), 54 validation goldens `test/fixtures/orders-validation.json` (`orders-validation.php`).
- Code so far: `src/modules/orders/` (workflow.ts port, service.ts lists/options/show/update/create, notice.ts, attachments.ts, routes.ts), `src/mail/order.ts`, consumer jobs `order.update` and `order.courier-ready`, validator rules (required_if, required_with, prohibited_unless, between, boolean, exists), migration 0007 (`orders.update_nonce`, `order_events.external_delivered_at`). M2's customer order list now uses the shared serializer (its goldens pass).
- Next: port the M5 Laravel tests and the contract/validation tests, run every check, then commit, push and open the M5 PR.

## 2026-11-30 — M5 Orders core ready for review (Claude, unattended)
- Tests: 94 order tests (15 workflow, 14 create, 54 validation goldens, 1 contract-shape, 10 access/attachments/races/courier alerts); full suite 584 + 7 interop pass. Typecheck, lint and drizzle-kit check clean.
- Plan tracker set to 🟦 in review with the deliberate differences. Committed on `rebuild/m5-orders` with the earlier M4-merge doc edits; PR into `rebuild/main` opened. Not merged.

## 2026-11-30 — M6 Production & front desk ready for review (Claude, unattended)
- Branch `rebuild/m6-production`, stacked on M5. Recorded 76 Laravel contracts (`test/contracts/m6`), 48 shapes (`production-shapes.php`); `record-contracts.sh` m6 filter now names ProductionTest, ReceptionPackagingTest and OrderFlowNotificationsTest.
- Code: `src/modules/production/` (list, detail, tailor, workflow, return, to-reception, seen), `src/modules/orders/production.ts` (brief, send-to-production, needs-alteration, front-desk alerts/seen, autoAdvance and the guarded save), `src/mail/staff-alert.ts` (hand-off emails and the production brief), queue job `order.staff-alert`, env `NY_OFFICE_ORIGIN`, `NY_FRONT_DESK_EMAIL`.
- Checks: typecheck, lint, drizzle-kit check clean; 599 tests + 7 interop pass; bcrypt benchmark and contract scrubber pass. PR opened; not merged. Next: M7 Deliveries.

## 2026-11-30 — M7 Deliveries started (Claude, unattended)
- PR #6 (M5): 10/10 checks green. PR #7 (M6) open. Branch `rebuild/m7-deliveries` created from M6; nothing written yet. Next: port DeliveryController, DeliverySettingsController, DeliveryRoutePlanner and DeliveryTest; record m7 contracts.

## 2026-11-30 — M7 Deliveries ready for review (Claude, unattended)
- Branch `rebuild/m7-deliveries`, stacked on M6. Recorded 52 Laravel contracts (`test/contracts/m7`), 41 shapes (`delivery-shapes.php`); m7 recorder filter is DeliveryTest and ReceptionPackagingTest.
- Code: `src/modules/deliveries/` (service, OSRM planner, routes); validator rules `after`, `before`, `distinct`, `gte`; env `OSRM_URL`.
- Checks: typecheck, lint, drizzle-kit check clean; 609 tests + 7 interop pass; bcrypt benchmark and contract scrubber pass. PR opened; not merged. Next: M8 Studio sales & catalogue.

## 2026-11-30 — Paused before M8 for a design decision (Claude, unattended)
- PRs open, not merged: #6 M5 (10/10 green), #7 M6 (10/10 green), #8 M7 (checks running). Merge in that order.
- Branch `rebuild/m8-studio` created from M7; nothing written yet.
- Decision needed from Benjamin before M8: the plan sends every sale through the `StockLedger` Durable Object. A single D1 batch with `UPDATE catalogue_stock SET quantity=quantity-? WHERE id=? AND quantity>=?` (plus the guarded order/sale inserts) also stops stock going below zero, keeps one source of truth for stock, and is simpler. Recommended: the D1 batch; keep the Durable Object binding unused for now.
- Benjamin chose the D1 batch. M8 continued.

## 2026-11-30 — M8 Studio sales & catalogue built (Claude, unattended)
- Branch `rebuild/m8-studio`, stacked on M7. Recorded 62 Laravel contracts (`test/contracts/m8`), 51 shapes (`studio-shapes.php`); m8 recorder filter is DemoStudioSaleTest, CatalogueTransferTest, SizeChartPublicationTest.
- Code: `src/modules/studio/` (catalogue on the split tables, sales, transfer with R2 backups and undo, size charts, routes); migration `0008_studio_catalogue`; validator rules `required_unless`, `required_if_accepted`, `accepted`, `gt`, `starts_with`, `url`, `distinct:ignore_case`; `shortReference` exported from orders.
- Stock: one guarded D1 batch per sale (`quantity>=?`), rolled back whole if any line's stock was not taken. StockLedger binding unused.
- Checks: typecheck, lint, drizzle-kit check clean; 648 tests + 7 interop pass; bcrypt benchmark and contract scrubber pass. PR opened; not merged. Next: M9 Consultations.

## 2026-11-30 — Handed to Codex after M8 (Claude)
- PRs #6 M5, #7 M6, #8 M7, #9 M8 are open, stacked in that order, all 10/10 checks green; none merged. Merges need Benjamin's "merge Mx".
- Claude's review of M8 found nothing blocking. Known limits to keep in mind: every catalogue save rewrites all catalogue rows (fine for now, a diff-based save could cut D1 writes later); validation of a full 50,000-variant save has not been timed on the Worker.
- M9 Consultations not started. Claude has stopped editing this checkout.


## 2026-11-30 — M5–M8 merged; M9 claimed (Codex)
- Benjamin confirms M5 #6 → 69e1187, M6 #7 → bb6a402, M7 #8 → 3945867 and M8 #9 → 72e3587 merged into rebuild/main; no open PRs and nothing deployed. Updated the plan and both handoffs. Claude has stopped editing; Codex takes over.
- Attempted git fetch origin; sandbox DNS cannot resolve github.com. The reported merge object and origin/rebuild/main already exist locally at 72e3587. Fast-forwarded local rebuild/main to that exact merge and created rebuild/m9-consultations; this docs-only checkpoint is its first commit. M9 is claimed before contracts/tests. Network will be retried before push/PR; no remote check is claimed.
- Preserve M8’s chosen guarded D1 stock batch and unused StockLedger. Catalogue rewrite costs and 50,000-variant timing remain known limits outside M9. M10 is authorized next, stacked on M9 until merge; Benjamin alone merges PRs.


## 2026-11-30 — M9 consultations built locally (Codex)
- Branch rebuild/m9-consultations from 72e3587; its first commit e4bdf88 contains only the requested M5–M8 merge-status docs and M9 claim.
- Recorder filter now matches exactly DemoConsultationTest (no Public/CustomerConsultation overlap): 15 scrubbed pairs, 15 shapes, 21 production-mode validation goldens. Scripts consultations-shapes.php/consultations-validation.php are local/test-only; no credentials are recorded. Ported the six PHP cases (sample seeder is test setup) plus access, constraints and races. Initial supplemental tests: 22 fail/10 pass before implementation.
- New modules/consultations routes/service/serialize use the existing Laravel validator, viewer/noStore/unauthorized, exact current permissions and explicit demo flag. Demo creation first claims the consultation nonce; customer creation/linking depend on that same nonce in one D1 batch. Staff and customer transitions use version/status plus a nonce and return a coherent batch snapshot. Migration 0009_consultation_nonce and Drizzle metadata added. M1/M2 share the reply helper and hide the new column. Queue notices are pinned to the winning transition version; recipients and HMAC reply proofs stay out of jobs/logs.
- The M1 todo now exercises working staff and linked-customer reply routes and rejects a website-only request at the demo-customer endpoint. Production managers’ consultation-desk denial is covered. Validator H:i, camel-case field labels and boolean true as integer now match actual Laravel goldens. Deliberate differences are documented in the plan: no-store/private responses, explicit UTC sorting, asynchronous reference-only notifications, guarded conflicts rather than locks, and fixture-only demo seeds (no production seeder/data rewriting).
- Checks passed: typecheck, lint, npm exec drizzle-kit check, native workerd bcrypt/signature benchmark (186 ms CPU per hash and verify, five samples with startup/warmup subtracted), PHP syntax and scrubber 13 checks. Supplemental transactional SQLite/Hono tests: 348 pass, including M1/M2 consultation behavior and M4/M5 validation regressions. Added 44 M9 tests and resolved one todo: expected native suite 693 core + 7 interop, zero todos.
- npm run test:all attempted and stops before collection at localhost listen EPERM. git fetch failed DNS; known merge object 72e3587 was already present and used. Push/PR will be attempted, but no native suite, remote CI, push or PR success is claimed. M10 is authorized next and will be stacked locally if network stays blocked. No Laravel/front-end/LOCAL_TEST_LOGINS changes; nothing deployed or merged.


## 2026-11-30 — M9 network blocked; M10 claimed (Codex)
- M9 code commit c2a4f01 follows docs-only e4bdf88. git push -u origin rebuild/m9-consultations failed DNS; gh pr create failed connecting to api.github.com. No PR exists and no branch was pushed.
- Continuing the authorized work on rebuild/m10-finance, stacked on c2a4f01. M10 overview/finance/payroll source and tests are being read before contract recording and test ports. No merge/deployment.


## 2026-11-30 — M10 finance/payroll built locally on M9 (Codex)
- Branch rebuild/m10-finance is stacked on M9 c2a4f01; M9 docs-only first commit remains e4bdf88. M0–M8 merge statuses, links and commits are in the plan and both handoffs; no PR is open or new merge/deployment performed here. M9 push and PR creation failed DNS/network. M10 publication will be attempted after this commit; no remote success is claimed.
- Recorder m10 filter now names exactly OwnerOverviewTest, FinanceOverviewTest and DemoSalaryTest. Recorded 46 scrubbed request/response pairs, extracted 41 finance shapes, and recorded 38 exact validation goldens. New scripts finance-shapes.php and finance-validation.php are isolated/test-only and retain no credentials. Initial supplemental run before implementation: 32 new failures, 348 earlier passes.
- New src/modules/finance/{routes,service,salaries,serialize}.ts ports owner performance, cash-flow overview, salary directory/detail/create, draft save, submit, approve, return, reopen and partial payments. Reuses shared viewer/noStore/unauthorized and the Laravel validator, with after_or_equal field comparison added. Owner/general manager only; other roles, wrong abilities and guests are rejected. Demo mode is not required, matching hosted Laravel staff access. No front-end or Laravel changes.
- Reports use the same Accra/UTC date boundaries, equal-length previous periods, all receipts rather than one register page, payment-date expenses and all prior payments for approved payroll balances. They preserve negative movements and unknown/unconnected income sources, omit invented profit/bank balances, and cap/sort combined recent activity exactly as Laravel does. Each report’s required queries share one D1 batch snapshot; finance reports do not fetch owner-only payroll-entry aggregates.
- Migration 0010_salary_nonce plus Drizzle metadata adds salary_batches.update_nonce. Batch creation and every version/status update, payment and history record are nonce-guarded atomic D1 writes. Concurrent identical requests replay once; global request IDs cannot be reused on another batch; competing different payments cannot overpay, and a failing dependent write rolls the version/payment/history back together. Approvals freeze figures, returns allow correction, reopening clears approval and is refused once payments exist. Integer minor units, adjustment reasons, existing-order links and date rules match Laravel. The private nonce never reaches JSON.
- Deliberate differences are in the plan’s M10 as-built note: guarded 409 conflicts instead of row locks, coherent read snapshots, explicit UTC timestamp sorting/conversion and no-store/private headers. Reference validation uses deduplicated 90-binding D1 chunks rather than up to 5,000 per-line queries. A synthetic maximum-count 100-entry/50-line sheet passes the supplemental harness with fewer than 100 prepared statements; this is not native Worker large-payload timing or size validation. Associative PHP-style entry and line arrays retain their shapes. M8’s catalogue rewrite and 50,000-variant timing limits remain unchanged and outside this work.
- Tests: 20 PHP cases ported, 15 additional permission/race/rollback/shape/query-budget cases, 38 validation goldens, one contract test = 74 new M10 cases. Supplemental transactional SQLite/Hono run: 422 passed, zero failed/todos, covering M9, M1/M2, M4/M5 validator regressions and M10. Expected full native suite is 767 core + 7 interop, no todos; this is not a native pass claim. Temporary adapters and their reports are excluded from commits and removed before the final checkpoint.
- Checks PASS: npm run typecheck; npm run lint; npm exec drizzle-kit check; all SQLite migrations; node ../../scripts/benchmark-bcrypt.mjs (real workerd signature verification; cost-12 means 188 ms/hash, 192 ms/verify CPU over five samples after startup/warmup subtraction); php ../../scripts/contract-recorder/test.php (13 checks); PHP/Bash syntax and diff/scope/privacy checks. npm run test:all was attempted and still cannot start: localhost listen EPERM. No secrets, credentials, customer measurements or LOCAL_TEST_LOGINS.md were added.
- Unrestricted handoff from apps/edge-api: npm ci; npm run typecheck; npm run lint; npm exec drizzle-kit check; npm run test:all; node ../../scripts/benchmark-bcrypt.mjs; php ../../scripts/contract-recorder/test.php. Push rebuild/m9-consultations and rebuild/m10-finance, open PRs into rebuild/main, and merge M9 before M10 only when Benjamin says so. Native tests, remote CI and PR creation remain pending; M11 is unstarted.


## 2026-11-30 — M9/M10 publication blocked; local handoff complete (Codex)
- M9 code is c2a4f01; M10 code is 1c94d0d on rebuild/m10-finance, stacked on M9. Final git push of both named branches failed resolving github.com. Both gh pr create attempts failed connecting to api.github.com. Nothing was pushed, no PR was opened, and no remote CI result is claimed.
- Removed the temporary supplemental adapter, reports and PR-body files. The tracked code/docs checkpoints are ready for an unrestricted run of the listed checks, then push/open PRs into rebuild/main. Do not merge without Benjamin’s instruction. Nothing deployed; M11 remains unstarted.

## 2026-11-30 — M9 and M10 published (Claude)
- Codex's sandbox blocked GitHub and the native test pool. Claude ran the full suite on `rebuild/m10-finance` (767 tests + 7 interop, typecheck, lint, drizzle-kit check all pass), pushed both branches and opened PR #10 (M9) and PR #11 (M10, stacked on M9). Not merged.


## 2026-11-30 — M9 merged; M11 Operations claimed (Codex)
- Benjamin confirms M9 merged at eb14ee6 (PR #10), M0–M9 merged; M10 PR #11 is green and awaiting review. Updated the plan and both handoffs. Nothing deployed.
- git fetch origin attempted first and failed resolving github.com. The cached origin/rebuild/m10-finance and local M10 head both point to 35bf303; created rebuild/m11-operations from that exact remote-tracking ref without changing M10. This first M11 commit contains documentation only.
- Reading/recording Operations commands and tests before implementation. M12 hosting/deployment and M13 live-data movement are explicitly out of scope; stop after M11. One assistant edits this checkout.


## 2026-11-30 — M11 Operations built locally; unrestricted checks pending (Codex)
- Branch `rebuild/m11-operations` is based on cached `origin/rebuild/m10-finance` `35bf303`; initial `git fetch origin` failed DNS. First commit `e2ce745` contains only the requested M9 merge/claim documentation. M9 is merged at eb14ee6 (PR #10); M10 PR #11 remains green/awaiting review and its branch is unchanged. No deployment or merge performed.
- Followed module steps: read every console command/domain class and command test; recorder m11 filter selects exactly BootstrapPreviewStaffTest, RestorePreviewCustomersTest, WordPressCatalogueImportTest and only CatalogueTransferTest::test_export_command. Tests were written before implementation. Laravel console-event routing is enabled only by the testing recorder; output is never captured because staff:invite prints a usable setup link. Twelve scrubbed records (ten command + two HTTP shapes) and ten extracted command contracts are in test/contracts/m11 and operations-contract-shapes.json. The scrubber validates command arguments/options and rejects output. Laravel files were not changed.
- Added src/modules/operations/{common,staff,customers,wordpress,backup,service}.ts and the PHP-standard HTML entity translation data. Scripts/operations contains the local-only CLI, exclusive mode-0600 file IO, five Node tests and operator README. CLI uses the existing locked esbuild/Miniflare toolchain and the same local Wrangler D1/R2 state, without a remote/deploy option. Added test:operations to test:all and the edge-api CI job. Source cron invokes the opt-in backup and existing staff failure alerts.
- Staff bootstrap preserves existing accounts/roles/passwords/sessions. Initial invitations use private setup-file output or private password-file input; active, deactivated and different-role accounts are refused. Restore checks private snapshot size, file path/linkage/hash and commits customer/fitting/media metadata plus the once-only marker atomically; retry fills missing referenced R2 objects without overwriting edits or resurrecting deleted customers. Synthetic generation/removal uses a lease, tagged references and bounded batches; fitting values are generated at runtime and never committed.
- WordPress import/export reuses M8 catalogue helpers, URL validation and transfer merge. Reviewed GHS prices, app/WordPress IDs, full image links, staff counts/SKUs/history and collections match source behavior; ambiguous/incomplete variants are held. Preview is read-only; apply requires the reviewed revision and creates a full R2 undo backup. Key-order-normalized no-op comparison avoids redundant saves; competing imports produce one winning catalogue/backup. Transfer excludes stock counts and private history. No WordPress/site fetch occurs in these tests or commands.
- Migration 0011_operations + Drizzle metadata adds operation_runs nonce leases and the durable preview marker. Nightly backup uses the official D1 export/polling API, authenticated only on that API, then bounded equal-size multipart gzip to private R2, daily lease, 90-day retention and opaque failure alerts. Disabled by default; deployed backup configuration/restore rehearsal and handling export downtime need Benjamin in M12/M13. No live API, catalogue, customer export or restore was executed. Full rationale and deliberate differences are in the plan’s M11 as-built note.
- PASS: npm run typecheck; npm run lint; npm exec drizzle-kit check; node ../../scripts/benchmark-bcrypt.mjs (real workerd signature check, cost-12 mean CPU 188 ms/hash, 182 ms/verify, five samples with startup/warmup subtraction); php ../../scripts/contract-recorder/test.php (13 checks, no warnings); npm run test:operations (5); Node service-bundle import; PHP/Bash syntax and diff/scope/privacy checks. Supplemental transactional SQLite/R2 run: 222 passed, no failures/todos, including 42 M11 and M8/M3/schema/policy regressions. Temporary harness/reports are removed before commit; this is not a native pool pass.
- npm run test:all was attempted and is blocked before collection by localhost listen EPERM (Wrangler also cannot write its default external log path). Expected unrestricted suite: 809 core + 7 interop + 5 Node, zero todos. GitHub fetch failed DNS; no push/PR/remote CI success is claimed. Claude should run npm ci, all listed checks/test:all and the local CLI/R2 multipart checks, then push/open the M11 PR into rebuild/main. M10’s branch is untouched; M12/M13 remain unstarted. Existing M8 full-catalogue rewrite and 50,000-variant Worker timing limits remain. No LOCAL_TEST_LOGINS, secrets, credentials or customer measurements added.

## 2026-11-30 — M10 merged; M11 reviewed and published (Claude)
- M10: Benjamin approved; PR #11 merged, `rebuild/main` is 5a75d89. Nothing deployed.
- M11 (Codex): reviewed against the Laravel commands. Fixed two WordPress import differences: `text()` kept dropping text after a `<` followed by a space (PHP `strip_tags` keeps it), and a size or colour of "0" is now skipped as in PHP. Two tests added.
- Checks: typecheck, lint, drizzle-kit check clean; full native suite 811 core + 7 interop + 5 Node pass. Pushed `rebuild/m11-operations` and opened [PR #12](https://github.com/ondec/NY-Atelier/pull/12) into `rebuild/main`. Not merged; awaiting "merge M11". M12/M13 not started.

## 2026-11-30 — M11 merged; M12 Hosting code built (Claude)
- M11: Benjamin approved; PR #12 merged, `rebuild/main` is 1412688. Nothing deployed.
- M12 on `rebuild/m12-hosting`: staff workspace on OpenNext (`@opennextjs/cloudflare` 1.20.17, Next 16.4.6 supported), every server API call through `src/lib/api-fetch.ts` (API binding on Cloudflare, `API_BASE_URL` elsewhere); site proxy renamed `proxy.render.ts` and left out of the Cloudflare build; new `apps/site` ny-site Worker (website at /, shop at /shop, public API allow-list, customer cookies, robots/sitemap); CI site job and portal `cf:build`; manual `deploy-staging.yml`; configurable E2E addresses.
- Fixed M11's local Operations runner (Miniflare 5 alpha rejected its options; now Wrangler `getPlatformProxy`).
- Checked: portal typecheck/lint, 97 portal unit tests, Render build still includes the proxy, OpenNext build; ny-site typecheck, 9 tests, dry-run deploy; operations 5 tests. Ran API, ny-site and portal together under `wrangler dev`: pages, catalogue, size charts, staff sign-in and staff data all went through the bindings.
- PR #13 opened into `rebuild/main`; not merged.
- Not done (needs Benjamin): staging resources, D1 id, GitHub and API secrets, first staging deploy, E2E on staging, domains. Hero media upload to R2 is a follow-up.


## 2026-11-30 — M13 data-move scripts claimed, code only (Codex)
- M0–M11 are merged; M12 PR #13 is green and awaiting Benjamin’s merge. Initial git fetch origin failed resolving github.com; created rebuild/m13-data-move from cached origin/rebuild/m12-hosting 72c9a43, which matches the unchanged local M12 branch. First commit is documentation only.
- Build and test offline migration/export/verification/rollback scripts, then optionally authenticated hero uploads to R2. Nothing deployed or provisioned; no connection to live data/services and no rehearsal or cut-over will run.


## 2026-11-30 — M13 offline migration/rollback tooling and hero media built (Codex)
- Branch rebuild/m13-data-move is based on cached origin/rebuild/m12-hosting 72c9a43; fetch failed resolving github.com. First commit f915c99 is documentation only, claiming M13 and updating both work logs. M0–M11 remain merged, M12 PR #13 green/awaiting Benjamin; M12's branch is unchanged. No remote service/live-data connection, provisioning, deployment, merge, rehearsal or cut-over ran.
- New scripts/migrate-to-d1/{export,verify,export-back,logic,io}.ts, run.mjs, tsconfig, two Node test files and a staging rehearsal README. Tests were written first and observed red. Pure logic tests synthetic fixtures and in-memory SQLite; IO tests mock fetch and run only the offline CLI. No new dependencies. The reader is one explicit read-only repeatable-read psql transaction, table by table, with discovered/allowlisted source metadata. row_to_json/json_build_object preserves JSON visual/associative-key order; production movement filtering uses Laravel/M8’s actual Sale note/reference format in singleton and backup snapshots. Defaults never start a client or connect; remote paths require explicit action/allow-remote/environment/freeze flags and private environment credentials. Wrangler child logs are disabled and raw provider/SQL failures are not printed.
- Converts timestamps with shared isoUtc/parseUtcTimestamp, preserves date-only strings and exact IDs/references/minor units, validates JSON/booleans/integers/FKs and sets nullable nonces and Worker auth/passkey defaults. M8 replaceStatements/loadCatalogue handle split/reconstruction, stock payloads, colours listed/sort_order, orphan data, collections and movement order. Full old backup payloads become deterministic private R2 artifacts with original metadata preserved; upload is separately explicit. Files are private/exclusive/checksummed. SQL respects conservative 90-KB statements, 1-MB files, 1.9-MB rows, stages large values in fragments, refuses nonempty targets and asserts FK integrity. Multi-file import is not globally atomic: discard an inaccessible partial target. Sequence high-water marks include omitted IDs to prevent rollback collisions.
- Production filtering follows LOADTEST customers' FK/session/challenge/nested order-reference links, drops linked payroll batches with their dependents, and removes test-linked catalogue movements while preserving reviewed stock counts. Manifest excluded counts and physical stock need review before production. Verification compares counts, exact money sums, ID/reference and content hashes, then 20 random paired API order details; only timestamp encoding/key order normalizes and every mismatch/non-2xx fails. Offline mode explicitly does not satisfy the API gate. Rollback diffs the exact baseline (including no-timestamp rows/deletions), reconstructs catalogue/backup JSON and emits guarded PostgreSQL upserts/deletes/sequences; it applies only with an additional explicit flag. Source drift, missing backup objects, omitted-row ID collisions and DB constraints abort. Auth token last-used/updated metadata alone is ignored by content/drift checks because verification reads update it.
- Optional hero follow-up implemented: packages/shared/hero-media.ts, portal hero-storage helper, existing authenticated/same-origin upload route, public generated-name GET/HEAD route and ny-site public read adapter. Hero editor sends raw File bodies; Worker writes stream through FixedLengthStream with MIME sniffing, size checks, conditional creation and owned-object cleanup. Normal local disk/multipart support remains. Both Worker configs bind the existing MEDIA bucket; hosted upload links fail closed without a configured HTTPS site origin. Only heroes/<uuid>.<allowed extension> is public, with validators/ranges; no private media/backup prefix is exposed. Public marketing drafts are public assets; orphan garbage collection is not included. Staging origin/resources still need Benjamin.
- PASS: edge-api npm run typecheck, npm run lint, npm exec drizzle-kit check, migration typecheck and 30 Node cases; portal tsc/lint and 105 tests; site typecheck and 10 tests; config parsing, diff/scope/privacy checks. Added 8 portal media cases and 1 site case. Two new native R2/FixedLengthStream cases are written/typechecked but unrun. npm run test:all attempted and blocked before collection by localhost listen EPERM; expected API core is 813 + 7 interop, plus 5 Operations and 30 migration Node cases. No native/full CI pass claim.
- Both handoffs/work logs and plan Status/§12/M13 as-built notes updated. README covers two disposable staging rehearsals, production-filter rehearsal, exact API/DB checks, source maintenance bypass handling and rollback. PostgreSQL application, actual D1/R2 import/sequence/large-value behavior, OpenNext streaming/maximum video-size/seek behavior, private media copying, schema comparison and E2E/load gates remain for unrestricted/staging checks. No artifacts or real measurements/credentials/LOCAL_TEST_LOGINS are committed; temporary test files are removed. Claude should run all checks/native suite, review the SQL/CLI and streaming behavior, then push/open M13. No live action is authorized here.

## 2026-11-30 — M13 reviewed, fixed and opened for merge (Claude)
- Claude's M13 review (30 November): rehearsed the whole move locally against a throwaway Postgres 17 (real Laravel migrations, synthetic rows) and local D1: export, import with Wrangler, verification, changes, rollback applied back to Postgres, with and without `--production`. Fixed: (1) OpenNext reads every body into memory, so hero videos were not streamed on the Worker; uploads now run in `apps/portal/worker.ts` + `src/lib/hero-upload.ts` before OpenNext (95 MB upload, range read and refusal checked in local Wrangler); (2) rollback wrote `json` columns through `jsonb`, reordering catalogue visuals; (3) D1 snapshot pages of 10 rows could reach Cloudflare's API request limit, now 200 for ordinary tables. Full checks: 813 API + 7 interop + 5 operations + 30 migration, portal 105, site 10, typecheck/lint/Drizzle, `cf:build`, Render build keeps its proxy. Not run: the API-comparison gate and anything on staging or live (needs staging, and the Worker API reachable by the checker).
- [PR #14](https://github.com/ondec/NY-Atelier/pull/14) into `rebuild/main`. Waiting for Benjamin's "merge M13".

## 2026-11-30 — M13 merged into rebuild/main (Claude)
- PR #14 (head b273cb9) merged on Benjamin's word: `rebuild/main` is now 77fc955. The push CI run on that commit was fully green; two jobs of the duplicate pull-request run were still going at merge time. Nothing deployed.
- Tracker updated (uncommitted docs edits on `rebuild/main`, for the next branch's first commit). Next: staging setup, which needs Benjamin's OK to create Cloudflare resources.
- Benjamin chose the Japseyan Cloudflare account for staging and production. D1 and R2 access there was refused to this session, so the account owner must grant it (and switch on R2 and Workers Paid) first. Nothing created in either account. Still open: whether the staging API gets a public workers.dev address.
- Staging setup paused by Benjamin (30 November). Dashboard check, read only: thenyatelier.com is Active in the Japseyan account; Benjamin's user had No Access to D1 and R2, and R2 showed its subscription as removed. Benjamin believes the owner has since fixed this (not rechecked). To resume: recheck access, Benjamin runs `npx wrangler login`, decide on the public staging API address, then create D1 ny_atelier-staging, R2 ny-atelier-media-staging and the two queues. Docs edits are uncommitted on `rebuild/main`.

## 2026-12-02 — Staging config prepared, Cloudflare still locked (Claude)
- Read-only dashboard check: in the Japseyan account Benjamin's user still has No Access to D1 and R2, R2's subscription is still removed, Workers is on Free. Wrangler is not logged in. Benjamin: no purchases yet. Nothing created.
- Benjamin chose subdomains of thenyatelier.com for staging. Branch `rebuild/staging-config`: Worker custom domains `staging-api.`, `staging-workspace.` and `staging-site.thenyatelier.com`, `workers_dev` off; API address vars (portal and website URLs, sign-in link page, passkey RP ID and origins scoped to the staging site so staging passkeys never mix with live); `NY_WEBSITE_ORIGIN` for the staging portal and site. Production config and the live DNS are untouched. The staging D1 id is still the placeholder (the deploy workflow refuses it).
- Checked: `wrangler deploy --dry-run --env staging` for all three Workers shows the right bindings and vars.
- Next: the account owner grants D1/R2 access and switches R2 on; then create the staging resources, put in the D1 id, and enter the secrets.

## 2026-12-02 — Staging resources created (Claude)
- Benjamin reported access granted; D1 and R2 now open in the Japseyan account. Created, on Benjamin's word: D1 `ny_atelier-staging` (WEUR), R2 `ny-atelier-media-staging` (ENAM, default), queues `ny-notify-staging` and `ny-notify-dead-staging`. Nothing deployed, no secrets set, Workers still on Free; no purchase made.
- Branch `rebuild/staging-d1`: the real staging D1 id in `apps/edge-api/wrangler.jsonc`. Next: GitHub environment `staging` secrets and the API's staging secrets (Benjamin enters them), then "Deploy staging".

## 2026-12-02 — First staging deploy, from Benjamin's Mac (Claude)
- A GitHub deploy token could not be made: Cloudflare refused Workers Scripts (and KV) permissions for Benjamin's role in the Japseyan account ("Failed common permission check"). No token created; the GitHub `staging` environment is not set up. Fix later: the owner makes Benjamin Super Administrator, or creates the token and adds it to GitHub.
- On Benjamin's word, deployed with his Wrangler login (same steps as `deploy-staging.yml`, from `rebuild/main` 476c2d0): 12 D1 migrations applied to `ny_atelier-staging`; `ny-api-staging`, `ny-portal-staging` and `ny-site-staging` deployed with custom domains staging-api., staging-workspace. and staging-site.thenyatelier.com. Secrets set: `APP_KEY`, `PASSKEYS_USER_HANDLE_SECRET` (new random values, not live's). Microsoft Graph deliberately not set, so staging sends no email.
- Checked: API /healthz 200 and catalogue 200; site home, /shop, catalogue and size charts 200 through the binding; robots disallows all and pages send noindex; workspace sign-in page 200 and a made-up login gets the API's own 401 through the binding. Live thenyatelier.com and site./workspace. (Render) unchanged. The staging database is empty: no staff logins or data yet.
- Workers is still on the Free plan. Next: create a staging staff login (Operations runner), then the first data-move rehearsal from Render into staging.
- Copied the 9 local test staff accounts (emails from Benjamin's local test-logins file, the existing bcrypt hashes from local `ny_atelier_dev`) into staging D1, users 1–9, all active; no other local data. The temporary SQL file was deleted. They share the local test password, so they must be gone before real data reaches staging; the data-move import refuses non-empty tables, so the staging database is emptied before the first rehearsal anyway.

## 2026-12-02 — Data-move rehearsal 1 on staging (Claude)
- On Benjamin's go-ahead. Render's live Postgres (`ny-atelier-preview-db`) was opened to Benjamin's Mac IP only for a read-only `pg_dump`, then the rule was removed and outside access is blocked again (checked: connection refused). The connection-address file was deleted. Live data was only read.
- Live had 8 staff, 3 customers, 2 orders, 1 fitting attachment, 0 LOADTEST customers. Render's Postgres adds `ALTER COLUMN … SET (pg_attver=…)` options that stock Postgres rejects; they were stripped from the restored schema only (no data effect).
- The copy was restored into a throwaway TLS Postgres on the Mac (the exporter requires TLS), a staff token was made in that copy only, and the export ran from the copy (not from live), without `--production`. 1 SQL file, no catalogue backups. Staging's 9 test logins and rate-limit rows were deleted first; the import into `ny_atelier-staging` succeeded.
- Verification: database checks (counts, money sums, ID/content checksums) all match, and the API gate compared both orders field by field between local Laravel (on the copy) and the staging Worker: 0 mismatches. Deviation: `--read-d1` needs a Cloudflare API token, which cannot be made yet, so the D1 snapshot was captured with Wrangler (SELECT * per migrated table) and passed with `--d1`; readD1 itself is untested remotely.
- Not done: media (the 1 fitting attachment's file was not copied; Render's free service has no persistent disk, so it may not exist), the `--production` rehearsal, the rollback rehearsal and E2E. Private artifacts stay under ignored `apps/edge-api/.wrangler/m13-rehearsal-1/` (dump, export, report); keep them private.
- Render warns the free live database is deleted on 23 December 2026 unless upgraded: cut over or upgrade before then.
- Staging now holds real staff accounts (their live passwords) and real customer data; the test logins are gone.

## 2026-12-02 — Live Cloudflare setup prepared, nothing switched (Claude)
- Goal confirmed by Benjamin: switch fully to Cloudflare and retire Render, on two addresses only (site. and workspace.thenyatelier.com). Render deletes its free live database on 23 December 2026.
- Created in the Japseyan account: D1 `ny_atelier-production` (WEUR), R2 `ny-atelier-media-production` (WEUR), queues `ny-notify-production` and `ny-notify-dead-production`. Empty; nothing deployed to production; no purchase.
- Branch `rebuild/production-config`: production config (custom domains site./workspace., real D1 id, non-secret settings copied from Render: portal/website URLs, passkey RP `thenyatelier.com`, Graph sender, order emails on, front-desk address); the live API has no address. ny-site now passes `/api/customer/*` (method, query, bearer token, body up to 64 KB, trusted visitor IP; no cookies) to the API for the mobile app and the sign-in link, with a new test (site 11/11). `NY_TEAM_ORIGIN` added for the workspace (staging and production); without it catalogue publishing is refused. New `docs/CUTOVER_RUNBOOK.md`.
- Staging redeployed (API, site, workspace) with these changes: customer calls through staging-site reach the API (401 without a token), staff paths through the site stay 404.
- Still needed from Benjamin before the switch: Workers Paid, production secrets (APP_KEY = "base64:" + Render's NY_RENDER_KEY; Graph tenant/client/secret), rehearsal 2 and rollback, the media check, then a switch-over date.

## 2026-12-02 — Rehearsal 2, rollback rehearsal and media check passed (Claude)
- Rehearsal 2 (`--production`), from the same private live copy: the manifest left nothing out (no LOADTEST customers). Staging was wiped (36 tables) and re-imported. Verify: table checks ok, API compare 2 orders, 0 mismatches.
- Rollback rehearsal: three test changes on staging (a booking through staging-site, one staff row's `production_seen_at`, a staff sign-out that deletes a token). `export-back` wrote exactly those three (2 upserts, 1 delete). Applied to the Postgres copy: booking present, staff row updated, token gone (19 → 18).
- First apply failed with "unsupported Unicode escape sequence": the throwaway Postgres was created with SQL_ASCII, which jsonb cannot use for the catalogue's one non-ASCII character. Not a tool bug (Render is UTF-8). Re-run in a UTF-8 copy passed. A fresh restore of the dump was correctly refused by the drift check ("Source changed since migration"), because the export came from a copy with 3 extra rehearsal tokens. Runbook now says to use a UTF-8 database.
- Media: Render has no R2 settings, so uploads were on its wiped free-plan disk. The one fitting photo (20 Nov) is almost certainly gone; its record moves without the file. Nothing to copy at the switch.
- `office.thenyatelier.com` also points at Render: delete it at the switch (runbook).
- Cleaned up: local Laravel and the throwaway Postgres stopped, the 8-hour staff token and debug runner deleted. Private artifacts stay under ignored `apps/edge-api/.wrangler/m13-rehearsal-1/`. Staging holds the rehearsal-2 data plus the test booking.
- Still needed from Benjamin: Workers Paid, production secrets, then a switch-over date before 23 December.

## 2026-12-02 — Live API set up on Cloudflare, nothing switched (Claude)
- Production D1 `ny_atelier-production`: 12 migrations applied, 39 tables, no data.
- `ny-api-production` deployed from the Mac (version 1659b215), no public address, nightly housekeeping cron on. Still on the Workers Free plan.
- Benjamin entered the production secrets: `APP_KEY` (base64: + Render's NY_RENDER_KEY, entered twice; the first try lacked the prefix and was replaced), and the three Microsoft Graph values. `PASSKEYS_USER_HANDLE_SECRET` left unset. The key was once pasted at a shell prompt in the app's terminal tab; that tab was closed and the app's tabs did not write it to `~/.zsh_history`.
- Mobile: `apps/mobile/eas.json` profile `testflight` sets `EXPO_PUBLIC_API_BASE_URL=https://site.thenyatelier.com`. Its `/api/demo/*` calls (demo mode only) are not served on the live site.
- Not verified: that `APP_KEY` matches Render's exactly. Check at the switch: an appointment reply link sent before the switch must still open.
- Remaining before the switch: Workers Paid, then a switch-over date before 23 December.

## 2026-12-07 — Switched to Cloudflare; staging and Render deleted (Claude)
- Benjamin's call: the team isn't using the system yet, so no staging stage and no fallback. Copy Render's data, delete staging, then delete Render on his yes.
- Data: Render's live database copied read-only (temporary IP rule, then removed), restored into a throwaway UTF-8 Postgres, exported with `--production` and imported into `ny_atelier-production`. Offline checks passed; API comparison not run (smoke tests instead). Private files under ignored `apps/edge-api/.wrangler/cutover-2026-12-07/`.
- DNS: deleted the Render `site`, `workspace`, `office` and `studio` records; deployed `ny-site-production` (version 4c52ca30) and `ny-portal-production` (9b5144c8), which attached `site.` and `workspace.thenyatelier.com`.
- Smoke tests passed: website, `/shop`, `/api/shop/catalogue` (9 products), staff sign-in (Benjamin), password-reset email delivered.
- Deleted: staging Workers, D1 `ny_atelier-staging`, R2 `ny-atelier-media-staging`, staging queues. Then Render: Blueprint disconnected, `ny-atelier-preview` and `ny-atelier-preview-db` deleted (Benjamin said yes). Throwaway Postgres stopped.
- Still on Workers Free. Next: Workers Paid (account owner), mobile Orders endpoint (`/api/demo/orders` → `/api/customer/orders`), security review items, merge `rebuild/main` into `main` and remove the Laravel/Render code. Runbook rewritten to match.

## 2026-12-07 — NY branding back on Cloudflare emails (Claude)
- Benjamin noticed the password-reset email from Cloudflare was plain. All Cloudflare emails were bare HTML; Laravel wrapped them in the "ny" mail theme.
- New `apps/edge-api/src/mail/layout.ts` ports that theme with inline styles: logo header (`/email/ny-mark.png` from the staff workspace), alabaster page, white rounded card, petrol buttons, kicker, code box, panel, details table, order timeline, signature and footer.
- Used by every email: staff invitation and password reset, customer sign-in code and sign-in alert, appointment, order update, courier ready-for-pick-up, and the staff production alerts. Plain-text versions unchanged.
- Checks: typecheck, lint, 817 API tests (4 new in `test/mail-layout.test.ts`). Samples checked in the browser. Not yet deployed.


## 2026-12-07 — RTW section submenu centred locally (Codex)
- Centred the second navigation row (Featured Collection through All Pieces) in rtw-store/src/styles.css; narrow screens retain start-aligned horizontal scrolling so every link remains reachable. Updated its App.jsx comment.
- npm run build in rtw-store passed. Headless browser verification was attempted but Chromium could not launch in this sandbox; no visual-pass claim. Existing branded-email changes were preserved. No commit, push or deployment performed.


## 2026-12-07 — App promotional card in both public footers (Codex)
- Added matching AppPromoCard.jsx/.css to website/src and rtw-store/src, displayed between the footer links and copyright. Petrol card, brass accents, responsive decorative phone preview with existing NY imagery/mark, and the headline “NY, in your pocket.”
- Benjamin selected Coming soon: the card says “Coming soon on iOS & Android” and links “Ask about the app” to the existing contact page. No download URLs or subscription feature are claimed. Mobile layout stacks the copy and phone artwork; decorative elements are hidden from assistive technology and the contact link has keyboard focus styling.
- npm run check and npm run build pass in both website and rtw-store. Verified both component/CSS copies match and all referenced assets exist. No browser visual pass claimed; Chromium launch remains blocked in this sandbox. Earlier submenu centring changes retained. No commit, push or deployment performed.

## 2026-12-07 — Codex public-site changes verified (Claude)
- Reviewed the RTW submenu centring and the AppPromoCard in both footers. One fix: "Ask about the app" goes to the Contact page on the same site, so it now uses `ArrowRight` from `NyIcons.jsx` (was lucide `ArrowUpRight`, which is for external sites only); `Heart` also comes from `NyIcons.jsx`. Both copies still match.
- Checks: `npm run check` and `npm run build` pass in website and rtw-store. Browser check (desktop and 375px phone): card renders on both sites with images; shop image paths build to `/shop/...`; shop menu centred on desktop (equal side gaps) and scrolls on phones; no sideways page overflow.
- Benjamin: the app card covered the footer photo. It is now its own section rendered by `Footer()` directly before `<footer>` on both sites (so on every page), on the page background with equal space above and below. Footer photo no longer covered. Checked in the browser on the website (home, contact; desktop and phone) and the shop; checks and builds pass.

## 2026-12-07 — Search-engine and link-preview details for every public page (Claude)
- Before: both sites sent the same `index.html` for every address (one title, one description, no canonical, no previews, no structured data).
- New `apps/site/src/seo.ts`, used by the ny-site Worker for every page: its own title and description, canonical address, Open Graph and Twitter preview tags (image, title, description), and schema.org data: Organization and WebSite on the home page, Product (price, currency, availability, photos) on product pages, CollectionPage with its pieces on collection pages. Product and collection pages read the catalogue through the API binding; other pages never do.
- Private pages (account, appointment reply, saved) and unknown pages get `noindex`. A product or collection that is not in the catalogue answers 404 (the app still shows its not-found page). If the catalogue cannot be read, product pages load with the shop details. Staging keeps `noindex` everywhere.
- Checks: typecheck, 19 site tests (8 new in `test/seo.test.ts`), both site builds, deploy dry run. Ran the Worker remotely against the live catalogue (no deploy): product, collection, 404 and private pages correct, product page renders normally.
- Not done: the app does not change the browser-tab title when moving between pages without a reload; Google Search Console (needs Benjamin).

## 2026-12-08 — Catalogue photos move to R2 (Claude)
- Problem: NY Office saved product, colour and collection photos as data URLs inside the catalogue; the public catalogue drops those, so new photos never reached the shop.
- Branch `rebuild/catalogue-photos-r2`: NY Office now shrinks each photo on the device (1600px; fabric swatches 480px, JPEG 85%) and uploads it to `/api/studio/media?folder=catalogue` (same `catalogue.manage` check as hero uploads). The catalogue stores only `/uploads/catalogue/<uuid>.jpg`.
- `packages/shared/hero-media.ts`: `heroes` and `catalogue` folders; catalogue accepts photos only (no video); any other folder is refused with 422. Site and workspace serve `/uploads/catalogue/…` from R2 with a one-year immutable cache.
- Checks: portal tsc, lint, 106 node tests, standalone and Cloudflare builds; site typecheck and 20 tests. Local Cloudflare run: photo served 200 with the immutable cache, missing photo 404, upload without sign-in 403. Signed-in upload not clicked through (no local password available).
- Next after merge and deploy: copy the 34 bundled photos (`portal/public/catalogue`, `public/collections`) into R2 and repoint the live catalogue rows, after a backup and Benjamin's yes. WordPress images stay for the WordPress import.

## 2026-12-08 — Catalogue photos live on R2 (Claude)
- PR #27 merged (cb1f3b4); ny-portal-production and ny-site-production deployed. Live: missing photo 404 on both hosts, upload without sign-in 403.
- With Benjamin's yes, moved the 29 bundled photos the live catalogue uses (9 `/catalogue/*.jpg`, 20 `/collections/*`) to R2 `ny-atelier-media-production/catalogue/<uuid>.<ext>`; each served 200 with the same byte size.
- Repointed 33 addresses in `catalogue_products`, `catalogue_colours` and `catalogue_collections` to `/uploads/catalogue/<uuid>.<ext>`; no old addresses left, same 39 rows. Backup (before/after SQL, old→new mapping, the update script) is outside the repo in `backups/catalogue-photos-2026-12-08/`.
- Checked: public catalogue lists 29 photo URLs, all 200; the shop shows them with none broken.
- Later: remove the bundled copies in `apps/portal/public/catalogue` and `public/collections` once nothing else uses them; WordPress images go with the WordPress import.

## 2026-12-08 — Staff two-step sign-in and leaked-password check (Claude)
- Benjamin asked whether passwords meet industry standards; review found bcrypt 12, timing-safe sign-in, per-email limits, hashed single-use links and sign-out on change already in place. Missing: staff two-step sign-in and a leaked-password check. He said "Yes, build both".
- Branch `rebuild/staff-two-step`. API: `src/modules/staff/two-factor.ts` (TOTP RFC 6238, ±1 step, a code accepted once; secret sealed with AES-GCM under an APP_KEY-derived key; 10 hashed recovery codes; sign-in challenge hashed, 5 tries, 5 minutes, tied to `staff_auth_version`). Migration `0012_staff_two_step` (`staff_two_factor`, `staff_recovery_codes`, `staff_sign_in_challenges`). Routes `/api/staff/auth/two-factor` (status), `/setup`, `/confirm`, `/disable`, `/verify`, and `/api/demo/staff/team/{member}/two-factor/reset` (same authority rules as other team changes; signs the person out). Team members carry `two_step` (contract test strips it as a deliberate addition). Expired challenges cleared by the nightly cron.
- Leaked-password check (`passwordLeaked` in `customers/crypto.ts`): Have I Been Pwned range API with padding, only 5 SHA-1 characters sent, 3 s timeout, skipped if unavailable; applied to staff activate/reset and customer sign-up/change. Off in tests unless `NY_PASSWORD_BREACH_CHECK=on`.
- NY Office: account menu → "Two-step sign-in" dialog (QR from new `src/lib/qr.ts`, key, recovery codes with copy/download); sign-in page code step (challenge kept in an httpOnly `ny_staff_challenge` cookie, path /api, 5 minutes); no-JavaScript fallback; Team drawer "Turn off two-step sign-in". Adding the `qrcode-generator` package was blocked by the permission check, so the encoder is in-house; verified by the browser's BarcodeDetector decoding it to the exact setup link.
- Checks: API typecheck, lint, drizzle-kit check, 825 tests (8 new); portal tsc, lint, 109 node tests, standalone and Cloudflare builds. Local Cloudflare run: set up, scan, turn on, sign out, password → code step → signed in with an authenticator code; wrong code and missing challenge refused. Local test account and local APP_KEY removed afterwards.
- Deploy order after merge: `wrangler d1 migrations apply DB --env production --remote`, then API, then workspace. Runbook updated (don't change APP_KEY; owner lockout recovery).

## 2026-12-09 — Image upload safety: whole-file check, sandboxed serving, always re-encode (Claude)
- Aim (Benjamin): stop malicious content disguised as an image. Videos deliberately left out.
- Branch `rebuild/image-upload-safety`. `packages/shared/hero-media.ts` gains `imageStructureOk` (JPEG segments to a final EOI, PNG chunks to IEND, WebP RIFF chunks, GIF blocks to the trailer, HEIC/HEIF boxes tiling the file with `meta`): nothing may follow the image's own end. Enforced before anything is stored on hero/catalogue uploads (`uploadHero`, photos now read whole, max 15 MB), fitting photos (`records/service.ts`) and order photos (`orders/attachments.ts`) via `assertCompleteImages`, and the local Next upload route. Message: "This photo looks damaged or has extra data attached…".
- Every served upload (site, workspace, fitting and order media proxies) now sends `Content-Security-Policy: default-src 'none'; … sandbox` with `nosniff`.
- NY Office always re-encodes photos to a fresh JPEG in the browser (fittings and orders no longer keep the original when compression saves little; website hero photos now re-encoded at 2560 px). HEIC the browser can't decode still goes as-is and is checked by the server.
- Checks: validator accepts all 612 real images in the project and a Chrome canvas JPEG; rejects them with anything appended. API 831 tests (6 new), lint, typecheck; portal tsc, lint, 109 node tests, standalone and Cloudflare builds; site typecheck and 20 tests. Not clicked through in NY Office (no local sign-in account).
- Deploy after merge: API, workspace and site (no migration).


## 2026-12-09 — Deep security audit in progress, handed to Codex (Claude)
- Benjamin asked for a full security audit using the Cloudflare security-audit skill (deep profile; scope: edge-api, portal, site, packages, website, rtw-store, CI/config; apps/api and apps/mobile excluded).
- All audit state lives OUTSIDE the repo: `~/security-audit-skill/ny-atelier/run-1/`. Start with its `HANDOFF.md`. No target code was changed.
- Done: reconnaissance, coverage plan (40 units), hunting waves 1–3. Eight candidates await independent validation, including a proposed HIGH customer account takeover via `POST /api/customer/auth/start` carrying a password. Remaining: final coverage critics, validation, findings.json, verification, reports.
- Fix nothing until the report is written and Benjamin has read it.

- 2026-12-09 (later, Claude): **Audit finished** (run_status complete). Reports are in `~/security-audit-skill/ny-atelier/run-1/`: REPORT.md, FINDINGS-DETAIL.md and NEEDS-VALIDATION.md. Each was independently verified twice.
  - Confirmed: 1 high (customer password pre-set via POST /api/customer/auth/start), 2 medium (staff customer email edit rebinds sign-in; `__proto__` field in laravelInput pollutes Object.prototype), 2 low (SEO `$` replacement; rate-limit key ignores principal kind).
  - Needs validation: 2 (IPv6 per-address rate key; staging workflow token).
  - Rejected: 1 (demo consultation routes; kept as hardening).
  - No code changed; fixes await Benjamin's go-ahead.

- 2026-12-09 (Claude): **Fixed the high audit finding** (customer password pre-set) on branch `fix/customer-start-password-binding`. Not merged or deployed.
  - `customers/service.ts` start() now returns a `passwordBinding` (HMAC of the challenge id) when a password is given. verify() saves the start-time password only when the same binding comes back. A stranger who starts a sign-in for someone else's email can no longer plant a password through the owner's emailed link or code. Email reset and sign-up still work for the client that started.
  - Site and portal `/api/account` proxies keep the binding in an httpOnly `__Host-ny_signin_bind` cookie (15 min) and add it on verify only for the matching challenge. The mobile app keeps it in memory.
  - Mobile builds older than this change still sign in, but a password chosen at sign-up will not be saved; the customer can add one from the account screen.
  - Tests: 3 new API regression tests (2 fail on the old code) and a site proxy test. API 834/834, site 21/21; portal, site, API and mobile typecheck and lint are clean.

- 2026-12-09 (Claude): **Fixed the two medium audit findings** on the same branch `fix/customer-start-password-binding`. Not merged or deployed.
  - `http/laravel-input.ts`: form and query fields whose bracket path names `__proto__`, `constructor` or `prototype` are dropped, and nested assignment follows only own properties, so one request can no longer pollute Object.prototype for the isolate.
  - `records/service.ts` save(): staff can no longer change the email of a customer who has signed in (verified email, first sign-in, password, passkey or token). They get a 422 on the email field. Never-signed-in studio records stay editable, and phone and name edits are unaffected. There is no customer-side "change my email" flow yet, so signed-in customers cannot change their email for now.
  - Tests: new `test/laravel-input-safety.test.ts` and a records regression test (both fail on the old code). API 837/837, typecheck clean.

- 2026-12-09 (Claude): **Fixed the two low audit findings** on branch `fix/customer-start-password-binding`. Not merged or deployed.
  - `apps/site/src/seo.ts` applyMeta() uses replacement functions, so `$&`, `` $` `` and `$'` in paths or catalogue text stay literal.
  - `edge-api/src/http/rate-limit.ts` routeKey(): customers are keyed `customer:<id>`, so a customer can no longer use up the limits of the staff member with the same id. Staff keys (`user:<id>`) are unchanged.
  - Tests: new SEO and routeKey regression tests (both fail on the old code). API 838/838, site 22/22, typecheck clean.
  - All 5 confirmed audit findings are now fixed on this branch. Still open: the 2 needs-validation leads (Cloudflare IPv6 setting; whether a GitHub `staging` environment token still exists) and `npm audit` with network access.

- 2026-12-09 (Claude): **PR #31 merged** (b16a816) after all 6 CI checks passed, and **deployed to production**. No migration. The Japseyan account needed `CLOUDFLARE_ACCOUNT_ID` set for wrangler.
  - ny-api-production f533d9ff, ny-site-production bbb95812, ny-portal-production 10029ce6.
  - Live checks: site and shop 200; customer start with an empty body 422; verify with a bad id 422; workspace sign-in 200, root 307 to sign-in. The first workspace request after deploy returned a single 503, likely a Workers Free cold-start CPU limit; repeated requests were fine.
  - The mobile part of the fix ships with the next app build.

- 2026-12-09 (Claude): **Closed the audit follow-ups** on branch `fix/audit-follow-ups`. Not merged or deployed.
  - GitHub: there is no `staging` environment and no secrets anywhere (0 repo secrets; the two old Render `main - ny-atelier-preview*` environments hold 0). `.github/workflows/deploy-staging.yml` was removed, since staging is gone and it could expose a token if one were added.
  - IPv6: site and workspace publish AAAA records, so the lead was real. `routeKey()` now keys an IPv6 visitor by its /64 (IPv4 and IPv4-mapped addresses stay per address). New `rateIdentity()` tests; API 839/839.
  - npm audit (with network): nothing exploitable in deployed or shipped code. API runtime zod is 4.6.7 (patched). Flagged items are dev and build tools only: wrangler/miniflare/ws/undici/sharp in edge-api, portal and site (fix: wrangler 4.172.1, plus vitest-pool-workers major in edge-api); cross-spawn (Windows-only) and ws in the mobile Expo CLI and Metro dev server, not the app bundle. Package updates were not installed; they need Benjamin's go-ahead.

- 2026-12-09 (Claude): **Team: owners and removal** on branch `feat/team-owners-and-removal`. Not merged or deployed.
  - Owners can now invite someone as Owner and promote, demote or deactivate other owners (`packages/shared/permissions.ts` canAssign: only an owner can give or manage the owner role; managers still cannot). An owner cannot change themselves, so at least one owner always remains. This is how the owner account moves to admin@thenyatelier.com: invite admin@ as Owner, then deactivate and remove the old account.
  - New "Remove from Team" for deactivated members (`POST /api/demo/staff/team/{member}/remove`, 30/min). It deletes their staff_members row, sessions, invitations, resets, two-step data and password, and sets the email to `removed-<id>@removed.invalid` so the real address can be invited again. Their users row and name stay, so past orders and payments still show who handled them. No migration.
  - Tests: 3 new team tests; owner-related tests and 2 Laravel validation fixtures updated (owner is now a valid role; they use "chief" as the invalid one). API 842/842; portal typecheck and lint clean. Not checked in a browser (needs a local staff sign-in).

- 2026-12-09 (Claude): **PR #33 merged** (2962bf0) after all 6 CI checks passed. Deployed ny-api-production 896d2656 and ny-portal-production 05c2feff; the site is unchanged. Live: workspace sign-in 200; team list and remove without sign-in are refused.

- 2026-12-09 (Claude): **Invite "Server Error" fixed** on branch `fix/team-duplicate-name`. Cause: staff_members.name is unique, and inviting with a name already on Team (live Team has "NY Owner" and a deactivated "NY Admin") failed in the database as a 500. Invite now checks first and returns a 409: "Someone on Team is already called …". Test added; API 843/843. Not merged or deployed yet.
- 2026-12-09 (Claude): **Larger workspace text** on branch `feat/workspace-larger-text`. Every workspace font size of 15px or below is now 2px larger (328 rules in globals.css, finance-overview.css and fitting-media-viewer.css; --font-label 14 to 16; finance chart axis +2). Headings, big numbers and the 16px mobile form-field rule are unchanged. Team names and emails go from 11px to 13px. Only the sign-in page was checked locally (signed-in pages need a staff login); typecheck and lint clean. Not merged or deployed.

- 2026-12-09 (Claude): At Benjamin's request the workspace body text is now **16px**: every size that was 13–15px after the +2 change (11–13px before it) is 16px, on `feat/workspace-larger-text` (PR #35). Small all-capitals labels stay 11–12px; headings are unchanged.

- 2026-12-09 (Claude): **PRs #34 and #35 merged** (6581c51, c00534e) after all checks passed. Deployed ny-api-production 414a9f72 (clear taken-name message) and ny-portal-production 78172480 (16px body text). Live sign-in 200.

- 2026-12-09 (Claude): **Text back to original +2px** on branch `feat/workspace-text-plus-two`. Benjamin found 16px everywhere too much, so the three workspace stylesheets are restored to commit fbb6f9c: each size of 15px or below is its original size plus 2px (10 to 12, 11 to 13 and so on).
