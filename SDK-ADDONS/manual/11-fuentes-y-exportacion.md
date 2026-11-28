# 11. Fuentes y exportación

## 11.1 Fuentes propias

Además de las fuentes del sistema, puedes usar las típicas de los scans:

- **Archivo → Añadir fuente…**, o arrastrar un `.ttf` / `.otf` / `.woff` / `.woff2` a la ventana.
- Se guardan en `data/fuentes/` (hasta 30 MB por archivo).
- El nombre de familia se toma del nombre del archivo, sin la extensión y con `-` y `_` cambiados
  por espacios (`_font_family`, `app/server.py:1371`).
- Aparecen en **Propiedades → Fuente** para cualquier texto.
- Se sirven en `/fuentes/<archivo>`.

Ventaja: al estar en el servidor, la tablet y el móvil también las ven aunque no las tengan
instaladas.

## 11.2 Fuentes del sistema

`app/sysfonts.py` busca las fuentes instaladas en las carpetas del sistema:

- **Windows**: `C:\Windows\Fonts` y `%LOCALAPPDATA%\Microsoft\Windows\Fonts`.
- **macOS**: `/System/Library/Fonts`, `/Library/Fonts` y `~/Library/Fonts`.
- **Linux**: `/usr/share/fonts`, `/usr/local/share/fonts`, `~/.local/share/fonts` y `~/.fonts`.

Para cada archivo lee solo las tablas `name`, `OS/2` y `head` (no usa FreeType ni librerías
extra): obtiene familia, peso (100–900), cursiva y estilo. Las colecciones `.ttc` / `.otc` se
separan en una cara por fuente, porque el navegador no las abre completas. Cada cara recibe un
identificador estable (`sha1` de la ruta + índice), se sirve en `/sysfont/<id>` y el navegador la
guarda en caché un día.

El editor la carga igual que una fuente propia, así que también se ve en la tablet.

## 11.3 Exportar una página: PNG o JPG

`exportPage(fmt)` (`app.js:3817`):

1. Espera a que estén cargadas las fuentes que usa la página (`fontsForPage`).
2. Compone la página en un lienzo del tamaño exacto (`renderToBlob`, `render.js:1123`).
3. Descarga `<nombre>_traducido.png` o `.jpg`.

Sale **solo lo visible**: si ocultaste un texto, una capa de pintura o la limpieza, no aparece. La
vista (zoom, giro, espejo) no afecta: se exporta la página derecha y completa.

## 11.4 Exportar todo: CBZ o ZIP

`exportAll(fmt, ext)` (`app.js:3832`):

1. Compone cada página (en PNG, JPG o PSD).
2. Manda un formulario multipart a `POST /api/export` con los archivos numerados (`1.png`,
   `2.png`…), el formato (`cbz`/`zip`), la extensión (`png`/`jpg`/`psd`) y un nombre.
3. El servidor arma el ZIP **sin compresión** (`ZIP_STORED`: las imágenes ya están comprimidas) con
   entradas `001.ext`, `002.ext`… y devuelve el archivo con `Content-Disposition`.
4. El navegador lo descarga como `<nombre>.cbz` o `.zip`.

El nombre se sanea (solo letras, números, `-`, `_`, `.` y espacios) y por defecto es el título del
capítulo, que combina serie y número.

Un `.cbz` es un ZIP con imágenes: cualquier lector de cómics lo abre. El `.zip` es lo mismo con otra
extensión, útil para editar o volver a importar.

## 11.5 Exportar con capas: PSD

**Archivo → Exportar página con capas** (`Ctrl+Alt+E`) genera un `.psd` con la biblioteca **ag-psd**
(MIT, en `app/static/vendor/ag-psd.js`). **Exportar todo con capas** produce un `.zip` con un PSD por
página.

El PSD lleva cuatro grupos:

| Grupo | Contenido |
|---|---|
| **Fondo (original)** | La página original |
| **Limpieza** | Cada parche de borrado como capa propia, en su posición, más las cajas |
| **Pintura** | Una capa por capa de pintura, rasterizada (píxeles + trazos) |
| **Textos** | Una **capa de texto real** por cada texto con contenido |

Cada capa de texto conserva:

- el texto y su caja (`boxBounds`);
- posición y rotación (`transform`);
- fuente, tamaño, color, interlineado, tracking, negrita y cursiva;
- alineación (`paragraphStyle.justification`);
- el **contorno** como efecto de trazo (`effects.stroke`);
- el **formato por partes** como `styleRuns`;
- la **máscara** del texto, si tiene.

El texto **vertical** se exporta como imagen: Photoshop no compone las columnas igual y se vería
distinto.

El PSD incluye además la imagen compuesta y se escribe con miniatura y sin fondo opaco, para que se
abra bien en Photoshop, PhotoCraft, Krita o GIMP.

Notas prácticas:

- Photoshop puede preguntar si quieres **actualizar las capas de texto**: elige **Actualizar**.
- Si no tienes instalada la fuente que usa un texto, Photoshop la sustituye hasta que la instales.
  Las fuentes propias están en `data/fuentes/`.
- Los nombres de fuente se traducen al nombre PostScript que espera Photoshop (`PS_FONTS`,
  `render.js:1147`); si no está en la tabla, se usa el nombre de familia.

## 11.6 Qué no se exporta

- El **historial**: es solo de la sesión.
- La **selección** y los modos temporales.
- Las capas **ocultas**.
- La **vista** girada o espejada: se exporta la página tal cual.
- El **texto original** de la página: nunca se modificó el archivo de `pages/`; lo que se exporta
  es la composición (fondo + limpieza + pintura + textos).

Siguiente: [Series, glosario y colaboración](12-series-glosario-y-colaboracion.md).
