/** Prova la funzione auth-password vera con Supabase, Brevo e HaveIBeenPwned finti.
 *  Si lancia dopo averla impacchettata (lo fa test.yml):
 *    npx esbuild@0.24.0 supabase/functions/auth-password/index.ts --bundle --format=esm --external:npm:* --outfile=X.mjs
 *    AUTH_PASSWORD_BUNDLE=X.mjs node --test tests/auth_password.test.mjs */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const TOKEN = "a".repeat(56), GOOD = "Cavallo-Blu-77-lampada";
let st;   // stato del finto Supabase, azzerato a ogni prova
const reset = (over = {}) => { st = { calls: [], mails: [], hits: {}, target: [], leaked: false, verify: 200, put: [200, {}], admin: null, token: 200, ...over }; };

const admin = {
  rpc: async (name, a) => {
    st.calls.push(name === "check_rate_limit" ? `limite ${a.p_bucket.split(":")[0]}` : name);
    if (name === "check_rate_limit") { const n = st.hits[a.p_bucket] = (st.hits[a.p_bucket] || 0) + 1; return { data: n <= a.p_limit, error: null }; }
    if (name === "password_recovery_target") return { data: st.target, error: null };
    return { data: null, error: null };
  },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { username: "Prova" } }) }) }) }),
  auth: { admin: {
    generateLink: async (a) => { st.calls.push(`link ${a.type}`); return { data: { properties: { hashed_token: TOKEN } }, error: null }; },
    updateUserById: async () => { st.calls.push("admin update"); return { error: st.admin }; },
  } },
};
const reply = (status, body) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.includes("pwnedpasswords")) {
    st.calls.push("hibp");
    const hex = Buffer.from(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(GOOD))).toString("hex").toUpperCase();
    return reply(200, st.leaked ? `${hex.slice(5)}:12` : "0000:1");
  }
  if (url.includes("brevo")) { const m = JSON.parse(init.body); st.mails.push(m); return reply(201, {}); }
  const p = url.split("/auth/v1")[1];
  st.calls.push(`${init.method} ${p}`);
  if (p === "/verify") return reply(st.verify, st.verify === 200 ? { access_token: "at", refresh_token: "rt", expires_in: 3600, user: { id: "u1", email: "a@example.com" } } : {});
  if (p === "/user") return reply(...st.put);
  if (p === "/token?grant_type=password") return reply(st.token, st.token === 200 ? { access_token: "at2", refresh_token: "rt2", expires_in: 3600, user: { id: "u1", email: "a@example.com" } } : {});
  return new Response(null, { status: 204 });
};
let handler; const background = [];
globalThis.Deno = {
  env: { get: (k) => ({ SUPABASE_URL: "https://prova.invalid", SUPABASE_SERVICE_ROLE_KEY: "service", BREVO_API_KEY: "chiave-finta-123", MAIL_FROM: "da@example.com" })[k] },
  serve: (h) => { handler = h; },
};
globalThis.EdgeRuntime = { waitUntil: (p) => background.push(p) };
globalThis.__finto = () => admin;

const src = fs.readFileSync(process.env.AUTH_PASSWORD_BUNDLE, "utf8")
  .replace(/import \{ createClient(?: as (\w+))? \} from "npm:@supabase\/supabase-js@2";/, (_, n) => `const ${n || "createClient"} = globalThis.__finto;`);
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "auth-password-")), "f.mjs");
fs.writeFileSync(file, src);
await import(pathToFileURL(file));

async function call(body, ip = "1.1.1.1") {
  const r = await handler(new Request("https://prova.invalid/", { method: "POST", headers: { "cf-connecting-ip": ip }, body: JSON.stringify(body) }));
  const out = { status: r.status, body: await r.json() };
  await Promise.all(background.splice(0));
  return out;
}

test("account con password: arriva il link giusto", async () => {
  reset({ target: [{ username: "Prova <b>", metodo: "password" }] });
  const r = await call({ action: "request", email: " A@Example.com " });
  assert.deepEqual(r, { status: 200, body: { ok: true } });
  assert.equal(st.mails.length, 1);
  assert.equal(st.mails[0].to[0].email, "a@example.com");
  assert.ok(st.mails[0].htmlContent.includes(`https://bastoncodebro.github.io/schedine-demo/?recupero=${TOKEN}`));
  assert.ok(!st.mails[0].htmlContent.includes("Prova <b>"), "il nickname va reso innocuo");
});

test("email sconosciuta: stessa risposta, nessuna email e nessun link", async () => {
  reset();
  assert.deepEqual(await call({ action: "request", email: "nessuno@example.com" }), { status: 200, body: { ok: true } });
  assert.equal(st.mails.length, 0);
  assert.ok(!st.calls.includes("link recovery") && !st.calls.includes("limite brevo"));
});

test("account Google: si ricorda il pulsante, senza creare link", async () => {
  reset({ target: [{ username: "Prova", metodo: "google" }] });
  await call({ action: "request", email: "g@example.com" });
  assert.match(st.mails[0].subject, /Google/);
  assert.ok(!st.calls.includes("link recovery") && !st.mails[0].htmlContent.includes("recupero="));
});

test("limiti: 5 richieste per indirizzo IP, 3 per email", async () => {
  reset();
  for (let i = 0; i < 5; i++) assert.equal((await call({ action: "request", email: `n${i}@example.com` }, "2.2.2.2")).status, 200);
  assert.equal((await call({ action: "request", email: "n9@example.com" }, "2.2.2.2")).status, 429);
  for (let i = 0; i < 3; i++) assert.equal((await call({ action: "request", email: "x@example.com" }, `3.3.3.${i}`)).status, 200);
  assert.equal((await call({ action: "request", email: "x@example.com" }, "3.3.3.9")).status, 429);
});

test("nuova password: cambia, chiude gli altri accessi, fa entrare e avvisa", async () => {
  reset();
  const r = await call({ action: "reset", token_hash: TOKEN, password: GOOD });
  assert.equal(r.status, 200);
  assert.equal(r.body.session.access_token, "at");
  assert.deepEqual(st.calls.filter((c) => /^(hibp|P)/.test(c)), ["hibp", "POST /verify", "PUT /user", "POST /logout?scope=others"]);
  assert.match(st.mails[0].subject, /cambiata/);
});

test("password non accettabile: il link non viene consumato", async () => {
  for (const [password, over] of [["corta", {}], ["è".repeat(40), {}], [GOOD, { leaked: true }]]) {
    reset(over);
    const r = await call({ action: "reset", token_hash: TOKEN, password });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, undefined);
    assert.ok(!st.calls.includes("POST /verify"));
  }
});

test("link scaduto o inventato: errore riconoscibile dal sito", async () => {
  reset({ verify: 403 });
  assert.equal((await call({ action: "reset", token_hash: TOKEN, password: GOOD })).body.code, "link");
  assert.ok(!st.calls.includes("PUT /user"));
  reset();
  assert.equal((await call({ action: "reset", token_hash: "../x", password: GOOD })).body.code, "link");
  assert.ok(!st.calls.includes("POST /verify"));
});

test("stessa password di prima: entra lo stesso; altri errori: secondo tentativo dal server con sessione nuova", async () => {
  reset({ put: [422, { error_code: "same_password" }] });
  const same = await call({ action: "reset", token_hash: TOKEN, password: GOOD });
  assert.equal(same.status, 200);
  assert.equal(same.body.session.access_token, "at");
  assert.ok(!st.calls.includes("admin update"));
  assert.ok(st.calls.includes("POST /logout?scope=others"));

  // admin.updateUserById chiude tutte le sessioni: bisogna aprire una sessione nuova, non restituire "at"
  reset({ put: [500, {}] });
  const adm = await call({ action: "reset", token_hash: TOKEN, password: GOOD });
  assert.equal(adm.status, 200);
  assert.equal(adm.body.session.access_token, "at2");
  assert.ok(st.calls.includes("admin update"));
  assert.ok(st.calls.includes("POST /token?grant_type=password"));
  assert.ok(!st.calls.includes("POST /logout?scope=others"));

  // se anche il nuovo accesso fallisce, niente sessione morta: si chiede di accedere
  reset({ put: [500, {}], token: 500 });
  const rel = await call({ action: "reset", token_hash: TOKEN, password: GOOD });
  assert.deepEqual(rel, { status: 200, body: { ok: true, relogin: true, email: "a@example.com" } });

  reset({ put: [500, {}], admin: { message: "no" } });
  const r = await call({ action: "reset", token_hash: TOKEN, password: GOOD });
  assert.equal(r.status, 502);
  assert.equal(r.body.session, undefined);
  assert.ok(st.calls.includes("POST /logout?scope=local"));
});

test("richieste senza senso", async () => {
  reset();
  assert.equal((await call({ action: "request", email: "non-una-email" })).status, 400);
  assert.equal((await call(null)).status, 400);
  assert.equal((await call({ action: "altro" })).status, 400);
});
