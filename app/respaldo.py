"""Versiones anteriores, papelera, archivos .yoti y copias automáticas.

Versiones: <capítulo>/versiones/datos.json.gz tiene cada página distinta una sola vez (textos, trazos, capas y qué archivos
usa) y, por versión, la lista de páginas que la forman: una versión con una página cambiada ocupa solo esa página. Los archivos (páginas, parches, píxeles) no se copian: nunca se reescriben con el mismo nombre, así
que basta con no borrarlos. Cuando el programa deja de usar uno, discard() lo pasa a versiones/archivos/, y gc() lo
borra de verdad cuando ninguna versión ni nada de la papelera lo necesita.

Papelera: data/papelera/<id>.json (qué es) y, si es un capítulo, data/papelera/<id>/ (su carpeta entera).

.yoti: un zip con yoti.json, c1/ c2/… (un capítulo cada uno), marcas/, fuentes/ y pinceles/. Lo puede haber hecho otra
persona: al abrirlo solo se aceptan nombres conocidos y se limpia lo que después se muestra en pantalla.
"""
import contextlib
import gzip
import hashlib
import json
import os
import re
import shutil
import threading
import time
import uuid
import zipfile
from pathlib import Path

from fastapi import Body, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from PIL import Image
from starlette.background import BackgroundTask

S = None  # el módulo server (ver init)
VLOCK = threading.RLock()
AUTO_EVERY = 600        # segundos entre versiones automáticas
TRASH_DAYS = 30
VERSION_DAYS = 30
BEFORE_KEEP = 10        # versiones «antes de…» que quedan
MAX_SIZE = 100 << 20     # lo que pueden ocupar las versiones de un capítulo
OLD_LABELS = {"Antes de recortar una página", "Antes de deshacer un recorte", "Antes de separar una página"}  # ya no se guardan
RESTORE = "Antes de volver a otra versión"
GC_GRACE = 2 * 86400    # lo que ya nadie usa se guarda igual este tiempo (para deshacer)
SUBS = ("pages", "patches", "raster", "recortes")
_LAST = {}              # capítulo -> hora de la última versión automática
_VID = re.compile(r"^[0-9]{8}-[0-9]{6}-[0-9a-f]{4}$")
_TID = re.compile(r"^t[0-9a-f]{12}$")
_PATCH = re.compile(r"/data/projects/[\w-]+/patches/([\w][\w.-]*)")
_TIP = re.compile(r"/data/brushes/tips/([0-9a-f]{8,40}\.png)")
_MARK = re.compile(r"/data/marcas/([0-9a-f]{12}\.png)")


def _log(what, e):
    print(f"  [respaldo] {what}: {type(e).__name__}: {e}")


# ---------- archivos que usa cada página ----------
def find(d, rel):
    """Un archivo del capítulo, esté en uso o guardado para las versiones (None si no está)."""
    for f in (d / rel, d / "versiones" / "archivos" / rel):
        if f.is_file():
            return f
    return None


def page_refs(d, p):
    out = set()
    for _ in range(50):  # la página y, si está recortada, las de antes de cada recorte
        if p.get("file"):
            out.add("pages/" + p["file"])
        st = p.get("state") or {}
        out |= {"patches/" + n for n in _PATCH.findall(json.dumps(st))}
        out |= {"raster/" + n for n in S._raster_refs(p.get("id"), st)}
        rel = f"recortes/{p.get('id')}.json"
        f = find(d, rel)
        if not f:
            break
        out.add(rel)
        before = S._read_json(f, None)
        if not isinstance(before, dict) or not before.get("id"):
            break
        p = before
    return out


def refs(d, pages):
    out = set()
    for p in pages:
        out |= page_refs(d, p)
    return out


def discard(d, f):
    """En vez de borrar un archivo del capítulo: se guarda por si lo usa una versión, la papelera o «Deshacer»."""
    try:
        rel = f.relative_to(d)
        dst = d / "versiones" / "archivos" / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        S._retry(lambda: f.replace(dst), tries=6)
        os.utime(dst)
    except FileNotFoundError:
        pass
    except OSError as e:
        _log(f"no se pudo guardar {f.name}", e)


def bring_back(d, rels):
    """Devuelve a su lugar los archivos guardados. Devuelve cuántos ya no están."""
    lost = 0
    for rel in rels:
        live, old = d / rel, d / "versiones" / "archivos" / rel
        if live.is_file():
            continue
        if not old.is_file():
            lost += 1
            continue
        live.parent.mkdir(parents=True, exist_ok=True)
        S._retry(lambda: old.replace(live))
    return lost


# ---------- versiones ----------
# datos: {"versiones": [{id, t, label, kind, hash, pages, texts, ids: [clave de cada página]}], "paginas": {clave: {p, f}}}
def _dumps(x):
    return json.dumps(x, ensure_ascii=False, sort_keys=True)


def _sha(t):
    return hashlib.sha1(t.encode("utf-8")).hexdigest()[:24]


def _add(d, data, pages, **meta):
    """Suma una versión: guarda solo las páginas que ninguna otra tiene iguales."""
    ids = []
    for p in pages:
        k = _sha(_dumps(p))
        if k not in data["paginas"]:
            data["paginas"][k] = {"p": p, "f": sorted(page_refs(d, p))}
        ids.append(k)
    v = {**meta, "hash": _sha("".join(ids)), "pages": len(pages), "ids": ids,
         "texts": sum(1 for p in pages for b in (p.get("state") or {}).get("bubbles") or []
                      if isinstance(b, dict) and b.get("mode") != "box" and str(b.get("text") or "").strip())}
    data["versiones"].append(v)
    return v


def _old_files(d):
    return [f for f in sorted((d / "versiones").glob("*.json.gz")) if _VID.match(f.name[:-8])]


def _open(d):
    """Las versiones del capítulo. Las del formato anterior (un archivo por versión, con todas las páginas) se pasan a este."""
    data, f = {"versiones": [], "paginas": {}}, d / "versiones" / "datos.json.gz"
    if f.is_file():
        data = json.loads(gzip.decompress(S._retry(f.read_bytes)))
    old = _old_files(d)
    if old:
        have = {v["id"] for v in data["versiones"]}
        for g in old:
            try:
                x = json.loads(gzip.decompress(S._retry(g.read_bytes)))
            except (OSError, ValueError, EOFError) as e:
                _log(f"versión dañada {g.name}", e)
                continue
            if x["id"] not in have:
                _add(d, data, x["pages"], id=x["id"], t=x["t"], label=x.get("label", ""), kind=x.get("kind", "auto"))
        data["versiones"].sort(key=lambda v: v["t"])
        _save(d, data)
        for g in old:
            with contextlib.suppress(OSError):
                g.unlink()
    return data


def _save(d, data):
    used = {k for v in data["versiones"] for k in v["ids"]}
    data["paginas"] = {k: x for k, x in data["paginas"].items() if k in used}
    f = d / "versiones" / "datos.json.gz"
    f.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(data, ensure_ascii=False)
    tmp = f.with_suffix(".tmp")
    tmp.write_bytes(gzip.compress(raw.encode("utf-8"), 6))
    S._replace(tmp, f)
    # aparte y sin comprimir: las puntas de pincel que usan, para que no se borren (ver _prune_tips en server.py)
    S._write_json(d / "versiones" / "indice.json", {"puntas": ["brushes/tips/" + t for t in sorted(set(_TIP.findall(raw)))]})


def _files(data):
    return {n for x in data["paginas"].values() for n in x["f"]}


def _pages_of(data, v):
    return [data["paginas"][k]["p"] for k in v["ids"]]


def _day(t):
    return time.strftime("%Y%m%d", time.localtime(t))


def _thin(data):
    """Qué versiones quedan: las automáticas de las últimas 24 horas y la última de cada día anterior, hasta VERSION_DAYS;
    las BEFORE_KEEP últimas «antes de…»; y todas las guardadas a mano."""
    idx = data["versiones"]
    now, last, keep = time.time(), {}, set()
    for v in idx:
        if v["kind"] == "auto":
            last[_day(v["t"])] = v["id"]
    n = 0
    for v in reversed(idx):
        age = now - v["t"]
        if v["kind"] == "manual":
            keep.add(v["id"])
        elif v["kind"] == "antes":
            if v["label"] not in OLD_LABELS and n < BEFORE_KEEP and age < VERSION_DAYS * 86400:
                keep.add(v["id"])
                n += 1
        elif age < 86400 or (age < VERSION_DAYS * 86400 and last[_day(v["t"])] == v["id"]):
            keep.add(v["id"])
    good = [v for v in idx if v["label"] not in OLD_LABELS]
    if good:  # la más nueva queda siempre, aunque el capítulo lleve meses sin tocarse
        keep.add(good[-1]["id"])
    data["versiones"] = [v for v in idx if v["id"] in keep]
    return len(keep) != len(idx)


def _size(d):
    n = 0
    for f in (d / "versiones").rglob("*") if (d / "versiones").is_dir() else []:
        with contextlib.suppress(OSError):
            n += f.stat().st_size if f.is_file() else 0
    return n


def _trim(pid, d):
    """Si las versiones pasan de MAX_SIZE, borra las automáticas y «antes de…» más viejas. No toca las guardadas a mano,
    la última de cada día ni la más nueva. (Llamar con S.LOCK y VLOCK tomados.)"""
    if _size(d) <= MAX_SIZE:
        return
    data = _open(d)
    _gc(pid, d, data, 3600)
    last = {_day(v["t"]): v["id"] for v in data["versiones"]}
    for v in [v for v in data["versiones"] if v["kind"] != "manual" and v["id"] not in last.values()]:
        if _size(d) <= MAX_SIZE:
            break
        data["versiones"].remove(v)
        _save(d, data)
        _gc(pid, d, data, 3600)


def snapshot(pid, d, pages, label="", kind="auto", t=None):
    """Guarda cómo están las páginas. Si es igual a la última versión, no la repite (solo le pone el nombre)."""
    if not pages:
        return None
    now = time.time()
    with VLOCK:
        try:
            data = _open(d)
        except (ValueError, KeyError, TypeError, EOFError, gzip.BadGzipFile) as e:  # dañado: se aparta y se empieza de nuevo
            _log("versiones dañadas", e)
            f = d / "versiones" / "datos.json.gz"
            S._replace(f, f.with_name(f"danado-{int(now)}.gz"))
            data = _open(d)
        idx = data["versiones"]
        h = _sha("".join(_sha(_dumps(p)) for p in pages))
        if idx and idx[-1]["hash"] == h:
            v = idx[-1]
            rank = {"auto": 0, "antes": 1, "manual": 2}
            if label and rank[kind] >= rank.get(v["kind"], 0):
                v.update(label=label, kind=kind, t=now)
                _save(d, data)
            return v
        if kind == "antes" and label != RESTORE:  # la misma acción repetida: vale la de antes de la primera
            for v in idx:
                if v["kind"] == "antes" and v["label"] == label and now - v["t"] < AUTO_EVERY:
                    return v
        t = min(t or now, now)
        if idx:
            t = max(t, idx[-1]["t"])
        vid = time.strftime("%Y%m%d-%H%M%S", time.localtime(now)) + "-" + uuid.uuid4().hex[:4]
        v = _add(d, data, pages, id=vid, t=t, label=label, kind=kind)
        _thin(data)
        _save(d, data)
        try:
            _trim(pid, d)
        except Exception as e:
            _log("no se pudo reducir el espacio de las versiones", e)
        return v


def autosave(pid, d, old, mtime):
    """Lo llama save_index antes de escribir: cada AUTO_EVERY guarda lo que había. Nunca impide guardar."""
    try:
        if pid not in _LAST:  # recién abierto el programa: cuenta desde la última que haya
            _LAST[pid] = max((v["t"] for v in _open(d)["versiones"] if v["kind"] == "auto"), default=0)
        if not old or time.time() - _LAST.get(pid, 0) < AUTO_EVERY:
            return
        _LAST[pid] = time.time()
        snapshot(pid, d, old, t=mtime)
    except Exception as e:
        _LAST[pid] = time.time()
        _log("no se pudo guardar la versión automática", e)


def before(label):
    """Una versión del capítulo del pedido justo antes de algo grande (llamar con S.LOCK tomado)."""
    try:
        snapshot(S.current_project(), S.proj_dir(), S.load_index(), label, "antes")
    except Exception as e:
        _log("no se pudo guardar la versión", e)


def _gc(pid, d, data, grace):
    store = d / "versiones" / "archivos"
    if not store.is_dir():
        return
    used = _files(data)
    for t in _trash_items():
        if t.get("project") == pid:
            used |= set(t.get("files") or [])
    old = time.time() - grace
    for f in store.rglob("*"):
        with contextlib.suppress(OSError):
            if f.is_file() and f.relative_to(store).as_posix() not in used and f.stat().st_mtime <= old:
                f.unlink()


def gc(pid, d):
    """Borra de verdad lo guardado que ya no necesita nadie. Si las versiones no se pueden leer, no borra nada."""
    if not (d / "versiones").is_dir():
        return
    with S.LOCK, VLOCK:
        data = _open(d)
        if _thin(data):
            _save(d, data)
        _gc(pid, d, data, GC_GRACE)
        _trim(pid, d)


# ---------- papelera ----------
def _bin():
    return S.DATA / "papelera"


def _trash_items():
    out = []
    for f in _bin().glob("t*.json") if _bin().is_dir() else []:
        x = S._read_json(f, None)
        if isinstance(x, dict) and _TID.match(str(x.get("id", ""))):
            out.append(x)
    return sorted(out, key=lambda x: -x.get("t", 0))


def _put_trash(kind, title, **data):
    _bin().mkdir(parents=True, exist_ok=True)
    x = {"id": "t" + uuid.uuid4().hex[:12], "kind": kind, "title": title, "t": time.time(), **data}
    S._write_json(_bin() / f"{x['id']}.json", x)
    return x


def trash_pages(gone):
    """gone: [(posición, página)]. Los archivos los descarta quien llama (quedan guardados mientras esté aquí)."""
    pid, d = S.current_project(), S.proj_dir()
    n = [p.get("name") or "" for _, p in gone]
    _put_trash("paginas", n[0] if len(n) == 1 else f"{n[0]} … {n[-1]}", project=pid, where=_label(d),
               n=len(n), pages=[{"at": i, "page": p} for i, p in gone], files=sorted(refs(d, [p for _, p in gone])))


def _label(d):
    m = S._read_json(d / "project.json", {})
    ser = S.get_series(m.get("series"))
    return (f"{ser['name']} · " if ser else "") + S._chapter_label(m)


def trash_chapter(pid, d):
    """Pasa la carpeta del capítulo a la papelera. Si algo la tiene abierta, avisa y no toca nada."""
    m = S._read_json(d / "project.json", {})
    x = _put_trash("capitulo", _label(d), project=pid, series=S.get_series(m.get("series")), n=len(S._read_json(d / "pages.json", [])))
    try:
        S._retry(lambda: d.rename(_bin() / x["id"]), tries=12)
    except OSError as e:
        (_bin() / f"{x['id']}.json").unlink(missing_ok=True)
        _log(f"no se pudo mover {d}", e)
        raise HTTPException(409, "No se pudo borrar: algo está usando sus archivos. Espera unos segundos e inténtalo de nuevo.")
    _LAST.pop(pid, None)
    with S._DIRS_LOCK:
        S._DIRS.pop(pid, None)
    S._rmdir_empty(d.parent)


def _purge(x):
    folder, f = _bin() / x["id"], _bin() / f"{x['id']}.json"
    if folder.is_dir():
        shutil.rmtree(folder, ignore_errors=True)
        if folder.is_dir():
            return False
    f.unlink(missing_ok=True)
    if x.get("kind") == "paginas":  # sus archivos: los que tampoco usa el capítulo, ninguna versión ni otra cosa de la papelera
        d = S.project_dir(x.get("project"))
        if d is not None:
            with S.LOCK, VLOCK:
                used = refs(d, S._read_json(d / "pages.json", [])) | _files(_open(d))
                for t in _trash_items():
                    if t.get("project") == x["project"]:
                        used |= set(t.get("files") or [])
                for rel in x.get("files") or []:
                    if rel not in used:
                        with contextlib.suppress(OSError):
                            (d / "versiones" / "archivos" / rel).unlink()
    return True


def _put_series(item, sid=None):
    """La serie de un capítulo recuperado o abierto: la misma si está, la del mismo nombre, o se crea. Devuelve su id."""
    if not isinstance(item, dict) or not item.get("name"):
        return None
    with S.LOCK:
        items = S.list_series()
        hit = next((x for x in items if x.get("id") == item.get("id")), None) \
            or next((x for x in items if str(x.get("name", "")).strip().lower() == str(item["name"]).strip().lower()), None)
        if hit:
            if not str(hit.get("glossary") or "").strip() and str(item.get("glossary") or "").strip():
                hit["glossary"] = item["glossary"]
                S.save_series(items)
            return hit["id"]
        items.append(item)
        S.save_series(items)
        return item["id"]


@contextlib.contextmanager
def _as_project(pid):
    tok = S._REQ_PROJECT.set(pid)
    try:
        yield
    finally:
        S._REQ_PROJECT.reset(tok)


# ---------- archivos .yoti ----------
YOTI = 1
_ENTRY = re.compile(r"^(?:c\d{1,4}/(?:project\.json|pages\.json|pages/[\w][\w.-]*|patches/[\w][\w.-]*|raster/[\w][\w.-]*|recortes/[\w-]+\.json)"
                    r"|marcas/[0-9a-f]{12}\.png|pinceles/[0-9a-f]{8,40}\.png|fuentes/[^/\\:*?\"<>|\x00-\x1f]+)$")
_FREE = {"text", "orig", "name", "t", "glossary", "label", "note"}  # lo que escribe la persona: puede llevar cualquier signo
YOTI_MAX = 40 << 30


def _strings(v):
    if isinstance(v, str):
        yield v
    elif isinstance(v, dict):
        for x in v.values():
            yield from _strings(x)
    elif isinstance(v, list):
        for x in v:
            yield from _strings(x)


def _fonts_used(pages):
    out = set()
    for p in pages:
        for b in (p.get("state") or {}).get("bubbles") or []:
            if isinstance(b, dict):
                out.add(b.get("font"))
                r = b.get("rich")
                for q in (r.get("r") if isinstance(r, dict) else None) or []:
                    if isinstance(q, list) and len(q) > 2 and isinstance(q[2], dict):
                        out.add(q[2].get("f"))
    return {f for f in out if isinstance(f, str) and f}


def write_yoti(out, pids, kind="chapter"):
    """Arma el archivo en `out` (primero como .tmp: nunca queda uno a medias). Devuelve cuántos capítulos lleva."""
    tmp = out.with_name(out.name + ".tmp")
    own = {f["family"]: f["file"] for f in S.list_fonts()}
    head, extra, lost = {"formato": YOTI, "programa": "YotiCraft", "tipo": kind, "creado": time.time(), "capitulos": []}, {}, 0
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED, allowZip64=True) as z:
            for i, pid in enumerate(pids, 1):
                d = S.project_dir(pid)
                if d is None:
                    continue
                with S.LOCK:  # el estado de un mismo momento; los archivos que usa no cambian
                    pages, meta = S._read_json(d / "pages.json", []), S._read_json(d / "project.json", {})
                    files = sorted(refs(d, pages))
                raw = json.dumps(pages, ensure_ascii=False)
                fonts = _fonts_used(pages)
                head["capitulos"].append({"carpeta": f"c{i}", "id": pid, "nombre": S._chapter_label(meta), "paginas": len(pages),
                                          "serie": S.get_series(meta.get("series")), "fuentes": sorted(fonts)})
                z.writestr(f"c{i}/project.json", json.dumps(meta, ensure_ascii=False), zipfile.ZIP_DEFLATED)
                z.writestr(f"c{i}/pages.json", raw, zipfile.ZIP_DEFLATED)
                for rel in files:
                    f = find(d, rel)
                    if f is None:
                        lost += 1
                        continue
                    if rel.startswith("recortes/"):
                        raw += f.read_text("utf-8")
                    S._retry(lambda: z.write(f, f"c{i}/{rel}"))
                for n in _MARK.findall(raw):
                    extra[f"marcas/{n}"] = S.MARKS / n
                for n in _TIP.findall(raw):
                    extra[f"pinceles/{n}"] = S.brushes.TIPS / n
                for n in fonts & set(own):
                    extra[f"fuentes/{own[n]}"] = S.FONTS / own[n]
            for name, f in extra.items():
                if f.is_file():
                    z.write(f, name)
            z.writestr("yoti.json", json.dumps(head, ensure_ascii=False, indent=1), zipfile.ZIP_DEFLATED)
        S._replace(tmp, out)
    finally:
        tmp.unlink(missing_ok=True)
    if lost:
        print(f"  [respaldo] {out.name}: faltaban {lost} archivos en el disco")
    return len(head["capitulos"])


def _sanitize(v, pid, key=""):
    """Datos de un archivo que pudo hacer otra persona: las direcciones quedan apuntando a este capítulo (o vacías), y
    lo que no es texto escrito por alguien no puede llevar signos de HTML."""
    if isinstance(v, dict):
        return {str(k)[:60]: _sanitize(x, pid, k) for k, x in v.items() if not re.search(r'[<>"]', str(k))}
    if isinstance(v, list):
        return [_sanitize(x, pid, key) for x in v]
    if not isinstance(v, str) or key in _FREE:
        return v
    v = re.sub(r"^/data/projects/[\w-]+/", f"/data/projects/{pid}/", v)
    if re.search(r'[<>"]', v):
        return ""
    if re.match(r"^\s*(?:/|\\|[a-zA-Z][\w+.-]*:)", v) and not re.match(
            rf"^(?:/data/(?:projects/{pid}/patches|marcas|brushes/tips)/[\w][\w.-]*(?:\?[\w=&.-]*)?|data:image/(?:png|webp|jpeg);base64,[\w+/=]*)$", v):
        return "" if re.match(r"^\s*(?:/|\\|https?:|javascript:|data:|file:|blob:)", v, re.I) else v
    return v


def _clean_page(p, pid):
    p = _sanitize(p, pid)
    if not isinstance(p, dict) or not S._SAFE_ID.match(str(p.get("id", ""))) or not re.match(r"^[\w][\w.-]*$", str(p.get("file", ""))) \
            or Path(p["file"]).suffix.lower() not in S.IMG_EXT:
        raise HTTPException(400, "El archivo .yoti está dañado: tiene una página que no se puede leer")
    st = p.get("state")
    if not isinstance(st, dict):
        st = p["state"] = {}
    st["bubbles"] = [b for b in st.get("bubbles") or [] if isinstance(b, dict) and S._SAFE_ID.match(str(b.get("id", "")))]
    st["strokes"] = [x for x in st.get("strokes") or [] if isinstance(x, dict)]
    p["w"], p["h"] = int(p.get("w") or 0), int(p.get("h") or 0)
    p["name"] = str(p.get("name") or "")[:200]
    p["status"] = p.get("status") if p.get("status") in ("pending", "detected", "done", "err", "empty") else "pending"
    return p


def read_yoti(src):
    """Abre un .yoti: cada capítulo como uno nuevo (nunca pisa los que hay). Devuelve lo creado."""
    try:
        z = zipfile.ZipFile(src)
        head = json.loads(z.read("yoti.json"))
        chaps = head["capitulos"]
        assert isinstance(chaps, list)
    except Exception:
        raise HTTPException(400, "No es un archivo .yoti, o está dañado")
    made, done = [], []
    with z:
        if int(head.get("formato") or 0) > YOTI:
            raise HTTPException(400, "Este archivo se hizo con una versión más nueva de YotiCraft: actualiza el programa para abrirlo")
        infos = {i.filename: i for i in z.infolist() if _ENTRY.match(i.filename) and ".." not in i.filename}
        total = sum(i.file_size for i in infos.values())
        if total > YOTI_MAX or total > shutil.disk_usage(S.DATA).free - (500 << 20):
            raise HTTPException(400, "No hay espacio suficiente en el disco para abrir este archivo")

        def put(name, dst):
            dst.parent.mkdir(parents=True, exist_ok=True)
            tmp = dst.with_name(dst.name + ".tmp")
            with z.open(infos[name]) as a, tmp.open("wb") as b:
                shutil.copyfileobj(a, b, 1 << 20)
            S._replace(tmp, dst)

        def jread(name):
            return json.loads(z.read(infos[name]))
        try:
            for c in chaps[:2000]:
                S._check_cancel()
                k = str(c.get("carpeta"))
                if f"{k}/project.json" not in infos or f"{k}/pages.json" not in infos:
                    raise HTTPException(400, "El archivo .yoti está incompleto")
                meta, ser = jread(f"{k}/project.json"), c.get("serie")
                sid = None
                if isinstance(ser, dict) and ser.get("name"):
                    ok = S._SAFE_ID.match(str(ser.get("id", "")))
                    sid = _put_series({"id": ser["id"] if ok else "s" + uuid.uuid4().hex[:8], "name": str(ser["name"])[:200],
                                       "type": ser.get("type") if ser.get("type") in S.SERIES_TYPES else "serie",
                                       "glossary": str(ser.get("glossary") or ""), "created": time.time(),
                                       "reading": ser.get("reading") if ser.get("reading") in ("rtl", "ltr") else ""})
                name, chapter = str(meta.get("name") or "")[:200], str(meta.get("chapter") or "")[:40]
                same = {S._chapter_label(p) for p in S.list_projects() if (p.get("series") or None) == sid}
                base, n = "" if name == "Proyecto nuevo" else name, 2
                while S._chapter_label({"name": name, "chapter": chapter}) in same:  # ya está: el que se abre queda como copia
                    name, n = f"{base} (copia)".strip() if n == 2 else f"{base} (copia {n - 1})".strip(), n + 1
                pid = S.create_project(name, sid, chapter)
                made.append(pid)
                d = S.project_dir(pid)
                raw = jread(f"{k}/pages.json")
                pages = [_clean_page(p, pid) for p in raw] if isinstance(raw, list) else []
                for fn in infos:
                    sub = fn.split("/")
                    if sub[0] != k or len(sub) != 3:
                        continue
                    ext = Path(fn).suffix.lower()
                    if sub[1] == "recortes":
                        f = d / sub[1] / sub[2]
                        f.parent.mkdir(parents=True, exist_ok=True)
                        f.write_text(json.dumps(_clean_page(jread(fn), pid), ensure_ascii=False), "utf-8")
                    elif ext in S.IMG_EXT and (sub[1] == "pages" or ext in (".png", ".webp")):
                        put(fn, d / sub[1] / sub[2])
                for p in pages:
                    try:
                        with Image.open(d / "pages" / p["file"]) as im:
                            p["w"], p["h"] = im.size
                    except Exception:
                        raise HTTPException(400, f"Al archivo .yoti le falta la imagen de «{p['name']}», o está dañada")
                m = S._read_json(d / "project.json", {})
                m["glossary"] = str(meta.get("glossary") or "")
                m["reading"] = meta.get("reading") if meta.get("reading") in ("rtl", "ltr") else ""
                S._write_json(d / "project.json", m)
                S._write_json(d / "pages.json", pages)
                done.append({"id": pid, "pages": len(pages), "name": S._chapter_label(m), "series": sid,
                             "fonts": [str(f)[:120] for f in c.get("fuentes") or [] if isinstance(f, str)][:200]})
        except BaseException as e:
            for pid in made:  # nada a medias
                d = S.project_dir(pid)
                if d is not None:
                    shutil.rmtree(d, ignore_errors=True)
                    S._rmdir_empty(d.parent)
            S._rescan()
            if isinstance(e, (zipfile.BadZipFile, ValueError, KeyError, TypeError, AttributeError, OSError, EOFError)):
                _log("no se pudo abrir el .yoti", e)
                raise HTTPException(400, "El archivo .yoti está dañado o incompleto. No se creó nada.")
            raise
        for fn in infos:
            top, _, name = fn.partition("/")
            dst = {"marcas": S.MARKS, "pinceles": S.brushes.TIPS, "fuentes": S.FONTS}.get(top)
            if dst is None or (dst / name).exists() or (top == "fuentes" and Path(name).suffix.lower() not in S.FONT_EXT):
                continue
            try:
                put(fn, dst / name)
            except (OSError, zipfile.BadZipFile) as e:
                _log(f"no se pudo copiar {fn}", e)
    return done


def _file_name(text):
    t = re.sub(r"\s+", " ", S._BAD_CHARS.sub(" ", text.replace(" · ", " - "))).strip(". ")[:140].strip(". ")
    return (t or "capitulo") + ".yoti"


# ---------- copias automáticas ----------
RUN = {"on": False, "i": 0, "n": 0, "error": "", "made": 0}


def _bk():
    c = S._read_json(S.DATA / "respaldo.json", {})
    return {"on": False, "dir": "", "days": 7, "done": {}, "last": 0, "error": "", **(c if isinstance(c, dict) else {})}


def _bk_save(**ch):
    with VLOCK:
        S._write_json(S.DATA / "respaldo.json", {**_bk(), **ch})


def _bk_dir(c, create=False):
    if not c["dir"]:
        raise ValueError("Primero elige la carpeta de las copias")
    d = Path(c["dir"]).expanduser()
    if not d.is_absolute():
        raise ValueError("Escribe la ruta completa de la carpeta (por ejemplo D:\\Copias YotiCraft)")
    data = S.DATA.resolve()
    if d.resolve() == data or data in d.resolve().parents:
        raise ValueError("Elige una carpeta fuera del programa")
    if not d.is_dir():
        if not create or not d.parent.is_dir():
            raise ValueError(f"No encuentro la carpeta «{d}». ¿Está conectado ese disco?")
        d.mkdir()
    return d


def _changed(d):
    out = 0
    for n in ("pages.json", "project.json"):
        with contextlib.suppress(OSError):
            out = max(out, (d / n).stat().st_mtime)
    return out


def _pending(c, force=False):
    now, out = time.time(), []
    for p in S.list_projects():
        d = S.project_dir(p["id"])
        if d is None or not p["pages"]:
            continue
        o = c["done"].get(p["id"]) or {}
        gone = not o.get("file") or not (Path(c["dir"]) / o["file"]).is_file()
        if gone or (_changed(d) > o.get("src", 0) and (force or now - o.get("t", 0) >= c["days"] * 86400)):
            out.append(p["id"])
    return out


def run_backup(force=False):
    """Copia los capítulos que cambiaron: <carpeta>/<serie>/<capítulo>.yoti; la copia de antes queda como «(anterior)»."""
    with VLOCK:
        if RUN["on"]:
            return
        RUN.update(on=True, i=0, n=0, error="", made=0)
    try:
        c = _bk()
        root = _bk_dir(c)
        todo = _pending(c, force)
        RUN["n"] = len(todo)
        for i, pid in enumerate(todo, 1):
            RUN["i"] = i
            d = S.project_dir(pid)
            if d is None:
                continue
            src = _changed(d)
            rel = d.relative_to(S.PROJECTS).as_posix() + ".yoti"
            out = root / rel
            out.parent.mkdir(parents=True, exist_ok=True)
            new = out.with_name(out.name + ".nuevo")
            write_yoti(new, [pid])
            if out.is_file():
                S._replace(out, out.with_name(out.stem + " (anterior).yoti"))
            S._replace(new, out)
            _bk_save(done={**_bk()["done"], pid: {"t": time.time(), "src": src, "file": rel}})
            RUN["made"] += 1
        _bk_save(last=time.time(), error="")
    except Exception as e:
        _log("la copia automática falló", e)
        RUN["error"] = str(e) if isinstance(e, ValueError) else f"No se pudo escribir la copia: {e}"
        _bk_save(error=RUN["error"])
    finally:
        RUN["on"] = False


def _worker():
    time.sleep(60)
    day = 0
    while True:
        try:
            if time.time() - day > 86400:
                day = time.time()
                for x in _trash_items():
                    if day - x.get("t", day) > TRASH_DAYS * 86400:
                        _purge(x)
                for f in (S.DATA / "temporal").glob("*"):  # .yoti que quedaron a medio bajar
                    if day - f.stat().st_mtime > 86400:
                        f.unlink()
                for pid, d in S._rescan():
                    try:
                        gc(pid, d)
                    except Exception as e:
                        _log(f"limpieza de {pid}", e)
            c = _bk()
            if c["on"] and c["dir"]:
                run_backup()
        except Exception as e:
            _log("tarea de fondo", e)
        time.sleep(600)


# ---------- rutas ----------
def init(srv):
    global S
    S = srv
    app = srv.app

    @app.get("/api/versiones")
    def versions():
        d = S.proj_dir()
        with VLOCK:
            data = _open(d)
            if _thin(data):
                _save(d, data)
        size = _size(d)
        return {"versions": [{k: v[k] for k in ("id", "t", "label", "kind", "pages", "texts")} for v in reversed(data["versiones"])],
                "size": size, "total": sum(_size(x) for _, x in S._rescan()), "over": size > MAX_SIZE}

    @app.post("/api/versiones/limpiar")
    def clean_versions():
        """«Liberar espacio»: deja solo la más nueva y las guardadas a mano. El capítulo no cambia."""
        with S.LOCK, VLOCK:
            pid, d = S.current_project(), S.proj_dir()
            was, data = _size(d), _open(d)
            if data["versiones"]:
                data["versiones"] = [v for v in data["versiones"][:-1] if v["kind"] == "manual"] + data["versiones"][-1:]
                _save(d, data)
            _gc(pid, d, data, 0)
            return {"freed": max(0, was - _size(d))}

    @app.post("/api/versiones")
    def new_version(body: dict = Body(default={})):
        kind = "manual" if body.get("manual") else "antes"
        with S.LOCK:
            pages = S.load_index()
            if not pages:
                raise HTTPException(400, "El capítulo no tiene páginas")
            v = snapshot(S.current_project(), S.proj_dir(), pages, str(body.get("label") or "")[:120], kind)
        return {"id": v["id"], "t": v["t"]}

    def version(vid):
        d = S.proj_dir()
        try:
            with VLOCK:
                data = _open(d)
            v = next((v for v in data["versiones"] if v["id"] == vid), None)
            if v is not None:
                return d, _pages_of(data, v)
        except Exception as e:
            _log("versión dañada", e)
            raise HTTPException(400, "Esa versión está dañada y no se puede leer")
        raise HTTPException(404, "Esa versión ya no está")

    @app.get("/api/versiones/{vid}")
    def version_diff(vid: str):
        """Qué cambió desde esa versión: páginas distintas, las que ahora no están y las que se agregaron."""
        _, pages = version(vid)
        dump = lambda p: json.dumps(p, sort_keys=True)  # noqa: E731
        now = {p["id"]: p for p in S.load_index()}
        old = {p["id"]: p for p in pages}
        n = {i: k for k, i in enumerate(now, 1)}
        return {"changed": [{"id": i, "n": n[i], "name": p.get("name")} for i, p in old.items() if i in now and dump(p) != dump(now[i])],
                "gone": [{"id": i, "name": p.get("name")} for i, p in old.items() if i not in now],
                "added": [{"id": i, "n": n[i], "name": p.get("name")} for i, p in now.items() if i not in old]}

    @app.post("/api/versiones/{vid}/restaurar")
    def restore_version(vid: str, body: dict = Body(default={})):
        """Vuelve todo el capítulo a esa versión, o solo una página (page). Lo de ahora queda guardado como otra versión."""
        with S.LOCK:
            d, pages = version(vid)
            cur = S.load_index()
            one = body.get("page")
            if one:
                p = next((q for q in pages if q["id"] == one), None)
                k = next((i for i, q in enumerate(cur) if q["id"] == one), None)
                if p is None or k is None:
                    raise HTTPException(404, "Esa página no estaba en esa versión (se agregó, unió o recortó después)")
                new = cur[:k] + [p] + cur[k + 1:]
            else:
                new = pages
            if cur and snapshot(S.current_project(), d, cur, RESTORE, "antes") is None:
                raise HTTPException(500, "No se pudo guardar lo de ahora: no se cambió nada")
            need = refs(d, new)
            lost = bring_back(d, need)
            ids = {p["id"] for p in new}
            for rel in refs(d, [p for p in cur if p["id"] not in ids]) - need:
                if (d / rel).is_file():
                    discard(d, d / rel)
            S.save_index(new)
        return {"ok": True, "lost": lost}

    @app.delete("/api/versiones/{vid}")
    def delete_version(vid: str):
        d = S.proj_dir()
        with VLOCK:
            data = _open(d)
            data["versiones"] = [v for v in data["versiones"] if v["id"] != vid]
            _save(d, data)
        return {"ok": True}

    # papelera
    def trash(tid):
        x = S._read_json(_bin() / f"{tid}.json", None) if _TID.match(tid) else None
        if not isinstance(x, dict):
            raise HTTPException(404, "Eso ya no está en la papelera")
        return x

    @app.get("/api/papelera")
    def trash_list():
        now = time.time()
        return {"items": [{"id": x["id"], "kind": x["kind"], "title": x.get("title", ""), "t": x["t"], "n": x.get("n", 0),
                           "where": x.get("where", ""), "left": max(0, round(TRASH_DAYS - (now - x["t"]) / 86400))} for x in _trash_items()]}

    @app.post("/api/papelera/{tid}/restaurar")
    def trash_restore(tid: str):
        x = trash(tid)
        if x["kind"] == "capitulo":
            pid, src = x["project"], _bin() / tid
            if S.project_dir(pid) is not None:
                raise HTTPException(400, "Ese capítulo ya está en la biblioteca")
            if not src.is_dir():
                raise HTTPException(404, "Eso ya no está en la papelera")
            sid = _put_series(x.get("series"))
            meta = S._read_json(src / "project.json", {})
            meta.update(id=pid, series=sid)
            S._write_json(src / "project.json", meta)
            S._retry(lambda: src.rename(S.PROJECTS / pid))
            S._rescan()
            S.place_project(pid)
            out = {"project": pid}
        elif x["kind"] == "serie":
            sid = _put_series(x["series"])
            for pid in x.get("chapters") or []:
                d = S.project_dir(pid)
                meta = S._read_json(d / "project.json", {}) if d is not None else {}
                if d is not None and not meta.get("series"):
                    meta["series"] = sid
                    S._write_json(d / "project.json", meta)
                    S.place_project(pid)
            out = {}
        else:
            pid = x["project"]
            d = S.project_dir(pid)
            if d is None:
                raise HTTPException(400, f"Primero recupera el capítulo «{x.get('where', '')}»")
            with _as_project(pid), S.LOCK:
                pages = S.load_index()
                have = {p["id"] for p in pages}
                lost = bring_back(d, x.get("files") or [])
                for q in sorted(x["pages"], key=lambda q: q["at"]):
                    if q["page"]["id"] not in have:
                        pages.insert(min(q["at"], len(pages)), q["page"])
                S.save_index(pages)
            out = {"project": pid, "lost": lost}
        (_bin() / f"{tid}.json").unlink(missing_ok=True)
        return out

    @app.delete("/api/papelera/{tid}")
    def trash_delete(tid: str):
        if not _purge(trash(tid)):
            raise HTTPException(409, "No se pudo borrar: algo está usando sus archivos. Espera unos segundos e inténtalo de nuevo.")
        return {"ok": True}

    @app.delete("/api/papelera")
    def trash_empty():
        return {"ok": all([_purge(x) for x in _trash_items()])}

    # archivos .yoti
    def send(pids, title, kind):
        tmp = S.DATA / "temporal"
        tmp.mkdir(parents=True, exist_ok=True)
        f = tmp / f"{uuid.uuid4().hex}.yoti"
        try:
            write_yoti(f, pids, kind)
        except OSError as e:
            raise HTTPException(500, f"No se pudo crear el archivo: {e}")
        return FileResponse(f, media_type="application/octet-stream", filename=_file_name(title),
                            background=BackgroundTask(lambda: f.unlink(missing_ok=True)))

    @app.get("/api/yoti/capitulo/{pid}")
    def yoti_chapter(pid: str):
        d = S.project_dir(pid)
        if d is None:
            raise HTTPException(404, "Proyecto no encontrado")
        return send([pid], _label(d), "chapter")

    @app.get("/api/yoti/serie/{sid}")
    def yoti_series(sid: str):
        ser = S.get_series(sid)
        pids = [p["id"] for p in sorted(S.list_projects(), key=lambda p: S.natural_key(p.get("chapter") or "")) if p["series"] == sid]
        if not ser or not pids:
            raise HTTPException(404, "Esa serie no tiene capítulos")
        return send(pids, ser["name"], "series")

    @app.post("/api/yoti")
    def yoti_open(file: UploadFile = File(...)):
        return {"done": read_yoti(file.file)}

    # copias automáticas
    def state():
        c = _bk()
        same = None
        with contextlib.suppress(Exception):
            same = os.stat(_bk_dir(c)).st_dev == os.stat(S.DATA).st_dev
        return {"on": c["on"], "dir": c["dir"], "days": c["days"], "last": c["last"], "error": c["error"], "same_disk": same,
                "run": dict(RUN), "copied": len(c["done"])}

    @app.get("/api/respaldo")
    def backup_state(request: Request):
        return {**state(), "remote": not S.is_local(request)}

    @app.put("/api/respaldo")
    def backup_set(request: Request, body: dict = Body(...)):
        if not S.is_local(request):
            raise HTTPException(403, "Esto solo se puede cambiar desde el PC")
        c = {**_bk(), "on": bool(body.get("on")), "days": min(90, max(1, int(body.get("days") or 7)))}
        new = str(body.get("dir") or "").strip().strip('"')
        ch = {"on": c["on"], "days": c["days"], "dir": new, "error": ""}
        if new:
            try:
                _bk_dir({**c, "dir": new}, create=True)
            except (ValueError, OSError) as e:
                raise HTTPException(400, str(e))
        elif c["on"]:
            raise HTTPException(400, "Primero elige la carpeta de las copias")
        if new != c["dir"]:
            ch["done"] = {}
        _bk_save(**ch)
        return state()

    @app.post("/api/respaldo/ahora")
    def backup_now():
        try:
            _bk_dir(_bk())
        except (ValueError, OSError) as e:
            raise HTTPException(400, str(e))
        if not RUN["on"]:
            threading.Thread(target=run_backup, args=(True,), daemon=True).start()
            time.sleep(0.15)
        return state()

    threading.Thread(target=_worker, daemon=True).start()
