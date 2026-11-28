"""Fuentes instaladas en el computador: se buscan en las carpetas de fuentes del sistema y se leen sus nombres
(sin librerías extra: solo las tablas «name», «OS/2» y «head» del archivo). El editor las carga desde el
servidor, así que también se ven en la tablet aunque la tablet no las tenga instaladas.
Las colecciones (.ttc / .otc) se separan en una fuente por cara, porque el navegador no las abre."""
import hashlib
import os
import struct
import sys
import threading
from pathlib import Path

EXTS = {".ttf", ".otf", ".ttc", ".otc"}
_lock = threading.Lock()
_cache = {"key": None, "faces": {}, "families": []}


def font_dirs():
    home = Path.home()
    if sys.platform == "win32":
        win = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
        local = Path(os.environ.get("LOCALAPPDATA", home / "AppData" / "Local")) / "Microsoft" / "Windows" / "Fonts"
        dirs = [win, local]
    elif sys.platform == "darwin":
        dirs = [Path("/System/Library/Fonts"), Path("/Library/Fonts"), home / "Library" / "Fonts"]
    else:
        dirs = [Path("/usr/share/fonts"), Path("/usr/local/share/fonts"), home / ".local" / "share" / "fonts", home / ".fonts"]
    return [d for d in dirs if d.is_dir()]


def _u16(b, o):
    return struct.unpack_from(">H", b, o)[0]


def _u32(b, o):
    return struct.unpack_from(">I", b, o)[0]


def _tables(data, off):
    """Tabla de contenidos de una fuente (sfnt) que empieza en `off`: {etiqueta: (inicio, largo)}."""
    n = _u16(data, off + 4)
    out = {}
    for i in range(n):
        r = off + 12 + 16 * i
        out[data[r:r + 4].decode("latin-1")] = (_u32(data, r + 8), _u32(data, r + 12))
    return out


def _names(data, start, length):
    """Nombres de la tabla «name»: {id: texto}, prefiriendo los de Windows en inglés."""
    count, sto = _u16(data, start + 2), _u16(data, start + 4)
    best = {}
    for i in range(count):
        r = start + 6 + 12 * i
        plat, enc, lang, nid, ln, of = struct.unpack_from(">6H", data, r)
        if nid not in (1, 2, 4, 16, 17):
            continue
        raw = data[start + sto + of:start + sto + of + ln]
        try:
            if plat == 3 or plat == 0:
                txt, score = raw.decode("utf-16-be"), (3 if lang == 0x409 else 2)
            elif plat == 1 and enc == 0:
                txt, score = raw.decode("mac_roman"), 1
            else:
                continue
        except Exception:
            continue
        txt = txt.replace("\x00", "").strip()
        if txt and (nid not in best or score > best[nid][1]):
            best[nid] = (txt, score)
    return {k: v[0] for k, v in best.items()}


def _face_info(data, off):
    t = _tables(data, off)
    if "name" not in t:
        return None
    nm = _names(data, *t["name"])
    fam = nm.get(16) or nm.get(1)
    if not fam:
        return None
    weight, italic = 400, False
    if "OS/2" in t and t["OS/2"][1] >= 64:
        o = t["OS/2"][0]
        weight = _u16(data, o + 4) or 400
        italic = bool(_u16(data, o + 62) & 1)
    elif "head" in t:
        ms = _u16(data, t["head"][0] + 44)
        weight, italic = (700 if ms & 1 else 400), bool(ms & 2)
    sub = (nm.get(17) or nm.get(2) or "").lower()
    if "italic" in sub or "oblique" in sub:
        italic = True
    weight = max(100, min(900, int(round(weight / 100.0)) * 100))
    return {"family": fam, "weight": weight, "italic": italic, "style": nm.get(17) or nm.get(2) or ""}


def _read_head(path, size=None):
    with open(path, "rb") as f:
        return f.read() if size is None else f.read(size)


def _scan_file(path):
    """Caras de un archivo: [(índice en la colección o -1, info)]."""
    import mmap
    with open(path, "rb") as fh:  # mapeado: solo se leen del disco las tablas que se miran
        if os.fstat(fh.fileno()).st_size < 12:
            return []
        with mmap.mmap(fh.fileno(), 0, access=mmap.ACCESS_READ) as data:
            return _scan_data(data)


def _scan_data(data):
    out = []
    if data[:4] == b"ttcf":
        for i in range(_u32(data, 8)):
            try:
                info = _face_info(data, _u32(data, 12 + 4 * i))
            except Exception:
                info = None
            if info:
                out.append((i, info))
    elif data[:4] in (b"\x00\x01\x00\x00", b"OTTO", b"true"):
        info = _face_info(data, 0)
        if info:
            out.append((-1, info))
    return out


def scan(force=False):
    """Lista de familias [{family, faces: [{id, weight, italic}]}], recalculada solo si cambian las carpetas."""
    dirs = font_dirs()
    files = []
    for d in dirs:
        try:
            for p in d.rglob("*"):
                if p.suffix.lower() in EXTS and p.is_file():
                    files.append(p)
        except OSError:
            continue
    key = (len(files), sum(int(p.stat().st_mtime) for p in files if p.exists()))
    with _lock:
        if not force and _cache["key"] == key:
            return _cache["families"]
        faces, fams = {}, {}
        for p in sorted(files, key=lambda x: str(x).lower()):
            try:
                if p.stat().st_size > 60 * 1024 * 1024:
                    continue
                for idx, info in _scan_file(p):
                    # id estable (no cambia si se instala otra fuente): el archivo y la cara dentro de él
                    fid = hashlib.sha1(str(p).lower().encode("utf-8")).hexdigest()[:12] + ("" if idx < 0 else f"-{idx}")
                    faces[fid] = {"path": str(p), "index": idx}
                    fam = fams.setdefault(info["family"], {"family": info["family"], "faces": [], "_seen": set()})
                    k = (info["weight"], info["italic"])
                    if k in fam["_seen"]:  # la misma variante en dos archivos: basta una
                        continue
                    fam["_seen"].add(k)
                    fam["faces"].append({"id": fid, "weight": info["weight"], "italic": info["italic"]})
            except Exception:
                continue
        families = []
        for f in sorted(fams.values(), key=lambda x: x["family"].lower()):
            f.pop("_seen")
            families.append(f)
        _cache.update(key=key, faces=faces, families=families)
        return families


def face_bytes(fid):
    """El archivo de una cara, listo para el navegador (una cara sacada de una colección es una fuente aparte)."""
    with _lock:
        faces = _cache["faces"]
    if not faces:
        scan()
        with _lock:
            faces = _cache["faces"]
    if fid not in faces:
        return None, None
    f = faces[fid]
    data = _read_head(f["path"])
    if f["index"] < 0:
        ext = Path(f["path"]).suffix.lower()
        return data, ("font/otf" if ext == ".otf" else "font/ttf")
    off = _u32(data, 12 + 4 * f["index"])
    return _extract(data, off), "font/ttf"


def _extract(data, off):
    """Arma una fuente sola con las tablas de una cara de la colección."""
    flavor = data[off:off + 4]
    n = _u16(data, off + 4)
    recs = []
    for i in range(n):
        r = off + 12 + 16 * i
        recs.append((data[r:r + 4], _u32(data, r + 4), _u32(data, r + 8), _u32(data, r + 12)))
    es = max(i for i in range(17) if 2 ** i <= n) if n else 0
    sr = (2 ** es) * 16
    head = flavor + struct.pack(">HHHH", n, sr, es, n * 16 - sr)
    pos = 12 + 16 * n
    dirs, body = b"", b""
    for tag, chk, start, ln in recs:
        dirs += tag + struct.pack(">III", chk, pos + len(body), ln)
        body += data[start:start + ln] + b"\x00" * ((4 - ln % 4) % 4)
    return head + dirs + body
