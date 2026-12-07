# Local GIS Reference Data (`backend/data/` — Git-Ignored)

This directory is **intentionally excluded from git** to comply with Protected Planet (WDPA) non-redistribution terms and keep repository size small.

## Required Local Datasets
1. **Sri Lanka Administrative Boundaries (ADM0–ADM4 / Grama Niladhari Divisions)**
   - Source: HDX (`https://data.humdata.org/dataset/cod-ab-lka`)
   - Licence: CC BY-IGO
   - Attribution: `OCHA / Survey Department of Sri Lanka via HDX`
2. **Sri Lanka Protected Forest Reserves (WDPA)**
   - Source: Protected Planet (`https://www.protectedplanet.net/country/LKA`)
   - Licence: UNEP-WCMC / IUCN Non-Commercial Terms (do NOT commit or redistribute raw WDPA files)
   - Attribution: `UNEP-WCMC and IUCN, Protected Planet (WDPA)`

## Local Setup
Place the downloaded archives in a folder outside the repository and run:

```powershell
python scripts/fetch_gis_data.py --source "C:\path\to\GIS Data"
```

This unpacks and prepares compact Sri Lanka ADM4 and WDPA files inside `backend/data/` for startup `shapely.STRtree` indexing.
