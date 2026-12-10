---
name: next-slice
description: >-
  Executes one vertical slice of the Canopied build plan end to end: reads
  docs/HANDOVER.md and docs/MILESTONES.md, creates or resumes the feature branch
  off develop, builds and verifies against the Done Gate, runs the parallel
  blind review workflow, opens/merges the PR into develop when green, writes a
  per-slice handover file, and outputs a concise phone-readable status report.
  Use when the user asks to run next-slice, continue the next milestone, or
  start a fresh Builder shift.
---

# Next-Slice Autonomous Execution Loop

Run **one vertical slice per fresh Builder conversation** so context stays sharp and quota stays efficient.

## Step 1: Orient (Read Before Writing Any Code)
1. Read `docs/HANDOVER.md`, the latest file it points to in `docs/handover/`, `docs/product-decisions.md`, and `docs/MILESTONES.md`.
2. Check current branch and git state (`git status`, `git branch --show-current`).
3. If the user said `dry-run`, summarize the current status, next GitHub Issue, and schedule status (`On track` or `X hrs behind`) and **stop without editing files**.
4. Otherwise, confirm the next open slice/issue from `docs/MILESTONES.md` (and `gh issue view <N>` if authenticated) and read ONLY the relevant sections of `docs/FRD.md` (especially §4.4 acceptance criteria).
5. Respect the **Feature Freeze (Thu 10 Dec 2026, 12:00 PM)**: after freeze, accept bug fixes and polish only.

## Step 2: Branch Off Up-to-Date `develop`
1. If starting a new slice:
   - `git checkout develop; git pull origin develop`
   - `git checkout -b feat/<issue-num>-<short-slug>` (or `fix/<issue-num>-<short-slug>`)
2. If resuming an existing feature branch, stay on that branch and confirm `git status` is clean.

## Step 3: Build & Verify Against Exact Done Gate
1. If touching UI files, load `.agents/skills/ui-standards/SKILL.md` first.
2. Implement the slice cleanly, following modular boundaries (`frontend/src/lib/`, `backend/app/domain/`, single `ai_gateway.py` & `satellite_gateway.py`).
3. **Autonomous Decision Rule:** If a minor implementation detail is unspecified, pick the smallest FRD-aligned, easiest-to-undo option, record it under `"Auto-decided, pending review"` in your slice handover file, and keep moving. NEVER improvise on security, auth, tenant isolation, secrets, or hard rules.
4. Run every applicable Done Gate check and capture the exact output:
   - Backend: `ruff check backend` and `AUTH_MODE=test pytest backend/tests`
   - Frontend (if present): `pnpm --dir frontend lint`, `pnpm --dir frontend typecheck`, `pnpm --dir frontend build`
   - Hygiene: `git ls-files backend/data` (must contain only `README.md`/`.gitkeep`)
   - UI screens changed: run `.agents/skills/design-check/SKILL.md` at `390x844` and `1440x900`.

## Step 4: Blind Read-Only Review (Max 2 Fix Rounds)
1. Run `run_workflow` with `ScriptPath` set to `.agents/skills/next-slice/scripts/review_gate.py`, passing `Args` with:
   - `issue_num`, `slice_title`, `frd_sections`, `diff_summary`, `check_outputs`, `screenshot_paths` (if UI changed).
2. If verdict is `FAIL`, fix every `must_fix` item, re-run the Done Gate, and run Round 2 of `review_gate.py`.
3. Hard cap: **at most 2 review rounds**.
   - Security, auth, tenant isolation, PII, or hard-rule `must_fix` findings **always block merge** — stop and report to the human if unresolved after Round 2.
   - Non-security disagreements after Round 2: take the safer option, document both views in the slice handover, and continue.

## Step 5: Commit, Push, PR & Auto-Merge into `develop`
1. Write the slice handover file at `docs/handover/YYYY-MM-DD-<issue>-<slug>.md` (include Done, Checks Run, Review Outcome, `"Auto-decided, pending review"`, Proposed Spec/FRD Changes, and Exact Next Step).
2. Write commit message to `.commit-msg.tmp` (UTF-8, Conventional Commit referencing `(#<issue>)`, zero AI attribution, zero forbidden terms), run `git commit -F .commit-msg.tmp`, then delete `.commit-msg.tmp`.
3. Push the feature branch (`git push -u origin feat/<issue>-<slug>`). NEVER push `main`.
4. Open PR targeting `develop` with `Closes #<issue>` in the body via `gh pr create --base develop ...`.
5. Wait for GitHub Actions CI (`gh pr checks <pr> --watch`). Once CI is green AND blind review passed:
   - Merge via `gh pr merge <pr> --squash` (keep merged feature branches; verify target is `develop`, NEVER `main`).
   - Switch to `develop`, pull, update the 10-line pointer `docs/HANDOVER.md` to point to the newly merged slice handover file, commit & push `develop`.

## Step 6: Mandatory Phone-Readable Status Report
Keep the final reply short, scannable on a phone, with **no code blocks** and **no long file lists**. First line MUST compare progress against `docs/MILESTONES.md`:

- **Schedule:** `On track` OR `X hrs behind (cut-line impact: ...)`
- **Done:** Slice/PR merged & issue closed (`#N`)
- **Verified:** Exact commands passed (`ruff`, `pytest`, `pnpm lint/typecheck/build`, `browser` viewports)
- **Pending Review:** Any `"Auto-decided, pending review"` or `docs/design-deviations.md` items
- **Next:** Exact next GitHub Issue (`#N+1`) and merge-by deadline
