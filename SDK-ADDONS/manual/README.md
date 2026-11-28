# Manual de «YotiCraft»

Este manual explica **qué hace** el programa y **cómo funciona por dentro**, sección por sección.
No es un sustituto de `LEEME.md` (que es la guía rápida de uso): aquí cada función se cuenta
con su lógica, sus archivos y sus límites, para que puedas entenderlo, mantenerlo o ampliarlo.

Está escrito a partir de la lectura directa del código de esta carpeta
(`app/server.py`, `app/llm.py`, `app/local_reader.py`, `app/ocr.py`, `app/cleaner.py`,
`app/lama.py`, `app/brushes.py`, `app/sysfonts.py`, `app/chatgpt_auth.py` y los módulos de
`app/static/`). Las referencias del tipo `app/server.py:1046` apuntan a la línea del archivo.

> **Verificación (24 de noviembre de 2026).** Además de leer el código, se ejecutó la app y se
> probaron: arranque y endpoints; detección local en una página real (8 globos, 23 s la primera vez
> y 4 s con los modelos cargados); guardado del estado; traducción por lotes contra un servidor de
> IA falso (8 textos, y una respuesta corta corregida con reintentos); capas de píxeles (capa
> entera, rectángulo y `409 need_full`); exportación `.cbz`; «Leer zona»; bloqueo de un texto entre
> dos pestañas; el estado de OCR (30 idiomas); la corrección del OCR de columnas verticales
> largas (antes devolvía texto sin sentido y ahora se lee casi completo); el ajuste de cajas
> cuando la zona blanca es un escape (pelo, tablet, panel); y el filtro de números, créditos y
> fichas con su descripción y marcas de agua repetidas (capítulo 21: 159 → 143 textos; 0 en los
> capítulos corregidos); y el sistema de complementos (carga de tres plugins, rutas propias, envolver
> `_skip_detected`, menú **Complementos**, herramienta añadida, guía dentro de la app, creador de
> carpetas y centro de documentación con el manual completo y la API del servidor, comprobados con
> Chrome sin interfaz). No se probaron el PSD, la calidad de traducción con un modelo real ni el
> acceso desde otro dispositivo.

---

## Índice

| # | Sección | Qué encontrarás |
|---|---|---|
| 1 | [Qué es y qué hace](01-que-es-y-que-hace.md) | La idea del programa, el flujo de trabajo completo, los dos modos de lectura y los límites |
| 2 | [Instalación y arranque](02-instalacion-y-arranque.md) | Qué revisan `instalar.bat` / `instalar.sh`, qué se descarga, cómo se abre el servidor y en qué puerto |
| 3 | [Arquitectura y datos](03-arquitectura-y-datos.md) | Cómo se conectan navegador, servidor y módulos; qué hay en `data/` y cómo se guarda un capítulo |
| 4 | [Traducción con IA](04-traduccion-con-ia.md) | Motores, prompts, reintentos, segunda pasada y traducción por lotes |
| 5 | [Lectura local y OCR](05-lectura-local-y-ocr.md) | Detectores de globos, orden de lectura, manga-ocr, Windows OCR, RapidOCR y PaddleOCR-VL |
| 6 | [Borrado del texto](06-borrado-del-texto.md) | Cómo se borra un globo, cómo se reconstruye el dibujo con LaMa y qué son los parches |
| 7 | [El editor: interfaz y estado](07-editor-interfaz-y-estado.md) | Ventana, estado global, autoguardado, historial, páginas, proyecto y ajustes |
| 8 | [Textos y capas](08-textos-y-capas.md) | Modelo de un texto, formato por partes, capas, grupos, selección y transformación |
| 9 | [Render y vista](09-render-y-vista.md) | Cómo se compone la página, zoom, giro, espejo, teselas y dibujo del texto |
| 10 | [Pinceles](10-pinceles.md) | Motor de estampado, WebGL, modos de fusión, mezcla, importación de Krita/MyPaint/Procreate y capas de píxeles |
| 11 | [Fuentes y exportación](11-fuentes-y-exportacion.md) | Fuentes propias y del sistema, PNG/JPG, CBZ/ZIP y PSD con capas |
| 12 | [Series, glosario y colaboración](12-series-glosario-y-colaboracion.md) | Biblioteca, glosarios, sentido de lectura, varias pestañas y acceso desde el móvil |
| 13 | [API y archivos](13-api-y-archivos.md) | Todas las rutas HTTP y el formato de los archivos |
| 14 | [Atajos y gestos](14-atajos-y-gestos.md) | Teclado (perfil propio y perfil Krita) y gestos táctiles |
| 15 | [Mantenimiento y problemas](15-mantenimiento-y-problemas.md) | Registros, modelos, espacio, errores típicos y cómo diagnosticar |
| 16 | [Complementos (plugins)](16-complementos.md) | Cómo crear complementos que añaden rutas, menús, herramientas y modifican funciones reales del programa |

---

## Cómo leerlo

- Si solo quieres **usar** el programa: secciones 1, 2 y 14.
- Si quieres **entender la traducción**: secciones 4, 5 y 6.
- Si quieres **tocar el editor o los pinceles**: secciones 7 a 11.
- Si vas a **mantenerlo o depurarlo**: secciones 3, 13 y 15.
- Si quieres **ampliarlo con complementos**: sección 16 y [`../PLUGINS.md`](../PLUGINS.md).

## Convenciones

- «El programa» es esta carpeta; «la app» es lo que se abre en el navegador.
- «Globo» es cualquier región de texto: globo de diálogo, de pensamiento, cartel de narración
  o texto suelto sobre el dibujo.
- «Texto» es la capa editable que el editor crea para cada globo detectado.
- Las rutas son relativas a la carpeta del programa.
- Cuando algo es una **aproximación** (no idéntica a Krita, por ejemplo), se dice expresamente.
