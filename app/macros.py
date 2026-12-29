"""Macros: archivos .js cortos que el usuario escribe (o le pide a la IA) para automatizar el editor.

Cada macro es un archivo con una cabecera (nombre, descripción, tecla) y su código, que corre en el navegador
(static/macros.js). Hay macros para todas las obras y macros de una sola serie:

    data/macros/*.js                    todas las obras
    data/macros/series/<serie>/*.js     solo esa serie
    data/macros/capitulos/<cap>/*.js    un capítulo sin serie

Una macro puede hacer lo mismo que el programa, así que la que llega de afuera (importada o copiada en la carpeta) no se
ejecuta hasta que alguien la revisa y la activa. Lo aprobado se guarda por el contenido (estado.json): si el código del
archivo cambia por fuera, hay que volver a activarla.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import sys
import threading
import time
import zipfile
from pathlib import Path
from urllib.parse import quote, unquote

from fastapi import Body, File, Form, HTTPException, UploadFile
from fastapi.responses import Response

import addons
import llm

LOCK = threading.RLock()
MAX = 300_000  # letras por macro
_FILE = re.compile(r"^[^\W_][\w .()+-]{0,79}\.js$")
_HEAD = re.compile(r"\A\s*//\s*==Macro==[^\n]*\n(.*?)^//\s*==/Macro==[^\n]*\n?", re.S | re.M)
_BAD = {"con", "prn", "aux", "nul", *(f"com{i}" for i in range(10)), *(f"lpt{i}" for i in range(10))}

EXAMPLES = [
    ("Mochiy con contorno blanco", "Pone la fuente Mochiy y el contorno blanco a los textos elegidos.",
     '''const textos = macro.elegidos();
if (!textos.length) return macro.aviso("Primero elige un texto.");

await macro.cambiar(textos, { fuente: "mochiy", contorno: "blanco" });
'''),
    ("Mayúsculas en los textos elegidos", "Pasa a mayúsculas los textos elegidos.",
     '''const textos = macro.elegidos();
if (!textos.length) return macro.aviso("Primero elige un texto.");

for (const t of textos) await macro.cambiar(t, { texto: t.text.toUpperCase() });
'''),
    ("Gritos del capítulo más gruesos", "Busca en todo el capítulo los textos que terminan en !! y les pone negrita y más contorno.",
     '''let cuantos = 0;
for (const pagina of macro.paginas()) {
  const gritos = macro.textos(pagina).filter((t) => /!!\\s*$/.test(t.text || ""));
  if (!gritos.length) continue;
  await macro.cambiar(gritos, { negrita: true, contorno: "blanco", grosorContorno: 30 });
  cuantos += gritos.length;
}
macro.aviso(cuantos + " gritos cambiados.");
'''),
    ("Mi estilo", "Da formato a los textos según sus signos. Edita la lista de reglas a tu gusto; muestra los cambios antes de aplicarlos.",
     '''// Cada regla: si el texto cumple lo de «si», se cambia lo de «cambia». Se aplican en orden y la última manda.
// 2 significa «2 o más»; [1, 1] significa «justo 1». Todo lo que se puede poner está en la guía.
const reglas = [
  { nombre: "grito",            si: { exclamaciones: 2 }, cambia: { negrita: true, contorno: "blanco", grosorContorno: 30 } },
  { nombre: "duda fuerte",      si: { preguntas: 2 },     cambia: { cursiva: true } },
  { nombre: "sorpresa (?!)",    si: { mezcla: true },     cambia: { negrita: true, cursiva: true } },
  // Quita las dos barras del comienzo para usar estas:
  // { nombre: "grito con Mochiy", si: { exclamaciones: 3 }, cambia: { fuente: "mochiy" } },
  // { nombre: "puntos aparte",    si: { termina: "…", renglones: 3 }, cambia: { salto: { antes: /…$/ } } },
  // { nombre: "frase larga",      si: { contiene: ",", palabras: 10 }, cambia: { salto: { despues: "," } } },
];

const donde = await macro.escoger("¿Dónde lo aplico?", ["Todo el capítulo", "Esta página", "Los textos elegidos"]);
if (!donde) return;
const textos = donde === "Esta página" ? macro.textos() : donde === "Los textos elegidos" ? macro.elegidos() : macro.paginas().flatMap((p) => macro.textos(p));

const n = await macro.revisar(macro.reglas(textos, reglas), "Mi estilo");
if (n) macro.aviso(n + " textos cambiados.");
'''),
    ("Quitar guiones de corte", "Busca en el capítulo las palabras partidas con un guion y propone el tamaño en que entran enteras. Tú eliges.",
     '''const lista = [];
for (const pagina of macro.paginas()) {
  for (const t of macro.textos(pagina)) {
    const palabras = macro.cortadas(t);
    if (!palabras.length) continue;
    const px = macro.sinCortes(t);
    if (px) lista.push({ t, tamaño: px, nota: "ahora " + Math.round(macro.tamañoReal(t)) + " px, se parte: " + palabras.join(", ") });
  }
}
if (!lista.length) return macro.aviso("No hay palabras partidas que se arreglen con un tamaño menor.");

const n = await macro.revisar(lista, "Palabras partidas");
macro.aviso(n + " textos cambiados.");
'''),
    ("Corregir con la IA según mi criterio", "Le dices a la IA qué mirar en los textos del capítulo, propone los cambios y tú eliges cuáles.",
     '''const criterio = await macro.preguntar("¿Qué tiene que corregir la IA?", macro.leer("criterio", "frases que suenen poco naturales en español"));
if (!criterio) return;
macro.guardar("criterio", criterio);

const textos = macro.paginas().flatMap((p) => macro.textos(p));
macro.estado("La IA está mirando los textos…");
const cambios = await macro.iaTextos(textos, criterio);
const n = await macro.revisar(cambios, "Propuestas de la IA");
if (n) macro.aviso(n + " textos cambiados.");
'''),
    ("Capítulo completo", "Hace todo el capítulo de una vez: detecta, traduce, iguala el tamaño y ajusta lo que no entra. Quita o cambia los pasos que quieras.",
     '''if (!await macro.confirmar("¿Hacer el capítulo completo? Tarda varios minutos. Esc lo para, y antes se guarda una versión.")) return;

// 1. Leer las páginas que faltan (y las cajas que no se pudieron leer)
macro.paso("Detectando los textos…");
await macro.detectar();
await macro.leerVacias();
// await macro.quitarSobrantes();   // números de página, créditos y fichas
// await macro.unirCortadas();      // une las páginas con globos cortados (manhwa)

// 2. Traducir lo que falte
macro.paso("Traduciendo…");
await macro.traducir();

// 3. Mismo tamaño para todos (en px; sin número usa la media del capítulo)
await macro.normalizar(28);

// 4. Achicar solo los que no entran en su globo
const textos = macro.paginas().flatMap((p) => macro.textos(p));
await macro.aplicar(macro.reglas(textos, [
  { nombre: "no entra", si: { entra: false }, cambia: { tamaño: "cabe" } },
  { nombre: "grito",    si: { exclamaciones: 2 }, cambia: { negrita: true, contorno: "blanco" } },
]));

// 5. Al final (quita las barras para usarlos)
// await macro.marcaDeAgua("Nombre de tu marca", { lugar: "abajo derecha", ancho: 20, opacidad: 60 });
// await macro.imagen("C:/Imagenes/creditos.png", { paginas: 1, lugar: "abajo centro", ancho: "50%", opacidad: 90 });
// await macro.exportar("cbz");

const falta = await macro.revisarCapitulo();
macro.aviso(falta.length ? "Capítulo listo. Quedan " + falta.length + " cosas por mirar: Imagen → Revisar el capítulo." : "Capítulo listo.");
'''),
    ("Capítulos en lote", "Traduce varios capítulos seguidos, según las reglas de arriba. Puedes usar otra IA solo aquí.",
     '''// Qué capítulos. Quita las barras de las reglas que quieras usar; se tienen que cumplir todas.
const cuales = await macro.elegirCapitulos({
  // desde: 28,                 // desde este capítulo («abierto» = el que tienes abierto)
  // hasta: 35,                 // hasta este («ultimo» = el último que haya)
  despuesDelUltimo: true,       // solo los que siguen al último ya hecho (un 10.5 agregado después no entra)
  // solo: [28, 30, "30.5"],    // solo estos
  // saltar: [29],              // estos no
  saltarDesde: 90,              // da por hechos los que llevan 90 % o más
  // hechos: true,              // incluye también los ya hechos
  cantidad: 3,                  // como mucho 3
  preguntar: true,              // muestra la lista antes de empezar, para marcar o desmarcar
});
if (!cuales.length) return macro.aviso("No hay capítulos que cumplan esas reglas.");

// Otra IA solo para esta macro (la de Configuración no cambia). Si no está lista, se detiene aquí y te dice qué le falta.
// await macro.config({ ia: "gemini", modelo: "gemini-flash-latest" });

const r = await macro.porCapitulo(cuales, async (c) => {
  await macro.detectar();
  await macro.leerVacias();
  await macro.traducir();
  await macro.normalizar(28);
});
macro.aviso(r.hechos.length + " capítulos listos" + (r.errores.length ? ", " + r.errores.length + " con error." : "."));
''', True),
]


def parse(raw):
    """Texto del archivo -> {name, desc, key, code}. Sin cabecera también vale: todo es código."""
    raw = raw.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    m = _HEAD.match(raw)
    out = {"name": "", "desc": "", "key": "", "when": [], "bg": False, "code": raw[m.end():] if m else raw}
    for line in (m[1].splitlines() if m else ()):
        q = re.match(r"^\s*//\s*@(\w+)\s+(.*)$", line)
        if q and q[1].lower() in ("cuando", "when"):
            out["when"] = clean_when([*out["when"], q[2]])
        elif q and q[1].lower() == "fondo":
            out["bg"] = q[2].strip().lower() in ("si", "sí", "yes", "1", "true")
        elif q:
            k = {"nombre": "name", "name": "name", "descripcion": "desc", "description": "desc", "tecla": "key", "key": "key"}.get(q[1].lower())
            if k:
                out[k] = q[2].strip()
    out["code"] = out["code"].strip("\n") + "\n"
    return out


def clean_when(items):
    """Cuándo se ejecuta sola: «despues traducir», «antes menu Duplicar capa», «despues funcion mergeDown», «cada 10» (minutos)."""
    out = []
    for x in items if isinstance(items, list) else []:
        x = re.sub(r"\s+", " ", str(x)).strip().replace("después ", "despues ")
        if re.match(r"^(?:(?:antes|despues) \S.{0,120}|cada \d{1,4})$", x) and x not in out:
            out.append(x)
    return out[:20]


def split(raw):
    """Un texto con varias macros, cada una con su cabecera ==Macro== -> sus textos por separado."""
    raw = raw.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    at = [m.start() for m in re.finditer(r"^[ \t]*//[ \t]*==Macro==", raw, re.M)]
    return [raw] if len(at) < 2 else [raw[a:b] for a, b in zip(at, [*at[1:], len(raw)])]


def build(name, desc, key, code, when=(), bg=False):
    one = lambda t, n: re.sub(r"\s+", " ", str(t or "")).strip()[:n]  # noqa: E731
    head = ["// ==Macro==", f"// @nombre      {one(name, 80)}"]
    if one(desc, 300):
        head.append(f"// @descripcion {one(desc, 300)}")
    if one(key, 40):
        head.append(f"// @tecla       {one(key, 40)}")
    head += [f"// @cuando      {x}" for x in clean_when(list(when))]
    if bg:
        head.append("// @fondo       si")
    return "\n".join([*head, "// ==/Macro==", "", str(code).strip("\n"), ""])


# ---------- otra IA u opciones solo mientras corre una macro ----------
# Llega en la cabecera de cada pedido de la macro. Las claves y la dirección del servicio no se pueden cambiar así.
_CFG_ONE = {"mode": ("ai", "local"), "local_translator": ("ai", "google"), "inpaint": ("lama", "simple"),
            "ocr_engine": ("auto", "rapid", "windows", "paddlevl", "paddlevl_zone")}
_CFG_BOOL = ("refine", "skip_numbers", "skip_credits", "skip_profiles", "skip_repeated")


def read_config(head):
    if not head or len(head) > 12000:
        return None
    try:
        d = json.loads(unquote(head))
    except ValueError:
        return None
    return d if isinstance(d, dict) else None


def with_config(cfg, d):
    if not d:
        return cfg
    if d.get("engine") in llm.ENGINES:
        cfg["engine"] = d["engine"]
    e = cfg["engines"].setdefault(cfg.get("engine", "gemini"), {})
    if isinstance(d.get("model"), str) and d["model"].strip():
        e["model"], e["fallback"] = d["model"].strip()[:200], ""  # si falla el modelo pedido, que se note: sin pasar a otro
    if isinstance(d.get("fallback"), str):
        e["fallback"] = d["fallback"].strip()[:200]
    if isinstance(d.get("num_ctx"), int) and 512 <= d["num_ctx"] <= 1_000_000:
        e["num_ctx"] = d["num_ctx"]
    for k, ok in _CFG_ONE.items():
        if d.get(k) in ok:
            cfg[k] = d[k]
    for k in _CFG_BOOL:
        if isinstance(d.get(k), bool):
            cfg[k] = d[k]
    if isinstance(d.get("memory_max"), int) and 0 < d["memory_max"] <= 200:
        cfg["memory_max"] = d["memory_max"]
    if isinstance(d.get("extra"), str) and d["extra"].strip():
        cfg["extra"] = ((cfg.get("extra") or "") + "\n" + d["extra"].strip()[:6000]).strip()
    return cfg


def progress(pages):
    """Cuánto lleva un capítulo: páginas que se usan, listas y %. Una página detectada cuenta por la parte traducida."""
    use = [p for p in pages if isinstance(p, dict) and not p.get("skip")]
    score, done, left, err = 0.0, 0, 0, 0
    for p in use:
        st = p.get("status") or "pending"
        if st in ("done", "empty"):
            score, done = score + 1, done + 1
        elif st == "detected":
            bs = [b for b in (p.get("state") or {}).get("bubbles") or [] if isinstance(b, dict) and str(b.get("orig") or "").strip() and b.get("mode") != "box"]
            score += sum(1 for b in bs if str(b.get("text") or "").strip()) / len(bs) if bs else 0
        else:
            left, err = left + 1, err + (st == "err")
    return {"use": len(use), "done": done, "left": left, "err": err, "pct": int(100 * score / len(use) + 1e-9) if use else 0}


def sha(code, when=()):
    """Lo que se aprueba: el código y cuándo se ejecuta sola (que alguien le agregue un «cuando» por fuera también cuenta)."""
    text = code.strip() + "".join("\n//@cuando " + x for x in when)
    return hashlib.sha256(text.encode("utf-8", "replace")).hexdigest()


def init(S):
    app, root = S.app, S.DATA / "macros"
    state_file = root / "estado.json"
    guide = Path(S.ROOT) / "manual" / "17-macros.md"

    def state():
        d = S._read_json(state_file, {})
        return d if isinstance(d, dict) else {}

    def save_state(d):
        S._write_json(state_file, d)

    def own_scope():
        """La carpeta de «esta serie» (o de este capítulo, si no tiene serie) y su nombre."""
        meta = S.project_meta()
        ser = S.get_series(meta.get("series"))
        if ser and S._SAFE_ID.match(str(ser.get("id", ""))):
            return f"series/{ser['id']}", ser.get("name") or "Serie", "serie"
        return f"capitulos/{S.current_project()}", S._chapter_label(meta), "capitulo"

    def folder(scope):
        if scope == "todas":
            return root
        if scope == "propia":
            return root / own_scope()[0]
        raise HTTPException(400, "Lugar desconocido")

    def path(mid):
        """id = «todas/archivo.js», «series/<id>/archivo.js» o «capitulos/<id>/archivo.js»."""
        parts = str(mid or "").split("/")
        ok = _FILE.match(parts[-1]) and (parts[0] == "todas" and len(parts) == 2 or
                                         parts[0] in ("series", "capitulos") and len(parts) == 3 and S._SAFE_ID.match(parts[1]))
        if not ok:
            raise HTTPException(400, "Macro no válida")
        f = root / parts[-1] if parts[0] == "todas" else root / parts[0] / parts[1] / parts[2]
        if not f.is_file():
            raise HTTPException(404, "Esa macro ya no existe")
        return f

    def mid_of(f):
        rel = f.relative_to(root).as_posix()
        return rel if "/" in rel else "todas/" + rel

    def read(f, st):
        try:
            if f.stat().st_size > MAX * 4:
                return None
            m = parse(f.read_text("utf-8", "replace"))
        except OSError:
            return None
        mid = mid_of(f)
        mine = st.get(mid) or {}
        m.update(id=mid, scope="todas" if mid.startswith("todas/") else "propia", file=f.name, name=m["name"] or f.stem,
                 ok=mine.get("sha") == sha(m["code"], m["when"]), on=mine.get("on", True) is not False, star=bool(mine.get("star")))
        return m

    def files(d):
        return sorted((f for f in d.glob("*.js") if f.is_file() and _FILE.match(f.name)), key=lambda f: f.name.lower()) if d.is_dir() else []

    def everything(st):
        return [m for d in [root, *root.glob("series/*"), *root.glob("capitulos/*")] for f in files(d) if (m := read(f, st))]

    def free_file(d, name):
        base = re.sub(r"[^\w .()+-]+", " ", name)
        base = re.sub(r"\s+", " ", base).strip(" ._-()+")[:60].strip() or "Macro"
        if base.lower() in _BAD:
            base = "Macro " + base
        used, n, out = {f.name.lower() for f in d.glob("*")} if d.is_dir() else set(), 2, base + ".js"
        while out.lower() in used:
            out, n = f"{base} {n}.js", n + 1
        return d / out

    def write(f, text):
        f.parent.mkdir(parents=True, exist_ok=True)
        tmp = f.with_name(f.name + ".tmp")
        tmp.write_text(text, "utf-8", newline="\n")
        S._replace(tmp, f)

    def key_owner(key, scope_dir, skip, st):
        """La macro que ya usa esa tecla y puede coincidir en pantalla con una de esa carpeta (las de otra serie no chocan)."""
        if not key:
            return None
        for m in everything(st):
            if m["key"] != key or m["id"] == skip:
                continue
            other = (root / m["file"] if m["scope"] == "todas" else root / m["id"]).parent
            if scope_dir == root or other == root or other == scope_dir:
                return m
        return None

    def seed():
        """Las macros de ejemplo: cada una se pone una sola vez (si la borras, no vuelve)."""
        old = root.exists()
        root.mkdir(parents=True, exist_ok=True)
        st = state()
        done = int(st.get("_ejemplos") or (3 if old else 0))
        if done >= len(EXAMPLES):
            return
        st["_ejemplos"] = len(EXAMPLES)
        for name, desc, code, *more in EXAMPLES[done:]:
            f = free_file(root, name)
            write(f, build(name, desc, "", code, bg=bool(more)))
            st[mid_of(f)] = {"on": True, "sha": sha(parse(f.read_text("utf-8"))["code"])}
        save_state(st)

    try:
        seed()
    except OSError as e:
        print(f"  [macros] no se pudo crear la carpeta: {e}")

    @app.get("/api/macros")
    def macros_list():
        """Las macros que valen en el capítulo abierto: las de todas las obras y las de su serie."""
        rel, label, kind = own_scope()
        with LOCK:
            st = state()
            items = [m for d in (root, root / rel) for f in files(d) if (m := read(f, st))]
        return {"items": items, "own": {"label": label, "kind": kind}}

    @app.post("/api/macros", dependencies=addons.LOCAL_ONLY)
    def macros_save(body: dict = Body(...)):
        return save_one(body)

    @app.post("/api/macros/varias", dependencies=addons.LOCAL_ONLY)
    def macros_save_many(body: dict = Body(...)):
        """Una macro con las piezas que usa: primero las piezas, al final la principal (si algo falla, se sabe cuál)."""
        with LOCK:
            return {"items": [save_one(x) for x in (body.get("items") or [])[:60] if isinstance(x, dict)]}

    def save_one(body):
        """Crea o guarda una macro (la que se escribe aquí queda activada). body: {id?, scope, name, desc, key, code}"""
        name, code = re.sub(r"\s+", " ", str(body.get("name") or "")).strip(), str(body.get("code") or "").replace("\r\n", "\n")
        if not name:
            raise HTTPException(400, "Ponle un nombre a la macro")
        if not code.strip():
            raise HTTPException(400, "La macro no tiene código")
        if len(code) > MAX:
            raise HTTPException(400, "La macro es demasiado larga")
        if _HEAD.match(code):  # pegaron un archivo entero en el cuadro del código
            whole = parse(code)
            code = whole["code"]
            body = {**body, "when": body.get("when") or whole["when"], "bg": body.get("bg") or whole["bg"]}
        key = re.sub(r"\s+", " ", str(body.get("key") or "")).strip()[:40]
        with LOCK:
            st = state()
            old = path(body["id"]) if body.get("id") else None
            d = folder(body.get("scope") or "todas")
            who = key_owner(key, d, mid_of(old) if old else None, st)
            if who:
                raise HTTPException(409, f"La tecla {key} ya la usa la macro «{who['name']}»")
            f = old if old and old.parent == d else free_file(d, name)
            write(f, build(name, body.get("desc"), key, code, body.get("when") or [], bool(body.get("bg"))))
            saved = parse(f.read_text("utf-8"))
            keep = {"on": body.get("on", True) is not False}
            if old:
                was = st.pop(mid_of(old), None) or {}
                keep = {"on": was.get("on", True) if was.get("sha") else True, **({"star": True} if was.get("star") else {})}
                if old != f:
                    old.unlink(missing_ok=True)
            st[mid_of(f)] = {**keep, "sha": sha(saved["code"], saved["when"])}
            save_state(st)
            return read(f, st)

    @app.post("/api/macros/estado", dependencies=addons.LOCAL_ONLY)
    def macros_state(body: dict = Body(...)):
        """Activar o desactivar. Al activar una que vino de afuera se aprueba justo el código que se vio (sha)."""
        with LOCK:
            f, st = path(body.get("id")), state()
            m = read(f, st)
            mine = st.setdefault(m["id"], {})
            if "star" in body:
                mine["star"] = bool(body["star"])
                if "on" not in body:
                    save_state(st)
                    return read(f, st)
            if body.get("on"):
                if not m["ok"]:
                    if body.get("code") is None or sha(str(body["code"]), clean_when(body.get("when"))) != sha(m["code"], m["when"]):
                        raise HTTPException(409, "El archivo cambió desde que lo abriste: revísalo otra vez antes de activarla")
                    mine["sha"] = sha(m["code"], m["when"])
                mine["on"] = True
            else:
                mine["on"] = False
            save_state(st)
            return read(f, st)

    @app.post("/api/macros/borrar", dependencies=addons.LOCAL_ONLY)
    def macros_delete(body: dict = Body(...)):
        """No se pierde: pasa a data/macros/borradas."""
        with LOCK:
            f, st = path(body.get("id")), state()
            st.pop(mid_of(f), None)
            bin_ = root / "borradas"
            bin_.mkdir(parents=True, exist_ok=True)
            S._replace(f, bin_ / f"{time.strftime('%Y%m%d-%H%M%S')} {f.name}")
            save_state(st)
        return {"ok": True}

    @app.post("/api/macros/importar", dependencies=addons.LOCAL_ONLY)
    def macros_import(files_: list[UploadFile] = File(..., alias="files"), scope: str = Form("todas")):
        """Archivos .js o .zip con varios. Quedan sin activar hasta revisarlas."""
        got, bad = [], []
        for up in files_[:200]:
            name, data = Path((up.filename or "").replace("\\", "/")).name, up.file.read(20_000_001)
            if len(data) > 20_000_000:
                bad.append(name)
            elif name.lower().endswith(".zip"):
                try:
                    with zipfile.ZipFile(io.BytesIO(data)) as z:
                        inside = [i for i in z.infolist() if i.filename.lower().endswith(".js") and not i.is_dir() and i.file_size <= MAX * 4][:200]
                        got += [(Path(i.filename).name, z.read(i)) for i in inside]
                        if not inside:
                            bad.append(name)
                except (zipfile.BadZipFile, RuntimeError, NotImplementedError, OSError):
                    bad.append(name)
            elif name.lower().endswith((".js", ".txt")):
                got.append((name, data))
            else:
                bad.append(name)
        out = []
        with LOCK:
            st, d = state(), folder(scope)
            have = {sha(m["code"]) for f in files(d) if (m := read(f, st))}
            same = 0
            got = [(name, part) for name, data in got for part in split(data.decode("utf-8", "replace"))]
            for name, text in got:
                m = parse(text)
                if not m["code"].strip() or len(m["code"]) > MAX or "\x00" in m["code"]:
                    bad.append(name)
                    continue
                if sha(m["code"]) in have:
                    same += 1
                    continue
                have.add(sha(m["code"]))
                title = m["name"] or Path(name).stem
                f = free_file(d, title)
                key = m["key"] if not key_owner(m["key"], d, None, st) else ""
                write(f, build(title, m["desc"], key, m["code"], m["when"], m["bg"]))
                st[mid_of(f)] = {"on": False}
                out.append({**read(f, st), "lost_key": m["key"] if m["key"] != key else ""})
            save_state(st)
        return {"items": out, "bad": bad, "same": same}

    @app.post("/api/macros/exportar")
    def macros_export(body: dict = Body(...)):
        """Una macro: su .js. Varias: un .zip con todas."""
        with LOCK:
            fs = [path(i) for i in (body.get("ids") or [])[:500]]
            if not fs:
                raise HTTPException(400, "No hay macros para exportar")
            if len(fs) == 1:
                name, data, kind = fs[0].name, fs[0].read_bytes(), "text/javascript"
            else:
                buf, used = io.BytesIO(), set()
                with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
                    for f in fs:
                        n, k = f.name, 2
                        while n.lower() in used:
                            n, k = f"{f.stem} ({k}).js", k + 1
                        used.add(n.lower())
                        z.writestr(n, f.read_bytes())
                name, data, kind = "Macros YotiCraft.zip", buf.getvalue(), "application/zip"
        return Response(data, media_type=kind, headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"})

    @app.post("/api/macros/carpeta", dependencies=addons.LOCAL_ONLY)
    def macros_folder(body: dict = Body(default={})):
        d = folder(body.get("scope") or "todas")
        d.mkdir(parents=True, exist_ok=True)
        try:
            if sys.platform == "win32":
                os.startfile(str(d))  # type: ignore[attr-defined]
            else:
                import subprocess
                subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", str(d)])
        except Exception as e:
            raise HTTPException(500, f"No se pudo abrir la carpeta: {e}")
        return {"path": str(d)}

    @app.get("/api/macros/guia")
    def macros_guide():
        """La guía en texto, para dársela a otra IA."""
        return {"text": guide.read_text("utf-8") if guide.is_file() else ""}

    @app.post("/api/macros/ia", dependencies=addons.LOCAL_ONLY)
    def macros_ai(body: dict = Body(...)):
        """La IA escribe una macro o cambia la que hay. No se guarda ni se ejecuta: el código vuelve al editor."""
        ask = str(body.get("ask") or "").strip()
        if not ask and not body.get("copy"):
            raise HTTPException(400, "Escribe qué quieres que haga la macro")
        code, error = str(body.get("code") or "").strip(), str(body.get("error") or "").strip()
        parts = [x for x in body.get("parts") or [] if isinstance(x, dict)][:20]  # las piezas que se están editando, con su código
        rest = [x for x in body.get("others") or [] if isinstance(x, dict)][:12]  # solo las que la persona eligió: nombre, qué hace y qué datos recibe
        names = lambda k, n: ", ".join(str(x)[:80] for x in (body.get(k) or [])[:n])  # noqa: E731
        # lo que nunca cambia va primero: los servicios que cobran menos por lo repetido lo reconocen
        prompt = ("You write macros (JavaScript) for YotiCraft, a manga translation editor. This is the full guide to what a macro can use:\n\n"
                  + macros_guide()["text"]
                  + "\n\nRules: use only what the guide documents; prefer the `macro` functions over internal ones; do not contact the internet and do not read the "
                  "program's configuration; do exactly what was asked and nothing else; if the user needs to select something first, check it and tell them with "
                  "macro.aviso(). Messages and comments in the language the user wrote in.\n"
                  "Write ONE self-contained macro, however long it is. ONLY if the user explicitly asks for separate macros (a main one with services, modules, "
                  "parent and children) write one ```js block per macro: first the main one, then each part, every one with its own ==Macro== header and the names the user gave, "
                  "as the guide explains in «Una principal y sus piezas».\n"
                  "Never call a macro that is not listed here and that you do not write yourself. When modifying several, answer with every one that changes, complete, keeping its name.\n"
                  "Answer ONLY with ```js code blocks, each containing a whole macro and starting with the ==Macro== header (@nombre and @descripcion; no @tecla). "
                  "Add @cuando lines only if the user wants it to run by itself; then use macro.afectados() to get the texts. "
                  "Add `// @fondo si` to the main one if it goes through whole chapters.\n"
                  + f"\nMenu actions available for macro.accion(): {names('actions', 200)}\n"
                  + (f"Some installed fonts: {names('fonts', 80)}\n" if body.get("fonts") else "")
                  + (f"\nCurrent macro to modify:\n```js\n{code[:40000]}\n```\n" if code else "")
                  + "".join(f"\nMacro «{str(x.get('name'))[:80]}», part of it:\n```js\n{str(x.get('code'))[:15000]}\n```\n" for x in parts)
                  + ("\nMacros the user already has and wants you to call, if they fit, with macro.ejecutar(\"exact name\", data) instead of writing that again:\n"
                     + "\n".join(f"- {str(x.get('name'))[:80]}: {str(x.get('desc') or '')[:200]}{(' | reads: ' + str(x.get('takes'))[:200]) if x.get('takes') else ''}" for x in rest) + "\n" if rest else "")
                  + (f"\nIt failed with this error: {error[:1000]}\n" if error else "")
                  + f"\nWhat the user wants:\n{ask[:4000]}")
        if body.get("copy"):  # para pegarlo en una IA de fuera
            return {"text": prompt}
        try:
            eng, e = llm._engine_cfg(S.load_config())
            raw = llm._call(eng, e, prompt, None, json_mode=False)
        except llm.LLMError as err:
            raise HTTPException(400, str(err))
        S._check_cancel()
        blocks = re.findall(r"```[a-zA-Z]*[ \t]*\n(.*?)```", raw, re.S)
        got = [parse(x) for b in (blocks or ([raw] if "==Macro==" in raw else [])) for x in split(b)]
        heads = [m for m in got if m["name"]]
        got = [m for m in (heads or got[:1]) if m["code"].strip()]  # sin cabecera: un ejemplo suelto entre medio
        if not got:
            raise HTTPException(400, "La IA no devolvió una macro: prueba a explicarlo de otra forma")
        pick = lambda m: {k: m[k] for k in ("name", "desc", "when", "bg", "code")}  # noqa: E731
        return {**pick(got[0]), "parts": [pick(m) for m in got[1:]]}

    @app.post("/api/macros/imagen", dependencies=addons.LOCAL_ONLY)
    def macros_image(path: str = Form(""), file: UploadFile | None = File(None)):
        """La imagen de macro.imagen(): un archivo del PC (por su ruta) o uno elegido. Queda en data/marcas con un nombre según su
        contenido: la misma imagen en todas las páginas ocupa un solo archivo, y viaja en los .yoti."""
        from PIL import Image, ImageOps
        if file is not None:
            name, data = Path(file.filename or "Imagen").stem, file.file.read(60_000_001)
        else:
            p = Path(os.path.expandvars(os.path.expanduser(path.strip().strip('"').strip())))
            if not path.strip() or not p.is_absolute():
                raise HTTPException(400, "Escribe la ruta completa de la imagen, por ejemplo C:/Imagenes/logo.png")
            if p.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"):
                raise HTTPException(400, "Tiene que ser una imagen: png, jpg, webp, gif o bmp")
            try:
                with p.open("rb") as h:
                    name, data = p.stem, h.read(60_000_001)
            except OSError:
                raise HTTPException(404, f"No se pudo abrir la imagen: {p}")
        if len(data) > 60_000_000:
            raise HTTPException(400, "La imagen es demasiado grande (más de 60 MB)")
        try:
            im = Image.open(io.BytesIO(data))
            im = ImageOps.exif_transpose(im).convert("RGBA")
        except Exception:
            raise HTTPException(400, "No se pudo leer la imagen")
        im.thumbnail((4000, 4000), Image.LANCZOS)
        f = S.MARKS / f"{hashlib.sha256(data).hexdigest()[:12]}.png"
        if not f.exists():
            tmp = f.with_name(f.name + ".tmp")
            im.save(tmp, "PNG")
            S._replace(tmp, f)
        return {"url": f"/data/marcas/{f.name}", "w": im.width, "h": im.height, "name": name[:80]}

    def engine_state(eng, cfg):
        """¿Se puede usar esa IA? (qué le falta, o vacío). Nunca devuelve la clave."""
        e, label = cfg.get("engines", {}).get(eng, {}), llm.ENGINES[eng]["label"]
        if eng == "chatgpt":
            try:
                import chatgpt_auth as cg
                st = cg.estado()
            except Exception as err:
                return f"{label}: {err}"
            return "" if st.get("conectado") else f"{label}: no está conectado. Conéctalo en ⚙ Configuración."
        if eng != "ollama" and not str(e.get("key") or "").strip():
            return f"{label}: falta su clave de API. Ponla en ⚙ Configuración."
        return ""

    @app.get("/api/macros/ias")
    def macros_engines():
        """Las IA del programa y cuáles están listas para usar."""
        cfg = S.load_config(raw=True)
        return {"items": [{"id": k, "nombre": v["label"], "modelo": (cfg["engines"].get(k) or {}).get("model") or v["model"],
                           "lista": not (why := engine_state(k, cfg)), "falta": why, "enUso": cfg.get("engine") == k} for k, v in llm.ENGINES.items()]}

    @app.post("/api/macros/probar-ia")
    def macros_test_engine(body: dict = Body(default={})):
        """Revisa la IA que eligió la macro (viene en la cabecera) antes de empezar. test: además le hace una consulta mínima."""
        cfg = S.load_config()
        eng = cfg.get("engine", "gemini")
        why = engine_state(eng, cfg)
        if why:
            raise HTTPException(400, why)
        model = (cfg["engines"].get(eng) or {}).get("model") or llm.ENGINES[eng]["model"]
        if body.get("test"):
            try:
                eng_, e = llm._engine_cfg(cfg)
                got = llm._call_once(eng_, e, "Reply with the single word OK.", None, json_mode=False)
            except llm.Busy as err:
                raise HTTPException(400, f"{llm.ENGINES[eng]['label']} ({model}) está saturada o llegó a su límite: {err}")
            except llm.LLMError as err:
                raise HTTPException(400, f"{llm.ENGINES[eng]['label']} ({model}) no funcionó: {err}")
            except Exception as err:
                raise HTTPException(400, f"{llm.ENGINES[eng]['label']} ({model}) no respondió: {type(err).__name__}")
            if not str(got or "").strip():
                raise HTTPException(400, f"{llm.ENGINES[eng]['label']} ({model}) respondió vacío")
        return {"id": eng, "nombre": llm.ENGINES[eng]["label"], "modelo": model}

    counted = {}  # {pages.json: (fecha, tamaño, avance)}

    @app.get("/api/macros/capitulos")
    def macros_chapters(serie: str = ""):
        """Los capítulos de una serie («*»: de todas) con cuánto llevan hecho."""
        names, out = {x.get("id"): x.get("name") for x in S.list_series()}, []
        for p in S.list_projects():
            if serie != "*" and (p["series"] or "") != serie:
                continue
            d = S.project_dir(p["id"])
            f = d / "pages.json" if d is not None else None
            try:
                st = f.stat()
            except (OSError, AttributeError):
                continue
            hit = counted.get(f)
            if not hit or hit[:2] != (st.st_mtime_ns, st.st_size):
                hit = counted[f] = (st.st_mtime_ns, st.st_size, progress(S._read_json(f, [])))
            out.append({"id": p["id"], "nombre": S._chapter_label(p), "capitulo": p["chapter"] or "", "serie": names.get(p["series"]) or "", "creado": p["created"], "paginas": p["pages"],
                        "usadas": hit[2]["use"], "listas": hit[2]["done"], "sinDetectar": hit[2]["left"], "errores": hit[2]["err"], "avance": hit[2]["pct"]})
        return {"items": out}

    @app.post("/api/macros/preguntar")
    def macros_ask(body: dict = Body(...)):
        """Lo que usan macro.ia() (una pregunta → un texto) y macro.iaTextos() (cambiar una lista según un criterio)."""
        ask = str(body.get("ask") or "").strip()[:8000]
        if not ask:
            raise HTTPException(400, "Falta qué pedirle a la IA")
        cfg, texts = S.cfg_for_project(), body.get("texts")
        try:
            eng, e = llm._engine_cfg(cfg)
            if texts is None:
                return {"text": llm._call(eng, e, ask, None, json_mode=False).strip()}
            texts = [x for x in texts if isinstance(x, dict)][:80]
            data = [{"n": i, "original": str(x.get("orig") or ""), "translation": str(x.get("text") or "")} for i, x in enumerate(texts, 1)]
            extra = (cfg.get("extra") or "").strip()
            prompt = ("You are the editor of a translated manga. Review the translations below, in reading order, applying ONLY this request from the user:\n"
                      f"{ask}\n\nChange a line only if the request calls for it; leave every other line out of your answer. Keep the language of the translation, the line "
                      "breaks that are already there and the signs, unless the request says otherwise.\n"
                      + (f"Context and glossary: {extra}\n" if extra else "") + "Lines:\n" + json.dumps(data, ensure_ascii=False)
                      + '\n\nAnswer ONLY with JSON: {"changes": [{"n": 1, "text": "new translation"}]} (an empty list if nothing changes).')
            got = llm.parse_json(llm._call(eng, e, prompt, None, json_mode=True))
        except llm.LLMError as err:
            raise HTTPException(400, str(err))
        out = [None] * len(texts)
        rows = got.get("changes", got.get("bubbles")) if isinstance(got, dict) else got
        for x in rows if isinstance(rows, list) else []:
            if isinstance(x, dict) and str(x.get("n") or "").strip().isdigit() and isinstance(x.get("text"), str) and 0 < int(x["n"]) <= len(out):
                out[int(x["n"]) - 1] = x["text"].strip()
        return {"texts": out}
