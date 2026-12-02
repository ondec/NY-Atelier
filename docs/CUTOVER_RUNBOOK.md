# NY Atelier: switching from Render to Cloudflare

The goal: Cloudflare becomes the only running system, on two addresses, and Render is retired. The Laravel/Render code stays in Git for now and is cleaned up later.

**Deadline: Render deletes the free live database on 23 December 2026.** Switch before then, or upgrade it on Render.

## Addresses after the switch

| Address | Served by | Today |
|---|---|---|
| `site.thenyatelier.com` | `ny-site-production` (website, shop at `/shop`, and `/api/customer/*` for the mobile app and sign-in link) | Render |
| `workspace.thenyatelier.com` | `ny-portal-production` (staff workspace) | Render |
| `thenyatelier.com`, `www.` | Unchanged (the existing WordPress site) | Unchanged |
| `office.thenyatelier.com` | Removed at the switch (old staff address) | Render |

The API Worker `ny-api-production` has **no public address**. The site and workspace reach it through service bindings. The mobile app's API address (`EXPO_PUBLIC_API_BASE_URL`) is `https://site.thenyatelier.com`. Staging keeps `staging-api.thenyatelier.com` for test tools only.

## Already done (2 December 2026)

- Japseyan account: production D1 `ny_atelier-production` (Western Europe), R2 `ny-atelier-media-production` (Western Europe), queues `ny-notify-production` and `ny-notify-dead-production`.
- Production config in the three `wrangler.jsonc` files: addresses, the real D1 id, and the non-secret settings copied from Render (`render.yaml`, `apps/api/config`).
- Staging is deployed. Rehearsal 1, rehearsal 2 (`--production`) and the rollback rehearsal passed (see the work log).
- Media check: Render has no R2 settings, so uploaded files sat on its free-plan disk, which is wiped on every restart. The only file (one fitting photo, 20 November) is almost certainly gone. Its record moves across without the file; staff can upload it again. Nothing to copy at the switch.

## Before the switch (any day, nothing visible changes)

1. **Workers Paid ($5/month)** on the Japseyan account. Benjamin or the account owner buys it; an assistant never does.
2. **Production secrets.** Benjamin enters them, in `codebase/apps/edge-api`, with `CLOUDFLARE_ACCOUNT_ID=769879622a9952ecd9b23d77c2997e52` set. Each command asks for the value; type or paste it there, never in chat.
   - `APP_KEY`: exactly `base64:` followed by the value of `NY_RENDER_KEY` on Render (Render → `ny-atelier-preview` → Environment). This keeps appointment reply links and passkeys working.
   - `MICROSOFT_GRAPH_TENANT_ID`, `MICROSOFT_GRAPH_CLIENT_ID`, `MICROSOFT_GRAPH_CLIENT_SECRET`: the same values as on Render.
   - Optional `NOTIFICATION_ALERT_EMAIL`.
   - Do **not** set `PASSKEYS_USER_HANDLE_SECRET` (Render does not; passkeys fall back to `APP_KEY`).
3. **Production database tables:** `npx wrangler d1 migrations apply DB --env production --remote`.
4. **Deploy the API only:** `npx wrangler deploy --env production`. It has no address, so nothing is reachable yet.
5. **Mobile app:** set `EXPO_PUBLIC_API_BASE_URL=https://site.thenyatelier.com` for the release build.
6. Pick a quiet time for the switch and tell staff (about one hour without the workspace).

## Switch-over day

1. **Pause Render:** suspend the `ny-atelier-preview` web service in the Render dashboard, so nothing writes to the database.
2. **Copy live data:** allow the Mac's IP on `ny-atelier-preview-db` (Networking → PostgreSQL Inbound IP Rules), `pg_dump` read-only, then remove the rule. Same steps as rehearsal 1 (work log, 2 December).
3. **Export:** restore into a throwaway TLS Postgres whose database is **UTF-8** (`createdb -E UTF8 -T template0 --locale=C …`; a plain-ASCII database cannot hold the catalogue and the rollback fails) (strip Render's `SET (pg_attver=…)` lines from the schema), then `export --read-postgres --production` into a new private folder under `apps/edge-api/.wrangler/`.
4. **Import** into `ny_atelier-production`, which must be empty (only migrations applied). Stop on the first error.
5. **Verify:** database checks plus the API comparison. The comparison needs the API reachable: switch on `workers_dev` for `ny-api-production` for this step only, then switch it off. Every check must pass. If not, stop: resume Render and try another day.
6. **Media:** nothing to copy (see the media check above).
7. **DNS:** in Cloudflare DNS for thenyatelier.com, delete the `site`, `workspace` and `office` records that point to Render. Then deploy `ny-site-production` and `ny-portal-production` (`wrangler deploy --env production`; for the portal, `npm run cf:build` then `npx opennextjs-cloudflare deploy --env production`). Their custom domains create the new records.
8. **Smoke test:** the website, shop, staff sign-in for each role, an order, the catalogue, an appointment booking, and a customer email sign-in (email is live from now on).
9. Keep Render suspended, not deleted, as the fallback.

## If something goes wrong after the switch

1. Delete the `site` and `workspace` custom domains from the two Cloudflare Workers.
2. Recreate the `site` and `workspace` DNS records pointing at Render (`ny-atelier-preview.onrender.com`) and resume the Render service.
3. Copy back any changes made on Cloudflare with `export-back` (README, "Staging rollback rehearsal").

This only works until 23 December, when Render deletes the database.

## After the switch

- Remove the Render web service and blueprint.
- Later: remove `apps/api` (Laravel), `render.yaml`, `deploy/render` and the Render-only code paths, as a separate clean-up.
