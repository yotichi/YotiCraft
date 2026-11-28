# 8. Textos y capas

## 8.1 Qué es un «texto»

Cada globo detectado (o creado a mano) es un objeto dentro de `state.bubbles`. No es una imagen: es
una receta que el render usa para componer el texto encima de la página.

| Campo | Para qué |
|---|---|
| `id` | Identificador corto; también nombra sus archivos de borrado |
| `kind` | `bubble`, `narration`, `sfx`, `background` o `manual` |
| `name` | Nombre opcional en el panel de capas |
| `orig` | Texto original leído (editable, para corregir el OCR) |
| `text` | Traducción |
| `src` | Caja original detectada `[x, y, w, h]` |
| `box` | Caja donde se dibuja el texto |
| `patch` | Borrado: `{x, y, w, h, url}` de la imagen sin el original |
| `xpatch` | Lista de parches adicionales (al unir dos textos que compartían globo) |
| `patchOrig` | Imagen del borrado original, para que «Devolver» siga funcionando tras editarlo a mano |
| `shape` / `shapeAt` | Silueta del globo, fila por fila, y su origen |
| `method` | Cómo se borró: `bubble`, `inpaint` o `lama` |
| `mode` | Qué hay debajo: `text` (borrado), `box` (caja de color) o `none` |
| `show` | Visible u oculta |
| `font`, `size`, `color`, `bold`, `italic` | Tipografía |
| `lh`, `ls`, `align` | Interlineado, espaciado entre letras, alineación |
| `outline`, `outlineColor`, `outlineW` | Contorno |
| `rot`, `opacity` | Giro y transparencia |
| `flow`, `spread` | Renglones fijos o vertical; repartir líneas |
| `shapeMode`, `tpoly`, `tzones` | Forma de la caja de texto |
| `rich` | Formato por tramos del texto |
| `tmask` | Máscara que oculta partes del texto |
| `grp`, `lock`, `label` | Grupo, bloqueo y etiqueta de color |
| `added` | Lo agregaste tú: sobrevive a un «Detectar» nuevo |

Los textos **no** guardan el original de la página: eso está en `pages/`. Por eso ocultar la capa
de limpieza muestra el original debajo del texto traducido.

## 8.2 Crear, mover, cambiar tamaño y girar

- **Crear**: con **Texto (T)** o **Caja (U)** se arrastra un rectángulo; si el arrastre es mínimo, se
  crea una caja de tamaño estándar en el centro de la vista (`viewCenterBox`). Al crear un texto se
  enfoca el cuadro de escritura.
- **Mover**: arrastrando con **Mover (V)**; con varias capas elegidas se mueven todas. Las flechas
  mueven 1 px (Mayús: 10 px).
- **Cambiar tamaño**: las asas del marco. La forma del globo se reescala con la caja
  (`scaleShape`), para que el texto siga llenando el espacio real.
- **Girar**: el círculo de arriba. Con Mayús va de 15° en 15°; el deslizador de Propiedades va de
  −180° a 180° y con doble clic vuelve a 0.
- **Duplicar / eliminar**: desde Propiedades o el panel de capas.

## 8.3 Tipografía y ajuste

**Fuente**: por defecto, Comic Neue en negrita para diálogo y Bangers para SFX (se cargan al
inicio). Puedes elegir cualquiera de las fuentes del sistema o las que agregaste (sección 11).

**Tamaño**: si está en **Auto**, el render busca el mayor tamaño que quepa en la forma, entre 6 y
140 px, con búsqueda binaria (`layoutPlain`, `render.js:633`). Si escribes un número, se respeta.

**Formato por partes** (`b.rich`): seleccionando un trozo del texto puedes darle otra fuente,
tamaño, color, contorno, negrita o cursiva. Por dentro se guarda como tramos `{t, r}` con los
cambios; el texto plano sigue siendo `b.text`. El render dibuja el texto en dos pasadas (primero
todos los contornos, después todos los rellenos) para que un tramo con contorno no tape al de al
lado.

**Contorno**: `auto` elige blanco o negro según la luminancia del fondo (para cajas, SFX y texto
sobre dibujo), o se fuerza `none`, `white`, `black` o un color propio. El grosor va de 2 % a 60 %
del tamaño de letra (0,2 por defecto).

**Interlineado** (70–220 %) y **espaciado entre letras** (−10 a 30 px) se aplican al dibujar.
**Alinear** afecta a las líneas dentro de la caja.

## 8.4 Formas de la caja de texto

El texto no siempre llena un rectángulo: un globo redondo, una nube o una zona dibujada a mano
tienen otra silueta.

| Forma | Comportamiento |
|---|---|
| **Globo detectado** (`shape`) | Usa la silueta que devolvió el borrado: para cada fila sabe el ancho disponible |
| **Rectángulo** | Todo el ancho de la caja |
| **Elipse** | Ajusta cada línea al ancho de la elipse |
| **Zona dibujada** (`tpoly`) | Lazo o puntos: el texto sigue ese contorno |
| **Varias zonas** (`tzones`) | Reparte el texto entre varias zonas, un salto de línea por zona |
| **Vertical** (`flow: "vertical"`) | Cada renglón es una columna, de derecha a izquierda |
| **Respetar mis renglones** (`flow: "lines"`) | No reparte: cada salto de línea queda tal cual |
| **Repartir líneas** (`spread`) | Separa las líneas para llenar todo el alto |

El texto vertical se usa para chino, japonés o coreano cuando la traducción debe ir en columnas.
Con `flow` puesto, la forma de la caja deja de usarse (el texto ocupa toda la caja).

## 8.5 Máscara del texto y borrado retocado

- **Pintar máscara**: pinta sobre el texto para ocultar partes (por ejemplo, donde taparía a un
  personaje). No toca la imagen: se guarda un PNG `m_…` y el render recorta el texto con él. Con
  **Mostrar** se quita.
- **Editar borrado**: retoca a mano el parche de borrado. La goma devuelve el original y
  «Devolver» recupera lo borrado; tiene su propio deshacer (hasta 40 pasos). Al guardar se sube
  como un parche nuevo (`e_…`), así el anterior queda para deshacer.
- **Borrar de nuevo aquí**: vuelve a borrar usando la caja actual del texto. Sirve si el borrado
  quedó mal o si cambiaste el método en Configuración.
- **Unir con otro texto**: une dos globos que en realidad son el mismo diálogo; conserva el texto
  de ambos y el borrado del primero.

## 8.6 Estados de un texto

- **Pendiente**: tiene `orig` y no tiene `text`. Se dibuja con marco naranja y dice «sin traducir»
  en el panel.
- **Traducido**: tiene `text`.
- **Caja**: `mode:"box"`, no es texto y no se traduce.
- **Oculto**: `show:false`; no se dibuja ni se exporta.

Los textos pendientes son los que alimentan **Traducir detectados** y la segunda fase de
**Traducir todo**: no se vuelve a leer la imagen, solo se traduce el texto.

## 8.7 Capas

El panel de capas muestra, de arriba abajo:

1. **Textos**: uno por globo, con su ojo.
2. **Pintura**: una o varias capas, cada una con su opacidad.
3. **Limpieza**: los parches de los globos y las cajas. Ocultarla permite comparar con el original.
4. **Fondo**: la página original, con candado: no se puede borrar ni editar.

### Capas de pintura: trazos o píxeles

| | Capa de trazos | Capa de píxeles |
|---|---|---|
| Qué guarda | Cada trazo, con su pincel y sus puntos | Un PNG por versión |
| Deshacer | Trazo por trazo | Rectángulos, como Krita |
| Borrador | Quita el trazo de la capa | Borra píxeles de verdad |
| Mezcla (smudge) | No (no hay píxeles debajo) | Sí |
| Convertir | «Convertir en capa de píxeles» | — |
| Archivos | Dentro de `pages.json` | `raster/<página>_<capa>_<versión>.png` |

Se crean con **✚** (trazos), **▦** (píxeles), `Ctrl+Mayús+N` o **Insert** con el perfil de Krita.
La capa de píxeles guarda **solo la parte que cambió** al guardar, por eso pintar en una página
grande no hace lento el guardado.

### Grupos, orden y visibilidad

- Arrastra una capa sobre otra para reordenar; `Ctrl+]` / `Ctrl+[` también sirven.
- **Grupos** (carpetas) con `Ctrl+G`; se pueden plegar, ocultar, atenuar y desagrupar
  (`Ctrl+Alt+G`).
- **Aislar** (`Alt+clic` en el ojo): se ve solo esa capa. Otra vez para ver todo.
- **Bloquear**: impide mover o pintar en esa capa (posición y píxeles).
- **Etiqueta de color**: marca visualmente una capa.
- **Duplicar** (`Ctrl+J`), **fusionar con la de abajo** (`Ctrl+Alt+M`), **capa nueva desde lo
  visible**, **vaciar** y **eliminar**.
- **Copiar / cortar / pegar** capas funciona incluso entre páginas y capítulos: el portapapeles
  interno guarda el objeto y sus recursos.

## 8.8 Selección

La herramienta **Seleccionar (S)** crea una máscara (`S.msel`) con:

- **Formas**: rectángulo (`Ctrl+R`), elipse, lazo, puntos o varita (por tolerancia de color).
- **Operaciones**: reemplazar, sumar (Mayús), restar (Alt) e intersección.
- **Ajustes**: crecer, difuminar y contorno.

Con una selección activa:

- el pincel **pinta solo dentro** de lo marcado;
- `Supr` borra lo marcado en la capa activa;
- `Ctrl+C` / `Ctrl+X` copian o cortan solo lo marcado y lo pegan como capa nueva;
- `Ctrl+Alt+C` copia lo que se ve (todas las capas);
- `Ctrl+T` transforma solo lo marcado;
- **Rellenar** y **borrar** actúan sobre la selección.

La selección no se guarda en la página: es una ayuda de trabajo.

## 8.9 Transformar una capa

`Ctrl+T` abre un marco con asas para mover, escalar y girar. Si la capa es de trazos, primero se
convierte a píxeles (con aviso). Al aplicar, el resultado se escribe en los píxeles de la capa y
queda un paso de historial («Transformar capa»). Se puede cancelar con `Esc`.

## 8.10 El texto también se puede editar fuera del programa

**Textos del capítulo** (menú Editar/Herramientas) muestra dos columnas: los originales numerados
en orden de lectura y las traducciones actuales. Puedes copiar los originales, traducirlos donde
quieras (otra IA, un documento) y pegar las traducciones con los mismos números. Acepta `12.`,
`12)`, `12:` y `12 -`; las líneas que empiezan con `#` son títulos y no cuentan. Al aplicar,
escribe cada traducción en su texto y deja un paso de historial por página.

Siguiente: [Render y vista](09-render-y-vista.md).
