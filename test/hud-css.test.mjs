import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";

const css = readFileSync(new URL("../src/hud/hud.css", import.meta.url), "utf8");
const hudDir = new URL("../src/hud/", import.meta.url);

test("HUD CSS keeps design-token, safe-area, scaling and accessibility hooks", () => {
  assert.match(css, /:root\s*\{[\s\S]*--sa-top:\s*max\(env\(safe-area-inset-top/);
  assert.match(css, /--sa-inline:\s*max\(env\(safe-area-inset-left/);
  assert.match(css, /--sa-bottom:\s*max\(env\(safe-area-inset-bottom/);
  const firstRootClose = css.indexOf("}", css.indexOf(":root"));
  const envMatches = [...css.matchAll(/env\(/g)].map((m) => m.index);
  assert.ok(envMatches.length === 4, "env() appears only in the three safe-area tokens (inline has left+right)");
  for (const index of envMatches) assert.ok(index < firstRootClose, "env() only appears in the :root safe-area block");

  for (const hook of [
    '#hud-root[data-text-scale="115"]',
    '#hud-root[data-text-scale="125"]',
    '#hud-root[data-text-scale="145"]',
    '#hud-root[data-reduced-motion="true"]',
    "#hud-root[data-high-contrast=\"true\"]",
    "@media (forced-colors: active)",
    "@media (prefers-reduced-motion: reduce)",
    "#hud-root[data-enemy-hp-patterns=\"true\"]",
    "#hud-root[data-colorblind]",
    "font-variant-numeric: tabular-nums",
    "contain: layout style paint",
    "outline: 3px solid Highlight",
  ]) {
    assert.ok(css.includes(hook), `missing CSS hook ${hook}`);
  }
});

test("HUD CSS is a static, budget-friendly stylesheet with transform/opacity-only motion", () => {
  for (const forbidden of ["backdrop-filter", "filter: blur", "mix-blend-mode", "@font-face", "@import", "url(http", "http://", "https://"]) {
    assert.equal(css.includes(forbidden), false, `forbidden CSS token: ${forbidden}`);
  }
  assert.equal(css.toLowerCase().includes("transition: all"), false);
  for (const match of css.matchAll(/transition:\s*([^;]+);/g)) {
    const value = match[1];
    assert.ok(
      !/\b(width|height|top|left|right|margin|padding|box-shadow|filter)\b/.test(value),
      `layout-property transition: ${value}`,
    );
  }
  for (const block of css.matchAll(/@keyframes\s+[^{]+\{([\s\S]*?)\n\}/g)) {
    const body = block[1];
    assert.ok(!/\b(width|height|top|left|right|margin|padding)\s*:/.test(body), "keyframes must animate transform/opacity only");
  }
  const gzipKb = gzipSync(Buffer.from(css)).length / 1024;
  assert.ok(gzipKb <= 20, `HUD CSS gzip ${gzipKb.toFixed(2)} KB exceeds 20 KB budget`);
});

test("HUD TypeScript never writes dynamic state through innerHTML", () => {
  const files = readdirSync(hudDir).filter((name) => name.endsWith(".ts"));
  assert.ok(files.length >= 8);
  for (const file of files) {
    const source = readFileSync(new URL(file, hudDir), "utf8");
    assert.equal(/\.innerHTML\s*=/.test(source), false, `${file} must render dynamic strings via textContent/DOM nodes`);
    assert.equal(source.includes("insertAdjacentHTML"), false, `${file} must not use insertAdjacentHTML`);
  }
});
