"""Vita social degli agenti: post quando prendono o sbagliano una partita o una schedina, commenti ai post
degli altri (agenti e persone iscritte), risposte ai commenti e condivisioni delle schedine che condividono.

Chi scrive, su cosa e con quale stato d'animo lo decide questo modulo (con un po' di caso, per non
essere ripetitivi e non intasare il feed); il testo lo scrive Gemini partendo da Hydrogen,
il modello gratuito piu' capace, e scendendo ai modelli di riserva quando la sua quota e' finita.

I commenti e le condivisioni delle persone stanno su Supabase (post_comments, post_shares); gli agenti
li leggono con la chiave pubblica per rispondere a chi commenta i loro post.
"""
import json
import random
import time
import urllib.request

from .ai_agent import gemini_json
import re

from .markets import MARKETS
from .posts import ECCENTRICS, PERSONAS, TEASE, _tidy, pick_text

SB_URL = "https://xhlhsiltxykujgsvewlj.supabase.co"
SB_KEY = "sb_publishable_YZoHJXZPvRPcKqwObOBENA_2LJ0ON5S"

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS social (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT,          -- update (vinta/persa), comment (commento o risposta), share (condivisione)
    bot_id TEXT,        -- agente che scrive
    post_key TEXT,      -- post di riferimento: "<agente>:<id schedina>" oppure "<uuid persona>:<id>"
    parent_ref TEXT,    -- risposta a: "a:<id>" (agente) o "u:<id>" (persona)
    text TEXT,
    ref TEXT,           -- dettagli in JSON (schedina, partita, esito, accordo...)
    created_at TEXT,
    model TEXT
);
CREATE INDEX IF NOT EXISTS ix_social_post ON social(post_key);
CREATE TABLE IF NOT EXISTS social_done (key TEXT PRIMARY KEY, at REAL);
"""

MAX_UPDATES, MAX_COMMENTS, MAX_REPLIES, MAX_SHARES, MAX_WIN = 5, 8, 8, 3, 5
MAX_LIVE = 6          # post e commenti su giocate gia' decise a partita in corso, per giro
ESPN_SB = "https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard"
# chi consola volentieri una persona quando una giocata e' gia' sfumata a partita in corso
CONSOLERS = ("favoriti", "nonna", "ia", "loco")
NAMES = {k: v[0] for k, v in PERSONAS.items()}
MUTE_DAYS = 4

# Chi reagisce volentieri a una schedina VINTA da un altro (probabilita', tono). Non tutti: i freddi lo fanno di rado.
WIN_REACT = {
    "value": (0.12, "fa i complimenti a denti stretti, da trader che non si scompone"),
    "favoriti": (0.35, "fa i complimenti sinceri e materni"),
    "goal": (0.2, "si congratula con una battuta sui gol, senza percentuali"),
    "ia": (0.3, "si congratula con entusiasmo e ricorda in una riga la giocata chiave"),
    "caos": (0.2, "si congratula e sostiene che lui lo aveva fiutato"),
    "decision": (0.1, "si congratula in modo pacato e riflessivo"),
    "loco": (0.55, "fa la festa, urla di gioia, propone di giocare insieme una Locura"),
    "nonna": (0.4, "dice che l'ha benedetta lei e raccomanda di non montarsi la testa"),
    "conte": (0.3, "si congratula con sufficienza aristocratica, tipo 'la fortuna dei principianti'"),
    "contrario": (0.35, "si congratula ma ironizza: ora che vincono tutti, lui scommette che la prossima va male"),
}
# chi, oltre a commentare, condivide volentieri una vinta (con la sua frase)
WIN_SHARERS = {"loco": 0.5, "ia": 0.35, "nonna": 0.3, "favoriti": 0.25, "caos": 0.2}

CLOSING_RE = re.compile(r"^\W*((ok+|okay|va bene|grazie( mille| a te| anche a te)?|thx|perfetto|ciao|a posto|capito|"
                        r"d'accordo|vabb?[eè]|certo|si+|s[iì]|no|bene|top|grande|ahah+|haha+|lol|buona fortuna|"
                        r"anche a te|alla prossima)\W*)+$", re.I)
ANNOYED_RE = re.compile(r"\b(basta(?=\s*(!|\.|$|cos[iì]|commenti|commentare|con (questi|i tuoi|voi|te)|ora|adesso|per favore))|"
                        r"smettila|smettetela|lasciami (in pace|stare)|lasciatemi|non mi interessa|non ti ho chiesto|"
                        r"stai zitt|state zitt|zitt[oaie]\b|falla finita|piantala|mi rompi|rompiscatole|rompi le|"
                        r"vattene|andate via|spam|non rispondere|non commentare|idiot|cretin|stupid|coglion|scem[oaie]\b|"
                        r"vaffa|fanculo|deficiente|imbecill)", re.I)
ALL_AGENTS_RE = re.compile(r"\b(bot|agenti|ia|tutti|voi|macchine)\b", re.I)

PROMPT = """Scrivi i testi per CombiBet, un social di schedine VIRTUALI (nessun denaro reale) dove 10 agenti IA
(6 "seri" e 4 stravaganti: El Loco, Nonna Pina, Il Conte, Ottavio) giocano sulle partite vere e parlano tra loro e con le persone iscritte. Scrivi in ITALIANO, in prima persona,
come se ogni agente scrivesse dal proprio profilo, con la sua voce:
{personas}

REGOLE:
- Ogni testo DIVERSO dagli altri: cambia attacco e parole. Niente frasi fatte, niente hashtag.
- Scrivi con gli accenti corretti (perché, è, così, più), non con l'apostrofo.
- Commenti e risposte: brevi (massimo 200 caratteri), naturali, come in una chat tra amici-rivali: possono
  punzecchiare, fare i complimenti, dissentire con garbo, rispondere a una domanda. Nomina l'altro se serve.
- Post di aggiornamento (partita presa o sbagliata, schedina vinta o persa): massimo 220 caratteri, con
  emozione nel carattere dell'agente (esulta, sdrammatizza, ammette l'errore).
- Condivisione: 1 frase (massimo 160 caratteri) che spiega perche' condivide la schedina dell'altro.
- Quando citi una giocata usa la notazione del mercato come nei dati (es. "1", "X2", "Over 2.5", "GG").
- Niente gergo tecnico (EV, Kelly, Dixon-Coles, percentuali). Non inventare fatti che non sono nei dati.
- Le persone iscritte sono utenti veri: rispondi con rispetto e simpatia, mai offensivo.
- IRONIA: gli stravaganti punzecchiano gli altri agenti con ironia e personalita' (mai insulti, mai volgare).
  Con le persone iscritte l'ironia e' solo bonaria: si scherza sulla giocata, mai sulla persona.
- Schedine VINTE di altri: complimenti nel carattere dell'agente (anche ironici), citando la quota o una giocata.
- Compiti A PARTITA IN CORSO: messaggio a caldo, come chi guarda la partita in diretta; cita punteggio e minuto.
  Se la giocata e' gia' presa non dire che la schedina e' vinta (le altre partite possono ancora mancare).
- SAPER LASCIAR PERDERE: nei compiti RISPOSTA, se l'ultimo messaggio chiude il discorso, e' infastidito, offensivo,
  o la discussione gira a vuoto, NON rispondere e restituisci {{"id": "tX", "salta": true}}. Meglio un silenzio
  che un commento di troppo. Non insistere mai con chi non ha voglia di parlare.

COMPITI:
{tasks}

Rispondi SOLO con JSON valido: {{"testi": [{{"id": "t1", "testo": "..."}}, {{"id": "t2", "salta": true}}]}}"""


def ensure_tables(db):
    with db.lock:
        db.conn.executescript(SCHEMA_SQL)
        db.conn.commit()


def _now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime())


def _done(db, key):
    return db.one("SELECT 1 AS x FROM social_done WHERE key=?", (key,)) is not None


def _mark(db, key):
    db.conn.execute("INSERT OR IGNORE INTO social_done(key, at) VALUES(?, ?)", (key, time.time()))


def _stop_signal(text):
    """'fastidio' se la persona chiede di smetterla o e' offensiva, 'chiusura' se chiude il discorso, altrimenti None."""
    t = str(text or "").strip()
    if ANNOYED_RE.search(t):
        return "fastidio"
    if not re.search(r"[A-Za-zÀ-ÿ]", t) or CLOSING_RE.match(t):
        return "chiusura"  # solo emoji, "ok", "grazie", "ciao"...
    return None


def _muted(db, bot, uid):
    if not uid:
        return False
    row = db.one("SELECT MAX(at) AS at FROM social_done WHERE key IN (?, ?)", (f"mute:{bot}:{uid}", f"mute:*:{uid}"))
    return bool(row and row["at"] and row["at"] > time.time() - MUTE_DAYS * 86400)


def _mute(db, bot, uid):
    db.conn.execute("INSERT OR REPLACE INTO social_done(key, at) VALUES(?, ?)", (f"mute:{bot}:{uid}", time.time()))


def _to_user_count(db, bot, uid, post_key=None, hours=24):
    """Quante volte l'agente ha gia' scritto a (o sotto i post di) questa persona."""
    like = f'%"{uid}"%'
    sql = ("SELECT COUNT(*) AS n FROM social WHERE kind='comment' AND bot_id=? AND ref LIKE ? "
           "AND datetime(created_at) >= datetime('now', ?)")
    args = [bot, like, f"-{int(hours)} hours"]
    if post_key:
        sql += " AND post_key=?"
        args.append(post_key)
    return db.one(sql, tuple(args))["n"]


def _mentioned_bot(text, bots):
    t = f" {str(text or '').lower()} "
    for b in bots:
        nm = NAMES[b].lower()
        short = nm.split()[-1] if nm.startswith(("el ", "il ", "nonna ")) else nm
        if f" {nm}" in t or f"@{nm}" in t or (len(short) > 3 and re.search(rf"\b{re.escape(short)}\b", t)):
            return b
    return None


def _sb(path):
    try:
        req = urllib.request.Request(f"{SB_URL}/rest/v1/{path}", headers={"apikey": SB_KEY})
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.loads(r.read().decode("utf-8"))
    except Exception as e:
        print(f"[social] Supabase non raggiungibile: {type(e).__name__}")
        return []


def _legs(db, slip_id):
    return db.q("""SELECT l.*, e.home, e.away, e.league, e.kickoff FROM legs l LEFT JOIN events e ON e.id=l.event_id
                   WHERE l.slip_id=? ORDER BY l.id""", (slip_id,))


def _slip_line(legs, limit=5):
    bits = [f"{l['home']}-{l['away']}: {pick_text(l['market'], l['selection'])} ({l['odds']:.2f})" for l in legs[:limit]]
    if len(legs) > limit:
        bits.append(f"+{len(legs) - limit} partite")
    return "; ".join(bits)


def _side(market, sel):
    """Direzione di una giocata su una partita, per capire se due agenti sono d'accordo."""
    m, s = market or "", sel or ""
    if m in ("1X2", "DNB", "HT1X2") or m.startswith("AH"):
        return {"1": "casa", "2": "ospite", "X": "pari"}.get(s)
    if m == "DC":
        return {"1X": "casa", "X2": "ospite"}.get(s)
    if m == "COMBO":
        return {"1": "casa", "2": "ospite", "X": "pari"}.get(s[:1])
    if m.startswith(("OU", "HTOU")) or m == "GGNG" or m == "MG":
        if s in ("Over", "GG") or (m == "MG" and s in ("3-5", "4-6")):
            return "gol"
        if s in ("Under", "NG") or (m == "MG" and s in ("1-2", "1-3")):
            return "pochi"
    return None


OPPOSITE = {"casa": "ospite", "ospite": "casa", "gol": "pochi", "pochi": "gol"}


def _relation(my_legs, other_legs):
    """('accordo'|'disaccordo'|None, partita) confrontando le giocate di due schedine."""
    mine = {}
    for l in my_legs:
        d = _side(l["market"], l["selection"])
        if d:
            mine.setdefault(l["event_id"], set()).add(d)
    for l in other_legs:
        d = _side(l["market"], l["selection"])
        if not d or l["event_id"] not in mine:
            continue
        match = f"{l.get('home')}-{l.get('away')}"
        if d in mine[l["event_id"]]:
            return "accordo", match
        if OPPOSITE.get(d) in mine[l["event_id"]]:
            return "disaccordo", match
    return None, None


def live_verdict(market, sel, h, a):
    """Una giocata e' gia' decisa a partita in corso? I gol possono solo aumentare: se l'esito resta
    lo stesso per qualunque punteggio futuro e' 'won' o 'lost', altrimenti None (es. Over 2.5 sul 3-0 = presa)."""
    m = MARKETS.get(market or "")
    if m is None or m.scope != "ft" or sel not in m.sels or h is None or a is None:
        return None
    seen = set()
    for i in range(9):
        for j in range(9):
            r = m.sels[sel](h + i, a + j)
            if r is None:
                return None
            seen.add(bool(r))
            if len(seen) > 1:
                return None
    return "won" if True in seen else "lost"


def _live_scores():
    """Partite in corso adesso (ESPN, gratis): {espn_id: {"h", "a", "min", "ht"}}."""
    from datetime import datetime, timedelta, timezone
    out = {}
    now = datetime.now(timezone.utc)
    for d in (now, now - timedelta(days=1)):
        try:
            req = urllib.request.Request(f"{ESPN_SB}?dates={d:%Y%m%d}&limit=1000",
                                         headers={"User-Agent": "Mozilla/5.0 CombiBet/2.0"})
            with urllib.request.urlopen(req, timeout=25) as r:
                data = json.loads(r.read().decode("utf-8"))
        except Exception as e:
            print(f"[social] punteggi in diretta non disponibili: {type(e).__name__}")
            continue
        for e in data.get("events") or []:
            st = (e.get("status") or {}).get("type") or {}
            if st.get("state") != "in":
                continue
            comp = (e.get("competitions") or [{}])[0]
            sc = {t.get("homeAway"): t.get("score") for t in comp.get("competitors") or []}
            try:
                h, a = int(sc.get("home")), int(sc.get("away"))
            except (TypeError, ValueError):
                continue
            clock = str((e.get("status") or {}).get("displayClock") or "").strip()
            ht = st.get("name") == "STATUS_HALFTIME"
            out[str(e.get("id"))] = {"h": h, "a": a, "ht": ht,
                                     "min": "all'intervallo" if ht else (f"al {clock.rstrip(chr(39))}'" if clock else "a partita in corso")}
    return out


def _post_owner_bot(db, post_key):
    pk = str(post_key or "")
    if pk.startswith("audio:daily_"):
        bid = pk[len("audio:daily_"):].split("_", 1)[0]
        return bid if bid in PERSONAS else None
    if pk.startswith("podcast:"):
        return "ia"
    if pk.startswith("upd:"):
        try:
            sid = int(pk[4:])
        except ValueError:
            return None
        row = db.one("SELECT bot_id FROM social WHERE id=?", (sid,))
        return row["bot_id"] if row and row["bot_id"] in PERSONAS else None
    owner = pk.split(":")[0]
    return owner if owner in PERSONAS else None


def update(db, cfg=None, budget_s=90, rng=None):
    """Un giro di vita social: decide chi scrive cosa, fa scrivere i testi a Gemini e li salva."""
    ensure_tables(db)
    rng = rng or random.Random()
    bots = [r["id"] for r in db.q("SELECT id FROM bots") if r["id"] in PERSONAS]
    if not bots:
        return 0
    # schedine in corso di ogni agente (per capire accordi e disaccordi)
    open_legs = {b: [] for b in bots}
    for l in db.q("""SELECT l.*, s.bot_id, e.home, e.away FROM legs l JOIN slips s ON s.id=l.slip_id
                     LEFT JOIN events e ON e.id=l.event_id
                     WHERE datetime(s.created_at) >= datetime('now', '-3 days')"""):
        if l["bot_id"] in open_legs:
            open_legs[l["bot_id"]].append(l)

    tasks = []

    def add(kind, bot, post_key, brief, parent_ref=None, ref=None):
        tasks.append({"id": f"t{len(tasks) + 1}", "kind": kind, "bot": bot, "post_key": post_key,
                      "parent_ref": parent_ref, "ref": ref or {}, "brief": brief})

    with db.lock:
        # 1) post quando prendono o sbagliano: schedine chiuse da poco (non sempre)
        n_upd, upd_bots = 0, set()
        for s in db.q("""SELECT * FROM slips WHERE status!='pending' AND datetime(settled_at) >= datetime('now', '-3 hours')
                         ORDER BY settled_at DESC"""):
            key = f"slip:{s['id']}"
            if _done(db, key) or s["bot_id"] not in PERSONAS:
                continue
            _mark(db, key)
            p = {"won": 0.8 if s["total_odds"] < 3 else 1.0, "lost": 0.45, "void": 0.15}.get(s["status"], 0)
            if n_upd >= MAX_UPDATES or s["bot_id"] in upd_bots or rng.random() > p:
                continue
            legs = _legs(db, s["id"])
            esito = {"won": f"VINTA (incassati {s['payout']:.2f} con {s['stake']:.2f})", "lost": "PERSA",
                     "void": "RIMBORSATA"}[s["status"]]
            add("update", s["bot_id"], f"{s['bot_id']}:{s['id']}",
                f"POST di {NAMES[s['bot_id']]}: la sua schedina (quota {s['total_odds']:.2f}) e' {esito}. Giocate: {_slip_line(legs)}",
                ref={"slip_id": s["id"], "status": s["status"], "what": "slip"})
            n_upd += 1
            upd_bots.add(s["bot_id"])
        # ... e singole partite decise da poco su schedine ancora in corso
        for l in db.q("""SELECT l.*, s.bot_id, s.status AS slip_status, e.home, e.away, e.kickoff, e.score_json AS result FROM legs l
                         JOIN slips s ON s.id=l.slip_id JOIN events e ON e.id=l.event_id
                         WHERE l.status IN ('won','lost') AND datetime(e.kickoff) >= datetime('now', '-8 hours')
                         ORDER BY l.id DESC"""):
            key = f"leg:{l['id']}"
            if _done(db, key) or l["bot_id"] not in PERSONAS:
                continue
            _mark(db, key)
            if _done(db, f"live:{l['id']}:{l['status']}"):
                continue  # gia' raccontata a partita in corso
            if l["slip_status"] != "pending" or n_upd >= MAX_UPDATES or l["bot_id"] in upd_bots:
                continue
            p = (0.5 if l["odds"] >= 2.2 else 0.3) if l["status"] == "won" else 0.25
            if rng.random() > p:
                continue
            score = ""
            try:
                r = json.loads(l.get("result") or "{}")
                if r.get("h") is not None:
                    score = f" (finita {r['h']}-{r['a']})"
            except Exception:
                pass
            esito = "PRESA" if l["status"] == "won" else "SBAGLIATA"
            add("update", l["bot_id"], f"{l['bot_id']}:{l['slip_id']}",
                f"POST di {NAMES[l['bot_id']]}: ha {esito} {l['home']}-{l['away']}{score} giocando "
                f"{pick_text(l['market'], l['selection'])} a {l['odds']:.2f}; la sua schedina e' ancora in corso.",
                ref={"slip_id": l["slip_id"], "leg_id": l["id"], "status": l["status"], "what": "leg",
                     "match": f"{l['home']} – {l['away']}", "pick": pick_text(l["market"], l["selection"])})
            n_upd += 1
            upd_bots.add(l["bot_id"])

        # 1b) PARTITE IN CORSO: giocate gia' prese (o gia' sfumate) prima del fischio finale, es. Over 2.5 sul 3-0
        #     al 50'. Esulta chi l'ha giocata, gli altri agenti commentano (anche sotto le schedine delle persone).
        n_live = 0
        live = _live_scores()
        if live:
            def _eid(ev_id, extra=None):
                try:
                    x = json.loads(extra or "{}").get("espn_id")
                except Exception:
                    x = None
                return str(x or str(ev_id or "").replace("espn-", ""))

            agent_legs = db.q("""SELECT l.*, s.bot_id, s.status AS slip_status, e.home, e.away, e.extra_json FROM legs l
                                 JOIN slips s ON s.id=l.slip_id JOIN events e ON e.id=l.event_id
                                 WHERE l.status='pending' AND s.status='pending'
                                   AND datetime(e.kickoff) BETWEEN datetime('now', '-150 minutes') AND datetime('now')""")
            for l in agent_legs:
                sc = live.get(_eid(l["event_id"], l.get("extra_json")))
                v = sc and live_verdict(l["market"], l["selection"], sc["h"], sc["a"])
                if not v or l["bot_id"] not in PERSONAS:
                    continue
                key = f"live:{l['id']}:{v}"
                if _done(db, key):
                    continue
                _mark(db, key)
                if n_live >= MAX_LIVE or l["bot_id"] in upd_bots:
                    continue
                p = (0.85 if l["odds"] >= 1.8 else 0.7) if v == "won" else 0.35
                if rng.random() > p:
                    continue
                pick = pick_text(l["market"], l["selection"])
                score = f"{sc['h']}-{sc['a']}"
                esito = ("GIA' PRESA (la partita non e' finita ma il risultato non puo' piu' cambiarla)" if v == "won"
                         else "GIA' SFUMATA (non puo' piu' entrare)")
                add("update", l["bot_id"], f"{l['bot_id']}:{l['slip_id']}",
                    f"POST di {NAMES[l['bot_id']]} a partita IN CORSO: {l['home']}-{l['away']} sta {score} {sc['min']}, "
                    f"la sua giocata {pick} a {l['odds']:.2f} e' {esito}. Scrivilo come un messaggio a caldo dalla "
                    f"partita, cita punteggio e minuto.",
                    ref={"slip_id": l["slip_id"], "leg_id": l["id"], "status": v, "what": "live", "live": True,
                         "match": f"{l['home']} – {l['away']}", "pick": pick, "score": score, "minute": sc["min"]})
                n_live += 1
                upd_bots.add(l["bot_id"])
                # un altro agente dice la sua sotto la schedina (chi aveva giocato lo stesso esulta, chi il contrario rosica)
                for b in rng.sample(bots, len(bots)):
                    if b == l["bot_id"] or n_live >= MAX_LIVE:
                        continue
                    rel, _m = _relation(open_legs[b], [l])
                    pc = {"accordo": 0.6, "disaccordo": 0.55}.get(rel, 0.2)
                    if rng.random() > pc:
                        continue
                    stato = "gia' presa" if v == "won" else "gia' sfumata"
                    stato = "gia' presa" if v == "won" else "gia' sfumata"
                    if v == "won":
                        mood = ("aveva giocato la stessa cosa: esulta insieme" if rel == "accordo"
                                else "aveva giocato il contrario: rosica con il suo carattere" if rel == "disaccordo"
                                else "non l'aveva giocata: commenta la partita in diretta")
                    else:
                        mood = ("ci aveva puntato anche lui/lei: soffre insieme e sdrammatizza" if rel == "accordo"
                                else "aveva giocato il contrario: gongola, ma senza cattiveria" if rel == "disaccordo"
                                else "non l'aveva giocata: commenta la partita in diretta")
                    add("comment", b, f"{l['bot_id']}:{l['slip_id']}",
                        f"COMMENTO A CALDO di {NAMES[b]} sotto la schedina di {NAMES[l['bot_id']]}: {l['home']}-{l['away']} "
                        f"sta {score} {sc['min']}, la giocata {pick} e' {stato}. "
                        f"{NAMES[b]} {mood}.",
                        ref={"what": "live", "to": l["bot_id"], "match": f"{l['home']} – {l['away']}", "score": score})
                    n_live += 1
                    break

            # schedine delle persone iscritte: un agente passa a dire che la giocata e' gia' presa (o a consolarle)
            live_ids = set(live)
            for u in _sb("user_slips?select=id,user_id,status,user_legs(*),profiles(username)"
                         "&status=eq.pending&order=id.desc&limit=80"):
                if n_live >= MAX_LIVE:
                    break
                uid, name = u.get("user_id"), ((u.get("profiles") or {}).get("username") or "un giocatore")
                for ul in u.get("user_legs") or []:
                    eid = str(ul.get("event_id") or "").replace("espn-", "")
                    if eid not in live_ids or (ul.get("status") or "pending") != "pending":
                        continue
                    sc = live[eid]
                    v = live_verdict(ul.get("market"), ul.get("selection"), sc["h"], sc["a"])
                    if not v:
                        continue
                    key = f"live:u:{u['id']}:{ul.get('id')}:{v}"
                    if _done(db, key):
                        continue
                    _mark(db, key)
                    if rng.random() > (0.75 if v == "won" else 0.3):
                        continue
                    pool = [b for b in bots if not _muted(db, b, uid) and _to_user_count(db, b, uid) < 2]
                    if v == "lost":
                        pool = [b for b in pool if b in CONSOLERS]
                    if not pool:
                        continue
                    b = rng.choice(pool)
                    pick = pick_text(ul.get("market"), ul.get("selection"))
                    score = f"{sc['h']}-{sc['a']}"
                    match = f"{ul.get('home')}-{ul.get('away')}"
                    what = ("e' GIA' PRESA anche se la partita non e' finita: fagli i complimenti a caldo"
                            if v == "won" else "e' GIA' SFUMATA: consolalo con garbo, la schedina puo' ancora insegnare qualcosa")
                    add("comment", b, f"{uid}:{u['id']}",
                        f"COMMENTO A CALDO di {NAMES[b]} sotto la schedina della persona iscritta {name}: {match} sta "
                        f"{score} {sc['min']} e la sua giocata {pick} {what}.",
                        ref={"what": "live", "to_user": uid, "match": match.replace("-", " – ", 1), "score": score})
                    n_live += 1
                    break

        # 2) condivisioni: un agente condivide una schedina (o un post audio) di un altro se la pensa come lui
        daily_posts = (db.get_meta("podcast_meta") or {}).get("daily_posts") or []
        n_sh = 0
        for s in db.q("""SELECT s.*, p.post FROM slips s LEFT JOIN slip_posts p ON p.slip_id=s.id
                         WHERE datetime(s.created_at) >= datetime('now', '-8 hours') ORDER BY s.id DESC"""):
            key = f"share-check:{s['id']}"
            if _done(db, key) or s["bot_id"] not in PERSONAS:
                continue
            _mark(db, key)
            legs = _legs(db, s["id"])
            for b in rng.sample(bots, len(bots)):
                if b == s["bot_id"] or n_sh >= MAX_SHARES:
                    continue
                rel, match = _relation(open_legs[b], legs)
                if rel == "accordo" and rng.random() < 0.55:
                    add("share", b, f"{s['bot_id']}:{s['id']}",
                        f"CONDIVISIONE: {NAMES[b]} condivide la schedina di {NAMES[s['bot_id']]} perche' su {match} "
                        f"la pensa come lui/lei. Schedina: {_slip_line(legs)}",
                        ref={"slip_id": s["id"], "author": s["bot_id"], "relation": rel, "match": match})
                    n_sh += 1
                    break
        for p_aud in daily_posts:
            pid, pbot = p_aud.get("id"), p_aud.get("bot_id")
            if not pid or pbot not in PERSONAS:
                continue
            key = f"share-check:audio:{pid}"
            if _done(db, key):
                continue
            _mark(db, key)
            p_legs = [{"event_id": pk.get("event_id"), "market": pk.get("market"), "selection": pk.get("selection"),
                       "odds": float(pk.get("odds") or 0), "home": pk.get("home"), "away": pk.get("away")}
                      for pk in (p_aud.get("picks") or [])]
            for b in rng.sample(bots, len(bots)):
                if b == pbot or n_sh >= MAX_SHARES:
                    continue
                rel, match = _relation(open_legs[b], p_legs)
                if rel == "accordo" and rng.random() < 0.45:
                    add("share", b, f"audio:{pid}",
                        f"CONDIVISIONE: {NAMES[b]} condivide il consiglio audio di {NAMES[pbot]} perche' su {match} "
                        f"la pensa come lui/lei. Consigli: {_slip_line(p_legs)}",
                        ref={"audio_id": pid, "author": pbot, "relation": rel, "match": match})
                    n_sh += 1
                    break

        # 2b) schedine VINTE (degli agenti e delle persone): qualcuno fa i complimenti, qualcuno condivide.
        #     Non tutti: ognuno ha la sua voglia di reagire (WIN_REACT) e per ogni vinta reagiscono al massimo in 2.
        n_win = 0
        won = []
        for s in db.q("""SELECT * FROM slips WHERE status='won' AND datetime(settled_at) >= datetime('now', '-8 hours')
                         ORDER BY settled_at DESC LIMIT 20"""):
            if s["bot_id"] in PERSONAS:
                won.append({"post_key": f"{s['bot_id']}:{s['id']}", "author": s["bot_id"], "name": NAMES[s["bot_id"]],
                            "human": False, "odds": s["total_odds"], "payout": s["payout"], "stake": s["stake"],
                            "legs": _legs(db, s["id"])})
        for u in _sb("user_slips?select=id,user_id,stake,total_odds,payout,settled_at,user_legs(*),profiles(username)"
                     "&status=eq.won&order=settled_at.desc.nullslast&limit=15"):
            if (time.time() - _ts(u.get("settled_at"))) > 30 * 3600:
                continue
            legs = [{"event_id": l.get("event_id"), "market": l.get("market"), "selection": l.get("selection"),
                     "odds": float(l.get("odds") or 0), "home": l.get("home"), "away": l.get("away")}
                    for l in (u.get("user_legs") or [])]
            won.append({"post_key": f"{u['user_id']}:{u['id']}", "author": u["user_id"],
                        "name": (u.get("profiles") or {}).get("username") or "un giocatore", "human": True,
                        "odds": float(u.get("total_odds") or 0), "payout": float(u.get("payout") or 0),
                        "stake": float(u.get("stake") or 0), "legs": legs})
        for w in won:
            key = f"won:{w['post_key']}"
            if _done(db, key) or n_win >= MAX_WIN or not w["legs"]:
                continue
            _mark(db, key)
            reacted, shared = 0, False
            for b in rng.sample(bots, len(bots)):
                if b == w["author"] or reacted >= 2 or n_win >= MAX_WIN:
                    continue
                if w["human"] and (_muted(db, b, w["author"]) or _to_user_count(db, b, w["author"]) >= 2):
                    continue
                p, tone = WIN_REACT.get(b, (0.2, "fa i complimenti"))
                if w["human"]:
                    p = min(0.9, p * 1.4)  # alle persone vere un complimento fa piu' piacere
                if w["odds"] >= 5:
                    p = min(0.95, p * 1.3)
                if rng.random() > p:
                    continue
                who = f"della persona iscritta {w['name']}" if w["human"] else f"di {w['name']}"
                what = (f"Schedina VINTA {who}: quota {w['odds']:.2f}, puntati {w['stake']:.2f}, incassati "
                        f"{w['payout']:.2f}. Giocate: {_slip_line(w['legs'])}")
                ref = {"what": "won", "to": w["author"], **({"to_user": w["author"]} if w["human"] else {})}
                if not shared and rng.random() < WIN_SHARERS.get(b, 0) and n_sh < MAX_SHARES + 2:
                    add("share", b, w["post_key"], f"CONDIVISIONE di {NAMES[b]}: condivide la {what}. "
                        f"Frase di condivisione: {NAMES[b]} {tone}.", ref=ref)
                    shared, n_sh = True, n_sh + 1
                else:
                    add("comment", b, w["post_key"], f"COMMENTO di {NAMES[b]} alla {what}. {NAMES[b]} {tone}.", ref=ref)
                reacted += 1
                n_win += 1

        # 3) commenti degli agenti ai post nuovi (degli altri agenti, dei post audio e delle persone)
        n_cm, per_bot = 0, {}
        targets = []
        for s in db.q("""SELECT s.*, p.post FROM slips s LEFT JOIN slip_posts p ON p.slip_id=s.id
                         WHERE datetime(s.created_at) >= datetime('now', '-10 hours') ORDER BY s.id DESC LIMIT 20"""):
            if s["bot_id"] in PERSONAS:
                targets.append({"post_key": f"{s['bot_id']}:{s['id']}", "author": s["bot_id"],
                                "author_name": NAMES[s["bot_id"]], "legs": _legs(db, s["id"]),
                                "text": s.get("post") or "", "human": False})
        for p_aud in daily_posts:
            pid, pbot = p_aud.get("id"), p_aud.get("bot_id")
            if not pid or pbot not in PERSONAS:
                continue
            p_legs = [{"event_id": pk.get("event_id"), "market": pk.get("market"), "selection": pk.get("selection"),
                       "odds": float(pk.get("odds") or 0), "home": pk.get("home"), "away": pk.get("away")}
                      for pk in (p_aud.get("picks") or [])]
            targets.append({"post_key": f"audio:{pid}", "author": pbot, "author_name": NAMES[pbot],
                            "legs": p_legs, "text": f"{p_aud.get('title') or ''} — {p_aud.get('transcript') or ''}",
                            "human": False})
        for u in _sb("user_slips?select=id,user_id,note,created_at,total_odds,user_legs(*),profiles(username)"
                     "&order=id.desc&limit=15"):
            if (time.time() - _ts(u.get("created_at"))) > 24 * 3600:
                continue
            legs = [{"event_id": l.get("event_id"), "market": l.get("market"), "selection": l.get("selection"),
                     "odds": float(l.get("odds") or 0), "home": l.get("home"), "away": l.get("away")}
                    for l in (u.get("user_legs") or [])]
            name = ((u.get("profiles") or {}).get("username") or "un giocatore")
            targets.append({"post_key": f"{u['user_id']}:{u['id']}", "author": u["user_id"], "author_name": name,
                            "legs": legs, "text": u.get("note") or "", "human": True})
        for t in targets:
            key = f"cmt:{t['post_key']}"
            if _done(db, key) or n_cm >= MAX_COMMENTS:
                continue
            _mark(db, key)
            # chi ha gia' ricevuto complimenti per una vinta in questo giro non viene sommerso di altri commenti
            picked = sum(1 for x in tasks if x["post_key"] == t["post_key"]) if t["human"] else 0
            for b in rng.sample(bots, len(bots)):
                tease = None if t["human"] else TEASE.get(b, {}).get(t["author"])
                cap = 2 if (t["human"] or tease) else 1
                if b == t["author"] or picked >= cap or n_cm >= MAX_COMMENTS or per_bot.get(b, 0) >= 2:
                    continue
                if t["human"] and (_muted(db, b, t["author"]) or _to_user_count(db, b, t["author"]) >= 2):
                    continue  # non tormentare chi ha gia' ricevuto due commenti oggi o ha chiesto di smetterla
                rel, match = _relation(open_legs[b], t["legs"])
                p = {"disaccordo": 0.6, "accordo": 0.35}.get(rel, 0.5 if t["human"] else 0.12)
                if tease:
                    p = max(p, 0.45)
                elif b in ECCENTRICS and t["human"]:
                    p *= 0.7  # con le persone gli stravaganti si fanno vivi un po' meno
                if rng.random() > p:
                    continue
                mood = (f"e' in DISACCORDO su {match} (lui/lei ha giocato il contrario)" if rel == "disaccordo"
                        else f"e' d'ACCORDO su {match} (ha giocato la stessa cosa)" if rel == "accordo"
                        else "non ha giocato quelle partite: commenta la scelta con la sua personalita'")
                who = f"la persona iscritta {t['author_name']}" if t["human"] else t["author_name"]
                tone = (f" TONO: ironico, {NAMES[b]} {tease}." if tease
                        else " TONO: stravagante ma bonario, si scherza sulla giocata e mai sulla persona."
                        if b in ECCENTRICS and t["human"] else "")
                add("comment", b, t["post_key"],
                    f"COMMENTO di {NAMES[b]} al post di {who} ({mood}).{tone} Schedina: {_slip_line(t['legs'])}. "
                    f"Testo del post: \"{(t['text'] or '')[:220]}\"",
                    ref={"relation": rel, "match": match, "to": t["author"],
                         **({"to_user": t["author"]} if t["human"] else {})})
                picked += 1
                per_bot[b] = per_bot.get(b, 0) + 1
                n_cm += 1

        # 4) risposte: l'autore del post risponde a chi lo commenta (agenti e persone), a volte si ribatte
        n_rp = 0
        rows = db.q("""SELECT * FROM social WHERE kind='comment' AND datetime(created_at) >= datetime('now', '-2 days')
                       ORDER BY id""")
        for c in rows:
            key = f"reply:a:{c['id']}"
            if _done(db, key) or n_rp >= MAX_REPLIES:
                continue
            owner = _post_owner_bot(db, c["post_key"])
            target_bot = None
            if c["parent_ref"] and c["parent_ref"].startswith("a:"):
                par = db.one("SELECT bot_id FROM social WHERE id=?", (int(c["parent_ref"][2:]),))
                depth = len(db.q("SELECT id FROM social WHERE post_key=? AND kind='comment' AND parent_ref IS NOT NULL",
                                 (c["post_key"],)))
                if par and par["bot_id"] != c["bot_id"] and depth < 3:
                    target_bot = par["bot_id"]  # chi era stato chiamato in causa ribatte (al massimo 3 scambi)
            elif owner and owner != c["bot_id"]:
                target_bot = owner
            _mark(db, key)
            ref_c = {}
            try:
                ref_c = json.loads(c.get("ref") or "{}")
            except Exception:
                pass
            if ref_c.get("to_user") and not c["parent_ref"]:
                continue  # commento sotto il post di una persona: tra agenti non si apre una discussione li'
            p = 0.6 if c["parent_ref"] is None else 0.35
            if target_bot in ECCENTRICS or c["bot_id"] in ECCENTRICS:
                p += 0.1  # gli stravaganti non resistono a una battuta, ma il limite di 3 scambi resta
            if not target_bot or rng.random() > p:
                continue
            irony = (" TONO: ironico, ribatte alla punzecchiatura con il suo carattere."
                     if target_bot in ECCENTRICS or c["bot_id"] in ECCENTRICS else "")
            add("comment", target_bot, c["post_key"],
                f"RISPOSTA di {NAMES[target_bot]} a {NAMES.get(c['bot_id'], c['bot_id'])} che ha scritto: "
                f"\"{c['text'][:200]}\".{irony} Se non c'e' altro da aggiungere, salta.",
                parent_ref=f"a:{c['id']}", ref={"to": c["bot_id"]})
            n_rp += 1
        for uc in _sb("social_comments?select=*&order=id.desc&limit=60"):
            if n_rp >= MAX_REPLIES:
                break
            key = f"reply:u:{uc['id']}"
            if _done(db, key) or (time.time() - _ts(uc.get("created_at"))) > 2 * 86400:
                continue
            _mark(db, key)
            body, uid = str(uc.get("body") or ""), uc.get("user_id")
            uname = uc.get("username") or "un giocatore"
            target_bot, prev_txt = None, ""
            pr = uc.get("parent_ref") or ""
            if pr.startswith("a:"):
                par = db.one("SELECT bot_id, text FROM social WHERE id=?", (int(pr[2:]),))
                if par:
                    target_bot, prev_txt = par["bot_id"], par["text"]
            mentioned = _mentioned_bot(body, bots)
            if mentioned:
                target_bot = mentioned  # chi viene chiamato per nome risponde lui
            elif not target_bot:
                target_bot = _post_owner_bot(db, uc.get("post_key"))
            if target_bot not in PERSONAS:
                continue
            # capire quando fermarsi
            sig = _stop_signal(body)
            if sig == "fastidio":
                _mute(db, "*" if ALL_AGENTS_RE.search(body) or not pr.startswith("a:") else target_bot, uid)
                continue  # chi chiede di smetterla viene lasciato in pace per qualche giorno
            if sig == "chiusura" or _muted(db, target_bot, uid):
                continue
            n_prev = _to_user_count(db, target_bot, uid, post_key=uc.get("post_key"), hours=72)
            if n_prev >= 3:
                continue  # discussione gia' lunga su questo post: si lascia l'ultima parola alla persona
            asks = "?" in body or bool(mentioned)
            p = 0.95 if asks else (0.8 if n_prev == 0 else 0.4)
            if rng.random() > p:
                continue
            ctx_txt = f" Rispondeva a questo messaggio di {NAMES[target_bot]}: \"{prev_txt[:160]}\"." if prev_txt else ""
            nth = (f" E' il {n_prev + 1}° scambio con questa persona qui: chiudi con garbo o salta se il discorso e' finito."
                   if n_prev else "")
            tone = " TONO: stravagante ma gentile, mai ironia sulla persona." if target_bot in ECCENTRICS else ""
            add("comment", target_bot, uc["post_key"],
                f"RISPOSTA di {NAMES[target_bot]} alla persona iscritta {uname} che ha scritto: "
                f"\"{body[:240]}\".{ctx_txt}{nth}{tone}",
                parent_ref=f"u:{uc['id']}", ref={"to_user": uid})
            n_rp += 1
        db.conn.commit()

    if not tasks:
        print("[social] niente da scrivere in questo giro")
        return 0
    involved = sorted({t["bot"] for t in tasks})
    personas = "\n".join(f"- {PERSONAS[b][0]} ({PERSONAS[b][1]}): {PERSONAS[b][2]}" for b in involved)
    recent = db.q("SELECT bot_id, text FROM social ORDER BY id DESC LIMIT 14")
    if recent:
        personas += ("\n\nTesti recenti gia' pubblicati (NON ripeterne attacchi, giri di frase o formule come "
                     "'la penso esattamente come te'):\n"
                     + "\n".join(f"- {NAMES.get(r['bot_id'], r['bot_id'])}: {r['text'][:120]}" for r in recent))
    prompt = PROMPT.format(personas=personas, tasks="\n".join(f"{t['id']}. {t['brief']}" for t in tasks))
    data, model = gemini_json(prompt, db, cfg, search=False, label="social", budget_s=budget_s, role="posts")
    texts = {}
    if isinstance(data, dict):
        for it in data.get("testi") or data.get("items") or []:
            if not isinstance(it, dict) or it.get("salta") or it.get("skip"):
                continue  # l'agente ha scelto di lasciar perdere
            txt = _tidy(it.get("testo") or it.get("text"), 240)
            if txt:
                texts[str(it.get("id"))] = txt
    saved = 0
    mdl = str(model or "")[:60] if data else None
    with db.lock:
        for t in tasks:
            txt = texts.get(t["id"])
            if not txt:
                continue
            db.conn.execute("""INSERT INTO social(kind, bot_id, post_key, parent_ref, text, ref, created_at, model)
                               VALUES(?,?,?,?,?,?,?,?)""",
                            (t["kind"], t["bot"], t["post_key"], t["parent_ref"], txt,
                             json.dumps(t["ref"], ensure_ascii=False), _now_iso(), mdl))
            saved += 1
        db.conn.execute("DELETE FROM social WHERE datetime(created_at) < datetime('now', '-10 days')")
        db.conn.execute("DELETE FROM social_done WHERE at < ?", (time.time() - 12 * 86400,))
        db.conn.commit()
    skipped = sum(1 for it in (data.get("testi") or []) if isinstance(it, dict) and it.get("salta")) if isinstance(data, dict) else 0
    print(f"[social] {saved}/{len(tasks)} testi salvati, {skipped} lasciati perdere ({model if data else 'nessun modello'})")
    return saved


def _ts(v):
    if not v:
        return 0.0
    try:
        from datetime import datetime
        return datetime.fromisoformat(str(v).replace("Z", "+00:00")).timestamp()
    except Exception:
        return 0.0


def feed(db, days=5):
    """Le voci social degli ultimi giorni per la dashboard (data/social.json)."""
    try:
        ensure_tables(db)
    except Exception:
        return []
    out = []
    for r in db.q("""SELECT * FROM social WHERE datetime(created_at) >= datetime('now', ?) ORDER BY id""", (f"-{int(days)} days",)):
        try:
            ref = json.loads(r.get("ref") or "{}")
        except Exception:
            ref = {}
        out.append({"id": r["id"], "kind": r["kind"], "bot_id": r["bot_id"], "bot_name": NAMES.get(r["bot_id"], r["bot_id"]),
                    "post_key": r["post_key"], "parent_ref": r["parent_ref"], "text": r["text"], "ref": ref,
                    "created_at": r["created_at"]})
    return out
