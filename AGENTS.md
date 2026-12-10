# Canopied Engineering Constitution

**Precedence:** `AGENTS.md hard rules > docs/product-decisions.md > docs/FRD.md > .agents/skills/ui-standards/SKILL.md`  
**Stack:** Next.js App Router (TypeScript, Tailwind v4, PWA, Leaflet + Leaflet-Geoman, `pnpm`, Node 20+) | FastAPI (Python 3.12, Google ADK, Shapely/PyProj, GEE `SatelliteProvider`, Cloud Firestore, read-only SQLite FTS5) | Hosting: Firebase App Hosting + Cloud Run (`asia-south1`).  
**Feature Freeze:** Thu 10 Dec 2026, 12:00 PM. Zero new features after freeze.

## Folder Map & Modular Boundaries
- `frontend/src/config/brand.ts` - Single source of truth for configurable app/assistant names & tagline.
- `frontend/src/app/tokens.css` - Locked daylight-only hex tokens (`--color-*: initial`).
- `frontend/src/lib/` - UI-free typed API clients, IndexedDB offline queue, and domain helpers.
- `frontend/messages/{en,si,ta}.json` - Static i18n dictionaries for Tab 1 (`/check`).
- `backend/app/api/` -> `backend/app/domain/` (pure deterministic rules) -> `backend/app/db/` -> `backend/app/services/` (single `ai_gateway.py` & `satellite_gateway.py`).
- `backend/rule_packs/EUDR_SL_RUBBER_2026.json` - Pluggable rule constants & 8-case Verdict Decision Table.
- `backend/data/` - **GIT-IGNORED** local GIS data (HDX ADM4 + WDPA SL; never commit WDPA files).
- `docs/` - `FRD.md`, `product-decisions.md`, `MILESTONES.md`, `HANDOVER.md`, `handover/`, `design-reference/`, `design-deviations.md`, `architecture-decisions.md`.

## Non-Negotiable Hard Rules (Do Not Relitigate)
1. **100% Deterministic Verdicts & Math:** Python (`shapely`/`pyproj`) executes all geometry (`EPSG:4326`, 6 dec, `>=0.1 ha`, `>4 ha` polygon, blank-point 4 ha trap), `A-R-P` math, HDX ADM4 `STRtree`, WDPA overlap, RRISL yield zones (`<=1500` / `1500-2500` / `>2500`), and the 8-case Verdict Decision Table. LLMs NEVER compute math, invent GPS, soften a RED/AMBER verdict, or trigger sign-off/export.
2. **Firestore Multi-Tenant Isolation:** Persistent tenant state (`workspaces`, `batches`, `plots`, `annual_ledger`, `satellite_cache`, rate limits) lives in Cloud Firestore (`firestore.rules` cross-tenant deny). Read-only SQLite is ONLY for `kb_fts.db` (`eudr_kb_fts`). Signed `APPROVED` batches are immutable; workspace reset clears draft/demo data only.
3. **RAM-Only Photo Privacy & PII Masking:** All deed, permit, and field/drone photos stay strictly in `io.BytesIO` RAM and are discarded in `finally:`. Mask 9-digit/12-digit Sri Lankan NICs and phone numbers before any response or log. Never bundle scraped RDD citizen PDFs.
4. **Configurable Naming & Clean UI Copy:** NEVER hardcode `"Canopied"` or `"Atlas"` outside `brand.ts` / `config.py`. NEVER use long dashes (`U+2013`/`U+2014`) or emoji in UI strings or `messages/*.json`; use Lucide SVG icons only.
5. **External Model Config:** Read model IDs strictly from `.env` (`GEMINI_VISION_MODEL`, `GEMINI_EXPLAINER_MODEL`, `GEMINI_ATLAS_MODEL`); never hardcode model strings or retired 2.5 models.
6. **Zero Secrets, Zero Banned Wording, Zero AI Attribution:** Never read/print `.env*` or key files. Commits, PRs, docs, and comments must read as clean human product engineering with zero AI tool/model names, zero `Co-Authored-By` trailers, and zero forbidden event names.
7. **Protected Files:** Never edit `AGENTS.md`, `docs/FRD.md`, `docs/product-decisions.md`, `.agents/hooks/*`, or `.githooks/*` autonomously. Log proposed updates in your slice handover file under `docs/handover/`.

## Git, Branch & Merge Workflow
- Branches: `feat/<issue>-<slug>` or `fix/<issue>-<slug>` off up-to-date `develop`.
- Commits: Conventional Commits referencing `(#<issue>)`. Write multi-line commit messages to `.commit-msg.tmp` (UTF-8), run `git commit -F .commit-msg.tmp`, then delete `.commit-msg.tmp`.
- PRs: Target `develop` with `Closes #<issue>` in the body. Auto-merge via `gh pr merge --squash` (keep merged feature branches) ONLY when **both** GitHub Actions CI is green AND `blind-review` returns `"verdict": "PASS"`. **`main`, deploys, secrets, and repo visibility are strictly human-only.**
- Autonomous Decisions: Take the smallest FRD-aligned option, record it as `"Auto-decided, pending review"` in `docs/handover/YYYY-MM-DD-<issue>-<slug>.md`, and continue. Never park security, auth, tenant-isolation, or hard-rule issues.

## Exact Done Gate (Run Before Opening/Merging Any PR)
- Backend: `ruff check backend` and `AUTH_MODE=test pytest backend/tests` (including verdict table, NIC masking, cross-tenant isolation tests).
- Frontend (when present): `pnpm --dir frontend lint`, `pnpm --dir frontend typecheck`, `pnpm --dir frontend build`.
- Hygiene: `git ls-files backend/data` returns only `README.md`/`.gitkeep`; zero long dashes/emoji/hardcoded brand names in `frontend/src` & `frontend/messages`.
- Blind Review: Fresh read-only review via `.agents/skills/blind-review/SKILL.md` (max 2 fix rounds).

## Windows PowerShell 5.1 & Sandbox Rules
- **UTF-8 Safety:** Always edit files (especially Sinhala/Tamil `messages/{si,ta}.json`) via `edit_file` / `write_file`, NEVER PowerShell `Set-Content` or `>` redirection.
- **PowerShell 5.1:** No `&&` or `||`; use `;` and check `$LASTEXITCODE`.
- **Sandbox Exceptions:** Run `pnpm install`/`add`/`remove`/`dlx` with `BypassSandbox: true`; run `pnpm run`/`lint`/`typecheck`/`build`/`test` inside the sandbox. Start local dev servers meant for browser inspection with `BypassSandbox: true`.
- **Next.js Check:** Verify `git status` after Next.js scaffolding to ensure `AGENTS.md` was never overwritten.

## Skills (Load On Demand)
- `.agents/skills/next-slice/SKILL.md` - End-to-end slice loop, handover & phone status report.
- `.agents/skills/ui-standards/SKILL.md` - Complete visual tokens, PWA rules & 14-point design QA gate.
- `.agents/skills/blind-review/SKILL.md` - Read-only code, FRD, security & performance review rubric.
- `.agents/skills/design-check/SKILL.md` - Browser viewport verification (`390x844`, `1440x900`) & baseline diffing.
- `.agents/skills/pre-public-audit/SKILL.md` - Dec 10 launch audit (`gitleaks`, WDPA, security, wording).
