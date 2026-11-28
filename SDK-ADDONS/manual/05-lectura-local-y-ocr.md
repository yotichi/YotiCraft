# 5. Lectura local y OCR

## 5.1 Qué hace el modo local

El modo local separa dos tareas que en modo imagen hace la IA:

1. **Encontrar** las regiones de texto y **leerlas** en tu PC (`local_reader.py` + `ocr.py`).
2. **Traducir** solo el texto (`llm.translate_blocks` o Google).

Ventajas: las cajas son exactas, no se gasta cuota de imagen y se pueden revisar los originales
antes de traducir. Límite: el detector está entrenado para texto dentro de globos; las
onomatopeyas y el texto sobre el dibujo se escapan salvo que marques **SFX** o uses **Leer zona**.

## 5.2 Los dos detectores

**1. `TextDetector`** (`local_reader.py:26`), basado en *comic-text-detector*:

- descarga el modelo completo (95 MB) y lo **recorta** con `onnx.utils.extract_model` a la salida
  `blk` (bloques de texto). La máscara de texto del modelo original usa una operación >100 veces
  más lenta en `onnxruntime`.
- Redimensiona la página a 1024 px de lado mayor, la mete en un lienzo de 1024×1024 relleno de gris
  114 y normaliza a 0–1.
- La confianza de cada bloque es `blk[:,4] * max(clases)`; el valor por defecto del detector es
  0,4, pero `read_page` le pasa umbrales más bajos (0,18 o 0,08 según el idioma) y después filtra
  los dudosos. Aplica NMS 0,35.
- Devuelve cajas en píxeles de la página y descarta las que están casi enteras dentro de otra
  (`drop_contained`, 80 %).

**2. `BubbleDetector`** (`local_reader.py:108`), basado en *comic-text-and-bubble-detector*
(RT-DETR-v2, ~11 000 páginas de manga, webtoon, manhua y cómic):

- Redimensiona a 640×640 y pide las cajas con el tamaño original.
- Clases: **0 = globo**, **1 = texto dentro de un globo**, **2 = texto fuera**.
- Confianza 0,40.
- Devuelve `(textos, globos)`.

El detector nuevo **manda**: sus bloques de texto se usan, y del detector viejo se agregan solo los
que el nuevo no encontró (sin pisar ninguno, `merge_detections`). Si el nuevo falla (descarga,
internet), se reintenta a los 10 minutos y mientras tanto se usa solo el viejo.

## 5.3 Qué bloques se aceptan

No todo lo que devuelve el detector es texto. `read_page` aplica varios filtros:

- **Umbral de confianza según el idioma**: 0,18 para japonés/chino/coreano (texto blanco sobre
  negro, letra grande, globos chicos) y 0,08 para otros idiomas escritos sobre el dibujo.
- **Bloques dudosos** (`_confident`): se aceptan solo si no pisan a uno seguro, no son diminutos y
  no parecen dibujo.
- **Dibujo** (`_line_art`): si más del 60 % de la tinta son trazos largos y finos (pelo, rayas), se
  descarta.
- **Dudosos leídos**: si un bloque de baja confianza se lee y no parece texto de verdad
  (`_real_words`: al menos una palabra de 3 letras y ≥70 % de letras), se descarta.
- **Duplicados**: dos cajas que se pisan en más del 70 % (`_drop_dupes`).

## 5.4 Orden de lectura

El orden no es simplemente «de arriba abajo»: en manga hay que respetar las viñetas.

`find_panels` (`local_reader.py:195`):

1. Achica la página a 1000 px y toma el blanco (≥200).
2. Rellena desde el borde con `floodFill`: los márgenes y los espacios entre viñetas se unen.
3. Lo que queda encerrado son las viñetas (componentes conexas de área ≥1,5 %).

`order_panels` ordena las viñetas recursivamente: corta por filas donde ninguna viñeta cruza y,
dentro de cada fila, de derecha a izquierda (manga) o al revés; si no se pueden separar (viñetas
inclinadas), usa un criterio diagonal.

`reading_order` (`local_reader.py:232`):

- asigna cada texto a la viñeta con más superficie (o a la más cercana si cae afuera);
- dentro de la viñeta, ordena por franjas de un tercio de su alto y, en cada franja, de derecha a
  izquierda o al revés;
- si no hay imagen o falla, cae a franjas de un quinto de la página.

El comentario del código es explícito: probado con capítulos corregidos a mano, **90 % de las
páginas quedan perfectas** (antes 74 %). El 10 % restante se corrige moviendo el orden en el editor
(los números).

## 5.5 Separar globos pegados

Un mismo bloque del detector puede contener el texto de varios globos pegados. `split_block`
(`local_reader.py:441`) solo actúa en idiomas CJK (texto vertical):

- obtiene la máscara del globo (`cleaner._clean_bubble`);
- mide las columnas de tinta y su ancho típico (`c`);
- corta cuando el hueco entre columnas es mayor que 1,1 letras **o** cuando el contorno del globo se
  mete entre ellas (un «cuello»);
- dentro de cada grupo, separa partes de arriba/abajo si hay una franja vacía de más de una letra
  (`_stacked_parts`);
- si el texto es horizontal (columnas anchas), no toca nada.

Para texto vertical de muchas columnas, `column_groups` (`local_reader.py:310`) agrupa columnas de
ancho parecido y las lee de derecha a izquierda, para que un «おっ。」 gigante no se mezcle con las
columnas de letra chica del mismo globo.

## 5.6 Leer solo el texto del globo

Antes de pasar el recorte al OCR, `read_page` llama a `cleaner.bubble_text` (`cleaner.py:475`). Si
la caja está dentro de un globo:

- devuelve un recorte con **solo el texto, sobre blanco**, sin el borde del globo ni el dibujo de
  afuera;
- devuelve también el **id del globo**; si otro bloque del mismo globo ya se leyó, se salta
  (`seen`), así el mismo globo no sale dos veces.

Si el texto está sobre el dibujo, se recorta con un margen del 4 % y se lee tal cual (con la
limpieza de `clean_for_ocr`).

## 5.7 Los lectores

### Japonés: manga-ocr

`MangaOcrEngine` (`ocr.py:127`):

- Usa la caché de Hugging Face en `data/modelos/hub`; si el modelo ya está en disco, lo abre sin
  consultar internet (`local_files_only`). En Linux con arranque dual activa `HF_HUB_OFFLINE=1`.
- Prepara el recorte (`prep_for_ocr`): invierte si el texto es claro sobre oscuro, agranda si tiene
  menos de 48 px de alto y agrega un borde blanco.
- **Texto horizontal**: separa las líneas (`segment_lines`) y lee una por una, que es como mejor
  funciona.
- **Texto vertical**: lee el bloque entero, por grupos de columnas. Si la columna es muy larga
  (más de ~240 px), la parte en trozos por los huecos entre letras y los lee por separado
  (`_vertical_chunks`, ver 5.10).

### Otros idiomas: el lector elegido

`read_block` (`local_reader.py:639`):

- **CJK** (chino simplificado/tradicional, coreano): no pone espacios entre renglones (el coreano
  sí los conserva).
- **Resto**: comprueba el sentido de lectura, y si el lector es PaddleOCR-VL usa su camino propio.
- Con **RapidOCR**: lee el recorte original y el recorte limpio (`clean_for_ocr`), y se queda con la
  lectura de mayor puntuación. Así el texto sobre líneas de velocidad o trama no se rompe.
- Con **OCR de Windows**: no hay puntuación de confianza, así que solo usa el recorte limpio si se
  quitó más del 40 % de la tinta (casi todo era dibujo).
- **Bloques lado a lado** (`side_blocks`): si un globo tiene dos bloques de texto a la misma altura
  (por ejemplo «IT'S NOA ♡» y «WELCOME BACK, MASTER.»), se leen por separado para que el OCR no
  mezcle sus líneas; se devuelven en orden de lectura.

### OCR de Windows

`WindowsOcrEngine` (`ocr.py:225`):

- Usa `Windows.Media.Ocr` a través de `winrt`; necesita el paquete de idioma instalado en Windows.
- `installed_tags()` lista los idiomas disponibles; `pick_tag` elige el más parecido según
  `WIN_LANG_PREFS` (por ejemplo `es-MX` antes que `es`).
- Si falta el paquete, el error explica cómo instalarlo y da el comando
  `Add-WindowsCapability -Online -Name "Language.OCR~~~<cultura>~0.0.1.0"`.
- Prepara la imagen: invierte si hace falta, agranda si tiene menos de 80 px, agrega un margen
  blanco del 25 % y limita al tamaño máximo del motor.
- Windows separa cada carácter CJK con espacios: se quitan.

### RapidOCR

`RapidOcrEngine` (`ocr.py:364`) usa los modelos **PP-OCRv5** en ONNX, uno por alfabeto:

| Grupo | Idiomas |
|---|---|
| `ch` | chino simplificado y tradicional |
| `korean` | coreano |
| `en` | inglés |
| `latin` | español, portugués, francés, alemán, italiano, bosnio, checo, croata, danés, eslovaco, esloveno, finés, húngaro, neerlandés, noruego, polaco, rumano, serbio latino, sueco, turco |
| `eslav` | ruso |
| `cyrillic` | búlgaro, serbio cirílico |
| `el` | griego |
| `arabic` | árabe |

- Cada modelo se descarga con su SHA-256 a `data/modelos/rapidocr/` desde la lista que trae la
  propia librería (`default_models.yaml`).
- Para texto vertical CJK, si la mayoría de las cajas son más altas que anchas, lee las columnas
  girándolas y las ordena de derecha a izquierda.
- Agrupa palabras en líneas por solapamiento vertical y lee cada línea entera.
- En coreano, si el modelo se comió los espacios, vuelve a leer palabra por palabra.
- Descarta restos del dibujo leídos como letras sueltas («B», «MK», «'») cuando hay líneas seguras.
- Corrige homóglifos: en una línea casi toda cirílica o griega, las palabras escritas con letras
  latinas de forma idéntica se pasan al alfabeto de la línea («HAM НАДО» → «НАМ НАДО»).

### PaddleOCR-VL (opcional, el más preciso)

`PaddleVlEngine` (`ocr.py:550`) es un modelo de visión de 0,9B (Apache-2.0) que corre con
**llama.cpp**:

- Se descarga a `data/modelos/paddleocr-vl/` (~1,9 GB: modelo GGUF + `mmproj` + `llama-server`).
  En Windows usa la versión **Vulkan** (tarjeta gráfica AMD, NVIDIA o Intel); si no puede, el
  procesador.
- Arranca un `llama-server` **solo en 127.0.0.1**, en un puerto libre, con `--temp 0`, contexto
  4096 y una sola ranura. Espera hasta 4 minutos a que responda `/health`.
- En Windows lo mete en un *job object* que lo cierra si el programa se cierra de golpe; en Linux
  usa `PR_SET_PDEATHSIG`. Tras **10 minutos sin usarlo** se cierra para liberar la tarjeta.
- Lee cada recorte con el prompt `OCR:` y devuelve el texto; si el recorte es muy chico lo agranda
  a 32 px. Elimina líneas repetidas en bucle (`_drop_loops`).
- Cuando hay bloques lado a lado, `_read_vl` compara la lectura entera con las lecturas por partes y
  solo las usa si cada parte repite palabras de la lectura entera (así no inventa texto en un borde
  vacío).

Se elige en **Configuración → Lector de texto**:

- `auto`: RapidOCR si ya está su modelo; si no, el de Windows.
- `rapid`: siempre RapidOCR.
- `windows`: siempre el OCR de Windows.
- `paddlevl_zone`: PaddleOCR-VL solo en «Leer zona».
- `paddlevl`: siempre PaddleOCR-VL.

El japonés **siempre** lo lee manga-ocr.

## 5.8 Limpiar el recorte antes de leer

`clean_for_ocr` (`ocr.py:956`) quita lo que no es letra:

- calcula el alto de letra con la mediana de las manchas compactas, pesada por su tinta;
- estima el grosor del trazo con la transformada de distancia;
- elimina puntitos de trama, rayas finas y bordes del globo;
- si una raya toca letras, intenta **rescatar** las letras abriendo la máscara con un kernel del
  grosor del trazo;
- conserva solo el grupo de letras cercano al texto y descarta montoncitos sueltos en las esquinas.

Sin esto, un texto sobre líneas de enfoque se leía como «IT FEELS 30 GOOD. 5 / \».

## 5.9 Onomatopeyas en modo local

El detector no las busca. Hay tres caminos:

1. **Casilla SFX**: después de leer los globos, se manda la página a la IA solo para encontrar
   onomatopeyas (`llm.find_sfx`). Las que se superponen a un globo ya leído se descartan.
2. **Leer zona**: encierras la onomatopeya y se lee/traduce con IA u OCR.
3. **Heurística del japonés**: un bloque fuera de globo, corto (1–8 caracteres) y solo de katakana,
   alargues y signos (`_SFX_RE`) se marca como `sfx`; si la casilla SFX está apagada, se omite.

En obras que no son japonesas, si el OCR encuentra caracteres CJK (el logo o la onomatopeya
original), también se trata como SFX y se omite si la casilla está apagada.

## 5.10 Límites conocidos

- **Texto vertical que no es japonés**: el OCR de Windows lee mal las columnas; conviene «IA con
  imagen» o PaddleOCR-VL. En Linux, RapidOCR sí lee columnas verticales de chino.
- **Columnas verticales largas en japonés**: manga-ocr aplasta la columna entera al redimensionarla
  a 224×224. El programa la parte en trozos de ~240 px por los huecos entre letras (sección 5.7);
  aun así puede confundir un carácter o leer el ◆ inicial como otra cosa. Corregilo en el original.
- **El japonés siempre lo lee manga-ocr**: PaddleOCR-VL no se usa para japonés, aunque podría leer
  mejor algunas columnas dibujadas o de letra chica.
- **Idiomas sin modelo**: el programa avisa qué falta y ofrece instalarlo (sección 5.11).
- **Globos vacíos o muy decorados**: el detector puede no verlos; se agregan con Leer zona.
- **Orden de lectura**: el 10 % de las páginas necesita ajuste manual.
- **OCR**: siempre puede leer mal; por eso el original es editable y «Detectar sin traducir» existe.

## 5.11 Instalar lectores

**Windows** (OCR de Windows): se instala desde el PC, porque Windows pide permiso de
administrador. El programa abre PowerShell con `Start-Process -Verb RunAs` y ejecuta
`Add-WindowsCapability`. También se puede hacer a mano en Configuración → Hora e idioma → Idioma.

**RapidOCR** (Linux siempre; Windows opcional): descarga el modelo del alfabeto a
`data/modelos/rapidocr` desde el botón **Instalar** de **Ayuda → Idiomas y OCR**. No pide
contraseña y se puede hacer desde la tablet.

**PaddleOCR-VL**: descarga ~1,9 GB desde Configuración; muestra una barra de progreso y se puede
seguir desde la interfaz.

Siguiente: [Borrado del texto](06-borrado-del-texto.md).
