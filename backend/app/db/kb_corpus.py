"""Verified EUDR, TRACES NT v3.0, RRISL, RDD, and PDPA knowledge corpus for SQLite FTS5."""

from __future__ import annotations

KB_ENTRIES: tuple[dict[str, str], ...] = (
    {
        "doc_source": "EU EUDR User Guide for Economic Operators v3.0 (16 Sep 2026)",
        "section_ref": "EUDR User Guide v3.0, p. 30",
        "content": (
            "Plot area cutoffs and the blank-point 4 ha TRACES trap: Minimum plot area is 0.1 ha "
            "(roughly 40 perches). Plots <= 4.0 ha may be submitted as a single Point with declared "
            "area or as a Polygon. Plots > 4.0 ha MUST be submitted as a closed Polygon boundary. "
            "Warning: if a Point geometry is uploaded to TRACES NT without an Area property, TRACES "
            "silently defaults the plot area to 4.0 ha, which can misclassify smallholders and distort "
            "yield calculations."
        ),
    },
    {
        "doc_source": "EU EUDR User Guide for Economic Operators v3.0 (16 Sep 2026)",
        "section_ref": "EUDR User Guide v3.0, pp. 28, 35",
        "content": (
            "TRACES NT GeoJSON coordinate system and precision rules: Coordinates must use WGS 84 "
            "(EPSG:4326) in strict [longitude, latitude] order, formatted and validated to 6 decimal "
            "places (approx. 10 cm precision) under RFC 7946 GeoJSON. Polygon linear rings must be "
            "closed (first coordinate equals last coordinate) with zero self-intersections. Separate "
            "GeoJSON files are mandatory per Country of Production."
        ),
    },
    {
        "doc_source": "EU EUDR User Guide for Economic Operators v3.0 (16 Sep 2026)",
        "section_ref": "EUDR User Guide v3.0, p. 27 & Annex 2, p. 75",
        "content": (
            "Rubber HS codes and mandatory supplementary unit NAR: Net Mass (kg) is mandatory for "
            "rubber HS codes 4001 (natural rubber sheets, crepe, TSR, latex), 4005, 4011 (new "
            "pneumatic tires), 4013 (inner tubes), and 4015 (gloves and apparel). Supplementary unit "
            "NAR (Number of items) is mandatory in TRACES NT for HS 4011 and HS 4013. Exporting HS "
            "4011 or 4013 without a valid positive integer NAR count blocks DDS submission."
        ),
    },
    {
        "doc_source": "EU EUDR User Guide for Economic Operators v3.0 (16 Sep 2026)",
        "section_ref": "EUDR User Guide v3.0, pp. 24, 28, 34, 37-41, 64; Regulation (EU) 2023/1115, Art. 12",
        "content": (
            "TRACES NT file scale limits, amendment window, and record retention: Maximum 25 MB per "
            "GeoJSON or Due Diligence Statement (DDS), maximum 1,000 producers per commodity, and "
            "maximum 10,000 producers per DDS. Operators have a 72-hour window to amend or withdraw a "
            "submitted DDS and must retain compliance audit records and geolocation evidence for at "
            "least 5 years under Regulation (EU) 2023/1115 Article 12."
        ),
    },
    {
        "doc_source": "Regulation (EU) 2023/1115 on Deforestation-Free Products",
        "section_ref": "Regulation (EU) 2023/1115, Art. 2(13) & Art. 3(a)",
        "content": (
            "Deforestation cutoff date 31 December 2020: Relevant commodities and products, including "
            "natural rubber, may only be placed on or exported from the EU market if they are "
            "deforestation-free, meaning produced on land not subject to deforestation after 31 "
            "December 2020. There are zero carbon-offset exceptions, and clearing natural forest after "
            "the 2020 cutoff date blocks EU compliance regardless of permits."
        ),
    },
    {
        "doc_source": "Regulation (EU) 2023/1115 & FAO Global Forest Resources Assessment",
        "section_ref": "Regulation (EU) 2023/1115, Art. 2(4)-(5); FAO FRA",
        "content": (
            "Forest definition and rubber replanting distinction: Under EUDR Art. 2(4)-(5) and FAO "
            "FRA definitions, forest means land spanning more than 0.5 hectares with trees higher "
            "than 5 meters and canopy cover over 10 percent, excluding land predominantly under "
            "agricultural or urban land use. Established rubber plantations are agricultural land, so "
            "rubber-to-rubber replanting on existing non-forest agricultural land is not "
            "deforestation when backed by valid replanting evidence (such as an RDD RP permit)."
        ),
    },
    {
        "doc_source": "Regulation (EU) 2025/2650 (Amending Regulation (EU) 2023/1115)",
        "section_ref": "Regulation (EU) 2025/2650, Art. 1",
        "content": (
            "EUDR enforcement dates: Large and medium operators must comply by 30 December 2026; "
            "micro and small enterprises must comply by 30 June 2027. The 31 December 2020 "
            "deforestation cutoff date remains unchanged across all amendments."
        ),
    },
    {
        "doc_source": "Commission Implementing Regulation (EU) 2025/1093",
        "section_ref": "Commission Implementing Regulation (EU) 2025/1093; Regulation (EU) 2023/1115, Art. 13",
        "content": (
            "Sri Lanka Country Risk Tier (Low Risk) and Simplified Due Diligence: Sri Lanka is "
            "classified as Low Risk under Article 29 benchmarking, making Sri Lankan rubber operators "
            "eligible for Article 13 Simplified Due Diligence. However, exact plot geolocation "
            "(EPSG:4326), zero post-2020 deforestation, compliance with local land and permit laws, "
            "and strict separation from standard or high-risk rubber remain mandatory."
        ),
    },
    {
        "doc_source": "Regulation (EU) 2023/1115 on Deforestation-Free Products",
        "section_ref": "Regulation (EU) 2023/1115, Art. 4, Art. 9, Art. 10 & Art. 33",
        "content": (
            "Due Diligence Statement (DDS) and legality requirements: Article 4 requires operators "
            "to submit a DDS in the TRACES Information System (Art. 33) before placing or exporting "
            "covered products. Article 9 requires collecting product HS code, net mass, country of "
            "production, plot geolocation, and conclusive legality documentation under Article 3(b). "
            "Article 10 requires risk assessment to ensure zero or negligible risk before export."
        ),
    },
    {
        "doc_source": "Regulation (EU) 2023/1115 & Protected Areas (WDPA)",
        "section_ref": "Regulation (EU) 2023/1115, Art. 2(4), Art. 3(b) & Sri Lanka Forest Ordinance",
        "content": (
            "Protected rainforest and reserve buffer shield: Any plot overlapping a World Database "
            "on Protected Areas (WDPA) boundary in Sri Lanka, such as Sinharaja Forest Reserve, Peak "
            "Wilderness, Kanneliya, or Knuckles, violates national forest protection legality and "
            "triggers an immediate RED hard block. Plots within a 3 km buffer of a protected reserve "
            "are highlighted for proximity watchdog monitoring."
        ),
    },
    {
        "doc_source": "Rubber Research Institute of Sri Lanka (RRISL) Yield Benchmarks",
        "section_ref": "RRISL National Yield Stats & RRIC 121 Clone Trials",
        "content": (
            "Sri Lanka rubber 3-zone annual yield checks and volume laundering prevention: National "
            "realized smallholder field average is 640-840 kg dry natural rubber per hectare per "
            "year. Green zone <= 1,500 kg/ha/yr (RRISL normal target). Amber zone 1,500-2,500 "
            "kg/ha/yr requires human verification of elite clone RRIC 121 or buffer stock (trial peak "
            "2,513 kg/ha/yr). Red zone > 2,500 kg/ha/yr blocks export as exceeding biological ceiling "
            "or indicating volume mixing or cumulative plot reuse across shipments."
        ),
    },
    {
        "doc_source": "Rubber Research Institute / Manufacturing BOM Ratios",
        "section_ref": "ISO Natural Rubber Content (BOM) & Dry Rubber Content (DRC) Presets",
        "content": (
            "Implied Dry Natural Rubber (NR) mass formula: Implied Dry NR (kg) = Net Mass (kg) * "
            "Natural Rubber Content Ratio. Default editable BOM presets: HS 4001 dry sheet/crepe/TSR "
            "1.00 (100%), HS 4001 latex concentrate 0.60 (60% DRC), HS 4011 solid industrial tire "
            "0.45 (45%), HS 4011 pneumatic tire 0.20 (20%), HS 4013 inner tube 0.25 (25%), HS 4015 "
            "unlined glove 0.90 (90%) and fabric-lined glove 0.55 (55%)."
        ),
    },
    {
        "doc_source": "Sri Lanka Survey Identity & Deed Extent Conversion",
        "section_ref": "Sri Lanka A-R-P Survey Math & Boundary Cross-Check",
        "content": (
            "Sri Lankan Acres-Roods-Perches (A-R-P) extent conversion: 1 Acre = 0.40468564224 ha, "
            "1 Rood = 0.10117141056 ha, and 1 Perch = 0.002529285264 ha (160 perches per acre). "
            "Comparing deed area against measured WGS84 geodesic GPS area: <= 15% difference is "
            "Green, 15% to 30% difference is Amber (boundary review), and > 30% difference is Red."
        ),
    },
    {
        "doc_source": "Sri Lanka Rubber Development Department (RDD) Permit & Title Guidance",
        "section_ref": "RDD Permit Schema & Tier 3 Form RC123 Land Confirmation",
        "content": (
            "Sri Lanka RDD permit structure and Tier 3 undivided family land rescue: Voluntary RDD "
            "permits follow YYYY/cycle/(NP|RP)/range/(S|E)/district/serial where NP is New Planting, "
            "RP is Replanting, S is Smallholder, and E is Estate. For Tier 3 farmers cultivating "
            "undivided or inherited family land without a deed in their own name, Form RC123 paired "
            "with a Grama Niladhari (GN) Land Confirmation Checklist provides a structured legality "
            "remediation path without blocking plot pre-checks. Original ID and deed sighting stay "
            "with the human buyer."
        ),
    },
    {
        "doc_source": "Sri Lanka Personal Data Protection Act (PDPA, Act No. 9 of 2022)",
        "section_ref": "Sri Lanka PDPA Act No. 9 of 2022 & DRP Smart NIC Standard",
        "content": (
            "Privacy, data minimization, and RAM-only photo handling: Under PDPA 2022 principles, "
            "uploaded deed, permit, and field photos are processed strictly in server RAM (BytesIO) "
            "and discarded immediately after extraction. Legacy 9-digit NICs (e.g., 851234567V) and "
            "modern 12-digit NICs (e.g., 199012345678), as well as Sri Lankan phone numbers, are "
            "masked before API responses or logs."
        ),
    },
)
