"""Pinceles: importa pinceles de Krita (.kpp, .bundle), GIMP (.gbr, .gih), Photoshop (.abr) e imágenes
(.png, .jpg) y los convierte al formato del motor de pinceles del editor (static/brush.js).

Los formatos se leen con código propio, escrito a partir de cómo están guardados los archivos (no se usa
código de Krita). Lo que el motor del editor no hace igual que Krita (pinceles de mezcla, cerdas, etc.)
se aproxima con el pincel de estampado y queda anotado en "notes".

Formato de un pincel (el mismo que usa brush.js):
{ id, name, group, source, notes: [..],
  tip: {kind: "auto", shape: "circle"|"rect", profile: "default"|"gauss"|"soft", fade, ratio, angle,
        curve: [[x, y], ..], density, randomness}
     | {kind: "image", frames: [url, ..], w, h, mode: "mask"|"color", select: "constant"|"incremental"|
        "random"|"angular"|"pressure"},
  size, spacing, autoSpacing (coef. o null), opacity, flow, angle, erase,
  scatter: {amount, x, y} | null,
  dyn: {size|opacity|flow|rotation|scatter|ratio|mirror: {sensor, curve, strength}},
  texture: {url, scale, strength, brightness, contrast, invert, randomOffset, dyn} | null }
"""
import base64
import hashlib
import io
import json
import logging
import math
import re
import struct
import sys
import uuid
import zipfile
import zlib
from html import unescape as html_unescape

from PIL import PngImagePlugin

# Los .kpp de Krita 5 guardan sus puntas y texturas dentro del PNG: algunos (p. ej. acuarelas) pasan el límite
# por defecto de Pillow para textos PNG (1 MB). Se sube a 64 MB.
PngImagePlugin.MAX_TEXT_CHUNK = max(PngImagePlugin.MAX_TEXT_CHUNK, 64 * 1024 * 1024)
import xml.etree.ElementTree as ET
from pathlib import Path

import numpy as np
from PIL import Image

log = logging.getLogger("traductor")

ROOT = None    # carpeta data/brushes (la fija el servidor)
TIPS = None    # data/brushes/tips: puntas y texturas en PNG
INDEX = None   # data/brushes/brushes.json
SOURCES = None  # data/brushes/sources: los archivos originales importados (para «Reimportar»)

MAX_TIP = 512  # las puntas más grandes se achican (el motor las escala igual)


def init(data_dir):
    global ROOT, TIPS, INDEX, SOURCES, TAGS
    ROOT = Path(data_dir) / "brushes"
    TIPS = ROOT / "tips"
    TIPS.mkdir(parents=True, exist_ok=True)
    SOURCES = ROOT / "sources"
    INDEX = ROOT / "brushes.json"
    TAGS = ROOT / "tags.json"
    return ROOT


# ---------- etiquetas (como las de Krita) ----------
# tags.json: {"tags": [orden], "assign": {id: [etiquetas]}, "palette": {"tag", "count"}, "seeded"}
# Las etiquetas de un pincel son assign[id] si existe; si no, las que trajo al importarlo (b["tags"]).
# Así «Reimportar» actualiza las del paquete sin perder lo que cambiaste a mano (el id se conserva).
TAGS = None
FAV = "★ Mis favoritos"
RECENT = "@recent"  # la paleta muestra los últimos usados en vez de una etiqueta
KRITA_TAG_NAMES = {"★ My Favorites": FAV}
PALETTE_MAX = 30


def _tag_name(t):
    t = re.sub(r"\s+", " ", str(t or "")).strip()[:60]
    return KRITA_TAG_NAMES.get(t, t)


def load_tags():
    try:
        d = json.loads(TAGS.read_text(encoding="utf-8"))
        if not isinstance(d, dict):
            d = {}
    except Exception:
        d = {}
    tags = [_tag_name(t) for t in d.get("tags") or [] if _tag_name(t)]
    if FAV not in tags:
        tags.insert(0, FAV)
    assign = {str(k): [_tag_name(t) for t in v if _tag_name(t)] for k, v in (d.get("assign") or {}).items() if isinstance(v, list)}
    pal = d.get("palette") if isinstance(d.get("palette"), dict) else {}
    try:
        count = max(1, min(PALETTE_MAX, int(pal.get("count", 10))))
    except (TypeError, ValueError):
        count = 10
    return {"tags": list(dict.fromkeys(tags)), "assign": assign,
            "palette": {"tag": str(pal.get("tag") or FAV)[:60], "count": count}, "seeded": bool(d.get("seeded"))}


def save_tags(d):
    tmp = TAGS.with_suffix(".tmp")
    tmp.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
    tmp.replace(TAGS)


def brush_tags(d, b):
    """Etiquetas de un pincel: las puestas a mano, o las que trajo su paquete."""
    bid = str(b.get("id"))
    return list(d["assign"][bid]) if bid in d["assign"] else [_tag_name(t) for t in b.get("tags") or [] if _tag_name(t)]


def tags_op(d, op, items):
    """Aplica un cambio a las etiquetas. items: los pinceles importados (para las etiquetas de su paquete).
    Los pinceles básicos no están en items: sus etiquetas siempre van en assign."""
    by_id = {str(b.get("id")): b for b in items}
    eff = lambda bid: brush_tags(d, by_id.get(bid) or {"id": bid})
    kind = op.get("op")
    low = lambda t: t.casefold()  # como Krita: «Paint» y «paint» son la misma etiqueta
    has = lambda cur, t: any(low(x) == low(t) for x in cur)
    without = lambda cur, t: [x for x in cur if low(x) != low(t)]

    def remember(t):
        if t and not has(d["tags"], t):
            d["tags"].append(t)

    if kind == "set":  # las etiquetas de un pincel, enteras
        bid = str(op.get("id") or "")
        if not bid:
            raise ValueError("falta el pincel")
        tags = list(dict.fromkeys(_tag_name(t) for t in op.get("tags") or [] if _tag_name(t)))
        d["assign"][bid] = tags
        for t in tags:
            remember(t)
    elif kind == "toggle":  # poner o quitar una etiqueta en uno o varios pinceles
        t = _tag_name(op.get("tag"))
        if not t:
            raise ValueError("falta la etiqueta")
        ids = [str(x) for x in (op.get("ids") or [op.get("id")]) if x]
        for bid in ids:
            cur = eff(bid)
            on = op.get("on", not has(cur, t))
            if on and not has(cur, t):
                cur.append(t)
            elif not on:
                cur = without(cur, t)
            d["assign"][bid] = cur
        remember(t)
    elif kind == "add":  # etiqueta nueva, vacía
        t = _tag_name(op.get("tag"))
        if not t:
            raise ValueError("escribe un nombre para la etiqueta")
        remember(t)
    elif kind in ("rename", "delete"):
        t = _tag_name(op.get("tag"))
        to = _tag_name(op.get("to")) if kind == "rename" else None
        if not t or (kind == "rename" and not to):
            raise ValueError("falta el nombre")
        if low(t) == low(FAV):
            raise ValueError("«★ Mis favoritos» no se puede " + ("renombrar" if to else "borrar"))
        for bid in set(by_id) | set(d["assign"]):
            cur = eff(bid)
            if has(cur, t):
                cur = without(cur, t)
                if to and not has(cur, to):
                    cur.append(to)
                d["assign"][bid] = cur
        i = next((k for k, x in enumerate(d["tags"]) if low(x) == low(t)), len(d["tags"]))
        d["tags"] = without(d["tags"], t)
        if to and not has(d["tags"], to):
            d["tags"].insert(min(i, len(d["tags"])), to)
        if low(d["palette"]["tag"]) == low(t):
            d["palette"]["tag"] = to or FAV
    elif kind == "palette":  # qué muestra la paleta del clic derecho y cuántos pinceles
        if "tag" in op:
            t = op.get("tag")
            d["palette"]["tag"] = RECENT if t == RECENT else (_tag_name(t) or FAV)
        if "count" in op:
            d["palette"]["count"] = max(1, min(PALETTE_MAX, int(op.get("count") or 10)))
    elif kind == "seed":  # la primera vez: los favoritos empiezan con los pinceles que ya usabas
        if not d["seeded"]:
            for bid in [str(x) for x in op.get("ids") or [] if x][:PALETTE_MAX]:
                cur = eff(bid)
                if not has(cur, FAV):
                    d["assign"][bid] = cur + [FAV]
        d["seeded"] = True
    elif kind == "merge":  # agregar (y quitar) etiquetas a muchos pinceles de una vez (las de Krita)
        for bid, tags in (op.get("remove") or {}).items():
            cur = eff(str(bid))
            new = cur
            for t in (_tag_name(x) for x in tags or []):
                new = without(new, t)
            if len(new) != len(cur):
                d["assign"][str(bid)] = new
        for bid, tags in (op.get("assign") or {}).items():
            cur = eff(str(bid))
            new = []
            for t in (_tag_name(x) for x in tags or []):
                if t and not has(cur + new, t):
                    new.append(t)
            if new:
                d["assign"][str(bid)] = cur + new
            for t in new:
                remember(t)
    elif kind == "forget":  # pinceles borrados
        for bid in op.get("ids") or []:
            d["assign"].pop(str(bid), None)
    else:
        raise ValueError("operación desconocida")
    return d


def krita_tag_db():
    """El resourcecache.sqlite de Krita 5 de este usuario (o None)."""
    import os
    cands = []
    if sys.platform == "win32":
        if os.environ.get("APPDATA"):
            cands.append(Path(os.environ["APPDATA"]) / "krita")
    else:
        h = Path.home()
        cands += [h / ".local/share/krita", h / ".var/app/org.kde.krita/data/krita"]
    for c in cands:
        f = c / "resourcecache.sqlite"
        if f.is_file():
            return f
    return None


def read_krita_tags(path):
    """Lee (sin tocar el original: se copia) las etiquetas de pinceles de la base de recursos de Krita 5.
    Devuelve [{"tag", "name", "file", "bundle", "on"}]; on=False: en Krita le quitaste esa etiqueta
    (pasa con las que traen los paquetes)."""
    import shutil
    import sqlite3
    import tempfile
    tmp = Path(tempfile.mkdtemp(prefix="krtags"))
    try:
        cp = tmp / "rc.sqlite"
        shutil.copyfile(path, cp)
        con = sqlite3.connect(f"file:{cp.as_posix()}?mode=ro", uri=True)
        try:
            rows = con.execute("""
                SELECT t.name, r.name, r.filename, s.location, MAX(rt.active)
                FROM resource_tags rt
                JOIN tags t ON t.id = rt.tag_id
                JOIN resources r ON r.id = rt.resource_id
                JOIN storages s ON s.id = r.storage_id
                JOIN resource_types ty ON ty.id = r.resource_type_id
                WHERE ty.name = 'paintoppresets' AND t.active = 1 AND r.status = 1
                GROUP BY t.id, r.id""").fetchall()
        finally:
            con.close()
    except sqlite3.DatabaseError as e:
        raise ValueError(f"no se pudo leer la base de recursos de Krita ({e})")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return [{"tag": _tag_name(t), "name": str(n or ""), "file": str(f or ""), "bundle": str(loc or ""), "on": bool(act)}
            for t, n, f, loc, act in rows if _tag_name(t)]


def _manifest_tags(z):
    """Etiquetas que trae un .bundle de Krita para cada pincel (META-INF/manifest.xml)."""
    try:
        m = z.read("META-INF/manifest.xml").decode("utf-8", "replace")
    except KeyError:
        return {}
    out = {}
    for path, body in re.findall(r'<manifest:file-entry[^>]*?manifest:full-path="([^"]+)"[^>]*?(?:/>|>(.*?)</manifest:file-entry>)', m, re.S):
        tags = [_tag_name(html_unescape(t)) for t in re.findall(r"<manifest:tag>(.*?)</manifest:tag>", body or "", re.S)]
        tags = [t for t in dict.fromkeys(tags) if t]
        if tags:
            out[html_unescape(path)] = tags
    return out


def load():
    try:
        out = json.loads(INDEX.read_text(encoding="utf-8"))
        return out if isinstance(out, list) else []
    except Exception:
        return []


def save(items):
    tmp = INDEX.with_suffix(".tmp")
    tmp.write_text(json.dumps(items, ensure_ascii=False), encoding="utf-8")
    tmp.replace(INDEX)


# ---------- puntas ----------
def _store_png(im):
    """Guarda una imagen en tips/ (sin repetir: el nombre es el md5) y devuelve su URL."""
    buf = io.BytesIO()
    im.save(buf, "PNG", optimize=True)
    data = buf.getvalue()
    name = hashlib.md5(data).hexdigest()[:16] + ".png"
    f = TIPS / name
    if not f.exists():
        f.write_bytes(data)
    return "/data/brushes/tips/" + name


def _fit(im):
    if max(im.size) > MAX_TIP:
        s = MAX_TIP / max(im.size)
        im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
    return im


def _is_gray(im):
    a = np.asarray(im.convert("RGB"), np.int16)
    return int(np.abs(a[..., 0] - a[..., 1]).max()) < 12 and int(np.abs(a[..., 1] - a[..., 2]).max()) < 12


def mask_tip(im):
    """Punta usada como máscara: lo oscuro y opaco pinta. Se guarda como negro con transparencia."""
    im = im.convert("RGBA")
    a = np.asarray(im, np.float32)
    lum = 0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]
    alpha = (255 - lum) * (a[..., 3] / 255)
    out = np.zeros(a.shape, np.uint8)
    out[..., 3] = np.clip(alpha, 0, 255).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def _alpha_tip(mask):
    """Máscara en escala de grises donde el valor es la opacidad (gbr, abr)."""
    a = np.asarray(mask, np.uint8)
    out = np.zeros(a.shape + (4,), np.uint8)
    out[..., 3] = a
    return Image.fromarray(out, "RGBA")


def light_tip(im):
    """Punta de «conservar luminosidad»: se guarda en grises (con su transparencia); el editor le pone el
    color del pincel manteniendo las luces y sombras de la punta."""
    im = im.convert("RGBA")
    a = np.asarray(im, np.float32)
    lum = (0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]).astype(np.uint8)
    out = np.stack([lum, lum, lum, a[..., 3].astype(np.uint8)], -1)
    return Image.fromarray(out, "RGBA")


def tip_from_images(images, mode=None, select="constant", mid=None):
    """images: lista de (imagen PIL, es_mascara_de_opacidad). Devuelve la parte "tip" del pincel."""
    frames, w, h, color = [], 1, 1, False
    for im, is_alpha in images:
        if is_alpha:
            t = _alpha_tip(im)
        elif mode == "light":
            t = light_tip(im)
        else:
            im = im.convert("RGBA")
            use_color = (mode == "color") or (mode is None and not _is_gray(im))
            t = im if use_color else mask_tip(im)
            color = color or use_color
        t = _fit(t)
        w, h = max(w, t.width), max(h, t.height)
        frames.append(_store_png(t))
    if mode == "light" and not all(a for _i, a in images):
        return {"kind": "image", "frames": frames, "w": w, "h": h, "mode": "light", "select": select,
                "mid": round(mid if mid is not None else 0.5, 3)}
    return {"kind": "image", "frames": frames, "w": w, "h": h, "mode": "color" if color else "mask",
            "select": select}


# ---------- SVG ----------
def read_svg(data):
    """Como Krita (KisSvgBrush): dibuja el SVG con Qt a 1000 px de ancho sobre blanco y lo pasa a grises.
    Si Qt no está, prueba con cairosvg."""
    try:
        from PySide6.QtCore import QByteArray
        from PySide6.QtGui import QColor, QImage, QPainter
        from PySide6.QtSvg import QSvgRenderer
        r = QSvgRenderer(QByteArray(bytes(data)))
        if not r.isValid():
            raise ValueError("el SVG no es válido")
        vb = r.viewBoxF()
        if vb.width() <= 0 or vb.height() <= 0:
            ds = r.defaultSize()
            bw, bh = max(1, ds.width()), max(1, ds.height())
        else:
            bw, bh = vb.width(), vb.height()
        W = 1000
        H = max(1, min(4000, round(W * bh / bw)))
        qi = QImage(W, H, QImage.Format_ARGB32)
        qi.fill(QColor(255, 255, 255))
        p = QPainter(qi)
        r.render(p)
        p.end()
        buf = qi.constBits().tobytes() if hasattr(qi.constBits(), "tobytes") else bytes(qi.constBits())
        stride = qi.bytesPerLine()
        a = np.frombuffer(buf, np.uint8)[: stride * H].reshape(H, stride)[:, : W * 4].reshape(H, W, 4)
        rgb = a[..., [2, 1, 0]]  # Qt guarda BGRA
        return Image.fromarray(np.ascontiguousarray(rgb), "RGB").convert("L")
    except ImportError:
        pass
    try:
        import cairosvg
        png = cairosvg.svg2png(bytestring=bytes(data), output_width=1000, background_color="white")
        return Image.open(io.BytesIO(png)).convert("L")
    except ImportError:
        raise ValueError("para leer puntas SVG hace falta PySide6 (viene con el programa: ejecuta "
                         + ("instalar.bat)" if sys.platform == "win32" else "instalar.sh)"))


# ---------- MyPaint (.myb) ----------
# Se traduce con las fórmulas de libmypaint: cada ajuste = valor base + suma de las curvas de sus entradas.
def _myb_curve(pts, x):
    if not pts:
        return 0.0
    if x <= pts[0][0]:
        return pts[0][1]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if x <= x1:
            return y0 if x1 == x0 else y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return pts[-1][1]


def _inv_norm(q):  # inversa de la normal (para convertir el azar gaussiano de MyPaint en una curva)
    q = min(0.999, max(0.001, q))
    a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924]
    b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857]
    c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497,
         2.93816398269878]
    d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742]
    if q < 0.02425:
        t = math.sqrt(-2 * math.log(q))
        return (((((c[0] * t + c[1]) * t + c[2]) * t + c[3]) * t + c[4]) * t + c[5]) / ((((d[0] * t + d[1]) * t + d[2]) * t + d[3]) * t + 1)
    if q > 1 - 0.02425:
        return -_inv_norm(1 - q)
    t = q - 0.5
    r = t * t
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * t / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)


def read_myb(data, name, prev=None):
    """Pincel de MyPaint -> pincel propio. prev: bytes de <nombre>_prev.png (el ícono que trae Krita)."""
    j = json.loads(data.decode("utf-8", "replace"))
    st = j.get("settings") or {}
    notes = []
    SPEED = 1.0  # velocidad «normal» de MyPaint (speed1/speed2) para los ajustes que dependen de ella

    def val(key, p=0.5, default=0.0, use_speed=True):
        x = st.get(key)
        if not x:
            return default
        v = float(x.get("base_value", default))
        for inp, pts in (x.get("inputs") or {}).items():
            if inp == "pressure":
                v += _myb_curve(pts, p)
            elif inp in ("speed1", "speed2") and use_speed:
                v += _myb_curve(pts, SPEED)
        return v

    def has(key, inp):
        return inp in ((st.get(key) or {}).get("inputs") or {})

    for k in ("radius_logarithmic", "hardness", "opaque", "opaque_multiply", "elliptical_dab_ratio", "offset_by_random"):
        if has(k, "speed1") or has(k, "speed2"):
            notes.append("la velocidad de MyPaint se toma como un trazo a ritmo normal")
            break
    P = [i / 16 for i in range(17)]
    # tamaño: diámetro = 2·e^(radio logarítmico)
    D = [2 * math.exp(val("radius_logarithmic", p, 2.0)) for p in P]
    size = max(D)
    dyn = {}
    if has("radius_logarithmic", "pressure") and max(D) - min(D) > 0.01 * size:
        dyn["size"] = {"sensor": "pressure", "curve": [[round(p, 4), round(d / size, 4)] for p, d in zip(P, D)], "strength": 1.0}
    jitter = {}
    sig = val("radius_by_random", 0.5, 0.0)
    if sig > 0.02:  # radio al azar gaussiano, con la corrección de opacidad de libmypaint (lo hace el motor)
        jitter["sizeGauss"] = round(sig, 4)
    # espaciado: MyPaint pone «estampas por radio»
    per_r = max(0.05, val("dabs_per_actual_radius", 0.5, 2.0) + val("dabs_per_basic_radius", 0.5, 0.0))
    spacing = max(0.02, min(2.0, 1 / (2 * per_r)))
    if val("dabs_per_second", 0.5, 0.0) > 0.5:
        notes.append("las estampas por segundo de MyPaint no se usan (solo por distancia)")
    # opacidad por estampa (fórmula de libmypaint, con «opaque_linearize»)
    lin = val("opaque_linearize", 0.5, 0.9)
    dpp = max(1.0, per_r * 2)
    dpp = 1 + lin * (dpp - 1)

    def dab_alpha(p):
        o = max(0.0, min(1.0, val("opaque", p, 1.0) * val("opaque_multiply", p, 0.0)))
        return 1 - (1 - o) ** (1 / dpp)
    A = [dab_alpha(p) for p in P]
    flow = max(A) or 0.0
    if flow <= 0:
        flow, A = 1.0, [1.0] * len(P)
    if max(A) - min(A) > 0.01:
        dyn["flow"] = {"sensor": "pressure", "curve": [[round(p, 4), round(a / flow, 4)] for p, a in zip(P, A)], "strength": 1.0}
    # dureza -> borde (MyPaint: cae en línea recta sobre la distancia al cuadrado)
    hard = max(0.0, min(1.0, val("hardness", 0.5, 0.8)))
    if has("hardness", "pressure"):
        notes.append("la dureza que cambia con la presión se toma a presión media")
    if hard >= 0.999:
        tip = {"kind": "auto", "shape": "circle", "profile": "default", "fade": 0.0, "ratio": 1.0, "angle": 0,
               "density": 1.0, "randomness": 0.0}
    else:
        h = max(0.001, hard)
        cv = []
        for i in range(21):
            d = i / 20
            rr = d * d
            v = 1 + rr * (1 - 1 / h) if rr <= h else h * (1 - rr) / (1 - h)
            cv.append([round(d, 3), round(max(0.0, min(1.0, v)), 4)])
        tip = {"kind": "auto", "shape": "circle", "profile": "soft", "fade": 1.0, "ratio": 1.0, "angle": 0,
               "density": 1.0, "randomness": 0.0, "curve": cv}
    # elipse: el lado largo va en el ángulo; con «dirección» sigue el trazo
    ratio = max(1.0, val("elliptical_dab_ratio", 0.5, 1.0))
    angle = 0.0
    if ratio > 1.01:
        tip["ratio"] = round(1 / ratio, 4)
        angle = val("elliptical_dab_angle", 0.5, 90.0, use_speed=False)
        if has("elliptical_dab_angle", "direction"):
            dyn["rotation"] = {"sensor": "direction", "strength": 1.0}
            # MyPaint mide la distancia entre estampas dentro de la elipse: si el trazo avanza por el lado
            # angosto (el lado largo cruza el trazo), las estampas van «ratio» veces más juntas
            off = abs(((angle - 90) + 90) % 180 - 90)  # 0 = el lado largo cruza el trazo
            k = math.cos(math.radians(off)) ** 2
            spacing = max(0.005, spacing / (k * ratio + (1 - k)))
    # dispersión: desplazamiento gaussiano en radios -> uniforme en diámetros con la misma desviación
    O = [max(0.0, val("offset_by_random", p, 0.0)) for p in P]
    scatter = None
    if max(O) > 0.01:
        scatter = {"amount": round(0.866 * max(O), 4), "x": True, "y": True}
        if max(O) - min(O) > 0.01:
            dyn["scatter"] = {"sensor": "pressure", "curve": [[round(p, 4), round(o / max(O), 4)] for p, o in zip(P, O)], "strength": 1.0}
    smudge = None
    if val("smudge", 0.5, 0.0) > 0.01:  # mezcla de MyPaint (libmypaint): se hace en capas de píxeles
        smudge = {"engine": "mypaint", "smudge": round(min(1.0, val("smudge", 0.5, 0.0)), 4),
                  "length": round(min(1.0, max(0.0, val("smudge_length", 0.5, 0.5))), 4),
                  "radius": round(math.exp(val("smudge_radius_log", 0.5, 0.0)), 4)}
        notes.append("la mezcla de MyPaint (smudge) solo mezcla en capas de píxeles; en capas de trazos pinta sin mezclar")
    if val("lock_alpha", 0.5, 0.0) > 0.5:
        notes.append("«bloquear alfa» de MyPaint no se usa")
    if val("colorize", 0.5, 0.0) > 0.5:
        notes.append("«colorear» de MyPaint no se usa")
    if val("offset_by_speed", 0.5, 0.0) > 0.01 or val("offset_x", 0.5, 0.0) or val("offset_y", 0.5, 0.0):
        notes.append("los desplazamientos por velocidad de MyPaint no se usan")
    if val("paint_mode", 0.5, 0.0) > 0.5:
        notes.append("modo pigmento de MyPaint: se pinta en modo normal")
    thumb = None
    if prev:
        try:
            th = Image.open(io.BytesIO(prev)).convert("RGBA")
            th.thumbnail((96, 96))
            thumb = _store_png(th)
        except Exception:
            pass
    return {"id": "m" + uuid.uuid4().hex[:10], "name": _nice(name), "group": "Importados", "source": "myb",
            "thumb": thumb, "notes": sorted(set(notes)), "tip": tip, "size": round(min(1000.0, size), 2),
            "spacing": round(spacing, 4), "autoSpacing": None, "opacity": 1.0, "flow": round(min(1.0, flow), 4),
            "angle": round(angle % 360, 2), "erase": val("eraser", 0.5, 0.0) > 0.5, "scatter": scatter,
            "dyn": dyn, "jitter": jitter, "texture": None, **({"smudge": smudge} if smudge else {})}


# ---------- Procreate (.brush / .brushset) ----------
# Brush.archive es un plist binario de NSKeyedArchiver; los ajustes están en $objects[1].
# Varios deslizadores de Procreate se guardan al cuadrado (el valor del deslizador es la raíz).
# modos de fusión de Procreate (el número que guarda) -> cómo se combinan las dos puntas de un pincel doble
PC_BLEND = {0: "normal", 1: "multiply", 2: "screen", 3: "add", 4: "lighten", 5: "exclusion", 6: "difference",
            7: "subtract", 8: "linear_burn", 9: "color_dodge", 10: "color_burn", 11: "overlay", 12: "hard_light",
            13: "color", 14: "luminosity", 15: "hue", 16: "saturation", 17: "soft_light", 19: "darken", 20: "hard_mix",
            21: "vivid_light", 22: "linear_light", 23: "pin_light", 24: "lighter_color", 25: "darker_color", 26: "divide"}
PROCREATE_PX = 300.0  # diámetro (px) de un pincel de Procreate al 100 % (Procreate depende de la pantalla: se aproxima)


def _noise(n, seed, octaves=5, base=4, persist=0.55):
    """Ruido fractal 0-1 (n×n, se repite en los bordes) para generar puntas y granos."""
    rng = np.random.default_rng(seed)
    out = np.zeros((n, n), np.float32)
    amp, tot, f = 1.0, 0.0, base
    for _ in range(octaves):
        g = rng.random((f, f)).astype(np.float32)
        g = np.concatenate([g, g[:1]], 0)
        g = np.concatenate([g, g[:, :1]], 1)
        up = np.asarray(Image.fromarray((g * 255).astype(np.uint8)).resize((n + n // f, n + n // f), Image.BICUBIC),
                        np.float32)[:n, :n] / 255
        out += up * amp
        tot += amp
        amp *= persist
        f *= 2
    out /= tot
    return (out - out.min()) / max(1e-6, out.max() - out.min())


def _pc_generated(kind, name):
    """Las puntas y granos «de serie» de Procreate vienen dentro de la app, no en el archivo. Se genera uno
    parecido según el nombre (esponja, carbón, caligrafía, papel…). Devuelve una imagen L (blanco = pinta) o None."""
    low = name.lower()
    seed = zlib.crc32(low.encode())  # siempre el mismo para el mismo nombre
    if kind == "grain":
        if "blank" in low:
            return None
        n = 512
        if any(w in low for w in ("paper", "pastel", "canvas", "cotton", "linen", "fabric")):
            v = _noise(n, seed, 3, 96, 0.8) * 0.75 + _noise(n, seed + 7, 3, 24, 0.6) * 0.25  # papel: grano fino y parejo
            v = np.clip((v - 0.5) * 2.6 + 0.6, 0, 1)
        elif any(w in low for w in ("charcoal", "chalk", "rough", "grit", "gravel")):
            v = _noise(n, seed, 3, 64, 0.75) * 0.65 + _noise(n, seed + 7, 4, 12, 0.6) * 0.35  # carbón / tiza
            v = np.clip((v - 0.45) * 3.2 + 0.5, 0, 1)
        elif any(w in low for w in ("grunge", "sponge", "splat", "spray", "noise", "dirt")):
            v = _noise(n, seed, 5, 4, 0.65)  # grunge: manchas grandes
            v = np.clip((v - 0.45) * 3.4 + 0.5, 0, 1)
        else:
            v = _noise(n, seed, 6, 8, 0.65)
            v = np.clip((v - 0.5) * 2.0 + 0.6, 0, 1)
        return Image.fromarray((v * 255).astype(np.uint8), "L")
    n = 256
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
    cx = cy = (n - 1) / 2
    dx, dy = (xx - cx) / (n / 2), (yy - cy) / (n / 2)
    r = np.sqrt(dx * dx + dy * dy)
    nz = _noise(n, seed, 6, 6, 0.6)
    if "calligraph" in low or "flat" in low:
        fine = _noise(n, seed + 3, 3, 48, 0.7)
        c45 = math.sqrt(0.5)  # punta plana en diagonal (como se sostiene una pluma de caligrafía)
        u, w = (dx - dy) * c45, (dx + dy) * c45
        m = ((u / 0.95) ** 2 + (w / (0.22 + (fine - 0.5) * 0.04)) ** 2 <= 1).astype(np.float32)
        m *= np.clip(0.75 + fine * 0.5, 0, 1)
    elif any(w in low for w in ("sponge", "splat", "grunge", "spray")):
        edge = 0.82 + (nz - 0.5) * 0.35  # esponja: mancha porosa de borde irregular
        m = (r <= edge).astype(np.float32) * (_noise(n, seed + 1, 5, 10, 0.6) > 0.46)
    elif any(w in low for w in ("charcoal", "chalk", "block", "pastel", "crayon")):
        sq = np.maximum(np.abs(dx), np.abs(dy) * 1.15)  # carbón / pastel: bloque con grano
        fine = _noise(n, seed + 2, 3, 48, 0.75)
        m = (sq <= 0.8 + (nz - 0.5) * 0.25).astype(np.float32) * np.clip((fine - 0.25) * 2.6, 0, 1)
    elif any(w in low for w in ("dab", "acrylic", "bristle", "oil", "paint", "gouache")):
        cols = np.random.default_rng(seed).random(n).astype(np.float32)  # pincel de cerdas: rayas a lo largo
        cols = np.convolve(cols, np.ones(3) / 3, "same")
        m = (((dx / 0.9) ** 2 + (dy / 0.75) ** 2) <= 1 + (nz - 0.5) * 0.5).astype(np.float32)
        m *= np.clip(0.45 + cols[None, :] * 0.9, 0, 1)
    else:
        return None
    return Image.fromarray((np.clip(m, 0, 1) * 255).astype(np.uint8), "L")


def _pc_settings(raw):
    import plistlib
    pl = plistlib.loads(raw)
    O = pl["$objects"]

    def res(v, depth=0):
        if depth > 6:
            return v
        if isinstance(v, plistlib.UID):
            v = O[v.data]
        if isinstance(v, dict):
            if "NS.objects" in v:
                return [res(x, depth + 1) for x in v["NS.objects"]]
            if "points" in v:
                return res(v["points"], depth + 1)
            if "NS.string" in v:
                return v["NS.string"]
        return v
    return {k: res(v) for k, v in O[1].items()}


def _pc_curve(pts, strength):
    """Curva de Procreate («{x, y}») con su fuerza: a fuerza s, el valor va de (1 - s) a 1 (como el deslizador)."""
    out = []
    for p in pts or []:
        m = re.match(r"\{\s*([-\d.e]+)\s*,\s*([-\d.e]+)\s*\}", str(p))
        if m:
            out.append((float(m.group(1)), float(m.group(2))))
    if not out:
        out = [(0.0, 0.0), (1.0, 1.0)]
    out.sort()
    s = max(0.0, min(1.0, strength))
    return [[round(x, 4), round(max(0.0, min(1.0, 1 - s + s * y)), 4)] for x, y in out]


def read_procreate(files, prefix, group):
    """files: {ruta dentro del zip: bytes}; prefix: carpeta del pincel ('' en un .brush suelto)."""
    g = lambda n: files.get(prefix + n)
    st = _pc_settings(g("Brush.archive"))
    num = lambda k, d=0.0: float(st[k]) if isinstance(st.get(k), (int, float)) and not isinstance(st.get(k), bool) else d
    flag = lambda k: st.get(k) is True
    notes = []
    name = st.get("name") if isinstance(st.get("name"), str) and st.get("name") != "$null" else (prefix.strip("/") or "Pincel")
    # punta: en Procreate lo blanco pinta (al revés que Krita); «shapeInverted» la da vuelta
    tip = None
    if g("Shape.png"):
        im = Image.open(io.BytesIO(g("Shape.png"))).convert("L")
        if flag("shapeInverted"):
            im = Image.eval(im, lambda v: 255 - v)
        tip = tip_from_images([(im, True)])
    elif isinstance(st.get("bundledShapePath"), str) and st["bundledShapePath"] != "$null":
        gen = _pc_generated("shape", st["bundledShapePath"])
        if gen is not None:
            if flag("shapeInverted"):
                gen = Image.eval(gen, lambda v: 255 - v)
            tip = tip_from_images([(gen, True)])
            notes.append(f"la punta de serie de Procreate «{st['bundledShapePath']}» no viene en el archivo: se usa una parecida generada")
        else:
            notes.append(f"la punta de serie de Procreate «{st['bundledShapePath']}» no viene en el archivo: se usa una redonda")
    if tip is None:
        tip = {"kind": "auto", "shape": "circle", "profile": "default", "fade": 0.1, "ratio": 1, "angle": 0,
               "density": 1, "randomness": 0}
    rnd_ = max(0.05, min(1.0, num("shapeRoundness", 1.0)))
    if rnd_ < 0.99:
        tip["ratio"] = round(rnd_, 4)
    # tamaño (el deslizador de Procreate guarda el cuadrado; el tamaño se limita a su mínimo y máximo)
    ps = num("paintSize", 0.1)
    mx, mn = num("maxSize", 1.0) or 1.0, num("minSize", 0.0)
    ps = max(mn, min(mx, ps))
    size = max(1.0, PROCREATE_PX * math.sqrt(max(0.0, ps)))
    # espaciado y cantidad de estampas por paso
    spacing = math.sqrt(max(0.0, num("plotSpacing", 0.01)))
    count = 1 + round(max(0.0, min(1.0, num("shapeCount", 0.0))) * 15)
    count_j = max(0.0, min(1.0, num("shapeCountJitter", 0.0)))
    if count > 1:  # varias estampas por paso = estampas más juntas
        spacing /= count * (1 - count_j / 2)
    spacing = max(0.004, min(3.0, spacing))
    dyn, jitter = {}, {}
    # presión y velocidad -> tamaño / opacidad
    for key, out in (("Size", "size"), ("Opacity", "opacity")):
        sens = []
        sp = num(f"dynamicsPressure{key}", 0.0)
        if sp > 0.001:
            sens.append({"sensor": "pressure", "curve": _pc_curve(st.get(f"dynamicsPressure{key}Curve"), sp)})
        sv = num(f"dynamicsSpeed{key}", 0.0)
        if abs(sv) > 0.001:
            a = min(1.0, abs(sv))
            sens.append({"sensor": "speed", "curve": [[0, round(1 - a, 4)], [1, 1]] if sv < 0 else [[0, 1], [1, round(1 - a, 4)]]})
        if sens:
            dyn[out] = dict(sens[0], strength=1.0) if len(sens) == 1 else {"sensor": "multi", "sensors": sens, "mode": "mul", "strength": 1.0}
    if num("dynamicsJitterSize") > 0.001:
        jitter["size"] = round(min(1.0, num("dynamicsJitterSize")), 4)
    if num("dynamicsJitterOpacity") > 0.001:
        jitter["opacity"] = round(min(1.0, num("dynamicsJitterOpacity")), 4)
    # afinado del comienzo y del final del trazo con lápiz (el final se aplica al levantar el lápiz, como Procreate)
    taper = {}
    t_size, t_op = num("pencilTaperSize", 1.0), num("pencilTaperOpacity", 0.0)
    for end, key in (("start", "pencilTaperStartLength"), ("end", "pencilTaperEndLength")):
        L = num(key)
        if L > 0.002 and (t_size > 0.01 or t_op > 0.01):
            taper[end] = {"length": round(max(2.0, L * 40 * size), 1), "size": round(min(1.0, t_size), 4),
                          "opacity": round(min(1.0, t_op), 4)}
    # giro: + sigue el trazo, − al revés, 0 fijo; «dispersión» de la forma = giro al azar
    rot = num("shapeRotation", 0.0)
    if abs(rot) > 0.01:
        dyn["rotation"] = {"sensor": "direction", "strength": round(rot, 4)}
    if num("shapeScatter") > 0.001:
        jitter["angle"] = round(min(1.0, num("shapeScatter") / 2), 4)
    if flag("shapeRandomise"):
        jitter["angle"] = 1.0
    angle = math.degrees(num("shapeAngle", 0.0))
    if flag("shapeFlipXJitter") or flag("shapeFlipYJitter"):
        dyn["mirror"] = {"sensor": "random", "h": flag("shapeFlipXJitter"), "v": flag("shapeFlipYJitter")}
    # desplazamiento lateral («jitter» del trazo)
    scatter = None
    pj = num("plotJitter", 0.0)
    if pj > 0.001:
        # calibrado con las vistas previas de Procreate: el trazo queda compacto aun con valores altos
        scatter = {"amount": round(math.sqrt(pj) * 0.1, 4), "x": True, "y": True}
    # grano (textura): lo blanco pinta, como en Krita
    texture = None
    gim = None
    if g("Grain.png"):
        gim = Image.open(io.BytesIO(g("Grain.png"))).convert("L")
    elif isinstance(st.get("bundledGrainPath"), str) and st["bundledGrainPath"] != "$null":
        gim = _pc_generated("grain", st["bundledGrainPath"])
        if gim is not None:
            notes.append(f"el grano de serie de Procreate «{st['bundledGrainPath']}» no viene en el archivo: se usa uno parecido generado")
    if gim is not None and num("grainDepth", 1.0) > 0.001:
        small = _fit(gim)
        k = gim.width / max(1, small.width)
        texture = {"url": _store_png(small), "scale": round(max(0.02, num("textureScale", 0.5)) * k, 4),
                   "strength": round(min(1.0, num("grainDepth", 1.0)), 4),
                   "brightness": round(num("textureBrightness", 0.0), 4),
                   "contrast": round(max(0.0, 1 + num("textureContrast", 0.0)), 4),
                   "invert": flag("textureInverted"), "randomOffset": flag("textureOffsetJitter"), "maxOffset": 512,
                   "stroke": True}  # Procreate pone el grano sobre el trazo ya armado
        if int(num("textureApplication", 0)) == 1:  # grano «en movimiento»: medido respecto del pincel y viaja con él
            texture["perSize"] = True
            texture["scale"] = round(max(0.02, num("textureScale", 0.5)) * 2, 4)
    # variaciones de color (por estampa y por trazo)
    cj = {k: round(min(1.0, num("dynamicsJitter" + n)), 4) for k, n in (
        ("h", "Hue"), ("s", "Saturation"), ("l", "Lightness"), ("d", "Darkness"), ("sh", "StrokeHue"),
        ("ss", "StrokeSaturation"), ("sl", "StrokeLightness"), ("sd", "StrokeDarkness")) if num("dynamicsJitter" + n) > 0.001}
    if cj:
        notes.append("las variaciones de color de Procreate se calculan parecido (Procreate no publica su fórmula)")
    # mezcla húmeda (Wet Mix): dilución, carga, ataque, arrastre, gradación y sangrado con la presión. Se activa
    # con dilución o sangrado; sin eso las demás perillas no hacen nada visible (p. ej. en las tizas)
    wet = None
    if num("dynamicsMix") > 0.001 or num("dynamicsPressureMix") > 0.001:
        wet = {"engine": "procreate", "dilution": round(num("dynamicsMix"), 4), "charge": round(num("dynamicsLoad"), 4),
               "attack": round(num("dynamicsWetAccumulation"), 4), "pull": round(num("dynamicsSmudgeAccumulation"), 4),
               "grade": round(num("dynamicsMixSoftening"), 4), "bleed": round(num("dynamicsPressureMix"), 4)}
        notes.append("mezcla húmeda de Procreate: se aproxima (Procreate no publica cómo la calcula) y solo mezcla en capas de píxeles")
    if int(num("extendedBlend", 0)) or int(num("blendMode", 0)):
        notes.append("el modo de fusión de Procreate se pinta en modo normal")
    if num("wetEdgesAmount") > 0.001 or num("burntEdgesAmount") > 0.001:
        notes.append("los bordes húmedos o quemados de Procreate no se usan")
    # pincel doble: la segunda punta (Sub01) se pinta aparte y se combina con la primera con su «modo de combinación»
    dual = None
    if files.get(prefix + "Sub01/Brush.archive"):
        try:
            sub = read_procreate(files, prefix + "Sub01/", group)
        except Exception as e:
            sub = None
            notes.append(f"pincel doble de Procreate: no se pudo leer la segunda punta ({e}); se usa solo la principal")
        if sub:
            mode = int(num("dualBlendMode", 0))
            op = PC_BLEND.get(mode, "normal")
            if mode not in PC_BLEND:
                notes.append(f"pincel doble de Procreate: el modo de combinación {mode} no se conoce, se combina normal")
            notes.append("pincel doble de Procreate: las dos puntas se combinan con su modo en tonos de gris (puede verse algo distinto que en Procreate)")
            notes += [f"segunda punta: {n}" for n in sub["notes"] if not n.startswith("segunda punta")]
            dual = {"op": op, "coeff": round(sub["size"] / max(0.01, size), 4),
                    "b": {k: sub[k] for k in ("tip", "size", "spacing", "opacity", "flow", "angle", "scatter", "dyn", "jitter",
                                              "texture", "taper", "colorJitter") if k in sub}}
    # ícono: la vista previa del trazo que guarda Procreate (blanco sobre negro -> negro sobre blanco)
    thumb = None
    if g("QuickLook/Thumbnail.png"):
        try:
            orig = Image.open(io.BytesIO(g("QuickLook/Thumbnail.png"))).convert("L")
            box = orig.point(lambda v: 255 if v > 12 else 0).getbbox()  # donde está el trazo
            th = Image.eval(orig.crop(box) if box else orig, lambda v: 255 - v)
            side = int(max(th.size) * 1.08) + 2
            sq = Image.new("L", (side, side), 255)
            sq.paste(th, ((side - th.width) // 2, (side - th.height) // 2))
            sq = sq.resize((96, 96), Image.LANCZOS)
            thumb = _store_png(sq.convert("RGBA"))
        except Exception:
            pass
    preview = math.sqrt(max(0.0, num("previewSize", 0.5) * mx))  # tamaño con que Procreate dibujó su vista previa
    return {"id": "p" + uuid.uuid4().hex[:10], "name": name, "group": group, "source": "procreate", "thumb": thumb,
            "pcPreview": round(preview, 4),
            "notes": sorted(set(notes)), "tip": tip, "size": round(min(1000.0, size), 2), "spacing": round(spacing, 4),
            "autoSpacing": None, "opacity": round(max(0.01, min(1.0, num("paintOpacity", 1.0))), 4), "flow": 1.0,
            "angle": round(angle, 2), "erase": False, "scatter": scatter, "dyn": dyn, "jitter": jitter,
            "texture": texture, **({"taper": taper} if taper else {}), **({"colorJitter": cj} if cj else {}),
            **({"dual": dual} if dual else {}), **({"smudge": wet} if wet else {})}


# ---------- GIMP .gbr / .gih ----------
def read_gbr(data, pos=0):
    """Devuelve (imagen, es_mascara, nombre, espaciado 0-1, posición siguiente)."""
    header_size, version = struct.unpack(">II", data[pos:pos + 8])
    if version == 1:
        width, height, nbytes = struct.unpack(">III", data[pos + 8:pos + 20])
        spacing, name_at = 25, pos + 20
    else:
        width, height, nbytes, magic, spacing = struct.unpack(">IIIII", data[pos + 8:pos + 28])
        if magic != 0x47494D50:  # "GIMP"
            raise ValueError("no es un pincel de GIMP")
        name_at = pos + 28
    name = data[name_at:pos + header_size].split(b"\0")[0].decode("utf-8", "replace")
    start = pos + header_size
    size = width * height * nbytes
    raw = data[start:start + size]
    if len(raw) < size or width <= 0 or height <= 0:
        raise ValueError("pincel incompleto")
    if nbytes == 1:
        im, is_alpha = Image.frombytes("L", (width, height), raw), True
    elif nbytes == 4:
        im, is_alpha = Image.frombytes("RGBA", (width, height), raw), False
    else:
        raise ValueError(f"pincel con {nbytes} bytes por píxel")
    return im, is_alpha, name, min(10.0, spacing / 100.0), start + size


GIH_SEL = {"incremental": "incremental", "random": "random", "angular": "angular", "pressure": "pressure",
           "velocity": "incremental", "constant": "constant", "tiltx": "random", "tilty": "random"}


def read_gih(data):
    """Pincel animado de GIMP: varias puntas. Devuelve (imágenes, nombre, espaciado, selección)."""
    nl1 = data.index(b"\n")
    nl2 = data.index(b"\n", nl1 + 1)
    name = data[:nl1].decode("utf-8", "replace").strip()
    params = data[nl1 + 1:nl2].decode("latin-1").split()
    ncells = int(params[0]) if params and params[0].isdigit() else 1
    sel = "incremental"
    for p in params[1:]:
        if p.startswith("sel0:"):
            sel = GIH_SEL.get(p[5:].lower(), "incremental")
    pos, ims, spacing = nl2 + 1, [], 0.25
    for _ in range(max(1, ncells)):
        if pos >= len(data):
            break
        im, is_alpha, _n, spacing, pos = read_gbr(data, pos)
        ims.append((im, is_alpha))
    return ims, name, spacing, sel


# ---------- Photoshop .abr (puntas de imagen) ----------
def _rle_rows(data, pos, height, width):
    lens = struct.unpack(">" + "H" * height, data[pos:pos + 2 * height])
    pos += 2 * height
    out = bytearray()
    for n in lens:
        end, row = pos + n, bytearray()
        while pos < end:
            c = data[pos]
            pos += 1
            if c >= 128:
                c -= 256
            if c < 0:
                if c == -128:
                    continue
                row += bytes([data[pos]]) * (1 - c)
                pos += 1
            else:
                row += data[pos:pos + c + 1]
                pos += c + 1
        out += row[:width].ljust(width, b"\0")
    return bytes(out), pos


def _abr_image(data, pos, compression, top, left, bottom, right, depth):
    w, h = right - left, bottom - top
    if w <= 0 or h <= 0 or w > 8000 or h > 8000 or depth not in (8, 16):
        return None
    bpp = depth // 8
    if compression:
        raw, _ = _rle_rows(data, pos, h, w * bpp)
    else:
        raw = data[pos:pos + w * h * bpp]
    if depth == 16:
        raw = bytes(np.frombuffer(raw, ">u2").astype(np.uint16) >> 8)
    if len(raw) < w * h:
        return None
    return Image.frombytes("L", (w, h), raw[:w * h])


def read_abr(data):
    """Devuelve la lista de puntas (imágenes en escala de grises: el valor es la opacidad)."""
    version = struct.unpack(">h", data[0:2])[0]
    out = []
    if version in (1, 2):
        count = struct.unpack(">h", data[2:4])[0]
        pos = 4
        for _ in range(count):
            btype, size = struct.unpack(">hi", data[pos:pos + 6])
            pos += 6
            nxt = pos + size
            if btype == 2:
                p = pos + 6
                if version == 2:
                    n = struct.unpack(">i", data[p:p + 4])[0]
                    p += 4 + 2 * n
                p += 9
                top, left, bottom, right = struct.unpack(">iiii", data[p:p + 16])
                depth = struct.unpack(">h", data[p + 16:p + 18])[0]
                comp = data[p + 18]
                im = _abr_image(data, p + 19, comp, top, left, bottom, right, depth)
                if im is not None:
                    out.append(im)
            pos = nxt
        return out
    if version in (6, 7, 10):
        sub = struct.unpack(">h", data[2:4])[0]
        pos = 4
        while pos + 12 <= len(data):
            tag, key = data[pos:pos + 4], data[pos + 4:pos + 8]
            if tag != b"8BIM":
                break
            size = struct.unpack(">I", data[pos + 8:pos + 12])[0]
            pos += 12
            end = pos + size
            if key == b"samp":
                p = pos
                while p + 4 <= end:
                    bsize = struct.unpack(">I", data[p:p + 4])[0]
                    p += 4
                    nxt = p + bsize + (-bsize % 4)
                    q = p + 37 + (10 if sub == 1 else 264)
                    try:
                        top, left, bottom, right = struct.unpack(">iiii", data[q:q + 16])
                        depth = struct.unpack(">h", data[q + 16:q + 18])[0]
                        im = _abr_image(data, q + 19, data[q + 18], top, left, bottom, right, depth)
                        if im is not None:
                            out.append(im)
                    except Exception:
                        pass
                    p = nxt
                break
            pos = end + (size % 2)
        return out
    raise ValueError(f"versión de ABR no soportada ({version})")


# ---------- Krita .kpp ----------
def _curve(txt):
    """'0,0;0.5,0.8;1,1;' -> [[0,0],[0.5,0.8],[1,1]]"""
    pts = []
    for part in (txt or "").split(";"):
        if "," in part:
            try:
                x, y = part.split(",")[:2]
                pts.append([round(float(x), 4), round(float(y), 4)])
            except ValueError:
                pass
    return sorted(pts) or [[0, 0], [1, 1]]


SENSORS = {"pressure": "pressure", "drawingangle": "direction", "fuzzy": "random", "fuzzydab": "random",
           "fuzzystroke": "strokeRandom", "fade": "fade", "distance": "fade", "time": "fade", "speed": "speed",
           "ascension": "direction", "declination": "tilt", "xtilt": "tilt", "ytilt": "tilt",
           "tiltdirection": "direction", "tiltelevation": "tilt", "rotation": "none",
           "tangentialpressure": "pressure", "perspective": "none", "totalstrokelength": "fade"}


def _sensors(txt, use_curve=True, common=None):
    """Lee los sensores de una opción (presión, velocidad, dirección, azar…). Una opción puede tener varios
    (Krita los combina, por defecto multiplicando). Devuelve una lista; vacía si no hay ninguno que el editor
    sepa manejar. common: curva común (Krita 5, «usar la misma curva»)."""
    if not txt or "<" not in txt:
        return []
    txt = re.sub(r"<!DOCTYPE[^>]*>", "", txt)
    try:
        root = ET.fromstring(txt.strip())
    except ET.ParseError:
        return []
    nodes = [root] if root.get("id") != "sensorslist" else list(root)
    out = []
    for n in nodes:
        kind = SENSORS.get((n.get("id") or "").lower())
        if not kind or kind == "none":
            continue
        c = n.find("curve")
        if not use_curve:
            curve = [[0, 0], [1, 1]]
        elif common is not None:
            curve = _curve(common)
        else:
            curve = _curve(c.text if c is not None else "")
        s = {"sensor": kind, "curve": curve}
        if kind == "fade":
            try:
                s["length"] = float(n.get("length") or 1000)
            except ValueError:
                s["length"] = 1000
        out.append(s)
    return out


# ---------- lectura exacta de Krita (pinceles «kv 2», ver brushk.js) ----------
K_SENSOR_IDS = {"pressure", "pressurein", "tangentialpressure", "drawingangle", "xtilt", "ytilt", "ascension",
                "declination", "rotation", "fuzzy", "fuzzystroke", "speed", "fade", "distance", "time", "perspective"}
K_LENGTH_DEFAULT = {"fade": 1000, "distance": 30, "time": 30}


def _curve_k(txt):
    """'0,0;0.5,0.8,is_corner;1,1;' -> [[0,0],[0.5,0.8,1],[1,1]] (con la marca de esquina de Krita)."""
    pts = []
    for part in (txt or "").split(";"):
        bits = part.split(",")
        if len(bits) >= 2:
            try:
                q = [round(float(bits[0]), 4), round(float(bits[1]), 4)]
            except ValueError:
                continue
            if "is_corner" in bits[2:]:
                q.append(1)
            pts.append(q)
    return sorted(pts) or [[0, 0], [1, 1]]


def _sensors_k(txt):
    """Sensores de una opción tal como los lee Krita 5 (KisKritaSensorPack::read). Devuelve (lista, curva común)."""
    if not txt or "<" not in txt:
        return [], None
    try:
        root = ET.fromstring(re.sub(r"<!DOCTYPE[^>]*>", "", txt).strip())
    except ET.ParseError:
        return [], None
    nodes = [root] if root.get("id") != "sensorslist" else [n for n in root if n.tag == "ChildSensor"]
    out, last_curve = [], None
    for n in nodes:
        sid = (n.get("id") or "").lower()
        if sid not in K_SENSOR_IDS:
            continue
        c = n.find("curve")
        sn = {"sensor": sid, "curve": _curve_k(c.text if c is not None else "0,0;1,1;")}
        last_curve = sn["curve"]
        if sid in K_LENGTH_DEFAULT:
            tag = "duration" if sid == "time" else "length"
            sn["length"] = _f(n.get(tag), K_LENGTH_DEFAULT[sid])
            sn["periodic"] = n.get("periodic") == "1"
        if sid == "drawingangle":
            sn["offset"] = _f(n.get("angleOffset"), 0)
            sn["locked"] = n.get("lockedAngleMode") == "1"
            if n.get("fanCornersEnabled") == "1" and not sn["locked"]:  # abanico en las esquinas (solo en el giro)
                sn["fan"] = _f(n.get("fanCornersStep"), 30)
        out.append(sn)
    return out, last_curve


def _kopt(ps, opt, rng=(0.0, 1.0), checkable=True, notes=None):
    """Una opción con curva de Krita (Tamaño, Opacidad…): None si está apagada."""
    if not checkable:
        if ps.get("Pressure" + opt) == "false":
            pass  # Opacidad y Flujo no se pueden apagar en Krita
    elif ps.get("Pressure" + opt) != "true":
        return None
    sdef = ps.get(opt + "Sensor") or ""
    lst, common = _sensors_k(sdef)
    if not lst:
        lst = [{"sensor": "pressure", "curve": [[0, 0], [1, 1]]}]  # Krita: al menos la presión
    if "curve" not in sdef:  # formato muy viejo: curva aparte
        common = _curve_k(ps.get("Curve" + opt)) if ps.get("Custom" + opt) == "true" else [[0, 0], [1, 1]]
        for sn in lst:
            sn["curve"] = common
    if ps.get(opt + "UseSameCurve", "true") != "false":
        cc = ps.get(opt + "commonCurve")
        common = _curve_k(cc) if cc else (common or [[0, 0], [1, 1]])
        for sn in lst:
            sn["curve"] = common
    d = {"strength": round(_f(ps.get(opt + "Value"), rng[1]), 4), "min": rng[0], "max": rng[1],
         "mode": {"0": "mul", "1": "add", "2": "max", "3": "min", "4": "diff"}.get(ps.get(opt + "curveMode", "0"), "mul")}
    if ps.get(opt + "UseCurve") == "false":
        d["useCurve"] = False
    if len(lst) == 1:
        d.update(lst[0])
    else:
        d["sensor"] = "multi"
        d["sensors"] = lst
    return d


def _k_tip(ps, res, notes):
    """Punta, tamaño, espaciado y ángulo de «brush_definition» (del pincel o del de máscara)."""
    tip, size, spacing, auto_sp, angle = None, 20.0, 0.1, None, 0.0
    bd = ps.get("brush_definition") or ""
    if bd.strip().startswith("<"):
        b = ET.fromstring(bd.strip())
        btype = b.get("type")
        spacing = _f(b.get("spacing"), 0.1)
        if b.get("useAutoSpacing") == "1":
            auto_sp = _f(b.get("autoSpacingCoeff"), 1.0)
        # Krita mide el ángulo al revés que el lienzo (positivo = antihorario)
        angle = -math.degrees(_f(b.get("angle"), 0.0))
        if btype == "auto_brush":
            mg = b.find("MaskGenerator")
            mg = mg if mg is not None else ET.Element("x")
            size = _f(mg.get("diameter"), 20)
            prof = mg.get("id") or "default"
            fade = (_f(mg.get("hfade"), 0) + _f(mg.get("vfade"), 0)) / 2
            tip = {"kind": "auto", "shape": "rect" if mg.get("type") == "rect" else "circle",
                   "profile": prof if prof in ("default", "gauss", "soft") else "default",
                   "fade": round(fade, 4), "ratio": round(_f(mg.get("ratio"), 1.0), 4), "angle": 0,
                   "density": round(_f(b.get("density"), 1.0), 4), "randomness": round(_f(b.get("randomness"), 0.0), 4)}
            if prof == "soft" and mg.get("softness_curve"):
                tip["curve"] = _curve(mg.get("softness_curve"))
            if _f(mg.get("spikes"), 2) > 2:
                tip["star"] = int(_f(mg.get("spikes"), 2))  # puntas en estrella (KisMaskGenerator::fixRotation)
        elif btype in ("gbr_brush", "png_brush", "abr_brush", "svg_brush", "kis_text_brush"):
            fname = (b.get("filename") or "").split("/")[-1]
            scale = _f(b.get("scale"), 1.0)
            app = b.get("brushApplication")
            if app is None:
                if b.get("ColorAsMask") == "1":
                    app = "2" if b.get("preserveLightness") == "1" else "0"
                elif b.get("ColorAsMask") == "0":
                    app = "1"
            mode = {"0": "mask", "1": None, "2": "light", "3": "light"}.get(app)
            if app == "3":
                notes.append("punta con degradado: se usa con «conservar luminosidad»")
            mid = _f(b.get("AdjustmentMidPoint"), 127) / 255
            raw = res.get(fname.lower())
            if raw is None:
                notes.append(f"falta la punta «{fname}»: impórtala en un .bundle o junto al .kpp")
            else:
                try:
                    tip = _tip_from_file(fname, raw, notes, mode, scale, mid)
                except Exception as e:
                    notes.append(f"la punta «{fname}» no se pudo leer ({e})")
                if tip:
                    try:  # tamaño = lado mayor de la punta original por la escala del preset (como Krita)
                        if fname.lower().endswith(".gih"):
                            ow = max(max(i.size) for i, _a in read_gih(raw)[0])
                        elif fname.lower().endswith(".gbr"):
                            ow = max(read_gbr(raw)[0].size)
                        elif fname.lower().endswith(".svg"):
                            ow = max(read_svg(raw).size)
                        else:
                            ow = max(Image.open(io.BytesIO(raw)).size)
                    except Exception:
                        ow = max(tip["w"], tip["h"])
                    size = max(1.0, ow * scale)
        else:
            notes.append(f"punta de tipo «{btype}» no soportada (se usa una redonda)")
    if tip is None:
        tip = {"kind": "auto", "shape": "circle", "profile": "default", "fade": 0.1, "ratio": 1, "angle": 0,
               "density": 1, "randomness": 0}
    return tip, size, spacing, auto_sp, angle


def _k_dyn(ps, notes):
    """Todas las opciones con curva que el motor sabe usar."""
    d = {}
    for opt, key, rng, chk in (("Size", "size", (0, 1), True), ("Opacity", "opacity", (0, 1), False),
                               ("Flow", "flow", (0, 1), False), ("Rotation", "rotation", (0, 1), True),
                               ("Scatter", "scatter", (0, 5), True), ("Ratio", "ratio", (0, 1), True),
                               ("Mirror", "mirror", (0, 1), True), ("Spacing", "spacing", (0, 1), True),
                               ("Softness", "softness", (0.1, 1), True), ("Sharpness", "sharpness", (0, 1), True),
                               ("Darken", "darken", (0, 1), True), ("Mix", "mix", (0, 1), True),
                               ("h", "hue", (0, 1), True), ("s", "sat", (0, 1), True), ("v", "val", (0, 1), True)):
        v = _kopt(ps, opt, rng, chk)
        if v:
            d[key] = v
    if "scatter" in d and ps.get("Scattering/Amount") and not ps.get("ScatterValue"):
        d["scatter"]["strength"] = round(_f(ps.get("Scattering/Amount"), 1), 4)  # formato viejo
    if "sharpness" in d and ps.get("Sharpness/factor") and not ps.get("SharpnessValue"):
        d["sharpness"]["strength"] = round(_f(ps.get("Sharpness/factor"), 1), 4)
    if "mirror" in d:
        d["mirror"]["h"] = ps.get("HorizontalMirrorEnabled") == "true"
        d["mirror"]["v"] = ps.get("VerticalMirrorEnabled") == "true"
    if ps.get("PressureLightnessStrength") == "true":
        notes.append("la fuerza de la luminosidad de la punta no se usa")
    return d


def _k_extras(ps, notes):
    """Modo de pintura, aerógrafo, nitidez, origen del color."""
    out = {"paintMode": "buildup" if ps.get("PaintOpAction", "2") == "1" else "wash"}
    on = ps.get("PaintOpSettings/isAirbrushing") or ps.get("AirbrushOption/isAirbrushing")
    if on == "true":
        out["airbrush"] = {"rate": _f(ps.get("PaintOpSettings/rate") or ps.get("AirbrushOption/rate"), 20.0),
                           "ignoreSpacing": ps.get("PaintOpSettings/ignoreSpacing") == "true"}
    if ps.get("PressureSharpness") == "true":
        soft = ps.get("Sharpness/softness")
        out["sharp"] = {"align": ps.get("Sharpness/alignoutline") == "true",
                        "softness": int(_f(soft, 0)) if soft is not None else int(_f(ps.get("Sharpness/factor"), 0) * 100)}
    src = ps.get("ColorSource/Type", "plain")
    if src in ("gradient", "uniform_random", "total_random"):
        out["colorSource"] = src
        if src == "gradient":
            notes.append("origen del color «degradado»: se usa del color principal al de fondo")
        if src == "total_random":
            notes.append("color al azar por píxel: se usa un color al azar por estampa")
    elif src in ("pattern", "lockedpattern"):
        notes.append("origen del color «patrón»: se pinta con el color del pincel")
    return out


def _f(v, d=0.0):
    try:
        return float(v)
    except (TypeError, ValueError):
        return d


def _decode_maybe_twice(b64):
    raw = base64.b64decode(b64)
    if raw[:4] != b"\x89PNG":
        try:
            raw2 = base64.b64decode(raw)
            if raw2[:4] == b"\x89PNG":
                return raw2
        except Exception:
            pass
    return raw


ENGINES = {"paintbrush": None, "roundmarker": None, "colorsmudge": None,
           "spraybrush": "aerosol de partículas (se aproxima con dispersión)", "hairybrush": "cerdas",
           "sketchbrush": None, "deformbrush": "deformar", "duplicate": None, "filter": None,
           "particlebrush": "partículas", "curvebrush": "curvas", "gridbrush": "cuadrícula",
           "experimentbrush": "experimental", "hatchingbrush": None, "tangentnormal": "mapa normal",
           "dynabrush": "dinámico", "chalkbrush": "tiza", "mypaintbrush": "MyPaint", "sumibrush": "sumi"}


def _tip_from_file(fname, raw, notes, mode, scale, mid=None):
    low = fname.lower()
    if low.endswith(".gbr"):
        im, is_alpha, _n, _sp, _ = read_gbr(raw)
        return tip_from_images([(im, is_alpha)], mode, mid=mid)
    if low.endswith(".gih"):
        ims, _n, _sp, sel = read_gih(raw)
        return tip_from_images(ims, mode, sel, mid=mid)
    if low.endswith((".png", ".jpg", ".jpeg", ".bmp", ".webp", ".tif", ".tiff")):
        return tip_from_images([(Image.open(io.BytesIO(raw)), False)], mode, mid=mid)
    if low.endswith(".svg"):
        return tip_from_images([(read_svg(raw), False)], "mask" if mode in (None, "mask") else mode, mid=mid)
    if low.endswith(".abr"):
        ims = read_abr(raw)
        if ims:
            return tip_from_images([(ims[0], True)], mode)
    notes.append(f"la punta «{fname}» no se pudo leer (se usa una redonda)")
    return None


class _Res(dict):
    """Recursos de un pincel (puntas, texturas). Si el paquete no trae uno, se busca en los demás paquetes
    importados (como Krita, que busca entre todos los recursos instalados)."""
    _index = None

    def get(self, key, default=None):
        if key in self:
            return self[key]
        raw = _other_resource(key)
        if raw is not None:
            self[key] = raw
            return raw
        return default


_RES_INDEX = {"stamp": None, "map": {}}


def _other_resource(name):
    if not SOURCES or not SOURCES.exists():
        return None
    files = sorted(f for f in SOURCES.iterdir() if f.suffix.lower() in (".bundle", ".zip"))
    stamp = tuple((f.name, f.stat().st_size) for f in files)
    if _RES_INDEX["stamp"] != stamp:  # se arma una vez (y otra si cambian los paquetes guardados)
        mp = {}
        for f in files:
            try:
                with zipfile.ZipFile(f) as z:
                    for n in z.namelist():
                        if n.startswith(("brushes/", "patterns/")) or "/brushes/" in n or "/patterns/" in n:
                            mp.setdefault(n.split("/")[-1].lower(), (f, n))
            except (zipfile.BadZipFile, OSError):
                continue
        _RES_INDEX.update(stamp=stamp, map=mp)
    hit = _RES_INDEX["map"].get(name)
    if not hit:
        return None
    try:
        with zipfile.ZipFile(hit[0]) as z:
            return z.read(hit[1])
    except (zipfile.BadZipFile, OSError, KeyError):
        return None


# modos de mezcla de Krita que se pintan igual aquí (los del lienzo del navegador, y «parallel» calculado aparte)
K_BLEND = {"multiply", "screen", "overlay", "darken", "lighten", "dodge", "burn", "hard_light", "soft_light",
           "soft_light_svg", "difference", "exclusion", "hue", "saturation", "color", "luminosity", "add",
           "linear_dodge", "parallel"}


def _k_smudge(ps, notes):
    """Mezcla de color de Krita (KisColorSmudgeOp): largo de la mezcla, cuánto color pone y radio de la mezcla."""
    new = ps.get("SmudgeRateUseNewEngine") == "true"
    rate = _kopt(ps, "SmudgeRate")
    color = _kopt(ps, "ColorRate")
    radius = _kopt(ps, "SmudgeRadius", (0.0, 1.0 if new else 3.0))
    if radius and int(_f(ps.get("SmudgeRadiusVersion"), 1)) < 2:  # versiones viejas lo guardaban en %
        radius["strength"] = round(radius["strength"] / 100.0, 4)
    if radius:
        radius["strength"] = min(radius["strength"], radius["max"])
    bd = ps.get("brush_definition") or ""
    app = re.search(r'brushApplication="(\d)"', bd)
    app = int(app.group(1)) if app else (1 if 'ColorAsMask="0"' in bd else 0)
    if app == 2 or ps.get("PressurePaintThickness") == "true":
        notes.append("mezcla de color de Krita con grosor de pintura (relieve): se mezcla sin el relieve")
    if ps.get("MergedPaint") == "true":
        notes.append("mezcla de color «superpuesta» (toma el color de todas las capas): aquí se toma solo de la capa")
    notes.append("la mezcla de color solo mezcla en capas de píxeles; en capas de trazos pinta sin mezclar")
    return {"engine": "new" if new else "legacy", "dull": ps.get("SmudgeRateMode") == "1",
            "smearAlpha": ps.get("SmudgeRateSmearAlpha", "true") != "false",
            "overlay": ps.get("MergedPaint") == "true", "stamp": app in (1, 3),
            "maxRate": round(_f(ps.get("SmudgeRateValue"), 0.5), 4),
            "rate": rate, "color": color, "radius": radius}


def read_kpp(data, resources, group, notes_extra=()):
    """resources: {nombre de archivo (en minúsculas): bytes} con las puntas y texturas del bundle.
    Se lee como Krita 5 (ver brushk.js, «kv 2»)."""
    im = Image.open(io.BytesIO(data))
    im.load()
    text = getattr(im, "text", {}) or {}
    xml = text.get("preset")
    if not xml:
        raise ValueError("no tiene la configuración del pincel")
    # Krita a veces guarda valores binarios dentro del XML (p. ej. Texture/Pattern/PatternMD5): esos caracteres
    # no son válidos en XML y Krita los ignora; aquí se quitan para poder leerlo
    xml = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff\ud800-\udfff]", "", str(xml))
    root = ET.fromstring(xml)
    name = root.get("name") or "Pincel"
    engine = root.get("paintopid") or "paintbrush"
    res = _Res(resources)
    rs = root.find("resources")  # Krita 5: recursos incrustados
    if rs is not None:
        for r in rs.findall("resource"):
            fn = (r.get("filename") or r.get("name") or "").split("/")[-1].lower()
            try:
                res.setdefault(fn, _decode_maybe_twice((r.text or "").strip()))
            except Exception:
                pass
    ps = {p.get("name"): (p.text or "") for p in root.findall("param")}
    notes = list(notes_extra)
    if ENGINES.get(engine, "?") is not None:
        notes.append("motor de Krita «%s» (%s): se aproxima" % (engine, ENGINES.get(engine) or "otro"))

    tip, size, spacing, auto_sp, angle = _k_tip(ps, res, notes)
    comp = ps.get("CompositeOp", "normal")
    erase = ps.get("EraserMode") == "true" or comp in ("erase", "clear")
    blend = None
    if engine in ("filter", "duplicate"):
        pass  # el filtro y el clon ponen su resultado tal cual («copy»)
    elif comp in K_BLEND:
        blend = comp
    elif comp not in ("normal", "erase", "clear", "copy", "over"):
        notes.append(f"modo de mezcla «{comp}»: se pinta en modo normal")
    d = _k_dyn(ps, notes)
    scatter = None
    if "scatter" in d:
        scatter = {"amount": d["scatter"]["strength"],
                   "x": ps.get("Scattering/AxisX", "true") == "true", "y": ps.get("Scattering/AxisY", "true") == "true"}
    extras = _k_extras(ps, notes)
    if engine == "colorsmudge":
        extras["smudge"] = _k_smudge(ps, notes)
        if blend and blend not in ("parallel", "darken", "multiply"):
            notes.append(f"mezcla de color con el modo «{blend}»: el color del pincel se suma en modo normal")
    elif engine == "sketchbrush":  # boceto (KisSketchPaintOp, del proyecto Harmony): líneas a los puntos ya pintados
        b = lambda k, dv: ps.get("Sketch/" + k, dv) == "true"
        extras["sketch"] = {"probability": round(_f(ps.get("Sketch/probability"), 0.5), 4),
                            "offset": round(_f(ps.get("Sketch/offset"), 30), 4),
                            "lineWidth": max(1, int(_f(ps.get("Sketch/lineWidth"), 1))),
                            "simple": b("simpleMode", "false"), "connect": b("makeConnection", "true"),
                            "magnet": b("magnetify", "true"), "randomRGB": b("randomRGB", "false"),
                            "randomOpacity": b("randomOpacity", "false"), "distDensity": b("distanceDensity", "true"),
                            "distOpacity": b("distanceOpacity", "false"), "aa": b("antiAliasing", "false")}
        for opt, key in (("Line width", "lineWidth"), ("Offset scale", "offsetScale"), ("Density", "density")):
            v = _kopt(ps, opt)
            if v:
                d[key] = v
        if not extras["sketch"]["aa"]:
            notes.append("boceto sin suavizado: las líneas se dibujan suavizadas")
    elif engine == "hatchingbrush":  # tramado (KisHatchingPaintOp): la punta recorta líneas paralelas fijas en la imagen
        style = "none"
        for k, v in (("perpendicular", "perp"), ("minusthenplus", "minusplus"), ("plusthenminus", "plusminus"),
                     ("moirepattern", "moire")):
            if ps.get("Hatching/bool_" + k) == "true":
                style = v
        extras["hatch"] = {"angle": round(_f(ps.get("Hatching/angle"), -60), 4),
                           "sep": round(_f(ps.get("Hatching/separation"), 6), 4),
                           "intervals": int(_f(ps.get("Hatching/separationintervals"), 2)),
                           "thick": round(_f(ps.get("Hatching/thickness"), 1), 4),
                           "ox": round(_f(ps.get("Hatching/origin_x"), 50), 4), "oy": round(_f(ps.get("Hatching/origin_y"), 50), 4),
                           "style": style, "subpixel": ps.get("Hatching/bool_subpixelprecision", "true") == "true"}
        for opt, key in (("Angle", "hAngle"), ("Crosshatching", "cross"), ("Separation", "sep"), ("Thickness", "thick")):
            v = _kopt(ps, opt)
            if v:
                d[key] = v
        if ps.get("Hatching/bool_opaquebackground") == "true":
            notes.append("tramado con fondo opaco: se pinta sin el fondo")
    elif engine == "filter":
        fid = ps.get("Filter/id", "blur")
        kind = {"gaussian blur": "gaussian", "blur": "blur", "unsharp": "unsharp"}.get(fid)
        if not kind:
            kind = "blur"
            notes.append(f"filtro «{fid}»: se usa desenfocar")
        extras["smudge"] = {"engine": "filter", "filter": kind, "radius": 5.0 if kind != "unsharp" else 1.0, "amount": 0.5}
        notes.append("los pinceles de filtro solo funcionan en capas de píxeles (con los valores de fábrica del filtro)")
    elif engine == "duplicate":
        extras["smudge"] = {"engine": "clone", "move": ps.get("Duplicateop/MoveSourcePoint", "true") != "false"}
        if ps.get("Duplicateop/Healing") == "true":
            notes.append("clonar con «sanar» (healing): se clona sin sanar")
        if ps.get("Duplicateop/CloneFromProjection") == "true":
            notes.append("clonar desde la imagen entera: se clona desde la capa")
        notes.append("clonar solo funciona en capas de píxeles: Ctrl+clic marca de dónde se copia")
    if blend:
        extras["blend"] = blend

    texture = None
    if ps.get("Texture/Pattern/Enabled") == "true":
        raw = None
        if ps.get("Texture/Pattern/Pattern"):
            try:
                raw = _decode_maybe_twice(ps["Texture/Pattern/Pattern"])
            except Exception:
                raw = None
        if raw is None:
            pn = (ps.get("Texture/Pattern/PatternFileName") or ps.get("Texture/Pattern/Name") or "").replace("\\", "/")
            raw = res.get(pn.split("/")[-1].lower())
        if raw:
            try:
                pim = Image.open(io.BytesIO(raw)).convert("L")
                small = _fit(pim)  # si se achicó para guardarla, la escala se agranda igual (mismo tamaño en el lienzo)
                k = pim.width / max(1, small.width)
                texture = {"url": _store_png(small), "scale": round(_f(ps.get("Texture/Pattern/Scale"), 1) * k, 4),
                           "strength": round(_f(ps.get("Texture/Pattern/Strength"), 1), 4),
                           "brightness": round(_f(ps.get("Texture/Pattern/Brightness"), 0), 4),
                           "contrast": round(_f(ps.get("Texture/Pattern/Contrast"), 1), 4),
                           "invert": ps.get("Texture/Pattern/Invert") == "true",
                           "randomOffset": ps.get("Texture/Pattern/isRandomOffsetX") == "true",
                           "maxOffset": int(_f(ps.get("Texture/Pattern/MaximumOffsetX"), 256))}
                ts = _kopt(ps, "Texture/Strength/") or _kopt(ps, "Texture/Strength")
                if ts:
                    texture["dyn"] = ts
            except Exception as e:
                notes.append(f"la textura no se pudo leer ({e})")
        else:
            notes.append("falta la textura del pincel (va sin textura)")

    # pincel de máscara (el «pincel doble» de Krita): un segundo pincel que recorta al principal
    mask = None
    if ps.get("MaskingBrush/Enabled") == "true":
        mps = {k[len("MaskingBrush/Preset/"):]: v for k, v in ps.items() if k.startswith("MaskingBrush/Preset/")}
        mnotes = []
        mtip, msize, msp, mauto, mang = _k_tip(mps, res, mnotes)
        mscat = None
        md = _k_dyn(mps, mnotes)
        if "scatter" in md:
            mscat = {"amount": md["scatter"]["strength"], "x": mps.get("Scattering/AxisX", "true") == "true",
                     "y": mps.get("Scattering/AxisY", "true") == "true"}
        mask = {"op": ps.get("MaskingBrush/MaskingCompositeOp", "multiply"),
                "useMaster": ps.get("MaskingBrush/UseMasterSize", "true") != "false",
                "coeff": round(_f(ps.get("MaskingBrush/MasterSizeCoeff"), 1.0), 4),
                "b": {"kv": 2, "tip": mtip, "size": round(msize, 2), "spacing": round(msp, 4), "autoSpacing": mauto,
                      "angle": round(mang, 2), "dyn": md, "scatter": mscat, "jitter": {},
                      "opacity": round(min(1.0, _f(mps.get("OpacityValue"), 1)), 4),
                      "flow": round(min(1.0, _f(mps.get("FlowValue"), 1)), 4)}}
        if mask["op"] not in ("multiply", "darken", "subtract", "linear_dodge", "linear_burn", "hard_mix_softer_photoshop",
                              "hard_mix_photoshop", "overlay", "dodge", "burn"):
            notes.append(f"pincel de máscara con la mezcla «{mask['op']}»: se usa «multiplicar»")
        notes += [f"(máscara) {n}" for n in mnotes]

    thumb = None
    try:
        th = im.convert("RGBA")
        th.thumbnail((96, 96))
        thumb = _store_png(th)
    except Exception:
        pass
    out = {"id": "k" + uuid.uuid4().hex[:10], "name": _nice(name), "group": group, "source": "kpp", "kv": 2,
           "thumb": thumb, "notes": notes, "tip": tip, "size": round(size, 2), "spacing": round(spacing, 4),
           "autoSpacing": auto_sp, "opacity": round(min(1.0, _f(ps.get("OpacityValue"), 1)), 4),
           "flow": round(min(1.0, _f(ps.get("FlowValue"), 1)), 4), "angle": round(angle, 2), "erase": erase,
           "scatter": scatter, "dyn": d, "texture": texture, **extras}
    if mask:
        out["mask"] = mask
    return out


def _nice(name):
    """'a)_Eraser_Circle' -> 'a) Eraser Circle' (como lo muestra Krita)"""
    return name.replace("_", " ").strip() or "Pincel"


def _tip_preset(name, group, source, tip, spacing=0.1):
    size = max(tip.get("w", 20), tip.get("h", 20))
    return {"id": "t" + uuid.uuid4().hex[:10], "name": name, "group": group, "source": source, "thumb": None,
            "notes": [], "tip": tip, "size": float(min(size, 200)), "spacing": round(max(0.02, spacing), 4),
            "autoSpacing": None, "opacity": 1.0, "flow": 1.0, "angle": 0.0, "erase": False, "scatter": None,
            "dyn": {"size": {"sensor": "pressure", "curve": [[0, 0.3], [1, 1]], "strength": 1}}, "texture": None}


# ---------- importación ----------
def import_file(filename, data, extra=None):
    """Devuelve (pinceles nuevos, avisos). extra: {nombre de archivo: bytes} subidos junto con este
    (p. ej. el <nombre>_prev.png de un .myb)."""
    low = filename.lower()
    stem = Path(filename).stem
    out, warn = [], []
    if low.endswith((".brushset", ".brush")):
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            files = {n: z.read(n) for n in z.namelist() if not n.endswith("/")}
        import plistlib
        if "brushset.plist" in files:
            meta = plistlib.loads(files["brushset.plist"])
            group = str(meta.get("name") or stem).strip() or stem
            folders = [str(u) for u in meta.get("brushes") or []]
        else:
            group, folders = "Procreate", [""]
        for u in folders:
            pre = u + "/" if u else ""
            if pre + "Brush.archive" not in files:
                continue
            try:
                out.append(read_procreate(files, pre, group))
            except Exception as e:
                warn.append(f"{u or stem}: {e}")
        if not out and not warn:
            raise ValueError("no se encontraron pinceles de Procreate en el archivo")
        return out, warn
    if low.endswith(".bundle") or (low.endswith(".zip") and zipfile.is_zipfile(io.BytesIO(data))):
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            group = stem.replace("_", " ")
            try:
                meta = z.read("meta.xml").decode("utf-8", "replace")
                m = re.search(r"<meta:title>(.*?)</meta:title>", meta) or re.search(r"<dc:title>(.*?)</dc:title>", meta)
                if m and m.group(1).strip():
                    group = m.group(1).strip()
            except KeyError:
                pass
            res, kpps, tips = {}, [], []
            for n in z.namelist():
                if n.endswith("/"):
                    continue
                base = n.split("/")[-1]
                if n.lower().endswith((".kpp", ".myb")):
                    kpps.append(n)
                elif n.startswith(("brushes/", "patterns/")) or "/brushes/" in n or "/patterns/" in n:
                    res[base.lower()] = z.read(n)
                    if "brushes/" in n:
                        tips.append(n)
            names = set(z.namelist())
            mtags = _manifest_tags(z)
            for n in sorted(kpps):
                try:
                    if n.lower().endswith(".myb"):
                        pv = n[:-4] + "_prev.png"
                        b = read_myb(z.read(n), Path(n).stem, z.read(pv) if pv in names else None)
                        b["group"] = group
                    else:
                        b = read_kpp(z.read(n), res, group)
                    if mtags.get(n):
                        b["tags"] = mtags[n]  # las etiquetas del paquete (Krita las muestra igual)
                    out.append(b)
                except Exception as e:
                    warn.append(f"{n.split('/')[-1]}: {e}")
            if not kpps:  # bundle solo de puntas
                for n in sorted(tips):
                    try:
                        out.extend(import_file(n.split("/")[-1], z.read(n))[0])
                    except Exception as e:
                        warn.append(f"{n.split('/')[-1]}: {e}")
                for b in out:
                    b["group"] = group
            if not out and not warn:
                kinds = sorted({n.split("/")[0] for n in z.namelist() if "/" in n and not n.startswith("META-INF")})
                raise ValueError("este bundle no trae pinceles" + (f" (trae: {', '.join(kinds)})" if kinds else ""))
        return out, warn
    if low.endswith(".kpp"):
        return [read_kpp(data, {}, "Importados")], warn
    if low.endswith(".gbr"):
        im, is_alpha, name, spacing, _ = read_gbr(data)
        return [_tip_preset(name or stem, "Importados", "gbr", tip_from_images([(im, is_alpha)]), spacing)], warn
    if low.endswith(".gih"):
        ims, name, spacing, sel = read_gih(data)
        return [_tip_preset(name or stem, "Importados", "gih", tip_from_images(ims, None, sel), spacing)], warn
    if low.endswith(".abr"):
        ims = read_abr(data)
        if not ims:
            raise ValueError("no se encontraron puntas de imagen en el .abr")
        for i, im in enumerate(ims, 1):
            out.append(_tip_preset(f"{stem} {i}", stem, "abr", tip_from_images([(im, True)]), 0.15))
        return out, warn
    if low.endswith((".png", ".jpg", ".jpeg", ".webp", ".bmp")):
        return [_tip_preset(stem, "Importados", "imagen", tip_from_images([(Image.open(io.BytesIO(data)), False)]), 0.15)], warn
    if low.endswith(".svg"):
        return [_tip_preset(stem, "Importados", "svg", tip_from_images([(read_svg(data), False)], "mask"), 0.1)], warn
    if low.endswith(".myb"):
        prev = (extra or {}).get(stem + "_prev.png")
        return [read_myb(data, stem, prev)], warn
    raise ValueError("formato no reconocido")


# originales importados (para «Reimportar» con la conversión nueva)
def save_source(fname, data):
    SOURCES.mkdir(parents=True, exist_ok=True)
    safe = re.sub(r"[^\w.()\- ]+", "_", Path(fname).name)[-120:] or "pincel"
    name = hashlib.sha1(data).hexdigest()[:16] + "__" + safe
    f = SOURCES / name
    if not f.exists():
        f.write_bytes(data)
    return name


def read_source(name):
    f = SOURCES / Path(name).name
    return (f.read_bytes(), name.split("__", 1)[-1]) if f.is_file() else (None, None)


def resources_in_use(items):
    used = set()
    for b in items:
        t = b.get("tip") or {}
        used.update(u.split("/")[-1] for u in t.get("frames") or [])
        if b.get("texture"):
            used.add(b["texture"]["url"].split("/")[-1])
        if b.get("thumb"):
            used.add(b["thumb"].split("/")[-1])
        if (b.get("mask") or {}).get("b"):  # pincel de máscara (pincel doble de Krita)
            used |= resources_in_use([b["mask"]["b"]])
        if (b.get("dual") or {}).get("b"):  # segunda punta de un pincel doble de Procreate
            used |= resources_in_use([b["dual"]["b"]])
    return used
