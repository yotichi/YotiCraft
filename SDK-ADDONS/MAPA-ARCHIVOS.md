# Mapa de archivos y puntos de enganche

Los archivos reales están copiados en `referencia/codigo/`. El manual explica el comportamiento; esta
tabla dice **qué archivo tocar o envolver** para cada parte.

## 1. Servidor

| Archivo | Responsabilidad | Funciones clave |
|---|---|---|
| `app/server.py` | Rutas FastAPI, proyectos, estado, detección, traducción, borrado, exportación, pinceles, fuentes, OCR | `load_index`, `save_index`, `_local_read`, `_build_bubbles`, `_skip_detected`, `clean_detected_page`, `clean_detected_all`, `translate`, `translate_batch`, `_repeated_bubbles`, `cfg_for_project` |
| `app/addons.py` | Cargador de addons, API del servidor, rutas `/api/addons`, assets, scaffold | `AddonManager`, `AddonAPI`, `wrap`, `override`, `patch_source`, `route`, `hook` |
| `app/docs.py` | Manual y API dentro de la app | `markdown_to_html`, `/api/docs/*` |
| `app/cleaner.py` | Borrado del texto original, ajuste de cajas, LaMa | `clean_text`, `_clean_bubble`, `_tight_box`, `read_image` |
| `app/lama.py` | Inpainting LaMa | `inpaint`, `available` |
| `app/llm.py` | Motores de IA, prompts, reintentos | `ENGINES`, `translate_blocks`, `translate_texts` |
| `app/local_reader.py` | Detectores, OCR local, orden de lectura, traducción local | `read_page`, `translate_texts`, `_vertical_chunks` |
| `app/ocr.py` | Windows OCR, RapidOCR, PaddleOCR-VL | funciones de instalación/lectura |
| `app/brushes.py` | Pinceles importados (Krita/MyPaint/Procreate) | carga/guardado/importación |
| `app/sysfonts.py` | Fuentes del sistema | listado/registro |
| `app/chatgpt_auth.py` | «Sign in with ChatGPT» | estado/conexión |

### Rutas importantes

```
GET/POST /api/config
GET/POST /api/pages
PUT      /api/pages/{id}/state
POST     /api/pages/{id}/translate
POST     /api/translate_batch
POST     /api/translate_texts
POST     /api/pages/{id}/clean
POST     /api/pages/{id}/clean_detected
POST     /api/clean_detected
POST     /api/pages/{id}/read_region
POST     /api/pages/{id}/raster
GET      /api/projects, /api/series, /api/fonts, /api/brushes, /api/ocr
POST     /api/export
```

## 2. Navegador

| Archivo | Responsabilidad | Funciones clave |
|---|---|---|
| `app/static/index.html` | Estructura, orden de scripts | `app.js` → `addons.js` |
| `app/static/app.js` | Estado `S`, editor, menús, herramientas, páginas, guardado, traducción | `S`, `MENUS`, `TOOLS`, `normalizeState`, `stateForSave`, `commit`, `openPage`, `detectCurrent`, `detectAll`, `translateCurrent`, `translateAll`, `render2`, `paintView`, `drawUI` |
| `app/static/render.js` | Dibujo de la página, textos, trazos, parches | `render`, `drawText`, `drawRichLines`, `drawStroke`, `drawPaintLayer`, `drawBox` |
| `app/static/brush.js` | Estampado, pinceles, texturas | `brushForStroke`, `drawBrushStroke`, `strokeBlit`, `brushPreview` |
| `app/static/brushk.js` | Variante Krita | `drawBrushStrokeK`, `strokeRect` |
| `app/static/kgl.js` | WebGL | estampas en GPU |
| `app/static/smudge.js` | Mezcla de color | `StrokeSmoother`, mezcla |
| `app/static/raster.js` | Capas de píxeles | `canvasPng` y utilidades |
| `app/static/krita.js` | Suavizado/curvas | `StrokeSmoother` |
| `app/static/palette.js` | Paleta de colores | UI |
| `app/static/tags.js` | Etiquetas de pinceles | UI |
| `app/static/kslider.js` | Controles | UI |
| `app/static/addons.js` | Cargador, `Craft`, administrador, guía, documentación | `Addons.register`, `start`, `Craft`, `wrap`, `addMenuItem`, `addTool`, `openDocs` |

## 3. Dónde enganchar según lo que quieras cambiar

| Querés cambiar… | Manual | Envolver/archivo |
|---|---|---|
| Un menú o acción | 07/16 | `Craft.addMenuItem` |
| Un botón de herramienta | 07/16 | `Craft.addTool` |
| El dibujo de la página | 09 | `Craft.wrap("render", …)`; `drawText`, `drawStroke`; si no es global, `patch_source` en `render.js` |
| Zoom/pan/selección | 07/09 | `paintView`, `fitView`, `zoomAt` (globales) |
| Un pincel | 10 | `drawBrushStroke`, `brushForStroke`, `brushk.js`, `kgl.js` |
| La traducción | 04 | Servidor: `translate`, `translate_batch`, `llm.translate_blocks`; frontend: `translateCurrent`, `translatePage` |
| Detección/OCR | 05 | `local_reader.read_page`, `_local_read`, `ocr`; frontend `detectCurrent` |
| El borrado | 06 | `cleaner.clean_text`, `cleaner._clean_bubble`, `lama.inpaint` |
| El estado de textos/capas | 08 | `page.state.bubbles/paint/strokes`; `Craft.S` |
| La exportación | 11 | `exportPage`, `exportAll`, rutas `/api/export` |
| La colaboración | 12 | `SYNC`, `syncTick` |
| Los datos del capítulo | 03/13 | `api.server.load_index/save_index`, `pages.json` |
| El comportamiento base | — | `api.wrap`, `api.override`, `api.patch_source` |

## 4. Referencia de código

`referencia/codigo/` es una copia del código real (no se ejecuta desde ahí). Sirve para:

- ver una firma exacta;
- copiar un patrón;
- encontrar el nombre de una función;
- preparar un `patch_source` con el texto exacto.

No edites esa copia esperando que cambie la app: es una **referencia**. El addon va en
`plugins/<id>/` dentro del programa real.

## 5. Funciones globales y cierres

`Craft.wrap` solo puede reemplazar funciones que estén en `window` (normalmente las declaradas con
`function nombre(...)` en un script clásico). Las funciones creadas dentro de otra función o con
`const` local no se alcanzan desde `Craft`.

Si la función que necesitás no está en `API-NAVEGADOR.md` como global, tenés dos caminos:

1. `api.patch_source("app/static/archivo.js", "texto exacto", "texto nuevo")`.
2. Pedir/agregar un hook en el código base y volver a documentarlo.

## 6. Orden de carga

```
app.js  →  addons.js  →  tags.js  →  palette.js  →  diag.js
```

Los addons JS se cargan después de `addons.js`. Si tu addon necesita una página ya abierta, escuchá
`page:open` o `addons:ready`; no asumas que `Craft.curPage()` existe en el primer instante.
