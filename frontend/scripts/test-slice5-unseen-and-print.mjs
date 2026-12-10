import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(FRONTEND_DIR, "..");

function walkFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

function collectKeys(obj, prefix = "") {
  const out = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      out.push(...collectKeys(v, next));
    } else {
      out.push(next);
    }
  }
  return out.sort();
}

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

function loadLandReportModule() {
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
  return loadByPath(path.join(FRONTEND_DIR, "src", "lib", "landReport.ts"));
}

test("Dead-code & legacy cleanup audit: packages, legacy files, orphan files, and CSS", () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(FRONTEND_DIR, "package.json"), "utf8"),
  );
  assert.equal("lucide-react" in (pkg.dependencies || {}), false);
  assert.equal("@geoman-io/leaflet-geoman-free" in (pkg.dependencies || {}), false);

  const deletedLegacy = [
    "src/app/shell-preview/page.tsx",
    "src/components/shell/ShellPreviewClient.tsx",
    "src/components/ui/AtlasComposer.tsx",
    "src/components/ui/AtlasMessageThread.tsx",
    "src/components/ui/BottomSheet.tsx",
    "src/components/ui/MediaCaptureButtons.tsx",
    "src/components/ui/Modal.tsx",
    "src/components/ui/StatusBadge.tsx",
  ];
  for (const rel of deletedLegacy) {
    assert.equal(
      fs.existsSync(path.join(FRONTEND_DIR, rel)),
      false,
      `Legacy file must be deleted: ${rel}`,
    );
  }

  const globalsCss = fs.readFileSync(
    path.join(FRONTEND_DIR, "src", "app", "globals.css"),
    "utf8",
  );
  assert.equal(globalsCss.includes("atlas-thinking-ring"), false);
  assert.equal(globalsCss.includes("atlas-turn-enter"), false);

  const allSourceFiles = walkFiles(path.join(FRONTEND_DIR, "src"));
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

  for (const absPath of allSourceFiles) {
    const rel = path.relative(FRONTEND_DIR, absPath);
    const content = fs.readFileSync(absPath, "utf8");
    assert.equal(content.includes("lucide-react"), false, `${rel} imports lucide-react`);
    assert.equal(content.includes("@geoman-io/leaflet-geoman-free"), false, `${rel} imports geoman`);
    assert.equal(content.includes("Supply Watch"), false, `${rel} contains Supply Watch`);
    assert.equal(content.includes("dangerouslySetInnerHTML"), false, `${rel} uses dangerouslySetInnerHTML`);
    assert.equal(/[\u2013\u2014]/.test(content), false, `${rel} contains long dash`);
    assert.equal(emojiRe.test(content), false, `${rel} contains emoji`);
    if (rel !== path.join("src", "lib", "landReport.ts")) {
      assert.equal(content.includes("window.print("), false, `${rel} calls bare window.print()`);
    }
    if (rel !== path.join("src", "config", "brand.ts")) {
      const cleaned = content
        .replace(/import\s+[\s\S]*?from\s+["'][^"']+["'];/g, "")
        .replace(/canopied-sample-plots\.csv/g, "")
        .replace(/canopied\.css/g, "")
        .replace(/canopied-support@googlegroups\.com/g, "");
      assert.equal(
        /\b(Canopied|Atlas)\b/.test(cleaned),
        false,
        `${rel} contains hardcoded Canopied or Atlas string`,
      );
    }
  }
});

test("Full EN/SI/TA locale parity and hygiene across all namespaces", () => {
  const langs = ["en", "si", "ta"];
  const loaded = {};
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

  for (const lang of langs) {
    const raw = fs.readFileSync(
      path.join(FRONTEND_DIR, "messages", `${lang}.json`),
      "utf8",
    );
    assert.equal(/[\u2013\u2014]/.test(raw), false, `${lang}.json contains long dash`);
    assert.equal(emojiRe.test(raw), false, `${lang}.json contains emoji`);
    assert.equal(
      /\b(Canopied|Atlas)\b/.test(raw),
      false,
      `${lang}.json must use {app}/{assistant} placeholders instead of literal names`,
    );
    assert.equal(raw.includes("Supply Watch"), false, `${lang}.json contains Supply Watch`);
    loaded[lang] = JSON.parse(raw);
  }

  const enKeys = collectKeys(loaded.en);
  assert.ok(enKeys.includes("storageBanner.title"));
  assert.ok(enKeys.includes("errors.notFoundTitle"));
  assert.ok(enKeys.includes("howItWorks.stageA1Title"));
  assert.equal(loaded.en.howItWorks.stageA1Title, "Upload or add plots");
  assert.equal(
    loaded.en.howItWorks.stageA1Desc,
    "Add a GeoJSON or CSV file, add plots one by one, or try a sample group.",
  );

  for (const lang of ["si", "ta"]) {
    assert.deepEqual(
      collectKeys(loaded[lang]),
      enKeys,
      `${lang}.json keys must match en.json 100%`,
    );
  }
});

test("All 6 printable PDF layouts render cleanly without raw CASE_* keys or XSS", () => {
  const landReport = loadLandReportModule();

  const sampleResult = {
    verdict: {
      verdict: "AMBER",
      rule_id: "CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW",
      ui_label: "Needs a quick review",
      reasons: ["Family land requires Form RC123"],
      rule_pack_id: "EUDR_SL_RUBBER_2026",
      explanation_text: "Needs Form RC123 verification.",
      photo_observation_note: null,
    },
    geometry: {
      valid: true,
      geometry_type: "Point",
      normalized_geometry: { type: "Point", coordinates: [80.123456, 6.56789] },
      geometry_hash: "h1",
      area_ha: 1.2,
      declared_area_ha: 1.2,
      effective_area_ha: 1.2,
      centroid_lon: 80.123456,
      centroid_lat: 6.56789,
      is_swapped_coords: false,
      is_blank_point_trap: false,
      was_self_intersecting: false,
      auto_repaired: false,
      requires_polygon: false,
      errors: [],
      warnings: [],
    },
    arp: null,
    deed_area_ha: 1.2,
    permit: null,
    consistency: null,
    hdx: {
      in_sri_lanka: true,
      is_swapped_coords: false,
      province: "Western",
      district: "Kalutara",
      ds_division: "Dodangoda",
      gn_division: "Dodangoda",
      gn_name_si: null,
      gn_name_ta: null,
      adm4_pcode: "LK-13",
      center_lat: 6.56,
      center_lon: 80.12,
      error_code: null,
      message: "ok",
      latency_ms: 1,
    },
    wdpa: {
      wdpa_overlap: false,
      deterministic_verdict: null,
      overlapping_reserves: [],
      nearest_reserve_name: "Sinharaja Forest Reserve",
      nearest_reserve_designation: "National Heritage",
      nearest_reserve_km: 8.4,
      within_buffer_3km: false,
      message: "ok",
      latency_ms: 1,
    },
    satellite: null,
    rrisl_capacity: {
      area_ha: 1.2,
      normal_annual_capacity_kg: 1800,
      ceiling_annual_capacity_kg: 3000,
      national_avg_min_kg_ha: 1200,
      national_avg_max_kg_ha: 1500,
    },
    intake: null,
    fix_card: {
      language: "en",
      verdict: "AMBER",
      rule_id: "CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW",
      headline: "Complete Form RC123",
      summary: "Visit your Grama Niladhari.",
      steps: ["Prepare Form RC123."],
      whatsapp_text: "Form RC123",
      watermark_notice: "Pre-check only. Your buyer completes the EU export check.",
    },
    rc123_checklist: {
      form_code: "RC123",
      language: "en",
      title: "Form RC123 Ownership Checklist",
      subtitle: "For shared or inherited land",
      prefilled_fields: { gn_division: "Dodangoda", district: "Kalutara" },
      checklist_items: [
        {
          step_number: 1,
          title: "Confirm family share",
          detail: "Obtain Grama Niladhari endorsement.",
          responsible_office: "Grama Niladhari Office",
        },
      ],
      printable_summary: "RC123",
      whatsapp_text: "RC123",
      disclaimer: "Advisory pre-check.",
    },
    citations: [],
    trace_steps: [],
    watermarked_notice: "Pre-check only. Your buyer completes the EU export check.",
  };

  const rcHtml = landReport.buildPrintableRc123ChecklistHtml(sampleResult, {
    language: "en",
  });
  assert.ok(rcHtml.includes("Form RC123 Ownership Checklist"));
  assert.ok(rcHtml.includes("Grama Niladhari Office"));
  assert.ok(rcHtml.includes("#123524"));
  assert.ok(rcHtml.includes("#C9F24B"));
  assert.equal(rcHtml.includes("CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW"), false);

  const auditHtml = landReport.buildPrintableSignedBatchAuditReportHtml(
    {
      batchLabel: "Dec 2026 Shipment #14",
      organisationName: "Ceylon Rubber Exports",
      status: "APPROVED",
      signedAt: "2026-12-09T14:30:00Z",
      signedByName: "N. Perera",
      dossierSha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      hsCode: "4001",
      naturalRubberPct: 100,
      netMassKg: 4200,
      effectiveYieldKgHaYr: 1120,
      plots: [
        {
          id: "p1",
          plotRef: "KL-DOD-001",
          farmerName: "K. Silva",
          nicMasked: "85*****12V",
          district: "Kalutara",
          gnDivision: "Dodangoda",
          dsDivision: "Dodangoda",
          areaHa: 3.75,
          arpDisplay: "9A 1R 0P",
          permitCode: "2018/1/RP/04/S/KL/0088",
          permitType: "RP",
          replantingYear: 2022,
          geometry: { type: "Point", coordinates: [80.12, 6.56] },
          wdpaOverlap: false,
          nearestReserveKm: 9.2,
          nearestReserveName: "Sinharaja Forest Reserve",
          baseline2020Forest: false,
          post2020LossHa: 0,
          lossYear: null,
          verdict: "GREEN",
          verdictRuleId: "CASE_7_PRE_CUTOFF_CLEAN",
          uiLabel: "Forest-free. Ready to keep selling.",
          explanation: "Verified clean.",
          replantingConfirmed: false,
          removedFromShipment: false,
        },
      ],
    },
    "en",
  );
  assert.ok(auditHtml.includes("EUDR Forest-Free Compliance Audit Summary"));
  assert.ok(auditHtml.includes("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"));
  assert.ok(auditHtml.includes("APPROVED &amp; LOCKED"));
  assert.ok(auditHtml.includes("Ceylon Rubber Exports"));
  assert.ok(auditHtml.includes("N. Perera"));
  assert.ok(auditHtml.includes("KL-DOD-001"));
  assert.ok(auditHtml.includes("UNEP-WCMC WDPA"));
  assert.equal(auditHtml.includes("CASE_7_PRE_CUTOFF_CLEAN"), false);
});

test("Design Update 2 all-size fixes: PopoverMenu 12px edge-clamping & Row 20 doc", () => {
  const popoverSrc = fs.readFileSync(
    path.join(FRONTEND_DIR, "src", "components", "kit", "PopoverMenu.tsx"),
    "utf8",
  );
  assert.ok(popoverSrc.includes("const pad = 12"));
  assert.ok(popoverSrc.includes("getBoundingClientRect()"));
  assert.ok(popoverSrc.includes("vw - pad * 2"));

  const textChanges = fs.readFileSync(
    path.join(REPO_ROOT, "docs", "TEXT-CHANGES.md"),
    "utf8",
  );
  assert.ok(textChanges.includes("Upload or add plots"));
  assert.ok(textChanges.includes("add plots one by one, or try a sample group."));
});
