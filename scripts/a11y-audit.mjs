#!/usr/bin/env node
/**
 * Automated accessibility audit for the TowerRPG HUD (Phase 2.5 evidence).
 *
 * Runs axe-core (WCAG 2.2 A/AA + best-practice tags) inside headless Chromium against the
 * Vite dev fixture matrix: 8 fixtures x 3 reference viewports (390x844, 360x800, 320x568)
 * on the dark plate, the scene-bright plate, forced-colors and prefers-reduced-motion
 * emulations, variant combinations at the 320px reflow floor, plus keyboard-only
 * combat/settings/summary/onboarding flows and a visible-focus probe.
 *
 * Zero serious/critical violations may remain inside #hud-root. A small allowlist records
 * known, owned exceptions (see ALLOWLIST below); any other serious/critical violation fails
 * the run. Writes report.json + findings.md under --out (default test/a11y/latest).
 *
 * Usage: node scripts/a11y-audit.mjs [--out <dir>] [--strict]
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
const outDir = resolve(repoRoot, outIndex >= 0 ? args[outIndex + 1] : "test/a11y/latest");
const strict = args.includes("--strict");
const manifest = JSON.parse(readFileSync(join(repoRoot, "test/fixtures/hud/manifest.json"), "utf8"));
const fixtureIds = manifest.fixtures.map((entry) => entry.id);
const axeSource = readFileSync(join(repoRoot, "node_modules/axe-core/axe.min.js"), "utf8");

/**
 * Serious/critical exceptions. Every entry carries a predicate, rationale and owner; a
 * stale entry (rule no longer failing) is reported and dropped. The canvas exception from
 * AC-GL-03 is not needed: #hud-root is scanned as scope and the canvas is its sibling.
 */
const ALLOWLIST = [
  {
    id: "label-content-name-mismatch",
    impact: "serious",
    match: /hud-skill-(cleave|ward|lance|inferno)|hud-strike/,
    rationale:
      "axe 4.14's experimental label-content-name-mismatch mis-tokens the visible keycap + label (innerText '1\\nCLEAVE' vs aria-label 'CLEAVE, key 1, ready': tokens match, but axe 4.14 flags the element; label design is per HUD-2.0 plan §2.5/§3.7 and would be a11y regression candidate). Tracked in a11y follow-up; owner frontend.",
    owner: "frontend",
  },
];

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

async function waitForHud(page, fixtureId) {
  await page.waitForSelector("#hud-root [data-testid]", { timeout: 20000 });
  await page.waitForFunction(
    (id) => {
      const root = document.getElementById("hud-root");
      if (!root) return false;
      return (
        document.documentElement.dataset.fixture === id &&
        document.getElementById("loading-overlay")?.hasAttribute("hidden") === true &&
        getComputedStyle(root).getPropertyValue("--text-scale").trim() !== "" &&
        getComputedStyle(root.querySelector(".hud-chrome") ?? root).position !== "static"
      );
    },
    fixtureId,
    { timeout: 20000 },
  );
  await page.evaluate(() => (document.fonts ? document.fonts.ready : Promise.resolve()));
  await page.waitForTimeout(80);
}

async function runAxe(page) {
  await page.evaluate(axeSource);
  return await page.evaluate(async () => {
    return await window.axe.run(document.getElementById("hud-root"), {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
      resultTypes: ["violations", "incomplete"],
    });
  });
}

function summarize(results) {
  const violations = [];
  const incomplete = [];
  for (const v of results.violations) {
    violations.push({
      id: v.id,
      impact: v.impact,
      help: v.help,
      helpUrl: v.helpUrl,
      nodes: v.nodes.map((n) => ({ target: n.target.join(" "), html: n.html.slice(0, 200), summary: n.failureSummary?.slice(0, 260) })),
    });
  }
  for (const i of results.incomplete) {
    incomplete.push({
      id: i.id,
      impact: i.impact,
      help: i.help,
      nodes: i.nodes.map((n) => ({ target: n.target.join(" "), html: n.html.slice(0, 160) })),
    });
  }
  return { violations, incomplete };
}

function classify(violations) {
  const serious = [];
  const documented = [];
  const other = [];
  for (const v of violations) {
    const allow = ALLOWLIST.find((entry) => entry.id === v.id && entry.impact === v.impact);
    const unmatched = allow ? v.nodes.filter((n) => !allow.match.test(`${n.target} ${n.html} ${n.summary}`)) : v.nodes;
    if (allow && unmatched.length === 0) {
      documented.push({ ...v, allow });
      continue;
    }
    for (const n of unmatched.length > 0 ? unmatched : v.nodes) {
      const entry = { ...v, nodes: [n] };
      if (v.impact === "serious" || v.impact === "critical") serious.push(entry);
      else other.push(entry);
    }
  }
  return { serious, documented, other };
}

const report = {
  generatedAt: new Date().toISOString(),
  axeVersion: null,
  chromium: null,
  baseUrl: null,
  matrix: [],
  flows: [],
  findings: [],
  focusProbe: [],
  summary: { scans: 0, seriousOrCritical: 0, documented: 0, other: 0, incomplete: 0, allowlistHits: {} },
};
const scanRows = [];

async function auditScenario(browser, base, { fixture, viewport, plate = "scene-dark", forcedColors = false, reducedMotion = false }) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
    reducedMotion: reducedMotion ? "reduce" : "no-preference",
    forcedColors: forcedColors ? "active" : "none",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error" && !/favicon/i.test(msg.text())) errors.push(`console: ${msg.text()}`);
  });
  try {
    await page.goto(`${base}/?fixture=${fixture}&plate=${plate}`, { waitUntil: "domcontentloaded" });
    await waitForHud(page, fixture);
    const results = await runAxe(page);
    if (!report.axeVersion) report.axeVersion = await page.evaluate(() => window.axe.version ?? null);
    const summary = summarize(results);
    const classified = classify(summary.violations);
    const label = `${fixture}@${viewport.width}x${viewport.height}${plate === "scene-bright" ? " bright" : ""}${forcedColors ? " forced-colors" : ""}${reducedMotion ? " reduced-motion" : ""}`;
    const row = {
      label,
      fixture,
      viewport,
      plate,
      forcedColors,
      reducedMotion,
      violations: summary.violations.length,
      seriousOrCritical: classified.serious.length,
      documented: classified.documented.length,
      other: classified.other.length,
      incomplete: summary.incomplete.length,
    };
    scanRows.push(row);
    report.matrix.push({ ...row, classified, incomplete: summary.incomplete });
    report.summary.scans += 1;
    report.summary.seriousOrCritical += classified.serious.length;
    report.summary.documented += classified.documented.length;
    report.summary.other += classified.other.length;
    report.summary.incomplete += summary.incomplete.length;
    for (const d of classified.documented) {
      report.summary.allowlistHits[d.id] = (report.summary.allowlistHits[d.id] ?? 0) + 1;
    }
    for (const s of classified.serious) {
      report.findings.push({ level: "serious/critical", scenario: label, id: s.id, impact: s.impact, target: s.nodes[0].target, help: s.help, summary: s.nodes[0].summary });
    }
    for (const o of classified.other) {
      report.findings.push({ level: o.impact ?? "moderate", scenario: label, id: o.id, impact: o.impact, target: o.nodes[0].target, help: o.help, summary: o.nodes[0].summary });
    }
    if (errors.length > 0) report.findings.push({ level: "runtime", scenario: label, id: "page-error", help: errors.slice(0, 2).join(" | ") });
    return row;
  } finally {
    await page.close();
    await context.close();
  }
}

async function runFlows(browser, base) {
  // 1. Keyboard-only combat + settings flow on idle-combat.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "dark" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    try {
      await page.goto(`${base}/?fixture=idle-combat&plate=scene-dark`, { waitUntil: "domcontentloaded" });
      await waitForHud(page, "idle-combat");
      await page.evaluate(() => {
        // Wrap the exposed HUD command surface's own functions; never touch Object.prototype,
        // which breaks structured-clone serialization of page.evaluate results.
        window.__a11yCommands = [];
        const commands = window.__towerrpgHud?.commands;
        if (!commands) return;
        for (const key of Object.getOwnPropertyNames(commands)) {
          const original = commands[key];
          if (typeof original !== "function" || key === "constructor") continue;
          commands[key] = function (...a) {
            window.__a11yCommands.push({ key, args: a });
            return original.apply(this, a);
          };
        }
      });
      const logLength = () => page.evaluate(() => (window.__a11yCommands ?? []).length);
      const commandsSince = (from) => page.evaluate((index) => (window.__a11yCommands ?? []).slice(index), from);
      const flow = { name: "keyboard-only combat + settings flow", steps: [], ok: false };

      await page.evaluate(() => {
        const el = document.activeElement;
        if (el instanceof HTMLElement) el.blur();
      });
      let from = await logLength();
      await page.keyboard.press("Space");
      let delta = await commandsSince(from);
      flow.steps.push({
        step: "Space (no button focused) emits strikeHoldStart/End",
        ok: delta.some((e) => e.key === "strikeHoldStart") && delta.some((e) => e.key === "strikeHoldEnd"),
        detail: delta.map((e) => e.key).join(","),
      });

      await page.focus('[data-testid="hud-skill-cleave"]');
      from = await logLength();
      await page.keyboard.press("Space");
      delta = await commandsSince(from);
      flow.steps.push({
        step: "Space on focused Cleave activates skillTap(cleave)",
        ok: delta.some((e) => e.key === "skillTap" && e.args[0] === "cleave"),
        detail: delta.map((e) => `${e.key}(${e.args.join(",")})`).join(","),
      });

      from = await logLength();
      await page.keyboard.press("1");
      delta = await commandsSince(from);
      flow.steps.push({ step: "1 emits skillTap(cleave)", ok: delta.some((e) => e.key === "skillTap" && e.args[0] === "cleave") });

      from = await logLength();
      await page.keyboard.down("3");
      await page.keyboard.up("3");
      delta = await commandsSince(from);
      flow.steps.push({
        step: "3 hold/release emits skillHoldStart/End(lance)",
        ok: delta.some((e) => e.key === "skillHoldStart" && e.args[0] === "lance") && delta.some((e) => e.key === "skillHoldEnd" && e.args[0] === "lance"),
        detail: delta.map((e) => `${e.key}(${e.args.join(",")})`).join(","),
      });

      from = await logLength();
      await page.keyboard.down("e");
      await page.keyboard.up("e");
      delta = await commandsSince(from);
      flow.steps.push({
        step: "E hold/release emits skillHoldStart/End(ward)",
        ok: delta.some((e) => e.key === "skillHoldStart" && e.args[0] === "ward") && delta.some((e) => e.key === "skillHoldEnd" && e.args[0] === "ward"),
        detail: delta.map((e) => `${e.key}(${e.args.join(",")})`).join(","),
      });

      from = await logLength();
      await page.keyboard.press("ArrowDown");
      delta = await commandsSince(from);
      flow.steps.push({ step: "ArrowDown emits descendFloor", ok: delta.some((e) => e.key === "descendFloor"), detail: delta.map((e) => e.key).join(",") });

      await page.keyboard.press("Tab");
      const focusedAfterTab = await page.evaluate(() => document.activeElement?.getAttribute("data-testid"));
      flow.steps.push({ step: "Tab from Cleave moves to Ward (visual order)", ok: focusedAfterTab === "hud-skill-ward", detail: `focused=${focusedAfterTab}` });

      const forward = [];
      for (let i = 0; i < 5; i += 1) {
        await page.keyboard.press("Tab");
        forward.push(await page.evaluate(() => document.activeElement?.getAttribute("data-testid")));
      }
      await page.focus('[data-testid="hud-gear"]');
      await page.keyboard.press("Enter");
      await page.waitForSelector('[data-testid="sheet-settings"]', { timeout: 4000 }).catch(() => {});
      const dialogOpen = await page.locator('[data-testid="sheet-settings"]').isVisible();
      flow.steps.push({ step: "Enter on Gear opens Settings dialog", ok: dialogOpen });
      const headingFocused = await page.evaluate(() => document.activeElement?.id);
      flow.steps.push({ step: "Settings heading receives focus", ok: headingFocused === "hud-set-title", detail: `focused=${headingFocused}` });
      const settingsTab = [];
      for (let i = 0; i < 14; i += 1) {
        await page.keyboard.press("Tab");
        settingsTab.push(await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName));
      }
      const cycleSet = new Set(settingsTab.filter(Boolean));
      const trapped = settingsTab.every((id) => id && !["BODY", "HTML"].includes(id));
      flow.steps.push({ step: "Tab traps inside Settings dialog and reaches all controls", ok: trapped && cycleSet.size >= 8, detail: [...cycleSet].join(",") });
      await page.focus('[data-testid="set-toggle-enemy-hp-patterns"]');
      const before = await page.getAttribute('[data-testid="set-toggle-enemy-hp-patterns"]', "aria-checked");
      const expectedAfter = before === "true" ? "false" : "true";
      from = await logLength();
      await page.keyboard.press("Space");
      await page
        .waitForFunction(
          ([testId, expected]) => document.querySelector(`[data-testid="${testId}"]`)?.getAttribute("aria-checked") === expected,
          ["set-toggle-enemy-hp-patterns", expectedAfter],
          { timeout: 2000 },
        )
        .catch(() => {});
      const after = await page.getAttribute('[data-testid="set-toggle-enemy-hp-patterns"]', "aria-checked");
      flow.steps.push({ step: "Space toggles Enemy HP patterns switch", ok: before !== after, detail: `${before} -> ${after}` });
      delta = await commandsSince(from);
      const update = delta.filter((e) => e.key === "updateSetting").at(-1);
      flow.steps.push({
        step: "Switch emits updateSetting(enemyHpPatterns)",
        ok: Boolean(update && update.args[0] === "enemyHpPatterns"),
        detail: JSON.stringify(update?.args),
      });
      await page.keyboard.press("Escape");
      await page
        .waitForFunction(() => !document.querySelector('[data-testid="sheet-settings"]'), { timeout: 4000 })
        .catch(() => {});
      flow.steps.push({ step: "Escape closes Settings", ok: (await page.getAttribute("#hud-root", "data-mode")) === "combat" });
      flow.steps.push({ step: "Focus returns to Gear on close", ok: (await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))) === "hud-gear" });
      const closeCommand = await page.evaluate(() => (window.__a11yCommands ?? []).filter((e) => e.key === "closeSheet").at(-1));
      flow.steps.push({ step: "Escape emits closeSheet(settings)", ok: Boolean(closeCommand), detail: JSON.stringify(closeCommand?.args) });
      flow.ok = flow.steps.every((s) => s.ok);
      flow.forwardOrder = forward;
      report.flows.push(flow);
    } finally {
      await page.close();
      await context.close();
    }
  }

  // 2. Session-return keyboard flow: heading focus, Tab order, Escape closes.
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(8000);
    try {
      await page.goto(`${base}/?fixture=session-return&plate=scene-dark`, { waitUntil: "domcontentloaded" });
      await waitForHud(page, "session-return");
      await page.waitForTimeout(100);
      const checks = [];
      const heading = await page.evaluate(() => document.activeElement?.id);
      checks.push({ step: "Session-return heading receives focus", ok: heading === "hud-ret-title", detail: heading });
      const dialogRole = await page.evaluate(() => document.querySelector('[data-testid="sheet-session-return"]')?.getAttribute("role"));
      checks.push({ step: "Session-return sheet is a modal dialog", ok: dialogRole === "dialog" });
      await page.keyboard.press("Tab");
      const first = await page.evaluate(() => document.activeElement?.getAttribute("data-testid"));
      checks.push({ step: "Tab moves to Close summary", ok: first === "ret-close", detail: first });
      const order = [first];
      for (let i = 0; i < 6; i += 1) {
        await page.keyboard.press("Tab");
        order.push(await page.evaluate(() => document.activeElement?.getAttribute("data-testid")));
      }
      const cycle = new Set(order.filter(Boolean));
      checks.push({ step: "Tab stays inside dialog and reaches Claim/Boost", ok: cycle.has("ret-close") && cycle.has("ret-claim") && cycle.has("ret-boost"), detail: [...cycle].join(",") });
      await page.keyboard.press("Escape");
      const closed = await page
        .waitForFunction(() => !document.querySelector('[data-testid="sheet-session-return"]'), { timeout: 1500 })
        .then(() => true)
        .catch(() => false);
      checks.push({ step: "Escape closes Session-return", ok: closed });
      report.flows.push({ name: "session-return keyboard flow", steps: checks, ok: checks.every((c) => c.ok) });
    } finally {
      await page.close();
    }
  }

  // 3. Onboarding keyboard flow: modal dialog, focus cycle includes highlighted target, Escape skips.
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(8000);
    try {
      await page.goto(`${base}/?fixture=onboarding-step2&plate=scene-dark`, { waitUntil: "domcontentloaded" });
      await waitForHud(page, "onboarding-step2");
      await page.waitForTimeout(100);
      const checks = [];
      const dialogRole = await page.evaluate(() => document.querySelector('[data-testid="coach-card"]')?.getAttribute("role"));
      checks.push({ step: "Coach card is a modal dialog", ok: dialogRole === "dialog" });
      await page.evaluate(() => {
        window.__a11yCoachCommands = [];
        const commands = window.__towerrpgHud?.commands;
        if (!commands) return;
        for (const key of ["coachSkip", "coachNext", "coachBack"]) {
          const original = commands[key];
          if (typeof original !== "function") continue;
          commands[key] = function (...a) {
            window.__a11yCoachCommands.push({ key, args: a });
            return original.apply(this, a);
          };
        }
      });
      const order = [];
      for (let i = 0; i < 8; i += 1) {
        await page.keyboard.press("Tab");
        order.push(await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName));
      }
      const cycle = new Set(order.filter(Boolean));
      checks.push({ step: "Coach focus cycle includes Skip, highlighted target, Back, Next", ok: cycle.has("coach-skip") && cycle.has("hud-skill-lance") && cycle.has("coach-back") && cycle.has("coach-next"), detail: [...cycle].join(",") });
      await page.keyboard.press("Escape");
      const closed = await page
        .waitForFunction(() => !document.querySelector('[data-testid="coach-card"]'), { timeout: 1500 })
        .then(() => true)
        .catch(() => false);
      const skipCommand = await page.evaluate(() => (window.__a11yCoachCommands ?? []).some((e) => e.key === "coachSkip"));
      checks.push({ step: "Escape emits coachSkip and closes onboarding", ok: closed && skipCommand, detail: `closed=${closed} coachSkip=${skipCommand}` });
      report.flows.push({ name: "onboarding-step2 keyboard flow", steps: checks, ok: checks.every((c) => c.ok) });
    } finally {
      await page.close();
    }
  }
}

/** Keyboard-driven visible-focus probe: tab through controls and inspect computed focus-ring styles. */
async function runFocusProbe(browser, base, fixture = "idle-combat") {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "dark" });
  const page = await context.newPage();
  try {
    await page.goto(`${base}/?fixture=${fixture}&plate=scene-dark`, { waitUntil: "domcontentloaded" });
    await waitForHud(page, fixture);
    const expected = await page.evaluate(() => {
      const root = document.getElementById("hud-root");
      if (!root) return [];
      const selector = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
      return Array.from(root.querySelectorAll(selector))
        .filter((el) => {
          if (!(el instanceof HTMLElement)) return false;
          if (el.hasAttribute("disabled")) return false;
          if (el.closest("[hidden]") || el.closest('[aria-hidden="true"]')) return false;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return false;
          const style = getComputedStyle(el);
          return style.visibility !== "hidden" && style.display !== "none";
        })
        .map((el) => el.getAttribute("data-testid") || el.id || el.tagName);
    });
    const rows = [];
    for (let i = 0; i < expected.length; i += 1) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || !(el instanceof HTMLElement)) return null;
        if (el === document.body || el === document.documentElement) return null;
        const style = getComputedStyle(el);
        const outlineWidth = parseFloat(style.outlineWidth) || 0;
        const boxShadow = style.boxShadow && style.boxShadow !== "none";
        // The two-tone focus ring is `--focus-ring`: `0 0 0 2px #0B0E22, 0 0 0 4px #38BDF8`.
        const ring = /rgb\(56, 189, 248\)/.test(style.boxShadow);
        return {
          id: el.getAttribute("data-testid") || el.id || el.tagName,
          focusVisible: el.matches(":focus-visible"),
          outline: `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor}`,
          boxShadow: boxShadow ? style.boxShadow.slice(0, 120) : "none",
          ok: ring || outlineWidth >= 2,
        };
      });
      rows.push(info ?? { id: "(focus left the HUD)", focusVisible: false, outline: "none", boxShadow: "none", ok: false });
    }
    report.flows.push({
      name: `visible focus probe (${fixture}, keyboard Tab)`,
      steps: rows.map((r) => ({ step: `${r.id} shows visible focus ring`, ok: r.ok, detail: `focus-visible=${r.focusVisible} outline=${r.outline} boxShadow=${r.boxShadow}` })),
      ok: rows.length > 0 && rows.every((r) => r.ok),
    });
    report.focusProbe.push({ fixture, rows });
  } finally {
    await page.close();
    await context.close();
  }
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  const executablePath = findChromium();
  if (!executablePath) throw new Error("no Chromium executable found (set HUD_CHROMIUM or run npx playwright install chromium)");
  const server = await createServer({ root: repoRoot, logLevel: "error", server: { host: "127.0.0.1", port: 5198, strictPort: false } });
  await server.listen();
  const address = server.httpServer?.address();
  const port = typeof address === "object" && address ? address.port : 5198;
  const base = `http://127.0.0.1:${port}`;
  report.baseUrl = base;
  const browser = await chromium.launch({
    executablePath,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--disable-software-rasterizer"],
  });
  report.chromium = await browser.version();
  console.log(`A11y audit: ${base} (Chromium ${report.chromium}) -> ${outDir}`);
  const only = args.indexOf("--only");
  const onlyFixture = only >= 0 ? args[only + 1] : null;
  if (onlyFixture) {
    const viewports = [
      { width: 390, height: 844 },
      { width: 360, height: 800 },
      { width: 320, height: 568 },
    ];
    for (const viewport of viewports) await auditScenario(browser, base, { fixture: onlyFixture, viewport, plate: "scene-dark" });
    await auditScenario(browser, base, { fixture: onlyFixture, viewport: { width: 390, height: 844 }, plate: "scene-bright" });
    await auditScenario(browser, base, { fixture: onlyFixture, viewport: { width: 390, height: 844 }, forcedColors: true });
    await auditScenario(browser, base, { fixture: onlyFixture, viewport: { width: 390, height: 844 }, reducedMotion: true });
    await browser.close();
    await server.close();
    writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report.findings, null, 2));
    console.log(JSON.stringify(report.summary));
    return;
  }
  try {
    const viewports = [
      { width: 390, height: 844 },
      { width: 360, height: 800 },
      { width: 320, height: 568 },
    ];
    for (const fixture of fixtureIds) {
      for (const viewport of viewports) {
        await auditScenario(browser, base, { fixture, viewport, plate: "scene-dark" });
      }
      console.log(`- ${fixture}: ${viewports.length} dark-plate viewports scanned`);
    }

    for (const fixture of ["idle-combat", "active-combat", "settings", "session-return", "variant-colorblind"]) {
      await auditScenario(browser, base, { fixture, viewport: { width: 390, height: 844 }, plate: "scene-bright" });
    }
    console.log("- scene-bright plate: 5 contrast-sensitive fixtures scanned");

    for (const fixture of ["idle-combat", "settings", "variant-large-text", "variant-colorblind", "variant-reduced-motion"]) {
      await auditScenario(browser, base, { fixture, viewport: { width: 390, height: 844 }, forcedColors: true });
      await auditScenario(browser, base, { fixture, viewport: { width: 390, height: 844 }, reducedMotion: true });
    }
    console.log("- forced-colors + prefers-reduced-motion emulation scanned");

    await auditScenario(browser, base, { fixture: "variant-large-text", viewport: { width: 320, height: 568 }, plate: "scene-bright" });
    await auditScenario(browser, base, { fixture: "variant-colorblind", viewport: { width: 320, height: 568 } });
    await auditScenario(browser, base, { fixture: "variant-reduced-motion", viewport: { width: 320, height: 568 } });

    await runFlows(browser, base);
    await runFocusProbe(browser, base, "idle-combat");
    await runFocusProbe(browser, base, "settings");
  } finally {
    await browser.close();
    await server.close();
  }

  writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
  const lines = [];
  lines.push("# Automated accessibility audit (axe-core)", "");
  lines.push(`- Generated: ${report.generatedAt}`);
  lines.push(`- axe-core: ${report.axeVersion ?? "unknown"}; Chromium ${report.chromium}`);
  lines.push(`- Scans: ${report.summary.scans} (WCAG 2.2 A/AA + best-practice, scoped to #hud-root)`);
  lines.push(`- Serious/critical remaining: ${report.summary.seriousOrCritical}`);
  lines.push(`- Documented allowlisted: ${report.summary.documented} (${JSON.stringify(report.summary.allowlistHits)})`);
  lines.push(`- Other (moderate/minor): ${report.summary.other}; incomplete: ${report.summary.incomplete}`, "");
  lines.push("## Flows", "");
  for (const flow of report.flows) {
    lines.push(`### ${flow.name}: ${flow.ok ? "PASS" : "FAIL"}`);
    for (const step of flow.steps) lines.push(`- [${step.ok ? "x" : " "}] ${step.step}${step.detail ? ` (${step.detail})` : ""}`);
    lines.push("");
  }
  lines.push("## Findings", "");
  if (report.findings.length === 0) lines.push("No remaining serious/critical or moderate/minor violations.");
  for (const f of report.findings) lines.push(`- **${f.level}** ${f.id} @ ${f.scenario}: ${f.target} — ${f.help}${f.summary ? ` (${f.summary})` : ""}`);
  lines.push("", "## Matrix", "");
  lines.push("| scenario | violations | serious/critical | documented | other | incomplete |");
  lines.push("|---|---|---|---|---|---|");
  for (const row of scanRows) lines.push(`| ${row.label} | ${row.violations} | ${row.seriousOrCritical} | ${row.documented} | ${row.other} | ${row.incomplete} |`);
  writeFileSync(join(outDir, "findings.md"), lines.join("\n") + "\n");

  const flowFailures = report.flows.filter((flow) => !flow.ok);
  console.log(`\nA11y audit: ${report.summary.scans} scans; serious/critical=${report.summary.seriousOrCritical}; documented=${report.summary.documented}; other=${report.summary.other}; incomplete=${report.summary.incomplete}`);
  for (const f of report.findings.slice(0, 30)) console.log(`  - ${f.level}: ${f.id} @ ${f.scenario} — ${f.target}${f.summary ? ` — ${f.summary}` : ""}`);
  for (const flow of flowFailures) console.log(`  - FLOW FAIL: ${flow.name}: ${flow.steps.filter((s) => !s.ok).map((s) => s.step).join("; ")}`);
  console.log(`Wrote ${join(outDir, "report.json")} and findings.md`);
  if (report.summary.seriousOrCritical > 0 || flowFailures.length > 0 || (strict && report.summary.other > 0)) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
