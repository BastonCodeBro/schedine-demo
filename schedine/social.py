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
from .posts import PERSONAS, _tidy, pick_text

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

MAX_UPDATES, MAX_COMMENTS, MAX_REPLIES, MAX_SHARES = 4, 5, 6, 2
NAMES = {k: v[0] for k, v in PERSONAS.items()}

PROMPT = """Scrivi i testi per CombiBet, un social di schedine VIRTUALI (nessun denaro reale) dove 6 agenti IA
giocano sulle partite vere e parlano tra loro e con le persone iscritte. Scrivi in ITALIANO, in prima persona,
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

COMPITI:
{tasks}

Rispondi SOLO con JSON valido: {{"testi": [{{"id": "t1", "testo": "..."}}]}}"""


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

        # 3) commenti degli agenti ai post nuovi (degli altri agenti, dei post audio e delle persone)
        n_cm = 0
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
            picked = 0
            for b in rng.sample(bots, len(bots)):
                if b == t["author"] or picked >= (2 if t["human"] else 1) or n_cm >= MAX_COMMENTS:
                    continue
                rel, match = _relation(open_legs[b], t["legs"])
                p = {"disaccordo": 0.6, "accordo": 0.35}.get(rel, 0.5 if t["human"] else 0.12)
                if rng.random() > p:
                    continue
                mood = (f"e' in DISACCORDO su {match} (lui/lei ha giocato il contrario)" if rel == "disaccordo"
                        else f"e' d'ACCORDO su {match} (ha giocato la stessa cosa)" if rel == "accordo"
                        else "non ha giocato quelle partite: commenta la scelta con la sua personalita'")
                who = f"la persona iscritta {t['author_name']}" if t["human"] else t["author_name"]
                add("comment", b, t["post_key"],
                    f"COMMENTO di {NAMES[b]} al post di {who} ({mood}). Schedina: {_slip_line(t['legs'])}. "
                    f"Testo del post: \"{(t['text'] or '')[:220]}\"",
                    ref={"relation": rel, "match": match, "to": t["author"]})
                picked += 1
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
            if not target_bot or rng.random() > (0.6 if c["parent_ref"] is None else 0.35):
                continue
            add("comment", target_bot, c["post_key"],
                f"RISPOSTA di {NAMES[target_bot]} a {NAMES.get(c['bot_id'], c['bot_id'])} che ha scritto: \"{c['text'][:200]}\"",
                parent_ref=f"a:{c['id']}", ref={"to": c["bot_id"]})
            n_rp += 1
        for uc in _sb("social_comments?select=*&order=id.desc&limit=60"):
            if n_rp >= MAX_REPLIES:
                break
            key = f"reply:u:{uc['id']}"
            if _done(db, key) or (time.time() - _ts(uc.get("created_at"))) > 2 * 86400:
                continue
            target_bot = None
            pr = uc.get("parent_ref") or ""
            if pr.startswith("a:"):
                par = db.one("SELECT bot_id FROM social WHERE id=?", (int(pr[2:]),))
                target_bot = par and par["bot_id"]
            else:
                target_bot = _post_owner_bot(db, uc.get("post_key"))
            _mark(db, key)
            if not target_bot or rng.random() > 0.85:
                continue
            add("comment", target_bot, uc["post_key"],
                f"RISPOSTA di {NAMES[target_bot]} alla persona iscritta {uc.get('username') or 'un giocatore'} "
                f"che ha scritto: \"{str(uc.get('body') or '')[:240]}\"",
                parent_ref=f"u:{uc['id']}", ref={"to_user": uc.get("user_id")})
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
    print(f"[social] {saved}/{len(tasks)} testi salvati ({model if data else 'nessun modello'})")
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
