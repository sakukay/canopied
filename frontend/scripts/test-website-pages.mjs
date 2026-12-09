import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(FRONTEND_DIR, "..");

function walkFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

test("All 6 website routes and app routes export metadata + openGraph", () => {
  const routes = [
    "src/app/page.tsx",
    "src/app/signin/page.tsx",
    "src/app/how-it-works/page.tsx",
    "src/app/accuracy/page.tsx",
    "src/app/contact/page.tsx",
    "src/app/privacy/page.tsx",
    "src/app/profile/page.tsx",
    "src/app/check/page.tsx",
    "src/app/watch/page.tsx",
  ];

  for (const rel of routes) {
    const abs = path.join(FRONTEND_DIR, rel);
    assert.ok(fs.existsSync(abs), `Missing route file: ${rel}`);
    const content = fs.readFileSync(abs, "utf8");
    assert.ok(
      content.includes("export const metadata: Metadata"),
      `${rel} must export metadata`,
    );
    assert.ok(
      content.includes("openGraph:"),
      `${rel} must define openGraph metadata`,
    );
  }
});

test("Legacy chrome files and next/font/google imports are completely removed", () => {
  const deletedFiles = [
    "src/components/layout/AppHeader.tsx",
    "src/components/layout/HomeInfoTrigger.tsx",
    "src/components/ui/HowItWorksModal.tsx",
  ];
  for (const rel of deletedFiles) {
    assert.equal(
      fs.existsSync(path.join(FRONTEND_DIR, rel)),
      false,
      `Legacy file must be deleted: ${rel}`,
    );
  }

  const srcFiles = walkFiles(path.join(FRONTEND_DIR, "src"));
  for (const abs of srcFiles) {
    const rel = path.relative(FRONTEND_DIR, abs);
    const content = fs.readFileSync(abs, "utf8");
    assert.equal(
      content.includes("next/font/google"),
      false,
      `${rel} must not import next/font/google`,
    );
    assert.equal(
      content.includes("HowItWorksModal"),
      false,
      `${rel} must not reference HowItWorksModal`,
    );
    assert.equal(
      content.includes("AppHeader"),
      false,
      `${rel} must not reference AppHeader`,
    );
    assert.equal(
      content.includes("HomeInfoTrigger"),
      false,
      `${rel} must not reference HomeInfoTrigger`,
    );
  }
});

test("Website images, contact wiring, and Slice 4 copy hygiene pass", () => {
  const requiredImages = [
    "basemap.jpg",
    "sat-clean-2020.jpg",
    "sat-clean-today.jpg",
    "rubber-tap.jpg",
    "rubber-walk.jpg",
  ];
  for (const img of requiredImages) {
    assert.ok(
      fs.existsSync(path.join(FRONTEND_DIR, "public", "img", img)),
      `Missing public image: ${img}`,
    );
  }

  const contactClient = fs.readFileSync(
    path.join(FRONTEND_DIR, "src", "components", "site", "ContactPageClient.tsx"),
    "utf8",
  );
  assert.ok(
    contactClient.includes("BRAND.contactEmail"),
    "ContactPageClient must wire BRAND.contactEmail",
  );
  assert.equal(
    /to confirm/i.test(contactClient),
    false,
    "ContactPageClient must not contain placeholder 'to confirm' text",
  );

  const authGate = fs.readFileSync(
    path.join(FRONTEND_DIR, "src", "components", "watch", "WatchAuthGate.tsx"),
    "utf8",
  );
  const enMessages = JSON.parse(
    fs.readFileSync(path.join(FRONTEND_DIR, "messages", "en.json"), "utf8"),
  );
  assert.ok(authGate.includes("m.orgNameLabel") && enMessages.signin.orgNameLabel === "Organisation name");
  assert.ok(authGate.includes("m.orgTypeLabel") && enMessages.signin.orgTypeLabel === "Organisation type");
  assert.ok(authGate.includes("bootstrapWorkspace"));
  assert.ok(
    authGate.includes("authInFlightRef"),
    "WatchAuthGate.tsx must guard subscribeAuthState redirect with authInFlightRef until bootstrapWorkspace finishes",
  );

  const filesToScan = [
    "src/app/layout.tsx",
    "src/app/page.tsx",
    "src/app/signin/page.tsx",
    "src/app/how-it-works/page.tsx",
    "src/app/accuracy/page.tsx",
    "src/app/contact/page.tsx",
    "src/app/privacy/page.tsx",
    "src/app/profile/page.tsx",
    "src/app/check/page.tsx",
    "src/app/watch/page.tsx",
    "src/styles/site.css",
    "src/components/watch/WatchAuthGate.tsx",
    ...walkFiles(path.join(FRONTEND_DIR, "src", "components", "site")).map((abs) =>
      path.relative(FRONTEND_DIR, abs),
    ),
    ...walkFiles(path.join(FRONTEND_DIR, "src", "components", "profile")).map((abs) =>
      path.relative(FRONTEND_DIR, abs),
    ),
  ];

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
    assert.equal(
      content.includes("Supply Watch"),
      false,
      `${rel} must not contain 'Supply Watch'`,
    );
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

test("docs/TEXT-CHANGES.md exists with Section A (20 rows) and Section B audit table", () => {
  const docPath = path.join(REPO_ROOT, "docs", "TEXT-CHANGES.md");
  assert.ok(fs.existsSync(docPath), "Missing docs/TEXT-CHANGES.md");
  const content = fs.readFileSync(docPath, "utf8");
  assert.ok(content.includes("## A. Changes agreed during design review"));
  assert.ok(content.includes("| 20 | How it works |"));
  assert.ok(content.includes("## B. Completed string-by-string audit"));
  const sectionB = content.split("## B.")[1] || "";
  const dataRows = sectionB
    .split(/\r?\n/)
    .filter((line) => line.startsWith("| ") && !line.startsWith("| Screen "));
  assert.ok(
    dataRows.length >= 25,
    `Expected at least 25 Section B audit rows, found ${dataRows.length}`,
  );
});
