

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
