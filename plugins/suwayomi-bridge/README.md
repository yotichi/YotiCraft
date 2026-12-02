# Biblioteca Suwayomi (`suwayomi-bridge`)

Complemento para YotiCraft que usa tu **Suwayomi-Server** como motor para:

- ver tu **biblioteca** de Suwayomi por categorías, y añadir o quitar series;
- **buscar una serie en todas las fuentes a la vez** (búsqueda global), con «Solo con resultados»;
- filtrar por **idiomas y fuentes** (y +18) con los mismos ajustes de la WebUI de Suwayomi;
- agregar **tiendas de extensiones** (Extension Stores) e instalar, actualizar o quitar extensiones;
- **explorar** cada fuente (populares, recientes, búsqueda) con portadas;
- ver la **ficha** de una serie y su lista de capítulos;
- **leer** capítulos en un visor vertical (webtoon) o página a página;
- **descargar en CBZ** en la carpeta que elijas para cada serie, junto con los capítulos que ya tengas ahí;
- mandar un capítulo descargado **al traductor** como capítulo nuevo dentro de su serie.

Las extensiones corren dentro de Suwayomi; el addon solo habla con su API. Úsalo con obras que tengas
derecho a descargar.

## Requisitos

- Suwayomi-Server **v2.4 o más nuevo** (el que usa *Extension Stores*). Probado con el esquema de
  v2.4.2373 / WebUI r3518.
- Suwayomi abierto mientras uses el addon (por defecto en `http://127.0.0.1:4567`).

## Instalación

1. Copia la carpeta `suwayomi-bridge` dentro de `plugins/`.
2. Reinicia YotiCraft (Complementos → Reiniciar la app).
3. Abre **Complementos → Biblioteca Suwayomi…** → pestaña **Configuración**, revisa la dirección y pulsa
   **Probar conexión**.

## Uso

1. **Tiendas**: pega la dirección del índice de la tienda (por lo general termina en `index.min.json`).
2. **Extensiones**: filtra por idioma o nombre e instala las que quieras. «Buscar actualizaciones» vuelve a
   pedir la lista a las tiendas.
3. **Biblioteca**: las series que tienes en la biblioteca de Suwayomi, con sus categorías y los capítulos sin
   leer. En la ficha de cualquier serie, «＋ Añadir a la biblioteca» / «★ En la biblioteca».
4. **Idiomas y fuentes** (botón en Explorar y en Búsqueda global): activa idiomas, marca o desmarca fuentes
   y decide si se ven las +18. Se guarda en Suwayomi con las mismas claves que su WebUI
   (`webUI_browseLanguages`, `webUI_showNsfw` y `webUI_isEnabled` de cada fuente), así que lo que cambies en un
   lado aparece en el otro.
5. **Búsqueda global**: escribe el nombre y busca en todas las fuentes visibles (5 a la vez). Cada fuente
   muestra sus resultados en una fila; «Abrir →» lleva a esa fuente en Explorar. «Solo con resultados» oculta
   las que no encontraron nada o fallaron.
6. **Explorar**: las fuentes salen agrupadas por idioma. Mira populares o recientes, o escribe una búsqueda y
   pulsa Enter.
7. En la **ficha** de una serie:
   - **Elegir carpeta…**: la primera vez indica dónde va la serie (escribe la ruta, usa «Buscar en el PC…»
     para la ventana de Windows, o «Explorar aquí»). La carpeta queda guardada para esa serie.
   - Los capítulos que ya estén en la carpeta aparecen como **✓ en la carpeta**. Se reconocen por el
     número en el nombre: `Cap 12`, `Capítulo 12`, `Ch.12`, `Chapter 12.5`, `c012`, `#12` o el primer número
     que aparezca (sin contar el título de la serie ni el volumen). Valen archivos `.cbz/.zip/.cbr/.pdf…` y
     carpetas con imágenes.
   - **Seleccionar los que faltan** y **Descargar en CBZ**. Si eliges capítulos que ya tienes, te pregunta
     si saltarlos o reemplazarlos.
   - **Leer** abre el visor. Teclas: ← → en modo página a página, Esc para cerrar.
   - **Al traductor** (en capítulos ya descargados en CBZ) crea un capítulo en YotiCraft, dentro de una
     serie con el mismo nombre (se crea si no existe), y lo abre.
8. **Descargas**: progreso por capítulo y página, errores y botón para cancelar.

### Nombre de los archivos

Por defecto `{serie} - Cap {num}.cbz` → `Kaiju No. 8 - Cap 012.cbz`. En Configuración puedes usar:

| Marcador | Valor |
|---|---|
| `{serie}` | título de la serie |
| `{num}` | número con tres cifras: `012`, `012.5` |
| `{capitulo}` | nombre del capítulo según la fuente |
| `{scan}` | grupo que lo subió (si la fuente lo dice) |

Los capítulos sin número (extras, especiales) usan su nombre: `Kaiju No. 8 - Especial.cbz`.

Cada CBZ trae las páginas numeradas (`001.jpg`, `002.png`…) y un `ComicInfo.xml` con serie, número,
título, autor, resumen, géneros, grupo y enlace (desactivable). Lo leen Komga, Kavita, Mihon, etc.

## Configuración (`data/addons/suwayomi-bridge.json`)

| Clave | Uso |
|---|---|
| `url` | dirección de Suwayomi |
| `auth` | `none`, `basic` (Basic Auth) o `ui_login` (UI Login con usuario y contraseña) |
| `username`, `password` | solo si Suwayomi pide autenticación. **Quedan en este archivo en texto plano** |
| `pattern` | nombre de los archivos |
| `default_folder` | carpeta que se sugiere para series nuevas |
| `workers` | páginas que se bajan en paralelo (1–8) |
| `timeout` | segundos máximos por pedido |
| `comicinfo` | incluir `ComicInfo.xml` |
| `allow_remote_download` | permitir descargar desde la tablet |
| `series` | por cada serie de Suwayomi (`id`): carpeta, título y serie de YotiCraft vinculada |

## Seguridad y límites

- Cambiar la configuración, las tiendas o las extensiones y elegir o abrir carpetas **solo se puede desde
  el PC** (`local_only`). Explorar y leer funcionan también desde la tablet; descargar, solo si activas
  `allow_remote_download`. Igual se guarda todo en el PC.
- Si la WebUI usa un «dispositivo» con nombre propio (Settings → Device), sus idiomas se guardan con otra
  clave y el addon no los ve: el addon usa los del dispositivo por defecto.
- El proxy de imágenes solo pide rutas `/api/v1/...` al Suwayomi configurado.
- Las descargas van en cola, una serie tras otra, y se guardan como `.part` hasta terminar (un corte no
  deja CBZ a medias). La cola se pierde si reinicias la app.
- **Reemplazar** un capítulo que estaba con otro nombre crea el archivo nuevo al lado: el viejo no se borra.
- Algunas fuentes necesitan FlareSolverr (Cloudflare) o tienen límites de velocidad: configúralo en
  Suwayomi. Si falla una página, se reintenta tres veces y el capítulo queda marcado con error.
- Si una actualización de Suwayomi cambia su API GraphQL, revisa las consultas al principio de
  `plugin.py` contra `http://127.0.0.1:4567/api/graphql`.
- «Al traductor» usa funciones internas del servidor (`create_project`, `add_image_bytes`, `save_index`,
  `new_series`). Si el programa las cambia, esa parte puede dejar de funcionar.
