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
- For every change to code, config, the schema or the agent definitions. A change to text only, such as docs, gets
  one reviewer on the whole change.

## A round

1. **Start fresh reviewers.** A subagent, such as Claude Code's `general-purpose` agent, or on a harness without
   subagents a new session, such as `claude -p` or `codex exec`. Never review in the session that wrote the code. Give
   a reviewer none of your reasoning, your summary of the change or the findings of earlier rounds: a reviewer handed
   a conclusion tends to confirm it.
2. **Brief each reviewer with only this:**
   - the worktree, the branch and the diff, as `git diff origin/main...HEAD`;
   - the issue, and the pull request when there is one, for what the change is for;
   - to read `AGENTS.md` and `REVIEW.md` in full, and follow `REVIEW.md`: its bar for a finding, its severities, at
     most three Nits, and its format;
   - to read only: no edits, commits, pushes or comments, no servers on the ports you use, and to remove the build
     output it makes;
   - what you have declined, with the reason, so that it is not raised again, as `REVIEW.md` asks;
   - its scope, as below.
3. **Choose the scope.** A change to one part gets one reviewer on the whole change. A change to several parts, such
   as the CMS and the frontend, gets one reviewer per part, run in parallel. The last round then adds one reviewer on
   the whole change, told to look at what crosses the parts: that both sides agree on the same rule, cache purge, what
   is cached at the edge and for how long, and the order of deploys.
4. **Check each finding before you act on it,** as `REVIEW.md` asks of the reviewer: read the code it depends on, and
   run the test or the page that settles it. A reviewer can be wrong, and sounds as sure either way.
   - It holds: fix it at the root cause, with a test where `REVIEW.md` asks for one, and run the checks again.
   - It does not hold, or the problem was there before the change: decline it, and keep the reason.
   - A Question you cannot settle, or a choice that is the person's to make, such as the schema: ask them.
5. **Commit the fixes,** and start the next round with new reviewers.

## When to stop

- **Done:** a round of fresh reviewers on the whole change gives no Important finding and no Question. Fix the Nits
  you agree with. A Nit alone does not need another round.
- **Stuck:** when four rounds still give Important findings, stop and tell the person what keeps coming back. That is
  most often a design problem, which `REVIEW.md` asks to fix in the design rather than one symptom at a time.

Each round reviews the whole change again, since fresh reviewers know nothing of the rounds before.

## In the pull request

Say under a heading `Review` how many rounds ran and with which scopes, what was fixed, and what was declined and why.
The team's reviewers then know what has been looked at, and do not raise a declined finding without the reason.
