"""Modello statistico di Luca: forza di attacco e difesa di ogni squadra dai risultati reali.

Per ogni campionato stima, con un modello di Poisson pesato nel tempo (le partite recenti contano
di piu') e separazione casa/trasferta per singola squadra, quanti gol segna e subisce ogni squadra
rispetto alla media. Da qui i gol attesi di una partita e le probabilita' di tutti i mercati.
"""
import math
import re
from collections import defaultdict
from datetime import date

HALF_LIFE = 55      # giorni: le partite recenti pesano molto di piu' rispetto alla media stagionale
RECENT_DAYS = 28    # finestra recente con boost di forma
RECENT_BOOST = 1.35
SHRINK = 5.0        # "partite fantasma" nella media globale
SHRINK_SPLIT = 5.0  # shrinkage per rendimento specifico casa/trasferta verso la forza globale
MIN_MATCHES = 50    # partite minime nel campionato
MIN_TEAM = 6        # partite minime per squadra
TIER_STEP = 1.25    # una divisione di differenza (stesso paese): circa +25% di gol attesi per la piu' forte
UNKNOWN_ATT, UNKNOWN_DEF = 0.62, 1.45  # squadra senza dati in coppa (di solito una serie minore o dilettanti)


def _tier(slug):
    """('eng', 2) per 'eng.2'; (None, None) per coppe, tornei e campionati senza numero di divisione."""
    m = re.match(r"^([a-z]{3})\.(\d)$", slug or "")
    return (m.group(1), int(m.group(2))) if m else (None, None)


def _clamp(v, lo=0.35, hi=2.8):
    return max(lo, min(hi, v))


def fit_league(rows, today=None):
    ordered = sorted(rows, key=lambda r: r["day"])
    season_start = None
    for prev, cur in zip(ordered, ordered[1:]):
        if (date.fromisoformat(cur["day"]) - date.fromisoformat(prev["day"])).days > 45:
            season_start = cur["day"]
    today = today or date.today()
    data, games = [], defaultdict(float)
    for r in ordered:
        age = max(0, (today - date.fromisoformat(r["day"])).days)
        w = 0.5 ** (age / HALF_LIFE)
        if age <= RECENT_DAYS:
            w *= RECENT_BOOST
        if season_start and r["day"] < season_start:
            w *= 0.45
        data.append((r["home_id"], r["away_id"], r["hg"], r["ag"], w))
        games[r["home_id"]] += 1
        games[r["away_id"]] += 1
    if len(data) < MIN_MATCHES:
        return None
    tw = sum(d[4] for d in data)
    mu_h = max(0.3, sum(d[2] * d[4] for d in data) / tw)
    mu_a = max(0.3, sum(d[3] * d[4] for d in data) / tw)
    att = defaultdict(lambda: 1.0)
    dfn = defaultdict(lambda: 1.0)
    teams = list(games)
    for _ in range(30):
        num_a, den_a = defaultdict(float), defaultdict(float)
        num_d, den_d = defaultdict(float), defaultdict(float)
        for h, a, hg, ag, w in data:
            num_a[h] += w * hg; den_a[h] += w * mu_h * dfn[a]
            num_a[a] += w * ag; den_a[a] += w * mu_a * dfn[h]
            num_d[a] += w * hg; den_d[a] += w * mu_h * att[h]
            num_d[h] += w * ag; den_d[h] += w * mu_a * att[a]
        for t in teams:
            att[t] = (num_a[t] + SHRINK) / (den_a[t] + SHRINK)
            dfn[t] = (num_d[t] + SHRINK) / (den_d[t] + SHRINK)
        ga = math.exp(sum(math.log(att[t]) for t in teams) / len(teams))
        gd = math.exp(sum(math.log(dfn[t]) for t in teams) / len(teams))
        for t in teams:
            att[t] /= ga
            dfn[t] /= gd
    for t in teams:
        att[t] = _clamp(att[t])
        dfn[t] = _clamp(dfn[t])

    # Split casa/trasferta per singola squadra, regolarizzato verso la forza globale
    h_num_a, h_den_a = defaultdict(float), defaultdict(float)
    h_num_d, h_den_d = defaultdict(float), defaultdict(float)
    a_num_a, a_den_a = defaultdict(float), defaultdict(float)
    a_num_d, a_den_d = defaultdict(float), defaultdict(float)
    for h, a, hg, ag, w in data:
        h_num_a[h] += w * hg; h_den_a[h] += w * mu_h * dfn[a]
        h_num_d[h] += w * ag; h_den_d[h] += w * mu_a * att[a]
        a_num_a[a] += w * ag; a_den_a[a] += w * mu_a * dfn[h]
        a_num_d[a] += w * hg; a_den_d[a] += w * mu_h * att[h]

    split = {}
    for t in teams:
        if games[t] < MIN_TEAM:
            continue
        ah = _clamp((h_num_a[t] + SHRINK_SPLIT * att[t]) / (h_den_a[t] + SHRINK_SPLIT))
        dh = _clamp((h_num_d[t] + SHRINK_SPLIT * dfn[t]) / (h_den_d[t] + SHRINK_SPLIT))
        aa = _clamp((a_num_a[t] + SHRINK_SPLIT * att[t]) / (a_den_a[t] + SHRINK_SPLIT))
        da = _clamp((a_num_d[t] + SHRINK_SPLIT * dfn[t]) / (a_den_d[t] + SHRINK_SPLIT))
        split[t] = (ah, dh, aa, da)

    return {
        "mu_h": mu_h,
        "mu_a": mu_a,
        "n": len(data),
        "teams": {t: (att[t], dfn[t]) for t in teams if games[t] >= MIN_TEAM},
        "split": split,
        "games": {t: games[t] for t in teams},
    }


class Ratings:
    """Calcola (una volta per giro) i parametri di tutti i campionati con abbastanza dati."""

    def __init__(self, db):
        by = defaultdict(list)
        for r in db.q("SELECT day, league_key, home_id, away_id, hg, ag FROM results"):
            by[r["league_key"]].append(r)
        self.leagues = {}
        for lid, rows in by.items():
            fit = fit_league(rows)
            if fit:
                self.leagues[lid] = fit
        try:
            lmap = (db.get_meta("espn_leagues") or {}).get("map") or {}
        except Exception:
            lmap = {}
        self.slugs = {str(k): (v or {}).get("slug", "") for k, v in lmap.items()}
        # campionato "di casa" di ogni squadra: quello di divisione (eng.2, ita.1...) dove ha giocato di piu'
        self.home_league = {}
        for lid, fit in self.leagues.items():
            country, tier = _tier(self.slugs.get(str(lid)))
            for t in fit["teams"]:
                key = (tier is not None, fit["games"].get(t, 0))
                if t not in self.home_league or key > self.home_league[t][0]:
                    self.home_league[t] = (key, lid, country, tier)

    def _team(self, tid):
        hit = self.home_league.get(tid)
        if not hit:
            return None
        _key, lid, country, tier = hit
        fit = self.leagues[lid]
        att, dfn = fit["teams"][tid]
        return {"fit": fit, "att": att, "dfn": dfn, "country": country, "tier": tier}

    def predict(self, event, fallback=False):
        """Gol attesi (casa, ospite) secondo il modello (65% split casa/trasferta + 35% globale).

        Con fallback=True, per coppe e campionati senza abbastanza dati si usano le forze delle squadre nel
        loro campionato di casa, corrette per la differenza di divisione (solo per stimare le quote).
        """
        lam = self._predict_league(event)
        if lam or not fallback:
            return lam
        return self._predict_cross(event)

    def _predict_league(self, event):
        ex = event.get("extra") or {}
        fit = self.leagues.get(event.get("league_key"))
        if not fit:
            return None
        hid, aid = ex.get("home_id"), ex.get("away_id")
        h, a = fit["teams"].get(hid), fit["teams"].get(aid)
        if not h or not a:
            return None
        sh = fit.get("split", {}).get(hid)
        sa = fit.get("split", {}).get(aid)
        if sh and sa:
            att_h = 0.65 * sh[0] + 0.35 * h[0]
            dfn_h = 0.65 * sh[1] + 0.35 * h[1]
            att_a = 0.65 * sa[2] + 0.35 * a[0]
            dfn_a = 0.65 * sa[3] + 0.35 * a[1]
        else:
            att_h, dfn_h = h
            att_a, dfn_a = a
        return fit["mu_h"] * att_h * dfn_a, fit["mu_a"] * att_a * dfn_h

    def _predict_cross(self, event):
        ex = event.get("extra") or {}
        h, a = self._team(ex.get("home_id")), self._team(ex.get("away_id"))
        if not h and not a:
            return None
        slug = ex.get("league_slug") or self.slugs.get(str(event.get("league_key")), "") or ""
        comp_country, comp_tier = _tier(slug)
        comp_prefix = slug.split(".")[0] if "." in slug else None
        # solo competizioni nazionali (coppe, campionati con pochi dati) tra squadre dello stesso paese: tra paesi
        # diversi (coppe continentali, nazionali) manca un confronto affidabile tra i campionati
        for t in (h, a):
            if t and (not t["country"] or t["country"] != comp_prefix):
                return None
        if not (h and a):
            if comp_tier is not None:
                return None  # partita di campionato con una squadra sconosciuta: meglio nessuna stima
            known = h or a
            weak = {"fit": known["fit"], "att": UNKNOWN_ATT, "dfn": UNKNOWN_DEF,
                    "country": known["country"], "tier": None}
            h, a = (h, weak) if h else (weak, a)
        mu_h = 0.5 * (h["fit"]["mu_h"] + a["fit"]["mu_h"])
        mu_a = 0.5 * (h["fit"]["mu_a"] + a["fit"]["mu_a"])
        lh = mu_h * h["att"] * a["dfn"]
        la = mu_a * a["att"] * h["dfn"]
        if h["country"] and h["country"] == a["country"] and h["tier"] and a["tier"]:
            step = TIER_STEP ** max(-3, min(3, a["tier"] - h["tier"]))
            lh, la = lh * step, la / step
        return max(0.2, min(3.6, lh)), max(0.2, min(3.6, la))
