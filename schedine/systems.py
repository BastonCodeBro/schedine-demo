"""Motore matematico per sistemi a correzione d'errore, fisse e integrali."""
import itertools
import math

# Preset supportati: (ks_func(n_legs, bankers), short_label, long_name)
SYSTEM_PRESETS = {
    "2/3": ([2], "Sistema 2/3", "Sistema 2/3 (correzione d'errore)"),
    "3/4": ([3], "Sistema 3/4", "Sistema 3/4 (correzione d'errore)"),
    "4/5": ([4], "Sistema 4/5", "Sistema 4/5 (correzione d'errore)"),
    "3/5": ([3], "Sistema 3/5", "Sistema 3/5 (correzione 2 errori)"),
    "2/4": ([2], "Sistema 2/4", "Sistema 2/4 (correzione 2 errori)"),
    "4/6": ([4], "Sistema 4/6", "Sistema 4/6 (correzione 2 errori)"),
    "5/6": ([5], "Sistema 5/6", "Sistema 5/6 (correzione d'errore)"),
    "3/4+4/4": ([3, 4], "Sistema 3/4 + 4/4", "Sistema 3/4 + quadrupla"),
    "4/5+5/5": ([4, 5], "Sistema 4/5 + 5/5", "Sistema 4/5 + quintupla"),
    "trixie": ([2, 3], "Trixie", "Sistema Trixie (3 doppie + 1 tripla)"),
    "patent": ([1, 2, 3], "Patent", "Sistema Patent (3 singole + 3 doppie + 1 tripla)"),
    "yankee": ([2, 3, 4], "Yankee", "Sistema Yankee (6 doppie + 4 triple + 1 quadrupla)"),
    "canadian": ([2, 3, 4, 5], "Canadian", "Sistema Canadian (26 colonne)"),
}


def iter_columns(n_legs, ks, bankers=0):
    """Genera le tuple di indici delle colonne del sistema (le fisse sono sempre i primi `bankers` indici)."""
    if n_legs < 2:
        raise ValueError(f"Un sistema richiede almeno 2 selezioni (ricevute {n_legs})")
    if not (0 <= bankers < n_legs):
        raise ValueError(f"Numero di fisse non valido: {bankers} su {n_legs} selezioni")
    rotating = n_legs - bankers
    if not ks:
        raise ValueError("Lista ks vuota")
    for k in ks:
        if k < 1 or k > rotating:
            raise ValueError(f"k={k} fuori intervallo per {rotating} giranti ({bankers} fisse)")
    fixed = tuple(range(bankers))
    cols = []
    for k in ks:
        for comb in itertools.combinations(range(bankers, n_legs), k):
            cols.append(fixed + comb)
    return cols


def build_system_spec(odds_list, total_stake, ks, bankers=0, code="", name="", short=""):
    """Costruisce lo spec completo del sistema con metriche matematiche esatte."""
    n_legs = len(odds_list)
    cols = iter_columns(n_legs, ks, bankers=bankers)
    n_cols = len(cols)
    unit_stake = total_stake / n_cols
    sum_mult = 0.0
    for col in cols:
        sum_mult += math.prod(float(odds_list[i]) for i in col)
    max_payout = unit_stake * sum_mult
    effective_odds = sum_mult / n_cols
    return {
        "kind": "system",
        "code": code,
        "name": name or short or code,
        "short": short or code,
        "ks": list(ks),
        "bankers": int(bankers),
        "legs": n_legs,
        "columns": n_cols,
        "unit_stake": round(unit_stake, 4),
        "max_payout": round(max_payout, 2),
        "effective_odds": round(effective_odds, 2),
        "min_hits": int(bankers) + min(ks),
    }


def make_system(code, odds_list, total_stake, bankers=0):
    """Costruisce un sistema dato il codice preset o 'fisse'."""
    c = str(code or "").strip().lower()
    n_legs = len(odds_list)
    if c == "fisse":
        if bankers < 1 or n_legs - bankers < 2:
            raise ValueError(f"Sistema con fisse non valido: bankers={bankers}, n_legs={n_legs}")
        rotating = n_legs - bankers
        k = max(2, rotating - 1)
        ks = [k]
        b_lbl = "1 Fissa" if bankers == 1 else f"{bankers} Fisse"
        short = f"{b_lbl} + {k}/{rotating}"
        name = f"Sistema {short} (fisse + correzione d'errore)"
        return build_system_spec(odds_list, total_stake, ks, bankers=bankers, code="fisse", name=name, short=short)

    if c not in SYSTEM_PRESETS:
        raise ValueError(f"Codice sistema sconosciuto: {code}")
    ks, short, name = SYSTEM_PRESETS[c]
    return build_system_spec(odds_list, total_stake, ks, bankers=bankers, code=c, name=name, short=short)


def respec_for_stake(spec, odds_list, total_stake):
    """Ricalcola unit_stake, max_payout ed effective_odds sulla puntata effettiva."""
    return build_system_spec(
        odds_list,
        total_stake,
        spec["ks"],
        bankers=spec.get("bankers", 0),
        code=spec.get("code", ""),
        name=spec.get("name", ""),
        short=spec.get("short", ""),
    )


_PRESET_LEGS = {
    "2/3": 3, "3/4": 4, "4/5": 5, "3/5": 5, "2/4": 4, "4/6": 6, "5/6": 6,
    "3/4+4/4": 4, "4/5+5/5": 5, "trixie": 3, "patent": 3, "yankee": 4, "canadian": 5,
}


def adapt_system(code, odds_list, total_stake, bankers=0):
    """Adatta con grazia la richiesta di Sofia al numero effettivo di selezioni sopravvissute.

    Restituisce None se conviene una multipla secca (es. 2 selezioni o richiesta esplicita 'multipla').
    """
    n_legs = len(odds_list)
    if n_legs < 2:
        raise ValueError("Servono almeno 2 selezioni")
    c = str(code or "").strip().lower()
    if not c or c == "multipla" or n_legs == 2:
        return None
    b = max(0, min(int(bankers or 0), n_legs - 2))
    if c == "fisse" or b >= 1:
        if b >= 1 and n_legs - b >= 2:
            return make_system("fisse", odds_list, total_stake, bankers=b)
        b = 0
    if c in SYSTEM_PRESETS:
        exp_n = _PRESET_LEGS.get(c)
        if exp_n is None or n_legs == exp_n:
            ks, _, _ = SYSTEM_PRESETS[c]
            if all(1 <= k <= n_legs for k in ks):
                return make_system(c, odds_list, total_stake, bankers=0)
    # Fallback al sistema naturale per n_legs
    if n_legs == 3:
        return make_system("trixie" if c in ("yankee", "canadian", "trixie", "patent") else "2/3", odds_list, total_stake)
    if n_legs == 4:
        return make_system("yankee" if c in ("yankee", "canadian", "trixie", "patent") else "3/4", odds_list, total_stake)
    if n_legs == 5:
        return make_system("canadian" if c == "canadian" else "3/5" if c == "3/5" else "4/5", odds_list, total_stake)
    return make_system("4/6" if c in ("3/5", "yankee", "canadian") else "5/6", odds_list, total_stake)


def settle_slip(stake, legs_rows, system_spec=None):
    """Referta una schedina (multipla secca o sistema).

    Restituisce (status, payout, meta_dict_or_None).
    """
    if not legs_rows:
        return "void", round(float(stake), 2), None

    if not system_spec:
        lost = any(l["status"] == "lost" for l in legs_rows)
        if lost:
            return "lost", 0.0, None
        voids = sum(1 for l in legs_rows if l["status"] == "void")
        if voids == len(legs_rows):
            return "void", round(float(stake), 2), None
        mult = 1.0
        for l in legs_rows:
            if l["status"] == "won":
                mult *= float(l["odds"])
        return "won", round(float(stake) * mult, 2), None

    cols = iter_columns(len(legs_rows), system_spec["ks"], bankers=system_spec.get("bankers", 0))
    n_cols = len(cols)
    if all(l["status"] == "void" for l in legs_rows):
        return "void", round(float(stake), 2), {"won_columns": 0, "void_columns": n_cols, "total_columns": n_cols}

    unit = float(stake) / n_cols
    tot = 0.0
    won_cols = 0
    void_cols = 0
    for col in cols:
        statuses = [legs_rows[i]["status"] for i in col]
        if "lost" in statuses:
            continue
        if all(st == "void" for st in statuses):
            tot += unit
            void_cols += 1
            continue
        mult = 1.0
        for i in col:
            if legs_rows[i]["status"] == "won":
                mult *= float(legs_rows[i]["odds"])
        tot += unit * mult
        won_cols += 1

    payout = round(tot, 2)
    if won_cols == 0 and void_cols == n_cols:
        status = "void"
    elif won_cols == 0 or payout <= 0.0:
        status = "lost"
    else:
        status = "won"
    return status, payout, {"won_columns": won_cols, "void_columns": void_cols, "total_columns": n_cols}


def describe_system(spec):
    """Descrizione sintetica leggibile in italiano del sistema."""
    if not spec:
        return ""
    errs = spec["legs"] - spec["min_hits"]
    err_txt = "integrale" if errs <= 0 else ("vinci anche con 1 errore" if errs == 1 else f"vinci anche con {errs} errori")
    unit_txt = f"{spec['unit_stake']:.2f}".replace(".", ",")
    return f"{spec['name']} ({spec['columns']} colonne da {unit_txt} € · {err_txt})"
