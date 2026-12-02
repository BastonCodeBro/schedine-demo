"""Il Decision Model (Gemini Decision 1) e Davide, che lo usa."""
from ..dossier import CORE_LEAGUES, dossier_guardrail
from .base import (
    Bot,
    _avg_sm,
    _build_combo_slip,
    _express,
    _learn,
    _model_prob,
    _multi_label,
    _unique_by_event,
    news_adj,
    record_market_use,
)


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
        w_dec = float(dcal["blend_weight"]) if dcal.get("blend_weight") is not None else 0.32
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
            trap_prob = _check_val(checks, "trap_prob", 0.5)
            data_clarity = _check_val(checks, "data_clarity", 0.0)
            home_edge = _check_val(checks, "home_edge", 2.0)
            goal_tempo = _check_val(checks, "goal_tempo", 1.5)
            home_risk = _check_val(checks, "home_risk", 0.0)
            away_risk = _check_val(checks, "away_risk", 0.0)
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

            conf = _check_val(dec.get("conf"), _conf_key(c.market), 0.0)
            min_conf = 0.42 if c.market in ("1X2", "DNB", "DC") else 0.56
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

            mp = _model_prob(c, ctx, mcache)
            w_eff = w_dec * (1.0 - 0.35 * trap_prob)
            p_prior = (0.80 * p_mkt + 0.20 * mp) if mp is not None else p_mkt
            p_final = (1.0 - w_eff) * p_prior + w_eff * p_dec

            ok, ev_pen, sm = _learn(ctx, self.id, c)
            if not ok:
                continue
            dos = dossiers.get(eid)
            g_ok, g_pen, _ = dossier_guardrail(dos, item, c.market, c.sel, c.odds, model_p=mp, market_p=p_mkt)
            if not g_ok:
                continue

            ev = p_final * c.odds - 1
            if ev >= 0.022 + ev_pen + g_pen and p_final >= 0.30:
                c, p_final, ev, sm = _express(self.id, c, p_final, ev, sm, ctx, mcache, odds_rng=(1.35, 3.60),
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
        record_market_use(ctx, self.id, [c for _, legs, _, _ in out for c in legs])
        return out
