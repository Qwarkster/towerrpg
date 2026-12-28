import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { JSDOM } from "jsdom";

import {
  SW_PRECACHE_MARKER,
  SW_TEMPLATE_PATH,
  SW_VERSION_MARKER,
  collectPrecacheUrls,
  computeBuildVersion,
  injectServiceWorker,
  readPngSize,
  rewriteServiceWorker,
  validatePwaAssets,
} from "../scripts/pwa/inject-sw.mjs";
import { detectPwaEnvironment } from "../src/pwa/env.ts";
import { createInstallController } from "../src/pwa/install.ts";
import { initPwaShell } from "../src/pwa/index.ts";
import { registerPwa } from "../src/pwa/register.ts";
import { createUpdateFlow } from "../src/pwa/update.ts";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const publicDir = join(rootDir, "public");
const manifestPath = join(publicDir, "manifest.webmanifest");
const swTemplate = readFileSync(SW_TEMPLATE_PATH, "utf8");

function tempDist() {
  return mkdtempSync(join(tmpdir(), "towerrpg-pwa-"));
}

function writeFixtureDist(dir) {
  mkdirSync(join(dir, "assets"), { recursive: true });
  mkdirSync(join(dir, "icons"), { recursive: true });
  copyFileSync(manifestPath, join(dir, "manifest.webmanifest"));
  for (const file of readdirSync(join(publicDir, "icons"))) {
    copyFileSync(join(publicDir, "icons", file), join(dir, "icons", file));
  }
  writeFileSync(
    join(dir, "index.html"),
    [
      "<!doctype html><html><head>",
      '<meta name="theme-color" content="#0d1018" />',
      '<meta name="apple-mobile-web-app-capable" content="yes" />',
      '<link rel="manifest" href="./manifest.webmanifest" />',
      '<link rel="apple-touch-icon" sizes="180x180" href="./icons/apple-touch-icon.png" />',
      '<script type="module" src="./assets/main-abc123.js"></script>',
      '<link rel="stylesheet" href="./assets/main-abc123.css" />',
      "</head><body><div id=\"app\"></div></body></html>",
    ].join("\n"),
  );
  writeFileSync(join(dir, "assets/main-abc123.js"), "console.log('main');");
  writeFileSync(join(dir, "assets/main-abc123.css"), "body{background:#0d1018}");
  writeFileSync(join(dir, "assets/main-abc123.js.map"), "{}");
  writeFileSync(join(dir, "assets/hero.lod0.meshopt.glb"), "glb");
  writeFileSync(join(dir, "sw.js"), swTemplate);
  mkdirSync(join(dir, "spike/three-test"), { recursive: true });
  writeFileSync(join(dir, "spike/three-test/index.html"), "<!doctype html>");
}

test("web app manifest and index.html expose install metadata with real PNG icons", () => {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.name, "TowerRPG");
  assert.equal(manifest.short_name, "TowerRPG");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.theme_color, "#0d1018");
  assert.equal(manifest.background_color, "#0d1018");
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  assert.ok(manifest.icons.length >= 4);
  const covered = new Set();
  for (const icon of manifest.icons) {
    assert.equal(icon.type, "image/png");
    assert.equal(/^([a-z]+:)?\//i.test(icon.src), false, "icon src must stay relative for subpath hosting");
    const file = join(publicDir, icon.src);
    assert.ok(existsSync(file), `missing icon ${icon.src}`);
    const png = readFileSync(file);
    const { width, height } = readPngSize(png);
    const [declaredW, declaredH] = icon.sizes.split("x").map(Number);
    assert.deepEqual({ width, height }, { width: declaredW, height: declaredH }, `${icon.src} dimensions`);
    assert.ok(png.length <= 40_000, `${icon.src} should stay small (${png.length} B)`);
    for (const purpose of String(icon.purpose).split(/\s+/)) covered.add(`${icon.sizes}:${purpose}`);
  }
  for (const required of ["192x192:any", "512x512:any", "192x192:maskable", "512x512:maskable"]) {
    assert.ok(covered.has(required), `manifest icons must cover ${required}`);
  }

  const appleTouch = readFileSync(join(publicDir, "icons/apple-touch-icon.png"));
  assert.deepEqual(readPngSize(appleTouch), { width: 180, height: 180 });

  const html = readFileSync(join(rootDir, "index.html"), "utf8");
  assert.match(html, /<link rel="manifest" href="\.\/manifest\.webmanifest" \/>/);
  assert.match(html, /<meta name="theme-color" content="#0d1018" \/>/);
  assert.match(html, /<meta name="color-scheme" content="dark" \/>/);
  assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes" \/>/);
  assert.match(html, /<meta name="apple-mobile-web-app-title" content="TowerRPG" \/>/);
  assert.match(html, /<link rel="apple-touch-icon" sizes="180x180" href="\.\/icons\/apple-touch-icon\.png" \/>/);
  assert.match(html, /<link rel="icon" type="image\/png" sizes="192x192" href="\.\/icons\/icon-192\.png" \/>/);
  assert.match(html, /viewport-fit=cover/);
});

test("SW build injection precaches built shell/static assets and versions by content", () => {
  const dir = tempDist();
  try {
    writeFixtureDist(dir);
    const urls = collectPrecacheUrls(dir);
    assert.deepEqual(urls, [
      "./assets/hero.lod0.meshopt.glb",
      "./assets/main-abc123.css",
      "./assets/main-abc123.js",
      "./icons/apple-touch-icon.png",
      "./icons/icon-192.png",
      "./icons/icon-512.png",
      "./icons/icon-maskable-192.png",
      "./icons/icon-maskable-512.png",
      "./index.html",
      "./manifest.webmanifest",
    ]);
    assert.equal(urls.some((u) => u.endsWith(".map")), false, "source maps stay out of the precache");
    assert.equal(urls.includes("./sw.js"), false, "the worker never precaches itself");
    assert.equal(urls.some((u) => u.startsWith("./spike/")), false, "spike harness stays out of the app shell");

    assert.deepEqual(validatePwaAssets(dir), [], "fixture dist validates");

    const result = rewriteServiceWorker({ distDir: dir });
    assert.equal(result.urls.length, urls.length);
    assert.match(result.version, /^[0-9a-f]{12}$/);
    assert.equal(result.cacheName, `towerrpg-shell-${result.version}`);
    const written = readFileSync(join(dir, "sw.js"), "utf8");
    assert.equal(written.includes(SW_PRECACHE_MARKER), false);
    assert.equal(written.includes(SW_VERSION_MARKER), false);
    assert.ok(written.includes(`const BUILD_VERSION = "${result.version}";`));
    for (const url of urls) assert.ok(written.includes(JSON.stringify(url)), `${url} injected`);

    // Deterministic for identical content, and changes when any precached byte changes.
    assert.equal(computeBuildVersion(dir, urls), result.version);
    writeFileSync(join(dir, "assets/hero.lod0.meshopt.glb"), "glb-v2");
    const next = rewriteServiceWorker({ distDir: dir });
    assert.notEqual(next.version, result.version, "content change rotates the cache version");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("PWA asset validation rejects missing icons, mismatched sizes and uncovered index references", () => {
  const dir = tempDist();
  try {
    writeFixtureDist(dir);
    assert.deepEqual(validatePwaAssets(dir), []);

    writeFileSync(join(dir, "index.html"), readFileSync(join(dir, "index.html"), "utf8").replace("./assets/main-abc123.js", "./assets/missing-xyz.js"));
    const missingRef = validatePwaAssets(dir);
    assert.ok(missingRef.some((e) => e.includes("references missing file ./assets/missing-xyz.js")));

    writeFixtureDist(dir);
    rmSync(join(dir, "icons/icon-maskable-512.png"));
    const missingIcon = validatePwaAssets(dir);
    assert.ok(missingIcon.some((e) => e.includes("missing icon file icons/icon-maskable-512.png")));

    writeFixtureDist(dir);
    const manifest = JSON.parse(readFileSync(join(dir, "manifest.webmanifest"), "utf8"));
    manifest.icons[1].sizes = "256x256";
    writeFileSync(join(dir, "manifest.webmanifest"), JSON.stringify(manifest));
    const mismatch = validatePwaAssets(dir);
    assert.ok(mismatch.some((e) => e.includes("is 512x512 but declares 256x256")));

    const template = readFileSync(SW_TEMPLATE_PATH, "utf8");
    assert.throws(() => injectServiceWorker(template, ["./index.html"], "NOT-HEX"), /invalid SW build version/);
    assert.throws(() => injectServiceWorker("const x = 1;", ["./index.html"], "abcd1234"), /__SW_VERSION__/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

class FakeCache {
  constructor(storage, name) {
    this.storage = storage;
    this.name = name;
    this.entries = new Map();
  }
  normalize(req) {
    const raw = typeof req === "string" ? req : req.url;
    return new URL(raw, this.storage.base).href;
  }
  async put(req, response) {
    this.entries.set(this.normalize(req), response);
  }
  async match(req, options = {}) {
    const target = new URL(this.normalize(req));
    for (const [key, response] of this.entries) {
      const stored = new URL(key);
      if (options.ignoreSearch) {
        if (stored.origin === target.origin && stored.pathname === target.pathname) return response;
      } else if (stored.href === target.href) {
        return response;
      }
    }
    return undefined;
  }
}

class FakeCacheStorage {
  constructor(base) {
    this.base = base;
    this.map = new Map();
  }
  async open(name) {
    if (!this.map.has(name)) this.map.set(name, new FakeCache(this, name));
    return this.map.get(name);
  }
  async keys() {
    return [...this.map.keys()];
  }
  async delete(name) {
    return this.map.delete(name);
  }
}

function createWorkerHarness({ version = "abc12345def0", urls = ["./index.html", "./assets/app-abc.js", "./manifest.webmanifest"] } = {}) {
  const base = "https://tower.test/app/";
  const code = injectServiceWorker(swTemplate, urls, version);
  const listeners = new Map();
  const caches = new FakeCacheStorage(base);
  let online = true;
  const fetchCalls = [];
  const fetchImpl = async (input) => {
    const url = typeof input === "string" ? new URL(input, base).href : input.url;
    fetchCalls.push(url);
    if (!online) throw new Error("offline");
    const path = new URL(url).pathname;
    if (path === "/app/" || path.endsWith("/index.html")) {
      return new Response("<html><body>tower shell</body></html>", { status: 200, headers: { "content-type": "text/html" } });
    }
    return new Response(`body:${path}`, { status: 200, headers: { "content-type": "application/octet-stream" } });
  };
  const stats = { skipWaiting: 0, claim: 0 };
  const self = {
    location: new URL(`${base}sw.js`),
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    skipWaiting() {
      stats.skipWaiting += 1;
    },
    clients: {
      async claim() {
        stats.claim += 1;
      },
    },
  };
  vm.runInNewContext(code, { self, caches, fetch: fetchImpl, Request, Response, URL, Promise, console });
  const dispatch = async (type, event = {}) => {
    let wait = null;
    let response = null;
    const evt = {
      ...event,
      waitUntil(promise) {
        wait = promise;
      },
      respondWith(promise) {
        response = promise;
      },
    };
    for (const listener of listeners.get(type) ?? []) listener(evt);
    if (wait) await wait;
    if (response) response = await response;
    return { ...evt, wait, response };
  };
  return {
    base,
    cacheName: `towerrpg-shell-${version}`,
    runtimeName: `towerrpg-runtime-${version}`,
    caches,
    fetchCalls,
    stats,
    dispatch,
    setOnline(value) {
      online = value;
    },
  };
}

test("service worker installs the versioned shell cache, activates, and cleans old caches", async () => {
  const h = createWorkerHarness();
  await h.dispatch("install");
  const shell = await h.caches.open(h.cacheName);
  for (const expected of [`${h.base}index.html`, `${h.base}assets/app-abc.js`, `${h.base}manifest.webmanifest`]) {
    const hit = await shell.match(expected);
    assert.ok(hit, `precached ${expected}`);
    assert.equal(hit.status, 200);
  }
  assert.equal(h.fetchCalls.length, 3, "every precache entry is fetched once");

  await h.caches.open("towerrpg-shell-old");
  await h.caches.open("towerrpg-runtime-old");
  await h.caches.open("unrelated-app-cache");
  await h.dispatch("activate");
  assert.deepEqual((await h.caches.keys()).sort(), ["unrelated-app-cache", h.cacheName].sort());
  assert.equal(h.stats.claim, 1, "clients are claimed on activate");

  const ports = [];
  await h.dispatch("message", { data: { type: "GET_VERSION" }, ports: [{ postMessage: (msg) => ports.push(msg) }] });
  assert.equal(ports[0].type, "VERSION");
  assert.equal(ports[0].version, "abc12345def0");
  assert.equal(ports[0].cache, h.cacheName);
  await h.dispatch("message", { data: { type: "SKIP_WAITING" } });
  assert.equal(h.stats.skipWaiting, 1);
});

test("service worker serves the app shell offline and falls back safely", async () => {
  const h = createWorkerHarness();
  await h.dispatch("install");
  await h.dispatch("activate");

  h.setOnline(false);
  const cachedNav = await h.dispatch("fetch", {
    request: { method: "GET", mode: "navigate", url: `${h.base}deep/route` },
  });
  assert.equal(cachedNav.response.status, 200);
  assert.match(await cachedNav.response.text(), /tower shell/);

  const cachedAsset = await h.dispatch("fetch", {
    request: { method: "GET", mode: "no-cors", url: `${h.base}assets/app-abc.js?v=2` },
  });
  assert.equal(cachedAsset.response.status, 200);
  assert.match(await cachedAsset.response.text(), /body:\/app\/assets\/app-abc\.js/);

  const miss = await h.dispatch("fetch", {
    request: { method: "GET", mode: "no-cors", url: `${h.base}assets/uncached.js` },
  });
  assert.equal(miss.response.status, 503);

  const online = createWorkerHarness();
  online.setOnline(true);
  const nav = await online.dispatch("fetch", {
    request: { method: "GET", mode: "navigate", url: `${online.base}deep/route` },
  });
  assert.equal(nav.response.status, 200, "navigations are network-first");

  const empty = createWorkerHarness();
  empty.setOnline(false);
  const offlinePage = await empty.dispatch("fetch", {
    request: { method: "GET", mode: "navigate", url: `${empty.base}deep/route` },
  });
  assert.equal(offlinePage.response.status, 200);
  assert.match(await offlinePage.response.text(), /TowerRPG is offline/);

  // Non-GET and cross-origin requests pass through untouched.
  const post = await online.dispatch("fetch", { request: { method: "POST", mode: "cors", url: `${online.base}api/save` } });
  assert.equal(post.response, null);
  const cross = await online.dispatch("fetch", { request: { method: "GET", mode: "cors", url: "https://cdn.example/x.js" } });
  assert.equal(cross.response, null);
});

test("service worker runtime-caches uncached same-origin assets and serves them offline", async () => {
  const h = createWorkerHarness();
  h.setOnline(true);
  const first = await h.dispatch("fetch", {
    request: { method: "GET", mode: "no-cors", url: `${h.base}assets/extra-1.js` },
  });
  assert.equal(first.response.status, 200);
  const runtime = await h.caches.open(h.runtimeName);
  assert.ok(await runtime.match(`${h.base}assets/extra-1.js`), "online miss is stored in the runtime cache");

  const callsBefore = h.fetchCalls.length;
  h.setOnline(false);
  const second = await h.dispatch("fetch", {
    request: { method: "GET", mode: "no-cors", url: `${h.base}assets/extra-1.js` },
  });
  assert.equal(second.response.status, 200);
  assert.equal(h.fetchCalls.length, callsBefore, "runtime cache hit does not hit the network");
});

test("service worker registration is gated on secure context and navigator.serviceWorker", async () => {
  let registerCalls = 0;
  const insecureWin = {
    isSecureContext: false,
    navigator: {
      userAgent: "Mozilla/5.0 Chrome/131",
      serviceWorker: {
        register() {
          registerCalls += 1;
          throw new Error("SecurityError: should not register over LAN HTTP");
        },
      },
    },
    matchMedia: () => ({ matches: false }),
  };
  const insecure = await registerPwa({ win: insecureWin });
  assert.equal(insecure.status, "insecure");
  assert.equal(insecure.registration, null);
  assert.equal(registerCalls, 0, "insecure origin must not call navigator.serviceWorker.register");
  assert.equal(insecure.environment.secureContext, false);
  assert.equal(insecure.environment.canRegisterServiceWorker, false);

  const unsupported = await registerPwa({
    win: { isSecureContext: true, navigator: { userAgent: "Mozilla/5.0" }, matchMedia: () => ({ matches: false }) },
  });
  assert.equal(unsupported.status, "unsupported");

  const calls = [];
  const fakeRegistration = { waiting: null, installing: null, active: {}, addEventListener() {}, removeEventListener() {} };
  const container = {
    controller: null,
    async register(url, options) {
      calls.push({ url, options });
      return fakeRegistration;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const secureWin = {
    isSecureContext: true,
    navigator: { userAgent: "Mozilla/5.0 Chrome/131", serviceWorker: container },
    matchMedia: () => ({ matches: false }),
  };
  assert.equal(detectPwaEnvironment(secureWin).canRegisterServiceWorker, true);
  const skipped = await registerPwa({ win: secureWin, enabled: false });
  assert.equal(skipped.status, "skipped");
  assert.equal(calls.length, 0);

  const registered = await registerPwa({ win: secureWin });
  assert.equal(registered.status, "registered");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { url: "./sw.js", options: { scope: "./", updateViaCache: "none" } });

  const errors = [];
  const failing = await registerPwa({
    win: {
      isSecureContext: true,
      navigator: {
        userAgent: "Mozilla/5.0",
        serviceWorker: {
          register: async () => {
            throw new Error("registration blocked");
          },
        },
      },
      matchMedia: () => ({ matches: false }),
    },
    onError: (error) => errors.push(error),
  });
  assert.equal(failing.status, "error");
  assert.equal(errors.length, 1);
  assert.match(String(errors[0].message), /registration blocked/);
});

function createFlowFakes({ withController = true, withWaiting = false } = {}) {
  const makeEmitter = () => {
    const map = new Map();
    return {
      addEventListener(type, fn) {
        if (!map.has(type)) map.set(type, new Set());
        map.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        map.get(type)?.delete(fn);
      },
      dispatch(type, event = {}) {
        for (const fn of [...(map.get(type) ?? [])]) fn(event);
      },
    };
  };
  const regEmitter = makeEmitter();
  const containerEmitter = makeEmitter();
  const posted = [];
  const waitingWorker = {
    state: "installed",
    emitter: makeEmitter(),
    addEventListener: null,
    postMessage(message) {
      posted.push(message);
    },
  };
  waitingWorker.addEventListener = waitingWorker.emitter.addEventListener.bind(waitingWorker.emitter);
  const registration = {
    waiting: withWaiting ? waitingWorker : null,
    installing: null,
    active: {},
    addEventListener: regEmitter.addEventListener.bind(regEmitter),
    removeEventListener: regEmitter.removeEventListener.bind(regEmitter),
  };
  const container = {
    controller: withController ? { state: "activated" } : null,
    addEventListener: containerEmitter.addEventListener.bind(containerEmitter),
    removeEventListener: containerEmitter.removeEventListener.bind(containerEmitter),
  };
  return {
    registration,
    container,
    waitingWorker,
    posted,
    dispatchRegistration: regEmitter.dispatch.bind(regEmitter),
    dispatchContainer: containerEmitter.dispatch.bind(containerEmitter),
  };
}

test("waiting worker prompts once, applies SKIP_WAITING and reloads on controllerchange", () => {
  const fakes = createFlowFakes({ withWaiting: true, withController: true });
  const seen = [];
  let reloads = 0;
  const flow = createUpdateFlow(fakes.registration, {
    win: { navigator: { serviceWorker: fakes.container }, location: { reload: () => { reloads += 1; } } },
    onUpdateAvailable: (worker) => seen.push(worker),
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0], fakes.waitingWorker);
  assert.equal(flow.waiting, fakes.waitingWorker);

  flow.applyUpdate();
  assert.deepEqual(fakes.posted, [{ type: "SKIP_WAITING" }]);
  assert.equal(reloads, 0, "no reload until the controller actually changes");
  fakes.dispatchContainer("controllerchange");
  assert.equal(reloads, 1);
  flow.applyUpdate();
  assert.equal(fakes.posted.length, 1, "a second click cannot re-post SKIP_WAITING");
  flow.dispose();
  fakes.dispatchContainer("controllerchange");
  assert.equal(reloads, 1, "listeners are removed on dispose");
});

test("update flow only prompts for background updates when a controller exists", () => {
  const withController = createFlowFakes({ withController: true });
  const seen = [];
  const flow = createUpdateFlow(withController.registration, {
    win: { navigator: { serviceWorker: withController.container }, location: { reload() {} } },
    onUpdateAvailable: (worker) => seen.push(worker),
  });
  const worker = {
    state: "installing",
    emitter: {
      listeners: new Map(),
      addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(fn);
      },
      fire(type) {
        for (const fn of this.listeners.get(type) ?? []) fn({});
      },
    },
    postMessage() {},
  };
  worker.addEventListener = worker.emitter.addEventListener.bind(worker.emitter);
  withController.registration.installing = worker;
  withController.dispatchRegistration("updatefound");
  worker.state = "installed";
  worker.emitter.fire("statechange");
  assert.equal(seen.length, 1, "installed background worker with an existing controller prompts");
  flow.dispose();

  // First install (no controller yet): the worker activates on its own, no prompt.
  const firstInstall = createFlowFakes({ withController: false });
  const firstSeen = [];
  const first = createUpdateFlow(firstInstall.registration, {
    win: { navigator: { serviceWorker: firstInstall.container }, location: { reload() {} } },
    onUpdateAvailable: (w) => firstSeen.push(w),
  });
  const firstWorker = {
    state: "installing",
    emitter: {
      listeners: new Map(),
      addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(fn);
      },
      fire(type) {
        for (const fn of this.listeners.get(type) ?? []) fn({});
      },
    },
    postMessage() {},
  };
  firstWorker.addEventListener = firstWorker.emitter.addEventListener.bind(firstWorker.emitter);
  firstInstall.registration.installing = firstWorker;
  firstInstall.dispatchRegistration("updatefound");
  firstWorker.state = "installed";
  firstWorker.emitter.fire("statechange");
  assert.equal(firstSeen.length, 0, "first install does not show a reload prompt");
  first.dispose();
});

function makeDom({ insecure = false, userAgent, standalone = false } = {}) {
  const url = insecure ? "http://192.168.1.50:8787/" : "https://home.tail1234.ts.net/";
  const dom = new JSDOM('<!doctype html><html><body><div id="app"><div id="hud-root"></div></div></body></html>', { url });
  Object.defineProperty(dom.window, "isSecureContext", { value: !insecure, configurable: true });
  if (userAgent) Object.defineProperty(dom.window.navigator, "userAgent", { value: userAgent, configurable: true });
  if (standalone) {
    dom.window.matchMedia = (query) => ({ matches: query.includes("display-mode: standalone"), media: query, addEventListener() {}, removeEventListener() {} });
  }
  return dom;
}

test("PWA shell shows an accessible degraded banner on LAN HTTP without touching service workers", async () => {
  const dom = makeDom({ insecure: true });
  let registerCalls = 0;
  Object.defineProperty(dom.window.navigator, "serviceWorker", {
    value: {
      register() {
        registerCalls += 1;
        throw new Error("SecurityError");
      },
      addEventListener() {},
      removeEventListener() {},
    },
    configurable: true,
  });
  const handle = initPwaShell({ win: dom.window, doc: dom.window.document });
  try {
    assert.equal(handle.environment.secureContext, false);
    assert.equal(handle.root.parentElement.id, "app");
    assert.equal(handle.root.getAttribute("data-insecure"), "true");
    const banner = handle.view.httpBanner;
    assert.equal(banner.hidden, false, "LAN HTTP banner is visible");
    assert.match(banner.textContent, /LAN HTTP/);
    assert.match(banner.textContent, /offline play and install promotion are unavailable/);
    assert.match(banner.textContent, /Tailscale HTTPS/);
    const dismiss = dom.window.document.querySelector('[data-testid="pwa-http-dismiss"]');
    assert.equal(dismiss.getAttribute("aria-label"), "Dismiss LAN HTTP notice");
    dismiss.click();
    assert.equal(banner.hidden, true, "notice is dismissible and non-blocking");
    const result = await handle.ready;
    assert.equal(result.status, "insecure");
    assert.equal(handle.diagnostics.registration, "insecure");
    assert.equal(registerCalls, 0, "LAN HTTP never calls serviceWorker.register");
    assert.equal(handle.view.updateBanner.hidden, true);
  } finally {
    handle.destroy();
    assert.equal(dom.window.document.getElementById("pwa-root"), null);
    dom.window.close();
  }
});

test("PWA shell handles beforeinstallprompt, iOS Add-to-Home-Screen note and standalone", async () => {
  // Chromium install prompt path.
  const dom = makeDom({ insecure: false });
  const handle = initPwaShell({ win: dom.window, doc: dom.window.document, enableServiceWorker: false });
  try {
    assert.equal(handle.view.httpBanner.hidden, true, "secure origin has no HTTP banner");
    assert.equal(handle.view.installBanner.hidden, true, "no install affordance before the event");
    let promptCalls = 0;
    const event = new dom.window.Event("beforeinstallprompt", { cancelable: true });
    event.prompt = () => {
      promptCalls += 1;
      return Promise.resolve();
    };
    event.userChoice = Promise.resolve({ outcome: "accepted" });
    dom.window.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true, "the custom affordance suppresses the browser mini-infobar");
    assert.equal(handle.view.installBanner.hidden, false);
    assert.match(handle.view.installBanner.textContent, /Install TowerRPG/);
    const installButton = dom.window.document.querySelector('[data-testid="pwa-install"]');
    assert.equal(installButton.textContent, "Install");
    installButton.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(promptCalls, 1);
    assert.equal(handle.view.installBanner.hidden, true, "banner hides after the prompt resolves");
  } finally {
    handle.destroy();
    dom.window.close();
  }

  // iOS Safari: Add-to-Home-Screen instructions instead of a prompt.
  const ios = makeDom({ insecure: false, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1" });
  const iosHandle = initPwaShell({ win: ios.window, doc: ios.window.document, enableServiceWorker: false });
  try {
    assert.equal(iosHandle.environment.ios, true);
    assert.equal(iosHandle.view.installBanner.hidden, false);
    assert.match(iosHandle.view.installBanner.textContent, /Add to Home Screen/);
    assert.equal(ios.window.document.querySelector('[data-testid="pwa-install"]').textContent, "Got it");
    ios.window.document.querySelector('[data-testid="pwa-install"]').click();
    assert.equal(iosHandle.view.installBanner.hidden, true);
  } finally {
    iosHandle.destroy();
    ios.window.close();
  }

  // Standalone launch: no install affordance.
  const standalone = makeDom({ insecure: false, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)", standalone: true });
  const standaloneHandle = initPwaShell({ win: standalone.window, doc: standalone.window.document, enableServiceWorker: false });
  try {
    assert.equal(standaloneHandle.environment.standalone, true);
    assert.equal(standaloneHandle.view.installBanner.hidden, true);
    assert.equal(standaloneHandle.root.getAttribute("data-standalone"), "true");
  } finally {
    standaloneHandle.destroy();
    standalone.window.close();
  }
});

test("PWA shell prompts to reload a waiting service worker and reloads once accepted", async () => {
  const dom = makeDom({ insecure: false });
  const fakes = createFlowFakes({ withWaiting: true, withController: true });
  const container = {
    ...fakes.container,
    register: async () => fakes.registration,
  };
  Object.defineProperty(dom.window.navigator, "serviceWorker", { value: container, configurable: true });
  let reloads = 0;
  const handle = initPwaShell({
    win: dom.window,
    doc: dom.window.document,
    enableServiceWorker: true,
    reload: () => {
      reloads += 1;
    },
  });
  try {
    const result = await handle.ready;
    assert.equal(result.status, "registered");
    assert.equal(handle.view.updateBanner.hidden, false, "waiting worker shows the update prompt");
    assert.equal(handle.diagnostics.updateWaiting, true);
    const reloadButton = dom.window.document.querySelector('[data-testid="pwa-update-reload"]');
    assert.equal(reloadButton.textContent, "Reload");
    reloadButton.click();
    assert.deepEqual(fakes.posted, [{ type: "SKIP_WAITING" }]);
    fakes.dispatchContainer("controllerchange");
    assert.equal(reloads, 1);
    assert.equal(handle.diagnostics.reloadRequested, true);

    handle.view.setUpdateAvailable(true);
    dom.window.document.querySelector('[data-testid="pwa-update-later"]').click();
    assert.equal(handle.view.updateBanner.hidden, true);
  } finally {
    handle.destroy();
    dom.window.close();
  }
});

test("install controller detaches cleanly and PWA modules avoid innerHTML/external URLs", () => {
  const listeners = new Map();
  const win = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      listeners.set(type, (listeners.get(type) ?? []).filter((item) => item !== fn));
    },
  };
  const seen = [];
  const controller = createInstallController(win, (available) => seen.push(available));
  assert.equal(controller.available, false);
  controller.dispose();
  assert.equal(listeners.get("beforeinstallprompt").length, 0);
  assert.equal(listeners.get("appinstalled").length, 0);
  assert.equal(seen.length, 0);

  const pwaDir = join(rootDir, "src/pwa");
  for (const file of readdirSync(pwaDir).filter((name) => name.endsWith(".ts"))) {
    const source = readFileSync(join(pwaDir, file), "utf8");
    assert.equal(/\.innerHTML\s*=/.test(source), false, `${file} must not use innerHTML`);
    assert.equal(source.includes("insertAdjacentHTML"), false, `${file} must not use insertAdjacentHTML`);
  }
  const css = readFileSync(join(pwaDir, "pwa.css"), "utf8");
  for (const forbidden of ["url(http", "http://", "https://", "@import"]) {
    assert.equal(css.includes(forbidden), false, `pwa.css must not reference external resources: ${forbidden}`);
  }
  assert.ok(css.includes("env(safe-area-inset-top"), "banner respects notches");
  assert.ok(css.includes("min-height: 44px"), "touch targets meet the 44px minimum");
  assert.ok(css.includes(":focus-visible"), "controls keep a visible focus ring");
});
