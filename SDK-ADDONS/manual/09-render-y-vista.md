# 9. Render y vista

## 9.1 Cómo se compone una página

`render.js` expone `render(ctx, page, opts)` (`render.js:947`), que dibuja en orden:

1. **Fondo**: la imagen original (`pages/<archivo>`), o blanco si `vis.bg` está apagado.
2. **Limpieza**: si `vis.clean`, los parches de los textos con `mode:"text"` y las cajas de los
   `mode:"box"`, cada uno en su `x/y`.
3. **Pintura**: cada capa de `state.paint`, en su orden, con su opacidad.
4. **Textos**: cada texto visible, con su formato y su forma.

`opts` permite pedir solo una parte:

- `showOrig`: solo el fondo (para comparar).
- `noText`: sin textos.
- `skip`: un trazo que no se dibuja (el que se está pintando aparte).
- `part: "below" | "above"` + `layer`: solo lo que está debajo o encima de una capa (para el
  pintado en vivo).

Si falta cargar alguna imagen, `render` devuelve `false` y el editor reintenta: no se dibuja una
página a medias.

## 9.2 Caché y precarga

- Las imágenes (`base`, parches, texturas) se guardan en una caché por URL (`imgCache`).
- Antes de dibujar se hace `preload(page)`: fondo, parches y máscaras.
- La maquetación del texto se cachea por texto en `_sh`, `_shk`, `_zv`, `_zk`, `_zl` y `_rl`; si no
  cambia el texto ni la caja, no se vuelve a calcular.

## 9.3 Cómo se arma el texto

`layoutText()` elige el algoritmo:

| Situación | Algoritmo |
|---|---|
| `flow: "vertical"` | `layoutVertical`: columnas de derecha a izquierda |
| `rich` | `layoutRich`: tramos con formato propio |
| Varias zonas | `layoutZones`: un salto de línea por zona |
| Repartir líneas | `fitSpread`: separa las líneas en todo el alto |
| Globo detectado | `fitShape` / `fitShapeSkip`: ancho disponible fila por fila |
| Rectángulo | `fitRect` |
| Renglones fijos | `layoutKeepLines`: respeta los saltos |

El **tamaño automático** es una búsqueda binaria entre 6 y 140 px: se prueba un tamaño, se
maqueta, y se ajusta según sobre o falte espacio (`layoutPlain`, `render.js:633`). En el texto
vertical la búsqueda es aparte y también gira ciertos signos (`〜`, `ー`, `…`, paréntesis) para que
queden como en japonés (`V_ROT`).

El **contorno automático** se decide por la luminancia del fondo: blanco sobre dibujo oscuro, negro
sobre claro (`outlineColor`, `render.js:698`). Solo se aplica a cajas, SFX y texto sobre el dibujo;
un globo blanco normal usa negro.

El texto con **máscara** (`tmask`) se dibuja en un lienzo aparte, se le aplica `destination-out`
con la máscara y se pega. Mientras se edita la máscara, lo oculto se ve al 28 % para poder
recortarlo.

## 9.4 Trazos, píxeles y pintado en vivo

`drawStroke` (`render.js:828`) atiende cinco clases de trazo:

| Tipo | Cómo se dibuja |
|---|---|
| `patch` | Pega la imagen del parche en su posición (Borrar IA) |
| `magic` | Vista previa roja translúcida mientras se pinta |
| `brush` con `engine === 2` | Se delega al motor de pinceles (`brush.js`/`brushk.js`/`kgl.js`) |
| `brush` vectorial | Trazo simple con `strokeStyle` y `globalAlpha` |
| `restore` | Recorta la imagen original con la forma del trazo (`source-in`) |

Una capa de pintura (`drawPaintLayer`, `render.js:903`):

- Si es **de píxeles**, pinta su PNG y encima sus trazos.
- Si tiene **borrador**, **modos de fusión** o está **recortada por una selección**, dibuja en un
  lienzo aparte y lo compone con `clipMix` (así el borrador no afecta a las capas de abajo y los
  modos de fusión se aplican solo contra lo ya pintado en esa capa).

**Pintado en vivo**: mientras el lápiz se mueve, el editor no redibuja la página entera. Guarda tres
lienzos —lo de abajo, la capa activa y lo de arriba— y estampa el trazo en un lienzo de 1 px para
saber **qué rectángulo** cambió (`strokeCache`); después recompone solo ese rectángulo. Con el modo
de fusión `parallel` (el de las acuarelas de Pesi) copia por teselas de 256 px (`LIVE_TILE`).

## 9.5 La vista: zoom, giro y espejo

La vista es una transformación independiente del contenido:

```
pantalla = pan + zoom · R(giro) · espejo · imagen
```

- **Zoom**: de 0,05× a 64× (5 % a 6400 %), con la escalera
  `0,05 · 0,08 · 0,12 · 0,17 · 0,25 · 0,33 · 0,5 · 0,67 · 0,8 · 1 · 1,25 · 1,5 · 2 · 3 · 4 · 6 · 8 ·
  12 · 16 · 24 · 32 · 48 · 64`. `Ctrl+rueda` acerca donde está el cursor, `Ctrl+0` ajusta a la
  ventana, `Ctrl+1` pone el 100 %, `Ctrl++`/`Ctrl+-` avanzan por la escalera.
- **Píxeles nítidos**: con zoom ≥ 2× se apaga el suavizado y los píxeles se ven cuadrados. Se puede
  desactivar en **Ver**.
- **Cuadrícula de píxeles**: desde 24× (configurable) se dibuja la rejilla.
- **Giro**: `4` y `6` giran 15°, `5` endereza; `Mayús+Espacio+arrastrar` gira libre y con `Ctrl`
  va de 15° en 15°. Si giras despacio cerca de 0°, 90°, 180° o −90°, la vista se pega ahí (imán).
- **Espejo**: `M`. Como el giro, solo cambia lo que ves: no la página ni la exportación.

## 9.6 Solo se dibuja lo visible

El editor mantiene:

- `#canvas`: la página compuesta entera, a tamaño real.
- Un lienzo del tamaño de la ventana (`view`) donde se dibuja **solo la parte visible**.
- Un lienzo de interfaz (`overlay`) para marcos, asas, selección y cursor.
- Un lienzo pequeño para el cursor del pincel (`curEl`), movido con `transform` para no repintar.

`paintView` (`app.js:1077`) proyecta las cuatro esquinas de la ventana con la transformación
inversa, saca el rectángulo de imagen que se ve, dibuja sombra y hoja blanca, y hace `drawImage` de
ese trozo. Por eso mover la vista sigue fluido aunque estés al 2400 %.

`paintViewRect` (`app.js:1114`) rehace solo el rectángulo que cambió al pintar, usando lienzos
temporales de tamaño potencia de dos. `paintUI` (`app.js:1236`) decide si redibujar toda la
interfaz o solo una parte comparando una firma (`sig`) con la anterior.

## 9.7 Qué se dibuja encima de la página

- **Marcos de texto**: cada texto visible tiene un marco fino; el elegido, asas y círculo de giro.
  El texto pendiente lleva marco naranja.
- **Otros usuarios**: los textos que otra persona está editando se marcan con su color y su nombre.
- **Selección**: contorno de la máscara (marchando).
- **Zonas y lazos en curso**: el rectángulo o el polígono que estás dibujando.
- **Numeración** (`#btnNums`): el orden en que se traducirán los textos; se puede tocar un número
  para cambiar el orden.
- **Transformación y edición de borrado**: su marco y su barra.
- **Cursor del pincel**: el contorno real de la punta, girado, con el tamaño de la presión y la
  cuerda del estabilizador.

## 9.8 Rendimiento

Las decisiones que hacen que se pueda pintar en páginas grandes:

1. **Solo lo visible**: la ventana recorta la página.
2. **Solo lo que cambió**: el rectángulo del trazo o de la interfaz.
3. **Cachés**: imágenes, maquetación del texto y capas de la vista.
4. **GPU opcional**: las estampas de los pinceles de Krita se dibujan en WebGL 2 si está
   disponible (sección 10); si no, en canvas 2D.
5. **Guardado por partes**: las capas de píxeles suben solo el rectángulo que cambió.

Siguiente: [Pinceles](10-pinceles.md).
