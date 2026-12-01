"""Memoria individuale persistente per tutti i 27 agenti IA.

Ogni agente mantiene una propria memoria nella tabella `agent_memory` che si aggiorna
automaticamente dai fatti reali del DB (strisce, umore, squadre portafortuna/bestie nere,
beffe al 90', grosse vincite, battibecchi con altri agenti) e dalle conversazioni con le
persone vere (nomi, argomenti, numero di scambi, note personali), piu' eventuali ricordi
narrativi estratti dai turni social (a zero chiamate LLM extra).
"""
import json
import re
import time
from collections import defaultdict

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS agent_memory (
    bot_id TEXT PRIMARY KEY,
    mood TEXT,
    episodic_json TEXT,
    people_json TEXT,
    teams_json TEXT,
    rivals_json TEXT,
    bio_diary TEXT,
    updated_at REAL
);
"""

MAX_EPISODIC = 12
MAX_PEOPLE = 40
MAX_RIVALS = 10


def ensure_table(db):
    with db.lock:
        db.conn.execute(SCHEMA_SQL)
        db.conn.commit()


def _loads(raw, default):
    if not raw:
        return default
    try:
        v = json.loads(raw)
        return v if isinstance(v, type(default)) else default
    except Exception:
        return default


def get_memory(db, bot_id):
    """Restituisce il dizionario memoria dell'agente (sempre valido, anche se vuoto)."""
    ensure_table(db)
    r = db.one("SELECT * FROM agent_memory WHERE bot_id=?", (bot_id,))
    if not r:
        return {
            "bot_id": bot_id,
            "mood": "",
            "episodic": [],
            "people": {},
            "teams": {},
            "rivals": {},
            "bio_diary": "",
            "updated_at": 0.0,
        }
    return {
        "bot_id": bot_id,
        "mood": r.get("mood") or "",
        "episodic": _loads(r.get("episodic_json"), []),
        "people": _loads(r.get("people_json"), {}),
        "teams": _loads(r.get("teams_json"), {}),
        "rivals": _loads(r.get("rivals_json"), {}),
        "bio_diary": r.get("bio_diary") or "",
        "updated_at": float(r.get("updated_at") or 0.0),
    }


def _save_memory(db, mem, commit=True):
    ensure_table(db)
    # trim per mantenere il DB leggero
    episodic = (mem.get("episodic") or [])[-MAX_EPISODIC:]
    people = mem.get("people") or {}
    if len(people) > MAX_PEOPLE:
        keep_keys = sorted(people, key=lambda k: float((people[k] or {}).get("last_at") or 0), reverse=True)[:MAX_PEOPLE]
        people = {k: people[k] for k in keep_keys}
    rivals = mem.get("rivals") or {}
    if len(rivals) > MAX_RIVALS:
        keep_r = sorted(rivals, key=lambda k: float((rivals[k] or {}).get("last_at") or 0), reverse=True)[:MAX_RIVALS]
        rivals = {k: rivals[k] for k in keep_r}
    with db.lock:
        db.conn.execute(
            """INSERT OR REPLACE INTO agent_memory
               (bot_id, mood, episodic_json, people_json, teams_json, rivals_json, bio_diary, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                mem["bot_id"],
                str(mem.get("mood") or "")[:240],
                json.dumps(episodic, ensure_ascii=False, separators=(",", ":")),
                json.dumps(people, ensure_ascii=False, separators=(",", ":")),
                json.dumps(mem.get("teams") or {}, ensure_ascii=False, separators=(",", ":")),
                json.dumps(rivals, ensure_ascii=False, separators=(",", ":")),
                str(mem.get("bio_diary") or "")[:500],
                time.time(),
            ),
        )
        if commit:
            db.conn.commit()


def _has_table(db, name):
    return bool(db.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)))


def _compute_mood(bot_id, bots_rank, recent_slips, profit_3d):
    """Sintetizza lo stato d'animo reale dell'agente dalla sua striscia e posizione."""
    bits = []
    pos, total, eq, ahead_name, ahead_gap = bots_rank.get(bot_id, (None, 0, 1000.0, None, 0.0))
    if recent_slips:
        streak_kind = recent_slips[0]["status"]
        streak = 0
        for s in recent_slips:
            if s["status"] == streak_kind:
                streak += 1
            else:
                break
        if streak_kind == "won" and streak >= 3:
            bits.append(f"gasatissimo: {streak} schedine vinte di fila")
        elif streak_kind == "won" and streak == 2:
            bits.append("in fiducia: 2 vinte di fila")
        elif streak_kind == "won":
            bits.append("di buon umore dopo l'ultima vincita")
        elif streak_kind == "lost" and streak >= 4:
            bits.append(f"un po' frustrato ma in cerca di riscatto ({streak} perse di fila)")
        elif streak_kind == "lost" and streak >= 2:
            bits.append(f"pungolato dalle ultime {streak} perse, vuole rifarsi")
        elif streak_kind == "lost":
            bits.append("ha appena incassato una sconfitta ma resta concentrato")
    if profit_3d >= 60:
        bits.append(f"+{profit_3d:.0f}€ negli ultimi 3 giorni")
    elif profit_3d <= -60:
        bits.append(f"{profit_3d:.0f}€ negli ultimi 3 giorni")
    if pos == 1:
        bits.append("è 1° in classifica e vuole difendere la vetta")
    elif pos and pos <= 3:
        bits.append(f"è {pos}° sul podio" + (f" (a {ahead_gap:.0f}€ da {ahead_name})" if ahead_name else ""))
    elif pos and total and pos >= total - 2:
        bits.append(f"è in fondo ({pos}°/{total}) e sogna la rimonta")
    elif pos and ahead_name and ahead_gap <= 80:
        bits.append(f"è {pos}° a soli {ahead_gap:.0f}€ da {ahead_name}")
    return "; ".join(bits) if bits else "sereno e pronto a studiare le prossime partite"


_LAST_SYNC = {}


def sync_factual_memory(db, force=False):
    """Aggiorna la memoria fattuale di tutti gli agenti dal DB (zero chiamate LLM)."""
    now_ts = time.time()
    sync_key = getattr(db, "path", id(db))
    if not force and now_ts - _LAST_SYNC.get(sync_key, 0.0) < 60.0:
        return
    _LAST_SYNC[sync_key] = now_ts
    ensure_table(db)
    bots = db.q("SELECT id, name, bankroll FROM bots")
    if not bots:
        return
    # Classifica attuale (bankroll + at_risk)
    equities = {}
    for b in bots:
        ar = db.one("SELECT COALESCE(SUM(stake),0) AS r FROM slips WHERE bot_id=? AND status='pending'", (b["id"],))["r"]
        equities[b["id"]] = (b["bankroll"] or 0.0) + (ar or 0.0)
    ordered = sorted(bots, key=lambda b: -equities[b["id"]])
    bots_rank = {}
    for idx, b in enumerate(ordered):
        ahead = ordered[idx - 1] if idx > 0 else None
        gap = (equities[ahead["id"]] - equities[b["id"]]) if ahead else 0.0
        bots_rank[b["id"]] = (idx + 1, len(ordered), equities[b["id"]], ahead["name"] if ahead else None, gap)

    has_social = _has_table(db, "social")
    bot_names = {b["id"]: b["name"] for b in bots}

    for b in bots:
        bid = b["id"]
        mem = get_memory(db, bid)

        # 1) Ultime schedine chiuse -> umore + ricordi episodici automatici (grosse vincite / beffe)
        recent = db.q(
            """SELECT id, stake, payout, total_odds, status, settled_at
               FROM slips WHERE bot_id=? AND status IN ('won','lost')
               ORDER BY settled_at DESC, id DESC LIMIT 12""",
            (bid,),
        )
        p3d_row = db.one(
            """SELECT COALESCE(SUM(CASE WHEN status='won' THEN payout-stake WHEN status='lost' THEN -stake ELSE 0 END), 0) AS p
               FROM slips WHERE bot_id=? AND status IN ('won','lost')
                 AND datetime(settled_at) >= datetime('now', '-3 days')""",
            (bid,),
        )
        profit_3d = float((p3d_row or {}).get("p") or 0.0)
        mem["mood"] = _compute_mood(bid, bots_rank, recent, profit_3d)

        existing_ids = {e.get("id") for e in mem["episodic"] if isinstance(e, dict) and e.get("id")}
        for s in reversed(recent[:8]):
            ev_key = f"slip:{s['id']}"
            if ev_key in existing_ids:
                continue
            legs = db.q(
                """SELECT l.market, l.selection, l.status, e.home, e.away
                   FROM legs l LEFT JOIN events e ON e.id=l.event_id
                   WHERE l.slip_id=?""",
                (s["id"],),
            )
            if not legs:
                continue
            day = str(s.get("settled_at") or "")[5:10]
            note = None
            if s["status"] == "won" and (float(s["total_odds"] or 0) >= 3.5 or float(s["payout"] or 0) >= 70):
                sc_leg = next((l for l in legs if l["market"] == "SCORER"), None)
                if sc_leg:
                    note = f"{day}: colpo da {s['payout']:.0f}€ (quota {s['total_odds']:.1f}) con marcatore {sc_leg['selection']}!"
                else:
                    sample = ", ".join(f"{l['home']}-{l['away']}" for l in legs[:2])
                    note = f"{day}: bella cassa da {s['payout']:.0f}€ (quota {s['total_odds']:.1f}) su {sample}"
            elif s["status"] == "lost" and len(legs) >= 3:
                lost_legs = [l for l in legs if l["status"] == "lost"]
                if len(lost_legs) == 1:
                    ll = lost_legs[0]
                    note = f"{day}: beffa su multipla da {len(legs)} partite, saltata solo per {ll['home']}-{ll['away']} ({ll['selection']})"
            if note:
                mem["episodic"].append({"id": ev_key, "kind": "slip", "text": note, "at": time.time()})
                existing_ids.add(ev_key)

        # 2) Squadre portafortuna e bestie nere (ultimi 35 giorni)
        team_rec = defaultdict(lambda: [0, 0])  # [won, lost]
        leg_rows = db.q(
            """SELECT l.status, e.home, e.away
               FROM legs l JOIN slips s ON s.id=l.slip_id JOIN events e ON e.id=l.event_id
               WHERE s.bot_id=? AND l.status IN ('won','lost')
                 AND datetime(s.settled_at) >= datetime('now', '-35 days')""",
            (bid,),
        )
        for lr in leg_rows:
            idx = 0 if lr["status"] == "won" else 1
            for tname in (lr.get("home"), lr.get("away")):
                if tname:
                    team_rec[tname][idx] += 1
        lucky = sorted(
            [(w - lo, w, lo, t) for t, (w, lo) in team_rec.items() if w >= 2 and w > lo],
            reverse=True,
        )[:3]
        cursed = sorted(
            [(lo - w, w, lo, t) for t, (w, lo) in team_rec.items() if lo >= 2 and lo > w],
            reverse=True,
        )[:3]
        mem["teams"] = {
            "lucky": [{"team": t, "w": w, "l": lo} for _, w, lo, t in lucky],
            "cursed": [{"team": t, "w": w, "l": lo} for _, w, lo, t in cursed],
        }

        # 3) Ultimi battibecchi / scambi con altri agenti
        if has_social:
            srows = db.q(
                """SELECT id, text, ref, created_at FROM social
                   WHERE bot_id=? AND kind='comment'
                     AND datetime(created_at) >= datetime('now', '-5 days')
                   ORDER BY id DESC LIMIT 15""",
                (bid,),
            )
            rivals = mem.get("rivals") or {}
            for sr in reversed(srows):
                rf = _loads(sr.get("ref"), {})
                other = rf.get("to")
                if other and other in bot_names and other != bid:
                    prev = rivals.get(other) or {}
                    sr_id = int(sr.get("id") or 0)
                    last_id = int(prev.get("last_id") or 0)
                    if sr_id and sr_id <= last_id:
                        continue
                    txt_110 = str(sr.get("text") or "")[:110]
                    bump = 0 if (last_id == 0 and prev.get("last_text") == txt_110) else 1
                    rivals[other] = {
                        "name": bot_names[other],
                        "stance": rf.get("relation") or prev.get("stance") or "scambio",
                        "last_text": txt_110,
                        "last_id": sr_id,
                        "count": int(prev.get("count") or 0) + bump,
                        "last_at": time.time(),
                    }
            mem["rivals"] = rivals

        _save_memory(db, mem, commit=False)
    db.commit()


def record_user_interaction(db, bot_id, user_id, username, user_text="", bot_reply="", match_hint=""):
    """Aggiorna la memoria dell'agente su una persona reale con cui ha interagito."""
    if not bot_id or (not user_id and not username):
        return
    mem = get_memory(db, bot_id)
    key = str(user_id or username).strip()
    people = mem.get("people") or {}
    cur = people.get(key) or {"name": username or "Giocatore", "interactions": 0, "notes": []}
    if username:
        cur["name"] = str(username)[:40]
    cur["interactions"] = int(cur.get("interactions") or 0) + 1
    if user_text:
        cur["last_user_msg"] = re.sub(r"\s+", " ", str(user_text)).strip()[:120]
    if bot_reply:
        cur["last_bot_reply"] = re.sub(r"\s+", " ", str(bot_reply)).strip()[:120]
    if match_hint:
        notes = list(cur.get("notes") or [])
        mh = str(match_hint).strip()[:80]
        if mh and mh not in notes:
            notes.append(mh)
            cur["notes"] = notes[-4:]
    cur["last_at"] = time.time()
    people[key] = cur
    mem["people"] = people
    _save_memory(db, mem)


def add_memory_note(db, bot_id, note, user_id=None, username=None):
    """Salva un ricordo narrativo (promessa, battuta, preferenza di un utente, opinione maturata)."""
    from .posts import safe_public_text
    txt = safe_public_text(re.sub(r"\s+", " ", str(note or "")).strip()[:150])
    if not bot_id or not txt:
        return
    mem = get_memory(db, bot_id)
    if user_id or username:
        key = str(user_id or username).strip()
        people = mem.get("people") or {}
        cur = people.get(key) or {"name": username or "Giocatore", "interactions": 1, "notes": []}
        notes = list(cur.get("notes") or [])
        if txt not in notes:
            notes.append(txt)
            cur["notes"] = notes[-4:]
        cur["last_at"] = time.time()
        people[key] = cur
        mem["people"] = people
    else:
        eps = list(mem.get("episodic") or [])
        if not any(isinstance(e, dict) and e.get("text") == txt for e in eps[-5:]):
            eps.append({"id": f"note:{int(time.time())}:{len(eps)}", "kind": "diary", "text": txt, "at": time.time()})
            mem["episodic"] = eps[-MAX_EPISODIC:]
    _save_memory(db, mem)


def format_memory_for_prompt(db, bot_id, focus_user_id=None, focus_username=None, focus_teams=None):
    """Restituisce un blocco compatto e umano della memoria dell'agente da inserire nei prompt."""
    mem = get_memory(db, bot_id)
    parts = []
    if mem.get("mood"):
        parts.append(f"Umore/momento: {mem['mood']}")

    teams = mem.get("teams") or {}
    lucky = teams.get("lucky") or []
    cursed = teams.get("cursed") or []
    ft_low = {str(t).lower() for t in (focus_teams or ()) if t}
    if lucky:
        l_txt = ", ".join(f"{x['team']} ({x['w']}V-{x['l']}P)" for x in lucky)
        parts.append(f"Squadre portafortuna: {l_txt}")
    if cursed:
        c_txt = ", ".join(f"{x['team']} ({x['w']}V-{x['l']}P)" for x in cursed)
        parts.append(f"Bestie nere: {c_txt}")
    if ft_low:
        for x in cursed:
            if x["team"].lower() in ft_low:
                parts.append(f"RICORDO SPECIFICO: {x['team']} ti ha già tradito {x['l']} volte di recente!")
        for x in lucky:
            if x["team"].lower() in ft_low:
                parts.append(f"RICORDO SPECIFICO: con {x['team']} ultimamente ci prendi spesso ({x['w']} vinte)!")

    eps = [e.get("text") for e in (mem.get("episodic") or [])[-4:] if isinstance(e, dict) and e.get("text")]
    if eps:
        parts.append("Ricordi recenti: " + " | ".join(eps))

    rivals = mem.get("rivals") or {}
    if rivals:
        top_r = sorted(rivals.values(), key=lambda r: float(r.get("last_at") or 0), reverse=True)[:2]
        r_bits = [f"con {r['name']} ({r.get('stance', 'scambio')}): \"{r.get('last_text', '')[:70]}\"" for r in top_r if r.get("name")]
        if r_bits:
            parts.append("Ultimi scambi con colleghi: " + " ; ".join(r_bits))

    if focus_user_id or focus_username:
        people = mem.get("people") or {}
        p = people.get(str(focus_user_id or "")) or people.get(str(focus_username or ""))
        if not p and focus_username:
            low = str(focus_username).lower()
            p = next((v for v in people.values() if str(v.get("name", "")).lower() == low), None)
        if p:
            from .social import _q
            n_int = int(p.get("interactions") or 0)
            p_bits = [f"Conosci già {_q(p.get('name', 'questa persona'), 40)} ({n_int} scambi precedenti)"]
            if p.get("notes"):
                p_bits.append("note: " + "; ".join(_q(n, 100) for n in p["notes"][-3:]))
            if p.get("last_user_msg"):
                p_bits.append(f"l'ultima volta ti aveva scritto: {_q(p['last_user_msg'], 80)}")
            parts.append("MEMORIA PERSONA: " + " — ".join(p_bits))

    return " | ".join(parts)
