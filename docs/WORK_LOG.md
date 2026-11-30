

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
