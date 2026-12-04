"""Remove Blender's path/time metadata without touching image pixels or profiles."""

from pathlib import Path
import struct

def strip_render_metadata(path):
    path=Path(path)
    data=path.read_bytes()
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        out=bytearray(data[:8])
        i=8
        while i<len(data):
            size,kind=struct.unpack_from(">I4s",data,i)
            end=i+size+12
            if kind not in {b"tEXt",b"iTXt",b"zTXt",b"eXIf"}:
                out.extend(data[i:end])
            i=end
    elif data.startswith(b"\xff\xd8"):
        out=bytearray(data[:2])
        i=2
        while i<len(data):
            if data[i]!=255:
                raise ValueError(f"Malformed JPEG marker in {path.name}")
            marker=data[i+1]
            if marker in (0xDA,0xD9):
                out.extend(data[i:])
                break
            length=struct.unpack_from(">H",data,i+2)[0]
            end=i+2+length
            if marker not in (0xFE,0xE1):
                out.extend(data[i:end])
            i=end
    else:
        raise ValueError(f"Unsupported rendered format in {path.name}")
    path.write_bytes(out)
