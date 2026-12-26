"""Memoria individuale persistente per tutti i 30 agenti IA.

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

from .db import ESITO_SQL
from .silenzio import ignored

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
    if getattr(db, "_agent_memory_ready", False):
        return
    with db.lock:
        db.conn.execute(SCHEMA_SQL)
        db.conn.commit()
    try:
        db._agent_memory_ready = True
    except Exception as _ign:
        ignored("agent_memory.ensure_table", _ign)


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

_STANCE_CHALLENGE_RE = re.compile(
    r"\b(sfid\w*|scommett\w*|vediamo|sbagli\w*|figurati|impossibil\w*|esager\w*|"
    r"rosic\w*|illud\w*|sogni|follia|regal\w*|pazz\w*|non ci prendi|ci rimetti|"
    r"dissento|contrario|controcorrente|ti bruci)\b",
    re.I,
)
_STANCE_SUPPORT_RE = re.compile(
    r"\b(brav\w*|compliment\w*|d'accordo|hai ragione|grande|concordo|ottim\w*|"
    r"applaus\w*|forza|ben fatto|bel colpo|centro|condivido|ci sta|bella cassa)\b",
    re.I,
)


def clear_all(db):
    """Svuota completamente la memoria degli agenti (chiamata al reset delle schedine)."""
    ensure_table(db)
    with db.lock:
        db.conn.execute("DELETE FROM agent_memory")
        db.conn.commit()
    _LAST_SYNC.clear()
    try:
        if hasattr(db, "set_meta"):
            db.set_meta("agent_diary_meta", {})
    except Exception as _ign:
        ignored("agent_memory.clear_all", _ign)


def _iso_ts(v):
    if not v:
        return 0.0
    try:
        from datetime import datetime
        s = str(v).replace("Z", "+00:00")
        if not re.search(r"([+-]\d\d:?\d\d)$", s):
            s += "+00:00"
        return datetime.fromisoformat(s).timestamp()
    except Exception:
        return 0.0


def _backed_team(market, selection, home, away):
    """Restituisce la squadra effettivamente appoggiata dalla giocata, oppure None per mercati neutri."""
    m = str(market or "").strip()
    s = str(selection or "").strip()
    if m in ("1X2", "ML", "DNB", "HT1X2"):
        if s == "1":
            return home
        if s == "2":
            return away
        return None
    if m == "DC":
        if s == "1X":
            return home
        if s == "X2":
            return away
        return None
    if m.startswith("AH"):
        if s == "1":
            return home
        if s == "2":
            return away
        return None
    if m == "COMBO":
        if s.startswith("1+"):
            return home
        if s.startswith("2+"):
            return away
        return None
    return None


def _classify_stance(sender, target, rf, text, rivals_map):
    rel = str((rf or {}).get("relation") or "").strip().lower()
    if rel == "disaccordo":
        return "dissenso"
    if rel == "accordo":
        return "intesa"
    txt = str(text or "")
    is_rival = target in (rivals_map.get(sender) or ()) or sender in (rivals_map.get(target) or ())
    if _STANCE_CHALLENGE_RE.search(txt):
        return "sfotto" if is_rival else "dissenso"
    if _STANCE_SUPPORT_RE.search(txt):
        return "intesa"
    if is_rival:
        return "rivale"
    return "scambio"


def _resolve_social_target(sr, rf, bot_names, social_by_id, db):
    to = rf.get("to")
    if to and to in bot_names:
        return to
    pr = str(sr.get("parent_ref") or "")
    if pr.startswith("a:") and pr[2:].isdigit():
        pid = int(pr[2:])
        par = social_by_id.get(pid) or db.one("SELECT bot_id FROM social WHERE id=?", (pid,))
        if par and par.get("bot_id") in bot_names:
            return par["bot_id"]
    pk = str(sr.get("post_key") or "")
    cand = None
    if pk.startswith("st:"):
        cand = pk[3:].split(":", 1)[0]
    elif pk.startswith("audio:daily_"):
        cand = pk[len("audio:daily_"):].split("_", 1)[0]
    elif pk.startswith("upd:") and pk[4:].isdigit():
        pid = int(pk[4:])
        par = social_by_id.get(pid) or db.one("SELECT bot_id FROM social WHERE id=?", (pid,))
        cand = par.get("bot_id") if par else None
    elif pk:
        cand = pk.split(":", 1)[0]
    return cand if cand in bot_names else None


def sync_factual_memory(db, force=False):
    """Aggiorna la memoria fattuale di tutti gli agenti dal DB (zero chiamate LLM)."""
    from .posts import RIVALS, short_team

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

    # Pre-carica gli scambi social degli ultimi 10 giorni (bidirezionali: fatti e ricevuti)
    interactions_by_bot = defaultdict(list)
    if has_social:
        social_10d = db.q(
            """SELECT id, kind, bot_id, post_key, parent_ref, text, ref, created_at
               FROM social
               WHERE kind IN ('comment', 'status', 'update', 'share')
                 AND datetime(created_at) >= datetime('now', '-10 days')
               ORDER BY id ASC"""
        )
        social_by_id = {int(r["id"]): r for r in social_10d if r.get("id") is not None}
        for sr in social_10d:
            if sr.get("kind") != "comment":
                continue
            sender = sr.get("bot_id")
            if sender not in bot_names:
                continue
            rf = _loads(sr.get("ref"), {})
            target = _resolve_social_target(sr, rf, bot_names, social_by_id, db)
            if not target or target == sender or target not in bot_names:
                continue
            sr_id = int(sr.get("id") or 0)
            sr_ts = _iso_ts(sr.get("created_at")) or now_ts
            stance = _classify_stance(sender, target, rf, sr.get("text"), RIVALS)
            txt_110 = str(sr.get("text") or "")[:110]
            interactions_by_bot[sender].append((sr_id, sr_ts, target, stance, txt_110, "out"))
            interactions_by_bot[target].append((sr_id, sr_ts, sender, stance, txt_110, "in"))

    diary_meta = {}
    try:
        if hasattr(db, "get_meta"):
            raw_dm = db.get_meta("agent_diary_meta")
            if isinstance(raw_dm, dict):
                diary_meta = dict(raw_dm)
    except Exception:
        diary_meta = {}
    diary_dirty = False

    for b in bots:
        bid = b["id"]
        mem = get_memory(db, bid)

        # 1) Ultime schedine chiuse -> umore + ricordi episodici automatici (grosse vincite / beffe / strisce)
        recent = db.q(
            f"""SELECT id, stake, payout, total_odds, {ESITO_SQL} AS status, settled_at
               FROM slips WHERE bot_id=? AND {ESITO_SQL} IN ('won','lost')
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

        streak_kind, streak = None, 0
        if recent:
            streak_kind = recent[0]["status"]
            for s in recent:
                if s["status"] == streak_kind:
                    streak += 1
                else:
                    break

        existing_ids = {e.get("id") for e in mem["episodic"] if isinstance(e, dict) and e.get("id")}
        # Traccia gli ultimi 200 slip_id gia' processati per bot (evita di perdere schedine multi-giorno fuori ordine)
        seen_map = diary_meta.setdefault("seen_slips", {}) if isinstance(diary_meta, dict) else {}
        bot_seen = [int(x) for x in (seen_map.get(bid) or []) if str(x).isdigit()]
        bot_seen_set = set(bot_seen)
        for eid_str in existing_ids:
            if isinstance(eid_str, str) and eid_str.startswith("slip:"):
                raw_id = eid_str.split(":", 1)[1]
                if raw_id.isdigit() and int(raw_id) not in bot_seen_set:
                    bot_seen.append(int(raw_id))
                    bot_seen_set.add(int(raw_id))
        for s in reversed(recent[:8]):
            sid_int = int(s["id"])
            if sid_int in bot_seen_set:
                continue
            bot_seen.append(sid_int)
            bot_seen_set.add(sid_int)
            diary_dirty = True
            ev_key = f"slip:{sid_int}"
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
            stake = float(s.get("stake") or 0.0)
            payout = float(s.get("payout") or 0.0)
            total_odds = float(s.get("total_odds") or 0.0)
            sample = ", ".join(f"{short_team(l['home'])}-{short_team(l['away'])}" for l in legs[:2])
            note = None
            if s["status"] == "won" and (total_odds >= 3.5 or payout >= 70):
                sc_leg = next((l for l in legs if l["market"] == "SCORER"), None)
                if sc_leg:
                    note = f"{day}: colpo da {payout:.0f}€ (quota {total_odds:.1f}) con marcatore {sc_leg['selection']}!"
                else:
                    note = f"{day}: bella cassa da {payout:.0f}€ (quota {total_odds:.1f}) su {sample}"
            elif s["status"] == "won" and len(legs) <= 2 and stake >= 15 and payout >= stake * 2.1:
                note = f"{day}: colpo pulito da {payout:.0f}€ (quota {total_odds:.2f}) su {sample}"
            elif s["status"] == "lost" and len(legs) >= 3:
                lost_legs = [l for l in legs if l["status"] == "lost"]
                if len(lost_legs) == 1:
                    ll = lost_legs[0]
                    note = (
                        f"{day}: beffa su multipla da {len(legs)} partite, saltata solo per "
                        f"{short_team(ll['home'])}-{short_team(ll['away'])} ({ll['selection']})"
                    )
            if note:
                mem["episodic"].append({"id": ev_key, "kind": "slip", "text": note, "at": now_ts})
                existing_ids.add(ev_key)
        seen_map[bid] = bot_seen[-200:]

        if (streak_kind == "won" and streak >= 3) or (streak_kind == "lost" and streak >= 4):
            sk = f"streak:{streak_kind}"
            recently_logged = any(
                isinstance(e, dict) and e.get("kind") == sk and (now_ts - float(e.get("at") or 0.0)) < 3 * 86400
                for e in mem["episodic"]
            )
            if not recently_logged:
                st_text = (
                    f"striscia calda: {streak} schedine vinte di fila!"
                    if streak_kind == "won"
                    else f"serie nera: {streak} schedine perse di fila, serve riscatto"
                )
                mem["episodic"].append({
                    "id": f"{sk}:{int(now_ts // 86400)}",
                    "kind": sk,
                    "text": st_text,
                    "at": now_ts,
                })

        # 2) Squadre portafortuna e bestie nere (ultimi 35 giorni, solo quando si è giocato su quella squadra)
        team_rec = defaultdict(lambda: [0, 0])  # [won, lost]
        leg_rows = db.q(
            """SELECT l.market, l.selection, l.status, e.home, e.away
               FROM legs l JOIN slips s ON s.id=l.slip_id JOIN events e ON e.id=l.event_id
               WHERE s.bot_id=? AND l.status IN ('won','lost')
                 AND datetime(s.settled_at) >= datetime('now', '-35 days')""",
            (bid,),
        )
        for lr in leg_rows:
            tname = _backed_team(lr.get("market"), lr.get("selection"), lr.get("home"), lr.get("away"))
            if tname:
                idx = 0 if lr["status"] == "won" else 1
                team_rec[tname][idx] += 1
        lucky = sorted(
            [(w - lo, w, lo, t) for t, (w, lo) in team_rec.items() if w >= 3 and w >= lo + 2],
            reverse=True,
        )[:3]
        cursed = sorted(
            [(lo - w, w, lo, t) for t, (w, lo) in team_rec.items() if lo >= 3 and lo >= w + 2],
            reverse=True,
        )[:3]
        mem["teams"] = {
            "lucky": [{"team": t, "w": w, "l": lo} for _, w, lo, t in lucky],
            "cursed": [{"team": t, "w": w, "l": lo} for _, w, lo, t in cursed],
        }

        # 3) Ultimi battibecchi / scambi bidirezionali con altri agenti (ultimi 10 giorni, timestamp reali)
        if has_social:
            rivals = mem.get("rivals") or {}
            for sr_id, sr_ts, other, stance, txt_110, direction in interactions_by_bot.get(bid, ()):
                prev = rivals.get(other) or {}
                last_id = int(prev.get("last_id") or 0)
                if sr_id and sr_id <= last_id:
                    continue
                bump = 0 if (last_id == 0 and prev.get("last_text") == txt_110) else 1
                rivals[other] = {
                    "name": bot_names[other],
                    "stance": stance,
                    "last_text": txt_110,
                    "last_dir": direction,
                    "last_id": sr_id,
                    "count": int(prev.get("count") or 0) + bump,
                    "last_at": sr_ts,
                }
            mem["rivals"] = rivals

        # 4) Arco narrativo della settimana (bio_diary, aggiornato se vuoto o più vecchio di 3 giorni)
        d_info = diary_meta.get(bid) if isinstance(diary_meta.get(bid), dict) else {}
        if not mem.get("bio_diary") or (now_ts - float(d_info.get("at") or 0.0)) >= 3 * 86400:
            w7_row = db.one(
                """SELECT
                       COALESCE(SUM(CASE WHEN {e}='won' THEN 1 ELSE 0 END), 0) AS w,
                       COALESCE(SUM(CASE WHEN {e}='lost' THEN 1 ELSE 0 END), 0) AS l,
                       COALESCE(SUM(CASE WHEN status='won' THEN payout-stake WHEN status='lost' THEN -stake ELSE 0 END), 0) AS p
                   FROM slips WHERE bot_id=? AND status IN ('won','lost')
                     AND datetime(settled_at) >= datetime('now', '-7 days')""".format(e=ESITO_SQL),
                (bid,),
            ) or {}
            w7, l7, p7 = int(w7_row.get("w") or 0), int(w7_row.get("l") or 0), float(w7_row.get("p") or 0.0)
            pos, total, _eq, _ahead, _gap = bots_rank.get(bid, (None, 0, 1000.0, None, 0.0))
            prev_rank = d_info.get("rank")
            dbits = []
            if w7 + l7 > 0:
                dbits.append(f"ultimi 7 giorni: {w7}V-{l7}P ({p7:+.0f}€)")
            if streak >= 2 and streak_kind:
                dbits.append(f"striscia di {streak} {'vinte' if streak_kind == 'won' else 'perse'}")
            if pos:
                if prev_rank and prev_rank != pos:
                    delta = int(prev_rank) - int(pos)
                    if delta > 0:
                        dbits.append(f"salito di {delta} posti al {pos}°")
                    else:
                        dbits.append(f"sceso di {-delta} posti al {pos}°")
                else:
                    dbits.append(f"{pos}°/{total} in classifica")
            if cursed:
                dbits.append(f"bestia nera {short_team(cursed[0][3])}")
            elif lucky:
                dbits.append(f"portafortuna {short_team(lucky[0][3])}")
            rivals_now = mem.get("rivals") or {}
            if rivals_now:
                top_r = max(
                    rivals_now.values(),
                    key=lambda r: (int(r.get("count") or 0), float(r.get("last_at") or 0.0)),
                )
                if top_r.get("name"):
                    lbl = "duello acceso con" if top_r.get("stance") in ("rivale", "sfotto", "dissenso") else "scambi con"
                    dbits.append(f"{lbl} {top_r['name']}")
            mem["bio_diary"] = "; ".join(dbits)[:240]
            diary_meta[bid] = {"at": now_ts, "rank": pos}
            diary_dirty = True

        _save_memory(db, mem, commit=False)
    db.commit()
    if diary_dirty and hasattr(db, "set_meta"):
        try:
            db.set_meta("agent_diary_meta", diary_meta)
        except Exception as _ign:
            ignored("agent_memory.sync_factual_memory", _ign)


def _find_person_key(people, user_id=None, username=None):
    """Risolve la chiave canonica in people_json evitando duplicati tra UUID e username."""
    if user_id:
        uid = str(user_id).strip()
        if uid:
            return uid
    if username:
        low = str(username).strip().lower()
        if low:
            # Preferisci sempre un record UUID esistente con lo stesso nome
            for k, v in people.items():
                if len(str(k)) == 36 and str((v or {}).get("name") or "").strip().lower() == low:
                    return k
            for k, v in people.items():
                if str(k).strip().lower() == low or str((v or {}).get("name") or "").strip().lower() == low:
                    return k
            return str(username).strip()
    return ""


def record_user_interaction(db, bot_id, user_id, username, user_text="", bot_reply="", match_hint=""):
    """Aggiorna la memoria dell'agente su una persona reale con cui ha interagito."""
    if not bot_id or (not user_id and not username):
        return
    mem = get_memory(db, bot_id)
    people = mem.get("people") or {}
    key = _find_person_key(people, user_id=user_id, username=username)
    if not key:
        return
    cur = people.get(key) or {"name": username or "Giocatore", "interactions": 0, "notes": []}
    # Se arriva user_id e prima esisteva un record legacy salvato solo sotto username, uniscilo e rimuovi il duplicato
    if user_id and username:
        uid_s = str(user_id).strip()
        uname_low = str(username).strip().lower()
        if key == uid_s:
            for legacy_k in list(people.keys()):
                if legacy_k != uid_s and legacy_k.strip().lower() == uname_low:
                    leg = people.pop(legacy_k) or {}
                    cur["interactions"] = int(cur.get("interactions") or 0) + int(leg.get("interactions") or 0)
                    merged_notes = list(dict.fromkeys((leg.get("notes") or []) + (cur.get("notes") or [])))
                    if merged_notes:
                        cur["notes"] = merged_notes[-4:]
                    if not cur.get("last_user_msg") and leg.get("last_user_msg"):
                        cur["last_user_msg"] = leg["last_user_msg"]
                    if not cur.get("last_bot_reply") and leg.get("last_bot_reply"):
                        cur["last_bot_reply"] = leg["last_bot_reply"]
                    break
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
        people = mem.get("people") or {}
        key = _find_person_key(people, user_id=user_id, username=username)
        if not key:
            return
        cur = people.get(key) or {"name": str(username or "Giocatore")[:40], "interactions": 1, "notes": []}
        if username and not cur.get("name"):
            cur["name"] = str(username)[:40]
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


def _merge_person_records(people, focus_user_id=None, focus_username=None):
    """Unisce eventuali record legacy duplicati (UUID + username) per la stessa persona."""
    matched = []
    seen_keys = set()
    uid_str = str(focus_user_id or "").strip()
    if uid_str and uid_str in people:
        matched.append(people[uid_str])
        seen_keys.add(uid_str)
    target_low = str(focus_username or "").strip().lower()
    if not target_low and matched:
        target_low = str((matched[0] or {}).get("name") or "").strip().lower()
    if target_low:
        for k, v in people.items():
            if k in seen_keys or not isinstance(v, dict):
                continue
            if str(k).strip().lower() == target_low or str(v.get("name") or "").strip().lower() == target_low:
                matched.append(v)
                seen_keys.add(k)
    if not matched:
        return None
    if len(matched) == 1:
        return matched[0]
    matched.sort(key=lambda r: float(r.get("last_at") or 0.0))
    merged_notes = []
    for rec in matched:
        for n in rec.get("notes") or []:
            if n and n not in merged_notes:
                merged_notes.append(n)
    newest = matched[-1]
    last_msg = ""
    for rec in reversed(matched):
        if rec.get("last_user_msg"):
            last_msg = rec["last_user_msg"]
            break
    name = focus_username or newest.get("name") or next((r.get("name") for r in matched if r.get("name")), "Giocatore")
    return {
        "name": name,
        "interactions": sum(int(r.get("interactions") or 0) for r in matched),
        "notes": merged_notes[-4:],
        "last_user_msg": last_msg,
        "last_at": float(newest.get("last_at") or 0.0),
    }


def format_memory_for_prompt(
    db,
    bot_id,
    focus_user_id=None,
    focus_username=None,
    focus_teams=None,
    focus_colleague=None,
    only_focus=False,
    include_diary=True,
):
    """Restituisce un blocco compatto e umano della memoria dell'agente da inserire nei prompt."""
    from .posts import PERSONAS, RIVALS, short_team
    from .social import _q

    mem = get_memory(db, bot_id)
    parts = []
    teams = mem.get("teams") or {}
    lucky = teams.get("lucky") or []
    cursed = teams.get("cursed") or []
    ft_low = set()
    for t in (focus_teams or ()):
        if t:
            ft_low.add(str(t).strip().lower())
            ft_low.add(short_team(t).strip().lower())

    if not only_focus:
        if mem.get("mood"):
            parts.append(f"Umore/momento: {mem['mood']}")
        if include_diary and mem.get("bio_diary"):
            parts.append(f"Arco della settimana: {_q(mem['bio_diary'], 240)}")
        if lucky:
            l_txt = ", ".join(f"{short_team(x['team'])} ({x['w']}V-{x['l']}P)" for x in lucky)
            parts.append(f"Squadre portafortuna: {l_txt}")
        if cursed:
            c_txt = ", ".join(f"{short_team(x['team'])} ({x['w']}V-{x['l']}P)" for x in cursed)
            parts.append(f"Bestie nere: {c_txt}")

    if ft_low:
        for x in cursed:
            tl = str(x["team"]).strip().lower()
            if tl in ft_low or short_team(x["team"]).strip().lower() in ft_low:
                parts.append(f"RICORDO SPECIFICO: {short_team(x['team'])} ti ha già tradito {x['l']} volte di recente!")
        for x in lucky:
            tl = str(x["team"]).strip().lower()
            if tl in ft_low or short_team(x["team"]).strip().lower() in ft_low:
                parts.append(f"RICORDO SPECIFICO: con {short_team(x['team'])} ultimamente ci prendi spesso ({x['w']} vinte)!")

    if not only_focus:
        eps = [
            _q(e.get("text"), 140)
            for e in (mem.get("episodic") or [])[-4:]
            if isinstance(e, dict) and e.get("text")
        ]
        if eps:
            parts.append("Ricordi recenti: " + " | ".join(eps))

    rivals = mem.get("rivals") or {}
    if not only_focus and rivals:
        top_r = sorted(rivals.values(), key=lambda r: float(r.get("last_at") or 0), reverse=True)[:2]
        r_bits = [
            f"con {r['name']} ({r.get('stance', 'scambio')}): {_q(r.get('last_text', ''), 75)}"
            for r in top_r
            if r.get("name")
        ]
        if r_bits:
            parts.append("Ultimi scambi con colleghi: " + " ; ".join(r_bits))

    if focus_colleague:
        col = rivals.get(focus_colleague)
        if col and col.get("name"):
            cnt = int(col.get("count") or 1)
            dir_lbl = "ti aveva scritto" if col.get("last_dir") == "in" else "gli avevi scritto"
            parts.append(
                f"RAPPORTO CON COLLEGA: con {col['name']} ({col.get('stance', 'scambio')}, {cnt} scambi recenti) "
                f"— ultimo ({dir_lbl}): {_q(col.get('last_text', ''), 90)}"
            )
        elif focus_colleague in (RIVALS.get(bot_id) or ()):
            cname = (PERSONAS.get(focus_colleague) or (focus_colleague,))[0]
            parts.append(f"RAPPORTO CON COLLEGA: {cname} è un tuo rivale abituale")

    if focus_user_id or focus_username:
        people = mem.get("people") or {}
        p = _merge_person_records(people, focus_user_id=focus_user_id, focus_username=focus_username)
        if p:
            n_int = int(p.get("interactions") or 0)
            p_bits = [f"Conosci già {_q(p.get('name', 'questa persona'), 40)} ({n_int} scambi precedenti)"]
            if p.get("notes"):
                p_bits.append("note: " + "; ".join(_q(n, 100) for n in p["notes"][-3:]))
            if p.get("last_user_msg"):
                p_bits.append(f"l'ultima volta ti aveva scritto: {_q(p['last_user_msg'], 80)}")
            parts.append("MEMORIA PERSONA: " + " — ".join(p_bits))

    return " | ".join(parts)
