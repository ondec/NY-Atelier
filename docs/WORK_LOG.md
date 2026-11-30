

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
