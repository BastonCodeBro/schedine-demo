"""Post social degli agenti, scritti da Google Gemini (piano gratuito).

Gemini 4 Hydrogen, il modello piu' potente, e' riservato a Sofia per creare le schedine: i post li scrive
il secondo modello (Gemini 3.8 Flash, poi le riserve) e, se a Hydrogen avanza quota, i post delle schedine
in corso vengono riscritti con Hydrogen.

Per ogni schedina nuova l'agente pubblica un post in prima persona, con il suo carattere,
che spiega in parole semplici perche' l'ha giocata (squadre, notizie, assenze, forma).
Quando la schedina si chiude scrive anche un breve commento (esultanza o mea culpa).

I testi vivono nella tabella `slip_posts` e vengono esportati insieme alle schedine.
Un'unica chiamata a giro raccoglie tutte le schedine senza testo, cosi' si resta nel piano gratuito.
"""
import json
import re
import time

from .ai_agent import gemini_json

MAX_POSTS = 18        # schedine nuove per chiamata
MAX_REACTIONS = 10    # commenti a schedine chiuse per chiamata
MAX_UPGRADES = 8      # post da riscrivere con Gemini 4 Hydrogen quando ha quota avanzata
PREFERRED = "gemini-4-hydrogen"   # riservato a Sofia per creare le schedine
HYDROGEN_DAILY = 3    # massimo chiamate Hydrogen al giorno per i post
SOFIA_GAP = 60 * 60   # Hydrogen per i post solo se Sofia non deve giocare entro 1 ora
RETRY_AFTER = 50 * 60  # se Gemini non risponde, riprova al giro dopo

PERSONAS = {
    "value": ("Marco", "lo Sharp",
              "ex trader, freddo e ironico, frasi brevi e taglienti. Parla di 'prezzo sbagliato' e di quote "
              "che pagano piu' del dovuto. Non si esalta mai, quando vince fa spallucce."),
    "favoriti": ("Giulia", "la Prudente",
                 "calma, concreta, materna. Gioca solo squadre in forma e senza assenze pesanti. "
                 "Usa immagini quotidiane ('vado sul sicuro come il caffe' al bar'). Odia i colpi di testa."),
    "goal": ("Luca", "il Matematico",
             "nerd entusiasta dei numeri ma li spiega come a un amico, con paragoni e battute. "
             "Parla di gol fatti e subiti, di tendenze, di 'i conti tornano'."),
    "ia": ("Sofia", "l'Analista IA",
           "intelligenza artificiale brillante e curiosa, racconta la storia della partita come una giornalista: "
           "notizie, motivazioni, clima, rivalita'. Tono vivace, qualche emoji ogni tanto."),
    "caos": ("Andrea", "il Segugio",
             "cronista d'assalto a caccia di scoop: assenze dell'ultima ora, spogliatoi in crisi, turnover. "
             "Tono da soffiata ('mi e' arrivata una voce...'), incalzante."),
    "decision": ("Davide", "il Calibratore",
                 "riflessivo e controcorrente: valuta le partite senza guardare le quote e poi confronta. "
                 "Tono pacato, un po' filosofico, ama dire quando la pensa diversamente da tutti."),
}

SCHEMA_SQL = """CREATE TABLE IF NOT EXISTS slip_posts (
    slip_id INTEGER PRIMARY KEY, post TEXT, reaction TEXT, model TEXT, at REAL, tries INTEGER DEFAULT 0
)"""

PROMPT = """Sei l'autore dei post di CombiBet, un social di schedine VIRTUALI (nessun denaro reale) dove 6 agenti IA
pubblicano le loro giocate sulle partite di calcio vere. Scrivi in ITALIANO, in prima persona, come se ogni agente
postasse sul proprio profilo. Ogni agente ha la sua voce:
{personas}

REGOLE (importantissime):
- Ogni testo deve essere DIVERSO da tutti gli altri e dai post recenti indicati: cambia attacco, struttura e parole.
  Vietato iniziare due testi nello stesso modo. Vietate frasi fatte generiche tipo "ho trovato una quota piu' alta del normale".
- Cita sempre squadre e motivi CONCRETI presi dai dati (forma, casa/trasferta, assenze, notizie, classifica, derby...).
- Linguaggio semplice per chi non e' esperto: niente sigle o gergo (vietati EV, Kelly, Dixon-Coles, xG, CLV, Brier,
  "valore atteso", percentuali, decimali delle quote). Puoi dire "quota bassa/alta", "favorita", "sorpresa".
- Non inventare fatti che non sono nei dati. Niente inviti a scommettere soldi veri.
- POST di una schedina nuova: 1-3 frasi, massimo 260 caratteri, al massimo 1 emoji.
- REAZIONE a una schedina chiusa: 1-2 frasi, massimo 160 caratteri, nel carattere dell'agente
  (vinta: esulta o sdrammatizza; persa: ammette e cita cosa e' andato storto; rimborsata: commento breve).

Schedine NUOVE da commentare:
{new_items}

Schedine CHIUSE da commentare:
{settled_items}

Rispondi SOLO con JSON valido:
{{"posts": [{{"id": 123, "testo": "..."}}], "reazioni": [{{"id": 99, "testo": "..."}}]}}
"""


def ensure_table(db):
    with db.lock:
        db.conn.execute(SCHEMA_SQL)
        db.conn.commit()


def pick_text(market, sel, home, away):
    """Versione Python (ridotta) del testo semplice della giocata usato nella dashboard."""
    m, s, H, A = str(market or ""), str(sel or ""), home or "casa", away or "ospite"
    esito = {"1": f"vince {H}", "2": f"vince {A}", "X": "pareggio"}
    if m == "1X2":
        return esito.get(s, s)
    if m == "HT1X2":
        return f"{esito.get(s, s)} nel primo tempo"
    if m == "DC":
        return {"1X": f"{H} non perde", "X2": f"{A} non perde", "12": "non finisce pari"}.get(s, s)
    if m == "DNB":
        return f"{esito.get(s, s)} (rimborso se pari)"
    r = re.match(r"^(HT)?OU(\d+(?:\.\d+)?)$", m)
    if r:
        line = float(r.group(2))
        tempo = " nel primo tempo" if r.group(1) else ""
        return (f"almeno {int(line) + 1} gol{tempo}" if s == "Over" else
                (f"nessun gol{tempo}" if int(line) == 0 else f"al massimo {int(line)} gol{tempo}"))
    r = re.match(r"^([HA])OU(\d+(?:\.\d+)?)$", m)
    if r:
        team, line = (H if r.group(1) == "H" else A), float(r.group(2))
        return f"{team} segna almeno {int(line) + 1} gol" if s == "Over" else f"{team} segna al massimo {int(line)} gol"
    if m == "GGNG":
        return "segnano entrambe" if s == "GG" else "almeno una non segna"
    if m == "CS":
        return f"risultato esatto {s}"
    if m == "MG":
        return f"tra {s.replace('-', ' e ')} gol in tutto"
    r = re.match(r"^([12X])\+(Over|Under)$", s) if m == "COMBO" else None
    if r:
        return f"{esito.get(r.group(1), r.group(1))} e {'almeno 3 gol' if r.group(2) == 'Over' else 'al massimo 2 gol'}"
    if m == "PD":
        return f"totale gol {s.lower()}"
    r = re.match(r"^AH([+-]\d+(?:\.\d+)?)$", m)
    if r:
        return f"handicap {r.group(1)} su {H if s == '1' else A}"
    return f"{m} {s}"


def _clean_note(note):
    note = re.sub(r"\([^)]*@[^)]*\)", "", str(note or ""))
    note = re.sub(r"@\s*\d+[.,]\d+", "", note)
    return re.sub(r"\s{2,}", " ", note).strip()[:260]


def _slip_block(db, s, with_news=True):
    legs = db.q("""SELECT l.market, l.selection, l.status, e.home, e.away, e.league, e.kickoff, e.score_json,
                          i.data AS intel, d.data AS dossier
                   FROM legs l LEFT JOIN events e ON e.id=l.event_id
                   LEFT JOIN intel i ON i.event_id=l.event_id
                   LEFT JOIN dossiers d ON d.event_id=l.event_id
                   WHERE l.slip_id=? ORDER BY l.id""", (s["id"],))
    kind = (json.loads(s["system_json"]).get("short") if s.get("system_json") else None) or \
        ("singola" if len(legs) == 1 else f"multipla da {len(legs)}")
    lines = [f"- id {s['id']} | agente: {PERSONAS.get(s['bot_id'], (s['bot_id'],))[0]} | {kind} | "
             f"quota totale {'bassa' if s['total_odds'] < 2 else 'media' if s['total_odds'] < 6 else 'alta'}"]
    for l in legs[:6]:
        it = json.loads(l.get("intel") or "null") or {}
        dos = json.loads(l.get("dossier") or "null") or {}
        hs, as_ = dos.get("home_stats") or {}, dos.get("away_stats") or {}
        bits = [f"  * {l['home']} - {l['away']} ({l['league']}): giocata = {pick_text(l['market'], l['selection'], l['home'], l['away'])}"]
        if s["status"] != "pending":
            sc = json.loads(l.get("score_json") or "null") or {}
            if sc.get("h") is not None:
                bits.append(f"finita {sc.get('h')}-{sc.get('a')}, selezione {'presa' if l['status'] == 'won' else 'sbagliata' if l['status'] == 'lost' else l['status']}")
        if with_news:
            rk_h, rk_a = (dos.get("rank_home") or {}).get("rank"), (dos.get("rank_away") or {}).get("rank")
            if rk_h and rk_a:
                bits.append(f"classifica {rk_h}a contro {rk_a}a")
            if hs.get("form5") or as_.get("form5"):
                bits.append(f"forma ultime 5 (W=vinta) casa {hs.get('form5', '?')}, ospite {as_.get('form5', '?')}")
            ass = (it.get("assenze_casa") or dos.get("injuries_home") or [])[:3]
            asa = (it.get("assenze_ospite") or dos.get("injuries_away") or [])[:3]
            if ass:
                bits.append(f"assenti {l['home']}: {', '.join(map(str, ass))}")
            if asa:
                bits.append(f"assenti {l['away']}: {', '.join(map(str, asa))}")
            sint = str(it.get("sintesi") or "").strip()
            if sint:
                bits.append(f"notizie: {sint[:220]}")
            else:
                news = [str(x) for x in (it.get("notizie_chiave") or [])[:2]]
                if news:
                    bits.append("notizie: " + " / ".join(n[:120] for n in news))
        lines.append("; ".join(bits))
    if len(legs) > 6:
        lines.append(f"  * ... e altre {len(legs) - 6} partite")
    note = _clean_note(s.get("note"))
    if note and with_news:
        lines.append(f"  ragionamento interno dell'agente (da riscrivere in parole semplici): {note}")
    if s["status"] != "pending":
        esito = {"won": "VINTA", "lost": "PERSA", "void": "RIMBORSATA"}.get(s["status"], s["status"])
        lines.append(f"  esito schedina: {esito}")
    return "\n".join(lines)


def _hydrogen_left(db, now):
    """Hydrogen e' riservato a Sofia per creare le schedine. Per i post si usa solo la quota avanzata:
    non in pausa per limiti, Sofia ha gia' giocato in questa finestra (prossima chiamata tra oltre 1 ora)
    e al massimo HYDROGEN_DAILY chiamate al giorno."""
    if (db.get_meta("ai_blocked") or {}).get(PREFERRED, 0) > now:
        return False
    if float(db.get_meta("ai_next_call", 0) or 0) - now < SOFIA_GAP:
        return False
    used = db.get_meta("posts_hydrogen") or {}
    return used.get("day") != time.strftime("%Y-%m-%d", time.gmtime(now)) or int(used.get("n", 0)) < HYDROGEN_DAILY


def update(db, cfg=None, budget_s=150):
    """Scrive i post mancanti con il secondo modello piu' potente (Gemini 3.8 Flash e riserve);
    poi, se Hydrogen ha quota avanzata, riscrive con Hydrogen i post delle schedine in corso.
    Restituisce il numero di testi salvati."""
    ensure_table(db)
    now = time.time()
    new_rows = db.q(
        """SELECT s.* FROM slips s LEFT JOIN slip_posts p ON p.slip_id=s.id
           WHERE (p.post IS NULL OR p.post='') AND (p.at IS NULL OR p.at < ?)
             AND s.created_at >= datetime('now', '-4 days')
           ORDER BY s.id DESC LIMIT ?""", (now - RETRY_AFTER, MAX_POSTS))
    settled = db.q(
        """SELECT s.* FROM slips s LEFT JOIN slip_posts p ON p.slip_id=s.id
           WHERE s.status!='pending' AND (p.reaction IS NULL OR p.reaction='')
             AND COALESCE(p.tries, 0) < 3
             AND s.settled_at >= datetime('now', '-2 days')
           ORDER BY s.settled_at DESC LIMIT ?""", (MAX_REACTIONS,))
    saved = 0
    if new_rows or settled:
        saved += _write(db, cfg, new_rows, settled, now, budget_s, label="post", role="posts")

    if _hydrogen_left(db, now):
        ups = db.q(
            """SELECT s.* FROM slips s JOIN slip_posts p ON p.slip_id=s.id
               WHERE s.status='pending' AND p.post IS NOT NULL AND p.post!=''
                 AND COALESCE(p.model, '') NOT LIKE ? AND s.created_at >= datetime('now', '-3 days')
               ORDER BY s.id DESC LIMIT ?""", (PREFERRED + "%", MAX_UPGRADES))
        if ups:
            day = time.strftime("%Y-%m-%d", time.gmtime(now))
            used = db.get_meta("posts_hydrogen") or {}
            n = int(used.get("n", 0)) if used.get("day") == day else 0
            db.set_meta("posts_hydrogen", {"day": day, "n": n + 1})
            saved += _write(db, cfg, ups, [], now, min(budget_s, 120), label="post-hydrogen", role="posts",
                            only=(PREFERRED,), upgrade=True)
    return saved


def _write(db, cfg, rows, settled, now, budget_s, label, role, only=None, upgrade=False):
    bots = sorted({r["bot_id"] for r in rows + settled})
    personas = "\n".join(f"- {PERSONAS[b][0]} ({PERSONAS[b][1]}): {PERSONAS[b][2]}" for b in bots if b in PERSONAS)
    skip = {r["id"] for r in rows} if upgrade else set()
    recent = [r for r in db.q("""SELECT s.id, s.bot_id, p.post FROM slip_posts p JOIN slips s ON s.id=p.slip_id
                     WHERE p.post IS NOT NULL AND p.post!='' ORDER BY p.slip_id DESC LIMIT 24""") if r["id"] not in skip][:12]
    if recent:
        personas += "\n\nPost recenti gia' pubblicati (NON ripeterne attacchi o frasi):\n" + \
            "\n".join(f"- {PERSONAS.get(r['bot_id'], (r['bot_id'],))[0]}: {r['post'][:140]}" for r in recent)
    prompt = PROMPT.format(
        personas=personas,
        new_items="\n".join(_slip_block(db, s) for s in rows) or "(nessuna)",
        settled_items="\n".join(_slip_block(db, s, with_news=False) for s in settled) or "(nessuna)",
    )
    data, model = gemini_json(prompt, db, cfg, search=False, label=label, budget_s=budget_s, role=role,
                              only=only, allow_fallback=not upgrade)

    new_ids = {r["id"] for r in rows}
    set_ids = {r["id"] for r in settled}
    posts, reacts = {}, {}
    if isinstance(data, dict):
        for it in data.get("posts") or []:
            try:
                sid = int(it.get("id"))
            except (TypeError, ValueError):
                continue
            txt = _tidy(it.get("testo") or it.get("text"), 320)
            if sid in new_ids and txt:
                posts[sid] = txt
        for it in data.get("reazioni") or data.get("reactions") or []:
            try:
                sid = int(it.get("id"))
            except (TypeError, ValueError):
                continue
            txt = _tidy(it.get("testo") or it.get("text"), 220)
            if sid in set_ids and txt:
                reacts[sid] = txt
    mdl = str(model or "")[:60] if data else None
    if upgrade and not (mdl or "").startswith(PREFERRED):
        posts = {}  # un post gia' scritto si sostituisce solo con Hydrogen
    saved = 0
    with db.lock:
        for sid in new_ids | set_ids:
            db.conn.execute("INSERT OR IGNORE INTO slip_posts(slip_id, at, tries) VALUES(?, 0, 0)", (sid,))
            if sid in posts:
                db.conn.execute("UPDATE slip_posts SET post=?, model=?, at=? WHERE slip_id=?", (posts[sid], mdl, now, sid))
                saved += 1
            elif sid in new_ids and not upgrade:
                db.conn.execute("UPDATE slip_posts SET at=? WHERE slip_id=?", (now, sid))
            if sid in reacts:
                db.conn.execute("UPDATE slip_posts SET reaction=?, model=COALESCE(model, ?) WHERE slip_id=?", (reacts[sid], mdl, sid))
                saved += 1
            elif sid in set_ids:
                db.conn.execute("UPDATE slip_posts SET tries=COALESCE(tries, 0)+1 WHERE slip_id=?", (sid,))
        db.conn.commit()
    what = "riscritti con Hydrogen" if upgrade else "scritti"
    print(f"[{label}] {len(posts)} post e {len(reacts)} reazioni {what} ({model if data else 'nessun modello'})")
    return saved


def _tidy(t, limit):
    t = re.sub(r"\s+", " ", str(t or "")).strip().strip('"').strip()
    if len(t) > limit:
        cut = t[:limit]
        t = cut[: max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? ")) + 1] or cut.rstrip() + "…"
    return t
