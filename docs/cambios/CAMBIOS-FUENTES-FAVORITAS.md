# Fuentes favoritas

El selector de fuente de **Propiedades → Carácter** y el de la **herramienta Texto** ahora abren una lista con:

- **Buscador:** escribe parte del nombre; Intro elige la primera; Esc cierra.
- **Estrella (☆ / ★)** en cada fuente. Las favoritas aparecen arriba, en el grupo «★ Favoritas», y salen
  de su grupo para no repetirse. El botón muestra ★ cuando la fuente elegida es favorita.
- **Vista previa:** las favoritas, las del programa y las tuyas se ven escritas en su propia letra. Las del PC
  no, para no cargar cientos al abrir la lista; se cargan al elegirlas, como antes.

La lista de fuente de la barra de formato por partes (sobre el texto) sigue siendo la lista normal, pero también
muestra las favoritas primero.

Las favoritas se guardan en el programa (`data/fuentes_favoritas.json`), así se ven igual en el PC y en la
tablet. Rutas: `GET/PUT /api/fonts/favorites`.

Código (app.js): `fontCatalog`, `fontOptions`, `fontPicker`, `openFontPop`, `toggleFontFav`. El `<select>`
original sigue escondido debajo, con su valor y su `onchange`, así que el resto del editor no cambió.
