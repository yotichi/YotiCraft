#!/usr/bin/env python3
"""Validador mínimo de addons de YotiCraft.

Uso:
    python herramientas/validar_addon.py ruta/a/plugins/mi-addon

No necesita la app ni dependencias externas. Comprueba estructura, manifiesto, archivos,
sintaxis Python y que el JS registre el addon. No ejecuta el código.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")


def main() -> int:
    if len(sys.argv) != 2:
        print("Uso: python herramientas/validar_addon.py ruta/a/plugins/mi-addon")
        return 2
    folder = Path(sys.argv[1]).resolve()
    errors: list[str] = []
    warnings: list[str] = []
    if not folder.is_dir():
        print(f"ERROR: no es una carpeta: {folder}")
        return 1

    manifest_path = folder / "plugin.json"
    if not manifest_path.is_file():
        print("ERROR: falta plugin.json")
        return 1
    try:
        manifest = json.loads(manifest_path.read_text("utf-8"))
    except Exception as e:
        print(f"ERROR: plugin.json no es JSON válido: {e}")
        return 1
    if not isinstance(manifest, dict):
        print("ERROR: plugin.json debe ser un objeto")
        return 1

    aid = manifest.get("id")
    if not isinstance(aid, str) or not ID_RE.match(aid):
        errors.append("id inválido: usá minúsculas, números, _ y - (máx. 64)")
    if manifest.get("api", 1) != 1:
        warnings.append(f"api={manifest.get('api')}; esta SDK documenta api=1")
    if not manifest.get("name"):
        warnings.append("sin name (se usará el id)")
    if not manifest.get("version"):
        warnings.append("sin version")
    if not manifest.get("enabled", True):
        warnings.append("enabled=false: no se cargará hasta activarlo")
    perms = manifest.get("permissions") or []
    if not isinstance(perms, list):
        errors.append("permissions debe ser una lista")
        perms = []

    for key in ("main", "web", "style"):
        value = manifest.get(key)
        if value is None:
            continue
        files = value if isinstance(value, list) else [value]
        for rel in files:
            if not isinstance(rel, str) or not rel:
                errors.append(f"{key} debe ser texto o lista de textos")
                continue
            target = (folder / rel).resolve()
            if not target.is_relative_to(folder) or not target.is_file():
                errors.append(f"{key}: no existe {rel} dentro de la carpeta")
            elif target.suffix.lower() not in ({".py"} if key == "main" else
                                               {".js"} if key == "web" else {".css"}):
                warnings.append(f"{key}: extensión inesperada en {rel}")

    py = folder / str(manifest.get("main") or "plugin.py")
    if py.is_file():
        try:
            source = py.read_text("utf-8")
            compile(source, str(py), "exec")
            if not re.search(r"^def\s+(register|setup)\s*\(\s*api", source, re.M):
                errors.append("plugin.py no define register(api) ni setup(api)")
            if re.search(r"subprocess\.[A-Za-z_]+\([^)]*shell\s*=\s*True", source, re.S):
                warnings.append("plugin.py usa shell=True; evitalo con datos del usuario")
            if "patch_source" in source and "source" not in perms:
                errors.append("usa patch_source sin permissions: [\"source\"]")
        except SyntaxError as e:
            errors.append(f"plugin.py tiene un error de sintaxis: {e}")
        except Exception as e:
            errors.append(f"no se pudo leer plugin.py: {e}")

    js = folder / str(manifest.get("web") or "plugin.js")
    if js.is_file():
        try:
            source = js.read_text("utf-8")
            if "Addons.register" not in source:
                errors.append("plugin.js no llama a Addons.register")
            if "id:" not in source and "id :" not in source:
                warnings.append("plugin.js no muestra un id en Addons.register")
        except Exception as e:
            errors.append(f"no se pudo leer plugin.js: {e}")

    readme = folder / "README.md"
    if not readme.is_file():
        warnings.append("falta README.md del addon")

    print(f"Carpeta: {folder}")
    print(f"id: {aid or '(falta)'} · nombre: {manifest.get('name', '(sin nombre)')}")
    for w in warnings:
        print(f"  AVISO: {w}")
    if errors:
        for e in errors:
            print(f"  ERROR: {e}")
        print("\nRESULTADO: con errores")
        return 1
    print("\nRESULTADO: OK (estructura y sintaxis). Falta probarlo en la app real.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
