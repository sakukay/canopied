---
name: ui-standards
description: >-
  Complete UI design system, concrete hex tokens, dual-persona mobile PWA and
  desktop UX architecture, copy formatting rules, and 14-point design QA gate.
  Use whenever building, editing, or reviewing frontend screens, components,
  Tailwind tokens, or responsive layouts.
---

# UI Design System, UX Architecture & Review Guide
**Product:** `Canopied` *(configurable via `NEXT_PUBLIC_APP_NAME`)*  
**Embedded Action Assistant:** `Atlas` *(configurable via `NEXT_PUBLIC_ASSISTANT_NAME`)*  
**Scope:** Phase 1 MVP (Light mode only. Route B: build real Next.js screens first with sample data, approve renders at laptop `1440x900` and phone `390x844`, save approved screenshots to `docs/design-reference/`, then wire live backends).  
**Precedence:** `AGENTS.md hard rules > docs/product-decisions.md > docs/FRD.md > .agents/skills/ui-standards/SKILL.md`

---

## 1. Design Philosophy & Visual Direction (Light Mode Only)

Build a restrained, daylight-readable enterprise GIS and SaaS interface (**light mode only** in Phase 1). Match the clarity, hierarchy, and restraint of tools like Linear, Stripe, Notion, Arc, and modern GIS platforms without copying any of them.

The interface must communicate:
- Trust, accuracy, clarity, calm confidence, professionalism, simplicity, technical sophistication, and outdoor accessibility.

This is a serious rainforest protection and supply-chain platform handling land records, satellite evidence, smallholders, and exporters. It must never look like a generic AI dashboard, a chatbot wrapped in a dashboard, or a flashy dark-neon concept.

### Strict Avoid List (Zero AI Slop)
Never use:
- Dark-neon cyberpunk themes or dark mode toggles in Phase 1 (light mode only).
- Excessive gradients, glassmorphism, or heavy blur effects.
- Random floating cards or repetitive identical dashboard card grids.
- Excessive rounded corners or oversized headings everywhere.
- Emoji icons (colored circles, mic/camera emojis, etc.) anywhere in UI strings or buttons; use crisp **Lucide SVG icons** only.
- Decorative icons without clear meaning or generic AI illustrations / clip-art trees.
- Unnecessary animations (every transition must be calm, eased, and respect `prefers-reduced-motion`).
- Excessive empty whitespace, decorative charts without actionable data, tracked-out ALL-CAPS eyebrows above every heading, or arrow characters (`->`) on buttons.
- Long dashes (`em-dash` or `en-dash`) anywhere in UI copy, labels, tooltips, or AI responses.

---

## 2. Locked Concrete Design Tokens & Tailwind v4 Enforcement

Define these exact tokens ONCE in `frontend/src/app/tokens.css` (imported by `globals.css`) and lock Tailwind v4 `@theme` with `--color-*: initial` so default Tailwind palette colors cannot leak in.

```css
@theme {
  --color-*: initial;

  /* Neutral Daylight Surfaces */
  --color-canvas: #F7F8F6;          /* App background (soft mineral daylight) */
  --color-surface: #FFFFFF;         /* Cards, sheets, tables, modals */
  --color-surface-subtle: #EEF1EC;  /* Inset panels, secondary wells */
  --color-border: #D6DDD5;          /* Default 1px hairline border */
  --color-border-strong: #B4C0B3;   /* Focus/hover input & control borders */

  /* Typography Ink (All WCAG 2.2 AA/AAA on #FFFFFF and #F7F8F6) */
  --color-ink-primary: #111C16;     /* 16.5:1 on white */
  --color-ink-secondary: #43534A;   /* 7.8:1 on white */
  --color-ink-muted: #5C6D63;       /* 5.2:1 on white */

  /* Brand Botanical Primary Accent */
  --color-brand: #14532D;           /* Deep Rainforest Green (9.3:1 w/ #FFFFFF) */
  --color-brand-hover: #0F3F22;
  --color-brand-soft: #E8F3EC;

  /* Atlas Assistant Accent */
  --color-atlas: #0F4C5C;           /* Calm Slate Teal (9.1:1 w/ #FFFFFF) */
  --color-atlas-soft: #ECFEFF;

  /* Semantic Status (Always paired with Lucide icon + plain text label!) */
  --color-pass-ink: #14532D;        /* 8.8:1 on pass-bg */
  --color-pass-bg: #ECFDF3;
  --color-pass-border: #86EFAC;

  --color-review-ink: #854D0E;      /* 6.3:1 on review-bg */
  --color-review-bg: #FEFCE8;
  --color-review-border: #FCD34D;

  --color-block-ink: #991B1B;       /* 7.5:1 on block-bg */
  --color-block-bg: #FEF2F2;
  --color-block-border: #FCA5A5;

  --color-white: #FFFFFF;
}
```

### Typography, Spacing, Radius & Formatting Rules
- **Fonts (`next/font/google`):** `Inter` (Latin UI), `Noto Sans Sinhala` (Tab 1 `si`), `Noto Sans Tamil` (Tab 1 `ta`), `JetBrains Mono` (only inside expandable Details for coordinates/SHA-256).
- **Type Scale (4 disciplined levels):**
  - Page Title: `24px / 32px` (desktop `28px / 34px`), semibold (`600`), `-0.02em` tracking.
  - Section Heading: `18px / 26px`, semibold (`600`).
  - Card Title / Subheading: `15px / 22px`, medium (`500`) or semibold (`600`).
  - Body / Form Input: `14px / 22px` (desktop), `15px / 22px` (mobile Tab 1 to prevent iOS auto-zoom on `<input>`!).
  - Caption / Table Metadata: `12px / 18px`.
- **Spacing & Radii:** Strict `4px / 8px` spacing scale (`8`, `12`, `16`, `24`, `32`). Restrained radii: inputs/buttons `6px`, cards `8px`, modals/bottom sheets `12px` (`16px` top corners on mobile bottom sheet). Hairline `1px` borders (`--color-border`) over heavy shadows.
- **Number, Area & `A-R-P` Display Formatting (`font-variant-numeric: tabular-nums`):**
  - Land Area: `2A 1R 15P (0.95 ha)` when deed extent exists; `0.95 ha` on map/table KPIs (always 2 decimals for display; 6 decimals strictly for GeoJSON coordinates inside expandable Details).
  - Yields & Mass: comma-separated integers (`1,420 kg/ha/yr`, `12,500 kg`).
  - Reserve Distance: `1.8 km from Sinharaja Forest Reserve` (1 decimal; `0.0 km (Overlap)` if intersecting).

---

## 3. Dual-Persona UX Standards

### Tab 1 (`/check`): `Forest-Safe Plot Check` (Smallholders, Collectors & Field Officers)
- **Context:** Older Android smartphones, bright outdoor daylight, inconsistent rural internet, varying digital literacy.
- **Access & i18n:** Zero login required. Supports `EN | සිංහල | தமிழ்` switcher (`frontend/messages/{en,si,ta}.json`, `?lang=en|si|ta` URL support, Romanized Singlish/Tanglish accepted in `Atlas`).
- **Installable Mobile PWA Ergonomics (`390x844`):**
  - `display: "standalone"`, `app/manifest.ts`, `192x192` & `512x512` maskable icons, `180x180` `apple-touch-icon.png`, lightweight offline app-shell Service Worker for `/check`.
  - Android Chrome: subtle non-intrusive **"Install app"** trigger in header/footer when `beforeinstallprompt` fires.
  - **iOS Safari (no `beforeinstallprompt`):** quiet dismissible tip (`To install on iPhone: tap Share, then Add to Home Screen`).
  - Layout: `100dvh`, `env(safe-area-inset-*)` notch/home-bar padding, `48px` minimum tap targets, sticky bottom primary action bar, bottom sheets instead of cramped desktop modals, direct rear-camera capture (`accept="image/*" capture="environment"`), zero hover-only controls, zero sideways scroll.
- **Connected 15-Step Journey:**
  1. Clear entry with `EN | සිංහල | தமிழ்` switcher.
  2. Start fast via embedded top `Atlas` Speak-or-Snap action bar (Lucide `Mic` + `Camera`), or fill manually below.
  3. Capture GPS (`Capture My Location`, with calm manual pin/village search fallback if GPS permission denied), draw corners on interactive Esri satellite map (`Leaflet-Geoman`, permanent visible attribution), or upload `.kml` / `.geojson`.
  4. Choose paper status (`Deed and permit`, `Permit only`, or `Family land, no deed in my name`) and snap/upload photo (`<=5 MB`, RAM-only).
  5. Show calm document-reading skeleton and progress state.
  6. Display extracted fields marked `Filled by Atlas. Please check.` with low-confidence fields (`<0.80`) highlighted for review/editing.
  7. Center map on village / GN centroid without ever inventing exact GPS coordinates.
  8. Validate land size match, village match, and permit metadata deterministically.
  9. Show distance to nearest protected forest and cloud-masked 2020 vs. today satellite check (with calm fallback note if wet-zone cloud cover >80% or GEE times out).
  10. Explain Python's locked deterministic verdict calmly in plain language.
  11. Display clear status verdict paired with Lucide icon and plain text (`Forest-free. Ready to keep selling.`, `Needs a quick review: replanting`, or `Not ready yet: [N] things to fix`).
  12. Show exact next steps and `See how Atlas checked this` expandable trace.
  13. Offer `Download land report` (portable `.geojson` + summary watermarked `Pre-check only. Your buyer completes the EU export check.`).
  14. Offer `What to fix: download or share on WhatsApp` in Sinhala, Tamil, or English (including Form `RC123` + village land checklist for Tier 3 family land).
  15. Provide `Save for later (works without internet)`, `Upload and check saved plots` (retry-safe), and `Delete saved plots from this phone` for shared rural devices.

### Tab 2 (`/watch`): `Supply & Forest Watch` (Exporters, Auditors & Forest Watchdogs)
- **Context:** Office desktop/laptop (`1440x900`), collapsing cleanly into a mobile drawer + bottom-sheet layout if opened on a phone.
- **Access:** Authenticated via Firebase Auth (clean Sign In / Create Account screen; no hacky demo-bypass button).
- **New Signup Empty State (Required):** A freshly created workspace with zero batches displays a calm empty-state panel inside `Forest map` with two clear actions: **`Upload supplier plots (GeoJSON / CSV)`** and **`Try a sample`** (`Clean batch`, `Near a rainforest`, `Replanted plots`, explicitly labeled as sample data).
- **Hierarchy (Forest-First -> Volume Integrity -> Automatic EU Receipt):**
  1. **View 1 (Default Hero): `Forest map`**: 3 directly measured headline metrics (`Forest-free land verified (ha)`, `Forest clearing found (ha)`, `Farmers kept selling (replanting confirmed)`), `Try a sample`, CSV/GeoJSON upload (with async progress bar `"Auditing plot X of 50..."`), full-width Esri satellite map with WDPA overlays, `Scan for forest clearing` live alert feed (`Share alert on WhatsApp`, `Share alert report (no personal data)`), and searchable/filterable plot table.
  2. **Plot Deep Inspection Modal:** `Compare 2020 vs today` cloud-masked Sentinel-2 composites, masked paper summary, optional RAM-only field/drone photo verification note, expandable `See how Atlas checked this` trace, and explicit human actions (`Confirm: this is replanting` or `Remove from this shipment`).
  3. **View 2: `Volume checks`**: overlap and country-mixing warnings, `Natural rubber content (%)` info-tipped RRISL 3-zone yield check, `Rubber already supplied per plot this year` annual ledger, and `Clear draft & demo records` behind an *"Are you sure?"* modal (signed `APPROVED` records stay immutable).
  4. **View 3 (Final Receipt): `Export for EU (TRACES)`**: collapsible `Optional EU Customs Details` (HS codes, `Natural rubber content (%)`, `NAR` item counts), mandatory human `Review and sign off` with first-person attestations, unlocking TRACES NT v3.0 GeoJSON and `Download audit record (tamper-proof)`.

### Embedded Action Assistant: `Atlas` (Zero Corner Chatbot Bubble)
- **Placement:** Embedded top Speak-or-Snap action bar on Tab 1; top Map Command Bar + inline `Ask Atlas` buttons opening a non-blocking **Docked Right Inspector Rail** on Tab 2.
- **Hard Guardrails:** Never replaces primary UI; never invents GPS; never softens a RED/AMBER verdict; never signs off or exports EU files.

---

## 4. Route B Reference Storage & Deviation Tracking

1. Build static Route B Next.js shells for `/`, `/check`, and `/watch` with realistic fictional Sri Lankan sample records first.
2. Verify via built-in `browser` subagent at `1440x900` and `390x844` and present screenshots for human approval.
3. Save approved baseline screenshots into `docs/design-reference/` (e.g., `check-mobile-390.png`, `watch-desktop-1440.png`).
4. Track any intentional or pending visual differences in `docs/design-deviations.md` (with status `Pending`, `Approved`, or `Known Gap`) so `design-check` reviews have an objective baseline.

---

## 5. 14-Point Senior Design Review QA Gate (Run Before Approving Screens)

Before marking any UI screen complete, run browser verification at both **laptop (`1440x900`)** and **phone (`390x844`)** (with `prefers-reduced-motion` tested) and verify every item:

1. Does the interface communicate the rainforest-first purpose immediately in daylight-readable light mode?
2. Can a first-time farmer or compliance officer immediately tell where to start (including new Tab 2 signup empty state)?
3. Are Tab 1 (rural mobile PWA) and Tab 2 (enterprise B2B) clearly differentiated?
4. Are all Phase 1 user journeys represented and end-to-end connected?
5. Is navigation logical with zero dead ends?
6. Are primary actions visually obvious without competing buttons?
7. Are instructions, plain-language labels, and microcopy crystal clear (zero long dashes, zero emoji icons, zero hardcoded brand/assistant names, zero internal jargon on primary controls)?
8. Do all colors strictly match locked `tokens.css` hex values and WCAG 2.2 AA contrast ratios?
9. Is typography, spacing, and `tabular-nums` / `A-R-P` formatting consistent across every view?
10. Does it pass the full Anti-AI-Slop ban list?
11. Are loading skeletons, error recovery (GPS denied, GEE timeout, offline retry), empty states, and confirmation dialogs present?
12. Are Tab 1 open access, Tab 2 Firebase auth, NIC masking, PDPA 2022 privacy notice, and mandatory human sign-off boundaries strictly respected?
13. Does every screen work cleanly across mobile (`390x844`, native-app PWA feel with `100dvh`, safe-area insets, bottom sheets, valid `manifest.webmanifest`, Service Worker, and iOS manual install hint), tablet, and desktop (`1440x900`) with zero sideways scroll or clipped text?
14. Are all visible interactive controls functional, with permanent visible map attributions (`Esri, Maxar, Earthstar Geographics, OpenStreetMap, EU JRC, WDPA, HDX`)?
