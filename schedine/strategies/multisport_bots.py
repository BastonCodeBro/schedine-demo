"""Nuovi agenti multi-sport e specialisti: Kobe (Basket), Martina (Tennis) e Fabio (Tuttofare cross-sport)."""
from ..dossier import dossier_guardrail
from .base import (
    Bot,
    _avg_sm,
    _build_combo_slip,
    _gatekeep,
    _learn,
    _multi_label,
    _round_stake,
    _unique_by_event,
)
from .decision import MIN_EV, PEN_SCALE, _dec_checks, dec_weight


def _is_basket_mkt(mkt):
    return mkt == "ML" or mkt.startswith(("AH", "OU"))


def _is_tennis_mkt(mkt):
    return mkt in ("ML", "AH-1.5", "AH+1.5")


class Kobe(Bot):
    """Specialista Basket (NBA, NCAA Basket, Euroleague).

    Usa Gemini Decision 2 cieco alle quote (ML, spread AH e totali punti OU), incrociato con
    back-to-back fatigue, infortuni NBA ESPN, BPI predictor e bookmaker sharp. Gioca singole
    a valore netto e doppie pulite con verifica Gatekeeper Decision 2.
    """
    id, name, nick = "basket", "Kobe", "il Playmaker"
    sports = ("basketball",)
    description = ("Specialista Basket (NBA, NCAA, Euroleague): usa Gemini Decision 2 su testa a testa (ML), "
                   "spread punti (AH) e Over/Under punti totali, pesando back-to-back, infortuni e ritmo di gioco. "
                   "Gioca singole a valore netto e doppie filtrate dal gatekeeper Decision 2 (quote 1.38-3.10).")
    daily_max = 3

    def make_slips(self, cands, bankroll, rng, used, ctx):
        decisions = ctx.get("decisions") or {}
        dossiers = ctx.get("dossiers") or {}
        pool = []
        for c in cands:
            sp = c.event.get("sport") or (c.event.get("extra") or {}).get("sport") or "soccer"
            if sp != "basketball":
                continue
            if not _is_basket_mkt(c.market) or not 1.38 <= c.odds <= 3.10:
                continue
            eid = c.event["id"]
            if eid in used:
                continue
            # Preferisci quote reali; accetta stime solo se abbiamo Decision 2 o BPI predictor solido
            dec = decisions.get(eid)
            dos = dossiers.get(eid) or {}
            if not c.real and not dec:
                continue
            p_mkt = c.sharp or c.prob
            p_dec = ((dec.get("probs") or {}).get(c.market) or {}).get(c.sel) if dec else None
            if dec:
                trap, clarity = _dec_checks(dec)
                if trap > 0.52 or clarity < 1.35:
                    continue
                if p_dec is None:
                    continue
                gap = p_dec - p_mkt
                if not 0.022 <= gap <= 0.18:
                    continue
                w = 0.36 * (1.0 - 0.30 * trap)
                p_final = (1.0 - w) * p_mkt + w * p_dec
            else:
                # Senza Decision 2 gioca solo con bookmaker sharp reale e margine netto
                if not c.sharp:
                    continue
                p_final = c.sharp
                clarity = 1.6
                trap = 0.35

            # Penalizza / evita back-to-back sul lato giocato
            if c.market == "ML" or c.market.startswith("AH"):
                if c.sel == "1" and dos.get("home_b2b") and not dos.get("away_b2b"):
                    p_final -= 0.03
                elif c.sel == "2" and dos.get("away_b2b") and not dos.get("home_b2b"):
                    p_final -= 0.03

            ok, ev_pen, sm = _learn(ctx, self.id, c)
            if not ok:
                continue
            g_ok, g_pen, _ = dossier_guardrail(dos, None, c.market, c.sel, c.odds, market_p=p_mkt)
            if not g_ok:
                continue
            ev = p_final * c.odds - 1.0
            min_ev = (0.028 if c.real else 0.045) + ev_pen + g_pen
            if ev >= min_ev and p_final >= 0.38:
                pool.append((ev, clarity, p_final, trap, sm, c))

        pool.sort(key=lambda x: (x[0], x[1]), reverse=True)
        picks = _unique_by_event(pool, lambda x: x[5])[:6]
        picks = _gatekeep(picks, lambda x: x[5], ctx, max_new_calls=6)
        if not picks or ctx["left"] <= 0:
            return []

        out = []
        # 1) Se c'e' un super-pick (EV >= 4.5%, bassa trappola, quota reale): singola mirata
        top = picks[0]
        rest = picks
        if top[0] >= 0.045 and top[3] <= 0.40 and top[5].real:
            c = top[5]
            kelly = max(0.0, top[0] / max(0.25, c.odds - 1.0))
            stake = _round_stake(bankroll * min(0.022, max(0.006, kelly * 0.25 * top[4])))
            note = (f"Singola Basket @ {c.odds:.2f} ({c.book}): {c.event['home']}-{c.event['away']} "
                    f"{c.market}:{c.sel}. Prob. Decision 2 {top[2]*100:.0f}%, EV {top[0]*100:+.1f}%.")
            out.append((stake, [c], note, None))
            rest = picks[1:]

        # 2) Doppia Basket (o Tripla corta se tutte <= 1.75)
        if len(rest) >= 2 and len(out) < ctx["left"]:
            grp = rest[:2]
            legs = [x[5] for x in grp]
            avg_ev = sum(x[0] for x in grp) / len(grp) * 100
            out.append(_build_combo_slip(
                bankroll, 0.018, legs,
                f"Basket calibrato Decision 2 su ritmo, riposo e matchup (+{avg_ev:.1f}% EV)",
                sm=_avg_sm(grp, lambda x: x[4]), cap=0.026, kind_label="Doppia Playmaker",
            ))
        return out


class Martina(Bot):
    """Specialista Tennis (ATP & WTA).

    Sfrutta superficie, ranking, turno e Gemini Decision 2 cieco alle quote su Testa a testa (ML)
    e handicap set (AH-1.5 / AH+1.5), con filtro Gatekeeper pre-giocata.
    """
    id, name, nick = "tennis", "Martina", "la Tennista"
    sports = ("tennis",)
    description = ("Specialista Tennis (ATP e WTA): legge superficie (terra, erba, cemento), ranking, "
                   "testa a testa e valutazioni cieche Gemini Decision 2 su vincente match (ML) e handicap set "
                   "(AH±1.5). Gioca singole selettive e doppie controllate (quote 1.35-3.20).")
    daily_max = 3

    def make_slips(self, cands, bankroll, rng, used, ctx):
        decisions = ctx.get("decisions") or {}
        dossiers = ctx.get("dossiers") or {}
        pool = []
        for c in cands:
            sp = c.event.get("sport") or (c.event.get("extra") or {}).get("sport") or "soccer"
            if sp != "tennis":
                continue
            if not _is_tennis_mkt(c.market) or not 1.35 <= c.odds <= 3.20:
                continue
            eid = c.event["id"]
            if eid in used:
                continue
            dec = decisions.get(eid)
            dos = dossiers.get(eid) or {}
            if not dec and not c.sharp:
                continue
            p_mkt = c.sharp or c.prob
            if dec:
                trap, clarity = _dec_checks(dec)
                if trap > 0.50 or clarity < 1.30:
                    continue
                p_dec = ((dec.get("probs") or {}).get(c.market) or {}).get(c.sel)
                if p_dec is None:
                    continue
                gap = p_dec - p_mkt
                if not 0.025 <= gap <= 0.18:
                    continue
                w = 0.35 * (1.0 - 0.30 * trap)
                p_final = (1.0 - w) * p_mkt + w * p_dec
            else:
                p_final = c.sharp
                clarity, trap = 1.6, 0.35

            ok, ev_pen, sm = _learn(ctx, self.id, c)
            if not ok:
                continue
            g_ok, g_pen, _ = dossier_guardrail(dos, None, c.market, c.sel, c.odds, market_p=p_mkt)
            if not g_ok:
                continue
            ev = p_final * c.odds - 1.0
            min_ev = (0.026 if c.real else 0.042) + ev_pen + g_pen
            if ev >= min_ev and p_final >= 0.40:
                surf = dos.get("surface") or (c.event.get("extra") or {}).get("surface") or "Hard"
                pool.append((ev, clarity, p_final, trap, sm, surf, c))

        pool.sort(key=lambda x: (x[0], x[1]), reverse=True)
        picks = _unique_by_event(pool, lambda x: x[6])[:6]
        picks = _gatekeep(picks, lambda x: x[6], ctx, max_new_calls=6)
        if not picks or ctx["left"] <= 0:
            return []

        out = []
        top = picks[0]
        rest = picks
        if top[0] >= 0.045 and top[3] <= 0.38:
            c = top[6]
            kelly = max(0.0, top[0] / max(0.25, c.odds - 1.0))
            stake = _round_stake(bankroll * min(0.020, max(0.006, kelly * 0.25 * top[4])))
            note = (f"Singola Tennis ({top[5]}) @ {c.odds:.2f}: {c.event['home']} vs {c.event['away']} "
                    f"{c.market}:{c.sel}. Prob. {top[2]*100:.0f}%, EV {top[0]*100:+.1f}%.")
            out.append((stake, [c], note, None))
            rest = picks[1:]

        if len(rest) >= 2 and len(out) < ctx["left"]:
            grp = rest[:2]
            legs = [x[6] for x in grp]
            surfs = ", ".join(dict.fromkeys(x[5] for x in grp))
            out.append(_build_combo_slip(
                bankroll, 0.017, legs,
                f"Lettura Tennis Decision 2 su superficie ({surfs})",
                sm=_avg_sm(grp, lambda x: x[4]), cap=0.025, kind_label="Doppia Tennis",
            ))
        return out


class Fabio(Bot):
    """Tuttofare Multi-Sport (Calcio + Basket + Tennis).

    Cerca le migliori giocate convergenti tra mercato e Gemini Decision 2 su tutti e tre gli sport,
    preferendo combinare almeno 2 sport diversi nella stessa doppia o tripla (diversificazione reale
    senza correlazione), sempre con verifica Gatekeeper Decision 2.
    """
    id, name, nick = "multisport", "Fabio", "il Tuttofare"
    sports = ("soccer", "basketball", "tennis")
    description = ("Stratega multi-sport: segue Calcio, Basket e Tennis insieme, incrociando bookmaker sharp "
                   "e Gemini Decision 2. Cerca la giocata piu' pulita in ogni disciplina per comporre doppie e "
                   "triple cross-sport (zero correlazione) filtrate dal gatekeeper Decision 2 (quote 1.35-2.90).")
    daily_max = 3

    def make_slips(self, cands, bankroll, rng, used, ctx):
        decisions = ctx.get("decisions") or {}
        dossiers = ctx.get("dossiers") or {}
        allowed_soccer = ("1X2", "DNB", "DC", "OU1.5", "OU2.5", "GGNG")
        by_sport = {"soccer": [], "basketball": [], "tennis": []}
        for c in cands:
            sp = c.event.get("sport") or (c.event.get("extra") or {}).get("sport") or "soccer"
            if sp == "soccer":
                if not c.real or c.market not in allowed_soccer:
                    continue
            elif sp == "basketball":
                if not _is_basket_mkt(c.market):
                    continue
            elif sp == "tennis":
                if not _is_tennis_mkt(c.market):
                    continue
            else:
                continue
            if not 1.35 <= c.odds <= 2.90:
                continue
            eid = c.event["id"]
            if eid in used:
                continue
            dec = decisions.get(eid)
            dos = dossiers.get(eid) or {}
            if not dec and not c.sharp:
                continue
            p_mkt = c.sharp or c.prob
            if dec:
                trap, clarity = _dec_checks(dec)
                if trap > 0.48 or clarity < 1.40:
                    continue
                p_dec = ((dec.get("probs") or {}).get(c.market) or {}).get(c.sel)
                if p_dec is None:
                    continue
                gap = p_dec - p_mkt
                if not 0.022 <= gap <= 0.16:
                    continue
                # sul calcio il peso di Decision 2 e' quello misurato sui risultati; basket e tennis non hanno ancora dati
                w = dec_weight(ctx, c.market) if sp == "soccer" else 0.34 * (1.0 - 0.30 * trap)
                p_final = (1.0 - w) * p_mkt + w * p_dec
            else:
                p_final = c.sharp
                clarity, trap = 1.6, 0.35

            ok, ev_pen, sm = _learn(ctx, self.id, c)
            if not ok:
                continue
            item = (ctx.get("intel") or {}).get(eid)
            g_ok, g_pen, _ = dossier_guardrail(dos, item, c.market, c.sel, c.odds, market_p=p_mkt)
            if not g_ok:
                continue
            ev = p_final * c.odds - 1.0
            min_ev = (MIN_EV + PEN_SCALE * (ev_pen + g_pen) if sp == "soccer" and dec
                      else (0.028 if c.real else 0.045) + ev_pen + g_pen)
            if ev >= min_ev and p_final >= 0.42:
                by_sport[sp].append((ev, clarity, p_final, sm, sp, c))

        # Scegli i top per ciascuno sport per favorire schedine cross-sport
        merged = []
        for sp in ("basketball", "tennis", "soccer"):
            by_sport[sp].sort(key=lambda x: (x[0], x[1]), reverse=True)
            merged.extend(_unique_by_event(by_sport[sp], lambda x: x[5])[:3])
        if len(merged) < 2 or ctx["left"] <= 0:
            return []

        merged = _gatekeep(merged, lambda x: x[5], ctx, max_new_calls=8)
        if len(merged) < 2:
            return []

        # Compone prima una combinazione cross-sport (1 pick per sport disponibile, poi i migliori residui)
        per_sp = {}
        for x in merged:
            per_sp.setdefault(x[4], []).append(x)
        cross = []
        for sp in ("soccer", "basketball", "tennis"):
            if per_sp.get(sp):
                cross.append(per_sp[sp].pop(0))
        leftovers = sorted([x for lst in per_sp.values() for x in lst], key=lambda x: x[0], reverse=True)
        if len(cross) < 2:
            cross.extend(leftovers[: 2 - len(cross)])
            leftovers = leftovers[max(0, 2 - len(cross)):]

        out = []
        if len(cross) >= 2:
            grp = cross[:3]
            legs = [x[5] for x in grp]
            sp_lbl = " + ".join(dict.fromkeys({"soccer": "Calcio", "basketball": "Basket", "tennis": "Tennis"}[x[4]] for x in grp))
            avg_ev = sum(x[0] for x in grp) / len(grp) * 100
            if len(legs) == 3 and sum(c.odds for c in legs) / 3 >= 1.85:
                out.append(_build_combo_slip(
                    bankroll, 0.020, legs,
                    f"Cross-Sport ({sp_lbl}) con Decision 2 (+{avg_ev:.1f}% EV)",
                    sys_code="2/3", sm=_avg_sm(grp, lambda x: x[3]), cap=0.026,
                ))
            else:
                out.append(_build_combo_slip(
                    bankroll, 0.018, legs,
                    f"Cross-Sport ({sp_lbl}) con Decision 2 (+{avg_ev:.1f}% EV)",
                    sm=_avg_sm(grp, lambda x: x[3]), cap=0.026,
                    kind_label=f"{_multi_label(len(legs))} Cross-Sport",
                ))
        if len(leftovers) >= 2 and len(out) < ctx["left"]:
            grp2 = leftovers[:2]
            legs2 = [x[5] for x in grp2]
            sp_lbl2 = " + ".join(dict.fromkeys({"soccer": "Calcio", "basketball": "Basket", "tennis": "Tennis"}[x[4]] for x in grp2))
            out.append(_build_combo_slip(
                bankroll, 0.014, legs2,
                f"Seconda selezione multi-sport ({sp_lbl2})",
                sm=_avg_sm(grp2, lambda x: x[3]), cap=0.020, kind_label="Doppia Tuttofare",
            ))
        return out
