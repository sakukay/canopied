import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, "..");
const NEXT_CONFIG_PATH = path.join(FRONTEND_DIR, "next.config.ts");
const SW_PATH = path.join(FRONTEND_DIR, "public", "sw.js");

function loadNextConfigModule() {
  const source = fs.readFileSync(NEXT_CONFIG_PATH, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: NEXT_CONFIG_PATH,
  });

  const mod = { exports: {} };
  const localRequire = createRequire(NEXT_CONFIG_PATH);
  const fn = new Function(
    "exports",
    "require",
    "module",
    "__filename",
    "__dirname",
    transpiled.outputText,
  );
  fn(mod.exports, localRequire, mod, NEXT_CONFIG_PATH, FRONTEND_DIR);
  return mod.exports;
}

function makeTempEnvFile(contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "canopied-next-env-"));
  const filePath = path.join(dir, ".env");
  fs.writeFileSync(filePath, contents, "utf8");
  return {
    filePath,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function createSwSandbox({ hostname = "app.example.com", origin = "https://app.example.com" } = {}) {
  const listeners = new Map();
  const cacheStores = new Map();
  const fetchCalls = [];
  let skipWaitingCalled = false;
  let clientsClaimCalled = false;
  let fetchResponder = async (req) => ({
    ok: true,
    status: 200,
    type: "basic",
    body: `network:${req.url}`,
    clone() {
      return { ...this };
    },
  });

  function ensureStore(name) {
    if (!cacheStores.has(name)) {
      cacheStores.set(name, new Map());
    }
    return cacheStores.get(name);
  }

  const cachesMock = {
    async open(name) {
      const store = ensureStore(name);
      return {
        async addAll(urls) {
          for (const url of urls) {
            store.set(url, { ok: true, status: 200, type: "basic", body: `precache:${url}` });
          }
        },
        async put(req, res) {
          const key = typeof req === "string" ? req : new URL(req.url).pathname;
          store.set(key, res);
        },
      };
    },
    async keys() {
      return Array.from(cacheStores.keys());
    },
    async delete(name) {
      return cacheStores.delete(name);
    },
    async match(req) {
      const key = typeof req === "string" ? req : new URL(req.url).pathname;
      for (const store of cacheStores.values()) {
        if (store.has(key)) {
          return store.get(key);
        }
      }
      return undefined;
    },
  };

  const selfMock = {
    location: { hostname, origin },
    clients: {
      async claim() {
        clientsClaimCalled = true;
      },
    },
    async skipWaiting() {
      skipWaitingCalled = true;
    },
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
  };

  const ResponseMock = {
    error() {
      return { ok: false, status: 0, type: "error" };
    },
  };

  const code = fs.readFileSync(SW_PATH, "utf8");
  const context = vm.createContext({
    self: selfMock,
    caches: cachesMock,
    URL,
    Response: ResponseMock,
    Promise,
    fetch: (req) => {
      fetchCalls.push(typeof req === "string" ? req : req.url);
      return fetchResponder(req);
    },
  });

  vm.runInContext(`${code}\nthis.__CACHE_NAME = CACHE_NAME; this.__PRECACHE_URLS = PRECACHE_URLS;`, context);

  async function dispatchLifecycle(type) {
    const handler = listeners.get(type);
    assert.ok(handler, `Missing ${type} listener`);
    let pending = Promise.resolve();
    handler({
      waitUntil(promise) {
        pending = Promise.resolve(promise);
      },
    });
    await pending;
  }

  function dispatchFetch(request) {
    const handler = listeners.get("fetch");
    assert.ok(handler, "Missing fetch listener");
    let responsePromise = null;
    handler({
      request,
      respondWith(promise) {
        responsePromise = Promise.resolve(promise);
      },
    });
    return responsePromise;
  }

  return {
    cacheName: context.__CACHE_NAME,
    precacheUrls: Array.from(context.__PRECACHE_URLS),
    cacheStores,
    fetchCalls,
    get skipWaitingCalled() {
      return skipWaitingCalled;
    },
    get clientsClaimCalled() {
      return clientsClaimCalled;
    },
    setFetchResponder(fn) {
      fetchResponder = fn;
    },
    seedCache(name, entries) {
      const store = ensureStore(name);
      for (const [k, v] of Object.entries(entries)) {
        store.set(k, v);
      }
    },
    dispatchLifecycle,
    dispatchFetch,
  };
}

test("loadPublicRootEnv falls back to FIREBASE_WEBAPP_CONFIG when NEXT_PUBLIC_FIREBASE_* are absent", () => {
  const { loadPublicRootEnv } = loadNextConfigModule();
  const missingEnvPath = path.join(os.tmpdir(), "nonexistent-canopied-env-file");
  const result = loadPublicRootEnv({
    rootEnvPath: missingEnvPath,
    env: {
      FIREBASE_WEBAPP_CONFIG: JSON.stringify({
        apiKey: "test-webapp-api-key",
        authDomain: "example-app.firebaseapp.com",
        projectId: "example-project-id",
        appId: "1:1234567890:web:abcdef123456",
      }),
    },
  });

  assert.equal(result.NEXT_PUBLIC_FIREBASE_API_KEY, "test-webapp-api-key");
  assert.equal(result.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN, "example-app.firebaseapp.com");
  assert.equal(result.NEXT_PUBLIC_FIREBASE_PROJECT_ID, "example-project-id");
  assert.equal(result.NEXT_PUBLIC_FIREBASE_APP_ID, "1:1234567890:web:abcdef123456");
});

test("loadPublicRootEnv falls back when NEXT_PUBLIC_FIREBASE_* values are blank", () => {
  const { loadPublicRootEnv } = loadNextConfigModule();
  const tmpEnv = makeTempEnvFile(
    "NEXT_PUBLIC_FIREBASE_API_KEY=\nNEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=   \n",
  );
  try {
    const result = loadPublicRootEnv({
      rootEnvPath: tmpEnv.filePath,
      env: {
        NEXT_PUBLIC_FIREBASE_PROJECT_ID: "   ",
        NEXT_PUBLIC_FIREBASE_APP_ID: "",
        FIREBASE_WEBAPP_CONFIG: JSON.stringify({
          apiKey: "test-webapp-api-key",
          authDomain: "fallback.firebaseapp.com",
          projectId: "fallback-project",
          appId: "1:999:web:fallback",
        }),
      },
    });

    assert.equal(result.NEXT_PUBLIC_FIREBASE_API_KEY, "test-webapp-api-key");
    assert.equal(result.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN, "fallback.firebaseapp.com");
    assert.equal(result.NEXT_PUBLIC_FIREBASE_PROJECT_ID, "fallback-project");
    assert.equal(result.NEXT_PUBLIC_FIREBASE_APP_ID, "1:999:web:fallback");
  } finally {
    tmpEnv.cleanup();
  }
});

test("loadPublicRootEnv prefers explicit process.env values over .env and FIREBASE_WEBAPP_CONFIG", () => {
  const { loadPublicRootEnv } = loadNextConfigModule();
  const tmpEnv = makeTempEnvFile(
    [
      "NEXT_PUBLIC_FIREBASE_API_KEY=dotenv-api-key",
      "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=dotenv.firebaseapp.com",
      "NEXT_PUBLIC_FIREBASE_PROJECT_ID=dotenv-project",
      "NEXT_PUBLIC_FIREBASE_APP_ID=1:111:web:dotenv",
    ].join("\n"),
  );
  try {
    const result = loadPublicRootEnv({
      rootEnvPath: tmpEnv.filePath,
      env: {
        NEXT_PUBLIC_FIREBASE_API_KEY: "explicit-env-api-key",
        NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: "explicit.firebaseapp.com",
        NEXT_PUBLIC_FIREBASE_PROJECT_ID: "explicit-project",
        NEXT_PUBLIC_FIREBASE_APP_ID: "1:222:web:explicit",
        FIREBASE_WEBAPP_CONFIG: JSON.stringify({
          apiKey: "webapp-api-key",
          authDomain: "webapp.firebaseapp.com",
          projectId: "webapp-project",
          appId: "1:333:web:webapp",
        }),
      },
    });

    assert.equal(result.NEXT_PUBLIC_FIREBASE_API_KEY, "explicit-env-api-key");
    assert.equal(result.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN, "explicit.firebaseapp.com");
    assert.equal(result.NEXT_PUBLIC_FIREBASE_PROJECT_ID, "explicit-project");
    assert.equal(result.NEXT_PUBLIC_FIREBASE_APP_ID, "1:222:web:explicit");
  } finally {
    tmpEnv.cleanup();
  }
});

test("loadPublicRootEnv prefers local repo-root .env over FIREBASE_WEBAPP_CONFIG when process.env is unset or blank", () => {
  const { loadPublicRootEnv } = loadNextConfigModule();
  const tmpEnv = makeTempEnvFile(
    [
      "NEXT_PUBLIC_FIREBASE_API_KEY=dotenv-api-key",
      "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=dotenv.firebaseapp.com",
      "NEXT_PUBLIC_FIREBASE_PROJECT_ID=dotenv-project",
      "NEXT_PUBLIC_FIREBASE_APP_ID=1:111:web:dotenv",
    ].join("\n"),
  );
  try {
    const result = loadPublicRootEnv({
      rootEnvPath: tmpEnv.filePath,
      env: {
        NEXT_PUBLIC_FIREBASE_API_KEY: "   ",
        FIREBASE_WEBAPP_CONFIG: JSON.stringify({
          apiKey: "webapp-api-key",
          authDomain: "webapp.firebaseapp.com",
          projectId: "webapp-project",
          appId: "1:333:web:webapp",
        }),
      },
    });

    assert.equal(result.NEXT_PUBLIC_FIREBASE_API_KEY, "dotenv-api-key");
    assert.equal(result.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN, "dotenv.firebaseapp.com");
    assert.equal(result.NEXT_PUBLIC_FIREBASE_PROJECT_ID, "dotenv-project");
    assert.equal(result.NEXT_PUBLIC_FIREBASE_APP_ID, "1:111:web:dotenv");
  } finally {
    tmpEnv.cleanup();
  }
});

test("loadPublicRootEnv supports partial override with FIREBASE_WEBAPP_CONFIG fallback", () => {
  const { loadPublicRootEnv } = loadNextConfigModule();
  const missingEnvPath = path.join(os.tmpdir(), "nonexistent-canopied-env-partial");
  const result = loadPublicRootEnv({
    rootEnvPath: missingEnvPath,
    env: {
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: "override-project-id",
      FIREBASE_WEBAPP_CONFIG: JSON.stringify({
        apiKey: "webapp-api-key",
        authDomain: "webapp.firebaseapp.com",
        projectId: "webapp-project",
        appId: "1:333:web:webapp",
      }),
    },
  });

  assert.equal(result.NEXT_PUBLIC_FIREBASE_API_KEY, "webapp-api-key");
  assert.equal(result.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN, "webapp.firebaseapp.com");
  assert.equal(result.NEXT_PUBLIC_FIREBASE_PROJECT_ID, "override-project-id");
  assert.equal(result.NEXT_PUBLIC_FIREBASE_APP_ID, "1:333:web:webapp");
});

test("loadPublicRootEnv ignores malformed, array, or null FIREBASE_WEBAPP_CONFIG", () => {
  const { loadPublicRootEnv } = loadNextConfigModule();
  const missingEnvPath = path.join(os.tmpdir(), "nonexistent-canopied-env-invalid");

  for (const raw of ["{bad-json", "null", "[\"a\"]", "   "]) {
    const result = loadPublicRootEnv({
      rootEnvPath: missingEnvPath,
      env: { FIREBASE_WEBAPP_CONFIG: raw },
    });
    assert.equal(result.NEXT_PUBLIC_FIREBASE_API_KEY, undefined);
    assert.equal(result.NEXT_PUBLIC_FIREBASE_PROJECT_ID, undefined);
  }
});

test("sw.js uses v3 cache, precaches fonts and icons on non-local install, and purges v2 on activate", async () => {
  const sw = createSwSandbox({ hostname: "app.example.com", origin: "https://app.example.com" });
  assert.equal(sw.cacheName, "forest-check-shell-v3");

  sw.seedCache("forest-check-shell-v2", { "/_next/static/old.js": { body: "stale" } });
  await sw.dispatchLifecycle("install");
  assert.equal(sw.skipWaitingCalled, true);
  assert.equal(sw.cacheStores.has("forest-check-shell-v3"), true);
  const v3Store = sw.cacheStores.get("forest-check-shell-v3");
  for (const url of sw.precacheUrls) {
    assert.equal(v3Store.has(url), true, `Missing precached URL ${url}`);
  }
  assert.equal(v3Store.has("/fonts/geist-latin-wght-normal.woff2"), true);
  assert.equal(v3Store.has("/fonts/noto-sans-sinhala-sinhala-400-normal.woff2"), true);
  assert.equal(v3Store.has("/fonts/noto-sans-tamil-tamil-400-normal.woff2"), true);
  assert.equal(v3Store.has("/icons/icon-192-maskable.png"), true);
  assert.equal(v3Store.has("/icons/icon-512-maskable.png"), true);

  await sw.dispatchLifecycle("activate");
  assert.equal(sw.clientsClaimCalled, true);
  assert.equal(sw.cacheStores.has("forest-check-shell-v2"), false);
  assert.equal(sw.cacheStores.has("forest-check-shell-v3"), true);
});

test("sw.js serves network-first online and falls back to cache offline on non-local origin", async () => {
  const sw = createSwSandbox({ hostname: "app.example.com", origin: "https://app.example.com" });
  await sw.dispatchLifecycle("install");

  for (const assetPath of [
    "/_next/static/chunks/app.js",
    "/icons/icon-192.png",
    "/fonts/geist-latin-wght-normal.woff2",
    "/img/basemap.jpg",
    "/manifest.webmanifest",
    "/apple-touch-icon.png",
  ]) {
    sw.setFetchResponder(async (req) => ({
      ok: true,
      status: 200,
      type: "basic",
      body: `fresh:${req.url}`,
      clone() {
        return { ...this };
      },
    }));
    const onlineRes = await sw.dispatchFetch({
      method: "GET",
      mode: "no-cors",
      url: `https://app.example.com${assetPath}`,
    });
    assert.equal(onlineRes.body, `fresh:https://app.example.com${assetPath}`);
  }

  const navOnline = await sw.dispatchFetch({
    method: "GET",
    mode: "navigate",
    url: "https://app.example.com/check",
  });
  assert.equal(navOnline.body, "fresh:https://app.example.com/check");

  sw.setFetchResponder(async () => {
    throw new Error("offline");
  });

  const cachedChunk = await sw.dispatchFetch({
    method: "GET",
    mode: "no-cors",
    url: "https://app.example.com/_next/static/chunks/app.js",
  });
  assert.equal(cachedChunk.body, "fresh:https://app.example.com/_next/static/chunks/app.js");

  const uncachedNavOffline = await sw.dispatchFetch({
    method: "GET",
    mode: "navigate",
    url: "https://app.example.com/uncached-route",
  });
  assert.equal(uncachedNavOffline.body, "fresh:https://app.example.com/check");
});

test("sw.js bypasses /api/* and webpack HMR endpoints on non-local origin", async () => {
  const sw = createSwSandbox({ hostname: "app.example.com", origin: "https://app.example.com" });
  for (const bypassPath of [
    "/api/v1/health",
    "/_next/webpack-hmr",
    "/_next/static/webpack/abc123.hot-update.js",
    "/__nextjs_original-stack-frames",
  ]) {
    const res = await sw.dispatchFetch({
      method: "GET",
      mode: "cors",
      url: `https://app.example.com${bypassPath}`,
    });
    assert.equal(res, null, `Expected bypass for ${bypassPath}`);
  }
});

test("sw.js skips precache, purges v1, and bypasses fetches on localhost and 127.0.0.1", async () => {
  for (const localHost of ["localhost", "127.0.0.1"]) {
    const origin = `http://${localHost}:3000`;
    const sw = createSwSandbox({ hostname: localHost, origin });
    sw.seedCache("forest-check-shell-v2", { "/_next/static/chunks/webpack.js": { body: "stale" } });
    sw.seedCache("forest-check-shell-v3", { "/check": { body: "old-local" } });

    await sw.dispatchLifecycle("install");
    assert.equal(sw.skipWaitingCalled, true);
    assert.equal(sw.cacheStores.get("forest-check-shell-v3").size, 1);

    await sw.dispatchLifecycle("activate");
    assert.equal(sw.clientsClaimCalled, true);
    assert.equal(sw.cacheStores.has("forest-check-shell-v2"), false);
    assert.equal(sw.cacheStores.has("forest-check-shell-v3"), false);

    for (const bypassPath of [
      "/_next/static/chunks/webpack.js",
      "/manifest.webmanifest",
      "/check",
    ]) {
      const res = await sw.dispatchFetch({
        method: "GET",
        mode: bypassPath === "/check" ? "navigate" : "no-cors",
        url: `${origin}${bypassPath}`,
      });
      assert.equal(res, null, `Expected local bypass for ${origin}${bypassPath}`);
    }
  }
});
