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


def _quick_probs(lh, la, ou_line, rho=-0.08):
    mat = _matrix(lh, la, rho=rho)
    p1 = px = pov = 0.0
    tot = sum(mat) or 1.0
    for i in range(_N):
        row = i * _N
        for j in range(_N):
            p = mat[row + j]
            if i > j:
                p1 += p
            elif i == j:
                px += p
            if ou_line is not None and i + j > ou_line:
                pov += p
    return p1 / tot, px / tot, 1 - (p1 + px) / tot, (pov / tot if ou_line is not None else None)


def fit_lambdas(p1, px, p2, ou_line=None, p_over=None):
    """Trova i gol attesi (casa, ospite) che riproducono le probabilita' delle quote reali."""
    def err(lh, la):
        a, b, c, o = _quick_probs(lh, la, ou_line if p_over is not None else None)
        e = (a - p1) ** 2 + (b - px) ** 2 + (c - p2) ** 2
        if p_over is not None:
            e += (o - p_over) ** 2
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


def add_estimated_markets(odds, lh, la):
    """Aggiunge le quote stimate per tutti i mercati che i bookmaker reali non quotano."""
    probs = market_probabilities(lh, la)
    for mkt, sels in probs.items():
        if mkt in odds or mkt == "ML":
            continue
        for sel, p in sels.items():
            if p < 0.01:
                continue
            price = round(max(1.01, min(150.0, 1 / (p * (1 + EST_MARGIN)))), 2)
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
        for b, d in per_book.items():
            if is_exclusive(mkt):
                if len(d) != len(sels):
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
                o = 1 + EST_MARGIN if b == EST_BOOK else overround.get(b, 1.06)
                for sel, x in d.items():
                    acc[sel].append(min(0.99, (1 / x) / o))
        fair[mkt] = {sel: sum(v) / len(v) for sel, v in acc.items() if v}
    return fair


def _norm_player(name):
    s = unicodedata.normalize("NFD", str(name or ""))
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def add_scorer_markets(odds, lh, la, home_scorers=None, away_scorers=None, margin=0.10):
    """Aggiunge il mercato SCORER (Marcatore nei 90') con quote stimate dal modello di Poisson.

    home_scorers / away_scorers: liste di dict {'name': str, 'share': float, 'goals': int, 'pos': str}
    Restituisce una mappa {nome_giocatore: {'side': 'home'|'away', 'share': float}} da salvare in extra.
    """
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
            price = round(max(1.30, min(15.0, 1.0 / (p * (1.0 + margin)))), 2)
            odds.setdefault("SCORER", {}).setdefault(name, {})[EST_BOOK] = price
            meta[name] = {"side": side, "share": round(share, 4)}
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


def refresh_scorers_with_lineups(odds, extra, lineups, margin=0.10):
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
            old_sum = sum(float(i.get("share") or 0) for _, i in side_items)
            new_sum = sum(float(i.get("share") or 0) for _, i in kept)
            boost = min(1.22, old_sum / new_sum) if (new_sum > 0.05 and old_sum > new_sum) else 1.0
        else:
            kept = side_items
            boost = 1.0
        for name, info in kept:
            share = min(0.42, float(info.get("share") or 0.0) * boost)
            p = 1.0 - math.exp(-lam * share)
            if not 0.08 <= p <= 0.74:
                continue
            price = round(max(1.30, min(15.0, 1.0 / (p * (1.0 + margin)))), 2)
            # Preserva eventuali bookmaker reali se presenti, aggiorna EST_BOOK
            prev_books = dict((odds.get("SCORER") or {}).get(name) or {})
            prev_books[EST_BOOK] = price
            new_sc_odds[name] = prev_books
            new_meta[name] = {"side": side, "share": round(share, 4), "xi": bool(xi)}
    if new_sc_odds:
        odds["SCORER"] = new_sc_odds
        return new_meta
    return None


def settle_leg(mkt, sel, score):
    """Esito di una selezione dato il punteggio: 'won', 'lost' o 'void'."""
    if not score:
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
    """Direzione semantica di una giocata ('1', '2', 'over', 'under' o None), condivisa da social e podcast."""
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
