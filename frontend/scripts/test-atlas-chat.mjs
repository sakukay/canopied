import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, "..");
const ATLAS_FORMATTING_PATH = path.join(FRONTEND_DIR, "src", "lib", "atlasFormatting.ts");

function loadAtlasFormattingModule() {
  const apiPath = path.join(FRONTEND_DIR, "src", "lib", "api.ts");
  const apiSource = fs.readFileSync(apiPath, "utf8");
  const apiTranspiled = ts.transpileModule(apiSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: apiPath,
  });
  const apiMod = { exports: {} };
  const apiRequire = createRequire(apiPath);
  new Function(
    "exports",
    "require",
    "module",
    "__filename",
    "__dirname",
    apiTranspiled.outputText,
  )(apiMod.exports, apiRequire, apiMod, apiPath, path.dirname(apiPath));

  const source = fs.readFileSync(ATLAS_FORMATTING_PATH, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: ATLAS_FORMATTING_PATH,
  });

  const mod = { exports: {} };
  const localRequire = (specifier) => {
    if (specifier === "./api") return apiMod.exports;
    return createRequire(ATLAS_FORMATTING_PATH)(specifier);
  };
  new Function(
    "exports",
    "require",
    "module",
    "__filename",
    "__dirname",
    transpiled.outputText,
  )(mod.exports, localRequire, mod, ATLAS_FORMATTING_PATH, path.dirname(ATLAS_FORMATTING_PATH));
  return mod.exports;
}

test("parseReplyBlocks parses bold, code, bullet lists, numbered lists, and keeps HTML inert", () => {
  const { parseReplyBlocks } = loadAtlasFormattingModule();

  const sample = [
    "**Plot check ready:**",
    "- Check `EPSG:4326` boundary.",
    "- Include **Form RC123** for family land.",
    "",
    "1. Capture GPS pin.",
    "2. Run check <script>alert(1)</script>.",
  ].join("\n");

  const blocks = parseReplyBlocks(sample);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].type, "paragraph");
  assert.deepEqual(blocks[0].tokens, [{ type: "bold", value: "Plot check ready:" }]);

  assert.equal(blocks[1].type, "ul");
  assert.equal(blocks[1].items.length, 2);
  assert.equal(blocks[1].items[0][1].type, "code");
  assert.equal(blocks[1].items[0][1].value, "EPSG:4326");
  assert.equal(blocks[1].items[1][1].type, "bold");
  assert.equal(blocks[1].items[1][1].value, "Form RC123");

  assert.equal(blocks[2].type, "ol");
  assert.equal(blocks[2].items.length, 2);
  assert.equal(blocks[2].items[1][0].value, "Run check <script>alert(1)</script>.");
});

test("buildAtlasHistoryPayload caps turns at 10, truncates to 2000 chars, and skips blanks", () => {
  const { buildAtlasHistoryPayload } = loadAtlasFormattingModule();

  const turns = [];
  for (let i = 1; i <= 14; i += 1) {
    turns.push({
      role: i % 2 === 1 ? "user" : "assistant",
      content: i === 14 ? "A".repeat(2500) : `Turn ${i}`,
    });
  }
  turns.push({ role: "user", content: "   " });

  const bounded = buildAtlasHistoryPayload(turns, 10);
  assert.equal(bounded.length, 10);
  assert.equal(bounded[0].content, "Turn 5");
  assert.equal(bounded[9].content.length, 2000);
});

test("validateComposerAttachment, formatAttachmentSize, and getSpeechRecognitionLang enforce rules", () => {
  const { validateComposerAttachment, formatAttachmentSize, getSpeechRecognitionLang } =
    loadAtlasFormattingModule();

  assert.deepEqual(
    validateComposerAttachment({ name: "empty.jpg", size: 0, type: "image/jpeg" }),
    { ok: false, code: "empty" },
  );
  assert.deepEqual(
    validateComposerAttachment({ name: "big.pdf", size: 6 * 1024 * 1024, type: "application/pdf" }),
    { ok: false, code: "too_large" },
  );
  assert.deepEqual(
    validateComposerAttachment({ name: "clip.exe", size: 1024, type: "application/octet-stream" }),
    { ok: false, code: "unsupported_type" },
  );
  assert.deepEqual(
    validateComposerAttachment({ name: "deed.webp", size: 2048, type: "image/webp" }),
    { ok: true },
  );
  assert.deepEqual(
    validateComposerAttachment({ name: "permit.PDF", size: 4096, type: "" }),
    { ok: true },
  );

  assert.equal(formatAttachmentSize(1536), "2 KB");
  assert.equal(formatAttachmentSize(2 * 1024 * 1024), "2.0 MB");
  assert.equal(getSpeechRecognitionLang("en"), "en-US");
  assert.equal(getSpeechRecognitionLang("si"), "si-LK");
  assert.equal(getSpeechRecognitionLang("ta"), "ta-LK");
});

test("trilingual atlas dictionary keys match and chat UI uses zero dangerouslySetInnerHTML", () => {
  const langs = ["en", "si", "ta"];
  const loaded = {};
  for (const lang of langs) {
    const p = path.join(FRONTEND_DIR, "messages", `${lang}.json`);
    const raw = fs.readFileSync(p, "utf8");
    assert.equal(/[\u2013\u2014]/.test(raw), false, `${lang}.json contains long dashes`);
    assert.equal(
      /\b(Canopied|Atlas)\b/.test(raw),
      false,
      `${lang}.json contains hardcoded brand/assistant name`,
    );
    loaded[lang] = JSON.parse(raw);
  }

  const enAtlasKeys = Object.keys(loaded.en.atlas).sort();
  for (const lang of ["si", "ta"]) {
    assert.deepEqual(Object.keys(loaded[lang].atlas).sort(), enAtlasKeys);
  }

  for (const rel of [
    "src/components/ui/FormattedReplyText.tsx",
    "src/components/shell/AssistantPanel.tsx",
    "src/components/shell/AssistantResultCard.tsx",
    "src/components/check/PlotCheckClient.tsx",
    "src/components/watch/ForestWatchClient.tsx",
  ]) {
    const content = fs.readFileSync(path.join(FRONTEND_DIR, rel), "utf8");
    assert.equal(
      content.includes("dangerouslySetInnerHTML"),
      false,
      `${rel} must never use dangerouslySetInnerHTML`,
    );
    assert.equal(
      /\b(Canopied|Atlas)\b/.test(
        content.replace(/import\s+[\s\S]*?from\s+["'][^"']+["'];/g, ""),
      ),
      false,
      `${rel} must use BRAND.assistantName / BRAND.appName instead of hardcoded strings`,
    );
  }
});

test("atlasActionExecutor executes client actions, dedupes pending actions, and caps round trips at 6", async () => {
  const apiPath = path.join(FRONTEND_DIR, "src", "lib", "api.ts");
  const geoPath = path.join(FRONTEND_DIR, "src", "lib", "geo.ts");
  const execPath = path.join(FRONTEND_DIR, "src", "lib", "atlasActionExecutor.ts");

  const transpile = (filePath, reqMap) => {
    const src = fs.readFileSync(filePath, "utf8");
    const out = ts.transpileModule(src, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: filePath,
    });
    const mod = { exports: {} };
    const req = (spec) => (reqMap[spec] ? reqMap[spec] : createRequire(filePath)(spec));
    new Function("exports", "require", "module", "__filename", "__dirname", out.outputText)(
      mod.exports,
      req,
      mod,
      filePath,
      path.dirname(filePath),
    );
    return mod.exports;
  };

  const apiMod = transpile(apiPath, {});
  const geoMod = transpile(geoPath, { "./api": apiMod });
  const execMod = transpile(execPath, { "./api": apiMod, "./geo": geoMod });

  assert.equal(execMod.MAX_ACTION_ROUND_TRIPS, 6);

  const results = await execMod.executeClientActions(
    [
      { action_id: "a1", type: "CAPTURE_GPS", payload: { accuracy_needed_m: 20 } },
      { action_id: "a2", type: "MISSING_TOOL", payload: {} },
    ],
    {
      CAPTURE_GPS: async () => ({ lat: 6.58, lon: 80.12, accuracy_m: 12 }),
    },
  );
  assert.equal(results.length, 2);
  assert.equal(results[0].ok, true);
  assert.equal(results[0].data.accuracy_m, 12);
  assert.equal(results[1].ok, false);
  assert.ok(results[1].error.includes("No client handler"));

  const deduped = execMod.dedupeUiActionsAgainstPending(
    [
      { action_id: "a1", type: "CAPTURE_GPS", payload: {} },
      { action_id: "a3", type: "FILL_FORM", payload: { fields: { district: "Kalutara" } } },
    ],
    [{ action_id: "a1", type: "CAPTURE_GPS", payload: {} }],
  );
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].type, "FILL_FORM");
});

test("Phase 1B: 6-attachment limit, structured CSV/GeoJSON/KML composer validation, speech sanitization, and tool labels", () => {
  const { MAX_COMPOSER_ATTACHMENTS, validateComposerAttachment, stripMarkdownForSpeech } =
    loadAtlasFormattingModule();

  assert.equal(MAX_COMPOSER_ATTACHMENTS, 6);
  assert.deepEqual(
    validateComposerAttachment({ name: "plots.csv", size: 512, type: "text/csv" }, { allowStructured: false }),
    { ok: false, code: "unsupported_type" },
  );
  assert.deepEqual(
    validateComposerAttachment({ name: "plots.csv", size: 512, type: "text/csv" }, { allowStructured: true }),
    { ok: true },
  );
  assert.deepEqual(
    validateComposerAttachment(
      { name: "plots.geojson", size: 512, type: "application/geo+json" },
      { allowStructured: true },
    ),
    { ok: true },
  );
  assert.deepEqual(
    validateComposerAttachment(
      { name: "plots.kml", size: 512, type: "application/vnd.google-earth.kml+xml" },
      { allowStructured: true },
    ),
    { ok: true },
  );

  const spoken = stripMarkdownForSpeech(
    "**Ready**: Check `KL-DOD-101` ([EU Doc](https://example.com)).\n- Tap corner",
  );
  assert.equal(spoken.includes("**"), false);
  assert.equal(spoken.includes("`"), false);
  assert.equal(spoken.includes("https://"), false);
  assert.ok(spoken.includes("KL-DOD-101"));

  const labelsPath = path.join(FRONTEND_DIR, "src", "lib", "humanLabels.ts");
  const labelsSource = fs.readFileSync(labelsPath, "utf8");
  for (const toolName of [
    "read_attachments",
    "start_boundary_walk",
    "create_group",
    "rename_group",
    "add_plot",
    "remove_plot",
    "delete_group",
    "reset_workspace",
    "import_plots_from_files",
    "draft_plots_from_list",
  ]) {
    assert.ok(labelsSource.includes(toolName), `humanLabels.ts missing Phase 1B tool ${toolName}`);
  }
});
