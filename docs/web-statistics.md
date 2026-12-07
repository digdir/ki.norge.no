# Web statistics (statistikk-kinorge.altinn.no)

How many page views and visits ki.norge.no has, per page and section, and where the visitors come from. A Worker, `stats-kinorgeportal`, copies each finished day of traffic from Cloudflare's analytics into a D1 database, where it stays beyond Cloudflare's 32 days, and serves a statistics page in Norwegian behind Cloudflare Access, at https://statistikk-kinorge.altinn.no.

The page lives in the altinn.no zone, not under ki.norge.no. norge.no is a partial zone, where every new hostname is a DNS order to drift@digdir.no. altinn.no is a full zone in the same Cloudflare account, so the deploy creates the record and the certificate, as for statistikk.altinn.no. A single level under altinn.no keeps it under the zone's `*.altinn.no` certificate. The traffic is still read from the norge.no zone.

Ported from `stats-infoportal` in [Altinn/info.altinn.no](https://github.com/Altinn/info.altinn.no) (#996 and #1007 there), with the same look, features and definitions. What differs:

- **Målform instead of language versions.** ki.norge.no has one address per page and no English, so pages are not linked across languages. Instead each page's "Siden er på nynorsk" flag is read from the CMS, and the page can be filtered on bokmål or nynorsk. See [Målform](#målform).
- **No redirect lookups.** The CMS has no redirect endpoint. A page that moves stands under both addresses, each for the time it had it.
- **Traffic sources** are grouped for the audience of ki.norge.no: search engines, AI assistants (with Microsoft 365 Copilot), public sector (regjeringen.no, digdir.no, nav.no, every `*.kommune.no` and others), social media (LinkedIn, Facebook, X and others), direct and others. The lists are in `apps/stats-kinorgeportal/src/referrers.ts`.
- **The ki.norge.no theme and fonts.** The build copies `design-tokens-build/theme.css` and the frontend's fonts, so the Content Security Policy allows `'self'` only. The page is light only, like the site.

Link use from the menu and footer (`?fra=`) is a separate count, in the cache worker. See [link-statistics.md](link-statistics.md).

## What it stores

| Table | One row per | Columns |
| --- | --- | --- |
| `page_views` | day and page path | `views`, `visits`, `human_views`, `human_visits` |
| `referrer_views` | day and referring site | `views`, `human_views` |
| `collected_days` | day | `collected_at`, `sample_interval` |
| `page_languages` | address the CMS has had a page at | `language` (`nb` or `nn`), `content_type` |
| `daily_totals` (a view) | day | sums of `page_views` |

- **Days** are UTC calendar days.
- **A page view** is a successful (200) HTML response to a GET request from a client, as Cloudflare counts them. API calls, media, `llms.txt` and the Markdown versions are not HTML and not counted.
- **A visit** is a page view whose referrer is another site, or none. Cloudflare's own definition.
- **`human_` columns** leave out what Cloudflare classes as bots, and user agents that say they are bots. The zone has no bot score (Enterprise Bot Management), so bots that pass for browsers still count. See `HUMAN_FILTER` in `src/analytics.ts`.
- **`path`** always ends in `/`, unless it names a file. `/artikler/x` and `/artikler/x/` count as one page.
- **`sample_interval`** says how thinly Cloudflare had sampled the day when it was collected. Days collected more than about three weeks late, as the first runs do, have good totals but rough per-page numbers.

No cookies, nothing new is collected on the site. The numbers are aggregates of what Cloudflare already logs for the zone.

## How it runs

- **Collecting.** At 30 minutes past each hour it collects the days Cloudflare still has that are not in D1, oldest first, 5 a run. A day is collected two hours after it ends, in one transaction, so a day is complete or absent. The first runs after the deploy fill in 32 days. A failing day is retried the next hour.
- **Traffic** is read from the **norge.no** zone, filtered on the host `ki.norge.no`.
- **Målform.** After collecting, the same run reads every page from the CMS's Delivery API (`CMS_API_URL`, the same host the frontend reads in prod), one request for the whole site. A CMS that is down does not stop the collecting; the run reports the failure and tries again the next hour.
- **Never deleting.** The Worker only inserts.
- **Backups.** D1 Time Travel restores the database to any minute in the last 30 days. `pnpm exec wrangler d1 export stats-kinorgeportal --remote --output stats.sql` writes a copy. Deleting the database loses everything older than 32 days for good, so only those who manage the Workers should be able to edit D1.

## The page

- **Sider** (`/`): totals compared with the period before, page views and visits per day, the sections and pages one level at a time (`/artikler/`, `/eksempler/`, `/veiledning/` and so on, with the list page as the section's own page), and the most viewed pages with a search. A Målform filter narrows all of it to bokmål or nynorsk.
- **Trafikkilder** (`/trafikkilder`): the share of page views from outside per category, its development per day or week, and the sites in each category.
- **Om tallene** (`/om-tallene`): what the numbers mean.

Every chart has a table, every list a CSV download that Excel with Norwegian settings opens in columns, and the filters are kept in the address.

## Målform

- **Source.** A page is nynorsk when its "Siden er på nynorsk" flag is set in the CMS. Everything else counts as bokmål, including addresses the CMS does not serve, such as `/ki-tiltak/`, as `<html lang>` on the site does.
- **Addresses.** The CMS's own routes follow its content tree, not the site, so the Worker builds each address from `shared/content-routes.json` and the pages' `slug` fields, as the frontend does. A new content type with an address needs its pattern there anyway, and then the statistics follow.
- **Current flag, whole history.** `page_languages` holds the flag as it is now. A page marked as nynorsk today counts as nynorsk for earlier days too. An address the CMS stops listing keeps its last målform.
- **The share of page views on nynorsk** is what readers use, not the 25 percent requirement in mållova, which is about content. The CMS's Målform dashboard measures that.
- **Trafikkilder** has no målform filter. Referrers are stored per site, not per page.

## Who gets in

Cloudflare Access asks for a Digdir login (Entra ID) and lets in the addresses its policy lists. The Worker checks the Access token too (`src/access.ts`):

- `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` empty: 503 to everyone.
- No token: 401. A forged, expired or foreign token: 403.
- `LOCAL_DEV=true` skips the check, and only on `localhost`.

Access is given and taken away in the Access policy. Nothing in the Worker changes.

## Setting it up

Done once, by someone with access to the Digdir Cloudflare account, from `apps/stats-kinorgeportal` after `pnpm install` at the root and `pnpm exec wrangler login`.

1. **Create the database** in Western Europe, and put the `database_id` it prints into `wrangler.jsonc` in place of the zeros:
   ```sh
   pnpm exec wrangler d1 create stats-kinorgeportal --location weur
   pnpm exec wrangler d1 migrations apply stats-kinorgeportal --remote
   ```
2. **Set the zone.** The norge.no zone → Overview → Zone ID (not a secret). Put it in `wrangler.jsonc` as `ANALYTICS_ZONE_ID`.
3. **Create an API token.** Manage Account → Account API Tokens → Create Custom Token, named `stats-kinorgeportal`:
   - Permissions: **Zone → Analytics → Read**, nothing else.
   - Zone Resources: **Include → Specific zone → norge.no**.
   - An account token survives the person who made it leaving. If it gets an expiry date, put a renewal in the calendar: until it is renewed nothing is collected, and days older than 32 days are lost.
4. **Deploy, and give the Worker the token:**
   ```sh
   pnpm run stats-kinorgeportal:deploy        # from the repo root
   pnpm exec wrangler secret put CLOUDFLARE_ANALYTICS_TOKEN
   ```
   An hour or two later, Workers & Pages → `stats-kinorgeportal` → Logs should show `Collected 2026-12-03: … pages, … referrers`, and `SELECT COUNT(*) FROM collected_days` should count towards 31.
5. **The address** comes with the deploy. The custom domain `statistikk-kinorge.altinn.no` in `wrangler.jsonc` creates the DNS record and the certificate in the altinn.no zone. Until the Access application exists, the page answers 503.
6. **Add the Access application.** Zero Trust → Access controls → Applications → Create new application → Self-hosted:
   - Name `Statistikk ki.norge.no`, public hostname `statistikk-kinorge.altinn.no` (subdomain `statistikk-kinorge`, domain `altinn.no`), path empty.
   - Policy `Utvalgte personer`, action Allow, Include → Emails with the people who should get in.
   - Login method Microsoft Entra ID only, with instant authentication. Session 24 hours.
   - Copy the **Application Audience (AUD) Tag** (the application → Additional settings) into `wrangler.jsonc` as `ACCESS_AUD`. `ACCESS_TEAM_DOMAIN` is the account's team domain (Zero Trust → Settings), already set, and the same as for statistikk.altinn.no. Neither is a secret. Deploy again.
7. **Check it** in a private window: https://statistikk-kinorge.altinn.no goes to Microsoft's login and then to the page. A 403 after login means the Worker refused the token, and its log says why, such as `Refused an Access token: ERR_JWT_CLAIM_VALIDATION_FAILED (aud)`.

## Updating it

Apply new migrations before deploying the Worker that needs them:

```sh
cd apps/stats-kinorgeportal
pnpm exec wrangler d1 migrations apply stats-kinorgeportal --remote
cd ../.. && pnpm run stats-kinorgeportal:deploy
```

The build step (`scripts/copy-designsystemet.mjs`) needs `pnpm install` first. Without `node_modules` the deploy fails rather than ship the page without its styles.

## Development

```sh
cd apps/stats-kinorgeportal
pnpm exec vitest run                   # against a local D1, with the GraphQL API mocked
pnpm run cf-typegen                    # after changing wrangler.jsonc
pnpm exec wrangler d1 migrations apply stats-kinorgeportal --local
pnpm exec wrangler dev --test-scheduled --var LOCAL_DEV:true --var ANALYTICS_ZONE_ID:<zone> --var CLOUDFLARE_ANALYTICS_TOKEN:<token>
curl "http://localhost:8787/__scheduled?cron=30+*+*+*+*"   # five days a call
```

Open http://localhost:8787. Edits to `public/` show on reload.

The CMS host in `CMS_API_URL` needs the Altinn VPN from outside Cloudflare. Without it, add `--var CMS_API_URL:https://cms-kinorgeportal-prod.digitaliseringsdirektoratet.workers.dev` to read the målform through the proxy.

## Reading the numbers directly

```sh
pnpm exec wrangler d1 execute stats-kinorgeportal --remote --command \
  "SELECT path, SUM(human_views) AS views FROM page_views WHERE date >= '2026-12-01' GROUP BY path ORDER BY views DESC LIMIT 50"
```
