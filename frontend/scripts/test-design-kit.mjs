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

test("humanLabels translates all 8 CASE rules, 21 tools, and 3 block codes without underscores", () => {
  const apiMod = transpileTsModule(path.join(FRONTEND_DIR, "src", "lib", "api.ts"));
  const humanLabels = transpileTsModule(
    path.join(FRONTEND_DIR, "src", "lib", "humanLabels.ts"),
    (spec) => (spec === "./api" ? apiMod : createRequire(FRONTEND_DIR)(spec)),
  );

  const ruleIds = [
    "CASE_1_WDPA_OVERLAP",
    "CASE_2_2020_FOREST_CLEARED",
    "CASE_3_UNVERIFIED_POST_2020_LOSS",
    "CASE_4_RP_REPLANTING_REVIEW",
    "CASE_5_POST_2020_NP_ON_FOREST",
    "CASE_6_POST_2020_NP_NON_FOREST",
    "CASE_7_PRE_CUTOFF_CLEAN",
    "CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW",
  ];

  for (const id of ruleIds) {
    for (const lang of ["en", "si", "ta"]) {
      const label = humanLabels.getRuleLabel(id, lang);
      assert.ok(label.length > 3, `Empty rule label for ${id} (${lang})`);
      assert.equal(label.includes("_"), false, `Raw underscore in ${label}`);
      assert.equal(/[\u2013\u2014]/.test(label), false, `Long dash in ${label}`);
    }
  }

  const tools = [
    "validate_traces_geometry",
    "convert_arp_to_ha",
    "decode_rdd_permit",
    "lookup_hdx_adm4",
    "check_four_way_consistency",
    "check_wdpa_protected_forest",
    "query_satellite_deforestation",
    "compute_rrisl_capacity",
    "evaluate_deterministic_verdict",
    "search_eudr_knowledge_base",
    "build_rc123_checklist",
    "build_fix_card",
    "explain_verdict",
    "parse_attached_document",
    "fill_plot_form",
    "center_map_on_gn",
    "run_plot_audit",
    "run_watchdog_sweep",
    "filter_workspace_view",
    "generate_fix_card",
    "transcribe_audio",
  ];

  for (const tool of tools) {
    for (const lang of ["en", "si", "ta"]) {
      const label = humanLabels.getToolLabel(tool, lang);
      assert.ok(label.length > 3, `Empty tool label for ${tool} (${lang})`);
      assert.equal(label.includes("_"), false, `Raw underscore in ${label}`);
      assert.equal(/[\u2013\u2014]/.test(label), false, `Long dash in ${label}`);
    }
  }

  for (const code of [
    "BLOCK_GPS_INVENTION",
    "BLOCK_VERDICT_SOFTENING",
    "BLOCK_SIGNOFF_EXPORT",
  ]) {
    for (const lang of ["en", "si", "ta"]) {
      const label = humanLabels.getBlockCodeLabel(code, lang);
      assert.ok(label.length > 5, `Empty block label for ${code} (${lang})`);
      assert.equal(label.includes("_"), false, `Raw underscore in ${label}`);
    }
  }

  assert.equal(
    humanLabels.humanizeIdentifier("CASE_99_CUSTOM_EDGE_CASE"),
    "Custom edge case",
  );
});

test("panelSize helpers persist and toggle normal/wide/min safely", () => {
  const panelSize = transpileTsModule(
    path.join(FRONTEND_DIR, "src", "lib", "panelSize.ts"),
  );
  const store = new Map();
  const mockStorage = {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, v);
    },
  };

  assert.equal(panelSize.readPanelSize("check", mockStorage), "normal");
  panelSize.writePanelSize("check", "wide", mockStorage);
  assert.equal(panelSize.readPanelSize("check", mockStorage), "wide");
  assert.equal(store.get("cnp.size-check"), '"wide"');

  store.set("cnp.size-broken", "{not-json");
  assert.equal(panelSize.readPanelSize("broken", mockStorage), "normal");

  assert.equal(panelSize.toggleWideSize("normal"), "wide");
  assert.equal(panelSize.toggleWideSize("wide"), "normal");
  assert.equal(panelSize.restoreOpenSize("wide"), "wide");
  assert.equal(panelSize.restoreOpenSize("min"), "normal");
});

test("Slice 1 assets, fonts, tokens, manifest, and hygiene rules pass", () => {
  const expectedFonts = [
    "geist-latin-wght-normal.woff2",
    "geist-latin-ext-wght-normal.woff2",
    "noto-sans-sinhala-sinhala-400-normal.woff2",
    "noto-sans-sinhala-sinhala-500-normal.woff2",
    "noto-sans-sinhala-sinhala-600-normal.woff2",
    "noto-sans-sinhala-sinhala-700-normal.woff2",
    "noto-sans-tamil-tamil-400-normal.woff2",
    "noto-sans-tamil-tamil-500-normal.woff2",
    "noto-sans-tamil-tamil-600-normal.woff2",
    "noto-sans-tamil-tamil-700-normal.woff2",
  ];
  for (const font of expectedFonts) {
    const p = path.join(FRONTEND_DIR, "public", "fonts", font);
    assert.ok(fs.existsSync(p), `Missing self-hosted font: ${font}`);
  }

  const manifestRaw = fs.readFileSync(
    path.join(FRONTEND_DIR, "src", "app", "manifest.ts"),
    "utf8",
  );
  assert.ok(manifestRaw.includes("#123524"));
  assert.ok(manifestRaw.includes("#ECEFEA"));

  const tokensRaw = fs.readFileSync(
    path.join(FRONTEND_DIR, "src", "app", "tokens.css"),
    "utf8",
  );
  assert.ok(tokensRaw.includes("--color-*: initial;"));

  const brandRaw = fs.readFileSync(
    path.join(FRONTEND_DIR, "src", "config", "brand.ts"),
    "utf8",
  );
  assert.ok(brandRaw.includes("canopied-support@googlegroups.com"));

  const dirsToScan = [
    "src/styles",
    "src/components/kit",
    "src/components/shell",
    "src/components/i18n",
    "src/components/site",
  ];
  const filesToScan = [
    "src/lib/humanLabels.ts",
    "src/lib/panelSize.ts",
    "src/app/manifest.ts",
    "src/app/tokens.css",
    "src/app/globals.css",
    "src/app/layout.tsx",
    "src/app/not-found.tsx",
    "src/app/error.tsx",
    "src/app/loading.tsx",
  ];

  for (const relDir of dirsToScan) {
    const absDir = path.join(FRONTEND_DIR, relDir);
    for (const entry of fs.readdirSync(absDir)) {
      filesToScan.push(`${relDir}/${entry}`);
    }
  }

  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

  for (const rel of filesToScan) {
    const content = fs.readFileSync(path.join(FRONTEND_DIR, rel), "utf8");
    assert.equal(
      content.includes("dangerouslySetInnerHTML"),
      false,
      `${rel} must not use dangerouslySetInnerHTML`,
    );
    assert.equal(
      /[\u2013\u2014]/.test(content),
      false,
      `${rel} contains long dash`,
    );
    assert.equal(emojiRe.test(content), false, `${rel} contains emoji`);
    const withoutImports = content.replace(
      /import\s+[\s\S]*?from\s+["'][^"']+["'];/g,
      "",
    );
    assert.equal(
      /\b(Canopied|Atlas)\b/.test(withoutImports),
      false,
      `${rel} contains hardcoded Canopied or Atlas string`,
    );
  }
});
