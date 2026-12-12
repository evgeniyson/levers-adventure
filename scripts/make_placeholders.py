#!/usr/bin/env python3
"""Placeholder item icons: a pixel-art picture for every item that has no drawn art yet.

Run:  node scripts/item_manifest.mjs && python3 -I scripts/make_placeholders.py [--force]
Needs: Pillow, numpy.

Reads art/item_manifest.json and writes public/assets/items/<icon>.png (64x64, drawn at 32x32
and doubled) for each icon that has no file yet; --force redraws the generated ones as well.
Icons listed in art/source (real art, processed by process_assets.py) are never touched.

Conventions shared with the real art (see the art prompt sheet) and the game's hand grips:
long weapons lie on the diagonal, handle bottom-left, tip top-right; shields, helms, armour,
rings and the rest stand upright and centred.
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "art" / "item_manifest.json"
OUT = ROOT / "public" / "assets" / "items"
# Icons drawn by hand (process_assets.py makes them from art/source): never overwritten.
REAL = {
    "sword", "axe", "dagger", "bow", "shield", "helmet", "chainmail", "boots",
    "ring", "amulet", "potion_health", "potion_mana", "key", "scroll", "cursed_sword",
}
MARK = ROOT / "art" / "placeholders.json"

S = 32
OUTLINE = (26, 16, 32, 255)


def C(h: str, a: int = 255) -> tuple[int, int, int, int]:
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def mix(c, d, t):
    return tuple(int(round(c[i] * (1 - t) + d[i] * t)) for i in range(3)) + (255,)


def dark(c, k=0.7):
    return (int(c[0] * k), int(c[1] * k), int(c[2] * k), 255)


def light(c, t=0.35):
    return mix(c, (255, 255, 255), t)


# ------------------------------------------------------------------ palette

WOOD, WOOD_D, WOOD_L = C("6e4627"), C("4a2e18"), C("9a6a3a")
LEATHER, LEATHER_D = C("7a4a2a"), C("553220")
IRON, STEEL, DSTEEL, BRIGHT, GOLD = C("8c9098"), C("a9b3bf"), C("7c879c"), C("c8d6e8"), C("d8b050")
SILVER, DARKM, BLOODM = C("d4dce6"), C("4a4458"), C("7a2a2a")
BONE = C("d8cfb4")
PAPER = C("dccba0")
ELEMENT = {
    "fire": C("ff7a24"), "frost": C("8fd8ff"), "shock": C("fff27a"),
    "poison": C("6fe04a"), "holy": C("ffe6a0"), "arcane": C("b47aff"),
}
CLASS_CLOTH = {"warrior": C("8a3a2a"), "knight": C("34508e"), "ranger": C("3f6e34"), "mage": C("5e3290"), None: C("6a5a48")}
GEM = {"ruby": C("e0283c"), "sapphire": C("3a6cf0"), "emerald": C("2fc060"), "amethyst": C("a050e0"),
       "amber": C("f0a020"), "white": C("e8f0ff"), "cyan": C("50e0f0"), "black": C("30203a")}


def metal(it: dict) -> tuple:
    i = it["id"]
    if any(k in i for k in ("king", "dawn", "paladin", "royal", "holy", "reliquary", "sage", "oath", "chieftain", "astral", "archmage")):
        return GOLD
    if "shadow" in i or "hunger" in i or "cursed" in i:
        return DARKM
    if "blood" in i:
        return BLOODM
    if "elven" in i or "moon" in i or "warden" in i or "silver" in i:
        return SILVER
    if "dwarf" in i:
        return DSTEEL
    if any(k in i for k in ("rune", "storm", "thunder")):
        return BRIGHT
    return {1: IRON, 2: STEEL, 3: DSTEEL, 4: BRIGHT, 5: GOLD}.get(it.get("tier", 1), IRON)


def cloth(it: dict) -> tuple:
    i = it["id"]
    if "shadow" in i:
        return C("2e2838")
    if "star" in i or "astral" in i:
        return C("26306a")
    if "royal" in i:
        return C("6a2a7a")
    if "troll" in i:
        return C("5a6a48")
    if "fur" in i or "hide" in i:
        return C("7a5a3a")
    if "elemental" in i:
        return C("7a3a2a")
    if "paladin" in i or "heraldic" in i:
        return C("e6e0d0") if "paladin" in i else C("34508e")
    return CLASS_CLOTH.get(it.get("cls"))


# ------------------------------------------------------------------ canvas

class Icon:
    """Parts drawn on their own layers (each gets its own light and shade), then one outline."""

    def __init__(self) -> None:
        self.layers: list[tuple[Image.Image, bool]] = []
        self.sparks: list[tuple[int, int, tuple]] = []

    def part(self) -> ImageDraw.ImageDraw:
        im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        self.layers.append((im, True))
        return ImageDraw.Draw(im)

    def flat(self) -> ImageDraw.ImageDraw:
        """Details on top: no shading (runes, gems' glints, stitches)."""
        im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        self.layers.append((im, False))
        return ImageDraw.Draw(im)

    def spark(self, x: int, y: int, c) -> None:
        """A glint at 64px resolution, outside the outline (magic)."""
        self.sparks.append((x, y, c))

    def render(self) -> Image.Image:
        out = np.zeros((S, S, 4), np.float64)
        for im, shade in self.layers:
            a = np.asarray(im).astype(np.float64)
            if shade:
                a = bevel(a)
            m = a[..., 3:4] / 255.0
            out[..., :3] = out[..., :3] * (1 - m) + a[..., :3] * m
            out[..., 3:4] = np.maximum(out[..., 3:4], a[..., 3:4])
        # Light from the top left over the whole picture.
        yy, xx = np.mgrid[0:S, 0:S]
        grad = 1.1 - 0.2 * (xx + yy) / (2 * S)
        out[..., :3] = np.clip(out[..., :3] * grad[..., None], 0, 255)
        alpha = out[..., 3] > 0
        ring = np.zeros_like(alpha)
        ring[1:, :] |= alpha[:-1, :]
        ring[:-1, :] |= alpha[1:, :]
        ring[:, 1:] |= alpha[:, :-1]
        ring[:, :-1] |= alpha[:, 1:]
        ring &= ~alpha
        out[ring] = OUTLINE
        out[..., 3] = np.where(out[..., 3] > 0, 255, 0)
        img = Image.fromarray(out.astype(np.uint8), "RGBA").resize((S * 2, S * 2), Image.Resampling.NEAREST)
        px = img.load()
        for x, y, c in self.sparks:
            for dx, dy in ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)):
                X, Y = x + dx, y + dy
                if 0 <= X < S * 2 and 0 <= Y < S * 2 and px[X, Y][3] == 0:
                    px[X, Y] = c if (dx, dy) == (0, 0) else c[:3] + (170,)
        return img


def bevel(a: np.ndarray) -> np.ndarray:
    on = a[..., 3] > 0
    up = np.zeros_like(on)
    up[1:, :] = on[:-1, :]
    left = np.zeros_like(on)
    left[:, 1:] = on[:, :-1]
    down = np.zeros_like(on)
    down[:-1, :] = on[1:, :]
    right = np.zeros_like(on)
    right[:, :-1] = on[:, 1:]
    hi = on & (~up | ~left)
    lo = on & ~hi & (~down | ~right)
    out = a.copy()
    out[hi, :3] = a[hi, :3] + (255 - a[hi, :3]) * 0.33
    out[lo, :3] = a[lo, :3] * 0.62
    return out


# Diagonal frame for long things: handle bottom-left, tip top-right.
U = (1 / math.sqrt(2), -1 / math.sqrt(2))
N = (1 / math.sqrt(2), 1 / math.sqrt(2))


def at(t: float, off: float = 0.0, p0=(3.5, 28.5), p1=(28.5, 3.5)) -> tuple[float, float]:
    return (p0[0] + (p1[0] - p0[0]) * t + off * N[0], p0[1] + (p1[1] - p0[1]) * t + off * N[1])


def poly(d: ImageDraw.ImageDraw, pts, c) -> None:
    d.polygon([(round(x), round(y)) for x, y in pts], fill=c)


def bar(d, t0, t1, w, c, **frame) -> None:
    """A straight piece along the diagonal, w pixels wide."""
    h = w / 2
    poly(d, [at(t0, -h, **frame), at(t1, -h, **frame), at(t1, h, **frame), at(t0, h, **frame)], c)


def disc(d, cx, cy, r, c) -> None:
    d.ellipse([round(cx - r), round(cy - r), round(cx + r), round(cy + r)], fill=c)


def sparkle(ic: Icon, color, n: int = 5, seed: int = 0) -> None:
    rng = np.random.default_rng(seed)
    spots = [(10, 8), (52, 50), (8, 40), (44, 6), (56, 30), (24, 56), (6, 22), (38, 58)]
    for k in rng.permutation(len(spots))[:n]:
        ic.spark(*spots[k], color)


# ------------------------------------------------------------------ weapons

def handle(ic, t0, t1, w=2, c=WOOD, **frame):
    bar(ic.part(), t0, t1, w, c, **frame)
    d = ic.flat()
    # Leather wraps.
    for k in range(int((t1 - t0) * 30)):
        t = t0 + (k + 0.5) / 30
        if k % 2 == 0:
            x, y = at(t, -w / 2, **frame)
            d.point((round(x), round(y)), fill=dark(c, 0.6))


def blade(ic, t0, t1, w0, w1, c, wavy=False, **frame):
    d = ic.part()
    pts_l, pts_r = [], []
    steps = 10
    for k in range(steps + 1):
        t = t0 + (t1 - t0) * k / steps
        w = w0 + (w1 - w0) * k / steps
        wob = math.sin(k * 1.6) * 0.9 if wavy else 0
        pts_l.append(at(t, -w / 2 + wob, **frame))
        pts_r.append(at(t, w / 2 + wob, **frame))
    tip = at(t1 + 0.07, 0, **frame)
    poly(d, pts_l + [tip] + pts_r[::-1], c)
    f = ic.flat()
    x0, y0 = at(t0 + 0.03, 0, **frame)
    x1, y1 = at(t1 - 0.05, 0, **frame)
    f.line([(round(x0), round(y0)), (round(x1), round(y1))], fill=light(c, 0.45), width=1)


def guard(ic, t, half, c, w=2, **frame):
    d = ic.part()
    poly(d, [at(t - w / 50, -half, **frame), at(t + w / 50, -half, **frame), at(t + w / 50, half, **frame), at(t - w / 50, half, **frame)], c)


def element_glow(ic, it, n=5):
    e = it.get("element")
    if e:
        sparkle(ic, ELEMENT[e], n, seed=len(it["id"]))


def runes(ic, it, t0, t1, off=0.0, **frame):
    e = it.get("element") or ("shock" if "rune" in it["id"] else None)
    if not e:
        return
    d = ic.flat()
    k = 0
    t = t0
    while t < t1:
        x, y = at(t, off, **frame)
        d.point((round(x), round(y)), fill=ELEMENT[e])
        t += 0.09
        k += 1


def draw_sword(ic, it):
    i = it["id"]
    great = it["family"] == "greatsword"
    m = metal(it)
    grip = LEATHER_D if great else LEATHER
    if great:
        disc(ic.part(), *at(0.02), 1.6, GOLD if "flamberge" in i else m)
        handle(ic, 0.03, 0.27, 2, grip)
        guard(ic, 0.28, 6, GOLD if "flamberge" in i else dark(m, 0.85), 2)
        blade(ic, 0.3, 0.92, 4.2, 3.0, m if "flamberge" not in i else C("c8ccd4"), wavy="flamberge" in i)
    else:
        disc(ic.part(), *at(0.04), 1.5, GOLD if "dawn" in i or "knight" in i else m)
        handle(ic, 0.05, 0.22, 2, grip)
        guard(ic, 0.24, 4.5 if "knight" in i or "dawn" in i else 3.5, GOLD if "dawn" in i or "blessed" in i else dark(m, 0.85), 2)
        blade(ic, 0.26, 0.9, 3.0, 2.0, light(m, 0.2) if "blessed" in i or "dawn" in i else m)
    runes(ic, it, 0.4, 0.85)
    element_glow(ic, it)


def draw_axe(ic, it):
    i = it["id"]
    great = it["family"] == "greataxe"
    m = metal(it)
    handle(ic, 0.0, 0.97, 2.4 if great else 2, WOOD_D if "king" in i or "executioner" in i else WOOD)
    bearded = "bearded" in i or "executioner" in i

    def head(sign: int, reach: float) -> None:
        # A narrow neck on the haft that flares into a curved cutting edge.
        low = 0.5 if bearded and sign > 0 else 0.62
        pts = [(0.8, 1), (0.72, 3.5), (low, reach * 0.78), (low + 0.03, reach * 0.95), (0.72, reach * 1.04),
               (0.83, reach * 1.08), (0.94, reach * 1.02), (1.03, reach * 0.85), (1.0, 4), (0.91, 1)]
        poly(ic.part(), [at(t, sign * o) for t, o in pts], m)
        f = ic.flat()
        edge = [at(t, sign * (o - 0.9)) for t, o in pts[2:8]]
        f.line([(round(x), round(y)) for x, y in edge], fill=light(m, 0.55))

    head(1, 10.5 if great or "executioner" in i else 9)
    if great or "dwarf" in i or "king" in i:
        head(-1, 7.5 if great else 6.5)
    if "rune" in i or "king" in i:
        runes(ic, {**it, "element": it.get("element") or "holy"}, 0.72, 0.95, 4.5)
    element_glow(ic, it)


def draw_hammer(ic, it):
    i = it["id"]
    m = metal(it)
    maul = it["family"] == "maul"
    handle(ic, 0.0, 0.82, 2.4 if maul else 2, WOOD)
    d = ic.part()
    tc, half, depth = (0.84, 7.5 if maul else 5.5, 0.12 if maul else 0.09)
    poly(d, [at(tc - depth, -half), at(tc + depth, -half), at(tc + depth, half), at(tc - depth, half)], m)
    if "war" in i:
        poly(ic.part(), [at(tc - 0.04, -half), at(tc + 0.04, -half), at(tc, -half - 4)], dark(m, 0.9))
    f = ic.flat()
    x0, y0 = at(tc - depth + 0.02, -half + 1)
    x1, y1 = at(tc - depth + 0.02, half - 1)
    f.line([(round(x0), round(y0)), (round(x1), round(y1))], fill=light(m, 0.4))
    if "thunder" in i:
        runes(ic, it, tc - 0.06, tc + 0.07, 0)
    element_glow(ic, it, 6)


def draw_mace(ic, it):
    i = it["id"]
    m = metal(it)
    handle(ic, 0.02, 0.7, 2, WOOD_D)
    cx, cy = at(0.82)
    d = ic.part()
    if "morning" in i:
        for k in range(8):
            a = k * math.pi / 4
            poly(d, [(cx + math.cos(a) * 3, cy + math.sin(a) * 3), (cx + math.cos(a + 0.4) * 3, cy + math.sin(a + 0.4) * 3), (cx + math.cos(a + 0.2) * 7.5, cy + math.sin(a + 0.2) * 7.5)], light(m, 0.1))
        disc(ic.part(), cx, cy, 4.2, m)
    else:
        for k in range(4):
            a = k * math.pi / 2 + math.pi / 4
            poly(d, [(cx + math.cos(a - 0.5) * 3, cy + math.sin(a - 0.5) * 3), (cx + math.cos(a + 0.5) * 3, cy + math.sin(a + 0.5) * 3), (cx + math.cos(a) * 6.5, cy + math.sin(a) * 6.5)], m)
        disc(ic.part(), cx, cy, 3.5, dark(m, 0.9))
    element_glow(ic, it)


def draw_spear(ic, it):
    i = it["id"]
    m = metal(it)
    handle(ic, 0.0, 0.8, 1.6, WOOD_L if "glaive" not in i else WOOD_D)
    d = ic.part()
    if "glaive" in i:
        poly(d, [at(0.7, -1), at(0.98, -1.5), at(1.06, 0), at(0.95, 5), at(0.8, 5.5), at(0.7, 2)], light(m, 0.15))
    else:
        poly(d, [at(0.78, 0), at(0.86, -2.5), at(1.04, 0), at(0.86, 2.5)], m)
    if "halberd" in i:
        poly(ic.part(), [at(0.74, 1), at(0.86, 1), at(0.9, 7), at(0.8, 8), at(0.7, 6)], m)
        poly(ic.part(), [at(0.78, -1), at(0.82, -1), at(0.8, -5)], dark(m, 0.9))
    if "glaive" in i or "halberd" in i:
        guard(ic, 0.71, 2, GOLD if "glaive" in i else dark(m), 2)
    element_glow(ic, it)


def draw_dagger(ic, it):
    i = it["id"]
    m = metal(it)
    fr = {"p0": (7.5, 24.5), "p1": (24.5, 7.5)}
    disc(ic.part(), *at(0.0, 0, **fr), 1.3, GOLD if "shadow" in i else m)
    handle(ic, 0.02, 0.28, 2, C("2a2030") if "shadow" in i else LEATHER, **fr)
    guard(ic, 0.3, 4 if it["family"] == "parry" else 3, dark(m, 0.8), 2, **fr)
    if it["family"] == "parry":
        poly(ic.part(), [at(0.3, -4, **fr), at(0.45, -6, **fr), at(0.33, -3, **fr)], dark(m, 0.8))
        poly(ic.part(), [at(0.3, 4, **fr), at(0.45, 6, **fr), at(0.33, 3, **fr)], dark(m, 0.8))
    blade(ic, 0.32, 0.92, 2.8 if "stiletto" not in i else 1.8, 1.6 if "stiletto" not in i else 1.0, C("5a9a4a") if "venom" in i else m, **fr)
    if "shadow" in i:
        sparkle(ic, C("8a5aff"), 5, 3)
    element_glow(ic, it)


def draw_knives(ic, it):
    m = metal(it)
    for k, off in enumerate((-6, 0, 6)):
        fr = {"p0": (6 + off * 0.5 + 2, 26 + off * 0.5), "p1": (22 + off * 0.5 + 2, 10 + off * 0.5)}
        handle(ic, 0.0, 0.3, 2, LEATHER_D, **fr)
        blade(ic, 0.32, 0.9, 2.2, 1.2, m, **fr)


def draw_throwing_axe(ic, it):
    m = metal(it)
    fr = {"p0": (6.5, 25.5), "p1": (25.5, 6.5)}
    handle(ic, 0.0, 0.95, 2, WOOD, **fr)
    poly(ic.part(), [at(0.72, 1, **fr), at(0.97, 1, **fr), at(1.02, 6.5, **fr), at(0.82, 7.5, **fr), at(0.66, 6, **fr)], m)


def draw_pickaxe(ic, it):
    handle(ic, 0.0, 0.88, 2, WOOD)
    d = ic.part()
    c0 = at(0.86)
    pts = []
    for k in range(-10, 11, 2):
        x, y = at(0.86 + abs(k) * -0.006, k)
        pts.append((x, y))
    top = [at(0.86 + 0.035 - abs(k) * 0.008, k) for k in range(-10, 11, 2)]
    poly(d, top + pts[::-1], IRON)
    del c0


def draw_wand(ic, it):
    fr = {"p0": (7.5, 24.5), "p1": (24.5, 7.5)}
    e = it.get("element") or "arcane"
    handle(ic, 0.0, 0.78, 2, BONE if e == "frost" else WOOD_D if e == "fire" else C("4a3a5a"), **fr)
    guard(ic, 0.2, 1.5, GOLD, 2, **fr)
    disc(ic.part(), *at(0.9, 0, **fr), 2.6, ELEMENT[e])
    f = ic.flat()
    x, y = at(0.88, -1, **fr)
    f.point((round(x), round(y)), fill=(255, 255, 255, 255))
    sparkle(ic, ELEMENT[e], 4, 7)


def draw_staff(ic, it):
    i = it["id"]
    e = it.get("element") or "arcane"
    wood = C("3a2a4a") if "archmage" in i else WOOD_D if e != "frost" else C("8aa0b0")
    handle(ic, 0.0, 0.78, 2.2, wood)
    d = ic.part()
    cx, cy = at(0.86)
    # Claws holding the crystal.
    for s in (-1, 1):
        poly(d, [at(0.76, s * 1), at(0.8, s * 1.5), at(0.9, s * 4), at(0.84, s * 3.6)], GOLD if "archmage" in i else wood)
    if e == "fire":
        poly(ic.part(), [(cx - 3, cy + 2), (cx + 3, cy + 2), (cx + 1, cy - 5), (cx, cy - 2), (cx - 2, cy - 4)], ELEMENT[e])
    elif e == "frost":
        poly(ic.part(), [(cx, cy - 6), (cx + 3, cy), (cx, cy + 3), (cx - 3, cy)], ELEMENT[e])
    else:
        disc(ic.part(), cx, cy, 3.6, ELEMENT[e])
    f = ic.flat()
    f.point((round(cx - 1), round(cy - 1)), fill=(255, 255, 255, 255))
    if "archmage" in i:
        guard(ic, 0.3, 1.8, GOLD, 2)
        guard(ic, 0.55, 1.8, GOLD, 2)
    sparkle(ic, ELEMENT[e], 6, 11)


def draw_scroll(ic, it):
    e = it.get("element") or "fire"
    fr = {"p0": (6.5, 23.5), "p1": (25.5, 9.5)}
    bar(ic.part(), 0.08, 0.92, 9, PAPER, **fr)
    disc(ic.part(), *at(0.06, 0, **fr), 4.6, light(PAPER, 0.1))
    disc(ic.part(), *at(0.94, 0, **fr), 4.6, dark(PAPER, 0.92))
    f = ic.flat()
    for t in (0.3, 0.45, 0.6, 0.75):
        x0, y0 = at(t, -2.5, **fr)
        x1, y1 = at(t + 0.06, -2.5, **fr)
        f.line([(round(x0), round(y0)), (round(x1), round(y1))], fill=dark(PAPER, 0.6))
    bar(ic.part(), 0.48, 0.56, 9.5, dark(ELEMENT[e], 0.75), **fr)
    disc(ic.part(), *at(0.52, 4.5, **fr), 1.8, ELEMENT[e])
    sparkle(ic, ELEMENT[e], 4, 5)


def draw_bow(ic, it):
    i = it["id"]
    long = it["family"] == "longbow"
    fr = {"p0": (2.5, 29.5), "p1": (29.5, 2.5)} if long else {"p0": (4.5, 27.5), "p1": (27.5, 4.5)}
    wood = C("c8c0a0") if "elven" in i else C("b8c8e0") if "moon" in i else WOOD_D if "hunting" in i else WOOD
    d = ic.part()
    pts = []
    for k in range(21):
        t = k / 20
        # The limbs bow out towards the bottom right, the string runs corner to corner (as the drawn bow).
        pts.append(at(t, math.sin(t * math.pi) * (7.5 if long else 6.5) - (math.sin(t * math.pi * 2) * 1.2 if "hunting" in i else 0), **fr))
    d.line([(round(x), round(y)) for x, y in pts], fill=wood, width=2)
    f = ic.flat()
    x0, y0 = at(0.0, 0, **fr)
    x1, y1 = at(1.0, 0, **fr)
    f.line([(round(x0), round(y0)), (round(x1), round(y1))], fill=C("e8e0d0", 220), width=1)
    gx, gy = at(0.5, 7.5 if long else 6.5, **fr)
    disc(ic.part(), gx, gy, 1.6, LEATHER_D)
    if "elven" in i:
        sparkle(ic, C("80f080"), 3, 2)
    element_glow(ic, it)


def draw_crossbow(ic, it):
    heavy = "heavy" in it["id"]
    bar(ic.part(), 0.02, 0.8, 3 if heavy else 2.4, WOOD_D if heavy else WOOD)
    d = ic.part()
    arms = []
    for k in range(-10, 11):
        arms.append(at(0.78 - (k / 10) ** 2 * 0.08, k * 0.95))
    d.line([(round(x), round(y)) for x, y in arms], fill=DSTEEL if heavy else IRON, width=2)
    f = ic.flat()
    a0 = at(0.7, -9.5)
    a1 = at(0.7, 9.5)
    mid = at(0.5, 0)
    f.line([(round(a0[0]), round(a0[1])), (round(mid[0]), round(mid[1])), (round(a1[0]), round(a1[1]))], fill=C("e8e0d0", 220))
    bar(ic.part(), 0.42, 0.62, 1.2, STEEL)


# ------------------------------------------------------------------ hand items

def draw_shield(ic, it):
    i = it["id"]
    m = metal(it)
    d = ic.part()
    if "kite" in i or "dawn" in i:
        face = C("e8e0c8") if "dawn" in i else C("34508e")
        poly(d, [(5, 4), (27, 4), (27, 14), (16, 29), (5, 14)], m)
        poly(ic.part(), [(7, 6), (25, 6), (25, 14), (16, 26), (7, 14)], face)
        f = ic.flat()
        cross = GOLD if "dawn" in i else C("e8e0d0")
        f.line([(16, 8), (16, 22)], fill=cross, width=2)
        f.line([(10, 12), (22, 12)], fill=cross, width=2)
        if "dawn" in i:
            sparkle(ic, ELEMENT["holy"], 5, 9)
    elif "tower" in i:
        d.rounded_rectangle([6, 2, 26, 30], radius=3, fill=m)
        ic.part().rounded_rectangle([8, 4, 24, 28], radius=2, fill=C("7a2a2a"))
        f = ic.flat()
        for y in (9, 16, 23):
            f.line([(8, y), (24, y)], fill=dark(m, 0.8))
    elif "dwarf" in i:
        pts = [(16 + 13 * math.cos(a), 16 + 13 * math.sin(a)) for a in [k * math.pi / 4 + math.pi / 8 for k in range(8)]]
        poly(d, pts, m)
        pts2 = [(16 + 9 * math.cos(a), 16 + 9 * math.sin(a)) for a in [k * math.pi / 4 + math.pi / 8 for k in range(8)]]
        poly(ic.part(), pts2, dark(m, 0.85))
        f = ic.flat()
        f.line([(16, 10), (16, 22)], fill=GOLD, width=2)
        f.line([(12, 13), (20, 19)], fill=GOLD)
        f.line([(20, 13), (12, 19)], fill=GOLD)
    elif "buckler" in it["family"] or it["family"] == "buckler":
        r = 9.5
        if "elven" in i:
            poly(d, [(16, 5), (25, 12), (22, 24), (16, 28), (10, 24), (7, 12)], SILVER)
            poly(ic.part(), [(16, 9), (21, 13), (19, 22), (16, 24), (13, 22), (11, 13)], C("4a8a4a"))
        else:
            disc(d, 16, 16, r, m)
            disc(ic.part(), 16, 16, r - 2.5, LEATHER)
            disc(ic.part(), 16, 16, 2.5, m)
    else:
        disc(d, 16, 16, 13, m)
        disc(ic.part(), 16, 16, 10.5, WOOD)
        f = ic.flat()
        for x in (11, 16, 21):
            f.line([(x, 7), (x, 25)], fill=WOOD_D)
        if "spiked" in i:
            sp = ic.part()
            for k in range(8):
                a = k * math.pi / 4
                poly(sp, [(16 + math.cos(a - 0.18) * 12, 16 + math.sin(a - 0.18) * 12), (16 + math.cos(a + 0.18) * 12, 16 + math.sin(a + 0.18) * 12), (16 + math.cos(a) * 15.5, 16 + math.sin(a) * 15.5)], light(m, 0.1))
        disc(ic.part(), 16, 16, 3.5, m)


def draw_orb(ic, it):
    ic.part().polygon([(10, 28), (22, 28), (19, 24), (13, 24)], fill=GOLD)
    disc(ic.part(), 16, 14, 9, C("8ab8e8"))
    disc(ic.flat(), 14, 13, 4, C("c8e8ff", 200))
    f = ic.flat()
    f.point((12, 10), fill=(255, 255, 255, 255))
    f.point((13, 9), fill=(255, 255, 255, 255))
    sparkle(ic, C("a0d0ff"), 4, 4)


def draw_tome(ic, it):
    grim = "grimoire" in it["id"]
    cover = C("3a1a2a") if grim else C("6a2a2a")
    ic.part().rectangle([7, 4, 26, 28], fill=PAPER)
    ic.part().rectangle([6, 3, 24, 27], fill=cover)
    f = ic.flat()
    f.rectangle([9, 6, 21, 24], outline=GOLD if not grim else C("8a5aff"))
    if grim:
        disc(ic.part(), 15, 15, 3.5, C("e0d0a0"))
        disc(ic.flat(), 15, 15, 1.5, C("8a2aff"))
        sparkle(ic, C("a070ff"), 5, 6)
    else:
        f.line([(15, 10), (15, 20)], fill=GOLD)
        f.line([(11, 15), (19, 15)], fill=GOLD)
    ic.part().rectangle([24, 13, 27, 17], fill=GOLD)


def draw_bomb(ic, it):
    i = it["id"]
    e = it.get("element") or "fire"
    if i in ("poison_flask", "holy_water"):
        liquid = ELEMENT[e] if e == "poison" else C("bfe0ff")
        d = ic.part()
        disc(d, 16, 20, 8.5, C("9fb0b8"))
        ic.part().rectangle([13, 5, 19, 13], fill=C("9fb0b8"))
        disc(ic.part(), 16, 21, 6.5, liquid)
        ic.part().rectangle([12, 3, 20, 6], fill=C("8a6a4a"))
        f = ic.flat()
        if e == "holy":
            f.line([(16, 17), (16, 25)], fill=GOLD)
            f.line([(13, 20), (19, 20)], fill=GOLD)
        else:
            # A little skull on the label.
            ic.part().rectangle([13, 18, 19, 22], fill=BONE)
            ic.part().rectangle([14, 22, 18, 24], fill=BONE)
            g = ic.flat()
            g.point((15, 20), fill=C("1a1010"))
            g.point((17, 20), fill=C("1a1010"))
        f.point((12, 17), fill=(255, 255, 255, 255))
        sparkle(ic, liquid, 4, 8)
    else:
        body = C("2a2a34") if e == "fire" else C("5a7aa0")
        disc(ic.part(), 15, 18, 10, body)
        ic.part().rectangle([12, 6, 18, 10], fill=DSTEEL)
        f = ic.flat()
        f.line([(15, 6), (17, 2), (20, 1)], fill=C("b89a5a"))
        disc(ic.flat(), 11, 14, 2, light(body, 0.3))
        ic.spark(41, 2, ELEMENT[e])
        ic.spark(44, 5, C("ffffff"))
        if e == "frost":
            sparkle(ic, ELEMENT[e], 4, 12)


# ------------------------------------------------------------------ worn gear

def draw_helm(ic, it):
    i = it["id"]
    fam = it["family"]
    m = metal(it)
    if fam == "hood" or "coif" in i:
        c = metal(it) if "coif" in i else cloth(it)
        d = ic.part()
        poly(d, [(16, 2), (26, 10), (28, 26), (22, 30), (10, 30), (4, 26), (6, 10)], c)
        poly(ic.part(), [(16, 10), (22, 16), (21, 27), (11, 27), (10, 16)], C("140c10"))
        if "coif" in i:
            f = ic.flat()
            for y in range(4, 29, 3):
                for x in range(5 + (y % 2), 28, 3):
                    if d.im.getpixel((x, y))[3]:
                        f.point((x, y), fill=dark(c, 0.7))
        if "shadow" in i:
            sparkle(ic, C("8a5aff"), 4, 1)
        return
    if fam == "mask":
        ic.part().rounded_rectangle([4, 10, 28, 22], radius=4, fill=C("4a5a34"))
        f = ic.flat()
        f.rectangle([8, 14, 13, 16], fill=C("140c10"))
        f.rectangle([19, 14, 24, 16], fill=C("140c10"))
        ic.part().polygon([(2, 14), (4, 12), (4, 18)], fill=LEATHER)
        return
    if fam == "circlet":
        gold = GOLD if "elven" not in i else SILVER
        d = ic.part()
        d.ellipse([3, 10, 29, 24], outline=gold, width=3)
        if "astral" in i:
            for x in (8, 16, 24):
                poly(ic.part(), [(x - 2, 12), (x + 2, 12), (x, 4)], gold)
            sparkle(ic, C("fff0a0"), 5, 2)
        gem = GEM["emerald"] if "elven" in i else GEM["sapphire"] if "sage" in i else GEM["white"]
        poly(ic.part(), [(16, 8), (19, 12), (16, 16), (13, 12)], gem)
        return
    if fam == "hat":
        cursed = "cursed" in i
        c = C("3a1a3a") if cursed else cloth(it)
        if cursed:
            d = ic.part()
            d.rectangle([5, 14, 27, 24], fill=DARKM)
            for x in (6, 12, 18, 24):
                poly(ic.part(), [(x - 1, 15), (x + 3, 15), (x + 1, 4)], DARKM)
            for x in (8, 14, 20, 26):
                disc(ic.flat(), x, 19, 1, C("b060ff"))
            sparkle(ic, C("a040ff"), 6, 3)
            return
        poly(ic.part(), [(2, 25), (30, 25), (26, 29), (6, 29)], dark(c, 0.85))
        poly(ic.part(), [(8, 26), (24, 26), (19, 10), (22, 2), (14, 9)], c)
        ic.part().rectangle([8, 22, 24, 25], fill=GOLD)
        f = ic.flat()
        f.point((16, 16), fill=C("fff0a0"))
        return
    # Metal helmets.
    d = ic.part()
    if "great" in i:
        d.rounded_rectangle([6, 4, 26, 28], radius=3, fill=m)
        f = ic.flat()
        f.rectangle([8, 13, 24, 14], fill=C("140c10"))
        f.rectangle([15, 13, 16, 22], fill=C("140c10"))
        return
    if "bascinet" in i:
        poly(d, [(16, 1), (26, 12), (26, 26), (6, 26), (6, 12)], m)
    else:
        d.chord([5, 4, 27, 30], 180, 360, fill=m)
        d.rectangle([5, 17, 27, 27], fill=m)
    f = ic.flat()
    if "horned" in i or "berserker" in i:
        for s in (-1, 1):
            x0 = 16 + s * 10
            poly(ic.part(), [(x0, 14), (x0 + s * 2, 17), (x0 + s * 7, 8), (x0 + s * 6, 1)], BONE)
    if "dwarf" in i or "king" in i:
        ic.part().rectangle([5, 14, 27, 17], fill=GOLD)
        ic.part().rectangle([14, 14, 18, 26], fill=dark(m, 0.85))
    elif "paladin" in i:
        for s in (-1, 1):
            poly(ic.part(), [(16 + s * 10, 18), (16 + s * 15, 6), (16 + s * 12, 16)], C("f0f0f8"))
        f.rectangle([9, 19, 23, 20], fill=C("140c10"))
    elif "berserker" in i:
        f.rectangle([9, 18, 23, 20], fill=C("140c10"))
        for x in (11, 15, 19):
            f.point((x, 21), fill=BONE)
    else:
        f.rectangle([9, 18, 23, 20], fill=C("140c10"))
    if "king" in i:
        for x in (9, 16, 23):
            poly(ic.part(), [(x - 2, 8), (x + 2, 8), (x, 1)], GOLD)


def draw_body(ic, it):
    i = it["id"]
    fam = it["family"]
    if fam == "robe":
        c = cloth(it)
        poly(ic.part(), [(10, 3), (22, 3), (26, 12), (25, 30), (7, 30), (6, 12)], c)
        for s in (-1, 1):
            poly(ic.part(), [(16 + s * 7, 4), (16 + s * 14, 14), (16 + s * 12, 18), (16 + s * 7, 11)], dark(c, 0.85))
        f = ic.flat()
        trim = C("e0c060") if "starry" not in i else C("e8f0ff")
        f.line([(16, 6), (16, 29)], fill=trim)
        f.line([(9, 25), (23, 25)], fill=trim)
        if "starry" in i:
            for x, y in ((10, 10), (20, 15), (12, 20), (22, 24), (18, 8)):
                f.point((x, y), fill=C("fff0a0"))
        if "elemental" in i:
            for k, e in enumerate(("fire", "frost", "shock", "poison")):
                f.point((10 + k * 4, 28), fill=ELEMENT[e])
        return
    m = metal(it)
    heavy = it.get("weight") == "heavy" or fam == "plate"
    c = m if heavy and "brigandine" not in i else (C("6a4a3a") if "brigandine" in i else cloth(it) if "gambeson" in i else LEATHER if "shadow" not in i else C("2e2838"))
    if "elven_mail" in i:
        c = SILVER
    torso = [(9, 4), (23, 4), (25, 10), (24, 28), (8, 28), (7, 10)]
    poly(ic.part(), torso, c)
    pad = dark(c, 0.9) if heavy else C("5a3a24")
    for s in (-1, 1):
        ic.part().ellipse([16 + s * 9 - 5, 3, 16 + s * 9 + 5, 12], fill=pad)
    f = ic.flat()
    if "scale" in i:
        for y in range(8, 27, 3):
            for x in range(9 + (y // 3) % 2 * 2, 24, 4):
                f.arc([x - 2, y - 2, x + 2, y + 2], 0, 180, fill=dark(c, 0.65))
    elif "elven_mail" in i or "chain" in i:
        for y in range(6, 27, 2):
            for x in range(9 + y % 4 // 2, 24, 2):
                f.point((x, y), fill=dark(c, 0.7))
    elif "gambeson" in i:
        for y in range(8, 27, 4):
            f.line([(9, y), (23, y)], fill=dark(c, 0.7))
    elif "studded" in i or "brigandine" in i:
        for y in range(8, 27, 4):
            for x in range(10, 23, 4):
                f.point((x, y), fill=C("c8c8d0"))
    elif heavy:
        f.line([(16, 6), (16, 27)], fill=light(c, 0.35))
        f.line([(9, 16), (23, 16)], fill=dark(c, 0.7))
    else:
        for y in range(9, 22, 3):
            f.line([(15, y), (17, y + 1)], fill=C("2a1a10"))
    if "hide" in i:
        ic.part().rectangle([8, 3, 24, 6], fill=C("b09070"))
    if "rune" in i:
        runes(ic, {**it, "element": "shock"}, 0.2, 0.9, 0, p0=(16, 26), p1=(16, 6))
    if "dwarf" in i or "paladin" in i or "royal" in i:
        ic.flat().rectangle([8, 26, 24, 27], fill=GOLD)
    if "shadow" in i:
        sparkle(ic, C("8a5aff"), 4, 13)


def draw_hands(ic, it):
    i = it["id"]
    heavy = it["family"] == "gauntlets"
    c = metal(it) if heavy else (C("e8e0f0") if "silk" in i else cloth(it) if "sorcerer" in i else LEATHER if "berserker" not in i else C("6a3a2a"))
    if "bracers" in i:
        for x0 in (4, 17):
            ic.part().rounded_rectangle([x0, 6, x0 + 10, 26], radius=2, fill=LEATHER)
            f = ic.flat()
            for y in (10, 15, 20):
                f.line([(x0 + 2, y), (x0 + 8, y + 2)], fill=C("2a1a10"))
        return
    for x0, flip in ((3, False), (17, True)):
        d = ic.part()
        d.rounded_rectangle([x0, 10, x0 + 11, 28], radius=2, fill=c)
        fingers = ic.part()
        for k in range(4):
            fx = x0 + k * 3
            fingers.rounded_rectangle([round(fx), 5 + round(abs(k - 1.5)), round(fx) + 2, 12], radius=1, fill=c)
        tx = x0 - 2 if not flip else x0 + 11
        ic.part().rectangle([tx, 13, tx + 2, 20], fill=c)
        ic.part().rectangle([x0, 24, x0 + 11, 28], fill=dark(c, 0.8) if heavy else LEATHER_D)
    if "sorcerer" in i:
        sparkle(ic, ELEMENT["arcane"], 3, 4)


def draw_boots(ic, it):
    i = it["id"]
    heavy = it.get("weight") == "heavy"
    c = metal(it) if heavy else (C("3f6e34") if "elven" in i else C("8a6a4a") if "sandal" in i else C("6a4a7a") if "wanderer" in i else LEATHER)
    for x0 in (3, 16):
        if "sandal" in i:
            # Soles seen from above, with straps across.
            ic.part().rounded_rectangle([x0 + 1, 3, x0 + 11, 29], radius=4, fill=C("8a6a4a"))
            f = ic.part()
            for y in (8, 15, 22):
                f.rectangle([x0, y, x0 + 12, y + 2], fill=LEATHER_D)
            continue
        ic.part().rectangle([x0 + 1, 6, x0 + 8, 24], fill=c)
        ic.part().rounded_rectangle([x0 + 1, 19, x0 + 13, 28], radius=2, fill=c)
        ic.part().rectangle([x0 + 1, 26, x0 + 13, 28], fill=dark(c, 0.6))
        ic.part().rectangle([x0, 5, x0 + 9, 8], fill=dark(c, 0.85) if heavy else C("5a3a24"))
    if "king" in i or "paladin" in i:
        f = ic.flat()
        f.line([(4, 8), (11, 8)], fill=GOLD)
        f.line([(17, 8), (24, 8)], fill=GOLD)


def draw_back(ic, it):
    i = it["id"]
    if it["family"] == "quiver":
        fr = {"p0": (9.5, 27.5), "p1": (24.5, 8.5)}
        bar(ic.part(), 0.0, 0.8, 7, LEATHER, **fr)
        f = ic.flat()
        for off in (-2, 0, 2):
            x0, y0 = at(0.8, off, **fr)
            x1, y1 = at(1.08, off, **fr)
            f.line([(round(x0), round(y0)), (round(x1), round(y1))], fill=WOOD_L)
            ic.part().rectangle([round(x1) - 1, round(y1) - 1, round(x1) + 1, round(y1) + 1], fill=C("e8e0d0") if "enchanted" not in i else ELEMENT["frost"])
        bar(ic.part(), 0.2, 0.26, 7.6, LEATHER_D, **fr)
        if "enchanted" in i:
            sparkle(ic, ELEMENT["frost"], 4, 14)
        return
    c = cloth(it)
    poly(ic.part(), [(10, 3), (22, 3), (27, 28), (16, 30), (5, 28)], c)
    poly(ic.flat(), [(12, 6), (14, 6), (11, 28), (8, 27)], dark(c, 0.8))
    poly(ic.flat(), [(19, 6), (21, 6), (24, 27), (21, 28)], dark(c, 0.8))
    collar = C("e8e0d0") if "royal" in i else C("a08060") if "fur" in i or "troll" in i else dark(c, 0.8)
    ic.part().rounded_rectangle([8, 2, 24, 7], radius=2, fill=collar)
    disc(ic.part(), 16, 7, 2, GOLD)
    if "heraldic" in i:
        f = ic.flat()
        poly(f, [(13, 13), (19, 13), (19, 18), (16, 21), (13, 18)], C("e8e0d0"))
    if "star" in i:
        f = ic.flat()
        for x, y in ((11, 12), (20, 16), (14, 21), (22, 24), (10, 25)):
            f.point((x, y), fill=C("fff0a0"))
        sparkle(ic, C("fff0a0"), 3, 15)


def draw_ring(ic, it):
    i = it["id"]
    band = GOLD
    if any(k in i for k in ("rage", "blood", "hunger")):
        band = C("3a3038") if "blood" in i or "hunger" in i else IRON
    elif any(k in i for k in ("warden", "wind", "spell", "silver")):
        band = SILVER
    gem = {"rage_ring": "ruby", "blood_ring": "ruby", "oath_ring": "sapphire", "warden_ring": "white", "wind_ring": "cyan", "eagle_ring": "amber",
           "spell_ring": "amethyst", "archmage_ring": "amethyst", "sapphire_ring": "sapphire", "emerald_ring": "emerald",
           "amethyst_ring": "amethyst", "hunger_ring": "black"}.get(i, "ruby")
    d = ic.part()
    d.ellipse([5, 11, 27, 29], outline=band, width=4)
    big = "archmage" in i or "eagle" in i
    r = 5 if big else 4
    poly(ic.part(), [(16, 13 - r - 2), (16 + r + 1, 13 - 2), (16, 13 + r - 2), (16 - r - 1, 13 - 2)], GEM[gem])
    ic.flat().point((15, 8), fill=(255, 255, 255, 255))
    if "hunger" in i:
        sparkle(ic, C("a040ff"), 5, 16)
    if "blood" in i:
        sparkle(ic, C("e02020"), 3, 17)


def draw_amulet(ic, it):
    i = it["id"]
    f = ic.flat()
    string = C("b89a5a") if i in ("fang_necklace", "feather_pendant", "chieftain_amulet") else C("8a8a94")
    f.arc([5, -6, 27, 18], 20, 160, fill=string, width=1)
    if "fang" in i:
        poly(ic.part(), [(13, 14), (19, 14), (17, 28), (16, 30)], BONE)
    elif "feather" in i:
        poly(ic.part(), [(16, 12), (21, 18), (17, 30), (12, 20)], C("e0e8f0"))
        ic.flat().line([(16, 13), (16, 29)], fill=C("8a8a94"))
    elif "chieftain" in i:
        disc(ic.part(), 16, 20, 7, BONE)
        poly(ic.part(), [(16, 15), (20, 20), (16, 25), (12, 20)], GEM["ruby"])
    elif "holy" in i:
        disc(ic.part(), 16, 20, 7.5, GOLD)
        g = ic.flat()
        g.line([(16, 15), (16, 25)], fill=C("fff8e0"))
        g.line([(12, 19), (20, 19)], fill=C("fff8e0"))
        sparkle(ic, ELEMENT["holy"], 3, 18)
    elif "reliquary" in i:
        ic.part().rectangle([11, 14, 21, 27], fill=GOLD)
        disc(ic.part(), 16, 20, 2.5, GEM["white"])
    elif "forest" in i:
        poly(ic.part(), [(16, 12), (23, 19), (16, 30), (9, 19)], C("3f8a3a"))
        ic.flat().line([(16, 14), (16, 28)], fill=C("2a5a20"))
    elif "talisman" in i:
        ic.part().rounded_rectangle([10, 13, 22, 28], radius=3, fill=C("6a665e"))
        g = ic.flat()
        g.line([(14, 16), (18, 20), (14, 24)], fill=ELEMENT["arcane"])
    elif "storm" in i:
        disc(ic.part(), 16, 21, 7.5, DSTEEL)
        disc(ic.part(), 16, 21, 4.5, C("3a6cf0"))
        disc(ic.flat(), 16, 21, 1.5, ELEMENT["shock"])
        sparkle(ic, ELEMENT["shock"], 4, 19)
    else:
        disc(ic.part(), 16, 20, 7, metal(it))
        disc(ic.part(), 16, 20, 3.5, GEM["sapphire"])


# ------------------------------------------------------------------ consumables

def flask_shape(ic, liquid, big=False, tall=False):
    glass = C("9fb0b8")
    if tall:
        ic.part().rounded_rectangle([11, 7, 21, 29], radius=4, fill=glass)
        ic.part().rounded_rectangle([12, 13, 20, 28], radius=3, fill=liquid)
        ic.part().rectangle([13, 2, 19, 7], fill=glass)
        ic.part().rectangle([12, 1, 20, 3], fill=C("8a6a4a"))
    else:
        r = 10 if big else 8.5
        disc(ic.part(), 16, 31 - r - 1, r, glass)
        disc(ic.part(), 16, 31 - r, r - 2, liquid)
        ic.part().rectangle([13, 31 - 2 * r - 6, 19, 31 - 2 * r + 1], fill=glass)
        ic.part().rectangle([12, 31 - 2 * r - 8, 20, 31 - 2 * r - 5], fill=C("8a6a4a"))
    g = ic.flat()
    g.point((12, 18), fill=(255, 255, 255, 255))
    g.point((12, 19), fill=(255, 255, 255, 200))


def draw_potion(ic, it):
    i = it["id"]
    liquid = C("e0283c") if "health" in i else C("3a7af0") if "mana" in i else C("b050e0")
    flask_shape(ic, liquid, big="big" in i)
    if "rejuv" in i:
        sparkle(ic, C("e0a0ff"), 3, 20)


def draw_elixir(ic, it):
    liquid = {"elixir_str": C("ff6a30"), "elixir_dex": C("50e070"), "elixir_vit": C("f0b030"), "elixir_wil": C("a060ff")}[it["id"]]
    flask_shape(ic, liquid, tall=True)
    sparkle(ic, light(liquid, 0.3), 5, 21)


def draw_food(ic, it):
    i = it["id"]
    if i == "bread":
        ic.part().ellipse([3, 10, 29, 26], fill=C("c08a4a"))
        f = ic.flat()
        for x in (10, 16, 22):
            f.line([(x - 2, 14), (x + 2, 20)], fill=C("8a5a2a"))
    elif i == "cheese":
        poly(ic.part(), [(4, 24), (28, 24), (28, 12), (6, 18)], C("f0c840"))
        f = ic.flat()
        for x, y in ((12, 20), (20, 18), (24, 21), (16, 22)):
            f.point((x, y), fill=C("b08a20"))
    elif i == "dried_meat":
        for k, y in enumerate((8, 15, 22)):
            ic.part().rounded_rectangle([4 + k * 2, y, 26 + k * 2, y + 5], radius=2, fill=C("8a3a2a"))
            ic.flat().line([(7 + k * 2, y + 2), (23 + k * 2, y + 2)], fill=C("c87a5a"))
    else:
        ic.part().chord([3, 8, 29, 30], 0, 180, fill=C("8a6a4a"))
        ic.part().ellipse([4, 12, 28, 20], fill=C("7a4a2a"))
        f = ic.flat()
        for x, y in ((10, 15), (17, 14), (22, 16)):
            disc(f, x, y, 1.5, C("c8a080"))


# ------------------------------------------------------------------ materials

def rock(ic, base, specks, glow=None, seed=0):
    rng = np.random.default_rng(seed)
    poly(ic.part(), [(6, 24), (4, 16), (9, 8), (18, 5), (26, 10), (28, 20), (22, 27), (12, 28)], base)
    f = ic.flat()
    for _ in range(9):
        x, y = int(rng.integers(8, 25)), int(rng.integers(9, 25))
        f.point((x, y), fill=specks)
        f.point((x + 1, y), fill=specks)
    if glow:
        sparkle(ic, glow, 3, seed)


def draw_material(ic, it):
    i = it["id"]
    fam = it["family"]
    if fam == "ore":
        if i == "coal":
            for cx, cy, r in ((11, 18, 7), (20, 14, 6), (19, 24, 5)):
                disc(ic.part(), cx, cy, r, C("26262a"))
            return
        if i == "sulfur":
            for x, h in ((9, 14), (15, 20), (21, 12)):
                poly(ic.part(), [(x - 3, 28), (x + 3, 28), (x + 2, 28 - h), (x, 26 - h - 2), (x - 2, 28 - h)], C("e0c840"))
            return
        spec = {"iron_ore": (C("6a6058"), C("b06a3a"), None), "silver_ore": (C("5d5850"), C("eef2f8"), None), "deep_ore": (C("2e3040"), C("5a8aff"), C("6aa0ff"))}[i]
        rock(ic, *spec, seed=len(i))
        return
    if fam == "ingot":
        c = {"iron_ingot": IRON, "steel_ingot": BRIGHT, "silver_ingot": SILVER, "deep_ingot": C("5a7ae0")}[i]
        poly(ic.part(), [(3, 24), (8, 14), (28, 14), (24, 24)], dark(c, 0.85))
        poly(ic.part(), [(8, 14), (11, 9), (30, 9), (28, 14)], light(c, 0.2))
        poly(ic.part(), [(3, 24), (24, 24), (24, 27), (3, 27)], dark(c, 0.6))
        if i == "deep_ingot":
            sparkle(ic, C("6aa0ff"), 3, 22)
        return
    if fam == "hide":
        c = {"hide": C("8a6040"), "leather": C("a07040"), "troll_hide": C("5a6a48")}[i]
        if i == "leather":
            ic.part().rounded_rectangle([4, 10, 28, 24], radius=6, fill=c)
            ic.part().ellipse([20, 10, 30, 24], fill=dark(c, 0.85))
            ic.flat().line([(8, 14), (20, 14)], fill=light(c, 0.3))
            return
        poly(ic.part(), [(8, 4), (14, 8), (18, 8), (24, 4), (27, 12), (24, 20), (28, 28), (16, 26), (4, 28), (8, 20), (5, 12)], c)
        f = ic.flat()
        for x, y in ((12, 14), (18, 18), (14, 22), (20, 12)):
            f.point((x, y), fill=dark(c, 0.7))
        return
    if fam == "fiber":
        if i == "web":
            f = ic.part()
            for a in range(0, 360, 45):
                x, y = 16 + 13 * math.cos(math.radians(a)), 16 + 13 * math.sin(math.radians(a))
                f.line([(16, 16), (round(x), round(y))], fill=C("e8e8e0"))
            g = ic.flat()
            for r in (4, 8, 12):
                g.ellipse([16 - r, 16 - r, 16 + r, 16 + r], outline=C("c9c7bd"))
            return
        if i == "silk":
            ic.part().rectangle([8, 6, 24, 26], fill=C("f0ecf4"))
            ic.part().rectangle([6, 4, 26, 7], fill=WOOD)
            ic.part().rectangle([6, 25, 26, 28], fill=WOOD)
            g = ic.flat()
            for y in range(9, 24, 3):
                g.line([(9, y), (23, y)], fill=C("c8c0d8"))
            return
        poly(ic.part(), [(4, 22), (8, 10), (26, 8), (28, 20), (24, 26), (6, 27)], C("c8b48a"))
        ic.flat().line([(8, 14), (26, 12)], fill=C("8a7a5a"))
        ic.flat().line([(6, 20), (27, 18)], fill=C("8a7a5a"))
        return
    if fam == "bone":
        if i == "fang":
            poly(ic.part(), [(10, 4), (22, 6), (20, 14), (14, 28), (12, 16)], BONE)
            return
        fr = {"p0": (6.5, 25.5), "p1": (25.5, 6.5)}
        bar(ic.part(), 0.1, 0.9, 3, BONE, **fr)
        for t in (0.06, 0.94):
            for off in (-2.2, 2.2):
                disc(ic.part(), *at(t, off, **fr), 2.6, BONE)
        return
    if fam == "wood":
        for y in (9, 19):
            ic.part().rectangle([4, y, 26, y + 8], fill=WOOD)
            ic.part().ellipse([22, y, 30, y + 8], fill=WOOD_L)
            ic.flat().ellipse([24, y + 2, 28, y + 6], outline=WOOD_D)
        return
    if fam == "herb":
        if i == "herb":
            f = ic.part()
            f.line([(16, 30), (16, 8)], fill=C("2e5a1a"), width=2)
            for y, s in ((10, -1), (15, 1), (20, -1), (24, 1)):
                f.ellipse([16 + s * 2 - 5 + s * 3, y - 3, 16 + s * 2 + 5 + s * 3, y + 3], fill=C("4a9a2a"))
            return
        cap = C("8a6a4a") if i == "mushroom" else C("40e0d0")
        ic.part().rectangle([14, 16, 18, 29], fill=C("d8cfb4"))
        ic.part().chord([4, 4, 28, 26], 180, 360, fill=cap)
        g = ic.flat()
        for x, y in ((10, 10), (18, 8), (22, 12)):
            g.point((x, y), fill=light(cap, 0.5))
        if i == "glowcap":
            sparkle(ic, C("60fff0"), 5, 23)
        return
    if fam == "gel":
        c = C("6ab03a") if i == "slime_gel" else C("8a3ab0")
        if i == "venom":
            poly(ic.part(), [(16, 3), (24, 18), (22, 25), (16, 28), (10, 25), (8, 18)], c)
        else:
            poly(ic.part(), [(4, 26), (6, 16), (12, 10), (20, 9), (26, 14), (28, 26)], c)
        ic.flat().point((12, 15), fill=(255, 255, 255, 220))
        ic.flat().point((13, 15), fill=(255, 255, 255, 160))
        return
    if fam == "flask":
        flask_shape(ic, C("c8d8e0", 255))
        return
    if fam == "crystal":
        for x, h, c in ((10, 14, C("7a60f0")), (17, 22, C("9a80ff")), (23, 12, C("6a50e0"))):
            poly(ic.part(), [(x - 3, 29), (x + 3, 29), (x + 3, 29 - h + 3), (x, 29 - h), (x - 3, 29 - h + 3)], c)
        sparkle(ic, C("c0a8ff"), 4, 24)
        return
    if fam == "gem":
        c = GEM[i]
        poly(ic.part(), [(8, 12), (12, 6), (20, 6), (24, 12), (16, 27)], c)
        f = ic.flat()
        f.line([(8, 12), (24, 12)], fill=light(c, 0.4))
        f.line([(12, 6), (14, 12), (16, 27)], fill=light(c, 0.25))
        f.point((13, 8), fill=(255, 255, 255, 255))
        sparkle(ic, light(c, 0.4), 2, len(i))
        return
    if fam == "dust":
        if i == "arcane_dust":
            ic.part().chord([4, 14, 28, 34], 180, 360, fill=C("7a8af0"))
            sparkle(ic, C("d0c0ff"), 7, 25)
        else:
            disc(ic.part(), 16, 17, 10, C("2a1a3a"))
            disc(ic.flat(), 14, 15, 4, C("7a2ab0"))
            sparkle(ic, C("a040ff"), 6, 26)
        return
    rock(ic, C("6a665e"), C("8a857a"), seed=3)


DRAW = {
    "sword": draw_sword, "greatsword": draw_sword, "axe": draw_axe, "greataxe": draw_axe,
    "hammer": draw_hammer, "maul": draw_hammer, "mace": draw_mace, "spear": draw_spear,
    "dagger": draw_dagger, "parry": draw_dagger, "knives": draw_knives, "throwing_axe": draw_throwing_axe,
    "pickaxe": draw_pickaxe, "wand": draw_wand, "staff": draw_staff, "scroll": draw_scroll,
    "bow": draw_bow, "longbow": draw_bow, "crossbow": draw_crossbow,
    "shield": draw_shield, "buckler": draw_shield, "orb": draw_orb, "tome": draw_tome, "bomb": draw_bomb,
    "helm": draw_helm, "hood": draw_helm, "hat": draw_helm, "mask": draw_helm, "circlet": draw_helm,
    "plate": draw_body, "jerkin": draw_body, "robe": draw_body,
    "gauntlets": draw_hands, "gloves": draw_hands, "boots": draw_boots, "cloak": draw_back, "quiver": draw_back,
    "ring": draw_ring, "amulet": draw_amulet, "potion": draw_potion, "elixir": draw_elixir, "food": draw_food,
}


def draw(it: dict) -> Image.Image:
    ic = Icon()
    fn = DRAW.get(it.get("family", ""), draw_material)
    fn(ic, it)
    return ic.render()


def main() -> int:
    force = "--force" in sys.argv
    items = json.loads(MANIFEST.read_text())
    OUT.mkdir(parents=True, exist_ok=True)
    made = json.loads(MARK.read_text()) if MARK.exists() else []
    made_set = set(made)
    count = 0
    for it in items:
        name = it["icon"]
        if name in REAL:
            continue
        path = OUT / f"{name}.png"
        if path.exists() and not (force and name in made_set):
            continue
        draw(it).save(path, optimize=True)
        made_set.add(name)
        count += 1
    MARK.write_text(json.dumps(sorted(made_set), indent=1) + "\n")
    print(f"placeholders: {count} drawn, {len(made_set)} in total")
    return 0


if __name__ == "__main__":
    sys.exit(main())
