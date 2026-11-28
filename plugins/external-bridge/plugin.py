"""Puente de ejemplo entre la app y otra aplicación.

Dos modos, configurables desde el menú del complemento:

* ``command``: ejecuta una aplicación local y devuelve su salida.
* ``http``: consulta una API HTTP desde el servidor (evita CORS y no expone la API key al navegador).

No usa ``shell=True``. El comando y los argumentos salen de ``data/addons/external-bridge.json``,
que solo edita el usuario. Es código de confianza: no pongas comandos de desconocidos.
"""
import json
import os
import shlex
import subprocess
import urllib.parse
import urllib.request
from pathlib import Path


def _text(value, limit=4000):
    return str(value if value is not None else "")[:limit]


def register(api):
    def defaults():
        return {
            "mode": "command",
            "command": "",
            "args": "{query}",
            "cwd": "",
            "timeout": 20,
            "url": "",
            "headers": {},
        }

    def get_cfg():
        cfg = api.config(defaults())
        cfg.setdefault("mode", "command")
        cfg.setdefault("timeout", 20)
        cfg.setdefault("headers", {})
        return cfg

    @api.get("config", local_only=True)
    def read_config():
        cfg = get_cfg()
        # no devolver valores de cabeceras que parezcan secretos
        cfg = dict(cfg)
        cfg["headers"] = {k: ("***" if k.lower() in ("authorization", "x-api-key") else v)
                          for k, v in (cfg.get("headers") or {}).items()}
        return cfg

    @api.post("config", local_only=True)
    def write_config(body: dict):
        cfg = get_cfg()
        mode = str(body.get("mode") or cfg.get("mode") or "command")
        if mode not in ("command", "http"):
            mode = "command"
        cfg["mode"] = mode
        cfg["command"] = str(body.get("command", cfg.get("command", "")) or "").strip()
        cfg["args"] = str(body.get("args", cfg.get("args", "{query}")) or "{query}")
        cfg["cwd"] = str(body.get("cwd", cfg.get("cwd", "")) or "").strip()
        try:
            cfg["timeout"] = max(1, min(120, int(body.get("timeout", cfg.get("timeout", 20)))))
        except (TypeError, ValueError):
            cfg["timeout"] = 20
        cfg["url"] = str(body.get("url", cfg.get("url", "")) or "").strip()
        headers = body.get("headers", cfg.get("headers", {}))
        if isinstance(headers, str):
            try:
                headers = json.loads(headers or "{}")
            except ValueError:
                headers = {}
        cfg["headers"] = {str(k): str(v) for k, v in headers.items()} if isinstance(headers, dict) else {}
        api.save_config(cfg)
        return {"ok": True}

    def run_command(cfg, query):
        command = (cfg.get("command") or "").strip()
        if not command:
            raise ValueError("Falta configurar el comando de la aplicación externa.")
        try:
            args = shlex.split(cfg.get("args") or "{query}", posix=os.name != "nt")
        except ValueError as e:
            raise ValueError(f"Argumentos inválidos: {e}")
        args = [a.replace("{query}", query) for a in args]
        cwd = (cfg.get("cwd") or "").strip() or None
        if cwd and not Path(cwd).is_dir():
            raise ValueError(f"La carpeta de trabajo no existe: {cwd}")
        flags = 0
        if os.name == "nt":
            flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            p = subprocess.run([command, *args], cwd=cwd, capture_output=True, text=True,
                               encoding="utf-8", errors="replace",
                               timeout=int(cfg.get("timeout") or 20), creationflags=flags)
        except FileNotFoundError:
            raise ValueError(f"No se encontró la aplicación: {command}")
        except subprocess.TimeoutExpired:
            raise ValueError("La aplicación externa tardó demasiado.")
        return {"ok": p.returncode == 0, "returncode": p.returncode,
                "stdout": _text(p.stdout), "stderr": _text(p.stderr), "mode": "command"}

    def run_http(cfg, query):
        url = (cfg.get("url") or "").strip()
        if not url:
            raise ValueError("Falta configurar la URL de la aplicación externa.")
        url = url.replace("{query}", urllib.parse.quote(query))
        req = urllib.request.Request(url, headers={str(k): str(v) for k, v in (cfg.get("headers") or {}).items()},
                                     method="GET")
        try:
            with urllib.request.urlopen(req, timeout=int(cfg.get("timeout") or 20)) as r:
                raw = r.read(2_000_000).decode("utf-8", "replace")
                status = r.status
        except Exception as e:
            raise ValueError(f"No se pudo consultar la aplicación externa: {e}")
        try:
            data = json.loads(raw)
        except ValueError:
            data = raw
        return {"ok": 200 <= status < 400, "status": status, "data": data, "mode": "http"}

    @api.post("search", local_only=True)
    def search(body: dict = None):
        query = str((body or {}).get("query") or "")
        cfg = get_cfg()
        q = (query or "").strip()
        if not q:
            return {"ok": False, "error": "Escribí un capítulo o una búsqueda."}
        try:
            return run_http(cfg, q) if cfg.get("mode") == "http" else run_command(cfg, q)
        except Exception as e:
            return {"ok": False, "error": str(e)}

    @api.post("open", local_only=True)
    def open_app(body: dict = None):
        """Abre la aplicación sin esperar salida (para una app con ventana)."""
        cfg = get_cfg()
        command = (cfg.get("command") or "").strip()
        if not command:
            return {"ok": False, "error": "Falta configurar el comando."}
        try:
            args = shlex.split(cfg.get("args") or "", posix=os.name != "nt")
        except ValueError as e:
            return {"ok": False, "error": f"Argumentos inválidos: {e}"}
        query = str((body or {}).get("query") or "")
        args = [a.replace("{query}", query) for a in args]
        try:
            subprocess.Popen([command, *args], cwd=(cfg.get("cwd") or None),
                             creationflags=(getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0))
        except Exception as e:
            return {"ok": False, "error": str(e)}
        return {"ok": True}

    api.log("puente externo listo (config en data/addons/external-bridge.json)")
