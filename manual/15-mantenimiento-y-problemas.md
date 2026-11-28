# 15. Mantenimiento y problemas

## 15.1 Dónde mirar cuando algo falla

| Fuente | Qué muestra |
|---|---|
| **Ventana negra** (consola) | Arranque, puerto, descargas, errores de Python y mensajes de los módulos |
| **Barra de estado** del editor | Qué está haciendo (traduciendo, borrando, listo) |
| **Avisos (toast)** | Errores con el texto que devolvió el servidor |
| `data/respuestas_ia.log` | La respuesta cruda de cada consulta a la IA (página, modelo, intento) |
| `data/diag/*.json` | Informe de `?diag` (rendimiento del pincel) |
| `data/modelos/paddleocr-vl/llama-server.log` | Salida de llama.cpp si PaddleOCR-VL no arranca |
| Consola del navegador (`F12`) | Errores de JavaScript, red y WebGL |

## 15.2 Problemas típicos

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| «Falta la API key de …» | No hay key para el motor elegido | Configuración → pegar key, o cambiar de motor |
| «Error 429 / saturado / límite» | Cuota o saturación del proveedor | Esperar, cambiar de modelo o usar el respaldo |
| «No devolvió ningún texto para esta página» | La IA no encontró globos, respondió vacío o bloqueó el contenido | Reintentar, probar otro modelo, mirar `respuestas_ia.log` |
| «La IA no devolvió un JSON válido» | El modelo no respetó el formato | Reintentar; suele pasar con modelos chicos. El log tiene la respuesta |
| «La IA devolvió N traducciones para M globos» | Se saltó o unió líneas | El programa reintenta 3 veces y usa el intento más cercano; revisa esos globos |
| «Windows no tiene el OCR de …» | Falta el paquete de idioma | Ayuda → Idiomas y OCR → Instalar (desde el PC) |
| «Falta el lector de texto de …» | Falta el modelo de RapidOCR | Ayuda → Idiomas y OCR → Instalar |
| «Para el modo local falta instalar: …» | Faltan `onnxruntime`, `onnx` o `manga-ocr` | Cerrar y volver a ejecutar `iniciar.bat` / `iniciar.sh` |
| «No se pudo conectar a Ollama» | Ollama no está abierto o cambió el puerto | Abrir Ollama; revisar `base_url` |
| «Ollama no tiene el modelo …» | El modelo no está descargado | `ollama pull <modelo>` |
| «El servicio tardó demasiado» | Modelo grande, mucha carga o red lenta | Reintentar, bajar de modelo o subir el timeout no es configurable |
| No aparece el navegador | Se abrió en otro monitor o el puerto cambió | Abrir a mano la URL de la consola |
| «Solo se puede usar desde el PC» | Se abrió con `iniciar.bat` desde otro dispositivo | Usar `iniciar_movil.bat` |
| La tablet no conecta | Cortafuegos, otra red Wi-Fi o clave incorrecta | Permitir «Redes privadas»; revisar la IP; 8 fallos bloquean 10 minutos |
| «Acceso denegado» al guardar | Antivirus, Dropbox o el indexador tienen el archivo abierto | El programa reintenta 25 veces; si persiste, excluir la carpeta |
| La página no se ve / se queda cargando | Falta la imagen o la ruta cambió | Revisar `data/projects/<id>/pages/` y `pages.json` |
| El texto se ve cortado | Fuente, caja o forma | Probar «Rectángulo», ajustar tamaño, interlineado o «Repartir líneas» |
| La caja del texto sale enorme | La zona blanca encontrada era pelo, una tablet o un panel | El programa ya ajusta los escapes al detectar; si igual queda, mover el marco a mano o volver a detectar |
| Se detectan números de página, créditos o fichas | No son diálogo, pero el detector los ve como texto | ⚙ Configuración → «Qué no detectar»; si ya están detectados, usar los botones «Quitar…» de Propiedades o Herramientas |
| Una columna vertical larga sale con algún carácter mal | manga-ocr puede confundir letras al leer por trozos | Corregir el carácter en el original, o usar «IA con imagen» |
| El borrado deja manchas | Método simple o globo con dibujo | Configuración → borrado LaMa; «Borrar de nuevo aquí» |
| La traducción no cabe | La IA fue muy larga | Editar a mano, bajar el tamaño o usar «Auto» |
| El PSD abre con otra fuente | La fuente no está instalada | Instalarla o usar una del sistema; Photoshop sustituye hasta entonces |
| El PSD pide actualizar textos | Es normal en Photoshop | Elegir **Actualizar** |
| Pintar va lento | Página grande, muchos trazos o GPU no disponible | Probar `?nogl` para comparar; cerrar otras pestañas; convertir a píxeles las capas con miles de trazos |
| Los pinceles importados se ven distintos | Motor aproximado | Ver las notas del pincel (≈) y la sección 10.12 |

## 15.3 Modelos: qué ocupa y cómo se rehace

| Modelo | Se puede borrar | Se vuelve a descargar al usarlo |
|---|---|---|
| `comictextdetector_blk.onnx` | Sí | En el siguiente «Detectar» en modo local |
| `comic-text-and-bubble-detector.onnx` | Sí | En el siguiente «Detectar» |
| `lama_fp32.onnx` | Sí | Al borrar con IA |
| `hub/` (manga-ocr) | Sí | Al leer japonés |
| `rapidocr/` | Sí | Desde Ayuda → Idiomas y OCR |
| `paddleocr-vl/` | Sí | Desde Configuración |
| `paddleocr-vl/llama/` | Sí | Al descargar PaddleOCR-VL otra vez |

Todas las descargas se verifican con SHA-256 (o su prefijo). Si un archivo queda dañado, se borra y
se puede volver a bajar.

## 15.4 Espacio y limpieza

Lo que más ocupa: modelos (unos 2–3 GB), las páginas (cada capítulo guarda las imágenes
originales), los PSD exportados y las versiones de capas de píxeles.

- Las versiones de píxeles se podan solas: **12 por capa** y las que usa el estado.
- Los parches viejos de un texto se borran al volver a borrar.
- Las puntas de pincel que no usa ningún pincel **ni ningún trazo** se borran.
- `data/diag/` y `respuestas_ia.log` pueden crecer con el uso: se pueden borrar sin miedo.
- `data/brushes/sources/` guarda los originales importados para «Reimportar»; si se borran, habrá
  que volver a elegir los archivos para reimportar.

## 15.5 Copias de seguridad

Todo lo importante está en `data/`:

- `data/projects/` (páginas, parches, píxeles y estado),
- `data/series.json`,
- `data/fuentes/`,
- `data/brushes/`,
- `data/config.json` (¡con las API keys!).

Copia esa carpeta con el programa cerrado. No hace falta copiar `data/modelos/` (se vuelve a
descargar).

Para restaurar: reemplaza `data/` y abre el programa.

## 15.6 Reiniciar partes del estado

| Archivo | Si se borra |
|---|---|
| `data/config.json` | Vuelve la configuración por defecto (motor Gemini, modo IA, sin keys) |
| `data/estado.json` | Se abre el primer capítulo |
| `data/acceso.json` | Se genera una clave LAN nueva |
| `data/chatgpt-auth.json` | Hay que volver a conectar ChatGPT |
| `data/brushes/tags.json` | Se pierden las etiquetas puestas a mano (los pinceles no) |
| `data/projects/<id>/pages.json` | Se pierde el estado de ese capítulo (las imágenes quedan) |

## 15.7 Seguridad y privacidad

- **API keys en texto plano** en `data/config.json`. No compartas esa carpeta ni la subas a un
  repositorio.
- `data/chatgpt-auth.json` **es tu sesión**: con ese archivo se usa tu cuenta. No lo compartas.
- En modo LAN, los demás dispositivos ven las keys tapadas y el servidor no las envía.
- El servidor escucha solo en `127.0.0.1` salvo que uses `--lan`.
- La clave LAN se compara en tiempo constante y bloquea tras 8 fallos.
- Las imágenes de las páginas y los textos se mandan al proveedor de IA que elijas. Si eso te
  preocupa, usa **Ollama** (todo local) o el modo local con Google Translate (solo texto).

## 15.8 Rendimiento

- **Pintar**: el motor ya dibuja solo lo visible y solo el rectángulo que cambia. Si un pincel de
  Krita va lento, comprueba si WebGL está activo (`?nogl` lo desactiva; `?gl` lo reactiva).
- **Páginas grandes**: las capas de píxeles se guardan por rectángulos, pero cargar muchas capas
  grandes consume memoria; la app libera las de páginas que no estás viendo.
- **Traducir todo**: en modo local, subir «Páginas por consulta» reduce solicitudes y da más
  contexto, pero una tanda muy grande puede cortarse por el contexto del modelo.
- **OCR**: manga-ocr en CPU tarda; PaddleOCR-VL usa la GPU si puede y se cierra tras 10 minutos
  sin uso.
- **LaMa**: unos segundos por texto en CPU.

## 15.9 Cuándo algo es un fallo del programa

Señales de que conviene mirar el código o los registros:

- una respuesta de la IA que el parser no puede interpretar y queda en el log;
- un `pages.json` que no se puede leer (el programa lo trata como vacío: **pierdes el estado de ese
  capítulo**, pero las imágenes siguen);
- un parche que no carga (404 en la consola del navegador);
- un `409 need_full` repetido al guardar píxeles;
- una página que no se puede abrir por un archivo faltante;
- un error de WebGL que deja el pincel en 2D (no es grave: hay fallback).

En esos casos, conserva `data/`, copia el mensaje de la consola y revisa el módulo que corresponda:
`server.py` para el almacenamiento, `llm.py` para la IA, `local_reader.py`/`ocr.py` para la lectura,
`cleaner.py`/`lama.py` para el borrado, `brushes.py` para los pinceles.

## 15.10 Resumen de límites conocidos

- El 10 % de las páginas necesita ajustar el orden de lectura a mano.
- El OCR puede leer mal: el original es editable y «Detectar sin traducir» permite revisarlo.
- En modo local no se detectan onomatopeyas salvo con SFX o Leer zona.
- La mezcla de color solo funciona en capas de píxeles.
- Los pinceles con motores especiales de Krita y algunos ajustes de Procreate se aproximan.
- El historial no se guarda entre sesiones.
- El programa no sincroniza entre computadores: `data/` es la verdad.
- El complemento de Krita (`krita_borrado_ia.zip`) es una pieza antigua que ya no forma parte del
  programa: el borrado con IA vive dentro del editor.
