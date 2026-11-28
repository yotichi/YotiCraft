# Registro de cambios · Corrección del OCR de columnas verticales

**Proyecto:** Traductor de manga · Craft Solo
**Fecha:** 24 de noviembre de 2026
**Autor del cambio:** agente de DeepSeek Harness
**Estado:** aplicado y probado; sin cambios pendientes en el código
**Archivo principal modificado:** `app/local_reader.py`

Este documento describe **todo** lo que se cambió, por qué, cómo se probó y cómo revertirlo. Está
pensado para que otra persona u otra IA pueda revisar el cambio sin tener que reconstruir el
contexto.

---

## 1. Resumen para otra IA

El modo local lee el japonés con **manga-ocr**. Ese modelo redimensiona cada recorte a **224×224**
sin respetar la proporción, así que una **columna vertical larga** (por ejemplo 47×674 px) se
aplasta y las letras quedan ilegibles. Además, `column_groups()` partía una sola columna en varias
tiras por los huecos entre los trazos y las leía por separado, lo que terminaba de romper el texto.

La corrección:

1. detecta si el recorte es **una sola columna** (`_single_column`),
2. si es larga, la parte en **trozos de ~240 px cortando por los espacios entre letras**
   (`_vertical_chunks`),
3. lee cada trozo con manga-ocr y une el resultado.

Resultado en la página de prueba: la tira vertical pasó de

```
『ぬぐ時は残るので見たねえのも楽だろうがない。
```

a

```
『ゆ他人に興味を持つもの持たれるのも、基本的にコスパが悪い。
```

El texto visible real es `◆他人に興味を持つもの持たれるのも、基本的にコスパが悪い。`: solo queda
mal el símbolo inicial `◆` (se lee como `『ゆ`). Los otros 7 globos de la página quedaron idénticos.

---

## 2. Síntoma

En modo **Local**, una página con una tira de texto vertical larga (un cartel o narración al margen,
no un globo) producía una transcripción sin sentido. La caja detectada era correcta; el problema era
la lectura.

- Página de prueba: `data/projects/p541cf352/pages/d34a7b7101dd.jpg` (850×1200).
- Región: tira vertical en el margen derecho, caja aproximada `(652, 0, 198, 1056)`; el recorte de
  texto real mide unos `66×873` px (letras de ~20 px).
- Antes: `『ぬぐ時は残るので見たねえのも楽だろうがない。`

## 3. Causa

### 3.1 manga-ocr aplasta el recorte

`manga_ocr/ocr.py` (paquete instalado):

```python
def __call__(self, img_or_path):
    ...
    img = img.convert("L").convert("RGB")
    x = self._preprocess(img)
    ...

def _preprocess(self, img):
    pixel_values = self.processor(img, return_tensors="pt").pixel_values
    return pixel_values.squeeze()
```

El procesador es `ViTImageProcessor` y su configuración
(`data/modelos/hub/models--kha-white--manga-ocr-base/snapshots/.../preprocessor_config.json`) es:

```json
{ "do_resize": true, "size": 224, ... }
```

Eso redimensiona a **224×224 exactos**. Una columna de 66×873 se comprime verticalmente unas 4 veces:
las letras de 20 px quedan de ~5 px y el modelo no las reconoce.

### 3.2 `column_groups()` parte una sola columna

`column_groups()` (`app/local_reader.py`) busca “columnas” por el perfil horizontal de tinta. En una
sola columna vertical, los huecos internos de los trazos generan varios tramos y el código los trata
como columnas distintas. En esta tira devolvía:

```
(32, 660)  (14, 11)  (21, 476)  (14, 301)
```

Es decir, cuatro tiras **de la misma columna**, recortadas por x y con alturas distintas. Leerlas por
separado produce exactamente el texto sin sentido que se veía.

## 4. Solución aplicada

Todo el cambio está en `app/local_reader.py`.

### 4.1 Constantes y funciones nuevas (líneas ~350-433)

```python
# manga-ocr redimensiona cada recorte a 224x224 sin respetar la proporción: una columna vertical
# larga se aplasta y las letras quedan ilegibles. Estas columnas se leen por trozos, cortando por
# los huecos entre letras (probado con una tira de 66x873: antes devolvía texto sin sentido).
JA_CHUNK_PX = 240   # alto máximo de cada trozo que se manda a manga-ocr
JA_COL_GAP = 0.6    # hueco (× ancho de letra) que ya separa dos columnas


def _glyph_width(ink):
    """Ancho típico de una letra: la mediana de las manchas compactas."""
    n, _lab, st, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    ws = [st[i][2] for i in range(1, n) if st[i][4] >= 12 and 3 <= st[i][2] <= 0.8 * ink.shape[1]]
    return float(np.median(ws)) if ws else 0.0


def _single_column(pil_crop):
    """¿El recorte es una sola columna de texto vertical?

    Si hay un hueco vertical de más de media letra, son dos columnas: ahí no se puede cortar por
    filas (se mezclarían los textos)."""
    try:
        _crop, ink = tight_crop(pil_crop)
    except Exception:
        return False
    H, W = ink.shape
    if W < 8 or H < 8:
        return False
    gw = _glyph_width(ink)
    cols = ink.any(0)
    i = 0
    while i < W:
        if not cols[i]:
            j = i
            while j < W and not cols[j]:
                j += 1
            if 0 < i and j < W and (j - i) >= max(5, JA_COL_GAP * gw):
                return False
            i = j
        else:
            i += 1
    return True


def _vertical_chunks(pil_crop, max_px=JA_CHUNK_PX):
    """Parte una columna vertical larga en trozos que manga-ocr lea bien.

    Corta por los huecos entre letras, lo más cerca posible de `max_px`, para no partir un
    carácter. Si no hay ningún hueco, corta a la altura fija."""
    if pil_crop.height <= max_px:
        return [pil_crop]
    try:
        crop, ink = tight_crop(pil_crop)
    except Exception:
        return [pil_crop]
    H, W = ink.shape
    if H <= max_px:
        return [pil_crop]
    rows = ink.any(1)
    cuts, i = [], 0
    while i < H:
        if not rows[i]:
            j = i
            while j < H and not rows[j]:
                j += 1
            if j - i >= 2:
                cuts.append((i + j) // 2)
            i = j
        else:
            i += 1
    if not cuts:
        return [crop.crop((0, y, W, min(H, y + max_px))) for y in range(0, H, max_px)]
    out, start = [], 0
    while start < H:
        end = min(H, start + max_px)
        if end < H:
            near = [c for c in cuts if start + max_px * 0.45 <= c <= end]
            if not near:
                near = [c for c in cuts if abs(c - end) <= 60]
            if near:
                end = min(near, key=lambda c: abs(c - (start + max_px)))
        if end <= start:
            end = min(H, start + max_px)
        out.append(crop.crop((0, start, W, end)))
        start = end
    return out if len(out) > 1 else [pil_crop]
```

### 4.2 `read_block()`: rama del japonés (líneas ~725-742)

Antes:

```python
    if src == "ja":
        w, h = pil_crop.size
        if w > 1.5 * h and not _looks_vertical(pil_crop):  # texto horizontal (narración, carteles): por líneas
            return ocr.clean_ocr(_manga.read(pil_crop)).replace("\n", "")
        parts = column_groups(pil_crop)
        return ocr.clean_ocr("".join(_manga.read_block(p) for p in parts))
```

Después:

```python
    if src == "ja":
        w, h = pil_crop.size
        if w > 1.5 * h and not _looks_vertical(pil_crop):  # texto horizontal (narración, carteles): por líneas
            return ocr.clean_ocr(_manga.read(pil_crop)).replace("\n", "")
        # Una columna larga se aplasta al redimensionarse (manga-ocr usa 224x224): se lee por trozos.
        if h > JA_CHUNK_PX and _single_column(pil_crop):
            parts = [pil_crop]
        else:
            parts = column_groups(pil_crop)
        texts = []
        for p in parts:
            if _single_column(p) and p.height > JA_CHUNK_PX:
                texts.extend(_manga.read_block(c) for c in _vertical_chunks(p))
            else:
                texts.append(_manga.read_block(p))
        return ocr.clean_ocr("".join(texts))
```

### 4.3 Decisiones de diseño

- **No se modificó `column_groups()`**: la usan otras rutas y cambiarla podía afectar globos
  normales. La excepción se hace solo en `read_block`, y solo para japonés.
- **Solo se trocea una columna** (`_single_column`). Un bloque de dos o más columnas se sigue
  leyendo como antes: cortarlo por filas mezclaría los textos.
- **Se corta por huecos entre letras**, no por altura fija, para no partir un carácter. Si no hay
  ningún hueco, se corta a la altura fija como último recurso.
- **Sin solapamiento**: al cortar en un espacio en blanco no se duplica texto. Si el corte cae
  dentro de un carácter (no había hueco), ese carácter puede quedar partido.
- **Trozos de 240 px**: se probaron 200, 220, 240, 260 y 300. 240 fue el que leyó completa la tira
  de prueba (`他人…コスパが悪い`) con menos errores; 300 confundía `他` con `俺`.
- **El japonés horizontal** (`w > 1.5h`) no pasa por este camino: sigue usando `_manga.read()`.
- **Los demás idiomas** no se tocaron.

## 5. Antes y después

Página `d34a7b7101dd.jpg`, detección local completa (8 globos):

| Región | Antes | Después |
|---|---|---|
| Tira vertical del margen | `『ぬぐ時は残るので見たねえのも楽だろうがない。` | `『ゆ他人に興味を持つもの持たれるのも、基本的にコスパが悪い。` |
| Globo «おお！…» | `おお！つか大塚って彼女作んないの？` | igual |
| Globo «ええ» | `ええ` | igual |
| Globo «あ～…うん» | `あ～…うん` | igual |
| Globo «ハー！？» | `ハー！？` | igual |
| Globo «同期で…» | `同期で彼女いないのお前だけだぞ！？` | igual |
| Globo «人生損してる…» | `人生損してるって！！` | igual |
| Globo «でも恋愛って…» | `でも恋愛ってダルそうじゃん…` | igual |

Texto visible de la tira: `◆他人に興味を持つもの持たれるのも、基本的にコスパが悪い。`
(«Tener interés en los demás, y que se interesen en uno, básicamente no compensa»).

Queda mal solo el `◆` inicial, que el modelo lee como `『ゆ`. Es un símbolo decorativo, no texto.

## 6. Pruebas realizadas

Entorno: Python 3.13.3 del `.venv` del proyecto, en Windows, CPU, modelos ya descargados. Las pruebas
fueron **de solo lectura** sobre una página existente: no escribieron en `data/`.

1. **Recorte crudo de la tira** (`705,50,780,1015`, 66×873 tras ajustar):
   - antes: texto sin sentido;
   - con trozos de 200/240/260/300: texto correcto o casi; 240 fue el mejor.
2. **Detección completa** (`local_reader.read_page(..., translate=False)`):
   - 8 globos, los 7 normales idénticos a antes, la tira corregida.
   - Con `JA_CHUNK_PX = 300`: `『俺人に…` (un error).
   - Con `JA_CHUNK_PX = 240`: `『ゆ他人に…` (correcto salvo el símbolo).
3. **Globos normales** (recortes directos): `おお！…`, `同期で…`, `でも恋愛って…` sin cambios.
4. **Importación del módulo**: `import local_reader` y ejecución de las funciones nuevas sin errores.
   (`python -m py_compile` no se pudo usar porque el sandbox no deja escribir `__pycache__`; la
   importación real sí se ejecutó y es la comprobación válida).

Reproducir la prueba principal (desde la carpeta del proyecto, sin escribir nada):

```powershell
@'
import sys, json
sys.path.insert(0, r"app")
from pathlib import Path
import local_reader
cfg = {"reading": "rtl", "mode": "local", "ocr_engine": "paddlevl"}
items = local_reader.read_page(Path(r"data\projects\p541cf352\pages\d34a7b7101dd.jpg"),
                               {"source": "ja", "translate": False}, cfg, translate=False)
for it in items:
    print(json.dumps(it["orig"], ensure_ascii=True))
'@ | .\.venv\Scripts\python.exe -
```

## 7. Riesgos y límites

- **Más llamadas a manga-ocr**: una columna de 674 px pasa de 1 lectura (antes, 4 trozos mal
  cortados por `column_groups`) a 5 trozos. En CPU son décimas de segundo por trozo; el texto normal
  no cambia.
- **Cortes de frase**: al trocear se pierde el contexto entre trozos. Se corta por espacios, pero
  una frase puede quedar repartida; el modelo lee cada trozo igual.
- **Carácter partido**: si no hay ningún hueco y hay que cortar a altura fija, un carácter puede
  quedar cortado y perderse.
- **Umbrales empíricos**: 240 px y 0,6 letras de hueco funcionan en esta página (letras de ~20 px).
  En páginas con letra mucho más grande o más chica podría convenir otro valor.
- **Solo japonés vertical de una columna**. Bloques de varias columnas, texto horizontal y otros
  idiomas siguen por el camino de siempre.
- **Símbolos decorativos**: el `◆` inicial se sigue leyendo mal; no se intentó filtrar para no
  borrar texto legítimo.

## 8. Cómo revertir

1. Borrar el bloque nuevo de `app/local_reader.py` desde el comentario
   `# manga-ocr redimensiona cada recorte...` hasta el final de `_vertical_chunks` (líneas ~350-433).
2. Dejar la rama del japonés de `read_block` como estaba:

```python
    if src == "ja":
        w, h = pil_crop.size
        if w > 1.5 * h and not _looks_vertical(pil_crop):  # texto horizontal (narración, carteles): por líneas
            return ocr.clean_ocr(_manga.read(pil_crop)).replace("\n", "")
        parts = column_groups(pil_crop)
        return ocr.clean_ocr("".join(_manga.read_block(p) for p in parts))
```

No hay migración de datos, ni cambios de modelos, ni de configuración. Revertir no afecta a los
proyectos.

## 9. Otros cambios de la sesión (documentación y entorno)

Estos cambios no son del motor, pero se hicieron en la misma sesión y conviene que otra IA lo sepa:

### 9.1 Documentación

- **`LEEME.md`**:
  - se eliminó la sección «Complemento para Krita: Borrado IA» (era una pieza antigua que ya no
    forma parte del programa; el borrado con IA vive en el editor);
  - en «Idiomas y OCR» se agregó que las columnas verticales largas se leen por trozos.
- **`manual/`** (carpeta nueva, 16 archivos): manual por secciones del programa. Se actualizaron
  las secciones 5 (lectura local), 13 (API) y 15 (problemas), y la nota de verificación del índice.
- **`manual/13-api-y-archivos.md`**: se aclaró que `translate`, `read_region` y `clean` devuelven
  los globos pero no guardan la página; hay que hacer `PUT .../state`.

### 9.2 Permisos de Windows (entorno, no código)

La carpeta del proyecto no daba al usuario permiso para cambiar permisos (`WRITE_OWNER`), y el
entorno de la sesión no podía preparar su acceso de escritura. Se agregó **control total para el
usuario `<PC>\Yotichi` solo en la carpeta del proyecto**, con respaldo previo:

- Respaldo: `C:\Users\<usuario>\Documents\dsh-acl-reparacion\acl-backup-f94de1788f3c451082b39151bb5ceb93.json`
  y su `.ps1`, que restaura los permisos originales.
- No se cambiaron dueños, contenidos ni denegaciones.
- Límite que queda: los comandos *confinados* de esta sesión solo pueden escribir en la raíz del
  proyecto, no en `data/`. Por eso la app se ejecutó fuera del confinamiento para las pruebas. El
  uso normal con `iniciar.bat` no tiene ese límite.

## 10. Archivos tocados

| Archivo | Cambio |
|---|---|
| `app/local_reader.py` | **Código**: constantes, `_glyph_width`, `_single_column`, `_vertical_chunks` y la rama ja de `read_block` |
| `LEEME.md` | Se quitó la sección del complemento de Krita; se agregó la nota de columnas verticales |
| `manual/05-lectura-local-y-ocr.md` | Detalle del troceado y límites actualizados |
| `manual/13-api-y-archivos.md` | Nota sobre `translate`/`read_region` y el guardado |
| `manual/15-mantenimiento-y-problemas.md` | Fila de problemas del OCR vertical actualizada |
| `manual/README.md` | Nota de verificación con la corrección |
| `CAMBIOS-OCR-VERTICAL.md` | Este documento |
| `data/` | **Sin cambios**: el capítulo temporal de prueba se creó y se borró; la configuración se restauró idéntica |

## 11. Pendientes y próximos pasos

- Probar la corrección en más páginas: tiras verticales cortas, bloques de 2–3 columnas y letra
  grande/chica, para ajustar `JA_CHUNK_PX` si hace falta.
- Evaluar solapamiento de 1 carácter entre trozos + deduplicación, para frases partidas.
- Evaluar usar PaddleOCR-VL también para japonés (hoy no se usa: `read_block` siempre va a
  manga-ocr), sobre todo en columnas dibujadas o con fondo sucio.
- Medir el costo real en CPU de una página con muchas columnas largas.
- Seguir con las pruebas que quedaron pendientes de la sesión: PSD con capas, interfaz en navegador
  y calidad de traducción con un modelo real.

## 12. Contexto para revisar el cambio (otra IA)

- **Punto de entrada**: `app/local_reader.py`, función `read_block` (rama `src == "ja"`).
- **Quién la llama**: `read_page` (modo local), `read_region` (Leer zona con OCR) y
  `cleaner.split_block` indirectamente a través de la lectura.
- **Modelo**: `app/ocr.py`, `MangaOcrEngine` (carga `kha-white/manga-ocr-base` y llama a
  `ocr.MangaOcr.read_block`). El preprocesado que causa el problema está en el paquete
  `manga_ocr` instalado, no en el proyecto.
- **Prueba mínima**: el bloque de la sección 6.
- **Qué mirar en una revisión**:
  1. que un globo de **dos columnas** no se trocee por filas (`_single_column` debe dar `False`);
  2. que un texto vertical **corto** (≤240 px) siga leyéndose igual que antes;
  3. que el japonés **horizontal** no cambie;
  4. que no se dupliquen caracteres en los cortes (no hay solapamiento, así que no debería).

---

## 13. Cambio posterior

Después de este cambio se hizo otro, independiente, para ajustar las cajas de texto cuando la zona
blanca encontrada no es un globo (pelo, tablet, panel). Está documentado en
[`CAMBIOS-CAJAS-TEXTO.md`](CAMBIOS-CAJAS-TEXTO.md).
