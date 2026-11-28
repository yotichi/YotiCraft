# 6. Borrado del texto

## 6.1 El principio: no se toca la página

El archivo de `pages/` **nunca se modifica**. Borrar el texto significa generar un **parche**: una
imagen pequeña con la zona ya limpia, y guardarla junto al texto. Al dibujar, el parche se pega
encima del fondo.

Eso permite:

- ocultar la capa de limpieza y comparar con el original;
- deshacer el borrado sin perder nada;
- volver a borrar con otro método;
- exportar el PSD con la limpieza como capas separadas.

## 6.2 El camino de `clean_text`

`cleaner.clean_text` (`app/cleaner.py:107`) intenta primero el método de **globo** y, si no
reconoce un globo cerrado, pasa al método de **reconstrucción**:

```
clean_text
 ├─ _clean_bubble   → globo claro con borde: se borra todo su texto
 │    └─ _find_bubble (¿hay globo?), _split_region (globos pegados),
 │       _keep_near_box (¿qué es letra?), relleno + inpaint puntual
 └─ _clean_inpaint  → texto sobre dibujo: se detecta el trazo y se reconstruye
      └─ LaMa (si está) o cv2.inpaint (Telea)
```

Devuelve siempre:

- `patch`: `(x, y, imagen)` o `None` si no había nada que borrar;
- `layout`: la caja recomendada para escribir la traducción;
- `shape`: la silueta del globo (filas), si la hay;
- `method`: `bubble`, `inpaint` o `lama`.

## 6.3 Encontrar el globo

`_clean_bubble` (`app/cleaner.py:388`):

1. Toma una zona alrededor de la caja, con margen `max(1,2 × lado, 30 % de la página)`.
2. Prueba dos umbrales de blanco: **185** y, si el blanco se escapa, **230** (contornos finos y
   claros sobre fondo blanco).
3. `_find_bubble` (`cleaner.py:344`) busca la **zona clara conectada** que toca la caja:
   - debe ocupar al menos el 8 % de la caja;
   - su mediana de gris debe ser ≥215 y su desviación ≤22 (zona **plana**, no degradado ni trama);
   - su caja debe cubrir al menos el 70 % del ancho y del alto (si no, es una letra blanca sobre
     fondo oscuro, no un globo);
   - si toca el borde de la zona analizada sin ser el borde de la página, es una zona **abierta**
     (`leak`) y se descarta;
   - debe tener un **trazo oscuro alrededor**: al menos el 35 % del anillo exterior por debajo de
     130 de gris. Un globo real tiene borde.

Si el globo se detecta, se rellena su contorno (`drawContours` con grosor −1) y se trabaja sobre la
zona segura (erosión de 5 px).

### Globos pegados

Varios globos pueden formar una sola mancha blanca. `_split_region` (`cleaner.py:133`):

- si hay otros textos que caen dentro de la misma mancha y no son del mismo bloque, reparte la
  mancha por **distancia**: cada texto se queda con la parte más cercana a él;
- limita el reparto a `0,45 × lado + 12` px alrededor del texto, para no quedarse con un globo
  entero ajeno;
- se queda con la parte conectada al texto.

## 6.4 Qué se borra exactamente

`_keep_near_box` (`cleaner.py:218`) decide qué manchas de tinta son texto y cuáles son dibujo:

- **Dentro de la caja** (con 15 % de margen): se borra todo, salvo las **rayas** largas y finas
  cuyo centro cae fuera de la caja (los rayos de un globo de explosión).
- **Fuera de la caja**: solo se borran **columnas de letras** (3 o más manchas del tamaño de una
  letra, una debajo de otra, de una letra de ancho) que quedan al lado del texto ya tomado, en
  cadena. Así el detector puede dejar una columna fuera de su caja y se borra igual, sin tocar el
  pelo, las onomatopeyas ni los rayos.
- Los **signos finos** (`〜`, `ー`, `｜`) pegados a una letra de esas columnas también se borran.
- Usa la **oscuridad** de cada mancha: las letras son negras; el dibujo visto a través de un globo
  translúcido es gris claro.

Luego:

- se dilata la máscara 1 px y se añade un **halo** de 7 px donde el fondo es claro (bordes
  antialias de la letra);
- se pinta con el **color mediano del globo**;
- donde alrededor de la letra hay dibujo o trama (globo translúcido, líneas por detrás), en vez de
  pintar plano se **reconstruye** con `cv2.inpaint` (Telea) solo en esa parte.

## 6.5 La forma del globo

`_bubble_shape` (`cleaner.py:499`) guarda, para cada fila del globo, el ancho disponible:

- erode el contorno con un margen del 6 % del lado menor;
- recorre las filas cada 2 px o más y guarda el tramo más largo de cada una;
- devuelve `{y, step, rows, bbox}`.

El render usa esa silueta para que cada línea de la traducción use el espacio real del globo, no
un rectángulo. En los globos de esquina o con cuellos, `fitShapeSkip` del render permite líneas más
largas.

## 6.6 Texto sobre el dibujo: `_clean_inpaint`

`_clean_inpaint` (`cleaner.py:530`):

1. Toma un margen del 10 % alrededor de la caja.
2. Calcula el fondo con un desenfoque de mediana grande (`k` entre 9 y 51).
3. Marca como texto lo que se diferencia del fondo en más de 40 niveles.
4. Dilata la máscara y la limita a la caja (o al polígono que dibujaste).
5. Si `INPAINTER` está definido (LaMa), reconstruye; si no, `cv2.inpaint` con radio 5.

La diferencia entre `bubble` e `inpaint` es importante: en un globo blanco el relleno plano es
perfecto y rapidísimo; sobre el dibujo hace falta reconstruir.

## 6.7 LaMa

`app/lama.py`:

- Modelo `big-lama` en ONNX (208 MB), 512×512, CPU (`onnxruntime`).
- Para cada máscara toma un **recorte cuadrado** del doble del tamaño de la zona (mínimo 256 px),
  con contexto suficiente para que el modelo entienda el dibujo.
- Redimensiona a 512, ejecuta, vuelve al tamaño del recorte.
- Mezcla el resultado con un **borde suave** (desenfoque gaussiano) para que no se note el corte.
- Si falla, el programa avisa y usa `cv2.inpaint`; nunca deja la página sin respuesta.

Se activa si `inpaint: "lama"` en Configuración y `onnxruntime` está instalado
(`cfg_for_project`, `app/server.py:504`). Se usa:

- para las **onomatopeyas** y el texto sobre dibujo (`clean_art`, siempre reconstruye);
- para la herramienta **Borrar IA**;
- para los globos translúcidos o con trama, en la parte con dibujo.

## 6.8 La herramienta «Borrar IA»

El navegador manda `POST /api/pages/<id>/erase` con dos imágenes: el recorte de la página y la
máscara pintada (`app/server.py:1209`).

1. El servidor umbraliza la máscara (>127) y comprueba que haya algo marcado.
2. Llama a LaMa; si falla, a `cv2.inpaint`.
3. Recorta el resultado al **rectángulo de la máscara**.
4. Guarda `patches/e_<página>_<aleatorio>.png` y devuelve `{x, y, w, h, url, method}`.
5. El editor lo inserta como un trazo tipo `patch`, con vista previa roja mientras pintas
   (`drawStroke`).

En una capa de píxeles, ese parche se **hornea** en los píxeles de la capa al soltar.

## 6.9 Editar el borrado a mano

- **Editar borrado** (Propiedades de un texto con parche): abre un modo con goma y «Devolver». Lo
  que quitas vuelve a mostrar el original; lo que devuelves se recupera. Tiene su propio deshacer
  (40 pasos) y al guardar sube un parche nuevo (`e_…`), dejando el anterior para deshacer.
- **Borrar de nuevo aquí**: vuelve a ejecutar el borrado usando la caja actual del texto. Sirve si
  moviste el texto, si el borrado quedó mal o si cambiaste de método.
- **Volver a borrar el texto de todos los globos** (Propiedades de la capa de limpieza): recorre
  todos los textos y rehace sus parches.

## 6.10 Los archivos y su limpieza

| Archivo | Qué es |
|---|---|
| `<página>_<texto>_<aleatorio>.png` | El borrado de un texto |
| `e_<página>_<aleatorio>.png` | Lo reconstruido por Borrar IA o por Editar borrado |
| `m_<página>_<texto>_<aleatorio>.png` | La máscara pintada sobre un texto |

Al detectar de nuevo una página se borran los parches viejos **salvo** los de los textos que el
editor conserva (`keep_ids`: los agregados a mano). La `m_` no se borra nunca con un «Detectar»,
porque empieza distinto.

Al borrar una página se borran también sus parches y sus capas de píxeles.

## 6.11 Límites y criterios

- **Globos blancos**: siempre se usa el borrado normal; ya queda perfecto y es el más rápido.
- **Globos de rayos**: el blanco se escapa entre las líneas; el detector de globo puede incluirlos.
  `_keep_near_box` evita borrar los rayos.
- **Globos translúcidos**: la parte con dibujo se reconstruye; el resultado depende de LaMa.
- **Texto muy decorado o letras dibujadas**: suele requerir **Borrar IA** a mano.
- **Método simple**: más rápido, puede dejar manchas; se elige en Configuración.
- **LaMa**: unos segundos por texto en el procesador; no usa la tarjeta gráfica.

## 6.12 Cuando la zona clara no es un globo

La zona blanca que toca el texto no siempre es un globo: el pelo, una tablet, un panel o un claro
del dibujo pueden formar una mancha enorme. Si se usara su caja, el marco del texto quedaría muchas
veces más grande que el texto y este aparecería descentrado.

`_clean_bubble` lo detecta (`_leaked_bubble`) con tres señales:

- la caja del «globo» es más de **4 veces** el área del texto;
- su contorno es poco convexo (área / área del convexo < **0,68**), o el área es absurda (>20×);
- el texto no está centrado en esa caja (se aleja más del **40 %** del centro).

En ese caso la caja se ajusta al **texto + 12 % + 4 px** y se descarta la forma del globo
(`shape=None`), así que el texto se dibuja en un rectángulo. El parche de borrado no cambia. Los
globos normales siguen usando la forma real.

Las páginas ya detectadas conservan sus cajas; para aplicar el ajuste hay que volver a detectarlas.

Siguiente: [El editor: interfaz y estado](07-editor-interfaz-y-estado.md).
