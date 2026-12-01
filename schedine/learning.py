"""Auto-apprendimento dai dati salvati: calibra puntate, filtri, Sofia, Davide (Decision 1) e stime sulle notizie."""
import json
import math
import threading
from collections import defaultdict

from .markets import market_probabilities

_cache_lock = threading.Lock()


def odds_bucket(odds):
    if odds < 1.70:
        return "bassa (<1.70)"
    if odds < 2.60:
        return "media (1.70-2.60)"
    if odds <= 4.00:
        return "medio-alta (2.60-4.00)"
    return "alta (>4.00)"


def _new_stat():
    return {"n_closed": 0, "won": 0, "flat": 0.0, "clv_n": 0, "clv_sum": 0.0}


def _summarize(st):
    n = st["n_closed"]
    cn = st["clv_n"]
    return {
        "n_closed": n,
        "won": st["won"],
        "flat_roi": (100.0 * st["flat"] / n) if n else 0.0,
        "clv_n": cn,
        "avg_clv": (st["clv_sum"] / cn) if cn else 0.0,
    }


class BotProfile:
    """Profilo di rendimento storico per singolo portafoglio: adatta filtri e puntate."""

    def __init__(self, db, bot_id):
        self.bot_id = bot_id
        self.global_stats = _new_stat()
        self.by_bucket = defaultdict(_new_stat)
        self.by_market = defaultdict(_new_stat)
        self.by_league = defaultdict(_new_stat)
        self.league_names = {}
        rows = db.q(
            """SELECT l.market, l.odds, l.close_prob, l.status, e.league_key, e.league
               FROM legs l
               JOIN slips s ON s.id=l.slip_id
               LEFT JOIN events e ON e.id=l.event_id
               WHERE s.bot_id=? AND (l.status IN ('won','lost')
                     OR (l.close_prob IS NOT NULL AND l.close_prob > 0))""",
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
                for t in targets:
                    t["n_closed"] += 1
                    t["won"] += int(won)
                    t["flat"] += delta
            cp = r.get("close_prob")
            if cp and cp > 0:
                clv = (odds * cp - 1.0) * 100.0
                for t in targets:
                    t["clv_n"] += 1
                    t["clv_sum"] += clv

    def _check_group(self, raw_stat, label):
        s = _summarize(raw_stat)
        if s["n_closed"] >= 15 and s["flat_roi"] < -25.0 and (s["clv_n"] < 8 or s["avg_clv"] < -2.0):
            return False, 0.0, 1.0, f"bloccata {label}"
        pen, mult, tag = 0.0, 1.0, ""
        if s["n_closed"] >= 12 and s["flat_roi"] < -12.0 and (s["clv_n"] == 0 or s["avg_clv"] < 1.0):
            pen += 0.015
            mult *= 0.70
            tag = f"freno {label}"
        if s["clv_n"] >= 8:
            if s["avg_clv"] < -2.5:
                mult *= 0.75
                pen += 0.01
                tag = tag or f"CLV negativo su {label}"
            elif s["avg_clv"] > 1.5 and (s["n_closed"] < 10 or s["flat_roi"] >= -10.0):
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
            if ls["n_closed"] >= 8 and ls["flat_roi"] < -30.0 and (ls["clv_n"] == 0 or ls["avg_clv"] < -1.0):
                return False, 0.0, 0.0, f"campionato {self.league_names.get(lid, lid)} bloccato"
        gs = _summarize(self.global_stats)
        if gs["n_closed"] >= 25 and gs["flat_roi"] < -10.0 and (gs["clv_n"] == 0 or gs["avg_clv"] < 0.0):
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
                    avoided.append(f"{prefix}{k} (bloccata)")
                elif pen > 0:
                    avoided.append(f"{prefix}{k} (CLV {s['avg_clv']:+.1f}%)")
                elif mult > 1.0:
                    favored.append(f"{prefix}{k} (CLV {s['avg_clv']:+.1f}%)")
        for lid, raw in self.by_league.items():
            ls = _summarize(raw)
            if ls["n_closed"] >= 8 and ls["flat_roi"] < -30.0 and (ls["clv_n"] == 0 or ls["avg_clv"] < -1.0):
                avoided.append(f"{self.league_names.get(lid, lid)} (bloccato)")
        global_mult = 0.75 if (gs["n_closed"] >= 25 and gs["flat_roi"] < -10.0 and (gs["clv_n"] == 0 or gs["avg_clv"] < 0.0)) else 1.0
        active = gs["clv_n"] >= 8 or gs["n_closed"] >= 12
        if not active:
            note = (f"Raccolta dati in corso ({gs['n_closed']}/12 selezioni refertate, "
                    f"{gs['clv_n']}/8 con CLV): il profilo adatterà filtri e puntate appena ci saranno abbastanza esiti.")
        elif gs["n_closed"] < 12:
            note = (f"Apprendimento attivo sul CLV ({gs['clv_n']} giocate misurate, "
                    f"CLV medio {gs['avg_clv']:+.1f}%): in attesa delle prime refertazioni per calibrare i risultati.")
        else:
            note = (f"Auto-apprendimento attivo su {gs['n_closed']} selezioni chiuse "
                    f"(ROI flat {gs['flat_roi']:+.1f}%"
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
    lines = [
        f"Ultime {len(slips)} schedine refertate: {won} vinte, ROI {100 * (ret - staked) / staked:+.1f}%"
        + (f", CLV medio {gs['avg_clv']:+.1f}%." if gs["clv_n"] else ".")
    ]
    multis = [r for r in slips if not r.get("system_json") and (r["nlegs"] or 1) > 1]
    syss = [r for r in slips if r.get("system_json")]
    if len(multis) >= 2 and len(syss) >= 2:
        mr = 100 * (sum(r["payout"] for r in multis) - sum(r["stake"] for r in multis)) / sum(r["stake"] for r in multis)
        sr = 100 * (sum(r["payout"] for r in syss) - sum(r["stake"] for r in syss)) / sum(r["stake"] for r in syss)
        lines.append(f"Tipo: Multiple ({len(multis)}, ROI {mr:+.1f}%) vs Sistemi ({len(syss)}, ROI {sr:+.1f}%).")
    mkts = []
    for k, raw in prof.by_market.items():
        s = _summarize(raw)
        if s["n_closed"] >= 3:
            mkts.append(f"{k}: {s['n_closed']} sel, ROI {s['flat_roi']:+.0f}%" + (f", CLV {s['avg_clv']:+.1f}%" if s["clv_n"] else ""))
    if mkts:
        lines.append("Per mercato: " + " | ".join(mkts[:6]))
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


def intel_calibration(db):
    """Misura sui risultati reali quanto siano affidabili le stime d'impatto di Gemini sulle notizie."""
    rows = db.q(
        """SELECT i.data, e.score_json, e.extra_json
           FROM intel i JOIN events e ON e.id=i.event_id
           WHERE e.status='finished' AND e.score_json IS NOT NULL"""
    )
    samples, hits = 0, 0
    for r in rows:
        try:
            it = json.loads(r["data"] or "{}")
            sc = json.loads(r["score_json"] or "null")
            ex = json.loads(r["extra_json"] or "{}")
        except Exception:
            continue
        ic = float(it.get("impatto_casa") or 0)
        f = float(it.get("fiducia") or 0)
        lh, la = ex.get("lh"), ex.get("la")
        if not sc or not lh or not la or abs(ic) < 2.0 or f < 0.4:
            continue
        h, a = sc.get("h"), sc.get("a")
        if h is None or a is None:
            continue
        base = market_probabilities(lh, la)["1X2"]
        shift = ic / 100.0 * f * 3.0
        adj = market_probabilities(max(0.05, lh * (1 + shift)), max(0.05, la * (1 - shift)))["1X2"]
        res = "1" if h > a else ("X" if h == a else "2")
        brier_base = sum((base[k] - (1.0 if k == res else 0.0)) ** 2 for k in ("1", "X", "2"))
        brier_adj = sum((adj[k] - (1.0 if k == res else 0.0)) ** 2 for k in ("1", "X", "2"))
        samples += 1
        if brier_adj < brier_base:
            hits += 1
    if samples < 10:
        return {"samples": samples, "hits": hits, "hit_rate": None, "scale": 1.0, "prompt_note": ""}
    rate = hits / samples
    scale = round(max(0.45, min(1.30, 0.45 + 1.4 * rate)), 2)
    note = ""
    if scale < 0.85:
        note = (f"\nCALIBRAZIONE STORICA: finora le tue stime di impatto hanno migliorato il mercato solo nel "
                f"{rate * 100:.0f}% dei casi ({hits}/{samples}). Sii piu' selettivo e metti 0 quando l'impatto e' dubbio.")
    elif scale > 1.1:
        note = (f"\nCALIBRAZIONE STORICA: le tue stime stanno battendo il mercato nel {rate * 100:.0f}% "
                f"dei casi ({hits}/{samples}). Continua con lo stesso rigore.")
    return {"samples": samples, "hits": hits, "hit_rate": round(rate * 100, 1), "scale": scale, "prompt_note": note}


def _brier_1x2(probs, res):
    return sum((float(probs.get(k, 0.0)) - (1.0 if k == res else 0.0)) ** 2 for k in ("1", "X", "2"))


def _logloss_1x2(probs, res):
    p = max(0.01, min(0.99, float(probs.get(res, 0.01))))
    return -math.log(p)


# --- Davide (Gemini Decision 1): benchmark e calibrazione imparata dai risultati -------------------

_DEC_BIN = {"OU1.5": "Over", "OU2.5": "Over", "OU3.5": "Over", "GGNG": "GG",
            "HOU0.5": "Over", "AOU0.5": "Over"}
_DEC_MIN_FIT = 30      # partite refertate necessarie per stimare una correzione
_DEC_SHRINK = 60       # piu' partite = piu' fiducia nella correzione stimata (n / (n + 60))
_dec_cache = {}


def _dec_outcomes(sc):
    h, a = int(sc["h"]), int(sc["a"])
    return {"1X2": "1" if h > a else ("X" if h == a else "2"),
            "OU1.5": h + a >= 2, "OU2.5": h + a >= 3, "OU3.5": h + a >= 4, "GGNG": h > 0 and a > 0,
            "HOU0.5": h > 0, "AOU0.5": a > 0}


def _ll_bin(p, y):
    p = max(0.01, min(0.99, p))
    return -math.log(p if y else 1.0 - p)


def _fit_decision(samples):
    """Correzioni per una serie di letture: temperatura sull'1X2, retta sul logit dei binari.

    samples: lista di (probs, esiti). Le correzioni vengono 'ristrette' verso l'identita' quando le
    partite sono poche, cosi' non si insegue il rumore."""
    from .decision_agent import _t_bin, _t_multi
    params = {}
    rows = [(p["1X2"], o["1X2"]) for p, o in samples
            if p.get("1X2") and all(k in p["1X2"] for k in ("1", "X", "2"))]
    if len(rows) >= _DEC_MIN_FIT:
        best = min((sum(-math.log(max(0.01, _t_multi(p, a / 100)[r])) for p, r in rows), a / 100)
                   for a in range(35, 166, 5))[1]
        w = len(rows) / (len(rows) + _DEC_SHRINK)
        params["1X2"] = {"a": round(1 + w * (best - 1), 3), "n": len(rows)}
    for mkt, yes in _DEC_BIN.items():
        rows = [(float(p[mkt][yes]), bool(o[mkt])) for p, o in samples
                if mkt in o and (p.get(mkt) or {}).get(yes) is not None]
        if len(rows) < _DEC_MIN_FIT:
            continue
        best = min((sum(_ll_bin(_t_bin(p, a / 10, b / 10), y) for p, y in rows), a / 10, b / 10)
                   for a in range(3, 17) for b in range(-8, 9))
        w = len(rows) / (len(rows) + _DEC_SHRINK)
        params[mkt] = {"a": round(1 + w * (best[1] - 1), 3), "b": round(w * best[2], 3), "n": len(rows)}
    return params


def decision_calibration(db):
    """Benchmark out-of-sample di gemini-decision-1 su tutte le partite valutate e refertate,
    con la calibrazione (per l'ensemble e per ogni lettura) imparata dai risultati."""
    empty = {
        "evaluated_total": 0, "samples": 0, "brier_decision": None, "brier_market": None,
        "brier_dixon": None, "brier_blend": None, "brier_calibrated": None,
        "logloss_decision": None, "logloss_market": None, "logloss_calibrated": None,
        "ou25_brier_decision": None, "ou25_brier_market": None,
        "btts_brier_decision": None, "btts_brier_market": None,
        "beats_market_pct": None, "blend_weight": 0.32, "bins": [], "views": {}, "calibration": {},
        "note": "Nessuna partita valutata da Gemini Decision 1 ancora.",
    }
    has = db.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='decisions'")
    if not has:
        return empty
    sig = db.one("SELECT COUNT(*) AS n, COUNT(score_json) AS s, MAX(at) AS m FROM decisions")
    ck = (id(db), sig["n"], sig["s"], sig["m"])
    with _cache_lock:
        if ck in _dec_cache:
            return _dec_cache[ck]
    total_eval = sig["n"]
    rows = db.q("SELECT data, score_json FROM decisions WHERE score_json IS NOT NULL ORDER BY at")

    samples, view_samples = [], defaultdict(list)
    for r in rows:
        try:
            d = json.loads(r["data"] or "{}")
            sc = json.loads(r["score_json"] or "null")
        except Exception:
            continue
        if not sc or sc.get("h") is None or sc.get("a") is None:
            continue
        o = _dec_outcomes(sc)
        samples.append((d, o))
        for v, vd in (d.get("views") or {}).items():
            if vd.get("probs"):
                view_samples[v].append((vd["probs"], o))

    # Fit completo SOLO per i parametri di calibrazione esportati
    params_ens = _fit_decision([(d.get("probs") or {}, o) for d, o in samples])
    params_views = {v: _fit_decision(s) for v, s in view_samples.items() if len(s) >= 40}
    params_views = {v: p for v, p in params_views.items() if p}

    # Valutazione out-of-sample (5-fold CV) per brier_calibrated, logloss_calibrated, beats_market_pct e blend_w
    from .decision_agent import calibrate_probs
    k_folds = 5
    oos_ens = [None] * len(samples)
    oos_views = [{} for _ in range(len(samples))]
    for f in range(k_folds):
        train_ens = [(d.get("probs") or {}, o) for i, (d, o) in enumerate(samples) if i % k_folds != f]
        p_ens_f = _fit_decision(train_ens)
        train_views = defaultdict(list)
        for i, (d, o) in enumerate(samples):
            if i % k_folds != f:
                for v, vd in (d.get("views") or {}).items():
                    if vd.get("probs"):
                        train_views[v].append((vd["probs"], o))
        p_views_f = {v: _fit_decision(s) for v, s in train_views.items() if len(s) >= 40}
        p_views_f = {v: p for v, p in p_views_f.items() if p}
        for i in range(f, len(samples), k_folds):
            d_i = samples[i][0]
            oos_ens[i] = calibrate_probs(d_i.get("probs") or {}, p_ens_f) or (d_i.get("probs") or {})
            for v, vd in (d_i.get("views") or {}).items():
                if vd.get("probs"):
                    oos_views[i][v] = calibrate_probs(vd["probs"], p_views_f.get(v) or p_ens_f) or vd["probs"]

    n = 0
    b_dec = b_mkt = b_bl = b_cal = 0.0
    ll_dec = ll_mkt = ll_cal = 0.0
    dix_n, b_dix = 0, 0.0
    ou_n, ou_dec, ou_mkt = 0, 0.0, 0.0
    gg_n, gg_dec, gg_mkt = 0, 0.0, 0.0
    beats = 0
    bin_specs = [("<25%", 0.0, 0.25), ("25–40%", 0.25, 0.40), ("40–55%", 0.40, 0.55),
                 ("55–70%", 0.55, 0.70), ("≥70%", 0.70, 1.01)]
    bins_acc = [{"label": lbl, "n": 0, "p_sum": 0.0, "hit_sum": 0} for lbl, _, _ in bin_specs]
    view_acc = defaultdict(lambda: [0, 0.0, 0.0])  # n, brier grezzo, brier calibrato out-of-sample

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
        p_blend = {k: 0.32 * float(p_dec[k]) + 0.68 * float(p_mkt[k]) for k in ("1", "X", "2")}
        b_dec += bd
        b_mkt += bm
        b_cal += bc
        b_bl += _brier_1x2(p_blend, res)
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

        p_dix = (d.get("model_snap") or {}).get("1X2")
        if p_dix and all(k in p_dix for k in ("1", "X", "2")):
            dix_n += 1
            b_dix += _brier_1x2(p_dix, res)

        for k in ("1", "X", "2"):
            pk = float(p_dec[k])
            hit = 1 if k == res else 0
            for idx, (_, lo, hi) in enumerate(bin_specs):
                if lo <= pk < hi:
                    bins_acc[idx]["n"] += 1
                    bins_acc[idx]["p_sum"] += pk
                    bins_acc[idx]["hit_sum"] += hit
                    break

        ou_d = (d.get("probs") or {}).get("OU2.5")
        ou_m = (d.get("market_snap") or {}).get("OU2.5")
        if ou_d and ou_m and "Over" in ou_d and "Over" in ou_m:
            y_ov = 1.0 if o["OU2.5"] else 0.0
            ou_n += 1
            ou_dec += (float(ou_d["Over"]) - y_ov) ** 2
            ou_mkt += (float(ou_m["Over"]) - y_ov) ** 2

        gg_d = (d.get("probs") or {}).get("GGNG")
        gg_m = (d.get("market_snap") or {}).get("GGNG")
        if gg_d and gg_m and "GG" in gg_d and "GG" in gg_m:
            y_gg = 1.0 if o["GGNG"] else 0.0
            gg_n += 1
            gg_dec += (float(gg_d["GG"]) - y_gg) ** 2
            gg_mkt += (float(gg_m["GG"]) - y_gg) ** 2

    calibration = {"ens": params_ens, "views": params_views}
    if not n:
        out = dict(empty, evaluated_total=total_eval, calibration=calibration,
                   note=(f"{total_eval} partite valutate finora: in attesa dei risultati finali per calcolare Brier Score e calibrazione."
                         if total_eval else "In attesa delle prime valutazioni pre-match con gemini-decision-1."))
        with _cache_lock:
            _dec_cache.clear()
            _dec_cache[ck] = out
        return out

    avg_b_dec = b_dec / n
    avg_b_mkt = b_mkt / n
    avg_b_cal = b_cal / n
    # il peso di Davide nel blend col mercato segue la sua precisione DOPO la calibrazione
    blend_w = 0.32 if n < 15 else round(max(0.15, min(0.48, 0.32 + (avg_b_mkt - avg_b_cal) * 2.5)), 3)
    bins_out = [
        {
            "label": b["label"],
            "n": b["n"],
            "pred_avg": round(100.0 * b["p_sum"] / b["n"], 1) if b["n"] else None,
            "obs_rate": round(100.0 * b["hit_sum"] / b["n"], 1) if b["n"] else None,
        }
        for b in bins_acc if b["n"] > 0
    ]
    views_out = {v: {"n": a[0], "brier": round(a[1] / a[0], 4), "brier_calibrated": round(a[2] / a[0], 4)}
                 for v, a in view_acc.items() if a[0]}
    diff = avg_b_cal - avg_b_mkt
    status_txt = "migliore" if diff < -0.003 else ("in linea con" if abs(diff) <= 0.003 else "più alto del")
    t1 = (params_ens.get("1X2") or {}).get("a")
    note = (f"Calibrazione su {n} partite refertate ({total_eval} valutate totali): "
            f"Brier 1X2 grezzo {avg_b_dec:.3f}, calibrato {avg_b_cal:.3f} ({status_txt} mercato {avg_b_mkt:.3f})"
            + (f", temperatura 1X2 {t1:.2f}" if t1 else "")
            + f", peso blend adattivo {round(blend_w * 100)}%.")
    out = {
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
        "bins": bins_out,
        "views": views_out,
        "calibration": calibration,
        "note": note,
    }
    with _cache_lock:
        _dec_cache.clear()
        _dec_cache[ck] = out
    return out



# --- Torneo dei modelli (Vera, l'Ottimizzatrice) ------------------------------------------------------
# Sulle partite gia' refertate si mettono in gara i modi di stimare le probabilita': il mercato senza
# margine, Dixon-Coles, Gemini Decision 1 calibrato e le loro miscele. Vince chi ha sbagliato meno
# (log loss medio su 1X2, Over/Under 2.5 e Goal/No Goal). La calibrazione del Decision Model si stima a
# rotazione su 4/5 delle partite e si prova sul quinto restante, cosi' nessun modello si giudica sui dati
# con cui e' stato tarato.

TOURNEY_MARKETS = {"1X2": ("1", "X", "2"), "OU2.5": ("Over", "Under"), "GGNG": ("GG", "NG")}
TOURNEY_MIN = 40   # partite refertate necessarie prima di fidarsi di un modello diverso dal mercato


def _tourney_models():
    """(nome, peso mercato, peso Decision Model, peso Dixon-Coles)."""
    out = [("Mercato senza margine", 1.0, 0.0, 0.0),
           ("Gemini Decision 1 calibrato", 0.0, 1.0, 0.0),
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
    sig = db.one("SELECT COUNT(score_json) AS s, MAX(at) AS m FROM decisions")
    ck = (id(db), sig["s"], sig["m"])
    with _cache_lock:
        if ck in _tourney_cache:
            return _tourney_cache[ck]
    samples = []
    for r in db.q("SELECT data, score_json FROM decisions WHERE score_json IS NOT NULL ORDER BY at"):
        try:
            d = json.loads(r["data"] or "{}")
            sc = json.loads(r["score_json"] or "null")
        except Exception:
            continue
        if sc and sc.get("h") is not None and sc.get("a") is not None and (d.get("market_snap") or {}).get("1X2"):
            samples.append((d, _dec_outcomes(sc)))
    if len(samples) < TOURNEY_MIN:
        out = dict(empty, samples=len(samples))
        with _cache_lock:
            _tourney_cache.clear()
            _tourney_cache[ck] = out
        return out

    # Decision Model calibrato fuori campione (5 gruppi a rotazione)
    from .decision_agent import calibrate_probs
    k = 5
    dec_oos = [None] * len(samples)
    for f in range(k):
        train = [(d.get("probs") or {}, o) for i, (d, o) in enumerate(samples) if i % k != f]
        params = _fit_decision(train)
        for i in range(f, len(samples), k):
            dec_oos[i] = calibrate_probs(samples[i][0].get("probs") or {}, params) or {}

    models = _tourney_models()
    loss = [0.0] * len(models)
    count = 0
    for (d, o), p_dec_all in zip(samples, dec_oos):
        mk_all, dx_all = d.get("market_snap") or {}, d.get("model_snap") or {}
        for mkt, sels in TOURNEY_MARKETS.items():
            mk = mk_all.get(mkt) or {}
            if not all(s in mk for s in sels):
                continue
            if mkt == "1X2":
                hit = o["1X2"]
            else:
                hit = sels[0] if o[mkt] else sels[1]
            dec, dix = (p_dec_all or {}).get(mkt) or {}, dx_all.get(mkt) or {}
            count += 1
            for j, (_, wm, wd, wx) in enumerate(models):
                ps = {s: mix_probs((wm, wd, wx), mk.get(s), dec.get(s), dix.get(s)) for s in sels}
                tot = sum(v for v in ps.values() if v) or 1.0
                p = (ps.get(hit) or 0.0) / tot
                loss[j] += -math.log(max(0.01, min(0.99, p)))
    if not count:
        return empty
    ranking = sorted(({"name": m[0], "weights": m[1:], "logloss": round(loss[j] / count, 4)}
                      for j, m in enumerate(models)), key=lambda x: x["logloss"])
    best = ranking[0]
    mkt_ll = next(x["logloss"] for x in ranking if x["weights"] == (1.0, 0.0, 0.0))
    out = {"samples": len(samples), "best": best["name"], "weights": tuple(best["weights"]),
           "logloss_best": best["logloss"], "logloss_market": mkt_ll, "ranking": ranking[:6],
           "note": (f"Torneo su {len(samples)} partite refertate: vince '{best['name']}' "
                    f"(log loss {best['logloss']:.4f} contro {mkt_ll:.4f} del mercato).")}
    with _cache_lock:
        _tourney_cache.clear()
        _tourney_cache[ck] = out
    return out
