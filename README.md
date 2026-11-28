# YotiCraft

**Traductor y editor de manga** · [github.com/Yotichi/YotiCraft](https://github.com/Yotichi/YotiCraft)

YotiCraft es un programa para traducir manga, cómics, manhwa y webtoons desde el PC (y usarlo también desde la tablet o
el móvil en la misma red). Detecta y lee los globos, borra el texto original, traduce con IA y deja cada
texto como una capa editable, con un editor de dibujo completo para retocar la página.

> **English:** a manga/comic translator and editor that runs locally in your browser. It detects and reads
> speech bubbles (local OCR or AI vision), erases the original text, translates it with the AI service of your
> choice and lets you edit every text as a layer, with a Krita-like painting editor. The interface is in
> Spanish and English (see `idiomas/` to add more languages).

## Qué hace

- **Leer la página** en el PC (detector de globos + OCR: manga-ocr para japonés, RapidOCR, PaddleOCR-VL o el
  OCR de Windows) o con una **IA que ve la imagen**. «Leer zona» para onomatopeyas o lo que falte.
- **Traducir** con Google Gemini, OpenAI, Anthropic Claude, OpenRouter, DeepSeek, Ollama (local), tu plan de
  ChatGPT o Google Translate. Glosario por serie y por capítulo, contexto de las páginas anteriores y una
  segunda pasada de revisión.
- **Borrar el texto original** con LaMa (IA local) o de forma simple, y retocar el borrado a mano.
- **Editor de textos y capas:** fuentes (también las del PC), contorno, texto vertical, formas de globo,
  efectos (degradado, sombra/eco, resplandor, granulado, temblor, curva, onda) y estilos guardados.
- **Pinceles** con importador de Krita (.kpp, .bundle), MyPaint, Procreate, GIMP y Photoshop (.abr), capas
  de píxeles y de trazos, simetría, selección, transformación y paleta emergente.
- **Biblioteca** de series y capítulos, varias personas trabajando a la vez, cancelar procesos largos.
- **Exportar** PNG/JPG, PSD con capas, .cbz y .zip.
- **Espacio de trabajo** con perfiles por persona, **idiomas** en archivos aparte y **complementos**
  (plugins) en Python y JavaScript.

## Instalar

Descarga el código (botón **Code → Download ZIP** en GitHub, o `git clone https://github.com/Yotichi/YotiCraft.git`) y descomprímelo en una carpeta.


Hace falta Python 3.10 o superior (de 64 bits). El instalador lo ofrece si no está.

- **Windows:** doble clic en `instalar.bat` (una sola vez). Después, `iniciar.bat` abre el programa en el
  navegador. Para usarlo desde la tablet o el móvil, `iniciar_movil.bat`.
- **Linux:** `./instalar.sh` y después `./iniciar.sh` (o `./iniciar_movil.sh`).

Al abrirlo, pon tu API key en **⚙ Configuración** (Google Gemini tiene un nivel gratuito para empezar). Las
keys y todo tu trabajo quedan solo en tu PC, en la carpeta `data/`, que nunca forma parte del repositorio.

La guía completa está en [`LEEME.md`](LEEME.md) y el manual técnico en [`manual/`](manual/README.md).

## Para quien quiera modificarlo

- **Complementos:** [`PLUGINS.md`](PLUGINS.md) y el kit [`SDK-ADDONS/`](SDK-ADDONS/README.md) (con ejemplos,
  plantilla y validador).
- **Idiomas del programa:** [`idiomas/LEEME.md`](idiomas/LEEME.md). Copia `plantilla.json`, tradúcelo y
  queda disponible en *Ver → Idioma / Language…*.
- **Historial de cambios** (cómo se hizo cada parte): [`docs/cambios/`](docs/cambios/).

## Aviso

Usa el programa solo con material que tengas derecho a traducir y editar. Este repositorio no incluye
páginas de manga ni modelos de IA: los modelos se descargan al usarlos, cada uno con su licencia.

## Licencia

GPL-3.0 (ver [`LICENSE`](LICENSE)), porque el motor de pinceles sigue el código de Krita. Los componentes de
terceros y sus licencias están en [`TERCEROS.md`](TERCEROS.md).
