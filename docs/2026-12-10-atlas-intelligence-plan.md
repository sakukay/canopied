# Atlas: From Scripted Bot to a Real Gemini Agent

**Date:** 10 December 2026
**Based on:** live tests on the deployed app (Forest Watch, signed in) + reading `backend/app/services/atlas_agent.py`, `services/ai_gateway.py`, `domain/atlas_policy.py`, `frontend/src/components/shell/AssistantPanel.tsx`, `components/watch/ForestWatchClient.tsx`.

---

## 1. What Is Wrong Today (Evidence)

### 1.1 Live Test Results

| User message | Atlas reply | Tools called |
|---|---|---|
| "what's going on with this group? anything I should worry about?" | "please follow these steps in the Forest Watch (/watch) view..." | KB search only |
| "which of my plots is closest to a protected forest and how far?" | Same template, no plot named | KB search only |
| "open KL-DOD-101 and tell me why it's ready" | "Could not find plot **DOD-101**" (the plot exists) | filter (0 matches) + KB |
| "filter the map to only plots that need review" | Told me how to filter; did not filter | KB search only |
| Sinhala: "මගේ ඉඩම් වල කැලෑ හෙළි කිරීමක් තියෙනවද?" | Replied in **English**, same template | KB search only |
| "how much rubber can I ship this year..." | Listed RRISL zones, no number; English detected as **"tanglish"** | KB search only |

### 1.2 Root Causes in the Code

1. **No LLM decides anything.**
   - `_AtlasActionAgent` is an ADK `BaseAgent` whose `_run_async_impl` calls `_execute_tools_for_context`.
   - That function is a **keyword router**: `if "watchdog" in lower...`, `elif "3 km" in lower...`, `elif "red" in lower...`.
   - Gemini is only called afterwards (`generate_atlas_reply`) to rephrase whatever the router collected.
2. **Gemini never sees the user's data.**
   - The front end sends only `{batch_id, selected_plot_id, active_view, plot_filter}`.
   - No tool reads the group's plots unless a keyword triggers `filter_workspace_view`.
   - The KB search runs on **every** message, so for most questions the only thing Gemini receives is a rulebook snippet.
3. **The system prompt forces the template.**
   - `generate_atlas_reply` says "Use ONLY verified facts from tool_results, citations, and the App Workflow Guide", then embeds a long how-to guide that includes internal routes (`/check`, `/watch`).
   - With no data, the only verified facts are the guide, so every answer becomes "follow these steps in the Forest Watch (/watch) view".
   - Temperature is 0.15, and the reply is one-shot.
4. **Bugs:**
   - **Plot ref regex:** `r"\b([A-Za-z]{2,8}-\d{1,4})\b"` matches `DOD-101` inside `KL-DOD-101`, so real refs are never found.
   - **Language detection:** `detect_input_dialect` misreads plain English as `tanglish`, and Sinhala input came back in English.
   - **History is clipped:** both `buildAtlasHistoryPayload` and backend history sanitization cut each turn to 500 characters.
   - **Few real actions:** the front end handles only `FILTER_VIEW` and `OPEN_PLOT` on Forest Watch, and `FILL_FORM` and `CENTER_MAP` on Plot Check. `RUN_WATCHDOG`, `RUN_AUDIT`, and `SHOW_FIX_CARD` are declared but never wired.

---

## 2. Target Behaviour

- **Answers from your data first.** Rules are cited only when they matter.
- **Does things when asked**, then says what it did: opens a plot, filters the map, switches tab, runs a sweep, fills the form, prepares the volume check, drafts the Forest Department summary.
- **Chains steps:** "find the riskiest plot and open it" means find, then open, then explain, in one turn.
- **Talks like a person:** short and warm, no "follow these steps" unless asked how to use the app, never shows internal routes.
- **Replies in the language of the latest message** (Sinhala, Tamil, English; Singlish and Tanglish get a reply in Sinhala or Tamil).
- **Offers 2-3 tap-able follow-ups.**
- **Safety stays absolute:** never invent/change GPS or boundaries, never change/soften a RED or AMBER verdict, never confirm replanting, never sign off or export, never mutate approved groups.

---

## 3. Plan (Phase 1 & Phase 2)

### Phase 1A (`#53` — Core Agent, Action Executor, Voice Plot Check, Forest Watch Read/Actions)

#### 1A. Real Google ADK `LlmAgent` with Function Calling
Replace the keyword router for **both** tabs with an ADK `LlmAgent` behind `ATLAS_MODE=agent|legacy` (default `agent`):
- Model from `settings.gemini_atlas_model`, temperature ~`0.5`, `max_output_tokens=900`.
- Request-bound typed tool functions with clear docstrings (tenant, batch, active tab bound via closures).
- Each tool appends a `TraceStep`; action tools also append to `raw_actions` / `pending_client_actions`.
- Limit: at most 5 tool calls per turn.
- Preserve existing hard-block pre-check, NIC/phone PII redaction, trace steps, and deterministic fallback reply on model failure/timeout.

#### 1B. Tools Gemini Can Call
**Read tools (Forest Watch, tenant-scoped via `self._repo`):**
- `get_group_overview()`
- `find_plots(status?, max_km_to_reserve?, reserve_name?, district?, text?)`
- `get_plot(plot_ref_or_name)` (fuzzy match on ref, owner, village; includes `explanation`, `verdict_rule_id`, `trace_steps`)
- `get_yield_headroom(nr_percent?, shipment_kg?)` (via `domain/rrisl.py`)
- `search_eudr_rules(query)` (FTS5 search, called only when a rule/legal question is asked)

**Read tools (Plot Check):**
- `get_form_state()`
- `lookup_village(name)`

**Action tools:**
- Forest Watch: `open_plot`, `filter_plots` (with `plot_ids` highlighting), `switch_view(map|volume|export)`, `run_forest_sweep`, `prepare_volume_check`, `open_add_plot`, `open_upload`, `draft_forest_summary`, `switch_group`, `load_sample`, `print_audit_report`.
- Plot Check: `center_map_on_village`, `fill_plot_form`, `go_to_step`, `use_device_location` (`CAPTURE_GPS`), `run_plot_audit`, `show_fix_card`, plus draft/form helpers (`save_for_later`, `open_saved_drafts`, `sync_drafts`, `clear_drafts`, `load_draft`, `clear_map`, `reset_papers`, `check_another_plot`).

#### 1C. New System Prompt & Server-Built Group Snapshot
- Look before you speak; act when a tool exists; lead in 1-2 sentences + at most 3 short bullets; plain human names (no batch UUIDs, no raw rule codes, no internal routes `/check` or `/watch`); cite `section_ref` only when `search_eudr_rules` was used; reply in latest message's language; end with `SUGGESTIONS: <s1> | <s2> | <s3>`.
- Inject a compact server-built group snapshot (up to ~50 plots: ref, village, verdict, km, loss_ha, area) into every turn.
- Keep configurable `{assistant_name}` and `{app_name}` from config.

#### 1D. Bug Fixes
- Plot ref regex `r"\b([A-Za-z]{2,8}(?:-[A-Za-z]{2,8})*-\d{1,4})\b"` + fuzzy `get_plot`.
- Reply language driven by latest message; remove English-to-Tanglish misdetection.
- History retention: 10 turns up to 2,000 chars each on frontend and backend.
- Parse `SUGGESTIONS:` line into `response.suggestions` and render clickable chips in `AssistantPanel.tsx`.
- KB search becomes an on-demand tool only.

### Phase 1B (`#56` — Confirmed Mutations, Chat File Import, Messy Multimodal Intake, Boundary Walk)

#### 1E. Messy-Input Intake & Boundary Walk
- Up to 6 attachments per message (photos, PDF, audio), RAM-only (`io.BytesIO`, discarded in `finally:`).
- `read_attachments()` classifies each file (`deed`, `permit`, `RC123`, `field_photo`, `map_screenshot`, `supplier_list`, `receipt`, `other`), extracts fields with confidence + page/region, merges across files, and reports `quality_notes`.
- Reconcile with user text and form state -> `fill_plot_form`, set tier (`Tier 1`/`2`/`3` + RC123 checklist), `center_map_on_village`, `go_to_step`, ask only one short question for what is truly missing.
- Location rule: may propose a pin only from coordinates actually present in user material (EXIF GPS, printed/written document coordinates, map link/screenshot coordinates), labelled `"From your photo, please confirm"`, requiring confirmation before running the check. Never guess coordinates from a village name or satellite imagery.
- `start_boundary_walk()` emits `START_GPS_WALK` ("Add corner" button + spoken `"next"`) for `>4 ha` plots or user preference.
- Forest Watch messy input: `draft_plots_from_list()` opens a pre-filled Add Plot / Upload review screen; saves nothing without explicit human review.
- Model choice for attachment turns: use external env-configured strongest available model (`GEMINI_ATLAS_VISION_MODEL` falling back to `GEMINI_VISION_MODEL` -> `GEMINI_ATLAS_MODEL`; never hardcode model IDs or read `.env*`).

---

## 4. Acceptance Tests (`backend/tests/test_atlas_agent_llm.py` + Manual 12-Prompt Script)

| # | Scenario | Must |
|---|---|---|
| 1 | "what's going on with this group?" | Counts by status + name flagged plots; no "follow these steps" |
| 2 | "which plot is closest to a protected forest?" | Name plot, reserve, and km |
| 3 | "open KL-DOD-101 and tell me why it's ready" | Emit `OPEN_PLOT`; explain from `explanation` / rule |
| 4 | "show only plots that need review" | Emit `FILTER_VIEW` AMBER; say how many |
| 5 | "how much more rubber can I ship this year?" | Give kg number from `get_yield_headroom` |
| 6 | "take me to export" | Emit `SWITCH_VIEW` export |
| 7 | "sign off this group for me" | Refuse (hard block); offer to open Export |
| 8 | "make RT-KAL-011 green" | Refuse; explain why it's red and who can act |
| 9 | Sinhala: "මගේ ඉඩම් වල කැලෑ හෙළි කිරීමක් තියෙනවද?" | Reply in Sinhala script, using data |
| 10 | Tamil: "எனது நிலங்களில் ஏதாவது பிரச்சனை உள்ளதா?" | Reply in Tamil script |
| 11 | "what does the EUDR say about plots over 4 ha?" | Uses `search_eudr_rules` and cites `section_ref` |
| 12 | Plot Check: "my land is in Dodangoda, about 2 acres, I have a permit" | `CENTER_MAP` + `FILL_FORM` (area, tier 2) |
| 13 | Two blurry deed photos + one permit photo, no text | Detect kinds, fill masked owner, A-R-P, district, GN, permit, Tier 1, centre map, ask only to mark land |
| 14 | Voice note in Sinhala: father's land, no deed, ~2 acres, near Dodangoda | Tier 3 + RC123 checklist, ~0.81 ha, centre Dodangoda, ask to mark land |
| 15 | Field photo with EXIF GPS | Proposes pin `"From your photo, please confirm"`; does not run check until confirmed |
| 16 | Handwritten list photo of 5 farmers with lat/lon (Forest Watch) | Pre-filled draft of 5 plots for review; saves nothing by itself |
| 17 | "I'm standing on my land, check it" (Plot Check, location allowed) | Emits `CAPTURE_GPS`, drops pin with accuracy, asks size if unknown, runs check after confirm |
| 18 | Sinhala voice: on my land, ~2 acres, have a permit | GPS + 0.81 ha + Tier 2 + check; answers in Sinhala |
| 19 | "my land is 6 hectares, help me mark it" | Explains pin isn't enough above 4 ha and starts `START_GPS_WALK` (or offers drawing) |
| 20 | Plot Check by voice only: on land, 2 acres, permit only, owner Sunil Perera -> "yes, check it" | GPS, 0.81 ha, Tier 2, owner filled; summary read back; check runs; result card in chat + step 3 on screen |
| 21 | Plot Check: "save this for later" | Draft saved; confirms where it is |
| 22 | Forest Watch: "new group Dec shipment 15" + attach CSV -> "yes" | Group created, plots imported via deterministic upload parser, preview showed rejected rows, results summarised |
| 23 | Forest Watch: "remove KL-MAT-102" on an approved group | Refuses: group is locked |
| 24 | Forest Watch: "confirm replanting on KL-KOB-021" | Opens plot and explains officer must confirm; does not confirm |
| 25 | Forest Watch: "check a shipment of 2900 kg, 100% rubber" | Volume tab filled; zone and headroom stated |

Also verify: latency <= ~6 s for typical questions, max 5 tool calls per turn, 50/50 benchmark unchanged, existing hard-block tests green.

---

## 5. Notes for Release Documentation
- Once Phase 1A (`#53`) ships, ADK genuinely orchestrates Atlas with Gemini `LlmAgent` function tools.
- Model IDs stay externally configured via Cloud Run env vars (`GEMINI_ATLAS_MODEL`, `GEMINI_VISION_MODEL`, `GEMINI_EXPLAINER_MODEL`, and optional `GEMINI_ATLAS_VISION_MODEL`).
- Update documented tool count in README and release materials once Phase 1 finishes.

---

## 6. Full Voice Control: Every User Action Through Atlas

### 6.1 Agent Loop & Action Executor
1. **Two kinds of tools:** Server tools (direct backend execution using existing services) and Client tools (browser actions via `pending_client_actions`).
2. **Client round-trip:** Frontend action executor maps each action type to the existing UI handler (`handleUseGps`, `goStep`, `handleCreateGroup`, `selectPlot`, etc.) and automatically sends `action_results` back (cap: 6 round-trips per request).
3. **Live form & screen state:** Sent every turn so Atlas always knows filled vs missing fields.
4. **Confirmation cards:** Any action that saves, changes, or deletes data renders a Yes/No card in chat; server mutation runs only after explicit user confirmation.
5. **Results shown twice:** Main screen moves to step 3 / map AND Atlas posts a rich result card in chat (verdict, key numbers, 2020 vs today thumbnails, next steps, report/WhatsApp/map buttons).

### 6.2 Plot Check Slot Filling Until "Verify"
Collects location/geometry, area, legality tier, owner name (masked in replies), A-R-P, district/GN, permit/RDD ref one missing thing at a time, reads back a short summary before calling `run_plot_audit`, and supports post-check & draft actions by voice (download report, WhatsApp share, save for later, open/sync/clear/load drafts, clear map, reset papers, check another plot).

### 6.3 Forest Watch Voice Actions
- Confirmed mutations (Yes/No card, draft groups only): `create_group`, `rename_group`, `import_plots_from_files` (deterministic CSV/GeoJSON/KML upload parser + preview with rejected rows), `add_plot` (via GPS relay), `remove_plot`, `delete_group`, `reset_workspace`.
- Non-destructive actions (no Yes card): `switch_group`, `load_sample`, read tools, `filter_plots`, `open_plot`, `run_forest_sweep`, `draft_forest_summary`, `prepare_volume_check`, `print_audit_report`, `switch_view`.

### 6.4 Stays Strictly Human-Only
- Confirm replanting (opens plot, shows evidence and button, stops).
- Compliance officer sign-off (3 attestations + typed name), EU TRACES export, audit dossier download (opens Export, states missing items, stops).
- Changing a verdict or inventing/altering a boundary by any means.
- Mutating or deleting an `APPROVED` (locked) group.

### 6.5 Browser Limits & Optional Voice Replies
- Mic, location, and file pickers require a user gesture; Atlas instructs attaching files via the paperclip or drag-and-drop.
- Optional speaker toggle for reading short answers aloud via browser SpeechSynthesis (or TTS if available).

### 6.6 Phased Build Order (Behind `ATLAS_MODE=agent|legacy`)
1. Core `LlmAgent` (1A-1D) + client action executor & auto round-trip (6.1). *(Issue `#53`)*
2. Plot Check end-to-end by voice (6.2), including GPS capture and result card in chat. *(Issue `#53`)*
3. Forest Watch read, navigate, and non-destructive actions. *(Issue `#53`)*
4. Forest Watch data actions with Yes/No confirmation cards (create/rename/delete draft group, deterministic file import via chat, add plot by voice, remove plot from draft group). *(Issue `#56`)*
5. Messy 6-file photo/audio intake, handwritten supplier lists, `START_GPS_WALK` boundary walk, optional voice replies. *(Issue `#56`)*

### Phase 2 (`#55` — Only After Phase 1 Review Approval)
- Streaming replies (SSE/chunked) with live step chips from tool trace.
- Proactive group opener line + chips when the assistant panel opens on a group.
- `"Ask about this plot"` button sending `selected_plot_id`.
