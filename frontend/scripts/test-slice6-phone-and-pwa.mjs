import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, "..");

function readFrontend(relPath) {
  return fs.readFileSync(path.join(FRONTEND_DIR, relPath), "utf8");
}

test("useBottomSheet hook ports C.sheet behavior and exports cleanly from kit", () => {
  const hookSrc = readFrontend("src/components/kit/useBottomSheet.ts");
  const kitIndex = readFrontend("src/components/kit/index.ts");

  assert.ok(kitIndex.includes('from "./useBottomSheet"'));
  assert.ok(hookSrc.includes('className: "sh-handle"'));
  assert.ok(hookSrc.includes('["peek", "half", "full"]'));
  assert.ok(hookSrc.includes("active = true"));
  assert.ok(hookSrc.includes("Math.abs(dy) > 4"));
  assert.ok(hookSrc.includes("Math.abs(v) > 0.5"));
  assert.ok(hookSrc.includes('matchMedia("(max-width:760px)")'));
  assert.ok(hookSrc.includes("height .36s cubic-bezier(.22,1,.36,1)"));
});

test("Update 2 phone CSS blocks are present in app.css, check.css, watch.css, and site.css", () => {
  const appCss = readFrontend("src/styles/app.css");
  assert.ok(appCss.includes(".sh-handle"));
  assert.ok(appCss.includes(".at-hello{font-size:24px}"));
  assert.ok(appCss.includes(".atlas .orb.md{--s:56px}"));

  const checkCss = readFrontend("src/styles/check.css");
  assert.ok(checkCss.includes(".mbar"));
  assert.ok(checkCss.includes("var(--sheet,58dvh)"));
  assert.equal(checkCss.includes("draw-compact"), false);

  const watchCss = readFrontend("src/styles/watch.css");
  assert.ok(watchCss.includes(".watch-page .mnav"));
  assert.ok(watchCss.includes("body.work .watch-page #mAdd{display:none!important}"));
  assert.ok(watchCss.includes("body.work .watch-page .lp{opacity:0!important;pointer-events:none!important}"));
  assert.ok(watchCss.includes("--watch-sheet"));
  assert.ok(watchCss.includes(".watch-page .pc .l3 .chip-line{display:none}"));

  const siteCss = readFrontend("src/styles/site.css");
  assert.ok(siteCss.includes(".door li > i,.door li > svg"));
  assert.ok(siteCss.includes(".btns.one-row"));
  assert.ok(siteCss.includes(".cta > div"));
});

test("Update 2 phone shells and controls are wired in HomePageClient, PlotCheckClient, and ForestWatchClient", () => {
  const home = readFrontend("src/components/site/HomePageClient.tsx");
  assert.ok(home.includes("btns one-row"));

  const check = readFrontend("src/components/check/PlotCheckClient.tsx");
  assert.ok(check.includes('className="mbar"'));
  assert.ok(check.includes("useBottomSheet"));
  assert.ok(check.includes("messages.common.home"));

  const watch = readFrontend("src/components/watch/ForestWatchClient.tsx");
  assert.ok(watch.includes('className="mnav"'));
  assert.ok(watch.includes('id="mAdd"'));
  assert.ok(watch.includes('id="mMenuH"'));
  assert.ok(watch.includes('id="gMore2"'));
  assert.ok(watch.includes("useBottomSheet"));
  assert.ok(watch.includes("active: isAuthenticated"));
  assert.ok(watch.includes("--watch-sheet"));
});

test("PWA manifest and service worker assets satisfy Update 2 invariants", () => {
  const manifestSrc = readFrontend("src/app/manifest.ts");
  assert.ok(manifestSrc.includes("#123524"));
  assert.ok(manifestSrc.includes("#ECEFEA"));
  assert.ok(manifestSrc.includes('display: "standalone"'));
  assert.ok(manifestSrc.includes("icon-192-maskable.png"));
  assert.ok(manifestSrc.includes("icon-512-maskable.png"));

  const swSrc = readFrontend("public/sw.js");
  assert.ok(swSrc.includes("forest-check-shell-v3"));
  assert.ok(swSrc.includes("/fonts/geist-latin-wght-normal.woff2"));
  assert.ok(swSrc.includes("/fonts/noto-sans-sinhala-sinhala-400-normal.woff2"));
  assert.ok(swSrc.includes("/fonts/noto-sans-tamil-tamil-400-normal.woff2"));

  for (const icon of [
    "public/icons/icon-192.png",
    "public/icons/icon-192-maskable.png",
    "public/icons/icon-512.png",
    "public/icons/icon-512-maskable.png",
    "public/apple-touch-icon.png",
  ]) {
    assert.equal(fs.existsSync(path.join(FRONTEND_DIR, icon)), true, `Missing ${icon}`);
  }
});

test("Issue #50 live QA polish: header centering, native lang pill, mobile banner/SI-TA buttons, toast, #45 and #41", () => {
  const siteCss = readFrontend("src/styles/site.css");
  assert.ok(siteCss.includes("grid-template-columns:1fr auto 1fr"));
  assert.ok(siteCss.includes(".brandl{justify-self:start"));
  assert.ok(siteCss.includes(".hnav{justify-self:center"));
  assert.ok(siteCss.includes(".hright{justify-self:end"));
  assert.ok(siteCss.includes(".hdr .hright .btn-dark{display:none}"));
  assert.ok(siteCss.includes(':is(html[lang="si"],html[lang="ta"]) .btns.one-row{grid-template-columns:1fr!important}'));
  assert.ok(siteCss.includes(".btns.one-row{display:grid!important;grid-template-columns:1fr 1fr"));

  const langSrc = readFrontend("src/components/i18n/LanguageProvider.tsx");
  assert.ok(langSrc.includes('shortLabel: "EN"'));
  assert.ok(langSrc.includes('shortLabel: "සිං"'));
  assert.ok(langSrc.includes('shortLabel: "தமிழ்"'));

  const headerSrc = readFrontend("src/components/site/SiteHeader.tsx");
  assert.ok(headerSrc.includes("activeLanguage?.shortLabel"));
  assert.equal(headerSrc.includes("<span>{lang.toUpperCase()}</span>"), false);

  const bannerSrc = readFrontend("src/components/site/StorageNoticeBanner.tsx");
  assert.ok(bannerSrc.includes("storage-banner-card"));
  assert.ok(bannerSrc.includes("storage-banner-msg"));
  assert.ok(bannerSrc.includes("storage-banner-actions"));

  const canopiedCss = readFrontend("src/styles/canopied.css");
  assert.ok(canopiedCss.includes("align-items:flex-start"));
  assert.ok(canopiedCss.includes("flex-shrink:0;margin-top:2px"));
  assert.ok(canopiedCss.includes(".storage-banner-actions{display:grid;grid-template-columns:1fr 1fr"));
  assert.ok(canopiedCss.includes(':is(html[lang="si"],html[lang="ta"]) .btn{'));

  const toastSrc = readFrontend("src/components/kit/ToastProvider.tsx");
  assert.ok(toastSrc.includes('className="toast-icon"'));

  const deedSrc = readFrontend("src/components/check/DeedUploadCard.tsx");
  assert.ok(deedSrc.includes("showLowConfidenceList"));
  assert.ok(deedSrc.includes("!(intakeResult.degraded && foundCount === 0)"));

  const checkClientSrc = readFrontend("src/components/check/PlotCheckClient.tsx");
  assert.ok(checkClientSrc.includes("filledAny ? new Set(rawLowConf.map(String)) : new Set()"));

  const checkCss = readFrontend("src/styles/check.css");
  assert.ok(checkCss.includes(".wz,body.rail-wide .wz,.wz.wide{left:0!important"));
  assert.ok(checkCss.includes(".wz.min{transform:none!important;opacity:1!important"));

  const watchMapSrc = readFrontend("src/components/watch/WatchForestMap.tsx");
  assert.ok(watchMapSrc.includes("const maxBottomPad = Math.max(70, window.innerHeight - topPad - 120)"));
  const watchClientSrc = readFrontend("src/components/watch/ForestWatchClient.tsx");
  assert.ok(watchClientSrc.includes("if (idx < 2 && !selectedPlotIdRef.current)"));

  const iconSvg = readFrontend("src/app/icon.svg");
  assert.ok(iconSvg.includes("#123524"));
  assert.ok(iconSvg.includes("#C9F24B"));
  assert.ok(iconSvg.includes("M16 4c-5 0-8.6 3.4-8.9 7.6"));

  const expectedPngSizes = [
    ["public/apple-touch-icon.png", 180],
    ["public/icons/icon-192.png", 192],
    ["public/icons/icon-192-maskable.png", 192],
    ["public/icons/icon-512.png", 512],
    ["public/icons/icon-512-maskable.png", 512],
  ];
  for (const [relPath, expectedSize] of expectedPngSizes) {
    const buf = fs.readFileSync(path.join(FRONTEND_DIR, relPath));
    assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${relPath} is not valid PNG`);
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    assert.equal(width, expectedSize, `${relPath} width`);
    assert.equal(height, expectedSize, `${relPath} height`);
  }
});
