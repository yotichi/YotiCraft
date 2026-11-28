# 10. Pinceles

## 10.1 Dos motores y un puente

El editor tiene dos motores de estampado:

| Motor | Archivo | Para qué |
|---|---|---|
| **Clásico** | `brush.js` | Los 10 pinceles básicos y los pinceles viejos. Estampado en canvas 2D |
| **Krita 5** | `brushk.js` | Pinceles importados con el lector nuevo (`kv: 2`). Reimplementa las fórmulas de Krita y puede dibujar en GPU |

Alrededor:

- `kgl.js`: backend **WebGL 2** para las estampas caras.
- `smudge.js`: mezcla de color, filtro y clon, también en WebGL.
- `raster.js`: capas de píxeles.
- `krita.js`: suavizado del trazo, aclarar/oscurecer color y perfiles de teclas.
- `palette.js` y `tags.js`: paleta emergente y etiquetas.

`brush.js` delega en `brushk.js` si el pincel trae `kv === 2`; si no, usa su propio motor.

## 10.2 Modelo de un pincel

Un pincel es un objeto JSON (se guarda en `data/brushes/brushes.json`):

```json
{
  "id": "u1234", "name": "Tinta", "group": "Mis pinceles", "source": "krita",
  "tip": { "kind": "auto", "shape": "circle", "profile": "default", "fade": 0.05,
           "ratio": 1, "angle": 0, "density": 1, "randomness": 0 },
  "size": 12, "spacing": 0.08, "opacity": 1, "flow": 1, "angle": 0, "erase": false,
  "scatter": null, "dyn": {}, "jitter": {}, "texture": null,
  "notes": []
}
```

| Campo | Significado |
|---|---|
| `tip.kind` | `auto` (generada) o `image` (PNG de punta) |
| `tip.shape` / `profile` | Círculo o rectángulo; borde lineal, gaussiano o suave |
| `tip.fade` / `density` / `randomness` | Suavidad del borde, densidad y grano de la punta |
| `tip.frames` | Fotogramas de una punta animada (`.gih`, Krita) |
| `tip.mode` | `mask` (lo oscuro pinta), `color` (color propio) o `light` (conserva luminosidad) |
| `tip.select` | Cómo se elige el fotograma: constante, incremental, al azar, por ángulo o por presión |
| `size` | Diámetro en px |
| `spacing` | Separación entre estampas, en fracción del tamaño |
| `autoSpacing` | Espaciado automático (algunos formatos) |
| `opacity` / `flow` | Opacidad del trazo / flujo por estampa |
| `angle` | Rotación de la punta |
| `erase` | Modo borrador |
| `scatter` | Dispersión (`amount`, `x`, `y`) |
| `dyn` | Dinámicas: tamaño, opacidad, flujo, giro, dispersión, proporción, espejo |
| `jitter` | Variación aleatoria de tamaño, ángulo y opacidad |
| `texture` | Grano: `url`, escala, fuerza, brillo, contraste, inverso, desplazamiento |
| `paintMode` | `wash` (opacidad al trazo entero) o `buildup` (por estampa) |
| `blend` | Modo de fusión del trazo |
| `colorSource`, `colorJitter`, `taper`, `mask`, `dual`, `smudge`, `sketch`, `hatch` | Extras de Krita/Procreate |
| `notes` | Avisos de lo que se aproximó al importar |

Los 10 básicos: Redondo duro, Tinta, Redondo suave, Aerógrafo, Lápiz, Marcador, Tiza, Salpicadura,
Borrador y Borrador suave.

## 10.3 Puntas y texturas

**Puntas automáticas** (`autoTipCanvas`, `brush.js:128`): se generan por píxel con distancia
normalizada al centro, borde suavizado, densidad, grano y, si se pide, forma de estrella. Se cachean
(hasta 400) y se reutilizan.

**Puntas de imagen**: PNG ya procesados al importar. Se pueden teñir con el color del pincel
(`tinted`) o conservar su luminosidad (`light`). El tamaño del pincel es el lado mayor de la punta.

**Textura (grano)**: se convierte en «agujeros»: el alfa de la estampa se reduce según la
luminosidad del patrón. Hay dos modos:

- **por estampa**: se dibuja la punta en un lienzo de paso y se le resta el patrón;
- **sobre el trazo entero** (`texture.stroke`, típico de Procreate): se aplica una vez al final.

El grano puede quedarse fijo en la página o viajar con la estampa (`moving`).

## 10.4 Dinámicas y sensores

Una dinámica dice **qué cambia** (tamaño, opacidad, flujo, giro, dispersión, proporción, espejo) y
**según qué**:

- Motor clásico: presión, dirección, azar, azar por trazo, desvanecer, velocidad. La inclinación no
  está implementada (devuelve 1).
- Motor Krita (`brushk.js:82`): presión, presión máxima, presión tangencial (rueda del aerógrafo),
  velocidad, dirección de dibujo, inclinación X/Y, ascensión, declinación, giro del lápiz, azar,
  azar por trazo, desvanecer, distancia y tiempo.

Cada sensor se puede combinar con otros y modular con una **curva** (recta o curva suave) y una
**fuerza**. En Krita la curva es una `KisCubicCurve`; el importador la convierte a puntos.

Otras variaciones:

- **Jitter**: tamaño (con radio gaussiano), ángulo y opacidad.
- **Variaciones de color**: tono, saturación, luminosidad y oscurecer, por estampa y por trazo.
- **Afinado** (`taper`): reduce tamaño y opacidad al empezar y al terminar.
- **Curva de presión general**: se edita en la barra de opciones y vale para todos los pinceles.

## 10.5 El trazo, paso a paso

### Captura

1. `pointerdown` arma el trazo con el pincel, el color, el tamaño, la opacidad, el flujo y una
   semilla.
2. Cada evento añade un punto `[x, y, presión, velocidad, tiempo, inclinación X, inclinación Y,
   giro]` (`ptRow`, `app.js:1863`).
3. Se descartan puntos a menos de `max(0,6, min(3, size × 0,04))` px; si están cerca, solo se
   actualiza la presión.
4. La velocidad se mide en px de pantalla por ms, promediando varias muestras, y se normaliza.
5. `getCoalescedEvents` evita perder muestras del lápiz.

### Suavizado (`krita.js`)

Los cuatro modos de Krita:

| Modo | Qué hace |
|---|---|
| **Ninguno** | El trazo sigue el pulso tal cual |
| **Básico** | Redondea las curvas con Bézier entre puntos; cierra el tramo si el lápiz se queda quieto 100 ms |
| **Ponderado** | Promedio gaussiano por distancia de arco; «Final del trazo» alarga la distancia donde baja la presión |
| **Estabilizador** | El pincel va detrás del cursor atado con una cuerda; «Retraso» define una zona muerta para hacer esquinas |

### Espaciado y estampado

- `spacingPx = max(0,5, spacing × size)`, o el espaciado automático.
- El bucle avanza por el segmento: `pos = carry; while (pos <= largo) { … dab(); pos +=
  spacingPx(); }`, y `carry = pos − largo`.
- El tamaño para calcular el espaciado se estima con la dinámica de tamaño en su valor máximo, para
  que no queden huecos.
- Límite: **200 000 estampas por trazo**.

Cada estampa (`dab`, `brush.js:304`):

1. tamaño con dinámica, jitter y radio gaussiano;
2. alfa = flujo × dinámicas × opacidad (y en `buildup`, la opacidad del trazo);
3. si el tamaño es <1 px, se pinta 1 px más transparente;
4. afinado de inicio/fin;
5. ángulo = ángulo del pincel + ángulo de la punta + dinámica de giro + jitter;
6. proporción, espejo y dispersión;
7. punta (imagen teñida o generada);
8. textura por estampa;
9. se registra el rectángulo sucio y, si hay mezcla, se estampa en el motor de smudge.

### En vivo y al soltar

- Mientras pintas, el trazo vive en un **lienzo del tamaño de la página**, y el render recompone
  solo el rectángulo que cambió (sección 9).
- Al soltar, el lienzo del trazo se **recorta** a lo pintado para ahorrar memoria.
- Si la capa es de **píxeles**, el trazo se **hornea** en sus píxeles y se quita de la lista de
  trazos (`rsBakeStroke`); si es de **trazos**, queda como objeto editable.
- El afinado del final se recalcula cuando se conoce el largo total del trazo.

## 10.6 WebGL

`kgl.js` dibuja solo las estampas que salen caras en 2D:

- pincel de máscara;
- textura por estampa;
- nitidez;
- tramado;
- modo `parallel`.

No usa GPU para el boceto ni para la mezcla de color. Un pincel simple se dibuja en 2D: el costo
de copiar el resultado por cuadro no compensaría.

Cómo funciona:

- Contexto WebGL 2 con `premultipliedAlpha`, sin antialias/depth/stencil.
- Un programa de estampas **instanciado**: 24 floats por estampa (posición, tamaño, color, textura,
  tramado).
- El shader deshace giro y espejo, calcula cobertura de borde, muestrea la punta, tiñe, aplica
  tramado, textura y nitidez.
- Las estampas se acumulan en texturas del tamaño de la página; al final se copia al canvas 2D solo
  el rectángulo sucio.
- Para `parallel` sube la capa de abajo como textura y mezcla por canal.
- Si no hay WebGL 2, falla la compilación o se pierde el contexto, vuelve a 2D. Se puede apagar por
  dispositivo con `?nogl` y reactivar con `?gl`.

## 10.7 Modos de fusión y mezcla de color

### Modos del trazo

Se aplican al **pegar el trazo** en la capa, no dentro de cada estampa:

multiplicar, pantalla, superponer, oscurecer, aclarar, sobreexponer, subexponer, luz fuerte, luz
suave, diferencia, exclusión, tono, saturación, color, luminosidad, sumar y **parallel**.

`parallel` (el de las acuarelas de Pesi) no existe en canvas: se calcula a mano con la media
armónica `2/(1/s + 1/d)`. Un trazo borrador usa `destination-out`, no fusión.

### Smudge

`smudge.js` implementa:

- **Krita legacy** y **Krita nuevo**: arrastrar el color (smear) o tomar el promedio (dull), con
  *color rate* y opacidad;
- **MyPaint**: color recogido, `keep` y `smudge`;
- **Procreate**: una aproximación de dilución, carga, ataque, arrastre, gradación y sangrado
  (Procreate no publica sus fórmulas);
- **Filtro**: desenfoque gaussiano, desenfoque y máscara de enfoque;
- **Clonar**: copia desde otro punto de la misma página.

Todo funciona **solo en capas de píxeles**: en una capa de trazos no hay píxeles debajo que
mezclar, así que el pincel pinta sin mezclar.

## 10.8 Extras de Krita y Procreate

- **Pincel de máscara** (el «pincel doble» de Krita): un segundo pincel recorta al principal con su
  modo de mezcla (multiplicar, oscurecer, restar, superponer…).
- **Pincel doble de Procreate**: la segunda punta se pinta junto con la primera y se combinan en
  tonos de gris con su modo (multiplicar, superponer, diferencia…).
- **Boceto** (sketch): líneas hacia los puntos ya pintados, con densidad, desplazamiento, grosor y
  color/opacidad al azar.
- **Tramado** (hatch): líneas paralelas fijas en la página que la punta recorta, con tramado
  cruzado, moiré, separación por presión y grosor.
- **Aerógrafo**: sigue echando pintura con el lápiz quieto.
- **Filtro** y **clonar**: se explican en 10.7.
- **Color**: origen (color del pincel, degradado, al azar), modo de color (oscurecer, mezclar con
  el fondo, HSV) y variaciones.

## 10.9 Capas de píxeles

`raster.js` mantiene, por capa, un canvas del tamaño de la página y un árbol de versiones:

- Cada operación (pintar, borrar, restaurar, Borrar IA, transformar) recorta el rectángulo
  afectado, guarda «antes» y «después» y crea un nodo.
- El deshacer navega por ese árbol aplicando rectángulos; no hay copias completas.
- El tope de memoria de deshacer es **400 MB**; los nodos viejos se liberan.
- El borrador borra de verdad (`destination-out`), y Restaurar/Borrar IA se hornean como píxeles.
- Al guardar se sube **solo la cadena de rectángulos** que el servidor aún no tiene, o la capa
  entera si falta la versión anterior (el servidor responde `409 need_full`).
- Al cargar una página se piden las versiones que falten; si la red falla, se reintenta y mientras
  tanto no se pinta ni se guarda esa capa.

El servidor conserva las últimas **12 versiones** por capa y las que el estado está usando;
las de capas borradas se van al día siguiente.

## 10.10 Paleta y etiquetas

**Paleta emergente** (clic derecho, o un toque breve con «El dedo solo mueve la vista»):

- círculos con los pinceles de la etiqueta elegida (1–30, repartidos en 1–3 filas como Krita);
- color central con anillo de tono y triángulo blanco/negro;
- historial de los últimos 20 colores, ordenado por tono;
- bolita del borde para girar la vista;
- barra de espejo, zoom, 100 % y ajustar;
- botón 🏷 para elegir etiqueta, cantidad y «Todos los pinceles…»;
- panel ‹ con tamaño, opacidad, flujo y ángulo.

**Etiquetas** (`tags.js`): cada pincel puede tener varias; **★ Mis favoritos** siempre existe. Se
pueden poner/quitar con clic derecho (o mantener apretado en la tablet), crear, renombrar y borrar
(borrar una etiqueta no borra pinceles). Los `.bundle` de Krita traen sus etiquetas y «Reimportar»
las actualiza sin perder tus cambios. También se pueden **importar las etiquetas de tu Krita**
leyendo una copia de `resourcecache.sqlite`.

## 10.11 Cursor, lápiz y atajos

- El **cursor** dibuja el contorno real de la punta (también en puntas de imagen), girado, y sigue
  la presión al pintar. Se puede cambiar a círculo o cruz y elegir si se ve al pintar.
- **Presión**: activada por defecto; una presión de 0 se interpreta como 0,5. La curva general se
  edita con puntos.
- **Inclinación y giro** del lápiz alimentan los sensores de los pinceles de Krita.
- **Goma del lápiz**: al dar vuelta el lápiz se cambia al borrador; cada extremo recuerda su
  pincel, tamaño, opacidad y flujo.
- Atajos propios: `[` `]` tamaño, `Mayús+arrastrar` tamaño, `Mayús+clic` recta, `Mayús` durante el
  trazo bloquea horizontal/vertical, `/` pincel anterior, `X` intercambia colores, `D` negro/blanco,
  `Ctrl+clic` cuentagotas.
- Perfil «Como Krita»: `E` borrador, `I/O` opacidad, `K/L` color, `P` cuentagotas, `V` recta,
  `1/2/3` zoom, `Insert` capa de píxeles, `F5/F6` pinceles, `H` paleta.

## 10.12 Importar pinceles

`app/brushes.py` lee los formatos con código propio (no usa el código de Krita):

| Formato | Qué trae |
|---|---|
| `.kpp` | Un pincel de Krita |
| `.bundle` | Una colección de Krita: pinceles, puntas, texturas y etiquetas |
| `.myb` | Un pincel de MyPaint (+ su `_prev.png` como icono) |
| `.brushset` / `.brush` | Un set o un pincel de Procreate |
| `.gbr` / `.gih` | Puntas de GIMP (fija o animada) |
| `.abr` | Puntas de Photoshop (solo las puntas) |
| `.png` / `.jpg` / `.svg` | Una imagen como punta |

- Los originales se guardan en `data/brushes/sources/` para poder **Reimportar** con una versión
  nueva del importador.
- Reimportar conserva el id (el pincel elegido sigue elegido), reemplaza solo los pinceles que el
  grupo ya tenía y no toca los que guardaste tú.
- Importar lo mismo dos veces no duplica.
- Las puntas que usa algún trazo de tus proyectos **no se borran** al borrar el pincel.

### Qué se aproxima

| Origen | Aproximación |
|---|---|
| Krita | Motores de cerdas, aerosol de partículas, deformar, curvas, cuadrícula, partículas: se usan punta y dinámicas, no el algoritmo |
| Krita | Relieve de pintura, mezcla «superpuesta» (todas las capas), modo sanar del clon, patrón de color |
| MyPaint | Lo que depende de la velocidad y la mezcla «espectral» de MyPaint 2 |
| Procreate | Bordes húmedos; la mezcla húmeda, las variaciones de color y los pinceles dobles se calculan parecido |
| Procreate | Granos «de serie» que viven en la app y no en el archivo: se generan según el nombre |
| Photoshop | Solo se leen las puntas: los ajustes viven en otro formato |

El importador deja esas advertencias en `notes` y el editor marca el pincel con **≈**.

## 10.13 Rendimiento y límites

- Puntas: 400 en caché; trazos: 600; texturas GPU: 96.
- Deshacer de píxeles: 400 MB; versiones por capa en el servidor: 12; historial de página: 100.
- Estampas por trazo: 200 000; espaciado mínimo: 0,5 px; punta máxima: 512 px.
- Un tamaño <1 px se pinta como 1 px más transparente.
- El estabilizador consume 1 paso por ms: a más distancia, más retraso.
- La mezcla necesita la capa cargada; si no, el trazo se hornea después.

Siguiente: [Fuentes y exportación](11-fuentes-y-exportacion.md).
