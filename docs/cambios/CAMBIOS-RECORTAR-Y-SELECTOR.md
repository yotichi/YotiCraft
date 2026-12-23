# Selector de capítulos por serie y herramienta Recortar

## Selector de capítulos

El selector de arriba mostraba todos los capítulos de todas las series en una sola lista. Ahora:

- Se abre con **solo la serie en la que estás** desplegada. Las demás ocupan una línea, con su cantidad de capítulos.
- Al tocar otra serie se despliega esa y se pliega la anterior. Eso no cambia de capítulo: solo se cambia al tocar uno.
- El **buscador** encuentra capítulos de cualquier serie, por ejemplo «noa 12». Intro abre el primero.

La Biblioteca (☰) sigue igual, para organizar series y capítulos.

## Recortar una página

Herramienta **Recortar** en la barra, o **Imagen → Recortar la página…**. Lo que se ve en rojo es lo que se quita.

| Modo | Qué hace |
|---|---|
| **Dejar solo el área** | Arrastra un borde o una esquina hacia adentro, o dibuja el área que quieres dejar. Arrastrando solo el borde derecho se recorta la derecha de toda la página |
| **Quitar una franja a lo ancho** | Marca una franja de en medio: se quita de lado a lado, y lo de arriba se junta con lo de abajo |
| **Quitar una franja a lo alto** | Igual, pero de arriba abajo: se juntan izquierda y derecha |

**Recortar** o Intro aplica. **Reiniciar** o Esc vuelve a empezar.

- Los textos, trazos, borrados y capas de píxeles se mueven a su nuevo lugar.
- Si el centro de un texto está en la parte que se quita, el texto se va con ella. Antes de recortar se avisa cuántos son.
- Un trazo que cruzaba la franja queda en dos pedazos, uno a cada lado de la unión.
- En una página unida se ajusta el tamaño de cada página original, y al exportar se separa con las medidas nuevas.
- Un trazo hecho con simetría que cruza una franja puede quedar corrido en su reflejo.

**Deshacer:** Ctrl+Z justo después de recortar, o **Imagen → Deshacer el recorte de la página**. Vuelve la página completa como estaba en ese momento, sin volver a comprimirla. Se pierde lo hecho después del recorte, por eso pregunta antes. Con varios recortes seguidos se deshacen de a uno. No se puede deshacer si después uniste o separaste la página.

## Además

Al unir páginas se guarda antes lo pendiente. Un cambio hecho menos de un segundo antes de unir se podía perder.

## Archivos

- `app/server.py`: `POST /api/pages/{id}/crop` y `/uncrop`, clase `_Crop`, `_crop_before`, `_drop_page_files`. La página de antes queda en la carpeta `recortes` del capítulo.
- `app/static/app.js`: `openProjPop`, `buildProjPop`; `cropRect`, `cropDown`, `cropDraw`, `cropApply`, `uncropPage`, `swapPage`.
- `app/static/index.html`: el botón `#projBtn` reemplaza al desplegable `#projSel`.
- `app/static/app.css`, `idiomas/en.json`.
