---
name: pre-public-audit
description: >-
  Runs the complete pre-launch security, secret-history, WDPA licence,
  dependency, Firestore Security Rules, and clean-wording audit before flipping
  the private GitHub repository to public on submission day. Use on freeze day
  before making the repository public.
---

# Pre-Public Launch Security & Hygiene Audit

Run this full audit **before** the human lead flips the GitHub repository from private to public.

## 1. Full Git History Secret Scan
- Run `gitleaks detect --source . --verbose` (or `gitleaks git .`) across the entire commit history.
- Verify `.env`, `.env.local`, `*.pem`, `*.key`, and `*service-account*.json` have **never** appeared in git history (`git log --all --full-history -- "**/.env*" "*.pem" "*.key" "*service-account*.json"` must return empty).

## 2. WDPA Licence & GIS Data Check
- Verify `git ls-files backend/data` returns ONLY `backend/data/README.md` (and/or `.gitkeep`).
- Verify git history contains zero `.shp`, `.fgb`, `.gpkg`, or WDPA files (`git log --all --stat -- "backend/data/"` shows only `README.md`/`.gitkeep`).

## 3. Clean Wording & Zero AI Attribution Check
- Scan all tracked files and commit history (`git log --all --format="%H %s %b"`) using the forbidden patterns in `.githooks/commit-msg` to verify:
  - Zero forbidden event names
  - Zero AI attribution trailers or build-tool names (`Co-Authored-By`, `Generated with`, etc.)
  - Zero hardcoded `"Canopied"` / `"Atlas"` outside `brand.ts` / `config.py`
  - Zero long dashes (`U+2013`, `U+2014`) or emoji in `frontend/src` & `frontend/messages`.

## 4. Security & Dependency Checks
- Run `pnpm --dir frontend audit` and `pip-audit` (if installed) and report any high/critical vulnerabilities (do NOT auto-fix without human review).
- Verify `firestore.rules` enforces `request.auth != null && request.auth.uid == tenant_uid` and denies direct client writes to `batches` and `annual_ledger`.
- Confirm cross-tenant isolation tests and NIC PII masking tests pass (`AUTH_MODE=test pytest backend/tests`).
- Confirm CORS allow-list, security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`), and no open auth redirects.

## 5. Human-Only Final Sign-Off Reminders
Report a clear pass/fail table to the lead and remind them of the human-only steps (FRD §12.3):
- Firebase Authorized Domains include live App Hosting URL
- Gemini & Firebase API key restrictions + GCP Billing Budget Alert active
- Cloud Run set to `--min-instances=1 --max-instances=2` for judging window
- Human manually flips GitHub repo to Public only after every check above is PASS.
