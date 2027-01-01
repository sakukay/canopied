"""Tests for Issue #72: multi-coordinate/polygon CSV import and replanting_year passthrough."""

from __future__ import annotations

import json
from types import SimpleNamespace

from app.domain.batch import parse_feature_collection_plots
from app.domain.upload_parser import parse_structured_plot_files
from app.services.batch_audit_service import _build_error_plot_record, _build_plot_record


def _csv_quote(raw: str) -> str:
    return '"' + raw.replace('"', '""') + '"'


def test_mixed_point_and_inline_polygon_csv_formats() -> None:
    wkt_poly = (
        '"POLYGON ((80.100000 6.560000, 80.103000 6.560000, '
        '80.103000 6.563000, 80.100000 6.563000))"'
    )
    geojson_poly = _csv_quote(
        json.dumps(
            {
                "type": "Polygon",
                "coordinates": [
                    [
                        [80.11, 6.55],
                        [80.113, 6.55],
                        [80.113, 6.553],
                        [80.11, 6.553],
                    ]
                ],
            }
        )
    )
    raw_sl_latlon_ring = _csv_quote(
        json.dumps(
            [
                [6.54, 80.12],
                [6.54, 80.123],
                [6.543, 80.123],
                [6.543, 80.12],
            ]
        )
    )
    semicolon_pairs = '"6.530000,80.130000; 6.530000,80.133000; 6.533000,80.133000; 6.533000,80.130000"'

    csv_text = "\n".join(
        [
            "plot_ref,owner_name,lat,lon,area_ha,permit_code,legality_tier,replanting_year,polygon",
            "PT-01,K. Perera,6.5631,80.1023,1.2,2018/1/RP/04/S/KL/0088,1,2018,",
            f"PG-WKT,Estate A,,,5.5,,2,2021,{wkt_poly}",
            f"PG-GJ,Estate B,,,6.0,,2,,{geojson_poly}",
            f"PG-SL,Estate C,,,5.8,,2,,{raw_sl_latlon_ring}",
            f"PG-SEMI,Estate D,,,6.2,,2,,{semicolon_pairs}",
        ]
    )

    result = parse_structured_plot_files([("mixed.csv", csv_text.encode("utf-8"))], max_plots=50)
    assert result.rejected_count == 0, f"Unexpected rejections: {result.rejected_rows}"
    assert result.valid_count == 5

    by_ref = {f["properties"]["plot_ref"]: f for f in result.plots_geojson["features"]}
    assert by_ref["PT-01"]["geometry"]["type"] == "Point"
    assert by_ref["PT-01"]["properties"]["replanting_year"] == 2018

    for ref in ("PG-WKT", "PG-GJ", "PG-SL", "PG-SEMI"):
        geom = by_ref[ref]["geometry"]
        assert geom["type"] == "Polygon"
        ring = geom["coordinates"][0]
        assert ring[0] == ring[-1], f"{ref} ring must be closed"
        assert len(ring) >= 4
        # Ensure Sri Lankan [lon, lat] order normalized correctly
        assert 79.0 <= ring[0][0] <= 82.5
        assert 5.0 <= ring[0][1] <= 10.5

    assert by_ref["PG-WKT"]["properties"]["replanting_year"] == 2021


def test_polygon_only_csv_without_lat_lon_columns() -> None:
    csv_text = "\n".join(
        [
            "plot_ref,owner_name,area_ha,wkt",
            'ONLY-01,Estate One,5.2,"POLYGON((80.10 6.56, 80.103 6.56, 80.103 6.563, 80.10 6.563, 80.10 6.56))"',
        ]
    )
    result = parse_structured_plot_files([("polys.csv", csv_text.encode("utf-8"))], max_plots=50)
    assert result.valid_count == 1
    assert result.rejected_count == 0
    feat = result.plots_geojson["features"][0]
    assert feat["geometry"]["type"] == "Polygon"
    assert feat["properties"]["plot_ref"] == "ONLY-01"


def test_grouped_vertex_csv_with_and_without_order_and_over_50_raw_rows() -> None:
    # Unordered vertices with vertex_order + metadata split across rows
    ordered_csv = "\n".join(
        [
            "plot_ref,vertex_order,lat,lon,owner_name,district,gn_division,replanting_year",
            "GRP-ORD,3,6.563,80.103,,,Dodangoda,2022",
            "GRP-ORD,1,6.560,80.100,S. Fernando,Kalutara,,",
            "GRP-ORD,4,6.563,80.100,,,,",
            "GRP-ORD,2,6.560,80.103,,,,",
        ]
    )
    res_ord = parse_structured_plot_files([("ordered.csv", ordered_csv.encode("utf-8"))], max_plots=50)
    assert res_ord.rejected_count == 0
    assert res_ord.valid_count == 1
    feat = res_ord.plots_geojson["features"][0]
    assert feat["geometry"]["type"] == "Polygon"
    ring = feat["geometry"]["coordinates"][0]
    assert ring[0] == [80.1, 6.56]
    assert ring[1] == [80.103, 6.56]
    assert ring[2] == [80.103, 6.563]
    assert ring[3] == [80.1, 6.563]
    assert ring[-1] == ring[0]
    assert feat["properties"]["owner_name"] == "S. Fernando"
    assert feat["properties"]["deed_district"] == "Kalutara"
    assert feat["properties"]["deed_gn"] == "Dodangoda"
    assert feat["properties"]["replanting_year"] == 2022

    # > 50 raw vertex rows that group into 15 valid polygons (under MAX 50 plots)
    lines = ["plot_ref,lat,lon,owner_name"]
    for p in range(15):
        base_lat = 6.50 + p * 0.01
        base_lon = 80.10 + (p % 3) * 0.01
        ref = f"EST-{p + 1:02d}"
        lines.append(f"{ref},{base_lat:.6f},{base_lon:.6f},Grower {p + 1}")
        lines.append(f"{ref},{base_lat:.6f},{base_lon + 0.0025:.6f},")
        lines.append(f"{ref},{base_lat + 0.0025:.6f},{base_lon + 0.0025:.6f},")
        lines.append(f"{ref},{base_lat + 0.0025:.6f},{base_lon:.6f},")
    assert len(lines) - 1 == 60
    res_many = parse_structured_plot_files([("many_vertices.csv", "\n".join(lines).encode("utf-8"))], max_plots=50)
    assert res_many.rejected_count == 0
    assert res_many.valid_count == 15
    assert res_many.truncated_to_max is False
    assert all(f["geometry"]["type"] == "Polygon" for f in res_many.plots_geojson["features"])


def test_malformed_polygon_rows_rejected_without_crashing_valid_rows() -> None:
    csv_text = "\n".join(
        [
            "plot_ref,owner_name,lat,lon,area_ha,polygon",
            "OK-PT,Valid Point,6.5631,80.1023,1.2,",
            'BAD-FEW,Two Verts,,,1.0,"POLYGON((80.10 6.56, 80.11 6.56))"',
            'BAD-WKT,Broken WKT,,,1.0,"POLYGON((not-coords))"',
            'BAD-JSON,Broken JSON,,,1.0,"{bad json"',
            'BAD-SEMI,Bad Semi,,,1.0,"6.56,80.10; 6.56,80.11"',
            "BAD-GRP,Group Two,6.560,80.100,1.0,",
            "BAD-GRP,Group Two,6.560,80.102,1.0,",
        ]
    )
    res = parse_structured_plot_files([("mixed_bad.csv", csv_text.encode("utf-8"))], max_plots=50)
    assert res.valid_count == 1
    assert res.plots_geojson["features"][0]["properties"]["plot_ref"] == "OK-PT"
    assert res.rejected_count == 5


def test_replanting_year_passthrough_in_batch_and_audit_record() -> None:
    fc = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "plot_ref": "RP-01",
                    "owner_name": "N. Silva",
                    "declared_area_ha": 1.5,
                    "replanting_year": 2022,
                    "legality_tier": 2,
                },
                "geometry": {"type": "Point", "coordinates": [80.12, 6.58]},
            },
            {
                "type": "Feature",
                "properties": {
                    "plot_ref": "RP-BAD",
                    "owner_name": "K. Silva",
                    "declared_area_ha": 1.0,
                    "replanting_year": 1800,
                    "legality_tier": 2,
                },
                "geometry": {"type": "Point", "coordinates": [80.13, 6.59]},
            },
        ],
    }
    specs = parse_feature_collection_plots(fc)
    assert specs[0]["replanting_year"] == 2022
    assert specs[1]["replanting_year"] is None

    err_rec = _build_error_plot_record(specs[0], "boom")
    assert err_rec["replanting_year"] == 2022

    fake_result = SimpleNamespace(
        geometry=SimpleNamespace(
            normalized_geometry={"type": "Point", "coordinates": [80.12, 6.58]},
            effective_area_ha=1.5,
            geometry_hash="abc123",
            is_swapped_coords=False,
        ),
        hdx=SimpleNamespace(district="Kalutara", ds_division="Dodangoda", gn_division="Dodangoda", in_sri_lanka=True),
        wdpa=SimpleNamespace(wdpa_overlap=False, nearest_reserve_km=8.0, nearest_reserve_name="Sinharaja"),
        satellite=SimpleNamespace(
            jrc_2020_forest=False,
            post_2020_loss_ha=0.0,
            loss_year=None,
            thumb_2020_url=None,
            thumb_2026_url=None,
            cloud_pct_2020=None,
            cloud_pct_2026=None,
            cloud_fallback=False,
            cloud_fallback_note=None,
            status="ok",
        ),
        permit=SimpleNamespace(valid=True, permit_type="RP", year=2019),
        verdict=SimpleNamespace(
            verdict="GREEN",
            rule_id="CASE_7_PRE_CUTOFF_CLEAN",
            ui_label="Ready",
            explanation_text="Clean.",
        ),
        trace_steps=[],
    )
    ok_rec = _build_plot_record(specs[0], fake_result, {})  # type: ignore[arg-type]
    assert ok_rec["replanting_year"] == 2022
    ok_fallback = _build_plot_record(specs[1], fake_result, {})  # type: ignore[arg-type]
    assert ok_fallback["replanting_year"] == 2019


def test_pii_redacted_in_polygon_rejections_and_inf_numeric_safe() -> None:
    csv_text = "\n".join(
        [
            "plot_ref,owner_name,lat,lon,area_ha,legality_tier,replanting_year,polygon",
            'BAD-PII,Grower,,,1.0,inf,inf,"6.56,80.10; 851234567V,0771234567; 6.57,80.11"',
            "OK-INF,Safe Point,6.5631,80.1023,1.2,inf,-inf,",
        ]
    )
    res = parse_structured_plot_files([("pii_inf.csv", csv_text.encode("utf-8"))], max_plots=50)
    assert res.valid_count == 1
    assert res.rejected_count == 1
    reason = res.rejected_rows[0].reason
    assert "851234567V" not in reason
    assert "0771234567" not in reason
    ok_props = res.plots_geojson["features"][0]["properties"]
    assert ok_props["legality_tier"] == 2
    assert "replanting_year" not in ok_props

    # Ensure batch.py also ignores inf/-inf cleanly without OverflowError
    specs = parse_feature_collection_plots(
        {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "properties": {
                        "plot_ref": "INF-1",
                        "owner_name": "K. Silva",
                        "declared_area_ha": "inf",
                        "legality_tier": "inf",
                        "replanting_year": "-inf",
                    },
                    "geometry": {"type": "Point", "coordinates": [80.12, 6.58]},
                }
            ],
        }
    )
    assert specs[0]["declared_area_ha"] is None
    assert specs[0]["legality_tier"] == 2
    assert specs[0]["replanting_year"] is None
