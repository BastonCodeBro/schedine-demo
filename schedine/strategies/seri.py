"""I portafogli seri: Marco, Giulia, Luca, Sofia e Andrea."""
from ..dossier import dossier_guardrail
from .base import (
    Bot,
    DK,
    SHARP_BOOKS,
    _avg_sm,
    _build_combo_slip,
    _eligible_event,
    _express,
    _learn,
    _model_prob,
    _multi_label,
    _unique_by_event,
    news_adj,
)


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
            if not c.sharp or c.market not in ("1X2", "DNB", "OU1.5", "OU2.5", "OU3.5"):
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
                cand, p, ev, sm = _express(self.id, cand, p, ev, sm, ctx, mcache, odds_rng=(1.35, 3.60),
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
                c, p, ev, sm = _express(self.id, c, p, ev, sm, ctx, mcache, odds_rng=(1.25, 2.10),
                                        p_rng=(0.60, 0.86), min_ev=-0.015, align=-0.002, min_delta=0.0,
                                        max_ratio=1.25, p_weight=0.25)
                side_mkt = c.market in ("1X2", "DNB", "DC", "HT1X2") or c.market.startswith("AH")
                flags = (dos.get("flags") or []) if dos else []
                form_bonus = 0.015 if side_mkt and (
                    (c.sel in ("1", "1X") and "home_hot" in flags)
                    or (c.sel in ("2", "X2") and "away_hot" in flags)
                ) else 0.0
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
                c, p, ev, sm = _express(self.id, c, p, ev, sm, ctx, model_cache, odds_rng=(1.40, 3.40),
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
        from ..ai_agent import ask_gemini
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
                c, p, ev, sm = _express(self.id, c, p, ev, sm, ctx, mcache, odds_rng=(1.45, 4.00),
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
