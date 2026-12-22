"""Controlla i modelli IA gratuiti (Gemini, NVIDIA, Groq, OpenRouter :free): quali ci sono, il loro punteggio nella
classifica di Artificial Analysis e quanto ci mettono, in streaming, a scrivere una schedina con un menu lungo come
quello vero di Sofia. I modelli si provano in parallelo; le chiavi non si stampano mai. Dei Gemini si legge solo
l'elenco: provarli consumerebbe le poche richieste gratuite del giorno."""
import os
import sys
import time
import urllib.error
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from schedine import ai_agent as a  # noqa: E402
from schedine import model_rank as mr  # noqa: E402

MIN_SCORE = 18
TOTAL_S = int(os.environ.get("CHECK_TOTAL_S", "280"))
SQUADRE = ["Inter", "Milan", "Juventus", "Napoli", "Roma", "Lazio", "Atalanta", "Bologna", "Torino", "Fiorentina",
           "Genoa", "Udinese", "Lecce", "Cagliari", "Parma", "Como", "Verona", "Empoli", "Monza", "Pisa"]


def _prompt():
    righe = []
    for n in range(24):
        h, w = SQUADRE[n % 20], SQUADRE[(n * 7 + 3) % 20]
        righe.append(
            f"P{n + 1} | Serie A | {h} - {w} | 2026-12-23 18:00 UTC\n"
            f"  CASA {h}: {n % 20 + 1}°/20 (28pt, DR +{n % 9}) | ultime5 VVPNV (2.0pt/g, avv.1.4, gf 1.8/gs 0.9) | xG5 1.71/0.98, sot 5.1 "
            f"| sede VVNPV (2.1pt/g) | riposo 7gg\n"
            f"  OSPITE {w}: {(n * 3) % 20 + 1}°/20 (17pt, DR -{n % 7}) | ultime5 PPVNP (0.8pt/g, avv.1.6, gf 0.9/gs 1.6) | xG5 0.95/1.60, sot 3.3 "
            f"| sede PNPVP (0.8pt/g) | riposo 4gg | assenze: titolare 1, titolare 2\n"
            "  H2H: 2-1, 1-1, 0-2, 3-0 (media gol 2.5)\n  notizie/social: turno pieno, qualche rotazione [imp.casa +2, gol +0.1, fid 0.6]\n"
            "  modello Dixon-Coles: gol attesi 1.72 - 0.93\n"
            f"  1X2:1 @{1.5 + n % 5 / 10:.2f} prob 60%, sharp 61%\n  1X2:X @4.10 prob 23%\n  1X2:2 @6.20 prob 15%\n"
            "  OU2.5:Over @1.85 prob 53%\n  OU2.5:Under @1.95 prob 47%\n  GGNG:GG @1.90 prob 50%\n"
            "  altri mercati: MG:2-4 @1.55 61%~ | COMBO:1+Over @2.40 38%~ | AH-1.5:1 @2.55 37% | HOU1.5:Over @1.70 56%~")
    return ("Sei un'analista calcistica. Componi una schedina DEMO di 3 selezioni su partite diverse, solo dove forma, "
            "classifica, notizie e quote concordano.\n" + "\n".join(righe)
            + '\n\nRispondi SOLO con JSON valido: {"schedine": [{"tipo": "multipla", "puntata_pct": 2.0, "selezioni": '
              '[{"partita": "P1", "mercato": "1X2", "esito": "1"}], "motivazione": "una frase in italiano"}]}')


def _prova(e, prompt):
    t0 = time.time()
    body = {"model": e["model"], "messages": [{"role": "user", "content": prompt}], "max_tokens": 16384, "temperature": 0.3}
    try:
        txt, first, finish = a._post_stream(f"{e['base']}/chat/completions", {"Authorization": f"Bearer {os.environ[e['env']].strip()}"},
                                            body, total_s=TOTAL_S, idle_s=150)
        data = a._parse_json_text(txt)
        n = len(((data.get("schedine") or [{}])[0] or {}).get("selezioni") or []) if isinstance(data, dict) else 0
        return f"OK   prima parola {first or 0:5.1f}s, totale {time.time() - t0:5.1f}s, {n} selezioni, fine={finish}"
    except Exception as ex:
        return f"FAIL dopo {time.time() - t0:5.1f}s: {type(ex).__name__} {getattr(ex, 'code', '')} {str(ex)[:110]}"


def prova_gemini():
    """Helium e Hydrogen con piu' livelli di ragionamento sullo stesso menu: consuma una richiesta del giorno a prova."""
    key = os.environ["GEMINI_API_KEY"]
    tutti = [it["name"] for it in a.list_all_models(key)]
    print("elenco completo:", ", ".join(n for n in tutti if n.startswith("gemini") and not any(
        b in n for b in ("tts", "image", "live", "embedding", "robotics", "computer", "transcribe", "omni", "banana"))))
    nome = next((n for n in ("gemini-helium", "gemini-4-helium") if n in tutti), "gemini-helium")
    prompt = _prompt()
    for model, livello in ((nome, "high"), (nome, "xhigh"), (nome, "medium"), ("gemini-4-hydrogen", "high")):
        t0 = time.time()
        body = {"model": model, "input": prompt, "store": False, "generation_config": {"thinking_level": livello}}
        try:
            r = a._post(f"{a.API_V1}/interactions", {"x-goog-api-key": key}, body, timeout=300)
            d = a._parse_json_text(a._extract_interaction_text(r))
            u = r.get("usage") or {}
            print(f"{model} {livello}: OK in {time.time() - t0:.1f}s, token ragionati {u.get('total_thought_tokens')}, "
                  f"scritti {u.get('total_output_tokens')}, letti {u.get('total_input_tokens')}, "
                  f"{len(((d.get('schedine') or [{}])[0]).get('selezioni') or [])} selezioni")
        except urllib.error.HTTPError as ex:
            print(f"{model} {livello}: HTTP {ex.code} dopo {time.time() - t0:.1f}s {ex.read().decode('utf-8', 'replace')[:260]}")
        except Exception as ex:
            print(f"{model} {livello}: {type(ex).__name__} dopo {time.time() - t0:.1f}s {str(ex)[:120]}")


def main():
    if "gemini" in sys.argv[1:]:
        return prova_gemini()
    data = mr._aa_rows()
    rows = sorted(data["rows"], key=lambda r: -r["score"])
    print(f"classifica: fonte {data['source']}, indice v{data.get('version')}, {len(rows)} modelli")
    for r in rows[:45]:
        print(f"   {r['score']:5.1f}  {r['name']}  [{r.get('slug')}]  {r.get('tps') or ''}")
    print("Gemini/Gemma in classifica:", "; ".join(f"{r['name']}={r['score']:.0f}" for r in rows if "gem" in r["name"].lower()))
    if os.environ.get("GEMINI_API_KEY"):
        names = a._filter_text_gemini(a._list_models(os.environ["GEMINI_API_KEY"]))
        print("Gemini nel piano:", "; ".join(f"{m}={mr.gemini_score(m)[0]:.0f}({mr.gemini_score(m)[2]})" for m in names))
    todo = []
    for pname, env, base in mr.PROVIDERS:
        key = os.environ.get(env, "").strip()
        if not key:
            print(f"{pname}: chiave {env} non impostata")
            continue
        try:
            ids = mr._list(pname, key, base)
        except Exception as e:
            print(f"{pname}: elenco modelli non disponibile ({type(e).__name__} {getattr(e, 'code', '')})")
            continue
        scored = sorted(((mr.score(i)[0], i) for i in ids if mr.score(i)[0] is not None), reverse=True)
        print(f"{pname}: {len(ids)} modelli; in classifica: " + "; ".join(f"{i}={s:.0f}" for s, i in scored))
        print(f"   senza punteggio: {', '.join(sorted(i for i in ids if mr.score(i)[0] is None))[:1500]}")
        todo += [{"provider": pname, "env": env, "base": base, "model": i, "score": s} for s, i in scored if s >= MIN_SCORE]
    prompt = _prompt()
    print(f"\nprova con {len(prompt)} caratteri, al massimo {TOTAL_S}s a modello, {len(todo)} modelli in parallelo")
    with ThreadPoolExecutor(max_workers=max(1, min(12, len(todo) or 1))) as pool:
        for e, res in zip(todo, pool.map(lambda e: _prova(e, prompt), todo)):
            print(f"{e['score']:5.1f} {e['provider']}:{e['model']:42s} {res}")


if __name__ == "__main__":
    main()
