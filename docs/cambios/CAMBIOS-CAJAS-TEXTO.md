# Registro de cambios · Ajuste de cajas cuando la zona blanca no es un globo

**Proyecto:** Traductor de manga · Craft Solo
**Fecha:** 24 de noviembre de 2026
**Autor del cambio:** agente de DeepSeek Harness
**Estado:** aplicado y probado; sin migración de datos
**Archivo modificado:** `app/cleaner.py`

Este documento describe el segundo cambio de la sesión: por qué algunas cajas de texto salían
mucho más grandes que el espacio real y cómo se corrige. El cambio del OCR de columnas verticales
está en [`CAMBIOS-OCR-VERTICAL.md`](CAMBIOS-OCR-VERTICAL.md).

---

## 1. Resumen para otra IA

El programa busca, para cada texto, la **zona blanca** que lo rodea (el globo) y usa su caja como
marco del texto. Cuando el texto está sobre el dibujo, esa zona blanca puede ser **pelo, una tablet,
un panel o un claro del dibujo**, no un globo. La caja resultante es entonces enorme (a veces 20–50
veces el área del texto) y el texto queda descentrado.

Se añadió una comprobación en `cleaner._clean_bubble`: si la caja del «globo» es mucho más grande
que el texto, su contorno no es convexo y el texto no está centrado (o el área es absurda), la caja
se ajusta al **texto + un margen del 12 % + 4 px** y se descarta la forma del globo (`shape=None`).

En una muestra de 630 globos, la regla se activó en 14 casos: en 11 quedó más cerca de la caja que
el usuario había dejado a mano y los otros 3 eran escapes en capítulos sin corregir. En una prueba
A/B con la misma detección ajustó 1 y 2 cajas en dos páginas con escape y **0** en una página
normal.

## 2. El problema

El usuario reportó que las cajas generadas por el OCR son en su mayoría buenas, pero en muchos
casos:

- se extienden mucho más que el espacio real que ocupa el texto, o
- son demasiado pequeñas para el espacio real.

Las corrigió a mano en los capítulos 1 a 17. La pregunta era si se puede reducir el problema
comparando cómo quedan después de su corrección con cómo se detectan originalmente.

## 3. Qué se midió

Datos leídos de `data/projects/*/pages.json` (sin modificar nada):

- **2.831 globos** con `orig` en 21 capítulos.
- La caja final (`box`) es, en mediana, **2,0 veces el área** de la caja del texto detectado (`src`);
  el percentil 90 llega a 4,0. Eso es esperable: `src` es el texto y `box` suele ser el globo.
- La caja final coincide con la **forma del globo** (`shape`): el editor reescala la forma cuando
  se mueve el marco, así que no sirve comparar `box` con `shape` para detectar correcciones.
- En una muestra de **630 globos** (30 por capítulo) se recalculó la caja automática desde la
  imagen con `cleaner.clean_text`:
  - **59 (9,4 %)** tenían una caja final distinta de la automática;
  - 571 coincidían.
- Los casos distintos se separan en dos grupos:
  1. **Escapes de la zona blanca**: la caja automática es 4–50 veces el área del texto, el contorno
     de la zona no es convexo y el texto queda descentrado. Son los que se ven como «caja enorme».
  2. **Ajustes de lettering**: el usuario cambió el alto/ancho para que la traducción quedara
     cómoda. No se pueden deducir solo de la imagen original.

### Señales de un escape

Con los 630 globos etiquetados a mano (caja igual o distinta de la automática):

| Señal | Cajas que coinciden | Cajas corregidas |
|---|---|---|
| Convexidad del contorno (área / área del convexo) | mediana **0,97**, p10 0,89 | mediana **0,87**, p10 0,55 |
| Área de la caja / área del texto | mediana 2,13 | mediana 2,87 |

Ejemplos claros, vistos en imagen:

- Texto `ごめんっ` sobre pelo: caja automática **300×187** para un texto de **48×167**.
- Texto `試し読みで…` sobre una tablet: caja automática **332×199** para **94×150**.
- Texto `…おお…`: caja automática **291×344** para **41×136**.

## 4. La regla aplicada

En `_clean_bubble`, después de calcular la forma del globo:

```python
LEAK_AREA = 4.0      # área de la caja del globo / área del texto
LEAK_CONV = 0.68     # convexidad mínima de un globo de verdad
LEAK_OFFSET = 0.4    # cuánto puede estar el texto descentrado (0 = centro, 1 = borde)
LEAK_EXTREME = 20.0  # área absurda: se corrige aunque el texto esté centrado
TIGHT_PAD = 0.12     # margen de la caja ajustada (× lado del texto) + 4 px


def _convexity(filled):
    cnts, _ = cv2.findContours(filled, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not cnts:
        return 0.0
    c = max(cnts, key=cv2.contourArea)
    a = cv2.contourArea(c)
    h = cv2.contourArea(cv2.convexHull(c))
    return float(a / h) if h > 0 else 0.0


def _tight_box(box, W, H, pad=TIGHT_PAD):
    """Caja del texto con un margen proporcional, dentro de la página."""
    x, y, w, h = [int(round(float(v))) for v in box]
    px, py = int(pad * w) + 4, int(pad * h) + 4
    x0, y0 = max(0, x - px), max(0, y - py)
    x1, y1 = min(W, x + w + px), min(H, y + h + py)
    return (x0, y0, max(2, x1 - x0), max(2, y1 - y0))


def _leaked_bubble(filled, layout, box, W, H):
    """¿La zona clara es un globo de verdad o un escape (pelo, tablet, panel)?"""
    x, y, w, h = box
    lw, lh = layout[2], layout[3]
    if w <= 0 or h <= 0 or lw <= 0 or lh <= 0:
        return False
    area = (lw * lh) / float(w * h)
    if area <= LEAK_AREA:
        return False
    if area <= LEAK_EXTREME:
        if _convexity(filled) >= LEAK_CONV:
            return False
        ox = abs((x + w / 2) - (layout[0] + lw / 2)) / (lw / 2 or 1)
        oy = abs((y + h / 2) - (layout[1] + lh / 2)) / (lh / 2 or 1)
        if max(ox, oy) <= LEAK_OFFSET:
            return False
    return True
```

Y en `_clean_bubble` (línea ~467):

```python
    layout, shape = (x, y, w, h), _bubble_shape(filled, X0, Y0)
    if shape is not None:
        layout = shape.pop("bbox")
        if _leaked_bubble(filled, layout, (x, y, w, h), W, H):
            layout, shape = _tight_box((x, y, w, h), W, H), None
```

Es decir:

- se **mantiene** la caja del globo en todos los casos normales;
- solo si hay un escape claro se usa una caja ajustada al texto;
- al descartar `shape`, el texto se dibuja en un rectángulo (no en la silueta falsa);
- el parche de borrado no cambia: se sigue borrando el texto como antes.

## 5. Pruebas

### 5.1 Prueba A/B con la misma detección

Se ejecutó la detección local completa de una página, y para cada globo se llamó a `clean_text`
**con la regla** y **sin la regla** (monkeypatch de `_leaked_bubble`), comparando las cajas:

| Página | Texto | Sin regla | Con regla | Otros globos |
|---|---|---|---|---|
| `p4ad8ef58` / `af776d09da3e.jpg` | `ごめんっ` | 300×187 | **66×215** | 5 sin cambio |
| `pe205f4e5` / `87815ab2eae9.jpg` | `試し読みで…` | 332×199 | **124×194** | 7 sin cambio |
| `pe205f4e5` / `87815ab2eae9.jpg` | `…おお…` | 291×344 | **57×176** | (misma página) |
| `p541cf352` / `d34a7b7101dd.jpg` | página normal | — | — | **0 cambios** |

Las dos primeras cajas guardadas en esos capítulos eran el escape sin corregir (capítulos 16 y 18),
así que la caja nueva corrige un caso que había quedado mal.

### 5.2 Simulación sobre los capítulos corregidos

En la muestra de 630 globos, la regla se activó en **14**:

- **11** quedaron más cerca de la caja que el usuario había dejado (IoU medio 0,31 → 0,48);
- **3** eran escapes en capítulos 16 y 18 que él no había corregido (la caja guardada era la
  automática enorme; la nueva la ajusta).

> La simulación usó la lista de «otros textos» de esa muestra. En la ruta real esa lista cambia
> (incluye narración y fondo), así que los números exactos pueden variar; la prueba A/B de 5.1 es
> la que confirma el efecto sobre la detección real.

Ejemplos de la simulación (caja automática → caja nueva, comparadas con la del usuario):

| Cap. | Texto | Automática | Usuario | Nueva |
|---|---|---|---|---|
| 15 | `きもちいいシルエット` | 692×914 | 252×85 | 262×123 |
| 6 | `ああ` | 346×359 | 66×83 | 70×78 |
| 19 | `そうは言われたけど…` | 459×371 | 188×161 | 132×145 |
| 13 | `！へごはんを奢って差し上げま` | 259×436 | 115×155 | 141×156 |
| 1 | texto de la página 1 | 419×278 | 160×243 | 139×219 |

### 5.3 Pruebas de OCR (regresión)

Para comprobar que el cambio anterior de columnas verticales no rompió nada, se ejecutó la
detección completa de tres páginas y se comparó lo leído con los originales guardados:

- 3 páginas, **18 globos emparejados, 18 idénticos** (similitud 1,00);
- los globos detectados de más eran textos reales que no estaban guardados (una tira de narración,
  un `ええ`, la hora `12:30` de un teléfono, una ficha de personaje).

### 5.4 Prueba en capítulos completos

Se recorrieron capítulos enteros comparando, globo por globo, la caja con la regla y sin ella. La
prueba usa las cajas `src` guardadas (la misma entrada de detección), así que una detección nueva
puede variar un poco:

| Capítulo | Globos analizados | Cajas que cambian | % | Más cerca de tu caja |
|---|---|---|---|---|
| 1 | 235 | 2 | 0,9 % | 2 |
| 2 (corregido a mano) | 189 | **0** | 0 % | — |
| 6 | 97 | 1 | 1,0 % | 1 |
| 8.5 | 30 | 1 | 3,3 % | 1 |
| 18 (sin corregir) | 102 | 2 | 2,0 % | 0 (eran escapes sin corregir) |
| **Total** | **653** | **6** | **0,9 %** | **4** |

En el capítulo 2, que está corregido a mano, **no cambia ninguna caja**: la regla no toca los globos
que ya dejaste bien. En el 18 cambia 2, y ambos son escapes; la caja guardada era el escape, por eso
figura como «más lejos».

*(captura no incluida en el repositorio)*

Azul = sin la regla · amarillo = con la regla · verde = la caja que dejaste vos.

### 5.5 Prueba en el capítulo 21 (capítulo nuevo)

El capítulo 21 (proyecto `pcd16507e`, 18 páginas de 850×1200, sin textos) se detectó completo en
modo local, **sin traducir**:

- **168 globos** detectados, 9,3 por página; **113 s** en total (~6,3 s por página) con los modelos
  ya cargados.
- **7 cajas** se ajustaron con la regla (4,2 %): páginas 2, 4, 7, 12 (tres) y 13.
- La **portada** (página 1) tiene texto decorativo y se leyó mal: se dejó **sin textos y marcada
  para omitir**.
- Una **tira de cabecera de 12 px** de la página 4 se descartó.
- Se guardaron **159 textos** (168 − portada − cabecera), uno por bloque detectado, con su parche.
- En las páginas de diálogo revisadas el OCR coincide con el texto visible; por ejemplo, la página 4
  leyó correctamente sus 9 intervenciones.
- Para revisar a mano: la ficha de personaje y los números de página de la página 6, las notas
  pequeñas y el `イッ` de la página 7, y fragmentos de 1–2 caracteres (`え`, `は`, `い`).
- El capítulo quedó en estado `detected` (sin traducir) y la página 1 en `skip`.

*(captura no incluida en el repositorio)*

Rojo = caja guardada · naranja = texto de 1–2 caracteres o número, para revisar.

> **Nota para scripts:** al guardar una detección local desde un script hay que conservar
> `whole: True` en cada bloque. Si se pierde, `group_items` puede unir globos vecinos (me pasó en la
> primera prueba de este capítulo). La ruta normal de la app no lo pierde.

## 6. Límites y riesgos

- **Solo se aplica al detectar**: las páginas ya detectadas conservan sus cajas guardadas. Para
  aprovecharlo hay que volver a detectar (con cuidado: «Detectar» reemplaza los textos detectados;
  los agregados a mano se conservan).
- **No corrige los ajustes de lettering**: si la caja se cambió para que la traducción quedara
  cómoda, eso depende de la traducción y no se deduce de la imagen.
- **Escapes convexos y alargados**: una tira blanca estrecha y larga puede tener convexidad alta
  (ejemplo: `p05b2df58`, convexidad 0,83) y la regla no la toca. Se prefiere no ampliar la regla
  porque también atraparía globos legítimos con texto chico.
- **Globos de explosión** (contorno con picos) y texto descentrado podrían activar la regla y
  quedar como rectángulo. Es poco frecuente; el umbral de descentrado (0,4) lo reduce.
- **Umbrales empíricos** (4×, 0,68, 0,4, 12 %): funcionan con estas páginas; otra resolución o tipo
  de letra podría pedir ajuste.
- **El parche no cambia**: se sigue borrando el texto con el método de siempre.

## 7. Cómo revertir

1. En `_clean_bubble`, dejar el bloque como estaba:

```python
    layout, shape = (x, y, w, h), _bubble_shape(filled, X0, Y0)
    if shape is not None:
        layout = shape.pop("bbox")
```

2. Borrar las constantes `LEAK_*` / `TIGHT_PAD` y las funciones `_convexity`, `_tight_box` y
   `_leaked_bubble` (líneas ~531-580 de `app/cleaner.py`).

No hay migración de datos ni cambios de configuración.

## 8. Archivos y documentación

| Archivo | Cambio |
|---|---|
| `app/cleaner.py` | **Código**: regla de escape, `_convexity`, `_tight_box`, `_leaked_bubble` y el ajuste en `_clean_bubble` |
| `manual/06-borrado-del-texto.md` | Sección nueva sobre la zona blanca que no es un globo |
| `manual/15-mantenimiento-y-problemas.md` | Fila para «la caja sale enorme» |
| `manual/README.md` | Nota de verificación con esta prueba |
| `LEEME.md` | Nota breve en «Borrado de texto sobre el dibujo» |
| `CAMBIOS-CAJAS-TEXTO.md` | Este documento |
| `data/projects/pcd16507e` | **Capítulo 21**: se guardaron 159 textos detectados, con parches; página 1 omitida |
| `data/` (resto) | **Sin cambios**: los demás capítulos solo se leyeron para el análisis |

## 9. Pendientes

- Probar la regla en más páginas con escapes (tablets, paneles, pelo) y en globos de explosión.
- Evaluar si conviene un ajuste **post-traducción** de la caja (que se adapte al texto traducido),
  que resolvería la otra mitad del problema reportado.
- Medir cuántas cajas cambian en una detección completa de un capítulo y revisar visualmente una
  muestra.
- Seguir con las pruebas pendientes: PSD, interfaz en navegador y calidad de traducción real.
