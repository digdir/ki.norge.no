# Decision log

Decisions and milestones, newest first. Each entry says what was decided, why, and where the details are. The log starts 2026-10-05. See [README](README.md) for what the folder is for.

## 2026-12-21

- **The frontend and the Cloudflare workers can be deployed from GitHub Actions.** The Deploy Cloudflare Worker workflow, after `deploy-worker.yml` in info.altinn.no, deploys a Worker picked from a list to tt02 or prod, after its tests, and logs who deployed what. prod is only deployed from `main`. tt02 can be deployed from any branch, since ki.norge.no has no test environment of its own for branches, and so that `snapshot-kinorgeportal` can be tried before it is merged. The scripts in `package.json` are kept as a fallback. See [deploy.md](../deploy.md#frontend-and-workers-from-github-actions).

## 2026-12-17

- **The frontend is built and deployed with Cloudflare's `cf` CLI.** `@astrojs/cloudflare` 15 dropped Wrangler config: the frontend's config moved from `wrangler.jsonc` to `cloudflare.config.ts`, the environment is chosen with `--mode` instead of `CLOUDFLARE_ENV`, and `cf deploy` and `cf workers versions create` replace `wrangler deploy` and `wrangler versions upload`. The Worker names, bindings and secrets are unchanged. The cache, CMS and statistics workers keep Wrangler. See [deploy.md](../deploy.md#frontend-ki-norge-frontend).

## 2026-12-16

- **KI Norge publishes its content as open datasets at `/data`.** Each dataset comes as Parquet, for data tools and AI services, and as JSON Lines, for developers. The datasets are added one per pull request, Veiledninger first. The licence and the contact address are not chosen yet, and must be before the page goes live. See [open-data.md](../open-data.md).

## 2026-12-15

- **ki.norge.no can be served from a snapshot when the CMS is down.** `snapshot-kinorgeportal` keeps a copy of the whole site in R2, and the cache worker serves it when `fallback:mode` is `on` in KV. Ported from `snapshot-infoportal` in info.altinn.no, on the same principle: a snapshot becomes current only after validation, and fallback is turned on and off by hand. Adapted for ki.norge.no: paths without a trailing slash, one 404 page, the security headers stored and replayed, `no-store` pages rejected, and two checks info.altinn.no does not need, since the frontend here answers with a smaller sitemap or empty listing pages when the CMS fails. The frontend now answers CMS errors with the 503 page instead of an empty 500, and `sitemap.xml` with 502 instead of only the static routes. tt02 first, with snapshots by hand; prod with a nightly run once tested. See [snapshot-fallback.md](../snapshot-fallback.md).

## 2026-12-04

- **Web statistics for ki.norge.no, behind Cloudflare Access.** `stats-kinorgeportal` keeps daily page views and referrers from the norge.no zone's analytics in D1, beyond Cloudflare's 32 days, and shows them at statistikk-kinorge.altinn.no to the people the Access policy lists. The page lives under altinn.no rather than ki.norge.no because norge.no is a partial zone, where a new hostname needs a DNS order and a hostname on a Worker is uncertain; altinn.no is a full zone in the same account, as for statistikk.altinn.no. Ported from `stats-infoportal` in info.altinn.no with the same look and definitions, without the language merging and redirect lookups ki.norge.no has no use for, and with traffic sources grouped for the public sector audience. It reads what Cloudflare already logs, and sets no cookies. See [web-statistics.md](../web-statistics.md).

## 2026-11-25

- **Developers can hand tasks to an agent in a sandbox.** `agents/fullstack-dev` defines an agentctl agent, ported from the one in info.altinn.no, with images published to GHCR by `fullstack-dev-agent-images.yml`. It cannot export a database or deploy, so a developer exports a copy of prod or tt02 and copies it in, and `forward.sh` opens the agent's frontend and Umbraco in their own browser. Its ports (4331 and 43451) differ from local development and from info.altinn.no's agent, so all three can run at once. Environment variables now win over `appsettings.Local.json` in Development, so the agent's connection string holds in a checkout that has the file. See [agentctl.md](../agentctl.md).

## 2026-11-20

- **The CMS runs Umbraco 18.** Umbraco 18.3.2, uSync 18.3.1 and Umbraco.StorageProviders.AzureBlob 18.0.0. Kjac.HeadlessPreview is kept, but as a vendored copy of 3.0.1, since the package declares Umbraco `[17, 18)` and its DLL fails with `TypeLoadException` on 18 (Umbraco 18 replaced Swashbuckle with Microsoft.AspNetCore.OpenApi). Only its composer is changed. Back to the NuGet package when Kjac supports 18. uSync's `RootFolder` is pinned to `uSync/v17/`, so prod's schema export, the content volume and the scripts keep their path.
- **CodeRabbit is turned off via `.coderabbit.yaml`.** The app is installed org-wide, and removing it requires an org owner.

## 2026-11-18

- **Media is served on the portal address.** Images and files from the CMS are fetched from `ki.norge.no/media/...` instead of a CMS host on workers.dev. The pages use relative `/media/` URLs, and the frontend route `src/pages/media/[...path].ts` fetches the file from `UMBRACO_URL`, the same way astro-infoportal does. `UMBRACO_PUBLIC_URL` is removed, and so is the `media` entry in `/health`, since there is no separate media host left to check. The watch reads `status`, so it is not affected. Turning off the workers.dev hostnames is a separate step. See [#962](https://github.com/digdir/ki.norge.no/issues/962).

## 2026-11-16

- **The backoffice in tt02 and prod is Entra ID only.** Password login is turned off when Entra ID is configured, the same way as info.altinn.no. Locally and in CI password login works as before. See [#961](https://github.com/digdir/ki.norge.no/issues/961).

## 2026-10-22

- **Link use is counted on the server, without consent.** Links in the menu, the mobile menu, the logo and the footer carry a fixed label (`?fra=meny`), and the cache worker removes it and adds 1 to a count per day, label and page. Nothing about the visitor is read or stored, so it is outside ekomloven § 3-15 and the GDPR as the product owner reads them. The interpretation, the strongest objection and how to switch it off are in the [ADR](../adr/2026-10-22-link-statistics.md).

## 2026-10-07

- **The CMS pod is pinned to the digest of the image tag.** "Publish Syncroot artifacts" looks up the digest the tag points to, and the pod is pulled by digest with the tag as a label. A tag that moves does not change what runs, and a tag that does not exist stops the publish before anything is pushed. `deploy-cms.sh` and `backup-prod.sh` read the reference in the form `umbraco:<tag>@sha256:…`. See [#861](https://github.com/digdir/ki.norge.no/pull/861) and [#844](https://github.com/digdir/ki.norge.no/issues/844).
- **The CMS pod has probes.** Without probes Kubernetes did not detect a pod that hung or had started without a database. Startup and liveness go to `/api/health`, which does not check the database, so a short database outage does not cause a restart. Readiness goes to `/api/health/ready`. Linkerd did not let the probes through because the `Server` has its own routes, so the probe paths got their own route. See [#863](https://github.com/digdir/ki.norge.no/pull/863) and [#876](https://github.com/digdir/ki.norge.no/issues/876).

## 2026-10-06

- **Skyra does not get `'unsafe-eval'` in the CSP.** The survey works with the current policy. The violation shown in the console comes from a check in Zod 4 (`allowsEval`) that tries `eval` inside a try/catch and tolerates being blocked. Allowing `eval` would weaken the policy for the whole site without anything working better. See [#841](https://github.com/digdir/ki.norge.no/issues/841) and [#856](https://github.com/digdir/ki.norge.no/pull/856).
- **Enforcing that the CMS pod does not run as root waits a few days.** [#859](https://github.com/digdir/ki.norge.no/pull/859) sets `runAsNonRoot` and `runAsUser: 1654` at pod level. Images built before [#858](https://github.com/digdir/ki.norge.no/pull/858) run as root and do not start with it, so a rollback to the previous image would have stopped the CMS. The PR is merged when both environments have run an image from #858 for a while. Part of [#843](https://github.com/digdir/ki.norge.no/issues/843).
- **The Delivery API is not closed until there is a separate read key.** Today the single API key opens both published content and drafts. Requiring a key for reading means handing it out to everyone who reads the API, among them the search crawler and the smoke test in CI. The CMS reads the key only at startup, so a rotation without overlap can take down the site. The first step, that the frontend always sends a key, can be done independently. The finding is rated low, because drafts already require a key. See [#842](https://github.com/digdir/ki.norge.no/issues/842).
- **The security round of 6.10 is in prod.** [#850](https://github.com/digdir/ki.norge.no/pull/850)–[#858](https://github.com/digdir/ki.norge.no/pull/858) were merged, tested in tt02 and rolled out 6.10. The CMS image and the frontend are built from `78b1ce9`. The changes fixed the findings from the review of 5.10:
  - CSP without `'unsafe-inline'` in `script-src`. Astro hashes the scripts instead of using a nonce, because the responses are cached at the edge and a hash is the same for all visitors. The policy is in `apps/frontend/src/lib/csp.ts` ([#856](https://github.com/digdir/ki.norge.no/pull/856), [#841](https://github.com/digdir/ki.norge.no/issues/841)).
  - Turnstile rejects submissions when the secret is missing, and checks the hostname. tt02 has its own rate limit counters, so they are not shared with prod ([#853](https://github.com/digdir/ki.norge.no/pull/853)).
  - `/admin-tilgang` has an expiry the server checks, a limit on the number of attempts and a form, so the key does not have to be in the URL ([#857](https://github.com/digdir/ki.norge.no/pull/857)).
  - The CMS shows diagnostics only in Development, readiness responds without the exception message, HTML responses have frame protection, and the Entra setup requires https ([#854](https://github.com/digdir/ki.norge.no/pull/854)).
  - The CMS container runs as UID 1654 instead of root, with `fsGroup` on the volumes ([#858](https://github.com/digdir/ki.norge.no/pull/858), [#843](https://github.com/digdir/ki.norge.no/issues/843)).
  - "Docker build and publish" rejects an image tag that already exists ([#851](https://github.com/digdir/ki.norge.no/pull/851), [#844](https://github.com/digdir/ki.norge.no/issues/844)).
  - CI runs a type check of the frontend ([#852](https://github.com/digdir/ki.norge.no/pull/852)). Astro's dev toolbar is turned off ([#850](https://github.com/digdir/ki.norge.no/pull/850)), and `frontend:dev:mock` works under Astro 7 ([#855](https://github.com/digdir/ki.norge.no/pull/855)).
- **The filters on /ki-tiltak went to tt02 before prod.** [#849](https://github.com/digdir/ki.norge.no/pull/849) adds filters on phase, delivery and type of AI, and free-text search in the metadata. The goal is that everything shown on the page can be searched, and that the categories can be filtered. The change affects what users see, so it was shown in tt02 first and went to prod with the frontend rollout the same day.
- **"NA" always becomes `null` or is removed, and a new export is prepared with one command.** `apps/frontend/scripts/klargjor-ki-tiltak.mjs` corrects the register's variants to our values and applies the overrides in `ki-tiltak-overstyringer.json`, each of which has a justification. The report shows what deviates. The next update therefore gives the same result every time. See [#848](https://github.com/digdir/ki.norge.no/pull/848) and [ki-tiltak-fields.md](../ki-tiltak-fields.md).
- **The name table is the default for organisation names, and the capitals are a fallback.** The register's export has the names in capitals. `ki-tiltak-virksomhetsnavn.json` gives each org number a display name, and the switch `VIRKSOMHETSNAVN` is set to `'tabell'`. If an org number is missing from the table, the name is shown in normal case and never in capitals. A test stops when an org number is missing. The list of 146 initiatives went to tt02 and prod 6.10. See [#847](https://github.com/digdir/ki.norge.no/pull/847), part of [#827](https://github.com/digdir/ki.norge.no/issues/827).
- **The new KI-tiltak list was taken out of main before the prod rollout of the security fixes.** The list from [#829](https://github.com/digdir/ki.norge.no/pull/829) was not approved for prod, and a prod deploy includes everything on main. [#840](https://github.com/digdir/ki.norge.no/pull/840) restored the list, and the frontend went to prod from `bd6854f` with the old list.
- **Trivy findings are fixed before the next rollout.** source-map-js was bumped to 1.2.2 for a HIGH vulnerability that only applies to building ([#846](https://github.com/digdir/ki.norge.no/pull/846)). Trivy has been green since, so a red alert is treated as a signal.
- **The unresolved findings from the security review became separate issues.** CSP with inline scripts ([#841](https://github.com/digdir/ki.norge.no/issues/841)), Delivery API without a key ([#842](https://github.com/digdir/ki.norge.no/issues/842)), CMS as root ([#843](https://github.com/digdir/ki.norge.no/issues/843)), image tags that can be overwritten ([#844](https://github.com/digdir/ki.norge.no/issues/844)) and minor findings ([#845](https://github.com/digdir/ki.norge.no/issues/845)). #841, #843, #844 and #845 are handled in the security round above. #843 waits for the enforcement in #859, and #842 waits for a separate read key.

## 2026-10-05

- **The fixes from the security review of 5.10 are merged and tested in tt02.** The workers and the frontend went to prod 6.10.
  - The admin check also covers `/status/`, `/status.md` and percent-encoded paths ([#832](https://github.com/digdir/ki.norge.no/pull/832)).
  - Rich text from the CMS is sanitised before it becomes HTML ([#836](https://github.com/digdir/ki.norge.no/pull/836)).
  - The CMS proxy redirects http to https and sets HSTS ([#833](https://github.com/digdir/ki.norge.no/pull/833)), and SVG from media cannot run scripts on the CMS host ([#834](https://github.com/digdir/ki.norge.no/pull/834)).
  - The cache worker redirects http to https on ki.norge.no ([#835](https://github.com/digdir/ki.norge.no/pull/835)).
  - The syncroot workflow takes the image tag via `env` and validates it, instead of inserting it directly into the script ([#837](https://github.com/digdir/ki.norge.no/pull/837)).
  - An expired Delivery API key has been removed from the smoke test ([#838](https://github.com/digdir/ki.norge.no/pull/838)).
  - Dependencies: the js-yaml override has been removed ([#830](https://github.com/digdir/ki.norge.no/pull/830)), `@types/node` follows the runtime on v24 ([#831](https://github.com/digdir/ki.norge.no/pull/831)), and http-cache-semantics has been bumped to 4.3.0 ([#839](https://github.com/digdir/ki.norge.no/pull/839)).
- **New KI-tiltak list only to tt02, prod waits until the list is approved.** The register's export from 2026-10-05 ([#829](https://github.com/digdir/ki.norge.no/pull/829)) had new ids and values that deviate from the term list, and was shown in tt02 for review before prod.
- **Preview of drafts is gathered behind one validated entry point and is in prod.** Middleware decides preview in one place, and the secret from the CMS is checked. Without a valid secret, preview is off. The prod rollout waited until the secret was set for the prod worker. See [#723](https://github.com/digdir/ki.norge.no/pull/723).
- **Search falls back to BM25 when the semantic part fails.** The embedding model scales to 0 and cold-starts, and then search returned "Ingen resultater". A minimum of one instance is not saved on Elastic Serverless, so the fallback is the solution. See [#824](https://github.com/digdir/ki.norge.no/pull/824), [#822](https://github.com/digdir/ki.norge.no/issues/822) and [elasticsearch-index.md](../elasticsearch-index.md) ([#828](https://github.com/digdir/ki.norge.no/pull/828)).
- **Renovate creates all the PRs in the Thursday window the same morning** (`prHourlyLimit: 0`). See [#828](https://github.com/digdir/ki.norge.no/pull/828) and [dependencies.md](../dependencies.md).

## 2026-06-04

Written after the fact 2026-10-13. Source: [#351](https://github.com/digdir/ki.norge.no/pull/351), and the survey in `docs/seeder-content-write-audit.md`, which is in the git history.

- **Content is never written from startup code.** `ContentSeeder` created and published content nodes at startup and ran one-off structure migrations. The only guard was `LAUNCH_MODE`, which was not set in dis-core, so the seeder ran in prod and tt02 and published a duplicated guidance guide. It was the third time content writing from startup caused an incident in prod. The seeder was deleted, and content is created in the backoffice.
