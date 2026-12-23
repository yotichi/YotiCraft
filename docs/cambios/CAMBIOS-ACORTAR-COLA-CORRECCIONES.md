# Acortar textos, varios capítulos seguidos y aprender de tus correcciones

## Acortar lo que no entra en su globo
En la lista de revisión, **Acortar los N con la IA…** (o «Acortar…» en uno solo). También en **Imagen → Acortar los textos
que no entran…** y con clic derecho sobre un texto en Capas. La IA propone versiones más cortas; el programa mide cada una y marca en
verde las que entran con el tamaño actual. Eliges una o escribes la tuya. Todos van en una sola consulta (de a 40 textos).

## Varios capítulos seguidos
En «Abrir desde mis carpetas» marca varios y toca **Crear y preparar…**; o abre **Preparar capítulo** y marca en
**Preparar también** los de la serie que falten por detectar. Van uno tras otro con las mismas opciones. Al final, cada uno
tiene su botón «Revisar». Si uno falla se sigue con el siguiente; si fallan dos seguidos, se para.
La pestaña tiene que quedar abierta y el PC sin suspenderse.

## Aprender de tus correcciones
Cada texto recuerda lo que propuso la IA. Si lo cambias, ese par es un ejemplo para las próximas traducciones de la serie,
también dentro del mismo capítulo.
- Se activa en **Traducir ▾ → Mis correcciones** (apagado al inicio). Cuántas se mandan: ⚙ → el mismo límite de «Otros capítulos».
- Se ven en **Editar → Lo que aprende de tus correcciones**; ahí puedes desmarcar las que no sirvan.
- Cambios de mayúsculas, signos o saltos de línea no cuentan.
- Vale para lo traducido desde esta versión: de antes no se guardaba lo que había propuesto la IA.
- Con Google Traductor se anotan, pero no se pueden usar.

Archivos: `app/static/acortar.js` (nuevo), `preparar.js`, `app.js`, `index.html`, `app.css`, `app/memoria.py`, `llm.py`,
`server.py`, `idiomas/en.json`. Los ejemplos desmarcados se guardan en `data/correcciones.json`.
