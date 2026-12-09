import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

function readFrontend(relPath) {
  return fs.readFileSync(path.join(frontendRoot, relPath), "utf8");
}

test("1. WDPA auto-refresh, Protected forests toggle, and decluttered reserve labels", () => {
  const reserveLayer = readFrontend("src/lib/reserveMapLayer.ts");
  assert.ok(reserveLayer.includes("RESERVE_LABEL_MIN_ZOOM = 12"));
  assert.ok(reserveLayer.includes("MAX_VISIBLE_RESERVE_LABELS = 5"));
  assert.ok(reserveLayer.includes("boxesOverlap"));

  const plotMap = readFrontend("src/components/check/PlotMap.tsx");
  assert.ok(plotMap.includes("showReserves"));
  assert.ok(plotMap.includes("renderDeclutteredReserveLabels"));
  assert.ok(plotMap.includes("zoomend moveend"));

  const watchMap = readFrontend("src/components/watch/WatchForestMap.tsx");
  assert.ok(watchMap.includes("showReserves"));
  assert.ok(watchMap.includes("renderDeclutteredReserveLabels"));
  assert.ok(watchMap.includes("zoomend moveend"));
  assert.ok(!watchMap.includes("layer.bindTooltip(span, {\n          permanent: true"));

  const checkClient = readFrontend("src/components/check/PlotCheckClient.tsx");
  assert.ok(checkClient.includes("messages.common.protectedForestsLayer"));
  assert.ok(checkClient.includes('className="layer-pill"'));

  const watchClient = readFrontend("src/components/watch/ForestWatchClient.tsx");
  assert.ok(watchClient.includes("refreshBatchReserves"));
  assert.ok(watchClient.includes("activePlotReservesKey"));
  assert.ok(watchClient.includes("messages.common.protectedForestsLayer"));
  assert.ok(watchClient.includes("watch-layer-btn"));
});

test("2. Livelier looping AI aura animation on .orb with reduced-motion safeguard", () => {
  const canopiedCss = readFrontend("src/styles/canopied.css");
  assert.ok(canopiedCss.includes("@keyframes orb-aura"));
  assert.ok(canopiedCss.includes("@keyframes orb-spin"));
  assert.ok(canopiedCss.includes("orb-aura 3.2s ease-in-out infinite"));
  assert.ok(canopiedCss.includes("orb-spin 5.5s linear infinite"));
  assert.ok(canopiedCss.includes(".orb,.orb::before,.orb::after{animation:none!important}"));
  assert.ok(!canopiedCss.includes("#00ffff"));
});

test("3. Checkmark and non-arrow split buttons do not rotate -45deg on hover", () => {
  const canopiedCss = readFrontend("src/styles/canopied.css");
  assert.ok(
    canopiedCss.includes(".btn-split:hover .bi.bi-arrow,.btn-split.rot-arrow:hover .bi{transform:rotate(-45deg)}"),
  );
  assert.ok(!canopiedCss.includes(".btn-split:hover .bi{transform:rotate(-45deg)}"));

  const buttonTsx = readFrontend("src/components/kit/Button.tsx");
  assert.ok(buttonTsx.includes("splitIconRotates"));
  assert.ok(buttonTsx.includes("bi bi-arrow"));

  const plotDetail = readFrontend("src/components/watch/PlotDetailPanel.tsx");
  assert.ok(!plotDetail.includes("bi-arrow"));
  const exportView = readFrontend("src/components/watch/ExportSignOffView.tsx");
  assert.ok(!exportView.includes("bi-arrow"));
});

test("4. Annual ledger auto-refreshes on sign-off and clarifies empty state", () => {
  const watchClient = readFrontend("src/components/watch/ForestWatchClient.tsx");
  assert.ok(watchClient.includes("refreshWorkspaceSummary(token)"));
  assert.ok(watchClient.includes("fetchWorkspaceLedger(token)"));

  const volumeView = readFrontend("src/components/watch/VolumeChecksView.tsx");
  assert.ok(volumeView.includes("wm.ledgerHeading"));
  assert.ok(volumeView.includes("wm.ledgerSubtitle"));
  assert.ok(volumeView.includes("wm.ledgerEmpty"));
});

test("5. Plain-language verification seal label on Export card and Audit PDF", () => {
  const exportView = readFrontend("src/components/watch/ExportSignOffView.tsx");
  assert.ok(exportView.includes("wm.verificationSealLabel"));
  assert.ok(exportView.includes("wm.verificationSealSubtitle"));
  assert.ok(exportView.includes("seal-box"));

  const landReport = readFrontend("src/lib/landReport.ts");
  assert.ok(landReport.includes("m.watch.verificationSealLabel"));
  assert.ok(landReport.includes("m.watch.verificationSealSubtitle"));
  assert.ok(!landReport.includes('<div class="hash-box">SHA-256:'));
});

test("6. Approved | locked explanation + Duplicate as new draft shortcut", () => {
  const apiTs = readFrontend("src/lib/api.ts");
  assert.ok(apiTs.includes("export async function duplicateWorkspaceBatch"));
  assert.ok(apiTs.includes("/duplicate"));

  const watchClient = readFrontend("src/components/watch/ForestWatchClient.tsx");
  assert.ok(watchClient.includes("handleDuplicateAsNewDraft"));
  assert.ok(watchClient.includes("wm.approvedLockedExplain"));
  assert.ok(watchClient.includes("wm.duplicateAsDraftBtn"));

  const volumeView = readFrontend("src/components/watch/VolumeChecksView.tsx");
  assert.ok(volumeView.includes("wm.approvedLockedExplain"));
  assert.ok(volumeView.includes("onDuplicateAsDraft"));

  const exportView = readFrontend("src/components/watch/ExportSignOffView.tsx");
  assert.ok(exportView.includes("wm.approvedLockedExplain"));
  assert.ok(exportView.includes("onDuplicateAsDraft"));
  assert.ok(exportView.includes("onStartNewGroup"));
});

test("7. Carry-over polish: Assistant metrics i18n, stale confirmation clear, map toast, touch sizing, Tamil chip wrap", () => {
  const resultCard = readFrontend("src/components/shell/AssistantResultCard.tsx");
  assert.ok(resultCard.includes("m.result.insideReserveName"));
  assert.ok(resultCard.includes("m.result.kmToReserveName"));
  assert.ok(resultCard.includes("m.result.post2020LossStat"));
  assert.ok(resultCard.includes("m.result.post2020LossChecked"));
  assert.ok(resultCard.includes("m.result.landReportDownloadedToast"));

  const assistantPanel = readFrontend("src/components/shell/AssistantPanel.tsx");
  assert.ok(assistantPanel.includes("else if (confAction || activePendingConfirmation !== null)"));
  assert.ok(assistantPanel.includes("at-expand-btn"));

  const checkClient = readFrontend("src/components/check/PlotCheckClient.tsx");
  assert.ok(checkClient.includes('setMapError(errMsg);\n            showToast(errMsg, "warning");'));
  assert.ok(checkClient.includes('setMapError(err.detail);\n            showToast(err.detail, "warning");'));

  const appCss = readFrontend("src/styles/app.css");
  assert.ok(appCss.includes(".at-head .icon-btn.sm{width:40px;height:40px;min-width:40px;min-height:40px"));
  assert.ok(appCss.includes(".composer .icon-btn{box-shadow:none;background:transparent;width:40px;height:40px;min-width:40px;min-height:40px"));

  const siteCss = readFrontend("src/styles/site.css");
  assert.ok(siteCss.includes(".signin-shell .vis .chip{height:auto;min-height:28px;max-width:100%"));
  assert.ok(siteCss.includes("white-space:normal"));
});

test("EN/SI/TA i18n parity and copy hygiene (zero long dashes, zero emoji, zero hardcoded brand)", () => {
  const en = JSON.parse(readFrontend("messages/en.json"));
  const si = JSON.parse(readFrontend("messages/si.json"));
  const ta = JSON.parse(readFrontend("messages/ta.json"));

  const requiredCommon = ["protectedForestsLayer", "showProtectedForests", "hideProtectedForests"];
  const requiredResult = [
    "insideReserveName",
    "protectedForestFallback",
    "kmToReserveName",
    "post2020LossStat",
    "post2020LossChecked",
    "landReportDownloadedToast",
  ];
  const requiredWatch = [
    "ledgerHeading",
    "ledgerSubtitle",
    "ledgerEmpty",
    "verificationSealLabel",
    "verificationSealSubtitle",
    "verificationSealPending",
    "approvedLockedChip",
    "approvedLockedBanner",
    "approvedLockedExplain",
    "duplicateAsDraftBtn",
    "duplicatingDraftBtn",
    "startNewGroupBtn",
    "duplicatedDraftToast",
  ];

  for (const [label, dict] of [
    ["en", en],
    ["si", si],
    ["ta", ta],
  ]) {
    for (const k of requiredCommon) {
      assert.ok(typeof dict.common?.[k] === "string" && dict.common[k].length > 0, `${label}.common.${k}`);
    }
    for (const k of requiredResult) {
      assert.ok(typeof dict.result?.[k] === "string" && dict.result[k].length > 0, `${label}.result.${k}`);
    }
    for (const k of requiredWatch) {
      assert.ok(typeof dict.watch?.[k] === "string" && dict.watch[k].length > 0, `${label}.watch.${k}`);
    }

    const raw = JSON.stringify(dict);
    assert.ok(!raw.includes("\u2013") && !raw.includes("\u2014"), `${label} contains long dash`);
    assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(raw), `${label} contains emoji`);
    assert.ok(!raw.includes("Canopied") && !raw.includes("Atlas"), `${label} hardcodes brand/assistant name`);
  }
});
