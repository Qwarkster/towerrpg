# TowerRPG PWA shell (Phase 2 slice 3)

Owner: frontend. Scope: web app manifest + icons, a secure-context-gated service
worker for the Vite production build, the LAN-HTTP degraded notice, install /
Add-to-Home-Screen affordances, and their tests.

Secure-context evidence: `agents/researcher/artifacts/towerrpg-phase1-hosting-loader-evidence-2026-12-28.md`
§1.2. `window.isSecureContext` is true on `https://` origins (the canonical
Tailscale HTTPS origin, `tailscale serve`) and on localhost/loopback; plain LAN
HTTP (`http://<lan-ip>:<port>`) is **not** a secure context, so service workers,
CacheStorage and Chromium install promotion are unavailable there.

## What is shipped

- `public/manifest.webmanifest` — `name`/`short_name` TowerRPG, `display:
  standalone`, `orientation: portrait`, `theme_color`/`background_color`
  `#0d1018`, `start_url`/`scope` `./` (relative so subpath hosting works), and
  four icons: 192×192 + 512×512 `any` and 192×192 + 512×512 `maskable`.
- `public/icons/*.png` — 192/512 any, 192/512 maskable and a 180×180
  `apple-touch-icon`. The mark is the Package A 24×24 "tower" icon path and the
  Package A art-direction palette (`scripts/pwa/icon-source.svg`;
  `agents/frontend/artifacts/towerrpg-visuals/scripts/art.py:32`), rasterised
  with `python3 scripts/pwa/render_icons.py` and quantised to keep each PNG
  small (≈7–27 KB). The PNGs are committed, so the normal build needs no
  Pillow/browser.
- `index.html` — links the manifest, 192 icon and apple-touch-icon; declares
  `theme-color #0d1018`, `color-scheme dark`, `viewport-fit=cover`,
  `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style`,
  `apple-mobile-web-app-title` and `application-name`.
- `public/sw.js` — classic service-worker template. `scripts/pwa/inject-sw.mjs`
  (run by `npm run build` after `vite build`) validates the manifest/icons and
  index references, then injects the precache list (every built shell/static
  file except `sw.js`, `*.map` and the `spike/` harness) and a content-hash
  `BUILD_VERSION` into `dist/sw.js`.
  - **install** — precaches the list into `towerrpg-shell-<version>`.
  - **activate** — deletes older `towerrpg-*` caches and calls `clients.claim()`.
  - **fetch** — navigations are network-first with fallback to the cached
    `index.html` (and a small offline HTML page as a last resort); same-origin
    static GETs are cache-first from the shell cache, then the runtime cache,
    then network (successful responses fill `towerrpg-runtime-<version>`);
    offline uncached requests return 503; non-GET/cross-origin pass through.
  - **message** — `SKIP_WAITING` activates a waiting worker; `GET_VERSION`
    replies `{ type: "VERSION", version, cache }`.
- `src/pwa/**` — the browser-side shell:
  - `env.ts` detects `isSecureContext`, `navigator.serviceWorker`, standalone
    display mode and iOS.
  - `register.ts` registers `./sw.js` (`scope: "./"`, `updateViaCache: "none"`)
    only when `isSecureContext === true` and `navigator.serviceWorker` exists.
    On LAN HTTP it returns `status: "insecure"` without touching
    `navigator.serviceWorker` (no SecurityError, no unhandled rejection).
    Registration is skipped in dev (`?sw=1` forces it, `?sw=0` disables it) and
    in fixture mode; production builds (`npm run build` / `vite preview`) enable
    it.
  - `update.ts` — safe update flow: a newly installed worker waits; the shell
    shows "A new version of TowerRPG is ready." with **Reload** (posts
    `SKIP_WAITING` then reloads on `controllerchange`) and **Later**. First
    installs (no existing controller) activate without a prompt.
  - `install.ts` / `ui.ts` — `beforeinstallprompt` is captured (default
    mini-infobar suppressed) and shown as an accessible **Install** banner;
    iOS Safari (not standalone) gets an Add-to-Home-Screen note instead; when
    `!isSecureContext` a dismissible `role="note"` banner explains that offline
    play and install promotion need the Tailscale HTTPS origin. The layer is
    `#pwa-root`, mounted outside `#hud-root`, with text-only DOM (no innerHTML),
    44 px controls, a visible focus ring, WCAG AA contrast and
    `env(safe-area-inset-*)` padding. The HUD bridge contract
    (`src/contracts/hud-bridge.ts`) is unchanged.
- `src/main.ts` — one isolated call `initPwaShell();` before `void main();`.
- `npm run build` now runs `tsc --noEmit && vite build && node
  scripts/pwa/inject-sw.mjs`.

Tests: `test/pwa.test.mjs` covers manifest/icon structure, index.html tags,
precache coverage + content-hash rotation, asset validation failures, service
worker install/activate/fetch/offline/cleanup behaviour (executed in `node:vm`
against a mocked CacheStorage), registration gating, update flow, install/iOS
banner behaviour in jsdom, and the no-innerHTML/no-external-URL lint.

## Verify on the canonical Tailscale HTTPS origin vs LAN HTTP

Preconditions: a production build (`npm run build`) served over the origin. On
localhost the same checks apply because loopback is a secure context.

### Localhost / HTTPS secure context (Tailscale or `npm run preview`)

1. `npm run build && npm run preview` (serves `dist/` on `http://127.0.0.1:4173/`).
   For the canonical origin the human first completes Tailscale enrollment and
   `tailscale serve --bg http://127.0.0.1:4173` (human-only steps; see the
   researcher brief §1.4), then opens `https://<host>.<tailnet>.ts.net/`.
2. In DevTools Console check:
   - `window.isSecureContext === true`
   - `window.__towerrpgPwa.registration === "registered"`
   - after a reload `navigator.serviceWorker.controller !== null`
   - `await caches.keys()` lists `towerrpg-shell-<12-hex>` (and possibly
     `towerrpg-runtime-<12-hex>`).
3. DevTools → Application: Manifest shows TowerRPG, standalone, the four icons
   and no errors; Service Workers shows the worker activated and running;
   Cache Storage shows the precached shell/static files (JS/CSS/HTML, manifest,
   icons, hero LOD GLBs; no `.map` files, no `spike/`).
4. Offline check: set DevTools Network to Offline and reload — the app shell
   (`index.html` + cached JS/CSS/icons) loads from the SW cache with no
   network requests. (Without WebGL2 the app shows its WebGL2 fallback panel;
   that is unrelated to the shell cache.)
5. Update flow: rebuild after a source change (`npm run build`), reload the page
   twice so the new worker installs and waits → the "A new version of TowerRPG
   is ready." banner appears; **Reload** posts `SKIP_WAITING`, reloads once on
   `controllerchange`, and the old `towerrpg-shell-*` cache is deleted. In
   DevTools Application, the old worker goes redundant and only the new cache
   remains. **Later** hides the prompt until the next visit.
6. Install affordance: on Chrome/Edge HTTPS a `beforeinstallprompt` event shows
   the **Install** banner; accepting installs the standalone app (Chrome only
   promotes installs on HTTPS + manifest + engagement). On iOS Safari (not
   standalone) the Add-to-Home-Screen note appears instead. In standalone mode
   no install banner shows.

### Plain LAN HTTP (degraded)

1. Serve the same `dist/` on the host's LAN address (`npm run preview -- --host
   0.0.0.0` or any static server on the chosen port) and open
   `http://<lan-ip>:<port>/` (a LAN IP is not a secure context even on the host
   itself).
2. Expect: `window.isSecureContext === false`; the amber banner
   "LAN HTTP: offline play and install promotion are unavailable. Use the
   Tailscale HTTPS address to install TowerRPG." is visible, dismissible and
   keyboard reachable; `window.__towerrpgPwa.registration === "insecure"`;
   `navigator.serviceWorker.controller === null`; no console errors and no
   `SecurityError` from service-worker registration; the app still plays as a
   plain web page.
3. iOS Safari still offers Share → Add to Home Screen on HTTP (without offline
   service-worker support); the note is shown there.

## What was verified on this host, and what could not be

Verified locally in headless Chromium 131 against the production `dist/` (script
output recorded under `agents/frontend/artifacts/towerrpg-pwa-slice3-2026-12-28/`):

- Secure context via `http://127.0.0.1:<port>/`: `isSecureContext === true`, SW
  registered and controlling (`navigator.serviceWorker.controller !== null`),
  `towerrpg-shell-<hash>` cache with all 22 precached entries (the current `npm run
  build` injects 22; the earlier 18-entry count was superseded), manifest parsed
  (standalone + 4 icons), no console/page errors; after `context.setOffline(true)`
  a reload still rendered the app shell (`#app`, `#hud-root`, `#pwa-root`, title
  "TowerRPG — Floor 1").
- Update flow: published a new `sw.js` version while the old worker controlled
  the page → waiting worker + "A new version of TowerRPG is ready." banner;
  **Reload** posted `SKIP_WAITING`, reloaded on `controllerchange`, deleted the
  old cache and kept only `towerrpg-shell-<new>`, no page errors.
- Plain LAN HTTP via the host's non-loopback IP (`http://10.0.2.100:<port>/`):
  `isSecureContext === false`, `navigator.serviceWorker` unavailable/untouched,
  `__towerrpgPwa.registration === "insecure"`, amber `role="note"` banner
  visible and dismissible with a 44×44 px control, no console/page errors;
  mobile screenshots at 390 px and 600 px show no horizontal overflow.
- jsdom unit tests cover the iOS Add-to-Home-Screen note, standalone mode,
  synthetic `beforeinstallprompt`, update listener disposal and registration
  gating.

Not verified on this host:

- **Tailscale HTTPS origin** — the home host is not yet joined/enrolled and
  `tailscale serve` is human-only (`agents/researcher/artifacts/towerrpg-phase1-hosting-loader-evidence-2026-12-28.md`
  §1.3–§1.4). The canonical `https://<host>.<tailnet>.ts.net/` origin, its
  certificate and install eligibility there are pending human enrollment;
  localhost stands in as the secure-context origin here.
- **Real `beforeinstallprompt` / actual installation** — Chromium only fires the
  event on HTTPS with engagement and install criteria; unit tests dispatch a
  synthetic event. Installing on a physical Android/iOS device and iOS
  standalone-manifest behaviour on HTTP were not exercised.
- **In-game offline play** — headless Chromium on the host can create WebGL2 with
  the headless SwiftShader flags (`docs/ASSET-PIPELINE.md` "Headless WebGL2 on the
  home host"); slice-7 captures render WebGL2 via SwiftShader at 42 calls / 138,502
  triangles with context-loss 4/4. That is a software-rasterizer proxy, not phone-GPU
  evidence. The service-worker shell cache, manifest and banners are independent of
  WebGL and were verified separately; physical-device offline gameplay remains part
  of the Phase 2 device evidence.
- **True LAN-IP access from another device and light theme** — the sandbox
  cannot join the home LAN, and the app/theme is dark-only (`color-scheme:
  dark`, `#0d1018`); the banner palette is dark with WCAG AA contrast, so a
  separate light-mode banner was not applicable.
