"""I 5 portafogli: cinque persone, cinque strategie, ognuna con il suo saldo virtuale.
Tutti usano l'analisi di notizie e social (intel.py) oltre a quote e statistiche.

Per ogni esito il programma conosce:
  odds   = la quota migliore disponibile e chi la offre (book)
  books  = tutte le quote dei bookmaker per quell'esito
  prob   = probabilita' "di mercato": media dei bookmaker senza margine
  sharp  = probabilita' secondo i bookmaker piu' precisi (Pinnacle, exchange), se disponibili
  real   = True se la quota e' di un bookmaker vero, False se e' una stima del modello
"""
import random

from .markets import EST_BOOK, consensus_probabilities, is_exclusive, market_probabilities

SHARP_BOOKS = ("Pinnacle",)
DK = "DraftKings"   # quote ESPN in tempo reale (le altre sono una fotografia giornaliera)


def _sharp_probs(sels):
    """Probabilita' 'giuste' di un mercato dai bookmaker sharp (Pinnacle, poi exchange)."""
    names = list(sels)
    for group in (SHARP_BOOKS, None):
        books = [b for b in set().union(*[set(v) for v in sels.values()])
                 if (b in group if group else "(exchange)" in b)]
        probs = []
        for b in books:
            prices = [sels[s].get(b) for s in names]
            if all(prices):
                tot = sum(1 / p for p in prices)
                probs.append({s: (1 / p) / tot for s, p in zip(names, prices)})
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


def _distinct(cands, n, used=()):
    seen, out = set(used), []
    for c in cands:
        eid = c.event["id"]
        if eid in seen:
            continue
        seen.add(eid)
        out.append(c)
        if len(out) == n:
            break
    return out


def _round_stake(x):
    return max(1.0, round(x * 2) / 2)


class Bot:
    id = name = nick = description = ""
    daily_max = 10

    def make_slips(self, cands, bankroll, rng, used, ctx):
        """Restituisce una lista di (puntata, [Candidate, ...], nota)."""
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


def _news_note(item, d):
    if not item or abs(d) < 0.005:
        return ""
    return f" Notizie: {item.get('sintesi', '')} ({d * 100:+.1f} punti)."


def _surebets(cands, bankroll, used, left):
    """Combinazioni di quote di bookmaker diversi che garantiscono un guadagno."""
    groups = {}
    for c in cands:
        if c.real and is_exclusive(c.market) and c.event["id"] not in used:
            groups.setdefault((c.event["id"], c.market), []).append(c)
    arbs = []
    for (eid, mkt), cs in groups.items():
        n_sels = len(cs[0].event["odds"].get(mkt, {}))
        if len(cs) != n_sels or n_sels < 2:
            continue
        picks = []
        for c in cs:  # stessa fotografia di quote: niente DraftKings in tempo reale
            price, book = c.best(exclude=(DK,))
            if not price:
                break
            picks.append((c, price, book))
        if len(picks) != n_sels:
            continue
        s = sum(1 / p for _, p, _ in picks)
        if s < 0.99:
            arbs.append((s, picks))
    arbs.sort(key=lambda x: x[0])
    out, seen = [], set()
    for s, picks in arbs:
        eid = picks[0][0].event["id"]
        if eid in seen or len(out) + len(picks) > left:
            continue
        need = s * max(p for _, p, _ in picks) * 1.01  # ogni puntata almeno 1 euro
        total = max(min(bankroll * 0.05, 100.0), need)
        if total > bankroll * 0.10:
            continue
        seen.add(eid)
        gain = (1 / s - 1) * 100
        desc = " / ".join(f"{x.sel}@{p:.2f} {b}" for x, p, b in picks)
        for c, price, book in picks:
            out.append((round(total * (1 / price) / s, 2), [c.priced(price, book)],
                        f"Surebet {c.market}: guadagno garantito {gain:+.2f}% ({desc})."))
    return out


class Marco(Bot):
    id, name, nick = "value", "Marco", "lo Sharp"
    description = ("Gioca come i professionisti: parte dal prezzo 'giusto' dei bookmaker più precisi (Pinnacle ed "
                   "exchange), lo corregge con le notizie dell'ultima ora e scommette solo se un altro bookmaker paga "
                   "almeno il 2,5% in più. Prende anche le surebet. Singole, 1/4 di Kelly (max 2% del saldo).")
    daily_max = 15

    def make_slips(self, cands, bankroll, rng, used, ctx):
        age = ctx.get("oa_age_h", 99)
        if age > 18:  # fotografia delle quote troppo vecchia: non si fida
            return []
        out = _surebets(cands, bankroll, used, ctx["left"]) if age <= 8 else []
        seen = set(used) | {legs[0].event["id"] for _, legs, _ in out}
        pool = []
        for c in cands:
            if not c.sharp or c.market.startswith("HT") or c.event["id"] in seen:
                continue
            price, book = c.best(exclude=SHARP_BOOKS + (DK,))
            if not price or not 1.30 <= price <= 5.50:
                continue
            ok, ev_pen, sm = _learn(ctx, self.id, c.priced(price, book))
            if not ok:
                continue
            d, item = news_adj(c, ctx)
            if age > 8 and d < 0.015:
                continue
            p = c.sharp + d
            ev = p * price - 1
            if ev >= (0.035 if age > 8 else 0.025) + ev_pen and p >= 0.10:
                pool.append((ev, p, d, item, price, book, sm, c))
        pool.sort(key=lambda x: x[0], reverse=True)
        for ev, p, d, item, price, book, sm, c in pool:
            if c.event["id"] in seen or len(out) >= ctx["left"]:
                continue
            seen.add(c.event["id"])
            kelly = ev / (price - 1)
            out.append((_round_stake(bankroll * min(0.02, 0.25 * kelly) * sm), [c.priced(price, book)],
                        f"Quota {price:.2f} su {book}: {ev * 100:+.1f}% di valore rispetto al prezzo giusto di "
                        f"{c.sharp_src} ({1 / c.sharp:.2f}).{_news_note(item, d)}"))
        return out


class Giulia(Bot):
    id, name, nick = "favoriti", "Giulia", "la Prudente"
    description = ("Singole sulle favorite (58-84%) solo se notizie e social sono a loro favore o neutri: scarta "
                   "le favorite con assenze o problemi e adatta le puntate dallo storico. Sceglie il bookmaker "
                   "che paga di più. Puntata base 1,5% del saldo, max 4 al giorno.")
    daily_max = 4

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = []
        for c in cands:
            if not c.real or c.market not in ("1X2", "DNB", "OU2.5"):
                continue
            ok, ev_pen, sm = _learn(ctx, self.id, c)
            if not ok:
                continue
            d, item = news_adj(c, ctx)
            if d < -0.005:
                continue  # notizie negative: meglio lasciar perdere
            p = (c.sharp or c.prob) + d
            lo_p = 0.62 if c.market == "OU2.5" else 0.58
            ev = p * c.odds - 1
            if lo_p <= p <= 0.84 and ev >= -0.01 + ev_pen:
                pool.append((ev + (0.01 if item else 0), p, d, item, sm, c))
        pool.sort(key=lambda x: (x[0], x[1]), reverse=True)
        out, seen = [], set(used)
        for ev, p, d, item, sm, c in pool:
            if c.event["id"] in seen or len(out) >= ctx["left"]:
                continue
            seen.add(c.event["id"])
            out.append((_round_stake(bankroll * 0.015 * sm), [c],
                        f"Favorita al {p * 100:.0f}%, quota migliore {c.odds:.2f} su {c.book}.{_news_note(item, d)}"))
        return out


class Luca(Bot):
    id, name, nick = "goal", "Luca", "il Matematico"
    description = ("Modello statistico (Poisson pesato su 8 mesi di risultati reali, 100+ gare per campionato) "
                   "corretto con le notizie e calibrato sullo storico. Gioca su mercati principali (quote 1.50-3.40) "
                   "quando vede 3,5-12 punti di valore rispetto al mercato. Singole, 1/8 di Kelly (max 1,5%).")
    daily_max = 8

    def make_slips(self, cands, bankroll, rng, used, ctx):
        ratings = ctx.get("ratings")
        if not ratings:
            return []
        model_cache, pool = {}, []
        for c in cands:
            if not c.real or c.market not in ("1X2", "DNB", "OU1.5", "OU2.5", "OU3.5") or not 1.50 <= c.odds <= 3.40:
                continue
            fit = ratings.leagues.get(c.event.get("league_key"))
            if not fit or fit["n"] < 100:
                continue
            ok, ev_pen, sm = _learn(ctx, self.id, c)
            if not ok:
                continue
            eid = c.event["id"]
            if eid not in model_cache:
                lam = ratings.predict(c.event)
                model_cache[eid] = market_probabilities(*lam) if lam else None
            mp = model_cache[eid] and model_cache[eid].get(c.market, {}).get(c.sel)
            if mp is None:
                continue
            market_p = c.sharp or c.prob
            d, item = news_adj(c, ctx)
            if c.odds > 2.60 and d < 0:
                continue
            gap = mp - market_p
            if not 0.035 <= gap <= 0.12:   # oltre 12 punti di differenza e' quasi sempre un errore del modello
                continue
            p = 0.78 * market_p + 0.22 * mp + d
            ev = p * c.odds - 1
            if ev >= 0.025 + ev_pen and d > -0.01:
                pool.append((ev, p, mp, market_p, d, item, sm, c))
        pool.sort(key=lambda x: x[0], reverse=True)
        out, seen = [], set(used)
        for ev, p, mp, market_p, d, item, sm, c in pool:
            if c.event["id"] in seen or len(out) >= ctx["left"]:
                continue
            seen.add(c.event["id"])
            kelly = ev / (c.odds - 1)
            out.append((_round_stake(bankroll * min(0.015, kelly / 8) * sm), [c],
                        f"Modello {mp * 100:.0f}% contro mercato {market_p * 100:.0f}%: stima finale {p * 100:.0f}% "
                        f"a quota {c.odds:.2f}.{_news_note(item, d)}"))
        return out


class Sofia(Bot):
    id, name, nick = "ia", "Sofia", "l'Analista IA"
    description = ("Un'intelligenza artificiale (Google Gemini 4, piano gratuito, con ricerca Google) legge notizie, "
                   "social, forma, classifica, il modello di Luca e i propri errori passati, poi decide le schedine "
                   "e spiega il perché.")
    daily_max = 4

    def make_slips(self, cands, bankroll, rng, used, ctx):
        from .ai_agent import ask_gemini
        return ask_gemini(cands, bankroll, used, ctx)


class Andrea(Bot):
    id, name, nick = "caos", "Andrea", "il Segugio"
    description = ("Segue le notizie, i gol attesi e i soldi: quando una notizia importante non è ancora nelle "
                   "quote (o le quote si muovono nella direzione della notizia) anticipa il mercato su 1X2, DNB e "
                   "Over/Under 2.5 (quote 1.45-4.20). Singole, puntata adattata allo storico.")
    daily_max = 6

    def make_slips(self, cands, bankroll, rng, used, ctx):
        intel = ctx.get("intel") or {}
        pool = []
        for c in cands:
            if not c.real or c.market not in ("1X2", "DNB", "OU2.5") or not 1.45 <= c.odds <= 4.20 or c.event["id"] not in intel:
                continue
            item = intel[c.event["id"]]
            d, _ = news_adj(c, ctx)
            if d < 0.025 or item.get("fiducia", 0) < 0.55:
                continue
            ok, ev_pen, sm = _learn(ctx, self.id, c)
            if not ok:
                continue
            # movimento del mercato da quando sono uscite le quote (DraftKings apertura -> ora)
            ex = c.event.get("extra") or {}
            op = ex.get("open_1x2") or {}
            now = {s: max(b.values()) for s, b in c.event["odds"].get("1X2", {}).items() if b}
            move = 0.0
            if c.market == "1X2" and op.get(c.sel) and now.get(c.sel):
                tot_o = sum(1 / v for v in op.values())
                tot_n = sum(1 / v for v in now.values())
                move = (1 / now[c.sel]) / tot_n - (1 / op[c.sel]) / tot_o
            # notizia non ancora prezzata (quota ferma) oppure mercato che si muove nella stessa direzione
            p = (c.sharp or c.prob) + d * (0.6 if move > 0.02 else 1.0)
            ev = p * c.odds - 1
            if ev >= 0.03 + ev_pen:
                pool.append((ev, d, move, item, p, sm, c))
        pool.sort(key=lambda x: (x[0], x[1]), reverse=True)
        out, seen = [], set(used)
        for ev, d, move, item, p, sm, c in pool:
            if c.event["id"] in seen or len(out) >= ctx["left"]:
                continue
            seen.add(c.event["id"])
            pct = 0.01 + 0.01 * item.get("fiducia", 0.5)
            trend = (f" Le quote si stanno già muovendo ({move * 100:+.1f} punti)." if move > 0.02
                     else " Le quote non si sono ancora mosse.")
            out.append((_round_stake(bankroll * pct * sm), [c],
                        f"{item.get('sintesi', '')} Stima {p * 100:.0f}% contro quota {c.odds:.2f}.{trend}"))
        return out


ALL_BOTS = [Marco(), Giulia(), Luca(), Sofia(), Andrea()]


def make_rng(seed):
    return random.Random(seed)
