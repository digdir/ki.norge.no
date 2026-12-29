# Snapshot and fallback mode

ki.norge.no can be served from a recent copy of the whole site when Umbraco or Azure is down for a long time. The copy
is a snapshot in R2, and fallback mode is a switch in KV that is turned on and off by hand.

The setup follows `snapshot-infoportal` in info.altinn.no, adapted to ki.norge.no.

Status: set up for tt02 only, with snapshots taken by hand. Prod gets its own resources and a nightly run once tt02 is
tested.

## How it works

```
                                                ┌─ fallback off → ki-norge-frontend (as before)
browser → cache-kinorgeportal → edge cache ─ miss ┤
                                                └─ fallback on  → snapshot-kinorgeportal (serves from R2)
```

- **The snapshot.** `snapshot-kinorgeportal` runs a Cloudflare Workflow that reads `/sitemap.xml` from the frontend
  through a service binding, past the edge cache. It stores every page, the CSS, JavaScript, fonts and images they use
  (each image in the sizes the pages ask for), the 404 page, redirects and a few files without a CMS node
  (`EXTRA_PATHS` in `src/extra-paths.ts`). Internal links that are not in the sitemap are followed too. Query strings
  are dropped, except those that change a page: each page of the "Alle eksempler" list (`/eksempler?side=2`) is stored
  on its own (`STORED_QUERY_PARAMS` in `src/keys.ts`).
- **Security headers.** The frontend sets the CSP and the other security headers in middleware, and R2 keeps only the
  content type. The snapshot stores the headers in `headers.json` and the fallback sets them again, so pages keep
  their CSP with the hashes for the inline scripts.
- **Validation.** A snapshot becomes current (`snapshot:current` in KV) only if it passes validation:
  - at least `MIN_SUCCESS_RATIO` (98 %) of the listed pages were stored;
  - all of Astro's CSS and JavaScript is there;
  - the front page is there;
  - the sitemap is not smaller than 80 % of the current snapshot's.

  Three promoted snapshots are kept.
- **What protects the snapshot from an outage.** When the CMS fails, the frontend answers listing pages with an
  empty page marked `no-store`, detail pages with the 503 page, and `sitemap.xml` with 502. The snapshot treats
  `no-store` and every status other than 200 as a failure, so a run during an outage stops, and the previous snapshot
  stays current.
- **The switch.** When the KV key `fallback:mode` is `on`, `cache-kinorgeportal` sends requests the edge cache cannot
  answer to `snapshot-kinorgeportal` through the `SNAPSHOT` binding (`src/fallback-switch.ts`). Pages that are in the
  edge cache are served from there as before.
- **Always to the frontend:** `/api/` (search, the KI-tiltak form), `/health`, posts and preview. `/health` therefore
  shows the real state of the CMS also in fallback mode.
- **Build files.** If the snapshot lacks a file with a file extension outside `/media/`, such as an `_astro` file from a
  deploy newer than the snapshot, it is fetched from the frontend, whose static files survive a CMS outage.
- **Caching.** Responses from the snapshot are cached at the edge for an hour (`s-maxage=3600`). The browser
  revalidates pages on every visit, as on the live site. Every response from the snapshot has the header
  `x-kinorge-snapshot: <snapshot id>`, also when it comes from the edge cache.
- Turning fallback on or off takes up to about a minute to reach all visitors (KV is read at most every 15 seconds per
  isolate, and cached for 30 seconds).

What does not work in fallback mode:

- Search when Elastic Cloud is down too. Search runs against Elastic and falls back to Umbraco, which is then down.
  Search through Elastic works as usual.
- Preview and the backoffice.
- Media that no page, CSS or JavaScript file links to.
- Content published after the snapshot was taken.

## Environments and resources

| | tt02 | prod |
| --- | --- | --- |
| Worker | `snapshot-kinorgeportal-tt02` | not set up |
| R2 bucket (EU) | `kinorgeportal-snapshots-tt02` | |
| KV namespace | `kinorgeportal-fallback-tt02` | |
| Workflow | `snapshot-kinorgeportal-tt02` | |
| Snapshot | by hand | nightly, `0 2 * * *` (planned) |

Bindings, which `wrangler.jsonc` in both workers defines per environment:

| Worker | Binding | What |
| --- | --- | --- |
| `cache-kinorgeportal` | `SNAPSHOT` | Service binding to `snapshot-kinorgeportal-{env}` |
| `cache-kinorgeportal` | `FALLBACK_KV` | KV namespace `kinorgeportal-fallback-{env}`, for `fallback:mode` |
| `snapshot-kinorgeportal` | `FRONTEND` | Service binding to `ki-norge-frontend-{env}` |
| `snapshot-kinorgeportal` | `SNAPSHOTS`, `FALLBACK_KV` | The snapshot bucket and the same KV namespace |

Without `SNAPSHOT` and `FALLBACK_KV`, `cache-kinorgeportal` never turns on fallback mode and behaves as before. That is
the case in prod today.

### Setting up an environment

Needs a Cloudflare user with Workers, R2 and KV edit rights in the Digitaliseringsdirektoratet account.

```bash
cd apps/snapshot-kinorgeportal
ENV=tt02
pnpm exec wrangler r2 bucket create kinorgeportal-snapshots-$ENV --jurisdiction eu
pnpm exec wrangler kv namespace create kinorgeportal-fallback-$ENV
```

Put the KV namespace id in `env.$ENV.kv_namespaces` in both `apps/snapshot-kinorgeportal/wrangler.jsonc` and
`apps/cache-kinorgeportal/wrangler.jsonc`. For prod, copy the tt02 environment in both files, and add
`"triggers": { "crons": ["0 2 * * *"] }` to the snapshot worker. Then deploy (see below) and take the first snapshot.

## Taking a snapshot

```bash
cd apps/snapshot-kinorgeportal
ENV=tt02
pnpm exec wrangler workflows trigger snapshot-kinorgeportal-$ENV '{"trigger":"manual"}'
pnpm exec wrangler workflows instances list snapshot-kinorgeportal-$ENV
pnpm exec wrangler workflows instances describe snapshot-kinorgeportal-$ENV latest
```

A full run of tt02 takes a few minutes. The output of the last step says how many pages and files were stored,
whether it was promoted, and which old snapshots were deleted. `manifest.json` in the snapshot's folder in R2 lists
what failed.

Test runs take only some pages. They get an id starting with `test-`, are never promoted and never delete anything.
Remove them by hand in the dashboard.

```bash
pnpm exec wrangler workflows trigger snapshot-kinorgeportal-$ENV '{"trigger":"manual","limit":10}'
pnpm exec wrangler workflows trigger snapshot-kinorgeportal-$ENV '{"trigger":"manual","paths":["/","/artikler"]}'
```

If content was removed on purpose and the sitemap shrank by more than 20 %, a run stops with "the sitemap has N pages,
against M in the current snapshot". Run it again with `"allowSmallerSitemap":true`.

## Turning fallback on and off (runbook)

```bash
cd apps/snapshot-kinorgeportal
ENV=tt02
HOST=ki.test.norge.no                 # prod: ki.norge.no
KV_ID=<id of kinorgeportal-fallback-$ENV, in wrangler.jsonc>

# Which snapshot would be served, and when it was taken
pnpm exec wrangler kv key get snapshot:current --namespace-id $KV_ID --remote

# On
pnpm exec wrangler kv key put fallback:mode on --namespace-id $KV_ID --remote

# Off, then purge the edge cache (below)
pnpm exec wrangler kv key put fallback:mode off --namespace-id $KV_ID --remote
```

Check that fallback is on. Add a query string that has not been used before, so the edge cache misses:

```bash
curl -s -o /dev/null -D - "https://$HOST/artikler?t=$RANDOM" | grep -i x-kinorge-snapshot
```

Use GET as above, not `curl -I`: HEAD requests skip the edge cache and go to the frontend.

**After turning off, purge the edge cache.** Wait a minute after setting `off`, so no new snapshot responses are
cached, then purge as the frontend deploy does:

```bash
(cd apps/frontend && node scripts/purge-cache.mjs $ENV)
```

It reads `CLOUDFLARE_ZONE_ID` and `CLOUDFLARE_PURGE_TOKEN` from the environment or `apps/frontend/.env`, as in a
frontend deploy. The script uses `purge_everything` on the norge.no zone, which only hits our own hostnames (see
[cloudflare-cache-purge.md](cloudflare-cache-purge.md#purge-on-deploy-and-why-it-uses-purge_everything)). Without a
purge, snapshot copies stay in the edge cache for up to an hour. Afterwards the same `curl` should show no
`x-kinorge-snapshot`.

Testing fallback means turning it on for everyone in that environment, so tell the team first. In prod, do it only in a
planned window.

## Deploy

Deploy `snapshot-kinorgeportal` first, then `cache-kinorgeportal`, which binds to it:

```bash
pnpm run snapshot-kinorgeportal:deploy:tt02
pnpm run cache-kinorgeportal:deploy:tt02
```

## Developing

```bash
cd apps/snapshot-kinorgeportal
pnpm exec vitest run    # R2, KV and Workflows are simulated by Miniflare
pnpm run typecheck
pnpm run cf-typegen     # after changing bindings in wrangler.jsonc
```

The storage format shared by the workflow and the fallback is described in `src/keys.ts`.

To run the whole chain locally, build the frontend, start the mock CMS (`node apps/frontend/tools/mock-cms/server.mjs`),
and run the three Workers in one `wrangler dev` session with one config per Worker (`-c cache -c snapshot -c frontend`).
This was tried on 15 December, when the frontend's build gave a Wrangler config (`apps/frontend/dist/server/wrangler.json`,
with `UMBRACO_URL` set to the mock and without the `global_fetch_strictly_public` flag, which blocks localhost). Since
the frontend moved to `cf` on 17 December, its build is `apps/frontend/.cloudflare/output/v1/`, which Wrangler cannot
read, and the frontend part of the chain has not been tried again. A snapshot is started with
`POST /cdn-cgi/local/explorer/api/local/scheduled?worker=snapshot-kinorgeportal`, and `fallback:mode` is set with
`wrangler kv key put --local`.

## Limitations

- No alert when `snapshot:current` gets old, for example after several failed nightly runs.
- Fallback is switched by hand. Nothing turns it on when `/health` is `Unhealthy`.
- Old URLs that only exist as redirects in Umbraco are not in the snapshot.
- Pages of the "Alle eksempler" list are found by following its links, at most three rounds away, so with more than
  about twelve pages the middle ones are missing. A missing page number gets the first page.
