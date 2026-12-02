"""Assembles the Nearcast demo video from the recorded scenes.

    python build.py                          uses out/latest.json (the last record.mjs run)
    python build.py --runs out/run-A.json,out/run-B.json   later runs override earlier ones, scene by scene
    python build.py --out out/nearcast-demo.mp4

For each scene in script.md it cuts the dead time recorded by record.mjs (page loads, waits for devnet), fits
the clip to the scene's duration (holding the last frame, or speeding up by at most 1.6x), and lays the caption
over it. If narration/<scene>.mp3 exists (made by narrate.mjs) it becomes that scene's audio and the scene is
stretched to fit it; otherwise the scene is silent. s10 is a closing card; a scene that failed to record becomes
a plain card with its caption, and is listed in out/build-report.json.

Every ffmpeg command is written to out/ffmpeg-commands.txt. If ffmpeg is not installed, the script still renders
the caption and card images and writes that command list, so the video can be built elsewhere.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

VIDEO_DIR = Path(__file__).resolve().parent
OUT = VIDEO_DIR / "out"
W, H, FPS = 1280, 720, 30
MAX_SPEEDUP = 1.6

# Design tokens from app/src/app/globals.css (plan §6a).
BG = (0xE4, 0xEA, 0xEE)
FG = (0, 0, 0)
MUTED = (0x3D, 0x48, 0x4F)
YES = (0x0E, 0x9F, 0x6E)
CAPTION_BG = (0, 0, 0, 205)

FONT_CANDIDATES = [
    VIDEO_DIR.parent / "app/node_modules/@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2",
    # A git worktree has no node_modules of its own: fall back to the main checkout's.
    VIDEO_DIR.parent.parent.parent / "app/node_modules/@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2",
]


# ---------- script.md (Python twin of lib/script.mjs) ----------

def parse_script(path: Path = VIDEO_DIR / "script.md") -> list[dict]:
    md = path.read_text(encoding="utf8").replace("\r\n", "\n")
    scenes = []
    for block in re.split(r"^### ", md, flags=re.M)[1:]:
        head = block.split("\n", 1)[0]
        m = re.match(r"^(\S+)\s+·\s+(.+?)\s+\((\d+(?:\.\d+)?)\s*s\)\s*$", head)
        if not m:
            continue

        def field(name: str) -> str:
            f = re.search(rf"^- \*\*{name}:\*\*\s*(.*?)(?=^- \*\*|^#|\Z)", block, flags=re.M | re.S)
            return re.sub(r"\s+", " ", f.group(1)).strip() if f else ""

        scenes.append({"id": m.group(1), "title": m.group(2), "duration": float(m.group(3)),
                       "caption": field("Caption"), "narration": field("Narration")})
    if not scenes:
        sys.exit(f"No scenes found in {path}")
    return scenes


# ---------- fonts and images ----------

def font(size: int, weight: int = 700) -> ImageFont.FreeTypeFont:
    for p in FONT_CANDIDATES:
        if p.exists():
            f = ImageFont.truetype(str(p), size)
            try:
                f.set_variation_by_axes([weight])
            except Exception:
                pass
            return f
    win = Path("C:/Windows/Fonts")
    name = "segoeuib.ttf" if weight >= 600 else "segoeui.ttf"
    if (win / name).exists():
        return ImageFont.truetype(str(win / name), size)
    return ImageFont.load_default(size)


def wrap(draw: ImageDraw.ImageDraw, text: str, f, max_w: int) -> list[str]:
    lines, line = [], ""
    for word in text.split():
        trial = f"{line} {word}".strip()
        if draw.textlength(trial, font=f) <= max_w or not line:
            line = trial
        else:
            lines.append(line)
            line = word
    if line:
        lines.append(line)
    return lines


def tracked(draw: ImageDraw.ImageDraw, xy, text: str, f, fill, tracking_em: float = 0.0):
    """Draws text with letter-spacing (the display style uses -0.06em)."""
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=f, fill=fill)
        x += draw.textlength(ch, font=f) + tracking_em * f.size


def caption_png(text: str, path: Path) -> None:
    """A transparent 1280×720 layer with the caption in a dark pill, bottom-left (clear of the site's voice pill)."""
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    f = font(30, 650)
    pad_x, pad_y, gap = 28, 16, 8
    lines = wrap(d, text, f, 860)
    line_h = f.size + gap
    box_w = int(max(d.textlength(l, font=f) for l in lines)) + 2 * pad_x
    box_h = len(lines) * line_h - gap + 2 * pad_y + 6
    x0, y1 = 40, H - 40
    y0 = y1 - box_h
    d.rounded_rectangle((x0, y0, x0 + box_w, y1), radius=min(28, box_h // 2), fill=CAPTION_BG)
    d.rounded_rectangle((x0 + 14, y0 + pad_y + 4, x0 + 18, y1 - pad_y - 2), radius=2, fill=YES)
    for i, l in enumerate(lines):
        d.text((x0 + pad_x + 6, y0 + pad_y - 3 + i * line_h), l, font=f, fill=(255, 255, 255, 255))
    img.save(path)


def phone_side_png(text: str, path: Path) -> None:
    """The phone scene: full background with the caption set large on the left; the phone clip sits on the right."""
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    f = font(54, 700)
    parts = [p.strip() for p in re.split(r"(?<=\.)\s+", text) if p.strip()]
    y = 150
    for p in parts:
        for l in wrap(d, p, f, 640):
            tracked(d, (90, y), l, f, FG, -0.03)
            y += 66
        y += 18
    small = font(24, 500)
    d.text((90, H - 110), "Solana devnet · test money only", font=small, fill=MUTED)
    img.save(path)


def card_png(path: Path, title: str, lines: list[tuple[str, int, int, tuple]], note: str | None = None) -> None:
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    f = font(120, 700)
    tracked(d, (90, 150), title, f, FG, -0.045)
    y = 310
    for text, size, weight, color in lines:
        ff = font(size, weight)
        for l in wrap(d, text, ff, W - 180):
            d.text((92, y), l, font=ff, fill=color)
            y += int(size * 1.3)
        y += 14
    if note:
        d.text((92, H - 80), note, font=font(22, 500), fill=MUTED)
    img.save(path)


# ---------- ffmpeg ----------

COMMANDS: list[str] = []


def ff(args: list[str], dry: bool) -> None:
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args]
    COMMANDS.append(subprocess.list2cmdline(cmd))
    if not dry:
        subprocess.run(cmd, check=True)


def probe_duration(path: Path) -> float | None:
    if not shutil.which("ffprobe"):
        return None
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                       capture_output=True, text=True)
    try:
        return float(r.stdout.strip())
    except ValueError:
        return None


def load_runs(paths: list[Path]) -> dict:
    """Merges record.mjs runs: each scene comes from the last run in which it recorded successfully."""
    merged = {"scenes": {}, "trades": [], "runs": []}
    for p in paths:
        run = json.loads(p.read_text(encoding="utf8"))
        merged["runs"].append(p.name)
        merged["trades"] += run.get("trades", [])
        for sid, s in run.get("scenes", {}).items():
            if s.get("ok") and s.get("file") and (OUT / s["file"]).exists():
                merged["scenes"][sid] = {**s, "run": p.name}
            elif sid not in merged["scenes"]:
                merged["scenes"][sid] = {**s, "run": p.name}
    return merged


def keep_expr(trim_start: float, cuts: list) -> tuple[str, float]:
    parts = [f"lt(t,{trim_start:.2f})"] + [f"between(t,{a:.2f},{b:.2f})" for a, b, *_ in cuts if b > a]
    removed = sum(max(0.0, b - max(a, trim_start)) for a, b, *_ in cuts if b > trim_start)
    return f"not({'+'.join(parts)})", removed


def build_scene(sc: dict, rec: dict | None, i: int, n: int, tmp: Path, narr_dir: Path, dry: bool) -> dict:
    sid = sc["id"]
    target = sc["duration"]
    mp3 = narr_dir / f"{sid}.mp3"
    nd = probe_duration(mp3) if mp3.exists() else None
    if nd:
        target = max(target, nd + 0.9)
    report = {"id": sid, "title": sc["title"], "narration": mp3.name if nd else None, "source": None}
    out = tmp / f"{sid}.mp4"

    # Inputs: [0] picture (clip or still), [1] caption/side layer, [2] audio.
    is_card = sid == "s10" or not (rec and rec.get("ok") and rec.get("file"))
    phone = bool(rec and rec.get("phone")) and not is_card
    inputs: list[str] = []
    fc: list[str] = []
    speed = 1.0

    if is_card:
        png = tmp / f"{sid}-card.png"
        if sid == "s10":
            card_png(png, "Nearcast", [
                ("Prediction markets about the place you live.", 40, 500, FG),
                ("nearcast-mu.vercel.app", 48, 700, FG),
                ("github.com/TUMO-MOGAME/TumoOlo-SoL", 30, 500, MUTED),
                ("Built on PREDICT pm-AMM · settled by rule, not by an admin's pick", 26, 500, MUTED),
            ], note="Solana devnet · test money only · no real value")
            report["source"] = "card"
        else:
            card_png(png, sc["title"], [(sc["caption"], 40, 600, FG)], note="(scene not recorded in this run)")
            report["source"] = "placeholder card (recording failed)"
            report["error"] = rec.get("error") if rec else "not recorded"
        inputs += ["-loop", "1", "-framerate", str(FPS), "-t", f"{target:.2f}", "-i", str(png)]
        fc.append("[0:v]format=yuv420p,setsar=1[base]")
        layer = None
    else:
        clip = OUT / rec["file"]
        report["source"] = rec["file"]
        expr, removed = keep_expr(rec.get("trimStart", 0.0), rec.get("cuts", []))
        content = max(0.5, rec.get("length", target) - rec.get("trimStart", 0.0) - removed)
        if content > target:
            speed = min(content / target, MAX_SPEEDUP)
            target = max(target, content / speed)
        report.update({"content_s": round(content, 2), "speed": round(speed, 2)})
        inputs += ["-i", str(clip)]
        base = (f"[0:v]fps={FPS},select='{expr}',setpts=N/{FPS}/TB/{speed:.4f},"
                f"tpad=stop_mode=clone:stop_duration={target + 1:.2f},trim=duration={target:.2f},setpts=PTS-STARTPTS")
        if phone:
            side = tmp / f"{sid}-side.png"
            phone_side_png(sc["caption"], side)
            inputs += ["-loop", "1", "-framerate", str(FPS), "-t", f"{target:.2f}", "-i", str(side)]
            ph = 660
            pw = round(390 * ph / 844 / 2) * 2
            fc.append(f"{base},scale={pw}:{ph}:flags=lanczos[ph]")
            fc.append(f"[1:v][ph]overlay=x={W - pw - 150}:y={(H - ph) // 2},format=yuv420p,setsar=1[base]")
            layer = None
        else:
            fc.append(f"{base},scale={W}:{H}:flags=lanczos,setsar=1[clip]")
            cap = tmp / f"{sid}-caption.png"
            caption_png(sc["caption"], cap)
            inputs += ["-loop", "1", "-framerate", str(FPS), "-t", f"{target:.2f}", "-i", str(cap)]
            layer = "[1:v]format=rgba,fade=t=in:st=0.4:d=0.4:alpha=1[cap]"
    if layer:
        fc.append(layer)
        fc.append("[clip][cap]overlay=0:0,format=yuv420p[base]")

    fade_in = "fade=t=in:st=0:d=0.35," if i > 0 else ""
    fc.append(f"[base]{fade_in}fade=t=out:st={max(0.0, target - 0.35):.2f}:d=0.35[v]")

    a_idx = len([x for x in inputs if x == "-i"])
    if nd:
        inputs += ["-i", str(mp3)]
        fc.append(f"[{a_idx}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=400|400,apad,atrim=0:{target:.2f}[a]")
    else:
        inputs += ["-f", "lavfi", "-t", f"{target:.2f}", "-i", "anullsrc=r=48000:cl=stereo"]
        fc.append(f"[{a_idx}:a]atrim=0:{target:.2f}[a]")

    ff([*inputs, "-filter_complex", ";".join(fc), "-map", "[v]", "-map", "[a]",
        "-t", f"{target:.2f}", "-r", str(FPS), "-c:v", "libx264", "-preset", "medium", "-crf", "18",
        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", str(out)], dry)
    report["duration_s"] = round(target, 2)
    report["file"] = out
    return report


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--runs", help="comma-separated run JSON files (default: out/latest.json's run)")
    ap.add_argument("--out", default=str(OUT / "nearcast-demo.mp4"))
    ap.add_argument("--narration", default=str(VIDEO_DIR / "narration"))
    args = ap.parse_args()

    if args.runs:
        run_paths = [Path(p) if Path(p).is_absolute() else (Path.cwd() / p) for p in args.runs.split(",")]
    else:
        latest = OUT / "latest.json"
        if not latest.exists():
            sys.exit("No out/latest.json: run `node record.mjs` first.")
        run_paths = [OUT / json.loads(latest.read_text(encoding="utf8"))["run"]]
    runs = load_runs(run_paths)

    dry = shutil.which("ffmpeg") is None
    if dry:
        print("ffmpeg is not installed: rendering images and writing out/ffmpeg-commands.txt only.")

    scenes = parse_script()
    tmp = OUT / "build"
    tmp.mkdir(parents=True, exist_ok=True)
    narr_dir = Path(args.narration)
    reports = []
    for i, sc in enumerate(scenes):
        rec = runs["scenes"].get(sc["id"])
        print(f"{sc['id']}: building ({'clip' if rec and rec.get('ok') else 'card'})")
        reports.append(build_scene(sc, rec, i, len(scenes), tmp, narr_dir, dry))

    concat = tmp / "concat.txt"
    concat.write_text("".join(f"file '{r['file'].as_posix()}'\n" for r in reports), encoding="utf8")
    out = Path(args.out)
    ff(["-f", "concat", "-safe", "0", "-i", str(concat), "-c", "copy", "-movflags", "+faststart", str(out)], dry)

    total = probe_duration(out) if not dry else sum(r["duration_s"] for r in reports)
    (OUT / "ffmpeg-commands.txt").write_text("\n".join(COMMANDS) + "\n", encoding="utf8")
    for r in reports:
        r["file"] = str(r["file"].relative_to(OUT))
    report = {"video": str(out), "duration_s": round(total or 0, 2), "runs": runs["runs"], "trades": runs["trades"],
              "narrated": any(r["narration"] for r in reports), "scenes": reports}
    (OUT / "build-report.json").write_text(json.dumps(report, indent=2), encoding="utf8")

    print(f"\n{out}  {report['duration_s']} s  ({'narrated' if report['narrated'] else 'silent, captioned'})")
    for r in reports:
        extra = f"  speed x{r['speed']}" if r.get("speed", 1) != 1 else ""
        print(f"  {r['id']:<4} {r['duration_s']:>6.2f} s  {r['source']}{extra}")
    if total and total > 180:
        print(f"WARNING: {total:.1f} s is over the 3-minute limit. Trim script.md or the narration.")


if __name__ == "__main__":
    main()
