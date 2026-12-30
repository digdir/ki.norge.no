# How to release new versions (deploy)

A recipe for releasing new versions after code has changed.

- [Frontend and workers from GitHub Actions](#frontend-and-workers-from-github-actions)
- [Frontend (ki-norge-frontend)](#frontend-ki-norge-frontend)
- [Umbraco CMS](#umbraco-cms)
- [Cache worker (cache-kinorgeportal)](#cache-worker-cache-kinorgeportal)
- [CMS worker (cms-kinorgeportal)](#cms-worker-cms-kinorgeportal)
- [Statistics worker (stats-kinorgeportal)](#statistics-worker-stats-kinorgeportal)
- [Order when several parts change](#order-when-several-parts-change)

Everything is deployed from `main`. The exception is tt02, which the Deploy Cloudflare Worker workflow can deploy from any branch. The frontend scripts (`deploy:check-main`) stop when the working tree is not clean. If it is clean, they switch to `main` and stop if `main` is not in sync with origin. In a git worktree where `main` is checked out somewhere else, the switch fails, and the deploy stops.

## Frontend and workers from GitHub Actions

The frontend and the Cloudflare workers can be deployed from [Deploy Cloudflare Worker](https://github.com/digdir/ki.norge.no/actions/workflows/deploy-worker.yml), with a log of what was deployed, when and by whom. The scripts in the sections below still work, as a fallback.

1. Click **Run workflow**.
2. Pick the branch under **Use workflow from**. prod is only deployed from `main`. tt02 can be deployed from any branch.
3. Pick **Worker** and **Environment**, and click **Run workflow**.

The workflow runs the Worker's tests from `AGENTS.md` first, and then does what the section for the Worker below describes: the frontend is built with `--mode`, deployed with `cf` and the cache purged, D1 migrations are applied before `stats-kinorgeportal` and, once `wrangler.jsonc` binds its database, before `cache-kinorgeportal`. Each version is tagged with the commit, and its message is the branch and commit.

| Worker | Environments |
| --- | --- |
| `frontend` | tt02, prod |
| `cache-kinorgeportal` | tt02, prod |
| `cms-kinorgeportal` | tt02, prod |
| `snapshot-kinorgeportal` | tt02, from the branch it is on until it is merged |
| `stats-kinorgeportal` | prod |

- A tt02 deploy from a branch stays until the next deploy of the same Worker to tt02. Deploy it from `main` again when you are done.
- Deploying the frontend purges the whole zone, prod too, the same as the script does. See [cloudflare-cache-purge.md](cloudflare-cache-purge.md).
- The job runs in the GitHub environment `tt02` or `prod`, so required reviewers or a branch rule set there apply. The check in the workflow guards against mistakes only, since a branch can change it.

What the repository needs, as repository secrets, names only:

| Name | What |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | API token for the Digitaliseringsdirektoratet account that can deploy Workers and apply D1 migrations, and with Zone.Cache Purge on the norge.no zone for the frontend's purge. The review link workflow uses the same secret. |
| `CLOUDFLARE_ACCOUNT_ID` | The account ID, the same as `account_id` in the workers' `wrangler.jsonc`. |
| `CLOUDFLARE_ZONE_ID` | The norge.no zone ID, for the frontend's purge. |

## Frontend (ki-norge-frontend)

After changes to the page engine, new versions are released from the command line locally.

1. Check that the changes are merged to `main` in GitHub.
2. Pull the latest changes locally.
3. Deploy:

```bash
pnpm run frontend:deploy:tt02
pnpm run frontend:deploy:prod
```

The script builds with `astro build --mode <environment>`, deploys the build with `cf deploy --prebuilt` and purges the Cloudflare cache for the environment. You do not need to purge manually.

The frontend is deployed with Cloudflare's `cf` CLI, not Wrangler, and its config is `apps/frontend/cloudflare.config.ts`. The mode picks the environment and the Worker (`ki-norge-frontend-tt02` or `-prod`). An unknown mode stops the build. Log in once with `pnpm exec cf auth login` in `apps/frontend`, to the Digitaliseringsdirektoratet Cloudflare account. The workers below still use Wrangler and its own login.

A deploy keeps the secrets already set on the Worker. Set or change one with `pnpm exec cf workers secrets update <NAME> --worker ki-norge-frontend-<environment> --type secret_text`, which asks for the value.

Deploy to tt02 first when the change is visible to users. Both environments are open, so a fault in prod is a fault the public sees.

### Verifying that the right version is running

The deploy output gives a `Version ID`, but it only says the upload went well. If you want to know that the change is actually out, look for a marker you know is new, with a cache buster:

```bash
curl -s "https://ki.norge.no/artikler?cb=$RANDOM" | grep -o "something-you-know-is-new"
```

A cache buster is mandatory behind Cloudflare. Without it you may measure a cached copy of the previous version.

## Umbraco CMS

Changes to Umbraco require two steps: building an image, and rolling it out. A schema change requires a third, importing the schema. A green build does not mean anything has been rolled out.

### 1. Build a new image

1. Check that the changes are merged to `main`. To test a branch first, see [Test a branch in tt02](#test-a-branch-in-tt02).
2. Find the previous version number on [Publish Syncroot artifacts](https://github.com/digdir/ki.norge.no/actions/workflows/publish-syncroot-main.yaml).
3. Run [Docker build and publish](https://github.com/digdir/ki.norge.no/actions/workflows/docker-publish.yaml) with **Branch** `main`, the next number and a keyword, for example `63-adressefelt`.

The image is uploaded to ghcr.io.

If the job fails, read the output before doing anything else. Not every failure is yours: the cosign install fetches from GitHub's release CDN, and a 504 from there stops the build without anything being wrong with the code. Then it is enough to run it again.

### 2. Roll out

1. Run [Publish Syncroot artifacts](https://github.com/digdir/ki.norge.no/actions/workflows/publish-syncroot-main.yaml).
2. Choose the environment and enter the version number from step 1.

The workflow always points the pod at Azure SQL. There is no database choice.

The workflow looks up the digest the tag points to, and pins the pod to it. If the tag does not exist, it stops. Rollback is the same with the previous tag.

The workflow publishes an artifact. Flux picks it up on a five-minute interval, so it takes a few minutes before the pod is actually rolled. **A green workflow does not prove that the rollout has happened.**

### 3. Import the schema

Do this when the deploy changes files under `apps/cms-umbraco/uSync/v17/`, compared with what was last imported in the environment. The pod has the new files after the rollout, but uSync imports nothing at startup, so the database keeps the old schema until an admin imports them. Do it right after the rollout: until then the new code runs on the old schema.

**Don't click Export on the Settings card between the rollout and the import.** It writes the old schema from the database over the new files in the pod, and the import then has nothing to import. Take a backup with `scripts/backup-prod.sh`, which needs an export, before the rollout, and wait with a schema export for git until the import is done.

1. Check that the new image runs, otherwise you import the previous image's files. With VPN, look at the image of the pod. Without VPN, the build time of the image is in `Last-Modified`:

   ```bash
   curl -sI "https://cms.ki.norge.no/App_Plugins/Malform/umbraco-package.json?cb=$RANDOM" | grep -i last-modified
   ```

2. In the backoffice, go to Settings, uSync. Leave **Current Set** as it is. `Speiling` in prod would let an import overwrite content.
3. Click **Report** on the **Settings** card, and open the lists of changes. Many content types are listed at every report with "XML is different - but properties may not have changed", because uSync 18 writes an element the files do not have. Ignore those. Click each of the other rows: the details mark what the import adds and removes. Don't use the **Import** button in the details, since it goes around `SchemaRekeyGuard` and the log. A field marked **removed** is deleted with its values. If there is a change the deploy should not make, stop, and find out why before you import. If the change you expect is not there, the files in the pod are not the new ones, see [Common errors](#common-errors).
4. Click **Import** on the **Settings** card, not **Import (Force)**. Leave the **Content** card alone. On tt02 it would put the last content copied from prod back.
5. Click **Report** on the **Settings** card again. The import is done when the changes from point 3 are gone, and only rows with "XML is different" are left. If a change is still there, such as the `SortOrder` of a new field, import once more: uSync can need two imports to place a new field between existing ones. If it is there after that too, find out why.

If `SchemaRekeyGuard` stops the import, the backoffice shows a red message about new keys, and nothing is changed. Don't go around it, see [uSync/README.md](../apps/cms-umbraco/uSync/README.md).

**Rollback.** Rolling back to an earlier image does not roll back the schema. If the deploy only added fields, leave the schema as it is: the old code ignores them, and an import would delete them with what the editors have written. If the deploy removed or changed fields the old code needs, run Report and weigh what the import brings back against what it deletes. Values that were deleted do not come back.

### 4. Verify

With VPN:

```bash
kubectl get pods -n product-kinorgeportal
```

Without VPN the most direct measurement is to ask the Delivery API for something you know is new. Let a schema change be its own proof, after the import in step 3. Where the CMS worker blocks the Delivery API (`BLOCK_API`), as on tt02, the command gives 0 whatever the schema is, so use Report as in step 3 instead:

```bash
curl -s "https://cms.ki.norge.no/umbraco/delivery/api/v2/content?take=200&expand=properties%5B%24all%5D" \
  | grep -c "your-new-field"
```

If it goes from 0 to a number, both the rollout and the uSync import are done. In the middle of the rollout the API responds empty for a moment, that is normal.

The backoffice hash is **not** good enough to see whether the pod rolled. It only reflects the Umbraco version. If you want to measure the image without VPN, use `Last-Modified` on a file under `App_Plugins`. That is the build time of the image.

### 5. Check that the content is intact

After a schema change: count blocks, content types and "Unsupported" in the Delivery API before and after. If the numbers are the same, nothing was re-keyed. If the number of "Unsupported" is above zero, stop and look at the uSync keys before doing anything more.

### Test a branch in tt02

A branch can be rolled out to tt02 without merging it, the same way as in info.altinn.no.

1. Run [Docker build and publish](https://github.com/digdir/ki.norge.no/actions/workflows/docker-publish.yaml) with **Branch** set to the branch and a tag that starts with a letter, for example `test-961`. A tag that starts with a number can confuse the numbering in `scripts/deploy-cms.sh`.
2. Run [Publish Syncroot artifacts](https://github.com/digdir/ki.norge.no/actions/workflows/publish-syncroot-main.yaml) from `main`, with `tt02` and the same tag.
3. If the branch changes files under `apps/cms-umbraco/uSync/v17/`, [import the schema](#3-import-the-schema) on tt02.

Leave "Use workflow from" on `main` in both. The syncroot always comes from `main`, so changes under `syncroot/` in the branch are not included. The next rollout from `main` removes the branch's code from tt02 again, but not its schema. If you imported it, import the schema again after that rollout. That deletes the fields the branch added to types `main` has, with their values on tt02. A type only the branch has stays, so delete it by hand in the backoffice.

### Everything in one command: `scripts/deploy-cms.sh`

```bash
bash scripts/deploy-cms.sh tt02 [tag]
bash scripts/deploy-cms.sh prod [tag]
```

The script does steps 1 and 2 above, and checks that the CMS answers. It starts "Docker build and publish" and "Publish Syncroot artifacts" with `gh workflow run`, waits until the pod runs the new image, and checks the health.

- **The tag must be an integer** (`^[0-9]+$`). Without a tag the script takes the highest number after "Deploy" in the titles of the latest runs of "Publish Syncroot artifacts", and adds 1. Tags with keywords, like `63-adressefelt`, are not accepted. The script and the recipe above therefore produce tags in different forms.
- Requires `gh` with permission to start the workflows, a clean working tree and `HEAD` equal to `origin/main`. The script does not switch branch itself.
- Always chooses AzureSQL. For prod you must type `prod` to continue.
- With the Altinn VPN it waits up to about 15 minutes for the pod to run `umbraco:<tag>@sha256:…` and be ready. Without VPN it cannot confirm that the new image is running, and the health check only says that something responds.
- The health check waits for 200 from the frontend and a response with `total` from the Delivery API. It does not import the schema. After a schema change, do steps 3 to 5 yourself.

## Cache worker (cache-kinorgeportal)

After changes to what is cached:

```bash
pnpm run cache-kinorgeportal:deploy:tt02
pnpm run cache-kinorgeportal:deploy:prod
```

Manually remove pages that should no longer be cached from Cloudflare afterwards.

The link counter needs a D1 database per environment, created once. See [link-statistics.md](link-statistics.md#setting-it-up).

Avoid purging the whole cache for ki.norge.no during the day.

## CMS worker (cms-kinorgeportal)

After changes to the entry gateway to the editor interface:

```bash
pnpm run cms-kinorgeportal:deploy:tt02
pnpm run cms-kinorgeportal:deploy:prod
```

Test that login to `https://cms.ki.norge.no/umbraco` works afterwards.

Keep `workers_dev` set to `true` for this worker. `pnpm run frontend:dev:prod` and the search reindex use the workers.dev hostname. Before #962 it also carried prod media to the browser, and when it was turned off the images dropped out for ten minutes.

## Statistics worker (stats-kinorgeportal)

One environment only. Apply new migrations first, then deploy:

```bash
(cd apps/stats-kinorgeportal && pnpm exec wrangler d1 migrations apply stats-kinorgeportal --remote)
pnpm run stats-kinorgeportal:deploy
```

The first setup in Cloudflare is in [web-statistics.md](web-statistics.md#setting-it-up).

## Order when several parts change

If you change both schema and frontend in the same round, do the CMS first. A frontend that reads a field that does not exist yet shows empty. A CMS that has a field nobody reads shows nothing wrong.

1. Build and roll out the CMS image to tt02, import the schema, verify
2. Same to prod, verify
3. Frontend to tt02, then prod

## Common errors

**A schema change does not show up after a CMS deploy.** The schema is probably not imported, see [Import the schema](#3-import-the-schema). If **Report** does not show the change either, someone has run Export on the **Settings** card after the rollout, and replaced the new files in the pod with the old schema. Delete the pod, so a new one starts with the files from the image, and import again.

**Login to the backoffice loops after deploy.** The server is usually healthy. Try a private window first, and clear localStorage.

**The page is unstyled after deploy.** Edge-cached HTML points to an `_astro` hash that has been deleted. The right fix is a purge, which the deploy script does itself.

**A field added in `ContentTypeComposer` does not show up in prod.** It should not. The composer is turned off in production. See [System documentation](system-documentation.md#schema-and-usync).
