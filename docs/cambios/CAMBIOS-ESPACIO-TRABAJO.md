# Espacio de trabajo con perfiles

Cada persona puede distribuir la pantalla a su gusto y guardar varias distribuciones como **perfiles**.

## Cómo se usa

**Ver → Editar espacio de trabajo…** (o **Ctrl+Alt+E**). Abajo aparece una barra azul y cada elemento editable
queda con un borde punteado.

- **Mover:** arrastra un botón o bloque a otro lugar de su barra o a **otra barra**. Por ejemplo,
  «Traducir todo» a la columna de herramientas. Una línea amarilla muestra dónde va a quedar.
- **Ocultar / mostrar:** un clic sobre el elemento. En modo edición lo oculto se ve transparente, así que con
  otro clic vuelve. Fuera del modo edición desaparece. **Ocultos (n) ▾** los lista para mostrarlos de a uno o
  todos.
- **Paneles** (Herramientas, Páginas, Propiedades, Capas e historial). Cada uno tiene en modo edición:
  - **⧉ Flotar:** pasa a una ventana que mueves desde su barra de título y agrandas desde la esquina.
    **⇲** la vuelve a acoplar y **✕** la oculta.
  - **→ / ← Lado:** pasa el panel acoplado al otro lado de la pantalla.
  - **Ancho:** el borde azul del panel de Páginas y del de Propiedades/Capas se arrastra para cambiarlo.
- **Perfiles:** Nuevo (empieza como el original), Duplicar, Renombrar, Borrar, y Restablecer (el perfil
  vuelve a la distribución original sin borrarse). La lista de la barra cambia de perfil.
- **Listo** o **Esc** salen del modo edición. Todo se guarda solo.

Lo que no se puede ocultar: el menú (ahí está «Editar espacio de trabajo»). Si algo queda muy mal, abre la app
con **`?espacio=original`** al final de la dirección (por ejemplo `http://127.0.0.1:7870/?espacio=original`).
Así se ve la distribución original esa vez, sin borrar los perfiles.

## Panel Propiedades

En modo edición también se edita lo de adentro del panel Propiedades:
- Clic en el título de una sección (Texto, Carácter, Efectos…) la oculta o la muestra. Clic en una fila o en un
  botón (por ejemplo «Eliminar») oculta solo eso.
- Arrastra una sección para cambiarla de lugar. Arrastra una fila para moverla dentro de su sección.
- El panel se rearma con cada texto o página, y el perfil se vuelve a aplicar cada vez. Lo oculto aparece en
  «Ocultos» como «Propiedades: …».

## Paneles en cualquier zona

- Hay dos columnas acopladas: izquierda y derecha. Páginas, Propiedades y Capas pueden ir en cualquiera,
  arriba o abajo.
- En modo edición cada uno de esos paneles tiene un asa **✥**. Arrástrala: se marca la columna de destino y
  una línea amarilla muestra dónde queda.
- **Lado** pasa el panel a la otra columna (al final).
- Una columna sin paneles desaparece. Su ancho se cambia arrastrando el borde que da al lienzo.
- El último panel de cada columna ocupa el alto que queda.
- Entre dos paneles de una misma columna hay una barra divisoria: arrástrala con el mouse (o el dedo) para
  agrandar uno y achicar el otro. Funciona siempre, no solo en modo edición, y se guarda en el perfil. Doble
  clic en la barra vuelve al alto de siempre.
- En pantallas chicas los paneles vuelven a ser hojas, como siempre. Al volver a la pantalla ancha se
  recupera la distribución.

## Dónde se guarda

- En el programa, por persona: el nombre que eligió al entrar, en `data/espacios/<persona>.json`. Así la
  misma persona ve sus perfiles en el PC y en la tablet.
- Cada dispositivo recuerda qué perfil usa.
- Sin nombre elegido, se guarda solo en ese navegador.
- Rutas: `GET /api/workspaces?user=…` y `PUT /api/workspaces`.

## Pantallas chicas

En pantallas angostas (menos de 900 px de ancho) los paneles son hojas que se abren con los botones de arriba.
Ahí los paneles flotantes y los lados no se aplican, pero lo oculto y el orden de las barras sí.

## Código

- `app/static/workspace.js`: todo el módulo.
- app.js: `buildToolbox` conserva lo que se trajo de otra barra y avisa con `wsAfterToolbox`; el menú Ver
  tiene la entrada nueva.
- index.html: los idiomas van juntos en `.tr-langs`.
- Estilos al final de app.css.
- server.py: `/api/workspaces`.

## Corrección: tablet y celular

El orden de los paneles de escritorio se aplicaba también en pantallas chicas. Eso causaba dos problemas:
- las herramientas aparecían arriba en vez de abajo;
- la hoja de Propiedades quedaba recortada, ocupando solo una parte de su alto.

Ahora, en pantallas chicas, `wsSides` quita el orden y los anchos que pone en línea y deja que mande el CSS de pantallas chicas. Además, el panel de la hoja ocupa todo su alto. En el PC no cambia nada.

