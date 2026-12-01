"""Genera icone PWA, Android (mipmap) e Windows (.ico) da schedine/static/logo.svg."""
import os
import subprocess
import tempfile
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SVG_PATH = ROOT / "schedine" / "static" / "logo.svg"
OUT_PWA = ROOT / "schedine" / "static" / "icons"
OUT_WIN_ICO = ROOT / "desktop" / "combibet.ico"
OUT_ANDROID_RES = ROOT / "android" / "app" / "src" / "main" / "res"

EDGE_PATHS = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
]


def _render_svg_via_browser(size=512):
    browser = next((p for p in EDGE_PATHS if os.path.exists(p)), None)
    if not browser:
        return None
    svg_text = SVG_PATH.read_text(encoding="utf-8")
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        html_file = tmp_path / "render.html"
        png_file = tmp_path / "out.png"
        html_file.write_text(
            f"""<!doctype html><html><head><meta charset="utf-8"><style>
            *{{margin:0;padding:0}}html,body{{width:{size}px;height:{size}px;overflow:hidden;background:transparent}}
            svg{{width:{size}px;height:{size}px;display:block}}
            </style></head><body>{svg_text}</body></html>""",
            encoding="utf-8",
        )
        cmd = [
            browser,
            "--headless=new",
            "--disable-gpu",
            "--hide-scrollbars",
            "--default-background-color=00000000",
            "--force-device-scale-factor=1",
            f"--window-size={size},{size}",
            f"--screenshot={png_file}",
            html_file.as_uri(),
        ]
        subprocess.run(cmd, check=True, timeout=60, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if not png_file.exists():
            return None
        img = Image.open(png_file).convert("RGBA")
        # Verifica che ci siano pixel opachi e colorati (non vuota)
        extrema = img.getextrema()
        if extrema[3][1] == 0:
            return None
        return img


def _gradient_bg(size):
    """Sfondo gradiente diagonale #4f46e5 -> #7c3aed -> #10b981 identico a logo.svg."""
    bg = Image.new("RGBA", (size, size))
    px = bg.load()
    stops = [
        (0.0, (79, 70, 229)),
        (0.52, (124, 58, 237)),
        (1.0, (16, 185, 129)),
    ]
    denom = max(1, (size - 1) * 2)
    for y in range(size):
        for x in range(size):
            t = (x + y) / denom
            if t <= 0.52:
                u = t / 0.52
                c0, c1 = stops[0][1], stops[1][1]
            else:
                u = (t - 0.52) / 0.48
                c0, c1 = stops[1][1], stops[2][1]
            r = int(c0[0] + (c1[0] - c0[0]) * u)
            g = int(c0[1] + (c1[1] - c0[1]) * u)
            b = int(c0[2] + (c1[2] - c0[2]) * u)
            px[x, y] = (r, g, b, 255)
    return bg


def _round_mask(img):
    s = img.size[0]
    mask = Image.new("L", (s, s), 0)
    draw = ImageDraw.Draw(mask)
    draw.ellipse((0, 0, s - 1, s - 1), fill=255)
    out = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


def main():
    base = _render_svg_via_browser(512)
    if base is None:
        raise RuntimeError("Impossibile renderizzare logo.svg tramite browser headless")

    OUT_PWA.mkdir(parents=True, exist_ok=True)
    OUT_WIN_ICO.parent.mkdir(parents=True, exist_ok=True)

    # PWA standard (192 e 512)
    base.resize((512, 512), Image.Resampling.LANCZOS).save(OUT_PWA / "icon-512.png")
    base.resize((192, 192), Image.Resampling.LANCZOS).save(OUT_PWA / "icon-192.png")

    # Maskable 512x512 (sfondo pieno + logo centrato nella safe zone 384x384)
    maskable = _gradient_bg(512)
    inner = base.resize((384, 384), Image.Resampling.LANCZOS)
    maskable.alpha_composite(inner, (64, 64))
    maskable.save(OUT_PWA / "icon-maskable-512.png")

    # Apple touch icon 180x180 su sfondo pieno (iOS non supporta trasparenza)
    apple = _gradient_bg(180)
    apple_inner = base.resize((164, 164), Image.Resampling.LANCZOS)
    apple.alpha_composite(apple_inner, (8, 8))
    apple.convert("RGB").save(OUT_PWA / "apple-touch-icon.png")

    # Windows .ico multi-risoluzione
    base.save(
        OUT_WIN_ICO,
        format="ICO",
        sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    # Android mipmap icons
    densities = {
        "mdpi": 48,
        "hdpi": 72,
        "xhdpi": 96,
        "xxhdpi": 144,
        "xxxhdpi": 192,
    }
    for d, px in densities.items():
        d_dir = OUT_ANDROID_RES / f"mipmap-{d}"
        d_dir.mkdir(parents=True, exist_ok=True)
        sq = base.resize((px, px), Image.Resampling.LANCZOS)
        sq.save(d_dir / "ic_launcher.png")
        rnd = _round_mask(maskable.resize((px, px), Image.Resampling.LANCZOS))
        rnd.save(d_dir / "ic_launcher_round.png")

    print("Icone generate con successo in:", OUT_PWA, OUT_WIN_ICO, OUT_ANDROID_RES)


if __name__ == "__main__":
    main()
