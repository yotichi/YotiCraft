# Efectos del texto

**Propiedades → Efectos**, con un texto seleccionado. Cada efecto tiene su casilla para activarlo y se abre
para ajustarlo.

| Efecto | Ajustes | Para qué |
|---|---|---|
| **Degradado** | 2 a 5 colores; dirección (arriba→abajo, izquierda→derecha, diagonales…) | dorados, varios colores. Reemplaza el color del texto, también los colores por partes |
| **Sombra / eco** | copias (1–8), distancia X / Y, color, opacidad, difuminado | 1 copia = sombra; varias = eco o estela, cada una más clara |
| **Resplandor** | color, tamaño, intensidad (1–4) | brillo alrededor de la letra |
| **Contorno exterior** | color, grosor | un segundo contorno por fuera del de «Contorno» |
| **Granulado** | cantidad, tamaño del grano, tipo (claro y oscuro / oscuro / claro) | textura de ruido dentro de la letra |

Las distancias y tamaños van en **% del tamaño de letra**, así el mismo estilo sirve para un texto grande o chico.

**Estilo**, al principio de la sección, aplica uno listo, que después se puede ajustar.

- **Incluidos:** Eco, Dorado brillante, Dorado y negro, Borde blanco, Multicolor, Sombra suave, Granulado,
  Tembloroso, Arco dorado y Ondulado.
- **Mis estilos:** con **★ Guardar como estilo…** los efectos activos del texto se guardan con un nombre.
  Si el nombre ya existe, pregunta antes de reemplazarlo. Después aparecen arriba en la lista, en «Mis
  estilos». La lista **Mis estilos (n)**, dentro de Efectos, muestra cada uno con **Aplicar**, **✎** (renombrar)
  y **🗑** (borrar, con confirmación); borrar uno no cambia los textos que ya lo usan.
- Un estilo guarda solo los efectos: no la fuente, el color ni el contorno.
- Se guardan en el programa, por persona (el nombre que eligió al entrar), en
  `data/estilos/<persona>.json`, así cada uno ve los suyos en el PC y en la tablet. Sin nombre elegido,
  quedan en ese navegador.
- Rutas: `GET/PUT /api/fx_styles`.

«Quitar todos los efectos» vuelve al texto normal. Todo se deshace con Ctrl+Z.

## Cómo funciona

- El texto con efectos se dibuja aparte en este orden: relleno con degradado y granulado; contorno exterior y
  contorno; detrás, la sombra o eco y el resplandor.
- El resultado queda en memoria y solo se vuelve a dibujar cuando cambia el texto, un ajuste o el zoom.
- Funciona con la máscara del texto, el giro, la opacidad, el texto vertical y los colores por partes.
- **PSD:** un texto con efectos se exporta como capa de imagen («Efectos · …»), igual que el texto vertical.
  En PNG, JPG o CBZ sale idéntico a la pantalla.

Código: render.js (`FX_DEF`, `hasFx`, `drawTextFx`, `renderFx`, `paintText`) y app.js (`FX_PRESETS`,
`fxSectionHtml`, `fxWire`). Se guarda en cada texto como `b.fx`.

## Etapa 2: temblor, curva y onda (letra por letra)

| Efecto | Ajustes | Notas |
|---|---|---|
| **Temblor** | movimiento (% de la letra), giro (°), **Otra variación** | cada letra se mueve y gira un poco al azar. El azar es fijo: no cambia al mover, deshacer ni exportar. «Otra variación» da otro dibujo |
| **Curva** | curvatura de −100 % a +100 % | positivo: arco hacia arriba, las puntas bajan («LANZA DE LUZ»). Negativo: hacia abajo. Con varias líneas, todas siguen el mismo arco |
| **Onda** | altura, largo de cada ola, si las letras siguen la inclinación | el texto sube y baja como una ola |

Estilos nuevos:
- Tembloroso: temblor y eco.
- Arco dorado: curva, degradado dorado, borde y resplandor.
- Ondulado.

Se combinan con todos los efectos de la etapa 1, incluidos los colores por partes.

Límites:
- Con **texto vertical** solo se aplica el temblor.
- La curva y la onda no vuelven a acomodar el texto en el globo: una curva fuerte puede sacar letras del
  borde. Se ajusta con la curvatura, el tamaño o la caja.

Código (render.js): `fxGlyphs`, `glyphCells` (dónde va cada letra), `deformCells` (temblor, curva y onda) y
`drawGlyphs`. `paintText` las usa cuando alguno está activo, así el contorno, el degradado, la sombra y el
resplandor funcionan igual.

## Panel más compacto

- Cada sección de Propiedades (Texto, Carácter, Contorno, Efectos, Transformar, Debajo del texto, y también
  las de página, pintura y grupos) se pliega o despliega tocando su título (▾/▸).
- Doble toque en un título deja abierta solo esa sección. Los botones **⊟ / ⊞** del primer título pliegan o
  abren todas.
- Se recuerda por persona (en ese navegador) y se mantiene al cambiar de texto o de página.
- Plegada, «Efectos» muestra cuántos efectos tiene activos el texto.
- Los bloques de cada efecto ya no se abren solos por estar activos: se recuerda cuáles abriste tú.
