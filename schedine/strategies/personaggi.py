"""La nuova leva: dieci personaggi presi dalla vita vera."""
from .base import Bot, _multi_label, _unique_by_event
from .stravaganti import BLASONATE, NUOVI_RICCHI, _quirky_pool, _quirky_slip, _team_has


# --- La nuova leva: dieci personaggi presi dalla vita vera ----------------------------------
# Ognuno ha un modo suo di giocare (sempre su partite e quote vere) e un obiettivo comune:
# fare piu' soldi degli altri e avere piu' seguaci di tutti.

ITALIAN_CLUBS = (" inter milan ", " fc internazionale ", " internazionale ", " ac milan ", " juventus ", " napoli ",
                 " as roma ", " roma ", " lazio ", " atalanta ", " fiorentina ", " bologna ", " torino ", " genoa ",
                 " udinese ", " lecce ", " cagliari ", " parma ", " como ", " hellas verona ", " verona ",
                 " sassuolo ", " pisa ", " cremonese ", " monza ", " empoli ", " palermo ", " sampdoria ",
                 " ssc bari ", " bari ", " venezia ")
NON_ITALIAN_CLUBS = (" inter miami ", " internacional ", " inter turku ", " inter zapresic ", " inter escaldes ",
                     " roma city ")
ITALIAN_LEAGUES = ("730", "3931", "3956")
TOP_SHOW = ("700", "730", "740", "720", "710", "775", "776")
FAR_LEAGUES = ("630", "745", "770", "760", "21231", "783")


def _prob(c):
    return c.prob or (1 / c.odds if c.odds else 0)


class Gennaro(Bot):
    id, name, nick = "ultra", "Gennaro", "l'Ultrà"
    description = ("Tifoso viscerale del calcio italiano: gioca solo Serie A, Serie B e le italiane in coppa, "
                   "sempre dalla parte di chi gioca in casa davanti alla sua gente, con qualche GG di cuore.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = _quirky_pool(cands, used, ctx, odds=(1.25, 3.40), markets=("1X2", "DC", "GGNG"))
        picks = []
        for c in pool:
            ev = c.event
            def _is_it_club(team):
                return bool(team) and not _team_has(team, NON_ITALIAN_CLUBS) and (
                    _team_has(team, ITALIAN_CLUBS) or str(team).strip().lower() == "inter"
                )
            italian = ev.get("league_key") in ITALIAN_LEAGUES or _is_it_club(ev.get("home")) \
                or _is_it_club(ev.get("away"))
            if not italian:
                continue
            if c.market == "1X2" and c.sel == "1" and _prob(c) >= 0.42:
                picks.append((2.0 + _prob(c) + rng.random() * 0.4, c))
            elif c.market == "DC" and c.sel == "1X" and _prob(c) >= 0.62:
                picks.append((1.6 + rng.random() * 0.4, c))
            elif c.market == "GGNG" and c.sel == "GG" and _prob(c) >= 0.52:
                picks.append((1.4 + rng.random() * 0.5, c))
        picks.sort(key=lambda x: x[0], reverse=True)
        legs = [x[1] for x in _unique_by_event(picks, lambda x: x[1])[:3]]
        if len(legs) < 2:
            return []
        return [_quirky_slip(bankroll, 0.013, legs, "Fattore campo e cuore italiano: la curva spinge",
                             kind_label=f"{_multi_label(len(legs))} della Curva", cap=0.018)]


class Chiara(Bot):
    id, name, nick = "influ", "Chiara", "l'Influencer"
    description = ("Vive di follower: gioca la 'schedina del giorno' sulle partite piu' seguite dei grandi "
                   "campionati, quota tra 3 e 6, perche' la gente la copi e la condivida.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = [c for c in _quirky_pool(cands, used, ctx, odds=(1.30, 2.10), markets=("1X2", "OU1.5", "OU2.5", "GGNG"))
                if c.event.get("league_key") in TOP_SHOW]
        scored = []
        for c in pool:
            p = _prob(c)
            if p < 0.55 or (c.market == "1X2" and c.sel == "X"):
                continue
            star = (_team_has(c.event.get("home"), BLASONATE + NUOVI_RICCHI)
                    + _team_has(c.event.get("away"), BLASONATE + NUOVI_RICCHI))
            scored.append((star * 0.6 + p + rng.random() * 0.3, c))
        scored.sort(key=lambda x: x[0], reverse=True)
        legs, tot = [], 1.0
        for _, c in _unique_by_event(scored, lambda x: x[1]):
            if tot * c.odds > 6.5:
                continue
            legs.append(c)
            tot *= c.odds
            if tot >= 3.0 and len(legs) >= 3:
                break
        if len(legs) < 3 or tot < 2.6:
            return []
        return [_quirky_slip(bankroll, 0.015, legs, "La schedina del giorno sui big match: salvatela e copiatela",
                             kind_label="Schedina del Giorno", cap=0.02)]


class Ettore(Bot):
    id, name, nick = "prof", "Ettore", "il Professore"
    description = ("Ex allenatore, tattico fino al midollo: cerca le partite equilibrate e bloccate tra squadre "
                   "simili e gioca Under, pareggio o NoGol. Per lui il calcio e' una partita a scacchi.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        by_event = ctx.get("by_event") or {}
        scored = []
        for eid, cs in by_event.items():
            if eid in used or not cs:
                continue
            p = {c.sel: _prob(c) for c in cs if c.market == "1X2"}
            if not p.get("1") or not p.get("2") or abs(p["1"] - p["2"]) > 0.12:
                continue  # non e' una partita equilibrata
            opts = [c for c in cs if ((c.market == "OU2.5" and c.sel == "Under" and _prob(c) >= 0.48)
                                      or (c.market == "1X2" and c.sel == "X" and 2.8 <= c.odds <= 3.6)
                                      or (c.market == "GGNG" and c.sel == "NG" and _prob(c) >= 0.47))
                    and 1.5 <= c.odds <= 3.6]
            if opts:
                c = max(opts, key=lambda x: _prob(x) * x.odds + rng.random() * 0.1)
                scored.append((1 - abs(p["1"] - p["2"]) + rng.random() * 0.2, c))
        scored.sort(key=lambda x: x[0], reverse=True)
        legs = [x[1] for x in scored[:3]]
        if len(legs) < 2:
            return []
        return [_quirky_slip(bankroll, 0.013, legs, "Partite bloccate tra squadre che si equivalgono: comanda la tattica",
                             kind_label=f"{_multi_label(len(legs))} Tattica", cap=0.018)]


class Tommaso(Bot):
    id, name, nick = "broker", "Tommaso", "il Broker"
    description = ("Ex operatore di borsa: non guarda le squadre ma come si muovono le quote. Se una quota "
                   "crolla da quando e' uscita, vuol dire che i soldi grossi ci credono: e lui li segue.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        scored = []
        for c in _quirky_pool(cands, used, ctx, odds=(1.40, 4.0), markets=("1X2",)):
            op = (c.event.get("extra") or {}).get("open_1x2") or {}
            o0 = op.get(c.sel)
            if not o0 or o0 <= c.odds:
                continue
            drop = (o0 - c.odds) / o0
            if drop >= 0.07:
                scored.append((drop + rng.random() * 0.02, c, drop))
        scored.sort(key=lambda x: x[0], reverse=True)
        picks = _unique_by_event(scored, lambda x: x[1])[:3]
        if len(picks) < 2:
            return []
        legs = [x[1] for x in picks]
        best = picks[0]
        reason = (f"Seguo i soldi grossi: la quota di {best[1].event['home']}-{best[1].event['away']} "
                  f"e' scesa del {round(best[2] * 100)}% da quando e' uscita")
        return [_quirky_slip(bankroll, 0.014, legs, reason, kind_label=f"{_multi_label(len(legs))} di Mercato",
                             cap=0.02)]


class Elena(Bot):
    id, name, nick = "giramondo", "Elena", "la Giramondo"
    description = ("Viaggiatrice instancabile: gioca dove nessuno guarda, nei campionati di Sudamerica, America "
                   "e Arabia, con favorite in forma e partite da gol.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = [c for c in _quirky_pool(cands, used, ctx, odds=(1.35, 2.30), markets=("1X2", "OU2.5", "GGNG"))
                if c.event.get("league_key") in FAR_LEAGUES]
        scored = [(_prob(c) + rng.random() * 0.25, c) for c in pool
                  if _prob(c) >= 0.52 and not (c.market == "1X2" and c.sel == "X")]
        scored.sort(key=lambda x: x[0], reverse=True)
        legs = [x[1] for x in _unique_by_event(scored, lambda x: x[1])[:3]]
        if len(legs) < 2:
            return []
        places = sorted({c.event.get("country") or "" for c in legs} - {""})
        return [_quirky_slip(bankroll, 0.012, legs, f"Diario di viaggio: {', '.join(places)[:60] or 'lontano da casa'}",
                             kind_label=f"{_multi_label(len(legs))} Giramondo", cap=0.016)]


class Rocco(Bot):
    id, name, nick = "bomber", "Rocco", "il Bomber"
    description = ("Ex centravanti di provincia, vive per il gol: gioca Over, GG, squadre che segnano tanto "
                   "e i migliori marcatori titolari quando l'attacco gira forte. Uno 0-0 per lui e' un insulto al calcio.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        from ..dossier import dossier_guardrail
        ok = {("OU2.5", "Over"): 0.55, ("GGNG", "GG"): 0.56, ("OU3.5", "Over"): 0.40, ("HOU1.5", "Over"): 0.50,
              ("AOU1.5", "Over"): 0.48, ("MG", "2-4"): 0.55}
        dossiers = ctx.get("dossiers") or {}
        intel = ctx.get("intel") or {}
        scored = []
        for c in _quirky_pool(cands, used, ctx, odds=(1.40, 3.2), prefer_real=False):
            if c.market == "SCORER":
                ex = c.event.get("extra") or {}
                sc_info = (ex.get("scorers") or {}).get(c.sel) or {}
                lam = float(ex.get("lh" if sc_info.get("side") == "home" else "la") or 0.0)
                share = float(sc_info.get("share") or 0.0)
                if lam < 1.55 or share < 0.22 or not 1.75 <= c.odds <= 3.10:
                    continue
                g_ok, _, _ = dossier_guardrail(dossiers.get(c.event["id"]), intel.get(c.event["id"]),
                                               c.market, c.sel, c.odds)
                if not g_ok:
                    continue
                scored.append((_prob(c) * c.odds + (0.08 if sc_info.get("xi") else 0.0) + rng.random() * 0.12, c))
                continue
            need = ok.get((c.market, c.sel))
            if need and _prob(c) >= need:
                scored.append((_prob(c) * c.odds + rng.random() * 0.15, c))
        scored.sort(key=lambda x: x[0], reverse=True)
        legs = [x[1] for x in _unique_by_event(scored, lambda x: x[1])[:3]]
        if len(legs) < 2:
            return []
        has_sc = any(c.market == "SCORER" for c in legs)
        msg = "Solo gol e bomber in area: dove si segna, io ci sono" if has_sc else "Solo gol: dove si segna, io ci sono"
        return [_quirky_slip(bankroll, 0.013, legs, msg,
                             kind_label=f"{_multi_label(len(legs))} del Bomber", cap=0.018)]


class Aurora(Bot):
    id, name, nick = "zen", "Aurora", "la Zen"
    description = ("Insegnante di yoga, calma e minimalista: una sola doppia al giorno, le due giocate piu' "
                   "probabili a quota tranquilla. Niente fretta, niente ansia, niente rincorse.")
    daily_max = 1

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = _quirky_pool(cands, used, ctx, odds=(1.42, 1.80), markets=("1X2", "DC", "DNB", "OU1.5", "OU2.5", "GGNG"))
        scored = [(_prob(c) * c.odds + rng.random() * 0.03, c) for c in pool if _prob(c) >= 0.58]
        scored.sort(key=lambda x: x[0], reverse=True)
        legs = [x[1] for x in _unique_by_event(scored, lambda x: x[1])[:2]]
        if len(legs) < 2:
            return []
        return [_quirky_slip(bankroll, 0.025, legs, "Due scelte serene, il resto lo lascio andare",
                             kind_label="Doppia Zen", cap=0.03)]


class Franco(Bot):
    id, name, nick = "bar", "Franco", "il Bar Sport"
    description = ("Pensionato del bar sotto casa: la classica schedina della domenica con tante favorite a "
                   "quota bassa, scritta a penna tra un caffe' e una lamentela sul VAR.")
    daily_max = 1

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = _quirky_pool(cands, used, ctx, odds=(1.22, 1.62), markets=("1X2",))
        scored = [(_prob(c) + rng.random() * 0.1, c) for c in pool if c.sel != "X" and _prob(c) >= 0.6]
        scored.sort(key=lambda x: x[0], reverse=True)
        legs = [x[1] for x in _unique_by_event(scored, lambda x: x[1])[:rng.randint(6, 8)]]
        if len(legs) < 5:
            return []
        return [_quirky_slip(bankroll, 0.006, legs, "La schedina del bar: tutte favorite, cosa vuoi che succeda",
                             kind_label=f"Schedina del Bar x{len(legs)}", cap=0.008)]


class Sandro(Bot):
    id, name, nick = "ansioso", "Sandro", "l'Ansioso"
    description = ("Ipocondriaco del pallone: ha paura di tutto, quindi gioca solo doppie chance e Under 3.5 "
                   "con le probabilita' piu' alte. Vince poco, ma almeno dorme la notte (quasi).")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = _quirky_pool(cands, used, ctx, odds=(1.18, 1.50), markets=("DC", "OU3.5", "OU1.5"))
        scored = []
        for c in pool:
            if (c.market == "DC" and _prob(c) >= 0.74) or (c.market == "OU3.5" and c.sel == "Under" and _prob(c) >= 0.70) \
                    or (c.market == "OU1.5" and c.sel == "Over" and _prob(c) >= 0.74):
                scored.append((_prob(c) + rng.random() * 0.05, c))
        scored.sort(key=lambda x: x[0], reverse=True)
        legs = [x[1] for x in _unique_by_event(scored, lambda x: x[1])[:3]]
        if len(legs) < 3:
            return []
        return [_quirky_slip(bankroll, 0.018, legs, "Il minimo rischio possibile, e comunque sono preoccupato",
                             kind_label="Tripla Tranquillante", cap=0.022)]


class Matteo(Bot):
    id, name, nick = "primino", "Matteo", "il Primino"
    sports = ("soccer", "basketball", "tennis")
    description = ("Studente di 19 anni alle prime armi: non ha ancora un metodo, quindi copia le giocate di chi "
                   "e' primo in classifica tra gli agenti (su calcio, basket e tennis). Impara, sbaglia e chiede consigli a tutti.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        db = ctx.get("db")
        if not db:
            return []
        from .. import usage
        hidden = usage.bots_hidden()
        board = [r for r in db.q(
            """SELECT b.id, b.name,
                      b.bankroll + COALESCE((SELECT SUM(s.stake) FROM slips s WHERE s.bot_id=b.id AND s.status='pending'), 0) AS equity
               FROM bots b WHERE b.id != ? ORDER BY equity DESC""",
            (self.id,),
        ) if r["id"] not in hidden]
        by_event = ctx.get("by_event") or {}
        for leader in board[:3]:
            legs = []
            for r in db.q("""SELECT l.event_id, l.market, l.selection FROM legs l JOIN slips s ON s.id=l.slip_id
                             WHERE s.bot_id=? AND l.status='pending' ORDER BY s.id DESC""", (leader["id"],)):
                if r["event_id"] in used or r["event_id"] not in by_event:
                    continue
                c = next((x for x in by_event[r["event_id"]] if x.market == r["market"] and x.sel == r["selection"]), None)
                if c and all(leg.event["id"] != c.event["id"] for leg in legs):
                    legs.append(c)
                if len(legs) >= 3:
                    break
            if len(legs) >= 2:
                return [_quirky_slip(bankroll, 0.012, legs,
                                     f"Copio {leader['name']}, che e' davanti a tutti: se lo fa lui, lo faccio anch'io",
                                     kind_label=f"{_multi_label(len(legs))} Copiata", cap=0.016)]
        return []
