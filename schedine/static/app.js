const SB_URL = "https://xhlhsiltxykujgsvewlj.supabase.co";
const SB_KEY = "sb_publishable_YZoHJXZPvRPcKqwObOBENA_2LJ0ON5S";
const ESPN_SB = "https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard";
const ESPN_SUM = "https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary";
const PUBLIC_URL = "https://bastoncodebro.github.io/schedine-demo/";
const IS_NATIVE_APP = /CombiBetApp\//.test(navigator.userAgent || "");
const COLORS = { value: "#047857", favoriti: "#6D28D9", goal: "#C2410C", ia: "#1D4ED8", caos: "#BE185D", decision: "#0E7490",
  loco: "#DC2626", nonna: "#B45309", conte: "#A21CAF", contrario: "#4D7C0F",
  ultra: "#B91C1C", influ: "#DB2777", prof: "#3730A3", broker: "#065F46", giramondo: "#0D9488", bomber: "#EA580C",
  zen: "#0F766E", bar: "#92400E", ansioso: "#7C3AED", primino: "#0284C7",
  ingegnere: "#475569", cronista: "#C026D3", ritardatario: "#CA8A04", giudice: "#9F1239", eretica: "#4F46E5" };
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
const WA_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.49 0 .16 5.33.16 11.9c0 2.1.55 4.15 1.59 5.95L0 24l6.33-1.66a11.86 11.86 0 0 0 5.73 1.46h.01c6.57 0 11.9-5.33 11.9-11.9 0-3.18-1.24-6.17-3.45-8.42ZM12.07 21.8h-.01a9.86 9.86 0 0 1-5.03-1.38l-.36-.21-3.76.98 1-3.66-.24-.38a9.88 9.88 0 0 1-1.51-5.25c0-5.46 4.44-9.9 9.91-9.9 2.64 0 5.13 1.03 7 2.9a9.82 9.82 0 0 1 2.9 7c0 5.46-4.44 9.9-9.9 9.9Zm5.43-7.42c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.08-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.22 3.08.15.2 2.1 3.21 5.08 4.5.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Z"/></svg>';
const SLIP_SHARE_MAP = new Map();
const $ = id => document.getElementById(id);
const parseTS = k => {
  if (!k) return NaN;
  return new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(k) ? k : k + "Z").getTime();
};
/* App Android: il "trascina giu' per aggiornare" ricarica la pagina quando la pagina sotto e' in cima.
   Con una finestra aperta (profilo, partita, notifiche...) si scorre dentro la finestra: va bloccato. */
(function guardPullToRefresh() {
  let nudged = false;
  const apply = () => {
    const locked = document.body && document.body.classList.contains("lock");
    try { if (window.CombiBetNative && window.CombiBetNative.setPullRefresh) window.CombiBetNative.setPullRefresh(!locked); } catch (e) {}
    // app gia' installate (senza il nuovo comando): la pagina sotto non deve risultare "in cima"
    if (locked && (window.scrollY || 0) < 2) { window.scrollTo(0, 2); nudged = true; }
    else if (!locked && nudged) { if ((window.scrollY || 0) <= 2) window.scrollTo(0, 0); nudged = false; }
  };
  const start = () => { apply(); new MutationObserver(apply).observe(document.body, { attributes: true, attributeFilter: ["class"] }); };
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
const growth = (equity, start) => start ? (equity / start - 1) * 100 : 0;
const IC_DOC = '<svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8"/></svg>';
const IC_X = '<svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
const IC_COPY = '<svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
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
};
/* Giocata con la notazione del mercato, come sulla schedina del bookmaker: "1", "X2", "Over 2.5", "GG", "Multigol 2-4" */
function pickText(l) {
  const m = String(l.market || ""), s = String(l.selection || l.sel || "");
  const ln = x => (Number(x) > 0 ? "+" : "") + Number(x);
  let r;
  if (m === "SCORER") return `Marcatore: ${s}`;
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
  const esito = x => x === "1" ? `Vince ${H}` : x === "2" ? `Vince ${A}` : x === "X" ? "Pareggio" : x;
  const gol = n => n === 1 ? "1 gol" : `${n} gol`;
  let r;
  if (m === "SCORER") return `${s} segna almeno un gol nei 90'`;
  if (m === "1X2") return esito(s);
  if (m === "HT1X2") return s === "X" ? "Pareggio nel primo tempo" : `${esito(s)} il primo tempo`;
  if (m === "DC") return s === "1X" ? `${H} vince o pareggia` : s === "X2" ? `${A} vince o pareggia` : s === "12" ? "Non finisce in pareggio" : s;
  if (m === "DNB") return `${esito(s)} (soldi indietro se pareggia)`;
  if ((r = m.match(/^(HT)?OU(\d+(?:\.\d+)?)$/))) {
    const L = Number(r[2]), ht = r[1] ? " nel primo tempo" : " in tutto";
    if (s === "Over") return `Almeno ${gol(Math.ceil(L))}${ht}`;
    if (s === "Under") return Math.floor(L) === 0 ? `Nessun gol${r[1] ? " nel primo tempo" : ""}` : `Al massimo ${gol(Math.floor(L))}${ht}`;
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
    if (s === "1") return L < 0 ? `${H} vince con almeno ${Math.floor(-L) + 1} gol di scarto` : Math.floor(L) === 0 ? `${H} vince o pareggia` : `${H} non perde con più di ${Math.floor(L)} gol di scarto`;
    if (s === "2") return L > 0 ? `${A} vince con almeno ${Math.floor(L) + 1} gol di scarto` : Math.floor(-L) === 0 ? `${A} vince o pareggia` : `${H} non vince con più di ${Math.floor(-L)} gol di scarto`;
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
  eretica: [x => `I bookmaker sono tutti d'accordo? Io no. ${x.m}: "${x.p}".${x.more} Eppur si muove.`, x => `Il consenso non è una prova: ${x.m}, "${x.p}".${x.more}`],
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
  ingegnere: "ugo", cronista: "lorenza", ritardatario: "nicola", giudice: "gianna", eretica: "irene" };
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
let PODCAST = {}, REACTIONS = {}, MY_REACTIONS = new Set(), CONSENSUS = {}, PERIOD_LB = null;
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
let activeVoiceAudio = null, activeVoiceBtn = null;
const SOFIA_CHAT = [];
const SOFIA_TTS_CACHE = new Map();
let sofiaChatAudio = null, sofiaChatBtn = null;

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

function indexTeamLogos() {
  for (const ev of (CATALOG?.events || [])) regLogoPair(ev.id, ev.home, ev.away, ev.home_logo, ev.away_logo);
  for (const r of (INTEL || [])) regLogoPair(r.event_id, r.home, r.away, r.home_logo, r.away_logo);
  for (const [eid, d] of Object.entries(DOSSIERS || {})) regLogoPair(eid, d?.home, d?.away, d?.home_logo, d?.away_logo);
  for (const m of (LIVE_MATCHES || [])) regLogoPair(m.id, m.home, m.away, m.homeLogo, m.awayLogo);
  for (const s of [...(ALLSLIPS || []), ...(USER_SLIPS || [])]) {
    for (const l of (s.legs || [])) regLogoPair(l.event_id, l.home, l.away, l.home_logo, l.away_logo);
  }
  for (const p of (PODCAST?.daily_posts || [])) {
    for (const pk of (p.picks || [])) regLogoPair(pk.event_id, pk.home, pk.away, pk.home_logo, pk.away_logo);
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
  return `<svg class="crest crest-svg ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.8L4 4.8v6.1c0 5.1 3.4 9.5 8 11.1 4.6-1.6 8-6 8-11.1V4.8l-8-3z" fill="${bg}" stroke="rgba(255,255,255,.45)" stroke-width="1.2"/><text x="12" y="14.2" text-anchor="middle" fill="#fff" font-size="${mono.length > 1 ? "8.2" : "10"}" font-weight="800" font-family="system-ui,sans-serif">${esc(mono)}</text></svg>`;
}

const teamCrest = (url, cls = "", name = "") => {
  const u = String(url || "");
  return isLogoUrl(u)
    ? `<img class="crest ${cls}" src="${esc(u)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-crest-name="${esc(name || "")}" data-crest-cls="${esc(cls || "")}">`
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
  if (img.src) BROKEN_CRESTS.add(img.src);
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
const SUMMARY_CACHE = new Map();
let mmState = null; // {eventId, espnId, tab, meta, summary}

const PLAY_LEAGUES = [["", "Tutti"], ["730", "Serie A"], ["3931", "Serie B"], ["700", "Premier"], ["740", "LaLiga"],
                      ["720", "Bundesliga"], ["710", "Ligue 1"], ["775", "Champions"], ["776", "Europa L."],
                      ["725", "Eredivisie"], ["715", "Portogallo"], ["630", "Brasile"]];
const TOP_SET = new Set(["730", "3931", "700", "740", "720", "710", "775", "776", "20296", "725", "715", "630",
                         "3914", "3921", "3927", "3918", "3954", "3901", "3955", "745", "770", "735", "3946"]);
const TOP_ORDER = ["730", "775", "700", "740", "720", "710", "776", "20296", "3931", "3914", "725", "715", "3946", "3901", "630", "745", "770"];

// Altezza reale dell'intestazione (serve alla chat a schermo intero su telefono)
function syncTopH() {
  const t = document.querySelector(".top");
  if (t) document.documentElement.style.setProperty("--top-h", `${Math.round(t.getBoundingClientRect().bottom) || 65}px`);
}
window.addEventListener("resize", () => { if (activeView === "chat") syncTopH(); });
function switchView(v, { scroll = true } = {}) {
  if (!$(`view-${v}`)) v = "dash";
  if (activeView === "chat" && v !== "chat") stopSofiaChatAudio();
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
  if (v === "dash") { loadFeed(); }
  if (v === "chat") { renderSofiaChat(); }
  renderCartBar();
  if (scroll) window.scrollTo({ top: 0, behavior: "smooth" });
}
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
  const tot = CART.reduce((a, x) => a * x.odds, 1);
  bar.innerHTML = `<span class="cb-n">${n}</span><span>${n === 1 ? "Vedi la tua singola" : "Vedi la tua schedina"}</span><span style="margin-left:auto">Quota ${odd(tot)}</span>`;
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
  if (market === "DC") return (sel === "1X" && h >= a) || (sel === "12" && h !== a) || (sel === "X2" && a >= h);
  if (market === "DNB") return h === a ? null : (sel === "1" ? h > a : a > h);
  if (market.startsWith("OU")) {
    const line = parseFloat(market.slice(2));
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
  if (!m || m.state !== "post" || !FINAL_90.has(m.statusName) || m.h == null || m.a == null) return "pending";
  const mk = String(l.market || ""), sel = String(l.selection || "");
  if (mk === "DNB" && m.h === m.a) return "void";
  const ah = mk.match(/^AH([+-]\d+(?:\.\d+)?)$/);
  if (ah && m.h + Number(ah[1]) === m.a) return "void";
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
    head = `<div class="sysb-hd won">✅ Sistema vinto: <b>${b.won} ${b.won === 1 ? "colonna giusta" : "colonne giuste"} su ${b.n}</b> → ha incassato <b>${eur(paid)}</b>
      <span>(${paid - stake >= 0 ? "guadagno" : "rientro parziale, perdita"} ${eur(Math.abs(paid - stake))} su ${eur(stake)} giocati)</span></div>
      ${b.lostLegs ? `<div class="sysb-note">La partita in rosso è sbagliata, ma in un sistema non fa perdere tutto: vincono le colonne che non la contengono.</div>` : ""}`;
  } else if (stKey === "lost") {
    head = `<div class="sysb-hd lost">❌ Sistema perso: nessuna delle ${b.n} colonne è tutta giusta</div>`;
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
    if (o.status === "won") g.won++; else if (o.status === "lost") g.lost++; else g.voided++;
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

/* ---------- Supabase Auth & API ---------- */
const sbHeaders = token => token ? { "apikey": SB_KEY, "Authorization": "Bearer " + token } : { "apikey": SB_KEY };
function saveAuth(a) { AUTH = a; localStorage.setItem("schedine_auth", JSON.stringify(a)); }
function clearAuth() {
  AUTH = null; ME = null; MY_PENDING_SLIPS = []; SB_NOTIFS = [];
  localStorage.removeItem("schedine_auth"); renderAuthBar(); renderNotifBadge();
}
async function ensureSession() {
  if (!AUTH || !AUTH.refresh_token) return null;
  if (!AUTH.expires_at || Date.now() / 1000 > AUTH.expires_at - 60) {
    try {
      const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: AUTH.refresh_token }),
      });
      if (!r.ok) { clearAuth(); return null; }
      const d = await r.json();
      saveAuth({ access_token: d.access_token, refresh_token: d.refresh_token,
                 expires_at: Math.floor(Date.now() / 1000) + (d.expires_in || 3600), user: d.user });
    } catch (e) { return AUTH.access_token; }
  }
  return AUTH.access_token;
}
async function loadMe() {
  if (!AUTH?.user?.id) { ME = null; MY_PENDING_SLIPS = []; SB_NOTIFS = []; renderAuthBar(); renderNotifBadge(); return; }
  try {
    const r = await fetch(`${SB_URL}/rest/v1/leaderboard_users?id=eq.${encodeURIComponent(AUTH.user.id)}&select=*`,
                          { headers: sbHeaders(), cache: "no-store" });
    if (r.ok) { const rows = await r.json(); ME = rows[0] || null; if (ME) USER_AV.set(ME.id, ME.avatar || ""); }
  } catch (e) {}
  renderAuthBar();
  if (ME) await Promise.all([loadMyPendingSlips(), loadNotifications(), syncFollows()]);
  syncPushState();
}
async function loadMyPendingSlips() {
  if (!ME?.id) { MY_PENDING_SLIPS = []; return; }
  try {
    const r = await fetch(`${SB_URL}/rest/v1/user_slips?user_id=eq.${encodeURIComponent(ME.id)}&status=eq.pending&select=id,status,user_legs(*)&order=id.desc&limit=50`,
      { headers: sbHeaders(), cache: "no-store" });
    if (r.ok) {
      const rows = await r.json();
      if (Array.isArray(rows)) MY_PENDING_SLIPS = rows;
    }
  } catch (e) {}
}
async function loadLeaderboard() {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/leaderboard_users?select=*&order=equity.desc&limit=1000`,
                          { headers: sbHeaders(), cache: "no-store" });
    if (r.ok) { USERS = await r.json(); for (const u of USERS) USER_AV.set(u.id, u.avatar || ""); CREDITS_AT = Date.now(); if (S) renderChart(H); }
  } catch (e) {}
  if (lbPeriod !== "all") await loadPeriodLeaderboard(Number(lbPeriod));
  renderLeaderboard();
  renderReloadNotice();
}
async function loadPeriodLeaderboard(days) {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/get_period_leaderboard`, {
      method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ p_days: days }), cache: "no-store",
    });
    if (r.ok) PERIOD_LB = await r.json();
  } catch (e) { PERIOD_LB = null; }
}
async function loadReactions() {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/slip_reaction_counts?select=*`, { headers: sbHeaders(), cache: "no-store" });
    if (r.ok) {
      const rows = await r.json();
      const map = {};
      for (const row of rows || []) {
        (map[row.slip_key] ||= {})[row.emoji] = row.cnt;
      }
      REACTIONS = map;
    }
    if (ME && AUTH) {
      const tok = await ensureSession();
      if (tok) {
        const mr = await fetch(`${SB_URL}/rest/v1/slip_reactions?user_id=eq.${encodeURIComponent(ME.id)}&select=slip_key,emoji`,
                               { headers: sbHeaders(tok), cache: "no-store" });
        if (mr.ok) {
          const mrows = await mr.json();
          MY_REACTIONS = new Set((mrows || []).map(x => `${x.slip_key}|${x.emoji}`));
        }
      }
    } else {
      MY_REACTIONS = new Set();
    }
  } catch (e) {}
}
async function toggleReaction(slipKey, emoji) {
  if (!ME || !AUTH) { openAuthModal("login"); return; }
  const tok = await ensureSession();
  if (!tok) { openAuthModal("login"); return; }
  const k = `${slipKey}|${emoji}`;
  const had = MY_REACTIONS.has(k);
  if (had) MY_REACTIONS.delete(k); else MY_REACTIONS.add(k);
  REACTIONS[slipKey] = REACTIONS[slipKey] || {};
  REACTIONS[slipKey][emoji] = Math.max(0, (REACTIONS[slipKey][emoji] || 0) + (had ? -1 : 1));
  loadFeed();
  try {
    if (had) {
      await fetch(`${SB_URL}/rest/v1/slip_reactions?slip_key=eq.${encodeURIComponent(slipKey)}&user_id=eq.${encodeURIComponent(ME.id)}&emoji=eq.${encodeURIComponent(emoji)}`,
                  { method: "DELETE", headers: sbHeaders(tok) });
    } else {
      await fetch(`${SB_URL}/rest/v1/slip_reactions`, {
        method: "POST", headers: { ...sbHeaders(tok), "Content-Type": "application/json", "Prefer": "resolution=ignore-duplicates" },
        body: JSON.stringify({ slip_key: slipKey, user_id: ME.id, emoji }),
      });
    }
  } catch (e) {}
}
async function loadConsensus() {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/community_consensus?select=*`, { headers: sbHeaders(), cache: "no-store" });
    if (!r.ok) return;
    const rows = await r.json();
    const map = {};
    for (const row of rows || []) {
      const ev = (map[row.event_id] ||= { total: 0, markets: {} });
      ev.total += row.picks;
      const m = (ev.markets[row.market] ||= {});
      m[row.selection] = (m[row.selection] || 0) + row.picks;
    }
    CONSENSUS = map;
  } catch (e) {}
}
async function claimReload(btn) {
  if (!ME || !AUTH) { openAuthModal("login"); return; }
  const tok = await ensureSession();
  if (!tok) return;
  if (btn) { btn.disabled = true; btn.textContent = "Accredito…"; }
  try {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/claim_bankroll_reload`, {
      method: "POST", headers: { ...sbHeaders(tok), "Content-Type": "application/json" }, body: "{}",
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.message || "Ricarica non disponibile ora");
    await Promise.all([loadMe(), loadLeaderboard()]);
    renderSlipBox();
    if (drawerBot === ME.id) openUserDrawer(ME.id);
  } catch (e) {
    alert(e.message || "Impossibile accreditare la ricarica");
    if (btn) { btn.disabled = false; btn.textContent = "♻️ Ricarica +250 € gratis"; }
  }
}
function renderReloadNotice() {
  const el = $("reloadNotice");
  if (!el) return;
  const totalEq = ME ? (Number(ME.bankroll || 0) + Number(ME.at_risk || 0)) : 9999;
  const canReload = ME && totalEq < 50 && (!ME.last_reload_at || (Date.now() - Date.parse(ME.last_reload_at)) > 7 * 86400_000);
  el.hidden = !canReload;
  if (!canReload) return;
  el.innerHTML = `<span><b>Saldo quasi esaurito (${eur(totalEq)})</b>: puoi richiedere una ricarica gratuita salva-bancarotta una volta a settimana.</span>
    <button type="button" class="btn primary sm" id="claimReloadBtn">♻️ Ricarica +250 € gratis</button>`;
  $("claimReloadBtn").onclick = () => claimReload($("claimReloadBtn"));
}
function reactBarHTML(key) {
  const rMap = REACTIONS[key] || {};
  return `<div class="reactions">${[["fire", "🔥"], ["clap", "👏"], ["clown", "🤡"]].map(([em, ic]) => {
    const cnt = rMap[em] || 0, on = MY_REACTIONS.has(`${key}|${em}`);
    return `<button type="button" class="react-btn ${on ? "on" : ""}" data-react-key="${esc(key)}" data-emoji="${em}">${ic}${cnt ? ` <span>${cnt}</span>` : ""}</button>`;
  }).join("")}</div>`;
}
function stopAllAudio(exceptEl = null) {
  if (activeVoiceAudio && activeVoiceAudio !== exceptEl && !activeVoiceAudio.paused) {
    activeVoiceAudio.pause();
    if (activeVoiceBtn) {
      activeVoiceBtn.classList.remove("on");
      activeVoiceBtn.textContent = activeVoiceBtn.dataset?.voiceLabel || "▶ Vocale";
    }
  }
  if (sofiaChatAudio && sofiaChatAudio !== exceptEl && !sofiaChatAudio.paused) {
    sofiaChatAudio.pause();
    if (sofiaChatBtn) sofiaChatBtn.textContent = "🔊 Ascolta";
    sofiaChatBtn = null;
  }
  document.querySelectorAll("audio.ap-aud").forEach(a => {
    if (a !== exceptEl && !a.paused) a.pause();
    if (a !== exceptEl && a._playBtn) a._playBtn.textContent = "▶";
  });
}
function stopSofiaChatAudio() {
  stopAllAudio();
}
function playVoiceUrl(url, btn) {
  const baseLabel = btn?.dataset?.voiceLabel || "▶ Vocale";
  if (activeVoiceAudio && activeVoiceBtn === btn && !activeVoiceAudio.paused) {
    activeVoiceAudio.pause();
    btn.classList.remove("on");
    btn.textContent = baseLabel;
    return;
  }
  stopAllAudio();
  const aud = new Audio(url);
  activeVoiceAudio = aud; activeVoiceBtn = btn;
  btn.classList.add("on"); btn.textContent = "❚❚ Pausa vocale";
  aud.play().catch(() => {});
  aud.onended = () => { btn.classList.remove("on"); btn.textContent = baseLabel; };
}
/* ---------- Tema chiaro / scuro ---------- */
function currentTheme() { return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light"; }
function applyTheme(t, save) {
  document.documentElement.setAttribute("data-theme", t);
  const meta = $("themeColor");
  if (meta) meta.setAttribute("content", t === "dark" ? "#0e1116" : "#ffffff");
  if (save) { try { localStorage.setItem("cb_theme", t); } catch (e) {} }
  renderThemeOpts();
}
function savedTheme() {
  let v = null; try { v = localStorage.getItem("cb_theme"); } catch (e) {}
  return v === "light" || v === "dark" ? v : "auto";
}
function setThemeChoice(opt) {
  if (opt === "auto") {
    try { localStorage.removeItem("cb_theme"); } catch (e) {}
    let dark = false; try { dark = matchMedia("(prefers-color-scheme: dark)").matches; } catch (e) {}
    applyTheme(dark ? "dark" : "light", false);
  } else applyTheme(opt, true);
}
function renderThemeOpts() {
  const box = $("setTheme");
  if (!box) return;
  const cur = savedTheme();
  box.querySelectorAll("[data-theme-opt]").forEach(b => {
    const on = b.dataset.themeOpt === cur;
    b.classList.toggle("on", on); b.setAttribute("aria-checked", on);
  });
}
if ($("setTheme")) $("setTheme").onclick = e => {
  const b = e.target.closest("[data-theme-opt]");
  if (b) setThemeChoice(b.dataset.themeOpt);
};
applyTheme(currentTheme(), false);
try {
  // finche' l'utente non sceglie, segue il tema del dispositivo
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", e => {
    let saved = null; try { saved = localStorage.getItem("cb_theme"); } catch (err) {}
    if (saved !== "light" && saved !== "dark") applyTheme(e.matches ? "dark" : "light", false);
  });
} catch (e) {}

function renderAuthBar() {
  renderComposer();
  const el = $("authBar");
  if (!el) return;
  if (ME) {
    const c = safeColor(ME.color);
    el.innerHTML = `<button class="user-pill" id="meBtn" title="Il tuo profilo e le tue schedine">
      ${avatarHTML(ME.id, ME.username, c, { cls: "mini", av: ME.avatar || "" })}
      <span class="u-name">${esc(ME.username)}</span><b>${eur(ME.bankroll)}</b></button>
      <button class="btn ghost hide-m" id="logoutBtn" title="Esci dall'account">Esci</button>`;
    $("meBtn").onclick = () => openUserDrawer(ME.id);
    $("logoutBtn").onclick = doLogout;
  } else {
    el.innerHTML = `<button class="btn ghost" id="openLogin">Accedi</button><button class="btn primary" id="openAuth">Registrati</button>`;
    $("openLogin").onclick = () => openAuthModal("login");
    $("openAuth").onclick = () => { authAvatar = ""; authAvatarBlob = null; openAuthModal("signup"); };
  }
  if ($("miniLb") && S) renderMiniLb();
}
function doLogout() {
  if (AUTH?.access_token) {
    fetch(`${SB_URL}/auth/v1/logout`, { method: "POST", headers: sbHeaders(AUTH.access_token) }).catch(() => {});
  }
  if (drawerBot) closeDrawer();
  clearAuth(); renderLeaderboard(); renderSlipBox();
}
function openAuthModal(mode = "login", { edit = false } = {}) {
  authMode = mode; authEdit = edit && mode === "profile";
  const profile = mode === "profile", signup = mode === "signup";
  if ($("authModal").hidden) overlayOpened();
  $("authErr").hidden = true; if ($("authOk")) $("authOk").hidden = true;
  $("authModal").hidden = false; document.body.classList.add("lock");
  $("authTitle").textContent = authEdit ? "Il tuo profilo" : profile ? "Benvenuto in CombiBet!" : "Area Giocatori";
  $("authTabs").hidden = profile; $("googleWrap").hidden = profile;
  $("authHint").hidden = !profile;
  $("authHint").textContent = authEdit ? "Cambia nickname, foto o avatar: li vedranno tutti nel feed e in classifica."
    : profile ? "Hai 1.000 € virtuali per giocare. Scegli nickname, foto o avatar che appariranno in classifica." : "";
  $("fAvatarWrap").hidden = !(signup || profile);
  if ($("fBioWrap")) $("fBioWrap").hidden = !profile;
  $("authTabs").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.tab === mode));
  if ($("fUserHint")) $("fUserHint").hidden = true;
  $("fUserWrap").hidden = !(signup || profile); $("fColorWrap").hidden = !(signup || profile); $("fUser").required = signup || profile;
  $("fEmailWrap").hidden = profile; $("fPassWrap").hidden = profile;
  $("fEmail").required = !profile; $("fPass").required = !profile;
  $("fPass").minLength = signup ? 8 : 6;
  if ($("fPassLabel")) $("fPassLabel").textContent = signup ? "Password (min 8 caratteri)" : "Password";
  $("googleBtnTxt").textContent = signup ? "Registrati con Google" : "Continua con Google";
  $("authSubmit").textContent = authEdit ? "Salva profilo" : profile ? "Salva e inizia a giocare" : signup ? "Crea account e inizia con 1.000 €" : "Accedi";
  $("fColors").innerHTML = AV_COLORS.map(c => `<button type="button" class="sw ${authColor === c ? "on" : ""}" style="--c:${c}" data-c="${c}" aria-label="Colore ${c}"></button>`).join("");
  $("fColors").querySelectorAll(".sw").forEach(b => b.onclick = () => {
    authColor = b.dataset.c;
    $("fColors").querySelectorAll(".sw").forEach(x => x.classList.toggle("on", x === b));
    renderAvatarPicker();
  });
  renderAvatarPicker();
}
function openProfileEditor() {
  if (!ME) { openAuthModal("login"); return; }
  $("fUser").value = ME.username || "";
  if ($("fBio")) $("fBio").value = ME.bio || "";
  authColor = safeColor(ME.color);
  authAvatar = ME.avatar || ""; authAvatarBlob = null; authAvatarPreview = "";
  openAuthModal("profile", { edit: true });
}
function renderAvatarPicker() {
  const wrap = $("fAvatarWrap");
  if (!wrap || wrap.hidden) return;
  const name = $("fUser").value.trim() || ME?.username || "?";
  const prevUrl = authAvatar === "upload" ? authAvatarPreview : avatarUrl("__me__", authAvatar);
  $("fAvPreview").innerHTML = `<span class="avatar xl ${prevUrl ? "img" : ""}" style="--c:${safeColor(authColor)}">${prevUrl ? `<img src="${esc(prevUrl)}" alt="">` : esc(name[0].toUpperCase())}</span>`;
  $("fAvGrid").innerHTML = PRESET_AVATARS.map(k => `<button type="button" class="av-opt ${authAvatar === "preset:" + k ? "on" : ""}" data-av="${k}" role="radio" aria-checked="${authAvatar === "preset:" + k}" aria-label="Avatar ${k}"><img src="avatars/${k}.svg" alt=""></button>`).join("");
  $("fAvGrid").querySelectorAll("[data-av]").forEach(b => b.onclick = () => { authAvatar = "preset:" + b.dataset.av; authAvatarBlob = null; renderAvatarPicker(); });
}
function readAsDataURL(file) {
  return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(file); });
}
async function resizeAvatar(file) {
  const src = await readAsDataURL(file);
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("Immagine non leggibile: prova con una foto JPG o PNG")); i.src = src; });
  const side = Math.min(img.naturalWidth, img.naturalHeight), out = 320;
  const cv = document.createElement("canvas"); cv.width = cv.height = out;
  cv.getContext("2d").drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, out, out);
  const blob = await new Promise(res => cv.toBlob(res, "image/jpeg", 0.86));
  if (!blob) throw new Error("Impossibile preparare la foto");
  return { blob, preview: cv.toDataURL("image/jpeg", 0.8) };
}
$("fAvFile").onchange = async e => {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (!f) return;
  if (f.type && !/^image\//.test(f.type)) { $("authErr").textContent = "Scegli un file immagine."; $("authErr").hidden = false; return; }
  try {
    const r = await resizeAvatar(f);
    authAvatar = "upload"; authAvatarBlob = r.blob; authAvatarPreview = r.preview;
    $("authErr").hidden = true;
    renderAvatarPicker();
  } catch (err) { $("authErr").textContent = err.message; $("authErr").hidden = false; }
};
$("fAvNone").onclick = () => { authAvatar = ""; authAvatarBlob = null; renderAvatarPicker(); };
$("fUser").addEventListener("input", () => { if (!$("fAvatarWrap").hidden) renderAvatarPicker(); checkNickSoon(); });
/* Nickname unico: si vede subito se e' libero (cosi' i tag @ puntano sempre alla persona giusta) */
let nickTimer = 0, nickSeq = 0;
const NICK_MSG = { ok: ["Nickname libero", "var(--won)"], preso: ["Nickname già usato da un'altra persona", "var(--lost)"],
  agente: ["È il nome di un agente IA: scegline un altro", "var(--lost)"], non_valido: ["Da 2 a 24 caratteri: lettere, numeri, spazio, _ . -", "var(--muted)"] };
function checkNickSoon() {
  clearTimeout(nickTimer);
  const hint = $("fUserHint"), v = $("fUser").value.trim().replace(/\s+/g, " ");
  if (!hint) return;
  if (!v || (authMode === "profile" && ME && v.toLowerCase() === String(ME.username || "").toLowerCase())) { hint.hidden = true; return; }
  nickTimer = setTimeout(async () => {
    const seq = ++nickSeq;
    try {
      const r = await fetch(`${SB_URL}/rest/v1/rpc/username_status`, {
        method: "POST", headers: { ...sbHeaders(AUTH?.access_token), "Content-Type": "application/json" },
        body: JSON.stringify({ p_name: v }),
      });
      const st = r.ok ? await r.json() : null;
      if (seq !== nickSeq || !NICK_MSG[st]) return;
      hint.textContent = NICK_MSG[st][0]; hint.style.color = NICK_MSG[st][1]; hint.hidden = false;
    } catch (e) {}
  }, 350);
}
async function saveAvatarChoice(token) {
  const uid = AUTH?.user?.id;
  if (!uid || !token) return;
  let val = authAvatar;
  if (authAvatar === "upload") {
    if (!authAvatarBlob) return;
    const up = await fetch(`${SB_URL}/storage/v1/object/avatars/${encodeURIComponent(uid)}/avatar.jpg`, {
      method: "POST", headers: { ...sbHeaders(token), "Content-Type": "image/jpeg", "x-upsert": "true", "cache-control": "3600" }, body: authAvatarBlob,
    });
    if (!up.ok) throw new Error("Caricamento della foto non riuscito, riprova o scegli un avatar.");
    val = `${AV_PREFIX}${uid}/avatar.jpg?v=${Date.now()}`;
  }
  if ((ME?.avatar || "") === (val || "")) return;
  const r = await fetch(`${SB_URL}/rest/v1/rpc/set_my_avatar`, {
    method: "POST", headers: { ...sbHeaders(token), "Content-Type": "application/json" }, body: JSON.stringify({ p_avatar: val || "" }),
  });
  if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.message || "Impossibile salvare l'avatar"); }
  authAvatarBlob = null;
}
function showAuthError(msg, mode = "login") {
  if ($("authModal").hidden || authMode !== mode) openAuthModal(mode);
  $("authErr").textContent = msg; $("authErr").hidden = false;
}

/* ---------- Accesso con Google (OAuth PKCE, senza librerie esterne) ---------- */
const PKCE_KEY = "schedine_pkce";
const NATIVE_OAUTH_REDIRECT = "combibet://auth-callback";
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sessionFrom = d => ({ access_token: d.access_token, refresh_token: d.refresh_token,
                            expires_at: Math.floor(Date.now() / 1000) + (d.expires_in || 3600), user: d.user });
async function startGoogleLogin() {
  const btn = $("googleBtn"), txt = $("googleBtnTxt"), label = txt.textContent;
  $("authErr").hidden = true; btn.disabled = true; txt.textContent = "Apertura di Google…";
  const reset = () => { btn.disabled = false; txt.textContent = label; };
  try {
    if (!window.crypto?.subtle) throw new Error("Questo browser non supporta l'accesso con Google: usa email e password.");
    const st = await fetch(`${SB_URL}/auth/v1/settings`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.json()).catch(() => null);
    if (st && st.external && st.external.google === false) throw new Error("L'accesso con Google non è ancora attivo: riprova più tardi o usa email e password.");
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
    localStorage.setItem(PKCE_KEY, JSON.stringify({ v: verifier, t: Date.now() }));
    const redirect = IS_NATIVE_APP ? NATIVE_OAUTH_REDIRECT : location.origin + location.pathname;
    const qs = new URLSearchParams({ provider: "google", redirect_to: redirect, code_challenge: challenge, code_challenge_method: "s256" });
    location.assign(`${SB_URL}/auth/v1/authorize?${qs}`);
    // Nelle app native il login si apre nel browser di sistema: la pagina resta qui.
    setTimeout(reset, 5000);
  } catch (err) {
    reset();
    $("authErr").textContent = err.message || "Accesso con Google non riuscito"; $("authErr").hidden = false;
  }
}
$("googleBtn").onclick = startGoogleLogin;

async function handleOAuthReturn() {
  const url = new URL(location.href);
  const hash = new URLSearchParams(location.hash.slice(1));
  const code = url.searchParams.get("code");
  const oauthErr = url.searchParams.get("error_description") || hash.get("error_description");
  if (!code && !oauthErr) return;
  ["code", "error", "error_code", "error_description", "state"].forEach(k => url.searchParams.delete(k));
  history.replaceState(null, "", url.pathname + url.search);
  let pk = null;
  try { pk = JSON.parse(localStorage.getItem(PKCE_KEY) || "null"); } catch (e) {}
  localStorage.removeItem(PKCE_KEY);
  if (oauthErr) { showAuthError("Accesso con Google annullato o non riuscito: " + oauthErr.replace(/\+/g, " ")); return; }
  if (!pk || !pk.v || Date.now() - (pk.t || 0) > 30 * 60 * 1000) {
    showAuthError("La richiesta di accesso è scaduta: premi di nuovo \"Continua con Google\".");
    return;
  }
  try {
    const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=pkce`, {
      method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ auth_code: code, code_verifier: pk.v }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.access_token) throw new Error(d.error_description || d.msg || "Accesso con Google non riuscito");
    saveAuth(sessionFrom(d));
    await Promise.all([loadMe(), loadLeaderboard()]);
    renderSlipBox();
    const created = Date.parse(d.user?.created_at || "");
    if (ME && !isNaN(created) && Date.now() - created < 15 * 60 * 1000) {
      $("fUser").value = ME.username || ""; authColor = safeColor(ME.color);
      authAvatar = ME.avatar || ""; authAvatarBlob = null;
      openAuthModal("profile");
    }
  } catch (err) {
    showAuthError(err.message || "Accesso con Google non riuscito");
  }
}
/* Link di conferma dell'email (?conferma=...): conferma l'account ed entra subito */
async function handleEmailConfirm() {
  const url = new URL(location.href);
  const tokenHash = url.searchParams.get("conferma");
  if (!tokenHash) return;
  url.searchParams.delete("conferma");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
  try {
    const r = await fetch(`${SB_URL}/auth/v1/verify`, {
      method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ type: "signup", token_hash: tokenHash }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.access_token) throw new Error("link");
    saveAuth(sessionFrom(d));
    await Promise.all([loadMe(), loadLeaderboard()]);
    renderSlipBox();
    openAuthModal("login");
    $("authTabs").hidden = true; $("googleWrap").hidden = true; $("authForm").style.display = "none";
    $("authOk").textContent = "Email confermata: il tuo account è attivo, buon divertimento!";
    $("authOk").hidden = false;
    $("authTitle").textContent = "Benvenuto in CombiBet!";
    setTimeout(() => { $("authForm").style.display = "grid"; closeAuthModal(); }, 2500);
  } catch (err) {
    showAuthError("Il link di conferma è scaduto o è già stato usato. Se non riesci ad accedere, registrati di nuovo con la stessa email per riceverne uno nuovo.");
  }
}
function closeAuthModal(fromPop = false) {
  if ($("authModal").hidden) return;
  $("authModal").hidden = true; if (!drawerBot && !mmState && $("appModal").hidden) document.body.classList.remove("lock");
  if (!fromPop) overlayClosed();
}
/* Tasto "indietro" del telefono/browser: chiude la finestra aperta invece di lasciare il sito */
let navDepth = 0, skipPop = 0, reuseOverlay = false;
function overlayOpened() {
  if (reuseOverlay) { reuseOverlay = false; navDepth++; return; }
  navDepth++; try { history.pushState({ cbo: navDepth }, ""); } catch (e) { navDepth--; }
}
function swapOverlay(closeFn, openFn) {
  // passa da una finestra all'altra riusando la stessa voce della cronologia (niente "indietro" doppio)
  closeFn(true); if (navDepth > 0) navDepth--; reuseOverlay = true; openFn();
}
function overlayClosed() {
  if (navDepth <= 0) return;
  navDepth--; skipPop++;
  try { history.back(); } catch (e) { skipPop--; }
}
window.addEventListener("popstate", () => {
  if (skipPop > 0) { skipPop--; return; }
  if (navDepth > 0) navDepth--;
  if (storyState) closeStories(true);
  else if ($("settingsModal") && !$("settingsModal").hidden) closeSettings(true);
  else if ($("notifModal") && !$("notifModal").hidden) closeNotifModal(true);
  else if ($("peopleModal") && !$("peopleModal").hidden) closePeopleModal(true);
  else if ($("postModal") && !$("postModal").hidden) closePostModal(true);
  else if (!$("authModal").hidden) closeAuthModal(true);
  else if (mmState) closeMatchModal(true);
  else if (drawerBot) closeDrawer(true);
});
$("authClose").onclick = () => closeAuthModal();
$("authModal").onclick = e => { if (e.target === $("authModal")) closeAuthModal(); };
$("authTabs").querySelectorAll("button").forEach(b => b.onclick = () => openAuthModal(b.dataset.tab));
$("authForm").onsubmit = async e => {
  e.preventDefault();
  const btn = $("authSubmit"), errBox = $("authErr");
  errBox.hidden = true; btn.disabled = true;
  const email = $("fEmail").value.trim(), password = $("fPass").value, username = $("fUser").value.trim();
  try {
    if (authMode === "profile") {
      const token = await ensureSession();
      if (!token) throw new Error("Sessione scaduta: accedi di nuovo");
      const pr = await fetch(`${SB_URL}/rest/v1/rpc/update_my_profile`, {
        method: "POST", headers: { ...sbHeaders(token), "Content-Type": "application/json" },
        body: JSON.stringify({ p_username: username, p_color: authColor }),
      });
      const pd = await pr.json().catch(() => ({}));
      if (!pr.ok) throw new Error(pd.message || "Impossibile salvare il profilo");
      await saveAvatarChoice(token);
      if ($("fBio")) {
        const br = await fetch(`${SB_URL}/rest/v1/rpc/set_my_bio`, {
          method: "POST", headers: { ...sbHeaders(token), "Content-Type": "application/json" },
          body: JSON.stringify({ p_bio: $("fBio").value.trim().slice(0, 160) }),
        });
        if (!br.ok) throw new Error("Bio non salvata, riprova");
      }
      await Promise.all([loadMe(), loadLeaderboard()]);
      closeAuthModal();
      if (drawerBot && ME && drawerBot === ME.id) openUserDrawer(ME.id);
      loadFeed();
      return;
    }
    if (authMode === "signup") {
      const sr = await fetch(`${SB_URL}/functions/v1/auth-signup`, {
        method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ username, email, password, color: authColor }),
      });
      const sd = await sr.json();
      if (!sr.ok) throw new Error(sd.error || "Registrazione non riuscita");
      if (sd.confirm) {
        // account da confermare: si entra dal link arrivato per email
        $("authOk").textContent = `Ti abbiamo mandato un'email a ${email}: apri il link per confermare e iniziare a giocare. Se non la trovi guarda nello spam.`;
        $("authOk").hidden = false;
        return;
      }
    }
    const lr = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
      method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const ld = await lr.json();
    if (!lr.ok) {
      if (ld.error_code === "email_not_confirmed" || /not confirmed/i.test(ld.error_description || ld.msg || "")) {
        throw new Error("Devi prima confermare l'email: apri il link che ti abbiamo mandato (guarda anche nello spam). Se è scaduto, registrati di nuovo con la stessa email.");
      }
      throw new Error(ld.error_description || ld.msg || "Credenziali non valide");
    }
    saveAuth({ access_token: ld.access_token, refresh_token: ld.refresh_token,
               expires_at: Math.floor(Date.now() / 1000) + (ld.expires_in || 3600), user: ld.user });
    if (authMode === "signup" && authAvatar) {
      await loadMe();
      try { await saveAvatarChoice(ld.access_token); } catch (avErr) { console.warn(avErr); }
    }
    await Promise.all([loadMe(), loadLeaderboard()]);
    renderSlipBox();
    closeAuthModal();
  } catch (err) {
    errBox.textContent = err.message || "Errore imprevisto";
    errBox.hidden = false;
  } finally { btn.disabled = false; }
};

async function detect() {
  try {
    const r = await fetch("api/state", { cache: "no-store" });
    if (r.ok && (r.headers.get("content-type") || "").includes("json")) { STATIC = false; return; }
  } catch (e) {}
  STATIC = true;
}
async function api(path, body) {
  if (STATIC) {
    let name = path.split("?")[0].replace("api/", "");
    if (name === "bot") name = "bot_" + new URLSearchParams(path.split("?")[1]).get("id");
    // state.json (14 KB) dice quando e' finito l'ultimo giro: si scarica sempre fresco. Gli altri file (alcuni MB)
    // cambiano solo a ogni giro: l'indirizzo porta il giro, cosi' il browser li riusa finche' non ne arriva uno nuovo.
    const fresh = name === "state" || !LAST_GEN;
    const r = await fetch(`data/${name}.json?${fresh ? `t=${Date.now()}` : `g=${encodeURIComponent(LAST_GEN)}`}`,
      { cache: fresh ? "no-store" : "default" });
    return r.json();
  }
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  return r.json();
}

/* ---------- grafici ---------- */
function drawChart(svg, box, tip, series, { W = 1000, Hh = 300, pad = { l: 54, r: 16, t: 14, b: 28 }, start = null, focus = null } = {}) {
  const list = series.map(s => ({
    ...s,
    items: (s.pts || []).map((p, i) => Array.isArray(p) ? { t: parseTS(p[0]), ts: p[0], v: p[1], i } : { t: NaN, ts: "", v: p, i }),
  })).filter(s => s.items.length);
  if (!list.length) { svg.innerHTML = ""; return; }
  let lo = Infinity, hi = -Infinity, maxN = 0, tMin = Infinity, tMax = -Infinity;
  list.forEach(s => {
    maxN = Math.max(maxN, s.items.length);
    s.items.forEach(p => {
      lo = Math.min(lo, p.v); hi = Math.max(hi, p.v);
      if (!isNaN(p.t)) { tMin = Math.min(tMin, p.t); tMax = Math.max(tMax, p.t); }
    });
  });
  if (start != null) { lo = Math.min(lo, start); hi = Math.max(hi, start); }
  const span = (hi - lo) || 40; lo -= span * .12; hi += span * .12;
  const useTime = isFinite(tMin) && isFinite(tMax) && tMax > tMin;
  const xPos = (p, off) => pad.l + (W - pad.l - pad.r) * (useTime && !isNaN(p.t) ? (p.t - tMin) / (tMax - tMin) : (maxN > 1 ? (p.i + off) / (maxN - 1) : .5));
  const y = v => pad.t + (Hh - pad.t - pad.b) * (1 - (v - lo) / (hi - lo));
  const css = getComputedStyle(document.body), line = css.getPropertyValue("--line"), muted = css.getPropertyValue("--muted");
  let out = `<defs>${list.map(s => `<linearGradient id="g${s.id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${s.c}" stop-opacity=".22"/><stop offset="1" stop-color="${s.c}" stop-opacity="0"/></linearGradient>`).join("")}</defs>`;
  for (let k = 0; k <= 4; k++) {
    const v = lo + (hi - lo) * k / 4;
    out += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="${line}" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"/>
            <text x="${pad.l - 10}" y="${y(v) + 4}" text-anchor="end" font-size="12" fill="${muted}">${Math.round(v)}</text>`;
  }
  if (useTime) {
    const multiDay = (tMax - tMin) > 36 * 3600 * 1000;
    for (let k = 0; k <= 4; k++) {
      const t = tMin + (tMax - tMin) * k / 4;
      const px = pad.l + (W - pad.l - pad.r) * (k / 4);
      const d = new Date(t);
      const lbl = multiDay ? d.toLocaleDateString("it-IT", { day: "2-digit", month: "short" })
                           : d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
      const anc = k === 0 ? "start" : k === 4 ? "end" : "middle";
      out += `<text x="${px.toFixed(1)}" y="${Hh - 6}" text-anchor="${anc}" font-size="11.5" fill="${muted}">${lbl}</text>`;
    }
  }
  if (start != null) out += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(start)}" y2="${y(start)}" stroke="${muted}" stroke-opacity=".6" vector-effect="non-scaling-stroke"/>`;
  const mapped = [];
  list.forEach(s => {
    const off = maxN - s.items.length;
    const pts = s.items.map(p => ({ x: xPos(p, off), y: y(p.v), v: p.v, t: p.t, ts: p.ts }));
    mapped.push({ id: s.id, name: s.name || s.id, c: s.c, pts });
    const d = pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("");
    const dim = focus && focus !== s.id;
    if (list.length === 1) out += `<path d="${d}L${pts[pts.length - 1].x},${Hh - pad.b}L${pts[0].x},${Hh - pad.b}Z" fill="url(#g${s.id})"/>`;
    out += `<path d="${d}" fill="none" stroke="${s.c}" stroke-width="${dim ? 1.4 : 2.6}" opacity="${dim ? .3 : 1}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
  });
  out += `<line class="xhair" x1="0" x2="0" y1="${pad.t}" y2="${Hh - pad.b}" stroke="${muted}" stroke-dasharray="3 3" stroke-opacity=".8" vector-effect="non-scaling-stroke" style="display:none"/>`;
  svg.innerHTML = out;
  if (!box || !tip) return;
  const xhair = svg.querySelector(".xhair");
  const show = clientX => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const sx = Math.max(pad.l, Math.min(W - pad.r, (clientX - rect.left) / rect.width * W));
    const picks = mapped.map(s => {
      let best = s.pts[0], dist = Infinity;
      s.pts.forEach(p => { const d = Math.abs(p.x - sx); if (d < dist) { dist = d; best = p; } });
      return { id: s.id, name: s.name, c: s.c, ...best };
    }).sort((a, b) => b.v - a.v);
    if (!picks.length) return;
    const cx = picks[0].x;
    xhair.setAttribute("x1", cx.toFixed(1)); xhair.setAttribute("x2", cx.toFixed(1)); xhair.style.display = "";
    const head = picks[0].ts ? when(picks[0].ts) : "";
    tip.innerHTML = (head ? `<div class="th">${esc(head)}</div>` : "")
      + picks.map(p => `<div class="tr" style="--c:${p.c}"><i></i><span>${esc(p.name)}</span><b>${eur(p.v)}</b></div>`).join("");
    tip.hidden = false;
    const leftPct = (cx / W) * 100;
    if (leftPct > 60) { tip.style.left = "auto"; tip.style.right = (100 - leftPct + 2).toFixed(1) + "%"; }
    else { tip.style.right = "auto"; tip.style.left = (leftPct + 2).toFixed(1) + "%"; }
  };
  box.onmousemove = e => show(e.clientX);
  box.ontouchmove = e => { if (e.touches[0]) show(e.touches[0].clientX); };
  box.onmouseleave = () => { xhair.style.display = "none"; tip.hidden = true; };
}
function spark(pts, c, start) {
  if (!pts || pts.length < 2) pts = [start, start];
  let lo = Math.min(...pts, start), hi = Math.max(...pts, start); const span = (hi - lo) || 10; lo -= span * .15; hi += span * .15;
  const W = 220, Hh = 46, x = i => W * i / (pts.length - 1), y = v => Hh * (1 - (v - lo) / (hi - lo));
  const d = pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const id = "s" + c.slice(1);
  return `<svg class="spark" viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".25"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs>
    <line x1="0" x2="${W}" y1="${y(start)}" y2="${y(start)}" stroke="currentColor" stroke-opacity=".2" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>
    <path d="${d}L${W},${Hh}L0,${Hh}Z" fill="url(#${id})"/><path d="${d}" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
}

/* ---------- pagina principale ---------- */
function renderState(s) {
  S = s;
  const sim = s.mode === "sim";
  $("clock").innerHTML = `<i></i>${STATIC ? `Aggiornato ${esc(hm(s.updated_at) || when(s.updated_at))}` : esc(s.clock)}`;
  $("clock").title = STATIC ? `Dati aggiornati ${when(s.updated_at)}, ogni ora` : "";
  $("adminBar").hidden = STATIC;
  if (!STATIC) {
    $("toggle").textContent = s.running ? "Pausa" : "Avvia";
    $("toggle").classList.toggle("primary", !s.running);
    $("speed").hidden = !sim;
    if (document.activeElement !== $("speed")) $("speed").value = String(s.tick_seconds);
    if (!$("step").disabled) $("step").textContent = sim ? "+1 giornata" : "Aggiorna ora";
  }
  const err = !STATIC && (s.error || (s.provider && s.provider.error));
  $("error").hidden = !err; $("error").textContent = err ? "Errore: " + err : "";
  const info = STATIC ? [] : [s.intel_status && `<b>Dossier e notizie:</b> ${esc(s.intel_status)}`, s.ai_status && `<b>Sofia:</b> ${esc(s.ai_status)}`, s.decision_status && `<b>Davide:</b> ${esc(s.decision_status)}`].filter(Boolean);
  $("ai").hidden = !info.length; $("ai").innerHTML = `<span>${info.join("<br>")}</span>`;
  const profit = s.bots.reduce((a, b) => a + b.profit, 0);
  $("kpis").innerHTML = [
    ["Schedine giocate", s.slips.toLocaleString("it-IT")],
    ["In corso", s.bots.reduce((a, b) => a + b.pending, 0).toLocaleString("it-IT")],
    ["Partite aperte", (s.open_events ?? 0).toLocaleString("it-IT")],
    ["Dossier pronti", (s.dossier_count ?? 0).toLocaleString("it-IT")],
    ["Con analisi IA", (s.intel_count ?? 0).toLocaleString("it-IT")],
    ["Risultato agenti", `<span class="${profit > 0 ? "pos" : profit < 0 ? "neg" : ""}">${eur(profit)}</span>`],
  ].map(([k, v]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("");
  renderAgents(s);
  renderFeedTabs();
}

const PAUSE_RE = /mancante|in pausa/i;
const DECISION_AGENTS = new Set(["decision", "ingegnere", "cronista", "ritardatario", "giudice", "eretica"]);
function agentPaused(id) {
  if (!S) return false;
  if (id === "ia") return PAUSE_RE.test(S.ai_status || "");
  if (DECISION_AGENTS.has(id)) return PAUSE_RE.test(S.decision_status || "");
  return false;
}
/* ---------- Storie degli agenti (come sui social) ---------- */
const STORY_HOURS = 36, STORY_MS = 7000;
let STORY_SEEN = (() => { try { return JSON.parse(localStorage.getItem("cb_story_seen") || "{}") || {}; } catch (e) { return {}; } })();
let storyState = null;
function saveStorySeen() {
  const keys = Object.keys(STORY_SEEN);
  if (keys.length > 400) keys.sort((a, b) => STORY_SEEN[a] - STORY_SEEN[b]).slice(0, keys.length - 400).forEach(k => delete STORY_SEEN[k]);
  try { localStorage.setItem("cb_story_seen", JSON.stringify(STORY_SEEN)); } catch (e) {}
}
function slipLiveInfo(s) {
  let live = 0, ok = 0, ko = 0;
  for (const l of s.legs || []) {
    const lv = LIVE_BY_ID[l.event_id];
    if (l.score || !lv || lv.state !== "in" || lv.h == null) continue;
    live++;
    const r = evalLiveLeg(l.market, l.selection, lv.h, lv.a);
    if (r === true) ok++; else if (r === false) ko++;
  }
  return { live, ok, ko };
}
/* Storie come su Instagram: una storia per ogni schedina giocata nelle ultime 36 ore,
   sia degli agenti sia delle persone, senza testi. Chi ha storie da vedere sta davanti, chi le ha gia' viste va in coda. */
function storySlipsOf(id) {
  return [...(ALLSLIPS || []), ...(USER_SLIPS || [])].filter(sl => sl.bot_id === id);
}
function storyItems(id) {
  const lim = Date.now() - STORY_HOURS * 3600e3, out = [], seen = new Set();
  for (const sl of storySlipsOf(id)) {
    if (!Array.isArray(sl.legs) || !sl.legs.length || seen.has(sl.id)) continue;
    const tc = parseTS(sl.created_at);
    if (!(tc >= lim)) continue;
    seen.add(sl.id);
    out.push({ key: `${id}:${sl.id}`, t: tc, s: sl });
  }
  out.sort((a, b) => a.t - b.t);
  return out.slice(-10);
}
function storySummary(id) {
  const items = storyItems(id);
  const unseen = items.filter(it => !STORY_SEEN[it.key]);
  const label = unseen.length > 1 ? `${unseen.length} schedine nuove` : unseen.length ? "Nuova schedina" : "";
  const lastUnseen = unseen.length ? unseen[unseen.length - 1].t : 0;
  const lastAny = items.length ? items[items.length - 1].t : 0;
  return { items, unseen: unseen.length, label, cls: unseen.length ? "new" : "", lastUnseen, lastAny };
}
/* Agenti + persone che hanno giocato di recente (le persone compaiono solo se hanno storie). */
function storyPeople() {
  const adj = botLiveAdj();
  const out = (S?.bots || []).map(b => ({ b: liveBot(b, adj), user: false }));
  const ids = new Set(out.map(x => x.b.id));
  for (const sl of USER_SLIPS || []) {
    if (ids.has(sl.bot_id)) continue;
    ids.add(sl.bot_id);
    const u = (USERS || []).find(x => x.id === sl.bot_id) || {};
    out.push({ user: true, b: { id: sl.bot_id, name: u.username || sl.bot_name || "Giocatore", nick: "Giocatore",
      equity: Number(u.equity ?? u.bankroll ?? 0), bankroll: Number(u.bankroll ?? 0), profit: Number(u.profit || 0),
      start_bankroll: Number(u.start_bankroll || 1000) } });
  }
  return out;
}
function storyOrder() {
  if (!S) return [];
  const rank = sm => sm.unseen ? 2 : sm.items.length ? 1 : 0;
  return storyPeople().map(p => ({ ...p, sm: storySummary(p.b.id) }))
    .filter(x => !x.user || x.sm.items.length)
    .sort((x, y) => rank(y.sm) - rank(x.sm)
      || (rank(x.sm) === 2 ? y.sm.lastUnseen - x.sm.lastUnseen : y.sm.lastAny - x.sm.lastAny)
      || (y.b.equity || 0) - (x.b.equity || 0));
}
function storyLegRow(l, type) {
  const lv = LIVE_BY_ID[l.event_id];
  let sc = "", mark = "";
  if (l.score) sc = `${esc(l.score.h)}–${esc(l.score.a)}`;
  else if (lv && (lv.state === "in" || lv.state === "post") && lv.h != null) sc = `${esc(lv.h)}–${esc(lv.a)}${lv.state === "in" ? ` <small>${esc(lv.minute || "")}</small>` : ""}`;
  const st = safeStatus(l.status);
  if (st === "won") mark = `<i class="sl-mk ok">✓</i>`;
  else if (st === "lost") mark = `<i class="sl-mk ko">✗</i>`;
  else if (type === "live" && lv && lv.state === "in" && lv.h != null) {
    const r = evalLiveLeg(l.market, l.selection, lv.h, lv.a);
    mark = r === true ? `<i class="sl-mk ok">✓</i>` : r === false ? `<i class="sl-mk ko">✗</i>` : "";
  }
  return `<div class="sl-leg">
      <div class="sl-m"><b>${legCrest(l, "home", "xs")}${esc(l.home)} – ${legCrest(l, "away", "xs")}${esc(l.away)}</b>${sc ? `<span class="sl-sc">${sc}</span>` : ""}<span class="sl-when">${esc(l.league || "")}</span></div>
      ${mark}<span class="sl-pick">${esc(pickText(l))}</span><span class="sl-odd">${odd(l.odds)}</span>
    </div>`;
}
function storyItemHTML(it) {
  const sl = it.s, legs = sl.legs || [], show = legs.slice(0, 6);
  const more = legs.length > show.length ? `<div class="sl-more">+ altre ${legs.length - show.length} partite</div>` : "";
  const sh = sl.system?.short || "";
  const kind = sh ? (/^sistema/i.test(sh) ? sh : `Sistema ${sh}`) : legs.length === 1 ? "Singola" : `Multipla da ${legs.length}`;
  const st = safeStatus(sl.status), li = st === "pending" ? slipLiveInfo(sl) : { live: 0 };
  const badge = st === "won" ? `<div class="st-badge won">✅ Vinta · ${esc(kind)}</div>`
    : st === "lost" ? `<div class="st-badge lost">❌ Persa · ${esc(kind)}</div>`
    : st === "void" ? `<div class="st-badge">↩️ Rimborsata · ${esc(kind)}</div>`
    : li.live ? `<div class="st-badge live"><span class="st-dot"></span>In diretta · ${esc(kind)}</div>`
    : `<div class="st-badge">🎟️ ${esc(kind)}</div>`;
  const sub = st === "won" ? `Vinti ${eur(sl.payout)} con ${eur(sl.stake)}`
    : st === "lost" ? `${eur(sl.stake)} giocati`
    : `${eur(sl.stake)} giocati · possibile vincita ${eur(sl.stake * sl.total_odds)}`;
  return `${badge}
    <div class="st-big">Quota ${odd(sl.total_odds)}</div>
    <div class="st-sub">${sub}</div>
    <div class="st-legs">${show.map(l => storyLegRow(l, li.live ? "live" : st)).join("")}${more}</div>`;
}
function openStories(botId) {
  const order = storyOrder().filter(x => x.sm.items.length).map(x => x.b.id);
  if (!order.includes(botId)) { (S?.bots || []).some(b => b.id === botId) ? openDrawer(botId) : openUserDrawer(botId); return; }
  if (!storyState) overlayOpened();
  storyState = { order, bi: order.indexOf(botId), ii: 0, items: [], t0: 0, elapsed: 0, paused: false, raf: 0 };
  $("storyView").hidden = false; document.body.classList.add("lock");
  storyLoadBot();
}
function storyLoadBot() {
  const st = storyState, id = st.order[st.bi];
  st.items = storyItems(id);
  const firstUnseen = st.items.findIndex(it => !STORY_SEEN[it.key]);
  st.ii = firstUnseen >= 0 ? firstUnseen : 0;
  storyShow();
}
function storyShow() {
  const st = storyState;
  if (!st) return;
  const it = st.items[st.ii];
  if (!it) { closeStories(); return; }
  const p = storyPeople().find(x => x.b.id === st.order[st.bi]);
  const b = p?.b || { id: it.s.bot_id, name: it.s.bot_name, nick: "Giocatore" }, isUser = p ? p.user : true;
  const c = col(b.id);
  STORY_SEEN[it.key] = Date.now(); saveStorySeen();
  $("storyFrame").style.setProperty("--c", c);
  $("storyBars").innerHTML = st.items.map((x, i) => `<span class="sb"><i style="width:${i < st.ii ? 100 : 0}%"></i></span>`).join("");
  $("storyHead").innerHTML = `<button type="button" class="sh-who" id="storyWho" aria-label="Apri il profilo di ${esc(b.name)}">${avatarHTML(b.id, b.name, c, { cls: "mini" })}
    <span class="sh-txt"><b>${esc(b.name)}</b> <span>${esc(b.nick || "")}</span><small>${esc(ago(new Date(it.t).toISOString()))}</small></span></button>
    <span class="sh-pause" id="storyPauseTag" hidden>In pausa</span>
    <button type="button" class="sh-close" id="storyClose" aria-label="Chiudi le storie">${IC_X}</button>`;
  $("storyBody").innerHTML = storyItemHTML(it);
  const canCopy = safeStatus(it.s.status) === "pending" && copyableLegs(it.s, playableEvents()).length > 0;
  $("storyFoot").innerHTML = `<button type="button" class="btn" id="storyProfile">Vedi profilo</button>
    ${canCopy ? `<button type="button" class="btn primary" id="storyCopy">${IC_COPY}Copia schedina</button>` : ""}`;
  $("storyClose").onclick = e => { e.stopPropagation(); closeStories(); };
  const openProf = e => { e.stopPropagation(); const id = b.id; swapOverlay(closeStories, () => isUser ? openUserDrawer(id) : openDrawer(id)); };
  $("storyProfile").onclick = openProf;
  $("storyWho").onclick = openProf;
  if ($("storyCopy")) $("storyCopy").onclick = e => { e.stopPropagation(); const sl = it.s; closeStories(); copySlip(sl); };
  st.elapsed = 0; st.t0 = performance.now(); st.paused = false;
  cancelAnimationFrame(st.raf);
  st.raf = requestAnimationFrame(storyTick);
}
function storyTick(now) {
  const st = storyState;
  if (!st) return;
  const el = st.paused ? st.elapsed : st.elapsed + (now - st.t0);
  const bar = $("storyBars").children[st.ii]?.firstElementChild;
  if (bar) bar.style.width = Math.min(100, el / STORY_MS * 100) + "%";
  if (!st.paused && el >= STORY_MS && prefOn("combibet_story_auto")) { storyNext(); return; }
  st.raf = requestAnimationFrame(storyTick);
}
function storyPause(on) {
  const st = storyState;
  if (!st || st.paused === on) return;
  if (on) { st.elapsed += performance.now() - st.t0; st.paused = true; }
  else { st.t0 = performance.now(); st.paused = false; }
  if ($("storyPauseTag")) $("storyPauseTag").hidden = !on;
}
function storyNext() {
  const st = storyState;
  if (!st) return;
  if (st.ii < st.items.length - 1) { st.ii++; storyShow(); return; }
  if (st.bi < st.order.length - 1) { st.bi++; storyLoadBot(); return; }
  closeStories();
}
function storyPrev() {
  const st = storyState;
  if (!st) return;
  if (st.ii > 0) { st.ii--; storyShow(); return; }
  if (st.bi > 0) { st.bi--; st.items = storyItems(st.order[st.bi]); st.ii = Math.max(0, st.items.length - 1); storyShow(); return; }
  storyShow();
}
function closeStories(fromPop = false) {
  if (!storyState) return;
  cancelAnimationFrame(storyState.raf);
  storyState = null;
  $("storyView").hidden = true;
  if (!drawerBot && !mmState && $("authModal").hidden) document.body.classList.remove("lock");
  if (fromPop !== true) overlayClosed();
  if (S) renderAgents(S);
}
(() => {
  const fr = $("storyFrame");
  if (!fr) return;
  let down = null, holdT = 0;
  fr.addEventListener("pointerdown", e => {
    if (e.target.closest("button, a")) return;
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
    holdT = setTimeout(() => storyPause(true), 220);
  });
  const end = e => {
    clearTimeout(holdT);
    if (!down) return;
    const d = down; down = null;
    const dy = e.clientY - d.y, dx = e.clientX - d.x, held = performance.now() - d.t;
    if (storyState?.paused) storyPause(false);
    if (dy > 90 && Math.abs(dy) > Math.abs(dx)) { closeStories(); return; }
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) { dx < 0 ? storyNext() : storyPrev(); return; }
    if (held > 220) return;
    const r = fr.getBoundingClientRect();
    (e.clientX - r.left) < r.width * 0.3 ? storyPrev() : storyNext();
  };
  fr.addEventListener("pointerup", end);
  fr.addEventListener("pointercancel", () => { clearTimeout(holdT); down = null; if (storyState?.paused) storyPause(false); });
  $("storyView").addEventListener("click", e => { if (e.target === $("storyView")) closeStories(); });
  document.addEventListener("keydown", e => {
    if (!storyState) return;
    if (e.key === "Escape") closeStories();
    else if (e.key === "ArrowRight") storyNext();
    else if (e.key === "ArrowLeft") storyPrev();
    else if (e.key === " ") { e.preventDefault(); storyPause(!storyState.paused); }
  });
  document.addEventListener("visibilitychange", () => { if (storyState) storyPause(document.hidden); });
})();

function renderAgents(s) {
  const ranked = storyOrder();
  $("players").innerHTML = ranked.map(({ b, sm, user }) => {
    const c = user ? safeColor(COLORS[b.id]) : col(b.id), g = profitPct({ profit: b.profit, start: b.start_bankroll }), on = FOLLOW.has(b.id);
    const ring = sm.unseen ? "unseen" : sm.items.length ? "seen" : "";
    return `<article class="agc" style="--c:${c}">
      <button type="button" class="agc-main" data-open-story="${esc(b.id)}" aria-label="${sm.items.length ? `Storie di ${esc(b.name)}${sm.unseen ? `, ${sm.unseen} da vedere` : ""}` : `Profilo e schedine di ${esc(b.name)}`}">
        <span class="agc-top">
          <span class="agc-ring ${ring}">${avatarHTML(b.id, b.name, c, user ? { av: USER_AV.get(b.id) } : undefined)}</span>
          <span class="agc-txt"><span class="agc-name">${esc(b.name)}</span><span class="agc-nick">${esc(b.nick || "")}</span></span>
        </span>
        <span class="agc-story ${sm.cls ? "s-" + sm.cls : ""}${sm.unseen ? "" : " old"}">${esc(sm.label || " ")}</span>
        <span class="agc-eq" title="Soldi disponibili: le puntate in corso sono già tolte">${eur(b.bankroll ?? b.equity)}</span>
        <span class="agc-roi ${sgn(g)}">${pct(Math.round(g * 10) / 10)}<small> dall'inizio</small></span>
        ${!user ? `<span class="agc-fol">👥 ${followersOf(b.id)} seguaci</span>` : ""}
        ${!user && agentPaused(b.id) ? `<span class="agc-pause">In pausa</span>` : ""}
      </button>
      <button type="button" class="btn sm agc-follow ${on ? "on" : ""}" data-follow="${esc(b.id)}" aria-pressed="${on}">${on ? "Segui già" : "Segui"}</button>
    </article>`;
  }).join("");
  $("players").querySelectorAll("[data-open-story]").forEach(el => el.onclick = () => openStories(el.dataset.openStory));
  // le storie sono le schedine: chi le ha gia' viste va in fondo (come Instagram), i dati delle persone arrivano dopo
  $("players").querySelectorAll("[data-follow]").forEach(el => el.onclick = () => toggleFollow(el.dataset.follow));
}
function renderFeedTabs() {
  const nf = FOLLOW.size;
  const na = (PODCAST?.daily_posts || []).length;
  $("feedTabs").innerHTML = [
    ["all", "Tutti"],
    ["slips", "Schedine"],
    ["follow", nf ? `Seguiti (${nf})` : "Seguiti"],
    ["pending", "In corso"],
    ["done", "Concluse"],
    ["audio", na ? `🎙️ Audio (${na})` : "🎙️ Audio"],
  ].map(([v, l]) => `<button type="button" role="tab" aria-selected="${feedTab === v}" class="${feedTab === v ? "on" : ""}" data-ft="${v}">${l}</button>`).join("");
  $("feedTabs").querySelectorAll("[data-ft]").forEach(b => b.onclick = () => {
    feedTab = b.dataset.ft;
    resetFeedState();
    renderFeedTabs();
    loadFeed();
  });
}

/* Andamento: per non fare confusione si parte dai 4 agenti con piu' soldi; poi si aggiungono o tolgono a mano
   agenti e persone (la scelta resta sul dispositivo). */
const CHART_MAX = 8;
let CHART_SEL = null;
try { const v = JSON.parse(localStorage.getItem("cb_chart_sel") || "null"); if (Array.isArray(v)) CHART_SEL = v.slice(0, CHART_MAX); } catch (e) {}
const USER_HIST = new Map();
function saveChartSel() { try { localStorage.setItem("cb_chart_sel", JSON.stringify(CHART_SEL)); } catch (e) {} }
async function loadUserHist(id) {
  if (USER_HIST.has(id)) return;
  USER_HIST.set(id, null);
  try {
    const r = await fetch(`${SB_URL}/rest/v1/user_history?user_id=eq.${encodeURIComponent(id)}&select=ts,equity&order=ts.asc&limit=600`, { headers: sbHeaders(), cache: "no-store" });
    const rows = r.ok ? await r.json() : [];
    USER_HIST.set(id, (rows || []).map(x => [x.ts, Number(x.equity)]));
  } catch (e) { USER_HIST.set(id, []); }
  renderChart(H);
}
function renderChart(h) {
  const adj = botLiveAdj();
  const bots = S ? S.bots.map(b => liveBot(b, adj)) : [];
  const people = (USERS || []).filter(u => u && u.id);
  if (!CHART_SEL) {
    if (!bots.length) return;
    CHART_SEL = [...bots].sort((x, y) => (y.equity || 0) - (x.equity || 0)).slice(0, 4).map(b => b.id);
  }
  const series = [];
  for (const id of CHART_SEL) {
    const b = bots.find(x => x.id === id);
    if (b) { series.push({ id, name: b.name, c: col(id), pts: h[id] || [], money: b.bankroll ?? b.equity, user: false }); continue; }
    const u = people.find(x => x.id === id);
    if (!u) continue;
    if (!USER_HIST.has(id)) loadUserHist(id);
    COLORS[id] = COLORS[id] || safeColor(u.color);
    series.push({ id, name: u.username || "Giocatore", c: safeColor(u.color), pts: USER_HIST.get(id) || [], money: Number(u.bankroll ?? u.equity ?? 0), user: true });
  }
  // due linee dello stesso colore non si distinguono: la seconda prende un colore libero
  const PALETTE = ["#0ea5e9", "#f59e0b", "#a855f7", "#ef4444", "#14b8a6", "#84cc16", "#ec4899", "#6366f1"];
  const used = new Set();
  for (const x of series) {
    const k = String(x.c).toLowerCase();
    if (used.has(k)) x.c = PALETTE.find(p => !used.has(p)) || x.c;
    used.add(String(x.c).toLowerCase());
  }
  if (chartFocus && !CHART_SEL.includes(chartFocus)) chartFocus = null;
  drawChart($("chart"), $("chartBox"), $("chartTip"), series.map(x => ({ id: x.id, name: x.name, c: x.c, pts: x.pts })),
            { start: bots[0]?.start_bankroll || 1000, focus: chartFocus });
  const free = CHART_SEL.length < CHART_MAX;
  const addBots = bots.filter(b => !CHART_SEL.includes(b.id)).sort((x, y) => (y.equity || 0) - (x.equity || 0));
  const addPeople = people.filter(u => !CHART_SEL.includes(u.id)).slice(0, 60);
  $("legend").innerHTML = series.map(x => {
    const on = chartFocus === x.id, dim = chartFocus && !on;
    return `<span class="lg-chip ${on ? "on" : dim ? "dim" : ""}" style="--c:${x.c}">
      <button type="button" class="lg-main" data-id="${esc(x.id)}" title="Metti in evidenza"><i></i>${esc(x.name)} · ${eur(x.money)}</button>
      <button type="button" class="lg-x" data-rm="${esc(x.id)}" aria-label="Togli ${esc(x.name)} dal grafico">×</button></span>`;
  }).join("") + (free && (addBots.length || addPeople.length) ? `<select class="lg-add" id="chartAdd" aria-label="Aggiungi al grafico">
      <option value="">+ Aggiungi</option>
      ${addBots.length ? `<optgroup label="Agenti IA">${addBots.map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join("")}</optgroup>` : ""}
      ${addPeople.length ? `<optgroup label="Persone">${addPeople.map(u => `<option value="${esc(u.id)}">${esc(u.username || "Giocatore")}</option>`).join("")}</optgroup>` : ""}
    </select>` : "");
  $("legend").querySelectorAll(".lg-main").forEach(btn => btn.onclick = () => {
    chartFocus = chartFocus === btn.dataset.id ? null : btn.dataset.id;
    renderChart(H);
  });
  $("legend").querySelectorAll(".lg-x").forEach(btn => btn.onclick = () => {
    CHART_SEL = CHART_SEL.filter(x => x !== btn.dataset.rm);
    saveChartSel(); renderChart(H);
  });
  if ($("chartAdd")) $("chartAdd").onchange = e => {
    const id = e.target.value;
    if (!id || CHART_SEL.includes(id)) return;
    CHART_SEL = [...CHART_SEL, id].slice(0, CHART_MAX);
    saveChartSel(); renderChart(H);
  };
  if (!series.length) $("legend").insertAdjacentHTML("afterbegin", `<span class="help" style="margin:0">Aggiungi un agente o una persona per vedere l'andamento.</span>`);
}

function renderRadar() {
  const badge = $("intelBadge");
  if (badge) { badge.textContent = INTEL.length; badge.hidden = !INTEL.length; }
  const q = radarSearch.trim().toLowerCase();
  const rows = INTEL.filter(r => {
    if (radarOnlyBets && !(r.bets && r.bets.length)) return false;
    if (q && !`${r.home} ${r.away} ${r.league} ${r.country} ${r.sintesi}`.toLowerCase().includes(q)) return false;
    return true;
  });
  $("radarSub").textContent = `${rows.length} partite raccontate dall'IA: tocca una partita per leggere tutto`;
  if (!rows.length) {
    $("radar").innerHTML = `<div class="card empty" style="grid-column:1/-1">Nessuna partita analizzata trovata con questi filtri.</div>`;
    return;
  }
  $("radar").innerHTML = rows.map(r => {
    const ic = r.impatto_casa || 0, ig = r.impatto_gol || 0;
    const imps = [];
    if (Math.abs(ic) >= 2) imps.push(`<span class="rpill ${ic > 0 ? "pos" : "neg"}">Notizie a favore di ${esc(ic > 0 ? r.home : r.away)}</span>`);
    if (Math.abs(ig) >= 0.15) imps.push(`<span class="rpill">${ig > 0 ? "Si attendono tanti gol" : "Si attendono pochi gol"}</span>`);
    const injTot = (r.assenze_casa?.length || 0) + (r.assenze_ospite?.length || 0);
    if (injTot) imps.push(`<span class="rpill warn">${injTot === 1 ? "1 assente" : `${injTot} assenti`}</span>`);
    const wPill = weatherPill(r.weather);
    const tags = (r.notizie_chiave || []).map(plainText).filter(t => t.length > 15).slice(0, 3);
    const rk = (r.rank_home?.rank && r.rank_away?.rank) ? ` · ${r.rank_home.rank}ª contro ${r.rank_away.rank}ª in classifica` : "";
    return `<article class="rcard" data-open-dos="${esc(r.event_id)}" data-espn="${esc(r.espn_id || "")}">
      <div class="rmeta"><span>${esc(r.country)} · ${esc(r.league)} · ${esc(when(r.kickoff))}${rk}</span>${phaseBadge(r.kickoff, "pending", r.event_id)}${wPill}</div>
      <div class="rmatch"><span>${legCrest(r, "home")}${esc(r.home)} – ${legCrest(r, "away")}${esc(r.away)}</span><span class="dos-btn">${IC_DOC}Apri</span></div>
      ${(r.home_form || r.away_form) ? `<div style="display:flex;gap:8px;align-items:center;font-size:11.5px;color:var(--muted)"><span style="flex:none">Ultime partite</span><span style="margin-left:auto;display:grid;gap:3px;justify-items:end"><span>${esc(r.home)} ${formBoxes(r.home_form)}</span><span>${esc(r.away)} ${formBoxes(r.away_form)}</span></span></div>` : ""}
      ${imps.length ? `<div class="rimp">${imps.join("")}</div>` : ""}
      ${plainText(r.sintesi) ? `<div class="rsint">${esc(plainText(r.sintesi))}</div>` : ""}
      ${tags.length ? `<ul class="rtags">${tags.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
      ${r.bets && r.bets.length ? `<div class="rbets">${r.bets.map(b => `<button class="rbet" type="button" data-bot="${esc(b.bot_id)}" style="--c:${col(b.bot_id)}">${avatarHTML(b.bot_id, b.bot_name, col(b.bot_id), { cls: "xs" })}${esc(b.bot_name)}: ${esc(b.market ? pickText({ ...b, home: r.home, away: r.away }) : b.selection)}</button>`).join("")}</div>` : ""}
    </article>`;
  }).join("");
  $("radar").querySelectorAll(".rcard").forEach(card => card.onclick = e => {
    const botBtn = e.target.closest(".rbet");
    if (botBtn) { e.stopPropagation(); openDrawer(botBtn.dataset.bot); return; }
    openMatchModal(card.dataset.openDos, card.dataset.espn);
  });
}
$("radarSearch").oninput = e => { radarSearch = e.target.value; renderRadar(); };
$("radarOnlyBets").onclick = () => { radarOnlyBets = !radarOnlyBets; $("radarOnlyBets").classList.toggle("on", radarOnlyBets); renderRadar(); };

function lbRows(periodDays = null) {
  if (periodDays) {
    const cutoff = Date.now() - periodDays * 86400_000;
    const botAgg = new Map();
    for (const b of (S?.bots || [])) {
      botAgg.set(b.id, { kind: "bot", id: b.id, name: b.name, nick: b.nick || "Agente IA", c: col(b.id),
                         start: b.start_bankroll || 1000, n: 0, won: 0, lost: 0, pending: 0, staked: 0, returned: 0, reloads: 0 });
    }
    for (const s of (ALLSLIPS || [])) {
      if (s.status === "pending") continue;
      const ts = parseTS(s.settled_at || s.created_at);
      if (isNaN(ts) || ts < cutoff) continue;
      const g = botAgg.get(s.bot_id);
      if (!g) continue;
      g.n += 1; if (s.status === "won") g.won += 1; if (s.status === "lost") g.lost += 1;
      g.staked += Number(s.stake || 0); g.returned += Number(s.payout || 0);
    }
    const bots = [...botAgg.values()].map(g => {
      const profit = Math.round((g.returned - g.staked) * 100) / 100;
      const roi = g.staked ? Math.round(10000 * profit / g.staked) / 100 : 0;
      return { ...g, equity: 1000 + profit, profit, roi };
    });
    const users = (PERIOD_LB || []).map(u => ({
      kind: "user", id: u.id, name: u.username, nick: "Giocatore", bio: u.bio || "", c: safeColor(u.color), start: 1000,
      equity: 1000 + Number(u.profit || 0), profit: Number(u.profit || 0), roi: Number(u.roi || 0),
      won: u.won || 0, lost: u.lost || 0, pending: 0, n: u.n || 0, reloads: u.reloads_count || 0, avatar: USER_AV.get(u.id) || "",
    }));
    return [...bots, ...users].filter(r => r.n > 0).sort((a, b) => (b.profit - a.profit) || (b.roi - a.roi) || (b.n - a.n));
  }
  const adj = botLiveAdj();
  const bots = (S?.bots || []).map(b0 => {
    const b = liveBot(b0, adj);
    return {
      kind: "bot", id: b.id, name: b.name, nick: b.nick || "Agente IA", bio: AGENT_BIO[b.id] || "", c: col(b.id), start: b.start_bankroll,
      equity: Number(b.bankroll || 0), atRisk: Number(b.at_risk || 0), profit: Number(b.profit || 0), roi: Number(b.roi || 0), won: b.won || 0, lost: b.lost || 0,
      pending: b.pending || 0, n: b.n || 0, reloads: 0, liveDelta: b.live_delta || 0, liveN: b.live_n || 0, inPlay: b.live_in_play || 0,
    };
  });
  const users = (USERS || []).map(u => ({
    kind: "user", id: u.id, name: u.username, nick: "Giocatore", bio: u.bio || "", c: safeColor(u.color), start: u.start_bankroll || 1000,
    equity: Number(u.bankroll || 0), atRisk: Number(u.at_risk || 0), profit: Number(u.profit || 0), roi: Number(u.roi || 0), won: u.won || 0, lost: u.lost || 0,
    pending: u.pending || 0, n: u.n || 0, reloads: u.reloads_count || 0, avatar: u.avatar || "",
  }));
  return [...bots, ...users].sort((a, b) => (b.equity - a.equity) || (b.profit - a.profit) || (b.n - a.n));
}
function openPlayer(kind, id) { kind === "bot" ? openDrawer(id) : openUserDrawer(id); }

/* ---------- Classifica ---------- */
let lbSort = "equity";
const LB_PREV = new Map(), LB_MOVE = new Map(), LB_FLASH = new Map();
let CREDITS_AT = 0, creditsBusy = false;
const lbKey = r => `${r.kind}:${r.id}`;
const winRate = r => (r.won + r.lost) ? r.won / (r.won + r.lost) : 0;
const eurN = v => eur(Math.abs(v)).replace("€ ", "") + " €";
/** Guadagno o perdita realizzati (schedine chiuse) rispetto al saldo di partenza. */
const profitPct = r => r.start ? Math.round(1000 * Number(r.profit || 0) / r.start) / 10 : 0;
/** Tiene traccia di chi sale/scende e di chi ha cambiato saldo dall'ultimo aggiornamento. */
function trackLbChanges(all) {
  const now = Date.now();
  // finche' i dati arrivano (agenti, poi persone) l'elenco cambia forma: niente frecce ne' lampeggi finti
  const sameSet = !!S && CREDITS_AT > 0 && LB_PREV.size === all.length && all.every(r => LB_PREV.has(lbKey(r)));
  if (!sameSet) LB_PREV.clear();
  all.forEach((r, i) => {
    const k = lbKey(r), prev = sameSet ? LB_PREV.get(k) : null;
    // freccia solo per chi ha cambiato saldo (non per chi scala di un posto perche' superato da altri)
    if (prev && Math.abs(prev.eq - r.equity) >= 0.01) {
      if (prev.rank !== i + 1) LB_MOVE.set(k, { d: prev.rank - (i + 1), until: now + 10 * 60000 });
      LB_FLASH.set(k, { dir: r.equity > prev.eq ? "up" : "down", diff: r.equity - prev.eq, until: now + 8000 });
    }
    LB_PREV.set(k, { rank: i + 1, eq: r.equity });
  });
  for (const [k, v] of LB_MOVE) if (v.until < now) LB_MOVE.delete(k);
  for (const [k, v] of LB_FLASH) if (v.until < now) LB_FLASH.delete(k);
}
function lbMoveHTML(r) {
  const m = LB_MOVE.get(lbKey(r));
  if (!m || !m.d) return "";
  return m.d > 0 ? `<span class="lb-mv up" title="Salito di ${m.d} ${m.d === 1 ? "posizione" : "posizioni"}">▲${m.d}</span>`
                 : `<span class="lb-mv down" title="Sceso di ${-m.d} ${m.d === -1 ? "posizione" : "posizioni"}">▼${-m.d}</span>`;
}
function lbTags(r) {
  const t = [];
  if (r.inPlay) t.push(`<span class="lb-tag live"><span class="live-dot"></span>${r.inPlay} in campo</span>`);
  if (r.liveN) t.push(`<span class="lb-tag prov" title="Partita finita: il saldo è già aggiornato, il prossimo giro del motore lo conferma">⚡ ${r.liveDelta >= 0 ? "+" : "−"}${eurN(r.liveDelta)} appena refertate</span>`);
  if (r.reloads > 0) t.push(`<span class="lb-tag" title="Ha usato la ricarica salva-bancarotta">♻️ Ricaricato</span>`);
  return t.join("");
}
function renderLbStamp() {
  const el = $("lbStamp");
  if (!el) return;
  const t = CREDITS_AT ? new Date(CREDITS_AT).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";
  el.innerHTML = `<span class="live-dot"></span><span>In tempo reale${t ? ` · ${t}` : ""}</span>`;
  el.title = "Saldi delle persone aggiornati ogni 20 secondi; quelli degli agenti appena finisce la partita";
}
function renderLeaderboard() {
  if (!$("leaderboard")) return;
  const isPeriod = lbPeriod !== "all";
  if ($("lbPeriodTabs")) {
    $("lbPeriodTabs").innerHTML = [["all", "Sempre"], ["7", `7 <span class="hide-m">giorni</span><span class="show-m">gg</span>`], ["30", `30 <span class="hide-m">giorni</span><span class="show-m">gg</span>`]]
      .map(([v, l]) => `<button type="button" class="${lbPeriod === v ? "on" : ""}" data-lp="${v}">${l}</button>`).join("");
    $("lbPeriodTabs").querySelectorAll("button").forEach(b => b.onclick = async () => {
      lbPeriod = b.dataset.lp;
      if (lbPeriod !== "all") await loadPeriodLeaderboard(Number(lbPeriod));
      renderLeaderboard();
    });
  }
  const allNow = lbRows();
  trackLbChanges(allNow);
  const nBots = allNow.filter(r => r.kind === "bot").length, nUsers = allNow.length - nBots;
  $("lbFilters").innerHTML = [["", "Tutti", allNow.length], ["user", "Persone", nUsers], ["bot", "Agenti IA", nBots]]
    .map(([v, l, n]) => `<button type="button" class="${lbFilter === v ? "on" : ""}" data-lb="${v}">${l} <span class="lb-cnt">${n}</span></button>`).join("");
  $("lbFilters").querySelectorAll("[data-lb]").forEach(b => b.onclick = () => { lbFilter = b.dataset.lb; renderLeaderboard(); });
  if ($("lbSearch") && !$("lbSearch").dataset.wired) {
    $("lbSearch").dataset.wired = "1";
    $("lbSearch").oninput = e => { lbSearch = e.target.value; renderLeaderboard(); };
  }
  if ($("lbSort") && !$("lbSort").dataset.wired) {
    $("lbSort").dataset.wired = "1";
    $("lbSort").onchange = e => { lbSort = e.target.value; renderLeaderboard(); };
  }
  if ($("lbSort")) $("lbSort").value = lbSort;
  renderLbStamp();

  const q = lbSearch.trim().toLowerCase();
  const base = isPeriod ? lbRows(Number(lbPeriod)) : allNow;
  const main = r => isPeriod ? r.profit : r.equity;
  const sorters = {
    equity: (a, b) => (main(b) - main(a)) || (b.roi - a.roi) || (b.n - a.n),
    roi: (a, b) => (b.roi - a.roi) || (main(b) - main(a)),
    wr: (a, b) => ((b.won + b.lost >= 3) - (a.won + a.lost >= 3)) || (winRate(b) - winRate(a)) || (b.won - a.won),
    n: (a, b) => (b.n - a.n) || (main(b) - main(a)),
  };
  const rows = base.filter(r => {
    if (lbFilter && r.kind !== lbFilter) return false;
    if (q && !`${r.name} ${r.nick || ""} ${r.bio || ""}`.toLowerCase().includes(q)) return false;
    return true;
  }).sort(sorters[lbSort] || sorters.equity);
  const isMe = r => !!(ME && r.kind === "user" && r.id === ME.id);
  const valHTML = r => isPeriod
    ? `<b class="${sgn(r.profit)}">${r.profit > 0 ? "+" : ""}${eur(r.profit)}</b><small>${r.n} ${r.n === 1 ? "refertata" : "refertate"}</small>`
    : `<b>${eur(r.equity)}</b>${r.atRisk > 0.004 ? `<small class="lb-risk" title="Puntate delle schedine in corso, già tolte dal saldo">${eurN(r.atRisk)} in gioco</small>` : `<small class="${sgn(r.profit)}">${r.profit > 0 ? "+" : ""}${eur(r.profit)}</small>`}`;
  const typeBadge = r => `<span class="badge-type ${r.kind}">${r.kind === "bot" ? "Agente IA" : "Persona"}</span>${isMe(r) ? `<span class="badge-type me">Tu</span>` : ""}`;

  // la tua posizione (sempre sulla classifica completa, a prescindere dai filtri)
  const meEl = $("lbMe");
  if (meEl) {
    const all = base.slice().sort(sorters.equity);
    const mi = ME ? all.findIndex(isMe) : -1;
    if (mi >= 0) {
      const me = all[mi], ahead = all[mi - 1];
      const gap = ahead ? Math.max(0, main(ahead) - main(me)) : 0;
      meEl.innerHTML = `<div class="lb-me-card">
        ${avatarHTML(me.id, me.name, me.c, { cls: "mini", av: me.avatar, style: "width:46px;height:46px;font-size:18px" })}
        <div class="lb-me-txt"><div class="lb-me-k">La tua posizione</div>
          <div class="lb-me-v"><b class="lb-me-pos">${mi + 1}°</b> su ${all.length}${ahead ? ` · ti ${gap < 0.005 ? "manca pochissimo" : `mancano <b>${eur(gap)}</b>`} per superare <b>${esc(ahead.name)}</b>` : " · sei in testa! 🏆"}</div></div>
        <div class="lb-me-val">${valHTML(me)}</div>
        <button type="button" class="btn sm" data-lb-open="user" data-id="${esc(me.id)}">Il tuo profilo</button></div>`;
    } else if (!ME) {
      meEl.innerHTML = `<div class="lb-me-card cta"><div class="lb-me-txt"><div class="lb-me-k">Entra in classifica</div>
        <div class="lb-me-v">Hai <b>1.000 €</b> virtuali per sfidare gli agenti IA e le altre persone.</div></div>
        <button type="button" class="btn sm primary" id="lbJoin">Registrati</button></div>`;
      if ($("lbJoin")) $("lbJoin").onclick = () => openAuthModal("signup");
    } else meEl.innerHTML = isPeriod ? `<div class="lb-me-card cta"><div class="lb-me-txt"><div class="lb-me-v">Nessuna tua schedina refertata in questo periodo.</div></div></div>` : "";
  }

  // podio (solo senza ricerca)
  const showPodium = !q && rows.length >= 3;
  const pod = $("lbPodium");
  if (pod) {
    pod.hidden = !showPodium;
    if (showPodium) {
      const medal = ["🥇", "🥈", "🥉"];
      const card = (r, i) => {
        const fl = LB_FLASH.get(lbKey(r));
        const g = isPeriod || lbSort === "roi" ? r.roi : profitPct(r);
        const tags = lbTags(r);
        return `<button type="button" class="pod pod-${i + 1} ${isMe(r) ? "me" : ""} ${fl ? "flash-" + fl.dir : ""}" data-lb-open="${r.kind}" data-id="${esc(r.id)}" style="--c:${r.c}">
          <span class="pod-medal" aria-hidden="true">${medal[i]}</span>
          ${avatarHTML(r.id, r.name, r.c, { cls: "pod-av", av: r.avatar })}
          <span class="pod-name">${esc(r.name)}</span>
          <span class="pod-badges">${typeBadge(r)}</span>
          <span class="pod-val">${isPeriod ? (r.profit > 0 ? "+" : "") + eur(r.profit) : eur(r.equity)}</span>
          <span class="pod-g ${sgn(g)}">${pct(g)} ${isPeriod || lbSort === "roi" ? "rendimento" : "dall'inizio"}</span>
          ${!isPeriod && r.atRisk > 0.004 ? `<span class="lb-risk" title="Puntate delle schedine in corso, già tolte dal saldo">${eurN(r.atRisk)} in gioco</span>` : ""}
          ${tags ? `<span class="pod-tags">${tags}</span>` : ""}
        </button>`;
      };
      // il 1° al centro e più in alto, il 2° a sinistra un gradino sotto, il 3° a destra ancora sotto
      pod.innerHTML = [1, 0, 2].map(i => card(rows[i], i)).join("");
    }
  }

  const list = showPodium ? rows.slice(3) : rows, off = showPodium ? 3 : 0;
  const head = `<div class="lbr lbr-head" aria-hidden="true"><span>#</span><span></span><span>Giocatore</span>
    <span class="hide-m r">Rendimento</span><span class="hide-m r">Vinte</span><span class="hide-m r">In corso</span><span class="r">${isPeriod ? "Profitto" : "Saldo"}</span></div>`;
  $("leaderboard").innerHTML = !rows.length
    ? `<div class="empty">${isPeriod ? "Nessuna schedina refertata in questo periodo." : q ? "Nessun giocatore trovato." : "Nessun giocatore registrato ancora."}</div>`
    : list.length ? head + list.map((r, i) => {
      const fl = LB_FLASH.get(lbKey(r)), done = r.won + r.lost, wr = done ? Math.round(100 * r.won / done) : 0;
      const tags = lbTags(r);
      return `<button type="button" class="lbr ${isMe(r) ? "me" : ""} ${fl ? "flash-" + fl.dir : ""}" data-lb-open="${r.kind}" data-id="${esc(r.id)}" style="--c:${r.c}">
        <span class="lbr-rank"><b>${i + 1 + off}</b>${lbMoveHTML(r)}</span>
        ${avatarHTML(r.id, r.name, r.c, { cls: "mini", av: r.avatar })}
        <span class="lbr-who"><span class="lbr-name"><span class="nm">${esc(r.name)}</span>${typeBadge(r)}</span>
          <span class="lbr-sub">${esc(r.nick)}<span class="show-m"> · <span class="${sgn(r.roi)}">${pct(r.roi)}</span> · ${r.won}/${done} vinte</span></span>
          ${tags ? `<span class="lbr-tags">${tags}</span>` : ""}</span>
        <span class="lbr-stat hide-m r ${sgn(r.roi)}">${pct(r.roi)}</span>
        <span class="lbr-stat hide-m r"><span>${r.won}/${done}</span><span class="lbr-wr" title="${wr}% vinte"><i style="width:${wr}%"></i></span></span>
        <span class="lbr-stat hide-m r"><span>${r.pending || 0}</span>${r.atRisk > 0.004 ? `<small class="lb-risk">${eurN(r.atRisk)}</small>` : ""}</span>
        <span class="lbr-val r">${valHTML(r)}${fl && !isPeriod ? `<span class="lbr-diff ${fl.dir}">${fl.diff > 0 ? "+" : "−"}${eurN(fl.diff)}</span>` : ""}</span>
      </button>`;
    }).join("") : "";
  $("leaderboard").hidden = !!rows.length && !list.length;
  document.querySelectorAll("#view-rank [data-lb-open]").forEach(b => b.onclick = () => openPlayer(b.dataset.lbOpen, b.dataset.id));
  renderMiniLb();
}
/** Saldi delle persone ogni 20 secondi (le loro schedine si refertano ogni minuto su Supabase). */
async function refreshCredits() {
  if (creditsBusy || document.visibilityState !== "visible") return;
  creditsBusy = true;
  try {
    const [r] = await Promise.all([
      fetch(`${SB_URL}/rest/v1/leaderboard_users?select=*&order=equity.desc&limit=1000`, { headers: sbHeaders(), cache: "no-store" }),
      lbPeriod !== "all" && activeView === "rank" ? loadPeriodLeaderboard(Number(lbPeriod)) : null,
    ]);
    if (r.ok) {
      const rows = await r.json();
      if (Array.isArray(rows)) {
        USERS = rows;
        for (const u of USERS) USER_AV.set(u.id, u.avatar || "");
        CREDITS_AT = Date.now();
        const me = ME && rows.find(u => u.id === ME.id);
        if (me && (me.bankroll !== ME.bankroll || me.equity !== ME.equity || me.pending !== ME.pending)) {
          const settled = me.pending < (ME.pending || 0);
          ME = { ...ME, ...me };
          renderAuthBar();
          if (settled) loadMyPendingSlips().then(() => renderSlipBox());
        }
      }
    }
  } catch (e) {}
  creditsBusy = false;
  if (activeView === "rank") renderLeaderboard(); else if ($("miniLb")) renderMiniLb();
}
function renderMiniLb() {
  const rows = lbRows(), top = rows.slice(0, 5);
  const meIdx = ME ? rows.findIndex(r => r.kind === "user" && r.id === ME.id) : -1;
  const row = (r, i) => `<button type="button" class="mlb-row" data-kind="${r.kind}" data-id="${esc(r.id)}">
      <span class="rk">${i + 1}</span>${avatarHTML(r.id, r.name, r.c, { cls: "mini", av: r.avatar, style: "width:28px;height:28px;font-size:12px" })}
      <span class="nm">${esc(r.name)}${ME && r.kind === "user" && r.id === ME.id ? " (tu)" : ""}</span>
      <span class="vl">${eur(r.equity)}</span></button>`;
  let html = top.length ? top.map(row).join("") : `<div class="help" style="margin:4px 0 0">Classifica in caricamento…</div>`;
  if (meIdx >= 5) html += row(rows[meIdx], meIdx);
  if (!ME) html += `<div class="mlb-cta"><span style="flex:1">Hai 1.000 € virtuali: sfida gli agenti.</span><button type="button" class="btn sm primary" id="mlbJoin">Registrati</button></div>`;
  $("miniLb").innerHTML = html;
  $("miniLb").querySelectorAll(".mlb-row").forEach(b => b.onclick = () => openPlayer(b.dataset.kind, b.dataset.id));
  if ($("mlbJoin")) $("mlbJoin").onclick = () => openAuthModal("signup");
}
function renderHot() {
  const now = Date.now(), map = new Map();
  for (const s of (ALLSLIPS || [])) {
    if (s.status !== "pending") continue;
    for (const l of (s.legs || [])) {
      if (!l.event_id || l.status !== "pending") continue;
      const t = parseTS(l.kickoff);
      if (!isNaN(t) && t < now - 130 * 60000) continue;
      const g = map.get(l.event_id) || { l, bots: new Map(), picks: new Map() };
      g.bots.set(s.bot_id, s.bot_name);
      const pk = pickText(l);
      g.picks.set(pk, (g.picks.get(pk) || 0) + 1);
      map.set(l.event_id, g);
    }
  }
  const list = [...map.values()].sort((a, b) => (b.bots.size - a.bots.size) || (parseTS(a.l.kickoff) - parseTS(b.l.kickoff))).slice(0, 5);
  if (!list.length) { $("hotList").innerHTML = `<div class="help" style="margin:4px 0 0">Nessuna partita in gioco in questo momento.</div>`; return; }
  $("hotList").innerHTML = list.map(g => {
    const top = [...g.picks.entries()].sort((a, b) => b[1] - a[1])[0];
    const n = g.bots.size;
    return `<button type="button" class="hot-row" data-ev="${esc(g.l.event_id)}" data-espn="${esc(g.l.espn_id || "")}">
      <span class="stack">${[...g.bots.entries()].slice(0, 4).map(([id, nm]) => avatarHTML(id, nm, col(id))).join("")}</span>
      <span class="hm"><b>${legCrest(g.l, "home", "xs")}${esc(g.l.home)} – ${legCrest(g.l, "away", "xs")}${esc(g.l.away)}</b><span>${n === 1 ? "1 agente" : `${n} agenti`} · più giocata: ${esc(top[0])} · ${esc(when(g.l.kickoff))}</span></span>
    </button>`;
  }).join("");
  $("hotList").querySelectorAll(".hot-row").forEach(b => b.onclick = () => openMatchModal(b.dataset.ev, b.dataset.espn));
}

/* ---------- LIVE MATCH CENTER (DIRETTA.IT) ---------- */
function localYmd(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d;
}
function yyyymmdd(offsetDays) {
  const d = localYmd(offsetDays);
  return d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0");
}
function liveBetsIndex() {
  const map = new Map();
  for (const s of (ALLSLIPS || [])) {
    for (const l of (s.legs || [])) {
      if (!l.event_id) continue;
      if (!map.has(l.event_id)) map.set(l.event_id, []);
      map.get(l.event_id).push({ bot_id: s.bot_id, bot_name: s.bot_name, market: l.market, sel: l.selection, odds: l.odds, status: l.status, home: l.home, away: l.away });
    }
  }
  return map;
}

/* Campionati: nomi in italiano, paese e bandiera (elenco ufficiale ESPN, salvato per 3 giorni) */
const COUNTRY_IT = {
  ita: "Italia", eng: "Inghilterra", esp: "Spagna", ger: "Germania", fra: "Francia", por: "Portogallo", ned: "Olanda",
  bel: "Belgio", tur: "Turchia", sco: "Scozia", wal: "Galles", irl: "Irlanda", usa: "USA", mex: "Messico", can: "Canada",
  bra: "Brasile", arg: "Argentina", chi: "Cile", col: "Colombia", uru: "Uruguay", per: "Perù", ecu: "Ecuador", par: "Paraguay",
  bol: "Bolivia", ven: "Venezuela", jpn: "Giappone", kor: "Corea del Sud", chn: "Cina", aus: "Australia", ksa: "Arabia Saudita",
  rsa: "Sudafrica", rus: "Russia", gre: "Grecia", aut: "Austria", sui: "Svizzera", den: "Danimarca", nor: "Norvegia",
  swe: "Svezia", ind: "India", cyp: "Cipro", isr: "Israele", egy: "Egitto", mar: "Marocco", nga: "Nigeria", crc: "Costa Rica",
  hon: "Honduras", gua: "Guatemala", slv: "El Salvador", pol: "Polonia", cze: "Rep. Ceca", rou: "Romania", hrv: "Croazia",
  srb: "Serbia", ukr: "Ucraina", hun: "Ungheria", svk: "Slovacchia", bul: "Bulgaria", fin: "Finlandia", isl: "Islanda",
  uae: "Emirati Arabi", qat: "Qatar", tha: "Thailandia", idn: "Indonesia", nzl: "Nuova Zelanda", mys: "Malesia", sgp: "Singapore",
  uefa: "Europa", fifa: "Mondo", global: "Mondo", club: "Mondo", friendly: "Amichevoli", nonfifa: "Mondo", campeones: "Mondo",
  conmebol: "Sudamerica", concacaf: "Centro e Nord America", caf: "Africa", afc: "Asia", aff: "Asia",
};
const FLAG_ISO = {
  ita: "it", eng: "gb-eng", sco: "gb-sct", wal: "gb-wls", irl: "ie", esp: "es", ger: "de", fra: "fr", por: "pt", ned: "nl",
  bel: "be", tur: "tr", usa: "us", mex: "mx", can: "ca", bra: "br", arg: "ar", chi: "cl", col: "co", uru: "uy", per: "pe",
  ecu: "ec", par: "py", bol: "bo", ven: "ve", jpn: "jp", kor: "kr", chn: "cn", aus: "au", ksa: "sa", rsa: "za", rus: "ru",
  gre: "gr", aut: "at", sui: "ch", den: "dk", nor: "no", swe: "se", ind: "in", cyp: "cy", isr: "il", egy: "eg", mar: "ma",
  nga: "ng", crc: "cr", hon: "hn", gua: "gt", slv: "sv", pol: "pl", cze: "cz", rou: "ro", hrv: "hr", srb: "rs", ukr: "ua",
  hun: "hu", svk: "sk", bul: "bg", fin: "fi", isl: "is", uae: "ae", qat: "qa", tha: "th", idn: "id", nzl: "nz", mys: "my",
  sgp: "sg", uefa: "eu",
};
const LEAGUE_IT = {
  "ita.1": "Serie A", "ita.2": "Serie B", "ita.coppa_italia": "Coppa Italia", "ita.super_cup": "Supercoppa Italiana",
  "eng.1": "Premier League", "eng.2": "Championship", "eng.3": "League One", "eng.4": "League Two", "eng.5": "National League",
  "eng.fa": "FA Cup", "eng.league_cup": "Coppa di Lega", "esp.1": "LaLiga", "esp.2": "LaLiga 2", "esp.copa_del_rey": "Coppa del Re",
  "ger.1": "Bundesliga", "ger.2": "2. Bundesliga", "ger.dfb_pokal": "Coppa di Germania", "fra.1": "Ligue 1", "fra.2": "Ligue 2",
  "fra.coupe_de_france": "Coppa di Francia", "ned.1": "Eredivisie", "por.1": "Liga Portugal", "bel.1": "Pro League",
  "tur.1": "Süper Lig", "gre.1": "Super League", "sco.1": "Premiership", "sco.tennents": "Coppa di Scozia", "usa.1": "MLS",
  "bra.1": "Brasileirão", "arg.1": "Liga Profesional", "mex.1": "Liga MX", "ksa.1": "Saudi Pro League", "jpn.1": "J1 League",
  "uefa.champions": "Champions League", "uefa.europa": "Europa League", "uefa.europa.conf": "Conference League",
  "uefa.nations": "Nations League", "uefa.euro": "Europei", "fifa.world": "Mondiali", "fifa.friendly": "Amichevoli nazionali",
  "fifa.friendly.w": "Amichevoli nazionali femminili", "conmebol.libertadores": "Copa Libertadores", "conmebol.sudamericana": "Copa Sudamericana",
  "caf.champions": "CAF Champions League", "afc.champions": "AFC Champions League",
};
let LEAGUE_META = {};
try { const c = JSON.parse(localStorage.getItem("cb_leagues") || "null"); if (c && Date.now() - c.t < 3 * 86400_000) LEAGUE_META = c.d || {}; } catch (e) {}
async function loadLeagueMeta() {
  if (Object.keys(LEAGUE_META).length) return;
  try {
    const r = await fetch("https://site.api.espn.com/apis/site/v2/leagues/dropdown?sport=soccer&limit=1000", { cache: "force-cache" });
    if (!r.ok) return;
    const d = await r.json();
    const out = {};
    for (const l of d.leagues || []) out[String(l.id)] = { s: String(l.slug || ""), n: String(l.shortName || l.name || "") };
    LEAGUE_META = out;
    try { localStorage.setItem("cb_leagues", JSON.stringify({ t: Date.now(), d: out })); } catch (e) {}
  } catch (e) {}
}
function flagHTML(code) {
  const iso = FLAG_ISO[code];
  if (iso) return `<img class="flag" src="https://flagcdn.com/w40/${iso}.png" alt="" loading="lazy" referrerpolicy="no-referrer">`;
  return `<span class="flag globe" aria-hidden="true">🌍</span>`;
}

function parseEspnEvent(e) {
  const comp = (e.competitions || [])[0] || {};
  const st = e.status || comp.status || {}, stType = st.type || {};
  const state = stType.state || "pre";
  const hc = (comp.competitors || []).find(t => t.homeAway === "home") || comp.competitors?.[0] || {};
  const ac = (comp.competitors || []).find(t => t.homeAway === "away") || comp.competitors?.[1] || {};
  const uid = e.uid || "";
  const lid = (uid.match(/~l:(\d+)/) || [])[1] || "";
  const meta = LEAGUE_META[lid] || {};
  const slug = meta.s || (e.league && e.league.slug) || "";
  const cCode = slug.split(".")[0];
  const h = hc.score !== undefined && hc.score !== "" ? Number(hc.score) : null;
  const a = ac.score !== undefined && ac.score !== "" ? Number(ac.score) : null;
  const hid = hc.team?.id, aid = ac.team?.id;
  let redH = 0, redA = 0;
  for (const d of comp.details || []) {
    if (d.redCard) { if (d.team?.id === hid) redH++; else if (d.team?.id === aid) redA++; }
  }
  const sName = stType.name || "";
  let minute = "", phase = state;
  if (sName === "STATUS_HALFTIME") { minute = "Intervallo"; phase = "ht"; }
  else if (state === "in") minute = String(st.displayClock || stType.shortDetail || "").replace(/'+$/, "");
  else if (state === "post") minute = sName === "STATUS_FINAL_PEN" ? "Dopo rigori" : sName === "STATUS_FINAL_AET" ? "Dopo suppl." : /POSTPONED|CANCELED|ABANDONED|SUSPENDED/.test(sName) ? "Rinviata" : "Finale";
  else minute = /POSTPONED|CANCELED/.test(sName) ? "Rinviata" : hm(e.date);
  const leagueName = LEAGUE_IT[slug] || meta.n || comp.altGameNote || "Calcio";
  return {
    id: "espn-" + e.id, espn_id: String(e.id),
    league_key: lid, league: leagueName, country: COUNTRY_IT[cCode] || (cCode ? cCode.toUpperCase() : "Mondo"), cc: cCode,
    kickoff: e.date, state, phase, statusName: sName, minute,
    home: hc.team?.shortDisplayName && (hc.team.displayName || "").length > 22 ? hc.team.shortDisplayName : (hc.team?.displayName || "Casa"),
    away: ac.team?.shortDisplayName && (ac.team.displayName || "").length > 22 ? ac.team.shortDisplayName : (ac.team?.displayName || "Ospite"),
    homeLogo: hc.team?.logo || "", awayLogo: ac.team?.logo || "",
    h: isNaN(h) ? null : h, a: isNaN(a) ? null : a, redH, redA,
    isTop: TOP_SET.has(lid),
  };
}
let liveLoading = false;
async function fetchLiveScoreboard(manual = false) {
  if (liveLoading && !manual) return;
  liveLoading = true;
  try {
    await loadLeagueMeta();
    const day = yyyymmdd(liveDayOffset), off = liveDayOffset;
    if (manual && activeView === "live" && !LIVE_MATCHES.length) $("liveList").innerHTML = `<div class="lv-empty">Carico le partite…</div>`;
    const r = await fetch(`${ESPN_SB}?dates=${day}&limit=1000`, { cache: "no-store" });
    if (!r.ok || off !== liveDayOffset) return;
    const data = await r.json();
    const list = (data.events || []).map(parseEspnEvent);
    const now = Date.now();
    if (liveDayOffset === 0) {
      let liveCount = 0;
      const myLegsMap = myBetLegsByEvent();
      for (const m of list) {
        if (m.state === "in") liveCount++;
        const prev = PREV_SCORES[m.id];
        if (prev && m.h != null && m.a != null && (m.h !== prev.h || m.a !== prev.a)) {
          GOAL_FLASH.set(m.id, now + 15000);
          const myLegs = myLegsMap.get(m.id) || [];
          if (myLegs.length) {
            const scorer = (m.h > prev.h && m.a === prev.a) ? m.home : (m.a > prev.a && m.h === prev.h) ? m.away : `${m.home} – ${m.away}`;
            const leg = myLegs[0];
            const evRes = evalLiveLeg(leg.market, leg.selection, m.h, m.a);
            const hint = evRes === true ? " · per ora presa ✅" : evRes === false ? " · per ora sotto ❌" : "";
            const gid = `goal:${m.id}:${m.h}-${m.a}`;
            if (!GOAL_NOTIFS.some(x => x.id === gid)) {
              const gItem = {
                id: gid, kind: "goal", eventId: m.id, espnId: m.espn_id,
                title: `⚽ Gol ${scorer}!`,
                body: `${m.home} ${m.h}–${m.a} ${m.away} · La tua giocata: ${pickText(leg)}${hint}`,
                created_at: new Date().toISOString(),
              };
              GOAL_NOTIFS.unshift(gItem);
              saveGoalNotifs();
              NOTIF_TOASTED.add(gid);
              showToast(gItem);
              renderNotifBadge();
              if ($("notifModal") && !$("notifModal").hidden) renderNotifModal();
              sendBrowserNotif(gItem.title, gItem.body, gid);
            }
          }
          // niente avvisi per le partite che non hai giocato (quelle degli agenti o solo seguite)
        }
        if (m.h != null && m.a != null) PREV_SCORES[m.id] = { h: m.h, a: m.a };
        LIVE_BY_ID[m.id] = m;
      }
      const b = $("liveBadge");
      if (b) { b.textContent = liveCount; b.hidden = liveCount === 0; }
      if ($("liveDotM")) $("liveDotM").hidden = liveCount === 0;
    }
    LIVE_MATCHES = list;
    indexTeamLogos();
    const st = $("liveStamp");
    if (st) st.textContent = `Aggiornato alle ${new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", second: "2-digit" })} · si aggiorna da solo ogni 30 secondi`;
    if (activeView === "live" || manual) renderLive();
    if (activeView === "dash") { loadFeed(); renderHot(); if (S && !storyState) renderAgents(S); }
    // risultato finale appena arrivato: i saldi degli agenti in classifica si aggiornano subito
    if (activeView === "rank") { renderLeaderboard(); if (H) renderChart(H); }
    else if (activeView === "dash" && $("miniLb")) renderMiniLb();
    if (mmState && liveDayOffset === 0 && LIVE_BY_ID[mmState.eventId]) renderMatchModal();
  } catch (e) {
    if (manual && activeView === "live" && !LIVE_MATCHES.length) $("liveList").innerHTML = `<div class="lv-empty">Risultati non raggiungibili, riprovo tra poco.</div>`;
  } finally { liveLoading = false; }
}
function toggleFavMatch(id) {
  FAV_MATCHES.has(id) ? FAV_MATCHES.delete(id) : FAV_MATCHES.add(id);
  try { localStorage.setItem("schedine_favs", JSON.stringify([...FAV_MATCHES])); } catch (e) {}
  renderLive();
}
let liveLeague = "", liveOnlyFav = false, liveOnlyBets = false;
function liveGroupKey(m) { return `${m.cc || m.country}|${m.league_key || m.league}`; }
function renderLive() {
  const betsMap = liveBetsIndex();
  const nIn = LIVE_MATCHES.filter(m => m.state === "in").length;
  const nPost = LIVE_MATCHES.filter(m => m.state === "post").length;
  const nPre = LIVE_MATCHES.filter(m => m.state === "pre").length;
  $("liveTabs").innerHTML = [["all", "Tutte", LIVE_MATCHES.length], ["in", "Live", nIn], ["post", "Concluse", nPost], ["pre", "Programma", nPre]]
    .map(([k, l, n]) => `<button type="button" class="${liveFilter === k ? "on" : ""} ${k === "in" && n ? "has-live" : ""}" data-lf="${k}">${l}${k === "in" && n ? ` <span class="lv-n">${n}</span>` : ""}</button>`).join("");
  $("liveTabs").querySelectorAll("[data-lf]").forEach(b => b.onclick = () => { liveFilter = b.dataset.lf; renderLive(); });

  const d = localYmd(liveDayOffset);
  const dLbl = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")} ${d.toLocaleDateString("it-IT", { weekday: "short" }).replace(".", "").toUpperCase()}`;
  const rel = { "-1": "Ieri", "0": "Oggi", "1": "Domani" }[String(liveDayOffset)] || "";
  $("liveDate").innerHTML = `<button type="button" class="lv-arrow" data-dd="-1" aria-label="Giorno prima" ${liveDayOffset <= -7 ? "disabled" : ""}>‹</button>
    <button type="button" class="lv-day" data-dd="0" title="Torna a oggi">
      <svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
      <span>${rel ? `<b>${rel}</b> ` : ""}${dLbl}</span></button>
    <button type="button" class="lv-arrow" data-dd="1" aria-label="Giorno dopo" ${liveDayOffset >= 7 ? "disabled" : ""}>›</button>`;
  $("liveDate").querySelectorAll("[data-dd]").forEach(b => b.onclick = () => {
    const step = +b.dataset.dd;
    liveDayOffset = step === 0 ? 0 : Math.max(-7, Math.min(7, liveDayOffset + step));
    LIVE_MATCHES = []; liveLeague = "";
    renderLive();
    $("liveList").innerHTML = `<div class="lv-empty">Carico le partite…</div>`;
    fetchLiveScoreboard(true);
  });
  $("liveFavBtn").classList.toggle("on", liveOnlyFav);
  $("liveBetsBtn").classList.toggle("on", liveOnlyBets);

  const q = liveSearch.trim().toLowerCase();
  const base = LIVE_MATCHES.filter(m => {
    if (liveFilter === "in" && m.state !== "in") return false;
    if (liveFilter === "post" && m.state !== "post") return false;
    if (liveFilter === "pre" && m.state !== "pre") return false;
    if (liveOnlyFav && !FAV_MATCHES.has(m.id)) return false;
    if (liveOnlyBets && !betsMap.has(m.id)) return false;
    if (q && !`${m.home} ${m.away} ${m.league} ${m.country}`.toLowerCase().includes(q)) return false;
    return true;
  });
  // elenco campionati (barra laterale su PC, chip su telefono)
  const lgMap = new Map();
  for (const m of base) {
    const k = liveGroupKey(m);
    if (!lgMap.has(k)) lgMap.set(k, { key: k, lid: m.league_key, cc: m.cc, country: m.country, league: m.league, top: m.isTop, items: [], liveN: 0, betN: 0 });
    const g = lgMap.get(k);
    g.items.push(m);
    if (m.state === "in") g.liveN++;
    if (betsMap.has(m.id)) g.betN++;
  }
  const groups = [...lgMap.values()].sort((a, b) => {
    const ia = TOP_ORDER.indexOf(a.lid), ib = TOP_ORDER.indexOf(b.lid);
    if ((ia >= 0) !== (ib >= 0)) return (ib >= 0) - (ia >= 0);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if ((b.betN > 0) !== (a.betN > 0)) return (b.betN > 0) - (a.betN > 0);
    return a.country.localeCompare(b.country, "it") || a.league.localeCompare(b.league, "it");
  });
  if (liveLeague && !lgMap.has(liveLeague)) liveLeague = "";
  const sideItems = groups.slice(0, 40);
  $("liveSide").innerHTML = `<div class="ls-title">Campionati ${liveDayOffset === 0 ? "di oggi" : "del giorno"}</div>
    <button type="button" class="ls-item ${liveLeague ? "" : "on"}" data-lg-pick=""><span class="flag globe">⚽</span><span class="ls-name">Tutti</span><span class="ls-n">${base.length}</span></button>
    ${sideItems.map(g => `<button type="button" class="ls-item ${liveLeague === g.key ? "on" : ""}" data-lg-pick="${esc(g.key)}" title="${esc(g.country)}: ${esc(g.league)}">
      ${flagHTML(g.cc)}<span class="ls-name">${esc(g.league)}</span>${g.liveN ? `<span class="ls-live">${g.liveN}</span>` : `<span class="ls-n">${g.items.length}</span>`}</button>`).join("")}`;
  $("liveLeaguesM").innerHTML = groups.length > 1 ? [`<button type="button" class="seg ${liveLeague ? "" : "on"}" data-lg-pick="">Tutti</button>`,
    ...groups.filter(g => g.top || g.liveN || g.betN).slice(0, 14).map(g => `<button type="button" class="seg ${liveLeague === g.key ? "on" : ""}" data-lg-pick="${esc(g.key)}">${flagHTML(g.cc)}${esc(g.league)}${g.liveN ? ` <span class="ls-live">${g.liveN}</span>` : ""}</button>`)].join("") : "";
  document.querySelectorAll("#liveSide [data-lg-pick], #liveLeaguesM [data-lg-pick]").forEach(b => b.onclick = () => {
    liveLeague = liveLeague === b.dataset.lgPick ? "" : b.dataset.lgPick;
    renderLive();
    if (window.innerWidth > 760) $("liveList").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  const shown = liveLeague ? groups.filter(g => g.key === liveLeague) : groups;
  if (!shown.length) {
    const msg = !LIVE_MATCHES.length ? "Nessuna partita trovata per questo giorno."
      : liveFilter === "in" ? "Nessuna partita in diretta in questo momento." : "Nessuna partita corrisponde a questi filtri.";
    $("liveList").innerHTML = `<div class="lv-empty">${msg}</div>`;
    return;
  }
  const now = Date.now();
  $("liveList").innerHTML = shown.map(g => {
    const colps = COLLAPSED_LEAGUES.has(g.key) && !liveLeague;
    const items = g.items.sort((x, y) => (parseTS(x.kickoff) - parseTS(y.kickoff)) || x.home.localeCompare(y.home));
    return `<section class="league-group">
      <div class="lg-head" data-lg="${esc(g.key)}" role="button" tabindex="0" aria-expanded="${!colps}">
        ${flagHTML(g.cc)}
        <span class="lg-title"><span class="lg-country">${esc(g.country)}:</span> ${esc(g.league)}</span>
        ${g.liveN ? `<span class="lg-live-pill">${g.liveN} live</span>` : ""}
        <span class="spacer"></span>
        <button type="button" class="lg-table" data-table="${esc(items[0].id)}" data-espn="${esc(items[0].espn_id)}">Classifica</button>
        <span class="lg-chev ${colps ? "" : "open"}" aria-hidden="true"></span>
      </div>
      ${colps ? "" : items.map(m => liveRowHTML(m, betsMap, now)).join("")}
    </section>`;
  }).join("");

  $("liveList").querySelectorAll(".lg-head").forEach(hd => {
    const toggle = () => { const k = hd.dataset.lg; COLLAPSED_LEAGUES.has(k) ? COLLAPSED_LEAGUES.delete(k) : COLLAPSED_LEAGUES.add(k); renderLive(); };
    hd.onclick = e => {
      const tb = e.target.closest("[data-table]");
      if (tb) { e.stopPropagation(); openMatchModal(tb.dataset.table, tb.dataset.espn, LIVE_BY_ID[tb.dataset.table] || LIVE_MATCHES.find(m => m.id === tb.dataset.table), "table"); return; }
      toggle();
    };
    hd.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } };
  });
  $("liveList").querySelectorAll(".m-row").forEach(row => row.onclick = e => {
    const favBtn = e.target.closest("[data-fav]");
    if (favBtn) { e.stopPropagation(); toggleFavMatch(favBtn.dataset.fav); return; }
    const m = LIVE_MATCHES.find(x => x.id === row.dataset.mid);
    openMatchModal(row.dataset.mid, row.dataset.espn, m);
  });
}
function liveRowHTML(m, betsMap, now) {
  const flash = (GOAL_FLASH.get(m.id) || 0) > now;
  const fav = FAV_MATCHES.has(m.id);
  const isIn = m.state === "in", isPost = m.state === "post";
  const hw = (isIn || isPost) && m.h > m.a, aw = (isIn || isPost) && m.a > m.h;
  const timeCls = m.phase === "ht" ? "ht" : isIn ? "in" : isPost ? "fin" : "";
  const timeTxt = flash ? "GOL!" : isIn && m.phase !== "ht" ? `${esc(m.minute)}<span class="blink">'</span>` : esc(m.minute);
  const bets = betsMap.get(m.id) || [];
  const byBot = new Map();
  for (const b of bets) if (!byBot.has(b.bot_id)) byBot.set(b.bot_id, b);
  const faces = [...byBot.values()].slice(0, 4).map(b => {
    const res = (isIn || isPost) ? evalLiveLeg(b.market, b.sel, m.h, m.a) : null;
    const cls = res === true ? "ok" : res === false ? "ko" : "";
    const tip = `${b.bot_name}: ${pickText({ market: b.market, selection: b.sel, home: m.home, away: m.away })}${res === true ? " (per ora presa)" : res === false ? " (per ora sbagliata)" : ""}`;
    return `<span class="lv-face ${cls}" title="${esc(tip)}">${avatarHTML(b.bot_id, b.bot_name, col(b.bot_id), { cls: "xs" })}</span>`;
  }).join("");
  const hasDos = Boolean(DOSSIERS[m.id]);
  const sc = v => v == null || m.state === "pre" ? "" : esc(v);
  return `<div class="m-row ${isIn ? "is-live" : ""} ${flash ? "goal-flash" : ""}" data-mid="${esc(m.id)}" data-espn="${esc(m.espn_id)}">
    <button type="button" class="star-btn ${fav ? "on" : ""}" data-fav="${esc(m.id)}" aria-label="${fav ? "Togli dai preferiti" : "Aggiungi ai preferiti"}" aria-pressed="${fav}">${fav ? "★" : "☆"}</button>
    <div class="m-time ${timeCls}">${timeTxt}</div>
    <div class="m-teams">
      <div class="m-team ${hw ? "win" : ""}">${teamCrest(resolveLogo(m.homeLogo, m.id, "home", m.home), "", m.home)}<span class="tn">${esc(m.home)}</span>${m.redH ? `<span class="red-card" title="Espulsione"></span>` : ""}</div>
      <div class="m-team ${aw ? "win" : ""}">${teamCrest(resolveLogo(m.awayLogo, m.id, "away", m.away), "", m.away)}<span class="tn">${esc(m.away)}</span>${m.redA ? `<span class="red-card" title="Espulsione"></span>` : ""}</div>
    </div>
    <div class="m-score ${isIn ? "in" : ""}"><span class="${hw ? "w" : ""}">${sc(m.h)}</span><span class="${aw ? "w" : ""}">${sc(m.a)}</span></div>
    <div class="m-side">${faces ? `<span class="lv-faces">${faces}</span>` : ""}${hasDos ? `<span class="lv-doc" title="Analisi e notizie disponibili">${IC_DOC}</span>` : ""}</div>
  </div>`;
}
$("liveSearch").oninput = e => { liveSearch = e.target.value; renderLive(); };
$("liveFavBtn").onclick = () => { liveOnlyFav = !liveOnlyFav; renderLive(); };
$("liveBetsBtn").onclick = () => { liveOnlyBets = !liveOnlyBets; renderLive(); };
function updateNotifyBtn() {
  const btn = $("liveNotifyBtn");
  if (btn) {
    btn.classList.toggle("on", PUSH_ON);
    btn.textContent = PUSH_ON ? "🔔 Avvisi attivi" : "🔔 Avvisi gol";
  }
  if ($("notifModal") && !$("notifModal").hidden) renderNotifPerm();
}
// iPhone/iPad (anche iPadOS che si presenta come Mac): gli avvisi esistono solo nell'app aggiunta alla Home, da iOS 16.4.
function isAppleMobile() {
  return /iPhone|iPad|iPod/i.test(navigator.userAgent || "") || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
function iosNotifyHint() {
  if (!isAppleMobile() || pushSupported()) return "";
  const installed = navigator.standalone === true || window.matchMedia?.("(display-mode: standalone)").matches;
  return installed
    ? "Per gli avvisi serve iOS 16.4 o più recente: aggiorna l'iPhone da Impostazioni → Generali → Aggiornamento Software."
    : "Su iPhone gli avvisi arrivano solo dall'app: in Safari tocca Condividi → Aggiungi a schermata Home, poi apri CombiBet dall'icona e attiva gli avvisi.";
}

/* ---------- Avvisi push (Web Push gratuito) su Android, iPhone e PC: arrivano anche ad app chiusa ---------- */
const VAPID_PUBLIC = "BPBND0rghMS_hJXklUZuCDWlXkx0tPTujjdotK5l92VAwdiLkO0Ye9z6i7J1vecRriuspVLonJMCJg-cNbumVOI";
const SITE_URL = "https://bastoncodebro.github.io/schedine-demo/";
function pushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && window.isSecureContext;
}
function pushPlatform() {
  return isAppleMobile() ? "ios" : /Android/i.test(navigator.userAgent || "") ? "android" : "desktop";
}
function b64urlBytes(s) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}
async function sbRpc(name, body = {}, token = null) {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${name}`, {
    method: "POST", headers: { ...sbHeaders(token), "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.message || "Operazione non riuscita");
  return d;
}
async function pushSubscription(create) {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub && create) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlBytes(VAPID_PUBLIC) });
  return sub;
}
async function savePushSub(sub, code = null) {
  const j = sub.toJSON();
  const args = { p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth, p_platform: pushPlatform() };
  if (code) return sbRpc("save_push_subscription_with_code", { p_code: code, ...args });
  const tok = await ensureSession();
  if (!tok) throw new Error("Accedi per attivare gli avvisi");
  return sbRpc("save_push_subscription", args, tok);
}
/* App Android 1.5+: avvisi nativi (Firebase Cloud Messaging) con l'icona di CombiBet, anche ad app chiusa.
   Le versioni vecchie dell'app restano sul giro via Chrome. */
const NATIVE_PUSH = IS_NATIVE_APP && typeof window.CombiBetNative?.enablePush === "function";
const NATIVE_PUSH_KEY = "combibet_native_push";
let nativePushWaiter = null;
window.__cbNativePush = r => { const w = nativePushWaiter; nativePushWaiter = null; if (w) w(r || {}); };
function nativePushCall(fn) {
  return new Promise(res => {
    if (nativePushWaiter) nativePushWaiter({ ok: false, state: "busy" });
    nativePushWaiter = res;
    try { window.CombiBetNative[fn](); } catch (e) { nativePushWaiter = null; res({ ok: false, state: "error" }); return; }
    setTimeout(() => { if (nativePushWaiter === res) { nativePushWaiter = null; res({ ok: false, state: "timeout" }); } }, 25000);
  });
}
function nativePushPerm() {
  try { return window.CombiBetNative.pushStatus() || "default"; } catch (e) { return "default"; }
}
async function saveNativeToken(token) {
  const tok = await ensureSession();
  if (!tok) throw new Error("Accedi per attivare gli avvisi");
  await sbRpc("save_app_push_token", { p_token: token }, tok);
  try { localStorage.setItem(NATIVE_PUSH_KEY, token); localStorage.removeItem("combibet_app_push"); } catch (e) {}
}
async function syncNativePush() {
  let want = "";
  try { want = localStorage.getItem(NATIVE_PUSH_KEY) || ""; } catch (e) {}
  // chi aveva gia' attivato gli avvisi tramite Chrome passa da solo a quelli dell'app
  let legacy = false;
  try { legacy = localStorage.getItem("combibet_app_push") === "1"; } catch (e) {}
  if ((!want && !legacy) || nativePushPerm() !== "granted") return false;
  const r = await nativePushCall("refreshPushToken");
  if (!r.ok || !r.token) return false;
  if (r.token !== want || legacy) await saveNativeToken(r.token);
  return true;
}
/* Questo dispositivo riceve gia' gli avvisi? (e li ricollega all'account con cui sei entrato) */
async function syncPushState() {
  try {
    if (!ME) PUSH_ON = false;
    else if (NATIVE_PUSH) PUSH_ON = await syncNativePush();
    else if (IS_NATIVE_APP) {
      let asked = false;
      try { asked = localStorage.getItem("combibet_app_push") === "1"; } catch (e) {}
      const tok = asked ? await ensureSession() : null;
      PUSH_ON = tok ? Number(await sbRpc("my_push_devices", {}, tok)) > 0 : false;
    } else if (pushSupported() && Notification.permission === "granted") {
      const sub = await pushSubscription(false);
      PUSH_ON = !!sub;
      if (sub) savePushSub(sub).catch(() => {});
    } else PUSH_ON = false;
  } catch (e) {}
  updateNotifyBtn();
}
async function toggleDeviceNotify() {
  if (!ME) { openAuthModal("login"); return; }
  if (NATIVE_PUSH) {
    try {
      if (PUSH_ON) {
        let t = "";
        try { t = localStorage.getItem(NATIVE_PUSH_KEY) || ""; localStorage.removeItem(NATIVE_PUSH_KEY); } catch (e) {}
        const tok = await ensureSession();
        if (t && tok) await sbRpc("delete_app_push_token", { p_token: t }, tok).catch(() => {});
        PUSH_ON = false;
      } else {
        const r = await nativePushCall("enablePush");
        if (r.ok && r.token) {
          await saveNativeToken(r.token);
          PUSH_ON = true;
        } else if (r.state === "denied") {
          if (confirm("Le notifiche di CombiBet sono bloccate sul telefono. Apro le impostazioni per consentirle?")) window.CombiBetNative.openNotifSettings?.();
        } else if (r.state !== "default") {
          alert("Non riesco ad attivare gli avvisi in questo momento, riprova tra poco.");
        }
      }
    } catch (err) { alert(err.message || "Non riesco ad attivare gli avvisi, riprova."); }
    updateNotifyBtn();
    return;
  }
  if (IS_NATIVE_APP && PUSH_ON) {
    // spegnere dall'app: l'iscrizione vive in Chrome su questo telefono, si toglie lato server
    try {
      const tok = await ensureSession();
      await sbRpc("delete_my_push_devices", { p_platform: "android" }, tok);
      try { localStorage.removeItem("combibet_app_push"); } catch (e) {}
      PUSH_ON = false;
    } catch (err) { alert(err.message || "Non riesco a spegnere gli avvisi, riprova."); }
    updateNotifyBtn();
    return;
  }
  if (IS_NATIVE_APP) {
    // Le finestre dell'app Android non hanno le notifiche web: l'iscrizione si fa una volta in Chrome
    if (!window.CombiBetNative?.openExternal) {
      alert("Per attivare gli avvisi aggiorna l'app CombiBet: scarica l'ultima versione dal menu Installa l'app.");
      return;
    }
    try {
      const tok = await ensureSession();
      const code = await sbRpc("create_push_link_code", {}, tok);
      try { localStorage.setItem("combibet_app_push", "1"); } catch (e) {}
      window.CombiBetNative.openExternal(`${SITE_URL}?pushlink=${encodeURIComponent(code)}`);
    } catch (err) { alert(err.message || "Non riesco ad attivare gli avvisi, riprova."); }
    return;
  }
  if (!pushSupported()) { alert(iosNotifyHint() || "Questo browser non supporta le notifiche: prova con Chrome, Edge, Firefox o Safari aggiornati."); return; }
  try {
    if (PUSH_ON) {
      const sub = await pushSubscription(false);
      if (sub) {
        const tok = await ensureSession();
        await sbRpc("delete_push_subscription", { p_endpoint: sub.endpoint }, tok).catch(() => {});
        await sub.unsubscribe().catch(() => {});
      }
      PUSH_ON = false;
    } else {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        alert(isAppleMobile() ? "Notifiche bloccate: abilitale da Impostazioni → Notifiche → CombiBet."
                              : "Notifiche bloccate: consenti le notifiche per questo sito dalle impostazioni del browser (icona accanto all'indirizzo).");
        updateNotifyBtn();
        return;
      }
      await savePushSub(await pushSubscription(true));
      PUSH_ON = true;
    }
  } catch (err) {
    alert(err.message || "Non riesco ad attivare gli avvisi, riprova.");
  }
  updateNotifyBtn();
}
/* Dall'app Android: Chrome si apre con ?pushlink=CODICE, qui si attivano gli avvisi per quell'account */
const PUSH_LINK_CODE = new URLSearchParams(location.search).get("pushlink");
if (PUSH_LINK_CODE) {
  const u = new URL(location.href); u.searchParams.delete("pushlink");
  history.replaceState(history.state, "", u.pathname + u.search + u.hash);
}
function renderPushLink(state = "ask", err = "") {
  const m = $("pushLinkModal"), body = $("pushLinkBody");
  if (!m || !body) return;
  m.hidden = false; document.body.classList.add("lock");
  if (state === "done") {
    body.innerHTML = `<p class="pl-txt">✅ Fatto! Gli avvisi di CombiBet arriveranno su questo telefono anche ad app chiusa.</p>
      <div class="app-actions"><a class="btn primary" id="pushLinkBack" href="${esc(openAppIntentUrl())}">Torna all'app</a></div>`;
    return;
  }
  if (!pushSupported()) {
    body.innerHTML = `<p class="pl-txt">Questo browser non può ricevere le notifiche. Apri il link con <b>Google Chrome</b> e riprova dall'app.</p>`;
    return;
  }
  body.innerHTML = `<p class="pl-txt">Ultimo passo: tocca il pulsante e scegli <b>Consenti</b>. Gli avvisi (gol, vincite, commenti) arriveranno anche ad app chiusa.</p>
    ${err ? `<div class="msg err">${esc(err)}</div>` : ""}
    <div class="app-actions"><button type="button" class="btn primary" id="pushLinkGo">Attiva gli avvisi</button></div>`;
  $("pushLinkGo").onclick = async () => {
    $("pushLinkGo").disabled = true;
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error("Notifiche non consentite: tocca il lucchetto accanto all'indirizzo → Autorizzazioni → Notifiche, poi riprova.");
      await savePushSub(await pushSubscription(true), PUSH_LINK_CODE);
      renderPushLink("done");
    } catch (e) { renderPushLink("ask", e.message || "Non riuscito, riprova."); }
  };
}
// Torni nell'app dopo averli attivati in Chrome: il pulsante si aggiorna
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && IS_NATIVE_APP && ME) syncPushState(); });
// Tocco su un avviso: si apre il pannello delle notifiche
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", e => {
    if (e.data?.type === "open-notifs") {
      if (e.data.nid && /^\d+$/.test(String(e.data.nid))) openNotifById(e.data.nid);
      else { if (ME) loadNotifications(); openNotifModal(); }
    }
    else if (e.data?.type === "push" && ME) { loadNotifications(); if (/won|lost/.test(e.data.kind || "")) refreshCredits(); }
  });
}
if ($("pushLinkClose")) $("pushLinkClose").onclick = () => { $("pushLinkModal").hidden = true; document.body.classList.remove("lock"); };
if (PUSH_LINK_CODE) renderPushLink();
if ($("liveNotifyBtn")) {
  updateNotifyBtn();
  $("liveNotifyBtn").onclick = toggleDeviceNotify;
}

/* ---------- MODALE DETTAGLIO PARTITA (DOSSIER + CRONACA/STATS + CLASSIFICA) ---------- */
async function fetchEspnSummary(espnId) {
  if (!espnId) return null;
  const hit = SUMMARY_CACHE.get(espnId);
  if (hit && Date.now() - hit.t < 25000) return hit.data;
  try {
    const r = await fetch(`${ESPN_SUM}?event=${encodeURIComponent(espnId)}`, { cache: "no-store" });
    if (!r.ok) return null;
    const d = await r.json();
    SUMMARY_CACHE.set(espnId, { t: Date.now(), data: d });
    return d;
  } catch (e) { return null; }
}
function closeMatchModal(fromPop = false) {
  if (!mmState && $("matchModal").hidden) return;
  mmState = null; $("matchModal").hidden = true;
  if (!drawerBot && $("authModal").hidden && $("appModal").hidden) document.body.classList.remove("lock");
  if (fromPop !== true) overlayClosed();
}
$("mmClose").onclick = () => closeMatchModal();
$("matchModal").onclick = e => { if (e.target === $("matchModal")) closeMatchModal(); };

async function openMatchModal(eventId, espnId, fallbackMeta = null, tab = null) {
  const cleanEspn = espnId || (String(eventId || "").startsWith("espn-") ? String(eventId).slice(5) : "");
  const lv0 = LIVE_BY_ID[eventId] || fallbackMeta || {};
  const startTab = tab || (DOSSIERS[eventId] && lv0.state !== "in" ? "dossier" : (lv0.state === "in" || lv0.state === "post") ? "live" : "dossier");
  if (!mmState) overlayOpened();
  mmState = { eventId, espnId: cleanEspn, tab: startTab, meta: fallbackMeta, summary: null };
  $("mmBody").scrollTop = 0; document.querySelector(".match-modal").scrollTop = 0;
  $("matchModal").hidden = false; document.body.classList.add("lock");
  renderMatchModal();
  if (cleanEspn) {
    mmState.summary = await fetchEspnSummary(cleanEspn);
    if (mmState && mmState.eventId === eventId) renderMatchModal();
  }
}

const TL_ICON = {
  goal: "⚽", "own-goal": "⚽", "penalty---scored": "⚽", "yellow-card": '<span class="card-ic y"></span>', "red-card": '<span class="card-ic r"></span>',
  "yellow-red-card": '<span class="card-ic r"></span>', substitution: '<span class="sub-ic">⇄</span>', "penalty---missed": "❌", "var": "📺",
};
function diretteTimeline(summary, hc, ac) {
  const hid = hc?.team?.id, aid = ac?.team?.id;
  let gh = 0, ga = 0;
  const rows = [];
  for (const ev of summary.keyEvents || []) {
    const t = ev.type?.type || "";
    const min = ev.clock?.displayValue || "";
    if (t === "halftime") { rows.push(`<div class="tl-sep">Intervallo <b>${gh} – ${ga}</b></div>`); continue; }
    if (t === "end-regular-time") { rows.push(`<div class="tl-sep">Fine partita <b>${gh} – ${ga}</b></div>`); continue; }
    const isGoal = ev.scoringPlay || t === "goal" || t === "own-goal" || t.startsWith("penalty---scored");
    if (!TL_ICON[t] && !isGoal) continue;
    const tid = ev.team?.id;
    const side = tid && tid === aid ? "a" : tid && tid === hid ? "h" : "";
    if (!side) continue;
    if (isGoal) { if (side === "h") gh++; else ga++; }
    const ps = (ev.participants || []).map(p => p.athlete?.displayName || p.athlete?.shortName || "").filter(Boolean);
    let txt;
    if (t === "substitution" && ps.length >= 2) txt = `<span class="in">${esc(ps[0])}</span> <span class="out">${esc(ps[1])}</span>`;
    else if (isGoal) txt = `<b>${esc(ps[0] || "Gol")}</b>${t === "own-goal" ? " (autogol)" : t.startsWith("penalty") ? " (rigore)" : ""}${ps[1] ? ` <span class="assist">(${esc(ps[1])})</span>` : ""}`;
    else txt = esc(ps[0] || ev.type?.text || "");
    const icon = isGoal ? "⚽" : TL_ICON[t];
    const score = isGoal ? `<span class="tl-score">${gh} – ${ga}</span>` : "";
    rows.push(`<div class="tl-row ${side} ${isGoal ? "goal" : ""}">
      <span class="tl-min">${esc(min)}</span><span class="tl-ic">${icon}</span><span class="tl-txt">${side === "h" ? `${score}${txt}` : `${txt}${score}`}</span></div>`);
  }
  return rows.length ? `<div class="dos-box tl-box"><h4><span>Cronaca</span></h4><div class="tl">${rows.join("")}</div></div>` : "";
}
/* ---------- Cosa hanno giocato chi segui (agenti e persone) su questa partita ---------- */
const isUuid = t => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(t));
async function loadFollowedPlays(eventId) {
  if (!mmState || mmState.eventId !== eventId) return;
  mmState.followAt = Date.now();
  const ids = [...FOLLOW].filter(t => isUuid(t) && !(ME && t === ME.id)).slice(0, 150);
  let rows = [];
  if (ids.length) {
    try {
      const r = await fetch(`${SB_URL}/rest/v1/user_legs?event_id=eq.${encodeURIComponent(eventId)}`
        + `&select=id,market,selection,odds,status,slip:user_slips!inner(id,user_id,stake,status,payout,total_odds,system_json,user_legs(count))`
        + `&slip.user_id=in.(${ids.join(",")})&order=id.desc&limit=60`, { headers: sbHeaders(), cache: "no-store" });
      if (r.ok) rows = await r.json();
    } catch (e) {}
  }
  if (!mmState || mmState.eventId !== eventId) return;
  mmState.followUsers = Array.isArray(rows) ? rows : [];
  renderMatchModal();
}
function followedPlays(eventId) {
  const out = [];
  for (const s of (ALLSLIPS || [])) {
    if (!FOLLOW.has(s.bot_id)) continue;
    for (const l of (s.legs || [])) {
      if (l.event_id !== eventId) continue;
      out.push({ kind: "bot", id: s.bot_id, name: s.bot_name || s.bot_id, c: col(s.bot_id), av: "",
                 market: l.market, selection: l.selection, odds: l.odds, legStatus: l.status,
                 slipStatus: s.status, stake: Number(s.stake || 0), nLegs: (s.legs || []).length, totOdds: s.total_odds, sys: s.system?.short || "" });
    }
  }
  for (const l of (mmState?.followUsers || [])) {
    const sl = l.slip || {}, u = (USERS || []).find(x => x.id === sl.user_id) || {};
    out.push({ kind: "user", id: sl.user_id, name: u.username || "Giocatore", c: safeColor(u.color), av: u.avatar || USER_AV.get(sl.user_id) || "",
               market: l.market, selection: l.selection, odds: l.odds, legStatus: l.status,
               slipStatus: sl.status, stake: Number(sl.stake || 0), nLegs: Number(sl.user_legs?.[0]?.count || 1), totOdds: sl.total_odds,
               sys: sl.system_json ? "Sistema" : "" });
  }
  return out;
}
function followedPlaysBox(eventId, home, away, lv) {
  const plays = followedPlays(eventId);
  const loading = mmState && mmState.followUsers === undefined && [...FOLLOW].some(isUuid);
  if (!plays.length) {
    if (loading) return `<div class="dos-box fp-box"><h4><span>Cosa hanno giocato chi segui</span></h4><div class="help" style="margin:0">Carico le giocate…</div></div>`;
    return `<div class="dos-box fp-box"><h4><span>Cosa hanno giocato chi segui</span></h4><div class="help" style="margin:0">${FOLLOW.size
      ? "Nessuna delle persone o degli agenti che segui ha giocato questa partita."
      : "Segui persone e agenti IA (dal loro profilo) per vedere qui cosa hanno giocato su questa partita."}</div></div>`;
  }
  const isIn = lv.state === "in", isPost = lv.state === "post";
  const pill = p => {
    if (p.legStatus === "won") return `<span class="rpill pos">Presa ✅</span>`;
    if (p.legStatus === "lost") return `<span class="rpill neg">Persa ❌</span>`;
    if (p.legStatus === "void") return `<span class="rpill">Annullata</span>`;
    if ((isIn || isPost) && lv.h != null && lv.a != null) {
      const ev = evalLiveLeg(String(p.market || ""), String(p.selection || ""), lv.h, lv.a);
      if (ev === true) return `<span class="rpill pos">${isPost ? "Presa" : "Per ora presa"} ✅</span>`;
      if (ev === false) return `<span class="rpill neg">${isPost ? "Non presa" : "Per ora sotto"} ❌</span>`;
    }
    return isIn ? `<span class="rpill warn">In gioco</span>` : `<span class="rpill">In attesa</span>`;
  };
  const slipTxt = p => {
    const st = p.slipStatus === "won" ? ` · schedina <b class="pos">vinta</b>` : (p.slipStatus === "lost" || (p.legStatus === "lost" && !p.sys)) ? ` · schedina <b class="neg">persa</b>` : "";
    const kind = p.sys ? esc(p.sys) : p.nLegs > 1 ? `multipla da ${p.nLegs}` : "singola";
    return `${kind} · puntata ${eur(p.stake)}${p.nLegs > 1 && p.totOdds ? ` a quota ${odd(p.totOdds)}` : ""}${st}`;
  };
  return `<div class="dos-box fp-box"><h4><span>Cosa hanno giocato chi segui</span><span class="rpill">${plays.length}</span></h4>
    ${plays.map(p => `<div class="mm-bet fp-row">
      ${avatarHTML(p.id, p.name, p.c, { tag: "button", cls: "mini", av: p.av, attrs: `type="button" data-fp-kind="${p.kind}" data-fp-id="${esc(p.id)}" aria-label="Profilo di ${esc(p.name)}"` })}
      <div class="fp-txt"><div><button type="button" class="name-link" data-fp-kind="${p.kind}" data-fp-id="${esc(p.id)}">${esc(p.name)}</button>
        <span class="badge-type ${p.kind}">${p.kind === "bot" ? "Agente IA" : "Persona"}</span> ha giocato <b>${esc(p.market ? pickText({ market: p.market, selection: p.selection, home, away }) : p.selection)}</b> a quota <b>${odd(p.odds)}</b></div>
        <div class="help" style="margin:0">${slipTxt(p)}</div></div>
      ${pill(p)}
    </div>`).join("")}
  </div>`;
}
function wireFollowedPlays(body) {
  body.querySelectorAll("[data-fp-id]").forEach(b => b.onclick = () => {
    const id = b.dataset.fpId, kind = b.dataset.fpKind;
    const open = () => kind === "bot" ? openDrawer(id) : openUserDrawer(id);
    if (drawerBot) { closeMatchModal(); open(); } else swapOverlay(closeMatchModal, open);
  });
}
function renderMatchModal() {
  if (!mmState) return;
  if (mmState.followUsers === undefined && !mmState.followAt) loadFollowedPlays(mmState.eventId);
  else if (mmState.followAt && Date.now() - mmState.followAt > 60000) loadFollowedPlays(mmState.eventId);
  const { eventId, tab, meta, summary } = mmState;
  const dos = DOSSIERS[eventId] || {};
  const lv = LIVE_BY_ID[eventId] || meta || {};
  const headerComp = summary?.header?.competitions?.[0];
  const hc = headerComp?.competitors?.find(c => c.homeAway === "home");
  const ac = headerComp?.competitors?.find(c => c.homeAway === "away");
  const home = dos.home || lv.home || hc?.team?.displayName || "Casa";
  const away = dos.away || lv.away || ac?.team?.displayName || "Ospite";
  const league = dos.league || lv.league || summary?.header?.league?.name || "";
  const kickoff = dos.kickoff || lv.kickoff || headerComp?.date || "";
  const st = headerComp?.status?.type || {};
  const isIn = (lv.state || st.state) === "in";
  const isPost = (lv.state || st.state) === "post";
  const hScore = lv.h ?? (hc?.score !== undefined && hc.score !== "" ? hc.score : null);
  const aScore = lv.a ?? (ac?.score !== undefined && ac.score !== "" ? ac.score : null);
  const minTxt = isIn ? (lv.phase === "ht" ? "Intervallo" : `${String(lv.minute || st.shortDetail || "").replace(/'+$/, "")}'`) : isPost ? (lv.minute || "Finale") : when(kickoff);

  const homeLogo = resolveLogo(dos.home_logo || lv.homeLogo || hc?.team?.logo, eventId, "home", home);
  const awayLogo = resolveLogo(dos.away_logo || lv.awayLogo || ac?.team?.logo, eventId, "away", away);
  const wBadge = weatherPill(dos.weather, true);

  $("mmHead").innerHTML = `
    <div class="mm-meta">${lv.cc ? flagHTML(lv.cc) : ""}<span>${esc(dos.country || lv.country || "")}${league ? " · " + esc(league) : ""}</span>${isIn || isPost ? `<span>· ${esc(when(kickoff))}</span>` : ""}${wBadge}</div>
    <div class="mm-scoreboard">
      <div class="mm-team"><span class="mm-team-in">${teamCrest(homeLogo, "lg", home)}<span>${esc(home)}</span></span></div>
      <div class="mm-mid">
        <div class="big ${isIn ? "in" : ""}">${hScore != null && aScore != null && (isIn || isPost) ? `${esc(hScore)} – ${esc(aScore)}` : "–"}</div>
        <div class="sub ${isIn ? "in" : ""}">${esc(minTxt)}</div>
      </div>
      <div class="mm-team r"><span class="mm-team-in">${teamCrest(awayLogo, "lg", away)}<span>${esc(away)}</span></span></div>
    </div>
    <div class="mm-tabs" id="mmTabs" role="tablist">
      <button type="button" role="tab" data-mt="dossier" aria-selected="${tab === "dossier"}" class="${tab === "dossier" ? "on" : ""}">Analisi</button>
      <button type="button" role="tab" data-mt="live" aria-selected="${tab === "live"}" class="${tab === "live" ? "on" : ""}">${isIn ? '<span class="live-dot"></span>' : ""}Diretta</button>
      <button type="button" role="tab" data-mt="table" aria-selected="${tab === "table"}" class="${tab === "table" ? "on" : ""}">Classifica</button>
    </div>`;
  $("mmTabs").querySelectorAll("button").forEach(b => b.onclick = () => { mmState.tab = b.dataset.mt; document.querySelector(".match-modal").scrollTop = 0; renderMatchModal(); });

  const body = $("mmBody");
  if (tab === "dossier") {
    const hs = dos.home_stats || {}, aws = dos.away_stats || {}, it = dos.intel || {};
    const rh = dos.rank_home || {}, ra = dos.rank_away || {};
    const injH = it.assenze_casa?.length ? it.assenze_casa : (dos.injuries_home || []);
    const injA = it.assenze_ospite?.length ? it.assenze_ospite : (dos.injuries_away || []);
    const bets = dos.bets || liveBetsIndex().get(eventId) || [];
    const mp = dos.model_probs?.["1X2"], mkp = dos.market_1x2;

    const golWord = v => { const n = Number(v); return !isFinite(n) ? "" : n >= 2 ? "tanti" : n >= 1.2 ? "abbastanza" : "pochi"; };
    const sideBox = (title, stObj, rkObj, fEspn, inj, isHome) => `
      <div class="dos-box">
        <h4><span>${esc(title)}</span>${rkObj.rank ? `<span class="rpill">${esc(rkObj.rank)}ª in classifica</span>` : ""}</h4>
        ${(stObj.form5 || fEspn) ? `<div class="kv"><span>Ultime partite</span><b>${formBoxes(stObj.form5 || fEspn)}</b></div>` : ""}
        ${stObj.split_n ? `<div class="kv"><span>${isHome ? "In casa" : "In trasferta"}</span><b>${formBoxes(stObj.split_form5)}</b></div>` : ""}
        ${stObj.n ? `<div class="kv"><span>Gol</span><b>ne segna ${golWord(stObj.gf5)}, ne subisce ${golWord(stObj.ga5)}</b></div>` : ""}
        ${stObj.rest_days != null && stObj.rest_days <= 3 ? `<div class="kv"><span>Stanchezza</span><b>ha giocato ${esc(stObj.rest_days)} giorni fa</b></div>` : ""}
        ${inj.length ? `<div class="kv"><span>Assenti</span><b style="color:var(--lost);text-align:right">${esc(inj.join(", "))}</b></div>` : ""}
      </div>`;

    const dec = dos.decision, d1x2 = dec?.probs?.["1X2"];
    const outcomes = [["1", `Vince ${home}`], ["X", "Pareggio"], ["2", `Vince ${away}`]];
    const davide = d1x2 ? outcomes.reduce((best, o) => ((d1x2[o[0]] || 0) > (d1x2[best[0]] || 0) ? o : best))[1] : "";
    const favCard = (mkp || davide || dos.h2h?.recent?.length) ? `
      <div class="dos-box">
        <h4><span>Chi è favorito</span></h4>
        ${mkp ? `<div class="help" style="margin:0">Secondo i bookmaker, su 10 partite come questa:</div>
          ${outcomes.map(([k, l]) => `<div class="kv"><span>${esc(l)}</span><b>circa ${Math.round((mkp[k] || 0) * 10)} volte</b></div>`).join("")}` : ""}
        ${davide ? `<div class="kv"><span>Davide, che non guarda le quote, dice</span><b>${esc(davide)}</b></div>` : ""}
        ${dos.h2h?.recent?.length ? `<div class="kv"><span>Ultimi scontri diretti</span><b>${esc(dos.h2h.recent.join(" · "))}</b></div>` : ""}
      </div>` : "";

    const nw = matchNews(eventId, null);
    const nl = newsList(nw, home, away, nw.sintesi, false);
    const intelCard = (nw.sintesi || nl.count) ? `
      <div class="dos-box">
        <h4><span>Notizie</span></h4>
        ${nw.sintesi ? `<div style="font-size:14px;color:var(--ink2);line-height:1.5">${esc(nw.sintesi)}</div>` : ""}
        ${nl.rows.length ? `<ul class="rtags">${nl.rows.join("")}</ul>` : ""}
        ${nl.press.length ? `<div class="press-h">Dalla stampa</div><ul class="rtags press">${nl.press.join("")}</ul>` : ""}
      </div>` : "";

    const betsCard = bets.length ? `
      <div class="dos-box">
        <h4><span>Cosa hanno giocato gli agenti</span></h4>
        ${bets.map(b => `<div class="mm-bet">
          ${avatarHTML(b.bot_id, b.bot_name, col(b.bot_id), { tag: "button", cls: "mini", attrs: `type="button" data-mm-bot="${esc(b.bot_id)}" aria-label="Profilo di ${esc(b.bot_name)}"` })}
          <div><button type="button" class="name-link" data-mm-bot="${esc(b.bot_id)}">${esc(b.bot_name)}</button> ha giocato <b>${esc(b.market ? pickText({ ...b, selection: b.selection || b.sel, home, away }) : (b.selection || b.sel))}</b> a quota <b>${odd(b.odds)}</b></div>
        </div>`).join("")}
      </div>` : "";

    const sim = dos.similar_matches;
    const simCard = sim ? `
      <div class="dos-box">
        <h4><span>Partite simili in stagione</span><span class="rpill">${sim.n} gare</span></h4>
        <div class="kv"><span>Esiti storici</span><b>${sim.home_w} casa · ${sim.draws} pari · ${sim.away_w} ospite</b></div>
        <div class="kv"><span>Tendenza gol</span><b>Over 2.5 nel ${sim.over25_pct}% · Entrambe a segno ${sim.btts_pct}%</b></div>
        ${(sim.examples || []).length ? `<div class="help" style="margin:2px 0 0">${sim.examples.map(ex => `${esc(ex.match)} (${esc(ex.score)})`).join(" · ")}</div>` : ""}
      </div>` : "";

    const cns = CONSENSUS[eventId];
    const c1 = cns?.markets?.["1X2"];
    const cTot = c1 ? ((c1["1"] || 0) + (c1["X"] || 0) + (c1["2"] || 0)) : 0;
    const consCard = cTot > 0 ? `
      <div class="dos-box">
        <h4><span>Cosa gioca la Community</span><span class="rpill">${cns.total} giocate</span></h4>
        <div class="kv"><span>1X2 degli utenti</span><b>1: ${Math.round(100 * (c1["1"] || 0) / cTot)}% · X: ${Math.round(100 * (c1["X"] || 0) / cTot)}% · 2: ${Math.round(100 * (c1["2"] || 0) / cTot)}%</b></div>
      </div>` : "";

    const hasAny = hs.n || aws.n || nw.sintesi || nl.count || mkp || bets.length || sim || consCard;
    body.innerHTML = hasAny ? `
      ${intelCard}
      <div class="dos-grid">${sideBox(home, hs, rh, dos.espn_form_home, injH, true)}${sideBox(away, aws, ra, dos.espn_form_away, injA, false)}</div>
      ${favCard}${simCard}${consCard}${betsCard}${followedPlaysBox(eventId, home, away, lv)}
    ` : `${followedPlaysBox(eventId, home, away, lv)}<div class="card empty">Per questa partita non c'è ancora un'analisi: gli agenti seguono i campionati principali. Prova le schede <b>Diretta</b> o <b>Classifica</b>.</div>`;
    wireFollowedPlays(body);
    body.querySelectorAll("[data-mm-bot]").forEach(b => b.onclick = () => { const id = b.dataset.mmBot; if (drawerBot) { closeMatchModal(); openDrawer(id); } else swapOverlay(closeMatchModal, () => openDrawer(id)); });
  } else if (tab === "live") {
    // la Diretta si apre con la cronaca (le giocate di chi segui restano nella scheda Analisi)
    if (!summary) { body.innerHTML = `<div class="card empty">Caricamento dati live da ESPN…</div>`; return; }
    const tlHtml = diretteTimeline(summary, hc, ac);

    const bTeams = summary.boxscore?.teams || [];
    let statsHtml = "";
    if (bTeams.length === 2) {
      const m0 = Object.fromEntries((bTeams[0].statistics || []).map(s => [s.name, s]));
      const m1 = Object.fromEntries((bTeams[1].statistics || []).map(s => [s.name, s]));
      const keys = [["expectedGoals", "Gol attesi (xG)"], ["possessionPct", "Possesso %"], ["totalShots", "Tiri totali"], ["shotsOnTarget", "Tiri in porta"],
                    ["wonCorners", "Calci d'angolo"], ["foulsCommitted", "Falli"], ["offsides", "Fuorigioco"], ["saves", "Parate"]];
      const rows = keys.filter(([k]) => m0[k] && m1[k]).map(([k, lbl]) => {
        const v0 = parseFloat(m0[k].displayValue) || 0, v1 = parseFloat(m1[k].displayValue) || 0, tot = (v0 + v1) || 1;
        return `<div><div style="text-align:center;font-size:11.5px;color:var(--muted);margin-bottom:2px">${lbl}</div>
          <div class="stat-bar-row"><b>${esc(m0[k].displayValue)}</b>
            <div class="stat-bar-track"><div class="stat-bar-h" style="width:${(100 * v0 / tot).toFixed(1)}%"></div><div class="stat-bar-a" style="width:${(100 * v1 / tot).toFixed(1)}%"></div></div>
            <b style="text-align:right">${esc(m1[k].displayValue)}</b></div></div>`;
      }).join("");
      if (rows) statsHtml = `<div class="dos-box"><h4><span>Statistiche della partita</span></h4>${rows}</div>`;
    }
    const rosters = summary.rosters || [];
    const lineupsHtml = rosters.some(r => (r.roster || []).length) ? `<div class="lineup-grid">${rosters.map(r => {
      const xi = (r.roster || []).filter(p => p.starter);
      const sub = (r.roster || []).filter(p => !p.starter);
      return `<div class="dos-box"><h4><span>${esc(r.team?.displayName || "")}</span>${r.formation ? `<span class="rpill">${esc(r.formation)}</span>` : ""}</h4>
        <div style="font-size:12.5px;display:grid;gap:3px">${xi.map(p => `<div><b>${esc(p.jersey || "")}</b> ${esc(p.athlete?.shortName || p.athlete?.displayName || "")} <span style="color:var(--muted)">${esc(p.position?.abbreviation || "")}</span></div>`).join("") || "In attesa formazioni"}</div>
        ${sub.length ? `<div class="help" style="margin:4px 0 0">Panchina: ${esc(sub.slice(0, 9).map(p => p.athlete?.shortName || "").join(", "))}</div>` : ""}
      </div>`;
    }).join("")}</div>` : "";
    body.innerHTML = (tlHtml || statsHtml || lineupsHtml) ? `${tlHtml}${statsHtml}${lineupsHtml}` : `<div class="card empty">Cronaca, statistiche e formazioni saranno disponibili a ridosso del fischio d'inizio.</div>`;
  } else if (tab === "table") {
    const entries = summary?.standings?.groups?.[0]?.standings?.entries || [];
    if (!entries.length) { body.innerHTML = `<div class="card empty">Classifica non disponibile per questa competizione.</div>`; return; }
    const rows = entries.map(ent => {
      const st = Object.fromEntries((ent.stats || []).map(s => [s.name, s.displayValue]));
      const tname = String(ent.team || "");
      const hl = tname.toLowerCase() === home.toLowerCase() || tname.toLowerCase() === away.toLowerCase();
      return `<tr class="${hl ? "tr-hl" : ""}"><td>${esc(st.rank || "")}</td><td>${esc(tname)}</td>
        <td class="r">${esc(st.gamesPlayed || "")}</td><td class="r">${esc(st.wins || "")}</td>
        <td class="r">${esc(st.ties || "")}</td><td class="r">${esc(st.losses || "")}</td>
        <td class="r">${esc(st.pointDifferential || "")}</td><td class="r"><b>${esc(st.points || "")}</b></td></tr>`;
    }).join("");
    body.innerHTML = `<div class="card mm-table"><table class="tbl">
      <tr><th>#</th><th>Squadra</th><th class="r">G</th><th class="r">V</th><th class="r">N</th><th class="r">P</th><th class="r">DR</th><th class="r">Pt</th></tr>
      ${rows}</table></div>`;
  }
}

/* ---------- palinsesto e schedina utente ---------- */
function localDayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function dayOffset(k) {
  const t = parseTS(k);
  if (isNaN(t)) return 99;
  const now = new Date(), d = new Date(t);
  return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
}
function dayTitle(k) {
  const off = dayOffset(k), d = new Date(parseTS(k));
  const full = d.toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });
  return off === 0 ? `Oggi · ${full}` : off === 1 ? `Domani · ${full}` : full;
}
function saveCart() { try { sessionStorage.setItem("schedine_cart", JSON.stringify(CART)); } catch (e) {} }
function togglePick(ev, market, sel, pick) {
  slipMsg = null;
  const idx = CART.findIndex(x => x.event_id === ev.id);
  if (idx >= 0 && CART[idx].market === market && CART[idx].selection === sel) {
    CART.splice(idx, 1);
  } else {
    if (idx < 0 && CART.length >= 12) { slipMsg = { err: true, text: "Massimo 12 partite in una schedina." }; renderSlipBox(); return; }
    const item = {
      event_id: ev.id, home: ev.home, away: ev.away, league: ev.league, country: ev.country, kickoff: ev.kickoff,
      market, market_label: (CATALOG.labels || {})[market] || market, selection: sel,
      odds: pick.o, bookmaker: pick.b, estimated: !!pick.e,
    };
    if (idx >= 0) CART[idx] = item; else CART.push(item);
  }
  saveCart(); renderEvents(); renderSlipBox();
}
function renderEvents() {
  const all = (CATALOG?.events || []).filter(ev => Date.parse(ev.kickoff) > Date.now() + 60_000);
  const lMap = new Map(), dCounts = { "": all.length, "0": 0, "1": 0, "2": 0, "3+": 0 };
  for (const ev of all) {
    const lk = ev.league_key || ev.league;
    const cur = lMap.get(lk) || { key: lk, name: ev.league, country: ev.country, n: 0, top: TOP_SET.has(ev.league_key) };
    cur.n += 1; lMap.set(lk, cur);
    const off = dayOffset(ev.kickoff);
    if (off === 0) dCounts["0"] += 1; else if (off === 1) dCounts["1"] += 1; else if (off === 2) dCounts["2"] += 1; else if (off >= 3) dCounts["3+"] += 1;
  }
  $("eventsSub").textContent = all.length ? `${all.length} partite in ${lMap.size} competizioni (prossimi 7 giorni)` : "palinsesto in aggiornamento";
  $("evDays").innerHTML = [["", "Tutti (7 gg)"], ["0", "Oggi"], ["1", "Domani"], ["2", "Dopodomani"], ["3+", "+3–7 giorni"]]
    .map(([v, l]) => `<button class="seg ${evDay === v ? "on" : ""}" data-d="${v}">${l} (${dCounts[v] || 0})</button>`).join("");
  $("evDays").querySelectorAll(".seg").forEach(b => b.onclick = () => { evDay = b.dataset.d; evLimit = 25; renderEvents(); });

  const sortedLeagues = Array.from(lMap.values()).sort((a, b) => (b.top - a.top) || (b.n - a.n) || a.name.localeCompare(b.name));
  const selEl = $("evLeagueSelect");
  selEl.innerHTML = `<option value="">Tutte le competizioni (${all.length})</option>` +
    sortedLeagues.map(l => `<option value="${esc(l.key)}">${esc(l.country ? `${l.country} · ${l.name}` : l.name)} (${l.n})</option>`).join("");
  selEl.value = lMap.has(evLeague) ? evLeague : "";
  selEl.onchange = e => { evLeague = e.target.value; evLimit = 25; renderEvents(); };

  $("evLeagues").innerHTML = PLAY_LEAGUES.map(([v, l]) => `<button class="seg ${evLeague === v ? "on" : ""}" data-l="${v}">${l}</button>`).join("");
  $("evLeagues").querySelectorAll(".seg").forEach(b => b.onclick = () => { evLeague = b.dataset.l; evLimit = 25; renderEvents(); });

  const q = evSearch.trim().toLowerCase();
  const filtered = all.filter(ev => {
    const off = dayOffset(ev.kickoff);
    if (evDay === "0" && off !== 0) return false;
    if (evDay === "1" && off !== 1) return false;
    if (evDay === "2" && off !== 2) return false;
    if (evDay === "3+" && off < 3) return false;
    if (evLeague && (ev.league_key || ev.league) !== evLeague) return false;
    if (q && !(`${ev.home} ${ev.away} ${ev.league} ${ev.country}`).toLowerCase().includes(q)) return false;
    return true;
  });
  const list = filtered.slice(0, evLimit);
  const picked = new Map(CART.map(x => [x.event_id, x]));
  if (!list.length) { $("eventsList").innerHTML = `<div class="card empty">Nessuna partita trovata con questi filtri.</div>`; return; }
  const labels = CATALOG.labels || {};
  let lastDay = null, html = "";
  for (const ev of list) {
    const dk = localDayKey(parseTS(ev.kickoff));
    if (dk !== lastDay) { lastDay = dk; html += `<div class="day-sep">${esc(dayTitle(ev.kickoff))}</div>`; }
    const p = picked.get(ev.id), open = expandedEvents.has(ev.id);
    const qbtn = (mkt, sel, lbl) => {
      const pk = ev.odds?.[mkt]?.[sel];
      if (!pk) return `<div class="qbtn" style="opacity:.4;cursor:default"><span>${lbl}</span><b>—</b></div>`;
      const on = p && p.market === mkt && p.selection === sel;
      return `<button type="button" class="qbtn ${on ? "on" : ""}" data-ev="${esc(ev.id)}" data-m="${esc(mkt)}" data-s="${esc(sel)}">
        <span>${esc(lbl)}${pk.e ? " · stima" : ""}</span><b>${odd(pk.o)}</b></button>`;
    };
    const extraMkts = open ? Object.entries(ev.odds).filter(([m]) => m !== "1X2").map(([mkt, sels]) =>
      `<div class="mkt-grp"><div class="mkt-lbl">${esc(labels[mkt] || mkt)}</div><div class="mkt-pills">${Object.entries(sels).map(([sel, pk]) => {
        const on = p && p.market === mkt && p.selection === sel;
        return `<button type="button" class="qbtn ${on ? "on" : ""}" data-ev="${esc(ev.id)}" data-m="${esc(mkt)}" data-s="${esc(sel)}">
          <span>${esc(sel)}${pk.e ? " · stima" : ""}</span><b>${odd(pk.o)}</b></button>`;
      }).join("")}</div></div>`
    ).join("") : "";
    const wBadge = weatherPill(ev.weather);
    const cns = CONSENSUS[ev.id];
    const cnsPill = cns && cns.total ? `<span class="mc-tag" title="Scelte degli utenti">👥 ${cns.total}</span>` : "";
    const nMore = Object.entries(ev.odds || {}).filter(([m]) => m !== "1X2").reduce((n, [, sels]) => n + Object.keys(sels || {}).length, 0);
    const teamRow = side => `<div class="mc-team">${legCrest(ev, side)}<span class="mc-name">${esc(ev[side])}</span>
        ${ev[side + "_rank"] ? `<span class="mc-rk">${esc(ev[side + "_rank"])}°</span>` : ""}
        ${ev[side + "_form"] ? `<span class="mc-form">${formBoxes(ev[side + "_form"])}</span>` : ""}</div>`;
    const hasDos = ev.has_dossier || ev.has_intel;
    html += `<article class="match-card${p ? " picked" : ""}">
      <div class="mc-hd">
        <span class="mc-time">${esc(hm(ev.kickoff))}</span>
        <span class="mc-lg">${esc(ev.league)}${ev.country ? ` <span class="mc-cty">· ${esc(ev.country)}</span>` : ""}</span>
        ${wBadge}${cnsPill}
      </div>
      <div class="mc-body">
        <div class="mc-teams">${teamRow("home")}${teamRow("away")}</div>
        ${hasDos ? `<button type="button" class="mc-dos" data-dos="${esc(ev.id)}" data-espn="${esc(ev.espn_id || "")}" title="Notizie e analisi della partita">${IC_DOC}<span>Notizie</span></button>` : ""}
      </div>
      <div class="qrow">
        ${qbtn("1X2", "1", "1")}${qbtn("1X2", "X", "X")}${qbtn("1X2", "2", "2")}
        <button type="button" class="more-btn ${open ? "on" : ""}" data-more="${esc(ev.id)}" aria-expanded="${open}" title="${open ? "Chiudi gli altri mercati" : "Altri mercati"}">${open ? "Chiudi" : nMore ? `+${nMore}` : "+"}</button>
      </div>
      ${open ? `<div class="more-mkts">${extraMkts || `<div class="help">Solo 1X2 disponibile.</div>`}</div>` : ""}
    </article>`;
  }
  if (filtered.length > evLimit) html += `<button class="btn" id="evMoreBtn" style="width:100%;margin-top:4px">Mostra altre (${filtered.length - evLimit} rimaste)</button>`;
  $("eventsList").innerHTML = html;
  const byId = new Map(list.map(e => [e.id, e]));
  $("eventsList").querySelectorAll(".qbtn[data-ev]").forEach(b => b.onclick = () => {
    const ev = byId.get(b.dataset.ev), pk = ev?.odds?.[b.dataset.m]?.[b.dataset.s];
    if (ev && pk) togglePick(ev, b.dataset.m, b.dataset.s, pk);
  });
  $("eventsList").querySelectorAll("[data-more]").forEach(b => b.onclick = () => {
    const id = b.dataset.more; expandedEvents.has(id) ? expandedEvents.delete(id) : expandedEvents.add(id); renderEvents();
  });
  $("eventsList").querySelectorAll("[data-dos]").forEach(b => b.onclick = () => openMatchModal(b.dataset.dos, b.dataset.espn, byId.get(b.dataset.dos)));
  if ($("evMoreBtn")) $("evMoreBtn").onclick = () => { evLimit += 25; renderEvents(); };
}
const SYS_PRESETS = {
  "2/3": { ks: [2], label: "Sistema 2/3 (1 errore)" },
  "trixie": { ks: [2, 3], label: "Trixie (3 doppie + 1 tripla)" },
  "3/4": { ks: [3], label: "Sistema 3/4 (1 errore)" },
  "2/4": { ks: [2], label: "Sistema 2/4 (2 errori)" },
  "yankee": { ks: [2, 3, 4], label: "Yankee (11 colonne)" },
  "4/5": { ks: [4], label: "Sistema 4/5 (1 errore)" },
  "3/5": { ks: [3], label: "Sistema 3/5 (2 errori)" },
  "5/6": { ks: [5], label: "Sistema 5/6 (1 errore)" },
  "4/6": { ks: [4], label: "Sistema 4/6 (2 errori)" },
};
function validSystemsFor(n) {
  if (n < 3) return [];
  return Object.entries(SYS_PRESETS).filter(([, p]) => p.ks.every(k => k <= n) && p.ks.some(k => k < n)).map(([code, p]) => [code, p.label]);
}
function calcSystemPreview(code, legs, stake) {
  const preset = SYS_PRESETS[code];
  if (!preset || legs.length < 3) return null;
  const n = legs.length, cols = [];
  const comb = (k, start = 0, cur = []) => {
    if (cur.length === k) { cols.push([...cur]); return; }
    for (let i = start; i <= n - (k - cur.length); i++) { cur.push(i); comb(k, i + 1, cur); cur.pop(); }
  };
  for (const k of preset.ks) if (k <= n) comb(k);
  if (!cols.length || cols.length > 60) return null;
  const unit = stake / cols.length;
  let sumMult = 0;
  for (const c of cols) sumMult += c.reduce((p, idx) => p * Number(legs[idx].odds || 1), 1);
  return { code, label: preset.label, columns: cols.length, unitStake: unit, effectiveOdds: sumMult / cols.length, maxPayout: unit * sumMult };
}
function analyzeCartAI() {
  if (!CART.length) return null;
  const warns = [];
  let probProd = 1, riskPts = 0;
  for (const x of CART) {
    const dos = DOSSIERS[x.event_id] || {};
    const it = dos.intel || INTEL.find(r => r.event_id === x.event_id) || {};
    const dec = dos.decision;
    const pEst = 1 / Math.max(1.01, Number(x.odds || 2));
    probProd *= pEst;
    if (dec?.checks?.trap_prob >= 0.58) {
      warns.push(`${x.home}–${x.away}: Davide segnala alta incertezza ("partita trappola")`);
      riskPts += 2;
    }
    const inj = (it.assenze_casa?.length || 0) + (it.assenze_ospite?.length || 0);
    if (inj >= 2) {
      warns.push(`${x.home}–${x.away}: ${inj} assenze segnalate`);
      riskPts += 1;
    }
    const avoid = (it.sconsigliato_su || []).map(s => String(s).toLowerCase());
    if (avoid.includes(String(x.selection).toLowerCase())) {
      warns.push(`${x.home}–${x.away}: esito ${x.selection} sconsigliato dalle notizie`);
      riskPts += 3;
    }
    if (dos.weather?.adverse) {
      warns.push(`${x.home}–${x.away}: ${dos.weather.icon} ${dos.weather.label} allo stadio`);
      riskPts += 1;
    }
    const fl = dos.flags || [];
    if ((x.selection === "1" || x.selection === "1X") && fl.includes("home_crisis")) {
      warns.push(`${x.home}: striscia negativa recente`);
      riskPts += 2;
    }
    if ((x.selection === "2" || x.selection === "X2") && fl.includes("away_crisis")) {
      warns.push(`${x.away}: striscia negativa recente`);
      riskPts += 2;
    }
  }
  const totOdds = CART.reduce((a, x) => a * x.odds, 1);
  if (totOdds >= 12) riskPts += 2;
  let badge = "Solida", cls = "won";
  if (riskPts >= 5 || totOdds >= 20) { badge = "Alto rischio"; cls = "lost"; }
  else if (riskPts >= 2 || totOdds >= 6) { badge = "Equilibrata"; cls = "pending"; }
  return { badge, cls, probPct: Math.max(1, Math.round(probProd * 100)), warns: warns.slice(0, 4) };
}
function renderSlipBox() {
  const totOdds = CART.reduce((a, x) => a * x.odds, 1);
  const stake = Math.max(0, Number(String(stakeVal).replace(",", ".")) || 0);
  const sysOpts = validSystemsFor(CART.length);
  if (sysCode && !sysOpts.some(([c]) => c === sysCode)) sysCode = "";
  const sysPrev = sysCode ? calcSystemPreview(sysCode, CART, stake) : null;
  const pot = sysPrev ? sysPrev.maxPayout : stake * (CART.length ? totOdds : 0);
  const dispOdds = sysPrev ? sysPrev.effectiveOdds : totOdds;
  const kind = CART.length === 0 ? "Nessuna selezione" : sysPrev ? sysPrev.label : CART.length === 1 ? "Singola" : `Multipla · ${CART.length}`;
  const aiCheck = analyzeCartAI();
  $("betslip").innerHTML = `
    <div class="slip-hd">
      <div class="hd-info"><div class="who">La tua schedina <span class="kind">${esc(kind)}</span></div>
        <div class="meta">${ME ? `Saldo disponibile: ${eur(ME.bankroll)}` : "Accedi o registrati gratis con 1.000 €"}</div></div>
      ${CART.length ? `<button class="seg" id="bsClear" style="margin-left:auto">Svuota</button>` : ""}
    </div>
    ${CART.length ? `<div class="bs-legs">${CART.map((x, i) => `<div class="bs-leg">
      <div style="min-width:0"><div class="leg-meta">${esc(x.league)}</div>
        <div style="font-weight:700;font-size:13.5px">${legCrest(x, "home", "xs")}${esc(x.home)} – ${legCrest(x, "away", "xs")}${esc(x.away)}</div>
        <div class="leg-pick" style="margin-top:2px"><span>${esc(x.market_label)}</span><span class="pick">${esc(pickText(x))}</span></div></div>
      <div class="leg-odd" style="min-width:60px;padding:5px 8px"><span class="olbl">Quota</span><span class="oval" style="font-size:15px">${odd(x.odds)}</span></div>
      <button type="button" class="bs-del" data-del="${i}" aria-label="Rimuovi ${esc(x.home)} – ${esc(x.away)}">${IC_X}</button>
    </div>`).join("")}</div>` : `<div class="empty" style="padding:26px 16px">Clicca una quota dal palinsesto per costruire la tua schedina.</div>`}
    <div class="slip-cut"></div>
    <div class="bs-body">
      ${sysOpts.length ? `<div class="sys-box">
        <label for="bsSys" style="font-weight:700;color:var(--muted)">Modalità di gioco</label>
        <select id="bsSys">
          <option value="">Multipla classica (${CART.length} partite)</option>
          ${sysOpts.map(([c, l]) => `<option value="${c}" ${sysCode === c ? "selected" : ""}>${esc(l)}</option>`).join("")}
        </select>
        ${sysPrev ? `<div class="help" id="bsSysHelp" style="margin:0">${sysPrev.columns} colonne da ${eur(sysPrev.unitStake)} ciascuna</div>` : ""}
      </div>` : ""}
      ${aiCheck ? `<div class="ai-check-box">
        <div class="ai-check-hd"><span>🚦 Check IA</span><span class="st ${aiCheck.cls}">${esc(aiCheck.badge)} · ~${aiCheck.probPct}%</span></div>
        ${aiCheck.warns.length ? `<ul class="ai-check-list">${aiCheck.warns.map(w => `<li>${esc(w)}</li>`).join("")}</ul>`
          : `<div class="help" style="margin:0">Nessun segnale critico rilevato dai dossier su queste partite.</div>`}
      </div>` : ""}
      <div class="stake-row">
        <div class="field"><label for="bsStake">Importo (€)</label><input class="inp" id="bsStake" type="text" inputmode="decimal" autocomplete="off" value="${esc(stakeVal)}"></div>
        <div class="quick-stakes">${[5, 10, 25, 50].map(v => `<button type="button" class="seg ${String(stakeVal) === String(v) ? "on" : ""}" data-qs="${v}">${v} €</button>`).join("")}</div>
      </div>
      <input class="inp" id="bsNote" maxlength="200" placeholder="Motivazione (facoltativa)" value="${esc(noteVal)}">
      <div class="slip-ft" style="padding:8px 0 4px;background:transparent">
        <div class="fcol"><div class="fk">Importo</div><div class="fv" id="bsFvStake">${eur(stake)}</div></div>
        <div class="fcol c"><div class="fk">${sysPrev ? "Quota media" : "Quota totale"}</div><div class="fv">${CART.length ? odd(dispOdds) : "—"}</div></div>
        <div class="fcol r"><div class="fk">${sysPrev ? "Vincita max" : "Vincita pot."}</div><div class="fv pot" id="bsFvPot">${eur(pot)}</div></div>
      </div>
      ${slipMsg ? `<div class="msg ${slipMsg.err ? "err" : "ok"}">${esc(slipMsg.text)}</div>` : ""}
      <button type="button" class="btn primary" id="bsSubmit" style="padding:11px 16px" ${CART.length ? "" : "disabled"}>
        ${ME ? "Gioca schedina" : "Accedi per giocare"}
      </button>
      ${CART.length ? `<div style="display:grid;grid-template-columns:1fr auto;gap:8px">
        <button type="button" class="wa-btn wa-full" id="bsWhatsapp">${WA_SVG}<span>WhatsApp</span></button>
        <button type="button" class="btn" id="bsCardImg" title="Scarica o condividi immagine PNG">📸 Card</button>
      </div>` : ""}
    </div>`;
  if ($("bsClear")) $("bsClear").onclick = () => { CART = []; sysCode = ""; saveCart(); renderEvents(); renderSlipBox(); };
  if ($("bsSys")) $("bsSys").onchange = e => { sysCode = e.target.value; renderSlipBox(); };
  $("betslip").querySelectorAll("[data-del]").forEach(b => b.onclick = () => { CART.splice(+b.dataset.del, 1); saveCart(); renderEvents(); renderSlipBox(); });
  $("betslip").querySelectorAll("[data-qs]").forEach(b => b.onclick = () => { stakeVal = b.dataset.qs; renderSlipBox(); });
  // Aggiorna solo i totali: ridisegnare tutta la schedina a ogni tasto spostava il cursore e invertiva le cifre.
  $("bsStake").oninput = e => {
    const clean = e.target.value.replace(/[^\d.,]/g, "");
    if (clean !== e.target.value) e.target.value = clean;
    stakeVal = clean;
    const st = Math.max(0, Number(clean.replace(",", ".")) || 0);
    const sp = sysCode ? calcSystemPreview(sysCode, CART, st) : null;
    const tot = CART.reduce((a, x) => a * x.odds, 1);
    $("bsFvStake").textContent = eur(st);
    $("bsFvPot").textContent = eur(sp ? sp.maxPayout : st * (CART.length ? tot : 0));
    if (sp && $("bsSysHelp")) $("bsSysHelp").textContent = `${sp.columns} colonne da ${eur(sp.unitStake)} ciascuna`;
    $("betslip").querySelectorAll("[data-qs]").forEach(b => b.classList.toggle("on", b.dataset.qs === clean));
    renderCartBar();
  };
  $("bsNote").oninput = e => { noteVal = e.target.value; };
  $("bsSubmit").onclick = submitUserSlip;
  if ($("bsWhatsapp")) $("bsWhatsapp").onclick = () => openWhatsApp(formatCartWhatsApp());
  if ($("bsCardImg")) $("bsCardImg").onclick = () => shareSlipImage({
    id: 0, bot_id: ME?.id || "bozza", bot_name: ME?.username || "La mia schedina",
    created_at: new Date().toISOString(), stake: Math.max(0, Number(String(stakeVal).replace(",", ".")) || 0), total_odds: dispOdds, status: "pending", payout: 0,
    note: noteVal.trim(), legs: CART.map(x => ({ ...x, status: "pending" })),
  });
  renderCartBar();
}
async function submitUserSlip() {
  if (!CART.length) return;
  if (!ME || !AUTH) { openAuthModal("login"); return; }
  const token = await ensureSession();
  if (!token) { openAuthModal("login"); return; }
  if (prefOn("combibet_confirm_play", false)) {
    const st = Number(String(stakeVal).replace(",", "."));
    if (!confirm(`Giochi questa schedina con ${eur(st)}? I soldi vengono scalati subito dal saldo.`)) return;
  }
  const btn = $("bsSubmit");
  btn.disabled = true; btn.textContent = "Invio…"; slipMsg = null;
  try {
    const r = await fetch(`${SB_URL}/functions/v1/place-slip`, {
      method: "POST",
      headers: { ...sbHeaders(token), "Content-Type": "application/json" },
      body: JSON.stringify({
        stake: Number(String(stakeVal).replace(",", ".")),
        note: noteVal.trim() || null,
        system_code: sysCode || undefined,
        legs: CART.map(x => ({ event_id: x.event_id, market: x.market, selection: x.selection })),
      }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "Errore nel salvataggio schedina");
    CART = []; noteVal = ""; sysCode = ""; saveCart();
    // i soldi si scalano subito anche a schermo, senza aspettare il ricaricamento dei dati
    if (ME && Number.isFinite(Number(d.bankroll))) { ME.bankroll = Number(d.bankroll); renderAuthBar(); }
    slipMsg = { err: false, text: `Schedina #${String(d.slip_id).padStart(4, "0")} giocata! Saldo: ${eur(d.bankroll)}.` };
    await Promise.all([loadMe(), loadLeaderboard(), loadConsensus()]);
    renderEvents(); renderSlipBox();
    if (drawerBot === ME.id) openUserDrawer(ME.id);
  } catch (err) {
    slipMsg = { err: true, text: err.message || "Impossibile giocare la schedina" };
    renderSlipBox();
  }
}
$("evSearch").oninput = e => { evSearch = e.target.value; evLimit = 25; renderEvents(); };

function openWhatsApp(text) {
  const url = "https://wa.me/?text=" + encodeURIComponent(text);
  if (IS_NATIVE_APP) {
    window.location.href = url;
    return;
  }
  const w = window.open(url, "_blank", "noopener,noreferrer");
  if (!w) window.location.href = url;
}

function formatSlipWhatsApp(s) {
  const isBot = Boolean(S?.bots?.some(b => b.id === s.bot_id));
  const stKey = safeStatus(s.status);
  const whoLabel = isBot ? `${s.bot_name} (Agente IA)` : `${s.bot_name || "Giocatore"}`;
  const kind = s.legs.length === 1 ? "Singola" : `Multipla x${s.legs.length}`;
  const lines = [
    `⚽ *CombiBet* · Schedina ${ticketNo(s.id)}`,
    `👤 *${whoLabel}* · ${kind} · ${ST_EMOJI[stKey] || ""} ${ST[stKey]}`,
    "",
  ];
  for (const l of s.legs || []) {
    const lv = LIVE_BY_ID[l.event_id];
    const sc = l.score
      ? ` [${l.score.h}-${l.score.a}]`
      : (lv && (lv.state === "in" || lv.state === "post") && lv.h != null ? ` [${lv.h}-${lv.a}]` : "");
    lines.push(`• *${l.home} - ${l.away}*${sc}`);
    lines.push(`  ${pickText(l)} · quota *${odd(l.odds)}*${l.kickoff ? " · " + hm(l.kickoff) : ""}`);
  }
  lines.push("");
  if (s.status === "won") lines.push(`💶 Importo: ${eur(s.stake)} · Quota tot: *${odd(s.total_odds)}* · ✅ Vinta: *${eur(s.payout)}*`);
  else if (s.status === "lost") lines.push(`💶 Importo: ${eur(s.stake)} · Quota tot: *${odd(s.total_odds)}* · ❌ Persa`);
  else if (s.status === "void") lines.push(`💶 Importo: ${eur(s.stake)} · Quota tot: *${odd(s.total_odds)}* · ↩️ Rimborsata: ${eur(s.payout)}`);
  else lines.push(`💶 Importo: ${eur(s.stake)} · Quota tot: *${odd(s.total_odds)}* · Vincita pot: *${eur(s.stake * s.total_odds)}*`);
  const story = slipStory(s, isBot);
  if (story) lines.push(`💬 ${story.slice(0, 200)}`);
  lines.push("");
  lines.push(`🔗 ${PUBLIC_URL}?${isBot ? "bot" : "user"}=${encodeURIComponent(s.bot_id)}`);
  return lines.join("\n");
}

function formatPlayerSlipsWhatsApp(d, rows) {
  const b = d.bot;
  const isBot = Boolean(S?.bots?.some(x => x.id === b.id));
  const role = isBot ? (b.nick || "Agente IA") : "Giocatore";
  const fltLabel = { "": "Tutte", pending: "In corso", won: "Vinte", lost: "Perse", void: "Rimborsate" }[drawerFilter] || "Tutte";
  const ordered = drawerFilter
    ? [...rows]
    : [...rows].sort((a, x) => ((x.status === "pending") - (a.status === "pending")) || (x.id - a.id));
  const header = [
    `⚽ *CombiBet* · Schedine di *${b.name}* (${role})`,
    `💰 Saldo: ${eur(b.bankroll ?? b.equity)}${b.at_risk > 0 ? ` (+${eur(b.at_risk)} in gioco)` : ""} · Guadagno: ${eur(b.profit)}`,
    `📋 Filtro: ${fltLabel} (${ordered.length} schedine)`,
    "",
  ];
  const footer = [
    "",
    `🔗 Apri profilo e schedine: ${PUBLIC_URL}?${isBot ? "bot" : "user"}=${encodeURIComponent(b.id)}`,
  ];
  const body = [];
  let shown = 0;
  for (const s of ordered.slice(0, 5)) {
    const stKey = safeStatus(s.status);
    const legsTxt = (s.legs || []).map(l => `${l.home}-${l.away}: ${pickText(l)}`).join(" + ");
    const outTxt = s.status === "won" ? `Vinta ${eur(s.payout)}` : s.status === "lost" ? "Persa" : s.status === "void" ? "Rimborsata" : `Pot. ${eur(s.stake * s.total_odds)}`;
    const entry = `${ST_EMOJI[stKey] || ""} *${ticketNo(s.id)}* · ${eur(s.stake)} @ ${odd(s.total_odds)} → ${outTxt}\n  ${legsTxt}`;
    const testLen = [...header, ...body, entry, ...footer].join("\n").length;
    if (testLen > 2050 && shown > 0) break;
    body.push(entry);
    shown += 1;
  }
  if (!shown) body.push("Nessuna schedina presente con questo filtro.");
  else if (ordered.length > shown) body.push(`\n…e altre ${ordered.length - shown} schedine su CombiBet.`);
  return [...header, ...body, ...footer].join("\n");
}

function formatCartWhatsApp() {
  const totOdds = CART.reduce((a, x) => a * x.odds, 1);
  const stake = Math.max(0, Number(String(stakeVal).replace(",", ".")) || 0);
  const kind = CART.length === 1 ? "Singola" : `Multipla x${CART.length}`;
  const author = ME ? ME.username : "La mia bozza";
  const lines = [
    `⚽ *CombiBet* · Schedina di *${author}* (${kind})`,
    "",
  ];
  for (const x of CART) {
    lines.push(`• *${x.home} - ${x.away}* (${x.league})`);
    lines.push(`  *${pickText(x)}* @ ${odd(x.odds)}`);
  }
  lines.push("");
  lines.push(`💶 Importo: ${eur(stake)} · Quota tot: *${odd(totOdds)}* · Vincita pot: *${eur(stake * totOdds)}*`);
  if (noteVal.trim()) lines.push(`💬 ${noteVal.trim().slice(0, 160)}`);
  lines.push("");
  lines.push(`🔗 Gioca su CombiBet: ${PUBLIC_URL}`);
  return lines.join("\n");
}

function playableEvents() {
  const lim = Date.now() + 60_000;
  return new Map((CATALOG?.events || []).filter(ev => Date.parse(ev.kickoff) > lim).map(ev => [ev.id, ev]));
}
function copyableLegs(s, evMap = playableEvents()) {
  if (safeStatus(s.status) !== "pending") return [];
  return (s.legs || []).filter(l => l.status === "pending" && evMap.get(l.event_id)?.odds?.[l.market]?.[l.selection]);
}
function slipHTML(s, compact, evMap) {
  const noteTxt = s.note || "";
  const isBot = Boolean(S?.bots?.some(b => b.id === s.bot_id));
  const story = slipStory(s, isBot);
  let anyLive = false;
  const legs = s.legs.map(l => {
    const lv = LIVE_BY_ID[l.event_id];
    const hasLive = !l.score && lv && (lv.state === "in" || lv.state === "post") && lv.h != null;
    if (hasLive && lv.state === "in") anyLive = true;
    const sc = l.score
      ? `<span class="score-badge">${esc(l.score.h)}–${esc(l.score.a)}${l.score.hth != null ? ` <small>(pt ${esc(l.score.hth)}–${esc(l.score.hta)})</small>` : ""}</span>`
      : hasLive
        ? `<span class="score-badge ${lv.state === "in" ? "live" : ""}">${esc(lv.h)}–${esc(lv.a)} <small>${esc(lv.minute)}</small></span>`
        : "";
    let dotCls = safeStatus(l.status);
    if (l.status === "pending" && hasLive) {
      const evR = evalLiveLeg(l.market, l.selection, lv.h, lv.a);
      if (evR === true) dotCls = "won";
      else if (evR === false) dotCls = "lost";
    }
    const est = l.estimated ? `<span class="est" title="Nessun bookmaker la offre: quota calcolata dal modello">quota stimata</span>` : "";
    const injN = (l.assenze_casa?.length || 0) + (l.assenze_ospite?.length || 0);
    const injBadge = injN ? `<span class="phase soon">${injN} assenze</span>` : "";
    const dosBtn = (l.has_dossier || l.espn_id || String(l.event_id || "").startsWith("espn-"))
      ? `<button type="button" class="icon-btn" data-open-match="${esc(l.event_id)}" data-espn="${esc(l.espn_id || "")}" title="Notizie e analisi della partita" aria-label="Notizie su ${esc(l.home)} – ${esc(l.away)}">${IC_DOC}</button>`
      : `<span></span>`;
    const news = plainText(l.news);
    const showNews = news.length > 25 && !story.includes(news.slice(0, 40));
    const nl = newsList(matchNews(l.event_id, l), l.home, l.away, showNews ? news : "");
    const nCount = nl.count + (showNews ? 1 : 0);
    const more = nCount ? `<details class="more-news"><summary>Notizie sulla partita (${nCount})</summary>
        ${showNews ? `<p class="news-sint">${esc(news)}</p>` : ""}
        ${nl.rows.length ? `<ul>${nl.rows.join("")}</ul>` : ""}
        ${nl.press.length ? `<div class="press-h">Dalla stampa</div><ul class="press">${nl.press.join("")}</ul>` : ""}</details>` : "";
    return `<div class="pleg">
      <span class="dot ${dotCls}" title="${esc(ST[dotCls] || "")}"></span>
      <div class="pleg-info">
        <div class="pleg-match">${legCrest(l, "home")} ${esc(l.home)} – ${legCrest(l, "away")} ${esc(l.away)} ${sc}</div>
        <div class="pleg-meta">${esc(l.league)} · ${esc(when(l.kickoff))}${phaseBadge(l.kickoff, l.status, l.event_id)}${est}${injBadge}</div>
      </div>
      <div class="pleg-bet"><b class="pleg-pick" title="${esc(pickLong(l))}">${esc(pickText(l))}</b><span class="pleg-odd">${odd(l.odds)}</span></div>
      ${dosBtn}
      ${more ? `<div class="pleg-news">${more}</div>` : ""}
    </div>`;
  }).join("");
  const kind = s.system?.short ? s.system.short : (s.legs.length === 1 ? "Singola" : `Multipla da ${s.legs.length}`);
  const sure = noteTxt.startsWith("Surebet") ? `<span class="sure">Vincita sicura</span>` : "";
  const c = col(s.bot_id);
  const stKey = safeStatus(s.status);
  const shareKey = `${s.bot_id}:${s.id}`;
  SLIP_SHARE_MAP.set(shareKey, s);
  const live = stKey === "pending" && anyLive;
  const nick = isBot ? (S.bots.find(b => b.id === s.bot_id)?.nick || "") : "Giocatore";
  let sum;
  if (stKey === "won" && s.system?.ks) sum = `<span>Sistema vinto: <b class="pos">${eur(s.payout)}</b></span><span>giocati ${eur(s.stake)}</span>`;
  else if (stKey === "won") sum = `<span>Vinta: <b class="pos">${eur(s.payout)}</b></span><span>giocati ${eur(s.stake)} a quota ${odd(s.total_odds)}</span>`;
  else if (stKey === "lost") sum = `<span>Persa: <b class="neg">${eur(-s.stake)}</b></span><span>quota ${odd(s.total_odds)}</span>`;
  else if (stKey === "void") sum = `<span>Rimborsata: <b>${eur(s.payout)}</b></span><span>quota ${odd(s.total_odds)}</span>`;
  else sum = `<span>Quota <b>${odd(s.total_odds)}</b></span><span>${eur(s.stake)} diventano <b class="pos">${eur(s.stake * s.total_odds)}</b></span>`;
  const nCopy = copyableLegs(s, evMap).length, canCopy = nCopy > 0;
  const copyLbl = nCopy === s.legs.length ? "Copia schedina" : `Copia ${nCopy} di ${s.legs.length}`;
  const vMeta = isBot && stKey === "pending"
    ? (PODCAST?.voices?.[s.bot_id] || (s.bot_id === "ia" && PODCAST?.sofia_slip_id === s.id ? { slip_id: s.id, audio_url: PODCAST.sofia_audio_url } : null))
    : null;
  const botVoice = vMeta && vMeta.slip_id === s.id && vMeta.audio_url
    ? `<button type="button" class="voice-btn" data-voice="${esc(vMeta.audio_url)}" data-voice-label="▶ Vocale di ${esc(s.bot_name)}">▶ Vocale di ${esc(s.bot_name)}</button>`
    : "";
  const reactHtml = reactBarHTML(shareKey);
  // Ovunque (feed, profili, notifiche) la schedina ha la stessa intestazione di un post: foto, nome, quando, tipo
  const who = s.bot_name || authorName(s.bot_id);
  const head = `${avatarHTML(s.bot_id, who, c, { tag: "button", attrs: `type="button" data-open-bot="${esc(s.bot_id)}" data-kind="${isBot ? "bot" : "user"}" aria-label="Profilo di ${esc(who)}"` })}
       <div class="post-who"><div class="post-name"><button type="button" class="name-link" data-open-bot="${esc(s.bot_id)}" data-kind="${isBot ? "bot" : "user"}">${esc(who)}</button> <span class="nick">${esc(nick)}</span></div>
         <div class="post-meta"><span title="${esc(when(s.created_at))}">${esc(ago(s.created_at))}</span><span>·</span><span>${esc(kind)}</span>${compact ? `<span>·</span><span class="tno">${ticketNo(s.id)}</span>` : ""}${sure}</div></div>`;
  return `<article class="post" style="--c:${c}" data-slip-key="${esc(shareKey)}">
    <div class="post-hd">${head}<span class="st ${live ? "live" : stKey}">${live ? "Live" : ST[stKey]}</span></div>
    ${story ? `<p class="post-text">${richText(story)}</p>` : ""}
    ${botVoice}
    ${systemBoxHTML(s)}
    <div class="post-legs">${legs}</div>
    ${isBot && s.reaction && stKey !== "pending" ? `<div class="post-reply">${avatarHTML(s.bot_id, s.bot_name, c, { cls: "xs" })}<div><b>${esc(s.bot_name)}</b> ${richText(s.reaction)}</div></div>` : ""}
    <div class="post-ft">
      <div class="post-sum">${sum}</div>
      ${reactHtml}
      <div class="post-actions">
        <button type="button" class="wa-btn" data-wa-slip="${esc(shareKey)}" title="Invia su WhatsApp" aria-label="Invia su WhatsApp">${WA_SVG}<span>WhatsApp</span></button>
        <button type="button" class="btn sm" data-img-slip="${esc(shareKey)}" title="Scarica o condividi la card della schedina" aria-label="Card della schedina">📸<span class="lbl-m"> Card</span></button>
        ${canCopy ? `<button type="button" class="btn primary" data-copy-slip="${esc(shareKey)}" title="${nCopy === s.legs.length ? "Metti queste selezioni nella tua schedina" : "Le altre selezioni sono già iniziate o non sono nel palinsesto"}">${IC_COPY}${copyLbl}</button>` : ""}
      </div>
    </div>
    ${socialBlock(shareKey)}
  </article>`;
}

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
async function loadSocial() {
  try { const d = await api("api/social"); SOCIAL = Array.isArray(d) ? d : []; } catch (e) { SOCIAL = []; }
  loadFollows().catch(() => {});
  const h = { headers: sbHeaders(), cache: "no-store" };
  const get = u => fetch(`${SB_URL}/rest/v1/${u}`, h).then(r => r.ok ? r.json() : []).catch(() => []);
  const [c, sh, us] = await Promise.all([
    get("social_comments?select=*&order=id.desc&limit=400"),
    get("social_shares?select=*&order=id.desc&limit=200"),
    get("user_slips?select=*,user_legs(*),profiles(username,avatar,color)&order=id.desc&limit=40"),
    get("user_posts?select=*,profiles(username,avatar,color)&order=id.desc&limit=80"),
  ]).then(r => { UPOSTS = (Array.isArray(r[3]) ? r[3] : []).filter(p => p.profiles); return r; });
  for (const p of UPOSTS) rememberUser(p.user_id, p.profiles.color, p.profiles.avatar);
  UCOMMENTS = Array.isArray(c) ? c : [];
  USHARES = Array.isArray(sh) ? sh : [];
  for (const x of [...UCOMMENTS, ...USHARES]) rememberUser(x.user_id, x.color, x.avatar);
  USER_SLIPS = (Array.isArray(us) ? us : []).filter(x => x.profiles).map(x => {
    rememberUser(x.user_id, x.profiles.color, x.profiles.avatar);
    return normUserSlip(x, { id: x.user_id, username: x.profiles.username });
  });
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
  for (const [name, id] of names) out = out.split("@" + name).join(`@[${name}](${id})`);
  return out;
}
document.addEventListener("focusin", e => {
  if (e.target && e.target.matches && e.target.matches(".cmt-form input, #upostText")) attachMentions(e.target);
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
        <textarea class="inp" id="upostText" rows="2" maxlength="900" placeholder="A cosa stai pensando, ${esc(ME.username)}?"></textarea></div>
      <div class="upc-foot" id="upostFoot" hidden>
        <span class="upc-hint">Scrivi <b>@</b> per taggare una persona o un agente IA</span>
        <button type="button" class="btn primary sm" id="upostSend">Pubblica</button>
      </div>
      <div class="cmt-err" id="upostErr" hidden></div>
    </div>`;
  const ta = $("upostText");
  ta.addEventListener("focus", () => { $("upostFoot").hidden = false; ta.rows = 3; });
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
    ta.value = ""; ta.rows = 1; ta._mentions = new Map();
    $("upostFoot").hidden = true;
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
    <p class="post-text upost-text">${richText(p.body)}</p>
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
  for (const it of SOCIAL) {
    if (it.kind === "comment" && it.post_key === key)
      all.push({ ref: "a:" + it.id, parent: it.parent_ref, id: it.bot_id, name: it.bot_name, bot: true, text: it.text, t: it.created_at });
  }
  for (const c of UCOMMENTS) {
    if (c.post_key === key)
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
  for (const it of SOCIAL) if (it.kind === "share" && it.post_key === key) out.push({ id: it.bot_id, name: it.bot_name, bot: true });
  for (const x of USHARES) if (x.post_key === key) out.push({ id: x.user_id, name: x.username || "Giocatore", bot: false });
  return out;
}
function cmtHTML(x, key, isReply) {
  const c = col(x.id), kind = x.bot ? "bot" : "user";
  return `<div class="cmt ${isReply ? "reply" : ""}" style="--c:${c}" data-ref="${esc(x.ref)}">
      ${avatarHTML(x.id, x.name, c, { cls: "xs", tag: "button", attrs: `type="button" data-open-bot="${esc(x.id)}" data-kind="${kind}" aria-label="Profilo di ${esc(x.name)}"` })}
      <div class="cmt-b">
        <div class="cmt-bubble"><button type="button" class="name-link" data-open-bot="${esc(x.id)}" data-kind="${kind}">${esc(x.name)}</button>${x.bot ? `<span class="cmt-ia">IA</span>` : ""}
          <div class="cmt-txt">${isReply && x.toName && x.toName !== x.name && !plainMentions(x.text).toLowerCase().includes("@" + x.toName.toLowerCase()) ? `<span class="cmt-to">@${esc(x.toName)}</span> ` : ""}${richText(x.text)}</div></div>
        <div class="cmt-meta"><span title="${esc(when(x.t))}">${esc(ago(x.t))}</span>
          <button type="button" data-reply="${esc(x.ref)}" data-reply-name="${esc(x.name)}" data-post="${esc(key)}">Rispondi</button>
          ${x.mine ? `<button type="button" data-del-cmt="${esc(x.uid)}" data-post="${esc(key)}">Elimina</button>` : ""}</div>
      </div>
    </div>`;
}
function socialBlock(key) {
  const th = threadFor(key), nC = th.all.length, open = OPEN_THREADS.has(key);
  const shares = sharesFor(key);
  const myShare = Boolean(ME && USHARES.some(x => x.post_key === key && x.user_id === ME.id));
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
  return `<div class="soc" data-soc="${esc(key)}">
      <div class="soc-bar">
        <button type="button" class="soc-btn" data-cmt-open="${esc(key)}" aria-expanded="${open}">💬 <span>Commenta</span>${nC ? ` <b>${nC}</b>` : ""}</button>
        <button type="button" class="soc-btn ${myShare ? "on" : ""}" data-share-post="${esc(key)}">🔁 <span>${myShare ? "Condiviso" : "Condividi"}</span>${shares.length ? ` <b>${shares.length}</b>` : ""}</button>
      </div>
      ${shares.length ? `<div class="soc-shares">🔁 Condiviso da ${shareNames}</div>` : ""}
      ${SHARE_BOX === key ? `<form class="share-box" data-share-form="${esc(key)}">
          <input class="inp" name="body" maxlength="280" autocomplete="off" placeholder="Aggiungi un pensiero (facoltativo)">
          <div class="share-row"><button type="button" class="btn sm ghost" data-share-cancel>Annulla</button><button class="btn primary sm" type="submit">🔁 Condividi sul tuo profilo</button></div>
          <div class="cmt-err" hidden></div></form>` : ""}
      ${nC || open ? `<div class="thread">
        ${!open && nC > shown ? `<button type="button" class="th-more" data-cmt-open="${esc(key)}">Vedi tutti i ${nC} commenti</button>` : ""}
        ${list}${composer}</div>` : ""}
    </div>`;
}
function miniSlipHTML(o, limit = 6) {
  const legs = o.legs || [], show = legs.slice(0, limit);
  return `<div class="mini-legs">${show.map(l => `<div class="mini-leg"><span class="dot ${safeStatus(l.status)}"></span>
      <span class="ml-m">${legCrest(l, "home", "xs")}${esc(l.home)} – ${legCrest(l, "away", "xs")}${esc(l.away)}</span><b class="mini-pick" title="${esc(pickLong(l))}">${esc(pickText(l))}</b><span class="ml-o">${odd(l.odds)}</span></div>`).join("")}
    ${legs.length > show.length ? `<div class="ml-more">+ altre ${legs.length - show.length} partite</div>` : ""}</div>`;
}
function whoHead(id, name, sub, meta) {
  const kind = isBotId(id) ? "bot" : "user", c = col(id);
  return `${avatarHTML(id, name, c, { tag: "button", attrs: `type="button" data-open-bot="${esc(id)}" data-kind="${kind}" aria-label="Profilo di ${esc(name)}"` })}
    <div class="post-who"><div class="post-name"><button type="button" class="name-link" data-open-bot="${esc(id)}" data-kind="${kind}">${esc(name)}</button> <span class="nick">${sub}</span></div>
      <div class="post-meta">${meta}</div></div>`;
}
function audioPlayerHTML(id, audioUrl, label) {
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
  return `<article class="post upd-post ${st}" style="--c:${c}">
    <div class="post-hd">${whoHead(it.bot_id, it.bot_name, esc(b?.nick || ""), `<span title="${esc(when(it.created_at))}">${esc(ago(it.created_at))}</span><span>·</span><span>${r.what === "live" ? "In diretta" : r.what === "leg" ? "Aggiornamento" : "Schedina chiusa"}</span>`)}</div>
    <div class="upd-banner">${banner}</div>
    <p class="post-text">${richText(it.text)}</p>
    ${sl ? `<details class="upd-slip"><summary>Vedi la schedina (quota ${odd(sl.total_odds)})</summary>${miniSlipHTML(sl)}</details>` : ""}
    ${socialBlock(postKey)}
  </article>`;
}
function shareHTML(x) {
  const res = resolvePost(x.key);
  if (!res) return "";
  let sub, card;
  if (res.kind === "audio") {
    const p = res.post, oc = col(p.bot_id), picks = p.picks || [];
    sub = `ha condiviso il post audio di <button type="button" class="name-link" data-open-bot="${esc(p.bot_id)}" data-kind="bot">${esc(res.ownerName)}</button>`;
    card = `<div class="shared-card" style="--c:${oc}">
      <div class="shared-hd">${avatarHTML(p.bot_id, res.ownerName, oc, { cls: "xs" })}<b>${esc(res.ownerName)}</b><span>· 🎙️ Consiglio vocale</span></div>
      ${p.title ? `<div class="ap-title" style="margin:6px 0 4px">${esc(p.title)}</div>` : ""}
      ${audioPlayerHTML(p.id, p.audio_url, res.ownerName)}
      ${p.transcript ? `<details class="more-news ap-tr"><summary>📝 Leggi trascrizione</summary><p>${esc(plainMentions(p.transcript))}</p></details>` : ""}
      ${picks.length ? miniSlipHTML({ legs: picks }) : ""}
    </div>`;
  } else if (res.kind === "upost") {
    const p = res.post, oc = safeColor(p.profiles?.color);
    sub = `ha condiviso il post di <button type="button" class="name-link" data-open-bot="${esc(p.user_id)}" data-kind="user">${esc(res.ownerName)}</button>`;
    card = `<div class="shared-card" style="--c:${oc}">
      <div class="shared-hd">${avatarHTML(p.user_id, res.ownerName, oc, { cls: "xs", av: p.profiles?.avatar })}<b>${esc(res.ownerName)}</b><span>Post</span></div>
      <p class="shared-txt">${richText(p.body)}</p>
    </div>`;
  } else if (res.kind === "status") {
    const it = res.it, oc = col(it.bot_id);
    sub = `ha condiviso il post di <button type="button" class="name-link" data-open-bot="${esc(it.bot_id)}" data-kind="bot">${esc(res.ownerName)}</button>`;
    card = `<div class="shared-card" style="--c:${oc}">
      <div class="shared-hd">${avatarHTML(it.bot_id, res.ownerName, oc, { cls: "xs" })}<b>${esc(res.ownerName)}</b><span>${STATUS_LBL[it.ref?.topic] || STATUS_LBL.umore}</span></div>
      <p class="shared-txt">${richText(it.text)}</p>
    </div>`;
  } else if (res.kind === "update") {
    const it = res.it, r = it.ref || {}, oc = col(it.bot_id), st = r.status === "won" ? "won" : r.status === "lost" ? "lost" : "void";
    const lbl = r.what === "leg" ? `${st === "won" ? "✅ Presa" : "❌ Sbagliata"} ${r.match || ""}` : ST[st];
    sub = `ha condiviso l'aggiornamento di <button type="button" class="name-link" data-open-bot="${esc(it.bot_id)}" data-kind="bot">${esc(res.ownerName)}</button>`;
    card = `<div class="shared-card" style="--c:${oc}">
      <div class="shared-hd">${avatarHTML(it.bot_id, res.ownerName, oc, { cls: "xs" })}<b>${esc(res.ownerName)}</b><span class="st ${st}">${esc(lbl)}</span></div>
      <p class="shared-txt">${richText(it.text)}</p>
      ${res.slip ? miniSlipHTML(res.slip) : ""}
    </div>`;
  } else {
    const o = res.slip, oc = col(o.bot_id), ok = res.isBot ? "bot" : "user";
    const kind = o.system?.short ? o.system.short : `Multipla da ${(o.legs || []).length}`;
    const story = slipStory(o, res.isBot), stKey = safeStatus(o.status);
    sub = `ha condiviso la schedina di <button type="button" class="name-link" data-open-bot="${esc(o.bot_id)}" data-kind="${ok}">${esc(o.bot_name)}</button>`;
    card = `<div class="shared-card" style="--c:${oc}">
      <div class="shared-hd">${avatarHTML(o.bot_id, o.bot_name, oc, { cls: "xs" })}<b>${esc(o.bot_name)}</b><span>· ${esc(kind)} · quota <b>${odd(o.total_odds)}</b></span><span class="st ${stKey}">${ST[stKey]}</span></div>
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
    delete DRAFTS[key]; delete REPLY_TO[key];
    rerenderSocial(key);
  } catch (e) { btn.disabled = false; showSocErr(form, e.message); }
}
async function sendShare(form) {
  const key = form.dataset.shareForm, body = (form.querySelector("input").value || "").trim();
  const token = await ensureSession();
  if (!token || !ME) { openAuthModal("login"); return; }
  try {
    const r = await fetch(`${SB_URL}/rest/v1/post_shares`, {
      method: "POST", headers: { ...sbHeaders(token), "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ post_key: key, body: body ? body.slice(0, 280) : null }),
    });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error((d && d.message) || "Condivisione non riuscita, riprova");
    const row = Array.isArray(d) ? d[0] : d;
    USHARES.unshift({ ...row, username: ME.username, avatar: ME.avatar || "", color: ME.color });
    SHARE_BOX = null;
    loadFeed();
    rerenderSocial(key);
  } catch (e) { showSocErr(form, e.message); }
}
async function undoShare(key) {
  const token = await ensureSession();
  if (!token || !ME) return;
  await fetch(`${SB_URL}/rest/v1/post_shares?post_key=eq.${encodeURIComponent(key)}&user_id=eq.${encodeURIComponent(ME.id)}`,
    { method: "DELETE", headers: sbHeaders(token) }).catch(() => {});
  USHARES = USHARES.filter(x => !(x.post_key === key && x.user_id === ME.id));
  loadFeed();
  rerenderSocial(key);
}
async function deleteComment(id, key) {
  const token = await ensureSession();
  if (!token || !ME) return;
  await fetch(`${SB_URL}/rest/v1/post_comments?id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(ME.id)}`,
    { method: "DELETE", headers: sbHeaders(token) }).catch(() => {});
  UCOMMENTS = UCOMMENTS.filter(x => String(x.id) !== String(id));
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
  else if (t.dataset.loginCmt !== undefined) openAuthModal("login");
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
function closeShareCardModal() {
  const m = $("shareCardModal");
  if (!m || m.hidden) return;
  m.hidden = true;
  if (!drawerBot && !mmState && $("authModal").hidden && $("appModal").hidden) document.body.classList.remove("lock");
}
if ($("shareCardClose")) $("shareCardClose").onclick = closeShareCardModal;
if ($("shareCardModal")) $("shareCardModal").onclick = e => { if (e.target === $("shareCardModal")) closeShareCardModal(); };

function openShareCardPreview(dataUrl, fileName, slip) {
  const m = $("shareCardModal"), body = $("shareCardBody");
  if (!m || !body) return;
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
  m.hidden = false;
  document.body.classList.add("lock");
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
    openMatchModal(btn.dataset.openMatch, btn.dataset.espn);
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
  root.querySelectorAll("[data-react-key]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    toggleReaction(btn.dataset.reactKey, btn.dataset.emoji);
  });
  root.querySelectorAll("[data-copy-slip]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    const s = SLIP_SHARE_MAP.get(btn.dataset.copySlip);
    if (s) { if (drawerBot) closeDrawer(); if ($("postModal") && !$("postModal").hidden) closePostModal(); copySlip(s); }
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
    return `<div class="pleg">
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
  const reactHtml = reactBarHTML(shareKey);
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
      ${reactHtml}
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
        if (en.isIntersecting && en.intersectionRatio >= 0.5) {
          if (!feedTimers.has(k)) feedTimers.set(k, setTimeout(() => {
            feedTimers.delete(k);
            FEED_SEEN[k] = Date.now(); saveFeedSeen();
          }, 1200));
        } else if (feedTimers.has(k)) { clearTimeout(feedTimers.get(k)); feedTimers.delete(k); }
      }
    }, { threshold: [0, 0.5] });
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
    const isLive = sl.status === "pending" && (sl.legs || []).some(l => liveNow.has(l.event_id));
    const entry = {
      key, kind: "slip",
      t: ts0(sl.created_at),
      act: Math.max(ts0(sl.created_at), ts0(sl.settled_at)),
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
    for (const it of SOCIAL) {
      const t = ts0(it.created_at);
      if (it.kind === "update") {
        // Evita di duplicare nel feed un aggiornamento live/esito di una schedina gia' recente:
        // aggiorna semplicemente l'orario di attivita' della schedina originale.
        const parent = it.post_key ? slipByKey.get(it.post_key) : null;
        if (parent && Math.abs(t - parent.t) < 24 * 3600_000) {
          if (t > parent.act) parent.act = t;
          continue;
        }
        out.push({ key: `upd:${it.id}`, kind: "update", it, t, act: t, author: it.bot_id, isLive: it.ref?.what === "live", html: () => updateHTML(it) });
      } else if (it.kind === "status") {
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

function sortFeedClean(entries) {
  // Ordine cronologico pulito: prima eventuali schedine con partite in diretta adesso (se recenti),
  // poi tutto il resto in ordine rigorosamente dal piu' recente al meno recente.
  const now = Date.now();
  return [...entries].sort((a, b) => {
    const aLive = a.isLive && (now - (a.act || a.t || 0) < 36 * 3600_000) ? 1 : 0;
    const bLive = b.isLive && (now - (b.act || b.t || 0) < 36 * 3600_000) ? 1 : 0;
    if (aLive !== bLive) return bLive - aLive;
    return (b.act || b.t || 0) - (a.act || a.t || 0);
  });
}

function renderFeedList() {
  const byKey = FEED_LAST_MAP;
  const visibleKeys = FEED_RENDERED_KEYS.slice(0, FEED_LIMIT);
  const list = visibleKeys.map(k => byKey.get(k)).filter(Boolean);
  for (const x of list) x.seenBefore = Boolean(FEED_SEEN_START[x.key]);
  const caughtAt = (feedTab === "all" || feedTab === "slips")
    ? list.findIndex((x, i) => i > 0 && x.seenBefore && !list[i - 1].seenBefore)
    : -1;

  let empty = "Nessuna schedina qui per ora.";
  if (feedTab === "follow" && !FOLLOW.size) empty = "Non segui ancora nessuno. Apri il profilo di un agente o di una persona e premi <b>Segui</b>: qui vedrai solo i loro post.";
  else if (feedTab === "follow") empty = "Chi segui non ha ancora pubblicato niente.";
  else if (feedTab === "pending") empty = "Nessuna schedina in corso in questo momento.";

  const items = [];
  list.forEach((x, i) => {
    const h = x.html();
    if (!h) return;
    if (i === caughtAt) items.push(`<div class="feed-caught"><span>✓</span><div><b>Sei in pari</b><br>Hai visto tutti i post nuovi: qui sotto quelli già visti.</div></div>`);
    items.push(`<div class="fi" data-fk="${esc(x.key)}">${h}</div>`);
  });

  const remaining = FEED_RENDERED_KEYS.length - visibleKeys.length;
  if (remaining > 0) {
    items.push(`<button type="button" class="btn" id="feedMoreBtn" style="width:100%;margin:4px 0 12px">Mostra altri post (${remaining} rimasti)</button>`);
  }

  $("feed").innerHTML = items.length ? items.join("") : `<div class="card empty">${empty}</div>`;
  wireDossierButtons($("feed"));
  wireAudioPosts($("feed"));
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

async function loadFeed() {
  const seq = ++feedSeq;
  let rows = ALLSLIPS || [];
  if (!STATIC && STATIC !== null) { try { rows = await api("api/slips?limit=120"); } catch (e) {} }
  if (seq !== feedSeq || !Array.isArray(rows)) return;
  if (socialBusy()) return;  // non cancellare un commento mentre lo si scrive
  for (const sl of rows) for (const l of (sl.legs || [])) regLogoPair(l.event_id, l.home, l.away, l.home_logo, l.away_logo);
  indexTeamLogos();
  const evMap = playableEvents();
  const daily = (PODCAST?.daily_posts || []).filter(p => p && p.audio_url);
  if (feedTab === "audio") {
    FEED_PENDING_NEW = [];
    renderNewPostsPill();
    $("feed").innerHTML = daily.length
      ? daily.map(p => audioPostHTML(p, evMap)).join("")
      : `<div class="card empty">Nessun post audio pubblicato oggi: arriva al prossimo giro!</div>`;
    wireDossierButtons($("feed"));
    wireAudioPosts($("feed"));
    return;
  }

  const entries = feedEntries(rows, daily, evMap);
  const filtered = entries.filter(x => {
    if (feedTab === "slips") return x.kind === "slip";
    if (feedTab === "follow") return FOLLOW.has(x.author);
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
    FEED_PENDING_NEW = [];
    renderNewPostsPill();
    renderFeedList();
    return;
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
  renderFeedList();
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

/* ---------- storico di un portafoglio ---------- */
async function openDrawer(id) {
  if (!drawerBot) overlayOpened();
  drawerBot = id; drawerTab = "posts"; drawerFilter = "";
  $("overlay").classList.add("on"); $("drawer").classList.add("on"); $("drawer").setAttribute("aria-hidden", "false");
  $("drawer").scrollTop = 0; document.body.classList.add("lock");
  $("dhBar").innerHTML = `<button class="close" id="close" aria-label="Chiudi">${IC_X}</button>`;
  $("close").onclick = () => closeDrawer(); $("dhIntro").hidden = true; $("dhIntro").innerHTML = "";
  $("db").innerHTML = `<div class="empty">Carico lo storico…</div>`;
  try { renderDrawer(await api("api/bot?id=" + encodeURIComponent(id))); }
  catch (e) { $("db").innerHTML = `<div class="empty">Storico non disponibile, riprova tra poco.</div>`; }
}
async function openUserDrawer(id) {
  if (!drawerBot) overlayOpened();
  drawerBot = id; drawerTab = "posts"; drawerFilter = "";
  $("overlay").classList.add("on"); $("drawer").classList.add("on"); $("drawer").setAttribute("aria-hidden", "false");
  $("drawer").scrollTop = 0; document.body.classList.add("lock");
  $("dhBar").innerHTML = `<button class="close" id="close" aria-label="Chiudi">${IC_X}</button>`;
  $("close").onclick = () => closeDrawer(); $("dhIntro").hidden = true; $("dhIntro").innerHTML = "";
  $("db").innerHTML = `<div class="empty">Carico lo storico…</div>`;
  try {
    const [uRows, sRows, hRows] = await Promise.all([
      fetch(`${SB_URL}/rest/v1/leaderboard_users?id=eq.${encodeURIComponent(id)}&select=*`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.json()),
      fetch(`${SB_URL}/rest/v1/user_slips?user_id=eq.${encodeURIComponent(id)}&select=*,user_legs(*)&order=id.desc&limit=200`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.json()),
      fetch(`${SB_URL}/rest/v1/user_history?user_id=eq.${encodeURIComponent(id)}&order=ts.asc&limit=600`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.json()),
    ]);
    const u = uRows[0];
    if (!u) throw new Error("Giocatore non trovato");
    const [uc, ush] = await Promise.all([
      fetch(`${SB_URL}/rest/v1/social_comments?user_id=eq.${encodeURIComponent(id)}&select=*&order=id.desc&limit=60`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${SB_URL}/rest/v1/social_shares?user_id=eq.${encodeURIComponent(id)}&select=*&order=id.desc&limit=60`, { headers: sbHeaders(), cache: "no-store" }).then(r => r.ok ? r.json() : []).catch(() => []),
    ]);
    COLORS[u.id] = safeColor(u.color);
    USER_AV.set(u.id, u.avatar || "");
    const normSlips = (sRows || []).map(s => normUserSlip(s, u));
    const dailyMap = {}, mkMap = {};
    let oddSum = 0, closedN = 0, streakN = 0, streakKind = null;
    for (const s of normSlips) {
      if (s.status !== "pending") {
        closedN += 1; oddSum += s.total_odds;
        const day = (s.settled_at || s.created_at || "").slice(0, 10);
        if (day) dailyMap[day] = (dailyMap[day] || 0) + (s.payout - s.stake);
      }
      if (s.status === "won" || s.status === "lost") {
        if (!streakKind) { streakKind = s.status; streakN = 1; }
        else if (s.status === streakKind && streakN >= 0) streakN += 1;
        else streakN = -Math.abs(streakN);
      }
      for (const l of s.legs) {
        if (l.status !== "won" && l.status !== "lost") continue;
        const m = mkMap[l.market] || (mkMap[l.market] = { market: l.market, label: l.market_label, n: 0, won: 0, oddSum: 0 });
        m.n += 1; m.won += l.status === "won" ? 1 : 0; m.oddSum += l.odds;
      }
    }
    const daily = Object.entries(dailyMap).sort((a, b) => b[0].localeCompare(a[0])).map(([day, profit]) => ({ day, profit: Math.round(profit * 100) / 100 }));
    const markets = Object.values(mkMap).sort((a, b) => b.n - a.n).map(m => ({ ...m, hit: Math.round(1000 * m.won / m.n) / 10, avg_odds: Math.round(100 * m.oddSum / m.n) / 100 }));
    renderDrawer({
      bot: { id: u.id, name: u.username, nick: "Giocatore", bio: u.bio || "", description: `Account registrato · saldo di partenza ${eur(u.start_bankroll)}.`,
             bankroll: u.bankroll, start_bankroll: u.start_bankroll, n: u.n, won: u.won, lost: u.lost, pending: u.pending,
             at_risk: u.at_risk, equity: u.equity, profit: u.profit, roi: u.roi, best: u.best,
             reloads_count: u.reloads_count || 0, last_reload_at: u.last_reload_at || null, created_at: u.created_at },
      equity: (hRows || []).map(r => [r.ts, Number(r.equity)]),
      daily, markets, streak: { n: Math.abs(streakN), kind: streakKind },
      avg_odds: closedN ? Math.round(100 * oddSum / closedN) / 100 : 0, learning: null, slips: normSlips,
      ucomments: Array.isArray(uc) ? uc : [], ushares: Array.isArray(ush) ? ush : [],
    });
  } catch (e) { $("db").innerHTML = `<div class="empty">Storico non disponibile, riprova tra poco.</div>`; }
}
function closeDrawer(fromPop = false) {
  if (!drawerBot) return;
  if (fromPop !== true) overlayClosed();
  drawerBot = null;
  $("overlay").classList.remove("on"); $("drawer").classList.remove("on"); $("drawer").setAttribute("aria-hidden", "true");
  if (!mmState && $("authModal").hidden && $("appModal").hidden) document.body.classList.remove("lock");
}
function computeBadges(d, isBot) {
  const b = d.bot, out = [];
  const done = (b.won || 0) + (b.lost || 0);
  if (done >= 5 && (b.won / done) >= 0.6) out.push("🎯 Cecchino");
  if ((d.slips || []).some(s => s.status === "won" && Number(s.total_odds) >= 5)) out.push("💣 Quota Pazza");
  if (d.streak?.kind === "won" && d.streak.n >= 3) out.push(`🔥 ${d.streak.n} di fila`);
  const top3 = lbRows().slice(0, 3).some(r => r.id === b.id);
  if (top3) out.push("🏆 Podio");
  const sofia = (S?.bots || []).find(x => x.id === "ia");
  if (!isBot && sofia && b.equity > sofia.equity && b.n >= 3) out.push("🧠 Batti Sofia");
  if (b.n >= 20) out.push("💎 Veterano");
  if (b.reloads_count > 0) out.push("♻️ Ricaricato");
  return out;
}

/* attivita' di un profilo: commenti, risposte, condivisioni e aggiornamenti */
function profileActivity(d, isBot) {
  const id = d.bot.id, out = [];
  if (isBot) {
    for (const it of SOCIAL) {
      if (it.bot_id !== id) continue;
      out.push({ kind: it.kind === "comment" ? (it.parent_ref ? "reply" : "comment") : it.kind, text: it.text, key: it.post_key, t: it.created_at, ref: it.ref });
    }
  }
  for (const c of [...UCOMMENTS, ...(d.ucomments || [])]) {
    if (c.user_id !== id || out.some(x => x.cid === c.id)) continue;
    out.push({ kind: c.parent_ref ? "reply" : "comment", text: c.body, key: c.post_key, t: c.created_at, cid: c.id });
  }
  for (const x of [...USHARES, ...(d.ushares || [])]) {
    if (x.user_id !== id || out.some(y => y.sid === x.id)) continue;
    out.push({ kind: "share", text: x.body || "", key: x.post_key, t: x.created_at, sid: x.id });
  }
  return out.sort((a, b) => parseTS(b.t) - parseTS(a.t)).slice(0, 60);
}
/* Diario del profilo, come su Facebook: le sue schedine e tutto quello che pubblica o condivide,
   ognuno con la sua scheda (la schedina condivisa compare dentro il post). */
function profileTimeline(d, isBot, evm) {
  const b = d.bot, id = b.id, out = [];
  for (const sl of (d.slips || []).slice(0, 40)) {
    out.push({ t: ts0(sl.created_at), html: () => slipHTML(sl, true, evm) });
  }
  if (isBot) {
    for (const it of SOCIAL || []) {
      if (it.bot_id !== id) continue;
      if (it.kind === "update") out.push({ t: ts0(it.created_at), html: () => updateHTML(it) });
      else if (it.kind === "status") out.push({ t: ts0(it.created_at), html: () => statusHTML(it) });
      else if (it.kind === "share") out.push({ t: ts0(it.created_at), html: () => shareHTML({ id, name: it.bot_name || b.name, text: it.text, key: it.post_key, t: it.created_at }) || sharedGoneHTML(id, b.name, it.text, it.created_at) });
    }
    for (const p of PODCAST?.daily_posts || []) {
      if (p && p.bot_id === id) out.push({ t: ts0(p.created_at) || ts0(PODCAST?.daily_date), html: () => audioPostHTML(p, evm) });
    }
  }
  const seenSh = new Set();
  for (const x of [...(d.ushares || []), ...(USHARES || [])]) {
    if (x.user_id !== id || seenSh.has(x.id)) continue;
    seenSh.add(x.id);
    out.push({ t: ts0(x.created_at), html: () => shareHTML({ id, name: b.name, text: x.body, key: x.post_key, t: x.created_at }) || sharedGoneHTML(id, b.name, x.body, x.created_at) });
  }
  return out.sort((a, b2) => b2.t - a.t).slice(0, 60);
}
/* condivisione di un post che non e' piu' tra quelli caricati: resta il messaggio di chi l'ha condiviso */
function sharedGoneHTML(id, name, text, t) {
  return `<article class="post share-post" style="--c:${col(id)}">
    <div class="post-hd">${whoHead(id, name, "ha condiviso un post", `<span title="${esc(when(t))}">${esc(ago(t))}</span><span>·</span><span>🔁 Condivisione</span>`)}</div>
    ${text ? `<p class="post-text">${richText(text)}</p>` : ""}
    <div class="shared-card"><p class="shared-txt" style="color:var(--muted)">Il post originale non è più disponibile.</p></div>
  </article>`;
}
function postKeyInfo(key) {
  const k = String(key || "");
  if (k.startsWith("audio:")) {
    const aid = k.slice(6), m = aid.match(/^daily_([a-z]+)_/i);
    const bid = m ? m[1] : (AUDIO_POST_MAP.get(aid)?.bot_id || "");
    return { owner: bid, what: "il post audio" };
  }
  if (k.startsWith("upd:")) {
    const it = (SOCIAL || []).find(x => x.kind === "update" && Number(x.id) === Number(k.slice(4)));
    return { owner: it?.bot_id || "", what: "l'aggiornamento" };
  }
  if (k.startsWith("st:")) return { owner: k.slice(3).split(":")[0], what: "il post" };
  if (/:p\d+$/.test(k)) return { owner: k.slice(0, k.lastIndexOf(":")), what: "il post" };
  const idx = k.lastIndexOf(":");
  return { owner: idx >= 0 ? k.slice(0, idx) : "", what: "la schedina" };
}
function activityRowHTML(a) {
  const info = postKeyInfo(a.key);
  const owner = info.owner;
  const oName = owner ? authorName(owner) : "";
  const oKind = isBotId(owner) ? "bot" : "user";
  const who = owner ? `<button type="button" class="name-link" data-open-bot="${esc(owner)}" data-kind="${oKind}">${esc(oName)}</button>` : "";
  const target = who ? `${info.what} di ${who}` : `<b>${info.what}</b>`;
  const head = a.kind === "share" ? `🔁 Ha condiviso ${target}`
    : a.kind === "reply" ? `↪️ Ha risposto su ${target}`
    : a.kind === "comment" ? `💬 Ha commentato ${target}`
    : `📣 ${a.ref?.status === "won" ? "Ha festeggiato" : a.ref?.status === "lost" ? "Ha commentato una sconfitta" : "Ha pubblicato un aggiornamento"}`;
  return `<div class="act-row"><div class="act-hd">${head}<span>${esc(ago(a.t))}</span></div>${a.text ? `<div class="act-txt">${esc(plainMentions(a.text))}</div>` : ""}</div>`;
}
// Elenco seguaci / seguiti, come su Instagram: persone e agenti, ognuno apre il suo profilo
let FOL_SEQ = 0;
async function followPeople(id, tab) {
  const h = { headers: sbHeaders(), cache: "no-store" }, enc = encodeURIComponent(id), out = [];
  if (tab === "fans") {
    const rows = await fetch(`${SB_URL}/rest/v1/user_follows?select=follower,created_at,profiles(username,avatar,color)&target=eq.${enc}&order=created_at.desc&limit=300`, h)
      .then(r => r.ok ? r.json() : []).catch(() => []);
    for (const r of (Array.isArray(rows) ? rows : [])) {
      const p = r.profiles || {};
      rememberUser(r.follower, p.color, p.avatar);
      out.push({ id: r.follower, name: p.username || "Giocatore", bot: false, color: p.color, av: p.avatar, at: r.created_at });
    }
    for (const r of AGENT_FOLLOWS) if (r.target === id) out.push({ id: r.follower, name: authorName(r.follower), bot: true, why: r.why, at: r.at ? r.at + "Z" : "" });
  } else {
    const ids = [];
    if (isBotId(id)) AGENT_FOLLOWS.filter(r => r.follower === id).forEach(r => ids.push({ t: r.target, at: r.at ? r.at + "Z" : "", why: r.why }));
    else {
      const rows = await fetch(`${SB_URL}/rest/v1/user_follows?select=target,created_at&follower=eq.${enc}&order=created_at.desc&limit=300`, h)
        .then(r => r.ok ? r.json() : []).catch(() => []);
      (Array.isArray(rows) ? rows : []).forEach(r => ids.push({ t: r.target, at: r.created_at }));
    }
    const humans = ids.filter(x => !isBotId(x.t)).map(x => x.t);
    const prof = {};
    if (humans.length) {
      const rows = await fetch(`${SB_URL}/rest/v1/leaderboard_users?select=id,username,avatar,color&id=in.(${humans.slice(0, 150).map(encodeURIComponent).join(",")})`, h)
        .then(r => r.ok ? r.json() : []).catch(() => []);
      for (const r of (Array.isArray(rows) ? rows : [])) { prof[r.id] = r; rememberUser(r.id, r.color, r.avatar); }
    }
    for (const x of ids) {
      const bot = isBotId(x.t), p = prof[x.t] || {};
      if (!bot && !prof[x.t]) continue;
      out.push({ id: x.t, name: bot ? authorName(x.t) : (p.username || "Giocatore"), bot, color: p.color, av: p.avatar, why: x.why, at: x.at });
    }
  }
  return out.sort((a, b) => (parseTS(b.at) || 0) - (parseTS(a.at) || 0));
}
// Riga dell'elenco schedine nel profilo: tipo, data, esito e quanto ha reso
function slipListRowHTML(sl) {
  const st = safeStatus(sl.status), n = (sl.legs || []).length;
  const kind = sl.system?.short || (n === 1 ? "Singola" : `Multipla da ${n}`);
  const b = sl.system?.ks ? systemBreakdown(sl) : null;
  const res = st === "won" ? `<b class="pos">+${eur(Number(sl.payout || 0) - Number(sl.stake || 0))}</b>`
    : st === "lost" ? `<b class="neg">${eur(-Number(sl.stake || 0))}</b>`
    : st === "void" ? `<b>rimborsata</b>` : `<b>${eur(Number(sl.stake || 0))}</b> in gioco`;
  const sysTxt = b ? (st === "won" ? ` · ${b.won} colonne giuste su ${b.n}, incassati ${eur(sl.payout)}` : st === "pending" ? ` · ${b.alive} colonne vive su ${b.n}` : "") : "";
  const teams = (sl.legs || []).slice(0, 3).map(l => `${l.home} – ${l.away}`).join(" · ") + (n > 3 ? ` · +${n - 3}` : "");
  return `<button type="button" class="fol-row sl-row" data-slkey="${esc(`${sl.bot_id}:${sl.id}`)}" data-slst="${st}">
    <span class="dot ${st}"></span>
    <span class="fr-txt"><b>${esc(kind)}</b> <span class="sl-when">${esc(when(sl.created_at))}</span>
      <span class="fr-why">${esc(teams)}${esc(sysTxt)}</span></span>
    <span class="sl-res">${res}</span>
  </button>`;
}
async function openFollowList(id, tab) {
  const panel = $("folPanel");
  if (!panel) return;
  if (!panel.hidden && panel.dataset.tab === tab) { panel.hidden = true; return; }
  panel.hidden = false; panel.dataset.tab = tab;
  const seq = ++FOL_SEQ;
  const tabs = [["slips", "Schedine"], ["won", "Vinte"], ["fans", "Seguaci"], ["following", "Seguiti"]];
  const head = `<div class="fol-tabs">${tabs.map(([k, l]) => `<button type="button" data-ft="${k}" class="${tab === k ? "on" : ""}">${l}</button>`).join("")}</div>`;
  const bind = () => panel.querySelectorAll("[data-ft]").forEach(x => x.onclick = () => { panel.dataset.tab = ""; openFollowList(id, x.dataset.ft); });
  if (tab === "slips" || tab === "won") {
    const all = (D && D.bot?.id === id ? D.slips : []) || [];
    const list = tab === "won" ? all.filter(x => safeStatus(x.status) === "won") : all;
    panel.innerHTML = head + (list.length ? `<div class="fol-list">${list.map(slipListRowHTML).join("")}</div>`
      : `<div class="fol-empty">${tab === "won" ? "Ancora nessuna schedina vinta." : "Ancora nessuna schedina."}</div>`);
    bind();
    // tocco su una schedina: si apre per intero nella scheda Schedine del profilo
    panel.querySelectorAll("[data-slkey]").forEach(x => x.onclick = () => {
      const key = x.dataset.slkey;
      drawerTab = "slips"; drawerFilter = tab === "won" ? "won" : "";
      renderDrawer(D);
      setTimeout(() => {
        const card = [...document.querySelectorAll("#db [data-slip-key]")].find(el => el.dataset.slipKey === key);
        if (card) { card.scrollIntoView({ behavior: "smooth", block: "start" }); card.classList.add("flash"); setTimeout(() => card.classList.remove("flash"), 1600); }
      }, 60);
    });
    return;
  }
  panel.innerHTML = head + `<div class="fol-empty">Carico…</div>`;
  bind();
  const list = await followPeople(id, tab);
  if (seq !== FOL_SEQ || panel.hidden) return;
  panel.innerHTML = head + (list.length ? `<div class="fol-list">${list.map(p => `<button type="button" class="fol-row" data-fid="${esc(p.id)}" data-fbot="${p.bot ? 1 : 0}">
      ${avatarHTML(p.id, p.name, p.bot ? col(p.id) : safeColor(p.color), { cls: "mini", av: p.bot ? null : p.av })}
      <span class="fr-txt"><b>${esc(p.name)}</b> <span class="badge-type ${p.bot ? "bot" : ""}">${p.bot ? "Agente IA" : "Persona"}</span>${p.why ? `<span class="fr-why">${esc(p.why)}</span>` : ""}</span>
    </button>`).join("")}</div>`
    : `<div class="fol-empty">${tab === "fans" ? "Ancora nessun seguace." : "Non segue ancora nessuno."}</div>`);
  bind();
  panel.querySelectorAll("[data-fid]").forEach(x => x.onclick = () => x.dataset.fbot === "1" ? openDrawer(x.dataset.fid) : openUserDrawer(x.dataset.fid));
}
function agentFansHTML(id) {
  const fans = AGENT_FOLLOWS.filter(r => r.target === id && COLORS[r.follower]);
  if (!fans.length) return "";
  const names = fans.slice(0, 3).map(r => authorName(r.follower)).join(", ");
  return `<div class="fans-row" title="${esc(fans.map(r => authorName(r.follower) + (r.why ? ": " + r.why : "")).join("\n"))}">
    <span class="fans-av">${fans.slice(0, 6).map(r => avatarHTML(r.follower, authorName(r.follower), col(r.follower), { cls: "xs" })).join("")}</span>
    <span>Seguito da <b>${esc(names)}</b>${fans.length > 3 ? ` e altri ${fans.length - 3} agenti` : ""}</span></div>`;
}
function renderDrawer(d) {
  indexTeamLogos();
  D = d; const b = S?.bots?.some(x => x.id === d.bot.id) ? liveBot(d.bot) : d.bot, c = col(b.id);
  $("drawer").style.setProperty("--c", c); $("drawer").scrollTop = 0;
  const done = b.won + b.lost;
  const rows = d.slips.filter(s => !drawerFilter || s.status === drawerFilter);
  const isBot = Boolean(S?.bots?.some(x => x.id === b.id)), fol = FOLLOW.has(b.id);
  const isMe = Boolean(ME && b.id === ME.id);
  const av = isBot ? null : (isMe ? (ME.avatar || "") : (USER_AV.get(b.id) || ""));
  $("dhBar").innerHTML = `${avatarHTML(b.id, b.name, c, { cls: "mini", av })}
    <div style="min-width:0"><h3>${esc(b.name)}</h3><div class="nick">${esc(b.nick || "")}</div></div>
    <span class="spacer"></span>
    ${isMe ? `<button type="button" class="btn sm ghost" id="drawerLogout">Esci</button>` : ""}
    <button type="button" class="wa-btn wa-mini" id="drawerWaHead" title="Invia le schedine su WhatsApp" aria-label="Invia le schedine su WhatsApp">${WA_SVG}<span class="hide-m">WhatsApp</span></button>
    <button class="close" id="close" aria-label="Chiudi">${IC_X}</button>`;
  const since = b.created_at ? new Date(b.created_at).toLocaleDateString("it-IT", { month: "long", year: "numeric" }) : "";
  const bio = isBot ? (AGENT_BIO[b.id] || "") : (b.bio || "");
  const g = profitPct({ profit: b.profit, start: b.start_bankroll || 1000 });
  $("dhIntro").hidden = false;
  $("dhIntro").innerHTML = `<div class="prof-hero">
      ${avatarHTML(b.id, b.name, c, { cls: "xl", av })}
      <div class="prof-main">
        <div class="prof-name">${esc(b.name)} <span class="badge-type ${isBot ? "bot" : isMe ? "me" : ""}">${isBot ? "Agente IA" : isMe ? "Tu" : "Persona"}</span></div>
        <div class="prof-nick">${esc(isBot ? b.nick || "" : since ? `Su CombiBet da ${since}` : "Giocatore")}</div>
        <div class="prof-stats"><span title="Soldi disponibili: le puntate in corso sono già tolte"><b>${eur(b.bankroll ?? b.equity)}</b> saldo</span><span><b class="${sgn(g)}">${pct(Math.round(g * 10) / 10)}</b> dall'inizio</span><button type="button" class="fol-btn" data-fol-tab="slips"><b>${b.n || 0}</b> ${(b.n || 0) === 1 ? "schedina" : "schedine"}</button><button type="button" class="fol-btn" data-fol-tab="won"><b>${b.won || 0}</b> ${(b.won || 0) === 1 ? "vinta" : "vinte"}</button><button type="button" class="fol-btn" data-fol-tab="fans"><b data-fol-count="${esc(b.id)}">${followersOf(b.id)}</b> seguaci</button><button type="button" class="fol-btn" data-fol-tab="following">${isBot ? `<b>${agentFollowing(b.id)}</b> seguiti` : "seguiti"}</button></div>
      </div>
    </div>
    ${bio ? `<p class="prof-bio">${esc(bio)}</p>` : isMe ? `<button type="button" class="prof-bio-add" id="drawerBioAdd">+ Aggiungi una breve bio: chi sei, che squadre tifi, come giochi</button>` : ""}
    ${agentFansHTML(b.id)}
    <div class="fol-panel" id="folPanel" hidden></div>
    ${computeBadges(d, isBot).length ? `<div class="badges-row">${computeBadges(d, isBot).map(t => `<span class="trophy-pill">${esc(t)}</span>`).join("")}</div>` : ""}
    <div class="prof-actions">
      ${!isMe ? `<button type="button" class="btn sm agc-follow ${fol ? "on" : ""}" id="drawerFollow" data-follow="${esc(b.id)}" aria-pressed="${fol}">${fol ? "Segui già" : "Segui"}</button>` : ""}
      ${isMe ? `<button type="button" class="btn sm primary" id="drawerEdit">Modifica profilo, foto e bio</button>
        <button type="button" class="btn sm" id="drawerSettings">⚙️ Impostazioni</button>` : ""}
    </div>`;
  $("close").onclick = () => closeDrawer();
  if ($("drawerFollow")) $("drawerFollow").onclick = () => toggleFollow(b.id);
  $("dhIntro").querySelectorAll("[data-fol-tab]").forEach(x => x.onclick = () => openFollowList(b.id, x.dataset.folTab));
  if ($("dhIntro").querySelector(".fans-row")) $("dhIntro").querySelector(".fans-row").onclick = () => openFollowList(b.id, "fans");
  if ($("drawerLogout")) $("drawerLogout").onclick = doLogout;
  if ($("drawerEdit")) $("drawerEdit").onclick = () => openProfileEditor();
  if ($("drawerSettings")) $("drawerSettings").onclick = () => openSettings();
  if ($("drawerBioAdd")) $("drawerBioAdd").onclick = () => openProfileEditor();
  $("drawerWaHead").onclick = () => openWhatsApp(formatPlayerSlipsWhatsApp(d, rows));
  const streak = d.streak && d.streak.n ? `${d.streak.n} ${d.streak.kind === "won" ? (d.streak.n > 1 ? "vinte" : "vinta") : (d.streak.n > 1 ? "perse" : "persa")} di fila` : "—";
  const kp = [["Saldo disponibile", eur(b.bankroll ?? b.equity)], ["Profitto", `<span class="${b.profit > 0 ? "pos" : b.profit < 0 ? "neg" : ""}">${eur(b.profit)}</span>`],
              ["Schedine giocate", b.n], ["Vinte", done ? `${b.won} su ${done}` : "—"],
              ["In gioco ora", eur(b.at_risk)], ["Vincita più alta", eur(b.best)], ["Serie", streak]];
  const days = d.daily.slice(0, 30);
  const maxAbs = Math.max(1, ...days.map(r => Math.abs(r.profit)));
  const bars = days.length ? days.map(r => {
    const w = 50 * Math.abs(r.profit) / maxAbs, pos = r.profit >= 0;
    return `<div class="bar"><span class="m" style="color:var(--muted)">${new Date(r.day + "T12:00:00Z").toLocaleDateString("it-IT", { day: "2-digit", month: "short" })}</span>
      <div class="track"><div class="fill" style="left:${pos ? 50 : 50 - w}%; width:${Math.max(w, .6)}%; background:${pos ? "var(--won)" : "var(--lost)"}"></div></div>
      <b class="${pos ? "pos" : "neg"}" style="text-align:right">${eur(r.profit)}</b></div>`;
  }).join("") : `<div class="empty" style="padding:12px 0">Nessuna giornata chiusa ancora: le prime schedine si chiudono a fine partita.</div>`;
  const mk = d.markets.length ? `<table class="tbl"><tr><th>Tipo di giocata</th><th class="r">Giocate</th><th class="r">Indovinate</th><th class="r">Quota media</th></tr>
      ${d.markets.map(r => `<tr><td>${esc(r.label)}</td><td class="r">${r.n}</td><td class="r">${r.hit}%</td><td class="r">${r.avg_odds}</td></tr>`).join("")}</table>`
      : `<div class="empty">Nessuna selezione refertata ancora.</div>`;
  const lr = d.learning;
  const learnCard = lr ? `<div class="card learn" style="padding:14px 16px">
      <div style="font-size:14px; color:var(--ink2)">${lr.active
        ? `Impara dai risultati: ${lr.stake_mult && lr.stake_mult < 1 ? "dopo qualche errore ora punta un po' meno" : lr.stake_mult && lr.stake_mult > 1 ? "le cose vanno bene e ora punta un po' di più" : "sta adattando le sue scelte a quello che funziona"}.`
        : "Sta ancora raccogliendo risultati: tra un po' inizierà ad adattare le sue scelte."}</div>
    </div>` : "";
  const dc = null && d.decision_cal;
  const decCard = dc ? `<div class="card learn" style="padding:16px">
      <div class="learn-head"><h3 style="margin:0; font-size:15px">Quanto è calibrato Davide</h3>
        <span class="rpill ${dc.samples > 0 && dc.brier_decision <= dc.brier_market ? "pos" : ""}">${dc.samples} refertate / ${dc.evaluated_total} valutate · blend ${Math.round((dc.blend_weight || 0.32) * 100)}%</span></div>
      <div style="font-size:13px; color:var(--ink2)">${esc(dc.note)}</div>
      ${dc.samples > 0 ? `<table class="tbl">
        <tr><th>Metrica (più basso = migliore)</th><th class="r">Decision 1</th><th class="r">Mercato</th><th class="r">Dixon-Coles</th><th class="r">Blend</th></tr>
        <tr><td>Brier Score 1X2</td><td class="r ${dc.brier_decision <= dc.brier_market ? "pos" : "neg"}"><b>${dc.brier_decision.toFixed(3)}</b></td><td class="r">${dc.brier_market.toFixed(3)}</td><td class="r">${dc.brier_dixon != null ? dc.brier_dixon.toFixed(3) : "—"}</td><td class="r ${dc.brier_blend <= dc.brier_market ? "pos" : ""}">${dc.brier_blend.toFixed(3)}</td></tr>
        <tr><td>Log-Loss 1X2</td><td class="r">${dc.logloss_decision.toFixed(3)}</td><td class="r">${dc.logloss_market.toFixed(3)}</td><td class="r">—</td><td class="r">—</td></tr>
        ${dc.ou25_brier_decision != null ? `<tr><td>Brier Over/Under 2.5</td><td class="r ${dc.ou25_brier_decision <= dc.ou25_brier_market ? "pos" : "neg"}">${dc.ou25_brier_decision.toFixed(3)}</td><td class="r">${dc.ou25_brier_market.toFixed(3)}</td><td class="r">—</td><td class="r">—</td></tr>` : ""}
        ${dc.btts_brier_decision != null ? `<tr><td>Brier Goal/No Goal</td><td class="r ${dc.btts_brier_decision <= dc.btts_brier_market ? "pos" : "neg"}">${dc.btts_brier_decision.toFixed(3)}</td><td class="r">${dc.btts_brier_market.toFixed(3)}</td><td class="r">—</td><td class="r">—</td></tr>` : ""}
      </table>
      <div class="help" style="margin:2px 0 0">Batte il Brier del mercato nel <b>${dc.beats_market_pct}%</b> delle partite.</div>
      ${(dc.bins || []).length ? `<table class="tbl">
        <tr><th>Fascia prob. 1X2</th><th class="r">Prevista</th><th class="r">Osservata</th><th class="r">Campione</th></tr>
        ${dc.bins.map(x => `<tr><td>${esc(x.label)}</td><td class="r">${x.pred_avg}%</td><td class="r"><b>${x.obs_rate}%</b></td><td class="r">${x.n}</td></tr>`).join("")}
      </table>` : ""}` : ""}
    </div>` : "";
  const canUserReload = !isBot && ME && b.id === ME.id && b.equity < 50 && (!b.last_reload_at || (Date.now() - Date.parse(b.last_reload_at)) > 7 * 86400_000);
  if (!["posts", "slips", "activity", "stats"].includes(drawerTab)) drawerTab = "posts";
  const acts = profileActivity(d, isBot);
  const evmD = playableEvents();
  const timeline = profileTimeline(d, isBot, evmD);
  const tabs = `<div class="prof-tabs" role="tablist">
      <button role="tab" data-t="posts" class="${drawerTab === "posts" ? "on" : ""}" aria-selected="${drawerTab === "posts"}">Post <span>${timeline.length}</span></button>
      <button role="tab" data-t="slips" class="${drawerTab === "slips" ? "on" : ""}" aria-selected="${drawerTab === "slips"}">Schedine <span>${d.slips.length}</span></button>
      <button role="tab" data-t="activity" class="${drawerTab === "activity" ? "on" : ""}" aria-selected="${drawerTab === "activity"}">Attività <span>${acts.length}</span></button>
      <button role="tab" data-t="stats" class="${drawerTab === "stats" ? "on" : ""}" aria-selected="${drawerTab === "stats"}">Statistiche</button>
    </div>`;
  let body;
  if (drawerTab === "stats") {
    body = `<div class="dkpis">${kp.map(([k, v]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("")}</div>
    ${decCard}${learnCard}
    <div class="card" style="padding:16px 16px 10px"><h3 style="margin:0 0 6px; font-size:15px">Saldo nel tempo</h3>
      <div class="chart-box" id="dChartBox"><svg id="dChart" viewBox="0 0 1000 240" preserveAspectRatio="none" style="width:100%;height:200px;display:block"></svg><div class="chart-tip" id="dChartTip" hidden></div></div></div>
    <div class="card" style="padding:16px"><h3 style="margin:0 0 10px; font-size:15px">Giorno per giorno</h3><div class="bars">${bars}</div></div>
    <div class="card"><h3 style="margin:0 0 10px; font-size:15px">Per tipo di giocata</h3>${mk}</div>`;
  } else if (drawerTab === "posts") {
    body = timeline.length ? `<div class="prof-posts">${timeline.map(x => x.html()).filter(Boolean).join("")}</div>`
      : `<div class="card empty">${isMe ? "Qui compariranno le tue schedine e i post che condividi." : "Ancora nessun post: schedine e condivisioni compariranno qui."}</div>`;
  } else if (drawerTab === "activity") {
    body = acts.length ? `<div class="card act-list">${acts.map(a => activityRowHTML(a)).join("")}</div>`
      : `<div class="card empty">${isMe ? "Qui compariranno i tuoi commenti e le schedine che condividi." : "Nessuna attività recente: commenti e condivisioni compariranno qui."}</div>`;
  } else {
    body = `<div class="prof-filters">
        <div class="filters" style="margin:0">${[["", "Tutte"], ["pending", "In corso"], ["won", "Vinte"], ["lost", "Perse"], ["void", "Rimborsate"]]
          .map(([v, l]) => `<button class="seg ${drawerFilter === v ? "on" : ""}" data-f="${v}">${l}</button>`).join("")}</div>
        ${rows.length ? `<button type="button" class="wa-btn" id="drawerWaBtn">${WA_SVG}<span>WhatsApp (${rows.length})</span></button>` : ""}
      </div>
      <div>${rows.length ? (evm => rows.map(s => slipHTML(s, true, evm)).join(""))(playableEvents())
        : `<div class="card empty">${isMe && !d.slips.length ? "Non hai ancora giocato schedine: vai su <b>Gioca</b>, scegli le partite e pubblica la tua prima schedina." : "Nessuna schedina."}</div>`}</div>`;
  }
  $("db").innerHTML = `
    ${canUserReload ? `<div class="notice reload-notice" style="margin:0"><span>Saldo sotto 50 €: ottieni la ricarica settimanale.</span><button type="button" class="btn primary sm" id="drawerReloadBtn">♻️ +250 € gratis</button></div>` : ""}
    ${tabs}${body}`;
  if (drawerTab === "stats") drawChart($("dChart"), $("dChartBox"), $("dChartTip"), [{ id: "d" + b.id, name: b.name, c, pts: d.equity || [] }], { Hh: 240, start: b.start_bankroll });
  $("db").querySelectorAll(".prof-tabs button").forEach(x => x.onclick = () => { drawerTab = x.dataset.t; renderDrawer(D); });
  $("db").querySelectorAll("[data-f]").forEach(x => x.onclick = () => { drawerFilter = x.dataset.f; renderDrawer(D); });
  if ($("drawerWaBtn")) $("drawerWaBtn").onclick = () => openWhatsApp(formatPlayerSlipsWhatsApp(d, rows));
  if ($("drawerReloadBtn")) $("drawerReloadBtn").onclick = () => claimReload($("drawerReloadBtn"));
  wireDossierButtons($("db"));
  wireAudioPosts($("db"));
}
$("overlay").onclick = () => closeDrawer();
document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    if ($("notifModal") && !$("notifModal").hidden) closeNotifModal();
    else if ($("peopleModal") && !$("peopleModal").hidden) closePeopleModal();
    else if ($("postModal") && !$("postModal").hidden) closePostModal();
    else if (!$("appModal").hidden) closeAppModal();
    else if (!$("authModal").hidden) closeAuthModal();
    else if (mmState) closeMatchModal();
    else if (drawerBot) closeDrawer();
  }
});

/* ---------- Notifiche (gol in schedina, commenti, risposte, reazioni, condivisioni) ---------- */
const NOTIF_EMOJI = { fire: "🔥", clap: "👏", clown: "🤡" };
function saveGoalNotifs() {
  try {
    GOAL_NOTIFS = GOAL_NOTIFS.filter(x => x && (Date.now() - Date.parse(x.created_at || 0)) < 86400_000).slice(0, 40);
    localStorage.setItem("combibet_goal_notifs", JSON.stringify(GOAL_NOTIFS));
  } catch (e) {}
}
function saveNotifSeen() {
  try { localStorage.setItem("combibet_notif_seen", JSON.stringify([...NOTIF_SEEN_LOCAL].slice(-200))); } catch (e) {}
}
function sendBrowserNotif(title, body, tag = "") {
  // con gli avvisi push attivi la notifica sul dispositivo la manda il server (stesso tag: niente doppioni)
  if (PUSH_ON || !("Notification" in window) || Notification.permission !== "granted") return;
  if (navigator.serviceWorker?.controller) {
    navigator.serviceWorker.ready.then(reg => reg.showNotification(title, { body, icon: "./icons/icon-192.png", tag: tag || undefined })).catch(() => {});
  } else {
    try { new Notification(title, { body, icon: "./icons/icon-192.png", tag: tag || undefined }); } catch (e) {}
  }
}
function myBetLegsByEvent() {
  const map = new Map();
  const seenSlip = new Set();
  for (const s of (MY_PENDING_SLIPS || [])) {
    if (s.status !== "pending") continue;
    seenSlip.add(s.id);
    for (const l of (s.user_legs || [])) {
      if (!l.event_id || (l.status && l.status !== "pending")) continue;
      if (!map.has(l.event_id)) map.set(l.event_id, []);
      map.get(l.event_id).push({ slipId: s.id, home: l.home, away: l.away, market: l.market, selection: l.selection, market_label: l.market_label });
    }
  }
  if (ME?.id) {
    for (const s of (USER_SLIPS || [])) {
      if (s.bot_id !== ME.id || s.status !== "pending" || seenSlip.has(s.id)) continue;
      for (const l of (s.legs || [])) {
        if (!l.event_id || (l.status && l.status !== "pending")) continue;
        if (!map.has(l.event_id)) map.set(l.event_id, []);
        map.get(l.event_id).push({ slipId: s.id, home: l.home, away: l.away, market: l.market, selection: l.selection, market_label: l.market_label });
      }
    }
  }
  return map;
}
function allNotifications() {
  const out = [];
  for (const g of (GOAL_NOTIFS || [])) {
    out.push({ ...g, unread: !NOTIF_SEEN_LOCAL.has(g.id) });
  }
  const localGoals = new Set((GOAL_NOTIFS || []).map(g => g.id));
  for (const r of (SB_NOTIFS || [])) {
    if (r.kind === "goal" || r.kind === "won" || r.kind === "lost" || r.kind === "system") {
      if (r.kind === "goal" && localGoals.has(r.post_key)) continue;
      const evId = r.kind === "goal" ? String(r.post_key || "").split(":")[1] || "" : "";
      out.push({
        id: r.kind === "goal" ? r.post_key : "sb:" + r.id, sbId: r.id, kind: r.kind,
        title: r.actor_name || "", body: r.preview || "", post_key: r.kind === "goal" ? "" : r.post_key,
        eventId: evId, espnId: evId.replace(/^espn-/, ""),
        unread: !r.read_at, created_at: r.created_at,
      });
      continue;
    }
    if (r.actor_id) rememberUser(r.actor_id, r.actor_color, r.actor_avatar);
    out.push({
      id: "sb:" + r.id, sbId: r.id, kind: r.kind,
      actorId: r.actor_id, actorName: r.actor_name || "Giocatore",
      actorAvatar: r.actor_avatar || "", actorColor: r.actor_color, isBot: false,
      post_key: r.post_key, cref: r.ref || "", emoji: r.emoji, preview: plainMentions(r.preview || ""),
      unread: !r.read_at, created_at: r.created_at,
    });
  }
  if (ME?.id) {
    const mine = ME.id + ":";
    for (const it of (SOCIAL || [])) {
      if (it.kind === "comment" && (String(it.post_key || "").startsWith(mine) || it.ref?.to_user === ME.id)) {
        const nid = "ai:" + it.id;
        out.push({
          id: nid, kind: it.parent_ref ? "reply" : "comment",
          actorId: it.bot_id, actorName: it.bot_name || authorName(it.bot_id), isBot: true,
          post_key: it.post_key, cref: "a:" + it.id, preview: plainMentions(it.text || ""),
          unread: !NOTIF_SEEN_LOCAL.has(nid), created_at: it.created_at,
        });
      } else if (it.kind === "status" && it.ref?.to_user === ME.id) {
        const nid = "ai:" + it.id;
        out.push({
          id: nid, kind: "mention",
          actorId: it.bot_id, actorName: it.bot_name || authorName(it.bot_id), isBot: true,
          post_key: it.post_key, preview: plainMentions(it.text || ""),
          unread: !NOTIF_SEEN_LOCAL.has(nid), created_at: it.created_at,
        });
      } else if (it.kind === "share" && String(it.post_key || "").startsWith(mine)) {
        const nid = "ai:" + it.id;
        out.push({
          id: nid, kind: "share",
          actorId: it.bot_id, actorName: it.bot_name || authorName(it.bot_id), isBot: true,
          post_key: it.post_key, preview: plainMentions(it.text || ""),
          unread: !NOTIF_SEEN_LOCAL.has(nid), created_at: it.created_at,
        });
      }
    }
  }
  if (ME?.id) {
    for (const f of AGENT_FOLLOWS) {
      if (f.target !== ME.id) continue;
      const nid = `af:${f.follower}`;
      out.push({ id: nid, kind: "follow", actorId: f.follower, actorName: authorName(f.follower), isBot: true,
        post_key: "", preview: f.why ? `Perché: ${f.why}` : "", unread: !NOTIF_SEEN_LOCAL.has(nid), created_at: f.at ? f.at + "Z" : "" });
    }
  }
  return out.sort((a, b) => (parseTS(b.created_at) || 0) - (parseTS(a.created_at) || 0));
}
function notifCopy(n) {
  if (n.kind === "goal") return { ic: "⚽", html: `<b>${esc(n.title)}</b>`, sub: n.body || "" };
  if (n.kind === "won") return { ic: "🏆", html: `<b>${esc(n.title || "Schedina vinta!")}</b>`, sub: n.body || "" };
  if (n.kind === "lost") return { ic: "❌", html: `<b>${esc(n.title || "Schedina persa")}</b>`, sub: n.body || "" };
  if (n.kind === "system") return { ic: "📣", html: `<b>${esc(n.title || "CombiBet")}</b>`, sub: n.body || "" };
  if (n.kind === "follow") return { ic: "👋", html: `<b>${esc(n.actorName || "Qualcuno")}</b> ha iniziato a seguirti`, sub: "" };
  const who = `<b>${esc(n.actorName || "Qualcuno")}</b>`;
  if (n.kind === "comment") return { ic: "💬", html: `${who} ha commentato il tuo post`, sub: n.preview || "" };
  if (n.kind === "reply") return { ic: "↪️", html: `${who} ha risposto al tuo commento`, sub: n.preview || "" };
  if (n.kind === "reaction") return { ic: NOTIF_EMOJI[n.emoji] || "🔥", html: `${who} ha reagito ${NOTIF_EMOJI[n.emoji] || "🔥"} al tuo post`, sub: "" };
  if (n.kind === "follow") return { ic: "👥", html: `${who} ha iniziato a seguirti`, sub: n.preview || "" };
  if (n.kind === "mention") return { ic: "📣", html: `${who} ti ha taggato`, sub: n.preview || "" };
  return { ic: "🔁", html: `${who} ha ricondiviso il tuo post`, sub: n.preview || "" };
}
function notifPlainText(n) {
  if (n.kind === "goal" || n.kind === "won" || n.kind === "lost" || n.kind === "system") return { title: n.title || "CombiBet", body: n.body || "" };
  const who = n.actorName || "Qualcuno";
  if (n.kind === "comment") return { title: `${who} ha commentato`, body: n.preview || "Nuovo commento sul tuo post" };
  if (n.kind === "reply") return { title: `${who} ti ha risposto`, body: n.preview || "Nuova risposta al tuo commento" };
  if (n.kind === "reaction") return { title: `${who} ha reagito ${NOTIF_EMOJI[n.emoji] || "🔥"}`, body: "Sul tuo post su CombiBet" };
  if (n.kind === "follow") return { title: `${who} ha iniziato a seguirti`, body: "Apri il suo profilo su CombiBet" };
  if (n.kind === "mention") return { title: `${who} ti ha taggato`, body: n.preview || "Apri per vedere" };
  return { title: `${who} ha ricondiviso il tuo post`, body: n.preview || "Apri per vedere" };
}
function showToast(n) {
  const stack = $("toastStack");
  if (!stack || !prefOn("combibet_toasts")) return;
  const cp = notifCopy(n);
  const el = document.createElement("button");
  el.type = "button";
  el.className = "toast";
  el.innerHTML = `<span class="n-ic">${cp.ic}</span><span class="n-body"><span>${cp.html}</span>${cp.sub ? `<span class="n-prev">${esc(cp.sub)}</span>` : ""}</span>`;
  el.onclick = () => { if (el.dataset.swiped) return; el.remove(); handleNotifClick(n); };
  stack.prepend(el);
  while (stack.children.length > 3) stack.lastElementChild.remove();
  let timer = setTimeout(() => dismissToast(el), 6500);
  // Trascinandolo a destra o a sinistra (o verso l'alto) l'avviso se ne va, come le notifiche del telefono
  let x0 = 0, y0 = 0, dx = 0, dy = 0, drag = false, pid = null;
  el.addEventListener("pointerdown", e => {
    pid = e.pointerId; x0 = e.clientX; y0 = e.clientY; dx = dy = 0; drag = false;
    clearTimeout(timer);
  });
  el.addEventListener("pointermove", e => {
    if (e.pointerId !== pid) return;
    dx = e.clientX - x0; dy = e.clientY - y0;
    if (!drag && (Math.abs(dx) > 8 || dy < -8)) { drag = true; el.classList.add("dragging"); try { el.setPointerCapture(pid); } catch (er) {} }
    if (!drag) return;
    const up = Math.min(0, dy);
    const horiz = Math.abs(dx) >= Math.abs(up);
    el.style.transform = horiz ? `translateX(${dx}px)` : `translateY(${up}px)`;
    el.style.opacity = String(Math.max(0.15, 1 - (horiz ? Math.abs(dx) / 220 : Math.abs(up) / 90)));
  });
  const end = e => {
    if (e.pointerId !== pid) return;
    pid = null;
    el.classList.remove("dragging");
    if (!drag) { timer = setTimeout(() => dismissToast(el), 4000); return; }
    el.dataset.swiped = "1";
    setTimeout(() => { delete el.dataset.swiped; }, 60);
    if (Math.abs(dx) > 70 || dy < -40) {
      dismissToast(el, Math.abs(dx) >= Math.abs(Math.min(0, dy)) ? (dx > 0 ? "right" : "left") : "up");
    } else {
      el.style.transform = ""; el.style.opacity = "";
      timer = setTimeout(() => dismissToast(el), 4000);
    }
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
}
function dismissToast(el, dir = "up") {
  if (!el?.isConnected || el.classList.contains("out")) return;
  el.classList.add("out");
  el.style.transform = dir === "right" ? "translateX(120%)" : dir === "left" ? "translateX(-120%)" : "translateY(-140%)";
  el.style.opacity = "0";
  setTimeout(() => el.remove(), 220);
}
// Come sui social: aprendo la campanella il pallino rosso sparisce; nell'elenco le notifiche non lette
// restano evidenziate finche' non le apri o premi "Segna lette".
let NOTIF_BELL_AT = 0;
try { NOTIF_BELL_AT = Number(localStorage.getItem("cb_notif_bell_at") || 0) || 0; } catch (e) {}
function markBellSeen() {
  NOTIF_BELL_AT = Date.now();
  try { localStorage.setItem("cb_notif_bell_at", String(NOTIF_BELL_AT)); } catch (e) {}
  renderNotifBadge();
}
function renderNotifBadge() {
  const badge = $("notifBadge");
  if (!badge) return;
  const unread = allNotifications().filter(x => x.unread && ts0(x.created_at) > NOTIF_BELL_AT).length;
  badge.textContent = unread > 99 ? "99+" : String(unread);
  badge.hidden = unread === 0;
}
function renderNotifPerm() {
  const box = $("notifPermBox");
  if (!box) return;
  const show = (txt, btn = "", cls = "primary") => {
    box.hidden = false;
    box.innerHTML = `<span>${txt}</span>${btn ? `<button type="button" class="btn sm ${cls}" id="notifPushToggle">${btn}</button>` : ""}`;
    if ($("notifPushToggle")) $("notifPushToggle").onclick = () => (ME ? toggleDeviceNotify() : swapOverlay(closeNotifModal, () => openAuthModal("login")));
  };
  if (!IS_NATIVE_APP && !pushSupported()) {
    // Su iPhone da Safari lo spiega gia' la voce fissa "Aggiungi alla schermata Home".
    const hint = appPromoPlatform() === "ios" ? "" : iosNotifyHint();
    if (hint) show(`📲 ${hint}`); else box.hidden = true;
    return;
  }
  if (!ME) { show("🔔 Accedi per ricevere gli avvisi su gol, vincite, commenti e reazioni anche ad app chiusa", "Accedi"); return; }
  // avvisi gia' attivi: niente riquadro (si gestiscono da Impostazioni → Avvisi)
  if (PUSH_ON) { box.hidden = true; box.innerHTML = ""; return; }
  if (!IS_NATIVE_APP && Notification.permission === "denied") {
    show(isAppleMobile() ? "Notifiche bloccate: abilitale da Impostazioni → Notifiche → CombiBet"
                         : "Notifiche bloccate: consentile per questo sito dalle impostazioni del browser (icona accanto all'indirizzo), poi riprova", "Riprova");
    return;
  }
  if (NATIVE_PUSH && nativePushPerm() === "denied") {
    show("🔕 Le notifiche di CombiBet sono bloccate sul telefono: consentile dalle impostazioni", "Apri impostazioni");
    $("notifPushToggle").onclick = () => window.CombiBetNative.openNotifSettings?.();
    return;
  }
  show(IS_NATIVE_APP && !NATIVE_PUSH ? "🔔 Ricevi gli avvisi anche ad app chiusa: si attivano con un tocco tramite Chrome"
                     : "🔔 Ricevi gli avvisi anche ad app chiusa: gol, vincite, commenti e reazioni", "Attiva avvisi");
}

/* Voce fissa nelle notifiche per chi usa CombiBet dal browser del telefono: "scarica l'app".
   Sparisce dentro l'app, dopo aver scaricato l'APK / installato l'app, o se il browser vede l'app Android gia' installata. */
const APP_GOT_KEY = "combibet_app_got";
const APK_URL = "https://github.com/BastonCodeBro/schedine-demo/releases/download/app-latest/CombiBet.apk";
let relatedAppInstalled = false;
function runningInApp() {
  return IS_NATIVE_APP || navigator.standalone === true || !!window.matchMedia?.("(display-mode: standalone)").matches;
}
function markAppGot() {
  try { localStorage.setItem(APP_GOT_KEY, String(Date.now())); } catch (e) {}
}
function appPromoPlatform() {
  if (runningInApp() || relatedAppInstalled) return "";
  try { if (localStorage.getItem(APP_GOT_KEY)) return ""; } catch (e) {}
  if (isAppleMobile()) return "ios";
  if (/Android/i.test(navigator.userAgent || "")) return "android";
  return "";
}
function renderNotifAppPromo() {
  const box = $("notifAppBox");
  if (!box) return;
  const p = appPromoPlatform();
  box.hidden = !p;
  if (!p) { box.innerHTML = ""; return; }
  box.innerHTML = p === "android"
    ? `<div class="n-item n-app"><span class="n-ic">📲</span><span class="n-body">
        <b>Scarica l'app CombiBet per Android</b>
        <span class="n-app-txt">Si apre con un tocco dalla schermata Home, con avvisi e condivisione diretta su WhatsApp.</span>
        <span class="n-app-act"><a class="btn sm primary" id="notifApkBtn" href="${APK_URL}" target="_blank" rel="noopener noreferrer">Scarica l'app</a>
        <button type="button" class="btn sm ghost" id="notifAppHow">Come si installa</button></span></span></div>`
    : `<div class="n-item n-app"><span class="n-ic">📲</span><span class="n-body">
        <b>Scarica l'app CombiBet su iPhone</b>
        <span class="n-app-txt">In Safari tocca <b>Condividi</b> (quadrato con freccia in su) → <b>Aggiungi a schermata Home</b>, poi apri CombiBet dall'icona: lì arrivano anche gli avvisi.</span>
        <span class="n-app-act"><button type="button" class="btn sm primary" id="notifAppDone">Fatto, l'ho aggiunta</button></span></span></div>`;
  if ($("notifApkBtn")) $("notifApkBtn").onclick = () => { markAppGot(); setTimeout(renderNotifModal, 400); };
  if ($("notifAppHow")) $("notifAppHow").onclick = () => swapOverlay(closeNotifModal, openAppModal);
  if ($("notifAppDone")) $("notifAppDone").onclick = () => { markAppGot(); renderNotifModal(); renderOpenAppBar(); };
}
/* Chi ha l'app e apre CombiBet dal browser del telefono viene riportato nell'app, sulla stessa pagina.
   Android: link combibet://open (se l'app manca o e' vecchia, Chrome torna qui con ?web=1).
   iPhone: Safari non puo' aprire l'app della Home, quindi solo un promemoria. */
const OPENAPP_HIDE_KEY = "combibet_openapp_hide";
const OPENAPP_TRIED_KEY = "combibet_openapp_tried";
const LANDED_FROM_LOGIN = /[?&](code|error_description)=/.test(location.search);
const LANDED_WEB_FALLBACK = new URLSearchParams(location.search).has("web");
if (LANDED_WEB_FALLBACK) {
  // l'app non si e' aperta: per questa visita si resta sul sito senza chiederlo di nuovo
  try { sessionStorage.setItem(OPENAPP_HIDE_KEY, "1"); } catch (e) {}
  const u = new URL(location.href); u.searchParams.delete("web");
  history.replaceState(history.state, "", u.pathname + u.search + u.hash);
}
function openAppIntentUrl() {
  const here = new URL(location.href);
  here.searchParams.delete("web");
  const fallback = new URL(here.href); fallback.searchParams.set("web", "1");
  const u = here.pathname + here.search + here.hash;
  return `intent://open?u=${encodeURIComponent(u)}#Intent;scheme=combibet;package=com.bastoncodebro.combibet;`
       + `S.browser_fallback_url=${encodeURIComponent(fallback.href)};end`;
}
function hideOpenAppBar() {
  try { sessionStorage.setItem(OPENAPP_HIDE_KEY, "1"); } catch (e) {}
  if ($("openAppBar")) $("openAppBar").hidden = true;
}
function renderOpenAppBar(autoOpen = false) {
  const bar = $("openAppBar");
  if (!bar || runningInApp() || LANDED_FROM_LOGIN || PUSH_LINK_CODE) return;
  try { if (sessionStorage.getItem(OPENAPP_HIDE_KEY)) return; } catch (e) {}
  let got = false;
  try { got = !!localStorage.getItem(APP_GOT_KEY); } catch (e) {}
  const android = /Android/i.test(navigator.userAgent || "");
  if (android && (relatedAppInstalled || got)) {
    bar.innerHTML = `<span class="oa-txt">📲 Hai l'app CombiBet: continua da lì</span>
      <a class="btn sm primary" id="openAppGo" href="${esc(openAppIntentUrl())}">Apri nell'app</a>
      <button type="button" class="oa-x" id="openAppX" aria-label="Resta sul sito">×</button>`;
    $("openAppGo").onclick = () => { $("openAppGo").href = openAppIntentUrl(); };
    bar.hidden = false;
    // apertura automatica una volta per visita, solo quando il telefono conferma che l'app c'e'
    if (autoOpen && relatedAppInstalled) {
      let tried = true;
      try { tried = !!sessionStorage.getItem(OPENAPP_TRIED_KEY); sessionStorage.setItem(OPENAPP_TRIED_KEY, "1"); } catch (e) {}
      if (!tried) location.href = openAppIntentUrl();
    }
  } else if (isAppleMobile() && got) {
    bar.innerHTML = `<span class="oa-txt">📲 Hai CombiBet sulla schermata Home: aprila dall'icona per avere avvisi e schermo intero.</span>
      <button type="button" class="oa-x" id="openAppX" aria-label="Chiudi">×</button>`;
    bar.hidden = false;
  } else {
    bar.hidden = true;
    return;
  }
  $("openAppX").onclick = hideOpenAppBar;
}
renderOpenAppBar();
if (navigator.getInstalledRelatedApps && !runningInApp()) {
  navigator.getInstalledRelatedApps().then(apps => {
    if (apps && apps.length) { relatedAppInstalled = true; renderNotifAppPromo(); renderOpenAppBar(true); }
  }).catch(() => {});
}

function renderNotifModal() {
  const flt = $("notifFilters"), list = $("notifList"), readBtn = $("notifReadAll");
  if (!flt || !list) return;
  renderNotifAppPromo();
  renderNotifPerm();
  const all = allNotifications();
  if (readBtn) { readBtn.hidden = !all.length; readBtn.disabled = !all.some(x => x.unread); }
  flt.innerHTML = [["", "Tutte"], ["goal", "⚽ Gol"], ["comment", "💬 Commenti"], ["reaction", "🔥 Reazioni"], ["follow", "👥 Seguaci"]]
    .map(([v, l]) => `<button type="button" class="seg ${notifFilter === v ? "on" : ""}" data-nf="${v}">${l}</button>`).join("");
  flt.querySelectorAll("[data-nf]").forEach(b => b.onclick = () => { notifFilter = b.dataset.nf; renderNotifModal(); });

  const rows = all.filter(x => {
    if (!notifFilter) return true;
    if (notifFilter === "goal") return x.kind === "goal";
    if (notifFilter === "comment") return x.kind === "comment" || x.kind === "reply" || x.kind === "mention";
    if (notifFilter === "follow") return x.kind === "follow";
    if (notifFilter === "reaction") return x.kind === "reaction" || x.kind === "share";
    return true;
  });
  if (!rows.length) {
    const emptyMsg = !ME && notifFilter !== "goal"
      ? "Accedi per ricevere notifiche su commenti, reazioni e gol nelle tue schedine."
      : "Nessuna notifica qui per ora.";
    list.innerHTML = `<div class="empty" style="padding:22px 10px">${emptyMsg}</div>`;
    return;
  }
  list.innerHTML = rows.map((n, idx) => {
    const cp = notifCopy(n);
    const av = n.kind === "goal" || !n.actorId
      ? `<span class="n-ic">${cp.ic}</span>`
      : avatarHTML(n.actorId, n.actorName, n.isBot ? col(n.actorId) : safeColor(n.actorColor), { cls: "mini", av: n.isBot ? null : n.actorAvatar });
    return `<button type="button" class="n-item ${n.unread ? "unread" : ""}" data-nidx="${idx}">
      ${av}
      <span class="n-body"><span>${cp.html}</span>${cp.sub ? `<span class="n-prev">${esc(cp.sub)}</span>` : ""}<span class="n-time">${esc(ago(n.created_at))}</span></span>
      ${n.unread ? '<span class="n-dot" aria-label="Non letta"></span>' : ""}
    </button>`;
  }).join("");
  list.querySelectorAll(".n-item").forEach(btn => btn.onclick = () => handleNotifClick(rows[Number(btn.dataset.nidx)]));
}
async function markOneNotifRead(n) {
  if (!n || !n.unread) return;
  if (n.sbId) {
    const row = SB_NOTIFS.find(x => x.id === n.sbId);
    if (row && !row.read_at) row.read_at = new Date().toISOString();
    renderNotifBadge();
    const tok = await ensureSession();
    if (tok) {
      fetch(`${SB_URL}/rest/v1/user_notifications?id=eq.${encodeURIComponent(n.sbId)}`, {
        method: "PATCH", headers: { ...sbHeaders(tok), "Content-Type": "application/json" },
        body: JSON.stringify({ read_at: new Date().toISOString() }),
      }).catch(() => {});
    }
  } else {
    NOTIF_SEEN_LOCAL.add(n.id);
    saveNotifSeen();
    renderNotifBadge();
  }
}
async function markAllNotifsRead() {
  for (const n of allNotifications()) {
    if (!n.sbId) NOTIF_SEEN_LOCAL.add(n.id);
  }
  saveNotifSeen();
  const nowIso = new Date().toISOString();
  for (const r of SB_NOTIFS) if (!r.read_at) r.read_at = nowIso;
  renderNotifBadge();
  renderNotifModal();
  if (ME?.id) {
    const tok = await ensureSession();
    if (tok) {
      fetch(`${SB_URL}/rest/v1/user_notifications?user_id=eq.${encodeURIComponent(ME.id)}&read_at=is.null`, {
        method: "PATCH", headers: { ...sbHeaders(tok), "Content-Type": "application/json" },
        body: JSON.stringify({ read_at: nowIso }),
      }).catch(() => {});
    }
  }
}
async function handleNotifClick(n) {
  if (!n) return;
  await markOneNotifRead(n);
  if (n.kind === "system") { renderNotifBadge(); return; }  // avviso dalla dashboard: basta leggerlo
  const modalOpen = $("notifModal") && !$("notifModal").hidden;
  if (n.kind === "goal") {
    if (modalOpen) swapOverlay(closeNotifModal, () => openMatchModal(n.eventId, n.espnId, null, "live"));
    else openMatchModal(n.eventId, n.espnId, null, "live");
    return;
  }
  if (n.kind === "follow") {
    if (modalOpen) closeNotifModal();
    if (isBotId(n.actorId)) openDrawer(n.actorId); else openUserDrawer(n.actorId);
    return;
  }
  // Post, commento, risposta, tag, reazione, condivisione, schedina chiusa: si apre proprio quel post
  // (anche se non e' piu' nel feed) e si arriva al commento che ha fatto partire la notifica
  if (n.post_key && n.post_key !== "system") {
    const open = () => openPostModal(n.post_key, n.cref || "");
    if (modalOpen) swapOverlay(closeNotifModal, open); else open();
    return;
  }
  if (modalOpen) closeNotifModal();
  if (ME?.id) openUserDrawer(ME.id);
}

/* ---------- Un post aperto da solo (dalle notifiche): intero, con tutti i commenti, fino al commento giusto ---------- */
let POST_MODAL_KEY = "", POST_MODAL_REF = "";
async function ensurePostLoaded(key) {
  const k = String(key || "");
  const h = { headers: sbHeaders(), cache: "no-store" };
  const getJ = u => fetch(`${SB_URL}/rest/v1/${u}`, h).then(r => r.ok ? r.json() : []).catch(() => []);
  const jobs = [];
  if (!resolvePost(k)) {
    let m;
    if ((m = k.match(/^([0-9a-f-]{36}):p(\d+)$/))) {
      jobs.push(getJ(`user_posts?id=eq.${m[2]}&select=*,profiles(username,avatar,color)`).then(rows => {
        const p = (rows || []).find(x => x.profiles);
        if (p && !UPOSTS.some(x => x.id === p.id)) { rememberUser(p.user_id, p.profiles.color, p.profiles.avatar); UPOSTS.push(p); }
      }));
    } else if ((m = k.match(/^([0-9a-f-]{36}):(\d+)$/))) {
      jobs.push(getJ(`user_slips?id=eq.${m[2]}&select=*,user_legs(*),profiles(username,avatar,color)`).then(rows => {
        const x = (rows || []).find(r => r.profiles);
        if (x) { rememberUser(x.user_id, x.profiles.color, x.profiles.avatar); USER_SLIPS.push(normUserSlip(x, { id: x.user_id, username: x.profiles.username })); }
      }));
    } else if ((m = k.match(/^([a-z]{2,12}):(\d+)$/))) {
      jobs.push(api("api/bot?id=" + encodeURIComponent(m[1])).then(d => {
        const sl = (d?.slips || []).find(x => Number(x.id) === Number(m[2]));
        if (sl) { sl.bot_id = sl.bot_id || m[1]; sl.bot_name = sl.bot_name || d?.bot?.name || authorName(m[1]); ALLSLIPS = [...(ALLSLIPS || []), sl]; }
      }).catch(() => {}));
    } else if (k.startsWith("st:") || k.startsWith("upd:")) {
      jobs.push(loadSocial().catch(() => {}));
    }
  }
  // tutta la discussione, anche i commenti piu' vecchi di quelli caricati nel feed
  jobs.push(getJ(`social_comments?post_key=eq.${encodeURIComponent(k)}&select=*&order=id.asc&limit=300`).then(rows => {
    if (!Array.isArray(rows)) return;
    const have = new Set(UCOMMENTS.map(c => String(c.id)));
    for (const c of rows) {
      rememberUser(c.user_id, c.color, c.avatar);
      if (!have.has(String(c.id))) UCOMMENTS.push(c);
    }
  }));
  await Promise.all(jobs);
  return Boolean(resolvePost(k));
}
function singlePostHTML(key) {
  const res = resolvePost(key);
  if (!res) return "";
  const evMap = playableEvents();
  if (res.kind === "audio") return audioPostHTML(res.post, evMap);
  if (res.kind === "upost") return upostHTML(res.post);
  if (res.kind === "status") return statusHTML(res.it);
  if (res.kind === "update") return updateHTML(res.it);
  return slipHTML(res.slip, false, evMap);
}
function renderPostModal(scroll = true) {
  const box = $("postBody");
  if (!box) return;
  const h = singlePostHTML(POST_MODAL_KEY);
  box.innerHTML = h || `<div class="card empty">Questo post non è più disponibile.</div>`;
  wireDossierButtons(box);
  wireAudioPosts(box);
  if (!scroll) return;
  const target = POST_MODAL_REF ? [...box.querySelectorAll(".cmt")].find(el => el.dataset.ref === POST_MODAL_REF) : null;
  if (target) {
    target.classList.add("cmt-hl");
    setTimeout(() => target.scrollIntoView({ block: "center", behavior: "smooth" }), 80);
    setTimeout(() => target.classList.remove("cmt-hl"), 4500);
  }
}
async function openPostModal(key, ref = "") {
  if (!$("postModal")) return;
  const k = String(key || "");
  POST_MODAL_KEY = k; POST_MODAL_REF = String(ref || "");
  OPEN_THREADS.add(k);
  if ($("postModal").hidden) overlayOpened();
  $("postModal").hidden = false;
  document.body.classList.add("lock");
  if (resolvePost(k)) renderPostModal(false); else $("postBody").innerHTML = `<div class="card empty">Carico il post…</div>`;
  await ensurePostLoaded(k);
  if ($("postModal").hidden || POST_MODAL_KEY !== k) return;
  renderPostModal(true);
}
function closePostModal(fromPop = false) {
  if (!$("postModal") || $("postModal").hidden) return;
  $("postModal").hidden = true;
  POST_MODAL_KEY = ""; POST_MODAL_REF = "";
  if (!drawerBot && !mmState && $("authModal").hidden && $("appModal").hidden && (!$("notifModal") || $("notifModal").hidden) && (!$("peopleModal") || $("peopleModal").hidden)) {
    document.body.classList.remove("lock");
  }
  if (fromPop !== true) overlayClosed();
}
if ($("postClose")) $("postClose").onclick = () => closePostModal();
if ($("postModal")) $("postModal").onclick = e => { if (e.target === $("postModal")) closePostModal(); };
/** Apre la notifica col numero indicato (tocco sull'avviso del telefono o del browser). */
async function openNotifById(nid) {
  if (!ME) { openNotifModal(); return; }
  await loadNotifications();
  const n = allNotifications().find(x => String(x.sbId || "") === String(nid));
  if (n) handleNotifClick(n); else openNotifModal();
}
async function loadNotifications() {
  if (!ME?.id || !AUTH) { SB_NOTIFS = []; renderNotifBadge(); return; }
  const tok = await ensureSession();
  if (!tok) return;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/user_notifications?select=*&order=id.desc&limit=60`,
      { headers: sbHeaders(tok), cache: "no-store" });
    if (r.ok) {
      const rows = await r.json();
      if (Array.isArray(rows)) SB_NOTIFS = rows;
    }
  } catch (e) {}
  const all = allNotifications();
  if (!notifBooted) {
    for (const n of all) NOTIF_TOASTED.add(n.id);
    notifBooted = true;
  } else {
    let money = false;
    for (const n of all) {
      if (!n.unread || NOTIF_TOASTED.has(n.id)) continue;
      NOTIF_TOASTED.add(n.id);
      if (n.kind === "won" || n.kind === "lost") money = true;
      showToast(n);
      const txt = notifPlainText(n);
      sendBrowserNotif(txt.title, txt.body, n.id);
    }
    // schedina vinta o persa: saldo aggiornato subito
    if (money) loadMe().then(() => { renderSlipBox(); loadLeaderboard(); });
  }
  renderNotifBadge();
  if ($("notifModal") && !$("notifModal").hidden) renderNotifModal();
}
function openNotifModal() {
  if (!$("notifModal")) return;
  if ($("notifModal").hidden) overlayOpened();
  $("notifModal").hidden = false;
  document.body.classList.add("lock");
  markBellSeen();
  renderNotifModal();
  if (ME) loadNotifications();
}
function closeNotifModal(fromPop = false) {
  if (!$("notifModal") || $("notifModal").hidden) return;
  $("notifModal").hidden = true;
  if (!drawerBot && !mmState && $("authModal").hidden && $("appModal").hidden && (!$("postModal") || $("postModal").hidden) && (!$("peopleModal") || $("peopleModal").hidden)) {
    document.body.classList.remove("lock");
  }
  if (fromPop !== true) overlayClosed();
}
if ($("openNotifModal")) $("openNotifModal").onclick = openNotifModal;
if ($("notifClose")) $("notifClose").onclick = () => closeNotifModal();
if ($("notifReadAll")) $("notifReadAll").onclick = markAllNotifsRead;
if ($("notifModal")) $("notifModal").onclick = e => { if (e.target === $("notifModal")) closeNotifModal(); };
renderNotifBadge();

/* ---------- Cerca persone e agenti ---------- */
function peopleCandidates() {
  const byId = new Map();
  for (const b of (S?.bots || [])) {
    byId.set(b.id, {
      kind: "bot", id: b.id, name: b.name, nick: b.nick || "Agente IA",
      bio: AGENT_BIO[b.id] || "", equity: Number(liveBot(b).bankroll ?? b.equity ?? 0), n: b.n || 0, c: col(b.id), avatar: "",
    });
  }
  for (const u of [...(USERS || []), ...(peopleRemote || [])]) {
    if (!u || !u.id) continue;
    rememberUser(u.id, u.color, u.avatar);
    if (byId.has(u.id)) continue;
    byId.set(u.id, {
      kind: "user", id: u.id, name: u.username || "Giocatore", nick: "Giocatore",
      bio: u.bio || "", equity: Number(u.bankroll ?? u.equity ?? 0), n: u.n || 0, c: safeColor(u.color), avatar: u.avatar || "",
    });
  }
  return [...byId.values()];
}
function renderPeopleResults() {
  const fltBox = $("peopleFilters"), listBox = $("peopleList");
  if (!fltBox || !listBox) return;
  fltBox.innerHTML = [["", "Tutti"], ["user", "Persone"], ["bot", "Agenti IA"], ["follow", "Seguiti"]]
    .map(([v, l]) => `<button type="button" class="seg ${peopleFilter === v ? "on" : ""}" data-pf="${v}">${l}</button>`).join("");
  fltBox.querySelectorAll("[data-pf]").forEach(b => b.onclick = () => { peopleFilter = b.dataset.pf; renderPeopleResults(); });

  const q = peopleQuery.trim().toLowerCase();
  const rows = peopleCandidates().filter(r => {
    if (peopleFilter === "user" && r.kind !== "user") return false;
    if (peopleFilter === "bot" && r.kind !== "bot") return false;
    if (peopleFilter === "follow" && !FOLLOW.has(r.id)) return false;
    if (q && !`${r.name} ${r.nick} ${r.bio}`.toLowerCase().includes(q)) return false;
    return true;
  }).sort((a, b) => {
    if (q) {
      const an = a.name.toLowerCase(), bn = b.name.toLowerCase();
      const as = an === q ? 0 : an.startsWith(q) ? 1 : an.includes(q) ? 2 : 3;
      const bs = bn === q ? 0 : bn.startsWith(q) ? 1 : bn.includes(q) ? 2 : 3;
      if (as !== bs) return as - bs;
    }
    return (b.equity - a.equity) || (b.n - a.n);
  }).slice(0, 40);

  if (!rows.length) {
    listBox.innerHTML = `<div class="empty" style="padding:20px 10px">${q ? `Nessuna persona trovata per "${esc(peopleQuery.trim())}".` : peopleFilter === "follow" ? "Non segui ancora nessuno." : "Nessun risultato disponibile."}</div>`;
    return;
  }
  listBox.innerHTML = rows.map(r => {
    const isMe = Boolean(ME && r.id === ME.id), fol = FOLLOW.has(r.id);
    const sub = r.bio ? r.bio : `${r.kind === "bot" ? r.nick : "Giocatore"} · ${eur(r.equity)} · ${r.n || 0} ${(r.n || 0) === 1 ? "schedina" : "schedine"}`;
    return `<div class="p-row" style="--c:${r.c}">
      <button type="button" class="p-main" data-p-kind="${r.kind}" data-p-id="${esc(r.id)}">
        ${avatarHTML(r.id, r.name, r.c, { cls: "mini", av: r.avatar })}
        <span class="p-info">
          <span class="p-name"><span class="p-nm">${esc(r.name)}</span><span class="badge-type ${r.kind}">${r.kind === "bot" ? "Agente IA" : "Persona"}</span>${isMe ? `<span class="badge-type me">Tu</span>` : ""}</span>
          <span class="p-sub">${esc(sub)}</span>
        </span>
      </button>
      ${!isMe ? `<button type="button" class="btn sm agc-follow ${fol ? "on" : ""}" data-p-fol="${esc(r.id)}" aria-pressed="${fol}">${fol ? "Segui già" : "Segui"}</button>` : ""}
    </div>`;
  }).join("");
  listBox.querySelectorAll(".p-main").forEach(btn => btn.onclick = () => {
    const kind = btn.dataset.pKind, id = btn.dataset.pId;
    swapOverlay(closePeopleModal, () => openPlayer(kind, id));
  });
  listBox.querySelectorAll("[data-p-fol]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    toggleFollow(btn.dataset.pFol);
    renderPeopleResults();
  });
}
async function searchPeopleRemote(q) {
  const clean = String(q || "").replace(/[%*,()]/g, "").trim();
  if (clean.length < 2) { peopleRemote = []; renderPeopleResults(); return; }
  const seq = ++peopleSeq;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/leaderboard_users?username=ilike.*${encodeURIComponent(clean)}*&select=*&order=equity.desc&limit=30`,
      { headers: sbHeaders(), cache: "no-store" });
    if (!r.ok || seq !== peopleSeq) return;
    const data = await r.json();
    if (Array.isArray(data) && seq === peopleSeq) { peopleRemote = data; renderPeopleResults(); }
  } catch (e) {}
}
function openPeopleModal() {
  if (!$("peopleModal")) return;
  if ($("peopleModal").hidden) overlayOpened();
  $("peopleModal").hidden = false;
  document.body.classList.add("lock");
  if ($("peopleInput")) $("peopleInput").value = peopleQuery;
  renderPeopleResults();
  if (!USERS.length) loadLeaderboard().then(renderPeopleResults);
  setTimeout(() => $("peopleInput")?.focus(), 0);
}
function closePeopleModal(fromPop = false) {
  if (!$("peopleModal") || $("peopleModal").hidden) return;
  $("peopleModal").hidden = true;
  if (!drawerBot && !mmState && $("authModal").hidden && $("appModal").hidden && (!$("postModal") || $("postModal").hidden)) {
    document.body.classList.remove("lock");
  }
  if (fromPop !== true) overlayClosed();
}
if ($("openPeopleModal")) $("openPeopleModal").onclick = openPeopleModal;
if ($("peopleClose")) $("peopleClose").onclick = () => closePeopleModal();
if ($("peopleModal")) $("peopleModal").onclick = e => { if (e.target === $("peopleModal")) closePeopleModal(); };
if ($("peopleInput")) $("peopleInput").oninput = e => {
  peopleQuery = e.target.value;
  renderPeopleResults();
  clearTimeout(peopleTimer);
  peopleTimer = setTimeout(() => searchPeopleRemote(peopleQuery), 220);
};

/* ---------- PWA, App Modal e Deep Link ---------- */
let deferredInstallPrompt = null;
const isStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true || IS_NATIVE_APP;

function renderPwaInstallBox() {
  const box = $("pwaInstallBox");
  if (!box) return;
  if (isStandalone()) {
    box.innerHTML = `<div class="msg ok">CombiBet è già installata su questo dispositivo.</div>`;
    return;
  }
  if (deferredInstallPrompt) {
    box.innerHTML = `<div class="app-actions"><button type="button" class="btn primary" id="pwaInstallBtn">Installa CombiBet ora</button></div>`;
    $("pwaInstallBtn").onclick = async () => {
      try {
        await deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
      } catch (e) {}
      deferredInstallPrompt = null;
      renderPwaInstallBox();
    };
    return;
  }
  const isiOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || "");
  if (isiOS) {
    box.innerHTML = `<ol class="app-steps">
      <li>Apri questo sito con <b>Safari</b> su iPhone o iPad.</li>
      <li>Tocca l'icona <b>Condividi</b> (quadrato con freccia in su) e scegli <b>Aggiungi a schermata Home</b>.</li>
    </ol>`;
    return;
  }
  box.innerHTML = `<ol class="app-steps">
    <li>Su <b>PC (Chrome o Edge)</b>: clicca l'icona <b>Installa</b> nella barra degli indirizzi in alto a destra oppure <b>Menu (⋮) → Installa CombiBet</b>.</li>
    <li>Su <b>Android (Chrome/Edge)</b>: tocca <b>Menu (⋮) → Aggiungi a schermata Home / Installa app</b>, oppure scarica l'<b>APK</b> qui sotto.</li>
  </ol>`;
}

/* ---------- Impostazioni ---------- */
function renderSettingsAccount() {
  const el = $("setAccountBody");
  if (!el) return;
  el.innerHTML = ME
    ? `<div style="display:grid;gap:8px">
        <button type="button" class="set-row" id="setProfileBtn"><span>✏️ Modifica profilo, foto e bio</span><span aria-hidden="true">›</span></button>
        <button type="button" class="set-row danger" id="setLogoutBtn"><span>Esci dall'account</span></button></div>`
    : `<button type="button" class="set-row" id="setLoginBtn"><span>Accedi o registrati</span><span aria-hidden="true">›</span></button>`;
  if ($("setProfileBtn")) $("setProfileBtn").onclick = () => swapOverlay(closeSettings, openProfileEditor);
  if ($("setLogoutBtn")) $("setLogoutBtn").onclick = () => { closeSettings(); doLogout(); };
  if ($("setLoginBtn")) $("setLoginBtn").onclick = () => swapOverlay(closeSettings, () => openAuthModal("login"));
}
/* ---------- Impostazioni: avvisi per tipo e preferenze di gioco ---------- */
let NOTIF_PREFS = {};
const PREF_ROWS = [["goal", "⚽ Gol nelle mie schedine"], ["result", "🏆 Schedine vinte o perse"], ["comment", "💬 Commenti e risposte"],
  ["reaction", "🔥 Reazioni e condivisioni"], ["follow", "👋 Nuovi seguaci"], ["system", "📣 Annunci di CombiBet"]];
async function loadNotifPrefs() {
  if (!ME) { NOTIF_PREFS = {}; return; }
  try { const tok = await ensureSession(); NOTIF_PREFS = (await sbRpc("get_my_notif_prefs", {}, tok)) || {}; } catch (e) {}
}
const togHTML = (id, label, on, note = "", extra = "") =>
  `<label class="set-tog ${extra}"><span>${label}${note ? `<small>${note}</small>` : ""}</span><input type="checkbox" id="${id}" ${on ? "checked" : ""}></label>`;
function renderSettingsPush() {
  const el = $("setPushBody");
  if (!el) return;
  if (!ME) {
    el.innerHTML = `<button type="button" class="set-row" id="setPushLogin"><span>🔔 Accedi per ricevere gli avvisi</span><span aria-hidden="true">›</span></button>`;
    $("setPushLogin").onclick = () => swapOverlay(closeSettings, () => openAuthModal("login"));
    return;
  }
  const canPush = IS_NATIVE_APP || pushSupported();
  const devNote = !canPush ? (iosNotifyHint() || "Questo browser non può ricevere avvisi: prova con Chrome, Edge, Firefox o Safari aggiornati.")
    : IS_NATIVE_APP && !NATIVE_PUSH && !PUSH_ON ? "Si attivano con un tocco tramite Chrome, anche ad app chiusa"
    : NATIVE_PUSH && !PUSH_ON && nativePushPerm() === "denied" ? "Bloccate nelle impostazioni del telefono: tocca per consentirle"
    : PUSH_ON ? "Arrivano anche ad app chiusa" : "Gol, vincite, commenti e reazioni anche ad app chiusa";
  el.innerHTML = togHTML("setPushDev", `🔔 Avvisi su questo ${/Android|iPhone|iPad/i.test(navigator.userAgent || "") ? "telefono" : "dispositivo"}`, PUSH_ON, devNote)
    + `<p class="set-note">Quali avvisi ricevere (restano comunque tutti nell'elenco delle notifiche):</p>`
    + PREF_ROWS.map(([k, l]) => togHTML(`setPref_${k}`, l, NOTIF_PREFS[k] !== false, "", "sub")).join("")
    + togHTML("setToasts", "💬 Avvisi a comparsa dentro l'app", prefOn("combibet_toasts"), "Il riquadro che compare in basso mentre usi CombiBet");
  const dev = $("setPushDev");
  dev.disabled = !canPush;
  dev.onchange = async () => { dev.disabled = true; await toggleDeviceNotify(); renderSettingsPush(); };
  for (const [k] of PREF_ROWS) {
    $(`setPref_${k}`).onchange = async e => {
      const prev = { ...NOTIF_PREFS };
      NOTIF_PREFS[k] = e.target.checked;
      try { const tok = await ensureSession(); NOTIF_PREFS = (await sbRpc("set_my_notif_prefs", { p_prefs: NOTIF_PREFS }, tok)) || NOTIF_PREFS; }
      catch (err) { NOTIF_PREFS = prev; e.target.checked = prev[k] !== false; alert(err.message || "Non salvato, riprova."); }
    };
  }
  $("setToasts").onchange = e => prefSet("combibet_toasts", e.target.checked);
}
function renderSettingsPlay() {
  const el = $("setPlayBody");
  if (!el) return;
  const cur = String(stakeVal || "10");
  el.innerHTML = `<div class="set-stake"><span>💶 Importo proposto per ogni schedina</span>
      ${["5", "10", "20", "50", "100"].map(v => `<button type="button" class="seg ${cur === v ? "on" : ""}" data-def-stake="${v}">${v} €</button>`).join("")}</div>`
    + togHTML("setConfirm", "✋ Chiedi conferma prima di giocare", prefOn("combibet_confirm_play", false), "Evita di giocare una schedina per sbaglio")
    + togHTML("setStoriesAuto", "▶️ Storie: passa da sola alla successiva", prefOn("combibet_story_auto"), "Se la spegni, le storie avanzano solo toccando");
  el.querySelectorAll("[data-def-stake]").forEach(b => b.onclick = () => {
    stakeVal = b.dataset.defStake;
    try { localStorage.setItem("combibet_default_stake", stakeVal); } catch (e) {}
    renderSettingsPlay(); renderSlipBox();
  });
  $("setConfirm").onchange = e => prefSet("combibet_confirm_play", e.target.checked);
  $("setStoriesAuto").onchange = e => prefSet("combibet_story_auto", e.target.checked);
}
function openSettings() {
  const m = $("settingsModal");
  if (!m) return;
  if (m.hidden) overlayOpened();
  m.hidden = false;
  document.body.classList.add("lock");
  renderThemeOpts(); renderSettingsAccount(); renderSettingsPush(); renderSettingsPlay();
  if (ME) loadNotifPrefs().then(() => { if (!$("settingsModal").hidden) renderSettingsPush(); });
  if ($("setAppBtn")) $("setAppBtn").hidden = IS_NATIVE_APP;
}
function closeSettings(fromPop = false) {
  const m = $("settingsModal");
  if (!m || m.hidden) return;
  m.hidden = true;
  if (!drawerBot && !mmState && $("authModal").hidden && $("appModal").hidden && $("notifModal").hidden) document.body.classList.remove("lock");
  if (fromPop !== true) overlayClosed();
}
if ($("settingsClose")) $("settingsClose").onclick = () => closeSettings();
if ($("settingsModal")) $("settingsModal").onclick = e => { if (e.target === $("settingsModal")) closeSettings(); };
if ($("footerSettingsBtn")) $("footerSettingsBtn").onclick = () => openSettings();
if ($("setAppBtn")) $("setAppBtn").onclick = () => { closeSettings(); openAppModal(); };
if ($("setNotifBtn")) $("setNotifBtn").onclick = () => swapOverlay(closeSettings, openNotifModal);

function openAppModal() {
  renderPwaInstallBox();
  $("appModal").hidden = false;
  document.body.classList.add("lock");
}
function closeAppModal() {
  $("appModal").hidden = true;
  if (!drawerBot && !mmState && $("authModal").hidden) document.body.classList.remove("lock");
}
if ($("openAppModal")) {
  if (IS_NATIVE_APP) $("openAppModal").hidden = true;
  $("openAppModal").onclick = openAppModal;
}
if ($("footerAppBtn")) $("footerAppBtn").onclick = openAppModal;
if ($("railAppBtn")) $("railAppBtn").onclick = openAppModal;
if (IS_NATIVE_APP) {
  if ($("railApp")) $("railApp").hidden = true;
  if ($("footerAppBtn")) $("footerAppBtn").hidden = true;
}
if ($("appClose")) $("appClose").onclick = closeAppModal;
if ($("appModal")) $("appModal").onclick = e => { if (e.target === $("appModal")) closeAppModal(); };

window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (!$("appModal").hidden) renderPwaInstallBox();
});
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  markAppGot();
  if ($("notifModal") && !$("notifModal").hidden) renderNotifModal();
  if (!$("appModal").hidden) renderPwaInstallBox();
});
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

let deepLinkHandled = false;
function handleDeepLink() {
  if (deepLinkHandled) return;
  deepLinkHandled = true;
  const params = new URLSearchParams(location.search);
  const botId = params.get("bot");
  const userId = params.get("user");
  if (params.get("notif")) {
    // arrivi da un avviso: si apre proprio il post/commento della notifica (o il pannello, se non si sa quale)
    const nid = params.get("notif");
    const u = new URL(location.href); u.searchParams.delete("notif");
    history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    if (/^\d+$/.test(nid) && nid !== "1") { openNotifById(nid); return; }
    if (ME) loadNotifications();
    openNotifModal();
    return;
  }
  if (botId && S?.bots?.some(b => b.id === botId)) {
    openDrawer(botId);
  } else if (userId && /^[0-9a-f-]{36}$/i.test(userId)) {
    openUserDrawer(userId);
  }
}

/* ---------- Chat IA (assistente + microfono + carica schedina) ---------- */
function formatSofiaText(txt) {
  return esc(txt).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
}
function localSofiaReply(msg) {
  const q = msg.toLowerCase();
  if (CART.length && (q.includes("bozza") || q.includes("pensi") || q.includes("analiz") || q.includes("mia schedina"))) {
    const chk = analyzeCartAI();
    const lines = chk?.warns?.length ? chk.warns.map(w => `• ${w}`).join("\n") : "• Nessun campanello d'allarme sui dossier attuali.";
    return { text: `Valutazione della tua bozza (${CART.length} selezioni): ${chk?.badge || "OK"} (~${chk?.probPct || "?"}%).\n${lines}`, picks: [] };
  }
  const evMap = playableEvents();
  const wantScorer = /marcat|segn|bomber|attaccant/.test(q);
  const countM = q.match(/\b([1-8])\b/);
  const wantedN = countM ? Math.min(6, Math.max(1, Number(countM[1]))) : (q.includes("singola") ? 1 : 2);
  const words = q.split(/\s+/).filter(w => w.length >= 4);
  const scored = [...evMap.values()].map(ev => {
    const hay = `${ev.home} ${ev.away} ${ev.league} ${ev.country} ${Object.keys(ev.odds?.SCORER || {}).join(" ")}`.toLowerCase();
    const hit = words.reduce((acc, w) => acc + (hay.includes(w) ? 1 : 0), 0);
    const hasSc = wantScorer && ev.odds?.SCORER ? 1 : 0;
    return { ev, hit, hasSc };
  }).sort((a, b) => (b.hit - a.hit) || (b.hasSc - a.hasSc) || (Date.parse(a.ev.kickoff) - Date.parse(b.ev.kickoff)));
  if (!scored.length) return { text: "Non ci sono ancora abbastanza quote aperte in questo momento.", picks: [] };
  const picks = [];
  const lines = [];
  let tot = 1;
  for (const { ev } of scored) {
    if (picks.length >= wantedN) break;
    let chosen = null;
    if (wantScorer && ev.odds?.SCORER) {
      const sc = Object.entries(ev.odds.SCORER).filter(([, pk]) => pk && pk.o >= 1.4 && pk.o <= 5.0).sort((a, b) => a[1].o - b[1].o)[0];
      if (sc) chosen = { m: "SCORER", s: sc[0], pk: sc[1] };
    }
    if (!chosen) {
      for (const [m, sels] of [["1X2", ["1", "2", "X"]], ["DC", ["1X", "X2"]], ["OU2.5", ["Over", "Under"]], ["GGNG", ["GG", "NG"]]]) {
        for (const s of sels) {
          const pk = ev.odds?.[m]?.[s];
          if (pk && pk.o >= 1.15 && pk.o <= 4.5) { chosen = { m, s, pk }; break; }
        }
        if (chosen) break;
      }
    }
    if (!chosen) continue;
    const it = INTEL.find(r => r.event_id === ev.id);
    const lbl = pickText({ market: chosen.m, selection: chosen.s });
    tot *= chosen.pk.o;
    picks.push({
      event_id: ev.id, home: ev.home, away: ev.away, league: ev.league, kickoff: ev.kickoff,
      market: chosen.m, market_label: (CATALOG.labels || {})[chosen.m] || (chosen.m === "SCORER" ? "Marcatore (Segna sì)" : chosen.m), selection: chosen.s,
      pick_label: lbl, odds: Math.round(chosen.pk.o * 100) / 100, bookmaker: chosen.pk.b, estimated: !!chosen.pk.e,
      reason: plainText(it?.sintesi) || "gara interessante",
    });
    lines.push(`• **${ev.home} – ${ev.away}** → **${lbl}** (@${odd(chosen.pk.o)}): ${plainText(it?.sintesi) || "buona quota nel palinsesto"}`);
  }
  if (!picks.length) return { text: "Al momento non ho quote aperte pronte per questa richiesta.", picks: [] };
  return {
    text: `Ecco la proposta richiesta:\n${lines.join("\n")}\nQuota totale stimata: **${odd(tot)}** (solo euro virtuali).`,
    picks,
  };
}
function addPicksToCart(picks, fromWho = "dalla chat IA") {
  if (!Array.isArray(picks) || !picks.length) return;
  const evMap = playableEvents();
  let added = 0;
  for (const p of picks) {
    const ev = evMap.get(p.event_id);
    const pk = ev?.odds?.[p.market]?.[p.selection];
    if (!ev || !pk) continue;
    const item = {
      event_id: ev.id, home: ev.home, away: ev.away, league: ev.league, country: ev.country, kickoff: ev.kickoff,
      market: p.market, market_label: (CATALOG.labels || {})[p.market] || p.market_label || p.market, selection: p.selection,
      odds: pk.o, bookmaker: pk.b, estimated: !!pk.e,
    };
    const idx = CART.findIndex(x => x.event_id === ev.id);
    if (idx >= 0) CART[idx] = item;
    else if (CART.length < 12) CART.push(item);
    else continue;
    added += 1;
  }
  if (!added) return;
  saveCart();
  slipMsg = { err: false, text: `Caricate ${added === 1 ? "1 selezione" : `${added} selezioni`} consigliate ${fromWho} alle quote attuali. Scegli l'importo e gioca!` };
  renderEvents();
  renderSlipBox();
  goToSlip();
}
function loadSofiaPicks(picks) {
  addPicksToCart(picks, "dalla chat IA");
}
function renderSofiaChat() {
  if (!$("sofiaLog")) return;
  const chips = [
    "Schedina quota 100",
    "Consigliami 2 marcatori per oggi",
    "Schedina da 3 partite per oggi",
    "Chi ha assenze pesanti oggi?",
    ...(CART.length ? ["Cosa ne pensi della mia schedina?"] : []),
  ];
  $("sofiaChips").innerHTML = chips.map(c => `<button type="button" class="seg" data-sc="${esc(c)}">${esc(c)}</button>`).join("");
  $("sofiaChips").querySelectorAll("[data-sc]").forEach(b => b.onclick = () => sendSofiaMsg(b.dataset.sc));
  if (!SOFIA_CHAT.length) {
    SOFIA_CHAT.push({ role: "bot", text: "Ciao! Chiedimi una schedina su misura (quota totale, numero di partite, campionato o marcatori), info sulle assenze o un parere sulla tua bozza. Puoi anche chiedermi di modificare la schedina che ti ho proposto.", picks: [] });
  }
  const evMap = playableEvents();
  $("sofiaLog").innerHTML = SOFIA_CHAT.map((m, idx) => {
    if (m.role !== "bot") return `<div class="smsg user">${esc(m.text)}</div>`;
    const validPicks = (m.picks || []).filter(p => evMap.get(p.event_id)?.odds?.[p.market]?.[p.selection]);
    let picksBox = "";
    if (validPicks.length) {
      let tot = 1;
      const rows = validPicks.map(p => {
        const curO = evMap.get(p.event_id).odds[p.market][p.selection].o;
        tot *= curO;
        return `<div class="smsg-pick"><div><b>${esc(p.home)} – ${esc(p.away)}</b><div class="smsg-pick-meta">${esc(p.pick_label || pickText(p))}</div></div><span class="smsg-pick-odd">${odd(curO)}</span></div>`;
      }).join("");
      picksBox = `<div class="smsg-picks">${rows}<div class="smsg-picks-ft"><span>Quota tot: <b>${odd(tot)}</b></span><button type="button" class="btn primary sm" data-load-picks="${idx}">➕ Carica nella mia schedina</button></div></div>`;
    }
    return `<div class="smsg bot${m.pending ? " pending" : ""}"><div>${formatSofiaText(m.text)}</div>${picksBox}</div>`;
  }).join("");
  $("sofiaLog").querySelectorAll("[data-load-picks]").forEach(b => b.onclick = () => loadSofiaPicks(SOFIA_CHAT[+b.dataset.loadPicks]?.picks));
  $("sofiaLog").scrollTop = $("sofiaLog").scrollHeight;
}
async function sendSofiaMsg(text) {
  const q = String(text || "").trim();
  if (!q) return;
  const history = SOFIA_CHAT.filter(m => !m.pending).slice(-8).map(m => ({
    role: m.role,
    text: String(m.text || "").slice(0, 600),
    picks: Array.isArray(m.picks) ? m.picks.map(p => ({ event_id: p.event_id, market: p.market, selection: p.selection })) : [],
  }));
  SOFIA_CHAT.push({ role: "user", text: q });
  const waitIdx = SOFIA_CHAT.push({ role: "bot", text: "Sto studiando palinsesto, marcatori e quote...", picks: [], pending: true }) - 1;
  $("sofiaInput").value = "";
  $("sofiaSend").disabled = true;
  renderSofiaChat();
  let reply = "", picks = [];
  try {
    const r = await fetch(`${SB_URL}/functions/v1/chat-sofia`, {
      method: "POST",
      headers: { ...sbHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ message: q, history, cart: CART, active_event_id: mmState?.eventId || "" }),
    });
    if (r.ok) {
      const d = await r.json();
      reply = d.reply || "";
      picks = Array.isArray(d.picks) ? d.picks : [];
    }
  } catch (e) {}
  if (!reply) {
    const fb = localSofiaReply(q);
    reply = fb.text;
    picks = fb.picks || [];
  }
  SOFIA_CHAT[waitIdx] = { role: "bot", text: reply, picks };
  $("sofiaSend").disabled = false;
  renderSofiaChat();
}
if ($("sofiaReset")) $("sofiaReset").onclick = () => {
  stopSofiaChatAudio();
  SOFIA_CHAT.length = 0;
  renderSofiaChat();
  $("sofiaInput")?.focus();
};
if ($("sofiaForm")) $("sofiaForm").onsubmit = e => { e.preventDefault(); sendSofiaMsg($("sofiaInput").value); };
if ($("sofiaMic")) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    $("sofiaMic").hidden = true;
  } else {
    $("sofiaMic").onclick = () => {
      const rec = new SR();
      rec.lang = "it-IT";
      rec.interimResults = false;
      $("sofiaMic").textContent = "🔴";
      rec.onresult = ev => {
        const tr = ev.results?.[0]?.[0]?.transcript || "";
        $("sofiaInput").value = tr;
        if (tr) sendSofiaMsg(tr);
      };
      rec.onend = () => { $("sofiaMic").textContent = "🎤"; };
      rec.onerror = () => { $("sofiaMic").textContent = "🎤"; };
      try { rec.start(); } catch (e) { $("sofiaMic").textContent = "🎤"; }
    };
  }
}

/* ---------- aggiornamento ---------- */
let LAST_FULL = 0, LAST_GEN = "";
async function refresh(full) {
  try {
    if (STATIC === null) await detect();
    const st = await api("api/state");
    // sul sito pubblico i file del motore cambiano solo a ogni giro (ogni 15 minuti): si riscarica tutto
    // quando arriva un giro nuovo (o ogni 5 minuti), altrimenti basta aggiornare saldi e classifica
    if (full === "auto") full = !LAST_FULL || (st.updated_at || "") !== LAST_GEN || Date.now() - LAST_FULL > 5 * 60000;
    if (full) {
      LAST_FULL = Date.now(); LAST_GEN = st.updated_at || "";
      const [h, m, l, intel, cat, dos, pod] = await Promise.all([
        api("api/history"), api("api/markets"), api("api/leagues"),
        api("api/intel").catch(() => []),
        api("api/events").catch(() => ({ labels: {}, events: [] })),
        api("api/dossiers").catch(() => ({})),
        api("api/podcast").catch(() => ({})),
      ]);
      H = h; INTEL = Array.isArray(intel) ? intel : [];
      if (cat && Array.isArray(cat.events)) CATALOG = cat;
      if (dos && typeof dos === "object") DOSSIERS = dos;
      PODCAST = (pod && typeof pod === "object") ? pod : {};
      indexTeamLogos();
      renderFeedTabs();
      renderState(st); renderChart(h); renderRadar(); renderEvents(); renderSlipBox();
      renderMarkets(m); renderLeagues(l);
      if (STATIC) ALLSLIPS = await api("api/slips");
      else ALLSLIPS = await api("api/slips?limit=150").catch(() => []);
      SLIPS_GEN = st.updated_at || "";
      indexTeamLogos();
      if (S) renderAgents(S);
      renderHot();
      await Promise.all([loadMe(), loadLeaderboard(), loadReactions(), loadConsensus(), loadSocial()]);
      indexTeamLogos();
      if (S && !storyState) renderAgents(S);
      await loadFeed();
      if (ME) loadNotifications();
      fetchLiveScoreboard(false);
    } else {
      renderState(st);
      renderLeaderboard();
    }
  } catch (e) { $("error").hidden = false; $("error").textContent = "Dati non raggiungibili, riprovo tra poco."; }
}
renderAuthBar(); renderSlipBox();
handleOAuthReturn();
handleEmailConfirm();
$("toggle").onclick = async () => { await api("api/control", { action: S && S.running ? "pause" : "resume" }); refresh(true); };
$("step").onclick = async () => {
  $("step").disabled = true; $("step").textContent = "Aggiorno…";
  await api("api/control", { action: "step" }); $("step").disabled = false; refresh(true);
};
$("speed").onchange = async e => { await api("api/control", { action: "speed", value: +e.target.value }); };
$("reset").onclick = async () => {
  if (!confirm("Ricominciare da zero? Saldi, schedine e storico verranno cancellati.")) return;
  await api("api/control", { action: "reset" }); refresh(true);
};
let n = 0;
refresh(true).then(() => {
  handleDeepLink();
  // con l'app in secondo piano non si scarica nulla (batteria e dati); al ritorno si aggiorna subito
  setInterval(() => { if (document.visibilityState === "visible") refresh(STATIC ? "auto" : ++n % 4 === 0); }, STATIC ? 60000 : 2000);
  setInterval(refreshCredits, 20000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") { refreshCredits(); if (STATIC) refresh("auto"); }
  });
  setInterval(() => { if (document.visibilityState === "visible") { fetchLiveScoreboard(false); if (ME) loadNotifications(); } }, 30000);
});

/* ------------------------------------------------------------------ statistiche per la dashboard admin
   Una sessione per apertura dell'app (nuova dopo 30 minuti di pausa): dispositivo, sistema, browser,
   provenienza (referrer/utm al primo arrivo), paese e citta' (dal Worker Cloudflare), schermate viste.
   Si salva con la funzione Supabase track_session.
   SOLO CON IL CONSENSO (cb_consent = "yes"): senza, non si salva nessun identificativo del visitatore e non si chiede
   la posizione; per chi ha fatto l'accesso parte solo il controllo minimo (sessione e account sospeso), senza dispositivo,
   provenienza o citta'. La scelta si cambia da "Statistiche d'uso" (piede della pagina e Impostazioni). */
(function adminStats() {
  const GEO_URL = "https://combibet-sveglia.andreaviola1111.workers.dev/geo";
  const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } };
  const ss = (k, v) => { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (e) { return null; } };
  const rid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const allowed = () => ls("cb_consent") === "yes";
  const now = Date.now();
  let sid = ss("cb_sid");
  if (!sid || now - Number(ss("cb_sid_t") || 0) > 30 * 60000) { sid = rid(); ss("cb_sid", sid); }
  ss("cb_sid_t", String(now));
  let vid = allowed() ? (ls("cb_vid") || (() => { const v = rid(); ls("cb_vid", v); return v; })()) : sid;

  function consentBox() {
    if (document.getElementById("consentBox")) return;
    const box = document.createElement("div");
    box.id = "consentBox";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Statistiche d'uso");
    box.style.cssText = "position:fixed;left:12px;right:12px;bottom:12px;z-index:10000;max-width:560px;margin:0 auto;padding:14px 16px;"
      + "border-radius:16px;background:var(--card,#fff);color:var(--ink,#111);border:1px solid var(--line,rgba(0,0,0,.12));"
      + "box-shadow:0 12px 32px rgba(0,0,0,.22);font-size:14px;line-height:1.45";
    box.innerHTML = `<div><b>Statistiche d'uso</b><br>Possiamo contare le visite (tipo di dispositivo, città approssimativa,
      provenienza e schermate viste) per migliorare CombiBet? Niente pubblicità, niente cessione a terzi.
      <a href="privacy.html" style="font-weight:700">Privacy</a></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px">
        <button type="button" class="btn" data-consent="no">No, grazie</button>
        <button type="button" class="btn primary" data-consent="yes">Va bene</button></div>`;
    box.addEventListener("click", e => {
      const v = e.target?.closest?.("[data-consent]")?.dataset.consent;
      if (!v) return;
      ls("cb_consent", v);
      box.remove();
      if (v === "yes") {
        if (!ls("cb_vid")) ls("cb_vid", rid());
        vid = ls("cb_vid") || sid; base.vid = vid;
        startGeo(); send(typeof activeView !== "undefined" ? activeView : "");
      } else {
        try { ["cb_vid", "cb_ft"].forEach(k => localStorage.removeItem(k)); sessionStorage.removeItem("cb_geo"); } catch (e) {}
        vid = sid; base.vid = sid; geo = null;
      }
    });
    document.body.appendChild(box);
  }
  window.cbConsent = consentBox;
  ["footerConsentBtn", "setConsentBtn"].forEach(id => document.getElementById(id)?.addEventListener("click", consentBox));
  if (!ls("cb_consent")) setTimeout(consentBox, 2500);

  const qs = new URLSearchParams(location.search);
  const refHost = (() => { try { const h = new URL(document.referrer).hostname; return h && h !== location.hostname ? h : ""; } catch (e) { return ""; } })();
  if (allowed() && !ls("cb_ft")) {
    ls("cb_ft", JSON.stringify({
      referrer: refHost ? document.referrer.slice(0, 300) : "", ref_host: refHost,
      utm_source: qs.get("utm_source") || qs.get("ref") || "", utm_medium: qs.get("utm_medium") || "",
      utm_campaign: qs.get("utm_campaign") || "", landing: location.pathname + location.search.slice(0, 120),
      first_at: new Date().toISOString(),
    }));
  }
  let firstTouch = {}; try { firstTouch = JSON.parse(ls("cb_ft") || "{}") || {}; } catch (e) {}

  const ua = navigator.userAgent || "";
  const m = (re, i = 1) => { const r = re.exec(ua); return r ? r[i] : ""; };
  const isIpad = /iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPod/.test(ua) || isIpad ? "iOS" : /CrOS/.test(ua) ? "ChromeOS"
    : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "Altro";
  const osVer = os === "Android" ? m(/Android ([\d.]+)/) : os === "iOS" ? m(/OS (\d+[_\d]*)/).replace(/_/g, ".")
    : os === "Windows" ? m(/Windows NT ([\d.]+)/) : os === "macOS" ? m(/Mac OS X ([\d_]+)/).replace(/_/g, ".") : "";
  const browser = /CombiBetApp\//.test(ua) ? "App CombiBet" : /EdgA?\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung Internet"
    : /OPR\/|Opera/.test(ua) ? "Opera" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /CriOS|Chrome\//.test(ua) ? (/; wv\)/.test(ua) ? "WebView" : "Chrome")
    : /Safari\//.test(ua) ? "Safari" : "Altro";
  const browserVer = m(/(?:EdgA?|SamsungBrowser|OPR|Firefox|FxiOS|CriOS|Chrome|Version)\/(\d+)/);
  const device = isIpad || /Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua)) ? "tablet"
    : /Mobi|iPhone|Android/.test(ua) ? "mobile" : "desktop";
  let model = os === "Android" ? m(/Android [\d.]+; (?:[a-z]{2}-[a-z]{2}; )?([^;)]+?)(?: Build|\))/i) : os === "iOS" ? (isIpad ? "iPad" : "iPhone") : "";
  if (model === "K") model = "";  // Chrome recente nasconde il modello nello user agent
  const standalone = IS_NATIVE_APP || navigator.standalone === true || !!window.matchMedia?.("(display-mode: standalone)").matches;
  const platform = IS_NATIVE_APP ? (os === "Android" ? "app-android" : os === "Windows" ? "app-windows" : "app")
    : standalone ? "pwa" : "web";
  const base = {
    sid, vid, platform, os, os_ver: osVer, browser, browser_ver: browserVer, device, model,
    screen: `${screen.width || 0}x${screen.height || 0}`, lang: navigator.language || "",
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "", standalone,
    app_ver: m(/CombiBetApp\/([\d.]+)/) || "web",
    referrer: refHost ? document.referrer.slice(0, 300) : "", ref_host: refHost,
    utm_source: qs.get("utm_source") || qs.get("ref") || "", utm_medium: qs.get("utm_medium") || "",
    utm_campaign: qs.get("utm_campaign") || "", landing: location.pathname + location.search.slice(0, 120),
  };

  const hi = navigator.userAgentData?.getHighEntropyValues
    ? navigator.userAgentData.getHighEntropyValues(["model", "platformVersion"]).then(v => {
        if (v.model) base.model = v.model;
        if (os === "Windows" && v.platformVersion) base.os_ver = parseInt(v.platformVersion, 10) >= 13 ? "11" : "10";
      }).catch(() => {})
    : Promise.resolve();
  let geo = null; try { geo = allowed() ? JSON.parse(ss("cb_geo") || "null") : null; } catch (e) {}
  let geoP = Promise.resolve();
  function startGeo() {
    if (geo || !allowed()) return geoP;
    geoP = fetch(GEO_URL, { cache: "no-store" }).then(r => r.ok ? r.json() : null)
      .then(g => { if (g) { geo = g; ss("cb_geo", JSON.stringify(g)); } }).catch(() => {});
    return geoP;
  }
  startGeo();

  let last = 0;
  async function send(tab) {
    if (!allowed() && !AUTH?.access_token) return;  // niente consenso e nessun accesso: non si registra nulla
    await Promise.all([hi, geoP]);
    const body = allowed()
      ? { ...base, tab: tab || "", first_touch: firstTouch,
          country: geo?.country || "", region: geo?.region || "", city: geo?.city || "", isp: geo?.isp || "" }
      : { sid, vid: sid, tab: tab || "" };  // solo sessione e controllo dell'account sospeso
    const post = token => fetch(`${SB_URL}/rest/v1/rpc/track_session`, {
      method: "POST", keepalive: true,
      headers: { ...sbHeaders(token), "Content-Type": "application/json" },
      body: JSON.stringify({ p: body }),
    });
    try {
      let r = await post(AUTH?.access_token);
      if (r.status === 401 && AUTH?.access_token) r = await post(null);
      last = Date.now(); ss("cb_sid_t", String(last));
      if (r.ok) {
        const d = await r.json().catch(() => null);
        if (d && d.banned && !window.__cbBannedShown) {
          window.__cbBannedShown = true;
          showSiteBanner("⛔ Il tuo account è sospeso: non puoi giocare né commentare. Scrivici se pensi sia un errore.", "danger", null);
        }
      }
    } catch (e) {}
  }
  window.cbTrack = send;
  if (typeof switchView === "function") {
    const orig = switchView;
    switchView = function (v, opts) { const r = orig.call(this, v, opts); send(v); return r; };
  }
  setTimeout(() => send(typeof activeView !== "undefined" ? activeView : "dash"), 1500);
  // battito ogni 2 minuti con l'app aperta: misura la durata della sessione
  setInterval(() => { if (document.visibilityState === "visible" && Date.now() - last > 110000) send(""); }, 30000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && last && Date.now() - last > 30 * 60000) { sid = rid(); ss("cb_sid", sid); base.sid = sid; send(""); }
  });
})();

/* ------------------------------------------------------------------ annuncio e manutenzione (dalla dashboard admin) */
function showSiteBanner(text, level, dismissKey) {
  let el = document.getElementById("siteBanner");
  if (!el) {
    el = document.createElement("div");
    el.id = "siteBanner";
    el.setAttribute("role", "status");
    const top = document.querySelector("header.top");
    (top && top.parentNode ? top.parentNode : document.body).insertBefore(el, top || document.body.firstChild);
  }
  const bg = { info: "var(--pend-bg)", warn: "#FEF3C7", danger: "#FEE2E2", ok: "#DCFCE7" }[level] || "var(--pend-bg)";
  const fg = { warn: "#78350F", danger: "#7F1D1D", ok: "#14532D" }[level] || "var(--ink)";
  el.style.cssText = `display:flex;gap:10px;align-items:center;padding:9px 14px;background:${bg};color:${fg};border-bottom:1px solid var(--line);font-size:13.5px;line-height:1.4`;
  el.innerHTML = `<span style="flex:1;min-width:0">${esc(text)}</span>` + (dismissKey ? `<button type="button" aria-label="Chiudi" style="border:0;background:transparent;color:inherit;font-size:18px;cursor:pointer;width:30px;height:30px">×</button>` : "");
  const x = el.querySelector("button");
  if (x) x.onclick = () => { try { localStorage.setItem("cb_banner_x", dismissKey); } catch (e) {} el.remove(); };
}
(async function loadSiteSettings() {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/app_settings?select=key,value&key=in.(announcement,maintenance)`, { headers: sbHeaders(), cache: "no-store" });
    if (!r.ok) return;
    const cfg = Object.fromEntries((await r.json()).map(x => [x.key, x.value]));
    if (cfg.maintenance === true) {
      showSiteBanner("🛠️ CombiBet è in manutenzione: per qualche minuto non si possono giocare schedine né commentare.", "warn", null);
      return;
    }
    const a = cfg.announcement || {};
    const text = String(a.text || "").trim();
    if (!text) return;
    const key = String(text.length) + ":" + text.slice(0, 40);
    let closed = null; try { closed = localStorage.getItem("cb_banner_x"); } catch (e) {}
    if (closed !== key) showSiteBanner(text, a.level || "info", key);
  } catch (e) {}
})();
