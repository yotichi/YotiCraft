# Idiomas del programa

El programa sigue escrito en español y los demás idiomas son archivos aparte en la carpeta `idiomas/`
(junto a `app/` y `plugins/`). Cómo agregar uno: `idiomas/LEEME.md`.

## Qué cambió

- **La primera vez** que se abre el programa en un dispositivo aparece «Welcome · Bienvenido», en inglés,
  para elegir el idioma. Se preelige el del navegador. Se guarda **por dispositivo**.
- **Ver → Idioma / Language…** lo cambia después (la app se recarga). Muestra cuánto tiene traducido cada idioma.
- **Ayuda → Revisar idioma del programa…** lista lo que se vio en pantalla sin traducir, listo para copiar.
- **Inglés** de muestra (`idiomas/en.json`, unos 1.540 textos): la pantalla principal, menús, barras,
  herramientas, paneles (Propiedades, Capas, Páginas, Efectos), Configuración, ventanas, espacio de trabajo,
  y también los avisos, preguntas de confirmación, estados («Traduciendo…») y mensajes de error del
  servidor. Sin traducir quedan la guía para programadores de complementos y la prueba de velocidad de los
  pinceles (herramientas para desarrolladores).
- `idiomas/plantilla.json` (todos los textos encontrados) y `idiomas/extraer_textos.py` (la vuelve a armar y
  dice qué le falta a cada idioma).

## Cómo funciona

`app/static/i18n.js` se carga antes que el resto. Traduce lo que aparece en pantalla: textos, títulos
(lo que sale al pasar el mouse), marcadores de posición, y también las preguntas (confirmar, escribir un
nombre) y los avisos. La clave es el texto en español tal como se ve. Por eso el código de la app casi no
cambió: al escribir un texto nuevo en español, solo hay que agregarlo a los idiomas.

- Si no encuentra la frase entera, prueba por partes («Pincel (B) — Pinta…», «activa · 9 trazos») y sin el
  atajo final («(Ctrl+Z)»).
- Los números son una parte que cambia: `{n} capas` sirve para cualquier cantidad.
- Las partes que cambian también se traducen si son un texto conocido: «Borrado: «Eco»» → «Deleted: “Echo”»,
  «Copiaste el grupo «X»: …» → «You copied the group “X”: …».
- Los mensajes «No se pudo guardar: (motivo)» se traducen en dos partes: la frase y el motivo (por ejemplo,
  un error del servidor).
- No se traduce lo marcado con `translate="no"` (los datos del usuario: textos del manga, nombres de capas,
  páginas, capítulos, pinceles, fuentes, estilos, personas), lo editable y la documentación.

Servidor: `GET /api/idiomas` (lista, con el % hecho según la plantilla) y `GET /api/idioma/{código}`
(el idioma, sumando los `idiomas/{código}.json` de los complementos).

## Límites

- Al pasar un idioma, algunas palabras más largas pueden no caber igual que en español (se revisó la
  pantalla principal en inglés).
- Un texto nuevo o cambiado en el código se ve en español hasta que se agregue a cada idioma
  («Revisar idioma» lo muestra).
- Si un nombre tuyo (de un grupo, una capa…) aparece dentro de un aviso y coincide justo con una palabra
  del programa, en el aviso se ve traducido (por ejemplo un grupo llamado «Fondo»). Los nombres en las
  listas y paneles nunca se traducen.
