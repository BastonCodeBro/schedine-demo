#!/usr/bin/env node
/**
 * Verifica statica del frontend CombiBet:
 * 1. Controlla sintassi JS (node --check) su tutti i moduli, admin.js, theme.js, sw.js e bundle concatenato
 * 2. Verifica che il bundle inizi con "const SB_URL" (contratto test_core.py) e che esbuild --minify funzioni se installato
 * 3. Controlla assenza di pattern vietati (sb.from(, eval(, document.write()
 * 4. Verifica che tutti gli ID statici passati a $("...") esistano in index.html o siano generati nei moduli JS
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const STATIC = path.join(ROOT, "schedine", "static");
const JS_DIR = path.join(STATIC, "js");

const parts = fs
  .readdirSync(JS_DIR)
  .filter((f) => f.endsWith(".js"))
  .sort()
  .map((f) => path.join(JS_DIR, f));

if (!parts.length) {
  console.error("FAIL: nessun file .js trovato in schedine/static/js/");
  process.exit(1);
}

// 1. Sintassi dei singoli file
const extraFiles = ["admin.js", "theme.js", "sw.js"]
  .map((f) => path.join(STATIC, f))
  .filter((p) => fs.existsSync(p));

for (const file of [...parts, ...extraFiles]) {
  execFileSync(process.execPath, ["--check", file], { stdio: "inherit" });
}

// 2. Concatenazione temporanea + check contratto SB_URL + esbuild opzionale
const bundle = parts.map((p) => fs.readFileSync(p, "utf8")).join("\n");
if (!bundle.startsWith("const SB_URL")) {
  console.error("FAIL: il bundle app.js deve iniziare con 'const SB_URL'");
  process.exit(1);
}

const tmpFile = path.join(os.tmpdir(), `combibet-check-${process.pid}.js`);
try {
  fs.writeFileSync(tmpFile, bundle, "utf8");
  execFileSync(process.execPath, ["--check", tmpFile], { stdio: "inherit" });

  // Minificazione opzionale con esbuild se presente nel PATH
  const esb = spawnSync(process.platform === "win32" ? "esbuild.cmd" : "esbuild", ["--loader=js", "--minify"], {
    input: bundle,
    encoding: "utf8",
    timeout: 20000,
  });
  if (esb.status === 0 && esb.stdout) {
    if (!esb.stdout.startsWith("const SB_URL")) {
      console.error("FAIL: output minificato esbuild non inizia con 'const SB_URL'");
      process.exit(1);
    }
    console.log(`OK: esbuild minify (${bundle.length} -> ${esb.stdout.length} bytes)`);
  }
} finally {
  if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
}

// 3. Pattern vietati su bundle e admin.js
const forbidden = [
  { re: /\bsb\.from\s*\(/, label: "sb.from(" },
  { re: /\beval\s*\(/, label: "eval(" },
  { re: /\bdocument\.write\s*\(/, label: "document.write(" },
];

for (const [name, content] of [
  ["app.js (bundle)", bundle],
  ["admin.js", fs.readFileSync(path.join(STATIC, "admin.js"), "utf8")],
]) {
  for (const { re, label } of forbidden) {
    if (re.test(content)) {
      console.error(`FAIL: pattern vietato '${label}' trovato in ${name}`);
      process.exit(1);
    }
  }
}

// 4. Verifica ID DOM $("...")
const html = fs.readFileSync(path.join(STATIC, "index.html"), "utf8");
const definedIds = new Set();
for (const src of [html, bundle]) {
  for (const m of src.matchAll(/\bid=["']([A-Za-z0-9_-]+)["']/g)) {
    definedIds.add(m[1]);
  }
}
for (const m of bundle.matchAll(/\btogHTML\(\s*["']([A-Za-z0-9_-]+)["']/g)) {
  definedIds.add(m[1]);
}
for (const m of bundle.matchAll(/\.id\s*=\s*["']([A-Za-z0-9_-]+)["']/g)) {
  definedIds.add(m[1]);
}

const missingIds = new Set();
for (const m of bundle.matchAll(/\$\(\s*["']([A-Za-z0-9_-]+)["']\s*\)/g)) {
  const id = m[1];
  if (!definedIds.has(id)) missingIds.add(id);
}

if (missingIds.size) {
  console.error("FAIL: ID DOM referenziati con $('...') ma non definiti:", [...missingIds].join(", "));
  process.exit(1);
}

// 5. Verifica assenza di schedine/static/app.js nel repo
if (fs.existsSync(path.join(STATIC, "app.js"))) {
  console.error("FAIL: schedine/static/app.js non deve esistere nel repo");
  process.exit(1);
}

console.log(`OK: check_frontend superato (${parts.length} moduli JS, ${definedIds.size} ID DOM verificati).`);
