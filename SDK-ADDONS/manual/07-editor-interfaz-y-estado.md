# 7. El editor: interfaz y estado

## 7.1 La ventana

`app/static/index.html` es un esqueleto de contenedores; casi todo el contenido (menús, caja de
herramientas, listas de capas, páginas y propiedades) lo construye `app.js` por JavaScript.

| Zona | Qué contiene |
|---|---|
| **Barra de menús** (`header.menubar`) | Logo, menú ☰ en pantallas chicas, menús (Archivo, Editar, Imagen, Capa, Ver, Herramientas, Ayuda), deshacer/rehacer, título del capítulo, quién está conectado, selector de capítulo con biblioteca/＋/✎, numeración de textos, «solo el lienzo», pantalla completa y ⚙ |
| **Barra de opciones** (`.optbar`) | Herramienta activa y sus opciones, más los idiomas, las casillas SFX/Fondo/Contexto y los cinco botones de detectar/traducir. Si no cabe, se pliega en **Traducir ▾** |
| **Caja de herramientas** (`#toolbox`) | Los botones de herramienta y los dos colores (principal y de fondo) |
| **Panel de páginas** (`#pagesPanel`) | Lista de páginas con su estado, «Añadir páginas» y «Borrar todas» |
| **Lienzo** (`#viewport` → `#canvas`) | La página compuesta, el cursor y los marcos de la interfaz |
| **Panel derecho** (`#dock`) | **Propiedades** (cambia según lo elegido), **Capas** e **Historial** |
| **Barra de estado** (`footer.statusbar`) | Zoom, giro de la vista, tamaño de la página, capas, mensajes y posición del cursor |
| **Modales** | Configuración, capítulo, serie, biblioteca, pinceles, atajos, móvil, usuario y OCR |

En pantallas chicas (`max-width:900px` o poca altura) los paneles pasan a **hojas** que se abren
con los botones de arriba, los menús van a ☰ y la barra de traducción a **Traducir ▾**
(`setSheet`, `layoutMode`, `fitTrBar` en `app.js:5652-5731`).

## 7.2 El estado en el navegador

Hay tres niveles:

**1. Preferencias (`prefs`)**, en `localStorage["craft_prefs"]` (`app.js:10-12`). Guardan la
herramienta, los colores, el tamaño y la opacidad del pincel, el último pincel, si el panel de
páginas está plegado, el perfil de atajos (`app` o `krita`), el suavizado, el cursor, la curva de
presión, etc. Son de este dispositivo, no del capítulo.

**2. Estado de la sesión (`S`)**, en memoria (`app.js:22-30`):

| Campo | Qué guarda |
|---|---|
| `pages` | Las páginas cargadas (con su `state`) |
| `cur` | Id de la página abierta |
| `sel` | Lo elegido: `{kind: "text"\|"paint"\|"clean"\|"bg"\|"group", id}` |
| `tool` | Herramienta activa |
| `zoom`, `panX`, `panY`, `rot`, `mirror` | Vista (no se guarda en la página) |
| `showOrig` | Ver el original en vez de la traducción |
| `H` | Historial por página |
| `multi` | Selección múltiple de capas |
| `msel` | Máscara de selección (no se guarda) |
| `tf`, `pe`, `zoneFor`, `poly` | Modos temporales: transformar, editar borrado, zona de texto, lazo |
| `remote`, `busy`, `cfg`, `fonts`, `brushes` | Contexto de la sesión |

**3. El estado de la página**, que sí se guarda: `bubbles`, `strokes`, `paint`, `vis` y `groups`
(sección 3.7). Al abrir una página, `normalizeState()` (`render.js:37-48`) garantiza que existan
esas listas y crea la capa de pintura `p0` «Retoques» si no hay ninguna.

## 7.3 Ciclo de vida

**Arranque** (`init`, `app.js:6302`):

1. Pide `GET /api/config` y guarda motor, idiomas y si la sesión es remota.
2. Carga fuentes (`/api/fonts`, `/api/sysfonts`), pinceles (`/api/brushes`), proyectos
   (`/api/projects`) y páginas (`/api/pages`).
3. Restaura las opciones de la barra (`localStorage["mt_opts"]`).
4. Pide el nombre de usuario si es la primera vez (`openUserDlg`).
5. Abre la última página o la primera.
6. Avisa si falta la API key y revisa el OCR del idioma elegido.

**Cambio de página** (`openPage`, `app.js:3483`): cierra ediciones a medias (borrado, transformación),
limpia lazos y zonas, fija `S.cur`, anula la selección, reconstruye paneles, ajusta el tamaño del
lienzo a la página, olvida la caché de píxeles de la página anterior y ajusta la vista si es otra
página.

**Guardado**: cada cambio llama a `commit()` y este a `persist()` (`app.js:905-946`):

- `persist` espera 700 ms (debounce) y encola el guardado de esa página.
- Antes de guardar sube las capas de píxeles que cambiaron (`rsSync`).
- Después hace `PUT /api/pages/<id>/state` con `{patch, status}`.
- `stateForSave()` limpia los campos de caché (`_auto`, `_sh`, `_shk`, `_pe`, …) para no inflar el
  JSON.

No hay botón «Guardar»: `Ctrl+S` solo recuerda que se guarda solo.

**Cierre**: al cerrar la pestaña, lo último que quedó en la cola de guardado puede perderse si el
navegador no llega a enviarlo; el debounce es corto, pero conviene esperar el mensaje de la barra
de estado tras un cambio grande.

## 7.4 Historial

`S.H[página] = {list, idx}` (`app.js:925`). Cada paso guarda una **copia completa** del estado de la
página (no un diferencial) con una etiqueta («Mover texto», «Cambiar fuente», «Traducir página»…).

- `commit(p, label, merge)`:
  - si el estado es idéntico al paso actual, no hace nada;
  - descarta los pasos «del futuro» (si deshiciste y vuelves a cambiar);
  - si `merge` y el paso anterior tiene la misma etiqueta y menos de 1,5 s, **funde** el cambio
    (así un deslizador no crea 50 pasos);
  - poda a 100 pasos.
- `undo()` / `redo()` (`app.js:965`) primero atienden los modos especiales —edición de zonas de
  texto, transformación, edición de borrado— y si no van a `goHistory(idx ± 1)`.
- El historial vive **solo en memoria**: al recargar la página se empieza de nuevo con «Abrir
  página». Lo que sobrevive es el estado actual guardado.

## 7.5 Las herramientas

| Herramienta | Tecla | Qué hace | Qué cambia |
|---|---|---|---|
| **Mover** | V | Elige un texto y lo mueve; las asas cambian su tamaño; el círculo de arriba lo gira (Mayús: 15°). Doble clic abre el texto | `box`, `rot`, `shape` |
| **Texto** | T | Arrastra para crear un cuadro de texto | Añade un `bubble` |
| **Caja** | U | Arrastra para tapar algo con una caja del color de fondo | Añade un `bubble` con `mode:"box"` |
| **Leer zona** | O | Encierra una onomatopeya o un texto que faltó; lo lee, lo borra y lo traduce (o lo deja pendiente). Mayús invierte el ajuste | Añade un `bubble` |
| **Pincel** | B | Pinta en la capa de pintura activa; Mayús+clic hace recta; Mayús+arrastrar cambia el tamaño | Añade un trazo o píxeles |
| **Restaurar** | R | Devuelve la imagen original donde pintas | Trazo `restore` |
| **Borrar IA** | E | Pinta la zona a borrar y LaMa reconstruye el dibujo | Trazo `patch` |
| **Seleccionar** | S | Rectángulo, elipse, lazo, puntos o varita; sumar/restar | `S.msel` |
| **Transformar** | Ctrl+T | Mueve, escala y gira la capa (o lo seleccionado) | Píxeles de la capa |
| **Cuentagotas** | I | Toma un color de la imagen (Alt: color de fondo) | `prefs.fg`/`prefs.bg` |
| **Mano** | H o Espacio | Mueve la vista | Vista |
| **Zoom** | Z | Clic acerca, Alt+clic aleja | Vista |

La barra de opciones se reconstruye para cada herramienta (`buildToolOptions`, `app.js:701`) y
guarda lo elegido en `prefs`.

## 7.6 La traducción desde la interfaz

Los cinco botones de la barra no son cinco caminos distintos: comparten funciones.

**Traducir página** (`translateCurrent`, `app.js:3592`):

- si la página tiene textos **pendientes** (con `orig` y sin `text`), llama a `translatePending`:
  manda solo esos textos a `/api/translate_texts` y no vuelve a leer la imagen;
- si no, llama a `/api/pages/<id>/translate` con las opciones de idioma, el contexto de las dos
  páginas anteriores y los `keep_ids` de los textos agregados a mano.

**Detectar página** (`detectCurrent`): el mismo endpoint con `translate:false`. Devuelve los globos
con `orig` y sin `text`, y deja la página en `detected`.

**Traducir detectados**: junta los pendientes de todas las páginas y los manda en **una** consulta
a `/api/translate_texts`, con contexto de lo ya traducido.

**Traducir todo** / **Detectar todo** (`runAll`, `app.js:3662`) hacen dos fases:

1. Traducen en una sola consulta los textos pendientes de todas las páginas.
2. Para el resto: en modo local con `batch_pages > 1`, por lotes a `/api/translate_batch`; si no,
   página por página.

Si el error parece de cuota (`429`, `quota`, `rate`, `503`, `satur`), se detiene y avisa en vez de
seguir gastando.

**Aplicar la respuesta**: `applyTranslation` **reemplaza** los globos de la página por los que
devuelve el servidor, pero conserva los que agregaste a mano (`kind === "manual"` o `added`). Los
SFX se crean en blanco, sin negrita y con contorno automático.

**Leer zona**: manda la caja (o el polígono), el lector (`ai` u `ocr`) y si debe traducir. El
servidor devuelve un globo ya armado; la interfaz lo inserta, lo selecciona y, si no se tradujo,
deja la página en `detected`.

## 7.7 Configuración

El modal `#settings` escribe en `data/config.json` al pulsar **Guardar**. Cambia:

- **modo** (`ai`/`local`) y, en local, el traductor (IA o Google) y las páginas por consulta;
- **lector de otros idiomas** (`ocr_engine`);
- **motor**, **key**, **URL base**, **modelo**, **modelo de respaldo**, **contexto de Ollama** y
  **coordenadas** de las cajas;
- **borrado** (`lama`/`simple`);
- **instrucciones extra** y **revisar cada traducción** (segunda pasada);
- **qué no detectar**: números sueltos (páginas, horas, fechas), créditos/promociones/marcas de
  agua, fichas de personaje (nombre y edad, con su descripción) y **marcas de agua repetidas en
  varias páginas** (misma esquina y tamaño en 3 páginas o más, sin mirar el color). Se aplica al
  detectar y a «Traducir todo»; las marcas repetidas se quitan con los botones de limpieza, y «Leer
  zona» nunca filtra.
- **quitar lo que no es diálogo**: en Propiedades de la página y en Herramientas hay dos botones,
  «Números y créditos de esta página» y «Números, créditos y fichas de todas las páginas». Trabajan
  sobre textos ya detectados, sin volver a leer la imagen.

Los campos que no aplican al motor elegido se ocultan (`fillEngineFields`, `app.js:4147`). El botón
**Ver modelos** consulta `/api/models` y llena la lista; **Conectar con ChatGPT** abre el flujo OAuth
(sección 4.10).

## 7.8 Paneles, lienzo y pantalla completa

- **Plegar paneles**: `‹` en el panel de páginas y `›` en el derecho; queda una pestaña fina en el
  borde para volver. Se recuerda en `prefs`.
- **Solo el lienzo** (`Tab`): oculta menús, barras y paneles y deja tres botones flotantes
  (paleta, pantalla completa, salir).
- **Pantalla completa** (`Ctrl+Mayús+F`): además oculta la barra del navegador.
- En la tablet, las hojas sustituyen a los paneles y la barra de herramientas se desliza en
  horizontal.

## 7.9 Diagnóstico

- **`?diag` en la URL** (por ejemplo `http://127.0.0.1:7870/?diag`) activa una prueba de velocidad
  de los pinceles. Mientras corre, **bloquea todo guardado** (solo permite `GET` y `/api/diag`),
  mide cuadros por segundo y tiempos por función, y al terminar manda el informe a `/api/diag`, que
  lo guarda en `data/diag/`. Es la forma de comparar el rendimiento del motor WebGL con el de
  canvas 2D.
- **`kslider.js`** convierte los `<input type="range">` con `data-ks` en deslizadores tipo Krita
  (arrastrar, Mayús para ajuste fino, doble clic para escribir el valor, flechas y rueda) sin tocar
  el código que los usa: el input original sigue recibiendo el valor.

Siguiente: [Textos y capas](08-textos-y-capas.md).
