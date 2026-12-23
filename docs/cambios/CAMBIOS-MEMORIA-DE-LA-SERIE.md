# Memoria de la serie

## Revisar la coherencia — Editar → Revisar la coherencia de la serie…

Compara los originales con sus traducciones en todos los capítulos de la serie. **No usa la IA.** Muestra:

- **No sigue tu glosario:** el original trae un término del glosario (líneas «original = traducción») y la traducción no.
- **Nombres escritos de varias formas:** «Rihito-kun» y «Rihito», «Tachibana-san» y «Tachibanasan». Un grito («Rihito-kuuun») o un tartamudeo («Ri-Rihito») no cuentan como otra forma. Lo que puede ser a propósito viene **sin marcar** y con un aviso: «cambia el trato» (Rihito / Rihito-kun) y «sin guion» (Tachibanasan).
- **Frases iguales traducidas distinto** (5 letras o más). Vienen sin marcar: muchas veces está bien que cambien.

En cada una se elige (o se escribe) la correcta, se ve el antes y el después de cada línea y se desmarca lo que no se quiera tocar. Clic en una línea la abre en su página; **← Volver a la coherencia** regresa. Opcional: **Añadirlo al glosario de la serie**. **Está bien así: ocultar** la quita de la lista.

Antes de corregir se guarda una versión de cada capítulo que cambia. **Deshacer la última corrección** devuelve los textos (no lo añadido al glosario), mientras no se recargue la página.

**Opcional, gasta consultas:** marcar **Buscar también con la IA…** y pulsar el botón. Encuentra términos que cambian de palabra (una profesión, un cargo). Dice antes cuántas consultas gasta y se puede cancelar.

## Referencia de otros capítulos al traducir — menú Traducir → «Otros capítulos»

Sin marcar por defecto; se recuerda en cada dispositivo. Marcada, cada consulta a la IA lleva los nombres y las frases parecidas de los demás capítulos de la serie, como referencia. El glosario manda sobre esto. A la IA se le dice que es solo para la escritura de los nombres y los términos: cómo se tratan los personajes lo decide la escena.

- Cuántos ejemplos como máximo: ⚙ Configuración (10, 20 o 40).
- La ventana negra del programa muestra cuánto agregó en cada consulta («[memoria] … tokens más»).
- Si la IA lee la página desde la imagen, solo van los nombres más usados, porque el texto aún no se conoce.
- Con Google Traductor no tiene efecto.

Archivos: `app/memoria.py` y `app/static/coherencia.js` (nuevos), `app/llm.py`, `app/server.py`, `app/static/app.js`, `buscar.js`, `index.html`, `app.css`, `idiomas/en.json`. Lo ocultado queda en `data/coherencia.json`.

## Arreglado: «Tachibana--san»

Al partir una palabra larga entre dos líneas, el programa agregaba un guion aunque la palabra ya tuviera uno ahí. Ahora corta en el guion que ya existe («Tachibana-» / «san») y no agrega otro (`wrapWords` en `render.js`).
