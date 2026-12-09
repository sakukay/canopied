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
