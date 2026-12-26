"""Similarita' statistica tra partite via k-NN numerico locale (0 chiamate API).

Calcola un vettore numerico standardizzato locale dalle feature quantitative del Dossier
(forma, gol fatti/subiti, rendimento casa/trasferta, differenza classifica, gol attesi
Dixon-Coles, tassi Over 2.5 e GG, tipo competizione) salvato in SQLite (`match_embeddings`,
14 float32 L2-normalizzati = 56 byte per partita) e trova i precedenti storici piu' simili
gia' conclusi per arricchire Dossier, Sofia e UI.
"""
import json
import math
import struct
import time
from datetime import datetime, timedelta, timezone

from .dossier import CORE_LEAGUES
from .silenzio import ignored

# Versione v2: 14 feature quantitative standardizzate (vecchi vettori Gemini 256-dim vengono ignorati/rigenerati)
VEC_VERSION = "v2"
DIM = 14

CUP_LEAGUES = {"775", "776", "20296", "606", "3956", "3918", "3920", "3951", "3954"}
CUP_WORDS = ("cup", "coppa", "copa", "pokal", "coupe", "champions", "europa", "conference", "libertadores")


def _clip(x, lo=-3.0, hi=3.0):
    return min(hi, max(lo, float(x)))


def _form_ppg(form_str):
    """Fallback PPG dalla stringa forma ESPN (es. 'WWDLW')."""
    if not form_str:
        return None
    pts, n = 0, 0
    for ch in str(form_str).upper():
        if ch == "W":
            pts += 3
            n += 1
        elif ch == "D":
            pts += 1
            n += 1
        elif ch == "L":
            n += 1
    return (pts / n) if n else None


def pack_vec(vec):
    norm = math.sqrt(sum(float(x) * float(x) for x in vec)) or 1.0
    unit = [float(x) / norm for x in vec[:DIM]]
    return struct.pack(f"<{len(unit)}f", *unit)


def unpack_vec(blob):
    if not blob or len(blob) % 4 != 0:
        return ()
    n = len(blob) // 4
    return struct.unpack(f"<{n}f", blob)


def cosine_sim(a, b):
    if not a or not b or len(a) != len(b):
        return 0.0
    return sum(x * y for x, y in zip(a, b))


def _is_cup(ev):
    if str(ev.get("league_key") or "") in CUP_LEAGUES:
        return True
    lg = str(ev.get("league") or "").lower()
    return any(w in lg for w in CUP_WORDS)


def build_feature_vec(ev, dos):
    """Estrae il vettore numerico standardizzato a 14 dimensioni dal Dossier (senza quote).

    Restituisce None se il Dossier non contiene segnali quantitativi sufficienti.
    """
    dos = dos or {}
    hs = dos.get("home_stats") or {}
    aws = dos.get("away_stats") or {}
    rh = dos.get("rank_home") or {}
    ra = dos.get("rank_away") or {}
    ex = ev.get("extra") or {}

    has_stats = hs.get("n", 0) >= 3 or aws.get("n", 0) >= 3
    has_model = dos.get("model_lh") is not None and dos.get("model_la") is not None
    has_rank = bool(rh.get("rank") and ra.get("rank"))
    if not (has_stats or has_model or has_rank):
        return None

    fh_ppg = _form_ppg(dos.get("espn_form_home"))
    fa_ppg = _form_ppg(dos.get("espn_form_away"))
    ppg_h = float(hs["ppg5"]) if hs.get("n") else (fh_ppg if fh_ppg is not None else 1.35)
    ppg_a = float(aws["ppg5"]) if aws.get("n") else (fa_ppg if fa_ppg is not None else 1.35)
    gf_h = float(hs.get("gf5", 1.35)) if hs.get("n") else 1.35
    ga_h = float(hs.get("ga5", 1.30)) if hs.get("n") else 1.30
    gf_a = float(aws.get("gf5", 1.30)) if aws.get("n") else 1.30
    ga_a = float(aws.get("ga5", 1.35)) if aws.get("n") else 1.35

    split_h = float(hs.get("split_ppg", ppg_h)) if hs.get("split_n") else ppg_h
    split_a = float(aws.get("split_ppg", ppg_a)) if aws.get("split_n") else ppg_a

    rank_diff = 0.0
    if has_rank:
        try:
            tot = max(10.0, float(rh.get("total") or ra.get("total") or 20.0))
            rank_diff = ((float(ra["rank"]) - float(rh["rank"])) / tot) * 2.5
        except (TypeError, ValueError):
            rank_diff = 0.0

    lh = float(dos["model_lh"]) if dos.get("model_lh") is not None else float(ex.get("lh") or 1.45)
    la = float(dos["model_la"]) if dos.get("model_la") is not None else float(ex.get("la") or 1.15)

    ov_h = float(hs.get("over25_10", 0.50)) if hs.get("n") else 0.50
    ov_a = float(aws.get("over25_10", 0.50)) if aws.get("n") else 0.50
    gg_h = float(hs.get("btts_10", 0.50)) if hs.get("n") else 0.50
    gg_a = float(aws.get("btts_10", 0.50)) if aws.get("n") else 0.50

    vec = [
        _clip((ppg_h - 1.35) / 0.75),
        _clip((ppg_a - 1.35) / 0.75),
        _clip((gf_h - 1.35) / 0.70),
        _clip((ga_h - 1.30) / 0.70),
        _clip((gf_a - 1.30) / 0.70),
        _clip((ga_a - 1.35) / 0.70),
        _clip(((split_h - split_a) - 0.35) / 0.90),
        _clip(rank_diff),
        _clip((lh - 1.45) / 0.55),
        _clip((la - 1.15) / 0.55),
        _clip(((lh - la) - 0.30) / 0.80),
        _clip((0.5 * (ov_h + ov_a) - 0.50) / 0.22),
        _clip((0.5 * (gg_h + gg_a) - 0.50) / 0.22),
        0.8 if _is_cup(ev) else -0.2,
    ]
    if sum(x * x for x in vec) < 1e-6:
        return None
    return vec


def build_profile_text(ev, dos):
    """Rappresentazione testuale compatta del profilo tecnico (mantenuta per compatibilita'/debug)."""
    dos = dos or {}
    hs = dos.get("home_stats") or {}
    aws = dos.get("away_stats") or {}
    rh = dos.get("rank_home") or {}
    ra = dos.get("rank_away") or {}
    rank_diff = ""
    if rh.get("rank") and ra.get("rank"):
        try:
            rank_diff = str(int(ra["rank"]) - int(rh["rank"]))
        except (TypeError, ValueError):
            pass
    return (
        f"league={ev.get('league', '')} ({ev.get('country', '')}) | rank_diff={rank_diff or 'n/a'} | "
        f"home ppg={hs.get('ppg5', 0):.2f} gf={hs.get('gf5', 0):.2f} ga={hs.get('ga5', 0):.2f} | "
        f"away ppg={aws.get('ppg5', 0):.2f} gf={aws.get('gf5', 0):.2f} ga={aws.get('ga5', 0):.2f} | "
        f"dixon={dos.get('model_lh', '?')}-{dos.get('model_la', '?')}"
    )


def sync_scores(db):
    """Sincronizza i risultati finali sugli embedding di partite concluse."""
    rows = db.q(
        """SELECT m.event_id, e.score_json FROM match_embeddings m
           JOIN events e ON e.id=m.event_id
           WHERE m.score_json IS NULL AND e.status='finished' AND e.score_json IS NOT NULL"""
    )
    if rows:
        with db.lock:
            db.conn.executemany(
                "UPDATE match_embeddings SET score_json=? WHERE event_id=?",
                [(r["score_json"], r["event_id"]) for r in rows],
            )
            db.conn.commit()
    # Fallback dalla tabella results per eventi eventualmente gia' prunati
    res_rows = db.q(
        """SELECT m.event_id, r.hg, r.ag FROM match_embeddings m
           JOIN results r ON r.id=m.event_id
           WHERE m.score_json IS NULL"""
    )
    if res_rows:
        with db.lock:
            db.conn.executemany(
                "UPDATE match_embeddings SET score_json=? WHERE event_id=?",
                [(json.dumps({"h": r["hg"], "a": r["ag"]}), r["event_id"]) for r in res_rows],
            )
            db.conn.commit()


def compute_similar(open_rows, hist_rows, min_sim=0.70, top_k=8):
    """Calcola statistiche dai precedenti storici piu' simili per ciascuna partita aperta."""
    if len(hist_rows) < 3:
        return {}
    out = {}
    for eid, vec in open_rows.items():
        if not vec or len(vec) != DIM:
            continue
        scored = []
        for h in hist_rows:
            if h["event_id"] == eid or len(h["vec"]) != DIM:
                continue
            sim = cosine_sim(vec, h["vec"])
            if sim >= min_sim:
                scored.append((sim, h))
        if len(scored) < 3:
            continue
        scored.sort(key=lambda x: x[0], reverse=True)
        top = scored[:top_k]
        hw = dr = aw = ov25 = btts = 0
        examples = []
        for sim, h in top:
            sc = h["score"]
            hg, ag = int(sc.get("h", 0)), int(sc.get("a", 0))
            if hg > ag:
                hw += 1
            elif hg == ag:
                dr += 1
            else:
                aw += 1
            if hg + ag >= 3:
                ov25 += 1
            if hg > 0 and ag > 0:
                btts += 1
            if len(examples) < 3:
                examples.append({
                    "match": f"{h['home']} - {h['away']}",
                    "score": f"{hg}-{ag}",
                    "sim": round(sim * 100),
                })
        n = len(top)
        out[eid] = {
            "n": n,
            "home_w": hw,
            "draws": dr,
            "away_w": aw,
            "over25_pct": round(100 * ov25 / n),
            "btts_pct": round(100 * btts / n),
            "examples": examples,
        }
    return out


def update_and_match(db, open_events, dossiers, cfg=None, key=None, max_calls=200):
    """Indicizza le partite con vettori numerici locali (0 chiamate API) e calcola i precedenti simili."""
    sync_scores(db)
    dossiers = dossiers or {}
    now = datetime.now(timezone.utc)
    lo = (now - timedelta(minutes=30)).strftime("%Y-%m-%dT%H:%M")
    hi = (now + timedelta(hours=72)).strftime("%Y-%m-%dT%H:%M")

    # Ricalcola localmente i vettori v2 (veloce e aggiornato con rank/forma recenti)
    open_vecs = {}
    rows_to_save = []
    now_ts = time.time()
    count = 0
    for ev in open_events:
        if (ev.get("sport") or (ev.get("extra") or {}).get("sport") or "soccer") != "soccer":
            continue
        eid = ev["id"]
        if eid not in dossiers:
            continue
        if ev.get("league_key") not in CORE_LEAGUES and not dossiers[eid].get("is_core"):
            continue
        if not (lo < (ev.get("kickoff") or "")[:16] <= hi):
            continue
        if max_calls and count >= max_calls:
            break
        vec = build_feature_vec(ev, dossiers[eid])
        if not vec:
            continue
        blob = pack_vec(vec)
        open_vecs[eid] = unpack_vec(blob)
        rows_to_save.append((
            eid, (ev.get("kickoff") or "")[:10], ev.get("league_key", ""),
            ev["home"], ev["away"], None, blob, now_ts,
        ))
        count += 1

    if rows_to_save:
        with db.lock:
            db.conn.executemany(
                """INSERT INTO match_embeddings(event_id, day, league_key, home, away, score_json, vec, at)
                   VALUES(?,?,?,?,?,?,?,?)
                   ON CONFLICT(event_id) DO UPDATE SET
                     day=excluded.day, league_key=excluded.league_key,
                     home=excluded.home, away=excluded.away,
                     vec=excluded.vec, at=excluded.at""",
                rows_to_save,
            )
            db.conn.commit()

    # Legge solo i precedenti storici con vettori della stessa dimensione v2 (ignora vecchi 256-dim senza crash)
    hist_rows = []
    for r in db.q("SELECT event_id, league_key, home, away, score_json, vec FROM match_embeddings WHERE score_json IS NOT NULL"):
        lk = str(r.get("league_key") or "").lower()
        if lk in ("nba", "ncaab", "euroleague", "eurocup", "wnba", "ncaaw", "gleague", "nbl", "fiba", "atp", "wta"):
            continue
        vec = unpack_vec(r.get("vec"))
        if len(vec) != DIM:
            continue
        try:
            sc = json.loads(r["score_json"])
            if sc and "h" in sc and "a" in sc:
                if int(sc.get("h") or 0) > 20 or int(sc.get("a") or 0) > 20:
                    continue
                hist_rows.append({
                    "event_id": r["event_id"],
                    "home": r["home"],
                    "away": r["away"],
                    "score": sc,
                    "vec": vec,
                })
        except Exception as _ign:
            ignored("embeddings.update_and_match", _ign)
            continue

    return compute_similar(open_vecs, hist_rows)
