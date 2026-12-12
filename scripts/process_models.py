#!/usr/bin/env python3
"""Model pipeline: art/models/*.glb (Sketchfab downloads) -> public/assets/models/*.glb,
art/props/models/*.glb (Ash Vault voxel props) -> public/assets/props/*.glb,
art/env/Levers_Environment_Catalog.glb (modular walls/floors/ceilings) -> public/assets/env/environment.glb,
art/heroes/models/*.glb (the four party heroes, rigged and animated) -> public/assets/heroes/*.glb.

Run:  python3 -I scripts/process_models.py

- Converts the deprecated KHR_materials_pbrSpecularGlossiness materials (no longer read by
  three.js, models render grey) into standard metallic-roughness with the same diffuse texture.
- Everything else (scale, facing, animation names) is configured at runtime in
  src/render/monsterModels.ts.
"""
from __future__ import annotations

import json
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "art" / "models"
OUT = ROOT / "public" / "assets" / "models"
SPEC_GLOSS = "KHR_materials_pbrSpecularGlossiness"
PROPS_SRC = ROOT / "art" / "props" / "models"
PROPS_OUT = ROOT / "public" / "assets" / "props"
# Nodes the game drives (src/render/propModels.ts); a re-export must keep these names.
PROP_NODES = {
    "door.glb": ["Door_Basalt_Frame", "Door_Hinge", "Door_Leaf"],
    "portcullis.glb": ["Portcullis_Basalt_Frame", "Portcullis_Lift", "Portcullis_Grate"],
    "chest.glb": ["Chest_Base", "Chest_Lid_Pivot", "Chest_Lid"],
    "lever.glb": ["Lever_Wall_Mount", "Lever_Handle_Pivot", "Lever_Handle"],
    "torch.glb": ["Torch_Wall_Mount", "Torch_Flame"],
}


def read_glb(data: bytes) -> tuple[dict, bytes]:
    magic, version, _length = struct.unpack("<4sII", data[:12])
    if magic != b"glTF" or version != 2:
        raise ValueError("not a glTF 2 binary")
    jlen, jtype = struct.unpack("<II", data[12:20])
    assert jtype == 0x4E4F534A
    gltf = json.loads(data[20 : 20 + jlen])
    off = 20 + jlen
    bin_chunk = b""
    if off < len(data):
        blen, btype = struct.unpack("<II", data[off : off + 8])
        assert btype == 0x004E4942
        bin_chunk = data[off + 8 : off + 8 + blen]
    return gltf, bin_chunk


def write_glb(gltf: dict, bin_chunk: bytes) -> bytes:
    j = json.dumps(gltf, separators=(",", ":")).encode()
    j += b" " * ((4 - len(j) % 4) % 4)
    b = bin_chunk + b"\0" * ((4 - len(bin_chunk) % 4) % 4)
    body = struct.pack("<II", len(j), 0x4E4F534A) + j
    if b:
        body += struct.pack("<II", len(b), 0x004E4942) + b
    return struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body


ENV_SRC = ROOT / "art" / "env"
ENV_OUT = ROOT / "public" / "assets" / "env"


def check_env() -> int:
    """The game takes every module from the catalog by node name (src/render/envKit.ts)."""
    manifest = json.loads((ENV_SRC / "manifest.json").read_text())
    data = (ENV_SRC / "Levers_Environment_Catalog.glb").read_bytes()
    gltf, _ = read_glb(data)
    names = {n.get("name") for n in gltf.get("nodes", [])}
    wanted = [m["name"] for m in manifest["modules"]]
    missing = [n for n in wanted if n not in names]
    if missing:
        print(f"environment: missing modules {missing}", file=sys.stderr)
        return 1
    if not gltf.get("images"):
        print("environment: the catalog must embed its atlas", file=sys.stderr)
        return 1
    ENV_OUT.mkdir(parents=True, exist_ok=True)
    (ENV_OUT / "environment.glb").write_bytes(data)
    print(f"env/environment.glb: ok, {len(wanted)} modules")
    return 0


HEROES_SRC = ROOT / "art" / "heroes" / "models"
HEROES_OUT = ROOT / "public" / "assets" / "heroes"
HERO_FILES = ["Torvink.glb", "Isolde.glb", "Lioren.glb", "Aldric.glb"]
# Bones and clips the game drives (src/render/heroModels.ts, src/render/PartyView.ts).
HERO_NODES = ["root", "pelvis", "head", "socket_hand.L", "socket_hand.R", "socket_back"]
HERO_CLIPS = ["Idle", "Walk_InPlace", "Interact"]


def check_heroes() -> int:
    """Every hero needs one skinned mesh, the socket bones and the three clips."""
    HEROES_OUT.mkdir(parents=True, exist_ok=True)
    for name in HERO_FILES:
        data = (HEROES_SRC / name).read_bytes()
        gltf, _ = read_glb(data)
        names = {n.get("name") for n in gltf.get("nodes", [])}
        clips = [a.get("name") for a in gltf.get("animations", [])]
        problems = [f"node {n}" for n in HERO_NODES if n not in names]
        problems += [f"clip {c}" for c in HERO_CLIPS if c not in clips]
        if len(gltf.get("skins", [])) != 1:
            problems.append("exactly one skin")
        if problems:
            print(f"heroes/{name}: missing {problems}", file=sys.stderr)
            return 1
        (HEROES_OUT / name).write_bytes(data)
        print(f"heroes/{name}: ok, clips {clips}")
    return 0


def convert_spec_gloss(gltf: dict) -> int:
    n = 0
    for mat in gltf.get("materials", []):
        ext = mat.get("extensions", {}).pop(SPEC_GLOSS, None)
        if ext is None:
            continue
        pbr = mat.setdefault("pbrMetallicRoughness", {})
        if "diffuseTexture" in ext:
            pbr["baseColorTexture"] = ext["diffuseTexture"]
        if "diffuseFactor" in ext:
            pbr["baseColorFactor"] = ext["diffuseFactor"]
        pbr["metallicFactor"] = 0.0
        pbr["roughnessFactor"] = 1.0
        if not mat["extensions"]:
            del mat["extensions"]
        n += 1
    for key in ("extensionsUsed", "extensionsRequired"):
        if SPEC_GLOSS in gltf.get(key, []):
            gltf[key] = [e for e in gltf[key] if e != SPEC_GLOSS]
            if not gltf[key]:
                del gltf[key]
    return n


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    credits = []
    for src in sorted(SRC.glob("*.glb")):
        gltf, bin_chunk = read_glb(src.read_bytes())
        converted = convert_spec_gloss(gltf)
        (OUT / src.name).write_bytes(write_glb(gltf, bin_chunk))
        extras = gltf.get("asset", {}).get("extras", {})
        credits.append({"file": src.name, **{k: extras.get(k, "") for k in ("title", "author", "license", "source")}})
        anims = [a.get("name", "?") for a in gltf.get("animations", [])]
        print(f"{src.name}: {converted} materials converted, animations: {anims}")
    (ROOT / "art" / "models" / "credits.json").write_text(json.dumps(credits, indent=1, ensure_ascii=False) + "\n")

    PROPS_OUT.mkdir(parents=True, exist_ok=True)
    for name, nodes in PROP_NODES.items():
        src = PROPS_SRC / name
        gltf, _ = read_glb(src.read_bytes())
        names = {n.get("name") for n in gltf.get("nodes", [])}
        missing = [n for n in nodes if n not in names]
        if missing:
            print(f"{name}: missing nodes {missing}", file=sys.stderr)
            return 1
        (PROPS_OUT / name).write_bytes(src.read_bytes())
        anims = [a.get("name", "?") for a in gltf.get("animations", [])]
        print(f"props/{name}: ok, animations: {anims}")
    return check_env() or check_heroes()


if __name__ == "__main__":
    sys.exit(main())
