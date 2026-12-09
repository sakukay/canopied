# Slice Handover - Issue #39 (UI Redesign Slice 4 - Website Pages & TEXT-CHANGES Audit)

Date: 2026-12-09
Branch: `feat/39-website-pages`
Target: `develop` (Closes #39)

## Summary of Changes

### Shared Website Chrome & Styling
- `frontend/src/components/site/SiteHeader.tsx`, `SiteFooter.tsx`, `SiteShell.tsx`: Implemented sticky frosted website header (`LogoMark`, `Plot Check`, `Forest Watch`, `Contact us`, `LanguageProvider` globe pill, auth-aware `Sign in` / `Open Forest Watch`, mobile menu), 4-column dark footer with language toggle and attributions, and `.rv` intersection-reveal wrapper (`body.site`).
- `frontend/src/styles/site.css`: Ported page-specific styles from `home.html`, `signin.html`, `how-it-works.html`, `accuracy.html`, and `contact.html` scoped cleanly inside `@layer components` (`signin-shell`, `site-how`, `site-accuracy`, `site-contact`).
- `frontend/public/img/`: Staged the 5 website editorial and satellite preview assets (`basemap.jpg`, `sat-clean-2020.jpg`, `sat-clean-today.jpg`, `rubber-tap.jpg`, `rubber-walk.jpg`).

### Website Routes & Auth Gate
- `/` (`frontend/src/app/page.tsx`, `HomePageClient.tsx`): Hero section with `Check my land` card-to-map grow transition, hero satellite card preview, statement band, `Plot Check` / `Forest Watch` audience doors, 3 trust fact cards, `30 Dec 2026` deadline band, and closing CTA pill.
- `/signin` & `WatchAuthGate.tsx` (`frontend/src/app/signin/page.tsx`, `frontend/src/components/watch/WatchAuthGate.tsx`): Restyled two-column sign-in and account creation screen with animated SVG polygon, cycling 3-step workflow cards, segmented `Sign in` / `Create account` toggle, `Organisation name` + `Organisation type` (`Exporter`, `Auditor`, `NGO`, `Government`) wired to `POST /api/v1/workspace/bootstrap`, Google sign-in workspace helper caption, and `authInFlightRef` guard ensuring `bootstrapWorkspace` completes before `/watch` redirect.
- `/how-it-works` (`frontend/src/app/how-it-works/page.tsx`, `HowItWorksPageClient.tsx`): Dedicated explainer page replacing the legacy modal (roadmap lines removed per `TEXT-CHANGES.md` #19), with 3-step Plot Check card, tabbed `Check` / `Review` / `Sign off` Forest Watch card, 3 verdict cards, and 4-slide privacy carousel.
- `/accuracy` (`frontend/src/app/accuracy/page.tsx`, `AccuracyPageClient.tsx`): Glowing `xl` `AssistantOrb` hero, two-lane `"Fixed rules decide"` vs. `"{assistant} helps"` diagram, 4 `"What {assistant} never does"` cards, live-hydrated `50/50` scorecard and 6-category carousel from `GET /api/v1/system/benchmark` with static fallback, limitations panel, and expandable technical breakdown table.
- `/contact` (`frontend/src/app/contact/page.tsx`, `ContactPageClient.tsx`): Audience cards (`Farmers and collectors` + `Exporters, officers and NGOs`) and `mailto:` CTA + address wired directly to `BRAND.contactEmail` (`canopied-support@googlegroups.com`).
- `/privacy` (`frontend/src/app/privacy/page.tsx`): Plain-language Sri Lanka PDPA (No. 9 of 2022) notice covering RAM-only photo processing, NIC/phone masking, 24-hour phone drafts, isolated organisation workspaces, and billed Gemini API usage.

### Legacy Cleanup, Metadata & Text Audit
- Deleted `frontend/src/components/layout/AppHeader.tsx`, `frontend/src/components/layout/HomeInfoTrigger.tsx`, and `frontend/src/components/ui/HowItWorksModal.tsx`.
- Updated `frontend/src/app/layout.tsx` (rendered `PwaServiceWorkerRegistrar` directly and removed `bg-canvas` override so `body.site` renders pure `#FFFFFF`), added `openGraph` metadata across all routes (`/`, `/signin`, `/how-it-works`, `/accuracy`, `/contact`, `/privacy`, `/check`, `/watch`), and updated rail links in `PlotCheckClient.tsx`, `ForestWatchClient.tsx`, `AppRail.tsx`, and `ShellPreviewClient.tsx`.
- Updated `frontend/messages/{en,si,ta}.json` nav labels (`Forest Watch`, `How it works`), created `docs/TEXT-CHANGES.md` (Section A 19 items + Section B string-by-string audit), and added `frontend/scripts/test-website-pages.mjs`.

## Auto-decided, pending review
- Auto-decided, pending review (1A - Issue #39): Used `"Supplier group"` on the `/` hero preview card and `"sample group"` on `/how-it-works` (instead of `"Supplier batch"` / `"sample batch"` in the raw prototype HTML) to stay consistent with `TEXT-CHANGES.md` #3 (`Batch -> Group`) and recorded this in `docs/TEXT-CHANGES.md` Section B.
- Auto-decided, pending review (2A - Issue #39): Retained `"Signs in or creates a new isolated workspace automatically."` below `Continue with Google` on `WatchAuthGate.tsx` to satisfy `docs/ui-redesign-plan.md` Section 2.2 and `test-camera-capture.mjs`.
- Auto-decided, pending review (3A - Issue #39): Updated `nav.supplyWatch` and `nav.howItWorks` in `frontend/messages/si.json` and `frontend/messages/ta.json` to match `en.json` (`Forest Watch` / `How it works`); marked for native-speaker review during Slice 5 (`#40`) locale migration.

## Proposed Spec / FRD Changes
- None.

## Verification

### Done Gate (Executed after final edit)
- `.venv\Scripts\ruff.exe check backend`: All checks passed (exit 0)
- `AUTH_MODE=test .venv\Scripts\pytest.exe backend/tests -q`: 105 passed in 36.58s (including 50/50 benchmark suite, exit 0)
- `pnpm --dir frontend lint`: No ESLint warnings or errors (exit 0)
- `pnpm --dir frontend typecheck`: passed (exit 0)
- `pnpm --dir frontend test`: 33 passed, 0 failed across 7 suites (exit 0)
- `pnpm --dir frontend build`: 13 static routes compiled cleanly (exit 0)
- `git ls-files backend/data`: `backend/data/README.md` only
- Copy and brand hygiene check: zero long dashes (`U+2013`/`U+2014`), zero emoji, zero hardcoded UI brand strings outside `brand.ts`

### Browser QA & Blind Review
- Verified side-by-side parity against `../design/ui-prototype/` across `1440x900`, `1280x800`, and `390x844` (0 horizontal overflow across all 6 website pages) and verified live `http://localhost:3000` with 0 console errors and 0 failed network requests on `/`, `/signin` (`Create account` tab), `/accuracy` (live `GET /api/v1/system/benchmark` HTTP 200), and `/check` (live `GET /api/v1/plot/nearby-reserves` HTTP 200 + `/how-it-works` and `/signin` rail links).
- Blind Review Round 1 flagged 1 `must_fix` race condition (`WatchAuthGate.tsx` `subscribeAuthState` redirect vs. `bootstrapWorkspace` on `/signin` `Create account`) and 3 `should_fix` polish items (`AccuracyPageClient.tsx` `Math.ceil` for non-zero error rates, consistent `signedIn ? "/watch" : "/signin"` CTA links, and `si.json`/`ta.json` nav wording). All fixes were applied, re-verified via the full Done Gate, and Blind Review Round 2 returned `PASS` (`0 must_fix`, `0 should_fix`) from both Code & FRD and Security & Privacy reviewers.

## Exact Next Step
- Run `next-slice` for **Issue #40** (UI Redesign Slice 5 - Unseen screens, essential storage banner, PDF printable layouts, and EN/SI/TA locale migration).
