# 4. Traducción con IA

## 4.1 Los motores

`llm.ENGINES` (`app/llm.py:25`) define los motores disponibles. Cada uno tiene un modelo por
defecto, un formato de coordenadas y, a veces, un modelo de respaldo:

| Motor | Modelo por defecto | Coordenadas | Respaldo | Notas |
|---|---|---|---|---|
| **Google Gemini** | `gemini-flash-latest` | normalizadas 0–1000 | `gemini-flash-lite-latest` | El más cómodo para empezar; tiene nivel gratuito |
| **OpenAI / compatible** | `gpt-5-mini` | normalizadas | — | `base_url` configurable: sirve para cualquier API compatible con OpenAI |
| **Anthropic Claude** | `claude-sonnet-5-5` | **píxeles** | — | Las cajas se piden en píxeles de la imagen enviada |
| **OpenRouter** | `openrouter/auto` | normalizadas | — | Una key para cientos de modelos |
| **DeepSeek** | `deepseek-flash` | normalizadas | — | Acepta imágenes; muy barato |
| **ChatGPT (tu plan)** | el que elija la cuenta | normalizadas | — | Sin API key; usa el plan Plus/Pro (ver 4.10) |
| **Ollama (local)** | `gemma4:e4b-it-qat` | normalizadas | — | API propia, contexto configurable |

Los idiomas están en `llm.LANGS`: 30 de origen y 10 de destino (japonés, coreano, chino
simplificado, inglés, español, portugués, francés, alemán, italiano y ruso). Los que solo sirven
como origen están en `SOURCE_ONLY`.

## 4.2 Preparar la imagen

`prepare_image` (`app/llm.py:49`):

1. Abre la página y la pasa a RGB.
2. Si el lado mayor supera **1600 px**, la reduce con LANCZOS.
3. La guarda como **JPEG de calidad 90**.
4. Devuelve el base64, el tipo MIME, la escala aplicada y el tamaño original.

La escala es importante: si la IA devuelve coordenadas en píxeles de la imagen reducida, hay que
dividirlas por la escala para volver a la página original.

## 4.3 El prompt de página

`build_page_prompt` (`app/llm.py:60`) arma un prompt en inglés (los modelos suelen responder mejor
así) con:

- **Qué buscar**: globos de diálogo, de pensamiento y cajas de narración; opcionalmente texto de
  fondo (`bg_text`) y onomatopeyas (`sfx`). Si no se piden SFX, se dice expresamente que se
  ignoren.
- **La caja**: `box_2d = [ymin, xmin, ymax, xmax]`, ajustada al **texto** y no al globo entero;
  normalizada 0–1000 o en píxeles según el motor.
- **El tipo**: `bubble`, `narration`, `sfx` o `background`.
- **El original**: exacto, uniendo las líneas del mismo globo, sin partir un globo en varias
  entradas.
- **La traducción**: natural, ajustada al personaje y a la escena, parecida en largo al original.
  Si es solo detección, se pide vacía.
- **El orden de lectura**: derecha a izquierda (manga), izquierda a derecha (cómic/manhwa/webtoon)
  o según el idioma.
- **Instrucciones extra** del usuario y el **glosario** del capítulo/serie.
- **Contexto**: hasta 40 líneas de páginas anteriores, con el formato `original => traducción`.
- **La respuesta**: solo JSON `{"bubbles": [...]}`.

### La regla de los signos expresivos

`expressive(tgt)` (`app/llm.py:103`) es una instrucción larga con ejemplos que evita que la IA
«limpie» el diálogo:

- conserva `～`, `♡`, `♪`, `…`, `!!`, `!?`;
- convierte el alargue japonés en `~` al final de la palabra equivalente;
- mantiene tartamudeos («e-espera») de forma natural;
- no deja palabras en romaji (solo los nombres propios);
- si el OCR leyó mal, traduce la línea más probable según el contexto;
- aplica la puntuación del idioma destino: en español, `¡…!` y `¿…?` envuelven la frase entera, no
  se copian donde estaban en japonés.

Además, `fix_open_marks` (`app/llm.py:630`) corrige el caso típico de `「S… sí… ¡!」`: mueve el
`¡` o `¿` al comienzo de la frase.

## 4.4 La llamada

`_call` (`app/llm.py:192`) recorre:

1. El **modelo principal** y, si está configurado, el **de respaldo**.
2. Para cada uno, hasta **4 intentos** con esperas de **0, 4, 10 y 20 segundos**.
3. Solo reintenta si el error es «pasajero»: `429, 500, 502, 503, 504` (`Busy`) o un timeout.
4. Si el principal se agota, prueba el respaldo y avisa en la consola.
5. Si nada funciona, lanza un `LLMError` con el último error y una sugerencia.

Detalles por motor (`_call_once`, `app/llm.py:251`):

- **Gemini**: `POST …/models/<modelo>:generateContent` con `x-goog-api-key`, la imagen como
  `inline_data` y `responseMimeType: application/json`. Si el modelo no acepta el modo JSON
  (algunos Gemma), reintenta sin él. Ignora las partes marcadas como `thought`.
- **Anthropic**: `POST /v1/messages`, `anthropic-version: 2023-06-01`, `max_tokens: 8192`, imagen
  base64. Las cajas van en píxeles.
- **OpenAI compatible** (OpenAI, OpenRouter, DeepSeek, Ollama por `/v1`): `POST
  <base_url>/chat/completions` con `response_format: json_object`; si el modelo no lo acepta,
  reintenta sin él. OpenRouter recibe cabeceras de identificación de la app.
- **Ollama**: usa su API nativa `/api/chat` (`_ollama_native`) para poder fijar `num_ctx` (16384
  por defecto), temperatura 0,3 y `format: json`. Si la respuesta se corta por largo, avisa. Su
  timeout es de 30 minutos: un modelo grande puede tardar.
- **ChatGPT**: ver 4.10.

## 4.5 Interpretar la respuesta

`parse_json` (`app/llm.py:136`) es tolerante:

- quita las cercas de código ```` ```json ````;
- intenta `json.loads`;
- si falla, busca el primer objeto `{...}`;
- si falla, busca un arreglo `[...]` y lo envuelve en `{"bubbles": ...}`;
- si nada funciona, lanza `LLMError` con los primeros 500 caracteres (que quedan en el log).

`_find_items` acepta `bubbles`, `regions`, `texts`, `text_regions`, `items`, `results`, una lista
directa o cualquier valor que sea una lista de objetos. Así el programa no se rompe si el modelo
cambia el nombre de la clave.

`_convert` (`app/llm.py:364`) normaliza cada entrada:

- acepta la caja como `box_2d`, `box`, `bbox` o `bounding_box`, y como objeto `{ymin, xmin, ymax,
  xmax}`;
- decide si son píxeles (porque el motor lo dice o porque algún valor supera 1000) o normalizadas;
- divide por la escala o multiplica por el tamaño original;
- recorta a la página y descarta cajas de menos de 4 px;
- valida el `kind` (si no es uno de los cuatro, lo deja en `bubble`);
- limpia el original y la traducción.

`translate_page` (`app/llm.py:343`) hace **dos intentos** si la primera respuesta no trae ningún
globo. Cada respuesta cruda se agrega a `data/respuestas_ia.log` con el nombre de la página, el
modelo y el número de intento.

## 4.6 La segunda pasada

Con **Revisar cada traducción** activado (`refine`), después de traducir se hace otra consulta
**solo con texto** (`refine_translations`, `app/llm.py:508`):

- recibe los originales y los borradores;
- pide corregir errores, nombres y naturalidad, manteniendo el largo y el tono;
- exige exactamente la misma cantidad de líneas;
- si la respuesta no cuadra o falla, **se queda con la primera traducción**.

Ventaja: mejora sobre todo con modelos locales. Coste: más o menos el doble de tiempo, aunque no
vuelve a mandar la imagen.

## 4.7 Traducir muchos textos de una vez

En modo local (y en «Traducir detectados»), la IA solo traduce texto. `translate_blocks`
(`app/llm.py:441`):

- numera los textos (`1. [p3] …`) y pide un arreglo `translations` con **exactamente** el mismo
  número de elementos;
- incluye hasta 60 líneas de contexto ya traducido;
- pone primero lo fijo (instrucciones y glosario) y al final lo que cambia en cada tanda, para que
  el proveedor reutilice su caché (DeepSeek cobra mucho más barata esa parte);
- si la cantidad no coincide, **vuelve a pedir** hasta 3 veces, diciéndole cuántos devolvió y
  cuántos eran;
- si nunca cuadra, usa el intento más cercano, rellena con vacíos o recorta, y avisa para que
  revises esos globos.

El servidor parte los pedidos en tandas de **120 textos** o **6000 caracteres**
(`MAX_BATCH_TEXTS`, `MAX_BATCH_CHARS`, `app/server.py:963`).

## 4.8 Onomatopeyas y zonas

- **`find_sfx`** (`app/llm.py:572`): un prompt específico que pide **solo** las letras dibujadas
  fuera de los globos, con su caja y una onomatopeya equivalente en el idioma destino («¡PUM!»,
  «¡CRAC!»). Se usa en modo local cuando marcas **SFX**. El servidor descarta las que se superponen
  más de un 50 % con un globo ya detectado (`_sfx_items`).
- **`read_crop`** (`app/llm.py:589`): para **Leer zona**. Recibe el recorte y devuelve
  `{original, translation, kind}`. Si no hay texto, devuelve vacío y el servidor responde «No se
  encontró texto en esa zona».
- **`translate_text`** (`app/llm.py:400`): traduce un solo globo (botón ↻ de Propiedades).

## 4.9 Google Translate (modo local)

Si en Configuración eliges **Google Translate** como traductor local, no se usa ninguna API key:

- `google_translate` (`app/llm.py:700`) prueba dos accesos públicos
  (`translate.googleapis.com/translate_a/single` y `clients5.google.com/translate_a/t`);
- si uno responde 429/302/403, prueba el otro;
- `google_batch` junta todos los textos con saltos de línea y, si la respuesta no tiene la misma
  cantidad de líneas, traduce uno por uno con 0,8 s de pausa.

Ventaja: gratis y rápido. Desventaja: sin contexto, peor calidad y sin glosario.

## 4.10 ChatGPT con tu plan

`app/chatgpt_auth.py` implementa «Sign in with ChatGPT»:

1. **Conectar** abre el navegador en `auth.openai.com` con PKCE, `state`, `nonce` y los permisos
   `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`.
2. Un servidor local mínimo escucha en `127.0.0.1:1470-1472` (o un puerto libre) para recibir la
   vuelta en `/auth/callback`.
3. Se canjea el código, se **valida la firma RS256** del ID token contra el JWKS de OpenAI, se
   comprueba el `issuer`, el `audience`, la expiración y el `nonce`.
4. La sesión se guarda en `data/chatgpt-auth.json` con permisos restringidos; el `refresh_token` se
   renueva antes de que caduque.
5. `responder` usa la API `/responses` en streaming (`response.output_text.delta`), con
   `store: false` y, si se puede, `text.format: json_object`.

Errores que se traducen a mensajes claros: límite del plan
(`subscription_sharing_usage_limit_exceeded`), cuenta no habilitada, modelo sin imágenes (sugiere
modo local) y JSON no admitido (se reintenta pidiéndolo en el texto).

## 4.11 Coste, cuota y buenas prácticas

- **Modo imagen**: una consulta con imagen por página. Es el que más gasta.
- **Modo local**: una consulta de texto por página, o una por varias páginas con **Páginas por
  consulta**. Es el más económico.
- **Refinar** duplica las consultas de texto.
- **Contexto**: mandar las dos páginas anteriores mejora la coherencia de nombres y tono.
- **Glosario**: es la forma más barata de fijar nombres; se aplica siempre.
- **Respuestas vacías**: si la IA no devuelve globos, el servidor responde con un error que
  sugiere reintentar u otro modelo, y deja la respuesta cruda en `data/respuestas_ia.log`.
- **Errores de cuota**: la interfaz detecta `429`, `quota`, `rate`, `503` o `satur` y detiene
  «Traducir todo» en vez de seguir gastando.

Siguiente: [Lectura local y OCR](05-lectura-local-y-ocr.md).
