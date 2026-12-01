"""Similarita' semantica tra partite via Google Gemini Embedding 2 (piano gratuito).

Indicizza il profilo tecnico (senza quote) delle partite dei campionati principali
con `gemini-embedding-2` (256 dimensioni L2-normalizzate, ~1 KB per partita in SQLite)
e trova precedenti storici simili gia' conclusi per arricchire Dossier, Sofia e UI.
"""
import json
import math
import os
import struct
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

from .dossier import CORE_LEAGUES

BATCH_EMBED_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents"
DIM = 256


def pack_vec(vec):
    norm = math.sqrt(sum(float(x) * float(x) for x in vec)) or 1.0
    unit = [float(x) / norm for x in vec[:DIM]]
    return struct.pack(f"<{len(unit)}f", *unit)


def unpack_vec(blob):
    if not blob:
        return ()
    n = len(blob) // 4
    return struct.unpack(f"<{n}f", blob)


def cosine_sim(a, b):
    if not a or not b or len(a) != len(b):
        return 0.0
    return sum(x * y for x, y in zip(a, b))


def build_profile_text(ev, dos):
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
    w = dos.get("weather") or {}
    w_txt = f"{w.get('label', '')} rain={w.get('rain_mm', 0)} wind={w.get('wind_kmh', 0)}" if w else "n/a"
    return (
        f"task: sentence similarity | query: league={ev.get('league', '')} ({ev.get('country', '')}) | "
        f"rank_diff={rank_diff or 'n/a'} | "
        f"form_home={hs.get('form5', '?')} ppg={hs.get('ppg5', 0):.2f} gf={hs.get('gf5', 0):.2f} ga={hs.get('ga5', 0):.2f} | "
        f"form_away={aws.get('form5', '?')} ppg={aws.get('ppg5', 0):.2f} gf={aws.get('gf5', 0):.2f} ga={aws.get('ga5', 0):.2f} | "
        f"split_home={hs.get('split_ppg', 0):.2f} split_away={aws.get('split_ppg', 0):.2f} | "
        f"over25_home={round(hs.get('over25_10', 0.5) * 100)}% over25_away={round(aws.get('over25_10', 0.5) * 100)}% | "
        f"dixon_coles={dos.get('model_lh', '?')}-{dos.get('model_la', '?')} | "
        f"rest={hs.get('rest_days', '?')}d/{aws.get('rest_days', '?')}d | "
        f"weather={w_txt} | flags={','.join(dos.get('flags') or ())}"
    )


def _embed_batch(key, texts):
    """Calcola gli embedding di un elenco di profili in una sola chiamata HTTP batch."""
    if not texts:
        return []
    body = {
        "requests": [
            {
                "model": "models/gemini-embedding-2",
                "content": {"parts": [{"text": t}]},
                "outputDimensionality": DIM,
            }
            for t in texts
        ]
    }
    req = urllib.request.Request(
        BATCH_EMBED_URL,
        data=json.dumps(body).encode("utf-8"),
        method="POST",
        headers={"Content-Type": "application/json", "x-goog-api-key": key},
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        data = json.loads(r.read().decode("utf-8"))
    out = []
    for emb in (data.get("embeddings") or []):
        vals = (emb or {}).get("values") or []
        out.append(vals if len(vals) >= 64 else None)
    return out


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


def compute_similar(open_rows, hist_rows, min_sim=0.72, top_k=8):
    """Calcola statistiche dai precedenti storici piu' simili per ciascuna partita aperta."""
    if len(hist_rows) < 3:
        return {}
    out = {}
    for eid, vec in open_rows.items():
        scored = []
        for h in hist_rows:
            if h["event_id"] == eid:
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


def update_and_match(db, open_events, dossiers, cfg=None, max_calls=20):
    """Indicizza le nuove partite Core League (se GEMINI_API_KEY presente) e calcola i precedenti simili."""
    from . import usage
    if usage.flag("ai_paused"):
        return {}
    sync_scores(db)
    key = os.environ.get("GEMINI_API_KEY") or (cfg or {}).get("gemini_api_key", "")
    existing = {
        r["event_id"]: unpack_vec(r["vec"])
        for r in db.q("SELECT event_id, vec FROM match_embeddings")
        if r.get("vec")
    }

    blocked_until = float(db.get_meta("embed_blocked_until", 0) or 0)
    if key and time.time() >= blocked_until:
        now = datetime.now(timezone.utc)
        lo = (now - timedelta(minutes=30)).strftime("%Y-%m-%dT%H:%M")
        hi = (now + timedelta(hours=72)).strftime("%Y-%m-%dT%H:%M")
        todo = [
            ev for ev in open_events
            if ev.get("league_key") in CORE_LEAGUES
            and ev["id"] in dossiers
            and ev["id"] not in existing
            and lo < (ev.get("kickoff") or "")[:16] <= hi
        ][:max_calls]

        if todo:
            try:
                texts = [build_profile_text(ev, dossiers[ev["id"]]) for ev in todo]
                vecs = _embed_batch(key, texts)
                rows_to_save = []
                now_ts = time.time()
                for ev, vals in zip(todo, vecs):
                    if not vals:
                        continue
                    eid = ev["id"]
                    blob = pack_vec(vals)
                    existing[eid] = unpack_vec(blob)
                    rows_to_save.append((
                        eid, (ev.get("kickoff") or "")[:10], ev.get("league_key", ""),
                        ev["home"], ev["away"], None, blob, now_ts,
                    ))
                if rows_to_save:
                    with db.lock:
                        db.conn.executemany(
                            "INSERT OR REPLACE INTO match_embeddings(event_id, day, league_key, home, away, score_json, vec, at) "
                            "VALUES(?,?,?,?,?,?,?,?)",
                            rows_to_save,
                        )
                        db.conn.commit()
                    print(f"[embeddings] indicizzate {len(rows_to_save)} partite con gemini-embedding-2 (batch)")
            except urllib.error.HTTPError as e:
                print(f"[embeddings] errore HTTP {e.code}: {e.reason}")
                if e.code == 429:
                    db.set_meta("embed_blocked_until", time.time() + 1800)
            except Exception as e:
                print(f"[embeddings] errore batch embedding ({type(e).__name__}): {e}")

    hist_rows = []
    for r in db.q("SELECT event_id, home, away, score_json, vec FROM match_embeddings WHERE score_json IS NOT NULL"):
        try:
            sc = json.loads(r["score_json"])
            if sc and "h" in sc and "a" in sc:
                hist_rows.append({
                    "event_id": r["event_id"],
                    "home": r["home"],
                    "away": r["away"],
                    "score": sc,
                    "vec": unpack_vec(r["vec"]),
                })
        except Exception:
            continue

    open_vecs = {ev["id"]: existing[ev["id"]] for ev in open_events if ev["id"] in existing}
    return compute_similar(open_vecs, hist_rows)
