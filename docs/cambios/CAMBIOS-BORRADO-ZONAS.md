# Borrar IA por zonas: motor a elección, marcas de color y todas las páginas

LaMa sigue siendo el motor de siempre. Lo nuevo es para las zonas donde falla (tramas, fondos con detalle)
y para las marcas de agua que se repiten.

## Motor a elección (barra de opciones de «Borrar IA», tecla E)

| Motor | Qué hace |
|---|---|
| **LaMa (local)** | El de siempre: rápido, gratis y sin internet. Va bien sobre fondos lisos. |
| **Quitar marca de color (sin IA)** | Para marcas de color **semitransparentes** sobre páginas en blanco y negro (p. ej. un texto rosado encima del dibujo). El dibujo sigue debajo: se recupera su gris a partir del canal de color menos tapado por la marca. Al instante y sin cuota. No sirve para marcas opacas ni grises. |
| **ChatGPT (tu plan)** | Manda la zona a tu plan de ChatGPT, con la herramienta de imágenes. Si tu plan no permite editar imágenes desde apps, lo dice. |
| **OpenAI (API key)** | La API de imágenes de OpenAI (`gpt-image-2.5-sunburst`), con tu key de OpenAI de ⚙ Configuración. Se cobra por imagen. |
| **Gemini (API key)** | Gemini (`gemini-3.1-flash-image`), con tu key de Gemini de ⚙ Configuración. |

- Pintas encima de la zona como siempre. Con un motor en la nube se manda un recorte con contexto alrededor
  (para que copie la trama y el estilo), y **del resultado solo se pega lo que pintaste**, con el borde
  suave: el resto de la página queda igual aunque la IA lo haya cambiado.
- Si la nube falla (sin key, sin permiso del plan, rechazo, sin conexión), pregunta si borrar esa zona con
  LaMa.
- Queda como un borrado más: Ctrl+Z lo deshace. Se cancela con Esc o el botón de cancelar.
- El modelo de imagen se puede cambiar en `data/config.json` (`engines.openai.image_model`,
  `engines.gemini.image_model`) si el servicio cambia los nombres.

## Repetir en todas las páginas

Después de borrar una marca, **«Repetir en todas las páginas»** la busca en las otras páginas del
capítulo, cerca del mismo lugar (±8 % de la página), y la borra igual, con el mismo motor.

- La marca se toma de la imagen original de la página, dentro de lo que pintaste. Si tiene color se busca
  por el color (el dibujo de abajo cambia de página a página), y si no, por su forma en gris.
- Solo se borra donde la coincidencia es buena (puntaje ≥ 0,6). Al terminar dice en cuántas páginas la
  borró y en cuántas no la encontró.
- Cada página queda con su propio paso en el historial (Ctrl+Z en esa página lo deshace).
- Con un motor en la nube avisa antes: puede hacer una consulta por cada página donde la encuentre.

## Pruebas

- Marca rosada semitransparente estampada sobre una cara dibujada: el error medio bajo la marca quedó en
  2,6 niveles de gris con «Quitar marca de color», contra 34,7 de LaMa (que borra el dibujo).
- La misma marca, corrida unos píxeles en otras dos páginas: encontrada con puntaje 0,9999 y borrada en esas
  dos; las otras 15 páginas no se tocaron. Ctrl+Z en una de ellas la devuelve.
- Los tres motores en la nube, con un servidor simulado: cada pedido sale en el formato del servicio y, aunque
  la «IA» de prueba repinta el recorte entero, solo se pega lo marcado.
- Los motores en la nube no se probaron con cuentas reales: la primera vez con tu plan de ChatGPT se sabrá si
  permite editar imágenes.

Archivos: `app/zonas.py` (nuevo), `app/server.py` (`/api/pages/{id}/erase` con `engine`,
`/api/pages/{id}/erase_repeat`), `app/chatgpt_auth.py` (`editar_imagen`), `app/static/app.js`,
`idiomas/en.json`.
