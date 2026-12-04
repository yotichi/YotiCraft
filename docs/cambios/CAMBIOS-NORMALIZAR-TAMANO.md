# Normalizar tamaño de texto

Sirve para poner todos los textos del capítulo, o de la página, en un mismo tamaño de letra. Después vas ajustando a mano los casos especiales.

## Dónde está

- **Imagen → Normalizar tamaño de texto…**: abre la ventana con «Todas las páginas» elegido.
- **Propiedades → Página → Tamaño de texto → Normalizar tamaño de texto…**: abre la ventana con «Solo esta página» elegido.

## La ventana

- **Alcance**: Todas las páginas o Solo esta página. Las páginas marcadas como «Omitir al traducir» no se cuentan.
- **Qué entra en el cálculo**: los textos con contenido y visibles. Las cajas para tapar quedan fuera. Las onomatopeyas también, salvo que marques **Incluir onomatopeyas (SFX)**.
- **Histograma**: muestra los tamaños actuales de los textos.
  - En color, la parte que cuenta para la media.
  - Con borde blanco, la barra donde cae el tamaño objetivo.
- **Recortar extremos (0–25 %, 15 % por defecto)**: descarta ese porcentaje de los textos más chicos y el mismo de los más grandes, y promedia el resto. Esa es la **media recortada**.
  - Con 0 % es la media normal.
  - También se muestran el mínimo, el máximo y la mediana.
- **Textos cortados por el borde**: los que tocan el borde de arriba o de abajo de la página (un globo que sigue en otra página) tienen la letra más chica y no cuentan para la media, pero sí se cambian. Si siguen en la otra página, conviene unirlas (ver `CAMBIOS-UNIR-PAGINAS.md`).
- **Tamaño objetivo**: viene lleno con la media recortada. Puedes escribir otro número; **↺ media** vuelve a poner la media.

## Al aplicar

- Cada texto queda **exacto** en el tamaño objetivo, aunque se salga de su globo.
- Antes de aplicar se listan los textos que se saldrían. Al tocar uno se abre su página con ese texto elegido.
- Si un texto tiene letras con un tamaño propio, esas letras se escalan en la misma proporción.
- Cada página guarda un paso de historial, así que se deshace con Ctrl+Z en cada página.

**Páginas de distinta resolución**: el tamaño se iguala según cómo se ve, no en píxeles. El número de la ventana corresponde a una página tan ancha como la que tienes abierta; en las demás se convierte en proporción a su ancho.

## Ajustes a mano

Cada texto recuerda el tamaño que le puso la última normalización (`normSz`). Si después lo cambias a mano y vuelves a normalizar con **Respetar los que cambié a mano después de normalizar** marcado (viene así por defecto), ese texto no cuenta para la media ni se cambia.

## Archivos

- `app/static/app.js`: `openNormSize`, `nszCollect`, `nszTrimmed`, `nszRender`, `nszOverflow`, `nszApply`, `nszFit`; opción en el menú Imagen y sección en Propiedades → Página.
- `app/static/index.html`: ventana `#nszDlg`.
- `app/static/app.css`: estilos `.nsz-*`.
- `idiomas/en.json`: textos en inglés.
