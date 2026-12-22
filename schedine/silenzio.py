"""Errori che si possono ignorare senza fermare il giro (una riga rotta, un dato facoltativo che manca), ma da non
nascondere: ognuno si segnala una volta per giro nel log e alla fine si stampa quanti sono stati, punto per punto.
Nel log pubblico va solo il tipo dell'errore, mai il messaggio, che potrebbe contenere dati."""
from collections import Counter

_seen = Counter()


def ignored(where, exc):
    k = f"{where} {type(exc).__name__}"
    _seen[k] += 1
    if _seen[k] == 1:
        print(f"[ignorato] {k}")


def summary():
    """Riga riassuntiva del giro, vuota se non e' stato ignorato nulla."""
    if not _seen:
        return ""
    return f"errori ignorati: {sum(_seen.values())} — " + ", ".join(f"{k} x{n}" for k, n in _seen.most_common(12))


def reset():
    _seen.clear()
