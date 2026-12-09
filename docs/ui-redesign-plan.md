# Canopied UI Redesign Plan

**Status:** Approved (Design Update 2, 2026-12-09) - Slices 1-4 (`#36`-`#39`) merged & approved; Slices 5 (`#40`) & 6 (`#41`) queued next
**Approved Decisions:**
1. **Design-system override:** Approved and logged in `docs/design-deviations.md` (Phosphor Light + `motion` + prototype CSS tokens + self-hosted Geist/Noto fonts).
2. **Contact page email:** Confirmed **`canopied-support@googlegroups.com`** (default on `BRAND.contactEmail` / `NEXT_PUBLIC_CONTACT_EMAIL`).
3. **Create Account `Organisation type`:** **3A** - keep `Organisation name` matching `signin.html` plus a compact matching `Organisation type` selector (`Exporter`, `Auditor`, `NGO`, `Government`).
4. **Essential storage & cookie banner:** **Yes** - include a clean, non-intrusive essential storage/cookie notice banner styled with prototype tokens alongside `/privacy`.
5. **Narrow desktop (`1280x800`) anti-overlap safeguard:** **Yes** - preserve `1440x900` parity while preventing `.batch-head` / `Map key` collisions at `1280x800`.
6. **Slice execution order & Cleanup Gate:** Slices 1-4 (`#36`-`#39`) are merged & approved. Every remaining slice enforces the Dead-Code & Legacy Cleanup Gate (removing `lucide-react`, temporary `/shell-preview`, orphan files, stale CSS, and stray `"Supply Watch"` text in Slice 5 `#40`).
**Visual Source of Truth:** `../design/ui-prototype/` (Design Update 2, 9 Dec 2026 - desktop and phone designs both final; external sibling folder outside this repository, read-only reference, never modified or deployed)  
**Target Desktop Verification Sizes:** `1440x900` and `1280x800` (side-by-side prototype vs. app screenshot parity)  
**Target Phone & Tablet Verification Sizes:** **100% phone visual match** with side-by-side prototype vs. app screenshots at **`360x740`**, **`375x667`**, and **`390x844`** for every screen and state, plus responsive zero-overflow verification across `360`-`430px` (`430x932`) and tablets (`768x1024` / `820x1180`) + Lighthouse PWA / Accessibility / Best Practices >= 90

---

## 1. Prototype-to-Live Screen & State Map

Every prototype screen and hash state maps to a live Next.js App Router route and modular React component(s), preserving 100% of existing API, Firestore, Google Earth Engine, Gemini, Firebase Auth, offline IndexedDB, and deterministic verdict wiring.

| # | Prototype File & State | Live Route | Live Component(s) | Live Wiring Preserved / Upgraded |
|---|---|---|---|---|
| 1 | `home.html` | `/` | `app/page.tsx`, `components/site/SiteShell.tsx`, `components/site/HomePageClient.tsx` | Links to `/check`, `/watch`, `/signin`, `/how-it-works`, `/accuracy`, `/contact`, `/privacy`; card-to-map grow transition; language switcher; live hero preview uses real imagery/assets |
| 2 | `signin.html` (Sign in & Create account) | `/signin` (and embedded auth gate on `/watch` when signed out) | `app/signin/page.tsx`, `components/watch/WatchAuthGate.tsx` | Live `signInWithEmail`, `createAccountWithEmail`, `signInWithGoogle`, `POST /api/v1/workspace/bootstrap` (`org_name` + `org_type`), redirect to `/watch` after auth |
| 3 | `how-it-works.html` | `/how-it-works` | `app/how-it-works/page.tsx`, `components/site/HowItWorksPageClient.tsx` | Replaces old `HowItWorksModal.tsx` pop-up (which could fail when signed out) and drops roadmap lines per `TEXT-CHANGES.md` #19 |
| 4 | `accuracy.html` | `/accuracy` | `app/accuracy/page.tsx`, `components/site/AccuracyPageClient.tsx` | Hydrates live 50/50 metrics and category breakdown from `GET /api/v1/system/benchmark` with clean static fallback; ready to display upcoming Sinhala/Tamil benchmark alongside 50/50 |
| 5 | `contact.html` | `/contact` | `app/contact/page.tsx`, `components/site/ContactPageClient.tsx` | Audience cards ("Farmers and collectors" + "Exporters, officers and NGOs") and `mailto:` button (address to confirm in Section 7) |
| 6 | `privacy.html` | `/privacy` | `app/privacy/page.tsx` | Full Sri Lanka PDPA No. 9 of 2022 plain-language privacy notice matching real server RAM-only photo handling, NIC/phone masking, 24-hr IndexedDB expiry, and isolated Firestore workspaces |
| 7 | `check.html` (Step 1: Plot) | `/check` | `app/check/page.tsx`, `components/check/PlotCheckClient.tsx`, `components/check/PlotMap.tsx` | Full-screen Esri satellite Leaflet + Leaflet-Geoman map, floating left rail, 3-size floating wizard panel (`normal` / `wide` / `min` tab), right map toolbar, GPS capture, draw polygon, KML/GeoJSON upload, live GN search (`GET /api/v1/plot/gn-search`), nearby WDPA reserves (`GET /api/v1/plot/nearby-reserves`) |
| 8 | `check.html#details` (Step 2: Land details) | `/check` (wizard step 2) | `PlotCheckClient.tsx`, `DeedUploadCard.tsx`, `MediaCaptureButtons.tsx`, `CameraCaptureModal.tsx` | Inline "Let Atlas fill this" bar (voice + camera/gallery), 3 legality tier radio cards, RAM-only deed upload (`POST /api/v1/plot/intake-document`), Atlas-filled highlight (`.atlas-filled` / `.low`), owner/A-R-P/district/GN/permit fields, offline save button |
| 9 | `check.html#checking` (Checking moment) | `/check` (auditing state) | `PlotCheckClient.tsx`, `components/check/CheckingScanOverlay.tsx` | Full-screen lime scan sweep over live satellite map + 5 sequential checklist steps driven live by SSE events from `POST /api/v1/plot/audit/stream` (fallback to `POST /api/v1/plot/audit`) |
| 10 | `check.html#report` (Step 3: Report) | `/check` (wizard step 3) | `VerdictResultPanel.tsx`, `lib/landReport.ts` | Verdict banner (Pass / Review / Block, zero raw `CASE_*` keys in UI), 4 KPI tiles, HDX location, live 2020 vs Today Sentinel-2 composites + Enlarge modal, RRISL yield, Fix Card / Form RC123 + Grama Niladhari checklist, WhatsApp share, `Download map file (.geojson)`, `Print / Save as PDF`, expandable 13-step trace |
| 11 | `check.html#saved` (Saved plots / offline) | `/check` (saved drawer) | `OfflineDraftQueueCard.tsx`, `lib/offlineQueue.ts` | IndexedDB offline drafts drawer opened from left rail (`Saved plots`), live online/offline status, sync single/all drafts, 24-hr expiry notice, 1-tap wipe with confirmation |
| 12 | `watch.html` (Forest map + plot list + detail) | `/watch` | `app/watch/page.tsx`, `components/watch/SupplyWatchClient.tsx` (refactored to `ForestWatchClient.tsx`), `WatchForestMap.tsx`, `PlotDetailPanel.tsx` | Full-screen live Esri satellite map, WDPA red reserve polygons + `Map key`, shared top-left group bar + top-center view tabs, 3-size left plot panel + right summary/alerts cards, hover KPI tooltip, click plot for detail with live Sentinel-2 2020 vs Today thumbnails, PDF/GeoJSON downloads, 13-step trace, "Remove from group", "Ask Atlas why" |
| 13 | `watch.html#add` (Add plot relay) | `/watch` (Add plot drawer) | `components/watch/AddPlotPanel.tsx` | Reuses live `PlotMap` controls (GPS, pin, draw, farmer `.geojson`, GN search), required fields (location, size ha with <= 4.00 ha pin guard, farmer/estate name), collapsible optional details, `Save and add another` + `Save and finish` wired to new backend append-plot endpoint |
| 14 | `watch.html#upload` (Multi-file upload) | `/watch` (Upload modal) | `components/watch/UploadPlotsModal.tsx`, `lib/batchUpload.ts` | Multi-file `.geojson`/`.json`/`.csv` picker merged into one group, expandable "Which columns?" reference, "Add to: This group / A new group", "Download sample CSV" |
| 15 | `watch.html#empty` (First visit empty state) | `/watch` (empty workspace) | `components/watch/EmptyWorkspaceModal.tsx` | Shown when a freshly signed-in workspace has 0 groups; lets user name a new group, upload files, add first plot, or load live sample groups |
| 16 | `watch.html#replanted` (Replanting amber review) | `/watch` (amber plot state) | `PlotDetailPanel.tsx` | Amber replanting banner, RAM-only field/drone photo inspection (`POST /api/v1/workspace/plot/{id}/inspect-photo` via camera or gallery), human `Confirm: this is replanting` action (`PATCH .../resolution`) |
| 17 | `watch.html#volume` (Volume checks) | `/watch` (Volume tab) | `components/watch/VolumeChecksView.tsx` | Blurred map backdrop (`body.work`), wide 2-column workspace + right "Plots on the map" mini-card, HS code & BOM preset selector, live formula line, animated count-up RRISL 3-zone gauge (`PATCH .../customs`), live `2026 yearly record` table (`GET /api/v1/workspace/ledger`), "Clear draft and sample records" (`POST /api/v1/workspace/reset`) |
| 18 | `watch.html#export` (Export & sign-off) | `/watch` (Export tab) | `components/watch/ExportSignOffView.tsx` | Blurred map backdrop + mini-map card, "Fix these first" red/amber blocker list linking back to plot detail, locked sign-off zone until 0 blockers remain, optional EU customs details, 3 human officer statements + officer name (`POST .../sign-off`) |
| 19 | `watch.html#approved` (Approved & locked group) | `/watch` (approved state across all 3 tabs) | `ForestWatchClient.tsx`, `VolumeChecksView.tsx`, `ExportSignOffView.tsx` | Dark locked banner across all 3 tabs, disabled Add/Upload/Delete/Rename/Resolution mutations, `EU TRACES file (.geojson)` (`GET .../export/traces`) + `Audit dossier` (`GET .../export/dossier`) |
| 20 | `watch.html#atlas` (Atlas right panel + voice overlay) | `/check` & `/watch` | `components/shell/AtlasPanel.tsx`, `AtlasComposer.tsx`, `AtlasMessageThread.tsx`, `components/shell/AtlasOrb.tsx` | Opened from rail orb or bottom map command bar; 4 orb states (`idle`, `thinking`, `listening`, `speaking`), normal/wide toggle, live multi-turn `POST /api/v1/atlas/assist` (JSON & RAM-only multipart audio/doc), live Web Speech API + `MediaRecorder` voice overlay, inline citations & expandable trace, server hard-block cards, "Earlier chats" drawer (`design only` badge) |

---

## 2. Complete List of Live Screens & States With NO Prototype Screen

Every live route, modal, error state, empty state, and export below has no prototype HTML file and will be restyled using the exact prototype tokens (`canopied.css` / `app.css` / `site.css`) and design-kit components (with screenshots attached in Slice 5 handover):

1. **Global App Error, 404, and Loading Boundaries:**
   - `frontend/src/app/not-found.tsx` (404 page with SiteShell header/footer + CTAs to `/check` and `/watch`)
   - `frontend/src/app/error.tsx` (client runtime error recovery panel with retry button)
   - `frontend/src/app/loading.tsx` (shimmer `.sk` skeleton shell)
2. **Authentication Edge States & Recovery (`WatchAuthGate` / `/signin`):**
   - Invalid credentials / account-exists / popup-closed / network error alerts (`.err` + calm `.verdict.block` banner)
   - Password reset flow (`sendPasswordResetEmail` inline toggle + confirmation toast)
   - Organisation type selector (`exporter`, `auditor`, `ngo`, `government`) alongside `Organisation name` on Create Account (already wired to `POST /api/v1/workspace/bootstrap`)
   - Google Sign-In note explaining new Google accounts automatically create an isolated workspace
   - Firebase-unconfigured local-dev fallback notice
3. **Camera & Media Capture Modal (`CameraCaptureModal.tsx` + `MediaCaptureButtons.tsx`):**
   - Live `getUserMedia` camera preview modal (front/back lens switch, capture, retake, confirm)
   - Permission denied & no-camera fallback banners guiding user to existing file/gallery upload
   - Non-blocking dual choice (`Take photo` + `Choose file / Gallery`) with zero `capture=` attribute traps
4. **Device Permission, Network, Quota & API Error States:**
   - GPS permission denied / timeout / unavailable guidance banner on `/check` and `/watch` Add Plot
   - Microphone permission denied & browser speech-API unsupported fallback (`MediaRecorder` RAM upload)
   - Global offline connectivity banner & offline-degraded warning when attempting live GEE / Atlas calls offline
   - Rate limit (`429`) and daily AI budget exceeded calm degraded notices (confirming deterministic map checks still work)
   - File upload validation errors (`> 5 MB`, unsupported MIME, invalid CSV/GeoJSON/KML syntax, `> 50` plots)
5. **Interactive Modals & Confirm Dialogs (`.modal`):**
   - **New group** dialog (free-text name input)
   - **Rename group** dialog (unapproved groups only)
   - **Delete draft group** confirm dialog (explains permanent removal of draft; blocked for `APPROVED`)
   - **Reset workspace** confirm dialog (explicitly notes signed `APPROVED` groups stay locked and safe)
   - **Delete all saved offline plots** confirm dialog (shared rural phone privacy wipe)
   - **Enlarged 2020 vs Today Satellite Comparison** modal (plus cloud-cover fallback / preview-unavailable empty state when Sentinel-2 tile is unavailable)
   - **Batch audit `PROCESSING` polling state** (live progress bar / percentage) and **`FAILED` batch retry state**
6. **Empty States Across Every List & Drawer:**
   - Plot Check `Saved plots` drawer with `0` offline drafts
   - Forest Watch plot list with `0` search/filter matches (with 1-click "Clear filters")
   - Forest Watch `Forest alerts` panel with `0` alerts ("No alerts in this group")
   - Forest Watch `2026 yearly record` table with `0` approved shipments yet
   - GN village search dropdown with `0` matching villages
   - Atlas safety hard-block refusal banner (`BLOCK_GPS_INVENTION`, `BLOCK_VERDICT_SOFTENING`, `BLOCK_SIGNOFF_EXPORT`) and off-topic gentle guidance card
7. **PWA Install Prompt & iOS Install Guide (`PwaSupport.tsx`):**
   - Restyled install banner + iOS Share-to-Home-Screen hint sheet using prototype `.panel`, `.btn-lime`, and `.icon-btn` tokens
8. **Printable & PDF Document Layouts (`frontend/src/lib/landReport.ts`):**
   - Plot Check **Land Report Summary** (`Print / Save as PDF`, removing confusing `.html` download buttons)
   - Plot Check **Fix Card** (`Print / Save Fix Card (PDF)`)
   - Plot Check **Form RC123 & Grama Niladhari Checklist** (`Print / Save Form RC123 (PDF)`)
   - Forest Watch **Individual Smallholder Plot Report** (`Print / Save Plot Report (PDF)`)
   - Forest Watch **Summary for Forest Dept and RDD** (anonymized reserve-proximity & clearing report, zero personal data, Copy + `Print / Save as PDF`)
   - Forest Watch **Signed Batch EUDR Compliance Audit Report** (formatted multi-section print/PDF replacing bare `window.print()`, with batch summary, SHA-256 hash, human officer sign-off details, plot verification table, and RRISL yield summary)
   - *(All 6 printable layouts restyled with Geist / Noto Sans fonts, `#123524` header, `#C9F24B` accent rule, `#11784C` / `#A86400` / `#C1352A` verdict chips, and human-readable rule labels - zero raw `CASE_*` keys.)*

---

## 3. Design-Kit Components to Create

All tokens and base stylesheets will be ported verbatim from `../design/ui-prototype/assets/` (`canopied.css`, `app.css`, `site.css`) plus self-hosted fonts copied from `../design/ui-prototype/vendor/fonts/` into `frontend/public/fonts/` (`Geist` variable + `Noto Sans Sinhala` 400-700 + `Noto Sans Tamil` 400-700).

**Packages to add (`frontend/package.json`):**
- `@phosphor-icons/react` (Light weight default, Fill for status icons, Regular for small button arrows)
- `motion` (`motion/react` — honoring `prefers-reduced-motion` and exact tokens: `150ms` / `260ms` / `420ms`, `cubic-bezier(.22,1,.36,1)`, `cubic-bezier(.34,1.32,.5,1)`, `40-90ms` stagger)

**Reusable Design-Kit & App-Shell Modules (`frontend/src/components/kit/` & `frontend/src/components/shell/`):**
1. `frontend/src/styles/canopied.css`, `app.css`, `site.css` — exact ported CSS custom properties, classes, typography, buttons, fields, chips, panels, glass utilities, scrollbars, and animations (imported via `app/globals.css`, keeping Tailwind v4 compatibility without letting Tailwind defaults override prototype values).
2. `components/kit/LogoMark.tsx` — exact Canopied canopy SVG mark inside `.logo-mark` (`#123524` badge + `#C9F24B` canopy), reading app name from `BRAND.appName`.
3. `components/kit/Button.tsx` — `.btn` variants (`lime`, `dark`, `line`, `ghost`, `danger`), sizes (`sm`, `md`, `lg`, `block`), `.btn-split` two-part pill with rotating/nudging `.bi` circle, and `.icon-btn` (`flat`, `sm`).
4. `components/kit/Chip.tsx` — `.chip`, status chips (`.st-pass`, `.st-review`, `.st-block`), `.chip-lime`, `.chip-dark`, `.dot`, `.design-only`.
5. `components/kit/Field.tsx` — soft-filled `.field` + `.input` (with leading adornments, validation `.ok` / `.bad`, `.atlas-filled`, `.low`, `.fill-badge`, password eye toggle, `.check` custom checkbox, `15px` desktop / `16px` mobile).
6. `components/kit/SegmentedControl.tsx` — `.seg` (`light`, `white`, `dark`) with Motion/spring sliding lime `.ind` indicator and `ResizeObserver` repositioning.
7. `components/kit/Panel.tsx`, `usePanelSize.ts`, & `useBottomSheet.ts` (Update 2) — floating `.panel` with `.psz` three-size controls (`normal`, `wide`, `min` collapsed `.ptab` pill), persisted per panel key in `localStorage`, plus exact `C.sheet` phone bottom-sheet helper (`.sh-handle`, 3 snap heights `peek` / `half` / `full`, pointer-capture drag, swipe velocity threshold `0.5`, tap-to-step, `data-snap`, resize/media-query listeners) below `760px`.
8. `components/kit/Tile.tsx` — `.tile` metric tile + `CountUpNumber.tsx` (animated tabular-num count-up respecting `prefers-reduced-motion`).
9. `components/kit/PopoverMenu.tsx` & `DialogModal.tsx` & `ToastProvider.tsx` — `.menu` anchored popovers with exact Update 2 `C.menu` keep-on-screen viewport clamping (`>= 12px` from all 4 edges + `maxWidth: calc(100vw - 24px)` after measuring rendered bounds), accessible `.modal` dialogs with backdrop & Escape/focus handling, and global `.toast` notifications (`role="status"`).
10. `components/kit/MotionPrimitives.tsx` — `StaggerGroup`, `ScrollReveal` (`.rv`), and `SkeletonBlock` (`.sk`) matching prototype durations, easings, and `40-90ms` staggers.
11. `components/shell/AppRail.tsx` — shared left floating rail (`72px` collapsed / `244px` expanded, persisted in `localStorage`), tooltips, divider, Atlas orb slot at bottom above Sign in / user initials avatar, plus mobile top-right Atlas + Menu triggers.
12. `components/shell/AtlasOrb.tsx` — exact `.orb` CSS (`#E3FED1`, `#C7FBB8`, `#AEF5AB` soft blurred drifting layers, sizes `xs` / `sm` / `md` / `xl`, `data-state="idle|thinking|listening|speaking"`).
13. `components/shell/AtlasPanel.tsx` — right-side docked panel (`420px` / `760px` wide; bottom sheet `92dvh` on phones), live multi-turn chat, animated working steps, inline citations & trace accordion, voice overlay (Web Speech API + RAM-only `MediaRecorder`), file/photo attach, and `Earlier chats` (`design only`) drawer.
14. `components/site/SiteHeader.tsx` & `SiteFooter.tsx` — sticky frosted website header (`logo`, `Plot Check`, `Forest Watch`, `Contact us`, global `EN | සිංහල | தமிழ்` globe pill, `Sign in` / `Open Forest Watch`, responsive menu) and 4-column dark footer with language toggle.
15. `components/i18n/LanguageProvider.tsx` — single shared global language context (`en` / `si` / `ta`) synced to `localStorage`, updating `<html lang>` for `1.65` Sinhala/Tamil line-height, driving website header, footer, rail, Plot Check, and Forest Watch together.
16. `lib/humanLabels.ts` — maps all 8 internal `rule_id` values (e.g., `CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW`) and ADK/Atlas tool names to plain human-readable labels in EN/SI/TA (keeping raw `rule_id` inside machine-readable `.geojson` exports only).

---

## 4. Forest Watch Blueprint Items (`HANDOVER.md` Section 6) & Backend Wiring

| Blueprint Item | Frontend Surface | Backend Piece Used | Status |
|---|---|---|---|
| **Group bar: New group, Rename, Delete draft (blocked when approved)** | Top-left group bar + `⋯` menu + New/Rename/Delete modals | **Additive backend endpoints needed (Slice 3):** `POST /api/v1/workspace/batches` (create empty draft group), `PATCH /api/v1/workspace/batch/{id}` (rename draft, `409` on `APPROVED`), `DELETE /api/v1/workspace/batch/{id}` (delete draft, `409` on `APPROVED`) + matching `FirestoreRepository` methods & tests | New small endpoints (Firestore-isolated, immutable `APPROVED` guard) |
| **Reset workspace (keeps approved groups)** | `⋯` menu + Volume tab reset button + confirm modal | **Existing:** `POST /api/v1/workspace/reset` (`reset_workspace_drafts`) | Already wired |
| **Download sample CSV** | `⋯` menu + Upload modal | Client-generated UTF-8 CSV template matching `parseCsvToFeatures` columns (`lat`, `lon`, `area_ha`, `owner_name`, `plot_ref`, `district`, `gn_division`, `permit_code`, `legality_tier`, `deed_arp`, `allocated_mass_kg`) | Frontend only |
| **Add plot relay (location, size ha, required farmer/estate name; <= 4.00 ha pin guard; Save & add another / Save & finish)** | `AddPlotPanel.tsx` reusing live `PlotMap` + `GET /api/v1/plot/gn-search` | **Additive backend endpoint needed (Slice 3):** `POST /api/v1/workspace/batch/{id}/plots` (append 1+ plots to an unapproved group, enforce `<= 50` total plots, run full deterministic audit + KPI recomputation, `409` on `APPROVED`) | New small endpoint reusing existing batch audit runner |
| **Multi-file upload merged into one group + "Add to: this group / a new group"** | `UploadPlotsModal.tsx` + `lib/batchUpload.ts` (`multiple` file input merging `.geojson`/`.json`/`.csv` features) | `A new group` -> **Existing** `POST /api/v1/workspace/batch/audit`; `This group` -> **New** `POST /api/v1/workspace/batch/{id}/plots` | Existing + new append endpoint |
| **Full farmer/estate name in Forest Watch (`TEXT-CHANGES.md` #11)** | Plot cards, Plot detail, Add plot form (`owner_name` required) | Verify `backend/app/api/v1/workspace.py` stores/returns full `owner_name` inside the tenant's private workspace while still masking NICs & phones and keeping names out of Watchdog & EU TRACES exports | Minor backend check/update |
| **Plot report PDF & `.geojson` download in plot detail** | `PlotDetailPanel.tsx` buttons | Frontend `lib/landReport.ts` using live plot record from `GET /api/v1/workspace/batches/{id}` | Frontend only |
| **Remove from group & Confirm replanting + RAM field photo** | `PlotDetailPanel.tsx` | **Existing:** `PATCH /api/v1/workspace/batch/{id}/plots/{plot_id}/resolution` & `POST /api/v1/workspace/plot/{id}/inspect-photo` | Already wired |
| **Map key + high-contrast polygons + WDPA overlay** | `WatchForestMap.tsx` & `PlotMap.tsx` | **Existing:** `GET /api/v1/workspace/batch/{id}/reserves` & `GET /api/v1/plot/nearby-reserves` | Already wired |
| **Summary for Forest Dept and RDD (no personal data, Copy, Print/PDF)** | Forest alerts panel / Watchdog summary sheet | **Existing:** `POST /api/v1/workspace/watchdog/sweep` (already anonymizes farmer names, NICs, prices) + printable PDF formatter in `lib/landReport.ts` | Already wired + PDF view |
| **Export lock until 0 red/unresolved amber + sign-off + approved banner on all tabs** | `ExportSignOffView.tsx` + shared `.lockbar` across all 3 tabs | **Existing:** `POST /api/v1/workspace/batch/{id}/sign-off`, `GET .../export/traces`, `GET .../export/dossier` | Already wired |
| **Volume formula line + animated RRISL gauge + `2026 yearly record`** | `VolumeChecksView.tsx` | **Existing:** `PATCH /api/v1/workspace/batch/{id}/customs` + `GET /api/v1/workspace/ledger?year=2026` | Already wired |
| **Headline metric: "Inside protected forest"** | Right summary KPI card | Derived deterministically from live batch plots (`wdpa_overlap === true` summed hectares) instead of contradicting `0.00 ha cleared` | Frontend calculation on live data |
| **Proposed / Design-only items** | Prev/next plot stepper (`proposed`), Atlas `Earlier chats` (`design only`), Account `Profile and organisation` (`design only`) | Prev/next plot stepper is pure client-side selection over active group plots (kept with subtle `proposed` badge if requested, or clean live control); `Earlier chats` & `Profile and organisation` render the exact look with `design only` tag | Design-only look per Section 6 |

---

## 5. Slice Order & Verification Gate

Execution strictly follows the required 6-slice build sequence, with **one small prerequisite/coordination note**: Issue `#35` (Atlas Intelligence backend fix: `.env.example` Gemini 3 model IDs, relaxed off-topic gate, grounded app workflow guide, `422` validation) is pure backend and should merge either right before Slice 1 or alongside Slice 1 so live Atlas replies inside the new Atlas panel are already sharp.

| Slice | Branch / Status | Deliverables & Verification |
|---|---|---|
| **Slice 1 (`#36`)** | `feat/36-design-kit-and-shell` **(Merged & Approved)** | Self-hosted fonts (`Geist`, `Noto Sans Sinhala`, `Noto Sans Tamil`), ported `canopied.css` / `app.css` / `site.css`, `@phosphor-icons/react` + `motion`, design kit, `LanguageProvider`, `AppRail`, `AssistantOrb`, live-wired `AssistantPanel`, `humanLabels.ts`. *(Update 2 follow-ups: `C.menu` edge-clamping in `#40`; `C.sheet` helper & phone CSS in `#41`.)* |
| **Slice 2 (`#37`)** | `feat/37-plot-check-redesign` **(Merged & Approved)** | Complete `/check` 3-step floating wizard over full-screen Esri satellite `PlotMap`, high-contrast polygons, Step 1-3 + SSE checking scan + `Saved plots` offline drawer. *(Update 2 follow-ups: 56px `.mbar` top bar, `C.sheet` on `.wz`, tracking single-row `.mtools`, and `check.html` phone CSS in `#41`.)* |
| **Slice 3 (`#38`)** | `feat/38-forest-watch-redesign` **(Merged & Approved)** | 4 additive backend group/plot endpoints + full workspace `owner_name` preservation + complete `/watch` Forest Watch UI (group bar, 3-size plot panel & detail, Add plot relay, multi-file upload, Volume checks, Export lock & sign-off, Summary for Forest Dept & RDD). *(Update 2 follow-ups: 4 minor desktop/a11y items in `#40`; 56px phone `.batch-head` top bar, `.mnav` bottom nav, `C.sheet` on `.lp`, compact cards, and `watch.html` phone CSS in `#41`.)* |
| **Slice 4 (`#39`)** | `feat/39-website-pages` **(Merged & Approved)** | `SiteHeader` + `SiteFooter` + all 6 website routes (`/`, `/signin`, `/how-it-works`, `/accuracy`, `/contact`, `/privacy`) + `docs/TEXT-CHANGES.md` Section B audit table. *(Update 2 follow-ups: Row 20 wording in `#40`; `site.css` phone blocks + `home.html` one-row hero buttons & deadline card in `#41`.)* |
| **Slice 5 (`#40`)** | `feat/40-unseen-screens-and-print` **(Next Up)** | All Section 2 unseen screens & states (`not-found.tsx`, `error.tsx`, `loading.tsx`, auth recovery, `CameraCaptureModal`, GPS/mic/offline/quota alerts, confirm dialogs, empty states, `PwaSupport`), Essential Storage & Cookies Notice Banner, all **6** printable/PDF layouts in `landReport.ts`, complete EN/SI/TA locale migration (marking SI/TA drafts for native review), `#38` frontend polish items, **Update 2 all-size fixes** (`PopoverMenu.tsx` exact `C.menu` 12px edge-clamping + `HowItWorksPageClient.tsx` / `docs/TEXT-CHANGES.md` Row 20 wording), and Final Dead-Code & Legacy Cleanup Audit (remove `lucide-react`, `/shell-preview`, orphan files, stale CSS, stray `"Supply Watch"` text). |
| **Slice 6 (`#41`)** | `feat/41-phone-responsive-and-pwa` **(Updated for Design Update 2)** | **100% Phone Visual Match (Design Update 2)** across all routes: port `C.sheet` helper (`useBottomSheet.ts`) and exact phone CSS blocks from `assets/app.css`, `assets/site.css`, `check.html`, `watch.html`, and `home.html`; implement 56px dark glass phone top bars on `/check` (`.mbar`) and `/watch` (`.batch-head` phone bar with logo, group switcher, `⋯`, `+ Add` hidden on Volume/Export, `☰` starting with Home) + Forest Watch 4-tab bottom nav (`.mnav`: Map, Volume, Export with red badge, Atlas); wire draggable/tappable `peek`/`half`/`full` bottom sheets on `/check` `.wz` (with tracking single-row `.mtools`) and `/watch` `.lp` (with map re-center); apply compact phone plot cards (44px thumbnails, hidden permit chip, 30px filter chips, 40px search) and website phone cards, aligned 22px icon lists (`.door li > svg`), deadline card line-heights, and one-row 50/50 button pairs; prove match with side-by-side prototype vs. app screenshots at **`360x740`**, **`375x667`**, and **`390x844`** (plus `430x932`, tablet `768x1024`, and desktop `1440x900`/`1280x800` regression check); complete PWA manifest (`#123524`/`#ECEFEA`, 192/512 + maskable icons), `sw.js` caching shell/fonts/icons, offline Saved plots verification, and Lighthouse PWA / Accessibility / Best Practices >= 90. |
| **Backend (`#35`)** | `fix/35-atlas-intelligence` **(Queued after `#40`/`#41` or in parallel)** | Backend-only assistant conversational intelligence (`atlas_policy.py`, grounded workflow guide in `ai_gateway.py`, `atlas_agent.py`, `422` validation in `atlas.py`) + 2 minor backend polish items from `#38` (preserving live `gemini-3.8-flash` & `gemini-3.5-flash-lite` in `.env.example`). |

**Mandatory Gate After Every Single Slice:**
1. Run backend `ruff check backend` and `AUTH_MODE=test pytest backend/tests` (including `test_benchmark_50_plots.py` confirming **50/50** stays 100%).
2. Run frontend `pnpm --dir frontend lint`, `pnpm --dir frontend typecheck`, `pnpm --dir frontend test`, and `pnpm --dir frontend build`.
3. Capture side-by-side **prototype vs. live app** screenshots at **`1440x900`** and **`1280x800`** for desktop, AND (in Slice 6 / phone pass) at **`360x740`**, **`375x667`**, and **`390x844`** for every screen and state (plus `430x932` & tablet `768x1024`), fixing every visual discrepancy before finishing.
4. Confirm `design/ui-prototype/` is untouched and excluded from the build/deploy, zero `.env*` access, zero hardcoded brand/assistant strings, zero long dashes (`U+2013`/`U+2014`) in UI strings, and zero AI tool/model names in commits/PRs/docs.
5. Write a concise handover note under `docs/handover/` with screenshot comparisons and **stop for product owner review** before starting the next slice.

---

## 5B. Design Update 2 (9 Dec 2026) — Impact on Already-Built Slices (1-4) & Exact Integration Plan

Browser exploration of `../design/ui-prototype/` (Update 2) at `375x667`, `360x740`, and `390x844` confirmed zero horizontal overflow and zero console errors across all screens, interactive `.sh-handle` drag/tap bottom sheets, Forest Watch bottom nav + slim 56px top bar controls, edge-safe menus (`>= 12px` clearance), and website phone cards/icon lists/button pairs.

Because Slices 1-4 (`#36`-`#39`) are already merged on `develop` and Slices 5 (`#40`) & 6 (`#41`) have not started yet, **no extra slices are required**. Every Update 2 delta fits cleanly into `#40` (the 2 all-size fixes) and `#41` (all phone layout parity + `C.sheet` + PWA):

| Built Slice | What Changed in Update 2 | Scope | Where It Fits | Exact Files to Update |
|---|---|---|---|---|
| **Slice 1 (`#36`)** Design Kit & Shell | 1. *(all sizes)* `C.menu` keeps every popover menu >= 12px from all 4 viewport edges (`maxWidth: calc(100vw - 24px)`). | All sizes | **Slice 5 (`#40`)** | `frontend/src/components/kit/PopoverMenu.tsx` |
| **Slice 1 (`#36`)** Design Kit & Shell | 2. *(phone)* New `C.sheet` draggable/tappable bottom-sheet helper + `.sh-handle` CSS, hidden touch scrollbars, and phone Atlas sizing (`.at-hello` 24px, `.atlas .orb.md` 56px). | Phone (`<=760px`) | **Slice 6 (`#41`)** | New `frontend/src/components/kit/useBottomSheet.ts` (exported from `kit/index.ts`), `frontend/src/styles/app.css` |
| **Slice 2 (`#37`)** Plot Check | Slim 56px dark glass `.mbar` phone top bar (logo -> `/`, "Check my plot", Atlas orb, `☰` menu starting with Home; all 36px controls); wire `C.sheet` on `.wz` (`[150, 0.58*vh, vh-60]`, `--sheet` CSS var); single-row `.mtools` tracking 12px above sheet; draw drops to `peek`, finish -> `half`, Steps 2 & 3 -> `full`; exact `check.html` phone CSS block. | Phone (`<=760px`) | **Slice 6 (`#41`)** | `frontend/src/components/check/PlotCheckClient.tsx`, `frontend/src/styles/check.css` |
| **Slice 3 (`#38`)** Forest Watch | Slim 56px dark glass `.batch-head` phone top bar (logo -> `/`, group switcher `▾`, `⋯`, `+ Add` hidden on Volume/Export, `☰` starting with Home; Upload inside `⋯`); 4-tab bottom nav `.mnav` (Map, Volume, Export with red badge, Atlas); wire `C.sheet` on `.lp` (`[134, 0.5*(vh-114), vh-120]`, map re-center on snap change, detail/add bump from `peek` to `half`); compact 44px plot cards (permit chip hidden), 30px filter chips, 40px search box, Volume/Export filling between top bar and bottom nav; exact `watch.html` lines 339-388 override CSS. | Phone (`<=760px`) | **Slice 6 (`#41`)** | `frontend/src/components/watch/ForestWatchClient.tsx`, `frontend/src/components/watch/PlotDetailPanel.tsx`, `frontend/src/components/watch/AddPlotPanel.tsx`, `frontend/src/styles/watch.css` |
| **Slice 4 (`#39`)** Website Pages | 1. *(all sizes)* `TEXT-CHANGES.md` Row 20: How it works Forest Watch Step 1 -> **"Upload or add plots"** / **"Add a GeoJSON or CSV file, add plots one by one, or try a sample group."** | All sizes | **Slice 5 (`#40`)** | `frontend/src/components/site/HowItWorksPageClient.tsx`, `docs/TEXT-CHANGES.md` (append Row 20), `frontend/messages/{en,si,ta}.json` |
| **Slice 4 (`#39`)** Website Pages | 2. *(phone)* Port `assets/site.css` lines 68-92 (scaled `h-xl`/`h-l`, `15.5px` lead, wrapping `.eyebrow-pill`, 18-20px/24px cards, 32px `.si .n`, 22px icon slot aligned with first text line — matching `.door li > svg` for React Phosphor SVGs as well as `> i`, closing `.cta` 50/50 button pair) + `home.html` lines 63-64 (deadline card line heights + `.btns.one-row` 50/50 hero button pair). | Phone (`<=760px`) | **Slice 6 (`#41`)** | `frontend/src/styles/site.css`, `frontend/src/components/site/HomePageClient.tsx` (add `one-row` to hero `.btns`) |

---

## 6. Coordination With Open Backlog & Feature Freeze

- **Existing open issues superseded by this redesign:**
  - `#32` (polygon contrast, compact offline queue, route metadata) -> fully covered inside **Slices 1, 2, 3, and 4**.
  - `#33` (global header language switcher + cross-route EN/SI/TA) -> fully covered inside **Slices 1, 4, and 5**.
  - Previously discussed Notion Issues A, B, C, E (Option A exports, underscore keys, 3-step `/check` Wizard, Forest Watch group management, `/privacy`) -> **all absorbed cleanly into Slices 1-5!**
- **Separate non-UI priorities still worth running cleanly:**
  - **`#35` (Atlas Intelligence Fix)** — backend only; makes live Gemini 3 inside the new Atlas panel genuinely helpful.
  - **40-Case Sinhala & Tamil Language Accuracy Benchmark + Proof-Packed `README.md`** — backend/docs only; slots directly into the new `/accuracy` page right next to the 50/50 benchmark!

---

## 7. Questions & Decisions Needed Before Starting Slice 1

Please confirm these **6 quick points** so Slice 1 starts with zero ambiguity:

1. **Design-system override vs. `AGENTS.md` / `ui-standards`:** The approved prototype intentionally upgrades from Lucide icons + `#14532D`/`#F7F8F6` tokens + `Inter` to **Phosphor Light (`@phosphor-icons/react`) + `motion` + `#123524`/`#C9F24B`/`#ECEFEA` tokens + self-hosted `Geist`**. Confirm we should log this as an approved override in `docs/design-deviations.md` (and note it for blind-review so reviewers judge against `design/ui-prototype/` rather than the older Lucide/Inter tokens).
2. **Contact page email address (`contact.html`):** What real team email address should replace the placeholder `mailto:` on `/contact` (e.g., `hello@canopied.lk` or your real team email)?
3. **Create Account `Organisation type` field (`signin.html`):** The live sign-up form (`WatchAuthGate.tsx`) already collects both **`Organisation name`** and **`Organisation type`** (`Exporter`, `Auditor`, `NGO`, `Government`), whereas `signin.html` shows only `Organisation name`. Should we:
   - **3A (Recommended):** Keep `Organisation name` matching `signin.html` AND include a compact `Organisation type` selector in the same soft-filled `.input` style so no live backend capability is lost; or
   - **3B:** Show `Organisation name` only on `/signin` and default `org_type` to `"exporter"` on bootstrap?
4. **Essential storage notice banner & privacy checkboxes (from earlier Notion #4):** `privacy.html` provides the full PDPA 2022 Privacy Notice page linked in the footer. Should we **keep the clean prototype UI as-is** (just `/privacy` linked in the footer + inline privacy reassurance notes on deed upload & saved plots, matching the prototype 100%), OR also add a subtle bottom cookie/storage notice banner?
5. **Small `watch.html` overlap fixes at `1280x800` / narrow desktop:** During prototype inspection we noticed that at narrower desktop widths (`<=1280px`), a long group name in `.batch-head` can touch the top-center `Forest map | Volume checks | Export` pill, and `Map key` can sit close to the `Ask Atlas` bottom bar. Confirm we should keep exact `1440x900` parity while preventing text overlap cleanly at `1280x800` (via `max-width` truncation on `.batch-head` and clean spacing on the bottom bar).
6. **Execution order & Issue `#35`:** Should we merge **`#35` (Atlas Intelligence backend fix)** first right before **Slice 1**, or start **Slice 1 (Design Kit & App Shell)** immediately?
