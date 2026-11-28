"""Centro de documentación para desarrolladores.

Sirve el manual completo como HTML y un índice vivo de las funciones/classes del servidor, para que
desde la propia app se pueda consultar «cómo funciona todo» sin abrir los .md a mano.

Rutas:
  GET /api/docs/manual              lista de capítulos
  GET /api/docs/manual/{slug}       un capítulo convertido a HTML
  GET /api/docs/api                 módulos, funciones, clases y firmas del servidor
  GET /api/docs/image/{name}        imágenes del manual (solo la raíz del programa)
"""
from __future__ import annotations

import html
import importlib
import inspect
import re
import sys
from pathlib import Path

from fastapi import HTTPException
from fastapi.responses import FileResponse

MODULES = ("server", "cleaner", "llm", "local_reader", "ocr", "lama", "brushes", "addons",
           "sysfonts", "chatgpt_auth")
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
_slug_re = re.compile(r"^[A-Za-z0-9_-]+$")


def _inline(text: str) -> str:
    """Marcas en línea; el texto ya viene escapado."""
    text = re.sub(r"`([^`]+)`", r"<code>\1</code>", text)
    text = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", text)
    text = re.sub(r"(?<!\*)\*([^*]+)\*(?!\*)", r"<em>\1</em>", text)
    text = re.sub(r"!\[([^\]]*)\]\(([^)]+)\)", r'<img alt="\1" src="\2" loading="lazy">', text)
    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r'<a href="\2">\1</a>', text)
    return text


def _table(lines: list[str]) -> str:
    rows = []
    for line in lines:
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        rows.append(cells)
    if len(rows) >= 2 and all(re.fullmatch(r":?-{2,}:?", c.replace(" ", "")) for c in rows[1] if c):
        head, body = rows[0], rows[2:]
        out = ["<table><thead><tr>" + "".join(f"<th>{_inline(html.escape(c))}</th>" for c in head) + "</tr></thead><tbody>"]
        for row in body:
            out.append("<tr>" + "".join(f"<td>{_inline(html.escape(c))}</td>" for c in row) + "</tr>")
        out.append("</tbody></table>")
        return "".join(out)
    return "<pre><code>" + html.escape("\n".join(lines)) + "</code></pre>"


def markdown_to_html(md: str) -> str:
    """Conversor suficiente para el manual: títulos, código, tablas, listas, citas y enlaces."""
    lines = md.splitlines()
    out: list[str] = []
    i = 0
    para: list[str] = []

    def flush():
        if para:
            out.append("<p>" + _inline(html.escape(" ".join(para))) + "</p>")
            para.clear()

    while i < len(lines):
        line = lines[i]
        stripped = line.strip()
        if stripped.startswith("```"):
            flush()
            lang = stripped[3:].strip()
            i += 1
            code = []
            while i < len(lines) and not lines[i].strip().startswith("```"):
                code.append(lines[i])
                i += 1
            i += 1
            cls = f' class="language-{html.escape(lang)}"' if lang else ""
            out.append(f"<pre><code{cls}>" + html.escape("\n".join(code)) + "</code></pre>")
            continue
        if not stripped:
            flush()
            i += 1
            continue
        m = re.match(r"^(#{1,6})\s+(.*)$", stripped)
        if m:
            flush()
            level = len(m.group(1))
            out.append(f"<h{level}>{_inline(html.escape(m.group(2)))}</h{level}>")
            i += 1
            continue
        if stripped.startswith("|"):
            flush()
            block = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                block.append(lines[i])
                i += 1
            out.append(_table(block))
            continue
        if stripped in ("---", "***", "___"):
            flush()
            out.append("<hr>")
            i += 1
            continue
        if stripped.startswith(">"):
            flush()
            quote = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                quote.append(lines[i].strip()[1:].strip())
                i += 1
            out.append("<blockquote>" + _inline(html.escape(" ".join(quote))) + "</blockquote>")
            continue
        m = re.match(r"^[-*+]\s+(.*)$", stripped)
        if m:
            flush()
            items = []
            while i < len(lines):
                mm = re.match(r"^[-*+]\s+(.*)$", lines[i].strip())
                if not mm:
                    break
                items.append(mm.group(1))
                i += 1
            out.append("<ul>" + "".join(f"<li>{_inline(html.escape(x))}</li>" for x in items) + "</ul>")
            continue
        m = re.match(r"^\d+[.)]\s+(.*)$", stripped)
        if m:
            flush()
            items = []
            while i < len(lines):
                mm = re.match(r"^\d+[.)]\s+(.*)$", lines[i].strip())
                if not mm:
                    break
                items.append(mm.group(1))
                i += 1
            out.append("<ol>" + "".join(f"<li>{_inline(html.escape(x))}</li>" for x in items) + "</ol>")
            continue
        para.append(stripped)
        i += 1
    flush()
    return "\n".join(out)


def _docs_index(root: Path):
    manual = root / "manual"
    items = []
    for path in sorted(manual.glob("*.md")):
        if path.stem == "README":
            order = 0
        else:
            m = re.match(r"^(\d+)", path.stem)
            order = int(m.group(1)) if m else 999
        text = path.read_text("utf-8")
        title = next((re.sub(r"^#+\s*", "", ln).strip() for ln in text.splitlines() if ln.startswith("#")), path.stem)
        items.append({"slug": path.stem, "title": title, "order": order})
    items.sort(key=lambda x: (x["order"], x["slug"]))
    return items


def _api_index():
    modules = []
    for name in MODULES:
        mod = sys.modules.get(name)
        if mod is None:
            try:
                mod = importlib.import_module(name)
            except Exception:
                continue
        if mod is None:
            continue
        functions, classes = [], []
        for attr, obj in inspect.getmembers(mod):
            if inspect.isfunction(obj):
                owner = getattr(obj, "__module__", None)
                if owner not in (mod.__name__, "__main__" if name == "server" else None):
                    continue
                try:
                    sig = str(inspect.signature(obj))
                except (TypeError, ValueError):
                    sig = "(...)"
                doc = (inspect.getdoc(obj) or "").strip().splitlines()
                functions.append({"name": attr, "signature": sig, "doc": doc[0] if doc else "",
                                  "private": attr.startswith("_")})
            elif inspect.isclass(obj):
                owner = getattr(obj, "__module__", None)
                if owner not in (mod.__name__, "__main__" if name == "server" else None):
                    continue
                methods = []
                for mn, mo in inspect.getmembers(obj, inspect.isfunction):
                    if mn.startswith("__"):
                        continue
                    try:
                        sig = str(inspect.signature(mo))
                    except (TypeError, ValueError):
                        sig = "(...)"
                    methods.append({"name": mn, "signature": sig})
                classes.append({"name": attr, "methods": methods})
        functions.sort(key=lambda x: x["name"].lower())
        classes.sort(key=lambda x: x["name"].lower())
        modules.append({"name": name, "doc": (inspect.getdoc(mod) or "").splitlines()[0] if inspect.getdoc(mod) else "",
                        "functions": functions, "classes": classes})
    return {"modules": modules}


def register(app, root: Path):
    manual = Path(root) / "manual"

    @app.get("/api/docs/manual")
    def docs_list():
        return {"manual": _docs_index(Path(root))}

    @app.get("/api/docs/manual/{slug}")
    def docs_page(slug: str):
        if not _slug_re.match(slug) or not (manual / f"{slug}.md").is_file():
            raise HTTPException(404, "Capítulo no encontrado")
        path = manual / f"{slug}.md"
        text = path.read_text("utf-8")
        title = next((re.sub(r"^#+\s*", "", ln).strip() for ln in text.splitlines() if ln.startswith("#")), slug)
        return {"slug": slug, "title": title, "html": markdown_to_html(text)}

    @app.get("/api/docs/api")
    def docs_api():
        return {"api": 1, "modules": _api_index()["modules"]}

    @app.get("/api/docs/image/{name}")
    def docs_image(name: str):
        if "/" in name or "\\" in name or not _slug_re.match(Path(name).stem):
            raise HTTPException(404, "Imagen no encontrada")
        p = (Path(root) / name).resolve()
        if not p.is_relative_to(Path(root)) or not p.is_file() or p.suffix.lower() not in IMAGE_EXT:
            raise HTTPException(404, "Imagen no encontrada")
        return FileResponse(p)
