#!/usr/bin/env python3
"""3D item pipeline: the voxel item archives -> public/assets/items3d/<id>.glb + an index for the game.

Run:  python3 -I scripts/process_items3d.py <dir> [<dir> ...]
      python3 -I scripts/process_items3d.py --index      (only rebuild the index)

Each <dir> is one unpacked archive, named after its icon sheet (01 … 20, art/icon_sheets.json):
manifest.json and models/NN_Name.glb, nine models in the sheet's row-major order.

- Checks every model: one scene, triangle meshes with positions, normals and UVs, one material
  with an embedded base colour texture (and optionally an emission texture), nothing animated.
- Drops what the game's Lambert materials never read (the metallic-roughness texture).
- Crops the textures to the texels the UVs use (the exports leave most of the 512/1024 px atlas
  empty) and remaps the UVs: the same texels, still nearest filtered, a fraction of the memory.
- Stores the vertices quantized (KHR_mesh_quantization): half the bytes, the same voxels.
- Writes src/render/itemModelIndex.ts (bounds, FX meshes, pairs) from every model in the output,
  and art/items3d.json (which archive file each model came from).

Model conventions (from the archives): metres, +Y up, +Z the illustrated front, the origin at the
grip of weapons and scrolls, at the base of upright things, at the head centre of helmets; static
"_FX"/"_Sparks" meshes for magic sparks and flames; gloves and boots are "_A"/"_B" pairs.
"""
from __future__ import annotations

import io
import json
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "assets" / "items3d"
INDEX_TS = ROOT / "src" / "render" / "itemModelIndex.ts"
SOURCES = ROOT / "art" / "items3d.json"
SHEETS = ROOT / "art" / "icon_sheets.json"

FX_SUFFIXES = ("_FX", "_Sparks")
PAIR_SUFFIXES = ("_A", "_B")
COMPONENTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
FLOAT = 5126


class ModelError(Exception):
    pass


# ---------------------------------------------------------------- glb i/o

def read_glb(data: bytes) -> tuple[dict, bytes]:
    magic, version, _length = struct.unpack("<4sII", data[:12])
    if magic != b"glTF" or version != 2:
        raise ModelError("not a glTF 2 binary")
    jlen, jtype = struct.unpack("<II", data[12:20])
    if jtype != 0x4E4F534A:
        raise ModelError("first chunk is not JSON")
    gltf = json.loads(data[20 : 20 + jlen])
    off = 20 + jlen
    bin_chunk = b""
    if off < len(data):
        blen, btype = struct.unpack("<II", data[off : off + 8])
        if btype != 0x004E4942:
            raise ModelError("second chunk is not BIN")
        bin_chunk = data[off + 8 : off + 8 + blen]
    return gltf, bin_chunk


def write_glb(gltf: dict, bin_chunk: bytes) -> bytes:
    j = json.dumps(gltf, separators=(",", ":"), ensure_ascii=False).encode()
    j += b" " * ((4 - len(j) % 4) % 4)
    b = bin_chunk + b"\0" * ((4 - len(bin_chunk) % 4) % 4)
    body = struct.pack("<II", len(j), 0x4E4F534A) + j
    if b:
        body += struct.pack("<II", len(b), 0x004E4942) + b
    return struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body


def view_bytes(gltf: dict, bin_chunk: bytes, view: int) -> bytes:
    bv = gltf["bufferViews"][view]
    start = bv.get("byteOffset", 0)
    return bin_chunk[start : start + bv["byteLength"]]


INT_TYPES = {5120: ("<i1", 127), 5121: ("<u1", 255), 5122: ("<i2", 32767), 5123: ("<u2", 65535)}


def accessor_array(gltf: dict, bin_chunk: bytes, index: int) -> np.ndarray:
    """An accessor as a float (count, components) array; normalized integers are scaled back."""
    acc = gltf["accessors"][index]
    if "sparse" in acc:
        raise ModelError(f"accessor {index}: sparse data")
    n = COMPONENTS[acc["type"]]
    ctype = acc["componentType"]
    if ctype == FLOAT:
        dtype, scale = "<f4", None
    elif ctype in INT_TYPES:
        dtype, full = INT_TYPES[ctype]
        scale = full if acc.get("normalized") else 1
    else:
        raise ModelError(f"accessor {index}: component type {ctype}")
    size = np.dtype(dtype).itemsize
    bv = gltf["bufferViews"][acc["bufferView"]]
    stride = bv.get("byteStride", n * size)
    start = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    count = acc["count"]
    raw = np.frombuffer(bin_chunk, dtype=np.uint8, count=(count - 1) * stride + n * size, offset=start)
    rows = np.lib.stride_tricks.as_strided(raw, shape=(count, n * size), strides=(stride, 1))
    out = np.ascontiguousarray(rows).view(dtype).reshape(count, n).astype(np.float64)
    if scale is None:
        return out
    out /= scale
    # Signed normalized: -32768 and -32767 both mean -1.
    return np.maximum(out, -1.0) if ctype in (5120, 5122) else out


# ---------------------------------------------------------------- checks

def check(gltf: dict, name: str) -> None:
    if gltf.get("asset", {}).get("version") != "2.0":
        raise ModelError("not glTF 2.0")
    if gltf.get("extensionsRequired"):
        raise ModelError(f"needs extensions {gltf['extensionsRequired']}")
    for key in ("animations", "skins", "cameras"):
        if gltf.get(key):
            raise ModelError(f"has {key}")
    if len(gltf.get("scenes", [])) != 1 or len(gltf["scenes"][0].get("nodes", [])) != 1:
        raise ModelError("expected one scene with one root node")
    if len(gltf.get("materials", [])) != 1:
        raise ModelError("expected exactly one material")
    mat = gltf["materials"][0]
    if "baseColorTexture" not in mat.get("pbrMetallicRoughness", {}):
        raise ModelError("the material has no base colour texture")
    for key in ("normalTexture", "occlusionTexture"):
        if key in mat:
            raise ModelError(f"unexpected {key}")
    for tex in (mat["pbrMetallicRoughness"]["baseColorTexture"], mat.get("emissiveTexture")):
        if tex and tex.get("texCoord", 0) != 0:
            raise ModelError("textures must use the first UV set")
    for image in gltf.get("images", []):
        if "bufferView" not in image or image.get("mimeType") != "image/png":
            raise ModelError("images must be embedded PNGs")
    meshes = [n for n in gltf["nodes"] if "mesh" in n]
    if not meshes:
        raise ModelError("no meshes")
    for mesh in gltf["meshes"]:
        for prim in mesh["primitives"]:
            if prim.get("mode", 4) != 4:
                raise ModelError("only triangle meshes")
            if "indices" not in prim:
                raise ModelError("unindexed mesh")
            if prim.get("material", 0) != 0:
                raise ModelError("a primitive without the material")
            for attr in ("POSITION", "NORMAL", "TEXCOORD_0"):
                if attr not in prim["attributes"]:
                    raise ModelError(f"a primitive without {attr}")
    for node in gltf["nodes"]:
        if "matrix" in node:
            raise ModelError("node matrices are not supported (use TRS)")


# ---------------------------------------------------------------- clean-up

def texture_refs(obj) -> list[dict]:
    """Every {index: …} texture reference inside a material."""
    refs = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k.endswith("Texture") and isinstance(v, dict) and "index" in v:
                refs.append(v)
            else:
                refs.extend(texture_refs(v))
    elif isinstance(obj, list):
        for v in obj:
            refs.extend(texture_refs(v))
    return refs


def collect_garbage(gltf: dict, bin_chunk: bytes, replace: dict[int, bytes]) -> bytes:
    """Drop unused textures, images, samplers and buffer views; repack the binary chunk with the
    replaced views (view index -> new bytes)."""
    refs = texture_refs(gltf.get("materials", []))
    used_tex = sorted({r["index"] for r in refs})
    tex_map = {old: new for new, old in enumerate(used_tex)}
    for r in refs:
        r["index"] = tex_map[r["index"]]
    textures = [gltf["textures"][i] for i in used_tex]
    used_img = sorted({t["source"] for t in textures})
    img_map = {old: new for new, old in enumerate(used_img)}
    used_smp = sorted({t["sampler"] for t in textures if "sampler" in t})
    smp_map = {old: new for new, old in enumerate(used_smp)}
    for t in textures:
        t["source"] = img_map[t["source"]]
        if "sampler" in t:
            t["sampler"] = smp_map[t["sampler"]]
    gltf["textures"] = textures
    gltf["images"] = [gltf["images"][i] for i in used_img]
    gltf["samplers"] = [gltf["samplers"][i] for i in used_smp]

    used_views = sorted({a["bufferView"] for a in gltf["accessors"] if "bufferView" in a} | {im["bufferView"] for im in gltf["images"]})
    view_map = {old: new for new, old in enumerate(used_views)}
    out = bytearray()
    views = []
    for old in used_views:
        bv = dict(gltf["bufferViews"][old])
        data = replace.get(old, view_bytes(gltf, bin_chunk, old))
        out += b"\0" * ((4 - len(out) % 4) % 4)
        bv["byteOffset"] = len(out)
        bv["byteLength"] = len(data)
        bv["buffer"] = 0
        out += data
        views.append(bv)
    for a in gltf["accessors"]:
        if "bufferView" in a:
            a["bufferView"] = view_map[a["bufferView"]]
    for im in gltf["images"]:
        im["bufferView"] = view_map[im["bufferView"]]
    gltf["bufferViews"] = views
    out += b"\0" * ((4 - len(out) % 4) % 4)
    gltf["buffers"] = [{"byteLength": len(out)}]
    return bytes(out)


def png_bytes(im: Image.Image) -> bytes:
    buf = io.BytesIO()
    im.save(buf, "PNG", optimize=True)
    return buf.getvalue()


def crop_textures(gltf: dict, bin_chunk: bytes, replace: dict[int, bytes]) -> tuple[bytes, list[str]]:
    """Crop the material's images to the texels its UVs reach (1 texel of margin) and remap the UVs.
    Returns the patched binary chunk (UVs rewritten in place) and a report per image."""
    mat = gltf["materials"][0]
    tex_refs = texture_refs(mat)
    images = sorted({gltf["textures"][r["index"]]["source"] for r in tex_refs})
    pics = {i: Image.open(io.BytesIO(view_bytes(gltf, bin_chunk, gltf["images"][i]["bufferView"]))) for i in images}
    sizes = {p.size for p in pics.values()}
    if len(sizes) != 1:
        return bin_chunk, ["textures of different sizes: left uncropped"]
    (w, h), = sizes
    uv_accessors = sorted({p["attributes"]["TEXCOORD_0"] for m in gltf["meshes"] for p in m["primitives"]})
    uvs = np.concatenate([accessor_array(gltf, bin_chunk, a) for a in uv_accessors])
    eps = 1e-4
    x0 = max(0, int(np.floor(uvs[:, 0].min() * w + eps)) - 1)
    x1 = min(w, int(np.ceil(uvs[:, 0].max() * w - eps)) + 1)
    y0 = max(0, int(np.floor(uvs[:, 1].min() * h + eps)) - 1)
    y1 = min(h, int(np.ceil(uvs[:, 1].max() * h - eps)) + 1)
    if (x0, y0, x1, y1) == (0, 0, w, h):
        return bin_chunk, [f"{w}x{h} (all used)"]
    patched = bytearray(bin_chunk)
    for a in uv_accessors:
        uv = accessor_array(gltf, bin_chunk, a)
        uv[:, 0] = (uv[:, 0] * w - x0) / (x1 - x0)
        uv[:, 1] = (uv[:, 1] * h - y0) / (y1 - y0)
        acc = gltf["accessors"][a]
        start = gltf["bufferViews"][acc["bufferView"]].get("byteOffset", 0) + acc.get("byteOffset", 0)
        raw = uv.astype("<f4").tobytes()
        patched[start : start + len(raw)] = raw
        if "min" in acc:
            acc["min"] = [float(v) for v in uv.min(0).astype(np.float32)]
            acc["max"] = [float(v) for v in uv.max(0).astype(np.float32)]
    report = []
    for i, pic in pics.items():
        mode = "RGBA" if pic.mode in ("RGBA", "LA", "P") else "RGB"
        replace[gltf["images"][i]["bufferView"]] = png_bytes(pic.convert(mode).crop((x0, y0, x1, y1)))
        report.append(f"{gltf['images'][i].get('name', i)} {w}x{h} -> {x1 - x0}x{y1 - y0}")
    return bytes(patched), report


QUANTIZATION = "KHR_mesh_quantization"


def quantize(gltf: dict, bin_chunk: bytes, replace: dict[int, bytes]) -> None:
    """KHR_mesh_quantization (read by three.js as is): positions as normalized int16 that the mesh
    node scales back to metres, normals as normalized int8, UVs as normalized uint16. The models
    are voxels on a grid with axis-aligned normals, so nothing visible changes; the vertex data
    halves (32 -> 16 bytes a vertex)."""
    mesh_nodes = [n for n in gltf["nodes"] if "mesh" in n]
    if len({n["mesh"] for n in mesh_nodes}) != len(mesh_nodes):
        raise ModelError("a mesh used by two nodes")
    owners: dict[int, int] = {}
    for a in gltf["accessors"]:
        if "bufferView" in a:
            owners[a["bufferView"]] = owners.get(a["bufferView"], 0) + 1
    if any(c > 1 for c in owners.values()):
        raise ModelError("buffer views shared by accessors")

    def store(index: int, data: np.ndarray, ctype: int, stride: int, lo, hi) -> None:
        acc = gltf["accessors"][index]
        acc.pop("byteOffset", None)
        acc["componentType"] = ctype
        acc["normalized"] = True
        acc["min"] = [int(v) for v in lo]
        acc["max"] = [int(v) for v in hi]
        replace[acc["bufferView"]] = data.tobytes()
        bv = gltf["bufferViews"][acc["bufferView"]]
        bv["byteStride"] = stride
        bv["target"] = 34962

    for node in mesh_nodes:
        if "rotation" in node or "scale" in node:
            raise ModelError("mesh nodes with rotation or scale are not supported")
        prims = gltf["meshes"][node["mesh"]]["primitives"]
        pos = [accessor_array(gltf, bin_chunk, p["attributes"]["POSITION"]) for p in prims]
        lo = np.min([p.min(0) for p in pos], 0)
        hi = np.max([p.max(0) for p in pos], 0)
        centre = (lo + hi) / 2
        half = max(float((hi - lo).max()) / 2, 1e-6)
        for prim, p in zip(prims, pos):
            attrs = prim["attributes"]
            q = np.clip(np.round((p - centre) / half * 32767), -32767, 32767).astype("<i2")
            padded = np.zeros((len(q), 4), "<i2")
            padded[:, :3] = q
            store(attrs["POSITION"], padded, 5122, 8, q.min(0), q.max(0))
            nrm = accessor_array(gltf, bin_chunk, attrs["NORMAL"])
            qn = np.clip(np.round(nrm * 127), -127, 127).astype("<i1")
            padded_n = np.zeros((len(qn), 4), "<i1")
            padded_n[:, :3] = qn
            store(attrs["NORMAL"], padded_n, 5120, 4, qn.min(0), qn.max(0))
            uv = accessor_array(gltf, bin_chunk, attrs["TEXCOORD_0"])
            if uv.min() < 0 or uv.max() > 1:
                raise ModelError("UVs outside 0…1")
            qu = np.round(uv * 65535).astype("<u2")
            store(attrs["TEXCOORD_0"], qu, 5123, 4, qu.min(0), qu.max(0))
        node["translation"] = [float(v) for v in np.array(node.get("translation", [0, 0, 0])) + centre]
        node["scale"] = [half, half, half]
    for key in ("extensionsUsed", "extensionsRequired"):
        gltf[key] = sorted(set(gltf.get(key, [])) | {QUANTIZATION})


# ---------------------------------------------------------------- bounds

def quat_matrix(q: list[float]) -> np.ndarray:
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


def model_info(gltf: dict, bin_chunk: bytes) -> dict:
    """Bounds in the model frame (all node transforms applied), FX meshes and pairs."""
    lo = np.full(3, np.inf)
    hi = np.full(3, -np.inf)
    names = []

    def walk(i: int, lin: np.ndarray, pos: np.ndarray) -> None:
        """Node i under a parent transform p -> lin·p + pos (TRS: world = parent(t + r·(s ⊙ p)))."""
        nonlocal lo, hi
        node = gltf["nodes"][i]
        r = quat_matrix(node.get("rotation", [0, 0, 0, 1]))
        s = np.array(node.get("scale", [1, 1, 1]), dtype=np.float64)
        t = np.array(node.get("translation", [0, 0, 0]), dtype=np.float64)
        pos = pos + lin @ t
        lin = lin @ r @ np.diag(s)
        if "mesh" in node:
            names.append(node.get("name", ""))
            for prim in gltf["meshes"][node["mesh"]]["primitives"]:
                p = accessor_array(gltf, bin_chunk, prim["attributes"]["POSITION"]) @ lin.T + pos
                lo = np.minimum(lo, p.min(0))
                hi = np.maximum(hi, p.max(0))
        for c in node.get("children", []):
            walk(c, lin, pos)

    walk(gltf["scenes"][0]["nodes"][0], np.eye(3), np.zeros(3))
    return {
        "min": [round(float(v), 4) for v in lo],
        "max": [round(float(v), 4) for v in hi],
        "fx": any(n.endswith(FX_SUFFIXES) for n in names),
        "pair": sum(n.endswith(PAIR_SUFFIXES) for n in names) == 2,
        "meshes": names,
        "emissive": "emissiveTexture" in gltf["materials"][0],
        "triangles": sum(
            gltf["accessors"][p["indices"]]["count"] // 3 for m in gltf["meshes"] for p in m["primitives"]
        ),
    }


# ---------------------------------------------------------------- pipeline

def process_model(src: Path) -> tuple[bytes, list[str]]:
    gltf, bin_chunk = read_glb(src.read_bytes())
    check(gltf, src.name)
    pbr = gltf["materials"][0]["pbrMetallicRoughness"]
    # The game draws items with Lambert materials: no metalness, no roughness.
    pbr.pop("metallicRoughnessTexture", None)
    replace: dict[int, bytes] = {}
    bin_chunk, report = crop_textures(gltf, bin_chunk, replace)
    quantize(gltf, bin_chunk, replace)
    bin_chunk = collect_garbage(gltf, bin_chunk, replace)
    gltf.setdefault("asset", {})["generator"] = "levers-adventure process_items3d.py"
    return write_glb(gltf, bin_chunk), report


def sheet_ids() -> dict[str, list[str]]:
    sheets = json.loads(SHEETS.read_text())["sheets"]
    return {s["sheet"].split("_")[1]: [e["id"] for e in s["icons"]] for s in sheets}


def process_archive(folder: Path, ids_by_sheet: dict[str, list[str]], sources: dict) -> int:
    sheet = folder.name
    if sheet not in ids_by_sheet:
        print(f"{folder}: name it after its icon sheet (01 … {max(ids_by_sheet)})", file=sys.stderr)
        return 1
    ids = ids_by_sheet[sheet]
    manifest = json.loads((folder / "manifest.json").read_text())
    entries = sorted(manifest["items"], key=lambda e: e["inventory_order"])
    if [e["inventory_order"] for e in entries] != list(range(1, len(ids) + 1)):
        print(f"{folder}: expected models 1 … {len(ids)} in manifest.json", file=sys.stderr)
        return 1
    OUT.mkdir(parents=True, exist_ok=True)
    for entry, item_id in zip(entries, ids):
        src = folder / "models" / entry["file"]
        if src.name != Path(entry["file"]).name or not src.is_file():
            print(f"{folder}: missing model {entry['file']}", file=sys.stderr)
            return 1
        try:
            data, report = process_model(src)
        except ModelError as e:
            print(f"{src}: {e}", file=sys.stderr)
            return 1
        (OUT / f"{item_id}.glb").write_bytes(data)
        sources[item_id] = {"sheet": sheet, "file": src.name, "label": entry.get("label", "")}
        print(f"{sheet} {src.name} -> {item_id}.glb  {src.stat().st_size // 1024} -> {len(data) // 1024} KB; {'; '.join(report)}")
    return 0


def write_index(known: set[str]) -> int:
    rows = []
    for path in sorted(OUT.glob("*.glb")):
        item_id = path.stem
        if item_id not in known:
            print(f"{path}: no item with this id", file=sys.stderr)
            return 1
        gltf, bin_chunk = read_glb(path.read_bytes())
        info = model_info(gltf, bin_chunk)
        fmt = lambda v: "[" + ", ".join(f"{x:g}" for x in v) + "]"
        flags = "".join(f", {k}: true" for k in ("fx", "pair", "emissive") if info[k])
        rows.append(f"  {item_id}: {{ min: {fmt(info['min'])}, max: {fmt(info['max'])}{flags} }},")
    INDEX_TS.write_text(
        "// Generated by scripts/process_items3d.py from public/assets/items3d — do not edit by hand.\n\n"
        "/** A voxel item model: metres, +Y up, +Z the illustrated front, origin at the grip or base. */\n"
        "export interface ItemModelInfo {\n"
        "  /** Bounds in the model's own frame. */\n"
        "  min: readonly [number, number, number];\n"
        "  max: readonly [number, number, number];\n"
        "  /** Has separate static spark/flame meshes (`…_FX`, `…_Sparks`). */\n"
        "  fx?: true;\n"
        "  /** Two meshes side by side (`…_A`, `…_B`): gloves, boots. */\n"
        "  pair?: true;\n"
        "  /** Parts of it glow (an emission texture). */\n"
        "  emissive?: true;\n"
        "}\n\n"
        "/** Items with a 3D model in public/assets/items3d/<id>.glb. */\n"
        "export const ITEM_MODELS: Readonly<Record<string, ItemModelInfo>> = {\n" + "\n".join(rows) + "\n};\n"
    )
    print(f"{INDEX_TS.relative_to(ROOT)}: {len(rows)} models")
    return 0


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__)
        return 1
    ids_by_sheet = sheet_ids()
    known = {i["id"] for i in json.loads((ROOT / "art" / "item_manifest.json").read_text())}
    sources = json.loads(SOURCES.read_text()) if SOURCES.exists() else {}
    if argv != ["--index"]:
        for arg in argv:
            if process_archive(Path(arg), ids_by_sheet, sources):
                return 1
        SOURCES.write_text(json.dumps(dict(sorted(sources.items())), indent=1, ensure_ascii=False) + "\n")
    return write_index(known)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
