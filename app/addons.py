"""Sistema de complementos (plugins) de YotiCraft.

Un complemento es una carpeta dentro de ``plugins/`` con un ``plugin.json``. Puede traer:

* ``plugin.py``: código del servidor. Recibe un objeto ``api`` con el que puede añadir rutas,
  **envolver o reemplazar funciones reales** del programa, escuchar eventos y guardar su
  configuración.
* ``plugin.js``: código del navegador. Se carga después del editor y usa ``Addons.register`` y el
  objeto ``Craft`` para añadir menús, herramientas, estilos y envolver funciones del editor.
* ``plugin.css``: hoja de estilos opcional.

El cargador es deliberadamente pequeño y explícito: los complementos son código de confianza, con
acceso al mismo proceso que la app. Se cargan al arrancar; activar/desactivar pide reiniciar.

Uso desde ``server.py``::

    import addons
    ADDONS = addons.AddonManager(app, ROOT, DATA, sys.modules[__name__])
    ADDONS.load()
"""
from __future__ import annotations

import importlib.util
import json
import os
import re
import shutil
import sys
import threading
import time
import traceback
from pathlib import Path
from typing import Any, Callable

from fastapi import Body, Depends, HTTPException, Request
from fastapi.responses import FileResponse

API_VERSION = 1
SAFE_ID = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
MODULE_NAMES = ("server", "cleaner", "llm", "local_reader", "lama", "brushes", "ocr", "chatgpt_auth")

SCAFFOLD_PY = '''"""Complemento __NAME__ (servidor).

Editá este archivo y reiniciá la app. La ruta de ejemplo queda en
/api/addons/__ID__/hello.
"""


def register(api):
    @api.get("hello")
    def hello():
        return {"ok": True, "plugin": "__ID__"}
'''

SCAFFOLD_JS = '''/* Complemento __NAME__ (interfaz).
 * Editá este archivo y recargá la pestaña.
 */
Addons.register({
  id: "__ID__",
  setup(craft) {
    const name = __NAME_JSON__;
    craft.addMenuItem("Complementos", [name + "…", "", async () => {
      __ACTION__
    }]);
  },
});
'''

SCAFFOLD_README = '''# __NAME__

Complemento creado desde **Complementos → Crear complemento…**.

- `plugin.json`: manifiesto.
- `plugin.py`: código del servidor (si existe).
- `plugin.js`: código del navegador (si existe).

Reiniciá la app y revisá **Complementos → Administrar complementos…**. La guía completa está en
`PLUGINS.md`, `CAMBIOS-PLUGINS.md` y en **Complementos → Guía para crear complementos…**.
'''



def require_local(request: Request):
    """Solo el propio PC: ni la tablet, ni colaboradores por LAN/Tailscale, ni otras páginas web.

    Se usa en rutas que ejecutan programas, escriben archivos o activan complementos."""
    host = request.client.host if request.client else ""
    if host not in ("127.0.0.1", "::1"):
        raise HTTPException(403, "Esto solo se puede hacer desde el PC donde corre la app.")
    # una página de otro sitio abierta en el mismo navegador no debe poder llamar estas rutas
    if (request.headers.get("sec-fetch-site") or "").lower() == "cross-site":
        raise HTTPException(403, "Petición bloqueada: viene de otro sitio web.")


LOCAL_ONLY = [Depends(require_local)]

def _read_json(path: Path, default):
    try:
        return json.loads(path.read_text("utf-8"))
    except Exception:
        return default


def _write_json(path: Path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), "utf-8")
    tmp.replace(path)


def _add_event(app, name: str, fn: Callable):
    """Compatible con FastAPI viejo (add_event_handler) y nuevo (router.on_startup)."""
    if hasattr(app, "add_event_handler"):
        app.add_event_handler(name, fn)
    elif name == "startup":
        app.router.on_startup.append(fn)
    elif name == "shutdown":
        app.router.on_shutdown.append(fn)
    else:
        raise AttributeError(f"no se puede registrar el evento {name}")


class AddonAPI:
    """Lo que recibe un ``plugin.py`` en ``register(api)``."""

    def __init__(self, manager: "AddonManager", meta: dict):
        self.manager = manager
        self.meta = meta
        self.id = meta["id"]
        self.dir = meta["_dir"]
        self.app = manager.app
        self.server = manager.server
        self.permissions = set(meta.get("permissions") or [])
        self.routes: list[str] = []
        self.patches: list[tuple[Any, str, Any]] = []
        self._started = False

    # ---------- utilidades ----------
    def log(self, *args):
        print(f"  [addon:{self.id}]", *args)

    def module(self, name):
        """Devuelve un módulo por nombre (``server``, ``cleaner``, ``llm``…)."""
        if not isinstance(name, str):
            return name
        if name == "server":
            return self.server
        mod = sys.modules.get(name)
        if mod is None:
            mod = importlib.import_module(name)
        return mod

    def asset(self, rel: str) -> str:
        return f"/api/addons/{self.id}/asset/{rel.lstrip('/')}"

    # ---------- rutas ----------
    def route(self, path: str, handler: Callable | None = None, methods=("GET",), **kwargs):
        """Añade una ruta FastAPI.

        Si ``path`` no empieza por ``/`` se publica como ``/api/addons/<id>/<path>``.
        Se puede usar como decorador::

            @api.get("stats")
            def stats(): ...

        Con ``local_only=True`` solo responde desde el PC (úsalo si la ruta ejecuta programas,
        escribe archivos o llama a otras direcciones).
        """
        full = path if path.startswith("/") else f"/api/addons/{self.id}/{path.lstrip('/')}"
        name = kwargs.pop("name", None) or f"addon_{self.id}_{len(self.routes)}"
        # local_only=True: la ruta solo responde desde el propio PC (ver require_local)
        if kwargs.pop("local_only", False):
            kwargs["dependencies"] = list(kwargs.get("dependencies") or []) + LOCAL_ONLY

        def add(fn):
            self.app.add_api_route(full, fn, methods=list(methods), name=name, **kwargs)
            self.routes.append(full)
            return fn

        return add(handler) if handler is not None else add

    def get(self, path: str, **kwargs):
        return self.route(path, methods=("GET",), **kwargs)

    def post(self, path: str, **kwargs):
        return self.route(path, methods=("POST",), **kwargs)

    def put(self, path: str, **kwargs):
        return self.route(path, methods=("PUT",), **kwargs)

    def delete(self, path: str, **kwargs):
        return self.route(path, methods=("DELETE",), **kwargs)

    # ---------- modificar el programa ----------
    def wrap(self, module, attr: str, wrapper: Callable, name: str | None = None):
        """Envuelve una función real sin perder la original.

        ``wrapper(original, *args, **kwargs)`` recibe la función original como primer argumento.
        Es la forma recomendada de cambiar el comportamiento del programa::

            def wrapper(original, item, cfg, W=0, H=0):
                return original(item, cfg, W, H) or mi_regla(item)

            api.wrap("server", "_skip_detected", wrapper)
        """
        mod = self.module(module)
        if not hasattr(mod, attr):
            raise AttributeError(f"{getattr(mod, '__name__', mod)} no tiene {attr}")
        original = getattr(mod, attr)
        if not callable(original):
            raise TypeError(f"{attr} no es una función")

        def patched(*args, **kwargs):
            return wrapper(original, *args, **kwargs)

        patched.__name__ = getattr(original, "__name__", attr)
        patched.__doc__ = getattr(original, "__doc__", None)
        patched.__wrapped__ = original
        setattr(mod, attr, patched)
        self.patches.append((mod, attr, original))
        self.log(f"envuelto {getattr(mod, '__name__', mod)}.{attr}")
        return patched

    def override(self, module, attr: str, value):
        """Reemplaza por completo una función, constante o clase del programa."""
        mod = self.module(module)
        if not hasattr(mod, attr):
            raise AttributeError(f"{getattr(mod, '__name__', mod)} no tiene {attr}")
        original = getattr(mod, attr)
        setattr(mod, attr, value)
        self.patches.append((mod, attr, original))
        self.log(f"reemplazado {getattr(mod, '__name__', mod)}.{attr}")
        return value

    def patch_source(self, relpath: str, find: str, replace: str, count: int = 1):
        """Modifica un archivo del código base (avanzado).

        Hace copia de seguridad en ``data/addons/backups/<id>/<fecha>/`` y escribe el cambio.
        Requiere el permiso ``source``. Los cambios en Python/HTML necesitan reiniciar la app.
        """
        if "source" not in self.permissions:
            raise PermissionError("el complemento no declara el permiso 'source'")
        root = self.manager.root
        rel = Path(relpath)
        if rel.is_absolute():
            raise ValueError("patch_source espera una ruta relativa a la carpeta del programa")
        path = (root / rel).resolve()
        if not path.is_relative_to(root) or not path.is_file():
            raise FileNotFoundError(relpath)
        text = path.read_text("utf-8")
        if find not in text:
            raise ValueError(f"no se encontró el texto a reemplazar en {relpath}")
        stamp = time.strftime("%Y%m%d-%H%M%S")
        backup = self.manager.data / "addons" / "backups" / self.id / stamp / rel
        backup.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, backup)
        path.write_text(text.replace(find, replace, count), "utf-8")
        self.log(f"parche de código en {relpath} (copia: {backup})")
        return {"file": relpath, "backup": str(backup), "restart_required": True}

    def restore(self):
        """Deshace los ``wrap``/``override`` de este complemento (no borra rutas ya añadidas)."""
        for mod, attr, original in reversed(self.patches):
            setattr(mod, attr, original)
        self.patches.clear()

    # ---------- eventos ----------
    def hook(self, name: str, fn: Callable, priority: int = 100):
        self.manager.hook(name, fn, priority)
        return fn

    def emit(self, name: str, *args, **kwargs):
        return self.manager.emit(name, *args, **kwargs)

    def add_startup(self, fn: Callable):
        _add_event(self.app, "startup", fn)
        return fn

    def add_shutdown(self, fn: Callable):
        _add_event(self.app, "shutdown", fn)
        return fn

    # ---------- configuración propia ----------
    def config_path(self) -> Path:
        return self.manager.data / "addons" / f"{self.id}.json"

    def config(self, defaults: dict | None = None) -> dict:
        """Lee ``data/addons/<id>.json``; si no existe, lo crea con ``defaults``."""
        data = _read_json(self.config_path(), None)
        if not isinstance(data, dict):
            data = dict(defaults or {})
            _write_json(self.config_path(), data)
        elif defaults:
            changed = False
            for k, v in defaults.items():
                if k not in data:
                    data[k] = v
                    changed = True
            if changed:
                _write_json(self.config_path(), data)
        return data

    def save_config(self, data: dict):
        _write_json(self.config_path(), data)
        return data


class AddonManager:
    def __init__(self, app, root: Path, data: Path, server_module):
        self.app = app
        self.root = Path(root)
        self.data = Path(data)
        self.server = server_module
        self.plugins_dir = self.root / "plugins"
        self.state_path = self.data / "addons.json"
        self.plugins: dict[str, dict] = {}
        self.apis: dict[str, AddonAPI] = {}
        self.hooks: dict[str, list[tuple[int, Callable]]] = {}
        self.lock = threading.Lock()
        self._register_admin()

    # ---------- descubrir / cargar ----------
    def discover(self) -> dict[str, dict]:
        self.plugins_dir.mkdir(parents=True, exist_ok=True)
        found = {}
        for d in sorted(self.plugins_dir.iterdir(), key=lambda p: p.name.lower()):
            if not d.is_dir() or d.name.startswith((".", "_")):
                continue
            manifest = d / "plugin.json"
            if not manifest.is_file():
                continue
            meta = _read_json(manifest, None)
            if not isinstance(meta, dict):
                continue
            aid = str(meta.get("id") or d.name).strip()
            if not SAFE_ID.match(aid):
                print(f"  [addons] id inválido en {manifest}: {aid!r}")
                continue
            meta["id"] = aid
            meta["_dir"] = d
            meta.setdefault("name", aid)
            meta.setdefault("version", "0.0.0")
            meta.setdefault("api", 1)
            meta.setdefault("enabled", True)
            meta.setdefault("order", 100)
            meta.setdefault("permissions", [])
            found[aid] = meta
        self.plugins = found
        return found

    def _enabled_state(self) -> dict:
        state = _read_json(self.state_path, {})
        return state if isinstance(state, dict) else {}

    def _is_enabled(self, aid: str) -> bool:
        state = self._enabled_state()
        if aid in (state.get("enabled") or {}):
            return bool(state["enabled"][aid])
        return bool(self.plugins[aid].get("enabled", True))

    def _save_enabled(self, aid: str, enabled: bool):
        state = self._enabled_state()
        state.setdefault("enabled", {})[aid] = bool(enabled)
        _write_json(self.state_path, state)

    def load(self):
        """Carga todos los complementos activos. Los errores se aíslan por complemento."""
        self.discover()
        ordered = sorted(self.plugins.values(), key=lambda m: (int(m.get("order", 100)), m["id"]))
        for meta in ordered:
            aid = meta["id"]
            info = {
                "id": aid,
                "name": meta.get("name", aid),
                "version": meta.get("version", "0.0.0"),
                "description": meta.get("description", ""),
                "author": meta.get("author", ""),
                "api": meta.get("api", 1),
                "permissions": list(meta.get("permissions") or []),
                "web": meta.get("web") or [],
                "style": meta.get("style") or [],
                "order": meta.get("order", 100),
                "dir": str(meta["_dir"]),
                "enabled": self._is_enabled(aid),
                "loaded": False,
                "error": "",
            }
            self.plugins[aid]["_info"] = info
            if not info["enabled"]:
                continue
            if int(meta.get("api", 1)) > API_VERSION:
                info["error"] = f"requiere API {meta.get('api')} (esta app soporta {API_VERSION})"
                continue
            missing = [r for r in (meta.get("requires") or []) if r not in self.apis]
            if missing:
                info["error"] = "faltan complementos: " + ", ".join(missing)
                continue
            try:
                self._load_one(meta, info)
            except Exception as e:
                info["error"] = f"{type(e).__name__}: {e}"
                print(f"  [addons] error en {aid}: {info['error']}")
                traceback.print_exc()
        print(f"  [addons] {sum(1 for x in self.plugins.values() if x['_info']['loaded'])}"
              f"/{len(self.plugins)} complementos cargados")
        self.emit("addons.loaded", [x["_info"] for x in self.plugins.values()])

    def _load_one(self, meta: dict, info: dict):
        aid = meta["id"]
        main = meta.get("main")
        api = AddonAPI(self, meta)
        try:
            if main:
                path = (meta["_dir"] / main).resolve()
                if not path.is_file():
                    raise FileNotFoundError(main)
                if not path.is_relative_to(meta["_dir"].resolve()):
                    raise ValueError("main fuera de la carpeta del complemento")
                modname = f"craft_addon_{aid}_{int(time.time() * 1000)}"
                spec = importlib.util.spec_from_file_location(modname, path)
                if spec is None or spec.loader is None:
                    raise ImportError(f"no se pudo cargar {main}")
                module = importlib.util.module_from_spec(spec)
                sys.modules[modname] = module
                spec.loader.exec_module(module)
                register = getattr(module, "register", None) or getattr(module, "setup", None)
                if not callable(register):
                    raise AttributeError("plugin.py no define register(api) ni setup(api)")
                register(api)
        except Exception:
            # si el complemento falló a mitad, deshacer sus wrap/override
            api.restore()
            raise
        self.apis[aid] = api
        info["loaded"] = True
        info["routes"] = list(api.routes)

    # ---------- eventos ----------
    def hook(self, name: str, fn: Callable, priority: int = 100):
        with self.lock:
            self.hooks.setdefault(name, []).append((priority, fn))
            self.hooks[name].sort(key=lambda x: x[0])

    def emit(self, name: str, *args, **kwargs):
        for priority, fn in list(self.hooks.get(name, [])):
            try:
                fn(*args, **kwargs)
            except Exception as e:
                print(f"  [addons] error en hook {name}: {type(e).__name__}: {e}")
                traceback.print_exc()

    def on_startup(self, fn: Callable):
        _add_event(self.app, "startup", fn)
        return fn

    def on_shutdown(self, fn: Callable):
        _add_event(self.app, "shutdown", fn)
        return fn

    # ---------- administración ----------
    def _register_admin(self):
        app = self.app

        @app.get("/api/addons")
        def list_addons():
            return {"api": API_VERSION, "plugins": [p["_info"] for p in self.plugins.values()],
                    "plugins_dir": str(self.plugins_dir)}

        @app.post("/api/addons/reload", dependencies=LOCAL_ONLY)
        def reload_addons():
            return {"restart_required": True,
                    "plugins": [p["_info"] for p in self.plugins.values()]}

        @app.post("/api/addons/{aid}/toggle", dependencies=LOCAL_ONLY)
        def toggle_addon(aid: str, body: dict = Body(default={})):
            if aid not in self.plugins:
                raise HTTPException(404, "Complemento no encontrado")
            enabled = bool((body or {}).get("enabled"))
            self._save_enabled(aid, enabled)
            self.plugins[aid]["_info"]["enabled"] = enabled
            return {"ok": True, "id": aid, "enabled": enabled, "restart_required": True}

        @app.post("/api/addons/scaffold", dependencies=LOCAL_ONLY)
        def scaffold_addon(body: dict = Body(default={})):
            """Crea una carpeta de complemento con manifiesto y plantillas."""
            aid = str((body or {}).get("id") or "").strip()
            if not SAFE_ID.match(aid):
                raise HTTPException(400, "ID inválido: usá minúsculas, números, _ y -")
            name = str((body or {}).get("name") or aid).strip()[:80] or aid
            description = str((body or {}).get("description") or "").strip()[:240]
            want_server = bool((body or {}).get("server", True))
            want_web = bool((body or {}).get("web", True))
            if not want_server and not want_web:
                raise HTTPException(400, "Elegí servidor, interfaz o ambos")
            folder = self.plugins_dir / aid
            if folder.exists():
                raise HTTPException(409, f"Ya existe plugins/{aid}")
            folder.mkdir(parents=True)
            manifest = {"id": aid, "name": name, "version": "1.0.0", "description": description,
                        "api": API_VERSION, "enabled": True, "order": 50,
                        "permissions": (["server"] if want_server else []) + (["ui"] if want_web else [])}
            files = ["plugin.json"]
            if want_server:
                manifest["main"] = "plugin.py"
                (folder / "plugin.py").write_text(
                    SCAFFOLD_PY.replace("__ID__", aid).replace("__NAME__", name), "utf-8")
                files.append("plugin.py")
            if want_web:
                manifest["web"] = "plugin.js"
                action = (
                    'const r = await craft.api("/api/addons/%s/hello");\n'
                    '      craft.dialog(name, `<p>${craft.esc(JSON.stringify(r))}</p>`, []);' % aid
                    if want_server else
                    'craft.toast("Complemento creado. Editá plugin.js para agregar la acción.");'
                )
                (folder / "plugin.js").write_text(
                    SCAFFOLD_JS.replace("__ID__", aid)
                    .replace("__NAME_JSON__", json.dumps(name, ensure_ascii=False))
                    .replace("__ACTION__", action), "utf-8")
                files.append("plugin.js")
            (folder / "README.md").write_text(
                SCAFFOLD_README.replace("__ID__", aid).replace("__NAME__", name), "utf-8")
            files.append("README.md")
            _write_json(folder / "plugin.json", manifest)
            return {"ok": True, "id": aid, "folder": str(folder), "files": files,
                    "restart_required": True}

        @app.post("/api/addons/open-folder", dependencies=LOCAL_ONLY)
        def open_folder():
            try:
                if sys.platform == "win32":
                    os.startfile(str(self.plugins_dir))  # type: ignore[attr-defined]
                elif sys.platform == "darwin":
                    os.system(f'open "{self.plugins_dir}"')
                else:
                    os.system(f'xdg-open "{self.plugins_dir}" >/dev/null 2>&1 &')
            except Exception as e:
                raise HTTPException(500, f"No se pudo abrir la carpeta: {e}")
            return {"path": str(self.plugins_dir)}

        @app.get("/api/addons/{aid}/asset/{rel:path}")
        def addon_asset(aid: str, rel: str):
            meta = self.plugins.get(aid)
            if not meta:
                raise HTTPException(404, "Complemento no encontrado")
            root = meta["_dir"].resolve()
            target = (root / rel).resolve()
            if not target.is_relative_to(root) or not target.is_file():
                raise HTTPException(404, "Archivo no encontrado")
            return FileResponse(target, headers={"Cache-Control": "no-store"})
