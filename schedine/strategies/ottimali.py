"""Bruno, che gioca solo singole, e Vera, che compone la schedina ottimale col modello che sbaglia meno."""
import math

from .. import learning
from ..dossier import dossier_guardrail
from ..markets import EST_BOOK, is_ai_estimated
from .base import Bot, DK, SHARP_BOOKS, _eligible_event, _gatekeep, _learn, _model_prob, _round_stake, _unique_by_event, news_adj, odds_age
from .decision import PEN_SCALE, SHARP_MIN_EV

SINGLE_MARKETS = ("1X2", "ML", "DNB", "DC", "OU1.5", "OU2.5", "OU3.5", "GGNG")


def _opt_market_ok(c, base_mkts):
    sp = c.event.get("sport") or (c.event.get("extra") or {}).get("sport") or "soccer"
    if sp == "soccer":
        return c.market in base_mkts
    if sp == "basketball":
        return c.market == "ML" or c.market.startswith(("AH", "OU"))
    if sp == "tennis":
        return c.market in ("ML", "AH-1.5", "AH+1.5")
    return False


class Bruno(Bot):
    """Una partita, una giocata: solo singole, dove la quota migliore paga piu' del prezzo giusto.

    Il prezzo giusto e' quello dei bookmaker sharp (Pinnacle/exchange) senza margine o, se mancano, la media
    senza margine di almeno tre bookmaker. Niente multiple: il margine del bookmaker non si moltiplica e una
    lettura sbagliata costa una sola puntata. Puntata a un quarto di Kelly, al massimo il 2% del saldo."""
    id, name, nick = "cecchino", "Bruno", "il Cecchino"
    sports = ("soccer", "basketball", "tennis")
    description = ("Solo singole su Calcio, Basket e Tennis: una partita, una giocata. Gioca dove la quota migliore "
                   "paga piu' del prezzo giusto (Pinnacle/exchange senza margine o media di almeno tre bookmaker), "
                   "con Dossier, notizie e Gatekeeper Decision 2. Quote 1.40-3.50, un quarto di Kelly (max 2%).")
    daily_max = 5

    def make_slips(self, cands, bankroll, rng, used, ctx):
        dossiers = ctx.get("dossiers") or {}
        mcache = {}
        pool = []
        for c in cands:
            if not c.real or not _opt_market_ok(c, SINGLE_MARKETS):
                continue
            if c.event["id"] in used or not _eligible_event(c.event, ctx):
                continue
            if c.sharp:
                price, book = c.best(exclude=SHARP_BOOKS + (DK,))
                fair, min_ev = c.sharp, SHARP_MIN_EV
            else:
                if sum(1 for b in c.books if b != EST_BOOK) < 3:
                    continue  # prezzo giusto poco affidabile con meno di tre bookmaker
                price, book = c.odds, c.book
                fair, min_ev = c.prob, SHARP_MIN_EV + 0.013  # media dei bookmaker: prezzo giusto meno sicuro
            if not price or not 1.40 <= price <= 3.50:
                continue
            if odds_age(c, ctx) > 28:
                min_ev += 0.02  # quote dei bookmaker europei vecchie di oltre un giorno: serve piu' margine
            if c.market == "1X2" and c.sel == "X" and price > 3.30:
                continue
            cand = c.priced(price, book)
            ok, ev_pen, sm = _learn(ctx, self.id, cand)
            if not ok:
                continue
            d, item = news_adj(c, ctx)
            mp = _model_prob(c, ctx, mcache)
            g_ok, g_pen, _ = dossier_guardrail(dossiers.get(c.event["id"]), item, c.market, c.sel, price,
                                               model_p=mp, market_p=fair)
            if not g_ok:
                continue
            p = min(0.95, fair + d)
            ev = p * price - 1
            if ev < min_ev + PEN_SCALE * (ev_pen + g_pen) or p < 0.30:
                continue
            kelly = ev / (price - 1)
            pool.append((ev, p, sm, kelly, cand))
        pool.sort(key=lambda x: x[0], reverse=True)
        unique_picks = _unique_by_event(pool, lambda x: x[4])[: max(6, ctx["left"] + 2)]
        unique_picks = _gatekeep(unique_picks, lambda x: x[4], ctx, max_new_calls=6)
        out = []
        for ev, p, sm, kelly, c in unique_picks[:ctx["left"]]:
            stake = _round_stake(bankroll * min(0.02, max(0.004, kelly * 0.25 * sm)))
            note = (f"Singola @ {c.odds:.2f} ({c.book}): {c.event['home']}-{c.event['away']} {c.sel}. "
                    f"Prezzo giusto {1 / p:.2f}, probabilita' {p * 100:.0f}%, valore {ev * 100:+.1f}%.")
            out.append((stake, [c], note, None))
        return out


VERA_MARKETS = ("1X2", "ML", "DNB", "DC", "OU1.5", "OU2.5", "OU3.5", "GGNG")


def _log_growth(p_win, odds, f):
    """Crescita attesa del saldo (logaritmo) puntando la frazione f su una schedina."""
    if f <= 0 or f >= 1:
        return 0.0
    return p_win * math.log1p(f * (odds - 1)) + (1 - p_win) * math.log1p(-f)


class Vera(Bot):
    """La schedina ottimale secondo il modello che ha sbagliato meno sulle partite gia' giocate.

    Ogni giro mette in gara mercato, Dixon-Coles, Gemini Decision 2 calibrato e le loro miscele sulle partite
    refertate (learning.model_tournament) e usa il vincitore. Poi prova singole, doppie e triple sugli esiti
    con valore e sceglie quelle che fanno crescere di piu' il saldo nel lungo periodo (criterio di Kelly),
    solo se vincono almeno 3 volte su 10: piu' partite aggiungono margine del bookmaker, quindi le preferisce
    corte."""
    id, name, nick = "ottimizza", "Vera", "l'Ottimizzatrice"
    sports = ("soccer", "basketball", "tennis")
    description = ("Mette in gara i modelli (mercato, Dixon-Coles, Gemini Decision 2 e le loro miscele) su Calcio, "
                   "Basket e Tennis usando quello che sbaglia meno. Con le sue probabilita' prova singole, doppie e "
                   "triple col criterio di Kelly (min 30% di vincita), puntata a un quarto di Kelly, max 3%.")
    daily_max = 3
    MIN_WIN = 0.30

    def make_slips(self, cands, bankroll, rng, used, ctx):
        db = ctx.get("db")
        tour = ctx.get("_tournament")
        if tour is None:
            try:
                tour = learning.model_tournament(db) if db is not None else {}
            except Exception as e:
                print(f"[ottimizza] torneo dei modelli non disponibile: {type(e).__name__}: {e}")
                tour = {}
            ctx["_tournament"] = tour
        weights = tuple(tour.get("weights") or (1.0, 0.0, 0.0))
        pure_mkt = weights == (1.0, 0.0, 0.0)
        model_name = tour.get("best") or "Mercato senza margine"
        decisions = ctx.get("decisions") or {}
        dossiers = ctx.get("dossiers") or {}
        mcache = {}
        pool = []
        for c in cands:
            if not c.real or not _opt_market_ok(c, VERA_MARKETS):
                continue
            if not c.real and is_ai_estimated(c.event):
                continue
            eid = c.event["id"]
            if eid in used or not _eligible_event(c.event, ctx):
                continue
            if pure_mkt and c.sharp:
                price, book = c.best(exclude=SHARP_BOOKS + (DK,))
                if not price or not 1.25 <= price <= 4.0:
                    continue
                cand = c.priced(price, book)
            else:
                if not 1.25 <= c.odds <= 4.0:
                    continue
                cand = c
            p_mkt = c.sharp or c.prob
            p_dec = (((decisions.get(eid) or {}).get("probs") or {}).get(c.market) or {}).get(c.sel)
            p_dix = _model_prob(c, ctx, mcache)
            p = learning.mix_probs(weights, p_mkt, p_dec, p_dix if weights[2] > 0 else None)
            if p is None:
                continue
            d, item = news_adj(c, ctx)
            p = min(0.95, max(0.05, p + 0.5 * d))
            if p < 0.25:
                continue
            ok, ev_pen, sm = _learn(ctx, self.id, cand)
            if not ok:
                continue
            g_ok, g_pen, _ = dossier_guardrail(dossiers.get(eid), item, cand.market, cand.sel, cand.odds,
                                               model_p=p_dix, market_p=p_mkt)
            if not g_ok:
                continue
            ev = p * cand.odds - 1
            base_min_ev = 0.015 + (0.02 if (c.event.get("provider") != "sim" and odds_age(c, ctx) > 28) else 0.0)
            if ev >= base_min_ev + ev_pen + g_pen:
                pool.append((ev, p, sm, cand))
        pool.sort(key=lambda x: x[0], reverse=True)
        picks = _unique_by_event(pool, lambda x: x[3])[:10]
        picks = _gatekeep(picks, lambda x: x[3], ctx, max_new_calls=6)
        if not picks:
            return []

        # tutte le singole, doppie e triple possibili tra i migliori esiti, misurate col criterio di Kelly
        combos = [(x,) for x in picks]
        top = picks[:8]
        for i in range(len(top)):
            for j in range(i + 1, len(top)):
                combos.append((top[i], top[j]))
                for k in range(j + 1, len(top)):
                    combos.append((top[i], top[j], top[k]))
        scored = []
        for combo in combos:
            p_win = math.prod(x[1] for x in combo)
            odds = math.prod(x[3].odds for x in combo)
            if p_win < self.MIN_WIN:
                continue
            kelly = (p_win * odds - 1) / (odds - 1)
            if kelly <= 0:
                continue
            sm = sum(x[2] for x in combo) / len(combo)
            f = min(0.03, kelly * 0.25 * sm)
            scored.append((_log_growth(p_win, odds, f), p_win, odds, f, combo))
        scored.sort(key=lambda x: x[0], reverse=True)

        out, taken = [], set()
        for _growth, p_win, odds, f, combo in scored:
            if len(out) >= ctx["left"]:
                break
            eids = {x[3].event["id"] for x in combo}
            if eids & taken:
                continue
            taken |= eids
            legs = [x[3] for x in combo]
            kind = {1: "Singola", 2: "Doppia", 3: "Tripla"}[len(legs)]
            bits = ", ".join(f"{c.event['home']}-{c.event['away']} {c.sel} @{c.odds:.2f}" for c in legs)
            note = (f"{kind} ottimale @ {odds:.2f}: vince il {p_win * 100:.0f}% delle volte, valore atteso "
                    f"{(p_win * odds - 1) * 100:+.1f}% secondo il modello migliore del torneo ({model_name}). ({bits}).")
            out.append((_round_stake(bankroll * max(0.004, f)), legs, note, None))
        return out
