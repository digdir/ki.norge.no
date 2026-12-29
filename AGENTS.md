# Guidelines for ki.norge.no

The portal for artificial intelligence in the Norwegian public sector, run by the Norwegian Digitalisation Agency
(Digitaliseringsdirektoratet). These guidelines apply to everyone who changes this repository, people and coding agents
alike.

All documentation lives in `docs/`. `docs/llms.txt` indexes it, and `docs/development.md` has the code map, the key
files and the links. Read the documentation for a part before you change it. This file has the rules.

## The parts

| Folder | What it is | Stack |
| --- | --- | --- |
| `apps/frontend` | The frontend | Astro in server mode and React islands on Cloudflare Workers |
| `apps/cms-umbraco` | The CMS and its Delivery API, in Altinn dis-core | Umbraco 18 on .NET 10, Azure SQL in prod, SQLite locally |
| `apps/cache-kinorgeportal` | Cache in front of ki.norge.no | Cloudflare Worker |
| `apps/cms-kinorgeportal` | Proxy in front of cms.ki.norge.no | Cloudflare Worker |
| `apps/snapshot-kinorgeportal` | Snapshot of the site in R2, served in fallback mode when the CMS is down | Cloudflare Worker, Workflow, R2 and KV |
| `apps/stats-kinorgeportal` | Web statistics at statistikk-kinorge.altinn.no, behind Cloudflare Access | Cloudflare Worker and D1 |
| `syncroot` | The Kubernetes manifests for the CMS | Kustomize |
| `infrastructure` | The search index as code | Elastic Cloud |
| `shared` | `content-routes.json`, shared by the frontend and the CMS | JSON |
| `design-tokens`, `design-tokens-build` | The source of the design tokens, and the built tokens the frontend uses | Designsystemet |
| `scripts`, `tests` | Deploy, backup, mirroring to tt02, the local database copy and smoke tests | Bash, Node.js, Playwright |
| `agents` | Coding agent definitions | agentctl |

The frontend fetches content through the Umbraco Delivery API v2. Environments, Workers and operations are described in
`docs/system-documentation.md`.

## Running locally

```bash
# Frontend (Astro SSR, the Cloudflare adapter also locally)
pnpm run frontend:dev         # http://localhost:4321

# CMS (Umbraco .NET 10)
pnpm run cms:dev              # http://localhost:5000/umbraco
                              # admin@ki.norge.no / KiNorge2025!

# Frontend against the prod CMS (no local CMS needed, runs on the Node adapter)
pnpm run frontend:dev:prod
```

The first time the CMS runs, the SQLite database and the admin user are created automatically (unattended install).
Content is not seeded, see "Never write content from code" below.

The login above is a local throwaway user against your own SQLite file. It gives no access to anything shared, so the
password is not a secret. Do not reuse the value, or the pattern, anywhere it is real. Real values live in Azure Key
Vault per environment, and are documented in Confluence.

The connection string for local SQLite must use `|DataDirectory|` in the path, not a relative path, or Umbraco does not
find the database.

## Before you open a pull request

CI runs these checks on the pull request, but run them yourself first, for each part your change touches. Run
`pnpm install --frozen-lockfile` once at the root, which installs the whole workspace.

| Part | Run |
| --- | --- |
| `apps/frontend` | `pnpm run test:unit`, `pnpm run typecheck` and `pnpm run build` in the folder |
| `apps/cache-kinorgeportal` | `pnpm exec vitest run` in the folder |
| `apps/cms-kinorgeportal` | `node --test 'apps/cms-kinorgeportal/test/*.test.ts'` from the root |
| `apps/snapshot-kinorgeportal` | `pnpm exec vitest run` and `pnpm run typecheck` in the folder |
| `apps/stats-kinorgeportal` | `pnpm exec vitest run` in the folder. CI does not run it |
| `apps/cms-umbraco` | `node scripts/sync-content-routes.js` from the root, then `dotnet build` in the folder |
| `scripts/db` | `bash scripts/db/tests/test-lib.sh` from the root |

- `pnpm test` in a Worker starts Vitest in watch mode. Use `pnpm exec vitest run`.
- Starting the CMS locally re-stamps `apps/cms-umbraco/uSync/v17/.origin` as `local`, which CI rejects. Restore it
  with `git checkout -- apps/cms-umbraco/uSync/v17/.origin` before you commit.
- When a change can be seen, in a page or in the backoffice, add screenshots to the pull request: before and after
  when the difference matters, and at phone width too when the layout changes. Show test content only.
- **A coding agent has its change reviewed before it opens the pull request,** and before it pushes fixes to an open
  one. The reviewers are agents that have not seen its work, such as subagents or new sessions, and follow
  [REVIEW.md](REVIEW.md). The agent checks each finding, fixes what holds, and repeats with fresh reviewers until a
  review of the whole change leaves no Important finding and no Question that holds. The pull request says how many
  rounds ran, what was fixed, and what was declined and why.
  [`agents/fullstack-dev/skills/independent-review`](agents/fullstack-dev/skills/independent-review/SKILL.md)
  describes how.

## Code style

- **Write code in English.** Names of files, functions, types, variables, constants and CSS classes, and comments,
  are in English, also when the code around them is in Norwegian. Much of the existing code has Norwegian names, so
  don't follow the pattern of the file. The exceptions are Umbraco aliases and field names, such as `artikkel` or
  `tittel`, which would need a content migration to change, the text visitors and editors see, and URLs and routes.
- **Formatting follows the file.** No formatter runs on the frontend or the CMS. Match the indentation and quotes of
  the file you change: two spaces and single quotes in the frontend, tabs in `cache-kinorgeportal` and
  `snapshot-kinorgeportal`, which have an `.editorconfig` and a `.prettierrc`, and in `stats-kinorgeportal`. Don't
  reformat code you don't otherwise change.
- **Keep nesting shallow.** Within a function or method, nest blocks (`if`, loops, `try`, `switch`, callbacks and
  lambdas) at most three levels deep. Return early instead of wrapping the rest of a function in a condition, and move
  an inner block into a function whose name says what it does.
- **In TSX and Astro templates, nesting of elements is fine; logic inside markup is what to keep shallow.** Work out
  values and conditions before `return`, or in the frontmatter of an Astro component, so the markup reads as a
  template. When a `map` callback or a conditional block grows beyond a few lines, give it a name: a component when it
  is a distinct part of the page, or a function otherwise. Don't move markup into a component only to reduce its
  depth.
- **Make the top level read as a summary.** Someone who reads only the exported functions of a module, or the public
  methods of a class, should understand what it does. Keep those short, and leave the details to well-named private
  functions below them. Choose names that explain the code, so it needs few comments.
- These three are guidelines for code you write or change. Don't restructure code you don't otherwise touch.
- **Comment only what the code cannot say:** a reason that is not obvious, a constraint or a workaround, in a line or
  two. Don't describe what the code does.
- **Don't refer to issues or pull requests in code or tests.** That belongs in the commit message and the pull
  request. The exception is a workaround that should go once a specific issue is fixed.

### Frontend

- `src/components/shared/ArticleBlocksRenderer.astro` is the **only** place article modules are rendered. Change this
  one file, and all the pages are updated.
- Search is a modal (`SearchDialog`, which calls `/api/search`), not a separate page. There is NO `/kontakt`, `/faq`,
  `/sok` or `/ki-ordbok` page in the code. The footer has a "Kontakt oss" section, but no contact page.
- Tests sit next to the code they test, as `*.test.ts`, and run with Vitest. The Playwright tests are in `tests/` at
  the root and in `apps/frontend/tests`, see `docs/smoke-tests.md`.

### Frontend UI

- **Use Designsystemet.** In Astro components, which render without JavaScript in the browser, use semantic HTML with
  Designsystemet's CSS classes, such as `ds-heading`, `ds-paragraph`, `ds-link` and `ds-button`. In React islands, use
  `@digdir/designsystemet-react`. Make a component a React island only when it needs to run in the browser.
- **Follow a Designsystemet pattern when one fits the task,** such as for error messages, required fields or button
  placement. Don't make up a UI pattern: when Designsystemet documents none that fits, and Figma has no design for
  it, ask before you build it.
- **Style custom components with Designsystemet's CSS:**
  - its size and color variables, such as `--ds-size-4` and `--ds-color-text-default`, rather than values of your own;
  - unnamed color variables, such as `--ds-color-text-default` or `--ds-color-surface-hover`, which follow the nearest
    `data-color`, rather than named ones, such as `--ds-color-neutral-text-default`;
  - `data-color` to change a color, rather than other variables;
  - its CSS classes and helpers, such as `ds-sr-only` and `ds-focus`, rather than your own. Don't give your own
    classes the `ds-` prefix.
- **Keep accessibility in mind.** This is a public sector site, so universal design is required by law. Read a
  component's accessibility guidance before you use it, and keep semantic HTML, keyboard use, labels and focus
  working.

Where to look things up:

- **Designsystemet:** [designsystemet.no/llms.txt](https://designsystemet.no/llms.txt) links to its components,
  patterns, colors and accessibility guidance. Add `.md` to a page's URL to read it without a browser. The site
  describes the latest release, so check the version in `apps/frontend/package.json` against its changelog. The props
  of the installed version are in `apps/frontend/node_modules/@digdir/designsystemet-react/dist/esm/components/`.
- **The site's design:** the Figma files linked in `docs/development.md`. The theme is built from `design-tokens/`
  with `pnpm run tokens:build`.
- **Icons:** [Aksel icons](https://aksel.nav.no/ikoner), through `src/lib/aksel-icons.ts` and `AkselIcon.astro` in
  Astro components.

### CMS (Umbraco)

- The code is organised by functional area, such as `CachePurge/`, `Malform/` and `Search/`. A new feature gets its
  own folder, with `Controllers/`, `EventHandlers/` and so on inside it, and its DI and notification registrations in
  the area's `<Area>Composer.cs`. The namespace matches the folder. Its backoffice UI lives in `App_Plugins/<Area>/`.
- All composers, what they do, whether they run in production and which config turns them on are in
  `docs/cms-composers.md`.

**Schema changes NO LONGER reach production through the composer.** Both `syncroot/prod/` and `syncroot/tt02/` set
`USYNC_OWNS_SCHEMA=true`, and `ContentTypeComposer` then skips the whole schema asserting
(`ContentTypeComposer.cs:116`). It still runs locally, where the variable is missing. A new field added in the
composer is therefore green locally and in CI, and never shows up in prod. The schema in production comes from the
`.config` files under `apps/cms-umbraco/uSync/`, which are exported from prod. The flow is being reworked, and stage 2
removes the composer. A new Block List module is described in `docs/development.md`.

**uSync owns the schema in prod. Do NOT regenerate `apps/cms-umbraco/uSync/`.** The files there are prod's schema, and
are imported on every startup. uSync re-keys on import, and the content types have random GUIDs per database. An export
taken from a local machine or tt02 and committed gives the prod types new keys, and makes ALL block content
"Unsupported". The export must always be taken from prod. `SchemaRekeyGuard` aborts an import that would re-key,
but it is a safeguard, not a permission. See `apps/cms-umbraco/uSync/README.md`.

**Never write content from code.** The schema was set in code through `ContentTypeComposer`, but content nodes must
NEVER be written from startup code. It has caused three prod incidents, so `ContentSeeder` has been removed, and demo
and test content is created in the backoffice. See `docs/reports/decision-log.md`.

## Deploy

How each part is deployed, and in which order, is in `docs/deploy.md`. Everything is deployed from `main`,
except tt02, which the Deploy Cloudflare Worker workflow can deploy from a branch.

- **CMS:** dis-core through GitHub Actions ("Docker build and publish" and "Publish Syncroot artifacts", environment
  tt02 or prod).
- **Frontend and workers:** the Deploy Cloudflare Worker workflow in GitHub Actions, or locally with
  `pnpm run frontend:deploy:prod` (and `:tt02`). The scripts stop when the working tree is not clean, otherwise switch
  to `main`, and stop if `main` is not in sync with origin.

## Documentation

**Where.** All documentation lives in `docs/`. The entry point for humans is `docs/README.md`, and the index for agents
is `docs/llms.txt`. The decision log and the reports live in `docs/reports/`.

**What goes in docs.** What is not evident from the code:

- how things fit together in production
- environments, deploy and routines
- which access is needed, with names and never values
- config that turns things on and off
- pitfalls that have cost time

Decisions are recorded briefly in `docs/reports/decision-log.md`. Bigger choices get their own document.

**What does not go in docs.** What the code itself says clearly. Plans for the future, which belong in issues. Personal
names other than roles. Secret values, and IDs nobody needs.

**When it is updated.**

- In the same pull request as the change the document describes.
- A pull request that changes operations, deploy, config, schema flow or access updates docs in the same pull request.
- `docs/llms.txt` and `docs/README.md` are updated when a document is added, moved or deleted.
- Every three months, and at every handover, someone goes through docs and fixes or deletes what is outdated. The
  history is in git.

**Documentation after the fact.** An agent may document a choice that has already been made, when documentation is
missing for something that usually should have been documented. The text must then say that it was written after the
fact, with date and source (pull request, commit or issue). If the source is unclear, it says that it is an
interpretation.

## Language and writing style

- English for the code, docs, branch names, commit messages, pull requests and reviews.
- Norwegian bokmål for GitHub issues and comments on them.
- Norwegian bokmål for what site visitors and CMS editors see, such as UI text, aria-labels, error messages in the app,
  CMS labels and content, with real æ, ø and å. Nynorsk pages are marked with `lang="nn"`.
- No emojis. Don't use em dashes. Use colons sparingly.
- Concise, checklist format.

## Commits, pull requests and issues

- Branch from the current `origin/main`. Pull requests are squash merged.
- Write the title as a sentence in the imperative that says what changes for the user or the system, such as
  "Show the nynorsk switch in the Målform dashboard". The title becomes the commit message.
- Say in the description why the change is needed, what you ran, and what it gave.
- Start an issue with a non-technical introduction where you can, so that editors, designers and others without a
  programming background quickly understand what it is for. Put the technical description after it, under the heading
  `Forslag til teknisk løsning`, so they know where they can stop reading.
- End the introduction with an estimate under the heading `Estimat`, before the technical description, so that those
  who prioritise see it. Estimate the work as Claude Code doing it, supervised by a senior developer: a range in hours
  or days, from start to a pull request ready to merge, and what would make it take longer.
- Keep personal data out of GitHub issues, pull requests, comments on them and commit messages, such as real names,
  email addresses, home addresses and phone numbers. Refer to colleagues by their GitHub handle.
- Merging a pull request must not close an issue. Refer to an issue as `Related to #123`, never with a keyword that
  closes it, such as `Closes`, `Fixes` or `Resolves`, in the description or a commit message.

## Code review

When you review a change, also with `/code-review` or another review command or skill, read [REVIEW.md](REVIEW.md)
first and follow it. Where the instructions of a review tool differ from it, on what to report, how many findings to
give, how sure a finding must be or how to present the review, REVIEW.md holds: report only what meets its bar, at
most three Nits, and a review with no findings is a good result. Give the review as the markdown message REVIEW.md
describes, with a severity on each finding and the most severe first.

## Secrets

Never put a secret of any environment in a file, a commit or a pull request. Local overrides go in git-ignored files,
such as `.env` files and `apps/cms-umbraco/appsettings.Local.json`. `appsettings.Development.json` is committed, and
holds only local values.
