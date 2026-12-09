import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, "..");

function transpileTsModule(filePath, customRequire = null) {
  const source = fs.readFileSync(filePath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: filePath,
  });
  const mod = { exports: {} };
  const fallbackRequire = createRequire(filePath);
  const req = customRequire || fallbackRequire;
  new Function(
    "exports",
    "require",
    "module",
    "__filename",
    "__dirname",
    transpiled.outputText,
  )(mod.exports, req, mod, filePath, path.dirname(filePath));
  return mod.exports;
}

function loadFrontendModules() {
  const cache = new Map();
  const resolveLocal = (spec) => {
    if (!spec.startsWith("@/")) return null;
    const rel = spec.slice(2);
    const candidate = path.join(FRONTEND_DIR, "src", `${rel}.ts`);
    if (fs.existsSync(candidate)) return candidate;
    return null;
  };

  const loadByPath = (absPath) => {
    if (cache.has(absPath)) return cache.get(absPath);
    const exportsObj = transpileTsModule(absPath, (spec) => {
      const localPath = resolveLocal(spec);
      if (localPath) return loadByPath(localPath);
      if (spec.startsWith("./")) {
        const relPath = path.resolve(path.dirname(absPath), `${spec}.ts`);
        if (fs.existsSync(relPath)) return loadByPath(relPath);
      }
      return createRequire(absPath)(spec);
    });
    cache.set(absPath, exportsObj);
    return exportsObj;
  };

  return {
    api: loadByPath(path.join(FRONTEND_DIR, "src", "lib", "api.ts")),
    landReport: loadByPath(path.join(FRONTEND_DIR, "src", "lib", "landReport.ts")),
  };
}

test("parseSseEventBlock parses trace, result, CRLF, and ignores comments", () => {
  const { api } = loadFrontendModules();

  const traceFrame = api.parseSseEventBlock(
    'event: trace\r\ndata: {"step_id":"L2_HDX_ADM4","status":"ok"}',
  );
  assert.deepEqual(traceFrame, {
    event: "trace",
    data: '{"step_id":"L2_HDX_ADM4","status":"ok"}',
  });

  const resultFrame = api.parseSseEventBlock(
    ': keep-alive\nevent: result\ndata: {"verdict":{"verdict":"GREEN"}}',
  );
  assert.deepEqual(resultFrame, {
    event: "result",
    data: '{"verdict":{"verdict":"GREEN"}}',
  });

  assert.equal(api.parseSseEventBlock(": ping only"), null);
  assert.equal(api.parseSseEventBlock("   \n  "), null);
});

test("printable reports use human rule labels while GeoJSON preserves rule_id", () => {
  const { landReport } = loadFrontendModules();

  const sampleResult = {
    verdict: {
      verdict: "RED",
      rule_id: "CASE_1_WDPA_OVERLAP",
      ui_label: "Not ready yet: inside protected forest",
      reasons: ["Overlaps Sinharaja Forest Reserve"],
      rule_pack_id: "EUDR_SL_RUBBER_2026",
      explanation_text: "Plot overlaps a protected reserve boundary.",
      photo_observation_note: null,
    },
    geometry: {
      valid: true,
      geometry_type: "Polygon",
      normalized_geometry: {
        type: "Polygon",
        coordinates: [
          [
            [80.4, 6.4],
            [80.401, 6.4],
            [80.401, 6.401],
            [80.4, 6.401],
            [80.4, 6.4],
          ],
        ],
      },
      geometry_hash: "abc",
      area_ha: 1.23,
      declared_area_ha: 1.23,
      effective_area_ha: 1.23,
      centroid_lon: 80.4005,
      centroid_lat: 6.4005,
      is_swapped_coords: false,
      is_blank_point_trap: false,
      was_self_intersecting: false,
      auto_repaired: false,
      requires_polygon: false,
      errors: [],
      warnings: [],
    },
    arp: null,
    deed_area_ha: null,
    permit: null,
    consistency: null,
    hdx: {
      in_sri_lanka: true,
      is_swapped_coords: false,
      province: "Sabaragamuwa",
      district: "Ratnapura",
      ds_division: "Kalawana",
      gn_division: "Kudawa",
      gn_name_si: null,
      gn_name_ta: null,
      adm4_pcode: "LK-91",
      center_lat: 6.4,
      center_lon: 80.4,
      error_code: null,
      message: "ok",
      latency_ms: 2,
    },
    wdpa: {
      wdpa_overlap: true,
      deterministic_verdict: "RED",
      overlapping_reserves: [],
      nearest_reserve_name: "Sinharaja Forest Reserve",
      nearest_reserve_designation: "National Heritage",
      nearest_reserve_km: 0,
      within_buffer_3km: true,
      message: "Overlap",
      latency_ms: 2,
    },
    satellite: {
      provider: "gee",
      geometry_hash: "abc",
      status: "ok",
      cache_hit: true,
      latency_ms: 25,
      jrc_2020_forest: true,
      jrc_2020_forest_fraction: 0.9,
      post_2020_loss_ha: 0.25,
      loss_year: 2022,
      hansen_loss_ha: 0.25,
      radd_alert_count: 0,
      radd_alert_ha: 0,
      radd_latest_year: null,
      radd_coverage_available: true,
      thumb_2020_url: null,
      thumb_2026_url: null,
      window_2020: "2020-07-01 to 2020-12-31",
      window_2026: "2026-06-01 to 2026-12-01",
      cloud_pct_2020: 5,
      cloud_pct_2026: 10,
      cloud_fallback: false,
      cloud_fallback_note: null,
      degraded: false,
      degraded_reason: null,
      datasets: [],
      cached_at: null,
    },
    rrisl_capacity: {
      area_ha: 1.23,
      normal_annual_capacity_kg: 1845,
      ceiling_annual_capacity_kg: 3075,
      national_avg_min_kg_ha: 1200,
      national_avg_max_kg_ha: 1500,
    },
    intake: null,
    fix_card: {
      language: "en",
      verdict: "RED",
      rule_id: "CASE_1_WDPA_OVERLAP",
      headline: "Verify protected reserve boundary",
      summary: "Confirm boundary with Forest Department.",
      steps: ["Contact Range Forest Office."],
      whatsapp_text: "Check plot",
      watermark_notice: "Pre-check only. Your buyer completes the EU export check.",
    },
    rc123_checklist: null,
    citations: [],
    trace_steps: [],
    watermarked_notice: "Pre-check only. Your buyer completes the EU export check.",
  };

  const landHtml = landReport.buildPrintableLandReportHtml(sampleResult, {
    language: "en",
  });
  assert.ok(landHtml.includes("Inside protected forest"));
  assert.equal(landHtml.includes("CASE_1_WDPA_OVERLAP"), false);

  const fixHtml = landReport.buildPrintableFixCardHtml(sampleResult, {
    language: "en",
  });
  assert.ok(fixHtml.includes("Inside protected forest"));
  assert.equal(fixHtml.includes("CASE_1_WDPA_OVERLAP"), false);

  const geojson = landReport.buildLandReportGeoJson(sampleResult, {
    language: "en",
  });
  assert.equal(geojson.features[0].properties.rule_id, "CASE_1_WDPA_OVERLAP");
  assert.equal(typeof landReport.downloadPrintableHtml, "undefined");
});

test("Plot Check slice hygiene: zero lucide-react, zero legacy files, zero banned copy", () => {
  assert.equal(
    fs.existsSync(path.join(FRONTEND_DIR, "src", "components", "check", "AtlasSpeakSnapBar.tsx")),
    false,
    "AtlasSpeakSnapBar.tsx must be deleted",
  );

  const checkDir = path.join(FRONTEND_DIR, "src", "components", "check");
  const filesToScan = [
    path.join(FRONTEND_DIR, "src", "app", "check", "page.tsx"),
    path.join(FRONTEND_DIR, "src", "styles", "check.css"),
    path.join(FRONTEND_DIR, "src", "lib", "landReport.ts"),
    ...fs.readdirSync(checkDir).map((entry) => path.join(checkDir, entry)),
  ];

  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

  for (const absPath of filesToScan) {
    const content = fs.readFileSync(absPath, "utf8");
    const rel = path.relative(FRONTEND_DIR, absPath);
    assert.equal(content.includes("lucide-react"), false, `${rel} must not import lucide-react`);
    assert.equal(
      content.includes("dangerouslySetInnerHTML"),
      false,
      `${rel} must not use dangerouslySetInnerHTML`,
    );
    assert.equal(/[\u2013\u2014]/.test(content), false, `${rel} contains long dash`);
    assert.equal(emojiRe.test(content), false, `${rel} contains emoji`);

    const withoutImports = content.replace(/import\s+[\s\S]*?from\s+["'][^"']+["'];/g, "");
    assert.equal(
      /\b(Canopied|Atlas)\b/.test(withoutImports),
      false,
      `${rel} contains hardcoded Canopied or Atlas string`,
    );
  }
});
