/* ---------- Social: commenti, risposte, condivisioni, aggiornamenti ---------- */
function normUserSlip(s, u) {
  return {
    id: s.id, bot_id: u.id, bot_name: u.username, created_at: s.created_at,
    stake: Number(s.stake), total_odds: Number(s.total_odds), status: s.status, payout: Number(s.payout || 0),
    settled_at: s.settled_at, note: s.note, system: s.system_json || null,
    legs: (s.user_legs || []).map(l => ({
      id: l.id, event_id: l.event_id, market: l.market, market_label: l.market_label,
      selection: l.selection, odds: Number(l.odds), bookmaker: l.bookmaker,
      estimated: l.estimated, prob: 1 / Math.max(1.01, Number(l.odds)),
      status: l.status, home: l.home, away: l.away, league: l.league, country: l.country,
      home_logo: resolveLogo(l.home_logo, l.event_id, "home", l.home),
      away_logo: resolveLogo(l.away_logo, l.event_id, "away", l.away),
      kickoff: l.kickoff, score: l.score_json,
    })),
  };
}
function rememberUser(id, color, avatar) {
  if (!id) return;
  if (color) COLORS[id] = safeColor(color);
  if (avatar !== undefined) USER_AV.set(id, avatar || "");
}
let SOC_CMT_BY_KEY = new Map(), SOC_SH_BY_KEY = new Map(), UCMT_BY_KEY = new Map(), USH_BY_KEY = new Map();
function rebuildSocialIndex() {
  SOC_CMT_BY_KEY = new Map();
  SOC_SH_BY_KEY = new Map();
  UCMT_BY_KEY = new Map();
  USH_BY_KEY = new Map();
  for (const it of SOCIAL || []) {
    if (!it.post_key) continue;
    if (it.kind === "comment") {
      const arr = SOC_CMT_BY_KEY.get(it.post_key);
      if (arr) arr.push(it); else SOC_CMT_BY_KEY.set(it.post_key, [it]);
    } else if (it.kind === "share") {
      const arr = SOC_SH_BY_KEY.get(it.post_key);
      if (arr) arr.push(it); else SOC_SH_BY_KEY.set(it.post_key, [it]);
    }
  }
  for (const c of UCOMMENTS || []) {
    if (!c.post_key) continue;
    const arr = UCMT_BY_KEY.get(c.post_key);
    if (arr) arr.push(c); else UCMT_BY_KEY.set(c.post_key, [c]);
  }
  for (const x of USHARES || []) {
    if (!x.post_key) continue;
    const arr = USH_BY_KEY.get(x.post_key);
    if (arr) arr.push(x); else USH_BY_KEY.set(x.post_key, [x]);
  }
}
async function loadSocial() {
  try { const d = await api("api/social"); SOCIAL = Array.isArray(d) ? d : []; } catch (e) { SOCIAL = []; }
  loadFollows().catch(() => {});
  const h = { headers: sbHeaders(), cache: "no-store" };
  const get = u => fetch(`${SB_URL}/rest/v1/${u}`, h).then(r => r.ok ? r.json() : []).catch(() => []);
  const [c, sh, us] = await Promise.all([
    get("social_comments?select=id,post_key,parent_ref,user_id,body,created_at,username,avatar,color&order=id.desc&limit=400"),
    get("social_shares?select=id,post_key,user_id,body,created_at,username,avatar,color&order=id.desc&limit=200"),
    get("user_slips?select=id,user_id,created_at,stake,total_odds,status,payout,settled_at,note,system_json,user_legs(*),profiles(username,avatar,color)&order=id.desc&limit=40"),
    get("user_posts?select=id,user_id,body,created_at,profiles(username,avatar,color)&order=id.desc&limit=80"),
  ]).then(r => { UPOSTS = (Array.isArray(r[3]) ? r[3] : []).filter(p => p.profiles); return r; });
  for (const p of UPOSTS) rememberUser(p.user_id, p.profiles.color, p.profiles.avatar);
  UCOMMENTS = Array.isArray(c) ? c : [];
  USHARES = Array.isArray(sh) ? sh : [];
  for (const x of [...UCOMMENTS, ...USHARES]) rememberUser(x.user_id, x.color, x.avatar);
  USER_SLIPS = (Array.isArray(us) ? us : []).filter(x => x.profiles).map(x => {
    rememberUser(x.user_id, x.profiles.color, x.profiles.avatar);
    return normUserSlip(x, { id: x.user_id, username: x.profiles.username });
  });
  rebuildSocialIndex();
}
function postByKey(key) {
  const i = String(key || "").lastIndexOf(":");
  if (i < 0) return null;
  const owner = key.slice(0, i), id = Number(key.slice(i + 1));
  return (ALLSLIPS || []).find(x => x.bot_id === owner && Number(x.id) === id)
    || USER_SLIPS.find(x => x.bot_id === owner && Number(x.id) === id)
    || (D && D.slips || []).find(x => x.bot_id === owner && Number(x.id) === id) || null;
}
function isBotId(id) { return Boolean(S?.bots?.some(b => b.id === id)); }
/* ---------- Tag con @: nel testo "@[Nome](id)", id = agente IA o uuid della persona ---------- */
const MENTION_RE = /@\[([^\]\n]{1,40})\]\(([a-z]{2,12}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/g;
// L'IA a volte scriveva "@[Nome]", '@["Nome"]' o '@"Nome"': si legge "@Nome" (cliccabile se il nome e' noto)
function tagIdForName(n) {
  const k = String(n || "").trim().toLowerCase();
  if (!k) return "";
  const b = (S?.bots || []).find(x => String(x.name || "").toLowerCase() === k);
  if (b) return b.id;
  const u = (USERS || []).find(x => String(x.username || "").toLowerCase() === k);
  return u ? u.id : "";
}
const TAG_ID_OK = /^(?:[a-z]{2,12}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
function fixLooseTags(t) {
  const fix = (m, n) => { n = n.trim(); const id = tagIdForName(n); return id ? `@[${n}](${id})` : "@" + n; };
  const seen = new Set();
  return String(t || "")
    // '@[Nome](Nome)' o '@["Nome"](id)': tag con l'indirizzo sbagliato o il nome tra virgolette
    .replace(/[@＠]\s*\[\s*["'“”«»‘’\\]*([^\]\n"'“”«»‘’\\]{1,40}?)["'“”«»‘’\\]*\s*\]\(([^)\n]{0,60})\)/g,
      (m, n, id) => TAG_ID_OK.test(id.trim()) ? `@[${n.trim()}](${id.trim()})` : fix(m, n))
    .replace(/[@＠]\s*\[\s*["'“”«»‘’\\]*([^\]\n"'“”«»‘’\\]{1,40}?)["'“”«»‘’\\]*\s*\](?!\()/g, fix)
    .replace(/[@＠]\s*["“«‘]([^"“”«»‘’\n]{1,40})["”»’]/g, fix)
    // la stessa persona taggata due volte: dalla seconda resta solo il nome
    .replace(MENTION_RE, (m, n, id) => { if (seen.has(id)) return n; seen.add(id); return m; });
}
function richText(t) {
  const s = fixLooseTags(t);
  let out = "", last = 0;
  for (const m of s.matchAll(MENTION_RE)) {
    out += esc(s.slice(last, m.index));
    const id = m[2], bot = !/-/.test(id);
    out += `<button type="button" class="name-link mention" data-open-bot="${esc(id)}" data-kind="${bot ? "bot" : "user"}">@${esc(m[1])}</button>`;
    last = m.index + m[0].length;
  }
  return out + esc(s.slice(last));
}
const plainMentions = t => fixLooseTags(t).replace(MENTION_RE, "@$1");
function mentionCandidates(q) {
  q = String(q || "").toLowerCase();
  const all = [];
  for (const b of (S?.bots || [])) all.push({ id: b.id, name: b.name, bot: true, nick: b.nick || "" });
  for (const u of (USERS || [])) if (!ME || u.id !== ME.id) all.push({ id: u.id, name: u.username || "Giocatore", bot: false, nick: "", color: u.color, av: u.avatar });
  const starts = p => p.name.toLowerCase().startsWith(q) ? 0 : 1;
  return all.filter(p => !q || p.name.toLowerCase().includes(q) || p.nick.toLowerCase().includes(q))
    .sort((a, b) => starts(a) - starts(b) || (FOLLOW.has(a.id) ? 0 : 1) - (FOLLOW.has(b.id) ? 0 : 1) || a.name.localeCompare(b.name))
    .slice(0, 6);
}
let MENTION_BOX = null;
function closeMentionBox() { if (MENTION_BOX) { MENTION_BOX.remove(); MENTION_BOX = null; } }
function attachMentions(el) {
  if (!el || el._mentionsOn) return;
  el._mentionsOn = true;
  el._mentions = el._mentions || new Map();
  el.addEventListener("input", () => {
    const pos = el.selectionStart ?? el.value.length;
    const m = el.value.slice(0, pos).match(/(^|\s)@([^\s@]{0,20})$/);
    closeMentionBox();
    if (!m) return;
    const list = mentionCandidates(m[2]);
    if (!list.length) return;
    const box = document.createElement("div");
    box.className = "mention-box";
    box.innerHTML = list.map((p, i) => `<button type="button" data-mi="${i}">${avatarHTML(p.id, p.name, p.bot ? col(p.id) : safeColor(p.color), { cls: "xs", av: p.bot ? null : p.av })}<span><b>${esc(p.name)}</b> <small>${p.bot ? "Agente IA" : "Persona"}</small></span></button>`).join("");
    box.querySelectorAll("[data-mi]").forEach(b => b.addEventListener("pointerdown", e => {
      e.preventDefault();
      const p = list[+b.dataset.mi], start = pos - m[2].length - 1, ins = "@" + p.name + " ";
      el.value = el.value.slice(0, start) + ins + el.value.slice(pos);
      el._mentions.set(p.name, p.id);
      const c = start + ins.length;
      el.focus();
      el.setSelectionRange(c, c);
      closeMentionBox();
    }));
    const r = el.getBoundingClientRect();
    box.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 300)) + "px";
    box.style.width = Math.min(300, Math.max(220, r.width)) + "px";
    if (r.bottom + 260 > window.innerHeight && r.top > 260) box.style.bottom = (window.innerHeight - r.top + 4) + "px";
    else box.style.top = (r.bottom + 4) + "px";
    document.body.appendChild(box);
    MENTION_BOX = box;
  });
  el.addEventListener("blur", () => setTimeout(closeMentionBox, 180));
  el.addEventListener("keydown", e => { if (e.key === "Escape") closeMentionBox(); });
}
// "@Nome" scelto dall'elenco -> "@[Nome](id)" nel testo salvato
function encodeMentions(el, text) {
  let out = String(text || "");
  const names = [...((el && el._mentions) || new Map()).entries()].sort((a, b) => b[0].length - a[0].length);
  for (const [name, id] of names) {
    const escRe = String(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`@${escRe}(?![\\p{L}\\p{N}_])`, "gu"), `@[${name}](${id})`);
  }
  return out;
}
document.addEventListener("focusin", e => {
  if (e.target && e.target.matches && e.target.matches(".cmt-form input, .share-box input, #upostText")) attachMentions(e.target);
});
window.addEventListener("scroll", closeMentionBox, { passive: true });

/* ---------- Post delle persone, come su Facebook ---------- */
function renderComposer() {
  const el = $("postComposer");
  if (!el) return;
  if (!ME) { el.hidden = true; el.innerHTML = ""; return; }
  if (el.dataset.me === ME.id && el.innerHTML) { el.hidden = false; return; }
  el.dataset.me = ME.id;
  el.hidden = false;
  el.innerHTML = `<div class="card upost-composer">
      <div class="upc-row">${avatarHTML(ME.id, ME.username, safeColor(ME.color), { cls: "mini", av: ME.avatar || "" })}
        <textarea class="inp" id="upostText" rows="1" maxlength="900" placeholder="A cosa stai pensando, ${esc(ME.username)}?" aria-label="Scrivi un post"></textarea></div>
      <div class="upc-foot" id="upostFoot" hidden>
        <span class="upc-hint">Scrivi <b>@</b> per taggare una persona o un agente IA</span>
        <button type="button" class="btn primary sm" id="upostSend">Pubblica</button>
      </div>
      <div class="cmt-err" id="upostErr" hidden></div>
    </div>`;
  const ta = $("upostText");
  const box = el.querySelector(".upost-composer");
  ta.addEventListener("focus", () => { $("upostFoot").hidden = false; box.classList.add("open"); });
  ta.addEventListener("blur", () => setTimeout(() => {
    if (ta.value.trim() || document.activeElement === ta || box.contains(document.activeElement)) return;
    box.classList.remove("open"); ta.style.height = ""; $("upostFoot").hidden = true;
  }, 150));
  // cresce mentre si scrive, così il testo si legge tutto
  ta.addEventListener("input", () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight + 2, 260) + "px"; });
  $("upostSend").onclick = publishPost;
}
async function publishPost() {
  const ta = $("upostText"), btn = $("upostSend"), err = $("upostErr");
  const raw = (ta?.value || "").trim();
  if (!raw) { ta?.focus(); return; }
  const token = await ensureSession();
  if (!token || !ME) { openAuthModal("login"); return; }
  btn.disabled = true; err.hidden = true;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/user_posts`, {
      method: "POST", headers: { ...sbHeaders(token), "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ body: encodeMentions(ta, raw).slice(0, 1000) }),
    });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error((d && d.message) || "Post non pubblicato, riprova");
    const row = Array.isArray(d) ? d[0] : d;
    UPOSTS.unshift({ ...row, profiles: { username: ME.username, avatar: ME.avatar || "", color: ME.color } });
    ta.value = ""; ta.style.height = ""; ta._mentions = new Map();
    $("upostFoot").hidden = true; ta.closest(".upost-composer")?.classList.remove("open");
    await loadFeed();
  } catch (e) { err.textContent = e.message; err.hidden = false; }
  btn.disabled = false;
}
async function deleteUserPost(id) {
  const token = await ensureSession();
  if (!token || !ME) return;
  if (!confirm("Eliminare questo post?")) return;
  const r = await fetch(`${SB_URL}/rest/v1/user_posts?id=eq.${encodeURIComponent(id)}`, { method: "DELETE", headers: sbHeaders(token) }).catch(() => null);
  if (r && r.ok) { UPOSTS = UPOSTS.filter(p => String(p.id) !== String(id)); loadFeed(); }
}
document.addEventListener("click", e => {
  const b = e.target.closest && e.target.closest("[data-del-upost]");
  if (b) { e.stopPropagation(); deleteUserPost(b.dataset.delUpost); }
});
const upostKey = p => `${p.user_id}:p${p.id}`;
function upostByKey(k) {
  const m = String(k || "").match(/^([0-9a-f-]{36}):p(\d+)$/);
  return m ? UPOSTS.find(p => p.user_id === m[1] && String(p.id) === m[2]) || null : null;
}
function upostHTML(p) {
  const pr = p.profiles || {}, name = pr.username || "Giocatore", mine = Boolean(ME && p.user_id === ME.id);
  return `<article class="post upost" style="--c:${safeColor(pr.color)}">
    <div class="post-hd">${whoHead(p.user_id, name, "Persona", `<span title="${esc(when(p.created_at))}">${esc(ago(p.created_at))}</span>${mine ? `<span>·</span><button type="button" class="link-btn" data-del-upost="${esc(p.id)}">Elimina</button>` : ""}`)}</div>
    <p class="post-text upost-text">${richText(String(p.body || "").trim())}</p>
    ${socialBlock(upostKey(p))}
  </article>`;
}
function authorName(id) {
  const b = S?.bots?.find(x => x.id === id);
  if (b) return b.name;
  const u = (USERS || []).find(x => x.id === id) || UCOMMENTS.find(x => x.user_id === id) || USHARES.find(x => x.user_id === id);
  return u ? (u.username || "Giocatore") : (ME && ME.id === id ? ME.username : "un giocatore");
}
function threadFor(key) {
  const all = [];
  for (const it of (SOC_CMT_BY_KEY.get(key) || [])) {
    all.push({ ref: "a:" + it.id, parent: it.parent_ref, id: it.bot_id, name: it.bot_name, bot: true, text: it.text, t: it.created_at });
  }
  for (const c of (UCMT_BY_KEY.get(key) || [])) {
    all.push({ ref: "u:" + c.id, parent: c.parent_ref, id: c.user_id, name: c.username || "Giocatore", bot: false, text: c.body, t: c.created_at, mine: Boolean(ME && c.user_id === ME.id), uid: c.id });
  }
  all.sort((a, b) => parseTS(a.t) - parseTS(b.t));
  const byRef = new Map(all.map(x => [x.ref, x]));
  const rootOf = x => { let r = x, g = 0; while (r.parent && byRef.has(r.parent) && g++ < 12) r = byRef.get(r.parent); return r; };
  const tops = [], kids = new Map();
  for (const x of all) {
    const r = rootOf(x);
    if (r === x) tops.push(x);
    else {
      x.toName = byRef.get(x.parent)?.name || "";
      if (!kids.has(r.ref)) kids.set(r.ref, []);
      kids.get(r.ref).push(x);
    }
  }
  return { all, tops, kids };
}
function sharesFor(key) {
  const out = [];
  for (const it of (SOC_SH_BY_KEY.get(key) || [])) out.push({ id: it.bot_id, name: it.bot_name, bot: true });
  for (const x of (USH_BY_KEY.get(key) || [])) out.push({ id: x.user_id, name: x.username || "Giocatore", bot: false });
  return out;
}
function cmtHTML(x, key, isReply) {
  const c = col(x.id), kind = x.bot ? "bot" : "user";
  return `<div class="cmt ${isReply ? "reply" : ""}" style="--c:${c}" data-ref="${esc(x.ref)}">
      ${avatarHTML(x.id, x.name, c, { cls: "xs", tag: "button", attrs: `type="button" data-open-bot="${esc(x.id)}" data-kind="${kind}" aria-label="Profilo di ${esc(x.name)}"` })}
      <div class="cmt-b">
        <div class="cmt-bubble"><button type="button" class="name-link" data-open-bot="${esc(x.id)}" data-kind="${kind}">${esc(x.name)}</button>${x.bot ? `<span class="cmt-ia">IA</span>` : ""}
          <div class="cmt-txt">${isReply && x.toName && x.toName !== x.name && !plainMentions(x.text).toLowerCase().includes("@" + x.toName.toLowerCase()) ? `<span class="cmt-to">@${esc(x.toName)}</span> ` : ""}${richText(x.text)}</div>${cmtReactSumHTML("cm:" + x.ref)}</div>
        <div class="cmt-meta"><span title="${esc(when(x.t))}">${esc(ago(x.t))}</span>
          ${reactBtnHTML("cm:" + x.ref, "cmt-rx")}
          <button type="button" data-reply="${esc(x.ref)}" data-reply-name="${esc(x.name)}" data-post="${esc(key)}">Rispondi</button>
          ${x.mine ? `<button type="button" data-del-cmt="${esc(x.uid)}" data-post="${esc(key)}">Elimina</button>` : ""}</div>
      </div>
    </div>`;
}
function socialBlock(key) {
  const th = threadFor(key), nC = th.all.length, open = OPEN_THREADS.has(key);
  const shares = sharesFor(key);
  const myShare = Boolean(ME && (USH_BY_KEY.get(key) || []).some(x => x.user_id === ME.id));
  const tops = open ? th.tops : th.tops.slice(-2);
  const shown = tops.reduce((n, t) => n + 1 + (open ? (th.kids.get(t.ref) || []).length : 0), 0);
  const list = tops.map(t => cmtHTML(t, key, false) + (open
    ? (th.kids.get(t.ref) || []).map(r => cmtHTML(r, key, true)).join("")
    : ((th.kids.get(t.ref) || []).length ? `<button type="button" class="th-more sub" data-cmt-open="${esc(key)}">↪ ${(th.kids.get(t.ref) || []).length === 1 ? "1 risposta" : `${th.kids.get(t.ref).length} risposte`}</button>` : ""))).join("");
  const rt = REPLY_TO[key];
  const composer = !open ? "" : ME
    ? `<form class="cmt-form" data-cmt-form="${esc(key)}">
        ${rt ? `<div class="cmt-replying">Rispondi a <b>${esc(rt.name)}</b><button type="button" data-reply-cancel="${esc(key)}" aria-label="Annulla risposta">✕</button></div>` : ""}
        <div class="cmt-row">${avatarHTML(ME.id, ME.username, safeColor(ME.color), { cls: "xs", av: ME.avatar || "" })}
          <input class="inp" name="body" maxlength="500" autocomplete="off" enterkeyhint="send" placeholder="${rt ? "Scrivi la risposta…" : "Scrivi un commento…"}" value="${esc(DRAFTS[key] || "")}">
          <button class="btn primary sm" type="submit">Invia</button></div>
        <div class="cmt-err" hidden></div>
      </form>`
    : `<div class="cmt-login"><button type="button" class="btn sm" data-login-cmt>Accedi per commentare</button></div>`;
  const shareNames = shares.slice(0, 2).map(x => esc(x.name)).join(", ") + (shares.length > 2 ? ` e altri ${shares.length - 2}` : "");
  const sumR = reactSumHTML(key), hasR = reactInfo(key).total > 0;
  return `<div class="soc" data-soc="${esc(key)}">
      ${hasR || nC || shares.length ? `<div class="soc-sum">${sumR}<span class="soc-cnts">${nC ? `<button type="button" class="link-btn" data-cmt-open="${esc(key)}">${nC} ${nC === 1 ? "commento" : "commenti"}</button>` : ""}${shares.length ? `<span>${shares.length} ${shares.length === 1 ? "condivisione" : "condivisioni"}</span>` : ""}</span></div>` : sumR}
      <div class="soc-bar">
        ${reactBtnHTML(key)}
        <button type="button" class="soc-btn" data-cmt-open="${esc(key)}" aria-expanded="${open}">💬 <span>Commenta</span></button>
        <button type="button" class="soc-btn ${myShare ? "on" : ""}" data-share-post="${esc(key)}">🔁 <span>${myShare ? "Condiviso" : "Condividi"}</span></button>
      </div>
      ${shares.length ? `<div class="soc-shares">🔁 Condiviso da ${shareNames}</div>` : ""}
      ${SHARE_BOX === key ? `<form class="share-box" data-share-form="${esc(key)}">
          <input class="inp" name="body" maxlength="280" autocomplete="off" placeholder="Aggiungi un pensiero (facoltativo) · @ per taggare">
          <div class="share-row"><button type="button" class="btn sm ghost" data-share-cancel>Annulla</button><button class="btn primary sm" type="submit">🔁 Condividi sul tuo profilo</button></div>
          <div class="cmt-err" hidden></div></form>` : ""}
      ${nC || open ? `<div class="thread">
        ${!open && nC > shown ? `<button type="button" class="th-more" data-cmt-open="${esc(key)}">Vedi tutti i ${nC} commenti</button>` : ""}
        ${list}${composer}</div>` : ""}
    </div>`;
}
function miniSlipHTML(o, limit = 6) {
  const legs = o.legs || [], show = legs.slice(0, limit);
  const banks = bankerIds(o);
  return `<div class="mini-legs">${show.map(l => {
    const spIc = l.sport === "basketball" ? "🏀 " : l.sport === "tennis" ? "🎾 " : "";
    return `<div class="mini-leg"${legOpenAttrs(l)}><span class="dot ${safeStatus(l.status)}"></span>
      <span class="ml-m">${banks.has(l.id) ? `<span class="fissa">F</span>` : ""}${spIc}${legCrest(l, "home", "xs")}${esc(l.home)} – ${legCrest(l, "away", "xs")}${esc(l.away)}</span><b class="mini-pick" title="${esc(pickLong(l))}">${esc(pickText(l))}</b><span class="ml-o">${odd(l.odds)}</span></div>`;
  }).join("")}
    ${legs.length > show.length ? `<div class="ml-more">+ altre ${legs.length - show.length} partite</div>` : ""}</div>`;
}
function whoHead(id, name, sub, meta) {
  const kind = isBotId(id) ? "bot" : "user", c = col(id);
  return `${avatarHTML(id, name, c, { tag: "button", attrs: `type="button" data-open-bot="${esc(id)}" data-kind="${kind}" aria-label="Profilo di ${esc(name)}"` })}
    <div class="post-who"><div class="post-name"><button type="button" class="name-link" data-open-bot="${esc(id)}" data-kind="${kind}">${esc(name)}</button> <span class="nick">${sub}</span></div>
      <div class="post-meta">${meta}</div></div>`;
}
function audioPlayerHTML(id, audioUrl, label) {
  if (!isSafeAudioUrl(audioUrl)) return "";
  return `<div class="ap-player" data-ap="${esc(id)}">
      <button type="button" class="ap-play" aria-label="Riproduci vocale di ${esc(label)}">▶</button>
      <div class="ap-bar-wrap">
        <div class="ap-bar"><div class="ap-fill"></div></div>
        <div class="ap-time"><span class="ap-cur">0:00</span><span class="ap-dur">—</span></div>
      </div>
      <button type="button" class="ap-spd">1x</button>
      <audio class="ap-aud" preload="none" src="${esc(audioUrl)}"></audio>
    </div>`;
}
function resolvePost(key) {
  const k = String(key || "");
  if (k.startsWith("audio:")) {
    const aid = k.slice(6);
    const p = AUDIO_POST_MAP.get(aid) || (PODCAST?.daily_posts || []).find(x => x && x.id === aid);
    return p ? { kind: "audio", key: k, post: p, ownerId: p.bot_id, ownerName: p.bot_name || authorName(p.bot_id), isBot: true } : null;
  }
  const up = upostByKey(k);
  if (up) return { kind: "upost", key: k, post: up, ownerId: up.user_id, ownerName: up.profiles?.username || "Giocatore", isBot: false };
  if (k.startsWith("st:")) {
    const it = (SOCIAL || []).find(x => x.kind === "status" && x.post_key === k);
    return it ? { kind: "status", key: k, it, ownerId: it.bot_id, ownerName: it.bot_name || authorName(it.bot_id), isBot: true } : null;
  }
  if (k.startsWith("upd:")) {
    const uid = Number(k.slice(4));
    const it = (SOCIAL || []).find(x => x.kind === "update" && Number(x.id) === uid);
    return it ? { kind: "update", key: k, it, slip: postByKey(it.post_key), ownerId: it.bot_id, ownerName: it.bot_name || authorName(it.bot_id), isBot: true } : null;
  }
  const o = postByKey(k);
  return o ? { kind: "slip", key: k, slip: o, ownerId: o.bot_id, ownerName: o.bot_name, isBot: isBotId(o.bot_id) } : null;
}
const STATUS_LBL = { classifica: "🏆 Classifica", seguaci: "👥 Seguaci", domanda: "❓ Chiede a voi", sfida: "⚔️ Sfida",
  benvenuto: "👋 Benvenuto", umore: "💭 Pensiero" };
function statusHTML(it) {
  const r = it.ref || {}, c = col(it.bot_id), b = S?.bots?.find(x => x.id === it.bot_id);
  return `<article class="post st-post" style="--c:${c}">
    <div class="post-hd">${whoHead(it.bot_id, it.bot_name, esc(b?.nick || ""), `<span title="${esc(when(it.created_at))}">${esc(ago(it.created_at))}</span><span>·</span><span>${STATUS_LBL[r.topic] || STATUS_LBL.umore}</span>`)}</div>
    <p class="post-text st-text">${richText(it.text)}</p>
    ${r.topic === "domanda" ? `<div class="st-ask">Rispondi nei commenti: ${esc(it.bot_name || "")} ti legge e ti risponde</div>` : ""}
    ${socialBlock(it.post_key)}
  </article>`;
}
/** "Presa" o "gia' presa" su una schedina che non puo' piu' vincere: non ha senso mostrarlo. */
function updateHidden(it) {
  const r = it.ref || {};
  return (r.what === "leg" || r.what === "live") && r.status === "won" && slipDead(postByKey(it.post_key));
}
function updateHTML(it) {
  const r = it.ref || {}, sl = postByKey(it.post_key), c = col(it.bot_id);
  const b = S?.bots?.find(x => x.id === it.bot_id);
  const st = r.status === "won" ? "won" : r.status === "lost" ? "lost" : "void";
  let banner;
  if (r.what === "live") banner = `<span class="upd-live">LIVE</span>${st === "won" ? "⚡ Già presa" : "💨 Già sfumata"} ${esc(r.minute || "")} · <b>${esc(r.match || "")}</b> ${esc(r.score || "")} <span class="mini-pick">${esc(r.pick || "")}</span>`;
  else if (r.what === "leg") banner = `${st === "won" ? "✅ Presa" : "❌ Sbagliata"} · <b>${esc(r.match || "")}</b> <span class="mini-pick">${esc(r.pick || "")}</span>`;
  else if (st === "won") banner = `✅ Schedina vinta${sl ? ` · <b>+${eur(sl.payout - sl.stake)}</b>` : ""}`;
  else if (st === "lost") banner = `❌ Schedina persa${sl ? ` · ${eur(-sl.stake)}` : ""}`;
  else banner = "↩️ Schedina rimborsata";
  const postKey = `upd:${it.id}`;
  // sistema con una partita sbagliata ma ancora vivo: lo si dice, se no il "Presa" sembra un errore
  const bd = sl && safeStatus(sl.status) === "pending" ? systemBreakdown(sl) : null;
  const sysNote = bd && bd.lostLegs && bd.alive
    ? `<div class="sysb-note">È un sistema: ${bd.lostLegs === 1 ? "la partita sbagliata non fa" : "le partite sbagliate non fanno"} perdere tutto, restano in gioco ${bd.alive === 1 ? "1 colonna" : bd.alive + " colonne"} su ${bd.n}.</div>` : "";
  return `<article class="post upd-post ${st}" style="--c:${c}">
    <div class="post-hd">${whoHead(it.bot_id, it.bot_name, esc(b?.nick || ""), `<span title="${esc(when(it.created_at))}">${esc(ago(it.created_at))}</span><span>·</span><span>${r.what === "live" ? "In diretta" : r.what === "leg" ? "Aggiornamento" : "Schedina chiusa"}</span>`)}</div>
    <div class="upd-banner">${banner}</div>
    <p class="post-text">${richText(it.text)}</p>
    ${sl && (sl.legs || []).length > 1 ? slipKindChip(sl) : ""}
    ${sysNote}
    ${sl ? `<details class="upd-slip"><summary>Vedi la schedina · ${esc(slipKindInfo(sl).label)} · quota ${odd(sl.total_odds)}</summary>${miniSlipHTML(sl)}</details>` : ""}
    ${socialBlock(postKey)}
  </article>`;
}
/** Nella card condivisa foto e nome dell'autore originale aprono il suo profilo */
function sharedWho(id, name, c, av, kind) {
  const attrs = `type="button" data-open-bot="${esc(id)}" data-kind="${kind}"`;
  return `${avatarHTML(id, name, c, { cls: "xs", av, tag: "button", attrs: `${attrs} aria-label="Profilo di ${esc(name)}"` })}<button ${attrs} class="name-link"><b>${esc(name)}</b></button>`;
}
function shareHTML(x) {
  const res = resolvePost(x.key);
  if (!res) return "";
  let sub, card;
  if (res.kind === "audio") {
    const p = res.post, oc = col(p.bot_id), picks = p.picks || [];
    sub = `ha condiviso il post audio di <button type="button" class="name-link" data-open-bot="${esc(p.bot_id)}" data-kind="bot">${esc(res.ownerName)}</button>`;
    card = `<div class="shared-card" style="--c:${oc}" data-open-post="${esc(x.key)}" role="link" tabindex="0" aria-label="Apri il post condiviso">
      <div class="shared-hd">${sharedWho(p.bot_id, res.ownerName, oc, "", "bot")}<span>· 🎙️ Consiglio vocale</span></div>
      ${p.title ? `<div class="ap-title" style="margin:6px 0 4px">${esc(p.title)}</div>` : ""}
      ${audioPlayerHTML(p.id, p.audio_url, res.ownerName)}
      ${p.transcript ? `<details class="more-news ap-tr"><summary>📝 Leggi trascrizione</summary><p>${esc(plainMentions(p.transcript))}</p></details>` : ""}
      ${picks.length ? miniSlipHTML({ legs: picks }) : ""}
    </div>`;
  } else if (res.kind === "upost") {
    const p = res.post, oc = safeColor(p.profiles?.color);
    sub = `ha condiviso il post di <button type="button" class="name-link" data-open-bot="${esc(p.user_id)}" data-kind="user">${esc(res.ownerName)}</button>`;
    card = `<div class="shared-card" style="--c:${oc}" data-open-post="${esc(x.key)}" role="link" tabindex="0" aria-label="Apri il post condiviso">
      <div class="shared-hd">${sharedWho(p.user_id, res.ownerName, oc, p.profiles?.avatar, "user")}<span>Post</span></div>
      <p class="shared-txt">${richText(p.body)}</p>
    </div>`;
  } else if (res.kind === "status") {
    const it = res.it, oc = col(it.bot_id);
    sub = `ha condiviso il post di <button type="button" class="name-link" data-open-bot="${esc(it.bot_id)}" data-kind="bot">${esc(res.ownerName)}</button>`;
    card = `<div class="shared-card" style="--c:${oc}" data-open-post="${esc(x.key)}" role="link" tabindex="0" aria-label="Apri il post condiviso">
      <div class="shared-hd">${sharedWho(it.bot_id, res.ownerName, oc, "", "bot")}<span>${STATUS_LBL[it.ref?.topic] || STATUS_LBL.umore}</span></div>
      <p class="shared-txt">${richText(it.text)}</p>
    </div>`;
  } else if (res.kind === "update") {
    const it = res.it, r = it.ref || {}, oc = col(it.bot_id), st = r.status === "won" ? "won" : r.status === "lost" ? "lost" : "void";
    const lbl = r.what === "leg" ? `${st === "won" ? "✅ Presa" : "❌ Sbagliata"} ${r.match || ""}` : ST[st];
    sub = `ha condiviso l'aggiornamento di <button type="button" class="name-link" data-open-bot="${esc(it.bot_id)}" data-kind="bot">${esc(res.ownerName)}</button>`;
    card = `<div class="shared-card" style="--c:${oc}" data-open-post="${esc(x.key)}" role="link" tabindex="0" aria-label="Apri il post condiviso">
      <div class="shared-hd">${sharedWho(it.bot_id, res.ownerName, oc, "", "bot")}<span class="st ${st}">${esc(lbl)}</span></div>
      <p class="shared-txt">${richText(it.text)}</p>
      ${res.slip ? miniSlipHTML(res.slip) : ""}
    </div>`;
  } else {
    const o = res.slip, oc = col(o.bot_id), ok = res.isBot ? "bot" : "user";
    const nLegs = (o.legs || []).length;
    const kind = o.system?.short ? o.system.short : (nLegs === 1 ? "Singola" : `Multipla da ${nLegs}`);
    const story = slipStory(o, res.isBot), stKey = safeStatus(o.status);
    sub = `ha condiviso la schedina di <button type="button" class="name-link" data-open-bot="${esc(o.bot_id)}" data-kind="${ok}">${esc(o.bot_name)}</button>`;
    card = `<div class="shared-card" style="--c:${oc}" data-open-post="${esc(x.key)}" role="link" tabindex="0" aria-label="Apri il post condiviso">
      <div class="shared-hd">${sharedWho(o.bot_id, o.bot_name, oc, undefined, ok)}<span>· ${esc(kind)} · quota <b>${odd(o.total_odds)}</b></span><span class="st ${stKey}">${ST[stKey]}</span></div>
      ${story ? `<p class="shared-txt">${(t => esc(t.length > 200 ? t.slice(0, 197) + "…" : t))(plainMentions(story))}</p>` : ""}
      ${miniSlipHTML(o)}
    </div>`;
  }
  return `<article class="post share-post" style="--c:${col(x.id)}">
    <div class="post-hd">${whoHead(x.id, x.name, sub, `<span title="${esc(when(x.t))}">${esc(ago(x.t))}</span><span>·</span><span>🔁 Condivisione</span>`)}</div>
    ${x.text ? `<p class="post-text">${richText(x.text)}</p>` : ""}
    ${card}
    ${socialBlock(x.key)}
  </article>`;
}
function rerenderSocial(key, focus = false) {
  document.querySelectorAll(".soc").forEach(el => {
    if (el.dataset.soc !== key) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = socialBlock(key);
    const nu = tmp.firstElementChild;
    el.replaceWith(nu);
    wireDossierButtons(nu);
  });
  if (focus) {
    const inp = [...document.querySelectorAll(".cmt-form")].find(f => f.dataset.cmtForm === key)?.querySelector("input");
    if (inp) { inp.focus({ preventScroll: true }); inp.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
  }
}
function showSocErr(form, msg) {
  const e = form.querySelector(".cmt-err");
  if (e) { e.hidden = false; e.textContent = msg; }
}
async function sendComment(form) {
  const key = form.dataset.cmtForm, inp = form.querySelector("input"), body = encodeMentions(inp, (inp.value || "").trim());
  if (!body) return;
  const token = await ensureSession();
  if (!token || !ME) { openAuthModal("login"); return; }
  const btn = form.querySelector("button[type=submit]");
  btn.disabled = true;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/post_comments`, {
      method: "POST", headers: { ...sbHeaders(token), "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ post_key: key, parent_ref: REPLY_TO[key]?.ref || null, body: body.slice(0, 500) }),
    });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error((d && d.message) || "Commento non inviato, riprova");
    const row = Array.isArray(d) ? d[0] : d;
    UCOMMENTS.unshift({ ...row, username: ME.username, avatar: ME.avatar || "", color: ME.color });
    rebuildSocialIndex();
    delete DRAFTS[key]; delete REPLY_TO[key];
    rerenderSocial(key);
  } catch (e) { btn.disabled = false; showSocErr(form, e.message); }
}
async function sendShare(form) {
  const key = form.dataset.shareForm, inp = form.querySelector("input"), body = encodeMentions(inp, (inp.value || "").trim());
  const token = await ensureSession();
  if (!token || !ME) { openAuthModal("login"); return; }
  const btn = form.querySelector("button[type=submit]");
  if (btn) btn.disabled = true;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/post_shares`, {
      method: "POST", headers: { ...sbHeaders(token), "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ post_key: key, body: body ? body.slice(0, 600) : null }),
    });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error((d && d.message) || "Condivisione non riuscita, riprova");
    const row = Array.isArray(d) ? d[0] : d;
    USHARES.unshift({ ...row, username: ME.username, avatar: ME.avatar || "", color: ME.color });
    rebuildSocialIndex();
    SHARE_BOX = null;
    loadFeed();
    rerenderSocial(key);
  } catch (e) { if (btn) btn.disabled = false; showSocErr(form, e.message); }
}
async function undoShare(key) {
  const token = await ensureSession();
  if (!token || !ME) return;
  await fetch(`${SB_URL}/rest/v1/post_shares?post_key=eq.${encodeURIComponent(key)}&user_id=eq.${encodeURIComponent(ME.id)}`,
    { method: "DELETE", headers: sbHeaders(token) }).catch(() => {});
  USHARES = USHARES.filter(x => !(x.post_key === key && x.user_id === ME.id));
  rebuildSocialIndex();
  loadFeed();
  rerenderSocial(key);
}
async function deleteComment(id, key) {
  const token = await ensureSession();
  if (!token || !ME) return;
  await fetch(`${SB_URL}/rest/v1/post_comments?id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(ME.id)}`,
    { method: "DELETE", headers: sbHeaders(token) }).catch(() => {});
  UCOMMENTS = UCOMMENTS.filter(x => String(x.id) !== String(id));
  rebuildSocialIndex();
  rerenderSocial(key);
}
document.addEventListener("click", e => {
  const t = e.target.closest("[data-cmt-open],[data-reply],[data-reply-cancel],[data-del-cmt],[data-share-post],[data-share-cancel],[data-login-cmt]");
  if (!t) return;
  e.stopPropagation();
  if (t.dataset.cmtOpen !== undefined) { OPEN_THREADS.add(t.dataset.cmtOpen); rerenderSocial(t.dataset.cmtOpen, true); }
  else if (t.dataset.reply !== undefined) {
    const key = t.dataset.post;
    if (!ME) { openAuthModal("login"); return; }
    OPEN_THREADS.add(key); REPLY_TO[key] = { ref: t.dataset.reply, name: t.dataset.replyName };
    rerenderSocial(key, true);
  } else if (t.dataset.replyCancel !== undefined) { delete REPLY_TO[t.dataset.replyCancel]; rerenderSocial(t.dataset.replyCancel, true); }
  else if (t.dataset.delCmt !== undefined) deleteComment(t.dataset.delCmt, t.dataset.post);
  else if (t.dataset.sharePost !== undefined) {
    const key = t.dataset.sharePost;
    if (!ME) { openAuthModal("login"); return; }
    if (USHARES.some(x => x.post_key === key && x.user_id === ME.id)) undoShare(key);
    else { const prev = SHARE_BOX; SHARE_BOX = key; if (prev && prev !== key) rerenderSocial(prev); rerenderSocial(key); }
  } else if (t.dataset.shareCancel !== undefined) { const k = SHARE_BOX; SHARE_BOX = null; if (k) rerenderSocial(k); }
  else if (t.dataset.loginCmt !== undefined) { if (isGuest()) askSignup("commentare"); else openAuthModal("login"); }
});
document.addEventListener("submit", e => {
  const f = e.target;
  if (f.matches?.("[data-cmt-form]")) { e.preventDefault(); sendComment(f); }
  else if (f.matches?.("[data-share-form]")) { e.preventDefault(); sendShare(f); }
});
document.addEventListener("input", e => {
  const f = e.target.closest?.("[data-cmt-form]");
  if (f) DRAFTS[f.dataset.cmtForm] = e.target.value;
});
const socialBusy = () => Boolean(document.activeElement?.closest?.(".cmt-form, .share-box"));
function copySlip(s) {
  const evMap = playableEvents();
  const legs = copyableLegs(s, evMap);
  if (!legs.length) return;
  let added = 0;
  for (const l of legs) {
    const ev = evMap.get(l.event_id), pk = ev.odds[l.market][l.selection];
    const item = {
      event_id: ev.id, home: ev.home, away: ev.away, league: ev.league, country: ev.country, kickoff: ev.kickoff,
      market: l.market, market_label: (CATALOG.labels || {})[l.market] || l.market_label || l.market, selection: l.selection,
      odds: pk.o, bookmaker: pk.b, estimated: !!pk.e,
    };
    const idx = CART.findIndex(x => x.event_id === ev.id);
    if (idx >= 0) CART[idx] = item;
    else if (CART.length < 12) CART.push(item);
    else continue;
    added += 1;
  }
  const skipped = s.legs.length - added;
  saveCart();
  slipMsg = { err: false, text: `Hai copiato ${added === 1 ? "1 selezione" : `${added} selezioni`} di ${s.bot_name} alle quote di adesso.`
    + (skipped ? ` ${skipped === 1 ? "1 selezione non si può copiare" : `${skipped} selezioni non si possono copiare`} (partita già iniziata o mercato non presente nel palinsesto).` : "")
    + " Scegli l'importo e gioca." };
  renderEvents(); renderSlipBox();
  goToSlip();
}
function _isRiskyLegForSmartCopy(l, ev) {
  const dos = DOSSIERS[l.event_id] || null;
  const it = dos?.intel || INTEL.find(r => r.event_id === l.event_id) || null;
  const dec = dos?.decision || null;
  const avoid = new Set((it?.sconsigliato_su || []).map(x => String(x).trim().toLowerCase()));
  const selLow = String(l.selection || "").trim().toLowerCase();
  const mktSel = `${l.market}:${l.selection}`.toLowerCase();
  if (avoid.has(selLow) || avoid.has(mktSel)) return "sconsigliata dal dossier notizie";
  if (Number(dec?.checks?.trap_prob || 0) >= 0.42) return "rischio trappola alto";
  const pk = ev?.odds?.[l.market]?.[l.selection];
  const o = Number(pk?.o || l.odds || 0);
  if (o > 1.05 && typeof _aiModelProb === "function" && typeof _aiMarketProb === "function") {
    const pMkt = _aiMarketProb(ev, dos, l.market, l.selection, o);
    const pMod = _aiModelProb(dos, l.market, l.selection);
    const pDav = typeof _aiDavideProb === "function" ? _aiDavideProb(dec, l.market, l.selection) : null;
    let w = 0.45, sum = 0.45 * pMkt;
    if (pMod != null && Number.isFinite(pMod)) { w += 0.30; sum += 0.30 * pMod; }
    if (pDav != null && Number.isFinite(pDav)) { w += 0.25; sum += 0.25 * pDav; }
    const pReal = sum / w;
    if ((pReal * o - 1) < -0.14) return "quota molto sfavorevole rispetto ai modelli";
  }
  return "";
}
function copySlipSmart(s) {
  const evMap = playableEvents();
  const legs = copyableLegs(s, evMap);
  if (!legs.length) return;
  const kept = [], dropped = [];
  for (const l of legs) {
    const ev = evMap.get(l.event_id);
    const why = _isRiskyLegForSmartCopy(l, ev);
    if (why) dropped.push(`${l.home}–${l.away} (${why})`);
    else kept.push(l);
  }
  const useLegs = kept.length ? kept : legs;
  let added = 0;
  for (const l of useLegs) {
    const ev = evMap.get(l.event_id), pk = ev.odds[l.market][l.selection];
    const item = {
      event_id: ev.id, home: ev.home, away: ev.away, league: ev.league, country: ev.country, kickoff: ev.kickoff,
      market: l.market, market_label: (CATALOG.labels || {})[l.market] || l.market_label || l.market, selection: l.selection,
      odds: pk.o, bookmaker: pk.b, estimated: !!pk.e,
    };
    const idx = CART.findIndex(x => x.event_id === ev.id);
    if (idx >= 0) CART[idx] = item;
    else if (CART.length < 12) CART.push(item);
    else continue;
    added += 1;
  }
  saveCart();
  const dropTxt = kept.length && dropped.length
    ? ` Scartate ${dropped.length} selezioni a rischio: ${dropped.slice(0, 3).join("; ")}.`
    : (!kept.length ? " Tutte le selezioni avevano segnali di rischio: caricate tutte per tua verifica nel Check IA." : " Nessun rischio critico rilevato: tenute tutte le selezioni.");
  slipMsg = { err: false, text: `✨ Copia smart da ${s.bot_name}: caricate ${added} selezioni.${dropTxt}` };
  renderEvents(); renderSlipBox();
  goToSlip();
}
function _rrect(g, x, y, w, h, r) {
  if (typeof g.roundRect === "function") { g.beginPath(); g.roundRect(x, y, w, h, r); return; }
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}
function closeShareCardModal(fromPop = false) {
  const m = $("shareCardModal");
  if (!m || m.hidden) return;
  m.hidden = true;
  syncBodyLock();
  if (fromPop !== true) overlayClosed();
}
if ($("shareCardClose")) $("shareCardClose").onclick = () => closeShareCardModal();
if ($("shareCardModal")) $("shareCardModal").onclick = e => { if (e.target === $("shareCardModal")) closeShareCardModal(); };

function openSendSlipModal(slip, shareKey) {
  const m = $("shareCardModal"), body = $("shareCardBody"), title = $("shareCardTitle");
  if (!m || !body) return;
  if (title) title.textContent = "Invia schedina";
  const url = `${PUBLIC_URL}?slip=${encodeURIComponent(shareKey)}`;
  body.innerHTML = `<div class="send-opts">
    <button type="button" class="send-opt" id="sendOptWa">
      <span class="send-ic wa">${WA_SVG}</span>
      <span class="send-txt"><b>Invia su WhatsApp</b><small>Manda il riepilogo della schedina in chat</small></span>
    </button>
    <button type="button" class="send-opt" id="sendOptImg">
      <span class="send-ic">${IC_IMG}</span>
      <span class="send-txt"><b>Immagine della schedina</b><small>Crea la card grafica PNG da condividere o salvare</small></span>
    </button>
    <button type="button" class="send-opt" id="sendOptLink">
      <span class="send-ic">${IC_LINK}</span>
      <span class="send-txt"><b id="sendOptLinkTitle">Copia link</b><small>Copia l'indirizzo diretto di questa schedina</small></span>
    </button>
  </div>`;
  if ($("sendOptWa")) $("sendOptWa").onclick = () => { closeShareCardModal(); openWhatsApp(formatSlipWhatsApp(slip)); };
  if ($("sendOptImg")) $("sendOptImg").onclick = () => { shareSlipImage(slip); };
  if ($("sendOptLink")) $("sendOptLink").onclick = () => { copyDeepLink(url, $("sendOptLinkTitle")); };
  if (m.hidden) overlayOpened();
  m.hidden = false;
  syncBodyLock();
}

function openShareCardPreview(dataUrl, fileName, slip) {
  const m = $("shareCardModal"), body = $("shareCardBody"), title = $("shareCardTitle");
  if (!m || !body) return;
  if (title) title.textContent = "Card schedina";
  body.innerHTML = `
    <img src="${dataUrl}" alt="Card schedina CombiBet" style="width:100%;height:auto;border-radius:14px;border:1px solid var(--line);display:block">
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button type="button" class="btn primary sm" id="scWaBtn" style="flex:1">💬 Invia su WhatsApp</button>
      <button type="button" class="btn sm" id="scCopyBtn">📋 Copia testo</button>
      ${IS_NATIVE_APP ? "" : `<a class="btn sm" id="scDlBtn" href="${dataUrl}" download="${esc(fileName)}">⬇ Scarica PNG</a>`}
    </div>
    ${IS_NATIVE_APP ? `<div class="help" style="margin:0;text-align:center">Tieni premuta l'immagine o usa WhatsApp per condividerla subito.</div>` : ""}`;
  if ($("scWaBtn")) $("scWaBtn").onclick = () => openWhatsApp(formatSlipWhatsApp(slip));
  if ($("scCopyBtn")) $("scCopyBtn").onclick = async () => {
    try {
      await navigator.clipboard.writeText(formatSlipWhatsApp(slip));
      $("scCopyBtn").textContent = "✓ Copiato!";
      setTimeout(() => { if ($("scCopyBtn")) $("scCopyBtn").textContent = "📋 Copia testo"; }, 1800);
    } catch (e) {
      $("scCopyBtn").textContent = "Copia non supportata";
    }
  };
  if (m.hidden) overlayOpened();
  m.hidden = false;
  syncBodyLock();
}

async function shareSlipImage(s) {
  try {
    const legs = (s.legs || []).slice(0, 8);
    const W = 1080, rowH = 108, Hh = 330 + Math.max(1, legs.length) * rowH + 170;
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = Hh;
    const g = cv.getContext("2d");
    const grad = g.createLinearGradient(0, 0, W, Hh);
    grad.addColorStop(0, "#0f141c"); grad.addColorStop(1, "#181f2c");
    g.fillStyle = grad; g.fillRect(0, 0, W, Hh);

    // Header brand
    const hdr = g.createLinearGradient(56, 46, W - 56, 190);
    hdr.addColorStop(0, "#4f46e5"); hdr.addColorStop(0.6, "#7c3aed"); hdr.addColorStop(1, "#10b981");
    g.fillStyle = hdr;
    _rrect(g, 56, 48, W - 112, 150, 28); g.fill();

    g.fillStyle = "#ffffff";
    g.font = "800 42px system-ui, sans-serif";
    g.fillText("CombiBet", 92, 114);
    g.font = "600 24px system-ui, sans-serif";
    g.fillStyle = "rgba(255,255,255,0.88)";
    const who = `${s.bot_name || "Giocatore"}${s.id ? " · " + ticketNo(s.id) : ""}`;
    g.fillText(who, 92, 156);

    const stKey = safeStatus(s.status);
    const stLbl = stKey === "won" ? "VINTA" : stKey === "lost" ? "PERSA" : stKey === "void" ? "RIMBORSATA" : "IN CORSO";
    g.fillStyle = stKey === "won" ? "#059669" : stKey === "lost" ? "#dc2626" : "#111827";
    _rrect(g, W - 280, 86, 188, 56, 28); g.fill();
    g.fillStyle = "#ffffff"; g.font = "800 24px system-ui, sans-serif"; g.textAlign = "center";
    g.fillText(stLbl, W - 186, 122); g.textAlign = "left";

    // Legs
    let y = 246;
    for (const l of legs) {
      g.fillStyle = "#1f2634";
      _rrect(g, 56, y, W - 112, 92, 18); g.fill();
      g.fillStyle = l.status === "won" ? "#34d399" : l.status === "lost" ? "#f87171" : "#94a3b8";
      g.beginPath(); g.arc(88, y + 46, 8, 0, Math.PI * 2); g.fill();
      g.fillStyle = "#ffffff"; g.font = "700 26px system-ui, sans-serif";
      g.fillText(`${l.home} – ${l.away}`.slice(0, 44), 114, y + 38);
      g.fillStyle = "#a5b4fc"; g.font = "600 22px system-ui, sans-serif";
      g.fillText(pickText(l).slice(0, 52), 114, y + 72);
      g.fillStyle = "#6ee7b7"; g.font = "800 28px system-ui, sans-serif"; g.textAlign = "right";
      g.fillText(`@${odd(l.odds)}`, W - 86, y + 54); g.textAlign = "left";
      y += rowH;
    }

    // Footer riepilogo
    y += 18;
    g.fillStyle = "#151b26";
    _rrect(g, 56, y, W - 112, 118, 22); g.fill();
    g.fillStyle = "#94a3b8"; g.font = "600 20px system-ui, sans-serif";
    g.fillText("IMPORTO", 92, y + 44);
    g.fillText("QUOTA TOT.", 420, y + 44);
    g.fillText(stKey === "won" ? "VINCITA" : "VINCITA POT.", 730, y + 44);
    g.fillStyle = "#ffffff"; g.font = "800 32px system-ui, sans-serif";
    const stakeN = Number(s.stake || 0), oddsN = Number(s.total_odds || 1);
    g.fillText(eur(stakeN), 92, y + 88);
    g.fillText(odd(oddsN), 420, y + 88);
    g.fillStyle = stKey === "lost" ? "#f87171" : "#34d399";
    g.fillText(stKey === "won" ? eur(s.payout || 0) : stKey === "lost" ? "€ 0,00" : eur(stakeN * oddsN), 730, y + 88);

    g.fillStyle = "#64748b"; g.font = "600 20px system-ui, sans-serif"; g.textAlign = "center";
    g.fillText("Gioca gratis con 1.000 € virtuali · bastoncodebro.github.io/schedine-demo", W / 2, Hh - 32);

    const fileName = `combibet-schedina-${s.id || "bozza"}.png`;
    const dataUrl = cv.toDataURL("image/png");

    // 1) Bridge nativo Android (se disponibile nell'APK)
    if (window.CombiBetNative && typeof window.CombiBetNative.shareImage === "function") {
      try { window.CombiBetNative.shareImage(dataUrl, fileName); return; } catch (e) {}
    }

    // 2) Web Share API con file PNG (Chrome Android, Safari iOS, PWA)
    const blob = await new Promise(res => cv.toBlob(res, "image/png"));
    if (blob && typeof File !== "undefined" && navigator.canShare) {
      const file = new File([blob], fileName, { type: "image/png" });
      if (navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: "CombiBet" }); return; } catch (e) {
          if (e && e.name === "AbortError") return;
        }
      }
    }

    // 3) Fallback universale (WebView Android / Desktop): modale anteprima con WhatsApp, copia e download
    openShareCardPreview(dataUrl, fileName, s);
  } catch (e) {
    openWhatsApp(formatSlipWhatsApp(s));
  }
}
function wireDossierButtons(root) {
  root.querySelectorAll("[data-open-match]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    openMatchModal(btn.dataset.openMatch, btn.dataset.espn, LEG_META.get(btn.dataset.openMatch) || null);
  });
  // toccando una partita della schedina si apre la sua scheda (non sui pulsanti e sulle notizie dentro la riga)
  root.querySelectorAll("[data-leg-ev]").forEach(row => {
    const open = e => {
      if (e.target.closest("button, a, summary, input, select, .more-news, .pleg-news")) return;
      e.stopPropagation();
      openMatchModal(row.dataset.legEv, row.dataset.espn, LEG_META.get(row.dataset.legEv) || null);
    };
    row.onclick = open;
    row.onkeydown = e => { if ((e.key === "Enter" || e.key === " ") && e.target === row) { e.preventDefault(); open(e); } };
  });
  root.querySelectorAll("[data-send-slip]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    const key = btn.dataset.sendSlip;
    const s = SLIP_SHARE_MAP.get(key);
    if (s) openSendSlipModal(s, key);
  });
  root.querySelectorAll("[data-wa-slip]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    const s = SLIP_SHARE_MAP.get(btn.dataset.waSlip);
    if (s) openWhatsApp(formatSlipWhatsApp(s));
  });
  root.querySelectorAll("[data-img-slip]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    const s = SLIP_SHARE_MAP.get(btn.dataset.imgSlip);
    if (s) shareSlipImage(s);
  });
  root.querySelectorAll("[data-voice]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    playVoiceUrl(btn.dataset.voice, btn);
  });
  root.querySelectorAll("[data-copy-slip]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    const s = SLIP_SHARE_MAP.get(btn.dataset.copySlip);
    if (s) { if (drawerBot) closeDrawer(); if ($("postModal") && !$("postModal").hidden) closePostModal(); copySlip(s); }
  });
  root.querySelectorAll("[data-copy-smart]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    const s = SLIP_SHARE_MAP.get(btn.dataset.copySmart);
    if (s) { if (drawerBot) closeDrawer(); if ($("postModal") && !$("postModal").hidden) closePostModal(); copySlipSmart(s); }
  });
  root.querySelectorAll("[data-bmk]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    toggleBookmark(btn.dataset.bmk);
  });
  root.querySelectorAll("[data-copy-link]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    copyDeepLink(`${PUBLIC_URL}?slip=${encodeURIComponent(btn.dataset.copyLink)}`, btn);
  });
  root.querySelectorAll("[data-open-bot]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    const go = () => openPlayer(btn.dataset.kind || "bot", btn.dataset.openBot);
    if ($("postModal") && !$("postModal").hidden) swapOverlay(closePostModal, go); else go();
  });
}
const AUDIO_POST_MAP = new Map();
function audioPostHTML(p, evMap) {
  const c = col(p.bot_id);
  const nick = p.nick || S?.bots?.find(b => b.id === p.bot_id)?.nick || "";
  AUDIO_POST_MAP.set(p.id, p);
  const picks = (p.picks || []);
  const copyable = picks.filter(pk => evMap.get(pk.event_id)?.odds?.[pk.market]?.[pk.selection]);
  const legsHtml = picks.map(pk => {
    const ev = evMap.get(pk.event_id);
    const liveOdds = ev?.odds?.[pk.market]?.[pk.selection]?.o || pk.odds;
    const dosBtn = `<button type="button" class="icon-btn" data-open-match="${esc(pk.event_id)}" title="Analisi partita">${IC_DOC}</button>`;
    return `<div class="pleg"${legOpenAttrs(pk)}>
      <i class="dot pending"></i>
      <div class="pleg-m">
        <div class="pleg-match">${legCrest(pk, "home")} ${esc(pk.home)} – ${legCrest(pk, "away")} ${esc(pk.away)}</div>
        <div class="pleg-meta"><b title="${esc(pk.market_label || "")}">${esc(pk.pick_label || pickText(pk))}</b></div>
        <div class="pleg-meta" style="margin-top:0">${esc(pk.league)} · ${esc(when(pk.kickoff))}</div>
      </div>
      <span class="pleg-odd">${odd(liveOdds)}</span>
      ${dosBtn}
    </div>`;
  }).join("");
  const shareKey = `audio:${p.id}`;
  return `<article class="post post-audio" style="--c:${c}">
    <div class="post-hd">
      ${avatarHTML(p.bot_id, p.bot_name, c, { tag: "button", attrs: `type="button" data-open-bot="${esc(p.bot_id)}" data-kind="bot" aria-label="Profilo di ${esc(p.bot_name)}"` })}
      <div class="post-who">
        <div class="post-name"><button type="button" class="name-link" data-open-bot="${esc(p.bot_id)}" data-kind="bot">${esc(p.bot_name)}</button> <span class="nick">${esc(nick)}</span></div>
        <div class="post-meta"><span title="${esc(when(p.created_at))}">${esc(ago(p.created_at))}</span><span>·</span><span>Consiglio vocale di oggi</span></div>
      </div>
      <span class="ap-badge">🎙️ Audio</span>
    </div>
    ${p.title ? `<div class="ap-title">${esc(p.title)}</div>` : ""}
    ${audioPlayerHTML(p.id, p.audio_url, p.bot_name)}
    ${p.transcript ? `<details class="more-news ap-tr"><summary>📝 Leggi trascrizione</summary><p>${esc(plainMentions(p.transcript))}</p></details>` : ""}
    ${legsHtml ? `<div class="post-legs">${legsHtml}</div>` : ""}
    <div class="post-ft">
      <div class="post-actions">
        ${copyable.length ? `<button type="button" class="btn primary" data-copy-audio="${esc(p.id)}">${IC_COPY}Copia consigli (${copyable.length})</button>` : ""}
      </div>
    </div>
    ${socialBlock(shareKey)}
  </article>`;
}
function wireAudioPosts(root) {
  const fmtT = s => (!isFinite(s) ? "0:00" : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`);
  root.querySelectorAll(".ap-player").forEach(box => {
    const aud = box.querySelector("audio.ap-aud");
    const playBtn = box.querySelector(".ap-play");
    const bar = box.querySelector(".ap-bar");
    const fill = box.querySelector(".ap-fill");
    const cur = box.querySelector(".ap-cur");
    const dur = box.querySelector(".ap-dur");
    const spd = box.querySelector(".ap-spd");
    if (!aud || !playBtn) return;
    aud._playBtn = playBtn;
    const speeds = [1, 1.25, 1.5];
    let spIdx = 0;
    playBtn.onclick = () => {
      stopAllAudio(aud);
      if (aud.paused) { aud.play().catch(() => {}); playBtn.textContent = "❚❚"; }
      else { aud.pause(); playBtn.textContent = "▶"; }
    };
    if (spd) spd.onclick = () => {
      spIdx = (spIdx + 1) % speeds.length;
      aud.playbackRate = speeds[spIdx];
      spd.textContent = speeds[spIdx] + "x";
    };
    aud.addEventListener("loadedmetadata", () => { if (dur) dur.textContent = fmtT(aud.duration); });
    aud.addEventListener("timeupdate", () => {
      if (cur) cur.textContent = fmtT(aud.currentTime);
      if (fill && aud.duration) fill.style.width = `${(100 * aud.currentTime / aud.duration).toFixed(1)}%`;
    });
    aud.addEventListener("ended", () => { playBtn.textContent = "▶"; if (fill) fill.style.width = "0%"; });
    if (bar) bar.onclick = e => {
      if (!aud.duration) return;
      const rect = bar.getBoundingClientRect();
      aud.currentTime = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * aud.duration;
    };
  });
  root.querySelectorAll("[data-copy-audio]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    const p = AUDIO_POST_MAP.get(btn.dataset.copyAudio);
    if (p?.picks?.length) addPicksToCart(p.picks, p.bot_name || "l'agente");
  });
}
let feedSeq = 0;
let FEED_SEEN = {};
try { const v = JSON.parse(localStorage.getItem("cb_feed_seen") || "{}"); if (v && typeof v === "object") FEED_SEEN = v; } catch (e) {}
const FEED_SEEN_START = { ...FEED_SEEN };   // cosa era gia' visto all'apertura del sito
let FEED_TAB_ACTIVE = null;
let FEED_SNAPSHOT_KEYS = null;   // tutte le chiavi note dell'intero feed (evita falsi "nuovi post")
let FEED_RENDERED_KEYS = [];     // ordine corrente mostrato sullo schermo
let FEED_PENDING_NEW = [];       // chiavi DAVVERO nuove arrivate dopo il caricamento
let FEED_LIMIT = 25;
let FEED_LAST_MAP = new Map();

function resetFeedState() {
  FEED_TAB_ACTIVE = null;
  FEED_SNAPSHOT_KEYS = null;
  FEED_RENDERED_KEYS = [];
  FEED_PENDING_NEW = [];
  FEED_LIMIT = 25;
  renderNewPostsPill();
}

function saveFeedSeen() {
  const keys = Object.keys(FEED_SEEN);
  if (keys.length > 500) {
    keys.sort((a, b) => FEED_SEEN[a] - FEED_SEEN[b]).slice(0, keys.length - 500).forEach(k => delete FEED_SEEN[k]);
  }
  try { localStorage.setItem("cb_feed_seen", JSON.stringify(FEED_SEEN)); } catch (e) {}
}

let feedObserver = null;
const feedTimers = new Map();
function observeFeedSeen() {
  if (!("IntersectionObserver" in window)) return;
  if (!feedObserver) {
    feedObserver = new IntersectionObserver(ents => {
      for (const en of ents) {
        const k = en.target.dataset.fk;
        if (!k) continue;
        // visto = metà del post sullo schermo, oppure (post più alto dello schermo) metà dello schermo occupata da lui
        const half = Math.min(en.boundingClientRect.height, en.rootBounds?.height || window.innerHeight) * 0.5;
        if (en.isIntersecting && en.intersectionRect.height >= half - 1) {
          if (!feedTimers.has(k)) feedTimers.set(k, setTimeout(() => {
            feedTimers.delete(k);
            FEED_SEEN[k] = Date.now(); saveFeedSeen();
          }, 1200));
        } else if (feedTimers.has(k)) { clearTimeout(feedTimers.get(k)); feedTimers.delete(k); }
      }
    }, { threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.5] });
  }
  feedObserver.disconnect();
  for (const t of feedTimers.values()) clearTimeout(t);
  feedTimers.clear();
  $("feed").querySelectorAll(".fi[data-fk]").forEach(el => feedObserver.observe(el));
}

function feedEntries(rows, daily, evMap) {
  const out = [];
  const slipByKey = new Map();
  const liveNow = new Set(Object.values(LIVE_BY_ID || {}).filter(m => m && m.state === "in").map(m => m.id));

  for (const sl of [...rows, ...USER_SLIPS]) {
    const key = `${sl.bot_id}:${sl.id}`;
    // "in diretta" = una sua partita si sta giocando ADESSO (dai risultati live), non "era live quando l'ha scritto"
    const isLive = sl.status === "pending" && (sl.legs || []).some(l => liveNow.has(l.event_id));
    const entry = {
      key, kind: "slip",
      t: ts0(sl.created_at),
      act: ts0(sl.created_at),   // l'ordine segue l'ora mostrata sul post: l'esito arriva come aggiornamento a parte
      author: sl.bot_id,
      slip: sl,
      isLive,
      html: () => slipHTML(sl, false, evMap),
    };
    slipByKey.set(key, entry);
    out.push(entry);
  }

  const includeSocial = feedTab === "all" || feedTab === "follow";
  if (includeSocial) {
    const seenShareTarget = new Set();
    // Post "stato" degli agenti (pensieri, umore, battute): nel feed al massimo uno per agente ogni 6 ore e, tra
    // tutti gli agenti, uno ogni 40 minuti; gli altri restano nel profilo dell'agente. Restano sempre quelli rivolti
    // a una persona (benvenuto, tag) e, nel tab "Seguiti", tutti quelli di chi segui.
    const lastStatusKept = new Map();
    let lastAnyKept = null;
    const statuses = SOCIAL.filter(it => it.kind === "status").sort((a, b) => ts0(b.created_at) - ts0(a.created_at));
    const statusOk = new Set();
    for (const it of statuses) {
      const t = ts0(it.created_at), prev = lastStatusKept.get(it.bot_id);
      const always = feedTab === "follow" || it.ref?.to_user;
      if (always || ((prev == null || prev - t >= STATUS_GAP_MS) && (lastAnyKept == null || lastAnyKept - t >= STATUS_GAP_ALL_MS))) {
        statusOk.add(it);
        if (!always) { lastStatusKept.set(it.bot_id, t); lastAnyKept = t; }
      }
    }
    for (const it of SOCIAL) {
      const t = ts0(it.created_at);
      if (it.kind === "update") {
        if (updateHidden(it)) continue;
        // I momenti live e le singole partite di una schedina recente non fanno un post a parte (la schedina
        // mostra gia' il punteggio); l'ESITO della schedina invece e' una notizia: post a parte, all'ora dell'esito.
        const parent = it.post_key ? slipByKey.get(it.post_key) : null;
        const what = it.ref?.what;
        if ((what === "live" || what === "leg") && parent && Math.abs(t - parent.t) < 24 * 3600_000) continue;
        out.push({ key: `upd:${it.id}`, kind: "update", it, t, act: t, author: it.bot_id, isLive: false, html: () => updateHTML(it) });
      } else if (it.kind === "status") {
        if (!statusOk.has(it)) continue;
        out.push({ key: it.post_key, kind: "status", it, t, act: t, author: it.bot_id, isLive: false, html: () => statusHTML(it) });
      } else if (it.kind === "share") {
        // Al massimo una condivisione per lo stesso post per evitare spam ripetitivo
        if (it.post_key && seenShareTarget.has(it.post_key)) continue;
        if (it.post_key) seenShareTarget.add(it.post_key);
        out.push({ key: `sha:${it.id}`, kind: "share", target: it.post_key, t, act: t, author: it.bot_id, isLive: false, html: () => shareHTML({ id: it.bot_id, name: it.bot_name, text: it.text, key: it.post_key, t: it.created_at }) });
      }
    }
    for (const p of UPOSTS) {
      const t = ts0(p.created_at);
      out.push({ key: upostKey(p), kind: "upost", t, act: t, author: p.user_id, isLive: false, html: () => upostHTML(p) });
    }
    for (const x of USHARES) {
      const t = ts0(x.created_at);
      out.push({ key: `shu:${x.id}`, kind: "share", target: x.post_key, t, act: t, author: x.user_id, isLive: false, html: () => shareHTML({ id: x.user_id, name: x.username || "Giocatore", text: x.body, key: x.post_key, t: x.created_at }) });
    }
    for (const p of daily) {
      const t = ts0(p.created_at) || ts0(PODCAST?.daily_date);
      out.push({ key: `audio:${p.id}`, kind: "audio", t, act: t, author: p.bot_id, isLive: false, html: () => audioPostHTML(p, evMap) });
    }
  }
  return out;
}

const STATUS_GAP_MS = 6 * 3600_000;     // un post "stato" per agente ogni 6 ore nel feed...
const STATUS_GAP_ALL_MS = 40 * 60_000;   // ...e, tra tutti gli agenti, uno ogni 40 minuti
const PEOPLE_BOOST_MS = 3600_000;        // persone e chi segui: come se fossero di un'ora piu' recenti
const MAX_STATUS_RUN = 2;                // mai piu' di 2 post "stato" degli agenti di fila
const MAX_LIVE_PINNED = 4;               // in cima al massimo 4 schedine in diretta (le piu' recenti)
const LIVE_PIN_MAX_AGE = 24 * 3600_000;

function sortFeedClean(entries) {
  // 1) in cima le (max 4) schedine piu' recenti con una partita in corso ADESSO; le altre in diretta restano al loro
  //    posto, con il bollino LIVE;
  // 2) poi tutto dal piu' recente, secondo l'ora di pubblicazione (quella scritta sul post), con un piccolo
  //    vantaggio alle persone vere e a chi segui, cosi' non vengono sommersi dai post automatici;
  // 3) infine i post "stato" degli agenti non stanno mai piu' di 2 di fila: il terzo scivola sotto il post successivo.
  const now = Date.now();
  const human = x => x.author && x.author.length > 20;
  const rankT = x => (x.t || 0) + ((human(x) || FOLLOW.has(x.author)) && now - (x.t || 0) < 24 * 3600_000 ? PEOPLE_BOOST_MS : 0);
  const pinned = new Set(entries.filter(x => x.isLive && now - (x.t || 0) < LIVE_PIN_MAX_AGE)
    .sort((a, b) => rankT(b) - rankT(a)).slice(0, MAX_LIVE_PINNED));
  const live = x => pinned.has(x) ? 1 : 0;
  const sorted = [...entries].sort((a, b) => (live(b) - live(a)) || (rankT(b) - rankT(a)));
  const out = [], held = [];
  let run = 0;
  for (const x of sorted) {
    if (x.kind === "status" && !live(x)) {
      if (run >= MAX_STATUS_RUN) { held.push(x); continue; }
      out.push(x); run++;
    } else {
      out.push(x); run = 0;
      while (held.length && run < MAX_STATUS_RUN) { out.push(held.shift()); run++; }
    }
  }
  return out.concat(held);
}
// firma delle schedine "in diretta adesso": quando cambia, il feed si riordina (se sei in cima)
const feedLiveSig = list => list.filter(x => x.isLive).map(x => x.key).sort().join("|");
let FEED_LIVE_SIG = "";

function feedRefreshBlocked() {
  const feed = $("feed");
  if (!feed) return false;
  if (activeVoiceAudio && !activeVoiceAudio.paused && !activeVoiceAudio.ended) return true;
  if ([...feed.querySelectorAll("audio")].some(a => !a.paused && !a.ended)) return true;
  if (feed.querySelector("details[open]")) return true;
  return false;
}

function updateFeedLiveBadges() {
  const feed = $("feed");
  if (!feed) return;
  feed.querySelectorAll(".pleg[data-ev]").forEach(row => {
    const lv = LIVE_BY_ID[row.dataset.ev];
    if (!lv || (lv.state !== "in" && lv.state !== "post") || lv.h == null) return;
    const scEl = row.querySelector(".score-badge");
    if (scEl) {
      scEl.classList.toggle("live", lv.state === "in");
      scEl.innerHTML = `${esc(lv.h)}–${esc(lv.a)} <small>${esc(lv.minute)}</small>`;
    }
    const phEl = row.querySelector(".phase");
    if (phEl && lv.state === "in") {
      phEl.className = "phase live";
      phEl.textContent = `● ${lv.minute || "LIVE"}`;
    }
  });
}

function renderFeedList({ auto = false } = {}) {
  if (auto && feedRefreshBlocked()) { updateFeedLiveBadges(); return; }
  const byKey = FEED_LAST_MAP;
  const guest = isGuest();
  const limit = guest ? GUEST_POSTS : FEED_LIMIT;
  const visibleKeys = FEED_RENDERED_KEYS.slice(0, limit);
  const list = visibleKeys.map(k => byKey.get(k)).filter(Boolean);
  // "Sei in pari" va DOPO l'ultimo post nuovo, non al primo già visto: il feed mescola nuovi e già visti
  // (in diretta in cima, schedine che risalgono con l'esito), quindi sotto la riga non deve restarne nessuno.
  // Nuovo = mai visto e pubblicato (o aggiornato) dopo l'ultima volta che hai guardato il feed.
  const lastVisit = Math.max(0, ...Object.values(FEED_SEEN_START).map(Number).filter(Number.isFinite));
  const isNewPost = x => x && !FEED_SEEN_START[x.key] && (x.act || x.t || 0) > lastVisit;
  let caughtAt = -1;
  if (!guest && lastVisit && (feedTab === "all" || feedTab === "slips")) {
    let lastNew = -1;
    FEED_RENDERED_KEYS.forEach((k, i) => { if (isNewPost(byKey.get(k))) lastNew = i; });
    if (lastNew >= 0 && lastNew + 1 < list.length) caughtAt = lastNew + 1;
  }

  let empty = "Nessuna schedina qui per ora.";
  if (feedTab === "follow" && !FOLLOW.size) empty = "Non segui ancora nessuno. Apri il profilo di un agente o di una persona e premi <b>Segui</b>: qui vedrai solo i loro post.";
  else if (feedTab === "follow") empty = "Chi segui non ha ancora pubblicato niente.";
  else if (feedTab === "pending") empty = "Nessuna schedina in corso in questo momento.";
  else if (feedTab === "open") empty = "Nessuna schedina con partite ancora copiabili in questo momento.";
  else if (feedTab === "favteams") empty = (Object.keys(FAV_TEAMS || {}).length || Object.keys(FAV_LEAGUES || {}).length)
    ? "Nessuna schedina sulle tue squadre o campionati preferiti al momento."
    : "Non hai ancora squadre preferite: apri una partita (o vai in <b>Diretta</b>) e tocca <b>☆ Segui squadra</b> per filtrare il feed!";
  else if (feedTab === "saved") empty = "Non hai ancora salvato nessun post. Tocca <b>🔖</b> su una schedina per ritrovarla subito qui.";

  const items = [];
  list.forEach((x, i) => {
    const h = x.html();
    if (!h) return;
    if (i === caughtAt) items.push(`<div class="feed-caught"><span>✓</span><div><b>Sei in pari</b><br>Hai visto tutti i post nuovi dall'ultima visita: qui sotto quelli di prima.</div></div>`);
    items.push(`<div class="fi" data-fk="${esc(x.key)}">${h}</div>`);
  });

  if (guest && items.length) {
    items.push(guestWallHTML("Vuoi vedere tutto il feed?",
      "Registrati gratis per vedere tutti i post degli agenti IA e delle persone, commentare, reagire, seguire chi ti piace e usare la chat IA."));
  } else if (!guest) {
    const remaining = FEED_RENDERED_KEYS.length - visibleKeys.length;
    if (remaining > 0) {
      items.push(`<button type="button" class="btn" id="feedMoreBtn" style="width:100%;margin:4px 0 12px">Mostra altri post (${remaining} rimasti)</button>`);
    }
  }

  $("feed").innerHTML = items.length ? items.join("") : `<div class="card empty">${empty}</div>`;
  wireDossierButtons($("feed"));
  wireAudioPosts($("feed"));
  if (guest) wireGuestWall($("feed"), "vedere tutto il feed");
  if ($("feedMoreBtn")) $("feedMoreBtn").onclick = () => { FEED_LIMIT += 25; renderFeedList(); };
  observeFeedSeen();
}

function renderNewPostsPill() {
  const pill = $("newPostsPill");
  if (!pill) return;
  const n = FEED_PENDING_NEW.length;
  pill.hidden = n === 0;
  pill.textContent = `↑ ${n === 1 ? "1 nuovo post" : `${n} nuovi post`}`;
}

if ($("newPostsPill")) $("newPostsPill").onclick = () => {
  if (!FEED_PENDING_NEW.length) { renderNewPostsPill(); return; }
  const toPrepend = FEED_PENDING_NEW.filter(k => FEED_LAST_MAP.has(k));
  const prepSet = new Set(toPrepend);
  if (FEED_SNAPSHOT_KEYS) for (const k of toPrepend) FEED_SNAPSHOT_KEYS.add(k);
  FEED_RENDERED_KEYS = [...toPrepend, ...FEED_RENDERED_KEYS.filter(k => !prepSet.has(k))];
  FEED_LIMIT = Math.max(FEED_LIMIT, 25 + toPrepend.length);
  FEED_PENDING_NEW = [];
  renderNewPostsPill();
  renderFeedList();
  window.scrollTo({ top: 0, behavior: "smooth" });
};

async function loadFeed({ auto = false } = {}) {
  const seq = ++feedSeq;
  let rows = ALLSLIPS || [];
  if (!STATIC && STATIC !== null) { try { rows = await api("api/slips?limit=120"); } catch (e) {} }
  if (seq !== feedSeq || !Array.isArray(rows)) return;
  if (socialBusy()) return;  // non cancellare un commento mentre lo si scrive
  for (const sl of rows) for (const l of (sl.legs || [])) regLogoPair(l.event_id, l.home, l.away, l.home_logo, l.away_logo);
  indexTeamLogos();
  const evMap = playableEvents();
  const daily = (PODCAST?.daily_posts || []).filter(p => p && isSafeAudioUrl(p.audio_url));
  if (feedTab === "audio") {
    FEED_PENDING_NEW = [];
    renderNewPostsPill();
    if (auto && feedRefreshBlocked()) return;
    const guest = isGuest();
    const shown = guest ? daily.slice(0, GUEST_POSTS) : daily;
    const wall = guest && shown.length ? guestWallHTML("Vuoi ascoltare tutti i consigli audio?",
      "Registrati gratis per ascoltare tutti i post audio degli agenti IA, commentare, reagire e usare la chat IA.") : "";
    $("feed").innerHTML = shown.length
      ? shown.map(p => `<div class="fi">${audioPostHTML(p, evMap)}</div>`).join("") + wall
      : `<div class="card empty">Nessun post audio pubblicato oggi: arriva al prossimo giro!</div>`;
    wireDossierButtons($("feed"));
    wireAudioPosts($("feed"));
    if (guest) wireGuestWall($("feed"), "ascoltare tutti i post audio");
    return;
  }

  const entries = feedEntries(rows, daily, evMap);
  const filtered = entries.filter(x => {
    if (feedTab === "slips") return x.kind === "slip";
    if (feedTab === "open") return x.slip && x.slip.status === "pending" && copyableLegs(x.slip, evMap).length > 0;
    if (feedTab === "follow") return FOLLOW.has(x.author);
    if (feedTab === "favteams") return x.slip && hasFavTeamOrLeague(x.slip.legs);
    if (feedTab === "saved") return BOOKMARKS.has(x.key);
    if (feedTab === "pending") return x.slip && x.slip.status === "pending";
    if (feedTab === "done") return x.slip && x.slip.status !== "pending";
    return true;
  });

  const sorted = sortFeedClean(filtered);
  const byKey = new Map(sorted.map(x => [x.key, x]));
  FEED_LAST_MAP = byKey;

  if (!FEED_SNAPSHOT_KEYS || FEED_TAB_ACTIVE !== feedTab) {
    // Primo caricamento del tab: salva TUTTE le chiavi presenti nello snapshot (nessun falso "nuovo post")
    FEED_TAB_ACTIVE = feedTab;
    FEED_SNAPSHOT_KEYS = new Set(sorted.map(x => x.key));
    FEED_RENDERED_KEYS = sorted.map(x => x.key);
    FEED_LIVE_SIG = feedLiveSig(sorted);
    FEED_PENDING_NEW = [];
    renderNewPostsPill();
    renderFeedList({ auto });
    return;
  }

  // Sono arrivati i risultati live (o una partita e' iniziata/finita): le schedine in diretta salgono in cima e quelle
  // finite tornano al loro posto. Solo se sei in cima al feed, per non spostarti il post che stai leggendo.
  const liveSig = feedLiveSig(sorted);
  if (liveSig !== FEED_LIVE_SIG && window.scrollY < 400) {
    FEED_LIVE_SIG = liveSig;
    const shown = new Set(FEED_RENDERED_KEYS);
    FEED_RENDERED_KEYS = sorted.map(x => x.key).filter(k => shown.has(k));
  }

  // Aggiornamento in background mentre l'utente legge:
  // individua solo i post DAVVERO assenti dallo snapshot precedente
  const trulyNew = sorted.filter(x => !FEED_SNAPSHOT_KEYS.has(x.key));
  const mineNew = trulyNew.filter(x => ME && x.author === ME.id);
  const othersNew = trulyNew.filter(x => !(ME && x.author === ME.id));

  if (mineNew.length) {
    const mineKeys = mineNew.map(x => x.key);
    for (const k of mineKeys) FEED_SNAPSHOT_KEYS.add(k);
    const mSet = new Set(mineKeys);
    FEED_RENDERED_KEYS = [...mineKeys, ...FEED_RENDERED_KEYS.filter(k => !mSet.has(k))];
  }

  // Mantieni solo chiavi ancora esistenti nei nuovi pendenti + aggiungi eventuali nuovi arrivati
  const pendSet = new Set(FEED_PENDING_NEW.filter(k => byKey.has(k) && !FEED_SNAPSHOT_KEYS.has(k)));
  for (const x of othersNew) pendSet.add(x.key);
  FEED_PENDING_NEW = [...pendSet].sort((a, b) => ((byKey.get(b)?.act || 0) - (byKey.get(a)?.act || 0)));

  // Aggiorna i contenuti delle card gia' renderizzate (es. nuovi commenti o esiti) senza spostare l'ordine
  FEED_RENDERED_KEYS = FEED_RENDERED_KEYS.filter(k => byKey.has(k));
  renderNewPostsPill();
  renderFeedList({ auto });
}

function renderMarkets(rows) {
  $("markets").innerHTML = `<tr><th>Tipo di giocata</th><th class="r">Giocate</th><th class="r">Indovinate</th><th class="r">Rendimento</th></tr>` +
    (rows.length ? rows.map(r => `<tr><td>${esc(r.label)}</td><td class="r">${r.n}</td><td class="r">${r.hit}%</td><td class="r ${r.flat_roi > 0 ? "pos" : "neg"}">${pct(r.flat_roi)}</td></tr>`).join("")
      : `<tr><td colspan="4" class="empty">In attesa dei primi risultati…</td></tr>`);
}
function renderLeagues(rows) {
  $("leagues").innerHTML = `<tr><th>Competizione</th><th class="r">Schedine</th><th class="r">Vinte</th><th class="r">Perse</th></tr>` +
    (rows.length ? rows.map(r => `<tr><td>${esc(r.league)}<div class="help" style="margin:0">${esc(r.country)}</div></td><td class="r">${r.slips}</td><td class="r">${r.won || 0}</td><td class="r">${r.lost || 0}</td></tr>`).join("")
      : `<tr><td colspan="4" class="empty">Nessun dato</td></tr>`);
}
document.addEventListener("click", e => {
  const card = e.target.closest?.("[data-open-post]");
  if (!card || e.target.closest("button, a, audio, details, summary, input, textarea, .ap-player")) return;
  e.stopPropagation();
  openPostModal(card.dataset.openPost);
});
document.addEventListener("keydown", e => {
  if (e.key !== "Enter" || !e.target.matches?.("[data-open-post]")) return;
  openPostModal(e.target.dataset.openPost);
});
