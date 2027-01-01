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

function loadModules() {
  const cache = new Map();
  const loadByPath = (absPath) => {
    if (cache.has(absPath)) return cache.get(absPath);
    const exportsObj = transpileTsModule(absPath, (spec) => {
      if (spec.startsWith("@/")) {
        const localPath = path.join(FRONTEND_DIR, "src", `${spec.slice(2)}.ts`);
        if (fs.existsSync(localPath)) return loadByPath(localPath);
      }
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
    intakeMerge: loadByPath(path.join(FRONTEND_DIR, "src", "lib", "intakeMerge.ts")),
    watchAddPlot: loadByPath(path.join(FRONTEND_DIR, "src", "lib", "watchAddPlot.ts")),
    batchUpload: loadByPath(path.join(FRONTEND_DIR, "src", "lib", "batchUpload.ts")),
  };
}

test("Issue #72: mergeDocumentIntakeResults merges deed + permit and upgrades to Tier 1", () => {
  const { intakeMerge } = loadModules();

  const deed = {
    fields: {
      owner_name: { value: "K. Perera", confidence: 0.96, needs_review: false },
      acres: { value: 2, confidence: 0.92, needs_review: false },
      roods: { value: 1, confidence: 0.9, needs_review: false },
      perches: { value: 20, confidence: 0.55, needs_review: true },
      district: { value: "Kalutara", confidence: 0.94, needs_review: false },
      gn_division: { value: "Dodangoda", confidence: 0.91, needs_review: false },
      owner_nic_masked: { value: "85*****12V", confidence: 0.99, needs_review: false },
    },
    low_confidence_fields: ["perches"],
    legality_tier: 2,
    detected_language: "si",
    badge_text: "Deed read",
    deed_arp_formatted: "2A 1R 20P",
    deed_area_ha: 0.961128,
    gn_centroid: {
      gn_division: "Dodangoda",
      ds_division: "Dodangoda",
      district: "Kalutara",
      province: "Western",
      adm4_pcode: "LK1321010",
      center_lat: 6.5554,
      center_lon: 80.0297,
    },
    degraded: false,
    degraded_reason: null,
    model_used: "m1",
    latency_ms: 400,
    cross_check_status: "matched",
    cross_check_mismatches: [],
  };

  const permit = {
    fields: {
      owner_name: { value: null, confidence: 0, needs_review: false },
      perches: { value: 20, confidence: 0.95, needs_review: false },
      permit_number: { value: "2021/1/rp/04/s/kl/0088", confidence: 0.97, needs_review: false },
      replanting_year: { value: 2021, confidence: 0.95, needs_review: false },
      rdd_reference_id: { value: "RDD-KL-0088", confidence: 0.9, needs_review: false },
    },
    low_confidence_fields: [],
    legality_tier: 2,
    detected_language: "en",
    badge_text: "Permit read",
    deed_arp_formatted: null,
    deed_area_ha: null,
    gn_centroid: null,
    degraded: false,
    degraded_reason: null,
    model_used: "m1",
    latency_ms: 350,
    cross_check_status: "discrepancy",
    cross_check_mismatches: ["replanting_year"],
  };

  const merged = intakeMerge.mergeDocumentIntakeResults(deed, permit);
  assert.equal(merged.fields.owner_name.value, "K. Perera");
  assert.equal(merged.fields.district.value, "Kalutara");
  assert.equal(merged.fields.gn_division.value, "Dodangoda");
  assert.equal(merged.fields.permit_number.value, "2021/1/RP/04/S/KL/0088");
  assert.equal(merged.fields.replanting_year.value, 2021);
  assert.equal(merged.fields.rdd_reference_id.value, "RDD-KL-0088");
  assert.equal(merged.legality_tier, 1);
  // perches resolved by high-confidence permit; replanting_year stays flagged due to discrepancy
  assert.equal(merged.low_confidence_fields.includes("perches"), false);
  assert.equal(merged.low_confidence_fields.includes("replanting_year"), true);
  assert.equal(merged.cross_check_status, "discrepancy");
  assert.deepEqual(merged.cross_check_mismatches, ["replanting_year"]);
  assert.ok(merged.gn_centroid !== null);
  assert.equal(merged.deed_arp_formatted, "2A 1R 20P");

  // Permit first + deed second also upgrades cleanly to Tier 1
  const reverse = intakeMerge.mergeDocumentIntakeResults(permit, deed);
  assert.equal(reverse.legality_tier, 1);
  assert.equal(reverse.fields.owner_name.value, "K. Perera");
  assert.equal(reverse.fields.permit_number.value, "2021/1/RP/04/S/KL/0088");

  // Invalid permit string must NOT clear low-confidence flag on an existing valid permit
  const validLowConfPermit = {
    ...permit,
    fields: {
      permit_number: { value: "2021/1/RP/04/S/KL/0088", confidence: 0.6, needs_review: true },
    },
    low_confidence_fields: ["permit_number"],
    cross_check_status: null,
    cross_check_mismatches: [],
  };
  const invalidPermitPaper = {
    ...permit,
    fields: {
      permit_number: { value: "Title deed", confidence: 0.99, needs_review: false },
    },
    low_confidence_fields: [],
    cross_check_status: null,
    cross_check_mismatches: [],
  };
  const keptLow = intakeMerge.mergeDocumentIntakeResults(validLowConfPermit, invalidPermitPaper);
  assert.equal(keptLow.fields.permit_number.value, "2021/1/RP/04/S/KL/0088");
  assert.equal(keptLow.low_confidence_fields.includes("permit_number"), true);
});

test("Issue #72: A-R-P conversion and applyDocumentIntakeToAddPlotDraft work deterministically", () => {
  const { intakeMerge, watchAddPlot } = loadModules();

  assert.equal(intakeMerge.convertArpToHa(1, 0, 0), 0.404686);
  assert.equal(intakeMerge.convertArpToHa(0, 1, 0), 0.101171);
  assert.equal(intakeMerge.convertArpToHa(0, 0, 1), 0.002529);
  assert.equal(intakeMerge.convertArpToHa(0, 0, 0), null);
  assert.equal(intakeMerge.formatArpCompact(2, 1, 15.5), "2A 1R 15.5P");

  const withArp = watchAddPlot.applyArpInputsToAddPlotDraft(watchAddPlot.EMPTY_ADD_PLOT_DRAFT, {
    acres: "2",
    roods: "1",
    perches: "20",
  });
  assert.equal(withArp.deedArp, "2A 1R 20P");
  assert.equal(withArp.haInput, "0.96");

  const merged = watchAddPlot.applyDocumentIntakeToAddPlotDraft(withArp, {
    fields: {
      owner_name: { value: "M. Jayawardena", confidence: 0.95, needs_review: false },
      permit_number: { value: "2022/1/rp/04/s/kl/0199", confidence: 0.94, needs_review: false },
      replanting_year: { value: 2022, confidence: 0.96, needs_review: false },
      district: { value: "Kalutara", confidence: 0.93, needs_review: false },
      gn_division: { value: "Agalawatta", confidence: 0.9, needs_review: false },
    },
    low_confidence_fields: [],
    legality_tier: 2,
    detected_language: "en",
    badge_text: "Filled from paper",
    deed_arp_formatted: null,
    deed_area_ha: null,
    gn_centroid: null,
    degraded: false,
    degraded_reason: null,
    model_used: "m1",
    latency_ms: 200,
    cross_check_status: "matched",
    cross_check_mismatches: [],
  });

  assert.equal(merged.ownerName, "M. Jayawardena");
  assert.equal(merged.permitCode, "2022/1/RP/04/S/KL/0199");
  assert.equal(merged.replantingYear, "2022");
  assert.equal(merged.deedArp, "2A 1R 20P");
  assert.equal(merged.legalityTier, "1");
  assert.equal(merged.crossCheckStatus, "matched");
});

function csvQuote(raw) {
  return `"${String(raw).replace(/"/g, '""')}"`;
}

test("Issue #72: batchUpload parses inline WKT, GeoJSON/JSON, semicolon pairs, and grouped vertex CSVs", async () => {
  const { batchUpload } = loadModules();

  const wkt = '"POLYGON ((80.10 6.56, 80.103 6.56, 80.103 6.563, 80.10 6.563))"';
  const gj = csvQuote(
    JSON.stringify({
      type: "Polygon",
      coordinates: [[[80.11, 6.55], [80.113, 6.55], [80.113, 6.553], [80.11, 6.553]]],
    }),
  );
  const slArr = csvQuote(
    JSON.stringify([[6.54, 80.12], [6.54, 80.123], [6.543, 80.123], [6.543, 80.12]]),
  );
  const semi = '"6.53,80.13; 6.53,80.133; 6.533,80.133; 6.533,80.13"';

  const mixedCsv = [
    "plot_ref,owner_name,lat,lon,area_ha,replanting_year,polygon",
    "PT-1,K. Perera,6.5631,80.1023,1.2,2018,",
    `PG-WKT,Estate A,,,5.5,2021,${wkt}`,
    `PG-GJ,Estate B,,,6.0,,${gj}`,
    `PG-SL,Estate C,,,5.8,,${slArr}`,
    `PG-SEMI,Estate D,,,6.2,,${semi}`,
  ].join("\n");

  const feats = await batchUpload.parseFileToFeatures(
    new File([mixedCsv], "mixed.csv", { type: "text/csv" }),
  );
  assert.equal(feats.length, 5);
  assert.equal(feats[0].geometry.type, "Point");
  assert.equal(feats[0].properties.replanting_year, 2018);
  for (let i = 1; i < 5; i += 1) {
    assert.equal(feats[i].geometry.type, "Polygon");
    const ring = feats[i].geometry.coordinates[0];
    assert.deepEqual(ring[0], ring[ring.length - 1]);
    assert.ok(ring[0][0] >= 79 && ring[0][0] <= 82.5);
    assert.ok(ring[0][1] >= 5 && ring[0][1] <= 10.5);
  }

  // Polygon-only CSV without lat/lon columns
  const polyOnlyCsv = [
    "plot_ref,owner_name,area_ha,wkt",
    `ONLY-1,Estate One,5.2,${wkt}`,
  ].join("\n");
  const polyOnly = await batchUpload.parseFileToFeatures(
    new File([polyOnlyCsv], "only.csv", { type: "text/csv" }),
  );
  assert.equal(polyOnly.length, 1);
  assert.equal(polyOnly[0].geometry.type, "Polygon");

  // Multi-row grouped vertices with vertex_order (>50 raw rows allowed)
  const lines = ["plot_ref,vertex_order,lat,lon,owner_name"];
  for (let p = 0; p < 15; p += 1) {
    const bLat = 6.5 + p * 0.01;
    const bLon = 80.1 + (p % 3) * 0.01;
    const ref = `GRP-${p + 1}`;
    lines.push(`${ref},3,${(bLat + 0.002).toFixed(6)},${(bLon + 0.002).toFixed(6)},`);
    lines.push(`${ref},1,${bLat.toFixed(6)},${bLon.toFixed(6)},Grower ${p + 1}`);
    lines.push(`${ref},4,${(bLat + 0.002).toFixed(6)},${bLon.toFixed(6)},`);
    lines.push(`${ref},2,${bLat.toFixed(6)},${(bLon + 0.002).toFixed(6)},`);
  }
  const grouped = await batchUpload.parseFileToFeatures(
    new File([lines.join("\n")], "grouped.csv", { type: "text/csv" }),
  );
  assert.equal(grouped.length, 15);
  assert.equal(grouped[0].geometry.type, "Polygon");
  assert.equal(grouped[0].properties.owner_name, "Grower 1");
  assert.deepEqual(grouped[0].geometry.coordinates[0][0], [80.1, 6.5]);

  // Malformed polygon rejection
  const badCsv = [
    "plot_ref,polygon",
    'BAD-1,"POLYGON((80.10 6.56, 80.11 6.56))"',
  ].join("\n");
  await assert.rejects(
    () => batchUpload.parseFileToFeatures(new File([badCsv], "bad.csv", { type: "text/csv" })),
    /at least 3 distinct vertices/i,
  );

  // UTF-8 BOM + multiline quoted GeoJSON polygon cell
  const bomMultilineCsv =
    "\uFEFFplot_ref,owner_name,polygon\r\n" +
    `BOM-1,Estate BOM,${csvQuote(
      JSON.stringify(
        {
          type: "Polygon",
          coordinates: [[[80.1, 6.56], [80.103, 6.56], [80.103, 6.563], [80.1, 6.563]]],
        },
        null,
        2,
      ),
    )}\r\n`;
  const bomFeats = await batchUpload.parseFileToFeatures(
    new File([bomMultilineCsv], "bom.csv", { type: "text/csv" }),
  );
  assert.equal(bomFeats.length, 1);
  assert.equal(bomFeats[0].geometry.type, "Polygon");
  assert.equal(bomFeats[0].properties.plot_ref, "BOM-1");

  // Grouped vertex out-of-range coordinate is rejected on its row
  const badRangeGrouped = [
    "plot_ref,lat,lon",
    "OOR-1,6.56,80.10",
    "OOR-1,999.0,80.11",
    "OOR-1,6.57,80.11",
  ].join("\n");
  await assert.rejects(
    () =>
      batchUpload.parseFileToFeatures(
        new File([badRangeGrouped], "oor.csv", { type: "text/csv" }),
      ),
    /Row 3 is missing valid numeric lat\/lon coordinates/i,
  );
});

test("Issue #72: DeedUploadCard keeps upload control separate, supports multiple, and stays hygiene-clean", () => {
  const deedCard = fs.readFileSync(
    path.join(FRONTEND_DIR, "src", "components", "check", "DeedUploadCard.tsx"),
    "utf8",
  );
  assert.ok(deedCard.includes("multiple"));
  assert.ok(deedCard.includes("MAX_MULTI_PAPER_FILES"));
  assert.ok(deedCard.includes("m.check.deedAddAnotherTitle"));
  assert.ok(deedCard.includes("m.check.deedPapersReadOne"));
  assert.ok(deedCard.includes("m.check.deedPapersReadMany"));
  assert.equal(deedCard.includes('isReadState ? "read"'), false);

  const intakeMergeSrc = fs.readFileSync(
    path.join(FRONTEND_DIR, "src", "lib", "intakeMerge.ts"),
    "utf8",
  );
  assert.equal(/[\u2013\u2014]/.test(intakeMergeSrc), false);
  const withoutImports = intakeMergeSrc.replace(/import\s+[\s\S]*?from\s+["'][^"']+["'];/g, "");
  assert.equal(/\b(Canopied|Atlas)\b/.test(withoutImports), false);
});
