"""Arma idiomas/plantilla.json con los textos del programa y revisa cada idioma.

Uso (desde la carpeta del programa):
    python idiomas/extraer_textos.py            -> plantilla.json + resumen de cada idioma
    python idiomas/extraer_textos.py en         -> además, idiomas/en.faltantes.json con lo que le falta a en.json

Cómo funciona: busca en el código (app/static/*.js, index.html, los mensajes del servidor y los complementos)
los textos en español que se ven en pantalla. Las partes que cambian quedan como {n} (números) o {x}.
Es una búsqueda aproximada: la lista exacta de lo que se ve es la de «Ayuda → Revisar idioma del programa»,
que junta los textos a medida que usas la app. Las dos sirven para completar un idioma.
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SOURCES = [*sorted((ROOT / "app" / "static").glob("*.js")), ROOT / "app" / "static" / "index.html",
           *sorted((ROOT / "plugins").glob("*/plugin.js"))]
SKIP_FILES = {"i18n.js"}

SPANISH = re.compile(r"[áéíóúñ¿¡«»]|\b(el|la|los|las|de|del|un|una|que|para|con|sin|por|se|no|en|al|y|o|es|más|página|texto|capa)\b", re.I)
CODEISH = re.compile(r"^[\w.\-]+$|[{};=<>]|=>|\(\)|^#|^\.|^/|\.(js|css|png|jpg|json)$")


def norm(s):
    return re.sub(r"\s+", " ", s).strip()


def template_parts(body):
    """`texto ${a} más` -> 'texto {x} más' ; el HTML se separa en sus textos y atributos."""
    out, depth, i, buf, n = [], 0, 0, [], 0
    while i < len(body):
        if body.startswith("${", i) and depth == 0:
            depth, i = 1, i + 2
            n += 1
            buf.append("{x}" if n == 1 else "{x%d}" % n)
            continue
        if depth:
            if body[i] == "{":
                depth += 1
            elif body[i] == "}":
                depth -= 1
            i += 1
            continue
        buf.append(body[i])
        i += 1
    s = "".join(buf)
    for a in re.findall(r'(?:title|placeholder|aria-label|data-ph|label)="([^"]*)"', s):
        out.append(a)
    s = re.sub(r'<[^>]*>', "\n", s)
    out += s.split("\n")
    return out


def candidates(text):
    found = []
    # cadenas "..." y '...'
    for m in re.finditer(r'"((?:[^"\\\n]|\\.)*)"|\'((?:[^\'\\\n]|\\.)*)\'', text):
        s = m.group(1) if m.group(1) is not None else m.group(2)
        if "<" in s:
            found += template_parts(s)
        else:
            found.append(s)
    # plantillas `...`
    for m in re.finditer(r"`((?:[^`\\]|\\.)*)`", text, re.S):
        found += template_parts(m.group(1))
    return found


def clean(s):
    s = norm(s.replace("\\n", " ").replace('\\"', '"').replace("\\'", "'"))
    s = re.sub(r"\{x\d*\}", lambda m: m.group(0), s)
    if len(s) < 2 or not re.search(r"[A-Za-zÁÉÍÓÚÑáéíóúñ]", s):
        return None
    if CODEISH.search(s) and not re.search(r"[áéíóúñ¿¡«» ]", s):
        return None
    if not SPANISH.search(s):
        return None
    return s


def extract():
    keys = set()
    for f in SOURCES:
        if not f.is_file() or f.name in SKIP_FILES:
            continue
        text = f.read_text(encoding="utf-8", errors="replace")
        if f.suffix == ".html":
            text = re.sub(r"<script.*?</script>", "", text, flags=re.S)
            parts = [*re.findall(r'(?:title|placeholder|aria-label|data-ph|label)="([^"]*)"', text),
                     *re.sub(r"<[^>]*>", "\n", text).split("\n")]
        else:
            parts = candidates(text)
        for p in parts:
            c = clean(p)
            if c:
                keys.add(c)
    srv = ROOT / "app" / "server.py"
    if srv.is_file():
        for m in re.finditer(r'HTTPException\(\s*\d+\s*,\s*f?"([^"]+)"', srv.read_text(encoding="utf-8")):
            c = clean(re.sub(r"\{[^}]*\}", "{x}", m.group(1)))
            if c:
                keys.add(c)
    return keys


def main():
    keys = extract()
    # los textos que ya están en algún idioma también van (vienen de usar la app: son exactos)
    langs = sorted(p for p in HERE.glob("*.json") if p.stem not in ("plantilla",) and not p.stem.endswith(".faltantes"))
    for p in langs:
        try:
            keys |= {k for k in json.loads(p.read_text(encoding="utf-8")) if not k.startswith("_")}
        except Exception as e:  # noqa: BLE001
            print(f"  {p.name}: no se pudo leer ({e})")
    plantilla = {"_idioma": {"nombre": "Nombre del idioma (en ese idioma)", "nombre_en": "Name in English",
                             "codigo": "código de 2 letras, igual al nombre del archivo", "autor": ""}}
    plantilla.update({k: "" for k in sorted(keys, key=lambda s: s.lower())})
    (HERE / "plantilla.json").write_text(json.dumps(plantilla, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"plantilla.json: {len(keys)} textos")
    want = set(sys.argv[1:])
    for p in langs:
        d = json.loads(p.read_text(encoding="utf-8"))
        done = {k for k, v in d.items() if not k.startswith("_") and isinstance(v, str) and v.strip()}
        miss = sorted(keys - done, key=str.lower)
        print(f"  {p.name}: {len(done)} traducidos, {len(miss)} sin traducir")
        if p.stem in want:
            out = HERE / f"{p.stem}.faltantes.json"
            out.write_text(json.dumps({k: "" for k in miss}, ensure_ascii=False, indent=1), encoding="utf-8")
            print(f"    -> {out.name}")


if __name__ == "__main__":
    main()
