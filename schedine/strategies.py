"""I 5 portafogli. Ognuno ha il suo saldo virtuale e la sua strategia.

Per ogni esito il programma conosce:
  odds  = la quota migliore disponibile
  book  = chi la offre (un bookmaker reale oppure "Stima (modello)")
  prob  = la probabilita' stimata come media dei bookmaker senza margine
  ev    = valore atteso per 1 euro giocato (prob * odds - 1): > 0 significa quota di valore
"""
import random

from .markets import EST_BOOK, consensus_probabilities


class Candidate:
    __slots__ = ("event", "market", "sel", "odds", "book", "prob", "ev", "real")

    def __init__(self, event, market, sel, odds, book, prob):
        self.event, self.market, self.sel = event, market, sel
        self.odds, self.book, self.prob = odds, book, prob
        self.ev = prob * odds - 1
        self.real = book != EST_BOOK


def build_candidates(events):
    out = []
    for ev in events:
        fair = consensus_probabilities(ev["odds"])
        for mkt, sels in ev["odds"].items():
            for sel, books in sels.items():
                p = fair.get(mkt, {}).get(sel)
                if not p or not books:
                    continue
                book, price = max(books.items(), key=lambda kv: kv[1])
                out.append(Candidate(ev, mkt, sel, price, book, p))
    return out


def _distinct(cands, n, used=()):
    """Primi n candidati con al massimo una selezione per partita."""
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
    id = name = description = ""
    daily_max = 10  # schedine massime al giorno

    def make_slips(self, cands, bankroll, rng, used, ctx):
        """Restituisce una lista di (puntata, [Candidate, ...], nota)."""
        raise NotImplementedError


class ValueHunter(Bot):
    id, name = "value", "Value Hunter"
    description = ("Singole solo su quote REALI che superano di almeno il 3% la quota 'giusta' "
                   "(media dei bookmaker senza margine). Puntata: 1/4 di Kelly, max 2% del saldo.")
    daily_max = 15

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = [c for c in cands if c.real and 1.4 <= c.odds <= 8 and c.ev >= 0.03 and c.prob >= 0.12]
        pool.sort(key=lambda c: c.ev, reverse=True)
        out = []
        for c in _distinct(pool, ctx["left"], used):
            kelly = c.ev / (c.odds - 1)
            out.append((_round_stake(bankroll * min(0.02, 0.25 * kelly)), [c],
                        f"EV +{c.ev * 100:.1f}% su {c.book}"))
        return out


class MultiplaFavoriti(Bot):
    id, name = "favoriti", "Multipla Favoriti"
    description = ("Multiple da 4 esiti molto probabili (prob. >= 72%, quote reali 1.15-1.50), "
                   "2% del saldo.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = [c for c in cands if c.real and c.prob >= 0.72 and 1.15 <= c.odds <= 1.50]
        pool.sort(key=lambda c: (c.ev, c.prob), reverse=True)
        legs = _distinct(pool, 4 * ctx["left"], used)
        return [(_round_stake(bankroll * 0.02), legs[i:i + 4], "")
                for i in range(0, len(legs) - 3, 4)]


class GoalHunter(Bot):
    id, name = "goal", "Goal Hunter"
    description = "Multiple da 3 su Over 2.5, Goal o Multigol 2-4 con probabilità >= 58%. 1% del saldo."
    daily_max = 3
    TARGET = {("OU2.5", "Over"), ("GGNG", "GG"), ("MG", "2-4")}

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = [c for c in cands if (c.market, c.sel) in self.TARGET and c.prob >= 0.58]
        pool.sort(key=lambda c: (c.prob * c.odds, c.prob), reverse=True)
        legs = _distinct(pool, 3 * ctx["left"], used)
        return [(_round_stake(bankroll * 0.01), legs[i:i + 3], "")
                for i in range(0, len(legs) - 2, 3)]


class AgenteIA(Bot):
    id, name = "ia", "Agente IA (Gemini)"
    description = ("Un'intelligenza artificiale (Google Gemini, piano gratuito) studia le partite "
                   "del giorno e compone da sola le schedine, spiegando il perché.")
    daily_max = 4

    def make_slips(self, cands, bankroll, rng, used, ctx):
        from .ai_agent import ask_gemini
        return ask_gemini(cands, bankroll, used, ctx)


class CaosTotale(Bot):
    id, name = "caos", "Tutti i Mercati"
    description = ("Schedine casuali da 2 a 5 eventi su QUALSIASI mercato e campionato del mondo "
                   "(anche quote stimate). 0,5% del saldo. Il termine di paragone.")
    daily_max = 3

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = [c for c in cands if c.odds <= 12 and c.event["id"] not in used]
        if not pool:
            return []
        out = []
        for _ in range(min(ctx["left"], 1)):
            legs = _distinct(rng.sample(pool, min(len(pool), 60)), rng.randint(2, 5))
            if len(legs) >= 2:
                out.append((_round_stake(bankroll * 0.005), legs, ""))
        return out


ALL_BOTS = [ValueHunter(), MultiplaFavoriti(), GoalHunter(), AgenteIA(), CaosTotale()]


def make_rng(seed):
    return random.Random(seed)
