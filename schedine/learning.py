"""Auto-apprendimento dai dati salvati: calibra puntate, filtri, Sofia, Davide (Decision Model) e stime sulle notizie."""
import json
import math
import threading
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone

from .markets import EST_BOOK, market_probabilities
from .silenzio import ignored

_cache_lock = threading.Lock()
_PROFILE_WINDOW_DAYS = 90
_COOLDOWN_DAYS = 14


def odds_bucket(odds):
    if odds < 1.70:
        return "bassa (<1.70)"
    if odds < 2.60:
        return "media (1.70-2.60)"
    if odds <= 4.00:
        return "medio-alta (2.60-4.00)"
    return "alta (>4.00)"


def _new_stat():
    return {"n_closed": 0, "won": 0, "flat": 0.0, "clv_n": 0, "clv_sum": 0.0, "last_closed_ts": 0.0, "recent_profits": []}


def _parse_iso_ts(val):
    if not val:
        return 0.0
    try:
        s = str(val).strip()[:19].replace("Z", "")
        dt = datetime.strptime(s, "%Y-%m-%dT%H:%M:%S" if len(s) >= 19 else "%Y-%m-%dT%H:%M")
        return dt.replace(tzinfo=timezone.utc).timestamp()
    except Exception:
        try:
            return datetime.strptime(str(val)[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp()
        except Exception:
            return 0.0


def _summarize(st):
    n = st["n_closed"]
    cn = st["clv_n"]
    return {
        "n_closed": n,
        "won": st["won"],
        "flat_roi": (100.0 * st["flat"] / n) if n else 0.0,
        "clv_n": cn,
        "avg_clv": (st["clv_sum"] / cn) if cn else 0.0,
        "last_closed_ts": st.get("last_closed_ts", 0.0),
        "recent_profits": list(st.get("recent_profits") or []),
    }


class BotProfile:
    """Profilo di rendimento storico per singolo portafoglio: adatta filtri e puntate
    su finestra mobile (90 giorni), senza CLV falsato da quote stimate e senza ban eterni."""

    def __init__(self, db, bot_id):
        self.bot_id = bot_id
        self.now_ts = time.time()
        self.global_stats = _new_stat()
        self.by_bucket = defaultdict(_new_stat)
        self.by_market = defaultdict(_new_stat)
        self.by_league = defaultdict(_new_stat)
        self.league_names = {}
        cutoff = (datetime.now(timezone.utc) - timedelta(days=_PROFILE_WINDOW_DAYS)).strftime("%Y-%m-%dT%H:%M:%S")
        rows = db.q(
            """SELECT l.market, l.odds, l.bookmaker, l.close_prob, l.status,
                      s.created_at, s.settled_at, e.league_key, e.league
               FROM legs l
               JOIN slips s ON s.id=l.slip_id
               LEFT JOIN events e ON e.id=l.event_id
               WHERE s.bot_id=? AND s.created_at >= ?
                 AND (l.status IN ('won','lost')
                      OR (l.close_prob IS NOT NULL AND l.close_prob > 0))
               ORDER BY COALESCE(s.settled_at, s.created_at) ASC, l.id ASC""",
            (bot_id, cutoff),
        )
        # Se nella finestra 90gg ci sono meno di 20 leg, usa tutto lo storico disponibile
        if len(rows) < 20:
            rows = db.q(
                """SELECT l.market, l.odds, l.bookmaker, l.close_prob, l.status,
                          s.created_at, s.settled_at, e.league_key, e.league
                   FROM legs l
                   JOIN slips s ON s.id=l.slip_id
                   LEFT JOIN events e ON e.id=l.event_id
                   WHERE s.bot_id=?
                     AND (l.status IN ('won','lost')
                          OR (l.close_prob IS NOT NULL AND l.close_prob > 0))
                   ORDER BY COALESCE(s.settled_at, s.created_at) ASC, l.id ASC""",
                (bot_id,),
            )
        for r in rows:
            odds = float(r["odds"] or 0)
            if odds <= 1:
                continue
            bkt = odds_bucket(odds)
            mkt = r["market"] or ""
            lid = r["league_key"] or ""
            if lid and r.get("league"):
                self.league_names[lid] = r["league"]
            targets = [self.global_stats, self.by_bucket[bkt], self.by_market[mkt]]
            if lid:
                targets.append(self.by_league[lid])
            if r["status"] in ("won", "lost"):
                won = r["status"] == "won"
                delta = (odds - 1.0) if won else -1.0
                ts = _parse_iso_ts(r.get("settled_at") or r.get("created_at"))
                for t in targets:
                    prev_ts = t["last_closed_ts"]
                    t["n_closed"] += 1
                    t["won"] += int(won)
                    t["flat"] += delta
                    if ts >= prev_ts:
                        if prev_ts > 0 and (ts - prev_ts) >= (_COOLDOWN_DAYS * 86400):
                            t["recent_profits"] = [delta]
                        else:
                            t["recent_profits"] = (t["recent_profits"] + [delta])[-5:]
                        t["last_closed_ts"] = ts
            cp = r.get("close_prob")
            book = r.get("bookmaker") or ""
            # Esclude le quote stimate (EST_BOOK) dal CLV: incorporano 7-10% di aggio fisso
            if cp and cp > 0 and book != EST_BOOK:
                clv = (odds * cp - 1.0) * 100.0
                for t in targets:
                    t["clv_n"] += 1
                    t["clv_sum"] += clv

    def _in_cooldown(self, s):
        """Sblocco morbido: dopo >= 14gg torna in ri-test; evita re-ban immediato se l'ultima chiusa e' vinta."""
        last_ts = s.get("last_closed_ts") or 0.0
        if last_ts <= 0:
            return True
        if (self.now_ts - last_ts) >= (_COOLDOWN_DAYS * 86400):
            return False
        # Se durante il ri-test recente le ultime giocate chiuse non sono in perdita netta, consenti prosecuzione ri-test
        recent = s.get("recent_profits") or []
        if len(recent) >= 1 and len(recent) < 5 and sum(recent) >= 0:
            return False
        return True

    def _check_group(self, raw_stat, label):
        s = _summarize(raw_stat)
        # Soglia severa (n>=25): pausa temporanea con sblocco automatico dopo 14gg, altrimenti freno morbido
        if s["n_closed"] >= 25 and s["flat_roi"] < -25.0 and (s["clv_n"] < 10 or s["avg_clv"] < -2.0):
            if self._in_cooldown(s):
                return False, 0.0, 1.0, f"pausa {label}"
            return True, 0.025, 0.40, f"ri-test prudente {label}"
        pen, mult, tag = 0.0, 1.0, ""
        if s["n_closed"] >= 16 and s["flat_roi"] < -15.0 and (s["clv_n"] == 0 or s["avg_clv"] < 0.5):
            pen += 0.015
            mult *= 0.70
            tag = f"freno {label}"
        if s["clv_n"] >= 10:
            if s["avg_clv"] < -2.5:
                mult *= 0.75
                pen += 0.01
                tag = tag or f"CLV negativo su {label}"
            elif s["avg_clv"] > 1.5 and (s["n_closed"] < 15 or s["flat_roi"] >= -10.0):
                mult *= 1.12
                tag = f"premiata {label}"
        return True, pen, mult, tag

    def evaluate(self, c):
        """Restituisce (ammessa, penalita_ev, moltiplicatore_puntata, motivo)."""
        bkt = odds_bucket(c.odds)
        ev_pen, mult, reasons = 0.0, 1.0, []
        for grp, lbl in ((self.by_bucket.get(bkt), f"quota {bkt}"),
                         (self.by_market.get(c.market), f"mercato {c.market}")):
            if not grp:
                continue
            ok, p, m, rsn = self._check_group(grp, lbl)
            if not ok:
                return False, 0.0, 0.0, rsn
            ev_pen += p
            mult *= m
            if rsn:
                reasons.append(rsn)
        lid = c.event.get("league_key")
        if lid and lid in self.by_league:
            ls = _summarize(self.by_league[lid])
            if ls["n_closed"] >= 20 and ls["flat_roi"] < -30.0 and (ls["clv_n"] == 0 or ls["avg_clv"] < -1.0):
                lname = self.league_names.get(lid, lid)
                if self._in_cooldown(ls):
                    return False, 0.0, 0.0, f"campionato {lname} in pausa"
                ev_pen += 0.02
                mult *= 0.45
                reasons.append(f"ri-test {lname}")
        gs = _summarize(self.global_stats)
        if gs["n_closed"] >= 30 and gs["flat_roi"] < -12.0 and (gs["clv_n"] == 0 or gs["avg_clv"] < 0.0):
            mult *= 0.75
            reasons.append("prudenza globale")
        return True, round(min(0.04, ev_pen), 4), round(max(0.35, min(1.25, mult)), 3), "; ".join(reasons)

    def report(self):
        gs = _summarize(self.global_stats)
        avoided, favored = [], []
        for label_map, prefix in ((self.by_bucket, "Quota "), (self.by_market, "Mercato ")):
            for k, raw in label_map.items():
                ok, pen, mult, _ = self._check_group(raw, k)
                s = _summarize(raw)
                if not ok:
                    avoided.append(f"{prefix}{k} (in pausa)")
                elif pen > 0:
                    avoided.append(f"{prefix}{k} (ROI {s['flat_roi']:+.0f}%"
                                   + (f", CLV {s['avg_clv']:+.1f}%" if s["clv_n"] else "") + ")")
                elif mult > 1.0:
                    favored.append(f"{prefix}{k} (CLV {s['avg_clv']:+.1f}%)")
        for lid, raw in self.by_league.items():
            ls = _summarize(raw)
            if ls["n_closed"] >= 20 and ls["flat_roi"] < -30.0 and (ls["clv_n"] == 0 or ls["avg_clv"] < -1.0):
                st_lbl = "in pausa" if self._in_cooldown(ls) else "prudenza"
                avoided.append(f"{self.league_names.get(lid, lid)} ({st_lbl})")
        global_mult = 0.75 if (gs["n_closed"] >= 30 and gs["flat_roi"] < -12.0 and (gs["clv_n"] == 0 or gs["avg_clv"] < 0.0)) else 1.0
        active = gs["clv_n"] >= 10 or gs["n_closed"] >= 16
        if not active:
            note = (f"Raccolta dati in corso ({gs['n_closed']}/16 selezioni refertate, "
                    f"{gs['clv_n']}/10 con CLV): il profilo adatterà filtri e puntate appena ci saranno abbastanza esiti.")
        elif gs["n_closed"] < 16:
            note = (f"Apprendimento attivo sul CLV ({gs['clv_n']} giocate misurate, "
                    f"CLV medio {gs['avg_clv']:+.1f}%): in attesa delle prime refertazioni per calibrare i risultati.")
        else:
            note = (f"Auto-apprendimento attivo su {gs['n_closed']} selezioni chiuse (ultimi {_PROFILE_WINDOW_DAYS}gg, "
                    f"ROI flat {gs['flat_roi']:+.1f}%"
                    + (f", CLV {gs['avg_clv']:+.1f}%" if gs["clv_n"] else "") + ").")
        return {
            "active": active,
            "closed_legs": gs["n_closed"],
            "clv_legs": gs["clv_n"],
            "global_clv": round(gs["avg_clv"], 2) if gs["clv_n"] else None,
            "global_roi": round(gs["flat_roi"], 1) if gs["n_closed"] else None,
            "stake_mult": global_mult,
            "avoided": avoided[:8],
            "favored": favored[:6],
            "note": note,
        }


def summary_for_ai(db, bot_id="ia"):
    """Analisi strutturata delle prestazioni passate per guidare Sofia."""
    slips = db.q(
        """SELECT id, status, stake, payout, total_odds, system_json,
                  (SELECT COUNT(*) FROM legs l WHERE l.slip_id=s.id) AS nlegs,
                  (SELECT GROUP_CONCAT(l.market || ':' || l.selection || '@' || l.odds || '=' || l.status, ', ')
                   FROM legs l WHERE l.slip_id=s.id) AS legs
           FROM slips s WHERE s.bot_id=? AND s.status IN ('won','lost','void')
           ORDER BY s.id DESC LIMIT 60""",
        (bot_id,),
    )
    prof = BotProfile(db, bot_id)
    gs = _summarize(prof.global_stats)
    if not slips:
        if gs["clv_n"]:
            return f"Nessuna schedina ancora refertata (CLV attuale su {gs['clv_n']} giocate aperte: {gs['avg_clv']:+.1f}%)."
        return "Nessuna schedina ancora refertata."
    staked = sum(r["stake"] for r in slips)
    ret = sum(r["payout"] for r in slips)
    won = sum(1 for r in slips if r["status"] == "won")
    roi_all = (100 * (ret - staked) / staked) if staked > 0 else 0.0
    lines = [
        f"Ultime {len(slips)} schedine refertate: {won} vinte, ROI {roi_all:+.1f}%"
        + (f", CLV medio {gs['avg_clv']:+.1f}%." if gs["clv_n"] else ".")
    ]
    multis = [r for r in slips if not r.get("system_json") and (r["nlegs"] or 1) > 1]
    syss = [r for r in slips if r.get("system_json")]
    if len(multis) >= 2 and len(syss) >= 2:
        ms = sum(r["stake"] for r in multis)
        ss = sum(r["stake"] for r in syss)
        mr = (100 * (sum(r["payout"] for r in multis) - ms) / ms) if ms > 0 else 0.0
        sr = (100 * (sum(r["payout"] for r in syss) - ss) / ss) if ss > 0 else 0.0
        lines.append(f"Tipo: Multiple ({len(multis)}, ROI {mr:+.1f}%) vs Sistemi ({len(syss)}, ROI {sr:+.1f}%).")
    # Ordina i mercati per rilevanza (peggiori e migliori per impatto ROI/campione)
    mkt_rows = []
    for k, raw in prof.by_market.items():
        s = _summarize(raw)
        if s["n_closed"] >= 3:
            mkt_rows.append((abs(s["flat_roi"]) * math.log1p(s["n_closed"]), k, s))
    mkt_rows.sort(key=lambda x: x[0], reverse=True)
    if mkt_rows:
        mkts = [
            f"{k}: {s['n_closed']} sel, ROI {s['flat_roi']:+.0f}%" + (f", CLV {s['avg_clv']:+.1f}%" if s["clv_n"] else "")
            for _, k, s in mkt_rows[:6]
        ]
        lines.append("Per mercato (piu' significativi): " + " | ".join(mkts))
    lg_rows = []
    for lid, raw in prof.by_league.items():
        s = _summarize(raw)
        if s["n_closed"] >= 5 and abs(s["flat_roi"]) >= 18.0:
            lg_rows.append((s["flat_roi"], prof.league_names.get(lid, lid), s))
    if lg_rows:
        lg_rows.sort(key=lambda x: x[0])
        picked = lg_rows[:2] + (lg_rows[-2:] if len(lg_rows) > 2 else [])
        seen_l = set()
        lg_txt = []
        for roi_v, lname, s in picked:
            if lname not in seen_l:
                seen_l.add(lname)
                lg_txt.append(f"{lname}: {s['n_closed']} sel, ROI {roi_v:+.0f}%")
        lines.append("Campionati estremi: " + " | ".join(lg_txt))
    bkts = []
    for k, raw in prof.by_bucket.items():
        s = _summarize(raw)
        if s["n_closed"] >= 3:
            bkts.append(f"{k}: {s['n_closed']} sel, ROI {s['flat_roi']:+.0f}%")
    if bkts:
        lines.append("Per fascia quota: " + " | ".join(bkts))
    lines.append("Ultime schedine chiuse:")
    for r in slips[:6]:
        sys_tag = ""
        if r.get("system_json"):
            try:
                sys_tag = f" [{json.loads(r['system_json']).get('short', 'Sistema')}]"
            except Exception:
                sys_tag = " [Sistema]"
        lines.append(f"- {r['status'].upper()}{sys_tag} quota {r['total_odds']}: {r['legs']}")
    return "\n".join(lines)


_intel_cal_cache = {}


NEWS_PRIOR, NEWS_PRIOR_N = 0.20, 100


def intel_calibration(db):
    """Misura sui risultati reali il miglioramento medio di Brier Score delle stime di Gemini sulle notizie,
    usando la stessa trasformazione esponenziale di intel.news_delta e lo storico preservato prima del prune."""
    if not db.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intel'"):
        return {"samples": 0, "hits": 0, "hit_rate": None, "brier_gain": None, "scale": 1.0, "prompt_note": ""}
    sig = db.one(
        """SELECT COUNT(*) AS n, MAX(i.at) AS ma,
                  SUM(CASE WHEN COALESCE(e.score_json, i.score_json) IS NOT NULL THEN 1 ELSE 0 END) AS s
           FROM intel i LEFT JOIN events e ON e.id=i.event_id"""
    ) or {"n": 0, "ma": None, "s": 0}
    ck = (id(db), getattr(db, "path", ""), sig["n"], sig["ma"], sig["s"])
    with _cache_lock:
        if ck in _intel_cal_cache:
            return _intel_cal_cache[ck]
    rows = db.q(
        """SELECT i.data,
                  COALESCE(e.score_json, i.score_json) AS score_json,
                  COALESCE(e.extra_json, i.extra_json) AS extra_json
           FROM intel i LEFT JOIN events e ON e.id=i.event_id
           WHERE COALESCE(e.score_json, i.score_json) IS NOT NULL"""
    )
    samples, hits = 0, 0
    brier_gain_sum = num = den = 0.0
    for r in rows:
        try:
            it = json.loads(r["data"] or "{}")
            sc = json.loads(r["score_json"] or "null")
            ex = json.loads(r["extra_json"] or "{}")
        except Exception as _ign:
            ignored("learning.intel_calibration", _ign)
            continue
        ic = float(it.get("impatto_casa") or 0)
        ig = float(it.get("impatto_gol") or 0)
        f = float(it.get("fiducia") or 0)
        lh, la = ex.get("lh"), ex.get("la")
        if not sc or not lh or not la or (abs(ic) < 2.0 and abs(ig) < 0.12) or f < 0.4:
            continue
        h, a = sc.get("h"), sc.get("a")
        if h is None or a is None:
            continue
        from .intel import apply_news_lambdas
        base = market_probabilities(lh, la)["1X2"]
        lh2, la2 = apply_news_lambdas(lh, la, ic, ig, f, scale=1.0)
        adj = market_probabilities(lh2, la2)["1X2"]
        res = "1" if h > a else ("X" if h == a else "2")
        brier_base = sum((base[k] - (1.0 if k == res else 0.0)) ** 2 for k in ("1", "X", "2"))
        brier_adj = sum((adj[k] - (1.0 if k == res else 0.0)) ** 2 for k in ("1", "X", "2"))
        samples += 1
        brier_gain_sum += (brier_base - brier_adj)
        for k in ("1", "X", "2"):
            num += ((1.0 if k == res else 0.0) - base[k]) * (adj[k] - base[k])
            den += (adj[k] - base[k]) ** 2
        if brier_adj < brier_base:
            hits += 1
    if samples < 20:
        out_ic = {"samples": samples, "hits": hits, "hit_rate": None, "brier_gain": None, "scale": NEWS_PRIOR, "prompt_note": ""}
        with _cache_lock:
            _intel_cal_cache.clear()
            _intel_cal_cache[ck] = out_ic
        return out_ic
    rate = hits / samples
    mean_gain = brier_gain_sum / samples  # > 0 significa che le notizie migliorano il mercato
    # Le notizie pesano quanto si sono guadagnate sui risultati: si parte da poco (molte sono gia' nelle quote)
    scale = _earned_weight(num, den, samples, NEWS_PRIOR, NEWS_PRIOR_N, 1.0)
    note = ""
    if mean_gain <= 0.0:
        note = (f"\nCALIBRAZIONE STORICA: finora le tue stime non stanno battendo il mercato "
                f"(delta Brier {mean_gain:+.4f}, hit {rate * 100:.0f}% su {samples} gare). "
                f"Sii molto piu' selettivo e metti 0 quando l'impatto e' gia' nelle quote o dubbio.")
    elif mean_gain >= 0.002:
        note = (f"\nCALIBRAZIONE STORICA: le tue stime stanno migliorando il mercato "
                f"(delta Brier {mean_gain:+.4f}, hit {rate * 100:.0f}% su {samples} gare). Continua con lo stesso rigore.")
    out_ic = {
        "samples": samples, "hits": hits, "hit_rate": round(rate * 100, 1),
        "brier_gain": round(mean_gain, 5), "scale": scale, "prompt_note": note,
    }
    with _cache_lock:
        _intel_cal_cache.clear()
        _intel_cal_cache[ck] = out_ic
    return out_ic


def _brier_1x2(probs, res):
    return sum((float(probs.get(k, 0.0)) - (1.0 if k == res else 0.0)) ** 2 for k in ("1", "X", "2"))


def _logloss_1x2(probs, res):
    p = max(0.01, min(0.99, float(probs.get(res, 0.01))))
    return -math.log(p)


# --- Davide (Gemini Decision): benchmark e calibrazione imparata dai risultati -------------------

_DEC_BIN = {"OU1.5": "Over", "OU2.5": "Over", "OU3.5": "Over", "GGNG": "GG",
            "HOU0.5": "Over", "AOU0.5": "Over"}
_DEC_MIN_FIT = 30      # partite refertate necessarie per stimare una correzione
_DEC_SHRINK = 60       # piu' partite = piu' fiducia nella correzione stimata (n / (n + 60))
_dec_cache = {}
_CAL_VERSION = 3       # aumentarlo quando cambia il calcolo: i risultati salvati nel database si rifanno
_CAL_REFRESH = 6 * 3600


def _saved_calc(db, key, scored, last_at, active=""):
    """Risultato gia' calcolato in un giro precedente (ogni giro nel cloud e' un processo nuovo). Con molte partite
    refertate poche in piu' non cambiano la calibrazione: si rifa' ogni 1% di partite nuove o dopo 6 ore."""
    c = db.get_meta(key)
    if not isinstance(c, dict) or c.get("v") != _CAL_VERSION or c.get("active") != active or not c.get("out"):
        return None
    if c.get("scored") == scored and c.get("last_at") == last_at:
        return c["out"]
    new = scored - int(c.get("scored") or 0)
    if scored >= 300 and 0 <= new < scored * 0.01 and time.time() - float(c.get("t") or 0) < _CAL_REFRESH:
        return c["out"]
    return None


def _save_calc(db, key, scored, last_at, out, active=""):
    db.set_meta(key, {"v": _CAL_VERSION, "t": time.time(), "scored": scored, "last_at": last_at, "active": active, "out": out})


def _dec_outcomes(sc):
    h, a = int(sc["h"]), int(sc["a"])
    return {"1X2": "1" if h > a else ("X" if h == a else "2"),
            "OU1.5": h + a >= 2, "OU2.5": h + a >= 3, "OU3.5": h + a >= 4, "GGNG": h > 0 and a > 0,
            "HOU0.5": h > 0, "AOU0.5": a > 0}


def _ll_bin(p, y):
    p = max(0.01, min(0.99, p))
    return -math.log(p if y else 1.0 - p)


def _fit_bin(rows):
    """(a, b) migliori per logit(p) -> a*logit(p)+b su una griglia a = 0.3..1.6, b = -0.8..0.8 (passo 0.1).
    La log-loss e' convessa in (a, b): si scende dai vicini (raggio 2) invece di provare tutti i 238 punti."""
    xs = []
    for p, y in rows:
        p = min(0.99, max(0.01, p))
        xs.append((math.log(p / (1.0 - p)), y))
    lo, hi = -math.log(0.01), -math.log(0.99)  # stessi limiti di _ll_bin
    seen = {}

    def loss(i, j):
        if (i, j) not in seen:
            a, b, tot = i / 10, j / 10, 0.0
            for x, y in xs:
                z = a * x + b
                tot += min(lo, max(hi, math.log1p(math.exp(-z if y else z))))
            seen[(i, j)] = tot
        return seen[(i, j)]

    cur = (10, 0)
    while True:
        near = [(i, j) for i in range(max(3, cur[0] - 2), min(16, cur[0] + 2) + 1)
                for j in range(max(-8, cur[1] - 2), min(8, cur[1] + 2) + 1)]
        best = min(near, key=lambda k: (loss(*k), k))
        if loss(*best) >= loss(*cur) - 1e-12:
            return cur[0] / 10, cur[1] / 10
        cur = best


def _fit_decision(samples):
    """Correzioni per una serie di letture: temperatura + bias di classe regolarizzato sull'1X2,
    retta sul logit dei binari. Le correzioni sono 'ristrette' verso l'identita' con pochi dati."""
    params = {}
    rows = []
    for p, o in samples:
        one = p.get("1X2")
        if one and all(k in one for k in ("1", "X", "2")):
            rows.append((math.log(max(1e-4, float(one["1"]))), math.log(max(1e-4, float(one["X"]))),
                         math.log(max(1e-4, float(one["2"]))), ("1", "X", "2").index(o["1X2"])))
    if len(rows) >= _DEC_MIN_FIT:
        cap = -math.log(0.01)

        def nll(a, b1=0.0, bx=0.0):
            tot = 0.0
            for l1, lx, l2, r in rows:
                z = (a * l1 + b1, a * lx + bx, a * l2)
                tot += min(cap, math.log(math.exp(z[0]) + math.exp(z[1]) + math.exp(z[2])) - z[r])
            return tot

        # 1) Temperatura ottimale
        best_a = min((nll(a / 100), a / 100) for a in range(35, 166, 5))[1]
        w = len(rows) / (len(rows) + _DEC_SHRINK)
        a_shrunk = round(1 + w * (best_a - 1), 3)
        # 2) Piccolo bias regolarizzato (L2) su 1 e X (con b2 = 0 per identificabilita') se n >= 50
        bias_out = None
        if len(rows) >= 50:
            reg = 3.0
            best_b = min((nll(a_shrunk, b1 / 20, bx / 20) + reg * ((b1 / 20) ** 2 + (bx / 20) ** 2), b1 / 20, bx / 20)
                         for b1 in range(-6, 7, 2) for bx in range(-6, 7, 2))
            wb = len(rows) / (len(rows) + 100)
            b1_s = round(wb * best_b[1], 3)
            bx_s = round(wb * best_b[2], 3)
            if abs(b1_s) >= 0.01 or abs(bx_s) >= 0.01:
                bias_out = {"1": b1_s, "X": bx_s, "2": 0.0}
        entry = {"a": a_shrunk, "n": len(rows)}
        if bias_out:
            entry["b"] = bias_out
        params["1X2"] = entry
    for mkt, yes in _DEC_BIN.items():
        rows_b = [(float(p[mkt][yes]), bool(o[mkt])) for p, o in samples
                  if mkt in o and (p.get(mkt) or {}).get(yes) is not None]
        if len(rows_b) < _DEC_MIN_FIT:
            continue
        a, b = _fit_bin(rows_b)
        w = len(rows_b) / (len(rows_b) + _DEC_SHRINK)
        params[mkt] = {"a": round(1 + w * (a - 1), 3), "b": round(w * b, 3), "n": len(rows_b)}
    return params


def _walk_forward_oos(samples, include_views=False):
    """Calibrazione out-of-sample temporale (walk-forward a 5 blocchi cronologici):
    ogni blocco viene calibrato usando solo le partite precedenti (o i blocchi precedenti per il primo se >= 2x min)."""
    from .decision_agent import calibrate_probs
    n = len(samples)
    oos_ens = [None] * n
    oos_views = [{} for _ in range(n)] if include_views else None
    if n == 0:
        return (oos_ens, oos_views) if include_views else oos_ens
    blocks = 5
    step = max(1, (n + blocks - 1) // blocks)
    for b_idx in range(blocks):
        lo = b_idx * step
        hi = min(n, lo + step)
        if lo >= n:
            break
        # Walk-forward puro: allena solo sul passato (< lo). Per il primo blocco (lo == 0) non usa dati futuri.
        train = samples[:lo]
        p_ens_f = _fit_decision([(d.get("probs") or {}, o) for d, o in train]) if len(train) >= _DEC_MIN_FIT else {}
        p_views_f = {}
        if include_views and len(train) >= 40:
            tv = defaultdict(list)
            for d, o in train:
                for v, vd in (d.get("views") or {}).items():
                    if vd.get("probs"):
                        tv[v].append((vd["probs"], o))
            p_views_f = {v: p for v, s in tv.items() if len(s) >= 40 and (p := _fit_decision(s))}
        for i in range(lo, hi):
            d_i = samples[i][0]
            oos_ens[i] = (calibrate_probs(d_i.get("probs") or {}, p_ens_f) if p_ens_f else (d_i.get("probs") or {}))
            if include_views:
                for v, vd in (d_i.get("views") or {}).items():
                    if vd.get("probs"):
                        vp = p_views_f.get(v) or p_ens_f
                        oos_views[i][v] = calibrate_probs(vd["probs"], vp) if vp else vd["probs"]
    return (oos_ens, oos_views) if include_views else oos_ens


BLEND_PRIOR = 0.10      # peso di partenza del Decision Model accanto al mercato (1.701 partite refertate al 22/12/2026)
BLEND_PRIOR_N = 300     # quante partite "vale" il peso di partenza
BLEND_MAX = 0.40


def _earned_weight(num, den, n, prior, prior_n, cap):
    """Peso che avrebbe minimizzato l'errore (Brier) sulle partite refertate, ristretto verso quello di partenza."""
    best = min(1.0, max(0.0, num / den)) if den > 0 else prior
    return round(min(cap, (n * best + prior_n * prior) / (n + prior_n)), 3)


def _pair_weight(pairs, prior, prior_n=BLEND_PRIOR_N, cap=BLEND_MAX):
    """_earned_weight da [(probabilita' di base, probabilita' dell'altro modello, esito)]."""
    num = den = 0.0
    for base, other, hit in pairs:
        for s in base:
            diff = float(other[s]) - float(base[s])
            num += ((1.0 if s == hit else 0.0) - float(base[s])) * diff
            den += diff * diff
    return _earned_weight(num, den, len(pairs), prior, prior_n, cap)


def _extra_weights(samples, oos, all_samples):
    """Quanto pesano, misurati sui risultati: il Decision Model su basket e tennis, Dixon-Coles accanto alle quote
    (parte da zero: nel banco di prova non aggiunge nulla) e il Decision Model rispetto a Dixon-Coles dove le quote mancano."""
    sport = {"basketball": [], "tennis": []}
    for d, o in samples:
        m, q = (d.get("market_snap") or {}).get("ML") or {}, (d.get("probs") or {}).get("ML") or {}
        # solo contro quote di bookmaker veri (market_real si salva dall'1/1/2027; senza, il dato non si usa)
        if d.get("sport") in sport and d.get("market_real") and o["1X2"] != "X" and all(s in m and s in q for s in ("1", "2")):
            sport[d["sport"]].append(({s: m[s] for s in ("1", "2")}, q, o["1X2"]))
    one = ("1", "X", "2")
    dix, est = [], []
    for d, o in all_samples:
        m, x = (d.get("market_snap") or {}).get("1X2") or {}, (d.get("model_snap") or {}).get("1X2") or {}
        if d.get("market_real") is not False and all(s in m and s in x for s in one):
            dix.append(({s: m[s] for s in one}, x, o["1X2"]))
    for (d, o), p in zip(samples, oos):
        x, q = (d.get("model_snap") or {}).get("1X2") or {}, (p or {}).get("1X2") or {}
        if all(s in x and s in q for s in one):
            est.append(({s: x[s] for s in one}, q, o["1X2"]))
    return {"blend_by_sport": {k: _pair_weight(v, BLEND_PRIOR) for k, v in sport.items()},
            "dixon_weight": _pair_weight(dix, 0.0), "decision_vs_dixon": _pair_weight(est, 0.38, cap=0.85),
            "weights_n": {**{k: len(v) for k, v in sport.items()}, "dixon": len(dix), "decision_vs_dixon": len(est)}}


def _blend_weights(samples, oos):
    """Peso da dare al Decision Model accanto alle quote, per mercato: quello che avrebbe minimizzato l'errore
    (Brier) sulle partite refertate con probabilita' calibrate fuori campione, ristretto verso BLEND_PRIOR."""
    out = {}
    for mkt, sels in {"1X2": ("1", "X", "2"), "OU1.5": ("Over", "Under"), "OU2.5": ("Over", "Under"),
                      "OU3.5": ("Over", "Under"), "GGNG": ("GG", "NG")}.items():
        num = den = 0.0
        n = 0
        for (d, o), p in zip(samples, oos):
            m, q = (d.get("market_snap") or {}).get(mkt) or {}, (p or {}).get(mkt) or {}
            if mkt not in o or not all(s in m and s in q for s in sels):
                continue
            hit = o["1X2"] if mkt == "1X2" else (sels[0] if o[mkt] else sels[1])
            n += 1
            for s in sels:
                diff = float(q[s]) - float(m[s])
                num += ((1.0 if s == hit else 0.0) - float(m[s])) * diff
                den += diff * diff
        out[mkt] = _earned_weight(num, den, n, BLEND_PRIOR, BLEND_PRIOR_N, BLEND_MAX)
    return out


def decision_calibration(db):
    """Benchmark out-of-sample (walk-forward temporale) del Decision Model attivo su tutte le partite
    valutate e refertate, con calibrazione separata per ciascuna versione del modello (v1, v2, ...)."""
    from . import decision_agent
    active = decision_agent.active_model(db)
    empty = {
        "model": active,
        "evaluated_total": 0, "samples": 0, "brier_decision": None, "brier_market": None,
        "brier_dixon": None, "brier_blend": None, "brier_calibrated": None,
        "logloss_decision": None, "logloss_market": None, "logloss_calibrated": None,
        "ou25_brier_decision": None, "ou25_brier_market": None,
        "btts_brier_decision": None, "btts_brier_market": None,
        "beats_market_pct": None, "blend_weight": BLEND_PRIOR, "blend_by_market": {}, "bins": [], "views": {}, "calibration": {},
        "note": f"Nessuna partita valutata da {active} ancora.",
    }
    has = db.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='decisions'")
    if not has:
        return empty
    sig = db.one(
        """SELECT COUNT(*) AS n,
                  COUNT(score_json) AS s,
                  MAX(CASE WHEN score_json IS NOT NULL THEN at END) AS ms
           FROM decisions"""
    )
    ck = (id(db), getattr(db, "path", ""), sig["s"], sig["ms"], active)
    with _cache_lock:
        if ck in _dec_cache:
            cached = _dec_cache[ck]
            if cached.get("evaluated_total") == sig["n"]:
                return cached
            updated = dict(cached, evaluated_total=sig["n"])
            _dec_cache[ck] = updated
            return updated
    saved = _saved_calc(db, "dec_calibration", sig["s"], sig["ms"], active) if sig["s"] else None
    if saved:
        out = dict(saved, evaluated_total=sig["n"])
        with _cache_lock:
            _dec_cache.clear()
            _dec_cache[ck] = out
        return out
    total_eval = sig["n"]
    rows = db.q("SELECT model, data, score_json FROM decisions WHERE score_json IS NOT NULL ORDER BY at")

    by_model_samples = defaultdict(list)
    by_model_views = defaultdict(lambda: defaultdict(list))
    last_scored_model = None
    for r in rows:
        try:
            d = json.loads(r["data"] or "{}")
            sc = json.loads(r["score_json"] or "null")
        except Exception as _ign:
            ignored("learning.decision_calibration", _ign)
            continue
        if not sc or sc.get("h") is None or sc.get("a") is None:
            continue
        m_name = str(r["model"] or d.get("model") or "gemini-decision-1")
        o = _dec_outcomes(sc)
        by_model_samples[m_name].append((d, o))
        last_scored_model = m_name
        for v, vd in (d.get("views") or {}).items():
            if vd.get("probs"):
                by_model_views[m_name][v].append((vd["probs"], o))

    # Calibrazione separata per ogni versione del Decision Model (evita di applicare i parametri di v1 a v2)
    # Le versioni non piu' in servizio non ricevono partite nuove: la loro correzione si calcola una volta sola
    by_model_cal = {}
    frozen = db.get_meta("dec_cal_frozen")
    frozen = frozen if isinstance(frozen, dict) and frozen.get("v") == _CAL_VERSION else {"v": _CAL_VERSION, "models": {}}
    for m_name, m_samps in by_model_samples.items():
        old = frozen["models"].get(m_name)
        if m_name != active and old and old.get("n") == len(m_samps):
            by_model_cal[m_name] = old["cal"]
            continue
        p_ens_m = _fit_decision([(d.get("probs") or {}, o) for d, o in m_samps])
        p_views_m = {v: _fit_decision(s) for v, s in by_model_views[m_name].items() if len(s) >= 40}
        p_views_m = {v: p for v, p in p_views_m.items() if p}
        by_model_cal[m_name] = {"ens": p_ens_m, "views": p_views_m}
        if m_name != active and len(m_samps) >= _DEC_MIN_FIT:
            frozen["models"][m_name] = {"n": len(m_samps), "cal": by_model_cal[m_name]}
            db.set_meta("dec_cal_frozen", frozen)

    bench_model = active if by_model_samples.get(active) else (last_scored_model or active)
    samples = by_model_samples.get(bench_model) or []
    params_ens = (by_model_cal.get(active) or {}).get("ens") or {}
    params_views = (by_model_cal.get(active) or {}).get("views") or {}

    oos_ens, oos_views = _walk_forward_oos(samples, include_views=True)

    n = 0
    b_dec = b_mkt = b_cal = 0.0
    ll_dec = ll_mkt = ll_cal = 0.0
    dix_n, b_dix = 0, 0.0
    ou_n, ou_dec, ou_mkt = 0, 0.0, 0.0
    gg_n, gg_dec, gg_mkt = 0, 0.0, 0.0
    beats = 0
    cal_pairs = []
    bin_specs = [("<25%", 0.0, 0.25), ("25–40%", 0.25, 0.40), ("40–55%", 0.40, 0.55),
                 ("55–70%", 0.55, 0.70), ("≥70%", 0.70, 1.01)]
    bins_acc = [{"label": lbl, "n": 0, "p_sum": 0.0, "hit_sum": 0} for lbl, _, _ in bin_specs]
    view_acc = defaultdict(lambda: [0, 0.0, 0.0, 0.0])  # n, brier grezzo, brier cal oos, brier mercato subset

    for i, (d, o) in enumerate(samples):
        res = o["1X2"]
        p_dec = (d.get("probs") or {}).get("1X2")
        p_mkt = (d.get("market_snap") or {}).get("1X2")
        if not p_dec or not p_mkt:
            continue
        if not all(k in p_dec for k in ("1", "X", "2")) or not all(k in p_mkt for k in ("1", "X", "2")):
            continue
        n += 1
        p_c = (oos_ens[i] or {}).get("1X2") or p_dec
        bd = _brier_1x2(p_dec, res)
        bm = _brier_1x2(p_mkt, res)
        bc = _brier_1x2(p_c, res)
        cal_pairs.append((p_c, p_mkt, res))
        b_dec += bd
        b_mkt += bm
        b_cal += bc
        ll_dec += _logloss_1x2(p_dec, res)
        ll_mkt += _logloss_1x2(p_mkt, res)
        ll_cal += _logloss_1x2(p_c, res)
        if bc < bm:
            beats += 1
        for v, vd in (d.get("views") or {}).items():
            pv = (vd.get("probs") or {}).get("1X2")
            if pv:
                acc = view_acc[v]
                acc[0] += 1
                acc[1] += _brier_1x2(pv, res)
                pvc = (oos_views[i].get(v) or {}).get("1X2") or pv
                acc[2] += _brier_1x2(pvc, res)
                acc[3] += bm

        p_dix = (d.get("model_snap") or {}).get("1X2")
        if p_dix and all(k in p_dix for k in ("1", "X", "2")):
            dix_n += 1
            b_dix += _brier_1x2(p_dix, res)

        for k in ("1", "X", "2"):
            pk = float(p_c[k])
            hit = 1 if k == res else 0
            for idx, (_, lo, hi) in enumerate(bin_specs):
                if lo <= pk < hi:
                    bins_acc[idx]["n"] += 1
                    bins_acc[idx]["p_sum"] += pk
                    bins_acc[idx]["hit_sum"] += hit
                    break

        ou_d = (oos_ens[i] or {}).get("OU2.5") or (d.get("probs") or {}).get("OU2.5")
        ou_m = (d.get("market_snap") or {}).get("OU2.5")
        if ou_d and ou_m and "Over" in ou_d and "Over" in ou_m:
            y_ov = 1.0 if o["OU2.5"] else 0.0
            ou_n += 1
            ou_dec += (float(ou_d["Over"]) - y_ov) ** 2
            ou_mkt += (float(ou_m["Over"]) - y_ov) ** 2

        gg_d = (oos_ens[i] or {}).get("GGNG") or (d.get("probs") or {}).get("GGNG")
        gg_m = (d.get("market_snap") or {}).get("GGNG")
        if gg_d and gg_m and "GG" in gg_d and "GG" in gg_m:
            y_gg = 1.0 if o["GGNG"] else 0.0
            gg_n += 1
            gg_dec += (float(gg_d["GG"]) - y_gg) ** 2
            gg_mkt += (float(gg_m["GG"]) - y_gg) ** 2

    calibration = {"ens": params_ens, "views": params_views, "by_model": by_model_cal}
    if not n:
        out = dict(empty, evaluated_total=total_eval, calibration=calibration,
                   note=(f"{total_eval} partite valutate finora ({active}): in attesa dei risultati finali per calcolare Brier Score e calibrazione."
                         if total_eval else f"In attesa delle prime valutazioni pre-match con {active}."))
        with _cache_lock:
            _dec_cache.clear()
            _dec_cache[ck] = out
        return out

    avg_b_dec = b_dec / n
    avg_b_mkt = b_mkt / n
    avg_b_cal = b_cal / n
    # Il peso si impara solo dalle partite del modello attivo (una versione nuova riparte dal peso prudente)
    blend_by_market = _blend_weights(samples, oos_ens) if bench_model == active and n >= 30 else {}
    blend_w = blend_by_market.get("1X2", BLEND_PRIOR)
    active_samples = samples if bench_model == active else []
    extra_w = _extra_weights(active_samples, oos_ens if active_samples else [], [s for v in by_model_samples.values() for s in v])
    # brier_blend calcolato sul vero blend calibrato con blend_w
    b_bl = sum(
        _brier_1x2({k: blend_w * float(pc[k]) + (1.0 - blend_w) * float(pm[k]) for k in ("1", "X", "2")}, res)
        for pc, pm, res in cal_pairs
    )
    bins_out = [
        {
            "label": b["label"],
            "n": b["n"],
            "pred_avg": round(100.0 * b["p_sum"] / b["n"], 1) if b["n"] else None,
            "obs_rate": round(100.0 * b["hit_sum"] / b["n"], 1) if b["n"] else None,
        }
        for b in bins_acc if b["n"] > 0
    ]
    views_out = {
        v: {
            "n": a[0],
            "brier": round(a[1] / a[0], 4),
            "brier_calibrated": round(a[2] / a[0], 4),
            "brier_market": round(a[3] / a[0], 4),
        }
        for v, a in view_acc.items() if a[0]
    }
    diff = avg_b_cal - avg_b_mkt
    status_txt = "migliore" if diff < -0.003 else ("in linea con" if abs(diff) <= 0.003 else "più alto del")
    t1 = ((by_model_cal.get(bench_model) or {}).get("ens") or {}).get("1X2", {}).get("a")
    transition = f" (attivo {active}: in raccolta campioni)" if bench_model != active else ""
    note = (f"Calibrazione {bench_model} su {n} partite refertate ({total_eval} valutate totali){transition}: "
            f"Brier 1X2 grezzo {avg_b_dec:.3f}, calibrato {avg_b_cal:.3f} ({status_txt} mercato {avg_b_mkt:.3f})"
            + (f", temperatura 1X2 {t1:.2f}" if t1 else "")
            + f", peso accanto al mercato {round(blend_w * 100)}%.")
    out = {
        "model": active,
        "bench_model": bench_model,
        "evaluated_total": total_eval,
        "samples": n,
        "brier_decision": round(avg_b_dec, 4),
        "brier_market": round(avg_b_mkt, 4),
        "brier_dixon": round(b_dix / dix_n, 4) if dix_n else None,
        "brier_blend": round(b_bl / n, 4),
        "brier_calibrated": round(avg_b_cal, 4),
        "logloss_decision": round(ll_dec / n, 4),
        "logloss_market": round(ll_mkt / n, 4),
        "logloss_calibrated": round(ll_cal / n, 4),
        "ou25_brier_decision": round(ou_dec / ou_n, 4) if ou_n else None,
        "ou25_brier_market": round(ou_mkt / ou_n, 4) if ou_n else None,
        "btts_brier_decision": round(gg_dec / gg_n, 4) if gg_n else None,
        "btts_brier_market": round(gg_mkt / gg_n, 4) if gg_n else None,
        "beats_market_pct": round(100.0 * beats / n, 1),
        "blend_weight": blend_w,
        "blend_by_market": blend_by_market,
        **extra_w,
        "bins": bins_out,
        "views": views_out,
        "calibration": calibration,
        "note": note,
    }
    with _cache_lock:
        _dec_cache.clear()
        _dec_cache[ck] = out
    _save_calc(db, "dec_calibration", sig["s"], sig["ms"], out, active)
    return out


# --- Torneo dei modelli (Vera, l'Ottimizzatrice) ------------------------------------------------------

TOURNEY_MARKETS = {"1X2": ("1", "X", "2"), "OU2.5": ("Over", "Under"), "GGNG": ("GG", "NG")}
TOURNEY_MIN = 60       # partite refertate necessarie prima di fidarsi di un modello diverso dal mercato
TOURNEY_MARGIN = 0.003  # miglioramento minimo di log-loss rispetto al mercato per abbandonarlo


def _tourney_models():
    """(nome, peso mercato, peso Decision Model, peso Dixon-Coles)."""
    out = [("Mercato senza margine", 1.0, 0.0, 0.0),
           ("Gemini Decision calibrato", 0.0, 1.0, 0.0),
           ("Dixon-Coles", 0.0, 0.0, 1.0)]
    for wd in (0.15, 0.25, 0.35, 0.5):
        out.append((f"Mercato + Decision {round(wd * 100)}%", 1.0 - wd, wd, 0.0))
    for wx in (0.1, 0.2, 0.3):
        out.append((f"Mercato + Dixon-Coles {round(wx * 100)}%", 1.0 - wx, 0.0, wx))
    out.append(("Mercato + Decision 25% + Dixon-Coles 15%", 0.6, 0.25, 0.15))
    out.append(("Mercato + Decision 20% + Dixon-Coles 10%", 0.7, 0.2, 0.1))
    return out


def mix_probs(weights, p_mkt, p_dec, p_dix):
    """Miscela delle probabilita' di un esito; le fonti mancanti si escludono e i pesi si rinormalizzano."""
    wm, wd, wx = weights
    tot = acc = 0.0
    for w, p in ((wm, p_mkt), (wd, p_dec), (wx, p_dix)):
        if w > 0 and p is not None:
            tot += w
            acc += w * float(p)
    return acc / tot if tot > 0 else None


_tourney_cache = {}


def model_tournament(db):
    """Classifica dei modelli sulle partite refertate; il primo e' quello che Vera usa per le sue schedine."""
    empty = {"samples": 0, "best": "Mercato senza margine", "weights": (1.0, 0.0, 0.0), "ranking": [],
             "note": "Pochi risultati per una gara tra modelli: si usa il mercato senza margine."}
    has = db.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='decisions'")
    if not has:
        return empty
    sig = db.one("SELECT COUNT(score_json) AS s, MAX(CASE WHEN score_json IS NOT NULL THEN at END) AS ms FROM decisions")
    ck = (id(db), getattr(db, "path", ""), sig["s"], sig["ms"])
    with _cache_lock:
        if ck in _tourney_cache:
            return _tourney_cache[ck]
    saved = _saved_calc(db, "model_tournament", sig["s"], sig["ms"]) if sig["s"] else None
    if saved:
        out = dict(saved, weights=tuple(saved["weights"]))
        with _cache_lock:
            _tourney_cache.clear()
            _tourney_cache[ck] = out
        return out
    samples = []
    for r in db.q("SELECT data, score_json FROM decisions WHERE score_json IS NOT NULL ORDER BY at"):
        try:
            d = json.loads(r["data"] or "{}")
            sc = json.loads(r["score_json"] or "null")
        except Exception as _ign:
            ignored("learning.model_tournament", _ign)
            continue
        if sc and sc.get("h") is not None and sc.get("a") is not None and (d.get("market_snap") or {}).get("1X2"):
            samples.append((d, _dec_outcomes(sc)))
    if len(samples) < TOURNEY_MIN:
        out = dict(empty, samples=len(samples))
        with _cache_lock:
            _tourney_cache.clear()
            _tourney_cache[ck] = out
        return out

    # Decision Model calibrato fuori campione con walk-forward temporale
    dec_oos = _walk_forward_oos(samples, include_views=False)

    models = _tourney_models()
    loss = [0.0] * len(models)
    counts = [0] * len(models)
    total_obs = 0
    for (d, o), p_dec_all in zip(samples, dec_oos):
        mk_all, dx_all = d.get("market_snap") or {}, d.get("model_snap") or {}
        for mkt, sels in TOURNEY_MARKETS.items():
            mk = mk_all.get(mkt) or {}
            if not all(s in mk for s in sels):
                continue
            hit = o["1X2"] if mkt == "1X2" else (sels[0] if o[mkt] else sels[1])
            dec, dix = (p_dec_all or {}).get(mkt) or {}, dx_all.get(mkt) or {}
            total_obs += 1
            for j, (_, wm, wd, wx) in enumerate(models):
                ps = {s: mix_probs((wm, wd, wx), mk.get(s), dec.get(s), dix.get(s)) for s in sels}
                # Se un modello puro (es. Dixon-Coles su una coppa) non ha copertura, ripiega sul mercato
                # per non subire penalita' artificiale -log(0.01) = 4.605; la copertura resta tracciata in counts
                if any(v is None for v in ps.values()):
                    if wm == 0.0 and wd == 0.0 and wx == 1.0:
                        continue  # valuta Dixon-Coles solo dove ha una stima reale
                    ps = {s: float(mk[s]) for s in sels}
                tot = sum(v for v in ps.values() if v) or 1.0
                p = (ps.get(hit) or 0.0) / tot
                loss[j] += -math.log(max(0.01, min(0.99, p)))
                counts[j] += 1
    if not total_obs:
        return empty
    ranking = []
    for j, m in enumerate(models):
        # Esclude dal podio un modello puro che copre meno del 40% delle osservazioni
        if counts[j] == 0 or (m[1] == 0.0 and m[2] == 0.0 and counts[j] < total_obs * 0.4):
            continue
        ranking.append({"name": m[0], "weights": m[1:], "logloss": round(loss[j] / counts[j], 4), "obs": counts[j]})
    ranking.sort(key=lambda x: x["logloss"])
    if not ranking:
        return empty
    mkt_entry = next(x for x in ranking if x["weights"] == (1.0, 0.0, 0.0))
    mkt_ll = mkt_entry["logloss"]
    best = ranking[0]
    # Richiede un miglioramento reale rispetto al mercato (>= TOURNEY_MARGIN) per non inseguire il rumore
    if best["weights"] != (1.0, 0.0, 0.0) and (mkt_ll - best["logloss"]) < TOURNEY_MARGIN:
        chosen = mkt_entry
        note = (f"Torneo su {len(samples)} partite refertate: '{best['name']}' ({best['logloss']:.4f}) non supera "
                f"il margine minimo sul mercato ({mkt_ll:.4f}); si usa il mercato senza margine.")
    else:
        chosen = best
        note = (f"Torneo su {len(samples)} partite refertate: vince '{chosen['name']}' "
                f"(log loss {chosen['logloss']:.4f} contro {mkt_ll:.4f} del mercato).")
    out = {"samples": len(samples), "best": chosen["name"], "weights": tuple(chosen["weights"]),
           "logloss_best": chosen["logloss"], "logloss_market": mkt_ll, "ranking": ranking[:6],
           "note": note}
    with _cache_lock:
        _tourney_cache.clear()
        _tourney_cache[ck] = out
    _save_calc(db, "model_tournament", sig["s"], sig["ms"], out)
    return out
