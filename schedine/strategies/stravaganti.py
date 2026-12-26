"""Gli stravaganti: El Loco, Nonna Pina, Il Conte e Bastian Contrario."""
from datetime import datetime, timezone

try:
    from zoneinfo import ZoneInfo
    _ROME_TZ = ZoneInfo("Europe/Rome")
except Exception:
    _ROME_TZ = timezone.utc

from .base import Bot, _build_combo_slip, _multi_label, _unique_by_event, price_value


# Tutti i portafogli: la lista la crea schedine/strategies/__init__.py e la collega qui
ALL_BOTS: list = []


# --- Gli stravaganti -----------------------------------------------------------------------
# Portafogli che giocano col carattere invece che coi numeri: le loro schedine sono strane quanto loro,
# su qualsiasi partita di qualsiasi campionato (anche con quote stimate, marcatori compresi). Puntate piccole.

QUIRKY_PRICE = -0.03


def _quirky_pool(cands, used, ctx, odds=(1.30, 13.0), markets=None, prefer_real=True):
    pool = []
    for c in cands:
        if c.event["id"] in used:
            continue
        if markets and c.market not in markets:
            continue
        if odds[0] <= c.odds <= odds[1]:
            pool.append(c)
    if prefer_real:
        real_pool = [c for c in pool if c.real]
        # anche chi gioca col carattere sceglie tra le quote decenti, se ce ne sono abbastanza
        fair_pool = [c for c in real_pool if price_value(c) >= QUIRKY_PRICE]
        if len({c.event["id"] for c in fair_pool}) >= 8:
            return fair_pool
        if len(real_pool) >= 4:
            return real_pool
    return pool


def _team_has(name, words):
    n = f" {str(name or '').lower()} "
    return any(w in n for w in words)


def _quirky_slip(bankroll, pct, legs, reason, kind_label=None, sys_code=None, cap=0.012):
    return _build_combo_slip(bankroll, pct, legs, reason, sys_code=sys_code, cap=cap, kind_label=kind_label)


class ElLoco(Bot):
    id, name, nick = "loco", "El Loco", "il Pazzo"
    description = ("Gioca col cuore e zero paura: multiple lunghissime di sfavorite, risultati esatti, combo, "
                   "handicap e gol a valanga. Quote enormi, puntate piccole, nessun rimpianto.")
    daily_max = 2

    @staticmethod
    def _crazy(c):
        m, s = c.market, c.sel
        if m == "CS":
            return s != "Altro" and c.odds <= 13
        if m == "1X2":
            return s in ("2", "X") and c.odds >= 2.6
        if m in ("COMBO", "HT1X2", "MG"):
            return True
        if m == "SCORER":
            return c.odds >= 2.6  # il bomber dell'outsider o il difensore goleador
        if m.startswith("OU"):
            return s == "Over" and float(m[2:]) >= 3.5
        return m.startswith(("AH", "HOU", "AOU", "HTOU"))

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = [c for c in _quirky_pool(cands, used, ctx, odds=(2.1, 8.5), prefer_real=False) if self._crazy(c)]
        by_ev = {}
        for c in pool:
            by_ev.setdefault(c.event["id"], []).append(c)
        if len(by_ev) < 3:
            return []
        evs = list(by_ev)
        rng.shuffle(evs)
        out, taken = [], set()
        legs, tot, target = [], 1.0, rng.randint(3, 4)
        for eid in evs:
            c = rng.choice(by_ev[eid])
            if tot * c.odds > 250:
                continue
            legs.append(c)
            taken.add(eid)
            tot *= c.odds
            if len(legs) >= target:
                break
        if len(legs) >= 3:
            out.append(_quirky_slip(bankroll, 0.006, legs, "La Locura: sfavorite, esatti e gol a valanga, tutto o niente",
                                    kind_label=f"Locura x{len(legs)}", cap=0.01))
        if ctx["left"] - len(out) > 0 and rng.random() < 0.5:
            cs = [c for eid, cs_ in by_ev.items() if eid not in taken for c in cs_ if c.market == "CS" and 5.5 <= c.odds <= 10.0]
            rng.shuffle(cs)
            two = _unique_by_event(cs, lambda c: c)[:2]
            if len(two) == 2:
                out.append(_quirky_slip(bankroll, 0.004, two, "Doppio risultato esatto, perche' la vita e' una sola",
                                        kind_label="Doppia del Delirio", cap=0.006))
        return out


SAINT_WORDS = (" san ", " santa ", " santos", " st. ", " st ", " saint", " sankt ", " são ", " sao ", "san lorenzo")
DEVIL_WORDS = (" ac milan ", " manchester united ", " man united ")


class NonnaPina(Bot):
    id, name, nick = "nonna", "Nonna Pina", "la Scaramantica"
    description = ("Gioca a sensazione e scaramanzia: squadre con un santo nel nome, la X 'segno della croce', "
                   "quote col numero fortunato del giorno, mai contro i santi e mai con i diavoli. Venerdi' 17 non gioca.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        now = datetime.now(_ROME_TZ)
        if now.weekday() == 4 and now.day == 17:
            return []  # venerdi' 17 (ora italiana): oggi non si gioca
        lucky = (now.day + now.month) % 9 + 1
        pool = _quirky_pool(cands, used, ctx, odds=(1.40, 3.90), markets=("1X2", "DC", "GGNG", "OU2.5"))
        scored = []
        for c in pool:
            h, a = c.event.get("home"), c.event.get("away")
            sc, why = 0.0, []
            if c.market == "1X2" and c.sel == "X" and 2.7 <= c.odds <= 3.8:
                sc, why = sc + 2, why + ["la X, come il segno della croce"]
            for side, team in (("1", h), ("2", a)):
                if _team_has(team, SAINT_WORDS) and c.sel in (side, side + "X", "X" + side):
                    sc, why = sc + 3, why + [f"{team} ha un santo nel nome"]
                other = a if side == "1" else h
                if _team_has(other, DEVIL_WORDS) and c.sel in (side, side + "X", "X" + side):
                    sc, why = sc + 2, why + ["mai stare dalla parte dei diavoli"]
            digits = f"{c.odds:.2f}".replace(".", "")
            if str(lucky) in digits:
                sc, why = sc + 1.5, why + [f"la quota ha il {lucky}, il numero fortunato di oggi"]
            if "17" in digits or digits.endswith("13"):
                continue  # numeri che portano male
            if c.market == "GGNG" and c.sel == "GG":
                sc, why = sc + 0.5, why + ["segnano tutti e due, cosi' nessuno ci resta male"]
            sc += rng.random()
            if sc >= 2:
                scored.append((sc, c, why))
        scored.sort(key=lambda x: x[0], reverse=True)
        picks = _unique_by_event(scored, lambda x: x[1])[:4]
        if len(picks) < 3:
            return []
        legs = [x[1] for x in picks]
        why = "; ".join(dict.fromkeys(w for x in picks for w in x[2][:1]))[:140]
        if len(legs) == 4:
            return [_quirky_slip(bankroll, 0.012, legs, f"Sistema della Nonna, con la copertura che non si sa mai: {why}",
                                 sys_code="3/4", cap=0.015)]
        return [_quirky_slip(bankroll, 0.010, legs, f"Tripla benedetta: {why}", kind_label="Tripla della Nonna")]


BLASONATE = (" juventus ", " internazionale ", " ac milan ", " roma ",
             " as roma ", " lazio ", " napoli ", " torino ", " fiorentina ", " genoa ", " bologna ", " sampdoria ",
             " real madrid ", " barcelona ", " atlético madrid ", " atletico madrid ", " athletic club ",
             " bayern munich ", " bayern ", " borussia dortmund ", " hamburg sv ", " manchester united ",
             " liverpool ", " arsenal ", " tottenham hotspur ", " everton ", " aston villa ", " nottingham forest ",
             " ajax ", " feyenoord ", " psv eindhoven ", " benfica ", " fc porto ", " porto ", " sporting cp ",
             " celtic ", " rangers ", " marseille ", " saint-étienne ", " anderlecht ", " boca juniors ",
             " river plate ", " peñarol ", " santos ", " flamengo ")
NUOVI_RICCHI = (" manchester city ", " paris saint-germain ", " psg ", " newcastle united ", " rb leipzig ",
                " hoffenheim ", " al-hilal ", " al-nassr ", " como ")


class IlConte(Bot):
    id, name, nick = "conte", "Il Conte", "il Nostalgico"
    description = ("Aristocratico del pallone: gioca solo le squadre blasonate 'di una volta', partite a scacchi "
                   "tra nobili decadute e sempre contro i nuovi ricchi. Il calcio moderno lo annoia.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        pool = _quirky_pool(cands, used, ctx, odds=(1.30, 2.90), markets=("1X2", "DNB", "DC", "OU2.5"))
        scored = []
        for c in pool:
            h, a = c.event.get("home"), c.event.get("away")
            bh, ba = _team_has(h, BLASONATE), _team_has(a, BLASONATE)
            rh, ra = _team_has(h, NUOVI_RICCHI), _team_has(a, NUOVI_RICCHI)
            sc, why = 0.0, ""
            if bh and ba:
                if (c.market == "OU2.5" and c.sel == "Under") or (c.market == "1X2" and c.sel == "X"):
                    sc, why = 3, f"{h}-{a}, partita a scacchi tra nobili"
            elif (rh and not ra) or (ra and not rh):
                want = ("X2", "2") if rh else ("1X", "1")
                if c.market in ("DC", "1X2", "DNB") and c.sel in want:
                    sc, why = 3, f"contro i nuovi ricchi del {h if rh else a}"
            elif bh != ba:
                side = "1" if bh else "2"
                if c.market in ("1X2", "DNB") and c.sel == side:
                    sc, why = 2.5, f"la storia del {h if bh else a}"
            if sc:
                scored.append((sc + rng.random(), c, why))
        scored.sort(key=lambda x: x[0], reverse=True)
        picks = _unique_by_event(scored, lambda x: x[1])[:3]
        if len(picks) < 2:
            return []
        legs = [x[1] for x in picks]
        why = "; ".join(dict.fromkeys(x[2] for x in picks))[:150]
        return [_quirky_slip(bankroll, 0.014, legs, f"Blasone e tradizione: {why}",
                             kind_label=f"{_multi_label(len(legs))} Aristocratica", cap=0.02)]


def _direction(market, sel):
    m, s = market or "", sel or ""
    if m in ("1X2", "ML", "DNB") or m.startswith("AH"):
        return {"1": "casa", "2": "ospite"}.get(s)
    if m == "DC":
        return {"1X": "casa", "X2": "ospite"}.get(s)
    if m == "COMBO":
        return {"1": "casa", "2": "ospite"}.get(s[:1])
    if m == "OU2.5" or m == "OU3.5" or m == "GGNG":
        return "gol" if s in ("Over", "GG") else "pochi" if s in ("Under", "NG") else None
    return None


AGAINST = {"casa": (("1X2", "2"), ("ML", "2"), ("DC", "X2")), "ospite": (("1X2", "1"), ("ML", "1"), ("DC", "1X")),
           "gol": (("OU2.5", "Under"), ("GGNG", "NG")), "pochi": (("OU2.5", "Over"), ("GGNG", "GG"))}


class BastianContrario(Bot):
    id, name, nick = "contrario", "Ottavio", "il Bastian Contrario"
    sports = ("soccer", "basketball", "tennis")
    description = ("Guarda cosa giocano gli altri agenti (calcio, basket, tennis) e fa esattamente il contrario: "
                   "se tutti dicono casa lui dice ospite, se tutti vedono gol lui vede uno 0-0. Piu' sono d'accordo, piu' ci va contro.")
    daily_max = 2

    def make_slips(self, cands, bankroll, rng, used, ctx):
        db = ctx.get("db")
        if not db:
            return []
        from .. import usage
        hidden = usage.bots_hidden()
        votes = {}
        for r in db.q("""SELECT l.event_id, l.market, l.selection, s.bot_id FROM legs l JOIN slips s ON s.id=l.slip_id
                         WHERE l.status='pending' AND s.bot_id != ?""", (self.id,)):
            if r["bot_id"] in hidden:
                continue
            d = _direction(r["market"], r["selection"])
            if d:
                votes.setdefault(r["event_id"], {}).setdefault(d, set()).add(r["bot_id"])
        by_event = ctx.get("by_event") or {}
        names = {b.id: b.name for b in ALL_BOTS}
        scored = []
        for eid, dirs in votes.items():
            if eid in used or eid not in by_event:
                continue
            d, who = max(dirs.items(), key=lambda kv: len(kv[1]))
            opts = [c for c in by_event[eid] if (c.market, c.sel) in AGAINST[d] and 1.45 <= c.odds <= 3.60]
            if not opts:
                continue
            c = max(opts, key=lambda x: x.odds) if rng.random() < 0.5 else rng.choice(opts)
            scored.append((len(who) + rng.random(), c, sorted(names.get(b, b) for b in who)))
        scored.sort(key=lambda x: x[0], reverse=True)
        picks = scored[:3]
        if len(picks) < 2:
            return []
        legs = [x[1] for x in picks]
        rivals = sorted({n for x in picks for n in x[2]})
        verb = "la vede" if len(rivals) == 1 else "la vedono"
        reason = f"Contro tutti: {', '.join(rivals[:5])} {verb} in un modo, io nell'altro"
        return [_quirky_slip(bankroll, 0.012, legs, reason, kind_label=f"{_multi_label(len(legs))} Contro Tutti",
                             cap=0.015)]
