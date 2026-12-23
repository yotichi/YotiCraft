# Versiones anteriores, papelera, archivos .yoti y copias automáticas

Todo está en el menú **Archivo**.

## Versiones anteriores

- Se guarda una versión del capítulo **cada 10 minutos mientras trabajas**, solo si cambiaste algo.
- Otra **antes de lo que cambia muchas páginas a la vez**: traducir o detectar todo, unir páginas, borrar todas, quitar números y créditos, normalizar tamaños, pegar traducciones, poner o quitar la marca de agua, leer muchas cajas vacías y volver a otra versión. La misma acción repetida en menos de 10 minutos cuenta como una (la de antes de la primera). Quedan las 10 últimas.
- Recortar, deshacer un recorte y separar una página no crean versiones.
- **Guardar una versión ahora…** guarda una con el nombre que quieras. Esas no se borran solas.
- **Ver cambios** muestra qué páginas son distintas y permite recuperar **solo una**.
- **Volver a esta** devuelve todo el capítulo. Lo que tenías queda guardado como otra versión, así que se puede volver.
- Las automáticas de las últimas 24 horas quedan todas; de los días anteriores, la última de cada día, hasta 30 días. La más nueva queda siempre.
- **Tope de 100 MB por capítulo** (tu trabajo actual no cuenta)**:** al pasarlo se borran primero las automáticas más viejas. Nunca tu trabajo actual, las guardadas a mano ni la última de cada día; si aun así no alcanza, la ventana avisa.
- **Liberar espacio** borra las automáticas del capítulo y deja la más nueva y las guardadas a mano.
- Ocupan poco: cada página se guarda **solo cuando cambia**, y las imágenes no se copian, solo se dejan de borrar mientras alguna versión las use.
- No incluyen el glosario ni el nombre del capítulo.

## Papelera

Los capítulos, las páginas y las series que borras quedan 30 días en **Archivo → Papelera…**. **Recuperar** los devuelve a donde estaban. El espacio del disco se libera cuando se borran de la papelera.

## Archivos .yoti

- **Guardar el capítulo / la serie en un archivo (.yoti)** descarga un archivo con todo: imágenes, textos, capas, retoques, glosario, marcas de agua, puntas de pincel y tus fuentes añadidas.
- Las fuentes instaladas en Windows no van dentro: al abrirlo en otro PC, el programa avisa cuáles faltan.
- **Abrir un archivo .yoti…**, el botón ＋, arrastrarlo a la ventana o **Abrir desde mis carpetas**. Siempre crea un capítulo nuevo: nunca pisa uno que ya tengas.
- No lleva las versiones anteriores, ni tus API keys, ni la configuración.

## Copias automáticas

Eliges una carpeta y cada cuánto. El programa guarda ahí un .yoti por capítulo, ordenados por serie, y solo repite los que cambiaron. Quedan la última copia y la anterior.

- Solo se hacen con el programa abierto (revisa cada 10 minutos).
- Avisa si la carpeta está en el mismo disco que el programa, y también si una copia falla.
- No incluyen los pinceles importados, los perfiles del espacio de trabajo ni «Mis estilos».

## Archivos

- `app/respaldo.py` (nuevo): todo lo del servidor. `app/static/respaldo.js` (nuevo): las ventanas.
- `app/server.py`: `save_index` guarda la versión automática; lo que antes borraba archivos del capítulo ahora usa `respaldo.discard`.
- En el disco: `<capítulo>/versiones/`, `data/papelera/`, `data/respaldo.json`, `data/temporal/`. Nada de esto se publica en GitHub.
