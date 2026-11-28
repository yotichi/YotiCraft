# Componentes de terceros

## Incluidos en este repositorio

| Componente | Dónde | Licencia |
|---|---|---|
| [ag-psd](https://github.com/Agamnentzar/ag-psd) (exportar PSD con capas) | `app/static/vendor/ag-psd.js` | MIT (`app/static/vendor/ag-psd-LICENSE.txt`) |
| [QR Code Generator for JavaScript](https://github.com/kazuhikoarase/qrcode-generator), © 2009 Kazuhiko Arase | `app/static/vendor/qrcode.js` | MIT (en la cabecera del archivo). «QR Code» es marca registrada de DENSO WAVE INCORPORATED |
| Fuente [Comic Neue](https://github.com/crozynski/comicneue), © 2014 The Comic Neue Project Authors | `app/static/fonts/ComicNeue-*.ttf` | SIL Open Font License 1.1 (`app/static/fonts/OFL-ComicNeue.txt`) |
| Fuente [Bangers](https://github.com/googlefonts/bangers), © 2010 The Bangers Project Authors | `app/static/fonts/Bangers-Regular.ttf` | SIL Open Font License 1.1 (`app/static/fonts/OFL-Bangers.txt`) |

## Código basado en otros proyectos

- **Krita** (GPL-3.0 o posterior): el motor de los pinceles importados (`app/static/brushk.js`) sigue el código
  de los pinceles de Krita, y varios modos de mezcla y de pincel imitan los suyos. Por eso este proyecto se
  publica con la licencia GPL-3.0 (`LICENSE`).
- **libmypaint**: el importador de pinceles de MyPaint usa sus fórmulas (`app/brushes.py`).

## Se descargan al usarlos (no están en el repositorio)

Cada uno tiene su propia licencia; revísala en su página antes de redistribuirlo.

- Bibliotecas de Python de `requirements.txt` (FastAPI, OpenCV, ONNX Runtime, manga-ocr, RapidOCR, PySide6…),
  que instala `instalar.bat` / `instalar.sh`.
- Modelos que el programa descarga la primera vez que hacen falta: el detector de globos
  ([ogkalu/comic-text-and-bubble-detector](https://huggingface.co/ogkalu/comic-text-and-bubble-detector) y
  [comictextdetector](https://github.com/zyddnys/manga-image-translator)), LaMa para el borrado
  ([Carve/LaMa-ONNX](https://huggingface.co/Carve/LaMa-ONNX)), PaddleOCR-VL
  ([PaddlePaddle/PaddleOCR-VL-1.5-GGUF](https://huggingface.co/PaddlePaddle/PaddleOCR-VL-1.5-GGUF)) con
  [llama.cpp](https://github.com/ggml-org/llama.cpp), y los modelos de RapidOCR.
- Los servicios de IA (Google Gemini, OpenAI, Anthropic, OpenRouter, DeepSeek, Ollama…) los usa cada persona
  con su propia cuenta y key, según sus condiciones.
