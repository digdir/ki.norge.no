# Code review guidelines

These guide a review of a change to this repository. The code style, the checks to run and the rules for pull
requests are in [AGENTS.md](AGENTS.md); this file says what a review should report, and what it should leave out.

## The goal

A review should tell the author what must change before the pull request can merge, and nothing more. The author
reads and acts on every finding, so a finding that does not matter costs more than it gives.

A review with no findings is a good result. When the change is ready, say so in a sentence. Don't lower the bar to
have something to report.

Still, look for what goes wrong before you decide that nothing does. For each input, setting and dependency that the
change adds or changes, ask what happens when it is missing, malformed, too large, or fails. Read the code itself, and
don't trust what its description says it does.

The same change reviewed twice should give the same findings. The bar below is meant to make that so: it depends on
what the code does, not on how hard the reviewer looks.

## The bar for a finding

Report a finding only when all of these hold:

1. **You can describe the failure.** Name the input, state or sequence of events, and what the user or the system
   then sees: the wrong page, lost data, a stale cache entry, an error, a failed deploy. "This could be a problem
   if ..." without such a path is not a finding.
2. **It can happen here.** The input or state occurs in this system as it is deployed and used. Follow the callers
   before you say a value can be null, empty or malformed.
3. **You have checked it.** Read the code that the finding depends on, outside the diff too: the caller, the helper,
   the config, the test. If a test or a quick run can settle it, run it. Something you could not check is a
   question to the author, not a finding, and there should be few of those.
4. **The change causes it, or makes it worse.** A problem that was there before belongs in an issue, unless the
   change relies on the broken behaviour.
5. **The fix is worth more than it costs.** The author would agree that the pull request is better with the fix
   than without it.

Report one finding per root cause, at the place to fix it. When several symptoms come from one design problem, say
so and propose the change to the design, rather than one patch per symptom.

## What to report

**Important** is what would make you stop the merge, and nothing else:

- Behaviour that is wrong: data loss, wrong or stale content served, a broken page, a cache entry that is never
  purged, a deploy or migration that fails or cannot be rolled back.
- Security problems, and secrets of any environment in code, config, tests or text.
- New behaviour without a test that would fail if the behaviour broke, where a test is practical.
- A test that passes whether or not the code works.
- Docs or a pull request description that say something the code does not do, where someone would act on it.
- A change to operations, deploy, config, the schema flow or access without the update to `docs/` that AGENTS.md
  asks for in the same pull request.

**Nit** is what makes the changed code clearly better and is cheap to do now. Report at most three Nits per review:
when there are more, keep those that matter most.

- Logic that already exists elsewhere in the repository. Name the helper or component to use instead.
- The same block copied within the change with small variations, where one function or component would do.
- A name or structure that says something other than what the code does, so the next developer is misled.
- A code style rule in AGENTS.md that the changed code breaks.

**Do not report:**

- Formatting that matches the file the change is in. No formatter runs on the frontend or the CMS.
- Norwegian names that were in the code before the change. Only names the change adds must be in English.
- Preferences: another name that is as good, another structure that is equivalent, "consider using X" without a
  gain you can name.
- Defensive code for cases that cannot occur, and optimisations that save nothing measurable.
- Code the change does not touch.
- More tests for behaviour that is already covered, and comments or docs for code that reads well without them.
- Praise, summaries of what the change does, and remarks that ask for nothing.

## A review after fixes

When the change has been reviewed before and the author has pushed fixes:

- Check that each earlier finding is fixed, and that the fix is right.
- Review what changed since the last review with the same bar as above.
- Don't go over the unchanged parts again to look for more. The exception is an Important finding you see on the
  way: report it, and say that the earlier review missed it.
- Don't raise again what the author has answered or declined with a reason, unless the reason is wrong.

A fix seldom needs a new round of Nits. If the second review of a change is as long as the first, something is
wrong with the review.

## Where to look harder in this repository

These are the places where a mistake reaches users, and where it is hard to see from the diff alone:

- **Edge cache (`apps/cache-kinorgeportal`).** What ends up in the cache, under which key and for how long. A request
  with the preview cookie, and a response with `no-store` or `private`, must never be stored. The `?fra=` label must
  be taken out before the cache key is made, and a failed link count must not affect the page.
- **Cache purge (`apps/cms-umbraco/CachePurge`, `FrontendUrlResolver`).** When a page renders data from other
  content, a change to that content must purge the page. A new such dependency in the frontend needs a matching
  entry in `AlsoShownOn`, and a new content type needs its route in `shared/content-routes.json`.
- **Frontend calls to Umbraco (`apps/frontend/src/lib/umbraco.ts`, the pages and `middleware.ts`).** What the page
  shows when a call to Umbraco fails. A page that renders without its content must send `no-store`, because a
  degraded page that gets cached is served to every visitor.
- **`apps/cms-kinorgeportal`.** It keeps the Delivery API private. A change must not open a path, a header or a
  preview token to the public.
- **Preview and public endpoints (`apps/frontend/src/lib/preview.ts`, `src/pages/api`).** A draft must not reach a
  visitor or the cache. The KI-tiltak form must keep its Turnstile check and rate limit.
- **Anything that takes input from the public, such as endpoints, forms and query parameters.** What happens when an
  input is missing, malformed, too large or hostile. A script can send anything, not only what the browser sends. A
  limit, such as on size or rate, must apply before the work it is meant to save. When something behind the endpoint
  fails, the client must get an answer it can handle, not a bare 500.
- **Secrets, variables and bindings.** What happens when a value is `0`, empty or mistyped. When one value holds a list,
  such as comma-separated keys, the other entries must still work when one is empty or mistyped. What happens when a
  binding, such as D1 or `FRONTEND`, or an outside service, such as Turnstile or Umbraco, throws an error.
- **The schema and uSync (`ContentTypeComposer`, `apps/cms-umbraco/uSync/`).** A field added only in the composer
  never reaches prod. Files under `uSync/` must come from an export from prod: any other export re-keys the content
  types and makes block content "Unsupported". Content nodes must never be written from startup code.
- **Rich text and media from the CMS (`richtext-safety.ts`, `media-proxy.ts`, `csp.ts`).** Editors' HTML and
  uploaded files reach visitors, so a change must not let a script, or an address outside the allowed hosts, through.
- **Database changes.** The D1 migrations in `apps/cache-kinorgeportal` and `apps/stats-kinorgeportal`, and Umbraco
  migrations, run before or during a deploy: the old code must work against the new schema, and the migration must
  be safe to run on production data.
- **Search (`apps/cms-umbraco/Search`, `apps/frontend/src/lib/search.ts`, `infrastructure/elasticsearch`).** A
  change to the index templates must work with the index that exists, or say how it is rebuilt. Unpublished content
  must not be indexed, and search must still fall back to Umbraco where Elasticsearch is not set up.
- **Deploy (`.github/workflows`, `syncroot`, `scripts`).** Which environment a change reaches, tt02 or prod, with
  which secrets, and what happens on a failure half way.

A change outside these areas gets the same bar, but seldom needs the same depth.

## How to write a finding

Say what goes wrong and how it happens, as a concrete case with the file and line it depends on, and then the change
you suggest. Write what you know as a fact, and what you only suspect as a question.

## How to present the review

Give the review as markdown text in your last message, for a person to read in a terminal. Don't give it as JSON
or another structured list, and don't use a table: long lines wrap badly in a terminal. When a review tool has its
own way to report findings, write this message anyway.

Start with a heading that names what you reviewed and gives the verdict with the number of findings per severity:
"not ready to merge (1 Important, 2 Nits)", "ready to merge (1 Nit)", or "ready to merge, no findings". Only an
Important finding makes a change not ready. With no findings, that line is the whole review.

Each finding has a severity, which says how much weight the author should give it:

- **Important**: must be fixed before the merge.
- **Question**: something you could not check, and that would be Important if it holds. The author answers it.
- **Nit**: makes the code better, and the author decides.

Don't add a score or a grade beside the severity: it would differ from one review to the next.

Order the findings by severity: Important first, then Question, then Nit. Within Important, put first the one that
reaches users hardest. Number them through the whole review, so the author can answer "fixed 1, declined 3".

Write each finding like this:

```markdown
## Review of fix/calendar-listing: not ready to merge (1 Important, 1 Nit)

### 1. Important: an empty calendar is cached when Umbraco fails

`apps/frontend/src/pages/kalender/index.astro:42`

**What goes wrong:** When the call to Umbraco fails, the page renders with an empty list and without `no-store`,
so the edge serves `/kalender` without events to every visitor until the TTL ends.

**Suggested change:** Set `Cache-Control: private, no-store` in the `catch`, as `artikler/index.astro` does, and
add a test that fails without it.

### 2. Nit: `getEvents` returns one event

`apps/frontend/src/lib/kalender.ts:17`

**What goes wrong:** The name says a list, so the next caller will loop over a single object.

**Suggested change:** Rename it to `getEvent`.
```

The title of a finding says what goes wrong, not what to do. Give the place as `path:line` from the root of the
repository, on a line of its own. For a Question, write **What I could not check:** and **What to confirm:** instead.

In a review after fixes, list the earlier findings first, by their number and with "fixed" or what is still wrong,
before any new findings.
