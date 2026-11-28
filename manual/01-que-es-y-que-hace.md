# 1. Qué es y qué hace

## 1.1 La idea

**YotiCraft** es un programa que corre **en tu propio computador** y se usa
desde el navegador. No hay una nube de por medio: el servidor es un proceso de Python que escucha
solo en `127.0.0.1` (o en la red local, si lo abres con `iniciar_movil.bat`), guarda todo en la
carpeta `data/` y abre la interfaz en `http://127.0.0.1:7870`.

Hace dos trabajos a la vez:

1. **Traduce** páginas de manga, manhwa, manhua o cómic: encuentra los globos, lee el texto, lo
   traduce con contexto y borra el original.
2. **Deja editarlo** como en un programa de dibujo: cada texto es una capa que se puede mover,
   girar, cambiar de fuente, tapar, pintar encima o exportar a un `.psd` con capas.

YotiCraft está dedicado al manga y al dibujo. Usa el puerto 7870 (o el siguiente libre), así que
puede estar abierto junto a otros programas que usen el 7860.

## 1.2 El flujo de trabajo

```
imágenes sueltas o .cbz/.zip
        │
        ▼
   Añadir páginas  ──►  data/projects/<capítulo>/pages/
        │
        ▼
   Detectar / Traducir
        │
        ├─► encontrar las cajas de texto
        ├─► leer el original (la IA, o el OCR local)
        ├─► traducir (una o varias pasadas)
        ├─► borrar el original (globo o LaMa)
        └─► crear un texto editable por globo
        │
        ▼
   Editor: mover, escribir, pintar, tapar, capas
        │
        ▼
   Exportar: PNG/JPG, .cbz/.zip o .psd con capas
```

El estado de cada página se guarda **solo**: no hay botón «Guardar». Al cambiar de página, al
cerrar y al mover algo, el editor manda el cambio al servidor con un pequeño retraso (ver
sección 7).

## 1.3 Las dos maneras de leer una página

La diferencia está en **quién encuentra y lee el texto**:

| | **IA con imagen** | **Local** |
|---|---|---|
| Quién detecta los globos | La IA, mirando la página | Dos detectores ONNX en tu PC |
| Quién lee el texto | La IA, en la misma llamada | manga-ocr (japonés) u OCR del sistema |
| Qué se manda a la IA | La página entera (JPEG ≤1600 px) | Solo el texto ya leído |
| Coste por página | Una consulta con imagen (más tokens) | Una consulta corta de texto, o Google gratis |
| Onomatopeyas y texto sobre el dibujo | Las detecta sola | No; se piden aparte con **SFX** o con **Leer zona** |
| Precisión de las cajas | Variable: a veces se escapa un globo o lo marca mal | Alta: el detector devuelve coordenadas exactas |
| Qué necesita instalado | Nada extra | Detector de texto (95 MB → 29 MB), detector de globos (170 MB) y manga-ocr (~450 MB); para otros idiomas, el OCR de Windows o RapidOCR |

Se elige en **⚙ Configuración → Cómo leer la página** y se guarda como `mode: "ai"` o
`mode: "local"` en `data/config.json`.

En modo local hay dos ajustes más:

- **Traductor**: la IA del motor elegido (`local_translator: "ai"`) o **Google Translate**
  (`"google"`), que es gratis y sin clave pero no tiene contexto.
- **Páginas por consulta** (`batch_pages`, 4 por defecto): al pulsar **Traducir todo** se leen
  varias páginas en el PC y todos sus textos van en una sola consulta, con más contexto y muchas
  menos solicitudes.

## 1.4 Qué produce exactamente por cada globo

Para cada región de texto, el programa crea una **capa de texto** con:

- `orig`: el texto original tal como se leyó (editable, para corregir errores de OCR).
- `text`: la traducción (editable).
- `box`: la caja donde va la traducción, ya ajustada a la forma del globo cuando se pudo.
- `patch`: la imagen del «borrado»: el trozo de página con el texto original quitado.
- `shape` / `shapeAt`: el contorno del globo, fila por fila, para que el texto llene el espacio real.
- `kind`: `bubble`, `narration`, `sfx`, `background` o `manual` (creado a mano).
- `src`: la caja original detectada (para volver a borrar en el mismo sitio).

El original **no se destruye**: la página de `pages/` nunca se modifica. Todo lo que ves es la
página original más una pila de capas encima (borrados, pintura, textos). Por eso se puede ocultar
la capa de limpieza y comparar, o volver a borrar con otro método.

## 1.5 El editor

Encima del traductor hay un editor con:

- **Herramientas**: Mover, Texto, Caja, Leer zona, Pincel, Restaurar, Borrar IA, Seleccionar,
  Transformar, Cuentagotas, Mano y Zoom (sección 7).
- **Capas**: una por texto, varias de pintura (de trazos o de píxeles), una de limpieza y el fondo.
  Se pueden agrupar, aislar, bloquear, fusionar, duplicar y reordenar (sección 8).
- **Pinceles**: 10 básicos y un importador de pinceles de Krita (`.kpp`, `.bundle`), MyPaint
  (`.myb`), Procreate (`.brushset`, `.brush`), GIMP (`.gbr`, `.gih`), Photoshop (`.abr`) e imágenes
  (sección 10).
- **Selección y transformación**: rectángulo, elipse, lazo, puntos, varita; copiar, cortar, pegar,
  borrar, rellenar, crecer, difuminar y transformar solo lo marcado.
- **Historial** por página, con deshacer y rehacer.
- **Vista**: zoom hasta 6400 %, giro libre con imán en 0/90/180/−90°, espejo, píxeles nítidos y
  cuadrícula (sección 9).

## 1.6 Organización: series, capítulos y glosario

Un **capítulo** es un proyecto (`data/projects/<id>/`) con sus páginas. Una **serie** agrupa
capítulos y tiene un **glosario** que se aplica a todos ellos; cada capítulo puede sumar el suyo.
El glosario se añade al final de las instrucciones que recibe la IA, con el encabezado
`Glossary for this series (always follow it exactly):`.

También se guarda el **sentido de lectura** (`rtl` para manga, `ltr` para cómic/manhwa/webtoon):
ordena los globos en modo local y se lo dice a la IA en modo imagen.

## 1.7 Varias personas y varias pantallas

- Cada pestaña del navegador tiene un identificador (`X-Cliente`) y declara en qué capítulo trabaja
  (`X-Proyecto`). El servidor avisa a las demás pestañas qué páginas cambiaron y qué globo está
  editando cada una, para no pisarse (sección 12).
- Con `iniciar_movil.bat` el servidor escucha en la red local y pide una **clave de 8 caracteres**
  la primera vez en cada dispositivo. Desde el móvil o la tablet se puede editar igual que en el
  PC, pero las API keys se ven tapadas (`********`) y no viajan por la red.

## 1.8 Lo que este programa **no** hace

- **No traduce juegos en tiempo real**: esa parte está en la versión clásica. `app/llm.py`
  conserva funciones para líneas de diálogo (`translate_line`, `read_and_translate`), pero la
  interfaz de esta carpeta no las usa.
- **No tiene complemento de Krita**: el antiguo `krita_borrado_ia.zip` (con `app/lama_server.py`)
  fue una etapa anterior del proyecto y ya no forma parte activa de este programa, porque el
  borrado con IA (LaMa) está integrado en el editor. `LEEME.md` ya no lo menciona.
- **No es un servicio en la nube**: si cierras la ventana negra (o el proceso), la app se apaga.
  Nada se sincroniza entre computadores; lo que está en `data/` es lo que hay.
- **No traduce onomatopeyas** en modo local salvo que marques **SFX** (entonces la IA mira la
  página solo para eso) o las encierres con **Leer zona**.

## 1.9 Cómo se nombra el estado

| Estado de página | Significado |
|---|---|
| `pending` | Sin traducir |
| `work` | Trabajando (traducción en curso) |
| `detected` | Textos detectados y leídos, sin traducir |
| `done` | Traducida |
| `err` | Falló la última operación |

| Estado de un texto | Significado |
|---|---|
| `orig` con `text` vacío | Está **sin traducir** (marco naranja en el lienzo) |
| `text` con contenido | Traducido |
| `mode: "box"` | No es un texto: es una caja de color para tapar algo |
| `added: true` | Lo agregaste tú (Leer zona, Texto, Unir…): sobrevive a un «Detectar» nuevo |

Siguiente: [Instalación y arranque](02-instalacion-y-arranque.md).
