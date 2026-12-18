"""Turns the frames the demo run saved (docs/demo/<task>/NN.jpg and captions.json) into docs/demo/<task>.mp4 and .gif.
Needs Pillow and ffmpeg on PATH.   python scripts/demo/make-video.py"""
import json, shutil, subprocess, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parents[2] / "docs" / "demo"
stats = json.loads((root / "stats.json").read_text(encoding="utf-8"))
WIDTH = 1000
BAR = 64


def font(size):
    for name in ("segoeui.ttf", "arial.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def build(task):
    folder = root / task["id"]
    frames = sorted(folder.glob("[0-9][0-9].jpg"))
    captions = json.loads((folder / "captions.json").read_text(encoding="utf-8"))
    work = folder / "captioned"
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir()
    for i, path in enumerate(frames):
        shot = Image.open(path).convert("RGB")
        shot = shot.resize((WIDTH, round(shot.height * WIDTH / shot.width)))
        canvas = Image.new("RGB", (WIDTH, shot.height + BAR), (17, 19, 24))
        canvas.paste(shot, (0, 0))
        draw = ImageDraw.Draw(canvas)
        draw.text((18, shot.height + 10), f"{i + 1}/{len(frames)}  {captions[i]}", font=font(20), fill=(240, 242, 245))
        draw.text((18, shot.height + 36), f"New York, USA  ·  {task['title']}", font=font(14), fill=(140, 148, 160))
        # Even sizes, which H.264 needs.
        canvas = canvas.crop((0, 0, canvas.width - canvas.width % 2, canvas.height - canvas.height % 2))
        canvas.save(work / f"{i + 1:02d}.png")
    base = ["ffmpeg", "-y", "-loglevel", "error", "-framerate", "0.5", "-i", str(work / "%02d.png")]
    subprocess.run(base + ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", "10", str(root / f"{task['id']}.mp4")], check=True)
    subprocess.run(base + ["-vf", "scale=720:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse", str(root / f"{task['id']}.gif")], check=True)
    shutil.rmtree(work)
    print(task["id"], len(frames), "frames")


for task in stats["results"]:
    if task["ok"] and (root / task["id"]).exists():
        build(task)
