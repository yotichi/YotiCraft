# Preparar capítulo

**Traducir ▾ → Preparar capítulo…**, o **Imagen → Preparar capítulo**, o **Abrir desde mis carpetas → Crear y preparar…**

Hace en orden lo que se hacía a mano, y guarda una versión antes de empezar:

1. **Detectar**: omite la portada, detecta los textos, une las páginas con globos cortados (apagado al inicio), y lee las
   cajas que el OCR no pudo leer.
2. **Parar antes de traducir** (encendido al inicio): muestra la lista para corregir lo detectado. Después,
   «Seguir: traducir y ajustar».
3. **Traducir y ajustar**: traduce, deja toda la letra al tamaño elegido (28 px en páginas de 850 de ancho) y pone la
   marca de agua si quieres.
4. **Gritos**: son los textos cuya letra original es más de 1,6 veces la típica del capítulo. Puedes agrandarlos, darles
   una fuente y ponerles uno de «Mis estilos» de efectos. Con todo apagado, solo salen en la lista.

Las opciones se recuerdan por serie, en cada navegador. Una serie nueva empieza con las últimas que usaste.

## Lista de revisión

Sale al final, y también en **Imagen → Revisar el capítulo**: cajas sin leer, textos sin traducir, los que no entran en su
globo, gritos, lo que quizá no sea diálogo, páginas omitidas y páginas sin la marca. Al tocar una se va a ella, y con
«Siguiente» se recorren todas.

- No borra ni achica nada solo: lo señala.
- Respeta los tamaños cambiados a mano.
- Se puede cancelar y seguir después: lo ya hecho no se repite.

## Trabajar mientras se prepara

La preparación corre en segundo plano: al empezar se cierra la ventana y queda una barrita abajo con el avance, «Ver» y
«Cancelar». Se puede editar, cambiar de página o abrir otro capítulo; los cambios van apareciendo solos y no te mueve de donde
estás. En el capítulo que se está preparando no se puede detectar ni traducir a la vez. La pestaña tiene que quedar abierta.
Por dentro: otra copia del programa en un marco invisible (`?fondo=1`), que se sincroniza como si fuera otra persona.

## Idioma del original y páginas sin texto

- **Cada obra recuerda su idioma** (en el programa, para todos los dispositivos). Se elige en «Preparar capítulo» o en
  Traducir ▾. Si nunca se eligió, se deduce de los capítulos ya leídos (coreano o japonés).
- **«Sin texto»**: una página de puro dibujo ya no sale como «Error» ni hace falta omitirla. No se vuelve a leer al traducir.
- **«Error»** queda para lo que falló de verdad, y la lista de revisión dice por qué. Si no se pudo leer ninguna página de
  las primeras 8, se para. Un capítulo entero sin leer sale con ✕, no con ✓.

Archivos: `app/static/preparar.js` (nuevo), `app.js`, `index.html`, `app.css`, `idiomas/en.json`.
Idioma y «Sin texto»: `app/server.py`, `app/local_reader.py`, `app/respaldo.py`.
