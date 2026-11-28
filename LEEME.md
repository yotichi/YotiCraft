# YotiCraft

Traductor y editor de manga: dedicado a la traducción de páginas y al dibujo sobre ellas.

Traduce páginas de manga, manhwa o cómic con IA. La app encuentra los globos, lee el texto, lo traduce con contexto y borra el texto original. Después puedes corregir todo en un editor y exportar un `.cbz`.

## Instalación (una sola vez)

Haz doble clic en **`instalar.bat`**. Antes de instalar nada revisa que esté todo y, si falta algo, lo dice claro y ofrece arreglarlo (siempre pregunta antes):

- **Windows de 64 bits.** En PC con procesador ARM avisa y pregunta si seguir.
- **La carpeta:** si está dentro de «Archivos de programa» avisa (ahí Windows no deja escribir sin ser administrador).
- **Espacio libre:** hacen falta unos 4 GB (librerías y modelos).
- **Internet:** la instalación descarga las librerías, y la primera vez que se usa cada función se bajan los modelos (detector 95 MB, LaMa 208 MB, manga-ocr ~450 MB).
- **Python 3.10 o superior, de 64 bits.** Si no está (o es de 32 bits, o muy antiguo), ofrece instalar **Python 3.12** solo para tu usuario, sin ser administrador: primero con `winget` y, si no hay, descargando el instalador oficial de python.org (solo lo ejecuta si trae la firma de la Python Software Foundation). Si dices que no, explica cómo instalarlo a mano.
- **Microsoft Visual C++ Redistributable (x64)**, que necesitan el OCR y el borrado con IA. Si falta, ofrece instalarlo (este sí pide permiso de administrador; Windows lo pregunta).

Después crea su propio entorno de Python (`.venv`), independiente de las otras versiones, e instala las librerías. Tarda un rato la primera vez.

Para traducir hace falta además una **API key** de una IA (⚙ Configuración) o tener Ollama. Para leer con el OCR local idiomas distintos del japonés, Windows necesita el paquete de ese idioma (Configuración → Hora e idioma → Idioma → «Reconocimiento óptico de caracteres»).

## Linux

La misma carpeta sirve para Windows y Linux, incluso con **arranque dual** abriendo la carpeta de `G:` desde Linux: los proyectos, pinceles, series, configuración y modelos son los mismos en los dos sistemas.

1. Abre una terminal en la carpeta del programa (en el explorador de archivos: clic derecho → «Abrir en una terminal») y escribe **`bash instalar.sh`**. Se escribe así, con `bash`, porque en un disco de Windows los archivos no se pueden ejecutar directamente.
2. Antes de instalar nada revisa lo mismo que el de Windows y, si falta algo, lo dice claro:
   - **No ejecutarlo con `sudo`:** se instala para tu usuario.
   - **Que se pueda escribir en la carpeta.** Si está en el disco de Windows y Linux lo abrió en **solo lectura**, casi siempre es porque Windows quedó en suspensión («inicio rápido» o hibernación). El instalador explica cómo apagar Windows del todo. Mientras no se arregle, `iniciar.sh` avisa lo mismo.
   - **Espacio libre** (~3 GB), **internet** y **Python 3.10 o superior con `venv`.** Si falta Python, te da el comando de tu distribución (Ubuntu/Debian, Fedora, Arch, openSUSE) y pregunta si lo ejecuta (pide tu contraseña).
3. Instala PyTorch en su versión para procesador (~200 MB en vez de los ~3 GB de la versión para NVIDIA) y el resto de las librerías. Al final ofrece agregar **«YotiCraft»** al menú de aplicaciones, para abrirlo sin la terminal.
4. Para abrirlo: **`bash iniciar.sh`**, o **`bash iniciar_movil.sh`** para usarlo también desde la tablet. Si el cortafuegos de Linux está activo, `iniciar_movil.sh` te dice el comando para abrirlo.

Diferencias con Windows:
- **El entorno de Python de Linux** va en `~/.local/share/traductor-craft-solo/venv`, fuera de la carpeta del programa, para no chocar con el `.venv` de Windows.
- **El lector de texto** para los idiomas que no son japonés es **RapidOCR** en vez del de Windows (ver «Idiomas y OCR»). El japonés sigue con manga-ocr.
- Con el arranque dual, si el modelo de manga-ocr ya está descargado, Linux no lo vuelve a buscar en internet ni toca esa carpeta.

## Uso

1. Haz doble clic en **`iniciar.bat`**. Se abre en tu navegador (http://127.0.0.1:7870).
2. En **Configuración**, elige el motor y pega tu API key:
   - **Google Gemini** (recomendado para empezar): gratis con un límite diario. La key se saca en https://aistudio.google.com/apikey.
   - **Ollama** (local): instala https://ollama.com y ejecuta `ollama pull qwen3-vl:8b`. Con tu RX 6600 de 8 GB funciona, pero traduce peor que Gemini.
   - **DeepSeek:** muy barato. Key en https://platform.deepseek.com. El modelo `deepseek-flash` también acepta imágenes.
   - **OpenRouter:** una sola key para cientos de modelos (Gemini, Claude, GPT, DeepSeek, Qwen…). Key en https://openrouter.ai/keys. Elige el modelo con "Ver modelos"; los que terminan en `:free` son gratis, con límite.
   - **OpenAI / compatible** y **Claude**: son de pago y dan la mejor calidad.
3. **Añadir páginas**: imágenes sueltas o un `.cbz` / `.zip`. También puedes arrastrarlas a la ventana.
4. **Traducir todo** o **Traducir página**.
5. Corrige lo que haga falta y usa **Archivo → Exportar todo como cómic (.cbz)**.

En **⚙ Configuración → «Qué no detectar»** puedes pedir que no detecte **números sueltos** (páginas, horas), **créditos, promociones y marcas de agua**, **fichas de personaje** (nombre y edad, con su descripción) ni **marcas de agua repetidas en varias páginas** (las que salen en la misma esquina de 3 páginas o más, sin mirar el color). Viene activado; los textos y las fichas se filtran al detectar, y las marcas repetidas al usar los botones de limpieza. «Leer zona» nunca filtra. Si ya los detectaste, en **Propiedades de la página** o en **Herramientas** hay dos botones para quitarlos de esta página o de todas.

## Dos formas de leer la página (Configuración → "Cómo leer la página")

- **IA con imagen** (la de siempre): la IA recibe la página, encuentra los globos, los lee y los traduce. Detecta también onomatopeyas y texto sin globo, pero gasta más cuota, y a veces se le escapa un globo o marca mal dónde está.
- **Local:** un detector de globos y el OCR corren en tu PC (japonés con manga-ocr; otros idiomas con el OCR de Windows). Solo se manda a traducir el texto ya leído: una solicitud corta por página a la IA, o Google gratis. Es más preciso para ubicar los globos y casi no gasta cuota. No traduce onomatopeyas; si falta algún texto, agrégalo con la herramienta **Texto (T)**. La primera vez descarga el detector (95 MB, que se recortan a 29 MB en `data/modelos`).
  - Con Gemini, en modo local conviene un modelo **Gemma 4** (14.400 solicitudes por día), porque aquí la IA solo traduce texto.
  - **Onomatopeyas en modo local:** si marcas **SFX** arriba, además de leer los globos en tu PC, la IA recibe la imagen de la página para buscar solo las onomatopeyas y traducirlas. El motor elegido tiene que aceptar imágenes (Gemma 4 en Ollama, Gemini o DeepSeek sí). Las que se le escapen, enciérralas con **Leer zona (O)**.
  - **Varias páginas por consulta:** con **Traducir todo** en modo local se leen varias páginas en tu PC y todos sus textos van a la IA en una sola consulta: tiene más contexto entre páginas y se hacen muchas menos solicitudes. Cuántas páginas van juntas se elige en Configuración ("Páginas por consulta", 4 por defecto).

## Idiomas y OCR (qué hace falta para leer cada idioma)

- En modo **IA con imagen** no hace falta nada: la IA lee la página.
- En modo **Local** (y en **Leer zona** usando el OCR):
  - **Japonés:** lo lee manga-ocr, que viene con el programa. Las columnas verticales largas se leen por trozos para que no salgan ilegibles.
  - **Los demás idiomas** (coreano, chino, inglés, francés…):
    - **En Windows** los lee el **lector de texto de Windows**, que necesita el paquete de cada idioma. Windows normalmente trae solo el de su propio idioma.
    - **En Linux** los lee **RapidOCR**, que necesita el modelo de cada **alfabeto**: chino (17 MB, sirve para simplificado y tradicional), coreano (14 MB), inglés, alfabeto latino (sirve para español, portugués, francés, alemán, polaco, turco y los demás), ruso, cirílico (búlgaro y serbio), griego y árabe (unos 8 MB cada uno), más un detector común de 5 MB. Se descargan a `data/modelos/rapidocr` con el botón **Instalar**, sin contraseña y también desde la tablet.
- Idiomas que se pueden leer (30): japonés, coreano, chino simplificado y tradicional, inglés, español, portugués, francés, alemán, italiano, ruso, árabe, bosnio, búlgaro, checo, croata, danés, eslovaco, esloveno, finés, griego, húngaro, neerlandés, noruego, polaco, rumano, serbio (cirílico y latino), sueco y turco.
  - Como **idioma de destino** (al que se traduce) están los diez primeros: japonés, coreano, chino simplificado, inglés, español, portugués, francés, alemán, italiano y ruso.
- **No hay que saberlo de antemano:** si eliges un idioma que falta (o falla la lectura por eso), el programa abre una ventana que dice qué falta, con un botón **Instalar** (Windows pide permiso de administrador; se hace una sola vez y necesita internet), la opción de **cambiar a «IA con imagen»** o los pasos para **instalarlo a mano**.
- Esa misma ventana está siempre en **Ayuda → Idiomas y OCR** y en **⚙ Configuración**, con todos los idiomas marcados ✓ / Falta.
- En Windows, desde el móvil o la tablet se ve qué falta, pero se instala desde el PC (ahí aparece el permiso de administrador).
- Para texto **vertical** que no sea japonés (chino, por ejemplo) conviene «IA con imagen» en Windows: su lector lee mal las columnas. En Linux, RapidOCR sí lee columnas verticales de chino.

## Editor (versión Craft)

Esta carpeta es la **versión Craft**: el mismo traductor, con un editor al estilo de un programa de edición de imágenes. La versión clásica sigue intacta en `Traductor imagenes`, y las dos pueden estar abiertas a la vez: la clásica usa http://127.0.0.1:7860 y esta, http://127.0.0.1:7870. Usa el mismo entorno de Python que la clásica, así que no hace falta instalar nada de nuevo.

**La ventana:**
- **Arriba**, los menús (Archivo, Editar, Imagen, Capa, Ver, Herramientas, Ayuda) y, debajo, la barra de opciones de la herramienta elegida, junto con los idiomas y los botones de traducir.
- **A la izquierda**, las herramientas, el color principal y el de fondo, y el panel de páginas.
- **A la derecha**, **Propiedades** (cambia según lo que elijas), **Capas** e **Historial**.
- **Abajo**, el zoom, el tamaño de la página y lo que está haciendo el programa.

### Móvil, tablet y pantallas táctiles

El editor también funciona con los dedos, en el navegador de un teléfono o una tablet. El traductor sigue corriendo en el PC (ahí están la IA, el OCR y tus páginas); el otro dispositivo solo lo maneja.

**Cómo entrar desde el móvil o la tablet:**
1. En el PC, abre el traductor con **`iniciar_movil.bat`** en vez de `iniciar.bat`. Si Windows pregunta por el acceso a la red, permite «Redes privadas».
2. En el editor del PC, ve a **Herramientas → Usar en el móvil o la tablet…**: aparecen la dirección, un código QR y la clave de acceso.
3. Con el móvil en la misma red Wi-Fi, escanea el QR con la cámara (o escribe la dirección en el navegador y luego la clave). La clave se pide una sola vez en cada dispositivo.

Con `iniciar.bat` todo sigue como antes: solo se puede abrir desde el PC. En el modo móvil, los otros dispositivos no ven tus API keys (aparecen tapadas) y la clave se puede cambiar en el mismo diálogo. Si tienes Tailscale, su dirección también aparece y sirve fuera de casa. No edites la misma página a la vez en el PC y en el móvil: gana el último que guarda.

**Gestos:**
- **Un dedo:** usa la herramienta elegida (mover un texto, pintar, encerrar una zona…).
- **Dos dedos:** pellizca para acercar o alejar y arrastra para mover la vista. Si estabas a medio trazo, se cancela.
- **Doble toque en un texto:** abre sus Propiedades para escribir.
- **Toque breve con 2 dedos:** deshacer. **Con 3 dedos:** rehacer.
- **Si usas lápiz:** en **Ver → «El dedo solo mueve la vista»** el dedo solo mueve la vista (y pellizca para zoom), y se edita únicamente con el lápiz o el mouse. Así no pintas sin querer al apoyar la mano. Se recuerda en cada dispositivo.
- Los cuadrados del marco cambian el tamaño y el círculo de arriba gira; con el dedo la zona de agarre es más grande.

**En pantallas chicas** los paneles pasan a ser hojas que se abren con los botones de arriba: **Páginas** (con el selector de proyecto), **Propiedades** y **Capas** (con el Historial). Los menús están en **☰**, al lado hay botones de deshacer y rehacer, y los idiomas y botones de traducir están en **Traducir ▾**. Las herramientas quedan en una fila abajo, que se desliza hacia los lados. En tablets en horizontal se ve igual que en el PC, con los botones más grandes. La lista de gestos está en **Ayuda → Gestos en pantallas táctiles**.

Lo que en el PC se hace con el teclado tiene su equivalente: las herramientas Zoom y Cuentagotas tienen las casillas «Alejar» y «Al color de fondo» (en vez de Alt), y el orden de las páginas se cambia en **Imagen → Mover la página hacia atrás / adelante**.

**Herramientas:**

| Herramienta | Qué hace |
|---|---|
| Mover (V) | Elige un texto, muévelo, cambia su tamaño con los cuadraditos o gíralo con el círculo de arriba (Mayús: de 15° en 15°). Doble clic para editar el texto. Las flechas lo mueven de a 1 px. |
| Texto (T) | Arrastra para crear un cuadro de texto nuevo. |
| Caja (U) | Arrastra para tapar algo con una caja del color de fondo. |
| Leer zona (O) | Encierra una onomatopeya o un texto que faltó: se lee, se traduce y se borra el original. Con **IA con imagen** lee también letras dibujadas; con **OCR local** lee texto normal sin gastar IA. Si desmarcas **Traducir al leer**, el texto queda leído y esperando a «Traducir». |
| Pincel (B) | Pinta con el color principal, con tamaño y opacidad, en la capa de pintura activa. Mayús+clic hace una línea recta. |
| Restaurar (R) | Devuelve la imagen original donde pintes. |
| Borrar IA (E) | Pinta encima de lo que quieras quitar y la IA (LaMa) reconstruye el dibujo. |
| Cuentagotas (I) | Toma un color de la imagen (Alt+clic: color de fondo). |
| Mano (H) / Espacio | Mueve la vista. |
| Zoom (Z) / Ctrl+rueda | Acerca o aleja donde está el mouse. Ctrl+0 ajusta a la ventana y Ctrl+1 pone el 100 %. |

**Capas** (de arriba hacia abajo):
- **Textos:** una capa por globo, con su ojo para ocultarla. Doble clic en el nombre para renombrarla; se reordenan arrastrándolas.
- **Pintura:** las pinceladas, lo que se restaura y lo que borra la IA. Puedes tener varias capas de pintura, cada una con su opacidad. Hay dos tipos:
  - **Capa de trazos** (🖌, ✚ o Ctrl+Mayús+N): cada trazo queda guardado como trazo y se puede deshacer uno por uno.
  - **Capa de píxeles** (▦, Capa → Nueva capa de píxeles, o **Insert** con el perfil de Krita): como las capas de Krita, lo pintado queda como píxeles. El borrador borra de verdad, Restaurar y Borrar IA también quedan en sus píxeles, y deshacer funciona igual (Ctrl+Z). En estas capas los pinceles de mezcla de Krita mezclan de verdad (ver Pinceles).
  - **Convertir en capa de píxeles** (en Propiedades de una capa de trazos, o en el menú Capa) pasa sus trazos a píxeles; se ve igual y se puede deshacer.
  - Los píxeles se guardan en `data/projects/<proyecto>/raster/`. Al guardar se manda solo la parte que cambió, así que pintar en una página grande no hace más lento el guardado. Se exportan al PNG y al PSD como cualquier capa.
- **Limpieza:** los globos donde se borró el texto original y las cajas. Ocúltala para comparar.
- **Fondo:** la página original, que no se modifica.

**Detectar sin traducir:** **Detectar página** y **Detectar todo** encuentran, leen y borran los textos, pero no los traducen. Los textos que esperan traducción tienen el marco naranja en la imagen y dicen "sin traducir" en Capas. Así puedes revisarlos antes: corregir el **original** si el OCR leyó mal (en Propiedades), borrar los que no quieras o agregar los que faltaron con **Leer zona**. Después, **Traducir página** o **Traducir todo** traducen solo esos textos, sin volver a leer las imágenes y en una sola consulta para varias páginas. **Detectar** reemplaza los textos detectados, pero conserva lo que agregaste a mano.

**Propiedades de un texto:** el original (se puede corregir y ↻ lo vuelve a traducir), la traducción (Intro hace un salto de línea manual), **↻ Retraducir**, fuente, tamaño (o **Auto**), negrita, cursiva, color, interlineado, espaciado entre letras, alineación, contorno (tipo, color y grosor), posición, tamaño de la caja, rotación, opacidad y qué hay debajo: borrar solo el texto, una caja de color o nada. Si el borrado quedó mal, mueve la caja encima del texto que sobra y pulsa **Borrar de nuevo aquí**.

**Tus fuentes:** en **Archivo → Añadir fuente…**, o arrastrando un `.ttf` / `.otf` a la ventana, se guardan en `data/fuentes` y aparecen en Propiedades → Fuente. Sirve para usar las fuentes típicas de los scans de manga.

**Historial:** cada cambio queda en la pestaña **Historial**. Haz clic en un paso para volver a él. Ctrl+Z deshace y Ctrl+Mayús+Z (o Ctrl+Y) rehace. Todo se guarda solo.

**Exportar:** en el menú **Archivo** puedes exportar la página como PNG o JPG (Ctrl+E), o todo el proyecto como `.cbz` o `.zip`. Solo salen las capas visibles.

**Exportar con capas (.psd):** **Archivo → Exportar página con capas** (Ctrl+Alt+E), o **Exportar todo con capas** (un `.zip` con un PSD por página). El archivo trae el fondo original, los borrados, tus capas de pintura y cada texto como **capa de texto editable**, con su fuente, tamaño, color, alineación y el contorno como efecto de trazo. Se abre en Photoshop, PhotoCraft, Krita o GIMP.
- Al abrirlo en Photoshop, puede preguntar si quieres actualizar las capas de texto: elige **Actualizar**.
- Si no tienes instalada la fuente que usa un texto, Photoshop la reemplaza por otra hasta que la instales.
- Lo genera la biblioteca libre ag-psd (licencia MIT, en `app/static/vendor`).

Al volver a traducir una página, los textos y cajas que agregaste a mano (incluso con Leer zona) se conservan. Si algo sale mal, puedes deshacerlo.

Todos los atajos están en **Ayuda → Atajos de teclado** (F1).

En **Instrucciones extra** (dentro de Configuración) puedes darle un glosario o un estilo a la IA. Por ejemplo: "español de Chile informal, deja 'senpai' sin traducir".

## Más espacio para el lienzo

- **Plegar los paneles:** el botón **‹** del panel de páginas y el **›** de propiedades y capas los ocultan; para volver a abrirlos, toca la pestaña fina que queda en el borde (o Ver → Panel de páginas / Panel de propiedades y capas). Se recuerda al volver a abrir.
- **Solo el lienzo** (como Krita): tecla **Tab**, el botón del lienzo arriba a la derecha o Ver → Solo el lienzo. Oculta menús, barras y paneles. Arriba a la derecha quedan tres botones: **paleta** (pinceles, color, giro y zoom), **pantalla completa** y **Salir**. La paleta también se abre con el clic derecho o, con «El dedo solo mueve la vista», con un toque de un dedo.
- **Pantalla completa:** botón con las cuatro esquinas, **Ctrl+Mayús+F** o Ver → Pantalla completa. Oculta también la barra del navegador (útil en la tablet). Se sale con el mismo botón o con el gesto de salir del navegador.

## Zoom y píxeles

- El zoom llega hasta **6400 %**, igual que en Krita. Se usa Ctrl+rueda, Ctrl++ / Ctrl+-, la herramienta Zoom o se escribe en la esquina; pasa por 1200, 1600, 2400, 3200 y 4800 %.
- Desde **200 %** los píxeles se ven **nítidos** (cuadrados, sin difuminar) y desde **2400 %** aparece la **cuadrícula de píxeles**. Las dos cosas se apagan en el menú **Ver**; ahí también está **«Ver los píxeles (1600 %)»**.
- Solo se dibuja la parte visible de la página, así que mover la vista sigue fluido aunque estés muy cerca.
- **Girar la vista** (como en Krita: gira solo lo que ves, no la página ni lo que se exporta):
  - **4** / **6** giran 15° a la izquierda / derecha y **5** la deja derecha.
  - **Mayús+Espacio+arrastrar** gira libre; con **Ctrl** gira de 15° en 15°.
  - Si giras despacio cerca de **0°, 90°, 180° o −90°**, la vista se queda justo ahí (imán, como Krita); si vas rápido pasa de largo, y al seguir girando se suelta.
- **Espejo de la vista: M** (también en Ver). Igual que el giro, solo cambia lo que ves, no la página.
  - En la tablet se gira con **dos dedos** (después de girarlos un poco, para que pellizcar no gire sin querer; se apaga en Ver).
  - Abajo, junto al zoom, se ve el ángulo y se puede escribir; **⟲** la deja derecha. Todo esto también está en el menú **Ver**.

## Paleta emergente (clic derecho en el lienzo)

Como la de Krita. Se abre donde está el cursor con el clic derecho (mouse o botón del lápiz). Con **Ver → «El dedo solo mueve la vista»** activado, también se abre con **un toque breve de un dedo** (arrastrar sigue moviendo la vista y el toque con 2 dedos sigue deshaciendo):
- **Círculos:** los pinceles de una **etiqueta** (como en Krita; de entrada **★ Mis favoritos**), ordenados por nombre; clic para elegir uno. Hay tantos círculos como pinceles tenga la etiqueta, hasta el máximo; si la etiqueta está vacía se ven los círculos vacíos. Con muchos pinceles se reparten en 2 o 3 filas, igual que en Krita.
- **Centro:** el color, con el anillo de tono y el triángulo (blanco / negro). Los círculos de arriba a la izquierda son el color principal y el de fondo; clic para intercambiarlos.
- **Historial de colores:** el anillo alrededor del color guarda los últimos 20 colores con que pintaste, ordenados por tono (los grises primero, arriba). Clic en uno para usarlo. **⟲** (abajo a la izquierda) borra el historial.
- **Bolita del borde:** gira la vista. Se pega en 0°, 90°, 180° y −90° si vas despacio; con Ctrl, de 15° en 15°. Doble clic en la bolita (o la tecla 5) la deja derecha.
- **Barra de abajo:** espejo, zoom, **100 %** (vuelve al tamaño real) y ajustar a la ventana.
- **🏷** (abajo a la izquierda): qué etiqueta muestra la paleta (o **Últimos usados**, como era antes), **Cantidad** de círculos (1 a 30, de fábrica 10 como Krita) y **Todos los pinceles…**.
- **‹ :** panel con tamaño, opacidad, flujo y ángulo del pincel.
- Se cierra con un clic afuera (ese clic no pinta), con Esc o con otro clic derecho. Se apaga en Ver.

## Pinceles (herramienta Pincel, B)

- **Elegir pincel:** aprieta **B** otra vez, haz clic en el pincel de la barra de opciones o usa Herramientas → Pinceles. Hay 10 básicos: duro, tinta, suave, aerógrafo, lápiz, marcador, tiza, salpicadura y dos borradores.
- **En la barra:** **Opacidad** y **Tamaño** (de 0.01 a 1000 px, con 2 decimales) como en Krita. El botón **▾** abre el resto: flujo, rotación de la punta, escala de la textura, presión del lápiz, **suavizado del trazo** y **cursor** (ver «Dibujar como en Krita»). Mientras pintas, los botones de traducir se pliegan en **«Traducir ▾»**.
- **Cómo se ajustan los valores:**
  - **Arrastrar** sobre la barra fija el valor; con **Mayús** el ajuste es fino. En el tamaño, la barra da más precisión a los valores chicos.
  - **Clic** va a ese valor.
  - **Doble clic** (o doble toque) para **escribirlo**; se aceptan punto o coma. Intro confirma y Esc cancela.
  - Las **flechas ▴▾**, la **rueda** o las teclas **↑↓** (con el control elegido) suman o restan **1** (1 px, 1 %, 1°). Con Mayús, 10.
- **Ajustes del pincel** (en el panel): forma y borde de la punta, suavidad, proporción, densidad, grano, ángulo, espaciado, dispersión y textura.
  - Las **dinámicas** dicen qué cambia el tamaño, la opacidad, el flujo o el giro: presión, azar, desvanecer, velocidad o dirección.
  - Los cambios valen al tiro para pintar. **Guardar cambios** los deja en el pincel, y **Guardar como nuevo** lo copia a «Mis pinceles».
- **Borrar:** los pinceles en modo borrar quitan solo la pintura de la capa activa, no la página.
- **Importar** (botón Importar… del panel, o arrastrando los archivos al panel):
  - **Krita:** `.bundle` (colecciones completas, con sus puntas y texturas) y `.kpp` sueltos. Los de Krita 5 traen la punta dentro; los de Krita 4 necesitan su punta, así que conviene importar el `.bundle`. Las puntas **SVG** se dibujan igual que en Krita (con Qt, que viene con el programa).
  - **MyPaint:** `.myb` (los que trae Krita también). Importa el `.myb` junto con su `…_prev.png` para que tenga su ícono. Se convierten con las fórmulas de MyPaint: tamaño, dureza, opacidad, espaciado, presión, azar, elipse que sigue el trazo y goma. La **mezcla con el lienzo (smudge)** se hace como en MyPaint (el pincel va recogiendo el color de debajo y lo mezcla con el suyo), en capas de píxeles.
  - **Procreate:** `.brushset` (el grupo toma el nombre del set) y `.brush`. Se usan la forma, el grano, el espaciado, la cantidad de estampas, el giro, la dispersión, la presión, la velocidad, el afinado del comienzo y del final, las variaciones de color, los **pinceles dobles** (la segunda punta se pinta junto con la primera y se combinan con su modo: multiplicar, superponer, subexponer color…; en el editor, «Segunda punta» la apaga) y la miniatura de Procreate como ícono. El tamaño de Procreate depende de la pantalla del iPad, así que el tamaño inicial es aproximado (ajústalo con la barra). Algunos pinceles usan puntas o granos «de serie» que vienen dentro de la app de Procreate y no en el archivo (p. ej. «Brush-Calligraphy-2», «Pastel-Paper»): para esos se genera uno parecido según el nombre (esponja, carbón, caligrafía, papel, grunge…) y el pincel queda con **≈**.
  - **GIMP:** `.gbr` y `.gih` (puntas animadas).
  - **Photoshop:** `.abr` (solo las puntas; Photoshop guarda los ajustes en otro formato).
  - **Imágenes:** `.png`, `.jpg` o `.svg` como punta.
  - Importar lo mismo dos veces no repite pinceles.
- **Etiquetas** (como en Krita): cada pincel puede tener varias. **★ Mis favoritos** siempre está; la primera vez empieza con los pinceles que ya tenías en la paleta.
  - La **estrella ☆** de cada pincel lo agrega o quita de **★ Mis favoritos**.
  - **Clic derecho** sobre un pincel (o mantenerlo apretado en la tablet), o **+ Etiqueta** en el panel de la derecha: poner o quitar etiquetas, o crear una nueva.
  - El selector de arriba filtra por **etiqueta** o por **grupo**. Con una etiqueta elegida aparecen **Mostrar en la paleta**, **Renombrar** y **Borrar etiqueta** (los pinceles no se borran).
  - Los `.bundle` de Krita traen sus etiquetas (Digital, Ink, Sketch…), y «Paint» y «paint» cuentan como la misma, como en Krita. **Reimportar** las actualiza sin perder las que pusiste o quitaste tú.
  - **Etiquetas de Krita:** trae las etiquetas que pusiste en tu Krita 5 (también **★ My Favorites**, que aquí es «★ Mis favoritos») a los pinceles que tienes importados, y quita las que les quitaste allá. Solo lee una copia del archivo de recursos de Krita (`resourcecache.sqlite`): Krita no cambia. Si no lo encuentra, pide elegir el archivo.
  - Se guardan en `data/brushes/tags.json`, así que valen igual en el PC y en la tablet.
- **Reimportar** (botón junto al nombre de cada grupo importado): vuelve a convertir ese grupo con la versión actual del importador, por ejemplo cuando el programa aprende a leer mejor un formato.
  - Los pinceles conservan su lugar: si tenías uno elegido o en la paleta, sigue ahí. Solo se reemplazan los que el grupo ya tenía (si borraste alguno, no vuelve).
  - Los que guardaste tú con «Guardar como nuevo» no se tocan; un cambio hecho con «Guardar cambios» a un pincel importado sí se pierde.
  - El programa guarda una copia de cada archivo importado en `data/brushes/sources/`. Los grupos importados antes de esto piden los archivos una vez (el .bundle, .brushset, .kpp…); desde ahí se reimportan en un paso.
- Borrar o reimportar pinceles nunca cambia lo ya pintado: las puntas que usa algún trazo de tus proyectos no se borran.
- **Pinceles de Krita (lectura nueva):** se leen como los pinta Krita 5, con sus mismas fórmulas:
  - **Sensores:** presión, presión máxima, velocidad, dirección (con «abanico en las esquinas»), **inclinación** (dirección y elevación del lápiz), giro del lápiz, azar, desvanecer, distancia y **tiempo**. Las curvas son las curvas suaves de Krita (antes se dibujaban rectas entre los puntos).
  - **Opacidad y flujo** como en Krita: en modo **Lavar** la opacidad del pincel vale para el trazo entero y en **Acumular** para cada estampa (antes se aplicaba dos veces y los pinceles salían más transparentes).
  - **Pincel de máscara** (el «pincel doble» de Krita): un segundo pincel recorta al principal con su modo de mezcla (multiplicar, oscurecer, restar, superponer…).
  - **Aerógrafo:** sigue echando pintura con el lápiz quieto. También nitidez, suavidad, dispersión, espejo, color (oscurecer, mezclar con el color de fondo, tono/saturación/valor, colores al azar o del degradado) y puntas en estrella.
  - El ángulo de la punta estaba al revés en los pinceles de Krita; ya está corregido.
  - **Mezcla de color (smudge)**: los 48 pinceles de mezcla de Krita (*Basic mix*, *Wet*, *Blender*, *Smudge rake*, las acuarelas de Pesi…) mezclan con los colores que ya están pintados, con las fórmulas de Krita: **arrastrar** lleva lo que estaba donde pasó la punta, **difuminar** toma su color promedio, y el *color rate* le suma el color del pincel. Se hace con la tarjeta de video. **Solo mezcla en capas de píxeles** (en una capa de trazos pinta sin mezclar, porque ahí no hay píxeles debajo). Toma el color de la capa en que pintas; el modo «superpuesto» de Krita (que toma de todas las capas) y el relieve de pintura todavía no se usan.
  - **Modos de fusión del pincel** (como en Krita): multiplicar, pantalla, superponer, oscurecer, aclarar, sobreexponer, subexponer, luz fuerte y suave, diferencia, exclusión, tono, saturación, color, luminosidad, sumar y **paralelo** (el que usan las acuarelas de Pesi). Funcionan en las dos clases de capa: el trazo se fusiona con lo que ya está pintado en esa capa (donde la capa está vacía pinta normal, igual que Krita). Los pinceles de mezcla con modo paralelo, oscurecer o multiplicar también lo usan al sumar su color.
  - **Pinceles de filtro** (*FX blur light*, *x) Filter Blur*, *x) Filter Sharpen*): desenfocan o dan nitidez a lo que pintas encima, con la tarjeta de video. Solo en capas de píxeles. Usan los valores de fábrica de Krita del filtro (desenfoque gaussiano, desenfoque y máscara de enfoque), no los que traiga guardados el pincel.
  - **Clonar** (*Clone tool*, *v) Clone Tool*): **Ctrl + clic** marca de dónde se copia (sale una cruz celeste) y luego pintas donde quieres la copia; la cruz sigue al pincel mostrando qué se está copiando. Como en Krita, la distancia entre el origen y el pincel se mantiene en los trazos siguientes; si el pincel tiene apagado «mover el punto de origen», cada trazo vuelve a copiar desde el punto marcado. Solo en capas de píxeles y dentro de la misma página. El modo «sanar» (healing) no se hace.
  - El editor del pincel tiene dos filas nuevas: **Pintura** (Lavar / Acumular) y, si el pincel la trae, **Pincel de máscara** (activar o no).
  - **Para que tus pinceles de Krita ya importados usen todo esto, aprieta «Reimportar» en cada grupo.** Lo que ya pintaste no cambia: cada trazo guarda el pincel con que se hizo.
- **Curva de presión general** (en ▾, con la presión activada), como la de Krita en Configuración → Tableta: arrastra los puntos, clic para agregar uno, doble clic para quitarlo, **Recta** para volver al comienzo. Vale para todos los pinceles.
- **Qué se aproxima:** el motor es de estampado, como el pincel de píxeles de Krita. Quedan marcados con **≈** (el aviso dice qué cambia):
  - los motores especiales de Krita (cerdas, aerosol de partículas, deformar, etc.), los ajustes guardados de los pinceles de filtro y el modo sanar de clonar;
  - en MyPaint, lo que depende de la velocidad, y la mezcla «espectral» de MyPaint 2 (aquí se mezcla como en la versión clásica);
  - en Procreate, los bordes húmedos; la mezcla húmeda (dilución, carga, ataque, arrastre, gradación y sangrado, en capas de píxeles), las variaciones de color y la combinación de los pinceles dobles se calculan parecido (Procreate no publica sus fórmulas). El afinado del final se ve al levantar el lápiz, como en Procreate.
- Los pinceles se guardan en `data/brushes/` y valen para todos los proyectos. Cada trazo guarda su pincel, así que borrar un pincel no cambia lo que ya pintaste.

### Dibujar como en Krita
- **Pintar rápido no se traba:** mientras pintas, solo se vuelve a armar el pedacito de la página que toca el trazo (lo de abajo y lo de arriba de la capa quedan guardados), y la pantalla también se actualiza solo ahí. Antes se redibujaba la página entera en cada movimiento, y en páginas grandes con muchos trazos o textos se notaba.
- **Mayús + arrastrar** sobre el lienzo cambia el tamaño del pincel (a la derecha agranda), con la misma fórmula de Krita. **Mayús + clic** sin arrastrar sigue haciendo una línea recta desde el último punto.
- **Ctrl + clic** toma el color de la imagen sin cambiar de herramienta.
- **/** vuelve al pincel anterior, y otra vez **/** al de antes. Como en Krita, mientras el programa está abierto cada pincel se acuerda del tamaño, la opacidad y el flujo que le dejaste. **Valores del pincel** (en ▾) vuelve a los de fábrica.
- **Cursor:** se dibuja el contorno de la punta, con su forma de verdad (también en las puntas de imagen), girado como el pincel, y mientras pintas sigue la presión. Si es muy chico se ve una cruz. En ▾ → Cursor se puede cambiar a un círculo o solo una cruz, y elegir si se ve al pintar.
- **Suavizado del trazo** (en ▾), los mismos cuatro modos de Krita, con sus valores de fábrica:
  - **Ninguno:** el trazo sigue el pulso tal cual.
  - **Básico** (el de fábrica): redondea las curvas entre los puntos.
  - **Ponderado:** promedia el trazo según la distancia. *Distancia* (más = más suave), *Final del trazo* (cuánto se afina al levantar el lápiz), *Suavizar la presión* y *Distancia según el zoom*.
  - **Estabilizador:** el pincel va detrás del cursor, atado con una cuerda, y deja líneas muy limpias. *Distancia* (cuántas muestras promedia), *Retraso* con su *zona muerta* (el pincel no se mueve hasta que el cursor sale del círculo, para hacer esquinas precisas), *Terminar la línea* (al soltar, el trazo llega hasta el final) y *Estabilizar sensores* (también la presión).
  - Si antes usabas «Suavizado %», pasó solo a «Ponderado».
- **Perfil de atajos «Como Krita»** (F1 → Perfil de atajos):
  - **B** pincel, **E** modo borrador, **P** cuentagotas, **T** mover.
  - **I / O** opacidad −10 % / +10 %, **K / L** color más oscuro / más claro.
  - **V** (mantener) + arrastrar: línea recta.
  - **Rueda:** zoom.
  - **1 / 2 / 3:** 100 %, ajustar y ajustar al ancho. **Ctrl + [ / ]** gira la vista.
  - **Insert** capa de píxeles nueva, **Supr** vacía la capa, **Mayús + Supr** la elimina.
  - **F5 / F6** pinceles, **H** la paleta.
  - Las herramientas que Krita no tiene quedan en W (texto), U (caja), A (leer zona), R (restaurar), Q (borrar IA) y Z (zoom).
  - Re Pág / Av Pág siguen cambiando de página (en Krita cambian de capa).
  - El botón **Borrador** de la barra hace lo mismo que la E en cualquier perfil.

### Gomas de borrar
- En **Pinceles** está el grupo **Borradores (Krita)**: *a) Eraser Circle*, *a) Eraser Small* y *a) Eraser Soft* (los de Krita) y los dos de Deevad. Respetan la presión igual que en Krita.
- **Goma del lápiz:** si das vuelta el lápiz, se cambia solo a un borrador (la primera vez, *a) Eraser Circle*); al volver a la punta normal regresa tu pincel. Cada extremo se acuerda de su pincel, tamaño, opacidad y flujo: si con la goma eliges *Eraser Soft*, la próxima vez que des vuelta el lápiz será *Eraser Soft*.
- Funciona con los lápices que el navegador reconoce con Windows Ink (Wacom, XP-Pen, Huion…).

## Series, capítulos y glosario

- **Biblioteca (☰ arriba, o Archivo → Biblioteca):** todas tus series con sus capítulos.
  - Clic en un capítulo para abrirlo.
  - Arrástralo sobre otra serie para moverlo.
  - **＋** en una serie crea el capítulo siguiente, ya numerado.
  - **✎** edita y **🗑** borra.
- **Serie:** puede ser serie, saga, oneshot, volumen, antología u otro. Agrupa capítulos y tiene **su propio glosario**, que se usa en todos sus capítulos, así los nombres se traducen igual en toda la serie.
- **Capítulo:** sus páginas y su traducción. Tiene número, nombre opcional y un glosario propio que **se suma** al de la serie, para lo que solo aparece en ese capítulo.
- El selector de arriba agrupa los capítulos por serie. **＋** crea un capítulo nuevo en la misma serie del que tienes abierto, y **✎** edita el capítulo abierto (por ejemplo, para cambiarlo de serie).
- Los capítulos sin serie quedan en **«Sin serie»**.
- Al borrar una serie eliges si sus capítulos pasan a «Sin serie» o se borran también.
- **Glosario:** una regla por línea, por ejemplo `香奈 = Kana`, `先輩 = senpai (no traducir)` o "Kana habla de forma muy informal". Lo general (por ejemplo, el tipo de español) va en Configuración → Instrucciones extra.
- Las páginas se **reordenan** arrastrándolas en la lista.
- Al exportar, el archivo se llama como la serie y el capítulo.

## Borrado de texto sobre el dibujo

En Configuración → "Borrado de texto sobre el dibujo":
- **IA local (LaMa):** reconstruye el dibujo debajo de las onomatopeyas, carteles y narración sobre fondo. Corre en el procesador, unos segundos por texto.
- **Simple:** más rápido, pero puede dejar manchas.

En los globos blancos siempre se usa el borrado normal, que ya queda perfecto. Si la zona blanca que encuentra el programa no es un globo (el pelo, una tablet, un panel), la caja del texto se ajusta al texto en vez de quedar enorme.

## Dónde se guarda todo

En la carpeta `data/`: cada capítulo en `data/projects/`, las series en `data/series.json`, los pinceles en `data/brushes/`, los modelos descargados en `data/modelos/` y tu configuración, incluida la API key, en `data/config.json`. Si cierras la app, al volver todo sigue ahí.

## Complementos

La carpeta `plugins/` permite añadir funciones sin tocar el código a mano. Cada complemento es una
carpeta con un `plugin.json` y, si hace falta, `plugin.py` (servidor) y `plugin.js` (navegador).
Pueden añadir rutas, menús, herramientas y **envolver o reemplazar funciones reales** del programa;
también pueden parchear el código base con copia de seguridad. En **Complementos** están
**Documentación para desarrolladores…** (manual completo, API del servidor y del navegador y mapa de
lienzo/pinceles/traducción), **Guía para crear complementos…**, **Crear complemento…** y
**Administrar complementos…**. La guía completa está en `PLUGINS.md`, el detalle de implementación en
`CAMBIOS-PLUGINS.md` y la sección del manual en `manual/16-complementos.md`.

## Próximas fases

Objetivo: que quien viene de Krita dibuje aquí con la misma comodidad, sobre todo con los pinceles.

1. **Lo que se siente igual a Krita sin cambiar el lienzo:**
   - **Hecho:** Mayús + arrastrar para el tamaño, contorno del pincel como cursor, **/** para el pincel anterior, **[ ]** para el tamaño, **Tab** para ver solo el lienzo, los estabilizadores de Krita y el perfil de atajos «Como Krita».
   - **Hecho:** los pinceles de Krita leídos con sus fórmulas (sensores de inclinación, tiempo y distancia, curvas suaves, opacidad y flujo, lavar/acumular, pincel de máscara, aerógrafo, color), el afinado del final y las variaciones de color de Procreate, y la curva de presión general.
   - **Hecho:** etiquetas y favoritos como en Krita, con la paleta del clic derecho mostrando la etiqueta elegida (y las etiquetas de tu Krita).
   - **Hecho:** los pinceles dobles de Procreate (las dos puntas, combinadas con su modo).
2. **Capa de pintura:** un tipo de capa donde lo pintado se vuelve píxeles (como en Krita). Permite la mezcla de color (smudge) de Krita y MyPaint, la mezcla húmeda de Procreate, desenfocar y clonar. Las capas de trazos editables siguen existiendo.
   - **Hecho (2a):** la capa de píxeles: pintar, borrar, Restaurar y Borrar IA en píxeles, deshacer por rectángulos como Krita, guardar solo lo que cambió, convertir una capa de trazos, duplicar, vaciar, PNG y PSD.
   - **Hecho (2b):** la mezcla de color de Krita (smudge), la de MyPaint y una aproximación de la mezcla húmeda de Procreate, con la tarjeta de video.
   - **Hecho (2c):** los modos de fusión de los pinceles (paralelo, multiplicar, sumar, color…), los pinceles de filtro (desenfocar y nitidez) y clonar con Ctrl + clic.
3. **Motor en WebGL:** pinceles fluidos con la tarjeta de video y los motores de Krita que no son de estampas.
   - **Hecho (3a):** las estampas de los pinceles de Krita (punta, color, textura, nitidez, pincel de máscara y el modo paralelo mientras pintas) se dibujan en la tarjeta de video. Un trazo rápido con las acuarelas de Pesi pasó de 20-100 ms por cuadro a 1-3 ms. Si el navegador no tiene WebGL 2, se dibujan como antes. Los trazos pueden verse apenas distintos a los de antes en algún píxel (la tarjeta calcula el borde de cada estampa de otra forma), no a simple vista.
   - **Hecho (3b, primera parte):** el motor de **boceto** de Krita (líneas hacia los puntos ya pintados, como Harmony: «sketchy», «chrome», «fur», con sus opciones de densidad, desplazamiento, grosor de línea y color u opacidad al azar) y el de **tramado** (líneas paralelas fijas en la imagen que la punta recorta, con tramado cruzado, moiré, separación por presión y grosor). Hay que volver a importar (Reimportar) los pinceles de Krita 3 y 4 para que los usen. En el boceto, las líneas siempre se dibujan suavizadas (Krita, sin «antialiasing», las hace dentadas).
   - **Falta (3b):** cerdas, mapa normal, deformar, curvas, aerosol de partículas, experimental, cuadrícula y partículas, que hoy se aproximan.

Para medir el avance: de 330 pinceles reales de prueba, hoy 111 quedan aproximados (≈).
