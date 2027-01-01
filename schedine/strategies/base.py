"""Basi comuni: candidati, quote, puntate, modello delle probabilita' e la classe Bot."""
import math
import time
import zlib

from .. import systems
from ..dossier import CORE_LEAGUES, dossier_guardrail
from ..markets import EST_BOOK, consensus_probabilities, is_exclusive, market_probabilities, power_novig


SHARP_BOOKS = ("Pinnacle",)
DK = "DraftKings"   # quote ESPN in tempo reale (le altre sono una fotografia giornaliera)


def _sharp_probs(sels, mkt=""):
    """Probabilita' 'giuste' di un mercato dai bookmaker sharp (Pinnacle, poi exchange) con power method."""
    names = list(sels)
    from ..markets import MARKETS
    expected_n = len(MARKETS[mkt].sels) if mkt in MARKETS else (3 if mkt in ("1X2", "DC", "HT1X2") else 2)
    if len(names) < expected_n:
        return None, None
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
            sharp, src = _sharp_probs(sels, mkt) if is_exclusive(mkt) and len(sels) > 1 else (None, None)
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


TRIS_MIN_ODDS = 1.75  # quota media da cui, in un sistema 2/3, due esiti giusti su tre ripagano la puntata


def _short_group(items, get_cand):
    """Le tre selezioni migliori se bastano per un sistema 2/3, altrimenti le prime due."""
    grp = list(items[:3])
    if len(grp) == 3 and sum(get_cand(x).odds for x in grp) / 3 >= TRIS_MIN_ODDS:
        return grp
    return grp[:2]


def _short_combo(bankroll, pct, items, get_cand, get_sm, reason, label, cap=0.026):
    """Le migliori due o tre selezioni di un agente che ragiona sui numeri: sistema 2/3 se le quote lo ripagano,
    altrimenti la doppia delle due migliori. Niente triple secche: ogni gamba in piu' paga di nuovo il margine del
    bookmaker (al 22/12/2026: triple -33% su 374 schedine, doppie -17% su 330, sistemi da tre partite in attivo)."""
    grp = _short_group(items, get_cand)
    legs, sm = [get_cand(x) for x in grp], _avg_sm(grp, get_sm)
    if len(legs) == 3:
        return _build_combo_slip(bankroll, pct, legs, reason, sys_code="2/3", sm=sm, cap=cap)
    return _build_combo_slip(bankroll, pct * 0.85, legs, reason, sm=sm, cap=cap, kind_label=f"Doppia {label}")


class Bot:
    id = name = nick = description = ""
    daily_max = 3
    sports = ("soccer",)

    def make_slips(self, cands, bankroll, rng, used, ctx):
        """Restituisce una lista di (puntata, [Candidate, ...], nota, system_spec_or_None)."""
        raise NotImplementedError


def _gatekeep(items, get_cand, ctx, max_new_calls=8):
    """Filtra i migliori candidati: prima il veto dell'Esperto (esperto.py), poi il Gatekeeper rapido di Gemini
    Decision 2 (cache 3h condivisa). In modalita' sim o senza chiave API restituisce la lista invariata (fail-open)."""
    if not items or not ctx:
        return items
    db = ctx.get("db")
    if db is None or not ctx.get("has_gemini"):
        return items
    first = get_cand(items[0])
    if first.event.get("provider") == "sim":
        return items
    from ..esperto import veto
    items = [x for x in items if not veto(get_cand(x), ctx)]
    if not items:
        return items
    try:
        from .. import decision_agent
        cands = [get_cand(x) for x in items]
        kept_cands, _rej = decision_agent.verify_slip_legs(
            db, cands, dossiers=ctx.get("dossiers"), intel_map=ctx.get("intel"),
            cfg=ctx.get("cfg"), max_new_calls=max_new_calls, deadline=ctx.get("deadline"),
        )
        kept_ids = {(c.event["id"], c.market, c.sel) for c in kept_cands}
        return [x for x in items if (get_cand(x).event["id"], get_cand(x).market, get_cand(x).sel) in kept_ids]
    except Exception as e:
        print(f"[gatekeeper] controllo saltato: {type(e).__name__}: {e}")
        return items


def news_adj(c, ctx):
    """Correzione della probabilita' dovuta a notizie e social (analisi di Gemini), e la sua sintesi."""
    from ..intel import news_delta
    item = (ctx.get("intel") or {}).get(c.event["id"])
    if not item:
        return 0.0, None
    scale = (ctx.get("intel_cal") or {}).get("scale", 1.0)
    d = news_delta(c.event, item, ctx.setdefault("news_cache", {}), scale=scale).get(c.market, {}).get(c.sel, 0.0)
    return d, item


# Prezzo minimo per gli agenti che ragionano sui numeri: quanto la quota puo' stare sotto il prezzo giusto (bookmaker
# sharp o media senza margine). Sulle 3.346 selezioni refertate al 22/12/2026 solo chi pretendeva un prezzo giusto
# (Marco, Bruno, Vera) ha battuto la quota di chiusura; gli altri pagavano il margine del bookmaker a ogni giocata
# (valore medio -2/-7%) e sulle quote stimate anche di piu'. I personaggi giocano col carattere: per loro il limite
# e' largo e sta in stravaganti._quirky_pool.
PRICE_FLOOR = {"favoriti": -0.010, "goal": -0.010, "caos": -0.015, "ia": -0.040, "decision": -0.005,
               "ingegnere": -0.010, "cronista": -0.010, "ritardatario": -0.010, "giudice": -0.010, "eretica": -0.010,
               "basket": -0.025, "tennis": -0.025, "multisport": -0.020}


def price_value(c):
    """Valore della quota rispetto al prezzo giusto di mercato: 0 = quota giusta, -0.05 = si paga il 5% di margine."""
    return (c.sharp or c.prob) * c.odds - 1.0


def price_ok(bot_id, c):
    floor = PRICE_FLOOR.get(bot_id)
    return floor is None or c.event.get("provider") == "sim" or price_value(c) >= floor


def odds_age(c, ctx):
    """Ore da quando sono state scaricate le quote dei bookmaker europei di questa partita."""
    age = (c.event.get("extra") or {}).get("oa_age_h")
    return float(ctx.get("oa_age_h", 99) if age is None else age)


def _learn(ctx, bot_id, c):
    if not price_ok(bot_id, c):
        return False, 0.0, 1.0
    prof = (ctx.get("profiles") or {}).get(bot_id)
    if not prof:
        return True, 0.0, 1.0
    ok, ev_pen, mult, _ = prof.evaluate(c)
    return ok, ev_pen, mult


def _has_real_odds(ev, ctx):
    """True se almeno un bookmaker vero quota il mercato principale (1X2/ML/OU/AH) della partita."""
    cache = ctx.setdefault("_real_odds", {})
    eid = ev["id"]
    if eid not in cache:
        odds = ev.get("odds") or {}
        sp = ev.get("sport") or (ev.get("extra") or {}).get("sport") or "soccer"
        if sp in ("basketball", "tennis"):
            cache[eid] = any(
                set(books) - {EST_BOOK}
                for mkt, sels in odds.items()
                if mkt == "ML" or mkt.startswith(("AH", "OU"))
                for books in (sels or {}).values()
                if isinstance(books, dict)
            )
        else:
            cache[eid] = any(
                set(books) - {EST_BOOK}
                for mkt in ("1X2", "OU2.5", "OU1.5", "OU3.5")
                for books in (odds.get(mkt) or {}).values()
                if isinstance(books, dict)
            )
    return cache[eid]


def _eligible_event(ev, ctx):
    """True se la partita ha un Dossier e: nelle Core League calcio anche Intel (se Gemini e' attivo);
    per basket/tennis serve il Dossier (e quote vere su NBA/NCAAB/ATP/WTA quando disponibili); negli altri
    campionati calcio servono quote vere di bookmaker."""
    if ev.get("provider") == "sim":
        return True
    eid = ev["id"]
    if eid not in (ctx.get("dossiers") or {}):
        return False
    sp = ev.get("sport") or (ev.get("extra") or {}).get("sport") or "soccer"
    if sp in ("basketball", "tennis"):
        return True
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
            rho, ht_share = ratings.league_params(c.event.get("league_key")) if hasattr(ratings, "league_params") else (-0.08, 0.45)
            probs = market_probabilities(*lam, ht_share=ht_share, rho=rho)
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
    ht_sh = ex.get("ht_share", 0.45)
    rho_v = ex.get("rho", -0.08)
    p0 = (market_probabilities(lh, la, ht_share=ht_sh, rho=rho_v).get(c.market) or {}).get(c.sel)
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
        probs = market_probabilities(l_h, l_a, ht_share=ht_sh, rho=rho_v)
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
        p = market_probabilities(*lam(mid), ht_share=ht_sh, rho=rho_v)[c.market][c.sel]
        if (p < target) == (sgn > 0):
            lo = mid
        else:
            hi = mid
    cache[key] = _with_scorers(*lam((lo + hi) / 2))
    return cache[key]


def record_market_use(ctx, bot_id, legs):
    """Registra le famiglie di mercato effettivamente scelte da un bot dopo la selezione finale."""
    run_all = ctx.setdefault("_mkt_run", {})
    run = run_all.setdefault(bot_id, {})
    for c in legs or ():
        fam = mkt_family(c.market)
        run[fam] = run.get(fam, 0) + 1


commit_express_run = record_market_use


def _family_penalty(ctx, bot_id, market):
    """Spinge a ruotare i mercati: penalizza moderatamente le famiglie gia' giocate spesso (tetto 0.03)."""
    hist = ctx.setdefault("_mkt_hist", {})
    if bot_id not in hist:
        cnt = {}
        db = ctx.get("db")
        if db is not None:
            try:
                for r in db.q("""SELECT l.market FROM legs l JOIN slips s ON s.id=l.slip_id
                                 WHERE s.bot_id=? AND datetime(s.created_at) >= datetime('now', '-5 days')""", (bot_id,)):
                    f = mkt_family(r["market"])
                    cnt[f] = cnt.get(f, 0) + 1
            except Exception:
                cnt = {}
        hist[bot_id] = cnt
    cnt = hist[bot_id]
    run_all = ctx.setdefault("_mkt_run", {})
    run = run_all.get(bot_id) if isinstance(run_all.get(bot_id), dict) else {}
    ctx.setdefault("_day", time.strftime("%Y-%m-%d"))
    fam = mkt_family(market)
    tot = sum(cnt.values())
    share = cnt.get(fam, 0) / tot if tot >= 4 else 0.0
    jitter = (zlib.crc32(f"{bot_id}|{market}|{ctx.get('_day', '')}".encode()) % 1000) / 1000 * 0.008
    return min(0.03, 0.02 * share + 0.01 * run.get(fam, 0) + jitter)


def _express(bot_id, c, p, ev, sm, ctx, mcache, *, odds_rng, p_rng, min_ev, exclude=(), max_ratio=1.3,
             align=0.01, min_delta=0.008, p_weight=0.0, commit=False, real_only=False):
    """Sceglie il mercato con cui giocare la stessa lettura della partita.

    c, p, ev, sm: la selezione trovata dal portafoglio sul mercato principale. Restituisce
    (selezione, probabilita', valore atteso, moltiplicatore puntata) sul mercato scelto,
    che puo' essere quello di partenza se nessun altro lo esprime meglio.
    Non muta ctx['_mkt_run'] durante la valutazione (commit=False di default): chiamare
    record_market_use(ctx, bot_id, legs) una volta scelte le selezioni finali."""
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
            if real_only and not a.real:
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
    if commit:
        record_market_use(ctx, bot_id, (best[1],))
    return best[1], best[2], best[3], best[4]
