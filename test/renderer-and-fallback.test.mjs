import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("app shell is portrait-first with viewport meta and a WebGL2 fallback", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /name="viewport"/);
  assert.match(html, /class="app-shell" data-orientation="portrait"/);
  assert.match(html, /id="fallback-panel"/);
  assert.match(html, /<canvas id="scene"/);
  assert.match(html, /<div id="hud-root"><\/div>/);
  assert.match(html, /id="app" class="app-shell" data-orientation="portrait"/);
  const css = readFileSync(new URL("../src/styles/app.css", import.meta.url), "utf8");
  assert.match(css, /#hud-root/);
  assert.match(css, /pointer-events: none/);
  assert.match(css, /min-height: 100dvh/);
  assert.match(css, /prefers-reduced-motion/);
});

test("renderer module defaults to WebGL2 and opts into WebGPURenderer", () => {
  const source = readFileSync(new URL("../src/game/render/renderer.ts", import.meta.url), "utf8");
  assert.match(source, /new WebGLRenderer/);
  assert.match(source, /new WebGPURenderer\(\{ canvas, antialias: true, alpha: false, forceWebGL: false \}\)/);
  assert.match(source, /hasWebGL2Support/);
});

test("scene obligations are wired in the shell sources (bridge, context loss, pause, pose)", () => {
  const boot = readFileSync(new URL("../src/app/boot.ts", import.meta.url), "utf8");
  assert.match(boot, /webglcontextlost/);
  assert.match(boot, /webglcontextrestored/);
  assert.match(boot, /watchContextLoss/);
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.match(main, /createShellBridge/);
  assert.match(main, /mountHudIfPresent\(hudRoot, bridge\)/);
  assert.match(main, /osDefaultSettings\(osReducedMotion/);
  assert.match(main, /settings\.subscribe|createSettingsStore\(/);
  assert.match(main, /onContextChange/);
  assert.match(main, /document\.hidden/);
  assert.match(main, /hudHandle\?\.destroy\(\)/);
  const bridge = readFileSync(new URL("../src/app/hud-bridge.ts", import.meta.url), "utf8");
  assert.match(bridge, /now: \(\) => deps\.clock\.now\(\)/);
  const contract = readFileSync(new URL("../src/contracts/hud-bridge.ts", import.meta.url), "utf8");
  for (const marker of ["HudSnapshot", "HudEvent", "HudCommands", "HudBridge", "HudHandle", "ScreenMode", "TelegraphState", "FloaterSpec"]) {
    assert.match(contract, new RegExp(`export (interface|type) ${marker}\\b`));
  }
  assert.doesNotMatch(contract, /export declare function mountHud/);
});

test("HUD shell fixes B2/B3/B5 are wired (dev fixture mode, stage layering, wall-clock settings)", () => {
  const css = readFileSync(new URL("../src/styles/app.css", import.meta.url), "utf8");
  const hudZ = Number(css.match(/#hud-root\s*\{[^}]*z-index:\s*(\d+)/)?.[1] ?? Number.NaN);
  const stageZ = Number(css.match(/\.stage-layer\s*\{[^}]*z-index:\s*(\d+)/)?.[1] ?? Number.NaN);
  assert.ok(Number.isFinite(hudZ) && Number.isFinite(stageZ), "both layers declare a numeric z-index");
  assert.ok(stageZ > hudZ, `stage-layer (${stageZ}) must sit above #hud-root (${hudZ})`);

  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.match(main, /parseFixtureQuery\(search\)/);
  assert.match(main, /resolveFixtureMode\(/);
  assert.match(main, /import\.meta\.env\.DEV/);
  assert.match(main, /dataset\.plate/);
  assert.match(main, /loadHudFixture\(/);
  assert.match(main, /fixture\.clock\.nowMs/);
  assert.match(main, /if \(fixture\) \{/);
  assert.match(main, /clock\.advance\(ms\)/);
  assert.match(main, /advanceClock: \(ms: number\) =>/);
  assert.match(main, /defaults: baseSettings/);
  const settingsBlock = main.match(/createSettingsStore\(\{[\s\S]*?\}\);/)?.[0] ?? "";
  assert.ok(settingsBlock.length > 0);
  assert.doesNotMatch(settingsBlock, /now:\s*clock\.now/, "undo window must not use the pausable scene clock");

  const bridge = readFileSync(new URL("../src/app/hud-bridge.ts", import.meta.url), "utf8");
  assert.doesNotMatch(bridge, /@vite-ignore/);
  assert.match(bridge, /import\("\.\/hud-host"\)/);
  assert.match(bridge, /reportHudMountFailure/);
});
