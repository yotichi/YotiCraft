# 3. Arquitectura y datos

## 3.1 Vista general

```
┌────────────────────────────── navegador ──────────────────────────────┐
│  index.html + app.css                                                │
│  app.js        estado del editor, eventos, menús, guardado, sync     │
│  render.js     composición de la página y del texto                  │
│  brush.js / brushk.js / kgl.js / smudge.js / raster.js   pintura     │
│  palette.js / tags.js / krita.js / kslider.js / diag.js  interfaz    │
└───────────────────────────────┬──────────────────────────────────────┘
                                │  fetch (JSON, formularios, imágenes)
┌───────────────────────────────▼──────────────────────────────────────┐
│  app/server.py  ·  FastAPI + Uvicorn                                 │
│   · proyectos, páginas, series, configuración, fuentes, pinceles     │
│   · monta /static, /data/projects, /data/brushes, /fuentes          │
└───┬───────────┬───────────┬───────────┬───────────┬──────────────────┘
    │           │           │           │           │
  llm.py    local_reader  ocr.py     cleaner.py   brushes.py
  motores   detector+     manga-ocr  borrado      importación
  de IA     orden+OCR     Windows    OpenCV       de pinceles
                          RapidOCR   + LaMa
                          PaddleVL   (lama.py)
                                      
  chatgpt_auth.py (OAuth del plan ChatGPT)   sysfonts.py (fuentes del sistema)
```

Todo corre en un solo proceso de Python, con hilos para las tareas lentas (descargas, OCR, LaMa)
y para el servidor. El estado compartido se protege con `threading.Lock` (`LOCK`, `BRUSH_LOCK`,
`SYNC_LOCK`).

## 3.2 Los módulos del servidor

| Archivo | Responsabilidad |
|---|---|
| `app/server.py` | Rutas HTTP, almacenamiento de proyectos/páginas, borrado y armado de globos, series, configuración, fuentes, pinceles, OCR por idioma, acceso LAN, sincronización entre pestañas |
| `app/llm.py` | Motores de IA, prompts, llamadas con reintentos, normalización de la respuesta, traducción por lotes, Google Translate |
| `app/local_reader.py` | Modo local: detectores, orden de lectura, separación de bloques, lectura con OCR |
| `app/ocr.py` | Los lectores: manga-ocr, OCR de Windows, RapidOCR y PaddleOCR-VL; limpieza del recorte |
| `app/cleaner.py` | Borrado del texto: globo blanco, reconstrucción, forma del globo |
| `app/lama.py` | LaMa en ONNX para reconstruir el dibujo |
| `app/brushes.py` | Lectura de `.kpp`, `.bundle`, `.myb`, `.brushset`, `.gbr`, `.gih`, `.abr`, imágenes y SVG; etiquetas |
| `app/sysfonts.py` | Descubrir las fuentes instaladas y servir cada cara al navegador |
| `app/chatgpt_auth.py` | Inicio de sesión «Sign in with ChatGPT» y llamadas a la API de respuestas |

## 3.3 Los módulos del navegador

| Archivo | Responsabilidad |
|---|---|
| `app/static/index.html` | Toda la estructura de la ventana: menús, barras, paneles, modales |
| `app/static/app.js` | Estado, herramientas, eventos, capas, propiedades, traducción, exportación, sync |
| `app/static/render.js` | Dibujo de la página: fondo, limpieza, pintura, textos, vista |
| `app/static/brush.js` | Pinceles básicos de estampado en canvas 2D |
| `app/static/brushk.js` | Pinceles de Krita/MyPaint/Procreate, con sus dinámicas |
| `app/static/kgl.js` | Motor WebGL de estampas (si el navegador lo soporta) |
| `app/static/smudge.js` | Mezcla de color (smudge) con la tarjeta de video |
| `app/static/raster.js` | Capas de píxeles: teselas, operaciones, guardado |
| `app/static/palette.js` | Paleta emergente del clic derecho |
| `app/static/tags.js` | Etiquetas y favoritos de pinceles |
| `app/static/krita.js`, `kslider.js`, `diag.js` | Utilidades de Krita, controles numéricos y prueba de velocidad |

## 3.4 La carpeta `data/`

```
data/
├── config.json            configuración global (motor, modo, llaves, opciones)
├── estado.json            cuál es el capítulo abierto
├── acceso.json            clave de acceso LAN
├── chatgpt-auth.json      sesión de ChatGPT (¡no compartir!)
├── chatgpt-host.json      identificador de este equipo para el OAuth
├── respuestas_ia.log      respuestas crudas de la IA (para depurar)
├── series.json            series, con su glosario y sentido de lectura
├── diag/                  resultados de la prueba de pinceles (/?diag)
├── fuentes/               fuentes que agregaste tú (.ttf, .otf, .woff, .woff2)
├── brushes/
│   ├── brushes.json       los pinceles (básicos + importados + tuyos)
│   ├── tags.json          etiquetas, favoritos y qué muestra la paleta
│   ├── tips/              puntas y texturas en PNG (nombre = hash)
│   └── sources/           los archivos originales importados (para «Reimportar»)
├── modelos/
│   ├── comictextdetector_blk.onnx
│   ├── comic-text-and-bubble-detector.onnx
│   ├── lama_fp32.onnx
│   ├── hub/               caché de Hugging Face (manga-ocr)
│   ├── rapidocr/          modelos PP-OCRv5 por alfabeto
│   └── paddleocr-vl/      modelo GGUF + llama-server
└── projects/
    └── p541cf352/         un capítulo
        ├── project.json   nombre, glosario, serie, capítulo, sentido de lectura
        ├── pages.json     la lista de páginas y TODO su estado
        ├── pages/         las imágenes originales (nunca se modifican)
        ├── patches/       los borrados (y las máscaras de texto)
        └── raster/        los PNG de las capas de píxeles
```

## 3.5 Un capítulo: `project.json`

```json
{
  "name": "",
  "glossary": "望愛 = Noa (se lee のあ; nunca \"Nozomi\")",
  "created": 1794299222.59,
  "series": "s06011323",
  "chapter": "2",
  "reading": "rtl"
}
```

- `name`: nombre opcional del capítulo. Si está vacío, la interfaz lo muestra como «Capítulo N».
- `glossary`: reglas propias del capítulo (se suman a las de la serie).
- `series`: id de la serie o `null` («Sin serie»).
- `chapter`: número o texto del capítulo.
- `reading`: `"rtl"`, `"ltr"` o ausente (se hereda de la serie o del idioma de origen).

El nombre visible se calcula con la serie y el número (`app/static/app.js:3872`), no se guarda
duplicado.

## 3.6 Una página: la entrada de `pages.json`

`pages.json` es un arreglo JSON con una entrada por página. Cada entrada tiene:

| Campo | Contenido |
|---|---|
| `id` | 12 caracteres hex; también es el nombre base de los archivos |
| `name` | nombre del archivo original (`001.jpg`) |
| `file` | nombre del archivo guardado en `pages/` (normalmente el mismo `id` + extensión) |
| `w`, `h` | tamaño en píxeles |
| `status` | `pending`, `work`, `detected`, `done`, `err` |
| `skip` | si está, «Traducir todo» y «Detectar todo» la saltan |
| `state` | el estado editable (ver 3.7) |

El campo `file` **no se envía al navegador**: se sustituye por `url`
(`/data/projects/<capítulo>/pages/<archivo>`) en `public()` (`app/server.py:528`).

## 3.7 El estado de una página

```json
{
  "bubbles": [ ... ],
  "strokes": [ ... ],
  "paint":   [ { "id": "p0", "name": "Retoques", "show": true, "opacity": 100 } ],
  "vis":     { "bg": true, "clean": true },
  "groups":  [ ... ]
}
```

- **`bubbles`**: los textos y las cajas, en orden de lectura. Cada uno tiene `id`, `kind`, `orig`,
  `text`, `src`, `box`, `patch`, `shape`, `shapeAt`, `method`, `mode`, `show`, y los campos de
  estilo (`font`, `size`, `color`, `outline`, `lh`, `ls`, `align`, `rot`, `opacity`, `bold`,
  `italic`, `rich`, `tmask`…). Los detalles están en la sección 8.
- **`strokes`**: los trazos de las capas de pintura «de trazos». Cada trazo guarda su pincel, sus
  puntos, su capa y su modo; por eso se puede deshacer uno por uno.
- **`paint`**: la lista de capas de pintura en orden de dibujo (la primera se pinta primero, o sea
  es la de abajo). El panel las muestra al revés, de arriba abajo. Cada una tiene nombre,
  visibilidad y opacidad. Las capas de píxeles añaden `kind: "raster"` y `px: "<versión>"`.
- **`vis`**: visibilidad de las capas fijas (`bg` = fondo, `clean` = limpieza).
- **`groups`**: carpetas de capas (nombre, tipo y visibilidad).

## 3.8 Los archivos que acompañan a una página

- **`patches/<página>_<texto>_<aleatorio>.png`**: el trozo de imagen con el texto borrado, y su
  posición `x`, `y` dentro de `bubble.patch`. Al detectar de nuevo se borran los parches viejos
  salvo los de textos que el editor conserva.
- **`patches/e_<página>_<aleatorio>.png`**: lo reconstruido por la herramienta **Borrar IA**.
- **`patches/m_<página>_<texto>_<aleatorio>.png`**: la máscara pintada sobre un texto (empieza con
  `m_` para que un «Detectar» nuevo no la borre).
- **`raster/<página>_<capa>_<versión>.png`**: una versión completa de una capa de píxeles. Se
  guardan las últimas 12 por capa (`RASTER_KEEP`) y las que el estado está usando.

## 3.9 Configuración: `data/config.json`

Se lee con `load_config()` y se completa con los valores por defecto de `llm.ENGINES`. Los campos:

| Campo | Valores | Para qué |
|---|---|---|
| `engine` | `gemini`, `openai`, `anthropic`, `openrouter`, `deepseek`, `chatgpt`, `ollama` | Motor activo |
| `engines.<motor>.key` | texto | API key (vacía en ChatGPT/Ollama) |
| `engines.<motor>.model` | texto | Modelo |
| `engines.<motor>.base_url` | URL | Para OpenAI compatible y Ollama |
| `engines.<motor>.coords` | `norm` / `pixels` | Cómo se piden las cajas |
| `engines.<motor>.fallback` | texto | Modelo de respaldo si el principal está saturado |
| `engines.ollama.num_ctx` | entero | Contexto de Ollama (16384 por defecto) |
| `mode` | `ai` / `local` | Cómo leer la página |
| `local_translator` | `ai` / `google` | Traductor del modo local |
| `batch_pages` | 1–10 | Páginas por consulta al traducir todo en local |
| `refine` | `true` / `false` | Segunda pasada de revisión |
| `inpaint` | `lama` / `simple` | Borrado sobre dibujo |
| `ocr_engine` | `auto`, `windows`, `rapid`, `paddlevl`, `paddlevl_zone` | Lector de otros idiomas |
| `extra` | texto | Instrucciones extra para la IA |

> `data/config.json` contiene tus API keys **en texto plano**. No lo compartas ni lo subas a un
> repositorio. Desde el móvil se muestran tapadas y el servidor nunca las manda a un dispositivo
> remoto (`app/server.py:540`); si un dispositivo remoto guarda la configuración, las keys
> enmascaradas se reemplazan por las guardadas (`_keep_keys`).

## 3.10 Otros archivos de estado

- **`data/estado.json`**: `{"current": "<id>"}`. Es el capítulo que se abre cuando una petición no
  dice en cuál trabaja.
- **`data/acceso.json`**: `{"key": "..."}`. La clave LAN.
- **`data/chatgpt-auth.json`**: tokens de la sesión de ChatGPT. Se escribe con permisos `0600`
  cuando el sistema lo permite.
- **`data/chatgpt-host.json`**: `ext_agent_host_id`, un UUID estable de este equipo.
- **`data/respuestas_ia.log`**: cada respuesta cruda de la IA (página, modelo, intento). Es lo
  primero que hay que mirar si la IA «no devolvió nada».
- **`data/diag/*.json`**: resultados de la prueba de velocidad de los pinceles (`/?diag`), con el
  `User-Agent` del navegador.

## 3.11 Cómo se guarda

1. El navegador cambia el estado en memoria.
2. `persist()` espera ~700 ms (para agrupar cambios seguidos) y manda `PUT /api/pages/<id>/state`.
3. El servidor fusiona el cambio con lo que ya había (`_merge_patch`) y escribe `pages.json` con un
   archivo temporal + reemplazo atómico (`_write_json`).
4. Si el navegador manda un **parche** (solo los globos cambiados), el servidor respeta los globos
   que otra persona está editando y los devuelve en `rejected`.
5. Si el navegador manda el estado completo (versión anterior del editor), se reemplaza entero.

En Windows, leer o reemplazar un archivo puede fallar con «Acceso denegado» si el antivirus, un
indexador o Dropbox lo tienen abierto un instante: `_retry` reintenta hasta 25 veces con esperas
crecientes (`app/server.py:44`).

## 3.12 Concurrencia y sincronización

- **`X-Cliente`**: identificador de la pestaña. **`X-Proyecto`**: capítulo en el que trabaja.
- **`SYNC`**: número de revisión y un registro de 5000 cambios (página, capítulo, cliente).
- **`USERS`**: quién está conectado, en qué página y qué globo tiene elegido. Caduca a los 12
  segundos sin noticias.
- **`_locks()`**: el primero que selecciona un globo se queda con él; los demás ven el bloqueo.
- **`/api/sync`**: cada pocos segundos devuelve qué páginas cambiaron, si cambió el índice, quién
  más está conectado y si el globo elegido es tuyo.
- Si el registro se quedó corto (`log[0].rev > since + 1`), el servidor pide recargar todo
  (`full: true`).

## 3.13 Migración de versiones anteriores

Si existe `data/pages.json` (formato viejo, con todo en la raíz), al arrancar `migrate_legacy()`
crea un proyecto «Mi primer proyecto», mueve `data/pages/` y `data/patches/` dentro, reescribe las
URLs y renombra el archivo viejo a `pages.json.migrado`. Se ejecuta una sola vez.

## 3.14 Qué se sirve por HTTP y qué no

Se montan como archivos estáticos:

- `/static` → `app/static`
- `/data/projects` → `data/projects` (solo las imágenes de los capítulos)
- `/data/brushes` → `data/brushes`
- `/fuentes` → `data/fuentes`

**No** se sirve `data/` completo: la configuración con las keys, la sesión de ChatGPT y los modelos
no son accesibles por URL. Las rutas que empiezan por `/api/` son las únicas que tocan esa
información, y el middleware de acceso las protege cuando la petición viene de la red.

Siguiente: [Traducción con IA](04-traduccion-con-ia.md).
