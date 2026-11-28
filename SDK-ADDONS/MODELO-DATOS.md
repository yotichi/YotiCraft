# Modelo de datos

Todo se guarda en JSON y archivos. No hay base de datos. Los addons pueden leer/escribir con
`api.server.load_index()` / `save_index()` o, preferentemente, con las rutas HTTP.

## 1. Carpetas

```
data/
  config.json
  estado.json
  series.json
  addons.json
  addons/<id>.json
  projects/<pid>/
    project.json
    pages.json
    pages/        imágenes originales
    patches/      parches de borrado
    raster/       capas de píxeles
```

- `estado.json`: `{"current": "<pid>"}`.
- `config.json`: configuración global y API keys (no la expongas).
- `series.json`: lista de series.
- `addons.json`: `{"enabled": {"<id>": true|false}}`.
- `addons/<id>.json`: configuración libre del addon.

## 2. `project.json`

```json
{
  "name": "Noa-Senpai Wa Tomodachi",
  "glossary": "Glosario del capítulo…",
  "created": 1790000000.0,
  "series": "sxxxxxxx",
  "chapter": "21",
  "reading": "rtl"
}
```

- `series`: id de `series.json` o `null`.
- `reading`: `""` (según idioma), `"rtl"` o `"ltr"`.

## 3. `pages.json`

Es una **lista de páginas**. Cada página:

```json
{
  "id": "a1b2c3d4",
  "name": "003.webp",
  "file": "9fd59586641f.webp",
  "w": 850,
  "h": 1200,
  "status": "pending",
  "skip": false,
  "state": {
    "bubbles": [],
    "paint": [],
    "strokes": [],
    "groups": [],
    "vis": {}
  }
}
```

- `name`: nombre visible.
- `file`: archivo real en `pages/`.
- `w`/`h`: tamaño de la imagen.
- `status`: `pending`, `detected`, `translated`, `work` (según el flujo).
- `skip`: omitir al traducir/detectar.
- `state`: lo editable.

### 3.1 `bubbles` (textos)

Un texto detectado/editado:

```json
{
  "id": "x1y2z3",
  "kind": "bubble",
  "orig": "テキスト original",
  "text": "Traducción",
  "src": [100, 200, 300, 120],
  "box": [100, 200, 300, 120],
  "patch": {"url": "/data/projects/<pid>/patches/<file>.png"},
  "shape": {"kind": "ellipse", "bbox": [100, 200, 300, 120]},
  "shapeAt": [100, 200],
  "method": "lama",
  "mode": "text",
  "show": true,
  "color": "#000000",
  "outline": "auto",
  "size": 24,
  "rich": null
}
```

| Campo | Uso |
|---|---|
| `id` | único en la página |
| `kind` | `bubble` o `sfx` |
| `orig` | texto reconocido (editable) |
| `text` | traducción |
| `src` | caja original detectada |
| `box` | caja actual (puede moverse/redimensionarse) |
| `patch` | parche de borrado; `url` sirve la imagen |
| `shape` | forma de la burbuja (si se detectó) |
| `shapeAt` | posición de la forma |
| `method` | `lama`, `simple`, `bubble`, `none`, etc. |
| `mode` | `text` o `box` |
| `show` | visible |
| `color`, `outline`, `size`, `rich` | formato |
| `locked` | bloqueo de edición (si existe) |

`kind: "sfx"` se usa para onomatopeyas; su color por defecto es blanco.

### 3.2 `paint` (capas)

```json
{
  "id": "p1",
  "name": "Retoques",
  "kind": "paint",
  "show": true,
  "opacity": 100,
  "blend": "normal",
  "alphaLock": false,
  "raster": false
}
```

- `kind`: `paint` (trazos editables) o `raster` (píxeles).
- Una capa raster puede tener un PNG/base64; el estado se guarda en `raster/` o en el propio JSON
  según el caso.
- `blend`: modo de fusión (`normal`, `multiply`, `screen`, …).

### 3.3 `strokes`

Los trazos de las capas de pintura:

```json
{
  "id": "s1",
  "type": "brush",
  "layer": "p1",
  "size": 24,
  "color": "#000000",
  "pts": [[10, 20], [12, 22]],
  "engine": 2,
  "seed": 123
}
```

También hay `type: "patch"` (parche rectangular) y trazos de restauración/borrado. El render los
dibuja en `drawPaintLayer`/`drawStroke`.

### 3.4 `groups` y `vis`

- `groups`: grupos de capas (id, nombre, miembros).
- `vis`: mapa de visibilidad por capa (`{"p1": true}`).

### 3.5 Reglas

- `normalizeState` completa campos faltantes al abrir una página.
- `stateForSave` devuelve la copia que se manda al servidor.
- `commit(p, etiqueta)` guarda e inserta un paso de historial.
- No escribas `pages.json` a mano con la app abierta: usa las rutas o `save_index` con cuidado.
- Los `patch`/`raster` deben ser archivos referenciados por URL; no borres un parche que otra página
  todavía use.

## 4. `config.json`

Claves relevantes:

```json
{
  "engine": "chatgpt",
  "mode": "local",
  "source": "ja",
  "target": "es",
  "extra": "",
  "skip_numbers": true,
  "skip_credits": true,
  "skip_profiles": true,
  "skip_colored": false,
  "skip_repeated": true,
  "inpaint": "lama",
  "engines": {
    "gemini": {"key": "...", "model": "...", "base_url": "", "coords": false},
    "openai": {"key": "...", "model": "..."}
  }
}
```

- **No** devuelvas las API keys desde un addon.
- Para configuración propia, usá `api.config()` (archivo separado), no `config.json`.

## 5. `series.json`

```json
[
  {"id": "sxxxxxxx", "name": "Noa-Senpai", "type": "serie", "glossary": "...", "reading": "rtl"}
]
```

`type`: `serie`, `saga`, `oneshot`, `antologia`, `volumen`, `otro`.

## 6. Archivos de un addon

```
plugins/<id>/plugin.json
plugins/<id>/plugin.py
plugins/<id>/plugin.js
plugins/<id>/plugin.css
data/addons.json
data/addons/<id>.json
data/addons/backups/<id>/<fecha>/...
```

## 7. Ejemplo mínimo de lectura/escritura desde un addon

```python
def register(api):
    @api.get("resumen")
    def resumen():
        pages = api.server.load_index()
        textos = [b for p in pages for b in (p.get("state") or {}).get("bubbles") or []]
        return {"paginas": len(pages), "textos": len(textos),
                "traducidos": sum(1 for b in textos if (b.get("text") or "").strip())}
```

No modifiques `pages.json` en una ruta GET. Si necesitas escribir, usá una ruta POST y
`api.server.save_index(pages)` dentro de un bloqueo (`api.server.LOCK`) o las rutas existentes.
