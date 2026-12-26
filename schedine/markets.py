"""Mercati di scommessa: definizioni, probabilita' (modello di Poisson) e refertazione.

Ogni mercato ha un insieme di esiti; ogni esito e' un predicato sul punteggio
(gol casa, gol trasferta) che restituisce True (vinto), False (perso) o None (rimborso).
Lo stesso predicato serve sia a calcolare le probabilita' sia a refertare le giocate.
"""
import math
import re
import unicodedata
from collections import defaultdict

MAX_G = 8  # gol massimi per squadra considerati nella matrice dei punteggi


class Market:
    def __init__(self, key, label, scope, sels, exclusive=True):
        self.key = key
        self.label = label
        self.scope = scope          # "ft" = finale, "ht" = primo tempo
        self.sels = sels            # {esito: predicato(h, a) -> True/False/None}
        self.exclusive = exclusive  # esiti mutuamente esclusivi (somma prob = 1)


def _ou(line):
    return {"Over": lambda h, a, l=line: h + a > l, "Under": lambda h, a, l=line: h + a < l}


def _build():
    m = {}

    def add(key, label, scope, sels, exclusive=True):
        m[key] = Market(key, label, scope, sels, exclusive)

    add("1X2", "Esito finale 1X2", "ft",
        {"1": lambda h, a: h > a, "X": lambda h, a: h == a, "2": lambda h, a: h < a})
    add("ML", "Testa a testa (1/2)", "ft",
        {"1": lambda h, a: None if h == a else h > a, "2": lambda h, a: None if h == a else a > h})
    add("DC", "Doppia chance", "ft",
        {"1X": lambda h, a: h >= a, "12": lambda h, a: h != a, "X2": lambda h, a: h <= a},
        exclusive=False)
    add("DNB", "Draw No Bet", "ft",
        {"1": lambda h, a: None if h == a else h > a, "2": lambda h, a: None if h == a else a > h})
    for line in (0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5):
        add(f"OU{line:g}", f"Under/Over {line:g}", "ft", _ou(line))
    add("GGNG", "Goal / No Goal", "ft",
        {"GG": lambda h, a: h > 0 and a > 0, "NG": lambda h, a: not (h > 0 and a > 0)})
    add("PD", "Pari / Dispari", "ft",
        {"Pari": lambda h, a: (h + a) % 2 == 0, "Dispari": lambda h, a: (h + a) % 2 == 1})
    for line in (0.5, 1.5, 2.5):
        add(f"HOU{line:g}", f"Gol squadra casa U/O {line:g}", "ft",
            {"Over": lambda h, a, l=line: h > l, "Under": lambda h, a, l=line: h < l})
        add(f"AOU{line:g}", f"Gol squadra ospite U/O {line:g}", "ft",
            {"Over": lambda h, a, l=line: a > l, "Under": lambda h, a, l=line: a < l})
    mg = {}
    for lo, hi in ((1, 2), (1, 3), (2, 3), (2, 4), (3, 5), (4, 6)):
        mg[f"{lo}-{hi}"] = lambda h, a, lo=lo, hi=hi: lo <= h + a <= hi
    add("MG", "Multigol", "ft", mg, exclusive=False)
    cs = {}
    for i in range(4):
        for j in range(4):
            cs[f"{i}-{j}"] = lambda h, a, i=i, j=j: h == i and a == j
    cs["Altro"] = lambda h, a: h > 3 or a > 3
    add("CS", "Risultato esatto", "ft", cs)
    combo = {}
    for s, f in (("1", lambda h, a: h > a), ("X", lambda h, a: h == a), ("2", lambda h, a: h < a)):
        combo[f"{s}+Over"] = lambda h, a, f=f: f(h, a) and h + a > 2.5
        combo[f"{s}+Under"] = lambda h, a, f=f: f(h, a) and h + a < 2.5
    add("COMBO", "Combo 1X2 + U/O 2.5", "ft", combo)
    for line in (-3.5, -2.5, -1.5, -0.5, 0.5, 1.5, 2.5, 3.5):
        add(f"AH{line:+g}", f"Handicap casa {line:+g}", "ft",
            {"1": lambda h, a, l=line: h + l > a, "2": lambda h, a, l=line: h + l < a})
    add("HT1X2", "1X2 primo tempo", "ht",
        {"1": lambda h, a: h > a, "X": lambda h, a: h == a, "2": lambda h, a: h < a})
    for line in (0.5, 1.5):
        add(f"HTOU{line:g}", f"U/O {line:g} primo tempo", "ht", _ou(line))
    add("SCORER", "Marcatore (Segna sì)", "ft", {}, exclusive=False)
    return m


MARKETS = _build()

# Precalcolo: per ogni (mercato, esito) gli indici delle celle della matrice dei punteggi.
# Si somma la lista piu' corta (vinte o perse) e si ricava l'altra per differenza.
_N = MAX_G + 1
_CELLS = {}
for _k, _m in MARKETS.items():
    for _s, _pred in _m.sels.items():
        win, lose, void = [], [], []
        for _i in range(_N):
            for _j in range(_N):
                r = _pred(_i, _j)
                (void if r is None else win if r else lose).append(_i * _N + _j)
        if len(win) <= len(lose):
            _CELLS[(_k, _s)] = (True, win, void)
        else:
            _CELLS[(_k, _s)] = (False, lose, void)


def market_label(key):
    m = MARKETS.get(key)
    if m:
        return m.label
    k = str(key or "")
    m_ah = re.fullmatch(r"AH([+-]?\d+(?:\.\d+)?)", k)
    if m_ah:
        return f"Handicap casa {m_ah.group(1)}"
    m_ou = re.fullmatch(r"OU(\d+(?:\.\d+)?)", k)
    if m_ou:
        return f"Under/Over {m_ou.group(1)}"
    return key


def is_exclusive(key):
    m = MARKETS.get(key)
    return True if m is None else m.exclusive


def _pmf(lam):
    p = [math.exp(-lam)]
    for k in range(1, _N):
        p.append(p[-1] * lam / k)
    return p


def _matrix(lh, la, rho=-0.08):
    ph, pa = _pmf(lh), _pmf(la)
    mat = [ph[i] * pa[j] for i in range(_N) for j in range(_N)]
    if rho:
        mat[0 * _N + 0] *= max(0.01, 1.0 - lh * la * rho)
        mat[1 * _N + 0] *= max(0.01, 1.0 + la * rho)
        mat[0 * _N + 1] *= max(0.01, 1.0 + lh * rho)
        mat[1 * _N + 1] *= max(0.01, 1.0 - rho)
    return mat


def market_probabilities(lh, la, ht_share=0.45, rho=-0.08):
    """Probabilita' di ogni esito dati i gol attesi casa/ospite (lambda) con correzione Dixon-Coles."""
    ft = _matrix(lh, la, rho=rho)
    ht = _matrix(lh * ht_share, la * ht_share, rho=rho * 0.5)
    tot = {"ft": sum(ft), "ht": sum(ht)}
    out = {}
    for key, m in MARKETS.items():
        mat = ft if m.scope == "ft" else ht
        get = mat.__getitem__
        sels = {}
        for sel in m.sels:
            is_win, cells, void = _CELLS[(key, sel)]
            live = tot[m.scope] - (sum(map(get, void)) if void else 0.0)
            part = sum(map(get, cells))
            pw = part if is_win else live - part
            sels[sel] = pw / live if live > 0 else 0.0
        out[key] = sels
    return out


def power_novig(prices):
    """Rimuove il margine di un mercato esclusivo con il power method (riduce il favorite-longshot bias)."""
    is_dict = isinstance(prices, dict)
    items = list(prices.items()) if is_dict else list(enumerate(prices))
    vals = [float(v) for _, v in items]
    if not vals or any(v <= 1.0 for v in vals):
        return None
    inv = [1.0 / v for v in vals]
    if sum(inv) <= 1.0001:
        tot = sum(inv) or 1.0
        probs = [x / tot for x in inv]
    else:
        lo, hi = 0.5, 2.5
        for _ in range(30):
            mid = 0.5 * (lo + hi)
            if sum(x ** mid for x in inv) > 1.0:
                lo = mid
            else:
                hi = mid
        k = 0.5 * (lo + hi)
        raw = [x ** k for x in inv]
        tot = sum(raw) or 1.0
        probs = [x / tot for x in raw]
    return {k: p for (k, _), p in zip(items, probs)} if is_dict else probs


EST_BOOK = "Stima (modello)"   # quote calcolate da noi, non offerte da un bookmaker
EST_MARGIN = 0.07

# Curva d'aggio realistica stile bookmaker ADM: (margine_base, tilt_favorite_longshot)
# I mercati principali hanno ~6% di margine; Combo, Risultato Esatto e Marcatori hanno margini piu' alti
# e una leggera compressione sulle quote alte (favorite-longshot bias, p^(1-alpha)).
_MARKET_PRICING = {
    "1X2": (0.06, 0.0),
    "ML": (0.06, 0.0),
    "DC": (0.06, 0.0),
    "DNB": (0.06, 0.0),
    "GGNG": (0.06, 0.0),
    "OU1.5": (0.06, 0.0),
    "OU2.5": (0.06, 0.0),
    "OU3.5": (0.06, 0.0),
    "OU0.5": (0.085, 0.02),
    "OU4.5": (0.085, 0.02),
    "OU5.5": (0.085, 0.02),
    "OU6.5": (0.085, 0.02),
    "PD": (0.085, 0.015),
    "HT1X2": (0.10, 0.025),
    "HTOU0.5": (0.10, 0.02),
    "HTOU1.5": (0.10, 0.02),
    "MG": (0.10, 0.025),
    "COMBO": (0.14, 0.03),
    "CS": (0.18, 0.04),
    "SCORER": (0.19, 0.03),
}


def market_pricing(mkt):
    """Restituisce (margine, fl_alpha) realistici stile ADM per il mercato richiesto."""
    k = str(mkt or "")
    if k in _MARKET_PRICING:
        return _MARKET_PRICING[k]
    if k.startswith("AH"):
        return (0.06, 0.0)
    if k.startswith(("HOU", "AOU")):
        return (0.085, 0.02)
    if k.startswith("HTOU"):
        return (0.10, 0.02)
    if k.startswith("OU"):
        return (0.07, 0.01)
    return (EST_MARGIN, 0.0)


def est_price(p, mkt, *, margin=None, fl_alpha=None, lo=1.01, hi=150.0):
    """Converte una probabilita' equa in quota stimata stile ADM con curva di aggio per mercato."""
    p_c = max(1e-6, min(0.9999, float(p)))
    def_m, def_a = market_pricing(mkt)
    m = def_m if margin is None else float(margin)
    alpha = def_a if fl_alpha is None else float(fl_alpha)
    denom = (1.0 + max(0.0, m)) * (p_c ** (1.0 - max(0.0, min(0.15, alpha))))
    fair = 1.0 / p_c
    raw = min(fair, 1.0 / denom) if denom > 0 else fair
    return round(max(lo, min(hi, raw)), 2)


def is_ai_estimated(ev):
    """True se le quote 1X2/U-O stimate dell'evento includono il blend del Decision Model (blocco anti-circolarita')."""
    ex = (ev or {}).get("extra") or {}
    return bool(ex.get("ai_estimated")) or ex.get("est_src") == "ai_blend"


def has_real_1x2(odds):
    """True se il mercato 1X2 ha almeno un bookmaker reale (diverso da EST_BOOK)."""
    m1 = (odds or {}).get("1X2") or {}
    return any(
        b != EST_BOOK
        for bp in m1.values()
        for b in (bp or ())
    )


def blend_estimated_odds_with_decision(ev, dec, *, decision_cal=None, ratings=None):
    """Affina le quote stimate di una partita calcio SENZA quote reali mescolando Elo/Dixon-Coles
    con le probabilita' calibrate del Decision Model.

    - Non sovrascrive mai bookmaker reali.
    - Idempotente: conserva `base_lh`/`base_la` in `ev['extra']` cosi' i tick ripetuti non accumulano blend.
    - Marca `ev['extra']['ai_estimated'] = True` e `est_src = 'ai_blend'` per il blocco anti-circolarita'.
    """
    if not isinstance(ev, dict) or not isinstance(dec, dict):
        return False
    sp = ev.get("sport") or (ev.get("extra") or {}).get("sport") or "soccer"
    if sp != "soccer":
        return False
    odds = ev.get("odds")
    if not isinstance(odds, dict) or has_real_1x2(odds):
        return False
    ex = ev.setdefault("extra", {})
    probs_dec = dec.get("probs") or {}
    d1 = probs_dec.get("1X2") or {}
    if not all(d1.get(k) for k in ("1", "X", "2")):
        return False
    base_lh = ex.get("base_lh") if ex.get("base_lh") is not None else ex.get("lh")
    base_la = ex.get("base_la") if ex.get("base_la") is not None else ex.get("la")
    if not base_lh or not base_la:
        return False
    base_lh, base_la = float(base_lh), float(base_la)
    if ratings is not None and hasattr(ratings, "league_params"):
        rho, ht_share = ratings.league_params(ev.get("league_key"))
    else:
        rho = float(ex.get("rho", -0.08))
        ht_share = float(ex.get("ht_share", 0.45))

    base_mp = market_probabilities(base_lh, base_la, ht_share=ht_share, rho=rho)
    b1 = base_mp["1X2"]

    dcal = decision_cal if isinstance(decision_cal, dict) else {}
    w_base = float(dcal["blend_weight"]) if dcal.get("blend_weight") is not None else 0.38
    # Contro il solo Elo (non un bookmaker sharp) il Decision Model calibrato merita peso leggermente piu' alto
    w_ai = min(0.50, max(0.28, w_base + 0.08))
    clarity = float((dec.get("checks") or {}).get("data_clarity") or 1.2)
    if clarity >= 2.0:
        w_ai = min(0.55, w_ai + 0.08)
    elif clarity < 1.0:
        w_ai = max(0.22, w_ai - 0.12)

    p1 = (1.0 - w_ai) * b1["1"] + w_ai * float(d1["1"])
    px = (1.0 - w_ai) * b1["X"] + w_ai * float(d1["X"])
    p2 = (1.0 - w_ai) * b1["2"] + w_ai * float(d1["2"])
    tot1 = p1 + px + p2
    if tot1 <= 0:
        return False
    p1, px, p2 = p1 / tot1, px / tot1, p2 / tot1

    ou_pairs = []
    ov25 = None
    for mkt, ln in (("OU1.5", 1.5), ("OU2.5", 2.5), ("OU3.5", 3.5)):
        dov = (probs_dec.get(mkt) or {}).get("Over")
        bov = (base_mp.get(mkt) or {}).get("Over")
        if dov is not None and bov is not None:
            pv = (1.0 - w_ai) * float(bov) + w_ai * float(dov)
            pv = max(0.03, min(0.97, pv))
            ou_pairs.append((ln, pv))
            if ln == 2.5:
                ov25 = pv

    lh, la = fit_lambdas(
        p1, px, p2,
        2.5 if ov25 is not None else None, ov25,
        extra_ou=ou_pairs, rho=rho,
    )
    new_lh, new_la = round(lh, 3), round(la, 3)
    if (
        ex.get("ai_estimated")
        and ex.get("est_src") == "ai_blend"
        and abs(float(ex.get("lh") or 0) - new_lh) < 0.005
        and abs(float(ex.get("la") or 0) - new_la) < 0.005
    ):
        return False

    ex["base_lh"] = round(base_lh, 3)
    ex["base_la"] = round(base_la, 3)
    ex["lh"] = new_lh
    ex["la"] = new_la
    ex["rho"] = rho
    ex["ht_share"] = ht_share
    ex["est_src"] = "ai_blend"
    ex["ai_estimated"] = True
    ex["ai_blend_w"] = round(w_ai, 2)
    add_estimated_markets(odds, lh, la, ht_share=ht_share, rho=rho, overwrite_est=True)
    return True


def _quick_probs_multi(lh, la, ou_lines=(), rho=-0.08):
    mat = _matrix(lh, la, rho=rho)
    p1 = px = 0.0
    povs = [0.0] * len(ou_lines)
    tot = sum(mat) or 1.0
    for i in range(_N):
        row = i * _N
        for j in range(_N):
            p = mat[row + j]
            if i > j:
                p1 += p
            elif i == j:
                px += p
            if ou_lines:
                s_ij = i + j
                for idx, ln in enumerate(ou_lines):
                    if s_ij > ln:
                        povs[idx] += p
    return p1 / tot, px / tot, 1.0 - (p1 + px) / tot, [v / tot for v in povs]


def _quick_probs(lh, la, ou_line, rho=-0.08):
    lines = (ou_line,) if ou_line is not None else ()
    p1, px, p2, povs = _quick_probs_multi(lh, la, lines, rho=rho)
    return p1, px, p2, (povs[0] if povs else None)


def fit_lambdas(p1, px, p2, ou_line=None, p_over=None, *, extra_ou=None, rho=-0.08):
    """Trova i gol attesi (casa, ospite) che riproducono le probabilita' delle quote reali (1X2 + tutte le linee OU)."""
    ou_pairs = {}
    if ou_line is not None and p_over is not None:
        ou_pairs[float(ou_line)] = float(p_over)
    for ln, pv in (extra_ou or ()):
        if ln is not None and pv is not None:
            ou_pairs.setdefault(float(ln), float(pv))
    ou_lines = tuple(sorted(ou_pairs))
    ou_targets = tuple(ou_pairs[ln] for ln in ou_lines)
    ou_weight = 1.0 / max(1, len(ou_lines))

    def err(lh, la):
        a, b, c, ovs = _quick_probs_multi(lh, la, ou_lines, rho=rho)
        e = (a - p1) ** 2 + (b - px) ** 2 + (c - p2) ** 2
        for o, t in zip(ovs, ou_targets):
            e += ou_weight * (o - t) ** 2
        return e

    lh, la, step = 1.4, 1.1, 0.4
    best = err(lh, la)
    while step > 0.004:
        moved = False
        for dh, da in ((step, 0), (-step, 0), (0, step), (0, -step), (step, step), (-step, -step)):
            nh, na = lh + dh, la + da
            if 0.05 < nh < 6 and 0.05 < na < 6:
                e = err(nh, na)
                if e < best:
                    lh, la, best, moved = nh, na, e, True
        if not moved:
            step /= 2
    return lh, la


def add_estimated_markets(odds, lh, la, *, ht_share=0.45, rho=-0.08, overwrite_est=False):
    """Aggiunge le quote stimate per i mercati che i bookmaker reali non quotano,
    con curva d'aggio realistica per mercato e parametri (ht_share, rho) calibrati per campionato."""
    probs = market_probabilities(lh, la, ht_share=ht_share, rho=rho)
    for mkt, sels in probs.items():
        if mkt == "ML":
            continue
        if mkt in odds:
            if not overwrite_est:
                continue
            # Con overwrite_est=True non sovrascrive mai mercati che hanno almeno un bookmaker reale
            has_real = any(
                b != EST_BOOK
                for bp in (odds.get(mkt) or {}).values()
                for b in (bp or ())
            )
            if has_real:
                continue
            odds[mkt] = {}
        for sel, p in sels.items():
            if p < 0.01:
                continue
            price = est_price(p, mkt)
            odds.setdefault(mkt, {}).setdefault(sel, {})[EST_BOOK] = price
    return odds


def consensus_probabilities(odds):
    """Probabilita' 'eque' stimate dalla media dei bookmaker, togliendo il margine.

    odds: {mercato: {esito: {bookmaker: quota}}}
    """
    overround = {}
    if "1X2" in odds:
        books = set()
        for bp in odds["1X2"].values():
            books.update(bp)
        for b in books:
            vals = [odds["1X2"].get(s, {}).get(b) for s in ("1", "X", "2")]
            if all(vals):
                overround[b] = sum(1 / v for v in vals)
    fair = {}
    for mkt, sels in odds.items():
        per_book = defaultdict(dict)
        for sel, bp in sels.items():
            for b, price in bp.items():
                if price and price > 1:
                    per_book[b][sel] = price
        acc = defaultdict(list)
        est_m, est_a = market_pricing(mkt)
        for b, d in per_book.items():
            if is_exclusive(mkt):
                expected_n = len(MARKETS[mkt].sels) if mkt in MARKETS else (3 if mkt in ("1X2", "DC", "HT1X2") else 2)
                if b == EST_BOOK and len(d) < expected_n:
                    for sel, x in d.items():
                        raw_p = (1.0 / x) / (1.0 + est_m)
                        if est_a > 0 and raw_p > 0:
                            raw_p = raw_p ** (1.0 / (1.0 - est_a))
                        acc[sel].append(min(0.99, raw_p))
                    continue
                if len(d) != expected_n:
                    continue
                pn = power_novig(d)
                if pn:
                    for sel, p in pn.items():
                        acc[sel].append(p)
                else:
                    s = sum(1 / x for x in d.values())
                    for sel, x in d.items():
                        acc[sel].append((1 / x) / s)
            else:
                if b == EST_BOOK:
                    for sel, x in d.items():
                        raw_p = (1.0 / x) / (1.0 + est_m)
                        if est_a > 0 and raw_p > 0:
                            raw_p = raw_p ** (1.0 / (1.0 - est_a))
                        acc[sel].append(min(0.99, raw_p))
                else:
                    o = overround.get(b, 1.06)
                    for sel, x in d.items():
                        acc[sel].append(min(0.99, (1 / x) / o))
        fair[mkt] = {sel: sum(v) / len(v) for sel, v in acc.items() if v}
    return fair


def _norm_player(name):
    s = unicodedata.normalize("NFD", str(name or ""))
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def _scorer_price(p, margin=None):
    return est_price(p, "SCORER", margin=margin, lo=1.35, hi=18.0)


def add_scorer_markets(odds, lh, la, home_scorers=None, away_scorers=None, margin=None):
    """Aggiunge il mercato SCORER (Marcatore nei 90') con quote stimate dal modello di Poisson
    e curva d'aggio realistica stile ADM (~19% + compressione quote alte).

    home_scorers / away_scorers: liste di dict {'name': str, 'share': float, 'goals': int, 'pos': str}
    Restituisce una mappa {nome_giocatore: {'side': 'home'|'away', 'share': float, 'base_share': float}}."""
    meta = {}
    if not home_scorers and not away_scorers:
        return meta
    for side, lam, plist in (("home", lh, home_scorers or ()), ("away", la, away_scorers or ())):
        if not lam or lam <= 0.05:
            continue
        for pl in plist:
            name = str(pl.get("name") or "").strip()
            share = float(pl.get("share") or 0.0)
            if not name or share <= 0.02:
                continue
            p = 1.0 - math.exp(-lam * share)
            if not 0.08 <= p <= 0.72:
                continue
            price = _scorer_price(p, margin=margin)
            odds.setdefault("SCORER", {}).setdefault(name, {})[EST_BOOK] = price
            meta[name] = {
                "side": side,
                "share": round(share, 4),
                "base_share": round(share, 4),
            }
    return meta


def _player_in_xi(name, xi_list):
    """True se il giocatore compare negli 11 titolari ufficiali (match esatto o cognome + iniziale)."""
    target = _norm_player(name)
    if not target or not xi_list:
        return False
    t_parts = target.split()
    t_last = t_parts[-1] if t_parts else ""
    for raw in xi_list:
        nx = _norm_player(raw)
        if not nx:
            continue
        if nx == target:
            return True
        x_parts = nx.split()
        if t_last and len(t_last) >= 4 and x_parts and x_parts[-1] == t_last:
            if len(t_parts) == 1 or len(x_parts) == 1 or t_parts[0][0] == x_parts[0][0]:
                return True
    return False


_DOUBTFUL_RE = re.compile(r"\b(doubt|doubtful|questionable|day-to-day|50/50|in dubbio|valutare|forse|incerto)\b", re.I)


def _injury_status(name, inj_list):
    """Restituisce 'out', 'doubtful' o None confrontando il giocatore con la lista infortunati/squalificati."""
    target = _norm_player(name)
    if not target or not inj_list:
        return None
    parts = target.split()
    last = parts[-1] if parts else ""
    for raw in inj_list:
        raw_s = str(raw or "")
        ni = _norm_player(raw_s)
        if not ni:
            continue
        hit = (target in ni) or (len(last) >= 4 and re.search(rf"\b{re.escape(last)}\b", ni))
        if hit:
            return "doubtful" if _DOUBTFUL_RE.search(raw_s) else "out"
    return None


def refresh_scorers_with_lineups(odds, extra, lineups, margin=None):
    """Aggiorna il mercato SCORER appena escono le formazioni ufficiali: rimuove chi parte in panchina/tribuna
    e ricalcola leggermente le quote dei titolari confermati. Restituisce la nuova mappa scorers o None."""
    if not isinstance(lineups, dict) or not isinstance(odds, dict):
        return None
    lh = (extra or {}).get("lh")
    la = (extra or {}).get("la")
    sc_meta = (extra or {}).get("scorers") or {}
    if not sc_meta or not lh or not la:
        return None
    xi_by_side = {
        "home": (lineups.get("home") or {}).get("xi") or [],
        "away": (lineups.get("away") or {}).get("xi") or [],
    }
    if not xi_by_side["home"] and not xi_by_side["away"]:
        return None
    new_sc_odds = {}
    new_meta = {}
    for side, lam in (("home", float(lh)), ("away", float(la))):
        xi = xi_by_side[side]
        side_items = [(n, info) for n, info in sc_meta.items() if (info or {}).get("side") == side]
        if not side_items:
            continue
        if xi:
            kept = [(n, info) for n, info in side_items if _player_in_xi(n, xi)]
            # Leggera redistribuzione dello share ai titolari effettivi se manca qualche bomber
            old_sum = sum(float(i.get("base_share") or i.get("share") or 0) for _, i in side_items)
            new_sum = sum(float(i.get("base_share") or i.get("share") or 0) for _, i in kept)
            boost = min(1.22, old_sum / new_sum) if (new_sum > 0.05 and old_sum > new_sum) else 1.0
        else:
            kept = side_items
            boost = 1.0
        for name, info in kept:
            base_sh = float(info.get("base_share") or info.get("share") or 0.0)
            pen_add = 0.05 if info.get("pen") else 0.0
            share = min(0.46, base_sh * boost + pen_add)
            p = 1.0 - math.exp(-lam * share)
            if not 0.08 <= p <= 0.74:
                continue
            price = _scorer_price(p, margin=margin)
            # Preserva eventuali bookmaker reali se presenti, aggiorna EST_BOOK
            prev_books = dict((odds.get("SCORER") or {}).get(name) or {})
            prev_books[EST_BOOK] = price
            new_sc_odds[name] = prev_books
            new_meta[name] = {
                "side": side,
                "share": round(share, 4),
                "base_share": round(base_sh, 4),
                "xi": bool(xi),
                "pen": bool(info.get("pen")),
            }
    if new_sc_odds:
        odds["SCORER"] = new_sc_odds
        return new_meta
    return None


def refine_scorers_with_dossier(odds, extra, dossier=None, ai_roles=None, margin=None, force_reprice=False):
    """Affina il mercato SCORER usando infortuni/squalifiche e formazioni del Dossier + ruoli AI (rigoristi/turnover).

    Idempotente: conserva lo snapshot originale in `extra['scorers_base']` e parte sempre da `base_share`,
    cosi' i tick ripetuti non accumulano sconti/boost e un giocatore recuperato prima del match puo' rientrare.
    Restituisce la nuova mappa scorers se qualcosa e' cambiato, altrimenti None."""
    if not isinstance(odds, dict) or not isinstance(extra, dict):
        return None
    lh = extra.get("lh")
    la = extra.get("la")
    sc_cur = extra.get("scorers") or {}
    sc_base = extra.get("scorers_base") or sc_cur
    if not sc_base or not lh or not la:
        return None
    dos = dossier if isinstance(dossier, dict) else {}
    roles = ai_roles if isinstance(ai_roles, dict) else {}
    lineups = dos.get("lineups") if isinstance(dos.get("lineups"), dict) else {}
    inj_by_side = {
        "home": list(dos.get("injuries_home") or []),
        "away": list(dos.get("injuries_away") or []),
    }
    xi_by_side = {
        "home": (lineups.get("home") or {}).get("xi") or [],
        "away": (lineups.get("away") or {}).get("xi") or [],
    }
    if not force_reprice and not any(inj_by_side.values()) and not any(xi_by_side.values()) and not roles:
        return None

    if "scorers_base" not in extra:
        extra["scorers_base"] = {
            n: {
                "side": info.get("side"),
                "share": round(float(info.get("base_share") or info.get("share") or 0.0), 4),
                "base_share": round(float(info.get("base_share") or info.get("share") or 0.0), 4),
            }
            for n, info in sc_base.items()
            if isinstance(info, dict)
        }
        sc_base = extra["scorers_base"]

    new_sc_odds = {}
    new_meta = {}
    for side, lam in (("home", float(lh)), ("away", float(la))):
        side_items = [(n, info) for n, info in sc_base.items() if (info or {}).get("side") == side]
        if not side_items:
            continue
        xi = xi_by_side[side]
        inj = inj_by_side[side]
        pen_name = _norm_player(roles.get(f"{side}_pen") or "")
        bench_name = _norm_player(roles.get(f"{side}_bench_risk") or "")

        kept = []
        for name, info in side_items:
            base_sh = float(info.get("base_share") or info.get("share") or 0.0)
            if base_sh <= 0.02:
                continue
            # 1. Formazioni ufficiali (massima priorita')
            if len(xi) >= 9 and not _player_in_xi(name, xi):
                continue
            # 2. Infortuni / squalifiche dal Dossier (se non confermato negli 11 ufficiali)
            status = None if (len(xi) >= 9 and _player_in_xi(name, xi)) else _injury_status(name, inj)
            if status == "out":
                continue
            mult = 0.65 if status == "doubtful" else 1.0
            # 3. Rischio turnover / panchina dal Decision Model (solo prima delle formazioni ufficiali)
            n_norm = _norm_player(name)
            is_bench_risk = bool(bench_name and len(xi) < 9 and (n_norm == bench_name or bench_name in n_norm or n_norm in bench_name))
            if is_bench_risk:
                mult *= 0.70
            is_pen = bool(pen_name and (n_norm == pen_name or pen_name in n_norm or n_norm in pen_name))
            kept.append((name, info, base_sh, mult, is_pen, status == "doubtful", is_bench_risk))

        old_sum = sum(float(i.get("base_share") or i.get("share") or 0.0) for _, i in side_items)
        avail_sum = sum(bsh * m for _, _, bsh, m, _, _, _ in kept)
        cap_boost = 1.22 if len(xi) >= 9 else 1.18
        boost = min(cap_boost, old_sum / avail_sum) if (avail_sum > 0.05 and old_sum > avail_sum) else 1.0

        for name, _info, base_sh, mult, is_pen, is_doubt, is_br in kept:
            pen_add = 0.05 if is_pen else 0.0
            share = min(0.46, base_sh * mult * boost + pen_add)
            p = 1.0 - math.exp(-lam * share)
            if not 0.08 <= p <= 0.74:
                continue
            price = _scorer_price(p, margin=margin)
            prev_books = dict((odds.get("SCORER") or {}).get(name) or {})
            prev_books[EST_BOOK] = price
            new_sc_odds[name] = prev_books
            entry = {
                "side": side,
                "share": round(share, 4),
                "base_share": round(base_sh, 4),
            }
            if len(xi) >= 9:
                entry["xi"] = True
            if is_pen:
                entry["pen"] = True
            if is_doubt or is_br:
                entry["doubtful"] = True
            new_meta[name] = entry

    if not new_sc_odds:
        return None
    if new_sc_odds == (odds.get("SCORER") or {}) and new_meta == sc_cur:
        return None
    odds["SCORER"] = new_sc_odds
    return new_meta


def settle_leg(mkt, sel, score):
    """Esito di una selezione dato il punteggio: 'won', 'lost' o 'void'."""
    if not score:
        return "void"
    if score.get("winner_only") and mkt != "ML":
        return "void"
    if mkt == "SCORER":
        scorers = score.get("scorers")
        if scorers is None:
            return "void"
        target = _norm_player(sel)
        if not target:
            return "void"
        t_parts = target.split()
        t_last = t_parts[-1] if t_parts else ""
        for sc in scorers:
            ns = _norm_player(sc)
            if not ns:
                continue
            if ns == target:
                return "won"
            s_parts = ns.split()
            if t_last and len(t_last) >= 4 and s_parts and s_parts[-1] == t_last:
                if len(t_parts) == 1 or len(s_parts) == 1 or t_parts[0][0] == s_parts[0][0]:
                    return "won"
        return "lost"
    m = MARKETS.get(mkt)
    if m is None:
        # Linee intere (o dinamiche) OU/HTOU/HOU/AOU/AH: gestisce il push (==) come rimborso ("void"),
        # in allineamento con supabase/functions/settle-slips/index.ts
        m_ou = re.fullmatch(r"(HT)?OU(\d+(?:\.\d+)?)", str(mkt or ""))
        if m_ou:
            if m_ou.group(1):
                if score.get("hth") is None or score.get("hta") is None:
                    return "void"
                tot = score["hth"] + score["hta"]
            else:
                if score.get("h") is None or score.get("a") is None:
                    return "void"
                tot = score["h"] + score["a"]
            line = float(m_ou.group(2))
            if tot == line:
                return "void"
            if sel == "Over":
                return "won" if tot > line else "lost"
            if sel == "Under":
                return "won" if tot < line else "lost"
            return "void"
        m_side = re.fullmatch(r"([HA])OU(\d+(?:\.\d+)?)", str(mkt or ""))
        if m_side:
            if score.get("h") is None or score.get("a") is None:
                return "void"
            val = score["h"] if m_side.group(1) == "H" else score["a"]
            line = float(m_side.group(2))
            if val == line:
                return "void"
            if sel == "Over":
                return "won" if val > line else "lost"
            if sel == "Under":
                return "won" if val < line else "lost"
            return "void"
        m_ah = re.fullmatch(r"AH([+-]?\d+(?:\.\d+)?)", str(mkt or ""))
        if m_ah:
            if score.get("h") is None or score.get("a") is None:
                return "void"
            line = float(m_ah.group(1))
            adj = score["h"] + line
            if adj == score["a"]:
                return "void"
            if sel == "1":
                return "won" if adj > score["a"] else "lost"
            if sel == "2":
                return "won" if adj < score["a"] else "lost"
            return "void"
        return "void"
    if sel not in m.sels:
        return "void"
    if m.scope == "ht":
        if score.get("hth") is None or score.get("hta") is None:
            return "void"
        h, a = score["hth"], score["hta"]
    else:
        if score.get("h") is None or score.get("a") is None:
            return "void"
        h, a = score["h"], score["a"]
    r = m.sels[sel](h, a)
    if r is None:
        return "void"
    return "won" if r else "lost"


OPPOSITE_SIDE = {"1": "2", "2": "1", "over": "under", "under": "over"}


def pick_side(market, sel):
    """Direzione semantica di una giocata ('1', '2', 'over', 'under' o None), usata dal social."""
    m, s = str(market or ""), str(sel or "")
    if m in ("1X2", "ML", "DNB", "HT1X2") or m.startswith("AH"):
        return s if s in ("1", "2") else None
    if m == "DC":
        return "1" if s == "1X" else ("2" if s == "X2" else None)
    if m == "COMBO" and s[:1] in ("1", "2"):
        return s[:1]
    if m.startswith(("OU", "HTOU")) or m == "GGNG":
        return "over" if s in ("Over", "GG") else ("under" if s in ("Under", "NG") else None)
    return None
