#!/usr/bin/env node
/**
 * Dev-server rendering + interaction harness for the TowerRPG HUD (Phase 2.0).
 *
 * Runs the real app entry in Vite dev mode against the deterministic fixtures
 * (?fixture=<id>&plate=scene-dark|scene-bright, D6), asserts structure/copy/accessibility
 * geometry on real headless Chromium, exercises the main interactions, and writes
 * screenshots + report.json for PR evidence.
 *
 * Usage: node scripts/hud-check.mjs [--out <dir>] [--headed]
 */
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const outDir = resolve(repoRoot, outIndex >= 0 ? args[outIndex + 1] : "test/visual/latest");
const manifest = JSON.parse(readFileSync(join(repoRoot, "test/fixtures/hud/manifest.json"), "utf8"));
const fixtures = manifest.fixtures.map((entry) => entry.id);

function findChromium() {
  if (process.env.HUD_CHROMIUM && existsSync(process.env.HUD_CHROMIUM)) return process.env.HUD_CHROMIUM;
  const cacheRoots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    join(process.env.HOME ?? "/home/dave", ".cache", "ms-playwright"),
    "/home/dave/.cache/ms-playwright",
  ].filter(Boolean);
  for (const root of cacheRoots) {
    if (!existsSync(root)) continue;
    const candidates = [];
    for (const entry of readdirSync(root)) {
      if (!entry.startsWith("chromium_headless_shell-") && !entry.startsWith("chromium-")) continue;
      const base = join(root, entry);
      for (const rel of ["chrome-linux/headless_shell", "chrome-linux/chrome", "chrome-linux64/chrome"]) {
        const exe = join(base, rel);
        if (existsSync(exe)) candidates.push({ entry, exe });
      }
    }
    const headless = candidates.find((c) => c.entry.startsWith("chromium_headless_shell-"));
    if (headless) return headless.exe;
    if (candidates.length > 0) return candidates[0].exe;
  }
  return undefined;
}

function loadFixture(id) {
  return JSON.parse(readFileSync(join(repoRoot, "test/fixtures/hud", `${id}.json`), "utf8"));
}

const report = { generatedAt: new Date().toISOString(), chromium: null, baseUrl: null, fixtures: {}, checks: [], failures: [] };
let checkCount = 0;
function check(name, condition, detail = "") {
  checkCount += 1;
  const ok = Boolean(condition);
  report.checks.push({ name, ok, detail });
  if (!ok) {
    report.failures.push(detail ? `${name}: ${detail}` : name);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
  return ok;
}

async function waitForHud(page, fixtureId) {
  await page.waitForSelector("#hud-root [data-testid]", { timeout: 8000 });
  await page.waitForFunction(
    (id) => {
      const root = document.getElementById("hud-root");
      if (!root) return false;
      const style = getComputedStyle(root);
      return (
        document.documentElement.dataset.fixture === id &&
        document.getElementById("loading-overlay")?.hasAttribute("hidden") === true &&
        style.getPropertyValue("--text-scale").trim() !== "" &&
        getComputedStyle(root.querySelector(".hud-chrome") ?? root).position !== "static"
      );
    },
    fixtureId,
    { timeout: 8000 },
  );
  await page.evaluate(() => (document.fonts ? document.fonts.ready : Promise.resolve()));
  await page.waitForTimeout(120);
}

async function textOf(page) {
  return page.evaluate(() => document.getElementById("hud-root")?.textContent ?? "");
}

async function verifyFixture(browser, base, id, viewport = { width: 390, height: 844 }, plate = "scene-dark", screenshotSuffix = "") {
  const fixture = loadFixture(id);
  const expected = fixture.expected;
  const snapshot = fixture.snapshot;
  const page = await browser.newPage({
    viewport,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
  });
  page.setDefaultTimeout(8000);
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(`pageerror: ${error.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error" && !/favicon/i.test(msg.text())) pageErrors.push(`console: ${msg.text()}`);
  });
  try {
    await page.goto(`${base}/?fixture=${id}&plate=${plate}`, { waitUntil: "domcontentloaded" });
    await waitForHud(page, id);
    const label = `${id}${screenshotSuffix ? `@${viewport.width}x${viewport.height}${screenshotSuffix}` : ""}${plate === "scene-bright" ? " [bright]" : ""}`;

    const ids = await page.evaluate(() => {
      const out = {};
      for (const el of document.querySelectorAll("#hud-root [data-testid]")) {
        const key = el.getAttribute("data-testid");
        out[key] = (out[key] ?? 0) + 1;
      }
      return out;
    });
    let idsOk = true;
    for (const testId of new Set(expected.requiredTestIds)) {
      if (ids[testId] !== 1) {
        idsOk = false;
        check(`${label} testid ${testId}`, false, `count=${ids[testId] ?? 0}`);
      }
    }
    check(`${label} required test ids render exactly once`, idsOk);

    const rootAttrs = await page.evaluate(() => {
      const root = document.getElementById("hud-root");
      const attrs = {};
      for (const attr of root.getAttributeNames()) attrs[attr] = root.getAttribute(attr);
      return attrs;
    });
    check(`${label} root data-mode`, rootAttrs["data-mode"] === snapshot.mode, `got ${rootAttrs["data-mode"]}`);
    check(`${label} root data-text-scale`, rootAttrs["data-text-scale"] === String(snapshot.settings.textScale), `got ${rootAttrs["data-text-scale"]}`);
    check(`${label} root data-reduced-motion`, rootAttrs["data-reduced-motion"] === (snapshot.settings.reduceMotion ? "true" : "false"));
    check(`${label} root data-colorblind`, rootAttrs["data-colorblind"] === snapshot.settings.colorblind);
    if (expected.intensity) check(`${label} root data-intensity`, rootAttrs["data-intensity"] === expected.intensity, `got ${rootAttrs["data-intensity"]}`);

    const content = await textOf(page);
    const formatted = expected.formatted ?? {};
    let copyOk = true;
    const walk = (value, key = "") => {
      if (key === "settings") return;
      if (typeof value === "string") {
        if (!content.includes(value)) {
          copyOk = false;
          check(`${label} copy`, false, `missing ${JSON.stringify(value)}`);
        }
      } else if (Array.isArray(value)) value.forEach((entry) => walk(entry));
      else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, k);
    };
    walk(formatted);
    check(`${label} expected formatted copy present`, copyOk);

    const layout = await page.evaluate(() => {
      const root = document.getElementById("hud-root");
      const smallTargets = [];
      for (const el of root.querySelectorAll("button, input, select, textarea, [role='switch']")) {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        if (rect.width === 0 || rect.height === 0 || style.visibility === "hidden" || el.closest("[hidden]")) continue;
        if (rect.width < 44 || rect.height < 44) {
          smallTargets.push({ testId: el.getAttribute("data-testid") ?? el.className, w: Math.round(rect.width), h: Math.round(rect.height) });
        }
      }
      const overflow = {
        scrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        rootRect: root.getBoundingClientRect().toJSON(),
      };
      return { smallTargets, overflow };
    });
    check(`${label} touch targets >= 44px`, layout.smallTargets.length === 0, JSON.stringify(layout.smallTargets.slice(0, 4)));
    check(
      `${label} no horizontal overflow`,
      layout.overflow.scrollWidth <= layout.overflow.innerWidth + 1 && layout.overflow.bodyScrollWidth <= layout.overflow.innerWidth + 1,
      `scrollWidth=${layout.overflow.scrollWidth} innerWidth=${layout.overflow.innerWidth}`,
    );
    check(`${label} no page/console errors`, pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));

    const shot = join(outDir, `${id}-${viewport.width}x${viewport.height}-${plate}${screenshotSuffix}.png`);
    await page.screenshot({ path: shot, fullPage: false, animations: "disabled", caret: "hide" });
    report.fixtures[shot] = shot;
    return { page, fixture };
  } catch (error) {
    check(`${id}@${viewport.width}x${viewport.height} ${plate} scenario`, false, error instanceof Error ? error.message : String(error));
    await page.close();
    return { page: null, fixture };
  }
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  const executablePath = findChromium();
  if (!executablePath) throw new Error("no Chromium executable found (set HUD_CHROMIUM or run npx playwright install chromium)");
  const server = await createServer({
    root: repoRoot,
    logLevel: "error",
    server: { host: "127.0.0.1", port: 5199, strictPort: false },
  });
  await server.listen();
  const address = server.httpServer?.address();
  const port = typeof address === "object" && address ? address.port : 5199;
  const base = `http://127.0.0.1:${port}`;
  report.baseUrl = base;
  // --disable-dev-shm-usage/--disable-gpu/--disable-software-rasterizer keep headless Chromium
  // alive in the sandboxed org host (no X display / tiny /dev/shm); fixtures need no WebGL.
  const browser = await chromium.launch({
    executablePath,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--disable-software-rasterizer"],
  });
  report.chromium = await browser.version();
  console.log(`HUD check: ${base} (Chromium ${report.chromium}) -> ${outDir}`);
  try {
    // 1. All eight fixtures at the reference viewport on the dark plate.
    for (const id of fixtures) {
      console.log(`- fixture ${id}`);
      const result = await verifyFixture(browser, base, id);
      if (!result.page) continue;
      const page = result.page;
      try {
        if (["idle-combat", "active-combat", "settings", "session-return", "variant-colorblind"].includes(id)) {
          await page.goto(`${base}/?fixture=${id}&plate=scene-bright`, { waitUntil: "domcontentloaded" });
          await waitForHud(page, id);
          const shot = join(outDir, `${id}-390x844-scene-bright.png`);
          await page.screenshot({ path: shot, animations: "disabled", caret: "hide" });
          report.fixtures[shot] = shot;
          const content = await textOf(page);
          check(`${id} bright plate copies formatted strings`, Object.values(result.fixture.expected.formatted ?? {}).every((v) => typeof v !== "string" || content.includes(v)));
        }
        if (id === "idle-combat") {
          await page.goto(`${base}/?fixture=idle-combat&plate=scene-dark`, { waitUntil: "domcontentloaded" });
          await waitForHud(page, "idle-combat");
          await page.click('[data-testid="hud-auto-battle"]');
          await page.waitForFunction(() => document.querySelector('[data-testid="hud-auto-battle"]')?.getAttribute("aria-pressed") === "false");
          check("idle auto-battle toggles OFF", (await page.textContent('[data-testid="hud-auto-battle"]')).includes("AUTO-BATTLE OFF"));
          await page.click('[data-testid="hud-gear"]');
          await page.waitForSelector('[data-testid="sheet-settings"]');
          check("gear opens settings", (await page.getAttribute("#hud-root", "data-mode")) === "settings");
          check("settings heading focused", (await page.evaluate(() => document.activeElement?.id)) === "hud-set-title");
          await page.keyboard.press("Escape");
          await page.waitForFunction(() => !document.querySelector('[data-testid="sheet-settings"]'));
          check("Escape closes settings", (await page.getAttribute("#hud-root", "data-mode")) === "combat");
          check("focus returns to gear", (await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))) === "hud-gear");
        }
        if (id === "active-combat") {
          await page.goto(`${base}/?fixture=active-combat&plate=scene-dark`, { waitUntil: "domcontentloaded" });
          await waitForHud(page, "active-combat");
          const before = await page.textContent('[data-testid="hud-telegraph-countdown"]');
          await page.evaluate(() => window.__towerrpgHud?.advanceClock?.(300));
          await page.waitForTimeout(30);
          const after = await page.textContent('[data-testid="hud-telegraph-countdown"]');
          check("advanceClock drives telegraph countdown", before === "1.2s" && after === "0.9s", `${before} -> ${after}`);
          const ringVisible = await page.locator('[data-testid="hud-timing-ring"]').isVisible();
          check("timing ring visible in active combat", ringVisible);
        }
        if (id === "settings") {
          await page.goto(`${base}/?fixture=settings&plate=scene-dark`, { waitUntil: "domcontentloaded" });
          await waitForHud(page, "settings");
          await page.click('[data-testid="set-value-colorblind"]');
          await page.waitForSelector('[data-testid="hud-picker-colorblind"]');
          await page.click('[data-testid="hud-picker-colorblind"] [data-value="protanopia"]');
          await page.waitForFunction(() => document.getElementById("hud-root")?.getAttribute("data-colorblind") === "protanopia");
          check("colorblind picker applies live", (await page.textContent('[data-testid="set-value-colorblind"]')).trim() === "Protanopia");
          check("picker restores focus", (await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))) === "set-value-colorblind");
          await page.click('[data-testid="set-value-audio"]');
          await page.waitForSelector('[data-testid="hud-picker-audio"]');
          check("audio picker has 3 sliders", (await page.locator('[data-testid="hud-picker-audio"] input[type="range"]').count()) === 3);
          await page.keyboard.press("Escape");
          await page.waitForFunction(() => !document.querySelector('[data-testid="hud-picker-audio"]'));
          await page.click('[data-testid="set-reset"]');
          await page.waitForSelector('[data-testid="hud-toast-settings-reset"]');
          check("reset toast role=status", (await page.getAttribute('[data-testid="hud-toast-settings-reset"]', "role")) === "status");
          await page.click('[data-testid="hud-toast-settings-reset"] .hud-toast-action');
          await page.waitForFunction(() => !document.querySelector('[data-testid="hud-toast-settings-reset"]'));
          await page
            .waitForFunction(() => document.querySelector('[data-testid="set-text-size-value"]')?.textContent.trim() === "Large · 125%", { timeout: 4000 })
            .catch(() => {});
          check("undo restores text size 125%", (await page.textContent('[data-testid="set-text-size-value"]')).trim() === "Large · 125%");
        }
        if (id === "session-return") {
          await page.goto(`${base}/?fixture=session-return&plate=scene-dark`, { waitUntil: "domcontentloaded" });
          await waitForHud(page, "session-return");
          check("session return heading focused", (await page.evaluate(() => document.activeElement?.id)) === "hud-ret-title");
          await page.click('[data-testid="ret-claim"]');
          await page.waitForFunction(() => document.querySelector('[data-testid="ret-claim"]')?.getAttribute("aria-busy") === "true");
          check("claim shows busy state", (await page.textContent('[data-testid="ret-claim"]')).trim() === "Claiming…");
          await page.click(".hud-sheet-backdrop", { position: { x: 8, y: 8 } });
          check("backdrop click keeps sheet open", await page.locator('[data-testid="sheet-session-return"]').isVisible());
        }
        if (id === "onboarding-step2") {
          await page.goto(`${base}/?fixture=onboarding-step2&plate=scene-dark`, { waitUntil: "domcontentloaded" });
          await waitForHud(page, "onboarding-step2");
          await page.waitForTimeout(120);
          const geometry = await page.evaluate(() => {
            const ring = document.querySelector('[data-testid="coach-highlight"]').getBoundingClientRect();
            const target = document.querySelector('[data-testid="hud-skill-lance"]').getBoundingClientRect();
            const card = document.querySelector('[data-testid="coach-card"]').getBoundingClientRect();
            const el = document.elementFromPoint(target.left + target.width / 2, target.top + target.height / 2);
            const targetHit = Boolean(el && (el === document.querySelector('[data-testid="hud-skill-lance"]') || el.closest('[data-testid="hud-skill-lance"]')));
            const overlap = !(card.bottom <= target.top + 1 || card.top >= target.bottom - 1 || card.right <= target.left + 1 || card.left >= target.right - 1);
            return {
              ring: { x: ring.left, y: ring.top, w: ring.width, h: ring.height },
              target: { x: target.left, y: target.top, w: target.width, h: target.height },
              card: { x: card.left, y: card.top, w: card.width, h: card.height },
              targetHit,
              overlap,
            };
          });
          const aligned =
            Math.abs(geometry.ring.x - geometry.target.x) <= 2 &&
            Math.abs(geometry.ring.y - geometry.target.y) <= 2 &&
            Math.abs(geometry.ring.w - geometry.target.w) <= 2 &&
            Math.abs(geometry.ring.h - geometry.target.h) <= 2;
          check("coach highlight aligns to LANCE tile within 2px", aligned, JSON.stringify(geometry));
          check("coach card does not cover the LANCE tile", geometry.overlap === false, JSON.stringify(geometry));
          check("LANCE tile is hit-testable through the coach scrim", geometry.targetHit === true);
          await page.mouse.click(geometry.target.x + geometry.target.w / 2, geometry.target.y + geometry.target.h / 2);
          check("coach stays open after tapping target", await page.locator('[data-testid="coach-card"]').isVisible());
        }
      } finally {
        await page.close();
      }
    }

    // 2. Reflow / narrow viewport checks.
    console.log("- narrow viewports");
    for (const [id, viewport] of [
      ["variant-large-text", { width: 360, height: 800 }],
      ["variant-large-text", { width: 320, height: 568 }],
      ["settings", { width: 360, height: 800 }],
      ["settings", { width: 320, height: 568 }],
      ["session-return", { width: 360, height: 800 }],
      ["session-return", { width: 320, height: 568 }],
      ["onboarding-step2", { width: 320, height: 568 }],
    ]) {
      const result = await verifyFixture(browser, base, id, viewport, "scene-dark");
      if (result.page) {
        try {
          const extra = await result.page.evaluate(() => {
            const root = document.getElementById("hud-root");
            const chrome = root.querySelector(".hud-chrome");
            const top = root.querySelector(".hud-top")?.getBoundingClientRect();
            const enemy = root.querySelector('[data-testid="hud-enemy"]')?.getBoundingClientRect();
            const dock = root.querySelector(".hud-dock")?.getBoundingClientRect();
            const footer = root.querySelector(".hud-sheet-footer, .hud-coach-actions")?.getBoundingClientRect();
            const noOverlap = !(top && enemy && dock) || (top.bottom <= enemy.top + 1 && enemy.bottom <= dock.top + 1);
            const scrollable = chrome ? chrome.scrollHeight > chrome.clientHeight + 1 : false;
            if (chrome) chrome.scrollTop = chrome.scrollHeight;
            const strike = root.querySelector('[data-testid="hud-strike"]')?.getBoundingClientRect();
            const dockAfter = root.querySelector(".hud-dock")?.getBoundingClientRect();
            return {
              topBottom: top ? Math.round(top.bottom) : 0,
              enemyTop: enemy ? Math.round(enemy.top) : 0,
              dockTop: dock ? Math.round(dock.top) : 0,
              noOverlap,
              scrollable,
              strikeInside: strike ? strike.left >= -1 && strike.right <= window.innerWidth + 1 && strike.bottom <= window.innerHeight + 1 : true,
              dockInside: dockAfter ? dockAfter.bottom <= window.innerHeight + 1 : true,
              footerInside: footer ? footer.bottom <= window.innerHeight + 1 : true,
              skillCount: root.querySelectorAll(".hud-skill").length,
            };
          });
          check(
            `${id}@${viewport.width}x${viewport.height} bands do not overlap and dock/footer stay reachable inside the viewport`,
            extra.noOverlap && extra.strikeInside && extra.footerInside && extra.dockInside,
            JSON.stringify(extra),
          );
          if (id === "variant-large-text") check(`large text @${viewport.width} keeps all four skills`, extra.skillCount === 4, JSON.stringify(extra));
        } finally {
          await result.page.close();
        }
      }
    }

    // 3. Dev fixture gallery (?hud=1) loads fixtures through handle.loadFixture.
    console.log("- fixture gallery");
    {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(`${base}/?fixture=idle-combat&hud=1&plate=scene-dark`, { waitUntil: "domcontentloaded" });
      await waitForHud(page, "idle-combat");
      await page.waitForSelector('[data-testid="hud-gallery"]:not([hidden])');
      check("gallery lists all 8 fixtures", (await page.locator('[data-testid="hud-gallery"] .hud-gallery-btn').count()) === 8);
      await page.click('[data-testid="hud-gallery"] [data-fixture="active-combat"]');
      await page.waitForSelector('[data-testid="hud-telegraph"]', { timeout: 8000 });
      check("gallery loads active-combat via loadFixture", (await page.getAttribute("#hud-root", "data-intensity")) === "active");
      check("gallery load has no page errors", errors.length === 0, errors.join(" | "));
      await page.close();
    }

    // 4. Built CSS/source bundle budget summaries are asserted by npm test + build evidence.
  } finally {
    await browser.close();
    await server.close();
  }

  report.totalChecks = checkCount;
  report.passed = report.checks.filter((c) => c.ok).length;
  report.failed = report.failures.length;
  writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
  console.log(`\nHUD check: ${report.passed}/${report.totalChecks} checks passed; screenshots in ${outDir}`);
  if (report.failed > 0) {
    console.log("Failures:");
    for (const failure of report.failures) console.log(`  - ${failure}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
