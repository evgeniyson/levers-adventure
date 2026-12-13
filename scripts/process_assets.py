#!/usr/bin/env python3
"""Asset pipeline: art/source (raw AI images) -> public/assets (game-ready).

Run:  python3 -I scripts/process_assets.py
Needs: Pillow, numpy.

- Portraits: crop baked-in frames, square, downscale to PORTRAIT_SIZE.
- Items: key out the magenta background, despill, crop to content, ICON_SIZE.
- Textures: find the most seamless crop, downscale to TEX_SIZE, build a normal map.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "art" / "source"
OUT = ROOT / "public" / "assets"

PORTRAIT_SIZE = 128
ICON_SIZE = 64
TEX_SIZE = 128

# Crop boxes as fractions (left, top, right, bottom) to drop baked frames.
PORTRAITS: dict[str, tuple[float, float, float, float]] = {
    "dwarf": (0.0, 0.04, 1.0, 0.04 + 1792 / 2400),
    "elf": (0.0, 0.0, 1.0, 1.0),
    "necromancer": (0.10, 0.10, 0.90, 0.90),
    "knight": (0.0, 0.0, 1.0, 1.0),
    "rogue": (0.0, 0.0, 1.0, 1.0),
    "veteran": (0.0, 0.0, 1.0, 1.0),
    "wizard": (0.04, 0.04, 0.96, 0.96),
    "priestess": (0.08, 0.08, 0.92, 0.92),
}

ITEMS = [
    "sword", "axe", "dagger", "bow", "shield", "helmet", "chainmail", "boots",
    "ring", "amulet", "potion_health", "potion_mana", "key", "scroll", "cursed_sword",
]

TEXTURES = [
    "brick", "cobble", "darkstone", "mossbrick", "earth", "dirt", "beams",
    "cave", "skullwall", "bones", "cursed",
]

# Per-texture normal-map strength (height from luminance).
NORMAL_STRENGTH = {"default": 3.0, "dirt": 2.0, "bones": 2.5, "cursed": 2.0}


def find_source(stem: str) -> Path:
    for ext in (".png", ".jpg", ".jpeg", ".PNG", ".JPG"):
        p = SRC / f"{stem}{ext}"
        if p.exists():
            return p
    raise FileNotFoundError(stem)


def crop_frac(im: Image.Image, box: tuple[float, float, float, float]) -> Image.Image:
    w, h = im.size
    l, t, r, b = box
    return im.crop((round(l * w), round(t * h), round(r * w), round(b * h)))


def center_square(im: Image.Image) -> Image.Image:
    w, h = im.size
    s = min(w, h)
    return im.crop(((w - s) // 2, (h - s) // 2, (w - s) // 2 + s, (h - s) // 2 + s))


# ---------------------------------------------------------------- portraits

def process_portraits() -> None:
    d = OUT / "portraits"
    d.mkdir(parents=True, exist_ok=True)
    for name, box in PORTRAITS.items():
        im = Image.open(find_source(f"portrait_{name}")).convert("RGB")
        im = center_square(crop_frac(im, box))
        im = im.resize((PORTRAIT_SIZE, PORTRAIT_SIZE), Image.Resampling.BOX)
        im.save(d / f"{name}.png", optimize=True)
        print("portrait", name)


# -------------------------------------------------------------------- items

def key_magenta(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Return (rgb, alpha) with the magenta backdrop removed and despilled.

    A lossless picture with a solid #FF00FF backdrop (the sheets) is keyed by where the backdrop
    is: only pixels next to it can be blends with it, and anything deeper inside is the item's own
    colour, however purple (magic dust, amethysts, arcane glows), so it stays opaque. A JPEG's
    backdrop is noisy, so there every pixel is judged by its distance from magenta alone."""
    key = np.array([255.0, 0.0, 255.0])
    dist = np.sqrt(((rgb - key) ** 2).sum(-1))
    lo, hi = 70.0, 170.0
    alpha = np.clip((dist - lo) / (hi - lo), 0.0, 1.0)
    backdrop = dist < 1.0
    if backdrop.mean() > 0.2 and not ((dist >= 1.0) & (dist < 24.0)).any():
        alpha = np.where(grow(backdrop, BLEND_PX), alpha, 1.0)
    # Despill: remove the backdrop's contribution from partially covered pixels.
    a = np.maximum(alpha, 1e-3)[..., None]
    fg = (rgb - (1.0 - a) * key) / a
    fg = np.clip(fg, 0, 255)
    # Kill remaining magenta tint: pull R and B toward G-based limit where it dominates.
    spill = np.minimum(fg[..., 0], fg[..., 2]) - fg[..., 1]
    tinted = (spill > 60) & (alpha < 0.98)
    fg[tinted, 0] -= spill[tinted] * 0.5
    fg[tinted, 2] -= spill[tinted] * 0.5
    return np.clip(fg, 0, 255), alpha


# How far from a solid backdrop a pixel can still be a blend with it (source pixels).
BLEND_PX = 3


def grow(mask: np.ndarray, r: int) -> np.ndarray:
    """The mask widened by r pixels (a square brush)."""
    h, w = mask.shape
    pad = np.pad(mask, r)
    out = np.zeros_like(mask)
    for dy in range(2 * r + 1):
        for dx in range(2 * r + 1):
            out |= pad[dy:dy + h, dx:dx + w]
    return out


# Share of the icon a family's picture spans. The game holds short blades and wands by the middle
# of the icon's diagonal (see FAMILY_GRIPS in PartyView), so they stay small; the rest fill it.
FILL = {"dagger": 0.56, "parry": 0.56, "knives": 0.56, "wand": 0.56, "throwing_axe": 0.62}
FULL = 1 / 1.08


def make_icon(fg: np.ndarray, alpha: np.ndarray, fill: float = FULL, outline: bool = False) -> Image.Image | None:
    """A keyed picture -> a game icon: cropped to its content, squared, ICON_SIZE, crisp edges.
    `outline` rims the silhouette with a dark pixel line, as the drawn icons have."""
    solid = alpha > 0.5
    # Ignore stray specks: a row or column needs a couple of solid pixels to count.
    rows = np.where(solid.sum(1) >= 2)[0]
    cols = np.where(solid.sum(0) >= 2)[0]
    if not len(rows) or not len(cols):
        return None
    y0, y1, x0, x1 = rows.min(), rows.max() + 1, cols.min(), cols.max() + 1
    h, w = y1 - y0, x1 - x0
    side = int(max(h, w) / fill)
    cy, cx = (y0 + y1) // 2, (x0 + x1) // 2
    # Premultiplied downscale keeps edges from going dark/pink.
    rgba = np.zeros((side, side, 4))
    sy0, sx0 = cy - side // 2, cx - side // 2
    ys0, xs0 = max(sy0, 0), max(sx0, 0)
    ys1, xs1 = min(sy0 + side, fg.shape[0]), min(sx0 + side, fg.shape[1])
    rgba[ys0 - sy0:ys1 - sy0, xs0 - sx0:xs1 - sx0, :3] = fg[ys0:ys1, xs0:xs1] * alpha[ys0:ys1, xs0:xs1, None]
    rgba[ys0 - sy0:ys1 - sy0, xs0 - sx0:xs1 - sx0, 3] = alpha[ys0:ys1, xs0:xs1] * 255
    big = Image.fromarray(rgba.astype(np.uint8), "RGBA")
    small = np.asarray(big.resize((ICON_SIZE, ICON_SIZE), Image.Resampling.BOX)).astype(np.float64)
    a = small[..., 3:4] / 255.0
    col = np.where(a > 0, small[..., :3] / np.maximum(a, 1e-3), 0)
    # Crisp pixel-art edge: binary alpha, except soft glow kept semi-transparent.
    a2 = np.where(a > 0.55, 1.0, np.where(a > 0.2, a * 0.8, 0.0))
    col = np.clip(col, 0, 255)
    a2 = drop_specks(a2)
    if outline:
        col, a2 = add_outline(col, a2)
    out = np.concatenate([col, a2 * 255], -1).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def components(mask: np.ndarray) -> list[np.ndarray]:
    """8-connected groups of set pixels, as arrays of (y, x)."""
    seen = np.zeros_like(mask, dtype=bool)
    groups = []
    h, w = mask.shape
    for y0, x0 in zip(*np.nonzero(mask)):
        if seen[y0, x0]:
            continue
        seen[y0, x0] = True
        stack, pixels = [(y0, x0)], []
        while stack:
            y, x = stack.pop()
            pixels.append((y, x))
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        stack.append((ny, nx))
        groups.append(np.array(pixels))
    return groups


def drop_specks(a: np.ndarray) -> np.ndarray:
    """Remove the stray bits a generated sheet leaves in a cell: a faint smudge, or a dash drawn
    under the picture like a ground mark. Only tiny islands well away from the picture go; sparkles,
    flames and motes around it (solid and beside or above it) stay."""
    groups = components(a[..., 0] > 0)
    if len(groups) < 2:
        return a
    main = max(groups, key=len)
    (y0, x0), (y1, x1) = main.min(0), main.max(0)
    a = a.copy()
    for g in groups:
        if g is main or len(g) * 20 > len(main):
            continue
        gy = max(0, y0 - g[:, 0].max(), g[:, 0].min() - y1)
        gx = max(0, x0 - g[:, 1].max(), g[:, 1].min() - x1)
        below = g[:, 0].min() > y1
        faint = a[g[:, 0], g[:, 1], 0].max() < 0.5
        if max(gy, gx) > 6 and (below or faint):
            a[g[:, 0], g[:, 1]] = 0
    return a


OUTLINE_INK = np.array([20.0, 14.0, 24.0])


def add_outline(col: np.ndarray, a: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """A one-pixel dark rim around the solid pixels (4-neighbours), tinted by what it borders."""
    solid = a[..., 0] >= 0.5
    pad = np.pad(solid, 1)
    near = pad[:-2, 1:-1] | pad[2:, 1:-1] | pad[1:-1, :-2] | pad[1:-1, 2:]
    rim = near & ~solid
    # The rim takes a dark shade of the neighbouring colours.
    cpad = np.pad(col * solid[..., None], ((1, 1), (1, 1), (0, 0)))
    npad = np.pad(solid.astype(np.float64), 1)
    total = cpad[:-2, 1:-1] + cpad[2:, 1:-1] + cpad[1:-1, :-2] + cpad[1:-1, 2:]
    count = npad[:-2, 1:-1] + npad[2:, 1:-1] + npad[1:-1, :-2] + npad[1:-1, 2:]
    shade = total / np.maximum(count, 1)[..., None] * 0.22 + OUTLINE_INK * 0.6
    col = np.where(rim[..., None], shade, col)
    a = np.where(rim[..., None], 1.0, a)
    return col, a


def grid_cuts(solid: np.ndarray, axis: int, n: int) -> list[int]:
    """Where to cut a sheet into n bands along an axis: the emptiest line near each 1/n mark,
    so icons that stray a little from an even grid are still cut between, not through."""
    profile = solid.sum(axis=axis).astype(np.float64)
    length = len(profile)
    edges = [0]
    for k in range(1, n):
        target = length * k / n
        a, b = int(target - length / (2.6 * n)), int(target + length / (2.6 * n))
        window = profile[a:b]
        best = window.min() + max(1.0, profile.max() * 0.004)
        # The middle of the empty run closest to the mark.
        quiet = np.where(window <= best)[0]
        runs = np.split(quiet, np.where(np.diff(quiet) > 1)[0] + 1)
        centres = [a + (r[0] + r[-1]) / 2 for r in runs if len(r)]
        edges.append(int(round(min(centres, key=lambda c: abs(c - target)))))
    edges.append(length)
    return edges


def placeholders() -> tuple[Path, list[str]]:
    p = ROOT / "art" / "placeholders.json"
    return p, (json.loads(p.read_text()) if p.exists() else [])


def process_items() -> None:
    """Icons: the original single pictures (item_<name>), any other item_<icon> picture, the
    3x3 sheets listed in art/icon_sheets.json (sheet_NN), and last the pictures rendered from the
    3D models (art/renders/<id>.png, scripts/render_item_icons.mjs) for items with no drawing.
    A real picture replaces the drawn placeholder for good (it leaves art/placeholders.json)."""
    d = OUT / "items"
    d.mkdir(parents=True, exist_ok=True)
    reg_path, generated = placeholders()
    manifest = json.loads((ROOT / "art" / "item_manifest.json").read_text())
    icons = sorted({i["icon"] for i in manifest} | set(ITEMS))
    family = {i["icon"]: i["family"] for i in manifest}
    # The original pictures have grips of their own and fill their icons.
    fill = lambda name: FULL if name in ITEMS else FILL.get(family.get(name, ""), FULL)
    made: list[str] = []
    for name in icons:
        try:
            src = find_source(f"item_{name}")
        except FileNotFoundError:
            if name in ITEMS:
                raise
            continue
        rgb = np.asarray(Image.open(src).convert("RGB")).astype(np.float64)
        icon = make_icon(*key_magenta(rgb), fill(name))
        if icon is None:
            print("item", name, "— nothing on the picture, skipped")
            continue
        icon.save(d / f"{name}.png", optimize=True)
        made.append(name)
        print("item", name)
    sheets = json.loads((ROOT / "art" / "icon_sheets.json").read_text())["sheets"]
    for sheet in sheets:
        try:
            src = find_source(sheet["sheet"])
        except FileNotFoundError:
            continue
        rgb = np.asarray(Image.open(src).convert("RGB")).astype(np.float64)
        fg, alpha = key_magenta(rgb)
        solid = alpha > 0.5
        ys, xs = grid_cuts(solid, 1, 3), grid_cuts(solid, 0, 3)
        for k, entry in enumerate(sheet["icons"]):
            r, c = divmod(k, 3)
            cell = (slice(ys[r], ys[r + 1]), slice(xs[c], xs[c + 1]))
            icon = make_icon(fg[cell], alpha[cell], fill(entry["id"]))
            if icon is None:
                print(sheet["sheet"], f"cell {k + 1}", entry["id"], "— empty, skipped")
                continue
            # A picture of its own wins over the sheet.
            if entry["id"] in made:
                continue
            icon.save(d / f"{entry['id']}.png", optimize=True)
            made.append(entry["id"])
        print(sheet["sheet"], "->", ", ".join(e["id"] for e in sheet["icons"]))
    renders = ROOT / "art" / "renders"
    rendered = []
    for src in sorted(renders.glob("*.png")) if renders.is_dir() else []:
        name = src.stem
        # A drawing (single picture or sheet) always wins over a render.
        if name in made or name not in family:
            continue
        rgba = np.asarray(Image.open(src).convert("RGBA")).astype(np.float64)
        icon = make_icon(rgba[..., :3], rgba[..., 3] / 255.0, fill(name), outline=True)
        if icon is None:
            print("render", name, "— empty, skipped")
            continue
        icon.save(d / f"{name}.png", optimize=True)
        made.append(name)
        rendered.append(name)
    if rendered:
        print(f"renders -> {len(rendered)} icons: {', '.join(rendered)}")
    left = [n for n in generated if n not in made]
    if len(left) != len(generated):
        reg_path.write_text(json.dumps(left, indent=1) + "\n")
        print(f"placeholders: {len(generated) - len(left)} replaced by real art, {len(left)} left")


# ----------------------------------------------------------------- textures

def best_period(a: np.ndarray, axis: int, min_len: int, max_len: int) -> dict[int, tuple[float, int]]:
    """For each length L in [min_len, max_len], the start offset whose wrap seam is smallest.

    Seam error of a crop [o, o+L) = mean |slice(o) - slice(o+L)| (the slice just past the end
    should equal the first slice for perfect tiling).
    """
    n = a.shape[axis]
    res: dict[int, tuple[float, int]] = {}
    lines = np.moveaxis(a, axis, 0)  # (n, other, 3)
    for L in range(min_len, max_len + 1):
        if L >= n:
            break
        diffs = np.abs(lines[: n - L] - lines[L:n]).mean(axis=(1, 2))
        o = int(np.argmin(diffs))
        res[L] = (float(diffs[o]), o)
    return res


def full_seam(a: np.ndarray, axis: int) -> float:
    lines = np.moveaxis(a, axis, 0)
    adj = np.abs(np.diff(lines, axis=0)).mean()
    return float(np.abs(lines[0] - lines[-1]).mean() / max(adj, 1e-6))


def seamless_crop(im: Image.Image) -> tuple[Image.Image, dict]:
    full = np.asarray(im.convert("RGB")).astype(np.float64)
    H, W = full.shape[:2]
    f = 8
    small = np.asarray(im.convert("RGB").reduce(f)).astype(np.float64)
    h, w = small.shape[:2]
    m = min(h, w)
    # Already tileable and square? keep everything.
    if abs(W - H) < 4 and full_seam(full, 0) < 1.3 and full_seam(full, 1) < 1.3:
        return im, {"mode": "full"}
    ex = best_period(small, 1, int(m * 0.5), min(w - 1, int(m * 1.1)))
    ey = best_period(small, 0, int(m * 0.5), min(h - 1, int(m * 1.1)))
    # Square-ish image tileable along one axis only: keep that axis whole.
    if abs(W - H) < 4 and full_seam(full, 1) < 1.3:
        ex = {w: (0.0, 0)}
    if abs(W - H) < 4 and full_seam(full, 0) < 1.3:
        ey = {h: (0.0, 0)}
    best = None
    for Lx, (errx, ox) in ex.items():
        for Ly, (erry, oy) in ey.items():
            if abs(Lx / Ly - 1.0) > 0.1:
                continue
            size_pen = (1.0 - min(Lx, Ly) / m) * 6.0
            score = errx + erry + size_pen
            if best is None or score < best[0]:
                best = (score, Lx, ox, Ly, oy, errx, erry)
    assert best is not None
    _, Lx, ox, Ly, oy, errx, erry = best
    box = (ox * f, oy * f, (ox + Lx) * f, (oy + Ly) * f)
    return im.crop(box), {"mode": "crop", "box": box, "err": (round(errx, 2), round(erry, 2))}


def heal_seams(a: np.ndarray, width: int = 2) -> np.ndarray:
    """Cross-fade the outermost pixels with their wrap neighbours to hide residual seams."""
    out = a.copy()
    n = a.shape[0]
    for i in range(width):
        t = 0.5 * (1.0 - i / width)
        # columns
        l, r = out[:, i].copy(), out[:, n - 1 - i].copy()
        out[:, i] = l * (1 - t) + r * t
        out[:, n - 1 - i] = r * (1 - t) + l * t
        u, d = out[i].copy(), out[n - 1 - i].copy()
        out[i] = u * (1 - t) + d * t
        out[n - 1 - i] = d * (1 - t) + u * t
    return out


def normal_map(rgb: np.ndarray, strength: float) -> np.ndarray:
    lum = (rgb[..., 0] * 0.299 + rgb[..., 1] * 0.587 + rgb[..., 2] * 0.114) / 255.0
    # Slight blur so single pixels don't become spikes (wrap-around).
    hgt = (lum * 4 + np.roll(lum, 1, 0) + np.roll(lum, -1, 0) + np.roll(lum, 1, 1) + np.roll(lum, -1, 1)) / 8
    dx = (np.roll(hgt, -1, 1) - np.roll(hgt, 1, 1)) * 0.5
    drow = (np.roll(hgt, -1, 0) - np.roll(hgt, 1, 0)) * 0.5
    nx = -dx * strength
    ny = drow * strength  # OpenGL convention: +Y is up in the image
    nz = np.ones_like(nx)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    n = np.stack([nx / ln, ny / ln, nz / ln], -1)
    return ((n * 0.5 + 0.5) * 255).round().astype(np.uint8)


def process_textures() -> dict:
    d = OUT / "textures"
    d.mkdir(parents=True, exist_ok=True)
    report = {}
    for name in TEXTURES:
        im = Image.open(find_source(f"tex_{name}")).convert("RGB")
        crop, info = seamless_crop(im)
        small = np.asarray(crop.resize((TEX_SIZE, TEX_SIZE), Image.Resampling.BOX)).astype(np.float64)
        small = heal_seams(small)
        rgb = np.clip(small, 0, 255).round().astype(np.uint8)
        Image.fromarray(rgb, "RGB").save(d / f"{name}.png", optimize=True)
        strength = NORMAL_STRENGTH.get(name, NORMAL_STRENGTH["default"])
        Image.fromarray(normal_map(rgb.astype(np.float64), strength), "RGB").save(d / f"{name}_n.png", optimize=True)
        report[name] = info
        print("texture", name, info)
    return report


# ---------------------------------------------------------------- app icons

def process_app_icons() -> None:
    d = ROOT / "public" / "icons"
    d.mkdir(parents=True, exist_ok=True)
    bg = Image.open(OUT / "textures" / "darkstone.png").convert("RGB")
    key = Image.open(OUT / "items" / "key.png").convert("RGBA")
    for size in (192, 512):
        canvas = bg.resize((size, size), Image.Resampling.NEAREST).convert("RGBA")
        dark = Image.new("RGBA", (size, size), (0, 0, 0, 110))
        canvas = Image.alpha_composite(canvas, dark)
        k = key.resize((int(size * 0.72), int(size * 0.72)), Image.Resampling.NEAREST)
        off = (size - k.width) // 2
        canvas.alpha_composite(k, (off, off))
        canvas.convert("RGB").save(d / f"icon-{size}.png", optimize=True)
    print("app icons")


def main() -> int:
    # `process_assets.py items`: only the icons (after a new batch of item art).
    if sys.argv[1:] == ["items"]:
        process_items()
        return 0
    process_portraits()
    process_items()
    report = process_textures()
    process_app_icons()
    (ROOT / "art" / "pipeline-report.json").write_text(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
