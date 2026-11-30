"""Controlla che le chiavi gratuite di riserva (Groq, OpenRouter) funzionino: sceglie il miglior modello
gratuito del momento e gli fa scrivere un JSON di prova. Non stampa mai le chiavi."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from schedine import ai_agent as a  # noqa: E402

ok = 0
for pname, env, base in a.FREE_PROVIDERS + a.CHAT_ONLY_PROVIDERS:
    key = os.environ.get(env, "")
    if not key:
        print(f"{pname}: chiave {env} non impostata")
        continue
    for model in a._free_models(pname, key, base):
        try:
            resp = a._post(f"{base}/chat/completions", {"Authorization": f"Bearer {key}"},
                           {"model": model, "messages": [{"role": "user", "content":
                            'Rispondi solo con JSON: {"saluto": "ciao da CombiBet"}'}]}, timeout=60)
            txt = resp["choices"][0]["message"]["content"]
            print(f"{pname}: OK con {model} -> {str(txt)[:80]!r}")
            ok += 1
            break
        except Exception as e:
            code = getattr(e, "code", "")
            print(f"{pname}: {model} non risponde ({type(e).__name__} {code})")
print(f"provider funzionanti: {ok}")
