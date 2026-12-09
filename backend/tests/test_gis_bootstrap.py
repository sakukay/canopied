"""Unit tests for optional private GCS GIS bootstrap, fallback, and deploy config hygiene."""

from __future__ import annotations

import gzip
import json
import shutil
import tempfile
import zipfile
from pathlib import Path

import pytest
import shapefile
from app.core.config import REPO_ROOT, Settings
from app.db.firestore_repo import InMemoryFirestoreRepository
from app.main import create_app
from app.services import gis_bootstrap
from fastapi.testclient import TestClient


class _FakeBlob:
    def __init__(self, name: str, payload: bytes) -> None:
        self.name = name
        self._payload = payload
        self.download_calls = 0

    def download_to_filename(self, filename: str) -> None:
        self.download_calls += 1
        Path(filename).write_bytes(self._payload)


class _FakeBucket:
    def __init__(self, blobs: list[_FakeBlob]) -> None:
        self._blobs = blobs
        self.list_prefixes: list[str | None] = []

    def list_blobs(self, prefix: str | None = None) -> list[_FakeBlob]:
        self.list_prefixes.append(prefix)
        if not prefix:
            return list(self._blobs)
        return [blob for blob in self._blobs if blob.name.startswith(prefix)]


class _FakeStorageClient:
    def __init__(self, blobs: list[_FakeBlob]) -> None:
        self.bucket_obj = _FakeBucket(blobs)
        self.requested_buckets: list[str] = []

    def bucket(self, name: str) -> _FakeBucket:
        self.requested_buckets.append(name)
        return self.bucket_obj


def _build_synthetic_gis_payloads(tmp_path: Path) -> tuple[bytes, bytes]:
    hdx_geojson = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "adm4_name": "Ihala Kudaligama",
                    "adm3_name": "Agalawatta",
                    "adm2_name": "Kalutara",
                    "adm1_name": "Western",
                    "adm4_pcode": "LK1309001",
                    "center_lat": 6.58,
                    "center_lon": 80.12,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[80.05, 6.50], [80.20, 6.50], [80.20, 6.65], [80.05, 6.65], [80.05, 6.50]]],
                },
            },
            {
                "type": "Feature",
                "properties": {
                    "adm4_name": "Sinharaja Edge",
                    "adm3_name": "Neluwa",
                    "adm2_name": "Galle",
                    "adm1_name": "Southern",
                    "adm4_pcode": "LK3101001",
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[80.40, 6.35], [80.55, 6.35], [80.55, 6.48], [80.40, 6.48], [80.40, 6.35]]],
                },
            },
        ],
    }
    hdx_bytes = json.dumps(hdx_geojson).encode("utf-8")

    shp_prefix = tmp_path / "WDPA_Synth-polygons"
    with shapefile.Writer(str(shp_prefix)) as writer:
        writer.field("SITE_ID", "N", decimal=0)
        writer.field("NAME_ENG", "C", size=80)
        writer.field("DESIG_ENG", "C", size=60)
        writer.field("IUCN_CAT", "C", size=10)
        writer.poly([[[80.42, 6.38], [80.50, 6.38], [80.50, 6.45], [80.42, 6.45], [80.42, 6.38]]])
        writer.record(99999, "Sinharaja Forest Reserve", "National Heritage Wilderness Area", "II")

    wdpa_zip = tmp_path / "WDPA_Synth_LKA_shp_0.zip"
    with zipfile.ZipFile(wdpa_zip, "w") as zf:
        zf.write(tmp_path / "WDPA_Synth-polygons.shp", arcname="WDPA_Synth-polygons.shp")
        zf.write(tmp_path / "WDPA_Synth-polygons.shx", arcname="WDPA_Synth-polygons.shx")
        zf.write(tmp_path / "WDPA_Synth-polygons.dbf", arcname="WDPA_Synth-polygons.dbf")
    return hdx_bytes, wdpa_zip.read_bytes()


def test_gcs_bootstrap_loads_index_skips_extraneous_and_cleans_temp_dir(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    hdx_bytes, wdpa_zip_bytes = _build_synthetic_gis_payloads(tmp_path)

    hdx_blob = _FakeBlob("gis/hdx_adm/lka_admin4.geojson", hdx_bytes)
    wdpa_blob = _FakeBlob("gis/wdpa_lka/WDPA_Synth_LKA_shp_0.zip", wdpa_zip_bytes)
    pdf_blob = _FakeBlob("gis/wdpa_lka/Manual.pdf", b"%PDF-1.4")
    admin0_blob = _FakeBlob("gis/hdx_adm/lka_admin0.geojson", b"{}")
    csv_blob = _FakeBlob("gis/wdpa_lka/WDPA_sources_Dec2026.csv", b"a,b")

    fake_client = _FakeStorageClient([hdx_blob, wdpa_blob, pdf_blob, admin0_blob, csv_blob])
    created_dirs: list[Path] = []
    real_tempdir = tempfile.TemporaryDirectory

    class _TrackingTempDir:
        def __init__(self, *args: object, **kwargs: object) -> None:
            self._inner = real_tempdir(*args, **kwargs)

        def __enter__(self) -> str:
            path = self._inner.__enter__()
            created_dirs.append(Path(path))
            return path

        def __exit__(self, exc_type: object, exc: object, tb: object) -> bool | None:
            return self._inner.__exit__(exc_type, exc, tb)

    monkeypatch.setattr(gis_bootstrap.tempfile, "TemporaryDirectory", _TrackingTempDir)

    settings = Settings(
        _env_file=None,
        environment="staging",
        auth_mode="firebase",
        gis_data_gcs_bucket="gs://private-gis-bucket/",
        gis_data_gcs_prefix="/gis/",
    )
    index = gis_bootstrap.load_gis_index_from_gcs(settings, storage_client=fake_client)

    assert fake_client.requested_buckets == ["private-gis-bucket"]
    assert fake_client.bucket_obj.list_prefixes == ["gis/"]
    assert hdx_blob.download_calls == 1
    assert wdpa_blob.download_calls == 1
    assert pdf_blob.download_calls == 0
    assert admin0_blob.download_calls == 0
    assert csv_blob.download_calls == 0

    assert index.is_loaded is True
    assert index.lookup_hdx_adm4((80.12, 6.58)).district == "Kalutara"
    assert index.check_wdpa_protected_forest((80.46, 6.41)).deterministic_verdict == "RED"
    assert len(created_dirs) == 1
    assert not created_dirs[0].exists()


def test_gcs_bootstrap_supports_gzipped_hdx_nested_wdpa_and_blocks_traversal(
    tmp_path: Path,
) -> None:
    hdx_bytes, inner_wdpa_bytes = _build_synthetic_gis_payloads(tmp_path)
    hdx_gz_bytes = gzip.compress(hdx_bytes)

    outer_zip_path = tmp_path / "WDPA_Dec2026_LKA_shp.zip"
    with zipfile.ZipFile(outer_zip_path, "w") as zf:
        zf.writestr("WDPA_Synth_LKA_shp_0.zip", inner_wdpa_bytes)
        zf.writestr("../../evil.shp", b"malicious")

    blobs = [
        _FakeBlob("hdx_adm/lka_admin4.geojson.gz", hdx_gz_bytes),
        _FakeBlob("wdpa_lka/WDPA_Dec2026_LKA_shp.zip", outer_zip_path.read_bytes()),
        _FakeBlob("../escape.geojson", b"bad"),
        _FakeBlob("/etc/passwd", b"bad"),
        _FakeBlob("hdx_adm/../../x.geojson", b"bad"),
        _FakeBlob("wdpa_lka\\bad.zip", b"bad"),
    ]
    fake_client = _FakeStorageClient(blobs)
    target_dir = tmp_path / "target"

    counts = gis_bootstrap.download_gis_from_gcs(
        "private-gis-bucket",
        target_dir,
        storage_client=fake_client,
    )
    assert counts == {"hdx_files": 1, "wdpa_files": 1}
    assert (target_dir / "hdx_adm" / "lka_admin4.geojson").is_file()
    assert (target_dir / "wdpa_lka" / "WDPA_Synth_LKA_shp_0.zip").is_file()
    assert not (target_dir / "wdpa_lka" / "WDPA_Dec2026_LKA_shp.zip").exists()
    assert not (tmp_path / "evil.shp").exists()
    assert blobs[2].download_calls == 0
    assert blobs[3].download_calls == 0
    assert blobs[4].download_calls == 0
    assert blobs[5].download_calls == 0


def test_load_startup_gis_index_behavior_and_app_lifespan(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 1. environment="test" stays fast/offline even when bucket is set.
    called = {"gcs": 0}

    def _fail_if_called(*args: object, **kwargs: object) -> object:
        called["gcs"] += 1
        raise AssertionError("GCS loader should not run in test environment")

    monkeypatch.setattr(gis_bootstrap, "load_gis_index_from_gcs", _fail_if_called)
    test_settings = Settings(
        _env_file=None,
        environment="test",
        auth_mode="test",
        gis_data_gcs_bucket="my-bucket",
    )
    assert gis_bootstrap.load_startup_gis_index(test_settings) is None
    assert called["gcs"] == 0

    # 2. environment="staging" with GCS bucket uses GCS loader and sets gis_loaded=True.
    hdx_bytes, wdpa_zip_bytes = _build_synthetic_gis_payloads(tmp_path)
    local_dir = tmp_path / "local_gis"
    (local_dir / "hdx_adm").mkdir(parents=True)
    (local_dir / "wdpa_lka").mkdir(parents=True)
    (local_dir / "hdx_adm" / "lka_admin4.geojson").write_bytes(hdx_bytes)
    (local_dir / "wdpa_lka" / "WDPA_Synth_LKA_shp_0.zip").write_bytes(wdpa_zip_bytes)

    from app.domain.gis_index import GISIndex

    synthetic_index = GISIndex.from_data_dir(local_dir)
    monkeypatch.setattr(gis_bootstrap, "load_gis_index_from_gcs", lambda settings, **kw: synthetic_index)

    staging_settings = Settings(
        _env_file=None,
        environment="staging",
        auth_mode="test",
        gis_data_gcs_bucket="my-bucket",
        gis_data_dir=str(tmp_path / "missing_local"),
    )
    app_gcs = create_app(settings=staging_settings, repo=InMemoryFirestoreRepository())
    with TestClient(app_gcs) as client:
        resp = client.get("/api/v1/health")
    assert resp.status_code == 200
    assert resp.json()["gis_loaded"] is True

    # 3. environment="development" without GCS bucket loads local gis_data_dir cleanly.
    dev_settings = Settings(
        _env_file=None,
        environment="development",
        auth_mode="test",
        gis_data_gcs_bucket=None,
        gis_data_dir=str(local_dir),
    )
    loaded_local = gis_bootstrap.load_startup_gis_index(dev_settings)
    assert loaded_local is not None and loaded_local.is_loaded is True

    # 4. GCS failure + missing local directory degrades cleanly instead of crashing startup.
    def _boom(*args: object, **kwargs: object) -> object:
        raise RuntimeError("GCS unreachable")

    monkeypatch.setattr(gis_bootstrap, "load_gis_index_from_gcs", _boom)
    missing_dir = tmp_path / "nonexistent_gis"
    if missing_dir.exists():
        shutil.rmtree(missing_dir)
    degraded_settings = Settings(
        _env_file=None,
        environment="staging",
        auth_mode="test",
        gis_data_gcs_bucket="my-bucket",
        gis_data_dir=str(missing_dir),
    )
    app_degraded = create_app(settings=degraded_settings, repo=InMemoryFirestoreRepository())
    with TestClient(app_degraded) as client:
        resp_degraded = client.get("/api/v1/health")
    assert resp_degraded.status_code == 200
    assert resp_degraded.json()["gis_loaded"] is False


def test_deploy_configs_and_dockerfile_hygiene() -> None:
    dockerfile_text = (REPO_ROOT / "backend" / "Dockerfile").read_text(encoding="utf-8")
    assert "EXPOSE 8080" in dockerfile_text
    assert "COPY app ./app" in dockerfile_text
    assert "COPY rule_packs ./rule_packs" in dockerfile_text
    assert "COPY . ." not in dockerfile_text
    assert "COPY data" not in dockerfile_text
    assert "USER appuser" in dockerfile_text

    dockerignore_text = (REPO_ROOT / "backend" / ".dockerignore").read_text(encoding="utf-8")
    assert "data/" in dockerignore_text
    assert ".env" in dockerignore_text

    apphosting_text = (REPO_ROOT / "frontend" / "apphosting.yaml").read_text(encoding="utf-8")
    assert "NEXT_PUBLIC_API_BASE_URL" in apphosting_text
    assert "REPLACE-WITH-" in apphosting_text
    assert "AIza" not in apphosting_text

    sw_text = (REPO_ROOT / "frontend" / "public" / "sw.js").read_text(encoding="utf-8")
    assert "forest-check-shell-v3" in sw_text
    assert "forest-check-shell-v2" not in sw_text
    assert "forest-check-shell-v1" not in sw_text
    assert "localhost" in sw_text
    assert "127.0.0.1" in sw_text
    assert "Canopied" not in sw_text
    assert "Atlas" not in sw_text

    next_config_text = (REPO_ROOT / "frontend" / "next.config.ts").read_text(encoding="utf-8")
    assert "FIREBASE_WEBAPP_CONFIG" in next_config_text
    assert "AIza" not in next_config_text
