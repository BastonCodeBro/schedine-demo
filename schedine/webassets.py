"""Lo script del sito (app.js) si scrive in piu' file, uno per area, in schedine/static/js/ (01-base.js,
02-accesso.js, ...). Qui si uniscono nell'ordine del nome: il risultato e' un unico app.js, identico a come
sarebbe scritto in un file solo, servito dal server locale e pubblicato dal giro nel cloud.

Per modificare il sito si cambia il file giusto in static/js/; un nuovo file si aggiunge con il numero che
lo mette al posto giusto nella sequenza (il codice di un file vede tutto quello dei file precedenti)."""
import glob
import os

STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
PARTS_DIR = os.path.join(STATIC, "js")


def app_js_parts() -> list:
    return sorted(glob.glob(os.path.join(PARTS_DIR, "*.js")))


def app_js() -> bytes:
    parts = app_js_parts()
    if not parts:
        raise FileNotFoundError(f"nessun file in {PARTS_DIR}")
    out = []
    for p in parts:
        with open(p, "rb") as f:
            out.append(f.read())
    return b"\n".join(out)


def write_app_js(path: str) -> None:
    with open(path, "wb") as f:
        f.write(app_js())


if __name__ == "__main__":
    import sys
    write_app_js(sys.argv[1] if len(sys.argv) > 1 else "app.js")
