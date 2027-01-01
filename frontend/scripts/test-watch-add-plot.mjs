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

function loadWatchAddPlot() {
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
  return loadByPath(path.join(FRONTEND_DIR, "src", "lib", "watchAddPlot.ts"));
}

test("Issue #67: watchAddPlot validates 7-part RDD permits and rejects placeholders", () => {
  const mod = loadWatchAddPlot();
  assert.equal(mod.normalizeRddPermitCode(" 2022/1/rp/04/s/kl/0042 "), "2022/1/RP/04/S/KL/0042");
  assert.equal(mod.isValidRddPermitCode("2022/1/RP/04/S/KL/0042"), true);
  assert.equal(mod.isValidRddPermitCode("Title deed"), false);
  assert.equal(mod.isValidRddPermitCode("Not provided"), false);
  assert.equal(mod.isValidRddPermitCode(""), false);
  assert.equal(mod.normalizeRddPermitCode("Title deed"), null);
});

test("Issue #67: applyFillAddPlotAction syncs fields, rejects bad permits/forbidden keys, and tracks review flags", () => {
  const mod = loadWatchAddPlot();
  const filled = mod.applyFillAddPlotAction(mod.EMPTY_ADD_PLOT_DRAFT, {
    open_drawer: true,
    badge_text: "Filled. Please check.",
    low_confidence_fields: ["perches", "permit_number"],
    location_mismatch_warning: "Deed says Kalutara, GPS pin is in Gampaha.",
    fields: {
      owner_name: "A. Perera",
      acres: 1,
      roods: 2,
      perches: 20,
      deed_arp: "1A 2R 20P",
      deed_area_ha: 0.6576,
      district: "Kalutara",
      gn_division: "Dodangoda",
      permit_code: "Title deed",
      legality_tier: 2,
      lat: 6.58,
      lon: 80.12,
      verdict: "GREEN",
    },
  });

  assert.equal(filled.ownerName, "A. Perera");
  assert.equal(filled.haInput, "0.66");
  assert.equal(filled.deedArp, "1A 2R 20P");
  assert.equal(filled.district, "Kalutara");
  assert.equal(filled.gnDivision, "Dodangoda");
  assert.equal(filled.villageQuery, "Dodangoda, Kalutara");
  assert.equal(filled.permitCode, "");
  assert.equal(filled.legalityTier, "2");
  assert.deepEqual(filled.lowConfidenceFields.sort(), ["perches", "permit_code"]);
  assert.equal(filled.filledBadgeText, "Filled. Please check.");
  assert.equal(filled.locationMismatchWarning, "Deed says Kalutara, GPS pin is in Gampaha.");

  const validPermitUpdate = mod.applyFillAddPlotAction(filled, {
    fields: {
      permit_code: "2021/1/rp/04/s/kl/0155",
      replanting_year: 2021,
      legality_tier: 1,
    },
  });
  assert.equal(validPermitUpdate.permitCode, "2021/1/RP/04/S/KL/0155");
  assert.equal(validPermitUpdate.replantingYear, "2021");
  assert.equal(validPermitUpdate.legalityTier, "1");

  const ctx = mod.buildWatchAddPlotScreenContext({
    addPlotOpen: true,
    addPlotWay: "gps",
    draft: validPermitUpdate,
    draftGeometry: { type: "Point", coordinates: [80.12, 6.58] },
  });
  assert.equal(ctx.add_plot_open, true);
  assert.equal(ctx.add_plot_way, "gps");
  assert.equal(ctx.add_plot_form.owner_name, "A. Perera");
  assert.equal(ctx.add_plot_form.permit_code, "2021/1/RP/04/S/KL/0155");
  assert.equal(ctx.add_plot_form.replanting_year, 2021);
  assert.equal(ctx.add_plot_form.legality_tier, 1);
  assert.equal(ctx.geometry_type, "Point");
});

test("Issue #67 & #72: ForestWatchClient, AddPlotPanel, api.ts, and humanLabels.ts wire Add-Plot sync cleanly", () => {
  const watchClient = fs.readFileSync(
    path.join(FRONTEND_DIR, "src", "components", "watch", "ForestWatchClient.tsx"),
    "utf8",
  );
  const addPanel = fs.readFileSync(
    path.join(FRONTEND_DIR, "src", "components", "watch", "AddPlotPanel.tsx"),
    "utf8",
  );
  const apiTs = fs.readFileSync(path.join(FRONTEND_DIR, "src", "lib", "api.ts"), "utf8");
  const labelsTs = fs.readFileSync(path.join(FRONTEND_DIR, "src", "lib", "humanLabels.ts"), "utf8");

  assert.ok(apiTs.includes('"FILL_ADD_PLOT_FORM"'));
  assert.ok(labelsTs.includes("fill_add_plot_form"));
  assert.ok(labelsTs.includes("get_add_plot_state"));
  assert.ok(watchClient.includes('action.type === "FILL_ADD_PLOT_FORM"'));
  assert.ok(watchClient.includes('action.type === "CENTER_MAP"'));
  assert.ok(watchClient.includes("buildWatchAddPlotScreenContext"));
  assert.ok(watchClient.includes("add_plot_open"));
  const dockStart = watchClient.indexOf('className="watch-bottom-dock"');
  assert.ok(dockStart !== -1);
  const dockEnd = watchClient.indexOf("{/* Mini map + Work views */}", dockStart);
  assert.ok(dockEnd !== -1);
  const dockSnippet = watchClient.slice(dockStart, dockEnd);
  assert.equal(dockSnippet.includes('leftMode !== "add"'), false);
  assert.ok(dockSnippet.includes('className="stepper glass-dark"'));
  assert.ok(dockSnippet.includes('className="cmdbar glass-dark"'));
  assert.ok(watchClient.includes("data-lp-state={lpState}"));
  assert.ok(watchClient.includes("data-left-mode={leftMode}"));
  assert.ok(watchClient.includes("watch-bottom-dock"));
  assert.ok(watchClient.includes("sv-compact"));
  assert.ok(watchClient.includes("cmdbar-trigger"));
  assert.ok(addPanel.includes("needs-review"));
  assert.ok(addPanel.includes("isValidRddPermitCode"));
  assert.ok(addPanel.includes("locationMismatchWarning"));
  assert.ok(addPanel.includes("DeedUploadCard"));
  assert.ok(addPanel.includes("Replanting year"));
  assert.ok(addPanel.includes("Deed or permit only"));
});

test("Issue #70: cross-check status propagates and i18n dictionaries stay clean across en/si/ta", () => {
  const mod = loadWatchAddPlot();
  const matched = mod.applyFillAddPlotAction(mod.EMPTY_ADD_PLOT_DRAFT, {
    cross_check_status: "matched",
    fields: { owner_name: "K. Silva" },
  });
  assert.equal(matched.crossCheckStatus, "matched");

  const discrepancy = mod.applyFillAddPlotAction(matched, {
    cross_check_status: "discrepancy",
    cross_check_mismatches: ["replanting_year", "permit_number"],
    fields: { owner_name: "K. Silva" },
  });
  assert.equal(discrepancy.crossCheckStatus, "discrepancy");
  assert.deepEqual(discrepancy.crossCheckMismatches, ["replanting_year", "permit_number"]);

  const cleared = mod.applyFillAddPlotAction(discrepancy, {
    cross_check_status: null,
  });
  assert.equal(cleared.crossCheckStatus, null);
  assert.deepEqual(cleared.crossCheckMismatches, []);

  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;
  const longDashRe = /[\u2013\u2014]/;
  for (const lang of ["en", "si", "ta"]) {
    const dictPath = path.join(FRONTEND_DIR, "messages", `${lang}.json`);
    const dict = JSON.parse(fs.readFileSync(dictPath, "utf8"));
    for (const key of [
      "crossCheckMatched",
      "crossCheckDiscrepancy",
      "crossCheckFallback",
      "deedAddAnotherTitle",
      "deedAddAnotherSubtitle",
      "deedPapersReadOne",
      "deedPapersReadMany",
      "deedReadingProgress",
      "deedTooManyFiles",
    ]) {
      const val = dict.check?.[key];
      assert.equal(typeof val, "string", `${lang}.json missing check.${key}`);
      assert.ok(val.trim().length > 0, `${lang}.json check.${key} is empty`);
      assert.ok(!emojiRe.test(val), `${lang}.json check.${key} contains emoji`);
      assert.ok(!longDashRe.test(val), `${lang}.json check.${key} contains long dash`);
    }
  }
});
