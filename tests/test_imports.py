"""Ogni import relativo del pacchetto schedine (anche quelli dentro le funzioni, che girano solo nel giro)
deve puntare a un modulo esistente: dopo uno spostamento di file un import rotto ferma Sofia senza errori nei test."""
import ast
import importlib.util
import os
import unittest

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "schedine")


class RelativeImports(unittest.TestCase):
    def test_relative_imports_resolve(self):
        broken = []
        for dirpath, _dirs, files in os.walk(ROOT):
            for f in files:
                if not f.endswith(".py"):
                    continue
                path = os.path.join(dirpath, f)
                rel = os.path.relpath(path, os.path.dirname(ROOT))[:-3].replace(os.sep, ".")
                pkg = rel[: -len(".__init__")] if rel.endswith(".__init__") else rel.rsplit(".", 1)[0]
                with open(path, encoding="utf-8") as fh:
                    tree = ast.parse(fh.read(), path)
                for node in ast.walk(tree):
                    if not isinstance(node, ast.ImportFrom) or not node.level:
                        continue
                    base = importlib.util.resolve_name("." * node.level + (node.module or ""), pkg)
                    names = [base] if node.module else [f"{base}.{a.name}" for a in node.names]
                    for name in names:
                        if importlib.util.find_spec(name) is None and (node.module or importlib.util.find_spec(base) is None):
                            broken.append(f"{os.path.relpath(path)}:{node.lineno} -> {name}")
        self.assertEqual(broken, [], "import relativi rotti:\n" + "\n".join(broken))


if __name__ == "__main__":
    unittest.main()
