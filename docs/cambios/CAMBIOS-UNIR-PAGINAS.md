# Unir páginas (manhwa y webtoon)

En los manhwa y webtoon las páginas son tiras largas, y un globo puede quedar cortado entre dos. Antes, cada mitad se trabajaba por separado:
- se traducían dos pedazos de frase sin sentido;
- la letra de cada mitad quedaba más chica;
- las mitades bajaban la media de «Normalizar tamaño».

Ahora se pueden **unir** las páginas seguidas en una sola página larga mientras trabajas. Al exportar se vuelven a cortar exactamente donde estaban.

## Cómo se usa

**Imagen → Unir páginas (globos cortados entre páginas)…**
- Lista las páginas seguidas donde hay un texto pegado al borde de abajo de una y otro pegado al borde de arriba de la siguiente, en el mismo lugar. Esas aparecen marcadas.
  - Solo funciona en páginas ya detectadas o traducidas.
  - Si 35–36 y 36–37 tienen globos cortados, se unen las tres juntas.
- **Unir la abierta con la siguiente**: une la página abierta con la siguiente, aunque no se haya encontrado nada.
- Al terminar **Detectar todo** o **Traducir todo**, si hay globos cortados aparece un aviso.

**Imagen → Separar la página unida** deshace la unión:
- Cada texto y cada trazo vuelve a la página donde está su centro.
- Un globo que cruzaba el corte queda en una sola página, cortado. El aviso dice cuántos hay para revisarlos.

En la lista de páginas, una página unida se ve como **⛓ 035.jpg + 036.jpg**.

## Qué pasa al unir

- **Imágenes**: se apilan una debajo de la otra. Si alguna es más angosta, se centra sobre blanco.
  - Se guarda en JPG (calidad 95) si todas eran JPG, y en PNG si no.
  - Límite: 16000 px de alto y 16 millones de píxeles, que es lo que aguanta el lienzo de un navegador de tablet.
- **Lo que ya había hecho**: los textos, trazos, parches de «Borrar IA», capas de píxeles, grupos y simetría se mueven a su nuevo lugar.
- **Globos partidos que ya estaban detectados**: las dos mitades se juntan en un solo texto.
  - Se vuelve a borrar el globo entero.
  - Si estaban traducidas, se traduce la frase completa. Si no se puede traducir (por ejemplo, sin key), quedan las dos traducciones juntas y aparece un aviso.
- Para saber si dos textos son el mismo globo, se revisa que entre los dos no haya tinta. Si un contorno de globo los separa, son dos globos distintos y no se juntan.

## Traducir o detectar una página unida

- Cada página original se lee por separado. Los detectores achican la imagen entera, así que en una tira larga las letras quedarían diminutas.
- Después se juntan los textos que un corte partió y se traduce la frase entera. Así funciona en el modo IA, en el modo local y en «Traducir detectados».

## Exportar

- **Exportar todo** (CBZ, ZIP, PDF…) y **Exportar PNG**: una página unida sale otra vez como sus páginas originales, con el mismo ancho, alto y orden.
- **PSD**: sale entera, porque un PSD con capas no se puede partir.

## Normalizar tamaño

Los textos que tocan el borde de arriba o de abajo de la página no cuentan para la media, pero sí se cambian.

## Archivos

- `app/server.py`:
  - rutas `POST /api/pages/merge`, `POST /api/pages/{id}/split` y `GET /api/cut_candidates`;
  - funciones `_read_parts` (lee parte por parte), `_cut_pairs` y `_same_bubble` (qué textos partió un corte), y `_shift_bubble` y `_shift_stroke`;
  - en la página, el campo `parts`: `[{name, y, dx, w, h}]`.
- `app/static/app.js`: `isMerged`, `renderParts` (exporta cortado), `mergeGroups`, `openCutDlg`, `splitPage` y `cutHint`; opciones en el menú Imagen; el texto «cortado» en la normalización.
- `app/static/index.html`: ventana `#cutDlg`.
- `app/static/app.css`: estilos `.cut-*`.
- `idiomas/en.json`: textos en inglés.
