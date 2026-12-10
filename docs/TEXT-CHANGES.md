# Canopied UI redesign: text changes (old -> new)

**Rule:** every piece of wording that changed between the live app and the new design is listed here: screen, element, old text, new text, and why. Wording changes were allowed; features were not removed.

## A. Changes agreed during design review (apply all of them)

| # | Screen | Element | Old text (live) | New text | Why |
|---|---|---|---|---|---|
| 1 | Whole product | Product name | Supply Watch | **Forest Watch** | Used by exporters, auditors, government officers and NGOs, not only by supply chains |
| 2 | Forest Watch | Headline figure | Forest clearing found (3.21 ha) | **Inside protected forest** | The old label contradicted "0.00 ha cleared"; the number is land inside reserves |
| 3 | Forest Watch | Word for a set of plots | Batch | **Group** (e.g. "This group", "No alerts in this group") | Groups can be shipments, audits or watchlists |
| 4 | Forest Watch | View tab | Export for EU | **Export for EU (TRACES)** | Names the EU system ("(TRACES)" is hidden on phones) |
| 5 | Forest Watch | Alerts button | Export alerts (no personal data) | **Summary for Forest Dept and RDD** | Matches the anonymised summary sheet |
| 6 | Forest Watch | Plot action | Remove from this shipment | **Remove from group** | Group wording |
| 7 | Forest Watch | Volume table title | Rubber already supplied this year, per plot | **2026 yearly record** | Shorter |
| 8 | Forest Watch | Upload button | Upload supplier plots | **Upload plots** | Not only suppliers |
| 9 | Forest Watch | Batch header pill | Sample data | *(removed)* | Samples are marked in the group menu instead |
| 10 | Plot Check | Panel header pill | No login needed | *(removed)* | Said on the landing page already |
| 11 | Forest Watch | Plot owner | Masked name (e.g. M. J*****a) | **Full farmer or estate name** | Required for supplier tracking; NIC and phone stay masked; names stay out of watchdog and EU files |
| 12 | Sign in | Audience pill and sub-line | For exporters, auditors and forest watchdogs | **For exporters, auditors, government officers and NGOs** | Who uses it |
| 13 | Sign in | Heading | Check every supplier plot before it ships. | **Watch every plot against Sri Lanka's forests.** | Fits every user type |
| 14 | Sign in | Workflow card 1 | Upload supplier plots | **Upload or add plots** | Matches the add-plot relay |
| 15 | Landing | Forest Watch card | Check every supplier plot on satellite maps, confirm replanting, and sign off the EU file. | **Check groups of plots on satellite maps, watch protected forests, confirm replanting, and sign off the EU file.** | Fits every user type |
| 16 | Landing | Forest Watch bullet | Whole batches on one satellite map | **Whole groups of plots on one satellite map** | Group wording |
| 17 | How it works | Card heading | Forest Watch, from batch to sign-off | **Forest Watch, from plots to sign-off** | Group wording |
| 18 | Contact | Card heading | Exporters and auditors | **Exporters, officers and NGOs** | Who uses it |
| 19 | Website | "How it works" pop-up | The old benchmark pop-up and the "What's coming next" roadmap lines | Two article pages: **How it works** and **Accuracy and how Atlas works**. The roadmap section is removed | The old pop-up failed to load when signed out; roadmap lines aren't needed |
| 20 | How it works | Forest Watch Step 1 | Upload plots ("Add a GeoJSON or CSV file, or try a sample group.") | **Upload or add plots** ("Add a GeoJSON or CSV file, add plots one by one, or try a sample group.") | Design Update 2 alignment with add-plot relay |

## B. Completed string-by-string audit (live code -> prototype)

| Screen | Element | Old text (exactly as in the live code) | New text (exactly as in the prototype) | Why |
|---|---|---|---|---|
| Website header | Accuracy modal button | How it works & accuracy | *(moved to footer Learn links: `How it works` and `Accuracy and how Atlas works`)* | Item 19: Two dedicated article pages instead of pop-up |
| Website header | Product link | Supply & Forest Watch | Forest Watch | Item 1: Product name |
| Website header | Primary login action | *(none in header)* | Sign in (or Open Forest Watch when signed in) | Plainer wording |
| Landing | Hero eyebrow | Sri Lanka Forest-Free Rubber Verification | Ready for the EU deforestation rule, 30 December 2026 | Plainer wording |
| Landing | Hero lead | Verify smallholder rubber plots before purchase, protect Sri Lankan rainforest reserves, and keep compliant farmers selling with deterministic EUDR evidence. | Check rubber plots against forest maps from 2020 and today, protect rainforest reserves, and help farmers keep selling. | Plainer wording |
| Landing | Hero primary CTA | Open Plot Check | Check my land | Plainer wording |
| Landing | Hero secondary CTA | Open Supply Watch | Open Forest Watch | Item 1: Product name |
| Landing | Hero preview card badge | Supplier batch | Supplier group | Item 3: Group wording |
| Landing | Plot Check door heading | Forest-Safe Plot Check | Plot Check | Plainer wording |
| Landing | Plot Check door eyebrow | Zero login \| Installable mobile PWA \| EN / සිංහල / தமிழ் | For farmers, collectors and field officers | Plainer wording |
| Landing | Plot Check door body | For farmers, collectors, and field officers. Check one rubber plot with GPS or map corners, RAM-only deed reading, and Sinhala, Tamil, or English guidance. | Check one rubber plot in a few minutes, in your own language. No account needed. | Plainer wording |
| Landing | Plot Check door CTA | Open Plot Check | Check my land | Plainer wording |
| Landing | Forest Watch door heading | Supply & Forest Watch | Forest Watch | Item 1: Product name |
| Landing | Forest Watch door eyebrow | Exporters, auditors & forest watchdogs | For exporters, auditors, government officers and NGOs | Item 12: Audience wording |
| Landing | Forest Watch door body | Monitor multi-plot supply batches on satellite maps, verify replanting evidence, check RRISL annual volume limits, and sign off EU TRACES exports. | Check groups of plots on satellite maps, watch protected forests, confirm replanting, and sign off the EU file. | Item 15: Audience and Group wording |
| Landing | Forest Watch door CTA | Open Supply Watch | Open Forest Watch | Item 1: Product name |
| Landing | Bottom summary banner | Built for 30 December 2026 EU Deforestation Regulation readiness | 30 Dec 2026 - The EU deforestation rule starts for large and medium companies | Plainer wording |
| Sign in | Left card body | Sign in to screen supplier plots against 2020 forests and Sri Lankan protected reserves, track annual rubber volume limits, and sign off EU TRACES exports. | Groups of plots on one satellite map, checked against forests from 2020 and today. For shipments, audits and forest watchlists. | Plainer wording |
| Sign in | Form heading (sign in) | *(none above tabs)* | Welcome back | Plainer wording |
| Sign in | Form sub-line (sign in) | *(none)* | Sign in to your organisation's workspace. | Plainer wording |
| Sign in | Form heading (create account) | *(none above tabs)* | Create your workspace | Plainer wording |
| Sign in | Form sub-line (create account) | *(none)* | For exporters, auditors, government officers and NGOs. | Item 12: Audience wording |
| Sign in | Organization name label | Organization name | Organisation name | Plainer wording |
| Sign in | Organization name placeholder | e.g. Kalutara Exports | e.g. Ceylon Rubber Exports | Plainer wording |
| Sign in | Organization type label | Organization role | Organisation type | Plainer wording |
| Sign in | Organization type options | Rubber exporter / factory; Compliance auditor; Forest watchdog / NGO; Public agency | Exporter; Auditor; NGO; Government | Plainer wording |
| Sign in | Password hint (register) | Minimum 6 characters | At least 8 characters. | Plainer wording |
| Sign in | Submit button (register) | Create isolated workspace | Create account | Plainer wording |
| Sign in | Single-plot helper card | Checking a single farm plot? Farmers and field officers do not need an account on Forest-Safe Plot Check. | Checking a single plot? No account needed. Open Plot Check. | Plainer wording |
| How it works | Page title & heading | How it works & accuracy | From a rubber plot to an EU-ready file. | Item 19: Dedicated article page |
| How it works | Forest Watch card | *(modal section 1)* | Forest Watch, from plots to sign-off | Item 17: Group wording |
| How it works | Forest Watch Step 1 | Upload plots | Upload or add plots (Add a GeoJSON or CSV file, add plots one by one, or try a sample group.) | Item 20: Design Update 2 alignment |
| How it works | Roadmap section | 4. Phase 2 & Phase 3 Roadmap Rule-Packs | *(removed)* | Item 19: Roadmap section removed |
| Accuracy | Hero title | 1. Deterministic rules first, AI only explains | Fixed rules decide. Atlas helps you understand. | Item 19: Dedicated article page |
| Accuracy | Benchmark section title | 2. Live 50-plot Sri Lankan benchmark & satellite baseline | How we test it | Plainer wording |
| Accuracy | Metric tiles | Benchmark Score; Precision / Recall; Deterministic Math Errors; NIC & Phone PII Leakage | Test plots with the right result; Problems caught (none missed); Maths mistakes; ID or phone numbers leaked | Plainer wording |
| Accuracy | Benchmark description | *(table only)* | We tested 50 Sri Lankan sample plots, including ones inside protected forests and ones with normal replanting. All 50 got the right result. | Plainer wording |
| Contact | Audience card 2 heading | Exporters and auditors | Exporters, officers and NGOs | Item 18: Audience wording |
| Contact | Email button & address | *(new page)* | Email us (`canopied-support@googlegroups.com`) | Plainer wording |
| Privacy | Page title & sections | 3. Privacy & Data Processors Notice (Sri Lanka PDPA, Act No. 9 of 2022) | Privacy notice (Under Sri Lanka's Personal Data Protection Act, No. 9 of 2022) | Plainer wording |
| Plot Check | Wizard header pill | Zero Login | *(removed)* | Item 10: Said on landing page |
| Plot Check | Wizard panel title | Forest-Safe Plot Check | Check my plot | Plainer wording |
| Plot Check | Step 1 title | 1. Pin or draw your rubber plot | Where is your rubber land? | Plainer wording |
| Plot Check | Step 1 GPS option | Capture My Location | Use my location | Plainer wording |
| Plot Check | Step 1 Draw option | Draw land corners | Draw my land | Plainer wording |
| Plot Check | Step 1 Upload option | Upload map file | Upload a map file | Plainer wording |
| Plot Check | Step 1 Village lookup | Find village or GN division (if GPS is off) | Location is off? Find your village | Plainer wording |
| Plot Check | Step 1 Manual coords | Latitude / Longitude | Enter coordinates instead | Plainer wording |
| Plot Check | Step 2 title | 2. Land paper status | Tell us about your land papers | Plainer wording |
| Plot Check | Step 2 Assistant bar | Start fast with {assistant} | Let {assistant} fill this | Plainer wording |
| Plot Check | Step 2 Tier 3 description | Undivided or inherited land. Generates Form RC123 checklist. | Shared or inherited land. You'll get a checklist to fix this (Form RC123). | Plainer wording |
| Plot Check | Step 2 Deed card title | Snap or upload deed / permit photo | Snap or upload your deed or permit | Plainer wording |
| Plot Check | Step 2 Privacy line | Processed in server RAM only and discarded immediately. | Your photo is read and then deleted straight away. We never save it, and ID numbers are hidden. | Plainer wording |
| Plot Check | Step 2 Owner label | Owner name | Owner's name | Plainer wording |
| Plot Check | Step 2 Deed size label | Acres / Roods / Perches | Land size on the deed (Acres, roods, perches) | Plainer wording |
| Plot Check | Step 2 Permit label | RDD permit code | Rubber permit number | Plainer wording |
| Plot Check | Checking state | Running TRACES boundary check, HDX GN lookup, WDPA rainforest check, and satellite 2020-vs-today composites... | Checking your land... (5 plain-language checklist steps) | Plainer wording |
| Plot Check | Step 3 RRISL limit label | RRISL annual dry rubber capacity | Rubber this land can grow in a year | Plainer wording |
| Plot Check | Step 3 Satellite section | Compare 2020 vs today (Sentinel-2 cloud-masked) | 2020 and today | Plainer wording |
| Plot Check | Step 3 Saved plots sync | Upload and check saved plots | Send and check saved plots | Plainer wording |
| Forest Watch | Group header pill | Sample data | *(removed from header; shown in group switcher menu)* | Item 9: Samples marked in group menu |
| Forest Watch | Headline KPI 2 | Forest clearing found (ha) | Inside protected forest | Item 2: Accurate reserve overlap label |
| Forest Watch | View tab 3 | Export for EU | Export for EU (TRACES) | Item 4: Names TRACES system |
| Forest Watch | Upload button | Upload supplier plots | Upload plots | Item 8: Not only suppliers |
| Forest Watch | Plot owner field | Masked name (e.g. M. J*****a) | Full farmer or estate name | Item 11: Required for supplier tracking |
| Forest Watch | Plot detail remove CTA | Remove from this shipment | Remove from group | Item 6: Group wording |
| Forest Watch | Alerts summary CTA | Export alerts (no personal data) | Summary for Forest Dept and RDD | Item 5: Matches anonymised summary sheet |
| Forest Watch | Annual ledger heading | Rubber already supplied this year, per plot | 2026 yearly record | Item 7: Shorter title |
| Assistant | Disclaimer text | {assistant} explains EUDR rules and fills draft fields, never invents GPS or approves EU exports. | {assistant} fills fields for you to check. It never guesses your location and never changes your result. | Plainer wording |
