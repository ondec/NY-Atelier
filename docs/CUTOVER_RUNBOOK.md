# NY Atelier: switching from Render to Cloudflare

**Done on 7 December 2026.** Cloudflare is the only running system. Render's web service, database and Blueprint are deleted, and staging is deleted. The Laravel/Render code stays in Git for now and is cleaned up later.

## Live addresses

| Address | Served by |
|---|---|
| `site.thenyatelier.com` | `ny-site-production` (website, shop at `/shop`, and `/api/customer/*` for the mobile app and sign-in link) |
| `workspace.thenyatelier.com` | `ny-portal-production` (staff workspace) |
| `thenyatelier.com`, `www.` | Unchanged (the existing WordPress site) |
| `office.`, `studio.thenyatelier.com` | Removed (old Render addresses) |

The API Worker `ny-api-production` has **no public address**. The site and workspace reach it through service bindings. The mobile app's API address (`EXPO_PUBLIC_API_BASE_URL`, profile `testflight`) is `https://site.thenyatelier.com`.

Cloudflare resources (Japseyan account, id `769879622a9952ecd9b23d77c2997e52`): D1 `ny_atelier-production`, R2 `ny-atelier-media-production`, queues `ny-notify-production` and `ny-notify-dead-production`, and the three `*-production` Workers. Nothing else.

## How the switch went (7 December 2026)

The team was not using the system yet, so there was no staging stage and no fallback period (Benjamin's decision).

1. Copied Render's live database read-only (the Mac's IP was allowed for the copy, then the rule was removed).
2. Restored it into a throwaway UTF-8 Postgres, exported with `--production`, and imported into the empty `ny_atelier-production`. The offline database checks passed. The API comparison was not run; the smoke tests below stood in for it.
3. Deleted the Render `site`, `workspace`, `office` and `studio` DNS records, then deployed `ny-site-production` and `ny-portal-production`, which created their custom domains.
4. Smoke tests passed: website, shop and `/api/shop/catalogue` (9 products, as on Render), staff sign-in on the workspace (Benjamin), and a password-reset email arrived (Microsoft Graph works).
5. Deleted staging (Workers, D1, R2, queues), then, with Benjamin's yes, Render: Blueprint disconnected, web service and database deleted. A private copy of Render's last database dump stays on Benjamin's Mac under the ignored `apps/edge-api/.wrangler/cutover-2026-12-07/`.

Notes: the one fitting photo record has no file (it was lost from Render's wiped disk; staff can upload it again). No size charts were published on Render. The WordPress catalogue (111 styles) was never on Render; import it later through NY Office.

## Plan and limits

Everything runs on the **Workers Free plan**. Staff sign-in uses bcrypt (about 200 ms of CPU against a 10 ms limit). It worked in testing at low volume, but Cloudflare doesn't guarantee that. Buy **Workers Paid ($5/month)** before the team relies on the system. Only the account owner can buy it, or the owner can give Benjamin a Billing or Super Administrator role. An assistant never buys it.

## Changing a production secret

In `codebase/apps/edge-api`, with `CLOUDFLARE_ACCOUNT_ID=769879622a9952ecd9b23d77c2997e52` set, run `npx wrangler secret put NAME --env production` and paste the value at its prompt (never at the command line or in chat). Never set `PASSKEYS_USER_HANDLE_SECRET`.

Don't change `APP_KEY`: it also seals each staff member's two-step sign-in key (and passkeys and pending emails use it). Changing it would make every two-step sign-in stop working until a manager turns it off for each person in Team.

## Deploying

From the Mac (Wrangler OAuth login; Benjamin's role can't create an API token):

- API: `apps/edge-api`, `npx wrangler deploy --env production`.
- Website: `apps/site`, `npm run build:sites && npm run assemble`, then `npx wrangler deploy --env production`.
- Workspace: `apps/portal`, `rm -rf .open-next && npm run cf:build`, then `npx opennextjs-cloudflare deploy --env production`.

New D1 migrations go in before the API deploy: `npx wrangler d1 migrations apply DB --env production --remote`.

## Passwords and two-step sign-in

- Passwords are stored with bcrypt (cost 12). New passwords (staff setup and reset, customer sign-up and change) are checked against Have I Been Pwned; only the first 5 characters of the password's SHA-1 are sent. If that service is down, the check is skipped.
- Any staff member can turn on two-step sign-in from the account menu (authenticator app code plus 10 single-use recovery codes). It's optional for now.
- Someone who loses their phone and codes: a manager turns it off in NY Office → Team. Owner accounts can't be changed there; an owner who loses both needs a developer to remove their row from `staff_two_factor` in D1.

## Still to do

- Workers Paid (see above).
- Mobile Orders tab calls `/api/demo/orders`, which the live site doesn't serve; switch it to `/api/customer/orders`.
- Security review items (`docs/SECURITY_SCALABILITY_REVIEW.md` in the parent project): D1 backups, alert email, headers, indexes.
- Merge `rebuild/main` into `main`, then remove `apps/api` (Laravel), `render.yaml`, `deploy/render` and the Render-only code paths as a separate clean-up. `main` no longer deploys anywhere.
