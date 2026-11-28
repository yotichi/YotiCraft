# Registro de cambios · Filtro de detección (números, créditos, marcas de agua, teasers y fichas)

**Proyecto:** Traductor de manga · Craft Solo
**Fecha:** 24 de noviembre de 2026
**Autor del cambio:** agente de DeepSeek Harness
**Estado:** aplicado y probado
**Archivos modificados:** `app/server.py`, `app/static/index.html`, `app/static/app.js`
**Datos modificados:** capítulo 21 (`data/projects/pcd16507e`), 159 → 143 textos

Este documento describe el tercer cambio de la sesión. Los otros dos están en
[`CAMBIOS-OCR-VERTICAL.md`](CAMBIOS-OCR-VERTICAL.md) y
[`CAMBIOS-CAJAS-TEXTO.md`](CAMBIOS-CAJAS-TEXTO.md).

---

## 1. Resumen para otra IA

El usuario tenía que borrar a mano, después de cada detección, textos que no son diálogo:

- **números de página** (`218`, `221`, `410`, `2/14/`, horas);
- **créditos, promociones y marcas de agua** (texto vertical al margen: «★…応援のお便り…集英社 週刊ヤングジャンプ», `DL-Raw.Se`);
- **fichas de personaje** (nombre y edad: `大塚理人（18）`).

Se añadieron **cuatro opciones** en ⚙ Configuración → «Qué no detectar», activadas por defecto, y un
filtro en el servidor (`_skip_detected` / `_drop_nontext`) que se aplica al detectar en modo local,
en modo IA y en «Traducir todo».

En el capítulo 21 quitó **16 textos en total** (4 números, 1 crédito, 1 ficha, 4 marcas de agua,
2 teasers, 1 avance del pie, 2 descripciones de ficha y la insignia mal leída) y en los capítulos
1, 2, 6 y 18 **no quitó ninguno** de los textos que el usuario había conservado, incluidas frases de
diálogo que contienen «作者» (autor), «発売» (a la venta), `@`, `☆`.

## 2. Qué se midió antes de decidir

Se escanearon los textos del capítulo 21 (recién detectado) y de cuatro capítulos ya corregidos a
mano, con estos patrones:

| Patrón | Capítulo 21 | Capítulos 1, 2, 6, 18 (final) |
|---|---|---|
| Solo números | 4 | **0** |
| Palabras de crédito | 2 | 6 (todas diálogo real) |
| Nombre + edad `（18）` | 1 | 1 (`２７歳`, que no es ficha) |

Los 6 textos de crédito que quedaron en los capítulos corregidos eran diálogo normal:

- `作者鬼！！`
- `それより明日ゲルダの発売日…７００円…`
- `のあ子 @noako*chang`
- `当社のゲームのファンアートだよ☆`
- `同じ作者の別のも買おう…`
- `データ書き出し忘れ…編集履歴…`

Por eso el filtro de créditos **no** se basa en una sola palabra: pide varias señales a la vez.

## 3. Las reglas

### 3.1 Números sueltos (`skip_numbers`, por defecto **sí**)

Se descarta si el texto, sin espacios, está formado solo por dígitos (árabes o de ancho completo),
puntos, barras, dos puntos o guiones, tiene como máximo 12 caracteres y contiene algún dígito.

```python
_NUM_ONLY = re.compile(r"^[\s\d０-９:：./／\-–—]+$")
```

Quita `２１８`, `２２１`, `４１０`, `２／１４／`, `12:30`. No quita `２７歳` (tiene un kanji).

### 3.2 Créditos, promociones y marcas de agua (`skip_credits`, por defecto **sí**)

El texto se normaliza con `unicodedata.normalize("NFKC", ...)` antes de comparar. Esto es clave: el
OCR devuelve a menudo letras de **ancho completo** (`ＤＬ－Ｒａｗ．Ｓｅ`), que no coincidían con las
palabras en ASCII y por eso la primera versión no las quitaba.

Cuenta señales:

- palabras japonesas: `週刊`, `集英社`, `ヤングジャンプ`, `応援`, `お便り`, `あて先`, `編集`,
  `発売`, `大好評`, `コミックス`, `作者`, `連載`;
- `http`, `www.`, `dl-raw`, `★`, `☆`, `@`;
- palabras latinas completas `raw`, `scan`, `translate`, `proofread` (con `\b`, para que `draw`
  no cuente).

Solo descarta si hay **2 señales o más** y además el texto está:

- cerca de un borde (6 % del ancho/alto de la página), o
- en vertical (`alto > 2,2 × ancho`), o
- es largo (60 caracteres o más).

Así, `発売` o `作者` solos no disparan nada; `★…応援…お便り…あて先…集英社…週刊…` sí.
`DL-Raw.Se` suma `dl-raw` + `raw` y está en el borde.

Además, dentro de la misma opción:

- **Marca de agua**: texto de hasta 24 caracteres, con 2 o más letras latinas y **sin** kana/kanji,
  que tenga punto, guion, `!` o `…`, y esté en el borde o en un margen fino (alto ≤ 6 % o ancho
  ≤ 12 %). Quita `ＤＬ－Ｒａｗ．Ｓｅ`, `Ｒａｖ！Ｓｅ`, `Ｍ…Ｓｅ`; no quita `BAM` (sin puntuación).
- **Teaser/promoción**: si contiene `課金`, `スネ`, `次回`, `予告`, `お楽しみ`, `好評`, `※`, `◆`,
  `★`, `☆`, `あとがき` o `次号`, está en el margen (10 %) y es corto (alto ≤ 8 % o ancho ≤ 10 %).
  Quita `◆気づかないとスネます。` y `のあ先輩、課金厨。`; no quita `やっぱり、` ni
  `といっても、`.

### 3.3 Fichas de personaje (`skip_profiles`, por defecto **sí**)

Descarta un texto de hasta 18 caracteres que sea exactamente un nombre seguido de la edad entre
paréntesis:

```python
_PROFILE_NAME = re.compile(r"^[^\n]{1,12}[（(]\s*\d{1,2}\s*[)）]\s*$")
```

Quita `大塚理人（18）`, `早乙女望愛（27）`. **No** quita `２７歳` (no tiene nombre) ni un diálogo
con paréntesis.

Además, si la ficha está al margen, quita **la descripción pegada** al nombre/edad
(`_profile_companions`): un texto de 6 caracteres o más, en vertical, con el mismo margen, que
empieza o termina a menos de 12 px (o 0,4 × su alto) del nombre y comparte al menos la mitad del
ancho. Así desaparece también `ゲーム開発会社のモデラー、一人の時期が好き。箸枯少なめ。`.

El nombre puede venir con un salto de línea (`早乙女望愛\n（27）`): el patrón lo acepta.

**Descripción huérfana**: a veces el detector **no ve el nombre** (va dentro de una insignia negra
con el retrato). En ese caso la descripción se reconoce sola: 20 caracteres o más, una palabra de
oficio (`モデラー`, `アートディレクター`, `デザイナー`, `ディレクター`, `ゲーム会社`, `勤務`,
`職業`, `バリキャリ`, `一人の時期`, `基礎がたし`, `箸枯`), en vertical, estrecha (≤ 10 % del ancho)
y al margen. Eso cubre `ゲーム研究会のアートディレクター。無料バリキャリＯＬ、基礎がたし…`.

**Insignia mal leída**: el OCR de la insignia puede leer el nombre como cualquier cosa. En el
capítulo 21 leyó `いや早乙女望星！！` en vez de `早乙女望愛（27）`. Por eso, cuando se reconoce la
**descripción**, también se quita la caja vertical pegada arriba/abajo (la insignia), aunque su texto
no parezca un nombre (`_profile_name_companions`).

### 3.4 Marcas de agua repetidas (`skip_repeated`, por defecto **sí**)

La señal general **no es el color**: una marca de agua se repite en la **misma esquina o margen**,
con un tamaño parecido, en **3 páginas o más**. Eso funciona en capítulos en blanco y negro, a color,
en otro idioma, con otra tipografía y en otra serie.

`_repeated_bubbles` agrupa los textos que:

- están en un borde o margen (12 % del ancho, 8 % del alto),
- son chicos (≤ 45 % del ancho y ≤ 18 % del alto),
- no son solo números de página,
- y se repiten en **3 páginas distintas**:
  - con el **mismo texto normalizado** y la misma posición/tamaño, o
  - si son **latinos** (sin kana/kanji), solo con la misma posición/tamaño; así caen las variantes
    de OCR como `ＤＬ－Ｒａｗ．Ｓｅ`, `Ｒａｖ！Ｓｅ` o `Ｍ…Ｓｅ`.

Se excluyen los textos japoneses cortos que terminan en `、。…！？` (posibles fragmentos de
diálogo) y los números sueltos. No se usa el color, así que **no daña páginas a color ni letras de
color**.

Se aplica al usar los botones de limpieza (la página compara con las demás; «todas» recorre el
capítulo). Al detectar una sola página no hay contexto de repetición; por eso la marca se quita al
limpiar, no en el instante de detectar.

**La regla de color quedó descartada**: se probó, pero podía quitar letras/SFX de color en páginas
en blanco y negro y no es general para capítulos a color. Está apagada (`skip_colored: false`) y ya
no aparece en Configuración.

En una página con marca quitó **1** de 11 textos (la marca) y dejó los 10 diálogos; en cajas
normales dio `False`.

## 4. Dónde se aplica

### 4.1 Servidor

- `default_config()`: agrega `skip_numbers: True`, `skip_credits: True`, `skip_profiles: True`.
- `_skip_detected(item, cfg, W, H)`: decide si un texto se descarta.
- `_drop_nontext(items, cfg, W, H)`: filtra la lista.
- `POST /api/pages/<id>/translate`: filtra después de detectar/leer y antes de traducir. Si no
  queda nada, devuelve `bubbles: []` con un aviso («todo era números, créditos o fichas»).
- `POST /api/translate_batch`: filtra cada página después de leerla.
- **No** se aplica en «Leer zona» (`read_region`): el usuario eligió esa zona a mano.

### 4.2 Interfaz

En ⚙ Configuración, después de «Instrucciones extra», hay una sección **«Qué no detectar»** con
cuatro casillas:

- Números sueltos (páginas, horas, fechas)
- Créditos, promociones y marcas de agua
- Fichas de personaje (nombre y edad)
- Marcas de agua repetidas en varias páginas

Se guardan en `data/config.json` (`skip_numbers`, `skip_credits`, `skip_profiles`,
`skip_repeated`) y se leen al abrir Configuración (`openSettings`) y al guardar (`#cfgSave`).
`skip_colored` quedó apagado y ya no se muestra.

### 4.3 Botones para páginas ya detectadas

El filtro automático actúa al detectar; para limpiar páginas que ya tienen textos se agregaron dos
botones, en **Propiedades de la página** y en **Herramientas**:

- **«Números, créditos y repetidos de esta página»** → `POST /api/pages/<id>/clean_detected`
  (`{"profiles": false}`). Quita de esa página los números, créditos y marcas repetidas ya
  detectados y sus parches.
- **«Números, créditos, fichas y marcas repetidas»** → `POST /api/clean_detected`
  (`{"profiles": true}`). Recorre todas las páginas del capítulo y quita números, créditos, fichas,
  sus descripciones y las marcas repetidas en 3 páginas o más.

Los dos guardan antes el estado actual, borran los parches que quedan sin uso y dejan un paso de
historial en la página actual. No vuelven a leer la imagen ni llaman a la IA. «Leer zona» no se
toca.

*(captura no incluida en el repositorio)*

## 5. Pruebas

### 5.1 Capítulo 21

Antes: 159 textos. La secuencia completa:

1. filtro inicial: **6 menos** (4 números, 1 crédito, 1 ficha) → **153**;
2. descripción de la ficha de 大塚, que había quedado suelta → **152**;
3. al corregir las marcas de agua y los teasers (normalización NFKC), la limpieza quitó **7 más en
   6 páginas** → **145**;
4. descripción huérfana de 早乙女望愛 → **144 textos y 144 parches**;
5. la regla de color, mal calibrada, quitó **4 textos reales** que se apoyan sobre la marca
   (`イッ`, `やっぱり、`, `い`, `といっても、`) → **140**. Se corrigió el umbral (los textos tienen
   4–8 % de píxeles oscuros; la marca, 0 %) y se restauraron los 4 → **144**;
6. la insignia de 早乙女 se había quedado: el OCR la leyó como `いや早乙女望星！！`, no como nombre
   y edad. Al emparejarla con su descripción se quitó → **143 textos y 143 parches**.

| Texto quitado | Tipo |
|---|---|
| `４１０`, `２１８`, `２／１４／`, `２２１` | números de página |
| `★あきやまえんま…応援のお便り…あて先…集英社…週刊ヤングジャンプ…` | crédito vertical al margen |
| `大塚理人（１８）` | ficha (nombre y edad) |
| `ゲーム開発会社のモデラー、一人の時期が好き。箸枯少なめ。` | descripción de la ficha (suelta) |
| `ＤＬ－Ｒａｗ．Ｓｅ` (×2), `Ｒａｖ！Ｓｅ`, `Ｍ…Ｓｅ` | marcas de agua (ancho completo) |
| `◆気づかないとスネます。`, `のあ先輩、課金厨。` | teasers/promociones al margen |
| `？…かよ色だよ！！…☆…` | avance/teaser al pie |
| `ゲーム研究会のアートディレクター。…` | descripción de la ficha de 早乙女 (suelta) |
| `いや早乙女望星！！` (en la insignia) | insignia de la ficha, mal leída por el OCR, emparejada con su descripción |

**Restaurados** (no debían quitarse): `イッ`, `やっぱり、`, `い`, `といっても、`.

### 5.2 Capítulos ya corregidos

Con los cuatro filtros activados, sobre los textos finales de los capítulos 1, 2, 6 y 18:

| Capítulo | Textos | Quitados |
|---|---|---|
| 1 | 275 | **0** |
| 2 | 197 | **0** |
| 6 | 144 | **0** |
| 18 | 120 | **0** |

### 5.3 Casos sueltos

| Texto | ¿Se quita? | Por qué |
|---|---|---|
| `２１８` | Sí | número |
| `作者鬼！！` | No | una sola señal, sin borde ni vertical |
| `それより…発売日…７００円…` | No | una sola señal |
| `のあ子 @noako*chang` | No | una sola señal (`@`) |
| `当社の…ファンアートだよ☆` | No | una sola señal |
| `★…応援…お便り…あて先…集英社…週刊…` | Sí | 5 señales + vertical |
| `DL-Raw.Se` | Sí | `dl-raw` + `raw` + borde |
| `ＤＬ－Ｒａｗ．Ｓｅ` | Sí | se normaliza a `DL-Raw.Se` (NFKC) |
| `Ｒａｖ！Ｓｅ` / `Ｍ…Ｓｅ` | Sí | letras latinas + puntuación + borde |
| `◆気づかないとスネます。` | Sí | teaser `スネ` + margen + corto |
| `のあ先輩、課金厨。` | Sí | teaser `課金` + margen + vertical |
| `やっぱり、` / `といっても、` | No | no son crédito ni teaser |
| `２７歳` | No | no es «nombre (edad)» |
| `大塚理人（１８）` | Sí (si fichas está activado) | nombre + edad |
| `早乙女望愛\n（２７）` | Sí | nombre + edad con salto de línea |
| `ゲーム研究会のアートディレクター。…` | Sí | descripción huérfana (oficio + margen + vertical) |
| `大塚理人（１８）` + descripción al lado | Sí, los dos | la descripción se empareja con la ficha |
| `draw` | No | `\braw\b` no coincide dentro de `draw` |

### 5.4 Endpoints de los botones

Con la app corriendo se probaron los dos endpoints con textos sintéticos:

- página: se agregó un `218` falso → `clean_detected` devolvió `removed: 1` y la página quedó como
  antes;
- todas: se agregaron `大塚理人（１８）` y su descripción → `clean_detected` con `profiles: true`
  devolvió `removed: 2` y la página quedó como antes.
- todas, con la regla nueva: sobre el capítulo 21 devolvió `removed: 7` en 6 páginas (marcas de
  agua, teasers y el avance del pie).

### 5.5 Por qué la primera vez no funcionó

El OCR devuelve las marcas de agua en **ancho completo** (`ＤＬ－Ｒａｗ．Ｓｅ`), no en ASCII. La
primera versión comparaba `dl-raw`/`raw` y no encontraba nada: por eso el aviso «No había nada que
quitar» en todas las páginas. Los teasers (`◆気づかないとスネます。`, `のあ先輩、課金厨。`) tampoco
tenían palabras de crédito y quedaban.

Se corrigió con:

- normalización **NFKC** antes de comparar (ancho completo → ASCII);
- regla de **marca de agua** por letras latinas + puntuación + borde;
- regla de **teaser** por palabras (`課金`, `スネ`, `次回`…) + margen + tamaño chico.

Al agregar la regla de **color**, la primera versión quitó 4 textos reales que están **encima** de la
marca (`イッ`, `やっぱり、`, `い`, `といっても、`): tenían 4–10 % de píxeles de color, pero también
4–8 % de píxeles negros. Se corrigió pidiendo **menos del 2 % de píxeles oscuros** y se restauraron
los 4.

Además, si la app estaba abierta con el servidor anterior, hay que **cerrarla y volver a abrir
`iniciar.bat`** para que cargue el código nuevo. **Cerrar solo la ventana negra no basta**: la
pestaña del navegador conserva el estado viejo de la página y, si se toca algo, lo vuelve a guardar.
Hay que **recargar la pestaña** (Ctrl+Mayús+R) o cerrarla y abrir la dirección de nuevo; recién
después usar los botones. Si se guarda desde la pestaña vieja, puede reescribir la limpieza.

### 5.6 Los cuatro casos de las capturas

| Caso | Página | Estado actual |
|---|---|---|
| Ficha de 早乙女 (insignia + descripción) | 003 | **8 textos**, sin insignia ni descripción |
| Marca de agua `DL-Raw.Se` (#56) | 007 | **13 textos**, sin caja en la marca |
| Marca de agua (#91) | 012 | **11 textos**, sin caja en la marca |
| Marca de agua (#117/#125) | 017 | **9 textos**, sin caja en la marca |

Las **cajas** ya no están: no hay ninguna caja sobre las marcas. Lo que sigue viéndose en la
página es la **tinta rosada impresa en el escaneo**, no un bloque de texto. El filtro de detección
puede dejar de crear el cuadro, pero no borra los píxeles de la imagen.

*(captura no incluida en el repositorio)*

Rojo = cajas de texto actuales. En las cuatro páginas no hay ninguna caja sobre la marca ni sobre la
insignia; la marca rosada sigue en la imagen.

## 6. Riesgos y límites

- Un diálogo que sea **solo un número** (`42`) se quitaría; es raro y la opción se puede apagar.
- Los créditos piden 2 señales; un crédito con una sola palabra rara podría quedar.
- La regla de **marca de agua** podría quitar un cartel o un SFX en inglés con puntuación pegado al
  borde (`BAM!`): si pasa, se apaga «Créditos».
- La **repetición** necesita al menos 3 páginas: una marca que solo sale en 2 páginas no se quita
  por esta regla (sí por las palabras/teasers).
- Un diálogo que se repita **exactamente** en la misma posición de 3 páginas podría quitarse; es
  raro. Los números de página y los fragmentos japoneses cortos con `、。…！？` se excluyen.
- Una marca de agua **gris o negra** sí la detecta la repetición si aparece en 3 páginas o más; no
  depende del color.
- La regla de **teaser** podría quitar un diálogo corto al margen que diga `課金`, `次回`, etc.
- La **descripción** se quita sola si está pegada a la ficha y al margen, o si es huérfana pero
  tiene una palabra de oficio, está en vertical, es estrecha y está al margen. Una descripción
  huérfana **sin** esas palabras queda; es a propósito, para no borrar diálogo.
- Una ficha **fuera del margen** (centrada) no se empareja con su descripción; el nombre/edad sí se
  quita si coincide con el patrón.
- Las páginas **ya detectadas** conservan sus textos: el filtro actúa al volver a detectar o al usar
  los botones de limpieza. En el capítulo 21 se aplicó al estado guardado (159 → 143).
- Los botones **borran textos y parches**: no hay «deshacer» global para las otras páginas. La
  página actual deja un paso de historial; en las demás, si algo se borró por error, hay que volver
  a detectar.
- «Leer zona» no filtra nunca.
- Los umbrales (12 caracteres, 2 señales, 6 %, 2,2×, 24 caracteres, 18 caracteres, 12 px) son
  empíricos.

## 7. Cómo revertir

1. En `default_config()` de `app/server.py`, borrar las cuatro claves `skip_*`.
2. Borrar `_NUM_ONLY`, `_PROFILE_NAME`, `_CREDIT_WORDS`, `_CREDIT_LATIN`, `_TEASER_WORDS`,
   `_CJK`, `_LATIN`, `_skip_detected`, `_colored_watermark`, `_drop_colored`,
   `_profile_companions` y `_drop_nontext`.
3. Quitar las llamadas a `_drop_nontext` en `translate`, `translate_batch` y
   `_build_bubbles`, y el parámetro `img` de `_drop_nontext`.
4. Borrar los endpoints `clean_detected_page` / `clean_detected_all`, `_clean_flags` y
   `_drop_patches`.
5. En `index.html`, borrar las cuatro casillas y el bloque «Qué no detectar».
6. En `app.js`, borrar las cuatro líneas de `openSettings`, las cuatro claves de `#cfgSave`, la
   sección «Quitar lo que no es diálogo» de `pageProps`, las funciones `cleanDetectedPage` /
   `cleanDetectedAll` y sus dos entradas del menú Herramientas.

No hay migración: `data/config.json` puede conservar las claves sin efecto.

## 8. Archivos y datos

| Archivo | Cambio |
|---|---|
| `app/server.py` | Filtros de texto y repetición, emparejamiento de fichas, valores por defecto, endpoints de limpieza y aplicación en `translate` / `translate_batch` |
| `app/static/index.html` | Sección «Qué no detectar» con cuatro casillas |
| `app/static/app.js` | Leer/guardar opciones, botones en Propiedades y Herramientas, funciones de limpieza |
| `data/projects/pcd16507e/pages.json` | Capítulo 21: 159 → 143 textos (16 quitados en total) |
| `data/projects/pcd16507e/patches/` | Se borraron los 16 parches de los textos quitados |
| `CAMBIOS-FILTRO-DETECCION.md` | Este documento |

## 9. Pendientes

- **Cerrar la app y volver a abrirla** (`iniciar.bat`) para que cargue el código nuevo; después
  recargar el capítulo 21 y probar los botones.
- Ver el resultado en la app: capítulo 21, páginas 6 y 18, donde estaban los números y la ficha.
- Probar el filtro en modo **IA con imagen**, donde los créditos pueden venir como `background`.
- Evaluar un «deshacer» también para la limpieza de todas las páginas (hoy solo la página actual
  deja historial).
- Probar el emparejamiento en fichas centradas o con la descripción encima del nombre.
