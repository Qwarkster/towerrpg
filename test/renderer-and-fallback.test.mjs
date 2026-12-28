import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("app shell is portrait-first with viewport meta and a WebGL2 fallback", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /name="viewport"/);
  assert.match(html, /class="app-shell" data-orientation="portrait"/);
  assert.match(html, /id="fallback-panel"/);
  assert.match(html, /id="stage-canvas"/);
  const css = readFileSync(new URL("../src/styles/app.css", import.meta.url), "utf8");
  assert.match(css, /max-width: 540px/);
  assert.match(css, /min-height: 48px/);
  assert.match(css, /prefers-reduced-motion/);
});

test("renderer module defaults to WebGL2 and opts into WebGPURenderer", () => {
  const source = readFileSync(new URL("../src/game/render/renderer.ts", import.meta.url), "utf8");
  assert.match(source, /new WebGLRenderer/);
  assert.match(source, /new WebGPURenderer\(\{ canvas, antialias: true, alpha: false, forceWebGL: false \}\)/);
  assert.match(source, /hasWebGL2Support/);
});
