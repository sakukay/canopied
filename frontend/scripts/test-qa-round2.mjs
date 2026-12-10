import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, "..");

function readFrontend(relPath) {
  return fs.readFileSync(path.join(FRONTEND_DIR, relPath), "utf8");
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
  const req = customRequire || createRequire(filePath);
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

test("Issue #52 Item 1: AssistantPanel prefers MediaRecorder, tracks timer, and cleans up stream tracks", () => {
  const assistantSrc = readFrontend("src/components/shell/AssistantPanel.tsx");
  const mediaIdx = assistantSrc.indexOf("if (hasMediaRecorder)");
  const speechIdx = assistantSrc.indexOf("const SpeechCtor = getSpeechRecognitionCtor();");
  assert.ok(mediaIdx > 0 && speechIdx > mediaIdx, "MediaRecorder must run before Web Speech fallback");
  assert.ok(assistantSrc.includes("clearVoiceTimer()"));
  assert.ok(assistantSrc.includes("releaseMediaStream"));
  assert.ok(assistantSrc.includes("voiceTapToStopSend"));
  assert.ok(assistantSrc.includes("formatElapsedSeconds(voiceElapsedSec)"));
  assert.ok(assistantSrc.includes("if (!open && voiceOpen)"));

  const appCss = readFrontend("src/styles/app.css");
  assert.ok(appCss.includes(".voice .vb .voice-send"));
});

test("Issue #52 Item 2: Top-line icon alignment and localized deed privacy sentence", () => {
  const checkCss = readFrontend("src/styles/check.css");
  assert.ok(checkCss.includes(".way{display:flex;align-items:flex-start"));
  assert.ok(checkCss.includes(".snap{display:flex;align-items:flex-start"));
  assert.ok(checkCss.includes(".opt{display:flex;gap:12px;align-items:flex-start"));

  const watchCss = readFrontend("src/styles/watch.css");
  assert.ok(watchCss.includes(".watch-page .verdict .vh{display:flex;gap:8px;align-items:flex-start"));
  assert.ok(watchCss.includes(".watch-page .kpi .ti{grid-row:span 2;align-self:start;margin-top:2px;flex-shrink:0"));
  assert.ok(watchCss.includes(".watch-page .way{display:flex;gap:8px;align-items:flex-start;height:auto;min-height:42px"));
  assert.ok(watchCss.includes(".watch-page .alert .ah{display:flex;gap:8px;align-items:flex-start"));
  assert.ok(watchCss.includes(".watch-page .flag{display:flex;gap:12px;align-items:flex-start"));
  assert.ok(watchCss.includes(".watch-page .photo-drop{display:flex;gap:12px;align-items:flex-start"));

  const deedSrc = readFrontend("src/components/check/DeedUploadCard.tsx");
  assert.ok(deedSrc.includes("m.check.deedPrivacyNote"));
  assert.equal(deedSrc.includes("Your photo is read and then deleted straight away."), false);
});

test("Issue #52 Item 3: Functioning Profile & Organisation route, modal, and zero design-only badge", () => {
  const railSrc = readFrontend("src/components/shell/AppRail.tsx");
  assert.equal(railSrc.includes("DesignOnlyBadge"), false);
  assert.equal(railSrc.includes("profileDesignOnly"), false);
  assert.ok(railSrc.includes("onOpenProfile"));
  assert.ok(railSrc.includes("profileHref"));

  const profilePage = readFrontend("src/app/profile/page.tsx");
  assert.ok(profilePage.includes("ProfilePageClient"));
  assert.ok(profilePage.includes("openGraph:"));

  const profileCard = readFrontend("src/components/profile/ProfileOrganisationCard.tsx");
  assert.ok(profileCard.includes("updateWorkspaceProfile"));
  assert.ok(profileCard.includes("sendPasswordReset"));

  const apiSrc = readFrontend("src/lib/api.ts");
  assert.ok(apiSrc.includes("fetchWorkspaceProfile"));
  assert.ok(apiSrc.includes("updateWorkspaceProfile"));
});

test("Issue #52 Items 4 & 5: Satellite thumbnail onError fallback and Inside reserve label", () => {
  const detailSrc = readFrontend("src/components/watch/PlotDetailPanel.tsx");
  assert.ok(detailSrc.includes("failedThumbs"));
  assert.ok(detailSrc.includes("onError="));
  assert.ok(detailSrc.includes("insideReserveZeroClearedChip"));
  assert.ok(detailSrc.includes("clearedPost2020Chip"));
  assert.equal(detailSrc.includes("ha lost</span>"), false);

  const verdictSrc = readFrontend("src/components/check/VerdictResultPanel.tsx");
  assert.ok(verdictSrc.includes("onError={() => setFailed(true)}"));
  assert.ok(verdictSrc.includes("insideReserveZeroClearedChip"));
  assert.ok(verdictSrc.includes("clearedPost2020Chip"));
});

test("Issue #52 Item 6: Mobile GPS pin padding offset math and map wiring", () => {
  const geo = transpileTsModule(path.join(FRONTEND_DIR, "src", "lib", "geo.ts"));
  const offset = geo.computePaddedPixelOffset([24, 68], [24, 512]);
  assert.deepEqual(offset, { dx: 0, dy: 222 });

  const plotMapSrc = readFrontend("src/components/check/PlotMap.tsx");
  assert.ok(plotMapSrc.includes("computePaddedPixelOffset"));
  assert.ok(plotMapSrc.includes("flyToPaddedLatLon"));

  const watchMapSrc = readFrontend("src/components/watch/WatchForestMap.tsx");
  assert.ok(watchMapSrc.includes("computePaddedPixelOffset"));
  assert.ok(watchMapSrc.includes("flyToPaddedWatchLatLon"));
});

test("Issue #52 Items 7, 8, & 9: Inline rename, hovertip 3-col flex layout, and 3 km monitoring alert styling", () => {
  const watchSrc = readFrontend("src/components/watch/ForestWatchClient.tsx");
  assert.ok(watchSrc.includes('id="renameGroupInline"'));
  assert.ok(!watchSrc.includes("gitem-row"));
  assert.ok(watchSrc.includes("alert info"));
  assert.ok(watchSrc.includes("bufferMonitoringBadge"));
  assert.ok(watchSrc.includes("setProfileOpen(true)"));

  const watchCss = readFrontend("src/styles/watch.css");
  assert.ok(watchCss.includes("width:max-content!important;max-width:none!important;white-space:nowrap!important"));
  assert.ok(watchCss.includes(".watch-page .ht{display:flex!important;align-items:flex-start;gap:16px!important;white-space:nowrap!important}"));
  assert.ok(watchCss.includes(".watch-page .alert.info{"));
  assert.ok(!watchCss.includes(".watch-page .gitem-row{"));
});
