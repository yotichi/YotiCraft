# Buscar y reemplazar

**Editar → Buscar y reemplazar…** o **Ctrl+F**. Es una ventanita que no bloquea la página: se corre sola para no tapar el texto y se puede arrastrar.

- **Dónde buscar:** toda la serie, este capítulo o esta página.
- **Contador «3/128»:** en cuál vas y cuántas veces aparece. ▲ ▼ (o Intro / Mayús+Intro) pasan una por una: abre el capítulo y la página, y elige el texto.
- **Reemplazar:** la primera vez te muestra dónde está; al pulsarlo de nuevo la cambia y pasa a la siguiente.
- **Ver la lista:** todas, por capítulo, con el antes y el después. Desmarca las que no quieras cambiar.
- **Reemplazar todas:** cambia las marcadas. **Deshacer el último reemplazo** las devuelve, mientras no recargues la página.
- **Palabra completa** (marcado): «Noa» no encuentra «Noah».
- **Distinguir mayúsculas** (sin marcar): encuentra «Noa» y «NOA», y lo que está en mayúsculas se reemplaza en mayúsculas.
- También busca en el **glosario** de la serie y de los capítulos, para que las próximas traducciones usen el nombre nuevo.
- Conserva el formato por partes (color, fuente…) y encuentra una frase aunque esté partida en dos líneas.
- Antes de «Reemplazar todas» se guarda una versión de cada capítulo que cambia.
- Un texto que otra persona está editando no se toca, y se avisa.
- Busca en las traducciones, no en el texto original.

Archivos: `app/buscar.py` y `app/static/buscar.js` (nuevos), `app/server.py`, `app/static/app.js`, `index.html`, `app.css`, `idiomas/en.json`.
