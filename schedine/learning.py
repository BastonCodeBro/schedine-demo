"""Auto-apprendimento dai dati salvati: calibra puntate, filtri, Sofia e stime sulle notizie."""
from collections import defaultdict

from .markets import market_probabilities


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
        """SELECT id, status, stake, payout, total_odds,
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
    singles = [r for r in slips if (r["nlegs"] or 1) == 1]
    multis = [r for r in slips if (r["nlegs"] or 1) > 1]
    if len(singles) >= 2 and len(multis) >= 2:
        sr = 100 * (sum(r["payout"] for r in singles) - sum(r["stake"] for r in singles)) / sum(r["stake"] for r in singles)
        mr = 100 * (sum(r["payout"] for r in multis) - sum(r["stake"] for r in multis)) / sum(r["stake"] for r in multis)
        lines.append(f"Tipo: Singole ({len(singles)}, ROI {sr:+.1f}%) vs Multiple ({len(multis)}, ROI {mr:+.1f}%).")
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
        lines.append(f"- {r['status'].upper()} quota {r['total_odds']}: {r['legs']}")
    return "\n".join(lines)


def intel_calibration(db):
    """Misura sui risultati reali quanto siano affidabili le stime d'impatto di Gemini sulle notizie."""
    import json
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
