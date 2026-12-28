#!/usr/bin/env node
/**
 * Post-build PWA step: validates the manifest/icon set, checks that every
 * shell/static asset referenced by dist/index.html is covered by the precache
 * graph, then injects the precache list and a content-hash cache version into
 * dist/sw.js (copied from public/sw.js by Vite).
 *
 * Usage: node scripts/pwa/inject-sw.mjs [--dist <dir>]
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");

export const SW_VERSION_MARKER = 'const BUILD_VERSION = /* __SW_VERSION__ */ "dev";';
export const SW_PRECACHE_MARKER = 'const PRECACHE_URLS = /* __SW_PRECACHE__ */ [];';
export const SW_TEMPLATE_PATH = join(repoRoot, "public/sw.js");

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function collectPrecacheUrls(distDir) {
  const urls = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir).sort()) {
      const abs = join(dir, entry);
      const rel = relative(distDir, abs).split(sep).join("/");
      if (statSync(abs).isDirectory()) {
        if (rel === "spike") continue;
        walk(abs);
        continue;
      }
      if (rel === "sw.js" || rel.endsWith(".map") || entry === ".DS_Store") continue;
      urls.push(`./${rel}`);
    }
  };
  walk(distDir);
  return urls.sort();
}

export function computeBuildVersion(distDir, urls) {
  const hash = createHash("sha256");
  for (const url of urls) {
    const abs = join(distDir, ...url.replace(/^\.\//, "").split("/"));
    const contentHash = createHash("sha256").update(readFileSync(abs)).digest("hex");
    hash.update(`${url}\0${contentHash}\n`);
  }
  return hash.digest("hex").slice(0, 12);
}

export function injectServiceWorker(template, urls, version) {
  if (!template.includes(SW_VERSION_MARKER)) throw new Error("sw.js template is missing the __SW_VERSION__ marker");
  if (!template.includes(SW_PRECACHE_MARKER)) throw new Error("sw.js template is missing the __SW_PRECACHE__ marker");
  if (!/^[0-9a-f]{8,64}$/i.test(version)) throw new Error(`invalid SW build version: ${version}`);
  if (!Array.isArray(urls) || urls.length === 0) throw new Error("precache list must not be empty");
  return template
    .replace(SW_VERSION_MARKER, `const BUILD_VERSION = ${JSON.stringify(version)};`)
    .replace(SW_PRECACHE_MARKER, `const PRECACHE_URLS = ${JSON.stringify(urls, null, 2)};`);
}

export function rewriteServiceWorker({ distDir, templatePath = SW_TEMPLATE_PATH }) {
  const urls = collectPrecacheUrls(distDir);
  if (!urls.includes("./index.html")) throw new Error("dist is missing index.html; cannot build the app-shell precache");
  const version = computeBuildVersion(distDir, urls);
  const template = readFileSync(templatePath, "utf8");
  const output = injectServiceWorker(template, urls, version);
  writeFileSync(join(distDir, "sw.js"), output, "utf8");
  return { version, urls, cacheName: `towerrpg-shell-${version}` };
}

export function readPngSize(buffer) {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error("not a PNG file");
  if (buffer.toString("ascii", 12, 16) !== "IHDR") throw new Error("PNG is missing its IHDR chunk");
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

export function validatePwaAssets(distDir) {
  const errors = [];
  const manifestPath = join(distDir, "manifest.webmanifest");
  if (!existsSync(manifestPath)) errors.push("missing manifest.webmanifest");
  else {
    let manifest = null;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch (error) {
      errors.push(`manifest.webmanifest is not valid JSON: ${error.message}`);
    }
    if (manifest) {
      if (!manifest.name || !manifest.short_name) errors.push("manifest needs name and short_name");
      if (manifest.display !== "standalone") errors.push("manifest display must be standalone");
      if (manifest.theme_color !== "#0d1018") errors.push("manifest theme_color must be #0d1018");
      if (manifest.background_color !== "#0d1018") errors.push("manifest background_color must be #0d1018");
      if (!manifest.start_url || !manifest.scope) errors.push("manifest needs start_url and scope");
      const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
      const found = new Set();
      for (const icon of icons) {
        if (!icon || typeof icon.src !== "string") {
          errors.push("manifest icon entry needs a src");
          continue;
        }
        if (/^([a-z]+:)?\//i.test(icon.src)) errors.push(`icon src must be relative: ${icon.src}`);
        const iconPath = join(distDir, ...icon.src.replace(/^\.\//, "").split("/"));
        if (!existsSync(iconPath)) {
          errors.push(`missing icon file ${icon.src}`);
          continue;
        }
        let dimensions = null;
        try {
          dimensions = readPngSize(readFileSync(iconPath));
        } catch (error) {
          errors.push(`${icon.src}: ${error.message}`);
          continue;
        }
        const [w, h] = String(icon.sizes ?? "").split("x").map(Number);
        if (dimensions.width !== w || dimensions.height !== h) {
          errors.push(`${icon.src} is ${dimensions.width}x${dimensions.height} but declares ${icon.sizes}`);
        }
        if (icon.type !== "image/png") errors.push(`${icon.src} must declare type image/png`);
        const purposes = String(icon.purpose ?? "any").split(/\s+/);
        for (const purpose of purposes) {
          if (purpose !== "any" && purpose !== "maskable" && purpose !== "monochrome") errors.push(`${icon.src} has invalid purpose ${purpose}`);
          found.add(`${dimensions.width}x${dimensions.height}:${purpose}`);
        }
      }
      for (const required of ["192x192:any", "512x512:any", "192x192:maskable", "512x512:maskable"]) {
        if (!found.has(required)) errors.push(`manifest icons must cover ${required}`);
      }
    }
  }

  const indexPath = join(distDir, "index.html");
  if (!existsSync(indexPath)) errors.push("missing index.html");
  else {
    const html = readFileSync(indexPath, "utf8");
    if (!/<link[^>]+rel=["']manifest["'][^>]+href=["']\.\/manifest\.webmanifest["']|<link[^>]+href=["']\.\/manifest\.webmanifest["'][^>]+rel=["']manifest["']/.test(html)) {
      errors.push("index.html must link ./manifest.webmanifest");
    }
    if (!/<meta[^>]+name=["']theme-color["'][^>]+content=["']#0d1018["']/.test(html)) {
      errors.push("index.html must declare theme-color #0d1018");
    }
    if (!/<meta[^>]+name=["']apple-mobile-web-app-capable["'][^>]+content=["']yes["']/.test(html)) {
      errors.push("index.html must declare apple-mobile-web-app-capable");
    }
    if (!/<link[^>]+rel=["']apple-touch-icon["']/.test(html)) errors.push("index.html must link an apple-touch-icon");
    const precache = new Set(collectPrecacheUrls(distDir));
    const referenced = new Set();
    for (const match of html.matchAll(/(?:src|href)=["'](\.\/[^"'#?]+)/g)) referenced.add(match[1]);
    for (const ref of referenced) {
      const rel = ref.replace(/^\.\//, "");
      if (!existsSync(join(distDir, ...rel.split("/")))) errors.push(`index.html references missing file ${ref}`);
      if (!precache.has(ref)) errors.push(`index.html references ${ref} which is not in the SW precache`);
    }
    if (!referenced.has("./index.html") && !precache.has("./index.html")) errors.push("index.html is not in the SW precache");
  }

  if (!existsSync(join(distDir, "sw.js")) && !existsSync(SW_TEMPLATE_PATH)) errors.push("missing service worker template");
  return errors;
}

function main() {
  const args = process.argv.slice(2);
  const distIndex = args.indexOf("--dist");
  const distDir = resolve(distIndex >= 0 ? args[distIndex + 1] : join(repoRoot, "dist"));
  if (!existsSync(distDir)) {
    console.error(`inject-sw: dist directory not found: ${distDir}`);
    process.exitCode = 1;
    return;
  }
  const errors = validatePwaAssets(distDir);
  if (errors.length > 0) {
    console.error("inject-sw: PWA asset validation failed:");
    for (const error of errors) console.error(`  - ${error}`);
    process.exitCode = 1;
    return;
  }
  const result = rewriteServiceWorker({ distDir });
  console.log(`inject-sw: wrote dist/sw.js (${result.cacheName}, ${result.urls.length} precached files)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
