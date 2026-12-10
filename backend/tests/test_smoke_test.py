"""Offline unit tests for scripts/smoke_test.py."""

from __future__ import annotations

import importlib.util
import json
import sys
import types
import zipfile
from pathlib import Path
from typing import Any

import shapefile
from app.core.config import Settings
from pydantic import SecretStr

REPO_ROOT = Path(__file__).resolve().parents[2]
SMOKE_SCRIPT_PATH = REPO_ROOT / "scripts" / "smoke_test.py"


def _load_smoke_module() -> Any:
    spec = importlib.util.spec_from_file_location("smoke_test_module", SMOKE_SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["smoke_test_module"] = module
    spec.loader.exec_module(module)
    return module


def test_check_ai_models_verifies_catalog_and_never_leaks_secret() -> None:
    smoke = _load_smoke_module()
    secret_val = "super-secret-api-key-999"
    settings = Settings(
        _env_file=None,
        gemini_api_key=SecretStr(secret_val),
        gemini_vision_model="model-v1-vision",
        gemini_explainer_model="model-v1-explainer",
        gemini_atlas_model="model-v1-atlas",
    )

    class _FakeModels:
        def list(self) -> list[Any]:
            return [
                types.SimpleNamespace(name="models/model-v1-vision"),
                types.SimpleNamespace(name="models/model-v1-explainer"),
                types.SimpleNamespace(name="model-v1-atlas"),
            ]

    fake_client = types.SimpleNamespace(models=_FakeModels())
    res = smoke.check_ai_models(settings, client=fake_client)
    assert res["ok"] is True
    assert res["missing_models"] == {}
    assert res["available_model_count"] == 3
    assert secret_val not in json.dumps(res)

    # Missing model test
    bad_settings = Settings(
        _env_file=None,
        gemini_api_key=SecretStr(secret_val),
        gemini_vision_model="model-v1-vision",
        gemini_explainer_model="model-missing",
        gemini_atlas_model="model-v1-atlas",
    )
    bad_res = smoke.check_ai_models(bad_settings, client=fake_client)
    assert bad_res["ok"] is False
    assert bad_res["missing_models"] == {"explainer": "model-missing"}
    assert secret_val not in json.dumps(bad_res)


def test_check_ai_models_redacts_api_key_in_exception() -> None:
    smoke = _load_smoke_module()
    secret_val = "AIzaTestSecretLeakGuard123"
    settings = Settings(
        _env_file=None,
        gemini_api_key=SecretStr(secret_val),
        gemini_vision_model="m1",
        gemini_explainer_model="m2",
        gemini_atlas_model="m3",
    )

    class _BoomModels:
        def list(self) -> list[Any]:
            raise RuntimeError(f"Request failed with key={secret_val}")

    res = smoke.check_ai_models(settings, client=types.SimpleNamespace(models=_BoomModels()))
    assert res["ok"] is False
    assert secret_val not in res["error"]
    assert "[REDACTED]" in res["error"]


def test_check_gee_handles_image_and_image_collection_assets() -> None:
    smoke = _load_smoke_module()
    settings = Settings(_env_file=None, gee_project_id="test-gee-project")

    class _FakeCompute:
        def __init__(self, value: Any) -> None:
            self._value = value

        def getInfo(self) -> Any:
            return self._value

    class _FakeImage:
        def select(self, _bands: Any) -> _FakeImage:
            return self

        def unmask(self, _value: int = 0) -> _FakeImage:
            return self

        def updateMask(self, _mask: Any) -> _FakeImage:
            return self

        def gte(self, _val: float) -> _FakeImage:
            return self

        def reduceRegion(self, **_kwargs: Any) -> _FakeCompute:
            return _FakeCompute({"Map": 0.42, "B4": 612.5})

        def getThumbURL(self, _params: dict[str, Any]) -> str:
            return "https://earthengine.googleapis.com/v1/projects/test/thumbnails/abc"

    class _FakeCollection:
        def __init__(self, size_val: int = 12) -> None:
            self._size_val = size_val

        def filterBounds(self, _roi: Any) -> _FakeCollection:
            return self

        def filterDate(self, _start: str, _end: str) -> _FakeCollection:
            return self

        def filter(self, _flt: Any) -> _FakeCollection:
            return self

        def linkCollection(self, _other: Any, _bands: list[str]) -> _FakeCollection:
            return self

        def map(self, fn: Any) -> _FakeCollection:
            _ = fn(_FakeImage())
            return self

        def mosaic(self) -> _FakeImage:
            return _FakeImage()

        def median(self) -> _FakeImage:
            return _FakeImage()

        def size(self) -> _FakeCompute:
            return _FakeCompute(self._size_val)

    class _FakePoint:
        def buffer(self, _meters: int) -> _FakePoint:
            return self

        def bounds(self) -> dict[str, Any]:
            return {"type": "Polygon", "coordinates": []}

    for asset_type in ("IMAGE", "IMAGE_COLLECTION"):
        fake_ee = types.SimpleNamespace(
            Initialize=lambda **_kwargs: None,
            Geometry=types.SimpleNamespace(Point=lambda _coords: _FakePoint()),
            data=types.SimpleNamespace(getAsset=lambda _asset, t=asset_type: {"type": t}),
            Image=lambda _asset: _FakeImage(),
            ImageCollection=lambda _asset: _FakeCollection(),
            Reducer=types.SimpleNamespace(mean=lambda: "mean"),
            Filter=types.SimpleNamespace(lt=lambda _k, _v: "lt"),
        )
        res = smoke.check_gee(settings, ee_module=fake_ee)
        assert res["ok"] is True
        assert res["jrc_asset_type"] == asset_type
        assert res["s2_scene_count"] == 12
        assert res["s2_thumb_url_ok"] is True


def test_check_firestore_round_trip_and_cleanup() -> None:
    smoke = _load_smoke_module()
    settings = Settings(_env_file=None, firebase_project_id="test-firebase-project")
    store: dict[str, dict[str, Any]] = {}

    class _FakeDocRef:
        def __init__(self, doc_id: str) -> None:
            self.doc_id = doc_id
            self.deleted = False

        def set(self, payload: dict[str, Any]) -> None:
            store[self.doc_id] = dict(payload)

        def get(self) -> Any:
            data = store.get(self.doc_id)
            return types.SimpleNamespace(
                exists=data is not None,
                to_dict=lambda: dict(data) if data is not None else None,
            )

        def delete(self) -> None:
            self.deleted = True
            store.pop(self.doc_id, None)

    class _FakeCollection:
        def __init__(self, name: str) -> None:
            self._name = name

        def document(self, doc_id: str) -> Any:
            if self._name == "probes":
                return _FakeDocRef(doc_id)
            return self

        def collection(self, name: str) -> _FakeCollection:
            return _FakeCollection(name)

    fake_client = types.SimpleNamespace(collection=lambda name: _FakeCollection(name))
    res = smoke.check_firestore(settings, client=fake_client)
    assert res["ok"] is True
    assert res["round_trip_verified"] is True
    assert res["cleaned_up"] is True
    assert store == {}


def test_check_gis_strtree_with_synthetic_hdx_and_zipped_wdpa(tmp_path: Path) -> None:
    smoke = _load_smoke_module()
    gis_dir = tmp_path / "gis_data"
    hdx_dir = gis_dir / "hdx_adm"
    wdpa_dir = gis_dir / "wdpa_lka"
    hdx_dir.mkdir(parents=True)
    wdpa_dir.mkdir(parents=True)

    # Synthetic HDX ADM4 covering Kalutara (80.12, 6.58) and Sinharaja (80.46, 6.41)
    hdx_geojson = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "adm4_name": "Kalutara Test GN",
                    "adm3_name": "Kalutara",
                    "adm2_name": "Kalutara",
                    "adm1_name": "Western",
                    "adm4_pcode": "LK1301001",
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [
                        [
                            [80.05, 6.50],
                            [80.20, 6.50],
                            [80.20, 6.65],
                            [80.05, 6.65],
                            [80.05, 6.50],
                        ]
                    ],
                },
            },
            {
                "type": "Feature",
                "properties": {
                    "adm4_name": "Sinharaja Edge GN",
                    "adm3_name": "Neluwa",
                    "adm2_name": "Galle",
                    "adm1_name": "Southern",
                    "adm4_pcode": "LK3101001",
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [
                        [
                            [80.40, 6.35],
                            [80.55, 6.35],
                            [80.55, 6.48],
                            [80.40, 6.48],
                            [80.40, 6.35],
                        ]
                    ],
                },
            },
        ],
    }
    (hdx_dir / "lka_admin4.geojson").write_text(json.dumps(hdx_geojson), encoding="utf-8")

    # Synthetic zipped WDPA shapefile containing Sinharaja polygon
    shp_prefix = tmp_path / "WDPA_Test-polygons"
    with shapefile.Writer(str(shp_prefix)) as writer:
        writer.field("WDPAID", "N", decimal=0)
        writer.field("NAME", "C", size=80)
        writer.field("DESIG_ENG", "C", size=60)
        writer.field("IUCN_CAT", "C", size=10)
        writer.poly([[[80.42, 6.38], [80.50, 6.38], [80.50, 6.45], [80.42, 6.45], [80.42, 6.38]]])
        writer.record(99999, "Sinharaja", "National Heritage Wilderness Area", "II")

    zip_path = wdpa_dir / "WDPA_WDOECM_Test_LKA_shp_0.zip"
    with zipfile.ZipFile(zip_path, "w") as zf:
        for ext in ("shp", "shx", "dbf"):
            file_path = tmp_path / f"WDPA_Test-polygons.{ext}"
            zf.write(file_path, arcname=f"WDPA_Test-polygons.{ext}")

    settings = Settings(_env_file=None, gis_data_dir=str(gis_dir))
    res = smoke.check_gis_strtree(settings)
    assert res["ok"] is True
    assert res["hdx_polygon_count"] == 2
    assert res["wdpa_polygon_count"] == 1
    assert res["kalutara_gn"] == "Kalutara Test GN"
    assert res["sinharaja_reserve"] == "Sinharaja"
    assert res["ocean_caught"] is True
    assert res["lookup_mean_ms"] < 5.0
