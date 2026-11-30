# Local Operations (M11)

Run `node scripts/operations/run.mjs --help` from the repository root. The script uses the locked edge-api esbuild and Wrangler toolchain (Wrangler's `getPlatformProxy`) and only the local Wrangler D1/R2 state under `apps/edge-api/.wrangler/state/v3`. There is no remote flag or deployed Operations endpoint. Stop other local Wrangler processes before running it; apply local migrations with `npm run db:migrate:local` in `apps/edge-api` first.

| Laravel command | Worker implementation | Why |
|---|---|---|
| `staff:bootstrap-preview` | Local script → `operations/staff.ts` | Explicit preview setup; existing accounts and sessions stay untouched. |
| `staff:invite` | Local script → `operations/staff.ts` | Initial owner provisioning cannot require an existing staff login. Normal team invitations remain M3. |
| `customers:generate-test` | Local script → `operations/customers.ts` | Test data must never be generated on staging/production. |
| `staff:restore-preview-customers` | Local script → `operations/customers.ts` | Explicit private snapshot input, empty database, durable once-only marker; this prepares the command, not an M13 data move. |
| `catalogue:import-wordpress` | Local script → `operations/wordpress.ts` | Reviewed CSV + published snapshot files, preview first, explicit revision on apply; no live WordPress request. |
| `catalogue:export-wordpress-transfer` | Local script → `operations/wordpress.ts` | Private exclusive output file. M8’s authenticated transfer route handles the receiving side. |
| Laravel sample `inspire` | Omitted | Framework example, no application operation. |

Preview setup/restore require `NY_HOSTED_PREVIEW`. Bootstrap reads the configured `NY_PREVIEW_OWNER_EMAIL`, `NY_PREVIEW_MANAGER_EMAIL`, `NY_PREVIEW_RECEPTIONIST_EMAIL` and a private password file or `NY_PREVIEW_STAFF_PASSWORD`. `staff:invite` accepts a password only through `--password-file`; otherwise `--setup-file` is required. A setup link is written to a new mode-0600 file, never stdout. Prefer private outputs under the ignored `apps/edge-api/.wrangler/` directory. Do not put credential files or customer snapshots in Git.

Imports reuse M8’s normalized catalogue storage and revision guard. A full pre-import snapshot is stored in local R2 with a backup row, compatible with M8’s undo while no later save has occurred. Re-import preserves reviewed stock/SKUs, and transfer exports omit stock counts. `--report` and export paths must be new; files are never overwritten. Import without `--report` prints only completion, so no personal data or setup secrets reach logs.

The plan’s nightly backup is a cron task in `operations/backup.ts`. It stays disabled unless `D1_BACKUPS_ENABLED` is explicitly enabled and `D1_BACKUP_ACCOUNT_ID`, `D1_BACKUP_DATABASE_ID`, `D1_BACKUP_API_TOKEN` are supplied as private runtime settings. It polls the official D1 export API, streams gzip via bounded multipart uploads to private R2 `backups/d1/YYYY-MM-DD.sql.gz`, and retains 90 days. Export can temporarily block D1 queries: https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/export/ . No API credentials or signed download links are logged. Failure references use the existing operator-alert flow. Configuration, restore rehearsal and enabling this in a deployed environment require Benjamin in M12/M13.

No live account/customer/catalogue setup, export or restore has been performed by this build. Hosting, domains and moving live data are out of scope.
