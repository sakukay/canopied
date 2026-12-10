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
  const enWatchKeys = Object.keys(loaded.en.watch).sort();
  const enCheckKeys = Object.keys(loaded.en.check).sort();
  for (const lang of ["si", "ta"]) {
    assert.deepEqual(Object.keys(loaded[lang].atlas).sort(), enAtlasKeys);
    assert.deepEqual(Object.keys(loaded[lang].watch).sort(), enWatchKeys);
    assert.deepEqual(Object.keys(loaded[lang].check).sort(), enCheckKeys);
  }

  for (const rel of [
    "src/components/ui/FormattedReplyText.tsx",
    "src/components/shell/AssistantPanel.tsx",
    "src/components/shell/AssistantResultCard.tsx",
    "src/components/check/PlotCheckClient.tsx",
    "src/components/watch/ForestWatchClient.tsx",
    "src/components/watch/PlotDetailPanel.tsx",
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

test("Phase 2: mergeLiveStep, buildLocalWatchOpener (EN/SI/TA), and assistWithAtlasStream SSE + disconnect fallback", async () => {
  const { mergeLiveStep, buildLocalWatchOpener } = loadAtlasFormattingModule();

  // 1. mergeLiveStep updates running -> done in place without duplicates
  let steps = [];
  steps = mergeLiveStep(steps, {
    step_id: "ATLAS_GET_GROUP_OVERVIEW",
    tool: "get_group_overview",
    state: "running",
    label: "Reading your 4 plots",
  });
  steps = mergeLiveStep(steps, {
    step_id: "ATLAS_GET_GROUP_OVERVIEW",
    tool: "get_group_overview",
    state: "done",
    status: "ok",
    label: "Reading your 4 plots",
  });
  steps = mergeLiveStep(steps, {
    step_id: "ATLAS_OPEN_PLOT",
    tool: "open_plot",
    state: "running",
    label: "Opening KL-DOD-101",
  });
  assert.equal(steps.length, 2);
  assert.equal(steps[0].state, "done");
  assert.equal(steps[1].state, "running");

  // 2. buildLocalWatchOpener covers flagged, clean, approved, empty across EN/SI/TA cleanly
  const flaggedPlots = [
    { plotRef: "KL-DOD-101", verdict: "GREEN", nearestReserveKm: 18.4, wdpaOverlap: false },
    { plotRef: "KL-KOB-021", verdict: "AMBER", nearestReserveKm: 2.4, wdpaOverlap: false },
    { plotRef: "RT-KAL-011", verdict: "RED", nearestReserveKm: 0.0, wdpaOverlap: true },
  ];
  for (const lang of ["en", "si", "ta"]) {
    const fRes = buildLocalWatchOpener(flaggedPlots, "Dec Group", false, lang);
    assert.equal(fRes.suggestions.length, 3);
    assert.ok(fRes.suggestions[0].includes("RT-KAL-011"));
    assert.equal(/[\u2013\u2014]/.test(fRes.opener_text), false);
    assert.equal(/\b(Canopied|Atlas)\b/.test(fRes.opener_text), false);

    const cRes = buildLocalWatchOpener(
      [{ plotRef: "KL-DOD-101", verdict: "GREEN", nearestReserveKm: 15, wdpaOverlap: false }],
      "Clean Group",
      false,
      lang,
    );
    assert.equal(cRes.suggestions.length, 3);

    const lRes = buildLocalWatchOpener(
      [{ plotRef: "KL-DOD-101", verdict: "GREEN", nearestReserveKm: 15, wdpaOverlap: false }],
      "Signed Group",
      true,
      lang,
    );
    assert.equal(lRes.suggestions.length, 3);

    const eRes = buildLocalWatchOpener([], "Empty Group", false, lang);
    assert.equal(eRes.suggestions.length, 3);
  }

  // 3. assistWithAtlasStream parses SSE step/delta/result and handles disconnect fallback safely
  const apiPath = path.join(FRONTEND_DIR, "src", "lib", "api.ts");
  const apiTranspiled = ts.transpileModule(fs.readFileSync(apiPath, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: apiPath,
  });
  const apiMod = { exports: {} };
  new Function("exports", "require", "module", "__filename", "__dirname", apiTranspiled.outputText)(
    apiMod.exports,
    createRequire(apiPath),
    apiMod,
    apiPath,
    path.dirname(apiPath),
  );

  const origFetch = globalThis.fetch;
  try {
    // 3a. Happy SSE stream
    const encoder = new TextEncoder();
    globalThis.fetch = async (url) => {
      assert.ok(String(url).endsWith("/atlas/assist/stream"));
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode('event: transcript\ndata: {"transcript":"Check my Dodangoda plot"}\n\n'),
          );
          controller.enqueue(
            encoder.encode(
              'event: step\ndata: {"step_id":"S1","tool":"get_group_overview","state":"running","label":"Reading your 4 plots"}\n\n',
            ),
          );
          controller.enqueue(
            encoder.encode(
              'event: delta\ndata: {"text":"2 plots need review.","delta":"2 plots need review."}\n\n',
            ),
          );
          controller.enqueue(
            encoder.encode(
              'event: result\ndata: {"reply_text":"2 plots need review.","transcript":"Check my Dodangoda plot","language":"en","detected_language":"en","blocked":false,"block_code":null,"refused_off_topic":false,"suggestions":["Show review"],"citations":[],"ui_actions":[],"tools_called":["get_group_overview"],"tool_trace":[],"matched_plots":[],"intake":null,"audit_result":null,"fix_card":null,"rc123_checklist":null,"watchdog_result":null,"degraded":false,"used_fallback":false}\n\n',
            ),
          );
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    };

    const seenTranscripts = [];
    const seenSteps = [];
    const seenDeltas = [];
    const resOk = await apiMod.exports.assistWithAtlasStream({
      message: "what is going on?",
      activeTab: "watch",
      idToken: "tok",
      onTranscript: (t) => seenTranscripts.push(t),
      onStep: (s) => seenSteps.push(s),
      onDelta: (d) => seenDeltas.push(d),
    });
    assert.deepEqual(seenTranscripts, [{ transcript: "Check my Dodangoda plot" }]);
    assert.equal(seenSteps.length, 1);
    assert.equal(seenSteps[0].label, "Reading your 4 plots");
    assert.equal(seenDeltas.length, 1);
    assert.equal(resOk.reply_text, "2 plots need review.");

    // 3b. Stream disconnect falls back to /atlas/assist for normal turns
    const seenUrls = [];
    globalThis.fetch = async (url) => {
      seenUrls.push(String(url));
      if (String(url).endsWith("/atlas/assist/stream")) {
        throw new Error("Stream disconnected");
      }
      return new Response(
        JSON.stringify({
          reply_text: "Fallback worked.",
          transcript: null,
          language: "en",
          detected_language: "en",
          blocked: false,
          block_code: null,
          refused_off_topic: false,
          suggestions: [],
          citations: [],
          ui_actions: [],
          tools_called: [],
          tool_trace: [],
          matched_plots: [],
          intake: null,
          audit_result: null,
          fix_card: null,
          rc123_checklist: null,
          watchdog_result: null,
          degraded: false,
          used_fallback: false,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };
    const resFb = await apiMod.exports.assistWithAtlasStream({
      message: "open KL-DOD-101",
      activeTab: "watch",
      idToken: "tok",
    });
    assert.equal(resFb.reply_text, "Fallback worked.");
    assert.equal(seenUrls.length, 2);
    assert.ok(seenUrls[1].endsWith("/atlas/assist"));

    // 3c. Confirmed mutation disconnect does NOT auto-retry /atlas/assist
    const confUrls = [];
    globalThis.fetch = async (url) => {
      confUrls.push(String(url));
      throw new Error("Network drop after confirm");
    };
    await assert.rejects(
      () =>
        apiMod.exports.assistWithAtlasStream({
          activeTab: "watch",
          idToken: "tok",
          confirmationAction: { confirmation_id: "c1", decision: "yes" },
        }),
      /Network drop after confirm/,
    );
    assert.equal(confUrls.length, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Issue #62: captureBestGpsReading refines, falls back to standard accuracy on timeout, and stops on permission denied", async () => {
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

  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  try {
    // 1. High-accuracy timeout (zero readings) falls back once to enableHighAccuracy: false, maximumAge: 30000
    const recordedCalls = [];
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        geolocation: {
          watchPosition: (_onSuccess, onError, opts) => {
            recordedCalls.push({ kind: "watch", opts });
            setTimeout(() => onError({ code: 3, message: "Timeout" }), 5);
            return 1;
          },
          getCurrentPosition: (onSuccess, _onError, opts) => {
            recordedCalls.push({ kind: "get", opts });
            onSuccess({ coords: { latitude: 6.581234, longitude: 80.123456, accuracy: 45 } });
          },
          clearWatch: () => {},
        },
      },
    });
    const fallbackReading = await execMod.captureBestGpsReading(20, 15000, 50);
    assert.equal(fallbackReading.accuracy_m, 45);
    assert.equal(recordedCalls.length, 2);
    assert.equal(recordedCalls[0].opts.enableHighAccuracy, true);
    assert.equal(recordedCalls[0].opts.timeout, 15000);
    assert.equal(recordedCalls[1].opts.enableHighAccuracy, false);
    assert.equal(recordedCalls[1].opts.maximumAge, 30000);

    // 2. Permission denied (code 1) rejects immediately without retrying standard accuracy
    let getCalledOnDeny = false;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        geolocation: {
          watchPosition: (_onSuccess, onError) => {
            setTimeout(() => onError({ code: 1, message: "Denied" }), 5);
            return 2;
          },
          getCurrentPosition: () => {
            getCalledOnDeny = true;
          },
          clearWatch: () => {},
        },
      },
    });
    await assert.rejects(() => execMod.captureBestGpsReading(), /permission was denied/i);
    assert.equal(getCalledOnDeny, false);

    // 3. Refinement picks best accuracy within refineMs
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        geolocation: {
          watchPosition: (onSuccess) => {
            setTimeout(() => onSuccess({ coords: { latitude: 6.58, longitude: 80.12, accuracy: 60 } }), 5);
            setTimeout(() => onSuccess({ coords: { latitude: 6.581, longitude: 80.121, accuracy: 25 } }), 15);
            return 3;
          },
          clearWatch: () => {},
        },
      },
    });
    const refined = await execMod.captureBestGpsReading(20, 15000, 40);
    assert.equal(refined.accuracy_m, 25);
    assert.equal(refined.readings_count, 2);
  } finally {
    if (origNavDesc) {
      Object.defineProperty(globalThis, "navigator", origNavDesc);
    } else {
      delete globalThis.navigator;
    }
  }
});
