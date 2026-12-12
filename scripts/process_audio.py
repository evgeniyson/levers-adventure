#!/usr/bin/env python3
"""Audio pipeline -> public/assets/audio/*.mp3 (+ manifest.json).

Two kinds of source:
- Sounds made for this game in ElevenLabs Sound Effects: art/sfx/<id>.mp3 or <id>_<n>.mp3 (committed).
  Any take found for an id replaces that id's CC0 recipe. One-shots are trimmed, faded and levelled
  to the loudness in MIX (with a peak limiter); loops (LOOPS) are levelled by LUFS and padded with
  their own wrapped-around audio so the engine can loop them sample-exactly.
- Free CC0 sources from OpenGameArt for everything not replaced yet (SFX recipes, music), downloaded
  and cached in art/audio-cache/ (git-ignored); every source, author and licence is listed in SOURCES
  below and written to CREDITS.md.

Run:  python3 -I scripts/process_audio.py
Needs: ffmpeg (with libmp3lame), numpy, and py7zr *or* a `7z` binary for .7z packs.
"""
from __future__ import annotations

import fnmatch
import json
import re
import shutil
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "art" / "audio-cache"
TAKES = ROOT / "art" / "sfx"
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

MUSIC = {"music_dungeon": "dungeon002_0.ogg", "music_isawit": "IswearIsawit_0.ogg"}

# ------------------------------------------------------- ElevenLabs takes

# Loudness (dBFS of the loudest 400 ms, mono) each one-shot take is levelled to; the engine then plays
# it at volume 1 (no SFX_VOLUME entry — a test checks). Ids still built from CC0 recipes are levelled in
# code instead; the values for them here are their current in-game levels, used once a take replaces them.
# Exact ids win over patterns; patterns are tried in order.
MIX: dict[str, float] = {
    "step_stone": -28, "step_dirt": -29, "step_bones": -28, "turn": -35, "bump": -30, "stairs": -21,
    "lever": -20, "button": -24, "plate": -28, "door_open": -20, "door_close": -22, "unlock": -26,
    "locked": -19, "gate_open": -18, "gate_close": -17, "secret": -13, "spikes": -19, "chest": -17,
    "item_metal": -27, "item_chain": -25, "item_glass": -23, "item_gem": -28, "item_leather": -26,
    "item_paper": -29, "item_wood": -26, "drink": -25, "curse": -17,
    "swing": -22, "hit": -21, "bow": -20, "arrow_hit": -21, "spell": -19, "spell_hit": -19, "block": -26,
    "levelup": -16, "gameover": -15, "ui_map": -28,
    "troll_move": -24, "zombie_move": -27, "rat_move": -29, "spider_move": -29, "cultist_move": -29,
    "succubus_*": -15, "troll_*": -15,
    "hurt_*": -18, "death_*": -16, "*_aggro": -18, "*_attack": -20, "*_hurt": -18, "*_die": -17,
    "*_move": -28, "ui_*": -30,
}
# Ids played without placement (interface, stings): keep their stereo image.
STEREO = {"levelup", "gameover", "ui_open", "ui_close", "ui_page", "ui_map"}
# Ids that should have at least this many variants: missing ones are derived from the takes by a small
# pitch shift and tone tilt (rate, treble dB at 2.5 kHz) — real takes always come first.
DERIVE = {"step_stone": 4, "step_dirt": 4, "step_bones": 4}
DERIVED_TONES = [(0.95, -2.5), (1.05, 1.5), (0.92, 0.5), (1.08, -1.0)]
# Loops: integrated loudness (LUFS) and channels. Played sample-exactly: the file holds the loop body
# with LOOP_PAD seconds of its own tail before and head after (manifest gives the body length).
# The torch matches the old crackle (-28.2 LUFS), so its distance curve in Sound.ts still fits.
LOOPS: dict[str, tuple[float, int]] = {
    "torch": (-28.0, 1),
    "amb_dungeon": (-30.0, 2), "amb_caves": (-30.0, 2), "amb_mine": (-30.0, 2), "amb_crypt": (-30.0, 2),
}
LOOP_PAD = 0.1


def mix_target(sid: str) -> float:
    if sid in MIX:
        return MIX[sid]
    for pat, v in MIX.items():
        if "*" in pat and fnmatch.fnmatchcase(sid, pat):
            return v
    raise SystemExit(f"no MIX level for {sid}")


def find_takes() -> dict[str, list[Path]]:
    """art/sfx/<id>.(mp3|wav) or <id>_<n>.(mp3|wav) -> {id: [takes in order]}."""
    takes: dict[str, list[tuple[int, Path]]] = {}
    for f in sorted(TAKES.glob("*")):
        if f.suffix.lower() not in (".mp3", ".wav"):
            continue
        m = re.fullmatch(r"([a-z]+(?:_[a-z]+)*?)(?:_(\d+))?", f.stem)
        if not m:
            raise SystemExit(f"unexpected take name: {f.name}")
        takes.setdefault(m.group(1), []).append((int(m.group(2) or 0), f))
    return {sid: [f for _, f in sorted(v)] for sid, v in takes.items()}


# --------------------------------------------------------------- fetching

def source_key(path: str) -> str:
    """Which SOURCES entry a recipe path comes from (archive folder or single file)."""
    head = path.split("/", 1)[0]
    if "/" in path and head in SOURCES:
        return head
    for key, (file, *_rest) in SOURCES.items():
        if urllib.request.unquote(file) == path:
            return key
    raise SystemExit(f"no source for {path}")


def used_sources(active: dict[str, list[list[Part]]]) -> set[str]:
    keys = {source_key(part[0]) for var in active.values() for parts in var for part in parts}
    return keys | {source_key(f) for f in MUSIC.values()}


def fetch(keys: set[str]) -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    for key, (file, *_rest) in SOURCES.items():
        if key not in keys:
            continue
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


def encode(x: np.ndarray, path: Path, quality: int = 5, rate: int = SR) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    channels = 1 if x.ndim == 1 else x.shape[1]
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(rate), "-ac", str(channels), "-i", "-",
         "-c:a", "libmp3lame", "-q:a", str(quality), str(path)],
        input=np.ascontiguousarray(x, dtype=np.float32).tobytes(), check=True,
    )


def seamless_loop(x: np.ndarray, xfade: float, rate: int = SR) -> np.ndarray:
    """Cross-fade the tail into the head so the clip loops without a click."""
    n = int(xfade * rate)
    body = x[: len(x) - n].copy()
    ramp = np.linspace(0, 1, n, dtype=np.float32)
    if x.ndim > 1:
        ramp = ramp[:, None]
    body[:n] = x[:n] * ramp + x[len(x) - n:] * (1 - ramp)
    return body


# ------------------------------------------------------ takes: one-shots

CEILING = 10 ** (-1 / 20)


def probe_rate(path: Path) -> int:
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=sample_rate",
                        "-of", "csv=p=0", str(path)], capture_output=True, text=True, check=True)
    return int(r.stdout.strip())


def decode_take(path: Path, channels: int, rate: int | None = SR) -> np.ndarray:
    cmd = ["ffmpeg", "-v", "error", "-i", str(path), "-ac", str(channels)]
    if rate:
        cmd += ["-ar", str(rate)]
    raw = subprocess.run(cmd + ["-f", "f32le", "-"], check=True, capture_output=True).stdout
    x = np.frombuffer(raw, dtype=np.float32).copy()
    return x.reshape(-1, channels) if channels > 1 else x


def amp(x: np.ndarray) -> np.ndarray:
    """Per-sample magnitude (the louder channel for stereo)."""
    return np.abs(x) if x.ndim == 1 else np.max(np.abs(x), axis=1)


def loud400(x: np.ndarray, rate: int = SR) -> float:
    """dBFS of the loudest 400 ms (mean power over channels)."""
    pw = x ** 2 if x.ndim == 1 else np.mean(x ** 2, axis=1)
    w = int(0.4 * rate)
    if len(pw) <= w:
        return 10 * np.log10(max(1e-12, float(np.mean(pw))))
    c = np.cumsum(np.concatenate([[0.0], pw.astype(np.float64)]))
    return 10 * np.log10(max(1e-12, float(np.max(c[w:] - c[:-w]) / w)))


def trim_take(x: np.ndarray) -> np.ndarray:
    """Cut leading/trailing silence relative to the take's own peak (quiet takes keep their tails)."""
    a = amp(x)
    thr = max(10 ** (-60 / 20), float(a.max()) * 10 ** (-48 / 20))
    idx = np.where(a > thr)[0]
    if len(idx) == 0:
        return x
    return x[max(0, idx[0] - int(0.004 * SR)): min(len(x), idx[-1] + int(0.03 * SR))]


def fade_any(x: np.ndarray, fin: float = 0.004, fout: float = 0.03) -> np.ndarray:
    x = x.copy()
    for n, ramp in ((min(len(x), int(fin * SR)), 1), (min(len(x), int(fout * SR)), -1)):
        if not n:
            continue
        r = np.linspace(0, 1, n, dtype=np.float32) if ramp > 0 else np.linspace(1, 0, n, dtype=np.float32)
        r = r if x.ndim == 1 else r[:, None]
        if ramp > 0:
            x[:n] *= r
        else:
            x[-n:] *= r
    return x


def limit(x: np.ndarray, ceiling: float = CEILING, look: float = 0.0015, release: float = 0.08) -> np.ndarray:
    """Look-ahead peak limiter: gain drops smoothly just before a peak and recovers over `release`."""
    need = np.minimum(1.0, ceiling / np.maximum(amp(x), 1e-9))
    la = max(1, int(look * SR))
    pad = np.concatenate([np.ones(la), need, np.ones(la)])
    win = np.lib.stride_tricks.sliding_window_view(pad, 2 * la + 1).min(axis=1)  # min over ±la
    # A centred average over la samples stays under every peak's need (all its inputs lie within ±la of
    # the peak) and turns the steps of `win` into short ramps.
    smooth = np.convolve(np.pad(win, (la // 2, la - la // 2 - 1), mode="edge"), np.ones(la) / la, mode="valid")
    rel = float(np.exp(-1.0 / (release * SR)))
    g = np.empty_like(smooth)
    cur = 1.0
    for i, v in enumerate(smooth):
        cur = v if v < cur else v + (cur - v) * rel
        g[i] = cur
    y = x * (g if x.ndim == 1 else g[:, None])
    pk = float(amp(y).max())
    return y * (ceiling / pk) if pk > ceiling else y


def level(x: np.ndarray, target: float, sid: str) -> np.ndarray:
    """Scale to `target` loudness; peaks above -1 dBFS are limited (at most 6 dB, else the target gives)."""
    gain = 10 ** ((target - loud400(x)) / 20)
    pk = float(amp(x).max()) * gain
    if pk > CEILING * 10 ** (6 / 20):
        gain *= CEILING * 10 ** (6 / 20) / pk
        print(f"  {sid}: target {target} dB needs >6 dB of limiting; levelled {20 * np.log10(gain):+.1f} dB instead")
    y = x * gain
    return limit(y) if float(amp(y).max()) > CEILING else y


def derive(x: np.ndarray, rate: float, treble: float) -> np.ndarray:
    """A variant of a mono take: pitch shifted by `rate` (resampled) and tilted by `treble` dB."""
    r = subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-",
         "-af", f"asetrate={round(SR * rate)},aresample={SR},treble=g={treble}:f=2500", "-f", "f32le", "-"],
        input=np.ascontiguousarray(x, dtype=np.float32).tobytes(), capture_output=True, check=True,
    ).stdout
    return np.frombuffer(r, dtype=np.float32).copy()


# --------------------------------------------------------- takes: loops

def lufs(x: np.ndarray, rate: int) -> float:
    channels = 1 if x.ndim == 1 else x.shape[1]
    r = subprocess.run(
        ["ffmpeg", "-nostats", "-hide_banner", "-f", "f32le", "-ar", str(rate), "-ac", str(channels), "-i", "-",
         "-af", "ebur128=framelog=quiet", "-f", "null", "-"],
        input=np.ascontiguousarray(x, dtype=np.float32).tobytes(), capture_output=True, check=True,
    ).stderr.decode()
    return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", r)[-1])


def is_seamless(x: np.ndarray) -> bool:
    """Does the end flow into the start like any other pair of neighbouring samples?"""
    m = x if x.ndim == 1 else x.mean(axis=1)
    return abs(float(m[0] - m[-1])) <= max(4 * float(np.median(np.abs(np.diff(m)))), float(np.percentile(np.abs(np.diff(m)), 99)))


def process_loop(sid: str, path: Path, target: float, channels: int) -> float:
    rate = probe_rate(path)
    x = decode_take(path, channels, rate=None)
    if not is_seamless(x):
        print(f"  {sid}: the take does not loop cleanly; cross-fading 1 s")
        x = seamless_loop(x, 1.0, rate)
    x = x * 10 ** ((target - lufs(x, rate)) / 20)
    pk = float(amp(x).max())
    if pk > CEILING:
        x = x * (CEILING / pk)
    pad = int(LOOP_PAD * rate)
    # Wrap-around padding: any constant decoder offset shorter than the pad keeps the loop exact.
    encode(np.concatenate([x[-pad:], x, x[:pad]]), OUT / f"{sid}.mp3", quality=6 if channels == 2 else 5, rate=rate)
    return round(len(x) / rate, 6)


def main() -> int:
    takes = find_takes()
    for sid in takes:
        if sid not in LOOPS:
            mix_target(sid)  # unknown ids fail here
    active = {sid: var for sid, var in SFX.items() if sid not in takes}
    if "--credits-only" in sys.argv:
        write_credits(used_sources(active))
        return 0
    fetch(used_sources(active))
    produced: set[str] = set()
    sfx: dict[str, int] = {}
    levelled: list[str] = []
    order = list(SFX) + sorted(sid for sid in takes if sid not in SFX and sid not in LOOPS)
    for sid in order:
        if sid in active:
            for i, parts in enumerate(active[sid]):
                encode(normalize(mix(parts)), OUT / f"{sid}_{i}.mp3")
                produced.add(f"{sid}_{i}.mp3")
            sfx[sid] = len(active[sid])
            print(f"sfx {sid}: {sfx[sid]} (CC0)")
            continue
        stereo = sid in STEREO
        clips = [fade_any(trim_take(decode_take(f, 2 if stereo else 1))) for f in takes[sid]]
        real = len(clips)
        for k in range(max(0, DERIVE.get(sid, 0) - real)):
            rate, treble = DERIVED_TONES[k % len(DERIVED_TONES)]
            clips.append(fade_any(derive(clips[k % real], rate, treble)))
        for i, x in enumerate(clips):
            encode(level(x, mix_target(sid), sid), OUT / f"{sid}_{i}.mp3")
            produced.add(f"{sid}_{i}.mp3")
        sfx[sid] = len(clips)
        levelled.append(sid)
        print(f"sfx {sid}: {real} take(s)" + (f" + {len(clips) - real} derived" if len(clips) > real else ""))
    loops: dict[str, float] = {}
    for sid, (target, channels) in LOOPS.items():
        if sid not in takes:
            raise SystemExit(f"loop {sid}: no take in {TAKES}")
        loops[sid] = process_loop(sid, takes[sid][0], target, channels)
        produced.add(f"{sid}.mp3")
        print(f"loop {sid}: {loops[sid]} s")
    for sid, src in MUSIC.items():
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-i", str(CACHE / src), "-af", "loudnorm=I=-20:TP=-2:LRA=11",
             "-ar", str(SR), "-ac", "2", "-c:a", "libmp3lame", "-q:a", "6", str(OUT / f"{sid}.mp3")],
            check=True,
        )
        produced.add(f"{sid}.mp3")
        print("music", sid)
    for f in sorted(OUT.glob("*.mp3")):
        if f.name not in produced:
            print("remove stale", f.name)
            f.unlink()
    manifest = {"sfx": sfx, "loops": loops, "levelled": sorted(levelled)}
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=1) + "\n")
    write_credits(used_sources(active))
    return 0


def write_credits(used: set[str]) -> None:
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
        "The heroes' voices, the dungeon ambiences, the torch, footsteps and many other effects were made for",
        "this project with [ElevenLabs](https://elevenlabs.io) Sound Effects (originals in `art/sfx/`).",
        "",
        "The other sounds and the music come from [OpenGameArt.org](https://opengameart.org). Every one of them",
        "is released under **CC0** (public domain) — no attribution required, but thank you to the authors:",
        "",
        "| Pack | Author | Licence |",
        "|---|---|---|",
    ]
    seen = set()
    for key, (_file, page, title, author, lic) in SOURCES.items():
        if key not in used or page in seen:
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
