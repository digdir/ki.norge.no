---
name: independent-review
description: Have a ki.norge.no change reviewed by reviewers that have not seen your work, fix what holds, and repeat until a review meets the bar in REVIEW.md. Use when the checks pass, before you open a pull request, and before you push fixes to an open one.
---

# Independent review before a pull request

You know why you wrote the code as you did, so you read past what a reviewer catches. A reviewer that knows only the
change, its issue and the repository does not. Review rounds with such reviewers, before the pull request, find what
the team's reviewers would otherwise find after it.

## When

- When the checks `AGENTS.md` lists pass, before `gh pr create`.
- Before you push fixes to an open pull request, such as answers to review comments.
- For every change. A change to text only gets one reviewer on the whole change, and no review command or reviewer
  who tries to break it. Docs, `AGENTS.md`, `REVIEW.md`, and an agent's instructions and skills count as text. Code,
  config, the schema, and an agent's manifests, scripts and `Dockerfile` do not.

## A round

1. **Start fresh reviewers.** A subagent, such as Claude Code's `general-purpose` agent, or on a harness without
   subagents a new session, such as `claude -p` or `codex exec`. Never review in the session that wrote the code. Give
   a reviewer none of your reasoning, your summary of the change or the findings you fixed: a reviewer handed a
   conclusion tends to confirm it. The person's own words for the task are not your summary.

   The pull request's description and the commit messages are your summary too, so the reviewer reads them last. A
   reviewer who first reads that "the server checks match Umbraco's" checks that they match. It doesn't look for what
   breaks.
2. **Brief each reviewer with only this:**
   - the worktree, the branch and the diff, as `git diff origin/main...HEAD`;
   - what the change is for: the issue, or when there is none, the task as the person gave it, in their words, and
     the pull request when there is one;
   - to review the code and form its own view first, and only then read the pull request's description and the docs
     the change touches, to check that they match the code;
   - to read `AGENTS.md` and `REVIEW.md` in full, and follow `REVIEW.md`: its bar for a finding, its severities, at
     most three Nits, and its format;
   - to back each finding with a test or a command where it can, and to look for what goes wrong before it decides
     that nothing does;
   - to read only: no edits, commits, pushes or comments, no servers on the ports you use, such as Astro's `4321` and
     `4331` and Umbraco's `5000` and `43451`, and to remove the build output it makes;
   - to leave the worktree as it is for the other reviewers, who work in it at the same time: no scratch files in
     it, no installing or restoring packages, and no copy of the worktree whose `node_modules` links to this one's.
     Deleting such a copy breaks the worktree;
   - what you have declined, with the reason, so that it is not raised again, as `REVIEW.md` asks;
   - its scope, as below, and that it reviews the whole change, not only what changed since an earlier round, so
     `REVIEW.md`'s "A review after fixes" does not apply to it.
3. **Choose the scope.** A change to one part, one of the folders in the table in `AGENTS.md`, gets one reviewer on
   the whole change. A change to several parts, such as the CMS and the frontend, gets in every round one reviewer per
   part and one on the whole change, run in parallel. Tell the one on the whole change to look at what crosses the
   parts: that both sides agree on the same rule, that content shown on other pages gets its purge in `AlsoShownOn`
   and its route in `shared/content-routes.json`, what `cache-kinorgeportal` keeps at the edge and for how long, what
   `cms-kinorgeportal` lets through to the Delivery API, and the order of deploys.

   **Add a reviewer who tries to break the change** in every round, when the change adds or changes code that takes
   input or depends on something that can fail. Examples are an endpoint, a form, a secret, a variable, a binding or an
   outside service. Name the files. Ask it to try each input and dependency when it is missing, empty, malformed, huge,
   repeated or hostile, or when it throws an error. That includes:
   - each field and file;
   - each variable and secret, also the value `0`, and one empty or mistyped key in a list of keys;
   - each binding or service failing, such as D1, Turnstile, Umbraco or Elasticsearch;
   - code that depends on the time, at a boundary such as an expiry, the end of an hour or a time zone;
   - requests that arrive at the same time.

   Ask it to look for:
   - errors the caller can't handle, such as a bare 500;
   - limits that get used up without doing their job;
   - one request that uses up the memory or the CPU;
   - injection, such as into an email header;
   - places where the browser and the server disagree.

   **Also run the harness's own review command** in every round, if the harness has one. It works differently from
   the reviewers, so it finds other things. Run it:
   - in a new session, started in the worktree. Never run it in the session that wrote the code, or in a fork of it;
   - at a fixed level, so that the rounds are alike. On Claude Code:
     `claude -p "/code-review high <branch or pull request number>"`;
   - without a permission flag. It can then read the code and use `git`, but it can't run tests or other commands.

   Check its findings like the others, by running what settles them. Judge them by the bar in `REVIEW.md`, not by
   the command's own.
4. **Check each finding before you act on it,** as `REVIEW.md` asks of the reviewer: read the code it depends on, and
   run the test or the page that settles it. A reviewer can be wrong, and sounds as sure either way.
   - It holds: fix it at the root cause, with a test where `REVIEW.md` asks for one, and run the checks again.
   - It does not hold, or the problem was there before the change: decline it, and keep the reason.
   - A Question you cannot settle, or a choice that is the person's to make, such as the schema: ask them.
5. **Commit the fixes,** and start the next round with new reviewers.

## When to stop

What counts is what holds when you have checked it, not what the reviewers report.

- **Done:** a round in which no Important finding and no Question holds: you have declined each with a reason you
  checked, or the person has answered it. Fix the Nits you agree with. A Nit alone does not need another round.
- **Stuck:** after four rounds in which an Important finding or a Question still held, stop and tell the person what
  keeps coming back. That is most often a design problem, which `REVIEW.md` asks to fix in the design rather than one
  symptom at a time.

Each round reviews the whole change again, since fresh reviewers know nothing of the rounds before. Give them what you
have declined, so that a finding you checked does not keep a round from being done.

## In the pull request

Say under a heading `Review` how many rounds ran and with which scopes, what was fixed, and what was declined and why.
The team's reviewers then know what has been looked at, and do not raise a declined finding without the reason.
