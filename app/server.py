"""YotiCraft - servidor local (editor estilo editor de imágenes)."""
import collections
import contextvars
import io
import json
import os
import re
import secrets
import shutil
import tempfile
import socket
import sys
import threading
import time
import unicodedata
import uuid
import webbrowser
import zipfile
from pathlib import Path
from typing import List

from fastapi import Body, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
import addons  # noqa: E402  sistema de complementos
import brushes  # noqa: E402
import buscar  # noqa: E402  buscar y reemplazar en toda la serie
import cleaner  # noqa: E402
import docs  # noqa: E402  manual y API para desarrolladores
import lama  # noqa: E402
import llm  # noqa: E402
import macros  # noqa: E402  macros del usuario
import memoria  # noqa: E402  coherencia de la serie y referencia de otros capítulos para la IA
import respaldo  # noqa: E402  versiones, papelera, .yoti y copias automáticas

ROOT = Path(__file__).resolve().parent.parent
STATIC = Path(__file__).resolve().parent / "static"
DATA = ROOT / "data"
PROJECTS = DATA / "projects"
STATE = DATA / "estado.json"
CONFIG = DATA / "config.json"
FONTS = DATA / "fuentes"  # fuentes propias del usuario (.ttf, .otf, .woff, .woff2)
FONT_EXT = {".ttf", ".otf", ".woff", ".woff2"}
LOCK = threading.Lock()


# ---------- proyectos: cada uno con sus páginas, parches y glosario ----------
# En Windows, reemplazar o leer un archivo falla con "Acceso denegado" si otro programa (el antivirus,
# Dropbox, el indexador) o una lectura de la propia app lo tiene abierto en ese instante: se reintenta.
def _retry(fn, tries=25):
    for i in range(tries):
        try:
            return fn()
        except PermissionError:
            if i == tries - 1:
                raise
            time.sleep(min(0.04 * (i + 1), 0.4))


def _read_text(path):
    return _retry(lambda: path.read_text("utf-8"))


def _replace(tmp, path):
    _retry(lambda: tmp.replace(path))


def _read_json(path, default):
    try:
        return json.loads(_read_text(path))
    except Exception:
        return default


def _write_json(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), "utf-8")
    _replace(tmp, path)


def _page_count(d):
    ps = _read_json(d / "pages.json", [])
    return {"pages": len(ps), "left": sum(1 for p in ps if not p.get("skip") and p.get("status") in ("pending", "err", None))}  # left: sin detectar


def list_projects():
    out = []
    for pid, d in _rescan():
        if (d / "project.json").exists():
            meta = _read_json(d / "project.json", {})
            out.append({"id": pid, "folder": d.relative_to(PROJECTS).as_posix(), "name": meta.get("name", d.name), "glossary": meta.get("glossary", ""),
                        "created": meta.get("created", 0), "series": meta.get("series") or None,
                        "chapter": meta.get("chapter", ""), "reading": meta.get("reading", ""), "source": meta.get("source", ""),
                        **_page_count(d)})
    return sorted(out, key=lambda p: p["created"])


SERIES = DATA / "series.json"
SERIES_TYPES = ("serie", "saga", "oneshot", "antologia", "volumen", "otro")


def list_series():
    out = _read_json(SERIES, [])
    return out if isinstance(out, list) else []


def save_series(items):
    DATA.mkdir(parents=True, exist_ok=True)
    _write_json(SERIES, items)


def get_series(sid):
    return next((x for x in list_series() if x.get("id") == sid), None) if sid else None


def create_project(name, series=None, chapter="", source=""):
    import time
    pid = "p" + uuid.uuid4().hex[:8]
    d = PROJECTS / pid  # se crea aquí y enseguida se mueve a <serie>/<capítulo>
    (d / "pages").mkdir(parents=True, exist_ok=True)
    (d / "patches").mkdir(parents=True, exist_ok=True)
    _write_json(d / "project.json", {"id": pid, "name": name or ("" if chapter else "Proyecto nuevo"), "glossary": "",
                                     "created": time.time(),
                                     "series": series if get_series(series) else None,
                                     "chapter": str(chapter or ""), "source": str(source or "")})
    _write_json(d / "pages.json", [])
    with _DIRS_LOCK:
        _DIRS[pid] = d
    place_project(pid)
    return pid


# ---------- carpetas: data/projects/<serie>/<capítulo>/ ----------
# Cada capítulo vive en la carpeta de su serie (o en «Sin serie»), con el nombre que se ve en la app.
# El programa lo reconoce por el "id" de su project.json, no por la carpeta: las direcciones guardadas
# en las páginas (/data/projects/<id>/patches/...) siguen sirviendo aunque se renombre o se mueva.
NO_SERIES_DIR = "Sin serie"
MOVES_LOG = PROJECTS / "movimientos.log"
_DIRS = {}                      # id del capítulo -> carpeta
_DIRS_LOCK = threading.RLock()
_DIRS_SCAN = [0.0]              # última vez que se recorrió data/projects (para no hacerlo en cada petición)
_BAD_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}


def _safe_name(text, fallback):
    """Nombre que Windows acepta como carpeta (sin \\ / : * ? " < > |, sin punto final, corto)."""
    t = _BAD_CHARS.sub(" ", unicodedata.normalize("NFC", str(text or "")))
    t = re.sub(r"\s+", " ", t).strip().rstrip(". ")[:60].rstrip(". ")
    if not t:
        return fallback
    if t.split(".")[0].upper() in _RESERVED:
        t += "_"
    return t


def _chapter_label(meta):
    """Igual que en la app: «Capítulo 12 - Título», «Capítulo 12» o el nombre."""
    c, n = str(meta.get("chapter") or "").strip(), str(meta.get("name") or "").strip()
    cap = (f"Capítulo {c}" if re.match(r"\d", c) else c) if c else ""
    if cap and n and n != "Proyecto nuevo":
        return f"{cap} - {n}"
    return cap or n or "Sin nombre"


def _scan_dirs():
    """Busca los capítulos: data/projects/<id>/ (antiguos) o data/projects/<serie>/<capítulo>/."""
    found = {}
    PROJECTS.mkdir(parents=True, exist_ok=True)

    def visit(d, depth):
        if (d / "project.json").exists():
            pid = str(_read_json(d / "project.json", {}).get("id") or d.name)
            if _SAFE_ID.match(pid):
                if pid in found:
                    print(f"  Aviso: dos carpetas con el mismo capítulo ({pid}): se usa {found[pid]}, no {d}")
                else:
                    found[pid] = d
            return
        if depth >= 2:
            return
        try:
            subs = sorted(c for c in d.iterdir() if c.is_dir() and not c.name.startswith("."))
        except OSError:
            return
        for c in subs:
            visit(c, depth + 1)

    for c in sorted(PROJECTS.iterdir()):
        if c.is_dir() and not c.name.startswith("."):
            visit(c, 1)
    return found


def _rescan():
    with _DIRS_LOCK:
        _DIRS.clear()
        _DIRS.update(_scan_dirs())
        _DIRS_SCAN[0] = time.time()
        return list(_DIRS.items())


def project_dir(pid):
    """Carpeta de un capítulo por su id (None si no existe)."""
    if not pid or not _SAFE_ID.match(str(pid)):
        return None
    with _DIRS_LOCK:
        d = _DIRS.get(pid)
        if d is not None and (d / "project.json").exists():
            return d
        if time.time() - _DIRS_SCAN[0] > 2:
            _rescan()
            d = _DIRS.get(pid)
            if d is not None and (d / "project.json").exists():
                return d
        return None


def _series_dirs():
    """{id de serie: nombre de su carpeta}. Dos series con el mismo nombre: la segunda lleva (2)."""
    out, used = {}, {NO_SERIES_DIR.lower()}
    for item in sorted(list_series(), key=lambda x: x.get("created") or 0):
        base = _safe_name(item.get("name"), "Serie")
        name, i = base, 2
        while name.lower() in used:
            name, i = f"{base} ({i})", i + 1
        used.add(name.lower())
        out[item.get("id")] = name
    return out


def _target_dir(meta, cur):
    parent = PROJECTS / (_series_dirs().get(meta.get("series")) or NO_SERIES_DIR)
    base = _safe_name(_chapter_label(meta), "Capítulo")
    name, i = base, 2
    while True:
        cand = parent / name
        if not cand.exists():
            return cand
        try:
            if os.path.samefile(cand, cur):  # ya está ahí (en Windows también si solo cambian mayúsculas)
                return cand
        except OSError:
            pass
        name, i = f"{base} ({i})", i + 1


def _rmdir_empty(d):
    """Borra la carpeta de una serie si quedó vacía (nunca data/projects ni algo con archivos)."""
    try:
        if d.parent == PROJECTS and d != PROJECTS and not any(d.iterdir()):
            d.rmdir()
    except OSError:
        pass


def place_project(pid):
    """Mueve el capítulo a data/projects/<serie>/<capítulo>/ si no está ahí. Devuelve su carpeta."""
    with LOCK, _DIRS_LOCK:
        cur = project_dir(pid)
        if cur is None:
            return None
        meta = _read_json(cur / "project.json", {})
        if meta.get("id") != pid:  # los antiguos se reconocían por el nombre de la carpeta
            meta["id"] = pid
            _write_json(cur / "project.json", meta)
        dst = _target_dir(meta, cur)
        if str(dst) == str(cur):
            return cur
        dst.parent.mkdir(parents=True, exist_ok=True)
        try:
            _retry(lambda: cur.rename(dst), tries=10)
        except OSError as e:
            print(f"  No se pudo mover el capítulo {pid} a {dst} ({e}); queda en {cur} y se reintenta al abrir la app")
            _rmdir_empty(dst.parent)
            return cur
        _DIRS[pid] = dst
        try:
            with MOVES_LOG.open("a", encoding="utf-8") as f:
                f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')}\t{pid}\t{cur.relative_to(PROJECTS).as_posix()}"
                        f"\t->\t{dst.relative_to(PROJECTS).as_posix()}\n")
        except OSError:
            pass
        _rmdir_empty(cur.parent)
        return dst


def organize_projects():
    """Al iniciar: cada capítulo a la carpeta de su serie (los que ya están en su sitio no se tocan)."""
    moved = 0
    for pid, d in _rescan():
        if place_project(pid) != d:
            moved += 1
    if moved:
        print(f"  {moved} capítulos ordenados en carpetas por serie (registro: data/projects/movimientos.log)")


# ---------- varios usuarios a la vez ----------
# Cada navegador dice en qué proyecto trabaja (cabecera X-Proyecto) y quién es (X-Cliente): así dos personas pueden
# tener abiertos capítulos distintos. Sin cabecera se usa el último proyecto abierto (estado.json).
_REQ_PROJECT = contextvars.ContextVar("proyecto", default=None)
_REQ_CLIENT = contextvars.ContextVar("cliente", default="")
_REQ_CFG = contextvars.ContextVar("config_macro", default=None)  # X-Macro-Config: otra IA u opciones solo para los pedidos de una macro
_REQ_JOB = contextvars.ContextVar("trabajo", default="")  # X-Trabajo: id del proceso largo que se puede cancelar
_SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{1,40}$")
SYNC = {"rev": 0, "log": collections.deque(maxlen=5000)}  # (versión, proyecto, página o "*", cliente)
USERS = {}  # cliente (pestaña) -> {name, color, user, project, page, sel, t, sel_t}
SYNC_LOCK = threading.Lock()
USER_TTL = 12  # segundos sin noticias: la persona ya no está


def _note_change(pids, index=False):
    """Anota qué páginas cambiaron (o la lista de páginas, «*»), para avisar a los demás."""
    if not pids and not index:
        return
    proj, client = current_project(), _REQ_CLIENT.get()
    with SYNC_LOCK:
        for pid in list(pids) + (["*"] if index else []):
            SYNC["rev"] += 1
            SYNC["log"].append((SYNC["rev"], proj, pid, client))


def _active_users():
    now = time.time()
    with SYNC_LOCK:
        for k in [k for k, u in USERS.items() if now - u["t"] > USER_TTL]:
            USERS.pop(k, None)
        return {k: dict(u) for k, u in USERS.items()}


def _locks(proj, pid, users=None, me=""):
    """{globo: cliente} que lo tiene: el primero que lo seleccionó. A quien prepara el capítulo en segundo plano (bg) no
    lo frenan los textos que tiene elegidos su propia persona en la ventana de al lado."""
    out = {}
    users = users or _active_users()
    own = (users.get(me) or {}).get("user") if (users.get(me) or {}).get("bg") else ""
    if own:
        users = {k: u for k, u in users.items() if u.get("user") != own}
    for k, u in sorted(users.items(), key=lambda kv: kv[1].get("sel_t", 0)):
        if u.get("project") == proj and u.get("page") == pid and u.get("sel"):
            out.setdefault(u["sel"], k)
    return out


def current_project():
    req = _REQ_PROJECT.get()
    if req and _SAFE_ID.match(req) and project_dir(req) is not None:
        return req
    cur = _read_json(STATE, {}).get("current")
    if cur and project_dir(cur) is not None:
        return cur
    projs = list_projects()
    cur = projs[0]["id"] if projs else create_project("Mi primer proyecto")
    _write_json(STATE, {"current": cur})
    return cur


def set_current(pid):
    _write_json(STATE, {"current": pid})


def proj_dir():
    d = project_dir(current_project())
    (d / "pages").mkdir(parents=True, exist_ok=True)
    (d / "patches").mkdir(parents=True, exist_ok=True)
    return d


def pages_dir():
    return proj_dir() / "pages"


def patches_dir():
    return proj_dir() / "patches"


def raster_dir():  # píxeles de las capas de píxeles: <página>_<capa>_<versión>.png
    d = proj_dir() / "raster"
    d.mkdir(parents=True, exist_ok=True)
    return d


_RASTER_ID = re.compile(r"^[A-Za-z0-9-]{1,40}$")
RASTER_KEEP = 12  # versiones viejas que se guardan por capa (para deshacer después de liberar memoria)


def _raster_refs(pid, state):
    """{nombre de archivo: (capa, versión)} de las capas de píxeles que usa el estado."""
    out = {}
    for l in (state or {}).get("paint") or []:
        if isinstance(l, dict) and l.get("kind") == "raster" and l.get("px"):
            lid, rev = str(l.get("id", "")), str(l.get("px"))
            if _RASTER_ID.match(lid) and _RASTER_ID.match(rev):
                out[f"{pid}_{lid}_{rev}.png"] = (lid, rev)
    return out


def _raster_prune(pid, refs):
    """Borra las versiones viejas: deja las que usa el estado y las últimas RASTER_KEEP de cada capa."""
    by_layer = {}
    for f in raster_dir().glob(f"{pid}_*.png"):
        parts = f.stem.split("_")
        if len(parts) == 3:
            by_layer.setdefault(parts[1], []).append(f)
    used = {lid for lid, _rev in refs.values()}
    old = time.time() - 86400
    for lid, files in by_layer.items():
        files.sort(key=lambda f: f.stat().st_mtime, reverse=True)
        # una capa que ya no está (borrada): sus archivos se van al día siguiente (por si se deshace hoy)
        drop = files[RASTER_KEEP:] if lid in used else [f for f in files if f.stat().st_mtime < old]
        for f in drop:
            if f.name not in refs:
                respaldo.discard(proj_dir(), f)


def index_path():
    return proj_dir() / "pages.json"


def proj_url():
    return f"/data/projects/{current_project()}"


def project_meta():
    return _read_json(proj_dir() / "project.json", {})


def migrate_legacy():
    """Versiones anteriores guardaban todo en data/pages.json: se mueve a un primer proyecto."""
    old_index = DATA / "pages.json"
    if not old_index.exists():
        return
    PROJECTS.mkdir(parents=True, exist_ok=True)
    pid = create_project("Mi primer proyecto")
    d = project_dir(pid)
    for sub in ("pages", "patches"):
        src = DATA / sub
        if src.exists():
            for f in src.iterdir():
                shutil.move(str(f), str(d / sub / f.name))
            try:
                src.rmdir()
            except OSError:
                pass
    txt = old_index.read_text("utf-8")
    txt = txt.replace('"/data/patches/', f'"/data/projects/{pid}/patches/')
    (d / "pages.json").write_text(txt, "utf-8")
    old_index.rename(DATA / "pages.json.migrado")
    set_current(pid)
    print(f"  Páginas anteriores movidas al proyecto \"Mi primer proyecto\" ({pid})")


migrate_legacy()
organize_projects()
IMG_EXT = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff"}

app = FastAPI(title="YotiCraft")


# ---------- acceso desde otros dispositivos de la red (móvil, tablet) ----------
# Con iniciar.bat el servidor solo escucha en este PC. Con iniciar_movil.bat (--lan) escucha en la red, y
# cualquier dispositivo que no sea este PC tiene que presentar la clave de acceso (una vez; queda en una cookie).
LAN = {"on": "--lan" in sys.argv, "port": 0}
ACCESS = DATA / "acceso.json"
COOKIE = "craft_clave"
KEY_CHARS = "abcdefghjkmnpqrstuvwxyz23456789"  # sin letras que se confunden (i, l, o, 0, 1)
MASK = "********"  # así ven las API keys los dispositivos remotos
_fails = {}  # ip -> [intentos fallidos, bloqueado hasta]


def access_key(reset=False):
    d = {} if reset else _read_json(ACCESS, {})
    if not d.get("key"):
        d = {"key": "".join(secrets.choice(KEY_CHARS) for _ in range(8))}
        DATA.mkdir(parents=True, exist_ok=True)
        _write_json(ACCESS, d)
    return d["key"]


def is_local(request):
    return (request.client.host if request.client else "") in ("127.0.0.1", "::1")


def lan_ips():
    ips = []
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sk:
            sk.connect(("10.255.255.255", 1))  # no manda nada: solo averigua qué dirección usaría
            ips.append(sk.getsockname()[0])
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            if info[4][0] not in ips:
                ips.append(info[4][0])
    except OSError:
        pass
    return [ip for ip in ips if not ip.startswith(("127.", "169.254."))]


def lan_urls():
    key = access_key()
    out = []
    for ip in lan_ips():
        a, b = (int(x) for x in ip.split(".")[:2])
        label = "Tailscale: sirve también fuera de casa" if a == 100 and 64 <= b <= 127 else ""
        out.append({"url": f"http://{ip}:{LAN['port']}/?clave={key}", "label": label})
    return sorted(out, key=lambda u: bool(u["label"]))


LOGIN_PAGE = """<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>YotiCraft</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#1b1b1c;color:#e4e4e6;
font:16px/1.4 system-ui,sans-serif}form{width:min(340px,88vw);text-align:center}h1{font-size:20px;font-weight:600}
input{width:100%;box-sizing:border-box;font:600 22px/1 monospace;letter-spacing:.12em;text-align:center;padding:12px;border-radius:8px;
border:1px solid #46464b;background:#1e1e20;color:#fff}button{margin-top:12px;width:100%;padding:12px;font-size:16px;border:0;
border-radius:8px;background:#f25c4c;color:#fff}p{color:#9a9aa0;font-size:14px}.e{color:#ff7a6b}</style></head><body>
<form method="get" action="/"><h1>YotiCraft</h1>
<p>Escribe la clave de acceso. Está en el PC: en la ventana negra del traductor o en Herramientas → Usar en el móvil o la tablet.</p>
<p class="e">{MSG}</p>
<input name="clave" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="16" autofocus>
<button>Entrar</button></form></body></html>"""


def _deny(request, msg="", code=401):
    if request.url.path.startswith("/api/"):
        return JSONResponse({"detail": msg or "Falta la clave de acceso. Recarga la página."}, status_code=code)
    return HTMLResponse(LOGIN_PAGE.replace("{MSG}", msg), status_code=code)


@app.middleware("http")
async def gate(request, call_next):
    if is_local(request):
        return await call_next(request)
    if not LAN["on"]:
        return JSONResponse({"detail": "Solo se puede usar desde el PC."}, status_code=403)
    key = access_key()
    cookie = request.cookies.get(COOKIE) or ""
    if cookie and secrets.compare_digest(cookie.encode(), key.encode()):
        return await call_next(request)
    ip = request.client.host if request.client else "?"
    n, until = _fails.get(ip, [0, 0])
    if time.time() < until:
        return _deny(request, "Demasiados intentos. Espera unos minutos.", 429)
    given = request.query_params.get("clave")
    if given is None:
        return _deny(request)
    given = given.strip().lower()
    if secrets.compare_digest(given.encode(), key.encode()):
        _fails.pop(ip, None)
        resp = RedirectResponse("/", status_code=303)  # la clave no queda en la barra de direcciones
        resp.set_cookie(COOKIE, key, max_age=365 * 86400, httponly=True, samesite="lax")
        return resp
    n += 1
    _fails[ip] = [0, time.time() + 600] if n >= 8 else [n, 0]
    print(f"  Clave de acceso incorrecta desde {ip} ({n}/8)")
    return _deny(request, "Esa clave no es correcta.")


@app.get("/api/access")
def access_info(request: Request):
    if not is_local(request):
        return {"lan": True, "remote": True}
    if not LAN["on"]:
        return {"lan": False}
    return {"lan": True, "urls": lan_urls(), "key": access_key()}


@app.post("/api/diag")
def diag_save(request: Request, data: dict = Body(...)):
    """Resultados de la prueba de velocidad de los pinceles (/?diag), para revisarlos desde el PC."""
    d = DATA / "diag"
    d.mkdir(parents=True, exist_ok=True)
    name = time.strftime("%Y%m%d-%H%M%S") + ".json"
    data["ua_servidor"] = request.headers.get("user-agent", "")
    _write_json(d / name, data)
    return {"ok": True, "file": name}


@app.post("/api/access/reset")
def access_reset(request: Request):
    if not is_local(request):
        raise HTTPException(403, "La clave solo se puede cambiar desde el PC.")
    access_key(reset=True)
    return {"ok": True}


def _keep_keys(cfg):
    """Un dispositivo remoto ve las API keys tapadas: al guardar o listar modelos se usan las guardadas."""
    saved = load_config(raw=True).get("engines", {})
    for name, e in (cfg.get("engines") or {}).items():
        if isinstance(e, dict) and e.get("key") == MASK:
            e["key"] = saved.get(name, {}).get("key", "")
    return cfg


@app.middleware("http")
async def who(request, call_next):
    """Quién pide (pestaña del navegador) y en qué proyecto trabaja: ver «varios usuarios a la vez»."""
    t1 = _REQ_PROJECT.set(request.headers.get("x-proyecto") or None)
    t2 = _REQ_CLIENT.set((request.headers.get("x-cliente") or "")[:40])
    t4 = _REQ_CFG.set(macros.read_config(request.headers.get("x-macro-config")))
    t3 = _REQ_JOB.set((request.headers.get("x-trabajo") or "")[:40])
    try:
        return await call_next(request)
    finally:
        _REQ_PROJECT.reset(t1)
        _REQ_CLIENT.reset(t2)
        _REQ_JOB.reset(t3)
        _REQ_CFG.reset(t4)


@app.middleware("http")
async def no_cache(request, call_next):
    """El navegador siempre pide la versión actual del editor (si no, tras una actualización puede seguir
    mostrando la anterior hasta apretar Ctrl+F5)."""
    resp = await call_next(request)
    path = request.url.path
    if path == "/" or path.startswith("/static/"):
        resp.headers["Cache-Control"] = "no-cache"
    return resp


# ---------- almacenamiento ----------
def load_index():
    if index_path().exists():
        try:
            return json.loads(_read_text(index_path()))
        except ValueError:
            pass  # archivo dañado
    return []


def save_index(pages):
    idx = index_path()
    dump = lambda p: json.dumps(p, ensure_ascii=False, sort_keys=True)  # noqa: E731
    old = load_index()
    before = {p.get("id"): dump(p) for p in old}
    if old:
        respaldo.autosave(current_project(), idx.parent, old, idx.stat().st_mtime)
    tmp = idx.with_suffix(".tmp")
    tmp.write_text(json.dumps(pages, ensure_ascii=False), "utf-8")
    _replace(tmp, idx)
    # avisar a los demás qué cambió: páginas, y la lista (agregadas, quitadas, orden)
    ids = [p.get("id") for p in pages]
    _note_change([p["id"] for p in pages if p.get("id") in before and before[p["id"]] != dump(p)],
                 index=ids != [p.get("id") for p in old])
    # los complementos pueden escuchar los guardados (no deben volver a guardar en el mismo hook)
    _addons = globals().get("ADDONS")
    if _addons:
        try:
            _addons.emit("pages.saved", pages)
        except Exception as e:
            print(f"  [addons] hook pages.saved: {type(e).__name__}: {e}")


def get_page(pid):
    for p in load_index():
        if p["id"] == pid:
            return p
    raise HTTPException(404, "Página no encontrada")


def page_path(p):
    return pages_dir() / p["file"]


def default_config():
    return {"engine": "gemini", "extra": "", "mode": "ai", "local_translator": "ai",
            "skip_numbers": True, "skip_credits": True, "skip_profiles": True,
            "skip_repeated": True,
            "engines": {k: {"key": "", "model": v["model"], "base_url": v.get("base_url", ""),
                            "coords": v["coords"], "fallback": v.get("fallback", "")}
                        for k, v in llm.ENGINES.items()}}


def load_config(raw=False):
    """La configuración guardada. En un pedido de una macro que eligió otra IA u opciones, con eso puesto encima (solo para
    ese pedido: nunca se guarda). raw=True: la guardada, tal cual."""
    cfg = default_config()
    if CONFIG.exists():
        try:
            user = json.loads(CONFIG.read_text("utf-8"))
            cfg.update({k: v for k, v in user.items() if k != "engines"})
            for k, v in user.get("engines", {}).items():
                cfg["engines"].setdefault(k, {}).update(v)
        except Exception:
            pass
    return cfg if raw else macros.with_config(cfg, _REQ_CFG.get())


def cfg_for_project():
    """Configuración + glosario del proyecto actual (se suma a las instrucciones de la IA)."""
    cfg = load_config()
    meta = project_meta()
    ser = get_series(meta.get("series"))
    # glosario de la serie (vale para todos sus capítulos) + el de este capítulo
    g = "\n".join(x for x in ((ser or {}).get("glossary", "").strip(), (meta.get("glossary") or "").strip()) if x)
    # sentido de lectura de la obra (el del capítulo manda sobre el de la serie); "" = según el idioma de origen
    cfg["reading"] = meta.get("reading") or (ser or {}).get("reading") or ""
    if g:
        cfg["extra"] = ((cfg.get("extra") or "") + "\nGlossary for this series (always follow it exactly):\n"
                        + g).strip()
    use_lama = cfg.get("inpaint", "lama") == "lama" and lama.available()
    cleaner.INPAINTER = (lambda img, m: lama.inpaint(img, m, status=lambda t: print("  " + t))) if use_lama else None
    return cfg


def natural_key(s):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)]


def add_image_bytes(name, data):
    ext = Path(name).suffix.lower()
    pid = uuid.uuid4().hex[:12]
    im = Image.open(io.BytesIO(data))
    W, H = im.size
    if ext in (".png", ".jpg", ".jpeg", ".webp"):
        fname = pid + (".jpg" if ext == ".jpeg" else ext)
        (pages_dir() / fname).write_bytes(data)
    else:
        fname = pid + ".png"
        im.convert("RGB").save(pages_dir() / fname)
    return {"id": pid, "name": Path(name).name, "file": fname, "w": W, "h": H,
            "status": "pending", "state": {"bubbles": [], "strokes": []}}


def public(p):
    return {**{k: v for k, v in p.items() if k != "file"}, "url": f"{proj_url()}/pages/{p['file']}"}


# ---------- rutas ----------
@app.get("/")
def index():
    return FileResponse(STATIC / "index.html")


# ---------- idiomas del programa (archivos en idiomas/: ver static/i18n.js) ----------
LANGS = ROOT / "idiomas"
_LANG_CODE = re.compile(r"^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$")


def _lang_read(f):
    try:
        d = json.loads(f.read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except Exception:  # archivo a medio escribir o con un error: se ignora
        return {}


def _lang_files(code):
    """El archivo del idioma y, después, los de los complementos que traen el mismo idioma."""
    out = [LANGS / f"{code}.json"]
    plugins = ROOT / "plugins"
    if plugins.is_dir():
        out += sorted(plugins.glob(f"*/idiomas/{code}.json"))
    return [f for f in out if f.is_file()]


@app.get("/api/idiomas")
def list_langs():
    base = _lang_read(LANGS / "plantilla.json")
    total = len([k for k in base if not k.startswith("_")])
    langs = [{"codigo": "es", "nombre": "Español", "nombre_en": "Spanish", "completo": 100}]
    if LANGS.is_dir():
        for f in sorted(LANGS.glob("*.json")):
            code = f.stem
            if code in ("es", "plantilla") or not _LANG_CODE.match(code):
                continue
            d = _lang_read(f)
            info = d.get("_idioma") if isinstance(d.get("_idioma"), dict) else {}
            done = len([k for k, v in d.items() if not k.startswith("_") and isinstance(v, str) and v.strip()])
            langs.append({"codigo": code, "nombre": str(info.get("nombre") or code), "nombre_en": str(info.get("nombre_en") or ""),
                          "autor": str(info.get("autor") or ""),
                          "completo": min(100, round(100 * done / total)) if total else None})
    return {"idiomas": langs}


@app.get("/api/idioma/{code}")
def get_lang(code: str):
    if not _LANG_CODE.match(code):
        raise HTTPException(400, "Código de idioma no válido")
    files = _lang_files(code)
    if not files:
        raise HTTPException(404, "No está ese idioma")
    out = {}
    for f in reversed(files):  # el archivo del programa manda sobre los de los complementos
        out.update({k: v for k, v in _lang_read(f).items() if isinstance(v, (str, dict))})
    return JSONResponse(out, headers={"Cache-Control": "no-store"})


@app.get("/api/config")
def get_config(request: Request):
    cfg = load_config(raw=True)
    remote = not is_local(request)
    if remote:  # las API keys no viajan por la red
        for e in cfg.get("engines", {}).values():
            if e.get("key"):
                e["key"] = MASK
    return {"config": cfg, "remote": remote,
            "engines": {k: v["label"] for k, v in llm.ENGINES.items()},
            "languages": {k: v for k, v in llm.LANGS.items()}, "source_only": sorted(llm.SOURCE_ONLY),
            "platform": "windows" if sys.platform == "win32" else "linux"}


@app.post("/api/config")
def set_config(request: Request, cfg: dict = Body(...)):
    if request.headers.get("x-macro-config"):
        raise HTTPException(409, "Una macro está usando otra configuración: espera a que termine para cambiar la tuya.")
    if not is_local(request):  # la carpeta de trabajos del PC solo se elige desde el PC
        cfg["work_root"] = load_config().get("work_root", "")
    CONFIG.write_text(json.dumps(_keep_keys(cfg), ensure_ascii=False, indent=2), "utf-8")
    try:
        globals().get("ADDONS") and ADDONS.emit("config.saved", cfg)
    except Exception as e:
        print(f"  [addons] hook config.saved: {type(e).__name__}: {e}")
    return {"ok": True}


# ---------- ChatGPT con tu plan («Sign in with ChatGPT», sin API key) ----------
@app.get("/api/chatgpt/status")
def chatgpt_status():
    import chatgpt_auth as cg
    return cg.estado()


@app.post("/api/chatgpt/connect")
def chatgpt_connect():
    """Abre el inicio de sesión en el navegador de este PC (también si se pidió desde la tablet)."""
    import chatgpt_auth as cg
    try:
        return {"url": cg.conectar(True)}
    except cg.ErrorChatGPT as e:
        raise HTTPException(400, str(e))


@app.post("/api/chatgpt/disconnect")
def chatgpt_disconnect():
    import chatgpt_auth as cg
    return {"ok": cg.desconectar()}


@app.post("/api/models")
def models(cfg: dict = Body(...)):
    try:
        return {"models": llm.list_models(_keep_keys(cfg))}
    except llm.LLMError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        raise HTTPException(500, f"{type(e).__name__}: {e}")


@app.get("/api/pages")
def list_pages():
    return [public(p) for p in load_index()]


@app.post("/api/pages")
async def upload(files: List[UploadFile] = File(...)):
    new = []
    for f in files:
        data = await f.read()
        ext = Path(f.filename or "").suffix.lower()
        try:
            if ext in (".cbz", ".zip"):
                with zipfile.ZipFile(io.BytesIO(data)) as z:
                    names = sorted((n for n in z.namelist()
                                    if Path(n).suffix.lower() in IMG_EXT and not n.startswith("__MACOSX")),
                                   key=natural_key)
                    for n in names:
                        new.append(add_image_bytes(n, z.read(n)))
            elif ext in IMG_EXT:
                new.append(add_image_bytes(f.filename, data))
        except Exception as e:
            raise HTTPException(400, f"No se pudo abrir {f.filename}: {e}")
    new.sort(key=lambda p: natural_key(p["name"]))
    with LOCK:
        pages = load_index() + new
        save_index(pages)
    return [public(p) for p in new]


@app.delete("/api/pages/{pid}")
def delete_page(pid: str):
    with LOCK:
        pages = load_index()
        keep = [p for p in pages if p["id"] != pid]
        gone = [p for p in pages if p["id"] == pid]
        if gone:
            respaldo.trash_pages([(i, p) for i, p in enumerate(pages) if p["id"] == pid])
        save_index(keep)
    for p in gone:
        while p:  # la página y, si estaba recortada, las de antes de cada recorte
            before = _crop_before(p)
            _drop_page_files(p)
            p = before
    return {"ok": True}


def _drop_page_files(p):
    """Saca de uso lo que es solo de esta página: su imagen, sus parches y sus capas de píxeles (ver respaldo.discard)."""
    pid = p["id"]
    for f in [page_path(p), _crop_file(pid), *patches_dir().glob(f"{pid}_*"), *patches_dir().glob(f"e_{pid}_*"),
              *patches_dir().glob(f"m_{pid}_*"), *raster_dir().glob(f"{pid}_*")]:
        if f.is_file():
            respaldo.discard(proj_dir(), f)


# ---------- marcas de agua ----------
# Las marcas del usuario (imagen + cómo va por defecto) valen para todos los capítulos: data/marcas/marcas.json.
# En cada página la marca es un elemento más del estado (una caja con «img»), así que cada una se cambia por separado.
MARKS = DATA / "marcas"
MARK_MAX = 2000  # lado máximo de la imagen guardada, en px


def _marks():
    try:
        d = json.loads((MARKS / "marcas.json").read_text("utf-8"))
        return [m for m in d if isinstance(m, dict) and m.get("id")] if isinstance(d, list) else []
    except (OSError, ValueError):
        return []


@app.get("/api/marcas")
def list_marks():
    return {"marks": _marks()}


@app.post("/api/marcas")
async def add_mark(file: UploadFile = File(...), name: str = Form("")):
    """Guarda una marca nueva. Los bordes totalmente transparentes se quitan, para que la posición calce bien."""
    data = await file.read()
    try:
        im = Image.open(io.BytesIO(data))
        im.load()
        im = im.convert("RGBA")
    except Exception:
        raise HTTPException(400, "Imagen inválida")
    bb = im.getchannel("A").getbbox()
    if not bb:
        raise HTTPException(400, "La imagen es totalmente transparente")
    im = im.crop(bb)
    im.thumbnail((MARK_MAX, MARK_MAX), Image.LANCZOS)
    mid = uuid.uuid4().hex[:12]
    m = {"id": mid, "name": (name or Path(file.filename or "Marca").stem)[:80], "url": f"/data/marcas/{mid}.png",
         "w": im.width, "h": im.height, "std": {}}
    with LOCK:
        im.save(MARKS / f"{mid}.png", "PNG")
        _write_json(MARKS / "marcas.json", _marks() + [m])
    return m


@app.put("/api/marcas/{mid}")
def edit_mark(mid: str, body: dict = Body(...)):
    with LOCK:
        ms = _marks()
        m = next((q for q in ms if q["id"] == mid), None)
        if m is None:
            raise HTTPException(404, "Esa marca ya no existe")
        if isinstance(body.get("name"), str) and body["name"].strip():
            m["name"] = body["name"].strip()[:80]
        if isinstance(body.get("std"), dict):
            m["std"] = body["std"]
        _write_json(MARKS / "marcas.json", ms)
    return m


@app.delete("/api/marcas/{mid}")
def delete_mark(mid: str):
    """La saca de la lista. La imagen queda en el disco: las páginas que ya la tienen la siguen usando."""
    with LOCK:
        _write_json(MARKS / "marcas.json", [q for q in _marks() if q["id"] != mid])
    return {"ok": True}


# ---------- recortar una página ----------
# Recortar crea una página nueva (otro id) en el lugar de la anterior, con lo que tenía corrido a su nuevo sitio.
# La de antes no se borra: queda entera en recortes/<id nuevo>.json, para «Deshacer el recorte».
CROP_MIN = 32  # lado mínimo de lo que queda, en px


def _crop_file(pid):
    return proj_dir() / "recortes" / f"{pid}.json"


def _crop_before(p):
    """La página tal como estaba antes de recortarla, o None."""
    try:
        d = json.loads(_crop_file(p["id"]).read_text("utf-8"))
        return d if isinstance(d, dict) and d.get("id") and d.get("file") else None
    except (OSError, ValueError):
        return None


class _Crop:
    """Un recorte: deja solo un área («keep») o quita una franja y junta los dos lados («cut_x», «cut_y»)."""

    def __init__(self, mode, rect, W, H):
        x, y, w, h = rect
        self.mode, self.W, self.H = mode, W, H
        if mode == "keep":
            self.x, self.y, self.nw, self.nh = x, y, w, h
        else:
            self.a, self.b = (x, x + w) if mode == "cut_x" else (y, y + h)
            n = self.b - self.a
            self.nw, self.nh = (W - n, H) if mode == "cut_x" else (W, H - n)

    def _m(self, v):  # posición nueva en el eje de la franja: lo de adentro cae en la unión
        return v if v <= self.a else max(self.a, v - (self.b - self.a))

    def image(self, im, x=0, y=0, sx=1.0, sy=1.0):
        """La imagen recortada. x, y, sx, sy: dónde está puesta en la página y cuántos px suyos hay por px de página."""
        if self.mode == "keep":
            return im.crop((self.x, self.y, self.x + self.nw, self.y + self.nh))
        o, k, size = (x, sx, im.width) if self.mode == "cut_x" else (y, sy, im.height)
        a, b = (min(size, max(0, round((v - o) * k))) for v in (self.a, self.b))
        if b <= a:
            return im
        if size - (b - a) < 1:
            return None
        if self.mode == "cut_x":
            out = Image.new(im.mode, (size - (b - a), im.height))
            out.paste(im.crop((0, 0, a, im.height)), (0, 0))
            out.paste(im.crop((b, 0, size, im.height)), (a, 0))
        else:
            out = Image.new(im.mode, (im.width, size - (b - a)))
            out.paste(im.crop((0, 0, im.width, a)), (0, 0))
            out.paste(im.crop((0, b, im.width, size)), (0, a))
        return out

    def rect(self, r):
        x, y, w, h = r
        if self.mode == "keep":
            return [x - self.x, y - self.y, w, h]
        if self.mode == "cut_x":
            return [self._m(x), y, self._m(x + w) - self._m(x), h]
        return [x, self._m(y), w, self._m(y + h) - self._m(y)]

    def gone(self, cx, cy):
        """¿Ese punto queda fuera de la página nueva?"""
        if self.mode == "keep":
            return not (self.x <= cx < self.x + self.nw and self.y <= cy < self.y + self.nh)
        return self.a <= (cx if self.mode == "cut_x" else cy) < self.b

    def patch(self, d, nid):
        """Un parche {x, y, w, h, url} en su nuevo lugar; si la franja lo parte, se guarda otra imagen sin ella."""
        if not isinstance(d, dict) or not all(_num(d.get(k)) for k in "xywh"):
            return d
        x, y, w, h = (float(d[k]) for k in "xywh")
        nx, ny, nw, nh = self.rect([x, y, w, h])
        if self.mode == "keep":
            if nx >= self.nw or ny >= self.nh or nx + w <= 0 or ny + h <= 0:
                return None
            return {**d, "x": nx, "y": ny}
        if nw < 1 or nh < 1:
            return None
        if abs(nw - w) < 0.5 and abs(nh - h) < 0.5:
            return {**d, "x": nx, "y": ny}
        f = patches_dir() / Path(str(d.get("url") or "").split("?")[0]).name
        if not f.is_file():
            return None
        im = Image.open(f)
        im.load()
        out = self.image(im, x, y, im.width / w, im.height / h)
        if out is None:
            return None
        name = f"e_{nid}_{uuid.uuid4().hex[:8]}.png"
        out.save(patches_dir() / name, "PNG", compress_level=3)
        return {**d, "x": nx, "y": ny, "w": nw, "h": nh, "url": f"{proj_url()}/patches/{name}"}

    def bubble(self, b, nid):
        """El texto en su nuevo lugar, o None si su centro quedó en lo recortado."""
        import copy
        r = _bbox(b.get("box")) or _bbox(b.get("src"))
        if not r or self.gone(r[0] + r[2] / 2, r[1] + r[3] / 2):
            return None
        if self.mode == "keep":
            q = _shift_bubble(b, -self.x, -self.y)
        else:
            q = copy.deepcopy(b)
            sh, at = q.get("shape"), _shift_rect(q.get("shapeAt"), 0, 0)
            for k in ("src", "box"):
                if _bbox(q.get(k)):
                    q[k] = self.rect(_bbox(q[k]))
            if [round(v) for v in q["box"][2:4]] != [round(v) for v in r[2:4]]:
                q.pop("shape", None)  # la franja pasó por el texto: la forma del globo ya no calza
                q.pop("shapeAt", None)
            elif isinstance(sh, dict) and at:
                n = -(self.b - self.a) if (r[0] if self.mode == "cut_x" else r[1]) >= self.b else 0
                one = _shift_bubble({"shape": sh, "shapeAt": at}, *((n, 0) if self.mode == "cut_x" else (0, n)))
                q.update(one)
        for k in ("patch",):
            if b.get(k):
                q[k] = self.patch(b[k], nid)
        for k in ("patchOrig", "xpatch"):
            if isinstance(b.get(k), list):
                q[k] = [d for d in (self.patch(d, nid) for d in b[k]) if d]
        if b.get("img"):  # marca de agua: se corre, pero nunca se deforma
            c0 = [r[0] + r[2] / 2, r[1] + r[3] / 2, 0, 0]
            c1 = self.rect(c0)
            q["box"] = [r[0] + c1[0] - c0[0], r[1] + c1[1] - c0[1], r[2], r[3]]
            return q
        if self.mode == "keep" and not q.get("rot"):  # la caja no puede quedar fuera de la hoja nueva
            x, y, w, h = _bbox(q["box"])
            x0, y0 = (0 if r[0] >= 0 else x) if x < 0 else x, (0 if r[1] >= 0 else y) if y < 0 else y
            x1 = self.nw if x + w > self.nw and r[0] + r[2] <= self.W else x + w
            y1 = self.nh if y + h > self.nh and r[1] + r[3] <= self.H else y + h
            if [x0, y0, x1, y1] != [x, y, x + w, y + h] and x1 - x0 >= 12 and y1 - y0 >= 12:
                q["box"] = [x0, y0, x1 - x0, y1 - y0]
                q.pop("shape", None)
                q.pop("shapeAt", None)
        return q

    def strokes(self, st, nid):
        """El trazo en su nuevo lugar. Si la franja lo cruza, queda en pedazos: uno a cada lado de la unión."""
        if st.get("type") == "patch":
            d = self.patch(st, nid)
            return [d] if d else []
        if self.mode == "keep" or not isinstance(st.get("pts"), list):
            return [_shift_stroke(st, -getattr(self, "x", 0), -getattr(self, "y", 0))]
        ax = 0 if self.mode == "cut_x" else 1
        side = lambda v: -1 if v < self.a else 1 if v >= self.b else 0  # noqa: E731
        runs, cur, prev = [], [], None

        def edge(p, q, lim):  # el punto donde el trazo entra o sale de la franja
            t = (lim - p[ax]) / ((q[ax] - p[ax]) or 1)
            return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, *p[2:]]
        for q in st["pts"]:
            if not (isinstance(q, list) and len(q) >= 2):
                continue
            s = side(q[ax])
            if prev is not None and side(prev[ax]) != s:
                sp = side(prev[ax])
                if sp:
                    cur.append(edge(prev, q, self.a if sp < 0 else self.b))
                    runs.append(cur)
                cur = [edge(prev, q, self.a if s < 0 else self.b)] if s else []
            if s:
                cur.append(q)
            prev = q
        if cur:
            runs.append(cur)
        out = []
        for run in runs:
            pts = []
            for q in run:
                q = list(q)
                q[ax] = self._m(q[ax])
                pts.append(q)
            n = {**st, "pts": pts}
            if isinstance(st.get("craftSymmetry"), dict):
                n["craftSymmetry"] = dict(st["craftSymmetry"])
                k = "x" if ax == 0 else "y"
                if _num(n["craftSymmetry"].get(k)):
                    n["craftSymmetry"][k] = self._m(n["craftSymmetry"][k])
            out.append(n)
        return out

    def parts(self, parts):
        """Las páginas originales de una página unida, con lo que queda de cada una."""
        out = []
        for q in parts:
            x, y, w, h = self.rect([q["dx"], q["y"], q["w"], q["h"]])
            x0, y0, x1, y1 = max(0, x), max(0, y), min(self.nw, x + w), min(self.nh, y + h)
            if x1 - x0 >= 1 and y1 - y0 >= 1:
                out.append({**q, "dx": int(x0), "y": int(y0), "w": int(x1 - x0), "h": int(y1 - y0)})
        return out


@app.post("/api/pages/{pid}/crop")
def crop_page(pid: str, body: dict = Body(...)):
    """Recorta la página. mode: «keep» deja solo rect; «cut_y» quita la franja de rect a todo lo ancho y junta lo de
    arriba con lo de abajo; «cut_x» la quita a todo lo alto y junta izquierda y derecha. rect: [x, y, ancho, alto]."""
    mode, r = body.get("mode") or "keep", _bbox(body.get("rect"))
    if mode not in ("keep", "cut_x", "cut_y") or not r:
        raise HTTPException(400, "Recorte inválido")
    with LOCK:
        pages = load_index()
        k = next((i for i, q in enumerate(pages) if q["id"] == pid), None)
        if k is None:
            raise HTTPException(404, "Página no encontrada")
        p = pages[k]
        im = Image.open(page_path(p))
        im.load()
        W, H = im.size
        x0, y0 = max(0, round(r[0])), max(0, round(r[1]))
        x1, y1 = min(W, round(r[0] + r[2])), min(H, round(r[1] + r[3]))
        if mode == "cut_x":
            y0, y1 = 0, H
        elif mode == "cut_y":
            x0, x1 = 0, W
        if x1 <= x0 or y1 <= y0:
            raise HTTPException(400, "Recorte inválido")
        c = _Crop(mode, (x0, y0, x1 - x0, y1 - y0), W, H)
        if min(c.nw, c.nh) < CROP_MIN:
            raise HTTPException(400, f"Quedaría demasiado chica: deja al menos {CROP_MIN} px por lado")
        if (c.nw, c.nh) == (W, H):
            raise HTTPException(400, "No hay nada que recortar")
        nid = uuid.uuid4().hex[:12]
        if im.mode not in ("RGB", "RGBA", "L"):
            im = im.convert("RGBA" if "transparency" in im.info else "RGB")
        out = c.image(im)
        jpg = Path(p["file"]).suffix.lower() in (".jpg", ".jpeg")
        fname = nid + (".jpg" if jpg else ".png")
        if jpg:
            out.convert("RGB").save(pages_dir() / fname, "JPEG", quality=95, subsampling=0)
        else:
            out.save(pages_dir() / fname, "PNG", compress_level=3)
        st = p.get("state") or {}
        bubbles = [c.bubble(b, nid) for b in st.get("bubbles") or []]
        paint = []
        for l in st.get("paint") or []:
            l = dict(l) if isinstance(l, dict) else l
            if isinstance(l, dict) and l.get("kind") == "raster" and l.get("px") and _RASTER_ID.match(str(l.get("id", ""))):
                f = raster_dir() / f"{pid}_{l['id']}_{l['px']}.png"
                if f.exists():
                    lay = Image.open(f)
                    lay.load()
                    l["px"] = uuid.uuid4().hex[:12]
                    c.image(lay.convert("RGBA")).save(raster_dir() / f"{nid}_{l['id']}_{l['px']}.png", "PNG", compress_level=3)
            paint.append(l)
        page = {**p, "id": nid, "file": fname, "w": c.nw, "h": c.nh, "cropped": True,
                "state": {**st, "bubbles": [b for b in bubbles if b], "paint": paint,
                          "strokes": [n for t in st.get("strokes") or [] for n in c.strokes(t, nid)]}}
        if _parts(p):
            parts = c.parts(_parts(p))
            page["parts"] = parts
            if len(parts) < 2:  # quedó una sola de las páginas unidas
                page.pop("parts")
                if parts:
                    page["name"] = parts[0].get("name") or page["name"]
        f = _crop_file(nid)
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps(p, ensure_ascii=False), "utf-8")
        pages[k] = page
        save_index(pages)
    return {"page": public(page), "removed": sum(1 for b in bubbles if not b)}


@app.post("/api/pages/{pid}/uncrop")
def uncrop_page(pid: str):
    """Deshace el último recorte: vuelve la página de antes, con todo lo que tenía en ese momento."""
    with LOCK:
        pages = load_index()
        k = next((i for i, q in enumerate(pages) if q["id"] == pid), None)
        if k is None:
            raise HTTPException(404, "Página no encontrada")
        p, old = pages[k], _crop_before(pages[k])
        if not old or not page_path(old).is_file():
            raise HTTPException(400, "Ya no está la página de antes del recorte")
        pages[k] = old
        save_index(pages)
    _drop_page_files(p)
    return {"page": public(old)}


@app.delete("/api/pages")
def delete_all():
    with LOCK:
        pages, root = load_index(), proj_dir()
        if pages:
            respaldo.before("Antes de borrar todas las páginas")
            respaldo.trash_pages(list(enumerate(pages)))
        save_index([])
    for d in (pages_dir(), patches_dir(), raster_dir(), root / "recortes"):
        for f in list(d.glob("*")):
            respaldo.discard(root, f)
    return {"ok": True}


@app.post("/api/pages/order")
def reorder(ids: List[str] = Body(...)):
    with LOCK:
        pages = {p["id"]: p for p in load_index()}
        save_index([pages[i] for i in ids if i in pages] + [p for k, p in pages.items() if k not in ids])
    return {"ok": True}


@app.put("/api/pages/{pid}/skip")
def set_skip(pid: str, body: dict = Body(...)):
    """Marca la página para que "Traducir todo" y "Detectar todo" la salten (portadas, créditos, avisos)."""
    with LOCK:
        pages = load_index()
        for p in pages:
            if p["id"] == pid:
                if body.get("skip"):
                    p["skip"] = True
                else:
                    p.pop("skip", None)
                break
        else:
            raise HTTPException(404, "Página no encontrada")
        save_index(pages)
    return {"ok": True}


def _merge_patch(state, patch, locks, me):
    """Aplica lo que cambió un navegador: globos nuevos, cambiados y borrados (uno por uno, así no pisa lo que
    hicieron los demás), el orden si lo cambió y lo demás (pintura, grupos…) si lo tocó. Los globos que otra
    persona está editando no se tocan: vuelven en «rejected»."""
    st = dict(state or {})
    cur = [b for b in st.get("bubbles") or [] if isinstance(b, dict) and b.get("id")]
    by = {b["id"]: b for b in cur}
    server_order = [b["id"] for b in cur]
    rejected = []
    mine = lambda bid: locks.get(bid, me) == me  # noqa: E731
    for bid in patch.get("del") or []:
        if bid in by:
            if mine(bid):
                by.pop(bid)
            else:
                rejected.append(bid)
    for b in patch.get("upd") or []:
        bid = isinstance(b, dict) and b.get("id")
        if not bid:
            continue
        if mine(bid):
            by[bid] = b
        else:
            rejected.append(bid)
    order = [i for i in patch.get("order") or [] if isinstance(i, str)]
    if order:  # el orden del navegador; los globos que él no conoce quedan detrás del que tenían antes
        res = [i for i in dict.fromkeys(order) if i in by]
        known, prev = set(order), None
        for i in server_order:
            if i in known:
                prev = i
            elif i in by and i not in res:
                res.insert(res.index(prev) + 1 if prev in res else 0, i)
                prev = i
        res += [i for i in by if i not in res]
    else:
        res = [i for i in server_order if i in by] + [i for i in by if i not in server_order]
    st["bubbles"] = [by[i] for i in res]
    for k, v in (patch.get("other") or {}).items():
        if k in ("strokes", "paint", "vis", "groups"):
            st[k] = v
    return st, rejected


@app.get("/api/pages/{pid}")
def get_one_page(pid: str):
    return public(get_page(pid))


@app.put("/api/pages/{pid}/state")
def save_state(pid: str, body: dict = Body(...)):
    rejected = []
    with LOCK:
        pages = load_index()
        for p in pages:
            if p["id"] == pid:
                if isinstance(body.get("patch"), dict):
                    me = _REQ_CLIENT.get()
                    p["state"], rejected = _merge_patch(p.get("state"), body["patch"],
                                                        _locks(current_project(), pid, me=me), me)
                else:  # el navegador manda la página entera (versión anterior del editor)
                    p["state"] = body.get("state", p["state"])
                st = body.get("status", p["status"])
                if not (st == "pending" and p["status"] in ("detected", "done", "empty")):  # quien guarda aún no sabía que ya se detectó
                    p["status"] = st
                state = p["state"]
                break
        else:
            raise HTTPException(404, "Página no encontrada")
        save_index(pages)
    # capas de píxeles: avisar si falta alguna versión que el estado usa, y borrar las muy viejas
    refs = _raster_refs(pid, state)
    missing = [{"layer": lid, "rev": rev} for name, (lid, rev) in refs.items() if not (raster_dir() / name).exists()]
    _raster_prune(pid, refs)
    return {"ok": True, "missing": missing, "rejected": rejected}


@app.post("/api/sync")
def sync(body: dict = Body(...)):
    """Cada navegador pregunta cada pocos segundos: dice quién es, en qué página y qué texto tiene elegido, y recibe
    qué páginas cambiaron los demás desde la última vez y quién más está conectado."""
    me = _REQ_CLIENT.get()
    if not me:
        raise HTTPException(400, "Falta el identificador del navegador")
    proj = current_project()
    now = time.time()
    sel = body.get("sel") if isinstance(body.get("sel"), str) else None
    page = body.get("page") if isinstance(body.get("page"), str) else None
    with SYNC_LOCK:
        u = USERS.get(me) or {}
        same = u.get("sel") == sel and u.get("page") == page and u.get("project") == proj
        USERS[me] = {"name": str(body.get("name") or "Sin nombre")[:40], "color": str(body.get("color") or "#888")[:20],
                     "user": str(body.get("user") or "")[:40], "project": proj, "page": page, "sel": sel,
                     "editing": bool(body.get("editing")), "bg": bool(body.get("bg")), "t": now, "sel_t": u.get("sel_t", now) if same else now}
        rev = SYNC["rev"]
        log_ = list(SYNC["log"])
    since = body.get("since")
    since = since if isinstance(since, int) else -1
    pages, index, full = set(), False, False
    if since >= 0:
        if log_ and log_[0][0] > since + 1:
            full = True  # se perdió parte del registro (mucho tiempo sin conectarse): recargar todo
        for r, pr, pid, cl in log_:
            if r > since and pr == proj and cl != me:
                if pid == "*":
                    index = True
                else:
                    pages.add(pid)
    users = _active_users()
    locks = _locks(proj, page, users) if page else {}
    others = []
    for k, x in users.items():
        if k == me or x.get("bg"):  # bg: la preparación en segundo plano, no es otra persona
            continue
        if x.get("project") == proj:
            others.append({"id": k, "name": x["name"], "color": x["color"], "user": x["user"], "page": x["page"],
                           "sel": x["sel"] if x["sel"] and _locks(proj, x["page"], users).get(x["sel"]) == k else None,
                           "editing": x["editing"]})
    elsewhere = sorted({x["name"] for k, x in users.items() if k != me and not x.get("bg") and x.get("project") != proj})
    return {"rev": rev, "pages": sorted(pages), "index": index or full, "full": full, "users": others,
            "elsewhere": elsewhere, "lock": (not sel) or locks.get(sel, me) == me}


@app.post("/api/pages/{pid}/raster")
async def save_raster(pid: str, layer: str = Form(...), rev: str = Form(...), parent: str = Form(""),
                      x: int = Form(0), y: int = Form(0), full: str = Form(""), file: UploadFile = File(...)):
    """Guarda una versión de una capa de píxeles: entera (full) o un rectángulo que se pega sobre la versión
    anterior (parent; vacío = capa vacía). 409 si esa versión anterior ya no está: hay que mandar la capa entera."""
    if not (_RASTER_ID.match(layer) and _RASTER_ID.match(rev) and (not parent or _RASTER_ID.match(parent))):
        raise HTTPException(400, "Nombre de capa inválido")
    page = get_page(pid)
    W, H = int(page.get("w") or 0), int(page.get("h") or 0)
    data = await file.read()
    try:
        im = Image.open(io.BytesIO(data))
        im.load()
        im = im.convert("RGBA")
    except Exception:
        raise HTTPException(400, "Imagen inválida")
    if W <= 0 or H <= 0:
        W, H = im.size
    if full:
        base = im if im.size == (W, H) else Image.new("RGBA", (W, H), (0, 0, 0, 0))
        if base is not im:
            base.paste(im, (0, 0))
    else:
        if parent:
            src = raster_dir() / f"{pid}_{layer}_{parent}.png"
            if not src.exists():
                raise HTTPException(409, "need_full")
            base = Image.open(src)
            base.load()
            base = base.convert("RGBA")
            if base.size != (W, H):
                raise HTTPException(409, "need_full")
        else:
            base = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        base.paste(im, (int(x), int(y)))  # sin máscara: el rectángulo reemplaza todo, también la transparencia
    out = raster_dir() / f"{pid}_{layer}_{rev}.png"
    tmp = out.with_suffix(".tmp")
    base.save(tmp, "PNG", compress_level=3)
    _replace(tmp, out)
    return {"ok": True}


def _clean_one(img, pid, bid, box, art=False, others=(), poly=None, limit=None):
    r = (cleaner.clean_art(img, box, poly=poly) if art
         else cleaner.clean_text(img, box, others=others, poly=poly, limit=limit))
    patch = None
    if r["patch"] is not None:
        x, y, pimg = r["patch"]
        name = f"{pid}_{bid}_{uuid.uuid4().hex[:6]}.png"
        for old in patches_dir().glob(f"{pid}_{bid}_*.png"):
            respaldo.discard(proj_dir(), old)
        cleaner.write_png(patches_dir() / name, pimg)
        patch = {"x": x, "y": y, "w": int(pimg.shape[1]), "h": int(pimg.shape[0]),
                 "url": f"{proj_url()}/patches/{name}"}
    return {"patch": patch, "layout": [int(v) for v in r["layout"]], "shape": r.get("shape"),
            "method": r["method"], "fg": r.get("fg")}


def _iou(a, b):
    ax1, ay1, bx1, by1 = a[0] + a[2], a[1] + a[3], b[0] + b[2], b[1] + b[3]
    iw = max(0, min(ax1, bx1) - max(a[0], b[0]))
    ih = max(0, min(ay1, by1) - max(a[1], b[1]))
    inter = iw * ih
    return inter / max(1, a[2] * a[3] + b[2] * b[3] - inter)


# ---------- texto que no es diálogo (números de página, créditos, fichas) ----------
_NUM_ONLY = re.compile(r"^[\s\d０-９:：./／\-–—]+$")
_PROFILE_NAME = re.compile(r"^.{1,16}?[（(]\s*\d{1,2}\s*[)）]\s*$", re.S)
_CREDIT_WORDS = ("週刊", "集英社", "ヤングジャンプ", "応援", "お便り", "あて先", "編集", "発売",
                 "大好評", "コミックス", "作者", "連載", "http", "www.", "dl-raw", "★", "☆", "@")
_CREDIT_LATIN = re.compile(r"(?i)\b(?:raw|scan|translate|proofread)\b")
# Marcas claras de promoción: basta una, al margen y en texto chico.
_TEASER_WORDS = ("次回", "予告", "次号", "あとがき", "※", "◆", "★", "☆")
# Palabras que también salen en diálogo normal: solo cuentan pegadas al borde de la página.
_TEASER_WEAK = ("課金", "お楽しみ", "好評")
_PROFILE_DESC_WORDS = ("モデラー", "アートディレクター", "デザイナー", "ディレクター", "ゲーム会社",
                       "勤務", "職業", "バリキャリ", "一人の時期")
_CJK = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]")
_LATIN = re.compile(r"[A-Za-z]")


def _skip_detected(item, cfg, W=0, H=0):
    """¿Este texto es de los que el usuario no quiere traducir?

    Todo es opcional (Configuración): números sueltos, créditos/promociones y fichas de personaje.
    Los créditos piden varias señales a la vez para no borrar diálogo que menciona «作者» o «発売»."""
    text = (item.get("orig") or "").strip()
    if not text:
        return False
    # El OCR devuelve a veces letras de ancho completo (ＤＬ－Ｒａｗ．Ｓｅ): se normalizan a ASCII.
    norm = unicodedata.normalize("NFKC", text)
    if cfg.get("skip_numbers", True) and len(norm) <= 12 and _NUM_ONLY.fullmatch(norm) and any(c.isdigit() for c in norm):
        return True
    x, y, w, h = [float(v) for v in (item.get("box") or (0, 0, 0, 0))]
    edge = W > 0 and H > 0 and (x < 0.06 * W or y < 0.06 * H or x + w > 0.94 * W or y + h > 0.94 * H)
    margin = W > 0 and H > 0 and (x < 0.10 * W or y < 0.10 * H or x + w > 0.90 * W or y + h > 0.90 * H)
    vertical = h > 2.2 * max(1.0, w)
    if cfg.get("skip_credits", True):
        low = norm.lower()
        hits = sum(1 for word in _CREDIT_WORDS if word in low) + len(_CREDIT_LATIN.findall(norm))
        if hits >= 2 and (edge or vertical or len(norm) >= 60):
            return True
        # Marca de agua: letras latinas sueltas, con punto/guion, en el borde (DL-Raw.Se y variantes).
        if (len(_LATIN.findall(norm)) >= 2 and not _CJK.search(norm) and len(norm) <= 24
                and re.search(r"[.\-!！…]", norm)
                and (edge or (margin and (h <= 0.06 * H or w <= 0.12 * W)))):
            return True
        # Teaser/promoción corto al margen («◆気づかないとスネます。», «のあ先輩、課金厨。»).
        small = h <= 0.08 * H or w <= 0.10 * W
        if margin and small and any(word in norm for word in _TEASER_WORDS):
            return True
        if edge and small and any(word in norm for word in _TEASER_WEAK):
            return True
    if cfg.get("skip_profiles", True) and len(norm) <= 18 and _PROFILE_NAME.match(norm):
        return True
    if (cfg.get("skip_profiles", True) and len(norm) >= 20
            and any(word in norm for word in _PROFILE_DESC_WORDS)
            and vertical and W > 0 and w <= 0.10 * W
            and (x < 0.18 * W or x + w > 0.82 * W)):
        # Descripción de ficha huérfana: el detector no vio el nombre (va en una insignia negra),
        # pero el texto de al lado sigue siendo una descripción de personaje.
        return True
    return False


def _profile_desc_box(item, W, H):
    """¿Esta caja es la descripción de una ficha? (texto de oficio, vertical, estrecha, al margen)."""
    text = unicodedata.normalize("NFKC", (item.get("orig") or "").strip())
    if len(text) < 20 or not any(word in text for word in _PROFILE_DESC_WORDS):
        return False
    x, y, w, h = [float(v) for v in (item.get("box") or (0, 0, 0, 0))]
    return (W > 0 and w <= 0.10 * W and h > 2.2 * max(1.0, w)
            and (x < 0.18 * W or x + w > 0.82 * W))


def _profile_name_companions(items, i, W, H):
    """Insignia del nombre pegada a una descripción de ficha (aunque el OCR la lea mal)."""
    ax, ay, aw, ah = [float(v) for v in (items[i].get("box") or (0, 0, 0, 0))]
    out = set()
    for j, b in enumerate(items):
        if j == i or b.get("kind") == "sfx":
            continue
        if len((b.get("orig") or "").strip()) > 24:
            continue
        bx, by, bw, bh = [float(v) for v in (b.get("box") or (0, 0, 0, 0))]
        if bw <= 0 or bh <= 0 or bh < 1.3 * bw:
            continue
        if min(ax + aw, bx + bw) - max(ax, bx) < 0.5 * min(aw, bw):
            continue
        if max(0.0, max(ay, by) - min(ay + ah, by + bh)) > max(12.0, 0.4 * max(ah, bh)):
            continue
        out.add(j)
    return out


def _profile_companions(items, i, W, H):
    """Descripción que acompaña a una ficha: mismo margen, pegada arriba/abajo y en vertical."""
    ax, ay, aw, ah = [float(v) for v in (items[i].get("box") or (0, 0, 0, 0))]
    if aw <= 0 or ah <= 0:
        return set()
    if W and not (ax < 0.18 * W or ax + aw > 0.82 * W):
        return set()  # las fichas suelen ir al margen
    out = set()
    for j, b in enumerate(items):
        if j == i or b.get("kind") == "sfx":
            continue
        if len((b.get("orig") or "").strip()) < 6:
            continue
        bx, by, bw, bh = [float(v) for v in (b.get("box") or (0, 0, 0, 0))]
        if bw <= 0 or bh <= 0 or bh < 1.3 * bw:
            continue
        if min(ax + aw, bx + bw) - max(ax, bx) < 0.5 * min(aw, bw):
            continue
        if max(0.0, max(ay, by) - min(ay + ah, by + bh)) > max(12.0, 0.4 * max(ah, bh)):
            continue
        out.add(j)
    return out


def _drop_nontext(items, cfg, W=0, H=0, img=None):  # img: se acepta por compatibilidad, no se usa
    """Quita de la detección lo que Configuración marque como «no es diálogo».

    Con las fichas activadas quita también la descripción pegada al nombre/edad. El color no se
    usa: la marca de agua se reconoce por repetición entre páginas, no por sus píxeles."""
    drop = {i for i, it in enumerate(items) if _skip_detected(it, cfg, W, H)}
    if cfg.get("skip_profiles", True):
        for i, it in enumerate(items):
            if _profile_desc_box(it, W, H):
                drop.add(i)
                drop |= _profile_name_companions(items, i, W, H)
            text = unicodedata.normalize("NFKC", (it.get("orig") or "").strip())
            if len(text) <= 18 and _PROFILE_NAME.match(text):
                drop.add(i)
                drop |= _profile_companions(items, i, W, H)
    return [it for i, it in enumerate(items) if i not in drop]


def _build_bubbles(pid, path, items, keep_ids=(), cfg=None):
    """Borra el texto original de cada región detectada y arma las capas de texto de la página."""
    # el filtro de «no es diálogo» ya se aplicó antes de traducir (no se repite aquí)
    img = cleaner.read_image(path)
    keep = set(keep_ids or ())
    for old in patches_dir().glob(f"{pid}_*"):
        bid = old.name[len(pid) + 1:].split("_")[0]
        if bid in keep:  # textos agregados a mano que el editor conserva
            continue
        respaldo.discard(proj_dir(), old)
    # Pedazos de un mismo texto (la IA o el detector partieron un globo en columnas) se juntan; textos
    # separados se quedan separados aunque sus globos estén pegados (cada uno usa su parte del globo).
    unread = [it for it in items if it.get("unread")]
    items = [it for it in items if not it.get("unread")]
    merged = []
    for g in cleaner.group_items(items):
        if len(g) == 1:
            merged.append(items[g[0]])
            continue
        its = [items[i] for i in g]
        xs = [it["box"][0] for it in its]; ys = [it["box"][1] for it in its]
        x2 = [it["box"][0] + it["box"][2] for it in its]; y2 = [it["box"][1] + it["box"][3] for it in its]
        merged.append({**its[0], "box": [min(xs), min(ys), max(x2) - min(xs), max(y2) - min(ys)],
                       "orig": "\n".join(it["orig"] for it in its if it["orig"]).strip(),
                       "text": " ".join(it.get("text", "") for it in its if it.get("text")).strip()})
    items = merged + unread
    out = []
    for n, it in enumerate(items):
        bid = uuid.uuid4().hex[:8]
        if it.get("unread"):  # el detector vio texto pero el OCR no lo leyó: se marca, sin borrar nada
            bx = [int(v) for v in it["box"]]
            out.append({"id": bid, "kind": "bubble", "orig": "", "text": "", "src": bx, "box": bx, "patch": None,
                        "shape": None, "shapeAt": bx[:2], "method": "unread", "name": "(no se pudo leer: usa «Leer zona»)"})
            continue
        others = [o["box"] for k, o in enumerate(items) if k != n and o["kind"] != "sfx"]
        c = _clean_one(img, pid, bid, it["box"], art=it["kind"] == "sfx", others=others)
        b = {"id": bid, "kind": it["kind"], "orig": it["orig"], "text": it["text"],
             "src": [int(v) for v in it["box"]], "box": c["layout"], "patch": c["patch"],
             "shape": c["shape"], "shapeAt": c["layout"][:2], "method": c["method"]}
        if c.get("fg"):  # recuadro oscuro: la traducción va en el color de las letras originales
            b["color"] = c["fg"]
        if it["kind"] == "sfx":  # la onomatopeya va en su lugar, sin ajustarse a un globo
            b["box"], b["shape"] = [int(v) for v in it["box"]], None
        out.append(b)
    return out


def _overlaps(a, b):
    """Qué parte de la caja a cae dentro de b."""
    iw = max(0, min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0]))
    ih = max(0, min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1]))
    return iw * ih / max(1, a[2] * a[3])


def _sfx_items(path, opts, cfg, items):
    """Modo local: la IA (con imagen) busca solo las onomatopeyas; se descartan las que repiten un globo."""
    try:
        sfx = llm.find_sfx(cfg, path, opts, log_path=DATA / "respuestas_ia.log")
    except Exception as e:
        print("  No se pudieron buscar onomatopeyas:", e)
        return [], str(e)
    return [s for s in sfx if not any(_overlaps(s["box"], it["box"]) > 0.5 for it in items)], ""


# ---------- páginas unidas (manhwa / webtoon): un globo cortado entre dos páginas queda entero ----------
# Unir: las imágenes se apilan en una página larga y todo lo que había (textos, trazos, capas de píxeles) se corre
# a su lugar. p["parts"] recuerda cada página original ({name, y, dx, w, h}): al exportar se vuelve a cortar por ahí
# y «Separar» la deshace. Para leer, cada parte se lee por separado (los detectores achican la imagen entera a
# 640-1024 px: una tira larga quedaría con letras diminutas) y los textos cortados por un corte se juntan.
MERGE_MAX_H, MERGE_MAX_PX = 16000, 16_000_000  # lo que aguanta el lienzo de un navegador de tablet
CUT_NEAR = 0.10   # qué tan cerca del corte puede estar el texto (fracción del alto de la parte)


def _parts(p):
    q = p.get("parts")
    return q if isinstance(q, list) and len(q) > 1 else None


def _shift_xy(d, dx, dy):
    if isinstance(d, dict):
        if isinstance(d.get("x"), (int, float)):
            d["x"] += dx
        if isinstance(d.get("y"), (int, float)):
            d["y"] += dy


def _num(t):
    try:
        return float(t) == float(t)  # números de Python y de numpy (el detector local da numpy.int64)
    except (TypeError, ValueError):
        return False


def _shift_rect(v, dx, dy):
    if isinstance(v, (list, tuple)) and len(v) >= 2 and _num(v[0]) and _num(v[1]):
        return [float(v[0]) + dx, float(v[1]) + dy, *[float(t) if _num(t) else t for t in v[2:]]]
    return v


def _shift_bubble(b, dx, dy):
    import copy
    b = copy.deepcopy(b)
    for k in ("src", "box", "shapeAt"):
        if k in b:
            b[k] = _shift_rect(b[k], dx, dy)
    _shift_xy(b.get("patch"), dx, dy)
    for k in ("patchOrig", "xpatch"):
        for d in b.get(k) or []:
            _shift_xy(d, dx, dy)
    sh = b.get("shape")
    if isinstance(sh, dict):
        if isinstance(sh.get("y"), (int, float)):
            sh["y"] += dy
        if isinstance(sh.get("rows"), list):
            sh["rows"] = [[r[0] + dx, r[1] + dx] if isinstance(r, list) and len(r) == 2 else r for r in sh["rows"]]
        if "bbox" in sh:
            sh["bbox"] = _shift_rect(sh["bbox"], dx, dy)
    return b


def _shift_stroke(st, dx, dy):
    import copy
    st = copy.deepcopy(st)
    if isinstance(st.get("pts"), list):
        st["pts"] = [[q[0] + dx, q[1] + dy, *q[2:]] if isinstance(q, list) and len(q) >= 2 else q for q in st["pts"]]
    if st.get("type") == "patch":
        _shift_xy(st, dx, dy)
    _shift_xy(st.get("craftSymmetry"), dx, dy)
    return st


def _bbox(v):
    return [float(t) for t in v[:4]] if isinstance(v, (list, tuple)) and len(v) >= 4 else None


def _gray(path):
    import cv2
    return cv2.imread(str(path), cv2.IMREAD_GRAYSCALE)


def _same_bubble(gray, a, b):
    """¿El texto a (arriba del corte) y el b (abajo) están en el mismo globo? Entre los dos no tiene que haber
    tinta: en la mitad o más de las columnas que comparten, el papel sigue claro de uno al otro."""
    x0, x1 = max(a[0], b[0]), min(a[0] + a[2], b[0] + b[2])
    if x1 - x0 < 0.3 * min(a[2], b[2]):
        return False
    y0, y1 = int(a[1] + a[3]), int(b[1])
    if gray is None or y1 <= y0:
        return True
    strip = gray[max(0, y0):min(gray.shape[0], y1), max(0, int(x0)):min(gray.shape[1], int(x1))]
    if strip.size == 0:
        return True
    clear = (strip > 170).all(axis=0)
    return clear.mean() >= 0.5


def _cut_pairs(boxes, parts, gray, kinds=None):
    """Pares (i, j) de textos que un corte entre partes partió: i arriba del corte, j abajo."""
    pairs, used = [], set()
    for k in range(len(parts) - 1):
        cut = parts[k + 1]["y"]
        hu, hd = parts[k]["h"], parts[k + 1]["h"]
        up = [i for i, b in enumerate(boxes) if b and i not in used and b[1] < cut
              and cut - (b[1] + b[3]) <= CUT_NEAR * hu and (not kinds or kinds[i] != "sfx")]
        dn = [j for j, b in enumerate(boxes) if b and j not in used and b[1] + b[3] > cut
              and b[1] - cut <= CUT_NEAR * hd and b[1] >= cut - 0.02 * hd and (not kinds or kinds[j] != "sfx")]
        cand = []
        for i in up:
            for j in dn:
                if i == j:
                    continue
                a, b = boxes[i], boxes[j]
                ov = min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0])
                if ov > 0 and _same_bubble(gray, a, b):
                    cand.append((-ov, i, j))
        for _ov, i, j in sorted(cand):
            if i not in used and j not in used:
                used |= {i, j}
                pairs.append((i, j))
    return pairs


def _join_items(items, parts, gray):
    """Junta los textos leídos por partes que un corte partió (el mismo globo a los dos lados)."""
    boxes = [_bbox(it.get("box")) for it in items]
    pairs = _cut_pairs(boxes, parts, gray, [it.get("kind") for it in items])
    drop = set()
    for i, j in pairs:
        a, b = items[i], items[j]
        A, B = boxes[i], boxes[j]
        x0, y0 = min(A[0], B[0]), min(A[1], B[1])
        x1, y1 = max(A[0] + A[2], B[0] + B[2]), max(A[1] + A[3], B[1] + B[3])
        a["box"] = [x0, y0, x1 - x0, y1 - y0]
        a["orig"] = "\n".join(t for t in ((a.get("orig") or "").strip(), (b.get("orig") or "").strip()) if t)
        a["text"] = " ".join(t for t in ((a.get("text") or "").strip(), (b.get("text") or "").strip()) if t)
        a["_joined"] = True
        drop.add(j)
    return [it for k, it in enumerate(items) if k not in drop], len(pairs)


def _read_parts(p, read):
    """Lee la página con read(ruta) -> items; si es una página unida, parte por parte (cada una del tamaño de una
    página normal) y además una ventana del mismo alto centrada en cada corte: un texto que el corte parte se lee
    entero ahí, y reemplaza a los pedazos que leyeron las partes. Lo que aún quede partido se junta al final."""
    parts = _parts(p)
    if not parts:
        return read(page_path(p)), 0
    img = Image.open(page_path(p))
    img.load()
    W, H = img.size
    items, seam = [], []

    def run(td, name, box):
        f = Path(td) / name
        img.crop(box).convert("RGB").save(f)
        out = []
        for it in read(f) or []:
            if _bbox(it.get("box")):
                it["box"] = _shift_rect(it["box"], box[0], box[1])
                out.append(it)
        return out
    with tempfile.TemporaryDirectory() as td:
        for i, q in enumerate(parts):
            _check_cancel()
            items += run(td, f"parte{i}.png", (q["dx"], q["y"], q["dx"] + q["w"], q["y"] + q["h"]))
        for k in range(len(parts) - 1):
            _check_cancel()
            cut = parts[k + 1]["y"]
            half = min(parts[k]["h"], parts[k + 1]["h"]) // 2
            y0, y1 = max(0, cut - half), min(H, cut + half)
            for it in run(td, f"corte{k}.png", (0, y0, W, y1)):
                b = _bbox(it["box"])
                inside = (b[1] > y0 + 3 or y0 == 0) and (b[1] + b[3] < y1 - 3 or y1 == H)
                if b[1] < cut - 2 and b[1] + b[3] > cut + 2 and inside:  # cruza el corte y se leyó entero
                    seam.append(it)
    if seam:
        def ov(a, b):
            iw = min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0])
            ih = min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1])
            return max(0, iw) * max(0, ih) / max(1.0, a[2] * a[3])
        sb = [_bbox(it["box"]) for it in seam]
        items = [it for it in items if not any(ov(_bbox(it["box"]), b) > 0.3 for b in sb)] + seam
    return _join_items(items, parts, _gray(page_path(p)))


def _merge_status(pages):
    st = {q.get("status") for q in pages}
    if len(st) == 1:
        return st.pop()
    if st == {"empty"}:  # leídas, sin ningún texto
        return "empty"
    return "pending" if "pending" in st else "detected" if "detected" in st else "done"


@app.post("/api/pages/merge")
def merge_pages(body: dict = Body(...)):
    """Une páginas seguidas en una larga. Los textos que el corte partía se juntan en uno (se vuelve a borrar el
    globo entero y, si estaban traducidos, se traduce la frase completa)."""
    ids = [str(x) for x in body.get("ids") or []]
    if len(ids) < 2:
        raise HTTPException(400, "Elige al menos dos páginas seguidas")
    with LOCK:
        pages = load_index()
        pos = {p["id"]: i for i, p in enumerate(pages)}
        if any(i not in pos for i in ids):
            raise HTTPException(404, "Página no encontrada")
        idx = sorted(pos[i] for i in ids)
        if idx != list(range(idx[0], idx[0] + len(idx))):
            raise HTTPException(400, "Las páginas tienen que ser seguidas")
        src = [pages[i] for i in idx]
        ims = []
        for q in src:
            im = Image.open(page_path(q))
            im.load()
            ims.append(im.convert("RGB"))
        W = max(im.width for im in ims)
        H = sum(im.height for im in ims)
        if H > MERGE_MAX_H or W * H > MERGE_MAX_PX:
            raise HTTPException(400, f"Quedaría de {W}×{H} px: es demasiado alto para el navegador "
                                     f"(máximo {MERGE_MAX_H} px de alto). Une menos páginas.")
        # las partes originales (si una ya estaba unida, se mantienen sus partes)
        parts, offs, y = [], [], 0
        for q, im in zip(src, ims):
            dx = (W - im.width) // 2
            offs.append((dx, y))
            for sub in (_parts(q) or [{"name": q.get("name"), "y": 0, "dx": 0, "w": im.width, "h": im.height}]):
                parts.append({"name": sub.get("name"), "y": sub["y"] + y, "dx": sub["dx"] + dx, "w": sub["w"], "h": sub["h"]})
            y += im.height
        out = Image.new("RGB", (W, H), (255, 255, 255))
        for im, (dx, oy) in zip(ims, offs):
            out.paste(im, (dx, oy))
        nid = uuid.uuid4().hex[:12]
        all_jpg = all(Path(q["file"]).suffix.lower() in (".jpg", ".jpeg") for q in src)
        fname = nid + (".jpg" if all_jpg else ".png")
        if all_jpg:
            out.save(pages_dir() / fname, "JPEG", quality=95, subsampling=0)
        else:
            out.save(pages_dir() / fname, "PNG", compress_level=3)
        # lo que había en cada página, en su nuevo lugar
        bubbles, strokes, paint, groups, seen_l, seen_g = [], [], [], [], {}, set()
        raster = {}  # capa -> [(página, versión, dx, dy)]
        for q, (dx, oy) in zip(src, offs):
            st = q.get("state") or {}
            bubbles += [_shift_bubble(b, dx, oy) for b in st.get("bubbles") or []]
            strokes += [_shift_stroke(t, dx, oy) for t in st.get("strokes") or []]
            for l in st.get("paint") or []:
                if not isinstance(l, dict):
                    continue
                lid = str(l.get("id", ""))
                if lid not in seen_l:
                    seen_l[lid] = dict(l)
                    paint.append(seen_l[lid])
                if l.get("kind") == "raster" and l.get("px"):
                    raster.setdefault(lid, []).append((q["id"], str(l["px"]), dx, oy))
            for g in st.get("groups") or []:
                if isinstance(g, dict) and g.get("id") not in seen_g:
                    seen_g.add(g.get("id"))
                    groups.append(g)
        for lid, items in raster.items():
            if not _RASTER_ID.match(lid):
                continue
            lay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            for opid, rev, dx, oy in items:
                f = raster_dir() / f"{opid}_{lid}_{rev}.png"
                if f.exists():
                    im = Image.open(f)
                    im.load()
                    lay.paste(im.convert("RGBA"), (dx, oy))
            rev = uuid.uuid4().hex[:12]
            lay.save(raster_dir() / f"{nid}_{lid}_{rev}.png", "PNG", compress_level=3)
            seen_l[lid]["px"] = rev
        # globos partidos por un corte: uno solo, con el globo entero borrado de nuevo
        joined = 0
        boxes = [_bbox(b.get("src") or b.get("box")) if b.get("mode") != "box" else None for b in bubbles]
        pairs = _cut_pairs(boxes, parts, _gray(pages_dir() / fname), [b.get("kind") for b in bubbles])
        if pairs:
            img = cleaner.read_image(pages_dir() / fname)
            drop = set()
            for i, j in pairs:
                a, b = bubbles[i], bubbles[j]
                A, B = boxes[i], boxes[j]
                x0, y0 = min(A[0], B[0]), min(A[1], B[1])
                x1, y1 = max(A[0] + A[2], B[0] + B[2]), max(A[1] + A[3], B[1] + B[3])
                box = [int(x0), int(y0), int(x1 - x0), int(y1 - y0)]
                others = [bb for k, bb in enumerate(boxes) if bb and k not in (i, j) and bubbles[k].get("kind") != "sfx"]
                try:
                    c = _clean_one(img, nid, a["id"], box, others=others)
                except Exception as e:
                    print("  No se pudo borrar el globo unido:", e)
                    continue
                orig = "\n".join(t for t in ((a.get("orig") or "").strip(), (b.get("orig") or "").strip()) if t)
                text = " ".join(t for t in ((a.get("text") or "").strip(), (b.get("text") or "").strip()) if t)
                a.update({"orig": orig, "text": text, "src": box, "box": c["layout"], "patch": c["patch"],
                          "shape": c["shape"], "shapeAt": c["layout"][:2], "method": c["method"], "_retr": bool(text)})
                for k in ("patchOrig", "xpatch"):
                    a.pop(k, None)
                drop.add(j)
                joined += 1
            bubbles = [b for k, b in enumerate(bubbles) if k not in drop]
        names = [q.get("name") or "" for q in src]
        page = {"id": nid, "name": names[0] + (" + " + names[-1] if len(names) == 2 else f" … {names[-1]} ({len(names)})"),
                "file": fname, "w": W, "h": H, "status": _merge_status(src), "parts": parts,
                "state": {"bubbles": bubbles, "strokes": strokes, "paint": paint,
                          "vis": (src[0].get("state") or {}).get("vis") or {"bg": True, "clean": True}, "groups": groups}}
        pages[idx[0]:idx[-1] + 1] = [page]
        respaldo.before("Antes de unir páginas")
        save_index(pages)
    # los textos juntados que estaban traducidos: se traduce la frase entera (fuera del candado: puede tardar)
    retr = [b for b in page["state"]["bubbles"] if b.pop("_retr", False)]
    warn = ""
    if retr and body.get("translate", True):
        cfg = cfg_for_project()
        topts = memoria.attach(body.get("opts") if isinstance(body.get("opts"), dict) else {}, cfg)
        for b in retr:
            try:
                if cfg.get("mode") == "local" and cfg.get("local_translator") == "google":
                    b["text"] = llm.google_translate(b["orig"], topts.get("source", "ja"), topts.get("target", "es"))
                else:
                    b["text"] = llm.translate_text(cfg, b["orig"], topts) or b["text"]
                b["ai"] = [b["orig"], b["text"]]  # lo propuesto, para reconocer después tus correcciones
            except Exception as e:
                warn = f"No se pudo traducir de nuevo la frase unida: {e} Quedaron las dos traducciones juntas."
        with LOCK:
            pages = load_index()
            for q in pages:
                if q["id"] == nid:
                    q["state"]["bubbles"] = page["state"]["bubbles"]
            save_index(pages)
    return {"page": public(page), "joined": joined, "warning": warn}


@app.post("/api/pages/{pid}/split")
def split_page(pid: str):
    """Separa una página unida en sus páginas originales. Cada texto y trazo vuelve a la página donde está su
    centro (un globo que cruzaba el corte queda en una sola, cortado)."""
    with LOCK:
        pages = load_index()
        k = next((i for i, q in enumerate(pages) if q["id"] == pid), None)
        if k is None:
            raise HTTPException(404, "Página no encontrada")
        p = pages[k]
        parts = _parts(p)
        if not parts:
            raise HTTPException(400, "Esta página no está unida")
        img = Image.open(page_path(p))
        img.load()
        st = p.get("state") or {}
        ext = Path(p["file"]).suffix.lower()

        def part_of(yc):
            for i, q in enumerate(parts):
                if yc < q["y"] + q["h"]:
                    return i
            return len(parts) - 1
        new, crossed = [], 0
        for q in parts:
            nid = uuid.uuid4().hex[:12]
            crop = img.crop((q["dx"], q["y"], q["dx"] + q["w"], q["y"] + q["h"]))
            fname = nid + (".jpg" if ext in (".jpg", ".jpeg") else ".png")
            if fname.endswith(".jpg"):
                crop.convert("RGB").save(pages_dir() / fname, "JPEG", quality=95, subsampling=0)
            else:
                crop.save(pages_dir() / fname, "PNG", compress_level=3)
            new.append({"id": nid, "name": q.get("name") or p.get("name"), "file": fname, "w": q["w"], "h": q["h"],
                        "status": p.get("status", "pending"),
                        "state": {"bubbles": [], "strokes": [], "paint": [dict(l) for l in st.get("paint") or [] if isinstance(l, dict)],
                                  "vis": st.get("vis") or {"bg": True, "clean": True}, "groups": list(st.get("groups") or [])}})
        for b in st.get("bubbles") or []:
            r = _bbox(b.get("src") or b.get("box")) or [0, 0, 0, 0]
            i = part_of(r[1] + r[3] / 2)
            q = parts[i]
            if r[1] < q["y"] or r[1] + r[3] > q["y"] + q["h"]:
                crossed += 1
            new[i]["state"]["bubbles"].append(_shift_bubble(b, -q["dx"], -q["y"]))
        for t in st.get("strokes") or []:
            pts = t.get("pts") if isinstance(t.get("pts"), list) else None
            yc = (t.get("y", 0) + t.get("h", 0) / 2) if t.get("type") == "patch" else \
                (sum(pt[1] for pt in pts) / len(pts) if pts else 0)
            i = part_of(yc)
            new[i]["state"]["strokes"].append(_shift_stroke(t, -parts[i]["dx"], -parts[i]["y"]))
        for l in st.get("paint") or []:
            if isinstance(l, dict) and l.get("kind") == "raster" and l.get("px") and _RASTER_ID.match(str(l.get("id", ""))):
                f = raster_dir() / f"{pid}_{l['id']}_{l['px']}.png"
                if not f.exists():
                    continue
                lay = Image.open(f)
                lay.load()
                for q, n in zip(parts, new):
                    rev = uuid.uuid4().hex[:12]
                    lay.crop((q["dx"], q["y"], q["dx"] + q["w"], q["y"] + q["h"])).save(
                        raster_dir() / f"{n['id']}_{l['id']}_{rev}.png", "PNG", compress_level=3)
                    for nl in n["state"]["paint"]:
                        if nl.get("id") == l["id"]:
                            nl["px"] = rev
        pages[k:k + 1] = new
        save_index(pages)
    return {"pages": [public(n) for n in new], "crossed": crossed}


def _seam_has_bubble(a, b):
    """Mira la imagen alrededor del corte entre las páginas a y b (la mitad de abajo de una y la de arriba de la
    otra, pegadas) con el detector de globos local: ¿hay un globo o un texto que cruce el corte?"""
    import numpy as np
    import local_reader
    ia, ib = Image.open(page_path(a)).convert("RGB"), Image.open(page_path(b)).convert("RGB")
    W = max(ia.width, ib.width)
    ha, hb = min(ia.height, 800), min(ib.height, 800)
    im = Image.new("RGB", (W, ha + hb), (255, 255, 255))
    im.paste(ia.crop((0, ia.height - ha, ia.width, ia.height)), ((W - ia.width) // 2, 0))
    im.paste(ib.crop((0, 0, ib.width, hb)), ((W - ib.width) // 2, ha))
    import cv2
    arr = cv2.cvtColor(np.asarray(im), cv2.COLOR_RGB2BGR)
    local_reader._bubbles.load()
    texts, globos = local_reader._bubbles.detect(arr)
    for x, y, w, h, *_ in list(globos) + list(texts):
        if y < ha - 4 and y + h > ha + 4 and w > 0.08 * W:
            return True
    return False


@app.get("/api/cut_candidates")
def cut_candidates(scan: int = 0):
    """Páginas seguidas con un texto pegado al borde de abajo y otro pegado al de arriba de la siguiente, en el
    mismo lugar (un globo que el corte partió): las que conviene unir. Con scan=1 además se mira la imagen de cada
    corte con el detector de globos (encuentra los que aún no se detectaron o el OCR no leyó; tarda ~2 s por corte)."""
    pages = load_index()
    out = []
    if scan:
        try:
            for a, b in zip(pages, pages[1:]):
                _check_cancel()
                if a.get("skip") or b.get("skip"):
                    continue
                if _seam_has_bubble(a, b):
                    out.append({"a": a["id"], "b": b["id"]})
            return {"pairs": out, "scanned": True}
        except HTTPException:
            raise
        except Exception as e:  # sin el detector local (modo IA sin modelos): solo con lo ya detectado
            print("  No se pudo mirar los cortes con el detector:", e)
            out = []
    for a, b in zip(pages, pages[1:]):
        if a.get("skip") or b.get("skip"):
            continue
        ha, hb = a.get("h") or 0, b.get("h") or 0
        if not ha or not hb:
            continue
        lo = [_bbox(x.get("src") or x.get("box")) for x in (a.get("state") or {}).get("bubbles") or []
              if x.get("kind") != "sfx" and x.get("mode") != "box"]
        up = [_bbox(x.get("src") or x.get("box")) for x in (b.get("state") or {}).get("bubbles") or []
              if x.get("kind") != "sfx" and x.get("mode") != "box"]
        lo = [r for r in lo if r and ha - (r[1] + r[3]) <= CUT_NEAR * ha]
        up = [r for r in up if r and r[1] <= CUT_NEAR * hb]
        da = (( (b.get("w") or 0) - (a.get("w") or 0)) // 2)
        hit = any(min(r[0] + r[2], u[0] + u[2] - da) - max(r[0], u[0] - da) > 0.3 * min(r[2], u[2]) for r in lo for u in up)
        if hit:
            out.append({"a": a["id"], "b": b["id"]})
    return {"pairs": out}


@app.post("/api/pages/{pid}/translate")
def translate(pid: str, opts: dict = Body(...)):
    p = get_page(pid)
    cfg = cfg_for_project()
    opts = memoria.attach(opts, cfg)
    warn = ""
    detect = opts.get("translate") is False  # "Detectar textos": leer y borrar, pero sin traducir
    try:
        if cfg.get("mode") == "local":
            items, joined = _read_parts(p, lambda f: _local_read(f, {**opts, "extra": cfg.get("extra", ""), "translate": not detect}, cfg))
            if opts.get("sfx"):
                more, warn = _sfx_items(page_path(p), opts, cfg, items)
                items += more
        else:
            items, joined = _read_parts(p, lambda f: llm.translate_page(cfg, f, {**opts, "detect_only": detect},
                                                                        log_path=DATA / "respuestas_ia.log"))
        if joined and not detect:  # un globo partido por un corte: se traduce la frase entera, no los dos pedazos
            for it in items:
                if it.pop("_joined", False) and (it.get("orig") or "").strip():
                    _check_cancel()
                    try:
                        if cfg.get("mode") == "local" and cfg.get("local_translator") == "google":
                            it["text"] = llm.google_translate(it["orig"], opts.get("source", "ja"), opts.get("target", "es"))
                        else:
                            it["text"] = llm.translate_text(cfg, it["orig"], opts) or it.get("text", "")
                    except llm.LLMError:
                        pass
        none = not items  # la página no tiene texto: no es un error
        items = _drop_nontext(items, cfg, p.get("w") or 0, p.get("h") or 0)
        if not items:
            return {"bubbles": [], "warning": "" if none else "No quedó texto: todo era números, créditos o fichas (Configuración)."}
        if detect:
            for it in items:
                it["text"] = ""
        elif cfg.get("refine") and cfg.get("mode") != "local" and items:
            # modo IA con imagen: la segunda pasada revisa solo el texto (sin volver a mandar la imagen)
            fixed = llm.refine_translations(cfg, [it["orig"] for it in items], [it.get("text", "") for it in items], opts)
            for it, t in zip(items, fixed):
                it["text"] = t
    except llm.LLMError as e:
        raise HTTPException(400, str(e))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(500, f"{type(e).__name__}: {e}")
    for it in items:
        it.setdefault("text", "")
    _check_cancel()  # se canceló mientras se leía/traducía: no se tocan los parches de la página
    out = _build_bubbles(pid, page_path(p), items, opts.get("keep_ids"), cfg)
    return {"bubbles": out, "warning": f"No se pudieron buscar onomatopeyas: {warn}" if warn else ""}


MAX_BATCH_TEXTS, MAX_BATCH_CHARS = 120, 6000


# ---------- cancelar un proceso largo (detectar, traducir…) ----------
# El navegador manda X-Trabajo con cada pedido del proceso. Al cancelar, ese id queda marcado: lo que ya está
# preguntándole a la IA o leyendo con el OCR termina solo (no se puede cortar a la mitad), pero su resultado se
# descarta ANTES de borrar los parches viejos o escribir algo, así la página queda como estaba.
CANCELLED = collections.OrderedDict()  # id de trabajo -> hora


@app.post("/api/cancel")
def cancel_job(body: dict = Body(default={})):
    job = str((body or {}).get("job") or "")[:40]
    if job:
        CANCELLED[job] = time.time()
        while len(CANCELLED) > 200:
            CANCELLED.popitem(last=False)
    return {"ok": True}


def _check_cancel():
    job = _REQ_JOB.get()
    if job and job in CANCELLED:
        raise HTTPException(409, "Cancelado")


@app.post("/api/translate_batch")
def translate_batch(body: dict = Body(...)):
    """Modo local: lee varias páginas en tu PC y traduce todos sus textos en una sola consulta a la IA
    (más contexto entre páginas y muchas menos solicitudes)."""
    cfg = cfg_for_project()
    if cfg.get("mode") != "local":
        raise HTTPException(400, "Traducir varias páginas juntas solo funciona en el modo de lectura Local")
    opts = memoria.attach(body.get("opts") or {}, cfg)
    keep = body.get("keep") or {}
    pages = [get_page(pid) for pid in body.get("ids", [])]
    page_no = {q["id"]: i + 1 for i, q in enumerate(load_index())}
    ropts = {**opts, "extra": cfg.get("extra", "")}
    read, errors = {}, {}
    for p in pages:
        _check_cancel()
        try:
            read[p["id"]] = _read_parts(p, lambda f: _local_read(f, {**ropts, "translate": False}, cfg))[0]
            read[p["id"]] = _drop_nontext(read[p["id"]], cfg, p.get("w") or 0, p.get("h") or 0)
        except HTTPException as e:
            errors[p["id"]] = e.detail
        except Exception as e:
            errors[p["id"]] = f"{type(e).__name__}: {e}"
    order = [p for p in pages if p["id"] in read]
    # se arman tandas de páginas enteras que no pasen los límites de una consulta
    chunks, cur, n, chars = [], [], 0, 0
    for p in order:
        its = read[p["id"]]
        t = len(its)
        c = sum(len(it["orig"]) for it in its)
        if cur and (n + t > MAX_BATCH_TEXTS or chars + c > MAX_BATCH_CHARS):
            chunks.append(cur)
            cur, n, chars = [], 0, 0
        cur.append(p)
        n, chars = n + t, chars + c
    if cur:
        chunks.append(cur)
    import local_reader
    detect = opts.get("translate") is False
    try:
        for ch in ([] if detect else chunks):
            _check_cancel()
            texts, labels, refs = [], [], []
            for i, p in enumerate(ch):
                for it in read[p["id"]]:
                    if not (it.get("orig") or "").strip():  # «no se pudo leer»: nada que traducir
                        continue
                    texts.append(it["orig"])
                    labels.append(page_no.get(p["id"], i + 1))
                    refs.append(it)
            trans = local_reader.translate_texts(cfg, texts, opts, labels=labels)
            for it, t in zip(refs, trans):
                it["text"] = t
    except llm.LLMError as e:
        raise HTTPException(400, str(e))
    results, warns, ready, empty = {}, [], [], []
    for p in order:
        _check_cancel()
        items = read[p["id"]]
        if opts.get("sfx"):
            more, w = _sfx_items(page_path(p), opts, cfg, items)
            if more:
                items = _drop_nontext(items + more, cfg, p.get("w") or 0, p.get("h") or 0)
            if w:
                warns.append(w)
        for it in items:
            if detect:
                it["text"] = ""
            it.setdefault("text", "")
        if not items:
            empty.append(p["id"])  # una página de puro dibujo: no es un error
            continue
        ready.append((p, items))
    # última oportunidad de cancelar: desde aquí se reemplazan los parches de TODAS las páginas de la tanda
    # (es rápido); cortar a la mitad dejaría alguna página sin sus parches viejos y sin recibir los nuevos
    _check_cancel()
    for p, items in ready:
        results[p["id"]] = _build_bubbles(p["id"], page_path(p), items, keep.get(p["id"]), cfg)
    return {"results": results, "errors": errors, "empty": empty,
            "warning": f"No se pudieron buscar onomatopeyas: {warns[0]}" if warns else ""}


@app.post("/api/translate_texts")
def translate_texts_ep(body: dict = Body(...)):
    """Traduce textos ya detectados (y quizá corregidos a mano), de una o varias páginas, sin volver a leer
    las imágenes. body: {items: [{page, id, orig}], opts}. Devuelve {translations: {id: texto}}."""
    cfg = cfg_for_project()
    opts = memoria.attach(body.get("opts") or {}, cfg)
    items = [it for it in body.get("items", []) if (it.get("orig") or "").strip()]
    if not items:
        return {"translations": {}}
    page_no = {q["id"]: i + 1 for i, q in enumerate(load_index())}
    multi = len({it.get("page") for it in items}) > 1
    chunks, cur, chars = [], [], 0
    for it in items:  # tandas que no pasen los límites de una consulta
        c = len(it["orig"])
        if cur and (len(cur) >= MAX_BATCH_TEXTS or chars + c > MAX_BATCH_CHARS):
            chunks.append(cur)
            cur, chars = [], 0
        cur.append(it)
        chars += c
    if cur:
        chunks.append(cur)
    import local_reader
    out = {}
    try:
        for ch in chunks:
            _check_cancel()
            texts = [it["orig"] for it in ch]
            labels = [page_no.get(it.get("page"), 1) for it in ch] if multi else None
            if cfg.get("mode") == "local":
                trans = local_reader.translate_texts(cfg, texts, opts, labels=labels)
            else:
                trans = llm.translate_blocks(cfg, texts, opts, labels=labels)
            for it, t in zip(ch, trans):
                out[it["id"]] = t
    except llm.LLMError as e:
        raise HTTPException(400, str(e))
    return {"translations": out}


@app.post("/api/shorten")
def shorten_ep(body: dict = Body(...)):
    """Versiones más cortas de los textos que no entran en su globo. body: {items: [{id, orig, text, max, word}], opts} -> {options: {id: [texto, …]}}"""
    cfg = cfg_for_project()
    items = [it for it in body.get("items") or [] if isinstance(it, dict) and str(it.get("text") or "").strip()]
    out = {}
    try:
        for i in range(0, len(items), 40):
            _check_cancel()
            ch = items[i:i + 40]
            for it in ch:
                it["max"], it["word"] = max(3, int(it.get("max") or 0)), max(0, int(it.get("word") or 0))
            for it, o in zip(ch, llm.shorten(cfg, ch, body.get("opts") or {})):
                out[it["id"]] = o
    except llm.LLMError as e:
        raise HTTPException(400, str(e))
    _check_cancel()
    return {"options": out}


@app.post("/api/pages/{pid}/read_region")
def read_region(pid: str, body: dict = Body(...)):
    """Herramienta "Leer zona": lee y traduce lo que el usuario encerró (una onomatopeya, un globo que faltó)."""
    import base64
    import cv2
    p = get_page(pid)
    cfg = cfg_for_project()
    opts = memoria.attach(body.get("opts") or {}, cfg)
    x, y, w, h = [int(v) for v in body["box"]]
    img = cleaner.read_image(page_path(p))
    H, W = img.shape[:2]
    poly = body.get("poly")
    poly = [[float(a), float(b)] for a, b in poly] if poly and len(poly) >= 3 else None
    tilt = 0.0
    if poly:  # lazo / puntos: solo lo de adentro del contorno, enderezado si el texto está ladeado
        import numpy as _np
        bx, by, bw, bh = cv2.boundingRect(_np.array(poly, _np.float32))
        x, y, w, h = max(0, bx), max(0, by), min(W - max(0, bx), bw), min(H - max(0, by), bh)
        if w < 6 or h < 6:
            raise HTTPException(400, "La zona es demasiado chica")
        crop, tilt = cleaner.poly_crop(img, poly)
    else:
        pad = int(0.06 * max(w, h)) + 4
        x0, y0, x1, y1 = max(0, x - pad), max(0, y - pad), min(W, x + w + pad), min(H, y + h + pad)
        if x1 - x0 < 6 or y1 - y0 < 6:
            raise HTTPException(400, "La zona es demasiado chica")
        crop = img[y0:y1, x0:x1]
    try:
        if body.get("reader", "ai") == "ocr":
            import local_reader
            from PIL import Image as _I
            src = opts.get("source", "ja")
            orig = local_reader.read_block(_I.fromarray(cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)),
                                           "ja" if src == "auto" else src, cfg, zone=True).strip()
            text = local_reader.translate_texts(cfg, [orig], opts)[0] if orig and body.get("translate", True) else ""
            kind = "bubble"
        else:
            ok, buf = cv2.imencode(".png", crop)
            orig, text, kind = llm.read_crop(cfg, base64.b64encode(buf.tobytes()).decode(), opts)
            if not body.get("translate", True):
                text = ""
    except llm.LLMError as e:
        raise HTTPException(400, str(e))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(500, f"{type(e).__name__}: {e}")
    if not orig and not text and body.get("translate", True):
        raise HTTPException(400, "No se encontró texto en esa zona")
    bid = uuid.uuid4().hex[:8]
    # el globo no se extiende más allá de la zona marcada (con el mismo margen con que se leyó)
    lp = int(0.06 * max(w, h)) + 4
    limit = [x - lp, y - lp, w + 2 * lp, h + 2 * lp]
    c = _clean_one(img, pid, bid, [x, y, w, h], art=kind == "sfx", others=body.get("others") or (), poly=poly,
                   limit=limit)
    rot = 0.0
    if poly and abs(tilt) >= cleaner.MIN_TILT:  # texto ladeado: el cuadro de la traducción va girado igual
        rb, rot = cleaner.poly_rect(poly)
        box, shape = [int(round(v)) for v in rb], None
    elif c["method"] == "bubble":
        box, shape = c["layout"], c["shape"]
    else:
        box, shape = [x, y, w, h], None
    out = {"id": bid, "kind": kind, "orig": orig, "text": text, "src": [x, y, w, h], "box": box,
           "patch": c["patch"], "shape": shape, "shapeAt": box[:2], "method": c["method"], "added": True}
    if c.get("fg"):  # recuadro oscuro: la letra va en el color de la original
        out["color"] = c["fg"]
    if rot:
        out["rot"] = round(rot, 1)
    return {"bubble": out}


def _local_read(path, opts, cfg):
    import importlib.util
    missing = [m for m in ("onnxruntime", "onnx") if importlib.util.find_spec(m) is None]
    if opts.get("source", "ja") in ("ja", "auto") and importlib.util.find_spec("manga_ocr") is None:
        missing.append("manga-ocr")
    if missing:
        raise HTTPException(400, "Para el modo local falta instalar: " + ", ".join(missing)
                            + ". Cierra la app y abre " + ("iniciar.bat" if sys.platform == "win32" else "iniciar.sh")
                            + " de nuevo (lo instala solo).")
    import local_reader
    try:
        return local_reader.read_page(path, opts, cfg, status=lambda s: print("  " + s),
                                      translate=opts.get("translate", True))
    except RuntimeError as e:  # p. ej. falta el OCR de Windows para ese idioma
        raise HTTPException(400, str(e))


@app.post("/api/pages/{pid}/clean")
def clean(pid: str, body: dict = Body(...)):
    """body: {"id": bubble_id, "box": [x,y,w,h]} -> nuevo parche."""
    p = get_page(pid)
    cfg_for_project()
    img = cleaner.read_image(page_path(p))
    return _clean_one(img, pid, body["id"], body["box"], art=body.get("kind") == "sfx", others=body.get("others") or (),
                      limit=body.get("limit"))


def _clean_flags(profiles=False):
    return {"skip_numbers": True, "skip_credits": True, "skip_profiles": bool(profiles)}


def _repeated_bubbles(pages):
    """Marca los textos que se repiten como marca de agua en 3 páginas o más.

    No mira el color: agrupa por el mismo texto (normalizado) o, si es latino, por la misma
    posición y tamaño en el borde. Los números de página se excluyen. Así funciona en capítulos
    en blanco y negro, a color, en otro idioma o con otra tipografía."""
    groups = {}
    for p in pages:
        W, H = p.get("w") or 0, p.get("h") or 0
        if not W or not H:
            continue
        for b in (p.get("state") or {}).get("bubbles") or []:
            text = (b.get("orig") or "").strip()
            norm = re.sub(r"\s+", "", unicodedata.normalize("NFKC", text))
            if not norm or _NUM_ONLY.match(norm):
                continue
            x, y, w, h = [float(v) for v in (b.get("box") or (0, 0, 0, 0))]
            if not (x < 0.12 * W or x + w > 0.88 * W or y < 0.08 * H or y + h > 0.92 * H):
                continue
            if w > 0.45 * W or h > 0.18 * H:
                continue
            latin = bool(_LATIN.search(norm))
            if not latin and (len(norm) < 4 or norm.endswith(("、", "。", "…", "！", "？"))):
                continue
            gx = int(round(x / W * 25)); gy = int(round(y / H * 25))
            gw = int(round(w / W * 25)); gh = int(round(h / H * 25))
            keys = [("t", norm, gx, gy, gw, gh)] if len(norm) >= 3 else []
            if latin and not _CJK.search(norm):
                keys.append(("g", gx, gy, gw, gh))
            for key in keys:
                groups.setdefault(key, []).append((p["id"], b))
    drop = set()
    for arr in groups.values():
        if len({pid for pid, b in arr}) >= 3:
            drop.update((pid, b["id"]) for pid, b in arr)
    return drop


@app.post("/api/pages/{pid}/clean_detected")
def clean_detected_page(pid: str, body: dict = Body(default={})):
    """Quita números y créditos de una página ya detectada (y fichas con profiles=true)."""
    profiles = bool((body or {}).get("profiles"))
    with LOCK:
        pages = load_index()
        for p in pages:
            if p["id"] != pid:
                continue
            state = p.get("state") or {}
            items = state.get("bubbles") or []
            keep = _drop_nontext(items, _clean_flags(profiles), p.get("w") or 0, p.get("h") or 0)
            kept = {id(b) for b in keep}
            removed = [b for b in items if id(b) not in kept]
            state["bubbles"] = keep
            p["state"] = state
            if cfg_for_project().get("skip_repeated", True):
                rep = _repeated_bubbles(pages)
                extra = [b for b in keep if (p["id"], b["id"]) in rep]
                if extra:
                    state["bubbles"] = [b for b in keep if (p["id"], b["id"]) not in rep]
                    removed += extra
            # los parches quedan en disco: con Deshacer el texto vuelve con su borrado
            save_index(pages)
            return {"removed": len(removed), "state": state}
        raise HTTPException(404, "Página no encontrada")


@app.post("/api/clean_detected")
def clean_detected_all(body: dict = Body(default={})):
    """Quita números, créditos y fichas de todas las páginas del capítulo."""
    profiles = bool((body or {}).get("profiles"))
    removed, n_pages = [], 0
    with LOCK:
        pages = load_index()
        for p in pages:
            state = p.get("state") or {}
            items = state.get("bubbles") or []
            keep = _drop_nontext(items, _clean_flags(profiles), p.get("w") or 0, p.get("h") or 0)
            if len(keep) == len(items):
                continue
            kept = {id(b) for b in keep}
            removed += [b for b in items if id(b) not in kept]
            state["bubbles"] = keep
            p["state"] = state
            n_pages += 1
        if n_pages:
            save_index(pages)  # los parches quedan en disco (Deshacer)
        if cfg_for_project().get("skip_repeated", True):
            rep = _repeated_bubbles(pages)
            extra = []
            for p in pages:
                state = p.get("state") or {}
                keep = [b for b in state.get("bubbles") or [] if (p["id"], b["id"]) not in rep]
                if len(keep) != len(state.get("bubbles") or []):
                    extra += [b for b in state["bubbles"] if (p["id"], b["id"]) in rep]
                    state["bubbles"] = keep
                    p["state"] = state
            if extra:
                save_index(pages)
                removed += extra
                n_pages = max(1, n_pages)
    return {"removed": len(removed), "pages": n_pages}


@app.post("/api/pages/{pid}/patch_image")
async def save_patch_image(pid: str, bid: str = Form(...), x: int = Form(...), y: int = Form(...),
                           file: UploadFile = File(...)):
    """El borrado de un texto retocado a mano en el editor («Editar borrado»). Se guarda como archivo nuevo
    (el anterior queda para poder deshacer)."""
    get_page(pid)
    if not _RASTER_ID.match(bid):
        raise HTTPException(400, "Texto inválido")
    try:
        im = Image.open(io.BytesIO(await file.read()))
        im.load()
        im = im.convert("RGBA")
    except Exception:
        raise HTTPException(400, "Imagen inválida")
    name = f"{pid}_{bid}_{uuid.uuid4().hex[:6]}.png"
    im.save(patches_dir() / name, "PNG", compress_level=3)
    return {"x": int(x), "y": int(y), "w": im.width, "h": im.height, "url": f"{proj_url()}/patches/{name}"}


@app.post("/api/pages/{pid}/text_mask")
async def save_text_mask(pid: str, bid: str = Form(...), file: UploadFile = File(...)):
    """La máscara de un texto («Pintar máscara»): lo pintado oculta el texto ahí. Archivo nuevo cada vez (el
    anterior queda para poder deshacer). Empieza con «m_» para que limpiar o detectar de nuevo no la borre."""
    get_page(pid)
    if not _RASTER_ID.match(bid):
        raise HTTPException(400, "Texto inválido")
    try:
        im = Image.open(io.BytesIO(await file.read()))
        im.load()
        im = im.convert("RGBA")
    except Exception:
        raise HTTPException(400, "Imagen inválida")
    if im.width > 4096 or im.height > 4096:
        raise HTTPException(400, "Máscara demasiado grande")
    name = f"m_{pid}_{bid}_{uuid.uuid4().hex[:6]}.png"
    im.save(patches_dir() / name, "PNG", compress_level=6)
    return {"w": im.width, "h": im.height, "url": f"{proj_url()}/patches/{name}"}


ERASE_ENGINES = {"lama", "color", "chatgpt", "openai", "gemini"}


def _erase_crop(img, m, engine):
    """Reconstruye lo marcado (m: 0/1) en el recorte img con el motor elegido. Devuelve (imagen, método)."""
    import cv2
    import httpx
    import zonas
    if engine == "color":
        try:
            return zonas.quitar_color(img, m), "color"
        except zonas.ZonaError as err:
            raise HTTPException(400, str(err))
    if engine in zonas.NUBE:
        _check_cancel()
        try:
            return zonas.nube(engine, img, m, load_config()), engine
        except zonas.ZonaError as err:
            raise HTTPException(400, str(err))
        except httpx.HTTPError as err:
            raise HTTPException(502, f"No se pudo conectar con el servicio: {err}")
    try:
        return lama.inpaint(img, m, status=lambda t: print("  " + t)), "lama"
    except Exception as err:
        print("  LaMa no disponible, se usa el borrado simple:", err)
        return cv2.inpaint(img, m * 255, 5, cv2.INPAINT_TELEA), "simple"


def _save_patch(pid, out, m, ox, oy):
    import numpy as np
    ys, xs = np.nonzero(m)
    a0, a1, b0, b1 = int(xs.min()), int(xs.max()) + 1, int(ys.min()), int(ys.max()) + 1
    name = f"e_{pid}_{uuid.uuid4().hex[:8]}.png"
    cleaner.write_png(patches_dir() / name, out[b0:b1, a0:a1])
    return {"x": ox + a0, "y": oy + b0, "w": a1 - a0, "h": b1 - b0, "url": f"{proj_url()}/patches/{name}"}


@app.post("/api/pages/{pid}/erase")
async def erase(pid: str, image: UploadFile = File(...), mask: UploadFile = File(...),
                x: int = Form(...), y: int = Form(...), engine: str = Form("lama")):
    """Herramienta "Borrar IA": reconstruye la zona pintada (LaMa, marca de color o una IA en la nube)."""
    import cv2
    import numpy as np
    from starlette.concurrency import run_in_threadpool
    get_page(pid)
    if engine not in ERASE_ENGINES:
        raise HTTPException(400, "Motor de borrado desconocido")
    img = cv2.imdecode(np.frombuffer(await image.read(), np.uint8), cv2.IMREAD_COLOR)
    m = cv2.imdecode(np.frombuffer(await mask.read(), np.uint8), cv2.IMREAD_GRAYSCALE)
    if img is None or m is None or img.shape[:2] != m.shape[:2]:
        raise HTTPException(400, "Imagen o máscara inválida")
    m = (m > 127).astype(np.uint8)
    if not m.any():
        raise HTTPException(400, "No hay nada marcado para borrar")
    out, method = await run_in_threadpool(_erase_crop, img, m, engine)
    _check_cancel()
    return {**_save_patch(pid, out, m, x, y), "method": method}


@app.post("/api/pages/{pid}/erase_repeat")
async def erase_repeat(pid: str, mask: UploadFile = File(...), x: int = Form(...), y: int = Form(...),
                       engine: str = Form("lama"), umbral: float = Form(0.6)):
    """Busca en las otras páginas del capítulo la marca que se borró en esta (cerca del mismo lugar) y la borra
    igual. La marca se toma de la imagen original de esta página, dentro de lo pintado."""
    import cv2
    import numpy as np
    import zonas
    from starlette.concurrency import run_in_threadpool
    src_page = get_page(pid)
    if engine not in ERASE_ENGINES:
        raise HTTPException(400, "Motor de borrado desconocido")
    mk = cv2.imdecode(np.frombuffer(await mask.read(), np.uint8), cv2.IMREAD_GRAYSCALE)
    if mk is None:
        raise HTTPException(400, "Máscara inválida")
    mk = (mk > 127).astype(np.uint8)
    if not mk.any():
        raise HTTPException(400, "No hay nada marcado")
    umbral = min(0.95, max(0.3, umbral))

    def work():
        src = cv2.imread(str(page_path(src_page)), cv2.IMREAD_COLOR)
        if src is None:
            raise HTTPException(400, "No se pudo leer la imagen de esta página")
        ys, xs = np.nonzero(mk)
        a0, a1, b0, b1 = int(xs.min()), int(xs.max()) + 1, int(ys.min()), int(ys.max()) + 1
        box = (x + a0, y + b0, a1 - a0, b1 - b0)
        tm = mk[b0:b1, a0:a1]
        hechas, sin = [], []
        for q in load_index():
            if q["id"] == pid:
                continue
            _check_cancel()
            dst = cv2.imread(str(page_path(q)), cv2.IMREAD_COLOR)
            if dst is None:
                continue
            hit = zonas.buscar(src, box, tm, dst)
            if not hit or hit[2] < umbral:
                sin.append(q["id"])
                continue
            hx, hy, score, sc = hit
            m2 = tm if abs(sc - 1) <= 0.01 else cv2.resize(tm, (max(1, round(tm.shape[1] * sc)), max(1, round(tm.shape[0] * sc))),
                                                        interpolation=cv2.INTER_NEAREST)
            th, tw = m2.shape
            pad = max(64, th, tw)
            H, W = dst.shape[:2]
            cx0, cy0 = max(0, hx - pad), max(0, hy - pad)
            cx1, cy1 = min(W, hx + tw + pad), min(H, hy + th + pad)
            crop = dst[cy0:cy1, cx0:cx1].copy()
            m = np.zeros(crop.shape[:2], np.uint8)
            ox, oy = hx - cx0, hy - cy0
            m[oy:oy + th, ox:ox + tw] = m2[:crop.shape[0] - oy, :crop.shape[1] - ox]
            if not m.any():
                continue
            try:
                out, method = _erase_crop(crop, m, engine)
            except HTTPException as err:
                if err.status_code == 409:
                    raise
                sin.append(q["id"])
                continue
            hechas.append({"page": q["id"], "score": round(score, 3), "method": method,
                           **_save_patch(q["id"], out, m, cx0, cy0)})
        return {"done": hechas, "missing": sin}
    return await run_in_threadpool(work)


# ---------- proyectos ----------
@app.get("/api/projects")
def projects():
    return {"current": current_project(), "projects": list_projects(), "series": list_series()}


@app.post("/api/projects")
def new_project(body: dict = Body(...)):
    chapter = (body.get("chapter") or "").strip()
    pid = create_project((body.get("name") or "").strip() or ("" if chapter else "Proyecto nuevo"),
                         body.get("series"), chapter)
    set_current(pid)
    return {"id": pid}


# ---------- abrir desde mis carpetas: la carpeta de trabajos del PC (también desde la tablet) ----------
# En ⚙ Configuración se elige una carpeta del PC (p. ej. F:\ProgresoTraduccion), con una subcarpeta por serie y
# dentro los capítulos (.cbz, .zip, imágenes o carpetas de imágenes). Se puede recorrer y abrir desde cualquier
# dispositivo, pero nunca salir de esa carpeta, ni borrar o cambiar nada en ella: solo se lee.
FOLDER_FILES = {".cbz", ".zip", ".yoti"} | IMG_EXT


def _work_root():
    r = str(load_config().get("work_root") or "").strip().strip('"')
    if not r:
        raise HTTPException(400, "Primero elige la carpeta de tus trabajos en ⚙ Configuración (desde el PC).")
    root = Path(r).expanduser()
    if not root.is_dir():
        raise HTTPException(400, f"No encuentro la carpeta de trabajos «{r}». Revísala en ⚙ Configuración.")
    return root.resolve()


def _inside(root, rel):
    """La ruta pedida, siempre dentro de la carpeta de trabajos (sin «..», sin rutas absolutas ni enlaces que salgan)."""
    rel = str(rel or "").replace("\\", "/").strip("/")
    if rel.startswith("/") or re.match(r"^[A-Za-z]:", rel) or any(part == ".." for part in rel.split("/")):
        raise HTTPException(400, "Ruta no válida")
    t = (root / rel).resolve() if rel else root
    if t != root and root not in t.parents:
        raise HTTPException(400, "Ruta no válida")
    return t


def _folder_images(d):
    try:
        return sorted((f for f in d.iterdir() if f.is_file() and f.suffix.lower() in IMG_EXT), key=lambda f: natural_key(f.name))
    except OSError:
        return []


def _chapter_from_name(stem):
    """«Chapter 14» → ("14", ""), «Capítulo 8.5 - Título» → ("8.5", "Título"), «Extra» → ("", "Extra")."""
    t = re.sub(r"[_]+", " ", stem).strip()
    num_re = r"\.?\s*(\d+(?:[.,]\d+)?)"
    m = re.search(r"(?:chapter|cap[ií]tulo|cap|ch|ep(?:isodio|isode)?|#)" + num_re, t, re.I) \
        or re.search(r"(?<![\d.])(\d+(?:[.,]\d+)?)(?![\d])", re.sub(r"(?:vol(?:umen|ume)?|tomo)\.?\s*\d+", lambda x: " " * len(x.group(0)), t, flags=re.I)) \
        or re.search(r"(?:vol(?:umen|ume)?|tomo)" + num_re, t, re.I)
    if not m:
        return "", t
    num = m.group(1).replace(",", ".")
    num = re.sub(r"^0+(?=\d)", "", num)
    rest = (t[:m.start()] + " " + t[m.end():]).strip(" -–—:.")
    rest = re.sub(r"^(chapter|cap[ií]tulo|cap|ch)\b\.?", "", rest, flags=re.I).strip(" -–—:.")
    rest = re.sub(r"\b(?:vol(?:umen|ume)?|tomo)\.?\s*\d+\b", "", rest, flags=re.I).strip(" -–—:.")
    return num, rest


@app.get("/api/folders")
def folders(path: str = ""):
    root = _work_root()
    d = _inside(root, path)
    if not d.is_dir():
        raise HTTPException(404, "No está esa carpeta")
    rel = "" if d == root else d.relative_to(root).as_posix()
    imported = {}
    for p in list_projects():
        if p.get("source"):
            imported.setdefault(p["source"], []).append({"id": p["id"], "label": _chapter_label(p)})
    out = []
    try:
        kids = sorted(d.iterdir(), key=lambda f: (not f.is_dir(), natural_key(f.name)))
    except OSError as e:
        raise HTTPException(400, f"No se pudo leer la carpeta: {e}")
    for f in kids:
        if f.name.startswith((".", "$", "~")) or f.name.lower() in ("thumbs.db", "desktop.ini"):
            continue
        try:
            st = f.stat()
        except OSError:
            continue
        r = f.relative_to(root).as_posix()
        if f.is_dir():
            n = len(_folder_images(f))
            out.append({"name": f.name, "rel": r, "type": "dir", "images": n, "mtime": st.st_mtime, "chapter": _chapter_from_name(f.name)[0],
                        "imported": imported.get(r, [])})
        elif f.suffix.lower() in FOLDER_FILES:
            out.append({"name": f.name, "rel": r, "type": "file", "size": st.st_size, "mtime": st.st_mtime, "chapter": _chapter_from_name(f.stem)[0],
                        "kind": "yoti" if f.suffix.lower() == ".yoti" else "zip" if f.suffix.lower() in (".cbz", ".zip") else "img", "imported": imported.get(r, [])})
    parts = rel.split("/") if rel else []
    return {"root": root.name or str(root), "path": rel, "parent": "/".join(parts[:-1]) if parts else None,
            "crumbs": [{"name": n, "path": "/".join(parts[:i + 1])} for i, n in enumerate(parts)], "entries": out}


def _import_into(target_pid, src):
    """Pasa las páginas de `src` (un .cbz/.zip, una imagen o una carpeta de imágenes) al capítulo `target_pid`."""
    tok = _REQ_PROJECT.set(target_pid)
    try:
        new = []
        if src.is_dir():
            for f in _folder_images(src):
                new.append(add_image_bytes(f.name, f.read_bytes()))
        elif src.suffix.lower() in (".cbz", ".zip"):
            with zipfile.ZipFile(src) as z:
                names = sorted((n for n in z.namelist()
                                if Path(n).suffix.lower() in IMG_EXT and not n.startswith("__MACOSX")), key=natural_key)
                for n in names:
                    new.append(add_image_bytes(n, z.read(n)))
        elif src.suffix.lower() in IMG_EXT:
            new.append(add_image_bytes(src.name, src.read_bytes()))
        new.sort(key=lambda p: natural_key(p["name"]))
        with LOCK:
            save_index(load_index() + new)
        return len(new)
    finally:
        _REQ_PROJECT.reset(tok)


@app.post("/api/folders/import")
def folders_import(body: dict = Body(...)):
    """Abre archivos de la carpeta de trabajos: cada uno como capítulo nuevo (en la serie con el nombre de su carpeta)
    o todos al capítulo abierto (mode = "current")."""
    root = _work_root()
    items = [str(x) for x in (body.get("items") or [])][:200]
    if not items:
        raise HTTPException(400, "No elegiste ningún archivo")
    mode = body.get("mode") or "new"
    srcs = []
    for rel in items:
        t = _inside(root, rel)
        if not t.exists() or (t.is_file() and t.suffix.lower() not in FOLDER_FILES):
            raise HTTPException(400, f"No se puede abrir «{rel}»")
        srcs.append(t)
    srcs.sort(key=lambda f: natural_key(f.name))
    done = []
    if mode == "current":
        if any(t.suffix.lower() == ".yoti" for t in srcs):
            raise HTTPException(400, "Un .yoti es un capítulo completo: ábrelo con «Crear capítulos nuevos»")
        pid = current_project()
        if not pid:
            raise HTTPException(400, "No hay un capítulo abierto")
        for t in srcs:
            _check_cancel()
            try:
                n = _import_into(pid, t)
            except (zipfile.BadZipFile, OSError) as e:
                raise HTTPException(400, f"No se pudo abrir {t.name}: {e}")
            done.append({"id": pid, "pages": n, "name": t.name})
        return {"mode": "current", "done": done}
    series = list_series()
    for t in srcs:
        _check_cancel()
        if t.suffix.lower() == ".yoti" and t.is_file():
            done += respaldo.read_yoti(t)
            series = list_series()
            continue
        rel = t.relative_to(root).as_posix()
        top = rel.split("/")[0] if "/" in rel else ""
        sid = None
        if top:  # la carpeta de primer nivel es la serie: la misma de la biblioteca (por nombre) o una nueva
            hit = next((x for x in series if str(x.get("name", "")).strip().lower() == top.strip().lower()), None)
            if not hit:
                import time
                hit = {"id": "s" + uuid.uuid4().hex[:8], "name": top, "type": "serie", "glossary": "", "created": time.time()}
                series.append(hit)
                save_series(series)
            sid = hit["id"]
        num, name = _chapter_from_name(t.stem if t.is_file() else t.name)
        if top and name.strip().lower() == top.strip().lower():  # «Serie Ch. 21»: el nombre de la serie no es el título
            name = ""
        pid = create_project(name, sid, num, source=rel)
        try:
            n = _import_into(pid, t)
        except (zipfile.BadZipFile, OSError) as e:
            raise HTTPException(400, f"No se pudo abrir {t.name}: {e}")
        done.append({"id": pid, "pages": n, "name": t.name, "chapter": num, "series": sid})
    return {"mode": "new", "done": done}


# ---------- idioma del original de cada obra ----------
def _guess_lang(series, pid):
    """Por los originales ya leídos: hangul = coreano, kana = japonés. "" si no se puede saber (letras latinas, solo hanzi)."""
    ps = [p for p in list_projects() if p["id"] == pid or (series and p["series"] == series)]
    n, seen = {"ko": 0, "ja": 0}, 0
    for p in sorted(ps, key=lambda p: natural_key(p.get("chapter") or ""), reverse=True):
        d = project_dir(p["id"])
        t = "".join(str(b.get("orig") or "") for q in (_read_json(d / "pages.json", []) if d else [])
                    for b in (q.get("state") or {}).get("bubbles") or [] if isinstance(b, dict))
        k, j = len(re.findall(r"[가-힣]", t)), len(re.findall(r"[ぁ-ゟ゠-ヿ]", t))
        n["ko"], n["ja"] = n["ko"] + k, n["ja"] + j
        seen += k + j > 30
        if seen >= 3:
            break
    a, b = sorted(n, key=n.get, reverse=True)
    return a if n[a] >= 10 and n[a] > 3 * n[b] else ""


@app.get("/api/obra/idioma")
def work_lang():
    meta = project_meta()
    ser = get_series(meta.get("series"))
    lang = (ser or meta).get("lang") or ""
    return {"lang": lang or _guess_lang(ser and ser["id"], current_project()), "set": bool(lang)}


@app.put("/api/obra/idioma")
def set_work_lang(body: dict = Body(...)):
    lang = str(body.get("lang") or "")
    if lang not in llm.LANGS:
        raise HTTPException(400, "Idioma desconocido")
    with LOCK:
        meta = project_meta()
        items = list_series()
        ser = next((x for x in items if x.get("id") == meta.get("series")), None) if meta.get("series") else None
        if ser:
            ser["lang"] = lang
            save_series(items)
        else:
            _write_json(proj_dir() / "project.json", {**meta, "lang": lang})
    return {"ok": True}


# ---------- series (agrupan capítulos / proyectos) ----------
def _series_fields(body, item):
    if "name" in body:
        item["name"] = str(body["name"]).strip() or "Serie"
    if "type" in body:
        item["type"] = body["type"] if body["type"] in SERIES_TYPES else "serie"
    if "glossary" in body:
        item["glossary"] = str(body["glossary"])
    if "reading" in body:  # sentido de lectura de la obra: rtl (manga), ltr (cómic, manhwa, webtoon) o "" (según el idioma)
        item["reading"] = body["reading"] if body["reading"] in ("rtl", "ltr") else ""
    return item


@app.post("/api/series")
def new_series(body: dict = Body(...)):
    import time
    items = list_series()
    item = _series_fields(body, {"id": "s" + uuid.uuid4().hex[:8], "name": "Serie", "type": "serie",
                                 "glossary": "", "created": time.time()})
    items.append(item)
    save_series(items)
    return item


@app.put("/api/series/{sid}")
def edit_series(sid: str, body: dict = Body(...)):
    items = list_series()
    item = next((x for x in items if x.get("id") == sid), None)
    if not item:
        raise HTTPException(404, "Serie no encontrada")
    _series_fields(body, item)
    save_series(items)
    if "name" in body:  # la carpeta de la serie se renombra (se mueve cada capítulo)
        for p in list_projects():
            if p["series"] == sid:
                place_project(p["id"])
    return item


@app.delete("/api/series/{sid}")
def delete_series(sid: str, chapters: bool = False):
    """Borra la serie. Sus capítulos pasan a «Sin serie», o se borran también si chapters=true."""
    items = list_series()
    if not any(x.get("id") == sid for x in items):
        raise HTTPException(404, "Serie no encontrada")
    mine = [p for p in list_projects() if p["series"] == sid]
    if not chapters or not mine:  # con sus capítulos, cada uno lleva a la papelera los datos de la serie
        respaldo._put_trash("serie", next(x for x in items if x.get("id") == sid).get("name", ""), n=len(mine),
                            series=next(x for x in items if x.get("id") == sid), chapters=[p["id"] for p in mine])
    for p in mine:
        d = project_dir(p["id"])
        if d is None:
            continue
        if chapters:
            respaldo.trash_chapter(p["id"], d)
        else:
            meta = _read_json(d / "project.json", {})
            meta["series"] = None
            _write_json(d / "project.json", meta)
    save_series([x for x in items if x.get("id") != sid])
    if not chapters:
        for p in mine:  # pasan a «Sin serie»
            place_project(p["id"])
    _rescan()
    return {"current": current_project()}


@app.post("/api/projects/{pid}/open")
def open_project(pid: str):
    if project_dir(pid) is None:
        raise HTTPException(404, "Proyecto no encontrado")
    set_current(pid)
    return {"ok": True}


@app.put("/api/projects/{pid}")
def edit_project(pid: str, body: dict = Body(...)):
    d = project_dir(pid)
    if d is None:
        raise HTTPException(404, "Proyecto no encontrado")
    f = d / "project.json"
    meta = _read_json(f, {})
    for k in ("name", "glossary", "chapter"):
        if k in body:
            meta[k] = str(body[k])
    if "reading" in body:  # "" = igual que la serie
        meta["reading"] = body["reading"] if body["reading"] in ("rtl", "ltr") else ""
    if "series" in body:
        meta["series"] = body["series"] if get_series(body["series"]) else None
    _write_json(f, meta)
    if any(k in body for k in ("name", "chapter", "series")):
        place_project(pid)  # la carpeta sigue al nombre y a la serie
    return {"ok": True}


@app.delete("/api/projects/{pid}")
def delete_project(pid: str):
    d = project_dir(pid)
    if d is None:
        raise HTTPException(404, "Proyecto no encontrado")
    respaldo.trash_chapter(pid, d)
    _rescan()
    return {"current": current_project()}


@app.post("/api/translate_text")
def translate_text(body: dict = Body(...)):
    cfg = cfg_for_project()
    try:
        if cfg.get("mode") == "local" and cfg.get("local_translator") == "google":
            return {"text": llm.google_translate(body.get("orig", ""), body.get("source", "ja"),
                                                 body.get("target", "es"))}
        return {"text": llm.translate_text(cfg, body.get("orig", ""), memoria.attach(body, cfg))}
    except llm.LLMError as e:
        raise HTTPException(400, str(e))


@app.post("/api/export")
async def export(files: List[UploadFile] = File(...), fmt: str = Form("cbz"),
                 name: str = Form("manga_traducido"), ext: str = Form("png")):
    ext = ext if ext in ("png", "jpg", "psd") else "png"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as z:
        for i, f in enumerate(files, 1):
            z.writestr(f"{i:03d}.{ext}", await f.read())
    ext = "cbz" if fmt == "cbz" else "zip"
    safe = re.sub(r"[^\w\-. ]", "_", name) or "manga_traducido"
    return Response(buf.getvalue(), media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{safe}.{ext}"'})


# ---------- fuentes propias ----------
def _font_family(stem):
    return re.sub(r"[-_]+", " ", stem).strip() or "Fuente"


@app.get("/api/fonts")
def list_fonts():
    FONTS.mkdir(parents=True, exist_ok=True)
    out = []
    for f in sorted(FONTS.iterdir(), key=lambda x: x.name.lower()):
        if f.suffix.lower() in FONT_EXT:
            out.append({"family": _font_family(f.stem), "file": f.name, "url": f"/fuentes/{f.name}"})
    return out


# ---------- espacio de trabajo: perfiles de distribución de la pantalla, de cada persona ----------
# La persona es el nombre que eligió al entrar (varios usuarios). Cada una tiene sus perfiles, que ve igual en
# el PC y en la tablet; cada dispositivo recuerda cuál usa.
WORKSPACES = DATA / "espacios"


def _ws_file(user):
    import hashlib
    name = str(user or "").strip()[:60]
    slug = re.sub(r"[^A-Za-z0-9_-]+", "_", unicodedata.normalize("NFKD", name)).strip("_")[:30] or "persona"
    return WORKSPACES / f"{slug}_{hashlib.sha1(name.encode('utf-8')).hexdigest()[:10]}.json"


@app.get("/api/workspaces")
def get_workspaces(user: str = ""):
    if not user.strip():
        return {"profiles": []}
    d = _read_json(_ws_file(user), {})
    profiles = d.get("profiles") if isinstance(d, dict) else None
    return {"profiles": profiles if isinstance(profiles, list) else []}


@app.put("/api/workspaces")
def put_workspaces(body: dict = Body(...)):
    user = str((body or {}).get("user") or "").strip()
    if not user:
        raise HTTPException(400, "Falta el nombre de la persona")
    profiles = (body or {}).get("profiles")
    if not isinstance(profiles, list):
        raise HTTPException(400, "Perfiles inválidos")
    raw = json.dumps(profiles, ensure_ascii=False)
    if len(raw) > 400_000 or len(profiles) > 40:
        raise HTTPException(400, "Demasiados perfiles o muy grandes")
    WORKSPACES.mkdir(parents=True, exist_ok=True)
    _write_json(_ws_file(user), {"user": user[:60], "profiles": profiles})
    return {"ok": True}


# ---------- estilos de efectos guardados («Mis estilos»), de cada persona ----------
FX_STYLES = DATA / "estilos"


@app.get("/api/fx_styles")
def get_fx_styles(user: str = ""):
    if not user.strip():
        return {"styles": []}
    d = _read_json(FX_STYLES / _ws_file(user).name, {})
    st = d.get("styles") if isinstance(d, dict) else None
    return {"styles": st if isinstance(st, list) else []}


@app.put("/api/fx_styles")
def put_fx_styles(body: dict = Body(...)):
    user = str((body or {}).get("user") or "").strip()
    styles = (body or {}).get("styles")
    if not user:
        raise HTTPException(400, "Falta el nombre de la persona")
    if not isinstance(styles, list) or len(styles) > 200 or len(json.dumps(styles, ensure_ascii=False)) > 300_000:
        raise HTTPException(400, "Estilos inválidos o demasiados")
    FX_STYLES.mkdir(parents=True, exist_ok=True)
    _write_json(FX_STYLES / _ws_file(user).name, {"user": user[:60], "styles": styles})
    return {"ok": True}


# fuentes favoritas (con estrella en el selector): se guardan en el programa, así se ven igual en el PC y en la tablet
FONT_FAVS = DATA / "fuentes_favoritas.json"


@app.get("/api/fonts/favorites")
def font_favorites():
    favs = _read_json(FONT_FAVS, [])
    return {"favorites": [str(f) for f in favs if isinstance(f, str)] if isinstance(favs, list) else []}


@app.put("/api/fonts/favorites")
def set_font_favorites(body: dict = Body(...)):
    favs, seen = [], set()
    for f in (body or {}).get("favorites") or []:
        f = str(f).strip()[:120]
        if f and f not in seen:
            seen.add(f)
            favs.append(f)
    DATA.mkdir(parents=True, exist_ok=True)
    _write_json(FONT_FAVS, favs[:300])
    return {"favorites": favs[:300]}


@app.post("/api/fonts")
async def upload_fonts(files: List[UploadFile] = File(...)):
    FONTS.mkdir(parents=True, exist_ok=True)
    added = []
    for f in files:
        name = Path(f.filename or "").name
        if Path(name).suffix.lower() not in FONT_EXT:
            raise HTTPException(400, f"{name}: solo se aceptan fuentes .ttf, .otf, .woff o .woff2")
        safe = re.sub(r"[^\w\-. ]", "_", name)
        data = await f.read()
        if len(data) > 30 * 1024 * 1024:
            raise HTTPException(400, f"{name}: es demasiado grande")
        (FONTS / safe).write_bytes(data)
        added.append(_font_family(Path(safe).stem))
    return {"added": added}


# ---------- fuentes instaladas en el computador ----------
@app.get("/api/sysfonts")
def list_sysfonts():
    """Familias instaladas en el sistema (solo los nombres; cada archivo se pide al usarlo)."""
    import sysfonts
    from starlette.concurrency import run_in_threadpool  # noqa: F401  (la lectura es corta y va en un hilo)
    try:
        return sysfonts.scan()
    except Exception as e:
        print("  No se pudieron leer las fuentes del sistema:", e)
        return []


@app.get("/sysfont/{fid}")
def get_sysfont(fid: str):
    import sysfonts
    data, mime = sysfonts.face_bytes(fid)
    if data is None:
        raise HTTPException(404, "Fuente no encontrada")
    return Response(bytes(data), media_type=mime, headers={"Cache-Control": "max-age=86400"})


# ---------- OCR por idioma (para avisar y ayudar a instalar lo que falta) ----------
# Japonés: manga-ocr (viene con el programa). Los demás idiomas, en modo local y en «Leer zona» con OCR:
# - Windows: el OCR de Windows, que necesita el paquete de ese idioma instalado en Windows.
# - Linux: RapidOCR, que necesita el modelo del alfabeto de ese idioma (se descarga a data/modelos/rapidocr).
OCR_INSTALL = {}  # idioma -> instalación en curso (proceso o hilo con .poll()) o terminada
RAPID_MB = {"ch": 17, "korean": 14}  # tamaño aproximado de cada modelo; los demás ~8 MB, el detector ~5 MB


class _DownloadJob:
    """Descarga en segundo plano el modelo de RapidOCR de un idioma. poll(): None mientras corre, 0 si salió bien."""

    def __init__(self, code):
        import ocr
        self.rc, self.err = None, None

        def run():
            try:
                ocr.RapidOcrEngine.download(code)
                self.rc = 0
            except Exception as e:  # el mensaje ya viene en español
                self.err, self.rc = str(e), 1
        threading.Thread(target=run, daemon=True).start()

    def poll(self):
        return self.rc


def _ocr_status():
    import importlib.util
    import ocr
    win = sys.platform == "win32"
    rcs = {k: pr.poll() for k, pr in OCR_INSTALL.items()}  # primero ver si terminó; después qué hay instalado
    tags, err, system = [], None, None
    if win:
        system = "windows"
        try:
            tags = ocr.WindowsOcrEngine.installed_tags()
        except Exception as e:
            err = str(e)
    elif ocr.RapidOcrEngine.available():
        system = "rapidocr"
    else:
        err = "Falta RapidOCR (el lector de texto para Linux): cierra el programa y vuelve a ejecutar instalar.sh"
    rapid = ocr.RapidOcrEngine.available()
    pref = load_config().get("ocr_engine", "auto")
    if not win and pref not in ("paddlevl", "paddlevl_zone"):
        pref = "rapid"  # en Linux no hay OCR de Windows
    pvl = ocr.PaddleVlEngine.status()
    if pref == "paddlevl" and err and not win:
        err = None  # PaddleOCR-VL no necesita RapidOCR
    busy_groups = {ocr.RAPID_GROUP.get(k) for k, rc in rcs.items() if rc is None}
    langs = []
    for code in llm.LANGS:
        if code == "auto":
            continue
        name = ocr.WIN_LANG_NAME.get(code, code)
        if code == "ja":
            langs.append({"code": code, "name": name, "engine": "manga-ocr",
                          "ok": importlib.util.find_spec("manga_ocr") is not None})
            continue
        if win:
            tag = ocr.WindowsOcrEngine.pick_tag(tags, code) if tags else None
            st = {"code": code, "name": name, "engine": "windows", "ok": bool(tag), "tag": tag,
                  "capability": f"Language.OCR~~~{ocr.WIN_CAPABILITY.get(code, code)}~0.0.1.0"}
            # RapidOCR también en Windows (si está instalado): su modelo y cuál se usa según Configuración
            g = ocr.RAPID_GROUP.get(code)
            if g:
                rok = rapid and ocr.RapidOcrEngine.has_model(code)
                st.update({"win_ok": bool(tag), "rapid_ok": rok, "group": g, "group_name": ocr.RAPID_GROUP_NAME.get(g, g),
                           "mb": 0 if rok else RAPID_MB.get(g, 8) + (0 if (ocr.RAPID_DIR / (ocr.RAPID_DET + ".onnx")).is_file() else 5)})
                if g in busy_groups and not rok:
                    st["rapid_installing"] = True
                if pref == "rapid" or (pref == "auto" and rok):
                    st["engine"], st["ok"] = "rapidocr", rok
        else:
            g = ocr.RAPID_GROUP.get(code)
            ok = bool(system) and ocr.RapidOcrEngine.has_model(code)
            mb = 0 if ok else RAPID_MB.get(g, 8) + (0 if (ocr.RAPID_DIR / (ocr.RAPID_DET + ".onnx")).is_file() else 5)
            st = {"code": code, "name": name, "engine": "rapidocr", "ok": ok, "group": g,
                  "group_name": ocr.RAPID_GROUP_NAME.get(g, g), "mb": mb}
            if not ok and g in busy_groups:
                st["installing"] = True
        if pref == "paddlevl":  # PaddleOCR-VL lee todos los idiomas (menos el japonés, que sigue con manga-ocr)
            st.update({"engine": "paddlevl", "ok": pvl["ok"]})
            st.pop("installing", None)
        if code in rcs:
            if rcs[code] is None:
                st["installing"] = True
            else:
                st["install_rc"] = rcs[code]
                if getattr(OCR_INSTALL[code], "err", None):
                    st["install_error"] = OCR_INSTALL[code].err
        langs.append(st)
    return {"windows": win, "system": system, "installed": tags, "error": err, "langs": langs,
            "rapid_available": rapid, "ocr_engine": pref, "paddlevl": pvl}


@app.get("/api/ocr")
def ocr_status(request: Request):
    st = _ocr_status()
    # en Windows se instala desde el PC (pide permiso de administrador); en Linux es una descarga, sirve desde cualquier lado
    st["can_install"] = not st["error"] and (st["system"] == "rapidocr" or (st["windows"] and is_local(request)))
    st["system"] = st["system"] or ("paddlevl" if st["ocr_engine"] == "paddlevl" else None)
    return st


@app.post("/api/ocr/install")
def ocr_install(request: Request, body: dict = Body(...)):
    """Windows: instala el OCR de un idioma (Add-WindowsCapability; pide permiso de administrador en el PC).
    Linux: descarga el modelo de RapidOCR de ese alfabeto."""
    import subprocess
    import ocr
    if body.get("engine") == "paddlevl":  # PaddleOCR-VL: el modelo (~1.8 GB) y llama.cpp, una sola vez
        ocr.PaddleVlEngine.start_download()
        return {"started": True}
    code = str(body.get("lang", ""))
    pr = OCR_INSTALL.get(code)
    if pr is not None and pr.poll() is None:
        return {"started": True}
    if sys.platform != "win32" or body.get("engine") == "rapid":  # el modelo de RapidOCR: una descarga (también en Windows)
        if code == "ja" or code not in ocr.RAPID_GROUP:
            raise HTTPException(400, "Ese idioma no usa RapidOCR")
        if not ocr.RapidOcrEngine.available():
            raise HTTPException(400, "Falta RapidOCR: cierra el programa y vuelve a ejecutar "
                                + ("instalar.bat" if sys.platform == "win32" else "instalar.sh"))
        OCR_INSTALL[code] = _DownloadJob(code)
        return {"started": True}
    if not is_local(request):
        raise HTTPException(400, "Se instala desde el PC: ahí Windows pide el permiso de administrador.")
    cap = ocr.WIN_CAPABILITY.get(code)
    if not cap or code == "ja":
        raise HTTPException(400, "Ese idioma no usa el OCR de Windows")
    name = f"Language.OCR~~~{cap}~0.0.1.0"
    # PowerShell abre otro PowerShell como administrador (Windows muestra su aviso) y espera a que termine
    inner = f"$ErrorActionPreference='Stop'; Add-WindowsCapability -Online -Name '{name}' | Out-Null"
    inner = "'" + inner.replace("'", "''") + "'"  # entre comillas simples: el PowerShell de afuera no lo toca
    cmd = ("$ErrorActionPreference='Stop'; try { $p = Start-Process powershell -Verb RunAs -Wait -PassThru "
           "-WindowStyle Hidden -ArgumentList @('-NoProfile','-Command', " + inner + "); exit $p.ExitCode } "
           "catch { exit 5 }")
    OCR_INSTALL[code] = subprocess.Popen(["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", cmd],
                                         creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return {"started": True}


# ---------- pinceles (importados de Krita, GIMP, Photoshop o guardados por el usuario) ----------
BRUSHES = brushes.init(DATA)
BRUSH_LOCK = threading.Lock()
_URL_OK = re.compile(r"^/data/brushes/tips/[0-9a-f]{16}\.png$")


def _clean_brush(b):
    """Valida un pincel que viene del editor (solo se aceptan puntas y texturas ya guardadas aquí)."""
    if not isinstance(b, dict) or not isinstance(b.get("tip"), dict):
        raise HTTPException(400, "Pincel inválido")
    raw = json.dumps(b)
    if len(raw) > 200_000:
        raise HTTPException(400, "Pincel demasiado grande")
    urls = list(b["tip"].get("frames") or []) + [x for x in ((b.get("texture") or {}).get("url"), b.get("thumb")) if x]
    if any(not isinstance(u, str) or not _URL_OK.match(u) for u in urls):
        raise HTTPException(400, "El pincel usa archivos que no están en la carpeta de pinceles")
    b = json.loads(raw)
    b["name"] = str(b.get("name") or "Pincel")[:80]
    b["group"] = str(b.get("group") or "Mis pinceles")[:80]
    return b


_TIP_REF = re.compile(r"brushes/tips/([0-9a-f]{8,40}\.png)")


def _prune_tips(items):
    """Borra puntas/texturas que ya no usa ningún pincel NI ningún trazo pintado en los proyectos
    (cada trazo guarda su pincel y puede seguir usando una punta de un pincel borrado)."""
    used = brushes.resources_in_use(items)
    try:
        for f in [*PROJECTS.rglob("*.json"), *(DATA / "papelera").rglob("*.json")]:
            try:
                used.update(_TIP_REF.findall(f.read_text("utf-8", "ignore")))
            except OSError:
                pass
    except OSError:
        return  # ante la duda, no se borra nada
    for f in brushes.TIPS.glob("*.png"):
        if f.name not in used:
            try:
                f.unlink()
            except OSError:
                pass


@app.get("/api/brushes")
def get_brushes():
    with BRUSH_LOCK:
        return {"brushes": brushes.load(), "tags": brushes.load_tags()}


@app.get("/api/brushes/tags")
def get_brush_tags():
    with BRUSH_LOCK:
        return brushes.load_tags()


@app.post("/api/brushes/tags")
def brush_tags_op(body: dict = Body(...)):
    """Un cambio en las etiquetas (poner/quitar, nueva, renombrar, borrar, qué muestra la paleta)."""
    with BRUSH_LOCK:
        d = brushes.load_tags()
        try:
            brushes.tags_op(d, body if isinstance(body, dict) else {}, brushes.load())
        except (ValueError, TypeError) as e:
            raise HTTPException(400, str(e))
        brushes.save_tags(d)
        return d


@app.post("/api/brushes/tags/krita")
async def krita_tags(file: UploadFile = File(None)):
    """Las etiquetas de pinceles del Krita de este usuario (solo se leen: se trabaja sobre una copia).
    Sin archivo se busca el resourcecache.sqlite en su lugar de siempre."""
    import tempfile
    tmp = None
    try:
        if file is not None:
            tmp = Path(tempfile.mkdtemp(prefix="krup")) / "resourcecache.sqlite"
            tmp.write_bytes(await file.read())
            path = tmp
        else:
            path = brushes.krita_tag_db()
            if not path:
                raise HTTPException(404, "not_found")
        try:
            rows = brushes.read_krita_tags(path)
        except ValueError as e:
            raise HTTPException(400, str(e))
        return {"rows": rows, "path": str(path) if file is None else ""}
    finally:
        if tmp:
            shutil.rmtree(tmp.parent, ignore_errors=True)


def _convert_brush_files(got, extra):
    """Convierte los archivos y guarda cada original (en data/brushes/sources) para poder reimportarlos."""
    added, warn = [], []
    for fname, data in got:
        try:
            out, w = brushes.import_file(fname, data, extra)
        except Exception as e:
            warn.append(f"{fname}: {e}")
            continue
        src = [brushes.save_source(fname, data)]
        if fname.lower().endswith(".myb"):
            prev = Path(fname).stem + "_prev.png"
            if prev in extra:
                src.append(brushes.save_source(prev, extra[prev]))
        for b in out:
            b["src"] = src
        added += out
        warn += [f"{fname}: {x}" for x in w]
    return added, warn


def _brush_key(name):  # para conservar el pincel elegido aunque el nombre cambie un poco («a)_Eraser» / «Eraser»)
    n = re.sub(r"^[a-z0-9]{1,2}\)[ _]", "", str(name or "").strip().lower())
    return re.sub(r"[\s_]+", " ", n)


@app.post("/api/brushes/reimport")
async def reimport_brushes(group: str = Form(...), files: List[UploadFile] = File(None)):
    """Vuelve a convertir los pinceles importados de un grupo con el importador actual. Usa los originales
    guardados; si el grupo se importó antes de que se guardaran, hay que elegir los archivos (files)."""
    with BRUSH_LOCK:
        items = brushes.load()
    old = [b for b in items if b.get("group") == group and not str(b.get("id", "")).startswith("u")]
    if files:
        got = [(f.filename or "pincel", await f.read()) for f in files]
    else:
        if not old:
            raise HTTPException(404, "Ese grupo no tiene pinceles importados")
        names = []
        for b in old:
            for n in b.get("src") or []:
                if n not in names:
                    names.append(n)
        if not names or any(not b.get("src") for b in old):
            raise HTTPException(409, "need_files")
        got = []
        for n in names:
            data, fname = brushes.read_source(n)
            if data is None:
                raise HTTPException(409, "need_files")
            got.append((fname, data))
    extra = {n: d for n, d in got}
    mybs = {n[:-4].lower() for n, _d in got if n.lower().endswith(".myb")}
    got = [(n, d) for n, d in got if not (n.lower().endswith("_prev.png") and n[:-9].lower() in mybs)]
    new, warn = _convert_brush_files(got, extra)
    if not new:
        raise HTTPException(400, "No se pudo convertir ningún pincel" + (": " + "; ".join(warn[:3]) if warn else ""))
    ids = {}
    for b in old:
        ids.setdefault(b.get("name"), b.get("id"))
        ids.setdefault(_brush_key(b.get("name")), b.get("id"))
    if old:  # solo los que el grupo ya tenía (un grupo puede venir de parte de un bundle, o tener pinceles borrados)
        new = [b for b in new if b["name"] in ids or _brush_key(b["name"]) in ids]
        if not new:
            raise HTTPException(400, "Esos archivos no traen los pinceles de este grupo")
    seen = set()
    for b in new:
        b["group"] = group
        oid = ids.get(b["name"]) or ids.get(_brush_key(b["name"]))
        if oid and oid not in seen:  # mismo id: sigue elegido y en la paleta
            b["id"] = oid
            seen.add(oid)
    with BRUSH_LOCK:
        items = brushes.load()
        drop = {b.get("id") for b in items if b.get("group") == group and not str(b.get("id", "")).startswith("u")}
        pos = next((i for i, b in enumerate(items) if b.get("id") in drop), len(items))
        keep = [b for b in items if b.get("id") not in drop]
        pos = min(pos, len(keep))
        items = keep[:pos] + new + keep[pos:]
        brushes.save(items)
        _prune_tips(items)
    return {"brushes": new, "removed": len(drop), "warnings": warn}


@app.post("/api/brushes/import")
async def import_brushes(files: List[UploadFile] = File(...)):
    added, warn = [], []
    got = [(f.filename or "pincel", await f.read()) for f in files]
    extra = {n: d for n, d in got}
    # el <nombre>_prev.png de un .myb es su ícono, no una punta aparte
    mybs = {n[:-4].lower() for n, _d in got if n.lower().endswith(".myb")}
    got = [(n, d) for n, d in got if not (n.lower().endswith("_prev.png") and n[:-9].lower() in mybs)]
    added, warn = _convert_brush_files(got, extra)
    dup = 0
    if added:
        with BRUSH_LOCK:
            items = brushes.load()
            have = {(x.get("group"), x.get("name"), x.get("source")) for x in items}
            fresh = []
            for b in added:  # el mismo pincel importado otra vez no se repite
                k = (b.get("group"), b.get("name"), b.get("source"))
                if k in have:
                    dup += 1
                    continue
                have.add(k)
                fresh.append(b)
            added = fresh
            items += added
            brushes.save(items)
    if dup:
        warn.insert(0, f"{dup} pinceles ya estaban importados (no se repitieron)")
    return {"added": added, "warnings": warn}


@app.post("/api/brushes")
def save_brush(body: dict = Body(...)):
    b = _clean_brush(body)
    b["id"] = "u" + uuid.uuid4().hex[:10]
    with BRUSH_LOCK:
        items = brushes.load()
        items.append(b)
        brushes.save(items)
    return b


@app.put("/api/brushes/{bid}")
def edit_brush(bid: str, body: dict = Body(...)):
    b = _clean_brush(body)
    b["id"] = bid
    with BRUSH_LOCK:
        items = brushes.load()
        for i, x in enumerate(items):
            if x.get("id") == bid:
                items[i] = b
                break
        else:
            raise HTTPException(404, "Pincel no encontrado")
        brushes.save(items)
    return b


@app.delete("/api/brushes/{bid}")
def delete_brush(bid: str, group: bool = False):
    """Borra un pincel; con group=true, todos los de su grupo (un bundle entero)."""
    with BRUSH_LOCK:
        items = brushes.load()
        b = next((x for x in items if x.get("id") == bid), None)
        if not b:
            raise HTTPException(404, "Pincel no encontrado")
        if group:
            keep = [x for x in items if x.get("group") != b.get("group")]
        else:
            keep = [x for x in items if x is not b]
        brushes.save(keep)
        _prune_tips(keep)
        kept = {x.get("id") for x in keep}
        d = brushes.load_tags()  # sus etiquetas puestas a mano ya no sirven
        gone = [x.get("id") for x in items if x.get("id") not in kept and x.get("id") in d["assign"]]
        if gone:
            brushes.tags_op(d, {"op": "forget", "ids": gone}, keep)
            brushes.save_tags(d)
    return {"removed": len(items) - len(keep)}


# solo se sirven las imágenes de los proyectos (no la configuración con las API keys)
PROJECTS.mkdir(parents=True, exist_ok=True)


@app.api_route("/data/projects/{pid}/{rel:path}", methods=["GET", "HEAD"])
def project_file(pid: str, rel: str):
    """Archivos de un capítulo por su id (la carpeta real es data/projects/<serie>/<capítulo>/)."""
    d = project_dir(pid)
    if d is None:
        raise HTTPException(404, "Not Found")
    root = d.resolve()
    f = (root / rel).resolve()
    if f.is_relative_to(root) and not f.is_file():  # al deshacer: puede estar guardado para las versiones
        f = (root / "versiones" / "archivos" / rel).resolve()
    if not f.is_relative_to(root) or not f.is_file():
        raise HTTPException(404, "Not Found")
    return FileResponse(f)


FONTS.mkdir(parents=True, exist_ok=True)
app.mount("/fuentes", StaticFiles(directory=FONTS), name="fuentes")
MARKS.mkdir(parents=True, exist_ok=True)
app.mount("/data/marcas", StaticFiles(directory=MARKS), name="marcas")
app.mount("/data/brushes", StaticFiles(directory=BRUSHES), name="brushes")
app.mount("/static", StaticFiles(directory=STATIC), name="static")

# ---------- manual y API para desarrolladores (dentro de la app) ----------
docs.register(app, ROOT)

respaldo.init(sys.modules[__name__])
buscar.init(sys.modules[__name__])
memoria.init(sys.modules[__name__])
macros.init(sys.modules[__name__])

# ---------- complementos: se cargan al final, cuando ya existen todas las rutas base ----------
ADDONS = addons.AddonManager(app, ROOT, DATA, sys.modules[__name__])
ADDONS.load()


def _addon_started():
    ADDONS.emit("app.started")


ADDONS.on_startup(_addon_started)


# ---------- reiniciar la app (Complementos → Reiniciar la app) ----------
# iniciar.bat / iniciar.sh ponen CRAFT_RELAUNCH=1 y vuelven a abrir el programa si termina con el código 3.
# Sin ese iniciador (abierto a mano), el programa se vuelve a lanzar solo. La marca evita abrir otra pestaña.
RESTART_FLAG = DATA / ".reinicio"
RESTART_CODE = 3


@app.post("/api/restart", dependencies=addons.LOCAL_ONLY)
def restart_app():
    relaunch = os.environ.get("CRAFT_RELAUNCH") == "1"

    def go():
        time.sleep(0.6)  # que la respuesta llegue al navegador
        try:
            RESTART_FLAG.write_text(str(time.time()), "utf-8")
        except OSError:
            pass
        with LOCK:  # no cortar a la mitad una escritura de las páginas
            if relaunch:
                os._exit(RESTART_CODE)
            import subprocess
            args = [sys.executable] + sys.argv
            if sys.platform == "win32":
                subprocess.Popen(args, cwd=os.getcwd())
                os._exit(0)
            os.execv(sys.executable, args)

    threading.Thread(target=go, daemon=True).start()
    return {"ok": True, "mode": "iniciador" if relaunch else "solo"}


def free_port(start=7870):  # la versión clásica usa 7860: así pueden estar abiertas las dos
    for port in range(start, start + 50):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    return start


if __name__ == "__main__":
    import uvicorn
    port = LAN["port"] = free_port()
    url = f"http://127.0.0.1:{port}"
    print(f"\n  YotiCraft abierto en {url}\n  (cierra esta ventana para apagarlo"
          + ("" if sys.platform == "win32" else ", o Ctrl+C") + ")\n")
    if LAN["on"]:
        urls = lan_urls()
        print("  MODO MOVIL: tambien se puede abrir desde el movil o la tablet (misma red Wi-Fi).")
        for u in urls:
            print(f"      {u['url']}" + (f"   ({u['label']})" if u["label"] else ""))
        if not urls:
            print("      (no se encontro ninguna red: revisa que el PC este conectado)")
        print(f"  Clave de acceso: {access_key()}")
        print("  El codigo QR esta en el editor: Herramientas > Usar en el movil o la tablet.")
        if sys.platform == "win32":
            print('  Si Windows pregunta por el acceso a la red, permite "Redes privadas".\n')
        else:
            print()
    reopened = RESTART_FLAG.exists()  # se reinició desde la app: la pestaña ya está abierta y se recarga sola
    if reopened:
        try:
            RESTART_FLAG.unlink()
        except OSError:
            pass
        print("  (reiniciado desde la app)\n")
    if "--no-browser" not in sys.argv and not reopened:
        threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    uvicorn.run(app, host="0.0.0.0" if LAN["on"] else "127.0.0.1", port=port, log_level="warning")
