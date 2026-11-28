# 13. API y archivos

Todas las rutas son locales. Las de `/api/` hablan JSON (o formularios multipart); las de
`/data/projects`, `/data/brushes`, `/fuentes` y `/static` son archivos.

## 13.1 Cabeceras

| Cabecera | Para qué |
|---|---|
| `X-Cliente` | Identificador de la pestaña (sincronización y bloqueos) |
| `X-Proyecto` | Capítulo en el que trabaja esa pestaña |
| `Cookie: craft_clave` | Acceso desde la red local |

Sin `X-Proyecto`, el servidor usa el capítulo de `data/estado.json`.

## 13.2 Configuración y motores

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/` | La interfaz (`index.html`) |
| GET | `/api/config` | Configuración + catálogo de motores + idiomas + plataforma. Las keys se enmascaran si la petición es remota |
| POST | `/api/config` | Guarda `config.json` (respeta las keys enmascaradas) |
| POST | `/api/models` | Lista los modelos del motor con la configuración enviada |
| GET | `/api/chatgpt/status` | Si hay sesión de ChatGPT, email, permisos y estado del último intento |
| POST | `/api/chatgpt/connect` | Abre el inicio de sesión y devuelve la URL |
| POST | `/api/chatgpt/disconnect` | Revoca y borra la sesión |
| GET | `/api/access` | Estado de LAN, URLs y clave (solo desde el PC) |
| POST | `/api/access/reset` | Genera una clave nueva (solo desde el PC) |
| POST | `/api/diag` | Guarda un informe de `?diag` en `data/diag/` |

## 13.3 Páginas

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/api/pages` | Lista las páginas del capítulo actual |
| POST | `/api/pages` | Sube imágenes o `.cbz`/`.zip` (multipart, campo `files`) |
| DELETE | `/api/pages/<id>` | Borra una página, sus parches y sus píxeles |
| DELETE | `/api/pages` | Borra todas las páginas del capítulo |
| POST | `/api/pages/order` | Reordena: cuerpo = lista de ids |
| PUT | `/api/pages/<id>/skip` | Marca o desmarca para omitir en «todo» |
| GET | `/api/pages/<id>` | Una página |
| PUT | `/api/pages/<id>/state` | Guarda el estado (parche o completo) y devuelve `missing` y `rejected` |
| POST | `/api/pages/<id>/translate` | Traduce o detecta una página (modo IA o local) |
| POST | `/api/pages/<id>/read_region` | «Leer zona»: caja o polígono |
| POST | `/api/pages/<id>/clean` | Vuelve a borrar un texto (caja e id) |
| POST | `/api/pages/<id>/clean_detected` | Quita números/créditos de una página ya detectada (y fichas si `{"profiles": true}`) |
| POST | `/api/clean_detected` | Quita números/créditos/fichas de todas las páginas del capítulo |
| POST | `/api/pages/<id>/patch_image` | Sube un parche retocado a mano |
| POST | `/api/pages/<id>/text_mask` | Sube la máscara pintada de un texto |
| POST | `/api/pages/<id>/erase` | «Borrar IA»: imagen + máscara |
| POST | `/api/pages/<id>/raster` | Guarda una versión de capa de píxeles (rectángulo o entera) |

> `translate`, `read_region` y `clean` **devuelven** los globos pero no modifican la página: el
> editor los guarda después con `PUT /api/pages/<id>/state`. Para reproducir el flujo desde un
> script hay que hacer las dos llamadas.

## 13.4 Traducción

| Método | Ruta | Qué hace |
|---|---|---|
| POST | `/api/translate_texts` | Traduce textos ya detectados de una o varias páginas |
| POST | `/api/translate_batch` | Modo local: lee varias páginas y traduce todos sus textos en una consulta |
| POST | `/api/translate_text` | Traduce un solo texto (botón ↻) |
| POST | `/api/export` | Empaqueta los archivos recibidos en `.cbz` o `.zip` |

`/api/translate_batch` solo funciona en modo local; en modo imagen responde 400.

## 13.5 Proyectos y series

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/api/projects` | Capítulo actual, lista de capítulos y series |
| POST | `/api/projects` | Crea un capítulo (`name`, `series`, `chapter`) y lo deja abierto |
| POST | `/api/projects/<id>/open` | Cambia el capítulo actual |
| PUT | `/api/projects/<id>` | Edita `name`, `glossary`, `chapter`, `reading`, `series` |
| DELETE | `/api/projects/<id>` | Borra la carpeta del capítulo |
| POST | `/api/series` | Crea una serie |
| PUT | `/api/series/<id>` | Edita nombre, tipo, glosario y sentido de lectura |
| DELETE | `/api/series/<id>?chapters=true` | Borra la serie; con `chapters`, también sus capítulos |

## 13.6 Fuentes

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/api/fonts` | Fuentes propias de `data/fuentes` |
| POST | `/api/fonts` | Sube fuentes (`.ttf`, `.otf`, `.woff`, `.woff2`, ≤30 MB) |
| GET | `/api/sysfonts` | Familias instaladas en el sistema |
| GET | `/sysfont/<fid>` | El archivo de una cara (una `.ttc` se sirve como fuente suelta) |

## 13.7 OCR

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/api/ocr` | Estado por idioma: motor, si está instalado, qué falta y tamaños |
| POST | `/api/ocr/install` | Instala el OCR de un idioma (`{"lang": "...", "engine": "..."}`) o descarga PaddleOCR-VL |

En Windows la instalación del OCR de Windows se hace desde el PC (pide permiso de administrador);
en Linux/RapidOCR es una descarga y se puede pedir desde cualquier dispositivo.

## 13.8 Pinceles y etiquetas

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/api/brushes` | Pinceles + etiquetas |
| GET | `/api/brushes/tags` | Solo etiquetas |
| POST | `/api/brushes/tags` | Operación de etiquetas (`set`, `toggle`, `add`, `rename`, `delete`, `palette`, `seed`, `merge`) |
| POST | `/api/brushes/tags/krita` | Lee las etiquetas de un `resourcecache.sqlite` de Krita (copia) |
| POST | `/api/brushes/import` | Importa archivos de pinceles |
| POST | `/api/brushes/reimport` | Reimporta un grupo con el importador actual |
| POST | `/api/brushes` | Guarda un pincel nuevo («Guardar como nuevo») |
| PUT | `/api/brushes/<id>` | Edita un pincel |
| DELETE | `/api/brushes/<id>?group=true` | Borra un pincel o todo su grupo |

## 13.9 Sincronización

| Método | Ruta | Qué hace |
|---|---|---|
| POST | `/api/sync` | Estado de la colaboración (ver sección 12.5) |

## 13.10 Archivos estáticos

| Ruta | Carpeta |
|---|---|
| `/static` | `app/static` |
| `/data/projects` | `data/projects` (solo las imágenes de los capítulos) |
| `/data/brushes` | `data/brushes` (puntas, texturas e iconos) |
| `/fuentes` | `data/fuentes` |

`data/config.json`, `data/chatgpt-auth.json`, `data/acceso.json`, `data/series.json` y los modelos
**no** se sirven por URL.

## 13.11 Formatos y convenciones

- **JSON**: siempre UTF-8, sin escapar caracteres no ASCII, con reemplazo atómico (`.tmp` →
  `replace`). `pages.json` va sin indentar para que no crezca.
- **Imágenes de página**: se guardan tal cual si son PNG/JPG/WebP; BMP, GIF y TIFF se convierten a
  PNG.
- **Nombres**: los ids son hexadecimales cortos; los archivos de parche y píxeles llevan el id de
  la página y el del texto/capa.
- **Errores**: `HTTPException` con un mensaje en español que la interfaz muestra como toast. Los
  códigos habituales: 400 (datos o falta algo), 401/403 (clave o acceso), 404 (no existe), 409
  (`need_full`, falta la versión anterior de píxeles), 429 (demasiados intentos), 500 (fallo
  interno).
- **Descargas**: `/api/export` responde `application/zip` con `Content-Disposition` y un nombre
  saneado.

## 13.12 Ejemplos

Traducir una página:

```http
POST /api/pages/3cf6ff9c6c57/translate
X-Proyecto: p541cf352
Content-Type: application/json

{"source":"ja","target":"es","sfx":false,"bg_text":false,"context":[],"keep_ids":["a1b2c3d4"]}
```

Respuesta:

```json
{"bubbles":[{"id":"...","kind":"bubble","orig":"…","text":"…","src":[x,y,w,h],"box":[x,y,w,h],
  "patch":{"x":0,"y":0,"w":0,"h":0,"url":"/data/projects/…/patches/….png"},"shape":{…},"method":"bubble"}],
 "warning":""}
```

Guardar un cambio:

```http
PUT /api/pages/3cf6ff9c6c57/state
Content-Type: application/json

{"patch":{"upd":[{"id":"a1b2c3d4","text":"…"}],"order":["a1b2c3d4"]},"status":"done"}
```

Siguiente: [Atajos y gestos](14-atajos-y-gestos.md).
