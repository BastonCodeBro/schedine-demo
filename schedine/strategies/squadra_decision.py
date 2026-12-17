"""La squadra del Decision Model: cinque modi diversi di leggere le stesse valutazioni."""
import calendar
import time

from ..dossier import CORE_LEAGUES, dossier_guardrail
from ..markets import is_ai_estimated
from .base import (
    Bot,
    _avg_sm,
    _build_combo_slip,
    _express,
    _gatekeep,
    _learn,
    _model_prob,
    _multi_label,
    _unique_by_event,
)
from .decision import _conf_key, _dec_checks, _dec_compose, _dec_extra_clarity, _dec_p, _dec_p_raw, _decision_ok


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
        if not c.real and is_ai_estimated(c.event):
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
    dixon_p = _model_prob(c, ctx, mcache)
    g_ok, g_pen, _ = dossier_guardrail(dos, item, c.market, c.sel, c.odds, model_p=dixon_p, market_p=p_mkt)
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
        dossiers = ctx.get("dossiers") or {}
        for c, dec, trap, clarity in _dec_scan(cands, used, ctx, ("1X2", "DC", "DNB", "OU1.5", "OU2.5", "OU3.5", "GGNG"),
                                               (1.40, 3.20)):
            views = dec.get("views") or {}
            # Ugo si basa SOLO sui numeri: ma filtra comunque trappole evidenti e bassa chiarezza
            if trap > 0.52 or clarity < 1.50 + _dec_extra_clarity(c.event):
                continue
            if c.event.get("provider") != "sim":
                dos = dossiers.get(c.event["id"]) or {}
                hs = dos.get("home_stats") or {}
                aws = dos.get("away_stats") or {}
                min_g = 5 if c.event.get("league_key") in CORE_LEAGUES else 6
                has_stats = hs.get("n", 0) >= min_g and aws.get("n", 0) >= min_g
                if not (has_stats or dos.get("model_lh") is not None):
                    continue
            stats_conf = ((views.get("stats") or {}).get("conf") or {}).get(_conf_key(c.market))
            if stats_conf is not None and float(stats_conf) < 0.44:
                continue
            p_s = _dec_p(dec, "stats", c.market, c.sel)
            if p_s is None:
                continue
            gap = p_s - (c.sharp or c.prob)
            if not 0.032 <= gap <= 0.14:
                continue
            res = _dec_value(self.id, c, p_s, 0.30, ctx, mcache, min_ev=0.030,
                             express={"odds_rng": (1.40, 2.95), "p_rng": (0.35, 0.90)})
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
                                               (1.45, 3.10)):
            if "news" not in (dec.get("views") or {}) or trap > 0.52 or clarity < 1.50 + _dec_extra_clarity(c.event):
                continue
            # Confronta probabilita' grezze pre-calibrazione per misurare il vero shift delle notizie
            p_f_raw = _dec_p_raw(dec, "full", c.market, c.sel)
            p_s_raw = _dec_p_raw(dec, "stats", c.market, c.sel)
            p_n_raw = _dec_p_raw(dec, "news", c.market, c.sel)
            p_n = _dec_p(dec, "news", c.market, c.sel)
            p_e = _dec_p(dec, "ens", c.market, c.sel)
            if p_f_raw is None or p_s_raw is None or p_n is None or p_e is None:
                continue
            shift = p_f_raw - p_s_raw  # quanto le notizie spostano davvero la lettura
            if shift < 0.055 or (p_n_raw is not None and p_n_raw < p_s_raw):
                continue
            p_view = 0.65 * p_e + 0.35 * p_n
            gap = p_view - (c.sharp or c.prob)
            if not 0.028 <= gap <= 0.15:
                continue
            item = (ctx.get("intel") or {}).get(c.event["id"])
            res = _dec_value(self.id, c, p_view, 0.35, ctx, mcache, min_ev=0.028, item=item)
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
            if trap > 0.50 or clarity < 1.50 + _dec_extra_clarity(c.event):
                continue
            p_e = _dec_p(dec, "ens", c.market, c.sel)
            if p_e is None:
                continue
            gap = p_e - (c.sharp or c.prob)
            if not 0.028 <= gap <= 0.15:
                continue
            res = _dec_value(self.id, c, p_e, 0.28, ctx, mcache, min_ev=0.028,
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
            if trap > 0.36 or clarity < 1.85 + 0.75 * _dec_extra_clarity(c.event):
                continue
            p_mkt = c.sharp or c.prob
            ps = [_dec_p(dec, v, c.market, c.sel) for v in ("full", "stats", "news")]
            p_e = _dec_p(dec, "ens", c.market, c.sel)
            if any(p is None for p in ps) or p_e is None or min(ps) < p_mkt + 0.022 or min(ps) < 0.52:
                continue
            res = _dec_value(self.id, c, p_e, 0.36, ctx, mcache, min_ev=0.022,
                             item=(ctx.get("intel") or {}).get(c.event["id"]))
            if res:
                pool.append((res[0] + 0.5 * (min(ps) - p_mkt), res[1], res[2], res[3]))
        pool.sort(key=lambda x: x[0], reverse=True)
        picks = _unique_by_event(pool, lambda x: x[3])[:4]
        picks = _gatekeep(picks, lambda x: x[3], ctx, max_new_calls=4)[:2]
        if len(picks) < 2 or ctx["left"] <= 0:
            return []
        legs = [x[3] for x in picks]
        return [_build_combo_slip(bankroll, 0.020, legs,
                                  "Tre letture su tre d'accordo: sentenza all'unanimita'",
                                  sm=_avg_sm(picks, lambda x: x[2]), cap=0.028,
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
                                               (2.10, 5.00)):
            if trap > 0.58 or clarity < 1.50 + _dec_extra_clarity(c.event):
                continue
            p_e = _dec_p(dec, "ens", c.market, c.sel)
            if p_e is None:
                continue
            gap = p_e - (c.sharp or c.prob)
            if not 0.10 <= gap <= 0.25:
                continue
            res = _dec_value(self.id, c, p_e, 0.22, ctx, mcache, min_ev=0.045,
                             item=(ctx.get("intel") or {}).get(c.event["id"]))
            if res:
                pool.append((res[0] + gap, res[1], res[2], res[3]))
        pool.sort(key=lambda x: x[0], reverse=True)
        unique_pool = _unique_by_event(pool, lambda x: x[3])[:3]
        return _dec_compose(bankroll, unique_pool, ctx, pct=0.010, cap=0.015, label="Eretica", sys_min_odds=2.5,
                            reason="Il Decision Model e i bookmaker la vedono in modo opposto: sto col modello")
