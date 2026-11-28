"""I 6 portafogli: sei persone, sei strategie, ognuna con il suo saldo virtuale.
Tutti condividono il Dossier Partita completo (forma, casa/trasferta, classifica, H2H, riposo,
Dixon-Coles, notizie/infortuni) e i paletti oggettivi `dossier_guardrail`.

Per ogni esito il programma conosce:
  odds   = la quota migliore disponibile e chi la offre (book)
  books  = tutte le quote dei bookmaker per quell'esito
  prob   = probabilita' "di mercato": media dei bookmaker senza margine (power method)
  sharp  = probabilita' secondo i bookmaker piu' precisi (Pinnacle, exchange), se disponibili
  real   = True se la quota e' di un bookmaker vero, False se e' una stima del modello
"""
import random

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


class Bot:
    id = name = nick = description = ""
    daily_max = 5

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


def _eligible_event(ev, ctx):
    """True se la partita e' in una Core League, ha un Dossier e (se Gemini e' attivo) ha anche Intel."""
    if ev.get("provider") == "sim":
        return True
    if ev.get("league_key") not in CORE_LEAGUES:
        return False
    eid = ev["id"]
    if eid not in (ctx.get("dossiers") or {}):
        return False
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
        cache[eid] = market_probabilities(*lam) if lam else None
    return cache[eid] and cache[eid].get(c.market, {}).get(c.sel)


def _dossier_context(dos):
    """Riassunto compatto forma/classifica da inserire nelle motivazioni."""
    if not dos:
        return ""
    hs = dos.get("home_stats") or {}
    aws = dos.get("away_stats") or {}
    rh = dos.get("rank_home") or {}
    ra = dos.get("rank_away") or {}
    bits = []
    if hs.get("form5") or aws.get("form5"):
        bits.append(f"Forma {hs.get('form5') or dos.get('espn_form_home') or '?'} vs {aws.get('form5') or dos.get('espn_form_away') or '?'}")
    if rh.get("rank") and ra.get("rank"):
        bits.append(f"Classifica {rh['rank']}° vs {ra['rank']}°")
    return (" [" + " · ".join(bits) + "]") if bits else ""


def _news_note(item, d):
    if not item:
        return ""
    s = item.get("sintesi", "")
    if not s:
        return ""
    delta_txt = f" ({d * 100:+.1f} punti)" if abs(d) >= 0.005 else ""
    return f" Notizie: {s}{delta_txt}."


def _surebets(cands, bankroll, used, left, ctx):
    """Combinazioni di quote di bookmaker diversi che garantiscono un guadagno."""
    groups = {}
    for c in cands:
        if c.real and is_exclusive(c.market) and c.event["id"] not in used and _eligible_event(c.event, ctx):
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
        need = s * max(p for _, p, _ in picks) * 1.01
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
    description = ("Cerca valore reale rispetto ai bookmaker sharp (Pinnacle/exchange) sui campionati "
                   "principali, incrociando Dossier forma, Dixon-Coles e notizie. Niente pareggi o quote "
                   "estreme senza supporto oggettivo. Singole 1.40-3.50, 1/4 di Kelly (max 2%).")
    daily_max = 5

    def make_slips(self, cands, bankroll, rng, used, ctx):
        age = ctx.get("oa_age_h", 99)
        if age > 18:
            return []
        out = _surebets(cands, bankroll, used, ctx["left"], ctx) if age <= 8 else []
        seen = set(used) | {legs[0].event["id"] for _, legs, _ in out}
        mcache = {}
        dossiers = ctx.get("dossiers") or {}
        pool = []
        for c in cands:
            if not c.sharp or c.market not in ("1X2", "DNB", "OU1.5", "OU2.5", "OU3.5"):
                continue
            if c.event["id"] in seen or not _eligible_event(c.event, ctx):
                continue
            price, book = c.best(exclude=SHARP_BOOKS + (DK,))
            if not price or not 1.40 <= price <= 3.50:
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
            if age > 8 and d < 0.015:
                continue
            dos = dossiers.get(c.event["id"])
            mp = _model_prob(c, ctx, mcache)
            g_ok, g_pen, _ = dossier_guardrail(dos, item, c.market, c.sel, price, model_p=mp, market_p=c.sharp)
            if not g_ok:
                continue
            p = c.sharp + d
            ev = p * price - 1
            min_ev = (0.04 if age > 8 else 0.03) + ev_pen + g_pen
            if ev >= min_ev and p >= 0.25:
                pool.append((ev, p, d, item, dos, price, book, sm, c))
        pool.sort(key=lambda x: x[0], reverse=True)
        for ev, p, d, item, dos, price, book, sm, c in pool:
            if c.event["id"] in seen or len(out) >= ctx["left"]:
                continue
            seen.add(c.event["id"])
            kelly = ev / (price - 1)
            out.append((_round_stake(bankroll * min(0.02, 0.25 * kelly) * sm), [c.priced(price, book)],
                        f"Quota {price:.2f} su {book}: {ev * 100:+.1f}% rispetto al prezzo equo {c.sharp_src} "
                        f"({1 / c.sharp:.2f}).{_dossier_context(dos)}{_news_note(item, d)}"))
        return out


class Giulia(Bot):
    id, name, nick = "favoriti", "Giulia", "la Prudente"
    description = ("Singole solide (56-82%, quote 1.35-2.10) solo su squadre con forma recente e rendimento "
                   "casa/trasferta positivi, zero crisi o assenze pesanti e notizie favorevoli/neutre. "
                   "Puntata base 1,5% adattata allo storico, max 4 al giorno.")
    daily_max = 4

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
            if not 1.35 <= c.odds <= 2.10:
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
            lo_p = 0.62 if c.market in ("OU1.5", "OU2.5", "DC") else 0.56
            ev = p * c.odds - 1
            if lo_p <= p <= 0.82 and ev >= -0.005 + ev_pen + g_pen:
                # Bonus graduatoria per forma forte sul lato scelto
                form_bonus = 0.015 if dos and (("1" in c.sel and "home_hot" in (dos.get("flags") or [])) or ("2" in c.sel and "away_hot" in (dos.get("flags") or []))) else 0.0
                pool.append((ev + form_bonus, p, d, item, dos, sm, c))
        pool.sort(key=lambda x: (x[0], x[1]), reverse=True)
        out, seen = [], set(used)
        for _, p, d, item, dos, sm, c in pool:
            if c.event["id"] in seen or len(out) >= ctx["left"]:
                continue
            seen.add(c.event["id"])
            out.append((_round_stake(bankroll * 0.015 * sm), [c],
                        f"Favorita solida al {p * 100:.0f}% (quota {c.odds:.2f} su {c.book}).{_dossier_context(dos)}{_news_note(item, d)}"))
        return out


class Luca(Bot):
    id, name, nick = "goal", "Luca", "il Matematico"
    description = ("Modello Dixon-Coles con forza separata casa/trasferta e forma recente (dimezzamento 55 gg), "
                   "integrato con notizie e Dossier. Gioca quote 1.50-3.20 quando il modello vede 3,5-11 punti "
                   "di valore coerenti con i dati. Singole, 1/8 di Kelly (max 1,5%).")
    daily_max = 5

    def make_slips(self, cands, bankroll, rng, used, ctx):
        ratings = ctx.get("ratings")
        if not ratings:
            return []
        dossiers = ctx.get("dossiers") or {}
        model_cache, pool = {}, []
        for c in cands:
            if not c.real or c.market not in ("1X2", "DNB", "OU1.5", "OU2.5", "OU3.5", "GGNG") or not 1.50 <= c.odds <= 3.20:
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
            if not 0.035 <= gap <= 0.11:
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
            if ev >= 0.03 + ev_pen + g_pen:
                lam = ratings.predict(c.event)
                pool.append((ev, p, mp, market_p, lam, d, item, dos, sm, c))
        pool.sort(key=lambda x: x[0], reverse=True)
        out, seen = [], set(used)
        for ev, p, mp, market_p, lam, d, item, dos, sm, c in pool:
            if c.event["id"] in seen or len(out) >= ctx["left"]:
                continue
            seen.add(c.event["id"])
            kelly = ev / (c.odds - 1)
            lam_txt = f" (gol attesi {lam[0]:.2f}-{lam[1]:.2f})" if lam else ""
            out.append((_round_stake(bankroll * min(0.015, kelly / 8) * sm), [c],
                        f"Dixon-Coles {mp * 100:.0f}% vs mercato {market_p * 100:.0f}%{lam_txt}: "
                        f"stima {p * 100:.0f}% @ {c.odds:.2f}.{_dossier_context(dos)}{_news_note(item, d)}"))
        return out


class Sofia(Bot):
    id, name, nick = "ia", "Sofia", "l'Analista IA"
    description = ("Intelligenza artificiale (Google Gemini) che legge tutto il Dossier Partita "
                   "(forma 5/10, casa/trasferta, classifica, H2H, riposo, infortuni, Dixon-Coles e news) "
                   "e compone 0-3 schedine motivate superando i paletti oggettivi.")
    daily_max = 3

    def make_slips(self, cands, bankroll, rng, used, ctx):
        from .ai_agent import ask_gemini
        return ask_gemini(cands, bankroll, used, ctx)


class Andrea(Bot):
    id, name, nick = "caos", "Andrea", "il Segugio"
    description = ("Sfrutta notizie concrete dell'ultima ora (assenze pesanti, turnover, cambi allenatore) "
                   "su mercati coerenti (1X2, DNB, DC, OU2.5, quote 1.45-3.40) solo se confermate da fiducia >= 65% "
                   "e coerenti con direzione e Dossier. Max 4 al giorno.")
    daily_max = 4

    def _news_direction_ok(self, item, market, sel):
        ic = float(item.get("impatto_casa") or 0)
        ig = float(item.get("impatto_gol") or 0)
        if market in ("1X2", "DNB", "DC"):
            if sel in ("1", "1X"):
                return ic >= 2.0
            if sel in ("2", "X2"):
                return ic <= -2.0
            return False  # Andrea non gioca X o 12 sulle notizie
        if market == "OU2.5":
            if sel == "Over":
                return ig >= 0.15
            if sel == "Under":
                return ig <= -0.15
        return False

    def make_slips(self, cands, bankroll, rng, used, ctx):
        intel = ctx.get("intel") or {}
        dossiers = ctx.get("dossiers") or {}
        mcache = {}
        pool = []
        for c in cands:
            if not c.real or c.market not in ("1X2", "DNB", "DC", "OU2.5") or not 1.45 <= c.odds <= 3.40:
                continue
            eid = c.event["id"]
            if eid in used or eid not in intel or not _eligible_event(c.event, ctx):
                continue
            item = intel[eid]
            if float(item.get("fiducia") or 0) < 0.65:
                continue
            if not (item.get("notizie_chiave") or item.get("assenze_casa") or item.get("assenze_ospite")):
                continue
            if not self._news_direction_ok(item, c.market, c.sel):
                continue
            d, _ = news_adj(c, ctx)
            if d < 0.025:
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
            if ev >= 0.035 + ev_pen + g_pen:
                pool.append((ev, d, move, item, dos, p, sm, c))
        pool.sort(key=lambda x: (x[0], x[1]), reverse=True)
        out, seen = [], set(used)
        for ev, d, move, item, dos, p, sm, c in pool:
            if c.event["id"] in seen or len(out) >= ctx["left"]:
                continue
            seen.add(c.event["id"])
            pct = 0.01 + 0.01 * item.get("fiducia", 0.6)
            trend = (f" Quote gia' in movimento ({move * 100:+.1f}%)." if move > 0.02
                     else " Mercato non ancora adeguato.")
            out.append((_round_stake(bankroll * pct * sm), [c],
                        f"{item.get('sintesi', '')} Stima {p * 100:.0f}% @ {c.odds:.2f}.{trend}{_dossier_context(dos)}"))
        return out


class Davide(Bot):
    id, name, nick = "decision", "Davide", "il Calibratore"
    description = ("Modello decisionale calibrato Google Gemini Decision 1 (cieco alle quote): valuta "
                   "forma, sede, classifica, H2H, riposo, Dixon-Coles e notizie senza vedere i prezzi, "
                   "applica blend adattivo su Brier Score e filtri anti-trappola. Singole 1.45-3.40, "
                   "1/6 di Kelly (max 2%).")
    daily_max = 4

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
            if not c.real or c.market not in ("1X2", "DNB", "DC", "OU1.5", "OU2.5", "GGNG"):
                continue
            if not 1.45 <= c.odds <= 3.40:
                continue
            eid = c.event["id"]
            if eid in used or eid not in decisions or not _eligible_event(c.event, ctx):
                continue
            dec = decisions[eid]
            checks = dec.get("checks") or {}
            trap_prob = float(checks.get("trap_prob") or 0.5)
            data_clarity = float(checks.get("data_clarity") or 0.0)
            home_edge = float(checks.get("home_edge") or 2.0)
            goal_tempo = float(checks.get("goal_tempo") or 1.5)
            home_risk = float(checks.get("home_risk") or 0.0)
            away_risk = float(checks.get("away_risk") or 0.0)
            if trap_prob > 0.65 or data_clarity < 1.2:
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

            conf_key = "1X2" if c.market in ("1X2", "DNB", "DC") else c.market
            conf = float((dec.get("conf") or {}).get(conf_key) or 0.0)
            min_conf = 0.42 if c.market in ("1X2", "DNB", "DC") else 0.56
            if conf < min_conf:
                continue

            p_dec = (dec.get("probs") or {}).get(c.market, {}).get(c.sel)
            if not p_dec:
                continue
            p_mkt = c.sharp or c.prob
            gap = p_dec - p_mkt
            if not 0.03 <= gap <= 0.16:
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
            if ev >= 0.03 + ev_pen + g_pen and p_final >= 0.30:
                pool.append((ev, data_clarity, p_final, p_dec, p_mkt, trap_prob, home_risk, away_risk, dos, sm, c))

        pool.sort(key=lambda x: (x[0], x[1]), reverse=True)
        out, seen = [], set(used)
        for ev, data_clarity, p_final, p_dec, p_mkt, trap_prob, home_risk, away_risk, dos, sm, c in pool:
            if c.event["id"] in seen or len(out) >= ctx["left"]:
                continue
            seen.add(c.event["id"])
            kelly = ev / (c.odds - 1)
            clarity_mult = 0.75 + 0.35 * min(1.0, data_clarity / 3.0)
            stake = _round_stake(bankroll * min(0.02, (kelly / 6.0) * clarity_mult) * sm)
            out.append((
                stake,
                [c],
                f"Decision 1 {p_dec * 100:.0f}% vs mercato {p_mkt * 100:.0f}% "
                f"(blend {p_final * 100:.0f}% @ {c.odds:.2f}, EV {ev * 100:+.1f}%): "
                f"chiarezza {data_clarity:.1f}/3, trappola {trap_prob * 100:.0f}%, "
                f"rischi C {home_risk:.1f}/O {away_risk:.1f}.{_dossier_context(dos)}",
            ))
        return out


ALL_BOTS = [Marco(), Giulia(), Luca(), Sofia(), Andrea(), Davide()]


def make_rng(seed):
    return random.Random(seed)
