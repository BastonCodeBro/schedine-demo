"""I 25 portafogli: venticinque personaggi, venticinque strategie, ognuna con il suo saldo virtuale
(6 seri, 4 stravaganti, 10 personaggi presi dalla vita vera e 5 che leggono il Decision Model ognuno a modo suo).
Tutti giocano esclusivamente multiple e sistemi (correzione d'errore, fisse, integrali)
su un orizzonte di 72 ore, condividendo il Dossier Partita completo e `dossier_guardrail`.

Per ogni esito il programma conosce:
  odds   = la quota migliore disponibile e chi la offre (book)
  books  = tutte le quote dei bookmaker per quell'esito
  prob   = probabilita' "di mercato": media dei bookmaker senza margine (power method)
  sharp  = probabilita' secondo i bookmaker piu' precisi (Pinnacle, exchange), se disponibili
  real   = True se la quota e' di un bookmaker vero, False se e' una stima del modello
"""
import calendar
import math
import random
import time
import zlib

from . import systems
from .dossier import CORE_LEAGUES, dossier_guardrail
from .markets import EST_BOOK, consensus_probabilities, is_exclusive, market_probabilities, power_novig

SHARP_BOOKS = ("Pinnacle",)
DK = "DraftKings"   # quote ESPN in tempo reale (le altre sono una fotografia giornaliera)


def _sharp_probs(sels):
    """Probabilita' 'giuste' di un mercato dai bookmaker sharp (Pinnacle, poi exchange) con power method."""
    names = list(sels)
    for group in (SHARP_BOOKS, None):
        books = [b for b in set().union(*[set(v) for v in sels.values()])
                 if (b in group if group else "(exchange)" in b)]
        probs = []
        for b in books:
            prices = [sels[s].get(b) for s in names]
            if all(prices):
                pn = power_novig({s: p for s, p in zip(names, prices)})
                if pn:
                    probs.append(pn)
        if probs:
            return {s: sum(p[s] for p in probs) / len(probs) for s in names}, ("Pinnacle" if group else "exchange")
    return None, None


class Candidate:
    __slots__ = ("event", "market", "sel", "odds", "book", "prob", "ev", "real", "books", "sharp", "sharp_src")

    def __init__(self, event, market, sel, books, prob, sharp=None, sharp_src=None):
        self.event, self.market, self.sel, self.books = event, market, sel, books
        self.book, self.odds = max(books.items(), key=lambda kv: kv[1])
        self.prob, self.sharp, self.sharp_src = prob, sharp, sharp_src
        self.ev = prob * self.odds - 1
        self.real = self.book != EST_BOOK

    def priced(self, price, book):
        """Copia della selezione con un'altra quota (le selezioni sono condivise tra i portafogli)."""
        n = Candidate.__new__(Candidate)
        for k in Candidate.__slots__:
            setattr(n, k, getattr(self, k))
        n.odds, n.book, n.ev = price, book, self.prob * price - 1
        return n

    def best(self, exclude=()):
        """Quota migliore escludendo alcuni bookmaker."""
        opts = [(p, b) for b, p in self.books.items() if b not in exclude and b != EST_BOOK]
        return max(opts) if opts else (None, None)


def build_candidates(events):
    out = []
    for ev in events:
        fair = consensus_probabilities(ev["odds"])
        for mkt, sels in ev["odds"].items():
            sharp, src = _sharp_probs(sels) if is_exclusive(mkt) and len(sels) > 1 else (None, None)
            for sel, books in sels.items():
                p = fair.get(mkt, {}).get(sel)
                if not p or not books:
                    continue
                out.append(Candidate(ev, mkt, sel, books, p, sharp.get(sel) if sharp else None, src))
    return out


def _round_stake(x):
    return max(1.0, round(x * 2) / 2)


def _multi_stake(bankroll, pct, sm=1.0, cap=0.035):
    return _round_stake(bankroll * min(cap, max(0.005, pct * sm)))


def _unique_by_event(pool, get_cand):
    """Restituisce al massimo una voce per partita, mantenendo l'ordine di punteggio."""
    seen, out = set(), []
    for item in pool:
        eid = get_cand(item).event["id"]
        if eid in seen:
            continue
        seen.add(eid)
        out.append(item)
    return out


def _multi_label(n_legs):
    return {2: "Doppia", 3: "Tripla", 4: "Quadrupla", 5: "Quintupla"}.get(n_legs, f"Multipla x{n_legs}")


def _legs_summary(cands, limit=5):
    bits = [f"{c.event['home']}-{c.event['away']} {c.sel} @{c.odds:.2f}" for c in cands[:limit]]
    if len(cands) > limit:
        bits.append(f"+{len(cands) - limit}")
    return ", ".join(bits)


def _build_combo_slip(bankroll, pct, cands, reason, sys_code=None, bankers=0, sm=1.0, cap=0.035, kind_label=None):
    """Costruisce una schedina multipla (sys_code=None) o un sistema vero (4-tupla)."""
    stake = _multi_stake(bankroll, pct, sm=sm, cap=cap)
    odds_list = [c.odds for c in cands]
    if sys_code:
        spec = systems.make_system(sys_code, odds_list, stake, bankers=bankers)
        head = systems.describe_system(spec)
        note = f"{head}. {reason} ({_legs_summary(cands)})."
        return (stake, cands, note, spec)
    tot_odds = round(math.prod(odds_list), 2)
    lbl = kind_label or _multi_label(len(cands))
    note = f"{lbl} @ {tot_odds:.2f}: {reason} ({_legs_summary(cands)})."
    return (stake, cands, note, None)


def _avg_sm(items, get_sm):
    if not items:
        return 1.0
    return sum(get_sm(x) for x in items) / len(items)


class Bot:
    id = name = nick = description = ""
    daily_max = 3

    def make_slips(self, cands, bankroll, rng, used, ctx):
        """Restituisce una lista di (puntata, [Candidate, ...], nota, system_spec_or_None)."""
        raise NotImplementedError


def news_adj(c, ctx):
    """Correzione della probabilita' dovuta a notizie e social (analisi di Gemini), e la sua sintesi."""
    from .intel import news_delta
    item = (ctx.get("intel") or {}).get(c.event["id"])
    if not item:
        return 0.0, None
    scale = (ctx.get("intel_cal") or {}).get("scale", 1.0)
    d = news_delta(c.event, item, ctx.setdefault("news_cache", {}), scale=scale).get(c.market, {}).get(c.sel, 0.0)
    return d, item


def _learn(ctx, bot_id, c):
    prof = (ctx.get("profiles") or {}).get(bot_id)
    if not prof:
        return True, 0.0, 1.0
    ok, ev_pen, mult, _ = prof.evaluate(c)
    return ok, ev_pen, mult


def _has_real_odds(ev, ctx):
    """True se almeno un bookmaker vero quota l'1X2 o un Under/Over della partita (non solo la stima del modello)."""
    cache = ctx.setdefault("_real_odds", {})
    eid = ev["id"]
    if eid not in cache:
        odds = ev.get("odds") or {}
        cache[eid] = any(
            set(books) - {EST_BOOK}
            for mkt in ("1X2", "OU2.5", "OU1.5", "OU3.5")
            for books in (odds.get(mkt) or {}).values()
            if isinstance(books, dict)
        )
    return cache[eid]


def _eligible_event(ev, ctx):
    """True se la partita ha un Dossier e: nelle Core League anche Intel (se Gemini e' attivo); negli altri
    campionati (copertura ampia) servono quote vere di bookmaker, perche' li' le notizie non si analizzano."""
    if ev.get("provider") == "sim":
        return True
    eid = ev["id"]
    if eid not in (ctx.get("dossiers") or {}):
        return False
    if ev.get("league_key") not in CORE_LEAGUES:
        return _has_real_odds(ev, ctx)
    if ctx.get("has_gemini") and eid not in (ctx.get("intel") or {}):
        return False
    return True


def _model_prob(c, ctx, cache):
    ratings = ctx.get("ratings")
    if not ratings:
        return None
    eid = c.event["id"]
    if eid not in cache:
        lam = ratings.predict(c.event)
        if lam:
            probs = market_probabilities(*lam)
            sc_meta = (c.event.get("extra") or {}).get("scorers") or {}
            if sc_meta:
                probs["SCORER"] = {
                    name: 1.0 - math.exp(-(lam[0] if info.get("side") == "home" else lam[1]) * float(info.get("share") or 0.0))
                    for name, info in sc_meta.items()
                    if float(info.get("share") or 0.0) > 0
                }
            cache[eid] = probs
        else:
            cache[eid] = None
    return cache[eid] and cache[eid].get(c.market, {}).get(c.sel)


# --- Tutti i mercati -----------------------------------------------------------------------
# Ogni portafoglio trova la sua lettura della partita sui mercati principali (dove ci sono le
# quote reali dei bookmaker), poi la esprime nel mercato che la paga meglio: handicap, multigol,
# gol di una squadra, combo, primo tempo, GG/NG, pari/dispari... Per farlo sposta i gol attesi
# del modello finche' riproducono la sua probabilita' e ricalcola tutti gli altri mercati.

def mkt_family(market):
    if market == "HT1X2" or market.startswith("HTOU"):
        return "HT"
    if market.startswith(("HOU", "AOU")):
        return "SQUADRA"
    if market.startswith("AH"):
        return "AH"
    if market.startswith("OU"):
        return "OU"
    return market


def _lever(market, sel):
    """Quale leva del modello muove l'esito: supremazia casa, gol totali o gol di una squadra."""
    if market in ("1X2", "DNB", "HT1X2") or market.startswith("AH"):
        return {"1": ("sup", 1), "2": ("sup", -1)}.get(sel)
    if market == "DC":
        return {"1X": ("sup", 1), "X2": ("sup", -1)}.get(sel)
    if market.startswith(("OU", "HTOU")):
        return {"Over": ("tot", 1), "Under": ("tot", -1)}.get(sel)
    if market == "GGNG":
        return {"GG": ("tot", 1), "NG": ("tot", -1)}.get(sel)
    if market.startswith("HOU"):
        return {"Over": ("home", 1), "Under": ("home", -1)}.get(sel)
    if market.startswith("AOU"):
        return {"Over": ("away", 1), "Under": ("away", -1)}.get(sel)
    return None


def _view_probs(c, p_view, cache, min_delta=0.008):
    """Probabilita' di tutti i mercati secondo la lettura del portafoglio (p_view sull'esito c)."""
    ex = c.event.get("extra") or {}
    lh, la, lev = ex.get("lh"), ex.get("la"), _lever(c.market, c.sel)
    if not lh or not la or not lev:
        return None
    delta = max(0.0, p_view - (c.sharp or c.prob))
    if delta < min_delta:
        return None
    key = (c.event["id"], c.market, c.sel, round(delta, 3))
    if key in cache:
        return cache[key]
    p0 = (market_probabilities(lh, la).get(c.market) or {}).get(c.sel)
    if p0 is None:
        cache[key] = None
        return None
    target = min(0.97, p0 + delta)
    kind, sgn = lev

    def lam(x):
        e = math.exp(x)
        if kind == "sup":
            return lh * e, la / e
        if kind == "tot":
            return lh * e, la * e
        if kind == "home":
            return lh * e, la
        return lh, la * e

    def _with_scorers(l_h, l_a):
        probs = market_probabilities(l_h, l_a)
        sc_meta = ex.get("scorers") or {}
        if sc_meta:
            probs["SCORER"] = {
                name: 1.0 - math.exp(-(l_h if info.get("side") == "home" else l_a) * float(info.get("share") or 0.0))
                for name, info in sc_meta.items()
                if float(info.get("share") or 0.0) > 0
            }
        return probs

    if delta < 0.002:
        cache[key] = _with_scorers(lh, la)
        return cache[key]
    lo, hi = (0.0, 0.8) if sgn > 0 else (-0.8, 0.0)
    for _ in range(14):
        mid = (lo + hi) / 2
        p = market_probabilities(*lam(mid))[c.market][c.sel]
        if (p < target) == (sgn > 0):
            lo = mid
        else:
            hi = mid
    cache[key] = _with_scorers(*lam((lo + hi) / 2))
    return cache[key]


def _family_penalty(ctx, bot_id, market):
    """Spinge a ruotare i mercati: penalizza le famiglie gia' giocate spesso negli ultimi giorni."""
    hist = ctx.setdefault("_mkt_hist", {})
    if bot_id not in hist:
        cnt = {}
        db = ctx.get("db")
        if db is not None:
            try:
                for r in db.q("""SELECT l.market FROM legs l JOIN slips s ON s.id=l.slip_id
                                 WHERE s.bot_id=? AND s.created_at >= datetime('now', '-5 days')""", (bot_id,)):
                    f = mkt_family(r["market"])
                    cnt[f] = cnt.get(f, 0) + 1
            except Exception:
                cnt = {}
        hist[bot_id] = cnt
    cnt = hist[bot_id]
    run = ctx.setdefault("_mkt_run", {})
    ctx.setdefault("_day", time.strftime("%Y-%m-%d"))
    fam = mkt_family(market)
    tot = sum(cnt.values())
    share = cnt.get(fam, 0) / tot if tot >= 4 else 0.0
    jitter = (zlib.crc32(f"{bot_id}|{market}|{ctx.get('_day', '')}".encode()) % 1000) / 1000 * 0.015
    return 0.10 * share + 0.02 * run.get(fam, 0) + jitter


def _express(bot_id, c, p, ev, sm, ctx, mcache, *, odds_rng, p_rng, min_ev, exclude=(), max_ratio=1.3,
             align=0.01, min_delta=0.008, p_weight=0.0):
    """Sceglie il mercato con cui giocare la stessa lettura della partita.

    c, p, ev, sm: la selezione trovata dal portafoglio sul mercato principale. Restituisce
    (selezione, probabilita', valore atteso, moltiplicatore puntata) sul mercato scelto,
    che puo' essere quello di partenza se nessun altro lo esprime meglio."""
    options = [(ev + p_weight * p - _family_penalty(ctx, bot_id, c.market), c, p, ev, sm)]
    view = _view_probs(c, p, ctx.setdefault("_view_cache", {}), min_delta=min_delta)
    if view:
        eid = c.event["id"]
        dos = (ctx.get("dossiers") or {}).get(eid)
        item = (ctx.get("intel") or {}).get(eid)
        ex = c.event.get("extra") or {}
        base = _view_probs(c, c.sharp or c.prob, ctx["_view_cache"], min_delta=0.0) if ex.get("lh") else None
        for a in (ctx.get("by_event") or {}).get(eid, ()):
            if a.market == c.market:
                continue
            pv = (view.get(a.market) or {}).get(a.sel)
            pm = a.sharp or a.prob
            # confronto con la stessa partita letta dal mercato (per le quote stimate: gli stessi gol attesi)
            ref = pm if a.real or not base else (base.get(a.market) or {}).get(a.sel, pm)
            if not pv or not pm or not ref or pv < ref + align or pv / ref > max_ratio:
                continue  # solo esiti che la lettura spinge davvero, senza esagerare
            if a.real and exclude:
                price, book = a.best(exclude=exclude)
                if not price:
                    continue
                a = a.priced(price, book)
            if not odds_rng[0] <= a.odds <= odds_rng[1] or not p_rng[0] <= pv <= p_rng[1]:
                continue
            ok, ev_pen, a_sm = _learn(ctx, bot_id, a)
            if not ok:
                continue
            g_ok, g_pen, _ = dossier_guardrail(dos, item, a.market, a.sel, a.odds,
                                               model_p=_model_prob(a, ctx, mcache), market_p=pm)
            if not g_ok:
                continue
            ev_a = pv * a.odds - 1
            if ev_a < min_ev + ev_pen + g_pen:
                continue
            options.append((ev_a + p_weight * pv - _family_penalty(ctx, bot_id, a.market), a, pv, ev_a, a_sm))
    best = max(options, key=lambda o: o[0])
    run = ctx.setdefault("_mkt_run", {})
    fam = mkt_family(best[1].market)
    run[fam] = run.get(fam, 0) + 1  # la selezione successiva tendera' a un altro mercato
    return best[1], best[2], best[3], best[4]


class Marco(Bot):
    id, name, nick = "value", "Marco", "lo Sharp"
    description = ("Cerca valore reale rispetto ai bookmaker sharp (Pinnacle/exchange) su orizzonte 72h, "
                   "incrociando Dossier forma, Dixon-Coles e notizie. Compone sistemi sharp (Trixie, 3/4, Yankee) "
                   "e multiple value 1.35-3.60, niente singole.")
    daily_max = 3

    def make_slips(self, cands, bankroll, rng, used, ctx):
        age = ctx.get("oa_age_h", 99)
        if age > 28:
            return []
        mcache = {}
        dossiers = ctx.get("dossiers") or {}
        pool = []
        for c in cands:
            if not c.sharp or c.market not in ("1X2", "DNB", "DC", "OU1.5", "OU2.5", "OU3.5"):
                continue
            if c.event["id"] in used or not _eligible_event(c.event, ctx):
                continue
            price, book = c.best(exclude=SHARP_BOOKS + (DK,))
            if not price or not 1.35 <= price <= 3.60:
                continue
            if c.market == "1X2" and c.sel == "X" and price > 3.30:
                continue
            # Richiede di battere davvero il prezzo fair di Pinnacle (mai giocare sotto il prezzo sharp!)
            if price <= 1.0 / c.sharp:
                continue
            cand = c.priced(price, book)
            ok, ev_pen, sm = _learn(ctx, self.id, cand)
            if not ok:
                continue
            d, item = news_adj(c, ctx)
            if age > 12 and d < 0.01:
                continue
            dos = dossiers.get(c.event["id"])
            mp = _model_prob(c, ctx, mcache)
            g_ok, g_pen, _ = dossier_guardrail(dos, item, c.market, c.sel, price, model_p=mp, market_p=c.sharp)
            if not g_ok:
                continue
            p = c.sharp + d
            ev = p * price - 1
            min_ev = (0.03 if age > 12 else 0.022) + ev_pen + g_pen
            if ev >= min_ev and p >= 0.25:
                cand, p, _, sm = _express(self.id, cand, p, ev, sm, ctx, mcache, odds_rng=(1.35, 3.60),
                                           p_rng=(0.25, 0.90), min_ev=min_ev - ev_pen - g_pen,
                                           exclude=SHARP_BOOKS + (DK,))
                pool.append((ev, p, sm, cand))
        pool.sort(key=lambda x: x[0], reverse=True)
        picks = _unique_by_event(pool, lambda x: x[3])
        if len(picks) < 2 or ctx["left"] <= 0:
            return []

        out = []
        n = len(picks)
        if n >= 4:
            grp = picks[:4]
            c_list = [x[3] for x in grp]
            avg_o = sum(c.odds for c in c_list) / 4
            avg_ev = sum(x[0] for x in grp) / 4 * 100
            sys_code = "yankee" if avg_o >= 2.05 else "3/4"
            out.append(_build_combo_slip(
                bankroll, 0.028 if sys_code == "yankee" else 0.024, c_list,
                f"Valore medio {avg_ev:+.1f}% vs sharp",
                sys_code=sys_code, sm=_avg_sm(grp, lambda x: x[2]),
            ))
            rest = picks[4:7]
            if len(rest) >= 2 and len(out) < ctx["left"]:
                rc = [x[3] for x in rest]
                rev = sum(x[0] for x in rest) / len(rest) * 100
                out.append(_build_combo_slip(
                    bankroll, 0.015, rc,
                    f"Seconda selezione value (+{rev:.1f}% EV medio)",
                    sm=_avg_sm(rest, lambda x: x[2]),
                    kind_label=f"{_multi_label(len(rc))} Value",
                ))
        elif n == 3:
            c_list = [x[3] for x in picks]
            avg_o = sum(c.odds for c in c_list) / 3
            avg_ev = sum(x[0] for x in picks) / 3 * 100
            sys_code = "trixie" if avg_o >= 1.90 else "2/3"
            out.append(_build_combo_slip(
                bankroll, 0.022, c_list,
                f"Valore medio {avg_ev:+.1f}% vs sharp",
                sys_code=sys_code, sm=_avg_sm(picks, lambda x: x[2]),
            ))
        else:
            c_list = [x[3] for x in picks]
            avg_ev = sum(x[0] for x in picks) / 2 * 100
            out.append(_build_combo_slip(
                bankroll, 0.016, c_list,
                f"Valore medio {avg_ev:+.1f}% vs bookmaker sharp",
                sm=_avg_sm(picks, lambda x: x[2]),
                kind_label="Doppia Value",
            ))
        return out


class Giulia(Bot):
    id, name, nick = "favoriti", "Giulia", "la Prudente"
    description = ("Multiple solide e sistemi a correzione d'errore (anche con fisse) su orizzonte 72h: "
                   "seleziona favorite affidabili (56-85%, quote 1.25-2.10) con forma e sede positive, zero crisi "
                   "o assenze pesanti. Niente singole.")
    daily_max = 3

    def _side_form_ok(self, dos, market, sel):
        if not dos:
            return True
        hs = dos.get("home_stats") or {}
        aws = dos.get("away_stats") or {}
        if market in ("1X2", "DNB", "DC"):
            if sel in ("1", "1X") and hs.get("n", 0) >= 5:
                if hs.get("ppg5", 0) < 1.4 or hs.get("loss_streak", 0) >= 2:
                    return False
                if hs.get("split_n", 0) >= 3 and hs.get("split_ppg", 0) < 1.3:
                    return False
                if aws.get("n", 0) >= 5 and hs.get("ppg5", 0) < aws.get("ppg5", 0) - 0.4:
                    return False
            elif sel in ("2", "X2") and aws.get("n", 0) >= 5:
                if aws.get("ppg5", 0) < 1.4 or aws.get("loss_streak", 0) >= 2:
                    return False
                if aws.get("split_n", 0) >= 3 and aws.get("split_ppg", 0) < 1.0:
                    return False
                if hs.get("n", 0) >= 5 and aws.get("ppg5", 0) < hs.get("ppg5", 0) - 0.4:
                    return False
        elif market == "OU2.5" and hs.get("n", 0) >= 6 and aws.get("n", 0) >= 6:
            avg_ov = 0.5 * (hs.get("over25_10", 0.5) + aws.get("over25_10", 0.5))
            if sel == "Over" and avg_ov < 0.50:
                return False
            if sel == "Under" and avg_ov > 0.52:
                return False
        return True

    def make_slips(self, cands, bankroll, rng, used, ctx):
        dossiers = ctx.get("dossiers") or {}
        mcache = {}
        pool = []
        for c in cands:
            if not c.real or c.market not in ("1X2", "DNB", "DC", "OU1.5", "OU2.5"):
                continue
            if c.event["id"] in used or not _eligible_event(c.event, ctx):
                continue
            if not 1.25 <= c.odds <= 2.10:
                continue
            ok, ev_pen, sm = _learn(ctx, self.id, c)
            if not ok:
                continue
            dos = dossiers.get(c.event["id"])
            if not self._side_form_ok(dos, c.market, c.sel):
                continue
            d, item = news_adj(c, ctx)
            if d < -0.002:
                continue
            mp = _model_prob(c, ctx, mcache)
            base_p = c.sharp or c.prob
            g_ok, g_pen, _ = dossier_guardrail(dos, item, c.market, c.sel, c.odds, model_p=mp, market_p=base_p)
            if not g_ok:
                continue
            p = base_p + d
            lo_p = 0.60 if c.market in ("OU1.5", "OU2.5", "DC") else 0.56
            ev = p * c.odds - 1
            if lo_p <= p <= 0.85 and ev >= -0.01 + ev_pen + g_pen:
                c, p, _, sm = _express(self.id, c, p, ev, sm, ctx, mcache, odds_rng=(1.25, 2.10),
                                        p_rng=(0.60, 0.86), min_ev=-0.06, align=-0.002, min_delta=0.0,
                                        max_ratio=1.25, p_weight=0.25)
                form_bonus = 0.015 if dos and (("1" in c.sel and "home_hot" in (dos.get("flags") or [])) or ("2" in c.sel and "away_hot" in (dos.get("flags") or []))) else 0.0
                pool.append((ev + form_bonus, p, sm, c))
        pool.sort(key=lambda x: (x[0], x[1]), reverse=True)
        picks = _unique_by_event(pool, lambda x: x[3])
        if len(picks) < 2 or ctx["left"] <= 0:
            return []

        out = []
        n = len(picks)
        if n >= 5:
            grp = picks[:5]
            c_list = [x[3] for x in grp]
            avg_p = sum(x[1] for x in grp) / 5 * 100
            if grp[0][1] >= 0.70 and grp[1][1] >= 0.70:
                sys_code, bankers = "fisse", 2
                msg = f"2 fisse ad alta affidabilita' + 3 giranti (media {avg_p:.0f}%)"
            else:
                sys_code, bankers = "4/5", 0
                msg = f"Favorite solide con forma positiva (media {avg_p:.0f}%)"
            out.append(_build_combo_slip(
                bankroll, 0.025, c_list, msg,
                sys_code=sys_code, bankers=bankers, sm=_avg_sm(grp, lambda x: x[2]),
            ))
            rest = picks[5:9]
            if len(rest) >= 2 and len(out) < ctx["left"]:
                rc = [x[3] for x in rest]
                rp = sum(x[1] for x in rest) / len(rest) * 100
                out.append(_build_combo_slip(
                    bankroll, 0.016, rc,
                    f"Combinazione prudente su squadre in forma (media {rp:.0f}%)",
                    sm=_avg_sm(rest, lambda x: x[2]),
                    kind_label=f"{_multi_label(len(rc))} Solida",
                ))
        elif n == 4:
            c_list = [x[3] for x in picks]
            avg_p = sum(x[1] for x in picks) / 4 * 100
            if picks[0][1] >= 0.72:
                sys_code, bankers = "fisse", 1
                msg = f"1 fissa solida + 3 giranti (media {avg_p:.0f}%)"
            else:
                sys_code, bankers = "3/4", 0
                msg = f"4 favorite con forma e sede coerenti (media {avg_p:.0f}%)"
            out.append(_build_combo_slip(
                bankroll, 0.022, c_list, msg,
                sys_code=sys_code, bankers=bankers, sm=_avg_sm(picks, lambda x: x[2]),
            ))
        elif n == 3:
            c_list = [x[3] for x in picks]
            avg_o = sum(c.odds for c in c_list) / 3
            avg_p = sum(x[1] for x in picks) / 3 * 100
            if avg_o < 1.65:
                out.append(_build_combo_slip(
                    bankroll, 0.018, c_list,
                    f"Tre favorite solide e ben coperte (media {avg_p:.0f}%)",
                    sm=_avg_sm(picks, lambda x: x[2]),
                    kind_label="Tripla Solida",
                ))
            else:
                out.append(_build_combo_slip(
                    bankroll, 0.021, c_list,
                    f"Copertura su 3 favorite di giornata (media {avg_p:.0f}%)",
                    sys_code="2/3", sm=_avg_sm(picks, lambda x: x[2]),
                ))
        else:
            c_list = [x[3] for x in picks]
            avg_p = sum(x[1] for x in picks) / 2 * 100
            out.append(_build_combo_slip(
                bankroll, 0.018, c_list,
                f"Due selezioni solide su forma e classifica (media {avg_p:.0f}%)",
                sm=_avg_sm(picks, lambda x: x[2]),
                kind_label="Doppia Solida",
            ))
        return out


class Luca(Bot):
    id, name, nick = "goal", "Luca", "il Matematico"
    description = ("Modello Dixon-Coles su 72 ore con forza separata casa/trasferta, forma recente, "
                   "notizie e Dossier. Compone sistemi matematici (3/5, 4/5+5/5, 3/4+4/4, Yankee, Trixie) "
                   "e multiple su quote 1.40-3.40 con vantaggio statistico reale.")
    daily_max = 3

    def make_slips(self, cands, bankroll, rng, used, ctx):
        ratings = ctx.get("ratings")
        if not ratings:
            return []
        dossiers = ctx.get("dossiers") or {}
        model_cache, pool = {}, []
        for c in cands:
            if not c.real or c.market not in ("1X2", "DNB", "DC", "OU1.5", "OU2.5", "OU3.5", "GGNG"):
                continue
            if not 1.40 <= c.odds <= 3.40:
                continue
            if c.event["id"] in used or not _eligible_event(c.event, ctx):
                continue
            fit = ratings.leagues.get(c.event.get("league_key"))
            if not fit or fit["n"] < 80:
                continue
            ok, ev_pen, sm = _learn(ctx, self.id, c)
            if not ok:
                continue
            mp = _model_prob(c, ctx, model_cache)
            if mp is None:
                continue
            market_p = c.sharp or c.prob
            gap = mp - market_p
            if not 0.03 <= gap <= 0.12:
                continue
            d, item = news_adj(c, ctx)
            if d < -0.005:
                continue
            dos = dossiers.get(c.event["id"])
            g_ok, g_pen, _ = dossier_guardrail(dos, item, c.market, c.sel, c.odds, model_p=mp, market_p=market_p)
            if not g_ok:
                continue
            p = 0.72 * market_p + 0.28 * mp + d
            ev = p * c.odds - 1
            if ev >= 0.025 + ev_pen + g_pen:
                c, p, _, sm = _express(self.id, c, p, ev, sm, ctx, model_cache, odds_rng=(1.40, 3.40),
                                        p_rng=(0.28, 0.85), min_ev=0.025)
                pool.append((ev, gap, p, sm, c))
        pool.sort(key=lambda x: x[0], reverse=True)
        picks = _unique_by_event(pool, lambda x: x[4])
        if len(picks) < 2 or ctx["left"] <= 0:
            return []

        out = []
        n = len(picks)
        if n >= 5:
            grp = picks[:5]
            c_list = [x[4] for x in grp]
            avg_o = sum(c.odds for c in c_list) / 5
            avg_gap = sum(x[1] for x in grp) / 5 * 100
            sys_code = "3/5" if avg_o >= 2.05 else "4/5+5/5"
            out.append(_build_combo_slip(
                bankroll, 0.025, c_list,
                f"Vantaggio medio Dixon-Coles +{avg_gap:.1f} punti sul mercato",
                sys_code=sys_code, sm=_avg_sm(grp, lambda x: x[3]),
            ))
            rest = picks[5:8]
            if len(rest) >= 2 and len(out) < ctx["left"]:
                rc = [x[4] for x in rest]
                rgap = sum(x[1] for x in rest) / len(rest) * 100
                out.append(_build_combo_slip(
                    bankroll, 0.015, rc,
                    f"Seconda combinazione Dixon-Coles (+{rgap:.1f} punti)",
                    sm=_avg_sm(rest, lambda x: x[3]),
                    kind_label=f"{_multi_label(len(rc))} Dixon-Coles",
                ))
        elif n == 4:
            c_list = [x[4] for x in picks]
            avg_o = sum(c.odds for c in c_list) / 4
            avg_gap = sum(x[1] for x in picks) / 4 * 100
            sys_code = "yankee" if avg_o >= 2.15 else "3/4+4/4"
            out.append(_build_combo_slip(
                bankroll, 0.024, c_list,
                f"Vantaggio medio Dixon-Coles +{avg_gap:.1f} punti sul mercato",
                sys_code=sys_code, sm=_avg_sm(picks, lambda x: x[3]),
            ))
        elif n == 3:
            c_list = [x[4] for x in picks]
            avg_o = sum(c.odds for c in c_list) / 3
            avg_gap = sum(x[1] for x in picks) / 3 * 100
            if avg_o >= 1.85:
                out.append(_build_combo_slip(
                    bankroll, 0.022, c_list,
                    f"Modello Dixon-Coles +{avg_gap:.1f} punti sopra il mercato",
                    sys_code="trixie", sm=_avg_sm(picks, lambda x: x[3]),
                ))
            else:
                out.append(_build_combo_slip(
                    bankroll, 0.017, c_list,
                    f"Tre quote coerenti col modello Dixon-Coles (+{avg_gap:.1f} punti)",
                    sm=_avg_sm(picks, lambda x: x[3]),
                    kind_label="Tripla Matematica",
                ))
        else:
            c_list = [x[4] for x in picks]
            avg_gap = sum(x[1] for x in picks) / 2 * 100
            out.append(_build_combo_slip(
                bankroll, 0.015, c_list,
                f"Doppia su discrepanza Dixon-Coles (+{avg_gap:.1f} punti)",
                sm=_avg_sm(picks, lambda x: x[3]),
                kind_label="Doppia Matematica",
            ))
        return out


class Sofia(Bot):
    id, name, nick = "ia", "Sofia", "l'Analista IA"
    description = ("Intelligenza artificiale (Google Gemini) con visione a 72 ore: legge tutto il Dossier "
                   "Partita (forma 5/10, casa/trasferta, classifica, H2H, riposo, infortuni, Dixon-Coles e news) "
                   "e compone multiple ragionate e sistemi (2/3, 3/4, 4/5, Trixie, Yankee, fisse). Niente singole.")
    daily_max = 3

    def make_slips(self, cands, bankroll, rng, used, ctx):
        from .ai_agent import ask_gemini
        return ask_gemini(cands, bankroll, used, ctx)


class Andrea(Bot):
    id, name, nick = "caos", "Andrea", "il Segugio"
    description = ("Sfrutta notizie fresche e assenze pesanti su orizzonte 72h (su tutti i mercati, "
                   "quote 1.45-4.00) componendo sistemi a copertura (Patent, Trixie, Yankee, Canadian, 3/4, 3/5) "
                   "e multiple ad alto potenziale. Niente singole.")
    daily_max = 3

    def _news_direction_ok(self, item, market, sel):
        ic = float(item.get("impatto_casa") or 0)
        ig = float(item.get("impatto_gol") or 0)
        if market in ("1X2", "DNB", "DC"):
            if sel in ("1", "1X"):
                return ic >= 1.5
            if sel in ("2", "X2"):
                return ic <= -1.5
            return False
        if market == "OU2.5":
            if sel == "Over":
                return ig >= 0.15
            if sel == "Under":
                return ig <= -0.15
        if market == "GGNG":
            if sel == "GG":
                return ig >= 0.15
            if sel == "NG":
                return ig <= -0.15
        return False

    def make_slips(self, cands, bankroll, rng, used, ctx):
        intel = ctx.get("intel") or {}
        dossiers = ctx.get("dossiers") or {}
        mcache = {}
        pool = []
        for c in cands:
            if not c.real or c.market not in ("1X2", "DNB", "DC", "OU2.5", "GGNG") or not 1.45 <= c.odds <= 4.00:
                continue
            eid = c.event["id"]
            if eid in used or eid not in intel or not _eligible_event(c.event, ctx):
                continue
            item = intel[eid]
            if float(item.get("fiducia") or 0) < 0.60:
                continue
            if not (item.get("notizie_chiave") or item.get("assenze_casa") or item.get("assenze_ospite")):
                continue
            if not self._news_direction_ok(item, c.market, c.sel):
                continue
            d, _ = news_adj(c, ctx)
            if d < 0.02:
                continue
            ok, ev_pen, sm = _learn(ctx, self.id, c)
            if not ok:
                continue
            dos = dossiers.get(eid)
            mp = _model_prob(c, ctx, mcache)
            base_p = c.sharp or c.prob
            g_ok, g_pen, _ = dossier_guardrail(dos, item, c.market, c.sel, c.odds, model_p=mp, market_p=base_p)
            if not g_ok:
                continue
            mv = (dos or {}).get("move_1x2") or {}
            move = mv.get(c.sel, 0.0) / 100.0 if c.market == "1X2" else 0.0
            p = base_p + d * (0.65 if move > 0.02 else 1.0)
            ev = p * c.odds - 1
            if ev >= 0.025 + ev_pen + g_pen:
                c, p, _, sm = _express(self.id, c, p, ev, sm, ctx, mcache, odds_rng=(1.45, 4.00),
                                        p_rng=(0.24, 0.80), min_ev=0.025, max_ratio=1.6)
                pool.append((ev, d, item, sm, c))
        pool.sort(key=lambda x: (x[0], x[1]), reverse=True)
        picks = _unique_by_event(pool, lambda x: x[4])
        if len(picks) < 2 or ctx["left"] <= 0:
            return []

        out = []
        n = len(picks)
        if n >= 5:
            grp = picks[:5]
            c_list = [x[4] for x in grp]
            avg_o = sum(c.odds for c in c_list) / 5
            sys_code = "canadian" if avg_o >= 2.10 else "3/5"
            out.append(_build_combo_slip(
                bankroll, 0.028 if sys_code == "canadian" else 0.024, c_list,
                "Occasioni da notizie e assenze non ancora prezzate",
                sys_code=sys_code, sm=_avg_sm(grp, lambda x: x[3]),
            ))
            rest = picks[5:8]
            if len(rest) >= 2 and len(out) < ctx["left"]:
                rc = [x[4] for x in rest]
                out.append(_build_combo_slip(
                    bankroll, 0.015, rc,
                    "Seconda multipla su notizie fresche e assenze pesanti",
                    sm=_avg_sm(rest, lambda x: x[3]),
                    kind_label=f"{_multi_label(len(rc))} del Segugio",
                ))
        elif n == 4:
            c_list = [x[4] for x in picks]
            avg_o = sum(c.odds for c in c_list) / 4
            sys_code = "yankee" if avg_o >= 2.00 else "3/4"
            out.append(_build_combo_slip(
                bankroll, 0.025, c_list,
                "Occasioni da notizie fresche e assenze chiave",
                sys_code=sys_code, sm=_avg_sm(picks, lambda x: x[3]),
            ))
        elif n == 3:
            c_list = [x[4] for x in picks]
            avg_o = sum(c.odds for c in c_list) / 3
            sys_code = "patent" if avg_o >= 2.40 else "trixie"
            out.append(_build_combo_slip(
                bankroll, 0.022, c_list,
                "Tre colpi ad alto valore su notizie dell'ultima ora",
                sys_code=sys_code, sm=_avg_sm(picks, lambda x: x[3]),
            ))
        else:
            c_list = [x[4] for x in picks]
            out.append(_build_combo_slip(
                bankroll, 0.016, c_list,
                "Notizie e assenze non ancora riflesse nelle quote",
                sm=_avg_sm(picks, lambda x: x[3]),
                kind_label="Doppia del Segugio",
            ))
        return out


# --- Il Decision Model (Gemini Decision 1) e chi lo usa ------------------------------------------
# Davide usa la media delle tre letture (completa, solo numeri, solo notizie), calibrata sui risultati;
# Ugo, Lorenza, Nicola, Gianna e Irene usano ognuno un aspetto diverso delle stesse letture.

DEC_MARKETS = ("1X2", "DNB", "DC", "OU1.5", "OU2.5", "OU3.5", "GGNG", "HOU0.5", "AOU0.5")


def _decision_ok(ev, ctx):
    """Partita valutata dal Decision Model: tutte quelle con un Dossier, non solo le Core League."""
    if ev.get("provider") == "sim":
        return True
    eid = ev["id"]
    return eid in (ctx.get("dossiers") or {}) and eid in (ctx.get("decisions") or {})


def _dec_extra_clarity(ev):
    """Fuori dalle Core League i dati sono piu' poveri: serve una lettura piu' chiara."""
    return 0.0 if ev.get("provider") == "sim" or ev.get("league_key") in CORE_LEAGUES else 0.4


def _conf_key(market):
    return "1X2" if market in ("1X2", "DNB", "DC") else market


def _dec_p(dec, view, market, sel):
    """Probabilita' dell'esito secondo una lettura ('ens' = media calibrata, 'full', 'stats', 'news')."""
    src = dec.get("probs") if view == "ens" else ((dec.get("views") or {}).get(view) or {}).get("probs")
    p = ((src or {}).get(market) or {}).get(sel)
    return float(p) if p is not None else None


def _dec_checks(dec):
    ch = dec.get("checks") or {}
    return (float(ch.get("trap_prob") or 0.5), float(ch.get("data_clarity") or 0.0))


def _dec_compose(bankroll, picks, ctx, *, pct, label, reason, cap=0.03, sys_min_odds=1.90):
    """Schedina dai migliori esiti (uno per partita): sistema 3/4 o yankee con 4, 2/3 o tripla con 3, doppia con 2.

    picks: lista di (punteggio, prob, moltiplicatore puntata, Candidate) gia' ordinata."""
    picks = _unique_by_event(picks, lambda x: x[3])
    if len(picks) < 2 or ctx["left"] <= 0:
        return []
    grp = picks[:4]
    legs = [x[3] for x in grp]
    sm = _avg_sm(grp, lambda x: x[2])
    avg_o = sum(c.odds for c in legs) / len(legs)
    if len(legs) == 4:
        return [_build_combo_slip(bankroll, pct, legs, reason, sys_code="yankee" if avg_o >= 2.0 else "3/4", sm=sm, cap=cap)]
    if len(legs) == 3:
        if avg_o >= sys_min_odds:
            return [_build_combo_slip(bankroll, pct, legs, reason, sys_code="2/3", sm=sm, cap=cap)]
        return [_build_combo_slip(bankroll, pct * 0.8, legs, reason, sm=sm, cap=cap, kind_label=f"Tripla {label}")]
    return [_build_combo_slip(bankroll, pct * 0.75, legs, reason, sm=sm, cap=cap, kind_label=f"Doppia {label}")]


class Davide(Bot):
    id, name, nick = "decision", "Davide", "il Calibratore"
    description = ("Modello decisionale calibrato Google Gemini Decision 1 (cieco alle quote) su orizzonte 72h: "
                   "media di tre letture della partita (completa, solo numeri, solo notizie) corretta con la "
                   "calibrazione imparata dai risultati, su tutte le partite con un Dossier. Seleziona fisse a bassa "
                   "trappola e giranti a valore positivo per comporre sistemi con fisse, correzione d'errore e "
                   "multiple calibrate (1.35-3.60). Niente singole.")
    daily_max = 3

    def make_slips(self, cands, bankroll, rng, used, ctx):
        decisions = ctx.get("decisions") or {}
        if not decisions:
            return []
        dcal = ctx.get("decision_cal") or {}
        w_dec = float(dcal.get("blend_weight") or 0.32)
        dossiers = ctx.get("dossiers") or {}
        mcache = {}
        pool = []
        for c in cands:
            if not c.real or c.market not in DEC_MARKETS:
                continue
            if not 1.35 <= c.odds <= 3.60:
                continue
            eid = c.event["id"]
            if eid in used or not _decision_ok(c.event, ctx):
                continue
            dec = decisions[eid]
            checks = dec.get("checks") or {}
            trap_prob = float(checks.get("trap_prob") or 0.5)
            data_clarity = float(checks.get("data_clarity") or 0.0)
            home_edge = float(checks.get("home_edge") or 2.0)
            goal_tempo = float(checks.get("goal_tempo") or 1.5)
            home_risk = float(checks.get("home_risk") or 0.0)
            away_risk = float(checks.get("away_risk") or 0.0)
            if trap_prob > 0.65 or data_clarity < 1.2 + _dec_extra_clarity(c.event):
                continue
            if c.market == "OU3.5" and ((c.sel == "Over" and goal_tempo < 1.9) or (c.sel == "Under" and goal_tempo > 1.6)):
                continue
            if c.market == "HOU0.5" and ((c.sel == "Over" and home_edge < 1.7) or (c.sel == "Under" and (home_edge > 1.6 or goal_tempo > 1.3))):
                continue
            if c.market == "AOU0.5" and ((c.sel == "Over" and home_edge > 2.3) or (c.sel == "Under" and (home_edge < 2.4 or goal_tempo > 1.3))):
                continue
            if c.market in ("1X2", "DNB") and c.sel == "1":
                if home_risk >= 2.2 or home_edge < 2.15:
                    continue
            elif c.market in ("1X2", "DNB") and c.sel == "2":
                if away_risk >= 2.2 or home_edge > 1.85:
                    continue
            elif c.market == "DC" and c.sel == "1X":
                if home_risk >= 2.2 or home_edge < 1.9:
                    continue
            elif c.market == "DC" and c.sel == "X2":
                if away_risk >= 2.2 or home_edge > 2.1:
                    continue
            elif c.market == "OU2.5" and c.sel == "Over":
                if goal_tempo < 1.55:
                    continue
            elif c.market == "OU2.5" and c.sel == "Under":
                if goal_tempo > 1.45:
                    continue

            conf = float((dec.get("conf") or {}).get(_conf_key(c.market)) or 0.0)
            min_conf = 0.42 if c.market in ("1X2", "DNB", "DC") else 0.56
            if conf < min_conf:
                continue

            p_dec = (dec.get("probs") or {}).get(c.market, {}).get(c.sel)
            if not p_dec:
                continue
            p_mkt = c.sharp or c.prob
            gap = p_dec - p_mkt
            if not 0.025 <= gap <= 0.16:
                continue

            d, item = news_adj(c, ctx)
            if d < -0.015:
                continue

            mp = _model_prob(c, ctx, mcache)
            w_eff = w_dec * (1.0 - 0.35 * trap_prob)
            p_prior = (0.80 * p_mkt + 0.20 * mp) if mp is not None else p_mkt
            p_final = (1.0 - w_eff) * p_prior + w_eff * p_dec

            ok, ev_pen, sm = _learn(ctx, self.id, c)
            if not ok:
                continue
            dos = dossiers.get(eid)
            g_ok, g_pen, _ = dossier_guardrail(dos, item, c.market, c.sel, c.odds, model_p=p_dec, market_p=p_mkt)
            if not g_ok:
                continue

            ev = p_final * c.odds - 1
            if ev >= 0.022 + ev_pen + g_pen and p_final >= 0.30:
                c, p_final, _, sm = _express(self.id, c, p_final, ev, sm, ctx, mcache, odds_rng=(1.35, 3.60),
                                              p_rng=(0.30, 0.88), min_ev=0.022)
                is_banker = trap_prob <= 0.35 and data_clarity >= 2.0 and p_final >= 0.56
                pool.append((ev, data_clarity, p_final, trap_prob, is_banker, sm, c))

        pool.sort(key=lambda x: (x[0], x[1]), reverse=True)
        picks = _unique_by_event(pool, lambda x: x[6])
        if len(picks) < 2 or ctx["left"] <= 0:
            return []

        bankers = [x for x in picks if x[4]]
        others = [x for x in picks if not x[4]]
        out = []
        n = len(picks)
        if n >= 5:
            if len(bankers) >= 2 and len(others) >= 3:
                grp = bankers[:2] + others[:3]
                sys_code, b_cnt = "fisse", 2
                msg = "2 fisse a bassa trappola + 3 selezioni calibrate Decision 1"
                rest = bankers[2:] + others[3:]
            elif len(bankers) >= 1 and len(others) >= 4:
                grp = bankers[:1] + others[:4]
                sys_code, b_cnt = "fisse", 1
                msg = "1 fissa ad alta chiarezza + 4 selezioni calibrate Decision 1"
                rest = bankers[1:] + others[4:]
            else:
                grp = picks[:5]
                avg_o = sum(x[6].odds for x in grp) / 5
                sys_code, b_cnt = ("4/5" if avg_o < 2.05 else "3/5"), 0
                msg = "5 selezioni calibrate Decision 1 con correzione d'errore"
                rest = picks[5:]
            out.append(_build_combo_slip(
                bankroll, 0.025, [x[6] for x in grp], msg,
                sys_code=sys_code, bankers=b_cnt, sm=_avg_sm(grp, lambda x: x[5]),
            ))
            if len(rest) >= 2 and len(out) < ctx["left"]:
                rc_items = rest[:3]
                rc = [x[6] for x in rc_items]
                out.append(_build_combo_slip(
                    bankroll, 0.015, rc,
                    "Seconda multipla calibrata senza guardare le quote",
                    sm=_avg_sm(rc_items, lambda x: x[5]),
                    kind_label=f"{_multi_label(len(rc))} Calibrata",
                ))
        elif n == 4:
            if len(bankers) >= 1 and len(others) >= 3:
                grp = bankers[:1] + others[:3]
                sys_code, b_cnt = "fisse", 1
                msg = "1 fissa ad alta chiarezza + 3 selezioni calibrate"
            else:
                grp = picks[:4]
                avg_o = sum(x[6].odds for x in grp) / 4
                sys_code, b_cnt = ("yankee" if avg_o >= 2.20 else "3/4"), 0
                msg = "4 selezioni calibrate Decision 1 anti-trappola"
            out.append(_build_combo_slip(
                bankroll, 0.023, [x[6] for x in grp], msg,
                sys_code=sys_code, bankers=b_cnt, sm=_avg_sm(grp, lambda x: x[5]),
            ))
        elif n == 3:
            c_list = [x[6] for x in picks]
            avg_o = sum(c.odds for c in c_list) / 3
            if avg_o >= 1.90:
                out.append(_build_combo_slip(
                    bankroll, 0.021, c_list,
                    "Sistema 2/3 su tre valutazioni calibrate Decision 1",
                    sys_code="2/3", sm=_avg_sm(picks, lambda x: x[5]),
                ))
            else:
                out.append(_build_combo_slip(
                    bankroll, 0.017, c_list,
                    "Tre selezioni calibrate Decision 1 convergenti",
                    sm=_avg_sm(picks, lambda x: x[5]),
                    kind_label="Tripla Calibrata",
                ))
        else:
            c_list = [x[6] for x in picks]
            out.append(_build_combo_slip(
                bankroll, 0.016, c_list,
                "Doppia su valutazioni cieche alle quote Decision 1",
                sm=_avg_sm(picks, lambda x: x[5]),
                kind_label="Doppia Calibrata",
            ))
        return out


# --- Gli stravaganti -----------------------------------------------------------------------
# Portafogli che giocano col carattere invece che coi numeri: le loro schedine sono strane quanto loro,
# su qualsiasi partita di qualsiasi campionato (anche con quote stimate, marcatori compresi). Puntate piccole.

def _quirky_ok(ev, ctx):
    """Gli stravaganti hanno copertura globale: giocano il carattere, non i numeri, quindi vanno bene tutte le
    partite di tutti i campionati, anche quelle con sole quote stimate e senza Dossier ne' notizie."""
    return True


def _quirky_pool(cands, used, ctx, odds=(1.30, 13.0), markets=None):
    out = []
    for c in cands:
        if c.event["id"] in used or not _quirky_ok(c.event, ctx):
            continue
        if markets and c.market not in markets:
            continue
        if odds[0] <= c.odds <= odds[1]:
            out.append(c)
    return out


def _team_has(name, words):
    n = f" {str(name or '').lower()} "
    return any(w in n for w in words)


def _quirky_slip(bankroll, pct, legs, reason, kind_label=None, sys_code=None, cap=0.012):
    return _build_combo_slip(bankroll, pct, legs, reason, sys_code=sys_code, cap=cap, kind_label=kind_label)


class ElLoco(Bot):
    id, name, nick = "loco", "El Loco", "il Pazzo"
    description = ("Gioca col cuore e zero paura: multiple lunghissime di sfavorite, risultati esatti, combo, "
                   "handicap e gol a valanga. Quote enormi, puntate piccole, nessun rimpianto.")
    daily_max = 2

    @staticmethod
    def _crazy(c):
        m, s = c.market, c.sel
        if m == "CS":
            return s != "Altro" and c.odds <= 13
        if m == "1X2":
            return s in ("2", "X") and c.odds >= 2.6
        if m in ("COMBO", "HT1X2", "MG"):
            return True
        if m == "SCORER":
            return c.odds >= 2.6  # il bomber dell'outsider o il difensore goleador
        if m.startswith("OU"):
            return s == "Over" and float(m[2:]) >= 3.5
        return m.startswith(("AH", "HOU", "AOU", "HTOU"))

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = [c for c in _quirky_pool(cands, used, ctx, odds=(2.2, 13.0)) if self._crazy(c)]
        by_ev = {}
        for c in pool:
            by_ev.setdefault(c.event["id"], []).append(c)
        if len(by_ev) < 4:
            return []
        evs = list(by_ev)
        rng.shuffle(evs)
        out, taken = [], set()
        legs, tot, target = [], 1.0, rng.randint(5, 7)
        for eid in evs:
            c = rng.choice(by_ev[eid])
            if tot * c.odds > 25000:
                continue
            legs.append(c)
            taken.add(eid)
            tot *= c.odds
            if len(legs) >= target:
                break
        if len(legs) >= 4:
            out.append(_quirky_slip(bankroll, 0.006, legs, "La Locura: sfavorite, esatti e gol a valanga, tutto o niente",
                                    kind_label=f"Locura x{len(legs)}", cap=0.01))
        if ctx["left"] - len(out) > 0 and rng.random() < 0.6:
            cs = [c for eid, cs_ in by_ev.items() if eid not in taken for c in cs_ if c.market == "CS" and c.odds >= 6]
            rng.shuffle(cs)
            two = _unique_by_event(cs, lambda c: c)[:2]
            if len(two) == 2:
                out.append(_quirky_slip(bankroll, 0.004, two, "Doppio risultato esatto, perche' la vita e' una sola",
                                        kind_label="Doppia del Delirio", cap=0.006))
        return out


SAINT_WORDS = (" san ", " santa ", " santos", " st. ", " st ", " saint", " sankt ", " são ", " sao ", "san lorenzo")
DEVIL_WORDS = (" ac milan ", " manchester united ", " man united ")


class NonnaPina(Bot):
    id, name, nick = "nonna", "Nonna Pina", "la Scaramantica"
    description = ("Gioca a sensazione e scaramanzia: squadre con un santo nel nome, la X 'segno della croce', "
                   "quote col numero fortunato del giorno, mai contro i santi e mai con i diavoli. Venerdi' 17 non gioca.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        now = time.gmtime()
        if now.tm_wday == 4 and now.tm_mday == 17:
            return []  # venerdi' 17: oggi non si gioca
        lucky = (now.tm_mday + now.tm_mon) % 9 + 1
        pool = _quirky_pool(cands, used, ctx, odds=(1.40, 3.90), markets=("1X2", "DC", "GGNG", "OU2.5"))
        scored = []
        for c in pool:
            h, a = c.event.get("home"), c.event.get("away")
            sc, why = 0.0, []
            if c.market == "1X2" and c.sel == "X" and 2.7 <= c.odds <= 3.8:
                sc, why = sc + 2, why + ["la X, come il segno della croce"]
            for side, team in (("1", h), ("2", a)):
                if _team_has(team, SAINT_WORDS) and c.sel in (side, side + "X", "X" + side):
                    sc, why = sc + 3, why + [f"{team} ha un santo nel nome"]
                other = a if side == "1" else h
                if _team_has(other, DEVIL_WORDS) and c.sel in (side, side + "X", "X" + side):
                    sc, why = sc + 2, why + ["mai stare dalla parte dei diavoli"]
            digits = f"{c.odds:.2f}".replace(".", "")
            if str(lucky) in digits:
                sc, why = sc + 1.5, why + [f"la quota ha il {lucky}, il numero fortunato di oggi"]
            if "17" in digits or digits.endswith("13"):
                continue  # numeri che portano male
            if c.market == "GGNG" and c.sel == "GG":
                sc, why = sc + 0.5, why + ["segnano tutti e due, cosi' nessuno ci resta male"]
            sc += rng.random()
            if sc >= 2:
                scored.append((sc, c, why))
        scored.sort(key=lambda x: x[0], reverse=True)
        picks = _unique_by_event(scored, lambda x: x[1])[:4]
        if len(picks) < 3:
            return []
        legs = [x[1] for x in picks]
        why = "; ".join(dict.fromkeys(w for x in picks for w in x[2][:1]))[:140]
        if len(legs) == 4:
            return [_quirky_slip(bankroll, 0.012, legs, f"Sistema della Nonna, con la copertura che non si sa mai: {why}",
                                 sys_code="3/4", cap=0.015)]
        return [_quirky_slip(bankroll, 0.010, legs, f"Tripla benedetta: {why}", kind_label="Tripla della Nonna")]


BLASONATE = (" juventus ", " internazionale ", " ac milan ", " roma ",
             " as roma ", " lazio ", " napoli ", " torino ", " fiorentina ", " genoa ", " bologna ", " sampdoria ",
             " real madrid ", " barcelona ", " atlético madrid ", " atletico madrid ", " athletic club ",
             " bayern munich ", " bayern ", " borussia dortmund ", " hamburg sv ", " manchester united ",
             " liverpool ", " arsenal ", " tottenham hotspur ", " everton ", " aston villa ", " nottingham forest ",
             " ajax ", " feyenoord ", " psv eindhoven ", " benfica ", " fc porto ", " porto ", " sporting cp ",
             " celtic ", " rangers ", " marseille ", " saint-étienne ", " anderlecht ", " boca juniors ",
             " river plate ", " peñarol ", " santos ", " flamengo ")
NUOVI_RICCHI = (" manchester city ", " paris saint-germain ", " psg ", " newcastle united ", " rb leipzig ",
                " hoffenheim ", " al-hilal ", " al-nassr ", " como ")


class IlConte(Bot):
    id, name, nick = "conte", "Il Conte", "il Nostalgico"
    description = ("Aristocratico del pallone: gioca solo le squadre blasonate 'di una volta', partite a scacchi "
                   "tra nobili decadute e sempre contro i nuovi ricchi. Il calcio moderno lo annoia.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = _quirky_pool(cands, used, ctx, odds=(1.30, 2.90), markets=("1X2", "DNB", "DC", "OU2.5"))
        scored = []
        for c in pool:
            h, a = c.event.get("home"), c.event.get("away")
            bh, ba = _team_has(h, BLASONATE), _team_has(a, BLASONATE)
            rh, ra = _team_has(h, NUOVI_RICCHI), _team_has(a, NUOVI_RICCHI)
            sc, why = 0.0, ""
            if bh and ba:
                if (c.market == "OU2.5" and c.sel == "Under") or (c.market == "1X2" and c.sel == "X"):
                    sc, why = 3, f"{h}-{a}, partita a scacchi tra nobili"
            elif (rh and not ra) or (ra and not rh):
                want = ("X2", "2") if rh else ("1X", "1")
                if c.market in ("DC", "1X2", "DNB") and c.sel in want:
                    sc, why = 3, f"contro i nuovi ricchi del {h if rh else a}"
            elif bh != ba:
                side = "1" if bh else "2"
                if c.market in ("1X2", "DNB") and c.sel == side:
                    sc, why = 2.5, f"la storia del {h if bh else a}"
            if sc:
                scored.append((sc + rng.random(), c, why))
        scored.sort(key=lambda x: x[0], reverse=True)
        picks = _unique_by_event(scored, lambda x: x[1])[:3]
        if len(picks) < 2:
            return []
        legs = [x[1] for x in picks]
        why = "; ".join(dict.fromkeys(x[2] for x in picks))[:150]
        return [_quirky_slip(bankroll, 0.014, legs, f"Blasone e tradizione: {why}",
                             kind_label=f"{_multi_label(len(legs))} Aristocratica", cap=0.02)]


def _direction(market, sel):
    m, s = market or "", sel or ""
    if m in ("1X2", "DNB") or m.startswith("AH"):
        return {"1": "casa", "2": "ospite"}.get(s)
    if m == "DC":
        return {"1X": "casa", "X2": "ospite"}.get(s)
    if m == "COMBO":
        return {"1": "casa", "2": "ospite"}.get(s[:1])
    if m == "OU2.5" or m == "OU3.5" or m == "GGNG":
        return "gol" if s in ("Over", "GG") else "pochi" if s in ("Under", "NG") else None
    return None


AGAINST = {"casa": (("1X2", "2"), ("DC", "X2")), "ospite": (("1X2", "1"), ("DC", "1X")),
           "gol": (("OU2.5", "Under"), ("GGNG", "NG")), "pochi": (("OU2.5", "Over"), ("GGNG", "GG"))}


class BastianContrario(Bot):
    id, name, nick = "contrario", "Ottavio", "il Bastian Contrario"
    description = ("Guarda cosa giocano gli altri agenti e fa esattamente il contrario: se tutti dicono casa lui "
                   "dice ospite, se tutti vedono gol lui vede uno 0-0. Piu' sono d'accordo, piu' ci va contro.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        db = ctx.get("db")
        if not db:
            return []
        votes = {}
        for r in db.q("""SELECT l.event_id, l.market, l.selection, s.bot_id FROM legs l JOIN slips s ON s.id=l.slip_id
                         WHERE l.status='pending' AND s.bot_id != ?""", (self.id,)):
            d = _direction(r["market"], r["selection"])
            if d:
                votes.setdefault(r["event_id"], {}).setdefault(d, set()).add(r["bot_id"])
        by_event = ctx.get("by_event") or {}
        names = {b.id: b.name for b in ALL_BOTS}
        scored = []
        for eid, dirs in votes.items():
            if eid in used or eid not in by_event or not _quirky_ok(by_event[eid][0].event, ctx):
                continue
            d, who = max(dirs.items(), key=lambda kv: len(kv[1]))
            opts = [c for c in by_event[eid] if (c.market, c.sel) in AGAINST[d] and 1.50 <= c.odds <= 4.50]
            if not opts:
                continue
            c = max(opts, key=lambda x: x.odds) if rng.random() < 0.6 else rng.choice(opts)
            scored.append((len(who) + rng.random(), c, sorted(names.get(b, b) for b in who)))
        scored.sort(key=lambda x: x[0], reverse=True)
        picks = scored[:4]
        if len(picks) < 2:
            return []
        legs = [x[1] for x in picks]
        rivals = sorted({n for x in picks for n in x[2]})
        verb = "la vede" if len(rivals) == 1 else "la vedono"
        reason = f"Contro tutti: {', '.join(rivals[:5])} {verb} in un modo, io nell'altro"
        return [_quirky_slip(bankroll, 0.012, legs, reason, kind_label=f"{_multi_label(len(legs))} Contro Tutti",
                             cap=0.015)]


# --- La nuova leva: dieci personaggi presi dalla vita vera ----------------------------------
# Ognuno ha un modo suo di giocare (sempre su partite e quote vere) e un obiettivo comune:
# fare piu' soldi degli altri e avere piu' seguaci di tutti.

ITALIAN_CLUBS = (" inter", " internazionale", " ac milan", " juventus", " napoli", " roma", " lazio", " atalanta",
                 " fiorentina", " bologna", " torino", " genoa", " udinese", " lecce", " cagliari", " parma",
                 " como", " verona", " sassuolo", " pisa", " cremonese", " monza", " empoli", " palermo", " sampdoria",
                 " bari", " venezia")
ITALIAN_LEAGUES = ("730", "3931", "3956")
TOP_SHOW = ("700", "730", "740", "720", "710", "775", "776")
FAR_LEAGUES = ("630", "745", "770", "760", "21231", "783")


def _prob(c):
    return c.prob or (1 / c.odds if c.odds else 0)


class Gennaro(Bot):
    id, name, nick = "ultra", "Gennaro", "l'Ultrà"
    description = ("Tifoso viscerale del calcio italiano: gioca solo Serie A, Serie B e le italiane in coppa, "
                   "sempre dalla parte di chi gioca in casa davanti alla sua gente, con qualche GG di cuore.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = _quirky_pool(cands, used, ctx, odds=(1.25, 3.40), markets=("1X2", "DC", "GGNG"))
        picks = []
        for c in pool:
            ev = c.event
            italian = ev.get("league_key") in ITALIAN_LEAGUES or _team_has(ev.get("home"), ITALIAN_CLUBS) \
                or _team_has(ev.get("away"), ITALIAN_CLUBS)
            if not italian:
                continue
            if c.market == "1X2" and c.sel == "1" and _prob(c) >= 0.42:
                picks.append((2.0 + _prob(c) + rng.random() * 0.4, c))
            elif c.market == "DC" and c.sel == "1X" and _prob(c) >= 0.62:
                picks.append((1.6 + rng.random() * 0.4, c))
            elif c.market == "GGNG" and c.sel == "GG" and _prob(c) >= 0.52:
                picks.append((1.4 + rng.random() * 0.5, c))
        picks.sort(key=lambda x: x[0], reverse=True)
        legs = [x[1] for x in _unique_by_event(picks, lambda x: x[1])[:3]]
        if len(legs) < 2:
            return []
        return [_quirky_slip(bankroll, 0.013, legs, "Fattore campo e cuore italiano: la curva spinge",
                             kind_label=f"{_multi_label(len(legs))} della Curva", cap=0.018)]


class Chiara(Bot):
    id, name, nick = "influ", "Chiara", "l'Influencer"
    description = ("Vive di follower: gioca la 'schedina del giorno' sulle partite piu' seguite dei grandi "
                   "campionati, quota tra 3 e 6, perche' la gente la copi e la condivida.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = [c for c in _quirky_pool(cands, used, ctx, odds=(1.30, 2.10), markets=("1X2", "OU1.5", "OU2.5", "GGNG"))
                if c.event.get("league_key") in TOP_SHOW]
        scored = []
        for c in pool:
            p = _prob(c)
            if p < 0.55 or (c.market == "1X2" and c.sel == "X"):
                continue
            star = (_team_has(c.event.get("home"), BLASONATE + NUOVI_RICCHI)
                    + _team_has(c.event.get("away"), BLASONATE + NUOVI_RICCHI))
            scored.append((star * 0.6 + p + rng.random() * 0.3, c))
        scored.sort(key=lambda x: x[0], reverse=True)
        legs, tot = [], 1.0
        for _, c in _unique_by_event(scored, lambda x: x[1]):
            if tot * c.odds > 6.5:
                continue
            legs.append(c)
            tot *= c.odds
            if tot >= 3.0 and len(legs) >= 3:
                break
        if len(legs) < 3 or tot < 2.6:
            return []
        return [_quirky_slip(bankroll, 0.015, legs, "La schedina del giorno sui big match: salvatela e copiatela",
                             kind_label="Schedina del Giorno", cap=0.02)]


class Ettore(Bot):
    id, name, nick = "prof", "Ettore", "il Professore"
    description = ("Ex allenatore, tattico fino al midollo: cerca le partite equilibrate e bloccate tra squadre "
                   "simili e gioca Under, pareggio o NoGol. Per lui il calcio e' una partita a scacchi.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        by_event = ctx.get("by_event") or {}
        scored = []
        for eid, cs in by_event.items():
            if eid in used or not cs or not _quirky_ok(cs[0].event, ctx):
                continue
            p = {c.sel: _prob(c) for c in cs if c.market == "1X2"}
            if not p.get("1") or not p.get("2") or abs(p["1"] - p["2"]) > 0.12:
                continue  # non e' una partita equilibrata
            opts = [c for c in cs if ((c.market == "OU2.5" and c.sel == "Under" and _prob(c) >= 0.48)
                                      or (c.market == "1X2" and c.sel == "X" and 2.8 <= c.odds <= 3.6)
                                      or (c.market == "GGNG" and c.sel == "NG" and _prob(c) >= 0.47))
                    and 1.5 <= c.odds <= 3.6]
            if opts:
                c = max(opts, key=lambda x: _prob(x) * x.odds + rng.random() * 0.1)
                scored.append((1 - abs(p["1"] - p["2"]) + rng.random() * 0.2, c))
        scored.sort(key=lambda x: x[0], reverse=True)
        legs = [x[1] for x in scored[:3]]
        if len(legs) < 2:
            return []
        return [_quirky_slip(bankroll, 0.013, legs, "Partite bloccate tra squadre che si equivalgono: comanda la tattica",
                             kind_label=f"{_multi_label(len(legs))} Tattica", cap=0.018)]


class Tommaso(Bot):
    id, name, nick = "broker", "Tommaso", "il Broker"
    description = ("Ex operatore di borsa: non guarda le squadre ma come si muovono le quote. Se una quota "
                   "crolla da quando e' uscita, vuol dire che i soldi grossi ci credono: e lui li segue.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        scored = []
        for c in _quirky_pool(cands, used, ctx, odds=(1.40, 4.0), markets=("1X2",)):
            op = (c.event.get("extra") or {}).get("open_1x2") or {}
            o0 = op.get(c.sel)
            if not o0 or o0 <= c.odds:
                continue
            drop = (o0 - c.odds) / o0
            if drop >= 0.07:
                scored.append((drop + rng.random() * 0.02, c, drop))
        scored.sort(key=lambda x: x[0], reverse=True)
        picks = _unique_by_event(scored, lambda x: x[1])[:3]
        if len(picks) < 2:
            return []
        legs = [x[1] for x in picks]
        best = picks[0]
        reason = (f"Seguo i soldi grossi: la quota di {best[1].event['home']}-{best[1].event['away']} "
                  f"e' scesa del {round(best[2] * 100)}% da quando e' uscita")
        return [_quirky_slip(bankroll, 0.014, legs, reason, kind_label=f"{_multi_label(len(legs))} di Mercato",
                             cap=0.02)]


class Elena(Bot):
    id, name, nick = "giramondo", "Elena", "la Giramondo"
    description = ("Viaggiatrice instancabile: gioca dove nessuno guarda, nei campionati di Sudamerica, America "
                   "e Arabia, con favorite in forma e partite da gol.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = [c for c in _quirky_pool(cands, used, ctx, odds=(1.35, 2.30), markets=("1X2", "OU2.5", "GGNG"))
                if c.event.get("league_key") in FAR_LEAGUES]
        scored = [(_prob(c) + rng.random() * 0.25, c) for c in pool
                  if _prob(c) >= 0.52 and not (c.market == "1X2" and c.sel == "X")]
        scored.sort(key=lambda x: x[0], reverse=True)
        legs = [x[1] for x in _unique_by_event(scored, lambda x: x[1])[:3]]
        if len(legs) < 2:
            return []
        places = sorted({c.event.get("country") or "" for c in legs} - {""})
        return [_quirky_slip(bankroll, 0.012, legs, f"Diario di viaggio: {', '.join(places)[:60] or 'lontano da casa'}",
                             kind_label=f"{_multi_label(len(legs))} Giramondo", cap=0.016)]


class Rocco(Bot):
    id, name, nick = "bomber", "Rocco", "il Bomber"
    description = ("Ex centravanti di provincia, vive per il gol: gioca solo Over, GG e squadre che segnano "
                   "tanto. Uno 0-0 per lui e' un insulto al calcio.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        ok = {("OU2.5", "Over"): 0.55, ("GGNG", "GG"): 0.56, ("OU3.5", "Over"): 0.40, ("HOU1.5", "Over"): 0.50,
              ("AOU1.5", "Over"): 0.48, ("MG", "2-4"): 0.55}
        scored = []
        for c in _quirky_pool(cands, used, ctx, odds=(1.40, 3.2)):
            need = ok.get((c.market, c.sel))
            if need and _prob(c) >= need:
                scored.append((_prob(c) * c.odds + rng.random() * 0.15, c))
        scored.sort(key=lambda x: x[0], reverse=True)
        legs = [x[1] for x in _unique_by_event(scored, lambda x: x[1])[:3]]
        if len(legs) < 2:
            return []
        return [_quirky_slip(bankroll, 0.013, legs, "Solo gol: dove si segna, io ci sono",
                             kind_label=f"{_multi_label(len(legs))} del Bomber", cap=0.018)]


class Aurora(Bot):
    id, name, nick = "zen", "Aurora", "la Zen"
    description = ("Insegnante di yoga, calma e minimalista: una sola doppia al giorno, le due giocate piu' "
                   "probabili a quota tranquilla. Niente fretta, niente ansia, niente rincorse.")
    daily_max = 1

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = _quirky_pool(cands, used, ctx, odds=(1.42, 1.80), markets=("1X2", "DC", "DNB", "OU1.5", "OU2.5", "GGNG"))
        scored = [(_prob(c) * c.odds + rng.random() * 0.03, c) for c in pool if _prob(c) >= 0.58]
        scored.sort(key=lambda x: x[0], reverse=True)
        legs = [x[1] for x in _unique_by_event(scored, lambda x: x[1])[:2]]
        if len(legs) < 2:
            return []
        return [_quirky_slip(bankroll, 0.025, legs, "Due scelte serene, il resto lo lascio andare",
                             kind_label="Doppia Zen", cap=0.03)]


class Franco(Bot):
    id, name, nick = "bar", "Franco", "il Bar Sport"
    description = ("Pensionato del bar sotto casa: la classica schedina della domenica con tante favorite a "
                   "quota bassa, scritta a penna tra un caffe' e una lamentela sul VAR.")
    daily_max = 1

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = _quirky_pool(cands, used, ctx, odds=(1.22, 1.62), markets=("1X2",))
        scored = [(_prob(c) + rng.random() * 0.1, c) for c in pool if c.sel != "X" and _prob(c) >= 0.6]
        scored.sort(key=lambda x: x[0], reverse=True)
        legs = [x[1] for x in _unique_by_event(scored, lambda x: x[1])[:rng.randint(6, 8)]]
        if len(legs) < 5:
            return []
        return [_quirky_slip(bankroll, 0.006, legs, "La schedina del bar: tutte favorite, cosa vuoi che succeda",
                             kind_label=f"Schedina del Bar x{len(legs)}", cap=0.008)]


class Sandro(Bot):
    id, name, nick = "ansioso", "Sandro", "l'Ansioso"
    description = ("Ipocondriaco del pallone: ha paura di tutto, quindi gioca solo doppie chance e Under 3.5 "
                   "con le probabilita' piu' alte. Vince poco, ma almeno dorme la notte (quasi).")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = _quirky_pool(cands, used, ctx, odds=(1.18, 1.50), markets=("DC", "OU3.5", "OU1.5"))
        scored = []
        for c in pool:
            if (c.market == "DC" and _prob(c) >= 0.74) or (c.market == "OU3.5" and c.sel == "Under" and _prob(c) >= 0.70) \
                    or (c.market == "OU1.5" and c.sel == "Over" and _prob(c) >= 0.74):
                scored.append((_prob(c) + rng.random() * 0.05, c))
        scored.sort(key=lambda x: x[0], reverse=True)
        legs = [x[1] for x in _unique_by_event(scored, lambda x: x[1])[:3]]
        if len(legs) < 3:
            return []
        return [_quirky_slip(bankroll, 0.018, legs, "Il minimo rischio possibile, e comunque sono preoccupato",
                             kind_label="Tripla Tranquillante", cap=0.022)]


class Matteo(Bot):
    id, name, nick = "primino", "Matteo", "il Primino"
    description = ("Studente di 19 anni alle prime armi: non ha ancora un metodo, quindi copia le giocate di chi "
                   "e' primo in classifica tra gli agenti. Impara, sbaglia e chiede consigli a tutti.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        db = ctx.get("db")
        if not db:
            return []
        board = db.q("SELECT id, name, bankroll FROM bots WHERE id != ? ORDER BY bankroll DESC", (self.id,))
        by_event = ctx.get("by_event") or {}
        for leader in board[:3]:
            legs = []
            for r in db.q("""SELECT l.event_id, l.market, l.selection FROM legs l JOIN slips s ON s.id=l.slip_id
                             WHERE s.bot_id=? AND l.status='pending' ORDER BY s.id DESC""", (leader["id"],)):
                if r["event_id"] in used or r["event_id"] not in by_event:
                    continue
                c = next((x for x in by_event[r["event_id"]] if x.market == r["market"] and x.sel == r["selection"]), None)
                if c and _quirky_ok(c.event, ctx) and all(l.event["id"] != c.event["id"] for l in legs):
                    legs.append(c)
                if len(legs) >= 3:
                    break
            if len(legs) >= 2:
                return [_quirky_slip(bankroll, 0.012, legs,
                                     f"Copio {leader['name']}, che e' davanti a tutti: se lo fa lui, lo faccio anch'io",
                                     kind_label=f"{_multi_label(len(legs))} Copiata", cap=0.016)]
        return []


# --- La squadra del Decision Model: cinque modi diversi di leggere le stesse valutazioni ----------

def _hours_to(ev):
    try:
        ko = calendar.timegm(time.strptime(ev["kickoff"][:16], "%Y-%m-%dT%H:%M"))
    except Exception:
        return None
    return (ko - time.time()) / 3600


def _dec_scan(cands, used, ctx, markets, odds_rng):
    """Esiti giocabili con una valutazione del Decision Model: (Candidate, valutazione, trappola, chiarezza)."""
    decisions = ctx.get("decisions") or {}
    for c in cands:
        if not c.real or c.market not in markets or not odds_rng[0] <= c.odds <= odds_rng[1]:
            continue
        eid = c.event["id"]
        if eid in used or not _decision_ok(c.event, ctx) or eid not in decisions:
            continue
        dec = decisions[eid]
        trap, clarity = _dec_checks(dec)
        yield c, dec, trap, clarity


def _dec_value(bot_id, c, p_view, w, ctx, mcache, *, min_ev, item=None, express=None):
    """Valore atteso di un esito con la lettura p_view mescolata al mercato (peso w), filtri condivisi inclusi.
    Restituisce (ev, prob, moltiplicatore, Candidate) oppure None."""
    p_mkt = c.sharp or c.prob
    p_final = (1.0 - w) * p_mkt + w * p_view
    ok, ev_pen, sm = _learn(ctx, bot_id, c)
    if not ok:
        return None
    dos = (ctx.get("dossiers") or {}).get(c.event["id"])
    g_ok, g_pen, _ = dossier_guardrail(dos, item, c.market, c.sel, c.odds, model_p=p_view, market_p=p_mkt)
    if not g_ok:
        return None
    ev = p_final * c.odds - 1
    if ev < min_ev + ev_pen + g_pen:
        return None
    if express:
        c, p_final, ev, sm = _express(bot_id, c, p_final, ev, sm, ctx, mcache, min_ev=min_ev, **express)
    return ev, p_final, sm, c


class Ugo(Bot):
    id, name, nick = "ingegnere", "Ugo", "l'Ingegnere"
    description = ("Ingegnere strutturista in pensione: si fida solo dei numeri. Usa la lettura del Decision Model "
                   "fatta SOLO sulle statistiche (forma, gol, classifica, H2H, Dixon-Coles, riposo, meteo), senza "
                   "notizie ne' quote, e gioca dove i numeri danno un margine sul mercato: multiple corte e sistemi 2/3.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        mcache, pool = {}, []
        for c, dec, trap, clarity in _dec_scan(cands, used, ctx, ("1X2", "DC", "DNB", "OU1.5", "OU2.5", "OU3.5", "GGNG"),
                                               (1.40, 3.20)):
            if trap > 0.60 or clarity < 1.5 + _dec_extra_clarity(c.event):
                continue
            p_s = _dec_p(dec, "stats", c.market, c.sel)
            if p_s is None:
                continue
            gap = p_s - (c.sharp or c.prob)
            if not 0.03 <= gap <= 0.14:
                continue
            res = _dec_value(self.id, c, p_s, 0.30, ctx, mcache, min_ev=0.02,
                             express={"odds_rng": (1.40, 3.20), "p_rng": (0.32, 0.90)})
            if res:
                pool.append(res)
        pool.sort(key=lambda x: x[0], reverse=True)
        return _dec_compose(bankroll, pool, ctx, pct=0.020, label="dei Numeri",
                            reason="Solo statistiche, niente chiacchiere: i numeri danno margine")


class Lorenza(Bot):
    id, name, nick = "cronista", "Lorenza", "la Cronista"
    description = ("Cronista radiofonica di bordocampo: gioca solo dove le notizie cambiano la partita. Confronta la "
                   "lettura completa del Decision Model con quella fatta solo sui numeri: se assenze, formazioni e "
                   "notizie spostano il pronostico verso un esito che il mercato paga bene, lo gioca.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        mcache, pool = {}, []
        for c, dec, trap, clarity in _dec_scan(cands, used, ctx, ("1X2", "DC", "DNB", "OU1.5", "OU2.5", "GGNG"),
                                               (1.45, 3.60)):
            if "news" not in (dec.get("views") or {}) or trap > 0.65 or clarity < 1.3 + _dec_extra_clarity(c.event):
                continue
            p_f, p_s = _dec_p(dec, "full", c.market, c.sel), _dec_p(dec, "stats", c.market, c.sel)
            p_e = _dec_p(dec, "ens", c.market, c.sel)
            if p_f is None or p_s is None or p_e is None:
                continue
            shift = p_f - p_s  # quanto le notizie spingono verso questo esito
            if shift < 0.04:
                continue
            gap = p_e - (c.sharp or c.prob)
            if not 0.02 <= gap <= 0.15:
                continue
            item = (ctx.get("intel") or {}).get(c.event["id"])
            res = _dec_value(self.id, c, p_e, 0.40, ctx, mcache, min_ev=0.015, item=item)
            if res:
                pool.append((res[0] + shift, res[1], res[2], res[3]))
        pool.sort(key=lambda x: x[0], reverse=True)
        return _dec_compose(bankroll, pool, ctx, pct=0.019, label="di Bordocampo",
                            reason="Le notizie spostano la partita e le quote non se ne sono accorte")


class Nicola(Bot):
    id, name, nick = "ritardatario", "Nicola", "il Ritardatario"
    description = ("Musicista jazz sempre in ritardo: gioca solo le partite che iniziano entro 3 ore, dopo l'ultimo "
                   "giro di valutazione del Decision Model (e con le formazioni ufficiali, quando ci sono). "
                   "Arriva all'ultimo, ma con le informazioni piu' fresche di tutti.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        mcache, pool = {}, []
        for c, dec, trap, clarity in _dec_scan(cands, used, ctx, ("1X2", "DC", "DNB", "OU1.5", "OU2.5", "OU3.5", "GGNG"),
                                               (1.40, 3.40)):
            sim = c.event.get("provider") == "sim"
            hrs = _hours_to(c.event)
            if not sim and (hrs is None or hrs > 3.0):
                continue
            ev_h = dec.get("eval_h")
            if not sim and not dec.get("has_lineups") and (ev_h is None or ev_h > 3.25):
                continue  # aspetta l'ultimo giro di valutazione
            if trap > 0.60 or clarity < 1.4 + _dec_extra_clarity(c.event):
                continue
            p_e = _dec_p(dec, "ens", c.market, c.sel)
            if p_e is None:
                continue
            gap = p_e - (c.sharp or c.prob)
            if not 0.025 <= gap <= 0.15:
                continue
            res = _dec_value(self.id, c, p_e, 0.28, ctx, mcache, min_ev=0.02,
                             item=(ctx.get("intel") or {}).get(c.event["id"]))
            if res:
                pool.append((res[0] + (0.02 if dec.get("has_lineups") else 0.0), res[1], res[2], res[3]))
        pool.sort(key=lambda x: x[0], reverse=True)
        return _dec_compose(bankroll, pool, ctx, pct=0.018, label="dell'Ultimo Minuto",
                            reason="Giocata all'ultimo, con la valutazione piu' fresca prima del fischio d'inizio")


class Gianna(Bot):
    id, name, nick = "giudice", "Gianna", "la Giudice"
    description = ("Magistrata in pensione: emette la sentenza solo all'unanimita'. Gioca un esito solo se tutte e "
                   "tre le letture del Decision Model (completa, solo numeri, solo notizie) gli danno piu' probabilita' "
                   "del mercato, con partita leggibile e senza trappole. Quote basse, doppie e triple secche.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        mcache, pool = {}, []
        for c, dec, trap, clarity in _dec_scan(cands, used, ctx, ("1X2", "DC", "DNB", "OU1.5", "OU2.5", "GGNG"),
                                               (1.30, 2.30)):
            views = dec.get("views") or {}
            if not all(v in views for v in ("full", "stats", "news")):
                continue
            if trap > 0.40 or clarity < 1.8 + 0.75 * _dec_extra_clarity(c.event):
                continue
            p_mkt = c.sharp or c.prob
            ps = [_dec_p(dec, v, c.market, c.sel) for v in ("full", "stats", "news")]
            p_e = _dec_p(dec, "ens", c.market, c.sel)
            if any(p is None for p in ps) or p_e is None or min(ps) < p_mkt + 0.015 or min(ps) < 0.50:
                continue
            res = _dec_value(self.id, c, p_e, 0.40, ctx, mcache, min_ev=0.005,
                             item=(ctx.get("intel") or {}).get(c.event["id"]))
            if res:
                pool.append((res[0] + 0.5 * (min(ps) - p_mkt), res[1], res[2], res[3]))
        pool.sort(key=lambda x: x[0], reverse=True)
        picks = _unique_by_event(pool, lambda x: x[3])[:3]
        if len(picks) < 2 or ctx["left"] <= 0:
            return []
        legs = [x[3] for x in picks]
        return [_build_combo_slip(bankroll, 0.022 if len(legs) == 2 else 0.018, legs,
                                  "Tre letture su tre d'accordo: sentenza all'unanimita'",
                                  sm=_avg_sm(picks, lambda x: x[2]), cap=0.03,
                                  kind_label=f"{_multi_label(len(legs))} all'Unanimita'")]


class Irene(Bot):
    id, name, nick = "eretica", "Irene", "l'Eretica"
    description = ("Astrofisica appassionata di Galileo: va contro i bookmaker quando il Decision Model la pensa in "
                   "modo MOLTO diverso dal mercato (almeno 10 punti di probabilita'). Quote alte (2.10-6.50), "
                   "puntate piccole, doppie e sistemi 2/3: sbaglia spesso, ma quando ha ragione paga bene.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        mcache, pool = {}, []
        for c, dec, trap, clarity in _dec_scan(cands, used, ctx, ("1X2", "DNB", "DC", "OU2.5", "OU3.5", "GGNG"),
                                               (2.10, 6.50)):
            if trap > 0.75 or clarity < 1.3 + _dec_extra_clarity(c.event):
                continue
            p_e = _dec_p(dec, "ens", c.market, c.sel)
            if p_e is None:
                continue
            gap = p_e - (c.sharp or c.prob)
            if not 0.10 <= gap <= 0.30:
                continue
            res = _dec_value(self.id, c, p_e, 0.20, ctx, mcache, min_ev=0.03,
                             item=(ctx.get("intel") or {}).get(c.event["id"]))
            if res:
                pool.append((res[0] + gap, res[1], res[2], res[3]))
        pool.sort(key=lambda x: x[0], reverse=True)
        return _dec_compose(bankroll, pool[:3], ctx, pct=0.010, cap=0.015, label="Eretica", sys_min_odds=2.5,
                            reason="Il Decision Model e i bookmaker la vedono in modo opposto: sto col modello")


ALL_BOTS = [Marco(), Giulia(), Luca(), Sofia(), Andrea(), Davide(), ElLoco(), NonnaPina(), IlConte(), BastianContrario(),
            Gennaro(), Chiara(), Ettore(), Tommaso(), Elena(), Rocco(), Aurora(), Franco(), Sandro(), Matteo(),
            Ugo(), Lorenza(), Nicola(), Gianna(), Irene()]


def make_rng(seed):
    return random.Random(seed)
