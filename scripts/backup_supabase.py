"""Copia di sicurezza di Supabase (account, profili, schedine, messaggi): scarica, controlla, ripristina.

  python scripts/backup_supabase.py scarica COPIA.pgp       chiede la copia al database (arriva gia' cifrata), la riapre e la controlla
  python scripts/backup_supabase.py conferma COPIA.pgp      dice al database che la copia e' al sicuro (senza conferma parte l'avviso)
  python scripts/backup_supabase.py controlla COPIA.pgp     riapre una copia e ne verifica le impronte
  python scripts/backup_supabase.py ripristina COPIA.pgp    ricrea tutto nel database VUOTO indicato da RESTORE_DB_URL e confronta

Segreti solo da variabili d'ambiente: STATE_KEY e SETTLE_SECRET (servono entrambi per aprire una copia), RESTORE_DB_URL.
I registri di GitHub Actions di questo progetto sono pubblici: qui non si stampano mai dati, solo nomi di sezioni e quantita'."""
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from schedine.supabase_cfg import SB_KEY, SB_URL  # noqa: E402

TESTATA = "-- CombiBet, copia di Supabase, formato 1, "
SEZIONE = re.compile(r"^-- @sezione (\S+) ([0-9a-f]{32}) (\d+)$", re.M)
STRUTTURA = {"preparazione", "sequenze", "tabelle", "funzioni", "valori_predefiniti", "vincoli", "indici", "viste", "contatori",
             "automatismi", "sicurezza_righe", "permessi", "programmati"}
# senza queste righe la copia non serve a niente: se mancano o sono vuote la copia non e' valida
ESSENZIALI = {"righe:auth.users", "righe:auth.identities", "righe:public.profiles", "righe:public.user_slips", "righe:private.cron_secrets"}
# diverse per natura tra il progetto vero e quello ripristinato
NON_CONFRONTABILI = {"preparazione", "programmati"}


class Errore(Exception):
    """Messaggio gia' pronto da mostrare: non contiene mai dati della copia."""


def segreto(nome):
    v = (os.environ.get(nome) or "").strip()
    if not v:
        raise Errore(f"Manca la variabile {nome}")
    return v


def chiave(state_key, settle_secret):
    """La stessa ricetta di public.backup_export: servono tutti e due i segreti."""
    return hashlib.sha256(f"{state_key.strip()}:{settle_secret.strip()}".encode()).hexdigest()


def rpc(nome, corpo, attesa=90):
    req = urllib.request.Request(f"{SB_URL}/rest/v1/rpc/{nome}", data=json.dumps(corpo).encode(), method="POST",
                                 headers={"apikey": SB_KEY, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=attesa) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            codice = str(json.loads(e.read().decode("utf-8")).get("code") or "")[:12]
        except (ValueError, AttributeError):
            codice = ""
        raise Errore(f"Il database ha risposto {e.code} {codice} a {nome}") from None
    except OSError as e:
        raise Errore(f"Database non raggiungibile ({type(e).__name__})") from None


def apri(percorso):
    """Decifra con gpg: la chiave passa dallo standard input, mai dalla riga di comando."""
    if not percorso.is_file():
        raise Errore(f"File della copia mancante: {percorso}")
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as casa:
        p = subprocess.run(["gpg", "--homedir", casa, "--batch", "--quiet", "--no-tty", "--pinentry-mode", "loopback", "--passphrase-fd", "0",
                            "--decrypt", str(percorso)],
                           input=chiave(segreto("STATE_KEY"), segreto("SETTLE_SECRET")).encode(), capture_output=True, check=False)
    if p.returncode != 0:
        raise Errore("La copia non si apre: chiave sbagliata o file rovinato")
    return p.stdout.decode("utf-8")


def sezioni(testo):
    """{nome: (md5, righe, sql)} nell'ordine del file. Ogni sezione deve corrispondere alla sua impronta."""
    if not testo.startswith(TESTATA):
        raise Errore("Formato della copia non riconosciuto")
    out, pos = {}, testo.index("\n") + 1
    while pos < len(testo):
        m = SEZIONE.match(testo, pos)
        if not m:
            raise Errore("Copia rovinata: sezione non leggibile")
        inizio = m.end() + 1
        # il prossimo marcatore vero e' quello che chiude un testo con l'impronta giusta
        for f in [x.start() for x in SEZIONE.finditer(testo, inizio)] + [len(testo)]:
            corpo = testo[inizio:f - 1]
            if hashlib.md5(corpo.encode(), usedforsecurity=False).hexdigest() == m[2]:
                break
        else:
            raise Errore(f"Copia rovinata: impronta sbagliata in {m[1]}")
        if m[1] in out:
            raise Errore(f"Copia rovinata: sezione doppia {m[1]}")
        out[m[1]] = (m[2], int(m[3]), corpo)
        pos = f
    return out


def verifica(sez):
    mancano = sorted((STRUTTURA | ESSENZIALI) - set(sez))
    if mancano:
        raise Errore("Copia incompleta, mancano: " + ", ".join(mancano))
    vuote = sorted(n for n in ESSENZIALI if not sez[n][1])
    if vuote:
        raise Errore("Copia incompleta, sezioni vuote: " + ", ".join(vuote))


def scarica(percorso):
    d = rpc("backup_export", {"p_secret": segreto("SETTLE_SECRET")})
    dati = d["copia"].encode("ascii")
    if hashlib.sha256(dati).hexdigest() != d["sha256"]:
        raise Errore("Copia arrivata incompleta")
    percorso.write_bytes(dati)
    sez = sezioni(apri(percorso))
    verifica(sez)
    if len(sez) != d["sezioni"] or sum(s[1] for s in sez.values()) != d["righe"]:
        raise Errore("La copia non corrisponde a quanto dichiarato dal database")
    Path(f"{percorso}.json").write_text(json.dumps({"id": d["id"], "sha256": d["sha256"]}), encoding="utf-8")
    print(f"Copia scaricata, riaperta e controllata: {len(sez)} sezioni, {len(dati) // 1024} KB cifrati")


def conferma(percorso):
    m = json.loads(Path(f"{percorso}.json").read_text(encoding="utf-8"))
    if hashlib.sha256(percorso.read_bytes()).hexdigest() != m["sha256"]:
        raise Errore("Il file e' cambiato dopo il controllo")
    if rpc("backup_confirm", {"p_secret": segreto("SETTLE_SECRET"), "p_id": m["id"], "p_sha256": m["sha256"]}, 30) is not True:
        raise Errore("Il database non riconosce questa copia")
    print("Copia confermata")


def psql(url, testo, *opzioni):
    return subprocess.run(["psql", url, "-X", "-q", "-A", "-t", "-F", "\t", "-v", "ON_ERROR_STOP=1", *opzioni, "-f", "-"],
                          input=testo.encode("utf-8"), capture_output=True, check=False)


def ripristina(percorso):
    url = segreto("RESTORE_DB_URL")
    if SB_URL.split("//")[1].split(".")[0] in url:
        raise Errore("RESTORE_DB_URL indica il progetto in uso: il ripristino si fa solo su un progetto nuovo e vuoto")
    testo = apri(percorso)
    sez = sezioni(testo)
    verifica(sez)
    prima = "\\set VERBOSITY sqlstate\n\\o /dev/null\n"
    p = psql(url, prima + testo, "--single-transaction")
    if p.returncode != 0:
        # si dicono solo codice d'errore e sezione: il messaggio completo potrebbe contenere dati
        m = re.search(rb":(\d+): (?:ERROR|FATAL|PANIC):\s+([0-9A-Z]{5})", p.stderr)
        dove = "?"
        if m:
            fino = "\n".join((prima + testo).split("\n")[:int(m[1])])
            nomi = [x[1] for x in SEZIONE.finditer(fino)]
            dove = nomi[-1] if nomi else "inizio"
        raise Errore(f"Ripristino fermato, niente e' stato scritto: errore {m[2].decode() if m else 'di collegamento'} nella sezione {dove}")
    p = psql(url, "SELECT nome, md5(testo), righe FROM private.backup_sections();")
    if p.returncode != 0:
        raise Errore("Ripristino scritto, ma il confronto non e' riuscito")
    nuove = {r[0]: (r[1], int(r[2])) for r in (x.split("\t") for x in p.stdout.decode("utf-8").splitlines() if x)}
    diverse = []
    for nome, (md5, righe, _) in sez.items():
        n = nuove.get(nome)
        # le tabelle di Supabase possono avere colonne in piu' o in meno da una versione all'altra: li' contano le righe
        solo_conteggio = nome.startswith(("righe:auth.", "righe:storage."))
        if nome not in NON_CONFRONTABILI and (not n or n[1] != righe or (n[0] != md5 and not solo_conteggio)):
            diverse.append(nome)
    if diverse:
        raise Errore("Ripristino diverso dall'originale in: " + ", ".join(diverse))
    print(f"Ripristino riuscito: {len(sez)} sezioni ricreate e confrontate con l'originale")


AZIONI = {"scarica": scarica, "conferma": conferma, "ripristina": ripristina,
          "controlla": lambda p: (verifica(sezioni(apri(p))), print("Copia integra"))}


def main(argv):
    if len(argv) != 2 or argv[0] not in AZIONI:
        print(__doc__)
        return 2
    try:
        AZIONI[argv[0]](Path(argv[1]))
        return 0
    except Errore as e:
        print(f"::error::{e}" if os.environ.get("GITHUB_ACTIONS") else f"Errore: {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
