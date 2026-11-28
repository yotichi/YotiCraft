# Tamaño automático del texto (ajustado con 22 capítulos corregidos a mano)

Se compararon los 2968 textos de Noa-senpai (capítulos 1 a 21 y 8.5) con lo que hace la app sola.
Cuando el tamaño automático sale chico (menos de 18 px en una página de 850 px de ancho) se corregía a mano
el 20–35 % de las veces, casi siempre subiéndolo. Por eso estos dos cambios.

## 1. Globo cortado: el texto puede correrse hacia la parte ancha (render.js)

Antes el texto de un globo iba siempre centrado en vertical. Si el globo está cortado por una cabeza, la cola
o el borde de la viñeta, el centro queda angosto y la letra se achicaba mucho.

Ahora, si centrado la letra queda de menos de `SHIFT_BELOW` (22 px en página de 850; en proporción en otras),
se prueba correr el bloque hasta `SHIFT_MAX` (20 %) del alto del globo y se usa lo que dé letra más grande.

- Afecta a 230 de los 2968 textos; ninguno queda con letra más chica.
- Textos de menos de 18 px: de 122 a 80.
- Diferencia con los tamaños puestos a mano: de 5,6 px a 4,3 px en promedio.
- Solo con tamaño automático. Un tamaño puesto a mano no cambia.
- Se aplica al dibujar, así que también cambia en capítulos ya hechos si se vuelven a abrir o exportar.

Cada texto conoce el ancho de su página con `b._pw`, una propiedad no enumerable que no se guarda
(`tagPageWidth(page)`, `pageScale(b)`).

## 2. Texto sin globo: la caja crece si la letra queda chica (app.js)

El texto sobre el dibujo (borrado con LaMa) usaba la caja del texto japonés, a menudo una columna angosta.
Al llegar la traducción (`applyTranslation`, «Traducir textos detectados»), `growLooseBoxes(page, ids)`
agranda esa caja alrededor del texto (factores 1,25 a 3 a lo ancho; a lo alto como máximo 1,5) hasta que la
letra llegue a `LOOSE_MIN` (18 px en página de 850).

- Solo si la caja sigue igual a la detectada, sin tamaño fijo, sin rotación ni flujo especial, y sin globo.
- No pisa otros textos (tolera un 12 % de roce) ni se sale de la página.
- En los textos que se agrandaron a mano: diferencia con el tamaño elegido de 11,3 px a 6,6 px.
- Solo al traducir: no cambia capítulos ya traducidos.
- Se deshace con Ctrl+Z (va en el mismo paso que la traducción).

## Lo que no se cambió

- Caja de texto dentro de globos (6 % se corregía): ninguna regla probada mejoraba en capítulos que no se
  usaron para ajustarla. Los fallos son viñetas blancas o líneas de impacto tomadas como globo; necesita otra
  forma de detectar el globo.
- Orden de lectura: capítulos 5–21, 94 % de páginas perfectas (264/282). Los capítulos 1–4 no se corrigieron
  a mano.
