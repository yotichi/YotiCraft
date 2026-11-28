# 12. Series, glosario y colaboración

## 12.1 Series y capítulos

Un **capítulo** es un proyecto: una carpeta en `data/projects/` con sus páginas. Una **serie** es
una entrada de `data/series.json` que agrupa capítulos:

```json
{
  "id": "s06011323",
  "name": "Noa-Senpai Wa Tomodachi",
  "type": "serie",
  "glossary": "望愛 = Noa (se lee のあ; nunca \"Nozomi\")",
  "reading": "rtl",
  "created": 1794743752.62
}
```

Tipos permitidos (`SERIES_TYPES`, `app/server.py:89`): `serie`, `saga`, `oneshot`, `antologia`,
`volumen` y `otro`. Los capítulos sin serie quedan en «Sin serie».

Un capítulo guarda en `project.json`:

- `name`: nombre opcional;
- `chapter`: número o texto («1», «2», «Extra»);
- `series`: id de la serie o `null`;
- `glossary`: reglas propias del capítulo;
- `reading`: `"rtl"`, `"ltr"` o vacío (hereda de la serie).

El título visible se calcula: si hay serie, «Serie · Capítulo N»; si no, el nombre o «Capítulo N».
Al exportar, el archivo se llama como ese título.

## 12.2 El glosario

El glosario es **texto libre**, una regla por línea. Ejemplos:

```
香奈 = Kana
先輩 = senpai (no traducir)
魔法少女 = chica mágica
Kana habla de forma muy informal; el profesor, formal.
```

Al traducir, `cfg_for_project()` (`app/server.py:492`) junta:

1. El glosario de la **serie**.
2. El glosario del **capítulo**.
3. El campo `extra` de Configuración (estilo general, por ejemplo «español de Chile informal»).

Y lo agrega al final de las instrucciones con el encabezado:

```
Glossary for this series (always follow it exactly):
<reglas>
```

Ese texto viaja en **todas** las consultas (página, lote, retraducción y segunda pasada) y la IA
recibe la orden de respetarlo siempre. Es la forma más barata de que los nombres se traduzcan
igual en toda la obra.

Lo general (tipo de español, tratamiento, si se deja «senpai») va en **Configuración →
Instrucciones extra**; lo de una obra, en la serie; lo de un capítulo, en el capítulo.

## 12.3 Sentido de lectura

`reading` decide dos cosas:

1. **El prompt** en modo imagen: la IA recibe «esta obra se lee de derecha a izquierda» o «de
   izquierda a derecha», y ordena las entradas en ese orden.
2. **El orden local**: `reading_rtl()` (`app/local_reader.py:601`) usa `cfg["reading"]`; si está
   vacío, deduce del idioma de origen (japonés, chino y árabe → derecha a izquierda).

Precedencia: capítulo → serie → automático por idioma.

También afecta al orden de los bloques de texto puestos **lado a lado** dentro de un mismo globo.

## 12.4 La biblioteca

`openLibrary()` / `buildLibrary()` (`app.js:4058`):

- lista las series con sus capítulos, ordenados por número;
- **clic** en un capítulo lo abre;
- **arrastrarlo** sobre otra serie lo mueve (`PUT /api/projects/<id>` con `series`);
- **＋** en una serie crea el capítulo siguiente, ya numerado (`nextChapter`);
- **✎** edita y **🗑** borra;
- buscador por serie o capítulo;
- **＋ Serie** y **＋ Capítulo suelto**.

Borrar una serie pregunta si sus capítulos pasan a «Sin serie» o se borran también; el endpoint
`DELETE /api/series/<id>?chapters=true` hace lo segundo (`app/server.py:1290`).

## 12.5 Varias pestañas, varias personas

El programa está pensado para que dos personas (o dos pestañas) trabajen en capítulos distintos sin
pisarse, e incluso en el mismo capítulo con cuidado.

### Quién es quién

- Cada pestaña tiene un identificador aleatorio (`SYNC.tab`) y lo manda en **`X-Cliente`**.
- Cada pestaña declara el capítulo abierto en **`X-Proyecto`**.
- Cada persona tiene nombre y color, guardados en `localStorage["mt_user"]` de su dispositivo. Se
  ven en los textos que está editando (`#who`, marcos de colores).

### Qué se sincroniza

`POST /api/sync` (`app/server.py:753`) recibe `{name, color, user, page, sel, editing, since}` y
devuelve:

- `rev`: la revisión actual;
- `pages`: qué páginas cambiaron desde `since`;
- `index`: si cambió la lista de páginas (agregadas, quitadas, orden);
- `full`: si el registro se quedó corto y hay que recargar todo;
- `users`: quién más está conectado, en qué página y qué texto tiene elegido;
- `elsewhere`: nombres que están en otro capítulo;
- `lock`: si el texto elegido es tuyo.

El servidor guarda un registro de **5000 cambios** (`SYNC["log"]`) con `(revisión, capítulo,
página, cliente)`. Cada pestaña pregunta cada **2 segundos**.

### Bloqueos y conflictos

- El **primero que selecciona** un texto se queda con él (`_locks`): los demás lo ven bloqueado y
  no pueden editarlo.
- Al guardar, `_merge_patch` (`app/server.py:678`) aplica **solo lo que cambió**: globos nuevos,
  modificados, borrados, el orden y el bloque `other` (pintura, visibilidad, grupos). Los textos
  que otra persona tiene bloqueados **no se tocan** y vuelven en `rejected`; la interfaz avisa y
  recarga lo del otro.
- El orden se fusiona: los textos que el navegador no conoce se insertan detrás del que tenían
  antes, no se pierden.

### Límites

- No hay edición en tiempo real carácter por carácter: se sincroniza por texto y con el guardado
  con retraso.
- Si dos personas editan **la misma página a la vez**, gana el último que guarda; por eso el
  programa bloquea el texto elegido y avisa.
- Los usuarios desaparecen a los **12 segundos** sin noticias (`USER_TTL`).

## 12.6 Acceso desde el móvil o la tablet

Con **`iniciar_movil.bat`** (`--lan`):

- el servidor escucha en `0.0.0.0` y permite peticiones de la red local;
- cualquier dispositivo que no sea este PC debe presentar la **clave** de 8 caracteres;
- la clave se guarda en `data/acceso.json` y se puede cambiar desde **Herramientas → Usar en el
  móvil o la tablet…**;
- el diálogo muestra la dirección, un **QR** (generado con `qrcode.js`) y la clave.

### Cómo se protege

`gate` (`app/server.py:348`):

1. Si la petición viene de `127.0.0.1` o `::1`, pasa.
2. Si no, y `--lan` está apagado, responde **403**: «Solo se puede usar desde el PC».
3. Si hay cookie válida (`craft_clave`), pasa.
4. Si no, mira `?clave=`; si coincide (comparación en tiempo constante), pone la cookie y redirige
   a `/` para que la clave no quede en la barra de direcciones.
5. Si falla 8 veces desde la misma IP, esa IP queda bloqueada **10 minutos**.

La cookie es `httponly`, `samesite=lax` y dura un año.

### Qué no viaja

- Las **API keys** se muestran como `********` y el servidor nunca las manda a un dispositivo
  remoto (`get_config`). Si el dispositivo guarda la configuración, las enmascaradas se reemplazan
  por las guardadas (`_keep_keys`).
- La **sesión de ChatGPT** no se expone.
- Los modelos y la configuración no se sirven como archivos estáticos.

### Tailscale

`lan_urls()` (`app/server.py:318`) marca las direcciones del rango `100.64.0.0/10` como
«Tailscale: sirve también fuera de casa».

## 12.7 Consecuencias prácticas

- Para trabajar solo, usa `iniciar.bat`: no hay puerto abierto a la red.
- Para la tablet, `iniciar_movil.bat` y la misma Wi-Fi; si Windows pregunta, permite «Redes
  privadas».
- No edites la misma página desde dos dispositivos a la vez: el programa bloquea el texto elegido,
  pero el guardado es por página.
- El capítulo abierto se recuerda por navegador (`localStorage["mt_project"]`) y, si no hay
  cabecera, el servidor usa `data/estado.json`.

Siguiente: [API y archivos](13-api-y-archivos.md).
