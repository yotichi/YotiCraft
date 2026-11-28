# 2. Instalación y arranque

## 2.1 Qué necesita el computador

- **Windows 10/11 de 64 bits** (o Linux de 64 bits; ver 2.6). En ARM funciona con la emulación de
  Windows 11, pero no está probado.
- **Python 3.10 o superior, de 64 bits.** El instalador puede poner Python 3.12 por ti, solo para
  tu usuario.
- **Unos 4 GB libres** en Windows (~3 GB en Linux) para librerías y modelos.
- **Internet** para instalar y para la primera descarga de cada modelo.
- **Microsoft Visual C++ Redistributable x64**, que necesitan el OCR y LaMa.
- Una **API key** de un motor de IA, o **Ollama** local, o una cuenta de ChatGPT (sección 4).

## 2.2 Instalación en Windows: `instalar.bat`

El instalador no copia archivos a ningún lado: prepara esta misma carpeta. Antes de instalar
**revisa el entorno y pregunta** cuando algo puede salir mal:

| Comprobación | Qué hace si falla |
|---|---|
| Arquitectura de 64 bits | Si es ARM, avisa y pregunta si seguir; si es de 32 bits, se detiene |
| Carpeta dentro de «Archivos de programa» | Avisa de que Windows no deja escribir ahí y pregunta |
| PowerShell disponible | Si no está, se salta las comprobaciones que lo usan |
| Espacio libre (≥4 GB en la unidad) | Avisa con los GB reales y pregunta |
| Internet (llega a `pypi.org`) | Se detiene: sin internet no se pueden bajar las librerías |
| Python 3.10+ de 64 bits | Si hay uno de 32 bits o antiguo, lo dice y ofrece instalar Python 3.12 |
| Visual C++ (`msvcp140.dll`, `vcruntime140_1.dll`) | Ofrece instalar el redistribuible (esto sí pide permiso de administrador) |

La instalación de Python se intenta primero con **winget** (`Python.Python.3.12`, ámbito de
usuario) y, si no está, descargando el instalador oficial de python.org **solo si trae la firma de
la Python Software Foundation**. El de Visual C++ se instala igual, comprobando la firma de
Microsoft.

Después:

1. Crea el entorno **`.venv`** en la carpeta del programa (`python -m venv .venv`).
2. Actualiza `pip`.
3. Instala `requirements.txt`: FastAPI + Uvicorn, `python-multipart`, `httpx`, NumPy, OpenCV
   headless, Pillow, `onnxruntime` + `onnx`, `manga-ocr`, los paquetes `winrt` del OCR de Windows,
   `rapidocr[rtl]` y `PySide6-Essentials` (para dibujar las puntas SVG de los pinceles).

Al terminar deja dos lanzadores: `iniciar.bat` y `iniciar_movil.bat`.

> **No instales nada a mano** salvo que el instalador te lo pida. El `.venv` es independiente del
> Python del sistema y de las otras versiones del programa.

## 2.3 Arranque en Windows: `iniciar.bat`

1. Comprueba que exista `.venv\Scripts\python.exe`; si no, recuerda ejecutar `instalar.bat`.
2. Comprueba que se puedan importar `fastapi`, `cv2`, `onnxruntime`, `onnx`, `manga_ocr` y
   `PySide6`. Si falta alguno, ejecuta `pip install -r requirements.txt` antes de seguir.
3. Ejecuta **`app\server.py`**.

El servidor (`app/server.py:1847`):

- Busca un puerto libre desde **7870** hasta 7919 (`free_port`). La versión clásica usa 7860, por
  eso esta empieza en 7870: las dos pueden convivir.
- Imprime en la ventana negra la dirección y cómo apagarlo.
- Abre el navegador a los 1,5 segundos (salvo que se pase `--no-browser`).
- Se apaga cerrando esa ventana (o con `Ctrl+C` en Linux).

Si algo falla al arrancar, la ventana queda abierta con el error (`if errorlevel 1 pause`), para
que puedas leerlo.

## 2.4 Arranque para el móvil o la tablet: `iniciar_movil.bat`

Hace lo mismo que `iniciar.bat` pero pasa **`--lan`**:

- El servidor escucha en `0.0.0.0` en vez de solo en `127.0.0.1`.
- Al arrancar imprime las direcciones de la red local y la **clave de acceso**.
- La primera vez Windows puede preguntar por el acceso a la red: hay que permitir **«Redes
  privadas»**.
- En el editor, **Herramientas → Usar en el móvil o la tablet…** muestra la dirección, un **código
  QR** y la clave.

La clave se guarda en `data/acceso.json`, tiene 8 caracteres sin letras confundibles
(`abcdefghjkmnpqrstuvwxyz23456789`) y se puede cambiar desde ese mismo diálogo. El servidor la pide
una vez por dispositivo y la recuerda en una cookie; si se falla 8 veces desde la misma IP, esa IP
queda bloqueada 10 minutos (`app/server.py:348`).

Con `iniciar.bat` normal, cualquier dispositivo que no sea este PC recibe un 403 («Solo se puede
usar desde el PC»).

## 2.5 Qué se descarga la primera vez

Nada de esto viene en la carpeta: se baja al usarlo por primera vez y queda en `data/modelos/`.

| Modelo | Para qué | Tamaño | Dónde queda |
|---|---|---|---|
| `comictextdetector.pt.onnx` | Detector de bloques de texto del modo local | 95 MB (se recorta a 29 MB) | `data/modelos/comictextdetector_blk.onnx` |
| `comic-text-and-bubble-detector.onnx` | Detector de globos y texto (RT-DETR) | 170 MB | `data/modelos/` |
| manga-ocr base | Leer japonés | ~450 MB | `data/modelos/hub/` (caché de Hugging Face) |
| `lama_fp32.onnx` | Borrado con IA | 208 MB | `data/modelos/lama_fp32.onnx` |
| RapidOCR PP-OCRv5 | Leer otros idiomas (un modelo por alfabeto) | 8–17 MB cada uno + 5 MB el detector | `data/modelos/rapidocr/` |
| PaddleOCR-VL 1.5 + llama.cpp | Lector de alta calidad (opcional) | ~1,9 GB | `data/modelos/paddleocr-vl/` |

Cada descarga se verifica con SHA-256 (o su prefijo) antes de usarse. El **detector de texto** se
descarga completo y se recorta con `onnx.utils.extract_model` a la salida `blk`, porque la máscara
de texto del modelo original usa una operación muy lenta en `onnxruntime`.

Los modelos de RapidOCR y PaddleOCR-VL **no** se bajan solos: se instalan desde **Ayuda → Idiomas y
OCR**, con el botón **Instalar** (sección 5).

## 2.6 Linux

La misma carpeta sirve, incluso con arranque dual leyendo el disco de Windows.

1. Abre una terminal en la carpeta y ejecuta **`bash instalar.sh`** (con `bash`, porque en un disco
   de Windows los archivos no se pueden ejecutar directamente).
2. El instalador comprueba: que no seas root, la arquitectura, que se pueda escribir en la carpeta
   (si es NTFS y está en solo lectura, explica cómo apagar Windows del todo), el espacio libre
   (~3 GB), internet, y Python 3.10+ con `venv`. Si falta Python, da el comando de tu distribución
   y pregunta si lo ejecuta.
3. Crea el entorno **fuera de la carpeta del programa**, en
   `~/.local/share/traductor-craft-solo/venv`, para no chocar con el `.venv` de Windows.
4. Instala **PyTorch para procesador** (~200 MB, no los ~3 GB de la versión NVIDIA) y el resto de
   `requirements.txt`. Al final ofrece agregar «YotiCraft» al menú de aplicaciones.
5. Para abrirlo: **`bash iniciar.sh`** o **`bash iniciar_movil.sh`**.

Diferencias prácticas:

- El lector de otros idiomas es **RapidOCR** (no hay OCR de Windows). El japonés sigue con
  manga-ocr.
- Si el modelo de manga-ocr ya está descargado (por Windows), Linux no consulta internet ni
  reescribe esa carpeta: activa `HF_HUB_OFFLINE=1` cuando encuentra el modelo en disco
  (`app/ocr.py:145`).
- Si el cortafuegos está activo, `iniciar_movil.sh` dice qué comando abrir para la tablet.

## 2.7 Primer uso, en orden

1. Abre `iniciar.bat` y espera el navegador.
2. **⚙ Configuración**: elige motor, pega la key y el modelo. Si usas Ollama, arráncalo y baja el
   modelo (`ollama pull …`). Si usas ChatGPT, pulsa **Conectar con ChatGPT**.
3. Elige **cómo leer la página**: «IA con imagen» o «Local».
4. Añade páginas (imágenes o `.cbz`/`.zip`), o arrástralas a la ventana.
5. Pulsa **Detectar página** para revisar los textos antes de traducir, o **Traducir página** para
   hacer todo de una vez.
6. Corrige lo que haga falta y exporta (sección 11).

## 2.8 Actualizar, mover o desinstalar

- **Actualizar**: reemplaza los archivos del programa conservando `data/`. Si cambian las
  dependencias, borra `.venv` y vuelve a ejecutar `instalar.bat` (o deja que `iniciar.bat`
  reinstale lo que falte).
- **Mover de carpeta**: se puede mover toda la carpeta; las rutas son relativas a ella. Si mueves
  solo algunos archivos, `data/` debe viajar con el programa.
- **Desinstalar**: borra la carpeta del programa. En Linux, borra además
  `~/.local/share/traductor-craft-solo/`. No hay nada en el registro ni en servicios del sistema.

Siguiente: [Arquitectura y datos](03-arquitectura-y-datos.md).
