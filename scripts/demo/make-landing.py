"""Edits the landing video from what scripts/demo/record-landing.mjs saved: puts the page back inside the real
window chrome, draws a smooth cursor with click ripples, fades captions in and out, and adds a title and an end card.
Needs Pillow and ffmpeg on PATH.

  python scripts/demo/make-landing.py <folder from record-landing> [out folder, default docs/demo] [name, default landing]"""
import json, subprocess, sys, math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter

raw = Path(sys.argv[1])
out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parents[2] / "docs" / "demo"
NAME = sys.argv[3] if len(sys.argv) > 3 else "landing"
icon = Path(__file__).resolve().parents[2] / "build" / "icon.png"
data = json.loads((raw / "timeline.json").read_text(encoding="utf-8"))
frames = data["frames"]
W, FPS = 1280, 30
first = Image.open(raw / "frames" / f"{frames[0]['name']}-ui.jpg")
iw = frames[0]["rect"]["iw"]
S = W / iw
H = round(first.height * W / first.width) // 2 * 2
BG = (15, 14, 11)
ACCENT = (255, 122, 61)
FONTS = Path(__file__).resolve().parents[2] / "src" / "ui" / "assets" / "fonts"


def font(size, bold=False):
    try:
        f = ImageFont.truetype(str(FONTS / ("bricolage-grotesque.woff2" if bold else "instrument-sans.woff2")), size)
        f.set_variation_by_axes([{b"Weight": 700 if bold else 400, b"Optical Size": 40}.get(a["name"], a["default"]) for a in f.get_variation_axes()])
        return f
    except OSError:
        pass
    for name in (("segoeuib.ttf", "arialbd.ttf") if bold else ("segoeui.ttf", "arial.ttf")):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def ease(x):
    return x * x * (3 - 2 * x)


def cursor_at(t):
    points = data["cursor"]
    if t <= points[0]["t"]:
        return points[0]["x"], points[0]["y"]
    for a, b in zip(points, points[1:]):
        if a["t"] <= t <= b["t"]:
            k = ease((t - a["t"]) / max(b["t"] - a["t"], 1))
            return a["x"] + (b["x"] - a["x"]) * k, a["y"] + (b["y"] - a["y"]) * k
    return points[-1]["x"], points[-1]["y"]


def draw_cursor(canvas, x, y):
    layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    arrow = [(0, 0), (0, 22), (5.5, 17), (9.5, 26), (13, 24.5), (9, 16), (16, 16)]
    shadow = [(x + 2 + px, y + 3 + py) for px, py in arrow]
    d.polygon(shadow, fill=(0, 0, 0, 90))
    layer = layer.filter(ImageFilter.GaussianBlur(2))
    d = ImageDraw.Draw(layer)
    d.polygon([(x + px, y + py) for px, py in arrow], fill=(255, 255, 255, 255), outline=(20, 20, 24, 255))
    canvas.paste(layer, (0, 0), layer)


def draw_ripple(canvas, x, y, age):
    if not 0 <= age <= 0.55:
        return
    k = age / 0.55
    r = 8 + 30 * ease(k)
    layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    ImageDraw.Draw(layer).ellipse((x - r, y - r, x + r, y + r), outline=ACCENT + (int(220 * (1 - k)),), width=3)
    canvas.paste(layer, (0, 0), layer)


def draw_caption(canvas, text, alpha):
    f = font(26, True)
    d = ImageDraw.Draw(canvas)
    box = d.textbbox((0, 0), text, font=f)
    tw, th = box[2] - box[0], box[3] - box[1]
    pad = 22
    x0, y0 = (W - tw) / 2 - pad, H - 96
    layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    ld.rounded_rectangle((x0, y0, x0 + tw + 2 * pad, y0 + th + 2 * 14 + 6), radius=18, fill=BG + (int(230 * alpha),))
    ld.text((x0 + pad, y0 + 12), text, font=f, fill=(242, 236, 224, int(255 * alpha)))
    canvas.paste(layer, (0, 0), layer)


def card(title, line, small=""):
    image = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(image)
    logo = Image.open(icon).convert("RGBA").resize((120, 120))
    image.paste(logo, ((W - 120) // 2, H // 2 - 190), logo)
    for text, f, y, fill in ((title, font(64, True), H // 2 - 50, (242, 236, 224)), (line, font(28), H // 2 + 40, (163, 155, 138)), (small, font(20), H // 2 + 100, ACCENT)):
        if not text:
            continue
        box = d.textbbox((0, 0), text, font=f)
        d.text(((W - (box[2] - box[0])) / 2, y), text, font=f, fill=fill)
    return image


INTRO = card("Keiroid", "A browser your AI can actually use.")
OUTRO = card("Free. Open source. Yours.", "13× fewer tokens than Playwright MCP on a long page, measured.", "kumarroushan9234.github.io/Keiroid")
cache = {"name": None, "image": None}


def window(t):
    index = 0
    for i, f in enumerate(frames):
        if f["t"] <= t:
            index = i
        else:
            break
    f = frames[index]
    if cache["name"] != f["name"]:
        ui = Image.open(raw / "frames" / f"{f['name']}-ui.jpg").convert("RGB").resize((W, H))
        page = Image.open(raw / "frames" / f"{f['name']}-page.jpg").convert("RGB")
        r = f["rect"]
        box = (round(r["x"] * S), round(r["y"] * S), round((r["x"] + r["w"]) * S), round((r["y"] + r["h"]) * S))
        ui.paste(page.resize((box[2] - box[0], box[3] - box[1])), box[:2])
        cache.update(name=f["name"], image=ui)
    return cache["image"].copy()


def caption_alpha(t):
    for c in data["captions"]:
        if c["t0"] - 150 <= t <= c["t1"]:
            return c["text"], min(1, (t - c["t0"] + 150) / 250, (c["t1"] - t) / 250)
    return None, 0


proc = subprocess.Popen(
    ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
     "-c:v", "libx264", "-preset", "slow", "-crf", "22", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out / f"{NAME}.mp4")],
    stdin=subprocess.PIPE,
)


def push(image):
    proc.stdin.write(image.tobytes())


FADE = int(0.5 * FPS)
for i in range(int(2.4 * FPS)):
    push(Image.blend(Image.new("RGB", (W, H), BG), INTRO, min(1, i / FADE)))
body = int(data["total"] / 1000 * FPS)
for i in range(body):
    t = i / FPS * 1000
    image = window(t)
    for c in data["clicks"]:
        cx, cy = cursor_at(c)
        draw_ripple(image, cx * S, cy * S, (t - c) / 1000)
    x, y = cursor_at(t)
    draw_cursor(image, x * S, y * S)
    text, alpha = caption_alpha(t)
    if text:
        draw_caption(image, text, alpha)
    if i < FADE:
        image = Image.blend(INTRO, image, i / FADE)
    if i > body - FADE:
        image = Image.blend(image, OUTRO, (i - (body - FADE)) / FADE)
    push(image)
for i in range(int(3 * FPS)):
    push(OUTRO)
proc.stdin.close()
proc.wait()
poster = window(data["total"] * 0.62)
x, y = cursor_at(data["total"] * 0.62)
draw_cursor(poster, x * S, y * S)
poster.save(out / f"{NAME}.jpg", quality=86)
print("wrote", out / f"{NAME}.mp4", f"{W}x{H}")
