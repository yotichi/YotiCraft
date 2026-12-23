# Marca de agua

**Imagen → Marca de agua…** Pone tu marca en las páginas que elijas. En cada página es un elemento aparte: cambiarla en una no afecta a las demás.

## La versión estándar

- **Crearla:** desde una imagen (PNG con transparencia o cualquier otra) o desde un texto, con su fuente, color y contorno. Puedes tener varias. Sirven para todos los capítulos.
- **Cómo se ve:** tamaño (en % del ancho de la página), opacidad (100 % = sin transparencia) y rotación.
- **Dónde va:** arrástrala en la vista previa o elige una de las 9 posiciones. Se mide desde el lado más cercano, así que en páginas de distinto alto queda a la misma distancia de esa esquina.
- **En qué páginas:** en todas, cada cierta cantidad («cada 3, desde la 1») o solo en las que escribas («1, 5-8, 20»). El número es el de la lista de páginas.

**Poner en el capítulo** la aplica. Si después cambias la versión estándar o las páginas, púlsalo otra vez: se actualizan las que ya estaban y se quita de las que ya no corresponden.

Las marcas no se ponen solas en un capítulo nuevo: hay que abrir la ventana y pulsar **Poner en el capítulo**.

## Cambiarla en una página

Con la herramienta Mover, toca la marca en la página:

- **Moverla y girarla** como un texto.
- **Tamaño:** arrastra una esquina. No se deforma.
- **Cortarla:** arrastra un lado hacia adentro. Hacia afuera devuelve lo cortado; también está **Quitar el corte**.
- **Ocultar partes…:** pinta encima para taparla solo en una zona, por ejemplo donde cubre una cara.
- **Eliminar de esta página**, o Supr.
- **Volver al estándar** la deja como al principio. **Usar como estándar** hace lo contrario: esa versión pasa a ser la estándar.

Con **Respetar las páginas que cambié a mano** (marcado por defecto), volver a aplicarla no toca esas páginas ni la pone de nuevo donde la eliminaste.

## Detalles

- Va encima de todo, también de los textos. Sale en todas las exportaciones; en PSD, como una capa aparte.
- **Quitar del capítulo** la saca de todas las páginas. Ctrl+Z la devuelve página por página.
- La detección, la traducción y «Normalizar tamaño» no la toman en cuenta. Volver a detectar no la borra.
- En una página unida hay una sola marca para toda la página larga.
- Si otra persona tiene elegida la marca de una página, ese cambio no se guarda en esa página (igual que con los textos).

## Archivos

- `app/server.py`: `GET/POST /api/marcas`, `PUT/DELETE /api/marcas/{id}`. Las marcas quedan en `data/marcas`, que no se publica en GitHub.
- `app/static/app.js`: sección «marcas de agua» (`WM`, `wmBox`, `wmApply`, `markProps`); cambio de tamaño y corte en `resizeDrag`.
- `app/static/render.js`: `drawMark`.
- En la página: una caja (`mode: "box"`) con `img: {url, w, h, crop}` y `wm: {id, sig}`.
- `app/static/index.html` (`#wmDlg`), `app/static/app.css` (`.wm-*`), `idiomas/en.json`.
