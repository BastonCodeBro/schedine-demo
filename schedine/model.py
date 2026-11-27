"""Modello statistico di Luca: forza di attacco e difesa di ogni squadra dai risultati reali.

Per ogni campionato stima, con un modello di Poisson pesato nel tempo (le partite recenti contano
di piu'), quanti gol segna e subisce ogni squadra rispetto alla media. Da qui i gol attesi di una
partita e quindi le probabilita' di tutti i mercati.
"""
import math
from collections import defaultdict
from datetime import date

HALF_LIFE = 120     # giorni: una partita di 120 giorni fa pesa la meta'
SHRINK = 6.0        # "partite fantasma" nella media: con pochi dati la squadra resta vicina alla media
MIN_MATCHES = 60    # partite minime nel campionato
MIN_TEAM = 8        # partite minime per squadra


def fit_league(rows, today=None):
    ordered = sorted(rows, key=lambda r: r["day"])
    season_start = None
    for prev, cur in zip(ordered, ordered[1:]):
        if (date.fromisoformat(cur["day"]) - date.fromisoformat(prev["day"])).days > 45:
            season_start = cur["day"]
    today = today or date.today()
    data, games = [], defaultdict(float)
    for r in ordered:
        age = (today - date.fromisoformat(r["day"])).days
        w = 0.5 ** (max(age, 0) / HALF_LIFE)
        if season_start and r["day"] < season_start:
            w *= 0.5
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
        att[t] = max(0.35, min(2.8, att[t]))
        dfn[t] = max(0.35, min(2.8, dfn[t]))
    return {"mu_h": mu_h, "mu_a": mu_a, "n": len(data),
            "teams": {t: (att[t], dfn[t]) for t in teams if games[t] >= MIN_TEAM}}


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

    def predict(self, event):
        """Gol attesi (casa, ospite) secondo il modello, o None se mancano i dati."""
        ex = event.get("extra") or {}
        fit = self.leagues.get(event.get("league_key"))
        if not fit:
            return None
        h, a = fit["teams"].get(ex.get("home_id")), fit["teams"].get(ex.get("away_id"))
        if not h or not a:
            return None
        return fit["mu_h"] * h[0] * a[1], fit["mu_a"] * a[0] * h[1]
