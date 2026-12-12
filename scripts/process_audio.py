#!/usr/bin/env python3
"""Audio pipeline: download free (CC0) sources from OpenGameArt -> public/assets/audio/*.mp3.

Run:  python3 -I scripts/process_audio.py
Needs: ffmpeg (with libmp3lame), numpy, and py7zr *or* a `7z` binary for .7z packs.

Originals are cached in art/audio-cache/ (git-ignored); every source, author and licence is
listed in SOURCES below and written to CREDITS.md.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "art" / "audio-cache"
OUT = ROOT / "public" / "assets" / "audio"
SR = 44100
OGA = "https://opengameart.org/sites/default/files/"

# key -> (file on OGA, page, title, author, licence)
SOURCES: dict[str, tuple[str, str, str, str, str]] = {
    "rubberduck": ("80-CC0-RPG-SFX_0.zip", "80-cc0-rpg-sfx", "80 CC0 RPG SFX", "rubberduck", "CC0"),
    "artisticdude": ("rpg_sound_pack.zip", "rpg-sound-pack", "RPG Sound Pack", "artisticdude", "CC0"),
    "kenney": ("RPGsounds_Kenney.zip", "50-rpg-sound-effects", "50 RPG sound effects", "Kenney", "CC0"),
    "fantozzi": ("Fantozzi-footsteps.7z", "fantozzis-footsteps-grasssand-stone", "Fantozzi's Footsteps (Grass/Sand & Stone)", "Fantozzi", "CC0"),
    "doors": ("qubodup-DoorSet.7z", "door-open-door-close-set", "Door Open, Door Close Set", "qubodup", "CC0"),
    "bottle": ("qubodup-bottle-and-drink-sounds.7z", "liquid-bottle-drink-set", "Liquid Bottle Drink Set", "qubodup", "CC0"),
    "fire": ("fire.wav", "fireplace-sound-loop", "Fireplace Sound loop", "PagDev", "CC0"),
    "grunts_m": ("death%20pain%20grunts.wav", "grunts-male-death-and-pain", "grunts of male death and pain", "thebardofblasphemy", "CC0"),
    "grunts_f": ("female_hurt_grunts_groans_1.ogg", "female-hurt-grunts-groans", "Female Hurt Grunts & Groans", "Nocturnal_Vanguard", "CC0"),
    "shake": ("shake.flac", "earthquake-and-open-sesame", "Earthquake and Open sesame", "mieki256", "CC0"),
    "clank": ("clank1.wav", "mechanical-sounds", "Mechanical Sounds", "BMacZero", "CC0"),
    "rattle": ("rattle1.wav", "mechanical-sounds", "Mechanical Sounds", "BMacZero", "CC0"),
    "clunk": ("lightclunk1.wav", "mechanical-sounds", "Mechanical Sounds", "BMacZero", "CC0"),
    "chest": ("open%20chest_0.wav", "open-chest-sfx", "open chest SFX", "Oiboo", "CC0"),
    "gameover": ("game_over_bad_chest.wav", "game-over-bad-chest-sfx", "Game Over - Bad chest SFX", "Oiboo", "CC0"),
    "music_dungeon": ("dungeon002_0.ogg", "dungeon-ambience", "Dungeon Ambience", "yd", "CC0"),
    "music_isawit": ("IswearIsawit_0.ogg", "i-swear-i-saw-it-background-track", "I swear I saw it - background track", "yd", "CC0"),
}

RD = "rubberduck/"
AD = "artisticdude/RPG Sound Pack/"
KN = "kenney/OGG/"
FZ = "fantozzi/Fantozzi-footsteps/ogg/Fantozzi-"
DR = "doors/qubodup-DoorSet/ogg/qubodup-"
BT = "bottle/qubodup-bottle-and-drink-sounds/"

# A part is (path relative to cache, start s or None, end s or None, delay s, gain).
Part = tuple[str, float | None, float | None, float, float]


def p(path: str, start: float | None = None, end: float | None = None, delay: float = 0.0, gain: float = 1.0) -> Part:
    return (path, start, end, delay, gain)


def variants(*paths: str) -> list[list[Part]]:
    return [[p(x)] for x in paths]


# Sound id -> list of variants; each variant is a mix of parts.
SFX: dict[str, list[list[Part]]] = {
    "step_stone": variants(*[f"{FZ}Stone{s}{i}.ogg" for s in "LR" for i in (1, 2, 3)]),
    "step_dirt": variants(*[f"{FZ}Sand{s}{i}.ogg" for s in "LR" for i in (1, 2, 3)]),
    "turn": variants(*[f"{KN}cloth{i}.ogg" for i in (1, 2, 3, 4)]),
    "bump": variants(f"{RD}item_stone_02.ogg", f"{RD}item_stone_04.ogg"),
    "lever": [[p("clank1.wav"), p(f"{KN}metalLatch.ogg", delay=0.12, gain=0.8)]],
    "button": [[p("lightclunk1.wav"), p(f"{RD}item_stone_03.ogg", gain=0.6)]],
    "door_open": variants(*[f"{DR}DoorOpen0{i}.ogg" for i in (1, 2, 3, 4)]),
    "door_close": variants(*[f"{DR}DoorClose0{i}.ogg" for i in (1, 2, 3, 4)]),
    "unlock": variants(f"{RD}lock_01.ogg", f"{RD}lock_02.ogg", f"{RD}lock_03.ogg"),
    "locked": [[p("rattle1.wav")]],
    "gate": [[p(f"{RD}chain_01.ogg"), p(f"{RD}chain_03.ogg", delay=0.3), p(f"{RD}chain_02.ogg", delay=0.75, gain=0.8)]],
    "secret": [[p("shake.flac", 0.0, 2.6)]],
    "plate": [[p(f"{RD}stones_01.ogg")]],
    "spikes": [[p(f"{RD}blade_02.ogg"), p(f"{RD}metal_02.ogg", delay=0.03, gain=0.8)]],
    "chest": [[p("open chest_0.wav")]],
    "item_metal": variants(f"{AD}inventory/metal-small1.wav", f"{AD}inventory/metal-small2.wav", f"{AD}inventory/metal-small3.wav"),
    "item_chain": variants(f"{AD}inventory/chainmail1.wav", f"{AD}inventory/chainmail2.wav"),
    "item_glass": variants(f"{AD}inventory/bottle.wav"),
    "item_gem": variants(f"{RD}item_gem_01.ogg", f"{RD}item_gem_02.ogg", f"{RD}item_gem_03.ogg"),
    "item_leather": variants(f"{KN}handleSmallLeather.ogg", f"{KN}handleSmallLeather2.ogg"),
    "item_paper": variants(f"{KN}bookFlip2.ogg", f"{KN}bookFlip3.ogg"),
    "item_wood": variants(f"{RD}item_wood_01.ogg", f"{RD}item_wood_02.ogg", f"{RD}item_wood_03.ogg"),
    "drink": [[p(f"{BT}bottle-open-02.flac"), p(f"{BT}swallow-02.flac", delay=0.32)]],
    "curse": [[p(f"{AD}NPC/shade/shade8.wav")]],
    "hurt_m": [[p("death pain grunts.wav", a - 0.03, b + 0.05)] for a, b in
               [(6.936, 7.357), (8.354, 9.151), (29.864, 30.317), (38.827, 39.469), (40.397, 41.045)]],
    "death_m": [[p("death pain grunts.wav", 3.93, 6.12)]],
    "hurt_f": [[p("female_hurt_grunts_groans_1.ogg", a - 0.03, b + 0.05)] for a, b in
               [(0.35, 1.13), (2.11, 2.69), (3.73, 4.11), (7.34, 8.08)]],
    "death_f": [[p("female_hurt_grunts_groans_1.ogg", 4.9, 6.12)]],
    "gameover": [[p("game_over_bad_chest.wav")]],
    # ------------------------------------------------------------- combat
    "swing": variants(f"{AD}battle/swing.wav", f"{AD}battle/swing2.wav", f"{AD}battle/swing3.wav"),
    "hit": variants(f"{KN}knifeSlice.ogg", f"{KN}knifeSlice2.ogg", f"{KN}chop.ogg"),
    "bow": [[p(f"{KN}beltHandle1.ogg"), p(f"{AD}battle/swing3.wav", delay=0.05, gain=0.7)]],
    "spell": variants(f"{AD}battle/magic1.wav", f"{RD}spell_fire_01.ogg"),
    "block": variants(f"{RD}metal_01.ogg", f"{RD}metal_03.ogg"),
    "rat_aggro": variants(f"{RD}creature_misc_01.ogg"),
    "rat_attack": variants(f"{AD}NPC/beetle/bite-small.wav", f"{AD}NPC/beetle/bite-small2.wav"),
    "rat_hurt": variants(f"{RD}creature_misc_02.ogg"),
    "rat_die": variants(f"{RD}creature_misc_05.ogg"),
    "slime_aggro": variants(f"{AD}NPC/slime/slime1.wav"),
    "slime_attack": variants(f"{AD}NPC/slime/slime3.wav", f"{AD}NPC/slime/slime5.wav"),
    "slime_hurt": variants(f"{RD}creature_slime_01.ogg", f"{RD}creature_slime_02.ogg"),
    "slime_die": variants(f"{AD}NPC/slime/slime9.wav"),
    "cultist_aggro": variants(f"{AD}NPC/shade/shade10.wav"),
    "zombie_aggro": variants(f"{AD}NPC/gutteral beast/mnstr1.wav", f"{AD}NPC/gutteral beast/mnstr2.wav"),
    "zombie_attack": variants(f"{AD}NPC/gutteral beast/mnstr5.wav", f"{AD}NPC/gutteral beast/mnstr6.wav"),
    "zombie_hurt": variants(f"{AD}NPC/gutteral beast/mnstr8.wav", f"{AD}NPC/gutteral beast/mnstr9.wav"),
    "zombie_die": variants(f"{AD}NPC/gutteral beast/mnstr12.wav"),
    "skeleton_aggro": variants(f"{RD}stones_02.ogg"),
    "skeleton_hurt": variants(f"{RD}wood_01.ogg", f"{RD}wood_03.ogg"),
    "skeleton_die": [[p(f"{RD}stones_03.ogg"), p(f"{RD}item_wood_01.ogg", delay=0.15)]],
    "troll_aggro": variants(f"{AD}NPC/giant/giant1.wav"),
    "troll_attack": variants(f"{AD}NPC/giant/giant2.wav", f"{AD}NPC/giant/giant3.wav"),
    "troll_hurt": variants(f"{AD}NPC/giant/giant4.wav"),
    "troll_die": variants(f"{AD}NPC/giant/giant5.wav"),
    "spider_aggro": variants(f"{RD}creature_misc_06.ogg"),
    "spider_attack": variants(f"{AD}NPC/beetle/bite-small2.wav", f"{AD}NPC/beetle/bite-small3.wav"),
    "spider_hurt": variants(f"{RD}creature_misc_07.ogg"),
    "spider_die": variants(f"{RD}creature_misc_08.ogg"),
    "succubus_aggro": variants(f"{AD}NPC/shade/shade12.wav"),
    "succubus_attack": [[p(f"{AD}battle/swing3.wav"), p(f"{AD}battle/magic1.wav", delay=0.1, gain=0.6)]],
    "succubus_die": [[p("female_hurt_grunts_groans_1.ogg", 4.9, 6.12), p(f"{AD}NPC/shade/shade13.wav", delay=0.3)]],
}

LOOPS = {"torch": ("fire.wav", 2.0, 22.0, 1.5)}  # src, start, end, crossfade seconds
MUSIC = {"music_dungeon": "dungeon002_0.ogg", "music_isawit": "IswearIsawit_0.ogg"}


# --------------------------------------------------------------- fetching

def fetch() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    for key, (file, *_rest) in SOURCES.items():
        name = urllib.request.unquote(file)
        dst = CACHE / name
        if not dst.exists():
            print("download", name)
            with urllib.request.urlopen(OGA + file, timeout=120) as r, open(dst, "wb") as f:
                shutil.copyfileobj(r, f)
        target = CACHE / key
        if name.endswith(".zip") and not target.exists():
            with zipfile.ZipFile(dst) as z:
                z.extractall(target)
        elif name.endswith(".7z") and not target.exists():
            extract_7z(dst, target)


def extract_7z(archive: Path, target: Path) -> None:
    try:
        import py7zr  # type: ignore

        with py7zr.SevenZipFile(archive) as z:
            z.extractall(target)
    except ImportError:
        exe = shutil.which("7z") or shutil.which("7za")
        if not exe:
            sys.exit("Need py7zr (pip install py7zr) or 7z to unpack " + archive.name)
        subprocess.run([exe, "x", "-y", f"-o{target}", str(archive)], check=True, capture_output=True)


# ------------------------------------------------------------ processing

def decode(path: Path, start: float | None, end: float | None) -> np.ndarray:
    cmd = ["ffmpeg", "-v", "error"]
    if start is not None:
        cmd += ["-ss", f"{start}"]
    if end is not None:
        cmd += ["-to", f"{end}"] if start is None else ["-t", f"{end - start}"]
    cmd += ["-i", str(path), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"]
    raw = subprocess.run(cmd, check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def trim_silence(x: np.ndarray, db: float = -48.0) -> np.ndarray:
    thr = 10 ** (db / 20)
    idx = np.where(np.abs(x) > thr)[0]
    if len(idx) == 0:
        return x
    a = max(0, idx[0] - int(0.004 * SR))
    b = min(len(x), idx[-1] + int(0.03 * SR))
    return x[a:b]


def fade(x: np.ndarray, fin: float = 0.004, fout: float = 0.03) -> np.ndarray:
    x = x.copy()
    n_in = min(len(x), int(fin * SR))
    n_out = min(len(x), int(fout * SR))
    if n_in:
        x[:n_in] *= np.linspace(0, 1, n_in)
    if n_out:
        x[-n_out:] *= np.linspace(1, 0, n_out)
    return x


def mix(parts: list[Part]) -> np.ndarray:
    tracks = []
    for path, start, end, delay, gain in parts:
        clip = decode(CACHE / path, start, end)
        if start is None and end is None:
            clip = trim_silence(clip)
        clip = fade(clip) * gain
        tracks.append(np.concatenate([np.zeros(int(delay * SR), np.float32), clip]))
    out = np.zeros(max(len(t) for t in tracks), np.float32)
    for t in tracks:
        out[: len(t)] += t
    return out


def normalize(x: np.ndarray, peak_db: float = -1.0) -> np.ndarray:
    peak = float(np.max(np.abs(x))) or 1.0
    return x * (10 ** (peak_db / 20) / peak)


def encode(x: np.ndarray, path: Path, quality: int = 5) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-",
         "-c:a", "libmp3lame", "-q:a", str(quality), str(path)],
        input=x.astype(np.float32).tobytes(), check=True,
    )


def seamless_loop(x: np.ndarray, xfade: float) -> np.ndarray:
    """Cross-fade the tail into the head so the clip loops without a click."""
    n = int(xfade * SR)
    body = x[: len(x) - n].copy()
    ramp = np.linspace(0, 1, n, dtype=np.float32)
    body[:n] = x[:n] * ramp + x[len(x) - n:] * (1 - ramp)
    return body


def main() -> int:
    if "--credits-only" in sys.argv:
        write_credits()
        return 0
    fetch()
    manifest: dict[str, int] = {}
    for sid, var in SFX.items():
        for i, parts in enumerate(var):
            encode(normalize(mix(parts)), OUT / f"{sid}_{i}.mp3")
        manifest[sid] = len(var)
        print(f"sfx {sid}: {len(var)}")
    for sid, (src, a, b, xf) in LOOPS.items():
        encode(normalize(seamless_loop(decode(CACHE / src, a, b), xf), -3.0), OUT / f"{sid}.mp3")
        print("loop", sid)
    for sid, src in MUSIC.items():
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-i", str(CACHE / src), "-af", "loudnorm=I=-20:TP=-2:LRA=11",
             "-ar", str(SR), "-ac", "2", "-c:a", "libmp3lame", "-q:a", "6", str(OUT / f"{sid}.mp3")],
            check=True,
        )
        print("music", sid)
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=1) + "\n")
    write_credits()
    return 0


def write_credits() -> None:
    lines = [
        "# Credits",
        "",
        "## Art",
        "",
        "Portraits, item icons and textures: generated with AI for this project (see `art/source/`).",
        "",
        "Doors, gates, chests, levers and wall torches: the **Ash Vault** voxel props, made for this project",
        "(editable Blender source and preview in `art/props/`).",
        "",
        "Walls, floors, ceilings and corner columns: the **Stone and Relief** modular voxel environment",
        "(collection 02), made for this project from the game's textures (Blender source in `art/env/`).",
        "",
        "The four heroes (Torvink, Isolde, Lioren, Aldric): rigged low-poly 3D models with Idle, Walk and",
        "Interact animations, made for this project (Blender sources, previews and HUD sprites in `art/heroes/`).",
        "",
        "## Sound and music",
        "",
        "All sounds and music come from [OpenGameArt.org](https://opengameart.org). Every one of them is",
        "released under **CC0** (public domain) — no attribution required, but thank you to the authors:",
        "",
        "| Pack | Author | Licence |",
        "|---|---|---|",
    ]
    seen = set()
    for _file, page, title, author, lic in SOURCES.values():
        if page in seen:
            continue
        seen.add(page)
        lines.append(f"| [{title}](https://opengameart.org/content/{page}) | {author} | {lic} |")
    models_file = ROOT / "art" / "models" / "credits.json"
    if models_file.exists():
        lines += [
            "",
            "## 3D models (monsters)",
            "",
            "From [Sketchfab](https://sketchfab.com). CC-BY models require attribution — given here and on the",
            "in-game «Авторы» screen. Materials were converted and meshes merged for the game (see `scripts/process_models.py`).",
            "",
            "| Model | Author | Licence |",
            "|---|---|---|",
        ]
        for m in json.loads(models_file.read_text()):
            author = m["author"].split(" (")[0]
            lic = m["license"].split(" ")[0].replace("SKETCHFAB", "Sketchfab Standard")
            lines.append(f"| [{m['title']}]({m['source']}) | {author} | {lic} |")
    lines += [
        "",
        "## Font",
        "",
        "[Tiny5](https://github.com/Gissio/font_tiny5) — Copyright 2022-2024 The Tiny5 Project Authors, SIL Open Font License 1.1.",
        "",
    ]
    (ROOT / "CREDITS.md").write_text("\n".join(lines))


if __name__ == "__main__":
    sys.exit(main())
