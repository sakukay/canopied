#!/usr/bin/env python3
"""Hour-0 live dependency smoke test.

Verifies:
1. Live AI model catalog via models.list() against configured .env model IDs.
2. Live Google Earth Engine connectivity (JRC/GFC2020/V4 + 6-month cloud-masked Sentinel-2 composite).
3. Live Cloud Firestore read/write round-trip with cleanup.
4. Local git-ignored HDX ADM4 (~14,043 GN polygons) and WDPA Sri Lanka (~685 reserves)
   loaded into shapely.STRtree with < 5 ms spatial lookup latency.

Usage:
    python scripts/smoke_test.py
    python scripts/smoke_test.py --json
    python scripts/smoke_test.py --only ai,gis
"""

from __future__ import annotations

import argparse
import io
import json
import sys
import time
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

import shapefile
from shapely.geometry import Point, shape
from shapely.strtree import STRtree

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.auth import ensure_firebase_app  # noqa: E402
from app.core.config import Settings, get_settings  # noqa: E402

KALUTARA_LON_LAT = (80.12, 6.58)
SINHARAJA_LON_LAT = (80.46, 6.41)
OCEAN_SWAPPED_LON_LAT = (6.58, 80.12)


def _elapsed_ms(start_perf: float) -> float:
    return round((time.perf_counter() - start_perf) * 1000.0, 3)


def _safe_error(exc: Exception, secret_values: list[str] | None = None) -> str:
    """Format an exception message without ever leaking secret values."""
    msg = f"{type(exc).__name__}: {exc}"
    for secret in secret_values or []:
        if secret:
            msg = msg.replace(secret, "[REDACTED]")
    return msg


def check_ai_models(settings: Settings, client: Any = None) -> dict[str, Any]:
    """Verify configured AI model IDs exist in the live model catalog."""
    started = time.perf_counter()
    api_key = settings.gemini_api_key.get_secret_value().strip() if settings.gemini_api_key else ""
    configured = {
        "vision": settings.gemini_vision_model.strip(),
        "explainer": settings.gemini_explainer_model.strip(),
        "atlas": settings.gemini_atlas_model.strip(),
    }

    blank_roles = [role for role, model_id in configured.items() if not model_id]
    if client is None and not api_key:
        return {
            "ok": False,
            "latency_ms": _elapsed_ms(started),
            "billed_tier": settings.gemini_billed_tier,
            "configured_models": configured,
            "missing_models": configured,
            "available_model_count": 0,
            "sample_available_models": [],
            "error": "AI API key is not configured in Settings.",
        }

    if blank_roles:
        return {
            "ok": False,
            "latency_ms": _elapsed_ms(started),
            "billed_tier": settings.gemini_billed_tier,
            "configured_models": configured,
            "missing_models": {role: configured[role] for role in blank_roles},
            "available_model_count": 0,
            "sample_available_models": [],
            "error": f"Blank model ID(s) in configuration for role(s): {', '.join(blank_roles)}.",
        }

    try:
        if client is None:
            from google import genai

            client = genai.Client(api_key=api_key)

        available_names: set[str] = set()
        for model in client.models.list():
            raw_name = str(getattr(model, "name", "") or "").strip()
            if not raw_name:
                continue
            normalized = raw_name.removeprefix("models/")
            available_names.add(normalized)

        missing = {
            role: model_id
            for role, model_id in configured.items()
            if model_id.removeprefix("models/") not in available_names
        }
        sample_candidates = sorted(
            name
            for name in available_names
            if any(token in name.lower() for token in ("flash", "pro", "gemini", "lite", "neon", "hydrogen"))
        )[:15]
        return {
            "ok": len(missing) == 0,
            "latency_ms": _elapsed_ms(started),
            "billed_tier": settings.gemini_billed_tier,
            "configured_models": configured,
            "missing_models": missing,
            "available_model_count": len(available_names),
            "sample_available_models": sample_candidates if missing else [],
            "error": (
                f"Configured model(s) not found in live models.list(): {missing}" if missing else None
            ),
        }
    except Exception as exc:
        return {
            "ok": False,
            "latency_ms": _elapsed_ms(started),
            "billed_tier": settings.gemini_billed_tier,
            "configured_models": configured,
            "missing_models": {},
            "available_model_count": 0,
            "sample_available_models": [],
            "error": _safe_error(exc, [api_key]),
        }


def _init_ee(settings: Settings, ee_module: Any) -> None:
    project_id = (settings.gee_project_id or "").strip() or None
    sa_email = (settings.gee_service_account_email or "").strip()
    sa_key_path = (settings.gee_service_account_key_path or "").strip()

    if sa_email and sa_key_path:
        key_file = Path(sa_key_path)
        if not key_file.is_file():
            raise FileNotFoundError(f"GEE service account key file not found: {sa_key_path}")
        creds = ee_module.ServiceAccountCredentials(sa_email, str(key_file))
        ee_module.Initialize(credentials=creds, project=project_id)
        return

    if project_id:
        ee_module.Initialize(project=project_id)
    else:
        ee_module.Initialize()


def check_gee(settings: Settings, ee_module: Any = None) -> dict[str, Any]:
    """Verify live GEE JRC/GFC2020/V4 baseline and 6-month cloud-masked Sentinel-2 composite."""
    started = time.perf_counter()
    jrc_asset = "JRC/GFC2020/V4"
    end_dt = datetime.now(timezone.utc).date()
    start_dt = end_dt - timedelta(days=183)
    s2_window = f"{start_dt.isoformat()}..{end_dt.isoformat()}"

    try:
        if ee_module is None:
            import ee as live_ee

            ee_module = live_ee

        _init_ee(settings, ee_module)
        roi = ee_module.Geometry.Point(list(KALUTARA_LON_LAT)).buffer(250)

        asset_meta = ee_module.data.getAsset(jrc_asset)
        asset_type = str((asset_meta or {}).get("type", "IMAGE")).upper()
        if asset_type == "IMAGE_COLLECTION":
            jrc_img = ee_module.ImageCollection(jrc_asset).mosaic()
        else:
            jrc_img = ee_module.Image(jrc_asset)

        jrc_stats = (
            jrc_img.select("Map")
            .unmask(0)
            .reduceRegion(
                reducer=ee_module.Reducer.mean(),
                geometry=roi,
                scale=10,
                maxPixels=int(1e7),
            )
            .getInfo()
        )
        jrc_forest_fraction = jrc_stats.get("Map") if isinstance(jrc_stats, dict) else None
        if jrc_forest_fraction is None:
            raise RuntimeError(f"JRC/GFC2020/V4 reduceRegion returned no 'Map' value: {jrc_stats}")

        s2_sr = (
            ee_module.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
            .filterBounds(roi)
            .filterDate(start_dt.isoformat(), end_dt.isoformat())
            .filter(ee_module.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 80))
        )
        scene_count = int(s2_sr.size().getInfo())
        if scene_count <= 0:
            raise RuntimeError(f"No Sentinel-2 scenes found in window {s2_window} for ROI.")

        cs_plus = ee_module.ImageCollection("GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED")

        def _mask_clouds(image: Any) -> Any:
            return image.updateMask(image.select("cs_cdf").gte(0.60))

        composite = (
            s2_sr.linkCollection(cs_plus, ["cs_cdf"])
            .map(_mask_clouds)
            .median()
            .select(["B4", "B3", "B2"])
        )
        b4_stats = (
            composite.select(["B4"])
            .reduceRegion(
                reducer=ee_module.Reducer.mean(),
                geometry=roi,
                scale=20,
                maxPixels=int(1e7),
            )
            .getInfo()
        )
        b4_mean = b4_stats.get("B4") if isinstance(b4_stats, dict) else None
        if b4_mean is None:
            raise RuntimeError(f"Cloud-masked Sentinel-2 composite returned empty B4 stats: {b4_stats}")

        thumb_url = str(
            composite.getThumbURL(
                {
                    "region": roi.bounds(),
                    "dimensions": 256,
                    "min": 0,
                    "max": 3000,
                    "format": "png",
                }
            )
        )
        thumb_ok = thumb_url.startswith("https://")
        if not thumb_ok:
            raise RuntimeError(f"Unexpected GEE thumbnail URL: {thumb_url}")

        return {
            "ok": True,
            "latency_ms": _elapsed_ms(started),
            "project_id": settings.gee_project_id,
            "jrc_asset": jrc_asset,
            "jrc_asset_type": asset_type,
            "jrc_forest_fraction": round(float(jrc_forest_fraction), 4),
            "s2_window": s2_window,
            "s2_scene_count": scene_count,
            "s2_b4_mean": round(float(b4_mean), 2),
            "s2_thumb_url_ok": thumb_ok,
            "error": None,
        }
    except Exception as exc:
        return {
            "ok": False,
            "latency_ms": _elapsed_ms(started),
            "project_id": settings.gee_project_id,
            "jrc_asset": jrc_asset,
            "jrc_asset_type": None,
            "jrc_forest_fraction": None,
            "s2_window": s2_window,
            "s2_scene_count": 0,
            "s2_b4_mean": None,
            "s2_thumb_url_ok": False,
            "error": _safe_error(exc),
        }


def check_firestore(settings: Settings, client: Any = None) -> dict[str, Any]:
    """Verify live Cloud Firestore write, read, and delete round-trip."""
    started = time.perf_counter()
    probe_id = f"smoke_{uuid4().hex[:12]}"
    doc_ref = None
    cleaned_up = False

    try:
        if client is None:
            from firebase_admin import firestore as fb_firestore

            app = ensure_firebase_app(settings)
            client = fb_firestore.client(app=app)

        doc_ref = (
            client.collection("system_telemetry")
            .document("smoke_test")
            .collection("probes")
            .document(probe_id)
        )
        payload = {
            "probe_id": probe_id,
            "source": "smoke_test",
            "checked_at": datetime.now(timezone.utc).isoformat(),
        }
        doc_ref.set(payload)
        snap = doc_ref.get()
        data = snap.to_dict() if snap.exists else {}
        verified = bool(snap.exists and data.get("probe_id") == probe_id)
        if not verified:
            raise RuntimeError("Firestore probe document read-back failed to match written probe_id.")
    except Exception as exc:
        error_msg = _safe_error(exc)
        verified = False
    else:
        error_msg = None
    finally:
        if doc_ref is not None:
            try:
                doc_ref.delete()
                cleaned_up = True
            except Exception as cleanup_exc:
                cleaned_up = False
                if error_msg is None:
                    error_msg = _safe_error(cleanup_exc)

    return {
        "ok": bool(verified and cleaned_up and error_msg is None),
        "latency_ms": _elapsed_ms(started),
        "project_id": settings.firebase_project_id,
        "round_trip_verified": verified,
        "cleaned_up": cleaned_up,
        "error": error_msg,
    }


def _load_hdx_adm4(hdx_path: Path) -> tuple[list[Any], list[dict[str, str]]]:
    if not hdx_path.is_file():
        raise FileNotFoundError(f"HDX ADM4 GeoJSON not found: {hdx_path}")
    with hdx_path.open("r", encoding="utf-8") as fh:
        fc = json.load(fh)

    geoms: list[Any] = []
    meta: list[dict[str, str]] = []
    for feat in fc.get("features", []):
        geom_raw = feat.get("geometry")
        if not geom_raw:
            continue
        props = feat.get("properties") or {}
        geoms.append(shape(geom_raw))
        meta.append(
            {
                "adm4_name": str(props.get("adm4_name") or ""),
                "adm3_name": str(props.get("adm3_name") or ""),
                "adm2_name": str(props.get("adm2_name") or ""),
                "adm1_name": str(props.get("adm1_name") or ""),
                "adm4_pcode": str(props.get("adm4_pcode") or ""),
            }
        )
    return geoms, meta


def _extract_wdpa_records(
    reader: shapefile.Reader,
    geoms: list[Any],
    meta: list[dict[str, Any]],
) -> None:
    fields = [f[0] for f in reader.fields[1:]]
    for sr in reader.iterShapeRecords():
        geom_raw = sr.shape.__geo_interface__
        if not geom_raw or not geom_raw.get("coordinates"):
            continue
        rec = dict(zip(fields, sr.record))
        geoms.append(shape(geom_raw))
        meta.append(
            {
                "name": str(rec.get("NAME") or rec.get("ORIG_NAME") or ""),
                "desig_eng": str(rec.get("DESIG_ENG") or rec.get("DESIG") or ""),
                "iucn_cat": str(rec.get("IUCN_CAT") or ""),
                "wdpaid": rec.get("WDPAID"),
            }
        )


def _load_wdpa_polygons(wdpa_dir: Path) -> tuple[list[Any], list[dict[str, Any]]]:
    if not wdpa_dir.is_dir():
        raise FileNotFoundError(f"WDPA directory not found: {wdpa_dir}")

    geoms: list[Any] = []
    meta: list[dict[str, Any]] = []

    shp_files = sorted(wdpa_dir.rglob("*-polygons.shp"))
    if shp_files:
        for shp_file in shp_files:
            with shapefile.Reader(str(shp_file), encoding="utf-8", encodingErrors="replace") as reader:
                _extract_wdpa_records(reader, geoms, meta)
        return geoms, meta

    zip_files = sorted(wdpa_dir.glob("*.zip"))
    for zip_path in zip_files:
        with zipfile.ZipFile(zip_path, "r") as zf:
            names = zf.namelist()
            poly_shp_names = [n for n in names if n.lower().endswith("-polygons.shp")]
            for shp_name in poly_shp_names:
                stem = shp_name[:-4]
                shx_name = f"{stem}.shx"
                dbf_name = f"{stem}.dbf"
                if shx_name not in names or dbf_name not in names:
                    continue
                shp_buf = io.BytesIO(zf.read(shp_name))
                shx_buf = io.BytesIO(zf.read(shx_name))
                dbf_buf = io.BytesIO(zf.read(dbf_name))
                with shapefile.Reader(
                    shp=shp_buf,
                    shx=shx_buf,
                    dbf=dbf_buf,
                    encoding="utf-8",
                    encodingErrors="replace",
                ) as reader:
                    _extract_wdpa_records(reader, geoms, meta)
    return geoms, meta


def _query_first_match(
    tree: STRtree,
    meta: list[dict[str, Any]],
    lon: float,
    lat: float,
) -> dict[str, Any] | None:
    pt = Point(lon, lat)
    idxs = tree.query(pt, predicate="intersects")
    if len(idxs) == 0:
        return None
    return meta[int(idxs[0])]


def check_gis_strtree(settings: Settings) -> dict[str, Any]:
    """Load local HDX ADM4 and WDPA polygons into STRtree and verify < 5 ms spatial lookup."""
    load_started = time.perf_counter()
    gis_dir = settings.resolved_gis_data_dir
    hdx_path = gis_dir / "hdx_adm" / "lka_admin4.geojson"
    wdpa_dir = gis_dir / "wdpa_lka"

    try:
        hdx_geoms, hdx_meta = _load_hdx_adm4(hdx_path)
        wdpa_geoms, wdpa_meta = _load_wdpa_polygons(wdpa_dir)

        if not hdx_geoms:
            raise RuntimeError("Loaded 0 polygons from HDX ADM4 dataset.")
        if not wdpa_geoms:
            raise RuntimeError("Loaded 0 polygons from WDPA Sri Lanka dataset.")

        hdx_tree = STRtree(hdx_geoms)
        wdpa_tree = STRtree(wdpa_geoms)
        load_ms = _elapsed_ms(load_started)

        kalutara_gn = _query_first_match(hdx_tree, hdx_meta, *KALUTARA_LON_LAT)
        kalutara_wdpa = _query_first_match(wdpa_tree, wdpa_meta, *KALUTARA_LON_LAT)
        sinharaja_gn = _query_first_match(hdx_tree, hdx_meta, *SINHARAJA_LON_LAT)
        sinharaja_wdpa = _query_first_match(wdpa_tree, wdpa_meta, *SINHARAJA_LON_LAT)
        ocean_gn = _query_first_match(hdx_tree, hdx_meta, *OCEAN_SWAPPED_LON_LAT)
        ocean_wdpa = _query_first_match(wdpa_tree, wdpa_meta, *OCEAN_SWAPPED_LON_LAT)

        # Warm-up done above; time 20 combined HDX + WDPA spatial queries
        probe_points = [
            KALUTARA_LON_LAT,
            SINHARAJA_LON_LAT,
            OCEAN_SWAPPED_LON_LAT,
            (80.35, 7.25),
            (81.35, 6.87),
        ]
        latencies_ms: list[float] = []
        for idx in range(20):
            lon, lat = probe_points[idx % len(probe_points)]
            q_start = time.perf_counter()
            pt = Point(lon, lat)
            _ = hdx_tree.query(pt, predicate="intersects")
            _ = wdpa_tree.query(pt, predicate="intersects")
            latencies_ms.append((time.perf_counter() - q_start) * 1000.0)

        lookup_mean_ms = round(sum(latencies_ms) / len(latencies_ms), 4)
        lookup_max_ms = round(max(latencies_ms), 4)

        kalutara_ok = kalutara_gn is not None and kalutara_wdpa is None
        sinharaja_ok = (
            sinharaja_gn is not None
            and sinharaja_wdpa is not None
            and "sinharaja" in str(sinharaja_wdpa.get("name", "")).lower()
        )
        ocean_caught = ocean_gn is None and ocean_wdpa is None
        latency_ok = lookup_mean_ms < 5.0

        error_reasons: list[str] = []
        if not kalutara_ok:
            error_reasons.append(f"Kalutara check failed (gn={kalutara_gn}, wdpa={kalutara_wdpa})")
        if not sinharaja_ok:
            error_reasons.append(f"Sinharaja WDPA check failed (gn={sinharaja_gn}, wdpa={sinharaja_wdpa})")
        if not ocean_caught:
            error_reasons.append(f"Ocean coordinate trap failed (gn={ocean_gn}, wdpa={ocean_wdpa})")
        if not latency_ok:
            error_reasons.append(f"Mean STRtree lookup {lookup_mean_ms} ms >= 5.0 ms budget")

        return {
            "ok": len(error_reasons) == 0,
            "load_ms": load_ms,
            "hdx_polygon_count": len(hdx_geoms),
            "wdpa_polygon_count": len(wdpa_geoms),
            "lookup_mean_ms": lookup_mean_ms,
            "lookup_max_ms": lookup_max_ms,
            "kalutara_gn": kalutara_gn.get("adm4_name") if kalutara_gn else None,
            "sinharaja_reserve": sinharaja_wdpa.get("name") if sinharaja_wdpa else None,
            "ocean_caught": ocean_caught,
            "error": "; ".join(error_reasons) if error_reasons else None,
        }
    except Exception as exc:
        return {
            "ok": False,
            "load_ms": _elapsed_ms(load_started),
            "hdx_polygon_count": 0,
            "wdpa_polygon_count": 0,
            "lookup_mean_ms": None,
            "lookup_max_ms": None,
            "kalutara_gn": None,
            "sinharaja_reserve": None,
            "ocean_caught": False,
            "error": _safe_error(exc),
        }


def run_smoke_test(
    settings: Settings,
    selected: set[str] | None = None,
) -> dict[str, Any]:
    """Run selected Hour-0 smoke checks and return aggregate report."""
    checks_map = {
        "ai": lambda: check_ai_models(settings),
        "gee": lambda: check_gee(settings),
        "firestore": lambda: check_firestore(settings),
        "gis": lambda: check_gis_strtree(settings),
    }
    targets = [name for name in ("ai", "gee", "firestore", "gis") if selected is None or name in selected]
    results = {name: checks_map[name]() for name in targets}
    overall_ok = all(item.get("ok") is True for item in results.values())
    return {
        "overall_ok": overall_ok,
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "results": results,
    }


def _print_human_report(report: dict[str, Any]) -> None:
    print(f"Hour-0 Live Dependency Smoke Test ({report['checked_at']})")
    print("-" * 64)
    for name, res in report["results"].items():
        status = "PASS" if res.get("ok") else "FAIL"
        if name == "ai":
            models = res.get("configured_models", {})
            print(
                f"[{status}] AI Models ({res.get('latency_ms')} ms): "
                f"catalog={res.get('available_model_count')}, configured={models}"
            )
        elif name == "gee":
            print(
                f"[{status}] Google Earth Engine ({res.get('latency_ms')} ms): "
                f"asset={res.get('jrc_asset')} ({res.get('jrc_asset_type')}), "
                f"jrc_mean={res.get('jrc_forest_fraction')}, "
                f"s2_scenes={res.get('s2_scene_count')}, thumb_ok={res.get('s2_thumb_url_ok')}"
            )
        elif name == "firestore":
            print(
                f"[{status}] Cloud Firestore ({res.get('latency_ms')} ms): "
                f"project={res.get('project_id')}, round_trip={res.get('round_trip_verified')}, "
                f"cleaned_up={res.get('cleaned_up')}"
            )
        elif name == "gis":
            print(
                f"[{status}] Local GIS STRtree (load={res.get('load_ms')} ms): "
                f"HDX={res.get('hdx_polygon_count')}, WDPA={res.get('wdpa_polygon_count')}, "
                f"lookup_mean={res.get('lookup_mean_ms')} ms, lookup_max={res.get('lookup_max_ms')} ms, "
                f"kalutara_gn={res.get('kalutara_gn')}, sinharaja={res.get('sinharaja_reserve')}, "
                f"ocean_caught={res.get('ocean_caught')}"
            )
        if res.get("error"):
            print(f"       Error: {res['error']}")
            if res.get("sample_available_models"):
                print(f"       Sample available models: {res['sample_available_models']}")
    print("-" * 64)
    print(f"OVERALL: {'PASS' if report['overall_ok'] else 'FAIL'}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Hour-0 live dependency smoke test.")
    parser.add_argument(
        "--only",
        default="",
        help="Comma-separated subset of checks to run: ai,gee,firestore,gis",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Emit JSON output instead of human-readable summary.",
    )
    args = parser.parse_args()

    selected: set[str] | None = None
    if args.only.strip():
        valid = {"ai", "gee", "firestore", "gis"}
        selected = {part.strip().lower() for part in args.only.split(",") if part.strip()}
        invalid = selected - valid
        if invalid:
            print(f"ERROR: Unknown check(s): {sorted(invalid)}. Valid: {sorted(valid)}", file=sys.stderr)
            return 2

    settings = get_settings()
    report = run_smoke_test(settings, selected=selected)
    if args.json:
        print(json.dumps(report, indent=2))
    else:
        _print_human_report(report)
    return 0 if report["overall_ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
