# Botón «Cancelar» para los procesos largos

Mientras corre un proceso largo aparece **✕ Cancelar** en la barra de abajo, al lado del mensaje. En la
tablet también se ve. **Esc** hace lo mismo cuando no estás escribiendo ni en otro modo con Esc propio.

## Qué se puede cancelar

| Proceso | Qué pasa al cancelar |
|---|---|
| Detectar / Traducir esta página | La página queda como estaba (textos, parches y estado). |
| Detectar todo / Traducir todo | Las páginas ya terminadas quedan hechas; la que estaba en curso y las que faltaban quedan como estaban. |
| Traducir detectados | Ningún texto cambia (es una sola consulta). |
| Modo local por tandas | La tanda en curso queda como estaba; las anteriores quedan hechas. |
| Retraducir un globo (↻) | El globo queda igual. |
| Leer zona | No se agrega nada. |
| Borrar IA (LaMa) | No se aplica el borrado. |
| Volver a borrar todos los globos | Se detiene entre globo y globo (el que estaba en curso termina). |
| Exportar todo (CBZ/ZIP/PSD) | Se detiene al preparar la siguiente página, o se corta la descarga. |

## Cómo funciona

- Cada proceso tiene un id. Sus pedidos lo mandan en la cabecera `X-Trabajo` (`api(..., { job: true })`).
- «Cancelar» corta el pedido en el navegador y llama a `POST /api/cancel {job}`.
- Lo que el programa ya estaba haciendo (preguntarle a la IA, leer con el OCR) no se puede cortar a la mitad.
  Termina en segundo plano y su resultado se descarta con `_check_cancel()` (respuesta 409 «Cancelado»),
  **antes** de borrar los parches viejos de la página. Por eso la página nunca queda a medias.
- En la tanda del modo local, la última revisión se hace antes de reemplazar los parches de todas sus
  páginas juntas.
- La interfaz se libera enseguida; el trabajo descartado puede seguir usando la IA unos segundos.

Código: `JOB`, `jobStart`, `jobEnd`, `jobCancel`, `jobCheck`, `isCancel` en app.js; `CANCELLED`,
`/api/cancel` y `_check_cancel` en server.py.
