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
    batchUpload: loadByPath(path.join(FRONTEND_DIR, "src", "lib", "batchUpload.ts")),
    landReport: loadByPath(path.join(FRONTEND_DIR, "src", "lib", "landReport.ts")),
  };
}

test("sample CSV and multi-file merge enforce 50-plot limit and preserve full owner_name", async () => {
  const { batchUpload } = loadFrontendModules();
  const csvText = batchUpload.buildSamplePlotsCsv();
  assert.ok(csvText.startsWith("lat,lon,area_ha,owner_name,"));

  const csvFile = new File([csvText], "kalutara-plots.csv", { type: "text/csv" });
  const geoJsonFile = new File(
    [
      JSON.stringify({
        type: "Feature",
        properties: {
          plot_ref: "RT-SINH-009",
          declared_area_ha: 1.4,
          owner_name: "Malini Jayawardena",
        },
        geometry: { type: "Point", coordinates: [80.45, 6.42] },
      }),
    ],
    "farmer-jayawardena.geojson",
    { type: "application/geo+json" },
  );

  const merged = await batchUpload.mergeSupplierBatchFiles([csvFile, geoJsonFile], {
    label: "Merged Group",
    maxTotalPlots: 50,
  });

  assert.equal(merged.totalPlots, 3);
  assert.equal(merged.perFileCounts.length, 2);
  assert.equal(merged.payload.label, "Merged Group");
  assert.equal(
    merged.payload.plots_geojson.features[2].properties.owner_name,
    "Malini Jayawardena",
  );

  await assert.rejects(
    () =>
      batchUpload.mergeSupplierBatchFiles([csvFile, geoJsonFile], {
        maxTotalPlots: 2,
      }),
    /up to 2 more plots/i,
  );
});

test("Forest Watch printable reports and watchdog summaries preserve privacy and human labels", () => {
  const { landReport } = loadFrontendModules();

  const samplePlot = {
    id: "plot-1",
    plotRef: "RT-KAL-011",
    farmerName: "Malini Jayawardena",
    nicMasked: "88*****19V",
    district: "Ratnapura",
    gnDivision: "Kalawana",
    dsDivision: "Kalawana",
    areaHa: 1.15,
    arpDisplay: "2A 3R 14P (1.15 ha)",
    permitCode: "2019/1/NP/06/S/RT/0412",
    geometry: { type: "Point", coordinates: [80.456, 6.418] },
    wdpaOverlap: true,
    nearestReserveKm: 0,
    nearestReserveName: "Sinharaja Forest Reserve",
    baseline2020Forest: true,
    post2020LossHa: 0.34,
    verdict: "RED",
    verdictRuleId: "CASE_1_WDPA_OVERLAP",
    uiLabel: "Not ready yet: inside protected forest",
    explanation: "Mapped boundary intersects Sinharaja Forest Reserve.",
    replantingConfirmed: false,
    removedFromShipment: false,
  };

  const plotHtml = landReport.buildPrintableWatchPlotReportHtml(
    samplePlot,
    "Sinharaja Buffer Watch Batch",
    "en",
  );
  assert.ok(plotHtml.includes("Malini Jayawardena"));
  assert.ok(plotHtml.includes("Inside protected forest"));
  assert.equal(plotHtml.includes("CASE_1_WDPA_OVERLAP"), false);

  const plotGeo = landReport.buildWatchPlotGeoJson(samplePlot);
  assert.equal(plotGeo.features[0].properties.rule_id, "CASE_1_WDPA_OVERLAP");
  assert.equal(JSON.stringify(plotGeo).includes("Malini Jayawardena"), false);

  const summaryData = landReport.buildWatchdogSummaryData(
    "Sinharaja Buffer Watch Batch",
    "10:42",
    [samplePlot],
  );
  const summaryHtml = landReport.buildPrintableWatchdogSummaryHtml(summaryData, "en");
  const summaryText = landReport.buildWatchdogSummaryPlainText(summaryData);
  assert.equal(summaryHtml.includes("Malini Jayawardena"), false);
  assert.equal(summaryText.includes("Malini Jayawardena"), false);
  assert.equal(summaryHtml.includes("2019/1/NP/06/S/RT/0412"), false);
  assert.ok(summaryHtml.includes("Sinharaja Forest Reserve"));
});

test("Forest Watch slice hygiene: legacy files deleted, zero lucide-react, zero Supply Watch", () => {
  const deletedFiles = [
    path.join(FRONTEND_DIR, "src", "components", "watch", "SupplyWatchClient.tsx"),
    path.join(FRONTEND_DIR, "src", "components", "watch", "AssistantInspectorRail.tsx"),
    path.join(FRONTEND_DIR, "src", "components", "watch", "PlotInspectionModal.tsx"),
  ];
  for (const abs of deletedFiles) {
    assert.equal(fs.existsSync(abs), false, `${path.basename(abs)} must be deleted`);
  }

  const watchDir = path.join(FRONTEND_DIR, "src", "components", "watch");
  const filesToScan = [
    path.join(FRONTEND_DIR, "src", "app", "watch", "page.tsx"),
    path.join(FRONTEND_DIR, "src", "styles", "watch.css"),
    path.join(FRONTEND_DIR, "src", "lib", "batchUpload.ts"),
    path.join(FRONTEND_DIR, "src", "lib", "sampleWatchData.ts"),
    ...fs.readdirSync(watchDir).map((entry) => path.join(watchDir, entry)),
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
    assert.equal(content.includes("Supply Watch"), false, `${rel} must not contain Supply Watch`);
    assert.equal(/[\u2013\u2014]/.test(content), false, `${rel} contains long dash`);
    assert.equal(emojiRe.test(content), false, `${rel} contains emoji`);

    const withoutImportsAndTemplates = content
      .replace(/import\s+[\s\S]*?from\s+["'][^"']+["'];/g, "")
      .replace(/canopied-sample-plots\.csv/g, "");
    assert.equal(
      /\b(Canopied|Atlas)\b/.test(withoutImportsAndTemplates),
      false,
      `${rel} contains hardcoded Canopied or Atlas string`,
    );
  }
});
