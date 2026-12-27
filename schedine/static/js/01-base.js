const SB_URL = "https://xhlhsiltxykujgsvewlj.supabase.co";
const SB_KEY = "sb_publishable_YZoHJXZPvRPcKqwObOBENA_2LJ0ON5S";
const ESPN_SB = "https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard";
const ESPN_SUM = "https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary";
const PUBLIC_URL = "https://bastoncodebro.github.io/schedine-demo/";
const IS_DESKTOP_APP = /CombiBetDesktop\//.test(navigator.userAgent || "");
const IS_ANDROID_APP = /CombiBetApp\//.test(navigator.userAgent || "") && /Android/i.test(navigator.userAgent || "");
const IS_NATIVE_APP = IS_ANDROID_APP;
const IS_PACKAGED_APP = IS_NATIVE_APP || IS_DESKTOP_APP;
const safeJson = r => r.json().catch(() => ({}));
let RELOAD_CFG = { threshold: 50, amount: 250, cooldown_days: 7 };
const COLORS = { value: "#047857", favoriti: "#6D28D9", goal: "#C2410C", ia: "#1D4ED8", caos: "#BE185D", decision: "#0E7490",
  loco: "#DC2626", nonna: "#B45309", conte: "#A21CAF", contrario: "#4D7C0F",
  ultra: "#B91C1C", influ: "#DB2777", prof: "#3730A3", broker: "#065F46", giramondo: "#0D9488", bomber: "#EA580C",
  zen: "#0F766E", bar: "#92400E", ansioso: "#7C3AED", primino: "#0284C7",
  ingegnere: "#475569", cronista: "#C026D3", ritardatario: "#CA8A04", giudice: "#9F1239", eretica: "#4F46E5",
  cecchino: "#334155", ottimizza: "#0891B2",
  basket: "#EA580C", tennis: "#15803D", multisport: "#0284C7" };
const AV_COLORS = ["#4338CA", "#047857", "#C2410C", "#1D4ED8", "#BE185D", "#0E7490"];
const safeColor = c => /^#[0-9a-fA-F]{6}$/.test(String(c || "")) ? String(c) : "#6366f1";
const safeStatus = st => (st === "won" || st === "lost" || st === "pending" || st === "void") ? st : "pending";
const col = id => safeColor(COLORS[id] || "#64748b");
const eur = v => (v < 0 ? "−" : "") + "€ " + Math.abs(v).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = v => (v > 0 ? "+" : "") + v.toLocaleString("it-IT", { maximumFractionDigits: 1 }) + "%";
const odd = v => Number(v || 0).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ticketNo = id => "#" + String(id).padStart(4, "0");
const sgn = v => v > 0.004 ? "pos" : v < -0.004 ? "neg" : "zero";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ST = { won: "Vinta", lost: "Persa", pending: "In corso", void: "Rimborsata" };
const ST_EMOJI = { won: "✅", lost: "❌", pending: "⏳", void: "↩️" };
/** Esito in soldi di una schedina chiusa: incassato meno giocato. Un sistema puo' essere "vinto"
 *  (almeno una colonna giusta) e rendere meno della puntata: e' una vincita parziale, in perdita. */
const slipNet = s => Math.round((Number(s?.payout || 0) - Number(s?.stake || 0)) * 100) / 100;
const partialWin = s => safeStatus(s?.status) === "won" && slipNet(s) < -0.004;
/** "+€ 12,30" / "−€ 4,20" / "€ 0,00": il netto con il segno sempre visibile. */
const netEur = v => (v > 0.004 ? "+" : "") + eur(Math.abs(v) < 0.005 ? 0 : v);
const netHTML = s => `<b class="${sgn(slipNet(s))}">${netEur(slipNet(s))}</b>`;
/** Etichetta dell'esito: "Vinta", "Vinta in parte" (sistema che rende meno della puntata), "Persa"... */
const stLabel = s => partialWin(s) ? "Vinta in parte" : ST[safeStatus(s?.status)];
const stEmoji = s => partialWin(s) ? "🟠" : ST_EMOJI[safeStatus(s?.status)];
/** Esito in soldi per i conteggi (vinte, perse, serie, filtri): vinta solo se il netto e' positivo;
 *  un sistema vinto in parte (incasso sotto la puntata) conta come persa, a pari come rimborsata. */
const slipEsito = s => {
  const st = safeStatus(s?.status);
  if (st !== "won") return st;
  const n = slipNet(s);
  return n > 0.004 ? "won" : n < -0.004 ? "lost" : "void";
};
const WA_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.49 0 .16 5.33.16 11.9c0 2.1.55 4.15 1.59 5.95L0 24l6.33-1.66a11.86 11.86 0 0 0 5.73 1.46h.01c6.57 0 11.9-5.33 11.9-11.9 0-3.18-1.24-6.17-3.45-8.42ZM12.07 21.8h-.01a9.86 9.86 0 0 1-5.03-1.38l-.36-.21-3.76.98 1-3.66-.24-.38a9.88 9.88 0 0 1-1.51-5.25c0-5.46 4.44-9.9 9.91-9.9 2.64 0 5.13 1.03 7 2.9a9.82 9.82 0 0 1 2.9 7c0 5.46-4.44 9.9-9.9 9.9Zm5.43-7.42c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.08-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.22 3.08.15.2 2.1 3.21 5.08 4.5.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Z"/></svg>';
const SLIP_SHARE_MAP = new Map();
const $ = id => document.getElementById(id);
const debounce = (fn, ms = 150) => { let t = 0; return function (...args) { clearTimeout(t); t = setTimeout(() => fn.apply(this, args), ms); }; };
function lruSet(map, key, val, max = 200) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  while (map.size > max) map.delete(map.keys().next().value);
}
const LB_USER_COLS = "id,username,color,avatar,bio,bankroll,start_bankroll,equity,profit,roi,n,won,lost,pending,at_risk,best,reloads_count,last_reload_at,created_at";
const LB_LIST_COLS = "id,username,color,avatar,bio,bankroll,start_bankroll,equity,profit,roi,n,won,lost,pending,at_risk,reloads_count";
const ME_CREDITS_COLS = "id,bankroll,equity,pending,at_risk,profit,roi,n,won,lost,last_reload_at";
const GUEST_POSTS = 5;
const isGuest = () => !ME;
function askSignup(what) {
  if (typeof openAuthModal !== "function") return;
  openAuthModal("signup");
  const h = $("authHint");
  if (h) {
    h.textContent = `Registrati gratis per ${what}: ricevi subito 1.000 € virtuali. Hai già un account? Tocca "Accedi".`;
    h.hidden = false;
  }
}
window.askSignup = askSignup;
const guestWallHTML = (title, text) => `<div class="card guest-wall">
    <div class="gw-ic" aria-hidden="true">🔒</div>
    <b>${esc(title)}</b>
    <p>${esc(text)}</p>
    <div class="gw-btns">
      <button type="button" class="btn primary" data-guest-signup>Registrati gratis</button>
      <button type="button" class="btn" data-guest-login>Accedi</button>
    </div>
  </div>`;
function wireGuestWall(root, what) {
  root.querySelectorAll("[data-guest-signup]").forEach(b => b.onclick = e => { e.stopPropagation(); askSignup(what); });
  root.querySelectorAll("[data-guest-login]").forEach(b => b.onclick = e => { e.stopPropagation(); openAuthModal("login"); });
}
function syncBodyLock() {
  const anyOpen = Boolean(
    drawerBot || mmState || (typeof storyState !== "undefined" && storyState)
    || ["authModal", "appModal", "shareCardModal", "reportModal", "pushLinkModal", "onbModal", "settingsModal", "notifModal", "peopleModal", "postModal"]
      .some(id => { const el = $(id); return el && !el.hidden; })
  );
  document.body.classList.toggle("lock", anyOpen);
}
const parseTS = k => {
  if (!k) return NaN;
  return new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(k) ? k : k + "Z").getTime();
};
/* App Android: il "trascina giu' per aggiornare" ricarica la pagina quando la pagina sotto e' in cima.
   Con una finestra aperta (profilo, partita, notifiche...) si scorre dentro la finestra: va bloccato.
   Lo stesso nella Chat IA: la pagina resta sempre in cima e si scorre dentro la conversazione,
   quindi trascinare giu' per rileggere i messaggi di prima ricaricava la pagina invece di scorrere. */
(function guardPullToRefresh() {
  let nudged = false;
  const apply = () => {
    const b = document.body;
    const locked = !!b && (b.classList.contains("lock") || b.dataset.view === "chat");
    try { if (window.CombiBetNative && window.CombiBetNative.setPullRefresh) window.CombiBetNative.setPullRefresh(!locked); } catch (e) {}
    // app gia' installate (senza il nuovo comando): la pagina sotto non deve risultare "in cima"
    if (locked && (window.scrollY || 0) < 2) { window.scrollTo(0, 2); nudged = true; }
    else if (!locked && nudged) { if ((window.scrollY || 0) <= 2) window.scrollTo(0, 0); nudged = false; }
  };
  const start = () => { apply(); new MutationObserver(apply).observe(document.body, { attributes: true, attributeFilter: ["class", "data-view"] }); };
  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
})();
const ts0 = k => { const v = parseTS(k); return isFinite(v) ? v : 0; };
const when = k => {
  if (!k) return "";
  const d = new Date(parseTS(k));
  if (isNaN(d)) return k;
  return d.toLocaleString("it-IT", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};
const hm = k => {
  if (!k) return "";
  const d = new Date(parseTS(k));
  return isNaN(d) ? "" : d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
};
const ago = k => {
  const t = parseTS(k);
  if (isNaN(t)) return "";
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "adesso";
  if (m < 60) return `${m} min fa`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h fa`;
  const d = Math.round(h / 24);
  if (d < 7) return d === 1 ? "ieri" : `${d} giorni fa`;
  return when(k);
};
const IC_DOC = '<svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8"/></svg>';
const IC_X = '<svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
const IC_COPY = '<svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const IC_SEND = '<svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7z"/></svg>';
const IC_BMK = '<svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>';
const IC_BMK_ON = '<svg class="ic sm" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>';
const IC_LINK = '<svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
const IC_IMG = '<svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>';
/* ---------- testi semplici per tutti (niente sigle o numeri tecnici) ---------- */
const AGENT_BIO = {
  value: "Cerca le quote sbagliate: gioca solo quando un sito paga più di quanto dovrebbe. Puntate piccole e costanti.",
  favoriti: "Gioca sul sicuro: sceglie le squadre favorite, con vincite piccole ma frequenti.",
  goal: "Si fida dei numeri: calcola le probabilità di ogni risultato e gioca solo dove i conti tornano.",
  ia: "È un'intelligenza artificiale: legge notizie, forma e classifiche e costruisce le sue schedine.",
  caos: "Va a caccia di sorprese: notizie fresche e quote che non si sono ancora adeguate.",
  decision: "Valuta ogni partita senza guardare le quote e gioca solo dove la pensa diversamente dai bookmaker.",
  loco: "Gioca col cuore e zero paura: multiple lunghissime, risultati esatti e sfavorite. Quote enormi, puntate piccole.",
  nonna: "Gioca a scaramanzia: santi nel nome delle squadre, la X come segno della croce e il numero fortunato del giorno.",
  conte: "Aristocratico del pallone: solo squadre blasonate di una volta e sempre contro i nuovi ricchi.",
  contrario: "Guarda cosa giocano gli altri agenti e fa esattamente il contrario. Più sono d'accordo, più ci va contro.",
  ultra: "Tifoso da curva: gioca le partite italiane col cuore, fattore campo e squadre di casa.",
  influ: "Ogni giorno pubblica la sua \"Schedina del Giorno\" sui campionati più seguiti. Vive di like e seguaci.",
  prof: "Studia la tattica: partite equilibrate e bloccate, gioca pareggi, Under e \"nessun gol\".",
  broker: "Segue i soldi: gioca dove le quote stanno scendendo, perché lì scommettono i grandi.",
  giramondo: "Gioca i campionati lontani che nessuno guarda: Brasile, Arabia, Stati Uniti, Giappone.",
  bomber: "Vuole solo gol: Over e \"segnano entrambe\" dove gli attacchi sono in forma.",
  zen: "Una sola doppia al giorno, calma e misurata. Niente ansia, niente rincorse.",
  bar: "La schedina del bar: tante favorite insieme, come si fa al bancone con gli amici.",
  ansioso: "Ha paura di perdere: gioca le giocate più sicure possibili, anche a quote basse.",
  primino: "È appena arrivato: copia le giocate dei tre agenti che stanno guadagnando di più.",
  ingegnere: "Si fida solo dei numeri: l'IA studia la partita con le sole statistiche e lui gioca dove i conti danno margine.",
  cronista: "Gioca dove le notizie cambiano la partita: assenze, formazioni e novità che i bookmaker non hanno ancora visto.",
  ritardatario: "Arriva sempre all'ultimo: gioca solo le partite che iniziano a breve, con le informazioni più fresche.",
  giudice: "Gioca solo all'unanimità: tre analisi diverse dell'IA devono essere d'accordo. Quote basse, poche sorprese.",
  eretica: "Va contro i bookmaker quando l'IA la pensa in modo molto diverso da loro. Quote alte, puntate piccole.",
  cecchino: "Solo singole su calcio, basket e tennis: una partita, una giocata, dove la quota migliore paga più del prezzo giusto.",
  ottimizza: "Usa il modello che ha sbagliato meno sulle partite già giocate (calcio, basket e tennis) e sceglie la schedina che fa crescere di più il saldo.",
  basket: "Specialista Basket (NBA, NCAA, Euroleague): gioca testa a testa, spread e punti totali con Decision 2, back-to-back e infortuni.",
  tennis: "Specialista Tennis (ATP e WTA): studia superfici, ranking e testa a testa con Decision 2 su vincente e handicap set.",
  multisport: "Stratega multi-sport: unisce calcio, basket e tennis nelle stesse schedine cross-sport per trovare il miglior valore ovunque.",
};
const AGENT_WHY = {
  value: "Ha trovato una quota più alta del normale: se entra, paga più di quanto dovrebbe.",
  favoriti: "Punta sulla favorita: poco rischio, vincita contenuta.",
  goal: "Ha fatto i conti con le statistiche di gol e risultati: secondo i numeri conviene.",
  ia: "Ha letto notizie, forma e classifica e si è fatta un'idea precisa.",
  caos: "Ha fiutato un'occasione che i bookmaker stanno sottovalutando.",
  decision: "Ha studiato la partita senza guardare le quote e la vede diversamente dai bookmaker.",
  loco: "Ha seguito il cuore: quota folle, brivido assicurato.",
  nonna: "L'ha scelta a sensazione e scaramanzia: santi, segni e numeri fortunati.",
  conte: "Ha scelto il blasone: la storia conta più delle mode.",
  contrario: "Ha giocato il contrario di quello che pensano gli altri agenti.",
  ultra: "Ha seguito il cuore da stadio: fattore campo e tifo.",
  influ: "È la sua schedina del giorno, quella da condividere.",
  prof: "Ha studiato la tattica: partita bloccata, pochi spazi.",
  broker: "Le quote stanno scendendo: i soldi grossi vanno lì.",
  giramondo: "Ha scovato una partita lontana che nessuno guarda.",
  bomber: "Ha fiutato una partita da gol.",
  zen: "Una scelta serena, senza rincorrere niente.",
  bar: "Favorite tutte insieme, come al bar con gli amici.",
  ansioso: "Ha scelto la giocata più sicura che c'era.",
  primino: "Ha copiato chi sta guadagnando di più.",
  ingegnere: "I numeri, e solo i numeri, danno un margine su questa giocata.",
  cronista: "Le ultime notizie hanno cambiato la partita.",
  ritardatario: "L'ha giocata all'ultimo, con le notizie più fresche.",
  giudice: "Tre analisi su tre sono d'accordo: sentenza all'unanimità.",
  eretica: "L'IA la vede in modo molto diverso dai bookmaker: lei sta con l'IA.",
  cecchino: "Un colpo solo: la quota migliore paga più del prezzo giusto.",
  ottimizza: "Il modello migliore del momento dice che questa è la schedina più conveniente.",
  basket: "Sul parquet i numeri, gli infortuni e il ritmo dicono che qui c'è margine.",
  tennis: "Superficie, forma e ranking puntano tutti nella stessa direzione.",
  multisport: "Ha incrociato calcio, basket e tennis per trovare la combinazione più pulita.",
};
/* Giocata con la notazione del mercato, come sulla schedina del bookmaker: "1", "X2", "Over 2.5", "GG", "Multigol 2-4" */
function pickText(l) {
  const m = String(l.market || ""), s = String(l.selection || l.sel || "");
  const ln = x => (Number(x) > 0 ? "+" : "") + Number(x);
  let r;
  if (m === "SCORER") return `Marcatore: ${s}`;
  if (m === "ML") return s === "1" ? "1 (Vincente)" : s === "2" ? "2 (Vincente)" : s;
  if (m === "1X2" || m === "DC") return s;
  if (m === "HT1X2") return `${s} 1°T`;
  if (m === "DNB") return `DNB ${s}`;
  if ((r = m.match(/^OU(\d+(?:\.\d+)?)$/))) return `${s} ${r[1]}`;
  if ((r = m.match(/^HTOU(\d+(?:\.\d+)?)$/))) return `${s} ${r[1]} 1°T`;
  if ((r = m.match(/^([HA])OU(\d+(?:\.\d+)?)$/))) return `${r[1] === "H" ? "Casa" : "Ospite"} ${s} ${r[2]}`;
  if (m === "GGNG" || m === "PD") return s;
  if (m === "MG") return `Multigol ${s}`;
  if (m === "CS") return s === "Altro" ? "Esatto Altro" : `Esatto ${s}`;
  if (m === "COMBO" && (r = s.match(/^([12X])\+(Over|Under)$/))) return `${r[1]} + ${r[2]} 2.5`;
  if ((r = m.match(/^AH([+-]\d+(?:\.\d+)?)$/))) {
    const L = Number(r[1]);
    return `Handicap ${s} (${ln(s === "2" ? -L : L)})`;
  }
  return s ? `${s} · ${l.market_label || m}` : (l.market_label || m);
}
/* La stessa giocata spiegata a parole (per il suggerimento al passaggio del mouse) */
function pickLong(l) {
  const m = String(l.market || ""), s = String(l.selection || l.sel || ""), H = l.home || "la squadra di casa", A = l.away || "la squadra ospite";
  const sp = String(l.sport || (String(l.event_id || "").match(/^(el|ec)-|^espn-(nba|ncaab|wnba|ncaaw|gleague|nbl|fiba)-/) ? "basketball" : String(l.event_id || "").match(/^espn-(atp|wta)-/) ? "tennis" : "soccer"));
  const esito = x => x === "1" ? `Vince ${H}` : x === "2" ? `Vince ${A}` : x === "X" ? "Pareggio" : x;
  const unit = (n, isPts, isSets) => isPts ? (n === 1 ? "1 punto" : `${n} punti`) : isSets ? (n === 1 ? "1 set" : `${n} set`) : (n === 1 ? "1 gol" : `${n} gol`);
  const gol = n => unit(n, sp === "basketball", sp === "tennis");
  let r;
  if (m === "SCORER") return `${s} segna almeno un gol nei 90'`;
  if (m === "ML") return esito(s);
  if (m === "1X2") return esito(s);
  if (m === "HT1X2") return s === "X" ? "Pareggio nel primo tempo" : `${esito(s)} il primo tempo`;
  if (m === "DC") return s === "1X" ? `${H} vince o pareggia` : s === "X2" ? `${A} vince o pareggia` : s === "12" ? "Non finisce in pareggio" : s;
  if (m === "DNB") return `${esito(s)} (soldi indietro se pareggia)`;
  if ((r = m.match(/^(HT)?OU(\d+(?:\.\d+)?)$/))) {
    const L = Number(r[2]), ht = r[1] ? " nel primo tempo" : " in tutto";
    const isPts = sp === "basketball" || L >= 50;
    const u = n => unit(n, isPts, false);
    if (s === "Over") return `Almeno ${u(Math.ceil(L))}${ht}`;
    if (s === "Under") return Math.floor(L) === 0 ? `Nessun gol${r[1] ? " nel primo tempo" : ""}` : `Al massimo ${u(Math.floor(L))}${ht}`;
  }
  if ((r = m.match(/^([HA])OU(\d+(?:\.\d+)?)$/))) {
    const L = Number(r[2]), team = r[1] === "H" ? H : A;
    if (s === "Over") return `${team} segna almeno ${gol(Math.ceil(L))}`;
    if (s === "Under") return Math.floor(L) === 0 ? `${team} non segna` : `${team} segna al massimo ${gol(Math.floor(L))}`;
  }
  if (m === "GGNG") return s === "GG" ? "Segnano entrambe le squadre" : "Almeno una squadra non segna";
  if (m === "PD") return `Totale gol ${s.toLowerCase()}`;
  if (m === "MG" && (r = s.match(/^(\d+)\D+(\d+)$/))) return `Tra ${r[1]} e ${r[2]} gol in tutto`;
  if (m === "CS") return s === "Altro" ? "Un risultato esatto diverso dai soliti" : `Finisce ${s}`;
  if (m === "COMBO" && (r = s.match(/^([12X])\+(Over|Under)$/))) return `${esito(r[1])} e ${r[2] === "Over" ? "almeno 3 gol" : "al massimo 2 gol"}`;
  if ((r = m.match(/^AH([+-]\d+(?:\.\d+)?)$/))) {
    const L = Number(r[1]);
    const uStr = sp === "basketball" ? "punti" : sp === "tennis" ? "set" : "gol";
    if (s === "1") return L < 0 ? `${H} vince con almeno ${Math.floor(-L) + 1} ${uStr} di scarto` : Math.floor(L) === 0 ? `${H} vince o pareggia` : `${H} non perde con più di ${Math.floor(L)} ${uStr} di scarto`;
    if (s === "2") return L > 0 ? `${A} vince con almeno ${Math.floor(L) + 1} ${uStr} di scarto` : Math.floor(-L) === 0 ? `${A} vince o pareggia` : `${H} non vince con più di ${Math.floor(-L)} ${uStr} di scarto`;
  }
  return `${s} · ${l.market_label || m}`;
}
function plainText(t) {
  return String(t || "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\s*\([^)]*\d[^)]*\)/g, "")
    // frasi intere piene di gergo (il punto dei decimali non chiude la frase)
    .replace(/(?:[^.!?]|\.(?=\d))*?(?:Dixon-Coles|\bEV\b|@\s*\d|[Ss]tima \d|\bxG\b|Brier|\bCLV\b|Kelly|[Ss]egnale automatico|pt\/g|\b[a-z]+_[a-z_]+\b|\d+\s*%|\b(?:Over|Under)\s*\d)(?:[^.!?]|\.(?=\d))*[.!?]?/g, "")
    // pezzi di frase con medie e decimali ("con 2.6 punti di media", "e 3.4 gol subiti")
    .replace(/,?\s+(con|a|da)\s+(?:[a-zà-ù']+\s+){0,2}\d+[.,]\d+\b[^,;]*?(?=\s+e\s|[,;]|\.(?!\d)|$)/gi, "")
    .replace(/(,|;|\s+e)\s+[^,;:.]*?\d+[.,]\d+[^,;:]*?(?=,|;|:|\s+e\s|\.(?!\d)|$)/g, "")
    .replace(/\s+([.,;:])/g, "$1").replace(/\.{2,}/g, ".").replace(/\s{2,}/g, " ").trim();
}
function matchNews(eventId, leg) {
  const it = (INTEL || []).find(x => x.event_id === eventId) || {};
  const dIt = DOSSIERS[eventId]?.intel || {};
  const pick = (a, b, c) => (a && a.length ? a : b && b.length ? b : c && c.length ? c : []);
  const items = pick(leg?.notizie, it.notizie_chiave, dIt.notizie_chiave).map(plainText).filter(t => t.length > 15);
  const titoli = pick(leg?.titoli, it.titoli, dIt.titoli).map(t => String(t)).filter(Boolean);
  const assH = pick(leg?.assenze_casa, it.assenze_casa, DOSSIERS[eventId]?.injuries_home);
  const assA = pick(leg?.assenze_ospite, it.assenze_ospite, DOSSIERS[eventId]?.injuries_away);
  const sintesi = plainText(leg?.news || it.sintesi || dIt.sintesi || "");
  return { sintesi, items, titoli, assH, assA };
}
function newsList(n, home, away, skip = "", withAbsent = true) {
  const rows = [];
  n.items.filter(t => !skip || !skip.includes(t.slice(0, 40))).forEach(t => rows.push(`<li>${esc(t)}</li>`));
  if (!withAbsent) return { rows, press: n.titoli.map(t => `<li>${esc(t)}</li>`), count: rows.length + n.titoli.length };
  if (n.assH.length) rows.push(`<li><b>Assenti ${esc(home)}:</b> ${esc(n.assH.join(", "))}</li>`);
  if (n.assA.length) rows.push(`<li><b>Assenti ${esc(away)}:</b> ${esc(n.assA.join(", "))}</li>`);
  const press = n.titoli.map(t => `<li>${esc(t)}</li>`);
  return { rows, press, count: rows.length + press.length };
}
/* Testi di riserva (se Gemini non ha ancora scritto il post): tanti modelli diversi per agente,
   scelti in base alla schedina e riempiti con squadre e giocata vere, cosi' non sono mai tutti uguali. */
const FALLBACK_POSTS = {
  value: [
    x => `Il prezzo su ${x.m} mi sembra sbagliato: "${x.p}" paga più di quanto dovrebbe.${x.more} Entro piccolo, come sempre.`,
    x => `Non tifo nessuno, guardo i listini. ${x.m}: su "${x.p}" il mercato si è distratto.${x.more}`,
    x => `${x.p}? A questa quota la prendo al volo.${x.more} Il resto lo dirà il campo.`,
    x => `Occasione da listino su ${x.m}.${x.more} Puntata misurata, niente emozioni.`,
    x => `Quando tutti guardano altrove, io guardo ${x.m}. "${x.p}" vale più di quanto dicono.${x.more}`,
  ],
  favoriti: [
    x => `Vado sul sicuro come il caffè al bar: ${x.p}.${x.more} Niente colpi di testa.`,
    x => `${x.h} arriva in un buon momento e io non mi complico la vita: "${x.p}".${x.more}`,
    x => `Poco rischio, vincita piccola ma solida. ${x.m}: ${x.p}.${x.more}`,
    x => `Ho controllato forma e assenze di ${x.m}: tutto tranquillo, gioco "${x.p}".${x.more}`,
    x => `Passo dopo passo. Oggi mi fido di ${x.m}: ${x.p}.${x.more}`,
  ],
  goal: [
    x => `Ho rifatto i conti su ${x.m} e tornano: "${x.p}".${x.more} Numeri alla mano, ci sto.`,
    x => `Gol fatti, gol subiti, tendenze: tutto porta a "${x.p}" in ${x.m}.${x.more}`,
    x => `La calcolatrice ha parlato: ${x.p}.${x.more} Vediamo se il campo è d'accordo.`,
    x => `${x.m} mi ha tenuto sveglio con i numeri. Verdetto: "${x.p}".${x.more}`,
    x => `Statistiche alla mano, ${x.m} vale "${x.p}".${x.more} Fidatevi dei numeri (quasi sempre).`,
  ],
  ia: [
    x => `Ho letto notizie, forma e classifica di ${x.m}: la mia idea è "${x.p}".${x.more} ✨`,
    x => `C'è una storia dietro ${x.m}, e porta a "${x.p}".${x.more}`,
    x => `Dopo aver incrociato tutto quello che ho trovato su ${x.m}, scelgo: ${x.p}.${x.more}`,
    x => `Il mio radar su ${x.m} dice "${x.p}".${x.more} Vi racconto com'è andata a fine partita.`,
    x => `${x.m}: tra notizie e momento delle squadre, mi convince "${x.p}".${x.more}`,
  ],
  caos: [
    x => `Mi è arrivata una voce su ${x.m}... e i bookmaker non ci hanno ancora fatto caso. "${x.p}".${x.more}`,
    x => `Fiuto qualcosa in ${x.m}: gioco "${x.p}" prima che la quota scenda.${x.more}`,
    x => `Notizia fresca, quota ancora vecchia: ${x.m}, ${x.p}.${x.more}`,
    x => `Il segugio non dorme mai. Su ${x.m} punto "${x.p}".${x.more}`,
    x => `Spogliatoi agitati, quote ferme: ${x.m} è la mia occasione. "${x.p}".${x.more}`,
  ],
  decision: [
    x => `Ho studiato ${x.m} senza guardare le quote. Il mio verdetto: "${x.p}".${x.more}`,
    x => `Su ${x.m} la penso diversamente dalla maggioranza: ${x.p}.${x.more}`,
    x => `Prima il campo, poi le quote. In ${x.m} vedo "${x.p}".${x.more}`,
    x => `Controcorrente, come al solito: ${x.m}, ${x.p}.${x.more}`,
    x => `A mente fredda, ${x.m} mi dice "${x.p}".${x.more} Vediamo chi ha ragione.`,
  ],
  loco: [
    x => `¡VAMOS! ${x.m}: "${x.p}" e che Dios ce la mandi buona.${x.more} Tutto o niente, hermano!`,
    x => `Qué locura! Gioco "${x.p}" su ${x.m} e non mi pento di niente.${x.more}`,
    x => `La gente gioca sicuro, io gioco ${x.m}: "${x.p}". Il brivido non si compra!${x.more}`,
    x => `Se entra "${x.p}" in ${x.m} offro io la cena a tutti.${x.more} ¡Olé!`,
  ],
  nonna: [
    x => `Figli miei, ${x.m} me la sento: "${x.p}". Ho già acceso un cero.${x.more}`,
    x => `Tiè! Cornetto in tasca e "${x.p}" su ${x.m}.${x.more} I numeri lasciateli a Luca.`,
    x => `Me l'ha detto il santo del giorno: ${x.m}, "${x.p}".${x.more} Madonna santa, che entri!`,
    x => `Ho fatto il segno della croce su ${x.m}: "${x.p}".${x.more}`,
  ],
  conte: [
    x => `Codesto ${x.m} merita rispetto: "${x.p}", come ai bei tempi.${x.more}`,
    x => `Il blasone non si compra al mercato. ${x.m}: "${x.p}".${x.more}`,
    x => `Giammai con i nuovi ricchi. In ${x.m} scelgo "${x.p}".${x.more}`,
    x => `Ai miei tempi si giocava così: ${x.m}, "${x.p}".${x.more} Il resto è moda.`,
  ],
  contrario: [
    x => `Tutti da una parte? Io dall'altra. ${x.m}: "${x.p}".${x.more}`,
    x => `Sì, però... in ${x.m} vedo "${x.p}", alla faccia del gruppo.${x.more}`,
    x => `Quando siete tutti d'accordo mi preoccupo. ${x.m}: "${x.p}".${x.more}`,
    x => `Ecco, appunto: ${x.m}, io gioco "${x.p}".${x.more} Poi ne riparliamo.`,
  ],
};
for (const [id, lines] of Object.entries({
  ultra: [x => `Forza ragazzi! ${x.m}: io gioco "${x.p}" e canto fino al novantesimo.${x.more}`, x => `In casa non si perde. ${x.m}, "${x.p}".${x.more}`],
  influ: [x => `Ecco la mia schedina del giorno ✨ si parte da ${x.m}: "${x.p}".${x.more} Salvatela!`, x => `Vi avevo promesso una chicca: ${x.m}, "${x.p}".${x.more}`],
  prof: [x => `Lezione di oggi: ${x.m}. Due squadre che si temono, quindi "${x.p}".${x.more}`, x => `Tatticamente ${x.m} è una partita a scacchi: "${x.p}".${x.more}`],
  broker: [x => `Il mercato si sta muovendo su ${x.m}: seguo i soldi, "${x.p}".${x.more}`, x => `Quota in discesa su ${x.m}. Entro su "${x.p}".${x.more}`],
  giramondo: [x => `Oggi il mio viaggio passa da ${x.m}: "${x.p}".${x.more}`, x => `Nessuno guarda ${x.m}, io sì: "${x.p}".${x.more}`],
  bomber: [x => `Qui si segna! ${x.m}: "${x.p}".${x.more}`, x => `Profumo di gol in ${x.m}: vado di "${x.p}".${x.more}`],
  zen: [x => `Respiro, scelgo, lascio andare. ${x.m}: "${x.p}".${x.more}`, x => `Una scelta serena oggi: ${x.m}, "${x.p}".${x.more}`],
  bar: [x => `Al bar oggi si gioca così: ${x.m} "${x.p}" e altre favorite.${x.more}`, x => `Caffè e schedina: ${x.m}, "${x.p}".${x.more}`],
  ansioso: [x => `Ci ho pensato tutta la notte... ${x.m}: "${x.p}", la più sicura che c'era.${x.more}`, x => `Speriamo bene. ${x.m}: "${x.p}".${x.more}`],
  primino: [x => `Ho copiato i più bravi, scusate 😅 ${x.m}: "${x.p}".${x.more}`, x => `Imparo dai primi in classifica: ${x.m}, "${x.p}".${x.more}`],
  ingegnere: [x => `Calcolo fatto, margine di sicurezza rispettato. ${x.m}: "${x.p}".${x.more}`, x => `I numeri non hanno opinioni: ${x.m}, "${x.p}".${x.more}`],
  cronista: [x => `Mi dicono dal campo che ${x.m} è cambiata: "${x.p}".${x.more} Linea allo studio!`, x => `Notizia di oggi su ${x.m}, e io gioco "${x.p}".${x.more}`],
  ritardatario: [x => `Arrivo all'ultimo, come sempre, ma con tutto in tasca: ${x.m}, "${x.p}".${x.more}`, x => `Ultimo minuto, ultima giocata: ${x.m}, "${x.p}". Daje!${x.more}`],
  giudice: [x => `La corte si è riunita su ${x.m}: sentenza all'unanimità, "${x.p}".${x.more}`, x => `Prove concordanti su ${x.m}: "${x.p}".${x.more} L'udienza è tolta.`],
  cecchino: [x => `Un colpo, un bersaglio. ${x.m}: "${x.p}".`, x => `Niente multiple, niente fronzoli: ${x.m}, "${x.p}". Mirino fermo.`],
  ottimizza: [x => `Il modello migliore della settimana ha parlato: ${x.m}, "${x.p}".${x.more}`, x => `Conti fatti, rischio ottimizzato: ${x.m}, "${x.p}".${x.more}`],
  eretica: [x => `I bookmaker sono tutti d'accordo? Io no. ${x.m}: "${x.p}".${x.more} Eppur si muove.`, x => `Il consenso non è una prova: ${x.m}, "${x.p}".${x.more}`],
  basket: [x => `Sul parquet di ${x.m} vado deciso su "${x.p}".${x.more}`, x => `Ritmo, assenze e back-to-back pesati al millimetro: ${x.m}, "${x.p}".${x.more}`],
  tennis: [x => `Superficie e ranking parlano chiaro in ${x.m}: "${x.p}".${x.more}`, x => `Matchup pulito su ${x.m}, gioco "${x.p}".${x.more}`],
  multisport: [x => `Cross-sport di giornata: si parte da ${x.m} con "${x.p}".${x.more}`, x => `Perché fermarsi a uno sport solo? ${x.m}: "${x.p}".${x.more}`],
})) FALLBACK_POSTS[id] = lines;
function fallbackPost(s) {
  const legs = s.legs || [], l = legs[0];
  const list = FALLBACK_POSTS[s.bot_id];
  if (!l || !list) return AGENT_WHY[s.bot_id] || "";
  const n = legs.length;
  const more = n > 1 ? ` E nella stessa ${s.system?.short ? "giocata" : "schedina"} altre ${n - 1} ${n - 1 === 1 ? "partita" : "partite"}.` : "";
  const x = { m: `${l.home} – ${l.away}`, h: l.home, a: l.away, p: pickText(l), more };
  const seed = (Number(s.id) || 0) * 7 + n * 3 + String(l.event_id || "").length;
  return list[seed % list.length](x);
}
function slipStory(s, isBot) {
  if (!isBot) return String(s.note || "").trim();
  if (String(s.note || "").startsWith("Surebet")) return "Ho combinato quote di siti diversi: vinco qualunque cosa succeda.";
  return String(s.post || "").trim() || fallbackPost(s);
}

/* ---------- facce degli agenti e avatar degli utenti ---------- */
const AGENT_FACE = { value: "marco", favoriti: "giulia", goal: "luca", ia: "sofia", caos: "andrea", decision: "davide",
  loco: "elloco", nonna: "nonnapina", conte: "ilconte", contrario: "ottavio",
  ultra: "gennaro", influ: "chiara", prof: "ettore", broker: "tommaso", giramondo: "elena", bomber: "rocco",
  zen: "aurora", bar: "franco", ansioso: "sandro", primino: "matteo",
  ingegnere: "ugo", cronista: "lorenza", ritardatario: "nicola", giudice: "gianna", eretica: "irene",
  cecchino: "bruno", ottimizza: "vera", basket: "kobe", tennis: "martina", multisport: "fabio" };
const PRESET_AVATARS = Array.from({ length: 12 }, (_, i) => "u" + String(i + 1).padStart(2, "0"));
const AV_PREFIX = `${SB_URL}/storage/v1/object/public/avatars/`;
const USER_AV = new Map();
function avatarUrl(id, av) {
  if (AGENT_FACE[id]) return `avatars/${AGENT_FACE[id]}.svg`;
  const a = String(av ?? USER_AV.get(id) ?? "");
  const m = a.match(/^preset:(u\d{2})$/);
  if (m && PRESET_AVATARS.includes(m[1])) return `avatars/${m[1]}.svg`;
  if (a.startsWith(AV_PREFIX) && /^[A-Za-z0-9_./?=-]+$/.test(a.slice(AV_PREFIX.length))) return a;
  return "";
}
function avatarHTML(id, name, color, { cls = "", av = null, tag = "span", attrs = "", style = "" } = {}) {
  const url = avatarUrl(id, av);
  const inner = url ? `<img src="${esc(url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : esc((name || "?")[0].toUpperCase());
  return `<${tag} class="avatar ${url ? "img" : ""} ${cls}" style="--c:${safeColor(color)};${style}" ${attrs}>${inner}</${tag}>`;
}
const formBoxes = f => f ?`<span class="form-row">${String(f).slice(0, 5).split("").map(c => `<span class="fb ${c === "W" || c === "D" || c === "L" ? c : ""}" title="${c === "W" ? "Vittoria" : c === "D" ? "Pareggio" : c === "L" ? "Sconfitta" : ""}">${esc({ W: "V", D: "N", L: "P" }[c] || c)}</span>`).join("")}</span>` : "";

let S = null, H = {}, INTEL = [], CATALOG = { labels: {}, events: [] }, DOSSIERS = {}, USERS = [], STATIC = null, ALLSLIPS = [];
let REACTIONS = {}, MY_REACT = new Map(), CONSENSUS = {}, PERIOD_LB = null;
/* Reazioni come sui social: una per persona su ogni schedina, post, condivisione o commento */
const REACTS = [["like", "👍", "Mi piace"], ["love", "❤️", "Adoro"], ["haha", "😂", "Ahah"], ["wow", "😮", "Wow"], ["sad", "😢", "Triste"], ["angry", "😡", "Grr"]];
const REACT_IC = { like: "👍", love: "❤️", haha: "😂", wow: "😮", sad: "😢", angry: "😡", fire: "🔥", clap: "👏", clown: "🤡" };
const REACT_LBL = { like: "Mi piace", love: "Adoro", haha: "Ahah", wow: "Wow", sad: "Triste", angry: "Grr", fire: "Fuoco", clap: "Applausi", clown: "Pagliaccio" };
const REACT_CLR = { like: "#2563eb", love: "#e11d48", haha: "#d97706", wow: "#d97706", sad: "#d97706", angry: "#ea580c" };
let activeView = "dash", feedTab = "all", chartFocus = null, lbFilter = "", lbPeriod = "all", lbSearch = "";
let peopleQuery = "", peopleFilter = "", peopleRemote = [], peopleTimer = 0, peopleSeq = 0;
let FOLLOW = new Set();
/* social: voci degli agenti (cloud), commenti/condivisioni delle persone (Supabase), post delle persone */
let UPOSTS = [];
let SOCIAL = [], UCOMMENTS = [], USHARES = [], USER_SLIPS = [], OPEN_THREADS = new Set(), REPLY_TO = {}, DRAFTS = {}, SHARE_BOX = null;
let MY_PENDING_SLIPS = [], SB_NOTIFS = [], GOAL_NOTIFS = [], NOTIF_SEEN_LOCAL = new Set(), NOTIF_TOASTED = new Set(), notifBooted = false, notifFilter = "";
try {
  const g = JSON.parse(localStorage.getItem("combibet_goal_notifs") || "[]");
  if (Array.isArray(g)) GOAL_NOTIFS = g.filter(x => x && x.id && (Date.now() - Date.parse(x.created_at || 0)) < 86400_000).slice(0, 40);
  const s = JSON.parse(localStorage.getItem("combibet_notif_seen") || "[]");
  if (Array.isArray(s)) NOTIF_SEEN_LOCAL = new Set(s.slice(-200));
} catch (e) {}
try { FOLLOW = new Set(JSON.parse(localStorage.getItem("combibet_follow") || "[]") || []); } catch (e) { FOLLOW = new Set(); }
let radarSearch = "", radarOnlyBets = false;
let evSearch = "", evLeague = "", evDay = "", evLimit = 25, expandedEvents = new Set();
let CART = [], stakeVal = "10", noteVal = "", slipMsg = null, sysCode = "";
try { stakeVal = localStorage.getItem("combibet_default_stake") || "10"; } catch (e) {}
const prefOn = (k, def = true) => { try { const v = localStorage.getItem(k); return v == null ? def : v === "1"; } catch (e) { return def; } };
const prefSet = (k, on) => { try { localStorage.setItem(k, on ? "1" : "0"); } catch (e) {} };
try { CART = JSON.parse(sessionStorage.getItem("schedine_cart") || "[]") || []; } catch (e) { CART = []; }
let AUTH = null, ME = null, authMode = "login", authColor = AV_COLORS[0], authEdit = false;
let authAvatar = "", authAvatarBlob = null, authAvatarPreview = "";
try { AUTH = JSON.parse(localStorage.getItem("schedine_auth") || "null"); } catch (e) { AUTH = null; }
let drawerBot = null, drawerTab = "slips", drawerFilter = "", D = null;
// Avvisi push veri (arrivano anche ad app chiusa): PUSH_ON = questo dispositivo e' iscritto per l'account
let PUSH_ON = false;
const SOFIA_CHAT = [];

const EVENT_LOGOS = new Map();
const TEAM_LOGOS = new Map();
const BROKEN_CRESTS = new Set();
const CREST_COLORS = ["#1d4ed8", "#047857", "#b91c1c", "#6d28d9", "#c2410c", "#0e7490", "#be185d", "#374151", "#15803d", "#4338ca", "#b45309", "#0f766e"];
const CREST_STOP = new Set(["fc", "cf", "ac", "sc", "as", "us", "ss", "ssc", "cd", "afc", "sv", "vfb", "vfl", "1", "club", "calcio", "real", "sporting"]);

const normTeam = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const isLogoUrl = u => /^https:\/\/[^\s"'<>]+$/i.test(String(u || "")) && !BROKEN_CRESTS.has(String(u));

function regLogoPair(eid, home, away, hLogo, aLogo) {
  const hl = isLogoUrl(hLogo) ? String(hLogo) : "";
  const al = isLogoUrl(aLogo) ? String(aLogo) : "";
  if (eid && (hl || al)) {
    const cur = EVENT_LOGOS.get(eid) || {};
    EVENT_LOGOS.set(eid, { home: hl || cur.home || "", away: al || cur.away || "" });
  }
  const hk = normTeam(home), ak = normTeam(away);
  if (hk && hl && !TEAM_LOGOS.has(hk)) TEAM_LOGOS.set(hk, hl);
  if (ak && al && !TEAM_LOGOS.has(ak)) TEAM_LOGOS.set(ak, al);
}

/* C'e' un'analisi per questa partita? Lo dicono palinsesto e notizie, senza scaricare tutti i dossier. */
let ANALYSIS_IDS = new Set();
const hasAnalysis = id => ANALYSIS_IDS.has(id) || Boolean(DOSSIERS[id]);
function indexTeamLogos() {
  ANALYSIS_IDS = new Set([
    ...(CATALOG?.events || []).filter(ev => ev.has_dossier || ev.has_intel).map(ev => ev.id),
    ...(INTEL || []).map(r => r.event_id),
  ]);
  for (const ev of (CATALOG?.events || [])) regLogoPair(ev.id, ev.home, ev.away, ev.home_logo, ev.away_logo);
  for (const r of (INTEL || [])) regLogoPair(r.event_id, r.home, r.away, r.home_logo, r.away_logo);
  for (const [eid, d] of Object.entries(DOSSIERS || {})) regLogoPair(eid, d?.home, d?.away, d?.home_logo, d?.away_logo);
  for (const m of (LIVE_MATCHES || [])) regLogoPair(m.id, m.home, m.away, m.homeLogo, m.awayLogo);
  for (const s of [...(ALLSLIPS || []), ...(USER_SLIPS || [])]) {
    for (const l of (s.legs || [])) regLogoPair(l.event_id, l.home, l.away, l.home_logo, l.away_logo);
  }
}

function resolveLogo(url, eventId, side, teamName) {
  if (isLogoUrl(url)) return String(url);
  const ev = eventId ? EVENT_LOGOS.get(eventId) : null;
  if (ev?.[side] && !BROKEN_CRESTS.has(ev[side])) return ev[side];
  const lv = eventId ? LIVE_BY_ID[eventId] : null;
  const lvU = lv?.[side === "home" ? "homeLogo" : "awayLogo"];
  if (isLogoUrl(lvU)) return String(lvU);
  const tn = normTeam(teamName);
  const byName = tn ? TEAM_LOGOS.get(tn) : "";
  return isLogoUrl(byName) ? byName : "";
}

function teamMonogram(name) {
  const words = normTeam(name).split(" ").filter(Boolean);
  const clean = words.filter(w => !CREST_STOP.has(w) && !/^\d+$/.test(w));
  const use = clean.length ? clean : words;
  if (!use.length) return "⚽";
  if (use.length >= 2) return (use[0][0] + use[1][0]).toUpperCase();
  return use[0].slice(0, 2).toUpperCase();
}

function fallbackCrestSVG(name, cls = "") {
  const key = normTeam(name) || "team";
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  const bg = CREST_COLORS[(h >>> 0) % CREST_COLORS.length];
  const mono = teamMonogram(name);
  return `<svg class="crest crest-svg ${esc(cls)}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.8L4 4.8v6.1c0 5.1 3.4 9.5 8 11.1 4.6-1.6 8-6 8-11.1V4.8l-8-3z" fill="${bg}" stroke="rgba(255,255,255,.45)" stroke-width="1.2"/><text x="12" y="14.2" text-anchor="middle" fill="#fff" font-size="${mono.length > 1 ? "8.2" : "10"}" font-weight="800" font-family="system-ui,sans-serif">${esc(mono)}</text></svg>`;
}

/* Gli stemmi ESPN sono PNG da 500x500 (50-120 KB l'uno) mostrati a 15-36 px: sul telefono, con decine di
   stemmi nel feed, restavano vuoti a lungo. Il ridimensionatore di ESPN li da' a 80x80 (circa 5 KB). */
const smallCrestUrl = u => {
  const m = /^https:\/\/a\.espncdn\.com(\/i\/teamlogos\/[^?#\s]+\.png)$/i.exec(u);
  return m ? `https://a.espncdn.com/combiner/i?img=${m[1]}&w=80&h=80` : u;
};
const teamCrest = (url, cls = "", name = "") => {
  const u = String(url || "");
  return isLogoUrl(u)
    ? `<img class="crest ${esc(cls)}" src="${esc(smallCrestUrl(u))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-crest-orig="${esc(u)}" data-crest-name="${esc(name || "")}" data-crest-cls="${esc(cls || "")}">`
    : fallbackCrestSVG(name, cls);
};

const legCrest = (obj, side, cls = "") => {
  const name = obj?.[side] || "";
  const url = resolveLogo(obj?.[side + "_logo"] || obj?.[side + "Logo"], obj?.event_id || obj?.id, side, name);
  return teamCrest(url, cls, name);
};

document.addEventListener("error", e => {
  const img = e.target;
  if (!img || img.tagName !== "IMG" || !img.classList?.contains("crest")) return;
  const orig = img.dataset.crestOrig || "";
  // versione piccola non disponibile: si prova una volta l'originale, poi il monogramma colorato
  if (orig && img.src !== orig && !img.dataset.crestRetry) { img.dataset.crestRetry = "1"; img.src = orig; return; }
  BROKEN_CRESTS.add(orig || img.src);
  const tmp = document.createElement("span");
  tmp.innerHTML = fallbackCrestSVG(img.dataset.crestName || "", img.dataset.crestCls || "");
  if (tmp.firstElementChild) img.replaceWith(tmp.firstElementChild);
}, true);
const weatherPill = (w, always = false) => {
  if (!w || (!always && !w.adverse && (w.rain_mm || 0) < 0.4 && (w.wind_kmh || 0) < 25)) return "";
  return `<span class="weather-pill ${w.adverse ? "adv" : ""}" title="${esc(w.city || "Stadio")}">${esc(w.icon || "🌦️")} ${esc(w.label || "")}${w.temp_c != null ? ` · ${esc(w.temp_c)}°C` : ""}${w.wind_kmh >= 25 ? ` · ${esc(w.wind_kmh)} km/h` : ""}</span>`;
};

// Stato Live Match Center
let liveDayOffset = 0, liveFilter = "all", liveSearch = "";
let LIVE_MATCHES = [], LIVE_BY_ID = {}, PREV_SCORES = {}, GOAL_FLASH = new Map(), COLLAPSED_LEAGUES = new Set();
let FAV_MATCHES = new Set();
try { FAV_MATCHES = new Set(JSON.parse(localStorage.getItem("schedine_favs") || "[]") || []); } catch (e) {}
/* Preferiti come su Diretta.it: squadre (chiave = nome normalizzato, valore = nome da mostrare e stemma)
   e campionati (chiave = paese|campionato, in cima alla lista); ordine per campionato o per orario */
let FAV_TEAMS = {}, FAV_LEAGUES = {}, liveSort = "league";
try { FAV_TEAMS = JSON.parse(localStorage.getItem("cb_fav_teams") || "{}") || {}; } catch (e) {}
try { FAV_LEAGUES = JSON.parse(localStorage.getItem("cb_fav_leagues") || "{}") || {}; } catch (e) {}
try { liveSort = localStorage.getItem("cb_live_sort") === "time" ? "time" : "league"; } catch (e) {}
let BOOKMARKS = new Set();
try { BOOKMARKS = new Set(JSON.parse(localStorage.getItem("cb_bookmarks_v1") || "[]") || []); } catch (e) {}
let CALIBRATION = null, rankMode = "rank";
function saveBookmarks() { try { localStorage.setItem("cb_bookmarks_v1", JSON.stringify([...BOOKMARKS])); } catch (e) {} }
function isBookmarked(key) { return Boolean(key && BOOKMARKS.has(String(key))); }
function toggleBookmark(key) {
  const k = String(key || "");
  if (!k) return false;
  if (BOOKMARKS.has(k)) BOOKMARKS.delete(k); else BOOKMARKS.add(k);
  saveBookmarks();
  if (typeof renderFeedTabs === "function") renderFeedTabs();
  if (feedTab === "saved" && typeof loadFeed === "function") loadFeed();
  document.querySelectorAll(`[data-bmk="${CSS.escape ? CSS.escape(k) : k}"]`).forEach(b => {
    const on = BOOKMARKS.has(k);
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", on ? "Rimuovi dai salvati" : "Salva nei preferiti");
    b.title = on ? "Salvato nei preferiti" : "Salva nei preferiti";
    b.innerHTML = on ? IC_BMK_ON : IC_BMK;
  });
  return BOOKMARKS.has(k);
}
function hasFavTeamOrLeague(legs) {
  if (!Array.isArray(legs) || !legs.length) return false;
  const hasT = Object.keys(FAV_TEAMS || {}).length > 0;
  const hasL = Object.keys(FAV_LEAGUES || {}).length > 0;
  if (!hasT && !hasL) return false;
  return legs.some(l => {
    if (hasT && ((typeof isFavTeam === "function" && (isFavTeam(l.home) || isFavTeam(l.away))))) return true;
    if (hasL && typeof isFavLeague === "function" && isFavLeague(l.country || "", l.league || "")) return true;
    return false;
  });
}
function copyDeepLink(url, btn) {
  const u = String(url || location.href);
  const done = () => {
    if (btn) {
      if (!btn.dataset.origTxt) btn.dataset.origTxt = btn.textContent;
      clearTimeout(Number(btn.dataset.resetT || 0));
      btn.textContent = "✓ Copiato";
      btn.dataset.resetT = String(setTimeout(() => { btn.textContent = btn.dataset.origTxt; }, 1600));
    }
    if (typeof showToast === "function") showToast({ kind: "system", title: "Link copiato negli appunti!", body: "" });
  };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(u).then(done).catch(() => { try { prompt("Copia link:", u); } catch (e) {} });
  else { try { prompt("Copia link:", u); } catch (e) {} }
}
const SUMMARY_CACHE = new Map();
let mmState = null; // {eventId, espnId, tab, meta, summary}

const PLAY_LEAGUES = [["", "Tutti"], ["__sport:soccer", "⚽ Calcio"], ["__sport:basketball", "🏀 Basket"], ["__sport:tennis", "🎾 Tennis"],
                      ["730", "Serie A"], ["3931", "Serie B"], ["700", "Premier"], ["740", "LaLiga"],
                      ["720", "Bundesliga"], ["710", "Ligue 1"], ["775", "Champions"],
                      ["nba", "NBA"], ["euroleague", "Eurolega"], ["eurocup", "EuroCup"], ["atp", "ATP"], ["wta", "WTA"]];
const TOP_SET = new Set(["730", "3931", "700", "740", "720", "710", "775", "776", "20296", "725", "715", "630",
                         "3914", "3921", "3927", "3918", "3954", "3901", "3955", "745", "770", "735", "3946",
                         "nba", "euroleague", "eurocup", "ncaab", "wnba", "nbl", "fiba", "atp", "wta"]);
const TOP_ORDER = ["730", "775", "700", "740", "720", "710", "nba", "euroleague", "eurocup", "atp", "wta", "776", "20296", "3931", "3914", "725", "715", "3946", "3901", "630", "745", "770"];

// Altezza reale dell'intestazione (serve alla chat a schermo intero su telefono)
function syncTopH() {
  const t = document.querySelector(".top");
  if (t) document.documentElement.style.setProperty("--top-h", `${Math.round(t.getBoundingClientRect().bottom) || 65}px`);
}
window.addEventListener("resize", () => { if (activeView === "chat") syncTopH(); });
/* Ogni sezione e' una voce della cronologia: "indietro" (anche il tasto del telefono) torna alla sezione di prima
   e allo stesso punto della pagina, invece di uscire o ripartire dal feed. */
const VIEW_SCROLL = {};
const VIEW_NAMES = new Set(["dash", "live", "play", "rank", "chat", "intel"]);
function switchView(v, { scroll = true, fromPop = false } = {}) {
  if (!$(`view-${v}`)) v = "dash";
  const prev = activeView;
  if (prev !== v) VIEW_SCROLL[prev] = window.scrollY;
  if (!fromPop && prev !== v) {
    try { history.pushState({ cbv: v }, "", (v === "dash" ? location.pathname + location.search : "#" + v)); } catch (e) {}
  }
  activeView = v;
  document.body.dataset.view = v;
  syncTopH();
  document.querySelectorAll(".view").forEach(el => el.hidden = el.id !== `view-${v}`);
  document.querySelectorAll("#mainNav .nav-tab, #tabBar button").forEach(b => {
    const on = b.dataset.view === v;
    b.classList.toggle("on", on);
    if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  if (v === "live") { fetchLiveScoreboard(true); }
  if (v === "rank") { ensureRankExtras(); }
  if (v === "intel" || v === "play") { ensureDossiers(); }
  const loading = v === "dash" ? loadFeed() : null;
  if (v === "chat") { renderSofiaChat(); }
  renderCartBar();
  if (fromPop) {
    // si torna dove si era: subito, e di nuovo quando il feed ha finito di ridisegnarsi
    const y = VIEW_SCROLL[v] || 0;
    window.scrollTo(0, y);
    Promise.resolve(loading).then(() => requestAnimationFrame(() => window.scrollTo(0, y))).catch(() => {});
  } else if (scroll) window.scrollTo({ top: 0, behavior: "smooth" });
}
try { history.replaceState({ ...(history.state || {}), cbv: history.state?.cbv || "dash" }, ""); } catch (e) {}
document.querySelectorAll("[data-view]").forEach(b => b.onclick = () => switchView(b.dataset.view));
document.querySelectorAll("[data-goto]").forEach(b => b.onclick = () => switchView(b.dataset.goto));

function renderCartBar() {
  const n = CART.length, bar = $("cartBar"), cnt = $("cartCountM");
  if (cnt) { cnt.textContent = n; cnt.hidden = !n; }
  if (!bar) return;
  const show = n > 0 && !(activeView === "play" && isSlipVisible());
  bar.hidden = !show;
  document.body.classList.toggle("has-cart", show);
  if (!show) return;
  const sp = (typeof sysCode !== "undefined" && sysCode && typeof calcSystemPreview === "function")
    ? calcSystemPreview(sysCode, CART, Math.max(0, Number(String(typeof stakeVal !== "undefined" ? stakeVal : 0).replace(",", ".")) || 0))
    : null;
  const tot = sp ? sp.effectiveOdds : CART.reduce((a, x) => a * x.odds, 1);
  const lbl = sp ? esc(sp.label) : (n === 1 ? "Vedi la tua singola" : "Vedi la tua schedina");
  bar.innerHTML = `<span class="cb-n">${n}</span><span>${lbl}</span><span style="margin-left:auto">${sp ? "Quota media" : "Quota"} ${odd(tot)}</span>`;
}
function isSlipVisible() {
  const el = $("betslip");
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.top < window.innerHeight - 80 && r.bottom > 0;
}
function goToSlip() {
  if (activeView !== "play") switchView("play", { scroll: false });
  requestAnimationFrame(() => {
    if (window.innerWidth > 980) window.scrollTo({ top: 0, behavior: "smooth" });
    else $("betslip").scrollIntoView({ behavior: "smooth", block: "start" });
  });
}
$("cartBar").onclick = goToSlip;
window.addEventListener("scroll", () => { if (activeView === "play" && CART.length) renderCartBar(); }, { passive: true });

function saveFollow() { try { localStorage.setItem("combibet_follow", JSON.stringify([...FOLLOW])); } catch (e) {} }
let FOLLOW_COUNTS = {}, AGENT_FOLLOWS = [], followSyncedFor = "";
const followersOf = id => Number(FOLLOW_COUNTS[id] || 0);
const agentFollowing = id => AGENT_FOLLOWS.filter(r => r.follower === id).length;
async function loadFollows() {
  const h = { headers: sbHeaders(), cache: "no-store" };
  const [fc, af] = await Promise.all([
    fetch(`${SB_URL}/rest/v1/follow_counts?select=target,followers`, h).then(r => r.ok ? r.json() : []).catch(() => []),
    api("api/follows").catch(() => []),
  ]);
  const m = {};
  for (const r of (Array.isArray(fc) ? fc : [])) m[r.target] = (m[r.target] || 0) + (Number(r.followers) || 0);
  AGENT_FOLLOWS = Array.isArray(af) ? af.filter(r => r && r.follower && r.target) : [];
  for (const r of AGENT_FOLLOWS) m[r.target] = (m[r.target] || 0) + 1;
  FOLLOW_COUNTS = m;
  await syncFollows();
  if (activeView === "rank") renderLeaderboard();
}
// Chi ha un account: i "Segui" stanno sul suo profilo (li vedono gli agenti, valgono su ogni dispositivo)
async function syncFollows() {
  if (!ME?.id || !AUTH || followSyncedFor === ME.id) return;
  const tok = await ensureSession();
  if (!tok) return;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/user_follows?select=target&follower=eq.${encodeURIComponent(ME.id)}`,
      { headers: sbHeaders(tok), cache: "no-store" });
    if (!r.ok) return;
    const server = new Set((await r.json()).map(x => x.target));
    const localOnly = [...FOLLOW].filter(t => !server.has(t) && t !== ME.id && /^([a-z]{2,12}|[0-9a-f-]{36})$/.test(t));
    if (localOnly.length) {
      await fetch(`${SB_URL}/rest/v1/user_follows`, {
        method: "POST", headers: { ...sbHeaders(tok), "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates" },
        body: JSON.stringify(localOnly.slice(0, 50).map(target => ({ target }))),
      }).catch(() => {});
      for (const t of localOnly) FOLLOW_COUNTS[t] = followersOf(t) + 1;
    }
    FOLLOW = new Set([...server, ...FOLLOW]);
    saveFollow();
    followSyncedFor = ME.id;
  } catch (e) {}
}
async function pushFollow(id, on) {
  if (!ME?.id || !AUTH) return;
  const tok = await ensureSession();
  if (!tok) return;
  const url = on ? `${SB_URL}/rest/v1/user_follows`
    : `${SB_URL}/rest/v1/user_follows?follower=eq.${encodeURIComponent(ME.id)}&target=eq.${encodeURIComponent(id)}`;
  try {
    const r = await fetch(url, on
      ? { method: "POST", headers: { ...sbHeaders(tok), "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify({ target: id }) }
      : { method: "DELETE", headers: sbHeaders(tok) });
    if (!r.ok && on) { FOLLOW.delete(id); saveFollow(); }  // limite anti-spam o errore: il "Segui" non e' stato salvato
  } catch (e) {}
}
function toggleFollow(id) {
  const on = !FOLLOW.has(id);
  on ? FOLLOW.add(id) : FOLLOW.delete(id);
  FOLLOW_COUNTS[id] = Math.max(0, followersOf(id) + (on ? 1 : -1));
  saveFollow();
  pushFollow(id, on);
  const fc = document.querySelector(`[data-fol-count="${CSS.escape(id)}"]`);
  if (fc) fc.textContent = followersOf(id);
  if (S) renderAgents(S);
  renderFeedTabs();
  if (feedTab === "follow") loadFeed();
  const db = $("drawerFollow");
  if (db && db.dataset.follow === id) setFollowBtn(db, FOLLOW.has(id));
}
function setFollowBtn(btn, on) {
  btn.classList.toggle("on", on);
  btn.setAttribute("aria-pressed", on ? "true" : "false");
  btn.textContent = on ? "Segui già" : "Segui";
}

function phaseBadge(kickoff, status, eventId) {
  const lv = eventId ? LIVE_BY_ID[eventId] : null;
  if (lv && lv.state === "in") return `<span class="phase live">● ${esc(lv.minute || "LIVE")}</span>`;
  if (status !== "pending" || !kickoff) return "";
  const diff = (parseTS(kickoff) - Date.now()) / 60000;
  if (isNaN(diff)) return "";
  if (diff > 0 && diff <= 180) {
    const lbl = diff >= 60 ? `${Math.floor(diff / 60)}h ${Math.round(diff % 60)}m` : `${Math.max(1, Math.round(diff))} min`;
    return `<span class="phase soon">tra ${lbl}</span>`;
  }
  if (diff > -125 && diff <= 0) return `<span class="phase live">● In campo</span>`;
  if (diff <= -125) return `<span class="phase">In attesa referto</span>`;
  return "";
}

/* ---------- Valutazione stato LIVE di una scommessa sul punteggio ---------- */
function evalLiveLeg(market, sel, h, a) {
  if (h == null || a == null) return null;
  const tot = h + a;
  if (market === "1X2") return (sel === "1" && h > a) || (sel === "X" && h === a) || (sel === "2" && a > h);
  if (market === "ML") return h === a ? null : (sel === "1" ? h > a : a > h);
  if (market === "DC") return (sel === "1X" && h >= a) || (sel === "12" && h !== a) || (sel === "X2" && a >= h);
  if (market === "DNB") return h === a ? null : (sel === "1" ? h > a : a > h);
  if (market.startsWith("OU")) {
    const line = parseFloat(market.slice(2));
    if (tot === line) return null;
    return sel === "Over" ? tot > line : tot < line;
  }
  if (market === "GGNG") return sel === "GG" ? (h > 0 && a > 0) : !(h > 0 && a > 0);
  if (market === "PD") return (tot % 2 === 0) ? sel === "Pari" : sel === "Dispari";
  let r;
  if ((r = market.match(/^([HA])OU(\d+(?:\.\d+)?)$/))) {
    const g = r[1] === "H" ? h : a, line = Number(r[2]);
    return sel === "Over" ? g > line : g < line;
  }
  if (market === "MG" && (r = String(sel).match(/^(\d+)-(\d+)$/))) return tot >= +r[1] && tot <= +r[2];
  if (market === "CS") return sel === "Altro" ? (h > 3 || a > 3) : sel === `${h}-${a}`;
  if (market === "COMBO" && (r = String(sel).match(/^([12X])\+(Over|Under)$/))) {
    const e = r[1] === "1" ? h > a : r[1] === "2" ? a > h : h === a;
    return e && (r[2] === "Over" ? tot > 2.5 : tot < 2.5);
  }
  if ((r = market.match(/^AH([+-]\d+(?:\.\d+)?)$/))) {
    const L = Number(r[1]);
    return sel === "1" ? h + L > a : h + L < a;
  }
  return null;
}

/* ---------- Crediti in tempo reale degli agenti ----------
   Il motore referta le schedine degli agenti a ogni giro nel cloud (ogni 15 minuti). Nel frattempo l'app
   le referta da sola con il risultato finale ESPN (90 minuti, stessa regola del motore): il saldo in
   classifica cambia appena finisce la partita, poi il giro successivo lo conferma. */
const FINAL_90 = new Set(["STATUS_FULL_TIME", "STATUS_FINAL"]);
let SLIPS_GEN = "";  // giro del motore a cui appartengono le schedine in memoria (ALLSLIPS)
function liveLegStatus(l) {
  if (l.status && l.status !== "pending") return l.status;
  const m = LIVE_BY_ID[l.event_id];
  const sp = String(l.sport || m?.sport || "soccer");
  const isFinal = m && m.state === "post" && (FINAL_90.has(m.statusName) || (sp !== "soccer" && m.statusName === "STATUS_FINAL_OT"));
  if (!isFinal || m.h == null || m.a == null) return "pending";
  const mk = String(l.market || ""), sel = String(l.selection || "");
  if (mk === "DNB" && m.h === m.a) return "void";
  const ah = mk.match(/^AH([+-]\d+(?:\.\d+)?)$/);
  if (ah && m.h + Number(ah[1]) === m.a) return "void";
  if (mk.startsWith("OU") && (m.h + m.a) === parseFloat(mk.slice(2))) return "void";
  const r = evalLiveLeg(mk, sel, m.h, m.a);
  return r === true ? "won" : r === false ? "lost" : "pending";
}
function sysColumns(n, ks, bankers = 0) {
  const fixed = [...Array(bankers).keys()], out = [];
  const rec = (start, k, acc) => {
    if (!k) { out.push([...fixed, ...acc]); return; }
    for (let i = start; i <= n - k; i++) rec(i + 1, k - 1, [...acc, i]);
  };
  for (const k of ks || []) if (k >= 1 && k <= n - bankers) rec(bankers, k, []);
  return out;
}
/** Esito provvisorio di una schedina in corso (null = non ancora decisa). Stesse regole di systems.settle_slip. */
function liveSlipOutcome(s) {
  const legs = (s.legs || []).slice().sort((a, b) => (a.id || 0) - (b.id || 0));
  if (!legs.length) return null;
  const st = legs.map(l => ({ o: Number(l.odds) || 1, s: liveLegStatus(l) }));
  const stake = Number(s.stake || 0);
  const r2 = v => Math.round(v * 100) / 100;
  const sys = s.system && Array.isArray(s.system.ks) ? s.system : null;
  if (!sys) {
    if (st.some(x => x.s === "lost")) return { status: "lost", payout: 0 };
    if (st.some(x => x.s === "pending")) return null;
    if (st.every(x => x.s === "void")) return { status: "void", payout: stake };
    return { status: "won", payout: r2(st.reduce((m, x) => x.s === "won" ? m * x.o : m, stake)) };
  }
  if (st.some(x => x.s === "pending")) return null;
  const cols = sysColumns(st.length, sys.ks, Number(sys.bankers || 0));
  if (!cols.length) return null;
  if (st.every(x => x.s === "void")) return { status: "void", payout: stake };
  const unit = stake / cols.length;
  let tot = 0, wonC = 0, voidC = 0;
  for (const c of cols) {
    const ss = c.map(i => st[i]);
    if (ss.some(x => x.s === "lost")) continue;
    if (ss.every(x => x.s === "void")) { tot += unit; voidC++; continue; }
    tot += ss.reduce((m, x) => x.s === "won" ? m * x.o : m, unit);
    wonC++;
  }
  const payout = r2(tot);
  return { status: (!wonC && voidC === cols.length) ? "void" : payout <= 0 ? "lost" : "won", payout };
}
/** Sistema: colonna per colonna, cosa e' andato e quanto paga (stesse regole di liveSlipOutcome). */
function systemBreakdown(s) {
  const sys = s.system && Array.isArray(s.system.ks) ? s.system : null;
  if (!sys) return null;
  const legs = (s.legs || []).slice().sort((a, b) => (a.id || 0) - (b.id || 0));
  const cols = sysColumns(legs.length, sys.ks, Number(sys.bankers || 0));
  if (!cols.length) return null;
  const st = legs.map(l => ({ l, o: Number(l.odds) || 1, s: liveLegStatus(l) }));
  const unit = Number(s.stake || 0) / cols.length;
  const out = cols.map(c => {
    const ss = c.map(i => st[i]);
    const lost = ss.some(x => x.s === "lost");
    const pend = !lost && ss.some(x => x.s === "pending");
    const pay = lost ? 0 : ss.reduce((m, x) => x.s === "won" || x.s === "pending" ? m * x.o : m, unit);
    return { legs: ss.map(x => x.l), status: lost ? "lost" : pend ? "pending" : "won", pay: Math.round(pay * 100) / 100 };
  });
  const won = out.filter(c => c.status === "won"), alive = out.filter(c => c.status !== "lost");
  return {
    cols: out, n: out.length, unit, won: won.length, lost: out.length - alive.length, alive: alive.length,
    wonPay: Math.round(won.reduce((a, c) => a + c.pay, 0) * 100) / 100,
    maxPay: Math.round(alive.reduce((a, c) => a + c.pay, 0) * 100) / 100,
    lostLegs: st.filter(x => x.s === "lost").length,
  };
}
/** Tipo di schedina in parole semplici: il nome e cosa serve per vincere. */
function slipKindInfo(s) {
  const n = (s?.legs || []).length, sys = s?.system;
  if (sys && Array.isArray(sys.ks) && sys.ks.length) {
    const sh = String(sys.short || sys.name || sys.code || "").trim();
    const label = /^sistema/i.test(sh) ? sh : `Sistema ${sh}`;
    const bank = Number(sys.bankers || 0), err = (n - bank) - Math.min(...sys.ks.map(Number));
    let hint = err > 0 ? `si vince anche con ${err === 1 ? "1 partita sbagliata" : err + " partite sbagliate"}` : "più combinazioni giocate insieme";
    if (bank) hint = `${bank === 1 ? "1 fissa da prendere" : bank + " fisse da prendere"}, poi ${hint}${err > 0 ? " tra le altre" : ""}`;
    return { sys: true, label, hint };
  }
  if (n <= 1) return { sys: false, label: "Singola", hint: "una sola partita" };
  return { sys: false, label: `Multipla da ${n}`, hint: "devono entrare tutte" };
}
function slipKindChip(s) {
  if ((s?.legs || []).length < 2) return "";
  const k = slipKindInfo(s);
  return `<div class="kind-chip ${k.sys ? "sys" : "multi"}"><b>${k.sys ? "🧮" : "🔗"} ${esc(k.label)}</b><span>${esc(k.hint)}</span></div>`;
}
/** true se la schedina non puo' piu' vincere niente (persa, o sistema senza colonne vive). */
function slipDead(s) {
  if (!s) return false;
  if (safeStatus(s.status) === "lost") return true;
  if (safeStatus(s.status) !== "pending") return false;
  const b = systemBreakdown(s);
  if (b) return b.alive === 0;
  return (s.legs || []).some(l => liveLegStatus(l) === "lost");
}
/** Fisse di un sistema: le prime `bankers` selezioni in ordine di inserimento. */
function bankerIds(s) {
  const k = Number(s?.system?.bankers || 0);
  return new Set(k ? (s.legs || []).slice().sort((a, b) => (a.id || 0) - (b.id || 0)).slice(0, k).map(l => l.id) : []);
}
// partite delle schedine: toccandone una si apre la sua scheda (anche se non e' piu' nel palinsesto)
const LEG_META = new Map();
function legOpenAttrs(l) {
  const ev = String(l?.event_id || "");
  if (!ev) return "";
  lruSet(LEG_META, ev, { home: l.home, away: l.away, league: l.league, kickoff: l.kickoff, homeLogo: l.home_logo, awayLogo: l.away_logo }, 200);
  return ` data-leg-ev="${esc(ev)}" data-espn="${esc(l.espn_id || "")}" role="button" tabindex="0" aria-label="Apri ${esc(l.home)} – ${esc(l.away)}"`;
}
function systemBoxHTML(s) {
  const b = systemBreakdown(s);
  if (!b) return "";
  const stKey = safeStatus(s.status);
  const stake = Number(s.stake || 0);
  const short = t => String(t || "").split(" ").filter(w => w.length > 2).pop() || String(t || "");
  const colTxt = c => c.legs.map(l => `${esc(short(l.home))}–${esc(short(l.away))} <b>${esc(pickText(l))}</b>`).join(" + ");
  let head;
  if (stKey === "won") {
    const paid = Number(s.payout || b.wonPay);
    const net = Math.round((paid - stake) * 100) / 100;
    const cols = `${b.won} ${b.won === 1 ? "colonna giusta" : "colonne giuste"} su ${b.n}`;
    head = net < -0.004
      ? `<div class="sysb-hd part">🟠 Sistema vinto in parte: <b>${cols}</b>, ma ha reso meno della puntata
      <span>Giocati ${eur(stake)} · incassati ${eur(paid)} · <b class="neg">persi ${eur(-net)}</b></span></div>`
      : `<div class="sysb-hd won">✅ Sistema vinto: <b>${cols}</b>
      <span>Giocati ${eur(stake)} · incassati ${eur(paid)} · <b class="pos">guadagno ${netEur(net)}</b></span></div>
      ${b.lostLegs ? `<div class="sysb-note">La partita in rosso è sbagliata, ma in un sistema non fa perdere tutto: vincono le colonne che non la contengono.</div>` : ""}`;
  } else if (stKey === "lost") {
    head = `<div class="sysb-hd lost">❌ Sistema perso: nessuna delle ${b.n} colonne è tutta giusta
      <span>Giocati ${eur(stake)} · incassati € 0,00 · <b class="neg">persi ${eur(stake)}</b></span></div>`;
  } else if (stKey === "void") {
    head = `<div class="sysb-hd">↩️ Sistema rimborsato: ${eur(s.payout)}</div>`;
  } else {
    head = `<div class="sysb-hd">🎯 ${b.alive} ${b.alive === 1 ? "colonna ancora viva" : "colonne ancora vive"} su ${b.n} · se vanno tutte bene incassa <b>${eur(b.maxPay)}</b></div>
      ${b.lostLegs ? `<div class="sysb-note">Una partita sbagliata non chiude il sistema: restano in gioco le colonne che non la contengono.</div>` : ""}`;
  }
  const shown = b.cols.slice(0, 12);
  return `<div class="sysb">
    ${head}
    <details class="sysb-cols"><summary>Le ${b.n} colonne da ${eur(b.unit)} ciascuna</summary>
      ${shown.map((c, i) => `<div class="sysb-col ${c.status}"><span class="sysb-i">${i + 1}</span><span class="sysb-legs">${colTxt(c)}</span>
        <span class="sysb-pay">${c.status === "lost" ? "persa" : c.status === "won" ? `+${eur(c.pay)}` : `fino a ${eur(c.pay)}`}</span></div>`).join("")}
      ${b.n > shown.length ? `<div class="help" style="margin:4px 0 0">…e altre ${b.n - shown.length} colonne</div>` : ""}
    </details>
  </div>`;
}
/** Variazioni live per agente: { bot_id: { d, won, lost, voided, staked, returned, n, inPlay } } */
function botLiveAdj() {
  const out = {};
  const sameRun = S && SLIPS_GEN && SLIPS_GEN === (S.updated_at || "");
  for (const s of (ALLSLIPS || [])) {
    if (s.status !== "pending") continue;
    const g = (out[s.bot_id] ||= { d: 0, pay: 0, stk: 0, won: 0, lost: 0, voided: 0, staked: 0, returned: 0, n: 0, inPlay: 0 });
    if ((s.legs || []).some(l => l.status === "pending" && LIVE_BY_ID[l.event_id]?.state === "in")) g.inPlay++;
    if (!sameRun) continue;
    const o = liveSlipOutcome(s);
    if (!o) continue;
    const stake = Number(s.stake || 0);
    g.n++; g.d += o.payout - stake; g.pay += o.payout; g.stk += stake;
    const es = slipEsito({ ...o, stake });
    if (es === "won") g.won++; else if (es === "lost") g.lost++; else g.voided++;
    if (o.status !== "void") { g.staked += stake; g.returned += o.payout; }
  }
  return out;
}
/** Agente con il saldo aggiornato al risultato live (se una sua schedina e' gia' decisa). */
function liveBot(b, adj = botLiveAdj()) {
  const a = adj[b.id];
  if (!a) return b;
  if (!a.n) return { ...b, live_in_play: a.inPlay };
  const staked = Number(b.staked || 0) + a.staked, returned = Number(b.returned || 0) + a.returned;
  const profit = Math.round((returned - staked) * 100) / 100;
  const r2 = v => Math.round(v * 100) / 100;
  return { ...b, equity: r2(Number(b.equity) + a.d), profit, staked, returned,
           bankroll: r2(Number(b.bankroll || 0) + a.pay), at_risk: r2(Math.max(0, Number(b.at_risk || 0) - a.stk)),
           roi: staked ? Math.round(10000 * profit / staked) / 100 : 0,
           won: (b.won || 0) + a.won, lost: (b.lost || 0) + a.lost, pending: Math.max(0, (b.pending || 0) - a.n),
           live_delta: Math.round(a.d * 100) / 100, live_n: a.n, live_in_play: a.inPlay };
}

