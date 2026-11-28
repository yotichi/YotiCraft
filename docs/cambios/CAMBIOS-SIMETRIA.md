# Simetría del lienzo: ahora es parte del programa

Antes era el complemento `plugins/simetria-lienzo`, con sus botones siempre en la barra de arriba.

## Dónde está

- Los botones de **reflejo horizontal** y **reflejo vertical**, cada uno con su ▾ de opciones, van en la barra de
  opciones de la herramienta, junto a «Borrador».
- Solo aparecen con el **Pincel** (también en modo borrador) y con **Restaurar**. Con Mover, Texto o Borrar IA
  no aparecen.
- Los ejes (líneas punteadas) y sus asas sobre el lienzo también se ven solo con esas herramientas. Al volver
  al pincel, siguen donde estaban.
- Las opciones (▾) son: activar, ocultar el eje, bloquear su posición, posición exacta en px y centrar.
  Esc o un clic afuera las cierran.

Todo lo demás funciona igual que antes:
- **Asa:** arrastrar mueve el eje; doble clic lo centra; flechas ajustan 1 px (Mayús: 10 px).
- **Reflejos:** con los dos activos salen cuatro copias del trazo, y Restaurar copia el original en el lugar
  reflejado.
- **Pinceles sin reflejo:** mezcla, clon, filtro y fusión Parallel avisan y pintan sin reflejo.

Los trazos reflejados hechos con el complemento se siguen viendo igual: usan el mismo dato
(`s.craftSymmetry`). Encendido, oculto y bloqueado se recuerdan en el dispositivo con la misma clave que usaba
el complemento.

## Código

- render.js: `strokeSym`, `symTransforms`, `drawStroke`, que dibuja los reflejos sobre `drawStrokeOne`, y
  `liveRender`.
- raster.js: `strokeRect`, que cubre los reflejos, sobre `strokeRectOne`.
- app.js: `SYM`, `symState`, `symTag` (se llama en `startPaintStroke`), `symCtlHtml`, `symWire`,
  `symRefresh` (se llama en `paintUI`) y `symOptions`.

El complemento quedó desactivado y vacío, así que no se duplica aunque siga activado. Se puede borrar la
carpeta `plugins/simetria-lienzo`.
