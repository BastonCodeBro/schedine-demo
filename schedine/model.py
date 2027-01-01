"""Modello statistico di Luca: forza di attacco e difesa di ogni squadra dai risultati reali.

Per ogni campionato stima, con un modello di Poisson pesato nel tempo (le partite recenti contano
di piu') e separazione casa/trasferta per singola squadra, quanti gol segna e subisce ogni squadra
rispetto alla media. Da qui i gol attesi di una partita e le probabilita' di tutti i mercati.
"""
import json
import math
import re
from collections import defaultdict
from datetime import date
from .silenzio import ignored

HALF_LIFE = 55      # giorni: le partite recenti pesano molto di piu' rispetto alla media stagionale
RECENT_DAYS = 28    # finestra recente con boost di forma
RECENT_BOOST = 1.25
SHRINK = 7.5        # "partite fantasma" nella media globale (regolarizzazione forte contro overconfidence)
SHRINK_SPLIT = 8.0  # shrinkage per rendimento specifico casa/trasferta verso la forza globale
MIN_MATCHES = 50    # partite minime nel campionato
MIN_TEAM = 6        # partite minime per squadra
TIER_STEP = 1.25    # una divisione di differenza (stesso paese): circa +25% di gol attesi per la piu' forte
UNKNOWN_ATT, UNKNOWN_DEF = 0.62, 1.45  # squadra senza dati in coppa (di solito una serie minore o dilettanti)
ELO_HOME = 60       # vantaggio campo in punti Elo
ELO_K = 22
ELO_MIN_GAMES = 6   # partite minime di una squadra per fidarsi del suo Elo
XG_WEIGHT = 0.55    # quanto contano gli xG rispetto ai gol segnati (scripts/banco_prova.py)
ELO_TIER_PRIOR = {1: 1560, 2: 1470, 3: 1400}  # punto di partenza per divisione; 4a in giu' 1340, coppe 1450


def _tier(slug):
    """('eng', 2) per 'eng.2'; (None, None) per coppe, tornei e campionati senza numero di divisione."""
    m = re.match(r"^([a-z]{3})\.(\d)$", slug or "")
    return (m.group(1), int(m.group(2))) if m else (None, None)


def _clamp(v, lo=0.50, hi=1.95):
    return max(lo, min(hi, v))


def _fit_rho(rows, mu_h, mu_a, att, dfn, today):
    """Stima il parametro Dixon-Coles `rho` per campionato massimizzando la log-verosimiglianza
    sui punteggi bassi (0-0, 1-0, 0-1, 1-1), con shrinkage Empirical Bayes verso -0.08."""
    prior_rho = -0.08
    low = []
    n_tot = 0
    for r in rows:
        h, a = r["home_id"], r["away_id"]
        hg, ag = int(r["hg"]), int(r["ag"])
        n_tot += 1
        if hg > 1 or ag > 1:
            continue
        lh = max(0.15, mu_h * att[h] * dfn[a])
        la = max(0.15, mu_a * att[a] * dfn[h])
        age = max(0, (today - date.fromisoformat(r["day"])).days)
        w = 0.5 ** (age / (HALF_LIFE * 1.5))
        low.append((hg, ag, lh, la, w))
    if len(low) < 18 or n_tot < MIN_MATCHES:
        return prior_rho
    best_rho, best_ll = prior_rho, -1e18
    for step_i in range(-18, 5):  # [-0.18, +0.04] passo 0.01
        rho = step_i * 0.01
        ll = 0.0
        for hg, ag, lh, la, w in low:
            if hg == 0 and ag == 0:
                tau = 1.0 - lh * la * rho
            elif hg == 1 and ag == 0:
                tau = 1.0 + la * rho
            elif hg == 0 and ag == 1:
                tau = 1.0 + lh * rho
            else:
                tau = 1.0 - rho
            ll += w * math.log(max(0.01, tau))
        if ll > best_ll:
            best_ll, best_rho = ll, rho
    # Shrinkage verso il prior -0.08: piu' partite ha il campionato, piu' pesa la stima empirica
    alpha = n_tot / (n_tot + 100.0)
    est = alpha * best_rho + (1.0 - alpha) * prior_rho
    return round(max(-0.16, min(0.04, est)), 3)


def fit_league(rows, today=None, xg_weight=None):
    xw = XG_WEIGHT if xg_weight is None else xg_weight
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
        xg_h = r.get("xg_h")
        xg_a = r.get("xg_a")
        if xg_h is not None and xg_a is not None and xg_h >= 0 and xg_a >= 0:
            # xG e' piu' stabile dei gol reali su campioni piccoli: riduce la varianza di Dixon-Coles
            eh = (1.0 - xw) * r["hg"] + xw * min(5.0, float(xg_h))
            ea = (1.0 - xw) * r["ag"] + xw * min(5.0, float(xg_a))
        else:
            eh, ea = float(r["hg"]), float(r["ag"])
        data.append((r["home_id"], r["away_id"], eh, ea, w))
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

    rho = _fit_rho(ordered, mu_h, mu_a, att, dfn, today)
    return {
        "mu_h": mu_h,
        "mu_a": mu_a,
        "rho": rho,
        "n": len(data),
        "teams": {t: (att[t], dfn[t]) for t in teams if games[t] >= MIN_TEAM},
        "split": split,
        "games": {t: games[t] for t in teams},
    }


class Ratings:
    """Calcola (una volta per giro) i parametri di tutti i campionati con abbastanza dati."""

    def __init__(self, db):
        by = defaultdict(list)
        try:
            res_rows = db.q(
                "SELECT id, day, league_key, home_id, away_id, hg, ag, xg_h, xg_a, sot_h, sot_a, hth, hta FROM results"
            )
        except Exception:
            try:
                res_rows = db.q("SELECT id, day, league_key, home_id, away_id, hg, ag, xg_h, xg_a, sot_h, sot_a FROM results")
            except Exception:
                res_rows = db.q("SELECT day, league_key, home_id, away_id, hg, ag FROM results")
        for r in res_rows:
            by[r["league_key"]].append(r)
        self.leagues = {}
        self.league_ht_share = {}
        self.last_src = None
        self._all_rows = [r for rows in by.values() for r in rows]
        self.league_total = {lid: sum(r["hg"] + r["ag"] for r in rows) / len(rows) for lid, rows in by.items() if len(rows) >= 12}
        n_all = len(self._all_rows)
        self.global_total = (sum(r["hg"] + r["ag"] for r in self._all_rows) / n_all) if n_all else 2.65
        for lid, rows in by.items():
            fit = fit_league(rows)
            if fit:
                self.leagues[lid] = fit
        self._fit_ht_shares(db, res_rows)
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
        self._fit_elo()

    def _fit_ht_shares(self, db, res_rows):
        """Stima per ogni campionato la frazione media di gol segnati nel 1° tempo (ht_share)
        combinando `results` (hth/hta) e gli `events` conclusi (score_json), con shrinkage verso 0.45."""
        ht_sum = defaultdict(float)
        ft_sum = defaultdict(float)
        seen_ids = set()
        for r in res_rows:
            hth, hta = r.get("hth"), r.get("hta")
            if hth is None or hta is None:
                continue
            ft = int(r["hg"]) + int(r["ag"])
            ht = int(hth) + int(hta)
            if ft <= 0 or ht < 0 or ht > ft:
                continue
            lid = r.get("league_key")
            if not lid:
                continue
            rid = r.get("id")
            if rid:
                seen_ids.add(rid)
            ht_sum[lid] += ht
            ft_sum[lid] += ft
        try:
            ev_rows = db.q(
                "SELECT id, league_key, score_json FROM events WHERE status='finished' AND score_json IS NOT NULL"
            )
        except Exception:
            ev_rows = ()
        for er in ev_rows:
            eid = er.get("id")
            lid = er.get("league_key")
            if not lid or (eid and eid in seen_ids):
                continue
            try:
                sc = json.loads(er["score_json"]) if isinstance(er["score_json"], str) else er["score_json"]
            except Exception as _ign:
                ignored("model._fit_ht_shares", _ign)
                continue
            if not isinstance(sc, dict):
                continue
            h, a, hth, hta = sc.get("h"), sc.get("a"), sc.get("hth"), sc.get("hta")
            if h is None or a is None or hth is None or hta is None:
                continue
            ft = int(h) + int(a)
            ht = int(hth) + int(hta)
            if ft <= 0 or ht < 0 or ht > ft:
                continue
            ht_sum[lid] += ht
            ft_sum[lid] += ft
        # Empirical Bayes verso 0.45 (prior equivalente a 60 gol totali)
        prior_g = 60.0
        for lid, ft_g in ft_sum.items():
            if ft_g < 15:
                continue
            sh = (ht_sum[lid] + prior_g * 0.45) / (ft_g + prior_g)
            self.league_ht_share[lid] = round(max(0.37, min(0.53, sh)), 3)

    def league_params(self, league_key):
        """Restituisce (rho, ht_share) calibrati per il campionato (fallback: -0.08, 0.45)."""
        fit = self.leagues.get(league_key)
        rho = float(fit.get("rho", -0.08)) if fit else -0.08
        ht_share = float(self.league_ht_share.get(league_key, 0.45))
        return rho, ht_share

    def _fit_elo(self):
        """Elo mondiale su tutti i risultati (campionati, coppe, coppe continentali, nazionali): le partite tra
        paesi diversi collegano i campionati, cosi' si confrontano anche squadre che non si sono mai incontrate."""
        self.elo, self.elo_games, self.team_total = {}, defaultdict(int), {}
        tot_by_team = defaultdict(list)
        samples = []
        for r in sorted(self._all_rows, key=lambda r: r["day"]):
            h, a = r["home_id"], r["away_id"]
            for t in (h, a):
                if t not in self.elo:
                    _c, tier = _tier(self.slugs.get(str(r["league_key"])))
                    self.elo[t] = ELO_TIER_PRIOR.get(tier, 1340 if tier else 1450)
            d = self.elo[h] + ELO_HOME - self.elo[a]
            gd = r["hg"] - r["ag"]
            if self.elo_games[h] >= 8 and self.elo_games[a] >= 8:
                samples.append((d, gd))
            exp_h = 1.0 / (1.0 + 10 ** (-d / 400.0))
            res = 1.0 if gd > 0 else (0.5 if gd == 0 else 0.0)
            mult = 1.0 if abs(gd) <= 1 else (1.5 if abs(gd) == 2 else (11 + abs(gd)) / 8.0)
            delta = ELO_K * mult * (res - exp_h)
            self.elo[h] += delta
            self.elo[a] -= delta
            self.elo_games[h] += 1
            self.elo_games[a] += 1
            tot_by_team[h].append(r["hg"] + r["ag"])
            tot_by_team[a].append(r["hg"] + r["ag"])
        # gol di scarto attesi per punto Elo di differenza, stimati dagli stessi risultati
        den = sum(d * d for d, _ in samples)
        self.elo_slope = (sum(d * g for d, g in samples) / den) if den > 0 and len(samples) > 300 else 0.0045
        self.elo_slope = max(0.002, min(0.008, self.elo_slope))
        for t, tots in tot_by_team.items():
            recent = tots[-12:]
            self.team_total[t] = sum(recent) / len(recent)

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
        self.last_src = "campionato" if lam else None
        if not fallback:
            return lam
        # Per stimare le quote che mancano: l'Elo mondiale e' il piu' vicino ai bookmaker (confronto sulle partite
        # con quote vere: scarto medio ~5 punti % sull'1X2 e ~4 sull'Over 2.5), con un 20% del modello per campionato.
        other, other_src = (lam, "campionato") if lam else (self._predict_cross(event), "coppa")
        elo = self._predict_elo(event)
        if elo and other:
            self.last_src = "elo+" + other_src
            return self._split(elo[0] + elo[1], 0.8 * (elo[0] - elo[1]) + 0.2 * (other[0] - other[1]))
        if elo or other:
            self.last_src = "elo" if elo else other_src
            return elo or other
        lam = self._predict_base(event)
        self.last_src = "base" if lam else None
        return lam

    def _total(self, event, *tids):
        """Gol totali attesi: media del campionato della partita e di quelle recenti delle due squadre."""
        vals = [self.league_total.get(event.get("league_key"))]
        vals += [self.team_total.get(t) for t in tids if self.elo_games.get(t, 0) >= ELO_MIN_GAMES]
        vals = [v for v in vals if v]
        t = sum(vals) / len(vals) if vals else self.global_total
        return max(1.6, min(4.2, 0.8 * t + 0.2 * self.global_total))

    @staticmethod
    def _split(total, sup):
        sup = max(-2.6, min(2.6, sup))
        lh, la = (total + sup) / 2.0, (total - sup) / 2.0
        if la < 0.18:
            lh, la = lh + (0.18 - la) * 0.5, 0.18
        if lh < 0.18:
            la, lh = la + (0.18 - lh) * 0.5, 0.18
        return round(lh, 3), round(la, 3)

    def _predict_elo(self, event):
        ex = event.get("extra") or {}
        hid, aid = ex.get("home_id"), ex.get("away_id")
        gh, ga = self.elo_games.get(hid, 0), self.elo_games.get(aid, 0)
        if gh < ELO_MIN_GAMES and ga < ELO_MIN_GAMES:
            return None
        rh = self.elo.get(hid) if gh >= ELO_MIN_GAMES else None
        ra = self.elo.get(aid) if ga >= ELO_MIN_GAMES else None
        if rh is None or ra is None:
            slug = ex.get("league_slug") or self.slugs.get(str(event.get("league_key")), "") or ""
            if _tier(slug)[1] is not None:
                return None  # in campionato una squadra senza storia: meglio la stima di base
            # in coppa chi non ha storia e' quasi sempre di una serie minore
            known = rh if rh is not None else ra
            rh = rh if rh is not None else known - 220
            ra = ra if ra is not None else known - 220
        sup = self.elo_slope * (rh + ELO_HOME - ra)
        return self._split(self._total(event, hid, aid), sup)

    def _predict_base(self, event):
        """Ultima risorsa: media gol della competizione, vantaggio campo e punti a partita dal record ESPN."""
        ex = event.get("extra") or {}

        def ppg(rec, form):
            m = re.match(r"^(\d+)-(\d+)-(\d+)$", str(rec or "").strip())
            if m:
                w, d, l = (int(x) for x in m.groups())
                if w + d + l >= 3:
                    return (3 * w + d) / (w + d + l), w + d + l
            f = [c for c in str(form or "").upper() if c in "WDL"]
            if len(f) >= 3:
                return sum(3 if c == "W" else (1 if c == "D" else 0) for c in f) / len(f), len(f)
            return None, 0

        ph, nh = ppg(ex.get("home_rec"), ex.get("home_form"))
        pa, na = ppg(ex.get("away_rec"), ex.get("away_form"))
        sup = 0.28  # vantaggio campo medio
        if ph is not None and pa is not None:
            w = min(1.0, min(nh, na) / 10.0)  # pochi risultati = differenza attenuata
            sup += 0.55 * w * (ph - pa)
        return self._split(self._total(event), sup)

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
            # 45% split casa/trasferta + 55% forza globale: riduce gli eccessi sui piccoli campioni
            att_h = 0.45 * sh[0] + 0.55 * h[0]
            dfn_h = 0.45 * sh[1] + 0.55 * h[1]
            att_a = 0.45 * sa[2] + 0.55 * a[0]
            dfn_a = 0.45 * sa[3] + 0.55 * a[1]
        else:
            att_h, dfn_h = h
            att_a, dfn_a = a
        lh = max(0.30, min(3.20, fit["mu_h"] * att_h * dfn_a))
        la = max(0.30, min(3.20, fit["mu_a"] * att_a * dfn_h))
        elo = self._predict_elo(event)
        if elo:
            # Ancora leggermente al rating Elo globale per contenere stime estreme (es. 3.0 vs 0.8)
            lh = max(0.30, min(3.20, 0.68 * lh + 0.32 * elo[0]))
            la = max(0.30, min(3.20, 0.68 * la + 0.32 * elo[1]))
        return round(lh, 3), round(la, 3)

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
