# Arquitectura del programa

Este documento explica **cómo está armado** para que un addon sepa dónde engancharse. El manual
(`manual/`) entra en detalle de cada parte; acá está el mapa general.

## 1. Vista de pájaro

```
Navegador (HTML + JS clásico)
  app/static/index.html
  app/static/app.js        estado S, editor, menús, herramientas, eventos
  app/static/render.js     dibuja la página, textos, trazos, capas
  app/static/brush*.js     pinceles, estampado, WebGL
  app/static/addons.js     carga de addons, Craft, administración
        │  HTTP /api/...
        ▼
Servidor FastAPI (Python)
  app/server.py            rutas, estado, proyectos, detección/traducción/borrado
  app/addons.py            cargador de addons
  app/docs.py              manual + API dentro de la app
  app/cleaner.py           borrado de texto / LaMa
  app/llm.py               motores de IA
  app/local_reader.py      detección + OCR local + traducción
  app/ocr.py               Windows OCR / RapidOCR / PaddleOCR-VL
  app/lama.py              inpainting
  app/brushes.py           pinceles importados
        │  JSON
        ▼
data/projects/<id>/pages.json + pages/ + patches/ + raster/
```

No hay base de datos. El estado se guarda en JSON; las imágenes y parches son archivos.

## 2. Servidor

### Arranque

`app/server.py`:

1. Define rutas (proyectos, páginas, estado, detección, traducción, borrado, exportación, pinceles,
   fuentes, OCR, etc.).
2. Monta `/static`, `/data/projects`, `/fuentes`, `/data/brushes`.
3. Registra `docs` (`/api/docs/...`).
4. Crea `ADDONS = AddonManager(app, ROOT, DATA, sys.modules[__name__])` y llama `ADDONS.load()`.
5. Uvicorn escucha en `127.0.0.1` (o `0.0.0.0` con `--lan`).

Los addons se cargan **después** de las rutas base, antes de escuchar. Sus rutas y `wrap` ya están
activos cuando llega la primera petición.

### Estado y datos

- `data/estado.json`: proyecto actual.
- `data/projects/<pid>/project.json`: nombre, serie, glosario, capítulo, sentido de lectura.
- `data/projects/<pid>/pages.json`: lista de páginas y su `state`.
- `data/config.json`: configuración global (motores, API keys, filtros, etc.).
- `data/addons.json`: estado activado/desactivado.
- `data/addons/<id>.json`: configuración de cada addon.

`server.load_index()` y `save_index(pages)` leen/escriben `pages.json`. `save_index` emite
`pages.saved` a los hooks.

### Detección, OCR, borrado y traducción

- `server._local_read` / `local_reader.read_page` detectan globos y leen texto.
- `server._drop_nontext` filtra números/créditos/fichas/marcas repetidas.
- `cleaner.clean_text` / `lama.inpaint` borran el texto original y generan parches.
- `server.translate` / `translate_batch` llaman a `llm.translate_blocks` o
  `local_reader.translate_texts`.
- Las rutas están en `server.py`: `/api/pages/{id}/translate`, `/api/translate_batch`,
  `/api/translate_texts`, `/api/pages/{id}/clean`, etc.

### Puntos de extensión del servidor

| Qué | Cómo |
|---|---|
| Añadir una ruta | `@api.get/post(...)` |
| Cambiar una función existente | `api.wrap("server", "funcion", wrapper)` |
| Reemplazarla | `api.override(...)` |
| Escuchar guardados/config | `api.hook("pages.saved"/"config.saved", fn)` |
| Datos propios | `api.config()` / `api.save_config()` |
| Tocar un archivo base | `api.patch_source(...)` |
| Módulos | `api.server`, `api.module("cleaner")`, etc. |

## 3. Navegador

### Carga

`index.html` carga, en orden:

```
kslider.js, krita.js, brush.js, brushk.js, kgl.js, smudge.js,
render.js, raster.js, app.js, addons.js, tags.js, palette.js, diag.js
```

`app.js` define `S`, `MENUS`, `TOOLS` y llama `init()`. `addons.js` se carga después, crea `Craft`,
pide `/api/addons`, inyecta los JS/CSS de los addons y ejecuta sus `setup(Craft)`.

### Estado del editor

`S` (en `app.js`) contiene:

- `pages`, `cur`, `sel`, `tool`, `zoom`, `panX`, `panY`, `showOrig`;
- `cfg`, `engines`, `langs`, `projects`, `project`, `series`;
- `prefs` (colores, pincel, tamaño…);
- `SYNC` (colaboración).

Cada página tiene `state`:

```
state = {
  bubbles: [...],   // textos detectados/editados
  paint: [...],     // capas de trazos o píxeles
  strokes: [...],   // trazos de las capas
  groups: [...],    // grupos de capas
  vis: {...},       // visibilidad
}
```

`normalizeState(p)` completa campos; `stateForSave(p)` devuelve una copia serializable;
`commit(p, etiqueta)` guarda e inserta historial; `openPage(id)` cambia de página.

### Lienzo y render

- `render(ctx, page, opts)` (`render.js`) dibuja fondo, parches, capas, textos, selección.
- `render2`/`renderFrame` en `app.js` orquestan el bucle de dibujo.
- `paintView`, `paintViewRect`, `fitView`, `zoomAt` manejan la vista.
- `drawUI`, `drawText`, `drawRichLines`, `drawStroke`, `drawPaintLayer`, `drawBox` dibujan piezas.
- Los eventos de puntero/rueda están en `app.js`; el estado de la herramienta es `S.tool`.

Para cambiar el render: `Craft.wrap("render", ...)` (global) o `Craft.wrap("drawText", ...)`; si la
función no es global, `api.patch_source`.

### Pinceles

- `brush.js`: estampado, `brushForStroke`, `drawBrushStroke`, texturas, previsualización.
- `brushk.js`: variante Krita.
- `kgl.js`: WebGL.
- `smudge.js`: mezcla de color.
- `raster.js`: capas de píxeles.
- `krita.js`: suavizado/curvas.
- `brushes.py` (servidor): importación/gestión de pinceles.

Para cambiar un pincel: envolver una función global (`drawBrushStroke`, `brushForStroke`, etc.) o
parchear el archivo. El modelo de pincel está en el manual 10.

### Traducción y detección (frontend)

- `detectCurrent`, `detectAll`: leen la página o todas.
- `translateCurrent`, `translatePage`, `translateAll`, `translatePending`, `translateDetected`:
  llaman a la API y aplican resultados.
- `commit`, `stateForSave`: guardan.
- El estado de un texto está en `page.state.bubbles` (`orig`, `text`, `box`, `patch`, etc.).

Para interceptar una traducción: `craft.wrap("translateCurrent", ...)` o envolver
`llm.translate_blocks` en el servidor.

### Colaboración

`SYNC` y `syncTick` intercambian cambios cada 2 s. Los addons no deben pisar `_base`; usá
`Craft.commit` o las rutas de estado.

## 4. Addons

- `app/addons.py`: descubre, valida, importa, ejecuta `register`, registra rutas, aplica `wrap`.
- `app/static/addons.js`: descubre, carga JS/CSS, ejecuta `setup`, crea `Craft`.
- `plugins/<id>/`: código.
- `data/addons.json`, `data/addons/<id>.json`, `data/addons/backups/`.

Para una explicación completa, ver `SPEC-ADDON.md` y `GUIA-CREACION.md`.

## 5. Dónde está cada cosa

| Área | Manual | Archivos | Funciones clave |
|---|---|---|---|
| Arquitectura/datos | 03 | `server.py`, `pages.json` | `load_index`, `save_index` |
| Traducción IA | 04 | `llm.py`, `server.py` | `translate_texts`, `/api/translate*` |
| OCR/detección | 05 | `local_reader.py`, `ocr.py` | `read_page`, `_local_read` |
| Borrado | 06 | `cleaner.py`, `lama.py` | `clean_text`, `inpaint` |
| Editor/estado | 07 | `app.js` | `S`, `normalizeState`, `commit` |
| Textos/capas | 08 | `app.js`, `render.js` | `bubbles`, `paint`, `strokes` |
| Render/lienzo | 09 | `render.js`, `app.js` | `render`, `drawText`, `paintView` |
| Pinceles | 10 | `brush*.js`, `kgl.js`, `smudge.js`, `brushes.py` | `drawBrushStroke`, `brushForStroke` |
| Fuentes/exportación | 11 | `app.js`, `server.py` | `exportPage`, `/api/export` |
| Series/colaboración | 12 | `server.py`, `app.js` | `SYNC`, `syncTick` |
| API/archivos | 13 | `server.py` | rutas `/api/...` |
| Atajos | 14 | `app.js` | `prefs.keys` |
| Mantenimiento | 15 | — | logs/errores |
| Addons | 16 | `addons.py`, `addons.js` | `api`, `Addons`, `Craft` |

## 6. Límites de la arquitectura

- No hay sandbox: un addon es código de confianza.
- El Python cargado no se descarga en caliente.
- Las rutas añadidas no se quitan hasta reiniciar.
- `Craft.wrap` solo alcanza funciones globales.
- Las funciones dentro de cierres (`const` internas, callbacks) necesitan `patch_source`.
- El estado se guarda completo por página; no escribas `pages.json` a mano mientras la app corre:
  usá `api.server.load_index/save_index` con cuidado o las rutas HTTP.
