"""Banco di prova: misura modello e regole sulle partite gia' giocate, prima di cambiare gli agenti.

    python scripts/banco_prova.py [cartella per i CSV]

Usa solo dati pubblici e gratuiti (CSV di football-data.co.uk: risultati, xG, quote prima della partita e di chiusura),
nessuna chiave e nessuna IA. Ogni previsione usa soltanto le partite precedenti. Accanto a ogni differenza c'e' l'errore
standard: sotto due errori standard puo' essere solo fortuna.
  1. il modello statistico coi gol e con gli xG, contro le quote di chiusura;
  2. quanto peso merita il modello accanto al mercato;
  3. le quote prima della partita contro quelle di chiusura, e se la variazione dice qualcosa in piu';
  4. quanto "valore" visto su una quota vecchia esiste ancora alla quota nuova."""
import csv
import io
import math
import os
import sys
import tempfile
import urllib.request
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from schedine.markets import market_probabilities, power_novig  # noqa: E402
from schedine.model import Ratings, fit_league  # noqa: E402
from schedine.providers.footballdata import FD_LEAGUE_MAP, _season_code  # noqa: E402

MEMORY_DAYS = 270                       # come la tabella results dal vivo
XG_WEIGHTS = (0.0, 0.3, 0.55, 0.8, 1.0)
SELS = ("1", "X", "2")


def seasons(now=None):
    y = int(_season_code(now)[:2])
    return [f"{k:02d}{k + 1:02d}" for k in (y - 2, y - 1, y)]


def download(folder):
    os.makedirs(folder, exist_ok=True)
    todo = []
    for s in seasons():
        for code in FD_LEAGUE_MAP.values():
            path = os.path.join(folder, f"{s}-{code}.csv")
            if not os.path.exists(path):
                todo.append((f"https://www.football-data.co.uk/mmz4281/{s}/{code}.csv", path))

    def get(item):
        url, path = item
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 CombiBet/2.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                data = r.read(2_500_000)
            with open(path, "wb") as f:
                f.write(data)
        except Exception as e:
            print(f"[banco] {url.rsplit('/', 2)[-2:]}: {type(e).__name__}")
    with ThreadPoolExecutor(max_workers=6) as pool:
        list(pool.map(get, todo))


def _num(row, key):
    try:
        v = float(row.get(key) or "")
        return v if math.isfinite(v) else None
    except ValueError:
        return None


def _odds(row, prefix):
    o = {s: _num(row, prefix + k) for s, k in zip(SELS, "HDA")}
    return o if all(v and v > 1 for v in o.values()) else None


def load(folder, code):
    rows = []
    for s in seasons():
        path = os.path.join(folder, f"{s}-{code}.csv")
        if not os.path.exists(path):
            continue
        with open(path, "rb") as f:
            text = f.read().decode("utf-8-sig", "replace")
        for r in csv.DictReader(io.StringIO(text)):
            hg, ag = _num(r, "FTHG"), _num(r, "FTAG")
            try:
                day = datetime.strptime(r.get("Date") or "", "%d/%m/%Y").date()
            except ValueError:
                continue
            if hg is None or ag is None or not r.get("HomeTeam"):
                continue
            rows.append({"day": day.isoformat(), "home_id": r["HomeTeam"], "away_id": r["AwayTeam"], "hg": int(hg), "ag": int(ag),
                         "xg_h": _num(r, "HxG"), "xg_a": _num(r, "AxG"), "res": "1" if hg > ag else ("X" if hg == ag else "2"),
                         "pre": _odds(r, "Avg"), "pre_max": _odds(r, "Max"), "close": _odds(r, "AvgC"), "close_max": _odds(r, "MaxC")})
    rows.sort(key=lambda r: r["day"])
    return rows


class _Rows:
    """Il minimo che serve a Ratings per leggere le partite senza un database."""

    def __init__(self, rows):
        self.rows = rows

    def q(self, sql, args=()):
        return self.rows if "FROM results" in sql else []

    def get_meta(self, key, default=None):
        return default


def model_league(args):
    """Previsioni 1X2 settimana per settimana di un campionato, con ogni peso degli xG: solo partite con xG e chiusura."""
    folder, code = args
    rows = load(folder, code)
    first = next((r["day"] for r in rows if r["xg_h"] is not None), None)
    if not first:
        return []
    out, fits, week, rt = [], {}, None, None
    for r in rows:
        if r["day"] < first or r["xg_h"] is None or not r["close"] or not r["pre"]:
            continue
        d = date.fromisoformat(r["day"])
        wk = d - timedelta(days=d.weekday())
        if wk != week:
            week = wk
            lo = (wk - timedelta(days=MEMORY_DAYS)).isoformat()
            past = [x for x in rows if lo <= x["day"] < wk.isoformat()]
            past = [{**x, "league_key": code} for x in past]
            fits = {w: fit_league(past, today=wk, xg_weight=w) for w in XG_WEIGHTS} if past else {}
            rt = Ratings(_Rows(past))  # stesso modello del sito, con l'Elo di quelle partite
        probs = {}
        for w, fit in fits.items():
            if not fit:
                continue
            rt.leagues = {code: fit}
            lam = rt._predict_league({"league_key": code, "extra": {"home_id": r["home_id"], "away_id": r["away_id"]}})
            if lam:
                probs[w] = market_probabilities(*lam, rho=fit["rho"])["1X2"]
        if len(probs) == len(XG_WEIGHTS):
            out.append({"res": r["res"], "pre": power_novig(r["pre"]), "close": power_novig(r["close"]), "model": probs,
                        "late": sum(1 for x in rows if first <= x["day"] < wk.isoformat()) >= 60})
    return out


def mean_se(v):
    n = len(v)
    m = sum(v) / n
    return m, math.sqrt(sum((x - m) ** 2 for x in v) / max(1, n - 1) / n)


def ll(p, res):
    return -math.log(max(0.01, min(0.99, p[res])))


def best_weight(items):
    """Peso w che minimizza il Brier di (1-w)*base + w*altro, con errore standard (partita per partita)."""
    nums, dens = [], []
    for base, other, res in items:
        a = b = 0.0
        for s in SELS:
            diff = other[s] - base[s]
            a += ((1.0 if s == res else 0.0) - base[s]) * diff
            b += diff * diff
        nums.append(a)
        dens.append(b)
    w = sum(nums) / sum(dens)
    se = math.sqrt(sum((a - w * b) ** 2 for a, b in zip(nums, dens))) / sum(dens)
    return w, se


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "combibet-banco")
    download(folder)
    codes = list(FD_LEAGUE_MAP.values())
    with ProcessPoolExecutor(max_workers=max(1, (os.cpu_count() or 2) // 2)) as pool:
        games = [g for part in pool.map(model_league, [(folder, c) for c in codes]) for g in part]
    print(f"Banco di prova del {datetime.now(timezone.utc):%d/%m/%Y}: {len(codes)} campionati, stagioni {', '.join(seasons())}")

    for name, sub in (("tutte le partite con xG", games), ("solo con almeno 60 partite con xG alle spalle", [g for g in games if g["late"]])):
        if len(sub) < 100:
            continue
        print(f"\n1. Modello statistico, {name}: {len(sub)}")
        print(f"   quote di chiusura       log loss {mean_se([ll(g['close'], g['res']) for g in sub])[0]:.4f}")
        print(f"   quote prima della gara  log loss {mean_se([ll(g['pre'], g['res']) for g in sub])[0]:.4f}")
        for w in XG_WEIGHTS:
            m = mean_se([ll(g["model"][w], g["res"]) for g in sub])[0]
            d, se = mean_se([ll(g["model"][w], g["res"]) - ll(g["model"][0.0], g["res"]) for g in sub])
            bw, bse = best_weight([(g["pre"], g["model"][w], g["res"]) for g in sub])
            print(f"   modello, xG al {w * 100:3.0f}%     log loss {m:.4f}  contro i soli gol {d:+.4f} (+/- {se:.4f})  "
                  f"2. peso accanto alle quote {bw * 100:+.0f}% (+/- {bse * 100:.0f})")

    rows = [r for c in codes for r in load(folder, c) if r["pre"] and r["close"]]
    fair = [(power_novig(r["pre"]), power_novig(r["close"]), r) for r in rows]
    d, se = mean_se([ll(c, r["res"]) - ll(p, r["res"]) for p, c, r in fair])
    print(f"\n3. Quote: {len(rows)} partite. Chiusura contro quote precedenti: log loss {d:+.4f} (+/- {se:.4f}); sotto zero = la nuova e' migliore")
    w, wse = best_weight([(p, c, r["res"]) for p, c, r in fair])
    print(f"   quanta della variazione conviene seguire: {w * 100:.0f}% (+/- {wse * 100:.0f}); 100% = basta la quota nuova, oltre = la variazione continua")

    print("\n4. Valore visto con la quota vecchia (la migliore prima della gara contro il prezzo giusto)")
    for label, ref in (("prezzo giusto vecchio", 0), ("prezzo giusto nuovo, quota vecchia non piu' valida", 1)):
        still, old_roi, new_roi = [], [], []
        for p, c, r in fair:
            if not r["pre_max"] or not r["close_max"]:
                continue
            fp = (p, c)[ref]
            for s in SELS:
                if fp[s] * r["pre_max"][s] - 1 >= 0.02 and r["pre_max"][s] <= 3.5:
                    hit = r["res"] == s
                    still.append(c[s] * r["close_max"][s] - 1 >= 0.02)
                    old_roi.append((r["pre_max"][s] if hit else 0.0) - 1)
                    new_roi.append((r["close_max"][s] if hit else 0.0) - 1)
        if len(old_roi) < 30:
            continue
        a, ase = mean_se(old_roi)
        b, bse = mean_se(new_roi)
        print(f"   {label}: {len(old_roi)} giocate; valore ancora presente nel {100 * sum(still) / len(still):.0f}%; "
              f"resa alla quota vecchia {a * 100:+.1f}% (+/- {ase * 100:.1f}), alla quota nuova {b * 100:+.1f}% (+/- {bse * 100:.1f})")


if __name__ == "__main__":
    main()
