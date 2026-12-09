import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, "..");
const CAMERA_HELPER_PATH = path.join(FRONTEND_DIR, "src", "lib", "cameraCapture.ts");
const WATCH_AUTH_PATH = path.join(FRONTEND_DIR, "src", "components", "watch", "WatchAuthGate.tsx");

function loadCameraCaptureModule() {
  const source = fs.readFileSync(CAMERA_HELPER_PATH, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: CAMERA_HELPER_PATH,
  });

  const mod = { exports: {} };
  const localRequire = createRequire(CAMERA_HELPER_PATH);
  const fn = new Function(
    "exports",
    "require",
    "module",
    "__filename",
    "__dirname",
    transpiled.outputText,
  );
  fn(mod.exports, localRequire, mod, CAMERA_HELPER_PATH, path.dirname(CAMERA_HELPER_PATH));
  return mod.exports;
}

function collectFilesRecursive(dir, extFilter) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFilesRecursive(full, extFilter));
    } else if (!extFilter || full.endsWith(extFilter)) {
      out.push(full);
    }
  }
  return out;
}

test("classifyCameraError distinguishes permission errors from device unavailability", () => {
  const { classifyCameraError } = loadCameraCaptureModule();

  assert.equal(classifyCameraError({ name: "NotAllowedError" }), "permission_denied");
  assert.equal(classifyCameraError({ name: "PermissionDeniedError" }), "permission_denied");
  assert.equal(classifyCameraError({ name: "SecurityError" }), "permission_denied");
  assert.equal(classifyCameraError({ name: "NotFoundError" }), "no_camera");
  assert.equal(classifyCameraError({ name: "OverconstrainedError" }), "no_camera");
  assert.equal(classifyCameraError(new Error("generic failure")), "no_camera");
});

test("requestCameraStream requests ideal rear camera and falls back to default webcam", async () => {
  const { requestCameraStream } = loadCameraCaptureModule();

  const calls = [];
  const fakeStream = { getTracks: () => [] };
  const stream1 = await requestCameraStream({
    async getUserMedia(constraints) {
      calls.push(constraints);
      return fakeStream;
    },
  });
  assert.equal(stream1, fakeStream);
  assert.deepEqual(calls, [{ video: { facingMode: { ideal: "environment" } }, audio: false }]);

  const fallbackCalls = [];
  const stream2 = await requestCameraStream({
    async getUserMedia(constraints) {
      fallbackCalls.push(constraints);
      if (fallbackCalls.length === 1) {
        const err = new Error("Overconstrained");
        err.name = "OverconstrainedError";
        throw err;
      }
      return fakeStream;
    },
  });
  assert.equal(stream2, fakeStream);
  assert.deepEqual(fallbackCalls, [
    { video: { facingMode: { ideal: "environment" } }, audio: false },
    { video: true, audio: false },
  ]);
});

test("requestCameraStream does not retry when permission is denied and supports exact deviceId", async () => {
  const { requestCameraStream } = loadCameraCaptureModule();

  let deniedAttempts = 0;
  await assert.rejects(
    requestCameraStream({
      async getUserMedia() {
        deniedAttempts += 1;
        const err = new Error("Permission denied");
        err.name = "NotAllowedError";
        throw err;
      },
    }),
    (err) => err && err.name === "NotAllowedError",
  );
  assert.equal(deniedAttempts, 1);

  const exactCalls = [];
  await requestCameraStream(
    {
      async getUserMedia(constraints) {
        exactCalls.push(constraints);
        return { getTracks: () => [] };
      },
    },
    { deviceId: "cam-front-2" },
  );
  assert.deepEqual(exactCalls, [
    { video: { deviceId: { exact: "cam-front-2" } }, audio: false },
  ]);
});

test("stopMediaStream, selectNextVideoDevice, and buildCapturedPhotoFile behave deterministically", () => {
  const { stopMediaStream, selectNextVideoDevice, buildCapturedPhotoFile } =
    loadCameraCaptureModule();

  let stopped = 0;
  stopMediaStream({
    getTracks: () => [
      { stop: () => { stopped += 1; } },
      { stop: () => { stopped += 1; } },
    ],
  });
  assert.equal(stopped, 2);
  stopMediaStream(null);

  const devices = [
    { deviceId: "mic-1", kind: "audioinput" },
    { deviceId: "cam-back", kind: "videoinput" },
    { deviceId: "cam-front", kind: "videoinput" },
  ];
  assert.equal(selectNextVideoDevice([devices[1]], "cam-back"), null);
  assert.equal(selectNextVideoDevice(devices, "cam-back"), "cam-front");
  assert.equal(selectNextVideoDevice(devices, "cam-front"), "cam-back");
  assert.equal(selectNextVideoDevice(devices, null), "cam-front");

  const file = buildCapturedPhotoFile(new Blob(["abc"], { type: "image/jpeg" }), "Deed Photo!", 1700000000000);
  assert.equal(file.name, "deed-photo-1700000000000.jpg");
  assert.equal(file.type, "image/jpeg");
  assert.equal(file.size, 3);
});

test("frontend UI components contain zero capture= attributes and include Google sign-in caption", () => {
  const srcDir = path.join(FRONTEND_DIR, "src");
  const tsxFiles = collectFilesRecursive(srcDir, ".tsx");
  assert.ok(tsxFiles.length > 0);
  for (const filePath of tsxFiles) {
    const content = fs.readFileSync(filePath, "utf8");
    assert.equal(
      /\bcapture\s*=/.test(content),
      false,
      `Found disallowed capture= attribute in ${path.relative(FRONTEND_DIR, filePath)}`,
    );
  }

  const watchAuthSrc = fs.readFileSync(WATCH_AUTH_PATH, "utf8");
  const enMessages = JSON.parse(
    fs.readFileSync(path.join(FRONTEND_DIR, "messages", "en.json"), "utf8"),
  );
  assert.ok(
    watchAuthSrc.includes("m.googleNote") &&
      enMessages.signin.googleNote ===
        "Signs in or creates a new isolated workspace automatically.",
    "WatchAuthGate.tsx must render the Google sign-in workspace helper caption",
  );
});

test("trilingual i18n dictionaries match keys and obey copy hygiene rules", () => {
  const langs = ["en", "si", "ta"];
  const loaded = {};
  for (const lang of langs) {
    const p = path.join(FRONTEND_DIR, "messages", `${lang}.json`);
    const raw = fs.readFileSync(p, "utf8");
    assert.equal(/[\u2013\u2014]/.test(raw), false, `${lang}.json contains long dashes`);
    assert.equal(/\b(Canopied|Atlas)\b/.test(raw), false, `${lang}.json contains hardcoded brand/assistant name`);
    loaded[lang] = JSON.parse(raw);
  }

  const enCheckKeys = Object.keys(loaded.en.check).sort();
  const enCameraKeys = Object.keys(loaded.en.camera).sort();
  assert.ok(enCheckKeys.includes("takePhotoBtn"));
  assert.ok(enCheckKeys.includes("chooseFileGalleryBtn"));
  assert.ok(enCameraKeys.includes("permissionDenied"));
  assert.ok(enCameraKeys.includes("noCameraDevice"));

  for (const lang of ["si", "ta"]) {
    assert.deepEqual(Object.keys(loaded[lang].check).sort(), enCheckKeys);
    assert.deepEqual(Object.keys(loaded[lang].camera).sort(), enCameraKeys);
  }
});
