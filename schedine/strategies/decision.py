"""Il Decision Model (Gemini Decision 2) e Davide, che lo usa."""
from ..dossier import CORE_LEAGUES, dossier_guardrail
from ..markets import is_ai_estimated
from .base import (
    Bot,
    _avg_sm,
    _build_combo_slip,
    _gatekeep,
    _learn,
    _model_prob,
    _round_stake,
    _unique_by_event,
    news_adj,
)


# --- Il Decision Model (Gemini Decision 2) e chi lo usa ------------------------------------------
# Davide usa la media delle tre letture (completa, solo numeri, solo notizie), calibrata sui risultati;
# Ugo, Lorenza, Nicola, Gianna e Irene usano ognuno un aspetto diverso delle stesse letture.

DEC_MARKETS = ("1X2", "ML", "DNB", "DC", "OU1.5", "OU2.5", "OU3.5", "GGNG", "HOU0.5", "AOU0.5")


def _dec_market_ok(mkt, sport="soccer"):
    if mkt in DEC_MARKETS:
        return True
    if sport in ("basketball", "tennis") and (mkt.startswith("AH") or mkt.startswith("OU")):
        return True
    return False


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


def _check_val(checks, key, default):
    v = (checks or {}).get(key)
    return float(default) if v is None else float(v)


def _dec_p(dec, view, market, sel):
    """Probabilita' dell'esito secondo una lettura ('ens' = media calibrata, 'full', 'stats', 'news')."""
    src = dec.get("probs") if view == "ens" else ((dec.get("views") or {}).get(view) or {}).get("probs")
    p = ((src or {}).get(market) or {}).get(sel)
    return float(p) if p is not None else None


def _dec_p_raw(dec, view, market, sel):
    """Probabilita' grezza pre-calibrazione secondo una lettura ('ens', 'full', 'stats', 'news')."""
    if view == "ens":
        src = dec.get("probs_raw") or dec.get("probs")
    else:
        vd = (dec.get("views") or {}).get(view) or {}
        src = vd.get("probs_raw") or vd.get("probs")
    p = ((src or {}).get(market) or {}).get(sel)
    return float(p) if p is not None else None


def _dec_checks(dec):
    ch = dec.get("checks") or {}
    return (_check_val(ch, "trap_prob", 0.5), _check_val(ch, "data_clarity", 0.0))


MIN_EV = 0.0             # col peso vero del Decision Model il valore non e' piu' gonfiato: basta che non sia negativo
PEN_SCALE = 0.3          # le penalita' di apprendimento e guardrail erano tarate sul valore gonfiato


def dec_weight(ctx, market):
    """Quanto pesa davvero il Decision Model accanto al mercato, imparato dai risultati (learning._blend_weights)."""
    from ..learning import BLEND_PRIOR
    dcal = ctx.get("decision_cal") or {}
    w = (dcal.get("blend_by_market") or {}).get(_conf_key(market))
    if w is None:
        w = dcal.get("blend_weight")
    return BLEND_PRIOR if w is None else float(w)


def _dec_compose(bankroll, picks, ctx, *, pct, label, reason, cap=0.03, sys_min_odds=1.90):
    """Schedina corta e pulita dai migliori esiti (uno per partita): doppia o tripla / 2-3 (max 3 gambe)
    passata dal Gatekeeper Gemini Decision 2.

    picks: lista di (punteggio, prob, moltiplicatore puntata, Candidate) gia' ordinata."""
    picks = _unique_by_event(picks, lambda x: x[3])[:6]
    picks = _gatekeep(picks, lambda x: x[3], ctx, max_new_calls=6)
    if len(picks) < 2 or ctx["left"] <= 0:
        return []
    grp = picks[:3]
    legs = [x[3] for x in grp]
    sm = _avg_sm(grp, lambda x: x[2])
    avg_o = sum(c.odds for c in legs) / len(legs)
    if len(legs) == 3:
        if avg_o >= sys_min_odds:
            return [_build_combo_slip(bankroll, pct, legs, reason, sys_code="2/3", sm=sm, cap=cap)]
        return [_build_combo_slip(bankroll, pct * 0.85, legs, reason, sm=sm, cap=cap, kind_label=f"Tripla {label}")]
    return [_build_combo_slip(bankroll, pct * 0.85, legs, reason, sm=sm, cap=cap, kind_label=f"Doppia {label}")]


class Davide(Bot):
    id, name, nick = "decision", "Davide", "il Calibratore"
    sports = ("soccer", "basketball", "tennis")
    description = ("Modello decisionale calibrato Google Gemini Decision 2 (cieco alle quote) su Calcio, Basket e Tennis: "
                   "media di tre letture (completa, solo numeri, solo notizie) calibrata sui risultati + verifica Gatekeeper "
                   "pre-giocata. Gioca singole ad alta chiarezza, doppie e sistemi 2/3 anti-trappola (1.35-2.90).")
    daily_max = 3

    def make_slips(self, cands, bankroll, rng, used, ctx):
        decisions = ctx.get("decisions") or {}
        if not decisions:
            return []
        dossiers = ctx.get("dossiers") or {}
        mcache = {}
        pool = []
        for c in cands:
            sp = c.event.get("sport") or (c.event.get("extra") or {}).get("sport") or "soccer"
            if not _dec_market_ok(c.market, sp):
                continue
            if sp == "soccer" and not c.real:
                continue
            if not c.real and is_ai_estimated(c.event):
                continue
            if not 1.35 <= c.odds <= 2.90:
                continue
            eid = c.event["id"]
            if eid in used or not _decision_ok(c.event, ctx) or eid not in decisions:
                continue
            dec = decisions[eid]
            checks = dec.get("checks") or {}
            trap_prob = _check_val(checks, "trap_prob", 0.5)
            data_clarity = _check_val(checks, "data_clarity", 0.0)
            home_edge = _check_val(checks, "home_edge", 2.0)
            goal_tempo = _check_val(checks, "goal_tempo", 1.5)
            home_risk = _check_val(checks, "home_risk", 0.0)
            away_risk = _check_val(checks, "away_risk", 0.0)
            if trap_prob > 0.48 or data_clarity < 1.45 + _dec_extra_clarity(c.event):
                continue
            if c.market == "OU3.5" and ((c.sel == "Over" and goal_tempo < 1.9) or (c.sel == "Under" and goal_tempo > 1.6)):
                continue
            if c.market == "HOU0.5" and ((c.sel == "Over" and home_edge < 1.7) or (c.sel == "Under" and (home_edge > 1.6 or goal_tempo > 1.3))):
                continue
            if c.market == "AOU0.5" and ((c.sel == "Over" and home_edge > 2.3) or (c.sel == "Under" and (home_edge < 2.4 or goal_tempo > 1.3))):
                continue
            if (c.market in ("1X2", "ML", "DNB") or c.market.startswith("AH")) and c.sel == "1":
                if home_risk >= 2.1 or home_edge < 2.10:
                    continue
            elif (c.market in ("1X2", "ML", "DNB") or c.market.startswith("AH")) and c.sel == "2":
                if away_risk >= 2.1 or home_edge > 1.90:
                    continue
            elif c.market == "DC" and c.sel == "1X":
                if home_risk >= 2.1 or home_edge < 1.95:
                    continue
            elif c.market == "DC" and c.sel == "X2":
                if away_risk >= 2.1 or home_edge > 2.05:
                    continue
            elif c.market == "OU2.5" and c.sel == "Over":
                if goal_tempo < 1.60:
                    continue
            elif c.market == "OU2.5" and c.sel == "Under":
                if goal_tempo > 1.40:
                    continue

            conf = _check_val(dec.get("conf"), _conf_key(c.market), 0.0)
            min_conf = 0.44 if c.market in ("1X2", "ML", "DNB", "DC") else 0.56
            if conf < min_conf:
                continue

            p_dec = (dec.get("probs") or {}).get(c.market, {}).get(c.sel)
            if p_dec is None:
                continue
            p_mkt = c.sharp or c.prob
            gap = p_dec - p_mkt
            if not 0.025 <= gap <= 0.16:
                continue

            d, item = news_adj(c, ctx)
            if d < -0.015:
                continue

            mp = _model_prob(c, ctx, mcache) if sp == "soccer" else None
            w_eff = dec_weight(ctx, c.market) * (1.0 - 0.35 * trap_prob)
            p_final = (1.0 - w_eff) * p_mkt + w_eff * p_dec

            ok, ev_pen, sm = _learn(ctx, self.id, c)
            if not ok:
                continue
            dos = dossiers.get(eid)
            g_ok, g_pen, _ = dossier_guardrail(dos, item, c.market, c.sel, c.odds, model_p=mp, market_p=p_mkt)
            if not g_ok:
                continue

            ev = p_final * c.odds - 1
            min_ev = MIN_EV + PEN_SCALE * (ev_pen + g_pen)
            if ev >= min_ev and p_final >= 0.40:
                is_banker = trap_prob <= 0.35 and data_clarity >= 1.9 and p_final >= 0.55
                pool.append((ev, data_clarity, p_final, trap_prob, is_banker, sm, c))

        pool.sort(key=lambda x: (x[0], x[1]), reverse=True)
        picks = _unique_by_event(pool, lambda x: x[6])[:8]
        picks = _gatekeep(picks, lambda x: x[6], ctx, max_new_calls=8)
        if not picks or ctx["left"] <= 0:
            return []

        out = []
        rest = picks
        # 1) Se c'e' una singola eccellente (alta chiarezza, bassa trappola, EV >= 2%): giocala secca senza aggio composto
        if picks[0][0] >= 0.02 and picks[0][3] <= 0.38 and picks[0][1] >= 1.8:
            top = picks[0]
            c = top[6]
            kelly = max(0.0, top[0] / max(0.25, c.odds - 1.0))
            stake = _round_stake(bankroll * min(0.022, max(0.006, kelly * 0.25 * top[5])))
            note = (f"Singola Decision 2 @ {c.odds:.2f} ({c.book}): {c.event['home']}-{c.event['away']} "
                    f"{c.market}:{c.sel}. Prob. calibrata {top[2]*100:.0f}%, chiarezza {top[1]:.1f}/3, EV {top[0]*100:+.1f}%.")
            out.append((stake, [c], note, None))
            rest = picks[1:]

        # 2) Doppia o Tripla/2-3 calibrata (niente quadruple ad alto aggio)
        if len(rest) >= 3 and len(out) < ctx["left"]:
            grp = rest[:3]
            c_list = [x[6] for x in grp]
            avg_o = sum(c.odds for c in c_list) / 3
            if avg_o >= 1.90:
                out.append(_build_combo_slip(
                    bankroll, 0.020, c_list,
                    "Sistema 2/3 su tre valutazioni calibrate Decision 2 anti-trappola",
                    sys_code="2/3", sm=_avg_sm(grp, lambda x: x[5]), cap=0.026,
                ))
            else:
                out.append(_build_combo_slip(
                    bankroll, 0.017, c_list,
                    "Tre selezioni calibrate Decision 2 convergenti",
                    sm=_avg_sm(grp, lambda x: x[5]), cap=0.024,
                    kind_label="Tripla Calibrata",
                ))
            rem = rest[3:]
            if len(rem) >= 2 and len(out) < ctx["left"]:
                rc_items = rem[:2]
                out.append(_build_combo_slip(
                    bankroll, 0.014, [x[6] for x in rc_items],
                    "Doppia calibrata Decision 2 cieca alle quote",
                    sm=_avg_sm(rc_items, lambda x: x[5]), cap=0.020,
                    kind_label="Doppia Calibrata",
                ))
        elif len(rest) >= 2 and len(out) < ctx["left"]:
            grp = rest[:2]
            out.append(_build_combo_slip(
                bankroll, 0.016, [x[6] for x in grp],
                "Doppia su valutazioni cieche alle quote Decision 2",
                sm=_avg_sm(grp, lambda x: x[5]), cap=0.022,
                kind_label="Doppia Calibrata",
            ))
        return out
