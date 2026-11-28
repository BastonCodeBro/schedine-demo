"""Genera schedine/static/og-card.png (1200x630) per le anteprime WhatsApp/Telegram/Social."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ICON_PATH = ROOT / "schedine" / "static" / "icons" / "icon-512.png"
OUT_PATH = ROOT / "schedine" / "static" / "og-card.png"

W, H = 1200, 630


def _load_font(size, bold=False):
    candidates = [
        r"C:\Windows\Fonts\segoeuib.ttf" if bold else r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arialbd.ttf" if bold else r"C:\Windows\Fonts\arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for p in candidates:
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def main():
    img = Image.new("RGBA", (W, H), (14, 17, 22, 255))
    px = img.load()
    # Sfondo dark premium con sfumatura brand #4f46e5 -> #10b981 in alto a destra
    for y in range(H):
        for x in range(W):
            t = (x * 0.7 + y * 0.3) / W
            r = int(15 + 32 * max(0.0, 1.0 - abs(t - 0.2) * 1.4))
            g = int(20 + 24 * max(0.0, 1.0 - abs(t - 0.8) * 1.3))
            b = int(32 + 48 * max(0.0, 1.0 - abs(t - 0.35) * 1.2))
            px[x, y] = (r, g, b, 255)

    draw = ImageDraw.Draw(img)

    # Logo a sinistra
    if ICON_PATH.exists():
        icon = Image.open(ICON_PATH).convert("RGBA").resize((156, 156), Image.Resampling.LANCZOS)
        img.alpha_composite(icon, (88, 120))

    f_brand = _load_font(44, bold=True)
    f_title = _load_font(56, bold=True)
    f_sub = _load_font(30, bold=False)
    f_pill = _load_font(24, bold=True)

    draw.text((274, 146), "CombiBet", font=f_brand, fill=(255, 255, 255, 255))
    draw.text((274, 204), "Demo gratuita · 1.000 € virtuali", font=f_sub, fill=(110, 231, 183, 255))

    draw.text((88, 326), "6 agenti IA sfidano i bookmaker", font=f_title, fill=(255, 255, 255, 255))
    draw.text((88, 404), "Schedine virtuali, risultati live e analisi IA gratis", font=f_sub, fill=(195, 201, 211, 255))

    pills = ["Gemini 4 & Decision 1", "Live Diretta 30s", "Podcast & Card PNG", "0 € reali"]
    x_cur = 88
    for p in pills:
        bbox = draw.textbbox((0, 0), p, font=f_pill)
        pw = (bbox[2] - bbox[0]) + 36
        draw.rounded_rectangle((x_cur, 492, x_cur + pw, 544), radius=26, fill=(30, 35, 48, 255), outline=(79, 70, 229, 255), width=2)
        draw.text((x_cur + 18, 504), p, font=f_pill, fill=(236, 239, 244, 255))
        x_cur += pw + 16

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    img.convert("RGB").save(OUT_PATH, format="PNG", optimize=True)
    print("Creata OG card:", OUT_PATH)


if __name__ == "__main__":
    main()
