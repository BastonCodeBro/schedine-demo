"""Copia di Supabase: lettura del formato, impronte, chiave e apertura con gpg."""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("backup_supabase", ROOT / "scripts" / "backup_supabase.py")
bk = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bk)

FINTA = "-- @sezione permessi " + "a" * 32 + " 3"


def copia(sezioni):
    """Un file di copia come lo scrive public.backup_export."""
    out = bk.TESTATA + "2026-12-27T00:00:00Z\n"
    for nome, righe, testo in sezioni:
        out += f"-- @sezione {nome} {hashlib.md5(testo.encode()).hexdigest()} {righe}\n{testo}\n"
    return out


def completa(**cambi):
    base = {n: (0, f"-- {n}") for n in bk.STRUTTURA} | {n: (1, f"-- {n}") for n in bk.ESSENZIALI}
    base.update(cambi)
    return copia([(n, r, t) for n, (r, t) in base.items()])


class TestFormato(unittest.TestCase):
    def test_testi_che_imitano_un_marcatore(self):
        testo = f"INSERT 'riga\n{FINTA}\naltro 😀'\n"
        s = bk.sezioni(copia([("righe:public.user_posts", 2, testo), ("vuota", 0, ""), ("permessi", 0, "GRANT;")]))
        self.assertEqual(list(s), ["righe:public.user_posts", "vuota", "permessi"])
        self.assertEqual(s["righe:public.user_posts"][1:], (2, testo))
        self.assertEqual(s["permessi"][2], "GRANT;")

    def test_copia_rovinata(self):
        buona = copia([("a", 1, "uno"), ("b", 1, "due")])
        for rotta in (buona.replace("uno", "unx"), buona[:-3], "altro", copia([("a", 1, "x"), ("a", 1, "x")])):
            with self.assertRaises(bk.Errore):
                bk.sezioni(rotta)

    def test_copia_incompleta(self):
        bk.verifica(bk.sezioni(completa()))
        senza = bk.sezioni(completa())
        del senza["righe:public.profiles"]
        for s in (senza, bk.sezioni(completa(**{"righe:auth.users": (0, "")}))):
            with self.assertRaises(bk.Errore):
                bk.verifica(s)


class TestCifratura(unittest.TestCase):
    ENV = {"STATE_KEY": " chiave-uno\n", "SETTLE_SECRET": "segreto-due"}

    def test_la_ricetta_della_chiave_e_quella_del_database(self):
        sql = (ROOT / "supabase/migrations/20261227150000_copia_cifrata.sql").read_text(encoding="utf-8")
        self.assertIn("digest(v_chiave || ':' || btrim(p_secret, k_spazi), 'sha256')", sql)
        self.assertEqual(bk.chiave(" k ", "s\n"), hashlib.sha256(b"k:s").hexdigest())

    @unittest.skipUnless(shutil.which("gpg"), "gpg non installato")
    def test_scarica_e_apre(self):
        testo = completa()
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d, mock.patch.dict(os.environ, self.ENV):
            cifrata = subprocess.run(["gpg", "--homedir", d, "--batch", "--quiet", "--pinentry-mode", "loopback", "--passphrase", bk.chiave("chiave-uno", "segreto-due"),
                                      "--cipher-algo", "AES256", "--armor", "--symmetric"], input=testo.encode(), capture_output=True, check=False).stdout.replace(b"\r\n", b"\n")
            self.assertIn(b"END PGP MESSAGE", cifrata)  # il codice di uscita no: su Windows gpg si lamenta dell'agente ma cifra lo stesso
            sez = bk.sezioni(testo)
            risposta = {"id": 7, "sha256": hashlib.sha256(cifrata).hexdigest(), "sezioni": len(sez), "righe": sum(s[1] for s in sez.values()), "copia": cifrata.decode()}
            f = Path(d) / "copia.pgp"
            uscita = io.StringIO()
            with mock.patch.object(bk, "rpc", return_value=risposta), contextlib.redirect_stdout(uscita):
                self.assertEqual(bk.main(["scarica", str(f)]), 0)
            self.assertNotIn("segreto-due", uscita.getvalue())
            self.assertEqual(json.loads(Path(f"{f}.json").read_text(encoding="utf-8")), {"id": 7, "sha256": risposta["sha256"]})
            with mock.patch.object(bk, "rpc", return_value=True) as rpc, contextlib.redirect_stdout(uscita):
                self.assertEqual(bk.main(["conferma", str(f)]), 0)
                self.assertEqual(rpc.call_args[0][1]["p_id"], 7)
                f.write_bytes(cifrata + b" ")
                self.assertEqual(bk.main(["conferma", str(f)]), 1)
            f.write_bytes(cifrata)
            with mock.patch.dict(os.environ, {"SETTLE_SECRET": "altro"}), contextlib.redirect_stdout(uscita):
                self.assertEqual(bk.main(["controlla", str(f)]), 1)

    def test_file_mancante_messaggio_chiaro(self):
        uscita = io.StringIO()
        with mock.patch.dict(os.environ, self.ENV), contextlib.redirect_stdout(uscita):
            self.assertEqual(bk.main(["controlla", "file-che-non-esiste.pgp"]), 1)
        self.assertIn("mancante", uscita.getvalue().lower())

    def test_mai_sul_progetto_in_uso(self):
        with mock.patch.dict(os.environ, {**self.ENV, "RESTORE_DB_URL": "postgresql://postgres@db." + bk.SB_URL.split("//")[1]}), \
                mock.patch.object(bk, "apri") as apri, contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(bk.main(["ripristina", "x.pgp"]), 1)
            apri.assert_not_called()


class TestWorkflow(unittest.TestCase):
    def test_nome_citato_dall_avviso_e_riattivazione(self):
        yml = (ROOT / ".github/workflows/backup.yml").read_text(encoding="utf-8")
        nome = re.match(r"name: (.+)", yml)[1].strip()
        self.assertIn(nome, (ROOT / "supabase/migrations/20261227150000_copia_cifrata.sql").read_text(encoding="utf-8"))
        self.assertIn("backup.yml", (ROOT / ".github/workflows/schedine.yml").read_text(encoding="utf-8"))
        # l'artifact e' pubblico: si carica solo il file cifrato, mai la cartella
        self.assertEqual(re.findall(r"^\s+path: (.+)$", yml, re.M), ["supabase.pgp"])


if __name__ == "__main__":
    unittest.main()
