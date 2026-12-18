# Manhwa: detección, lectura y borrado

Son las correcciones a partir de los fallos de «The Demon King's Friend», cap. 1 (manhwa coreano, páginas de 690×1600), en el modo local. Cada una se probó con las páginas reales.

## Lectura

| Problema | Causa | Corrección |
|---|---|---|
| Recuadros negros con letras blancas sin detectar («크크큭…», «가소롭구나.») | El filtro de «dibujo de líneas finas» tomaba el fondo negro del recuadro como una raya larga y descartaba el texto | En un recuadro oscuro, el filtro mira los trazos claros (las letras) |
| RapidOCR leía «+» o pedazos en una sola línea de texto | Su detector partía la línea | Si el recorte es una sola línea, también se lee entera y gana la lectura más segura |
| «The image is too blurry…», «K - + > 1 X 1», «0 \| . . . L» como textos | Respuestas del lector de visión, o restos del dibujo | En obras en japonés, chino o coreano se descarta lo que no tiene ninguna letra de ese alfabeto, salvo que el detector esté muy seguro y sean palabras reales. Las respuestas tipo «no puedo leer» se descartan siempre |
| Textos que el detector ve claramente pero el OCR no lee | Desaparecían sin aviso | Se marcan como **«(no se pudo leer: usa «Leer zona»)»**, sin borrar nada, para leerlos a mano. Solo si el detector está seguro (≥ 0,85 en un globo, ≥ 0,92 fuera) y no están cortados por el borde |

## Páginas unidas

- **Corrección de un error**: en una página unida, los textos de la segunda parte quedaban en la primera. El detector local da las coordenadas como números de numpy y no se corrían.
- **Lectura de los cortes**: además de cada parte, se lee una ventana del alto de una página centrada en cada corte. Un texto que el corte parte se lee entero ahí y reemplaza a los pedazos que leyeron las partes.
  - Antes, en 076+077 se leía «…있으리라 b 가해 I I 12»; ahora sale «…있으리라 생각했느냐?».
  - En 008+009 se leía «…마법진을» + «재기고»; ahora sale «…마법진을 새기고».
- **«Buscar en las imágenes»**, en Imagen → Unir páginas: mira cada corte entre páginas con el detector de globos, aunque la página no esté detectada o el OCR no haya leído el texto. Tarda unos 2 segundos por corte y se puede cancelar.
  - En las páginas de prueba encontró 008–009, 075–076, 076–077 y 110–111, que son los globos cortados que había.
  - Sin el detector local (modo IA sin modelos), usa solo los textos ya detectados.

## Borrado

| Problema | Corrección |
|---|---|
| Recuadros negros: quedaba la sombra borrosa de las letras (LaMa reconstruye mal el brillo) | Si alrededor del texto hay un fondo oscuro y liso, se pinta encima su color, tapando las letras y su brillo. La traducción va en blanco. Esto se revisa **antes** del buscador de globos blancos, que en una página unida tomaba el papel blanco de alrededor como el globo y blanqueaba el recuadro entero |
| Letras con brillo o contorno blanco ancho: quedaba el contorno de las letras dibujado | Se estima el fondo con lo que está lejos de las letras y se tapa todo lo cercano que no se le parece |
| Globos translúcidos o con degradado (sobre el dibujo): manchas blancas o letras «fantasma» | El relleno toma el color de alrededor punto por punto, no un solo color. Lo oscuro (el borde del globo, el dibujo) no cuenta para el fondo |
| Restos muy claros del borde de la letra en globos blancos | También se tapa lo pegado a la letra que no es del color del globo |

En un capítulo de manga japonés de prueba (131 textos) siguen saliendo igual, revisados a la vista: 121 por globo, 5 por fondo claro y 5 reconstruidos.

## Cajas «no se pudo leer»

Antes, una caja que el OCR no leyó quedaba vacía. Si se usaba «Leer zona» encima, se creaba otra caja aparte y la vacía seguía ahí. Ahora hay tres formas de leerlas:

- **Una caja:** al elegirla, Propiedades muestra **Leer esta caja**. La lee con el lector de «Leer zona», sea la IA o el OCR, y la llena en su lugar sin crear otra. Usa la casilla «Traducir al leer» de esa herramienta.
- **Las de la página:** en Acciones aparece **Leer las N cajas vacías**.
- **Las del capítulo:** **Imagen → Leer las cajas vacías del capítulo**.

Al terminar «Detectar todo» o «Traducir todo», un aviso dice cuántas hay.

Cada caja leída se borra como cualquier texto. En un recuadro negro, la letra queda en blanco. Si en una caja no se encuentra texto, sigue vacía y el aviso lo dice. Si falla algo más, como no tener key o no tener el lector instalado, la lectura se detiene y se muestra el error.

## Texto que cruza el borde del globo (p. 023)

En la p. 023, «그리고 / 잡아당기지 마세요.» es una nota a mano de dos líneas que cruza el borde del globo. Fallaban tres cosas:

- **Dos cajas para un mismo texto.** El detector de globos dio una caja con «그리고» y medio renglón de abajo, y otra con el renglón de abajo. Cada una se leyó por separado: «그리고 잡아당기지» + «잡아당기지마세요», con palabras repetidas y cortadas. Ahora las cajas que se pisan (la parte común es al menos el 35 % de la más chica) se juntan antes de leer, y queda «그리고 잡아당기지마세요».
- **El borde del globo se borraba con las letras.** Al borrar, el borde ahora se reconoce como una raya larga (se sale de la caja del texto) y se deja.
- **El pedazo de borde que pasaba entre las letras.** Ese pedazo no se distingue de ellas y se borraba. Ahora se vuelve a dibujar con una curva ajustada a los dos extremos que se ven, con el grosor y el color del borde. Esto solo pasa con rayas finas que forman una misma curva, donde se borraron letras y donde antes había algo oscuro.

## Archivos

- `app/local_reader.py`: `_line_art` (recuadro oscuro), `_hallucinated`, textos «no se pudo leer», `merge_overlapping`.
- `app/ocr.py`: lectura entera de una sola línea en RapidOCR.
- `app/cleaner.py`: `_clean_dark`, `_clean_light`, `_erase_with_glow`, `_smooth_fill`, el brillo en `_clean_bubble`, `_long_lines` y `_outline_gaps` (borde del globo que cruza el texto).
- `app/server.py`: `_num` y `_shift_rect` (numpy), `_read_parts` con ventanas en los cortes, `_seam_has_bubble`, `cut_candidates?scan=1`, textos sin leer en `_build_bubbles`, color de la letra en recuadros oscuros.
- `app/static/app.js` y `index.html`: botón «Buscar en las imágenes»; los textos de recuadros oscuros salen en blanco.
- `idiomas/en.json`: textos en inglés.
