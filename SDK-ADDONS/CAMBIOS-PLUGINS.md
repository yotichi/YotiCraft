# Registro de implementación · Sistema de complementos (plugins)

**Proyecto:** Traductor de manga · Craft Solo
**Fecha:** 24 de noviembre de 2026
**Autor:** agente de DeepSeek Harness
**Estado:** implementado, probado y en uso
**Versión de API de complementos:** `1`

Este documento existe para que **otra IA o una persona** pueda entender qué se agregó, cómo se
conecta con el programa y cómo crear complementos sin tener que leer toda la conversación. No
reemplaza a [`PLUGINS.md`](PLUGINS.md) (guía de uso) ni a [`manual/16-complementos.md`](manual/16-complementos.md)
(sección del manual): los complementa con el detalle de implementación.

Los cambios anteriores de esta sesión están en:

- [`CAMBIOS-OCR-VERTICAL.md`](CAMBIOS-OCR-VERTICAL.md): lectura de columnas verticales largas.
- [`CAMBIOS-CAJAS-TEXTO.md`](CAMBIOS-CAJAS-TEXTO.md): ajuste de cajas cuando la zona blanca es un escape.
- [`CAMBIOS-FILTRO-DETECCION.md`](CAMBIOS-FILTRO-DETECCION.md): números, créditos, fichas, marcas
  repetidas y estado del capítulo 21.

---

## 1. Resumen

Se agregó un sistema de complementos en dos capas:

1. **Servidor (Python):** carga `plugins/<id>/plugin.py` al arrancar. El complemento recibe un objeto
   `api` con el que puede:
   - añadir rutas FastAPI;
   - **envolver** funciones reales (`api.wrap`);
   - **reemplazar** funciones/constantes (`api.override`);
   - escuchar eventos (`api.hook`);
   - guardar su configuración;
   - **modificar archivos del código base** con copia de seguridad (`api.patch_source`).
2. **Navegador (JS):** carga `plugins/<id>/plugin.js` después de `app.js`. El complemento usa
   `Addons.register({...})` y el objeto `Craft` para:
   - añadir acciones a cualquier menú;
   - añadir botones a la caja de herramientas;
   - envolver funciones globales del editor (`Craft.wrap`);
   - escuchar eventos (`page:open`, `page:detect`, …);
   - abrir diálogos y usar el estado real (`Craft.S`, `Craft.MENUS`, `Craft.TOOLS`).

La app sigue siendo la misma: no se reescribió el editor ni el servidor. Los complementos se
**enganchan** a los objetos y funciones reales.

También se agregó una **interfaz de administración** en el menú **Complementos** y rutas HTTP para
listar, activar/desactivar, abrir la carpeta y servir los archivos de cada complemento.

---

## 2. Archivos nuevos y modificados

### 2.1 Nuevos

| Archivo | Papel |
|---|---|
| `app/addons.py` | Cargador Python, `AddonAPI`, `AddonManager`, rutas `/api/addons…` y assets |
| `app/docs.py` | Sirve el manual completo como HTML y el índice vivo de la API del servidor |
| `app/static/addons.js` | Cargador del navegador, `Addons`, `Craft`, menú Complementos y administrador |
| `app/static/addons-guide.html` | Guía de plugins dentro de la app (se abre en un diálogo) |
| `plugins/chapter-stats/plugin.json` | Manifiesto del ejemplo de interfaz + ruta |
| `plugins/chapter-stats/plugin.py` | Rutas `stats` y `find` |
| `plugins/chapter-stats/plugin.js` | Acción de menú y herramienta `Σ` |
| `plugins/force-numbers/plugin.json` | Manifiesto del ejemplo que modifica el servidor |
| `plugins/force-numbers/plugin.py` | Envuelve `server._skip_detected` |
| `plugins/external-bridge/plugin.json` | Manifiesto del ejemplo de conexión con otra aplicación |
| `plugins/external-bridge/plugin.py` | Rutas `config`, `search` y `open`; comando local o HTTP |
| `plugins/external-bridge/plugin.js` | Menú, diálogo de búsqueda y configuración del puente |
| `plugins/README.md` | Inicio rápido para crear complementos |
| `PLUGINS.md` | Guía completa (manifiesto, API, ejemplos, seguridad) |
| `manual/16-complementos.md` | Sección 16 del manual |
| `CAMBIOS-PLUGINS.md` | Este documento |

### 2.2 Modificados

| Archivo | Cambio exacto |
|---|---|
| `app/server.py` | `import addons` y `import docs`; `docs.register(app, ROOT)`; `save_index()` emite `pages.saved`; `set_config()` emite `config.saved`; al final crea `ADDONS = addons.AddonManager(...)`, llama `ADDONS.load()` y registra `app.started` en el arranque |
| `app/static/index.html` | Agrega `<script src="/static/addons.js"></script>` **después** de `app.js` |
| `app/static/app.js` | `buildToolbox()` acepta `t.onclick` y `t.icon` para las herramientas de complementos (`app.js:139-140`) |
| `app/static/addons.js` | Cargador, `Craft`, administrador, guía y centro de documentación |
| `LEEME.md` | Sección «Complementos» con la idea general y enlaces |
| `manual/README.md` | Fila de la sección 16 y nota de verificación |

### 2.3 Datos generados

| Ruta | Contenido |
|---|---|
| `data/addons.json` | `{"enabled": {"<id>": true/false}}`. Manda sobre el `enabled` del manifiesto. |
| `data/addons/<id>.json` | Configuración propia, creada por `api.config()` / `api.save_config()`. |
| `data/addons/backups/<id>/<fecha>/...` | Copias de `api.patch_source()`. |

No hay base de datos ni migración: son archivos JSON.

---

## 3. Flujo de arranque

### 3.1 Servidor

1. `iniciar.bat` ejecuta `app/server.py`.
2. `server.py` importa `addons` (línea 26) y construye la app FastAPI con todas las rutas base.
3. Al final, después de los `app.mount(...)` de `/static`, `/data/projects`, etc.:

```python
ADDONS = addons.AddonManager(app, ROOT, DATA, sys.modules[__name__])
ADDONS.load()

def _addon_started():
    ADDONS.emit("app.started")

ADDONS.on_startup(_addon_started)
```

4. `AddonManager.load()`:
   - `discover()`: recorre `plugins/*/plugin.json`, valida el `id` y completa valores por defecto.
   - Lee `data/addons.json` para decidir si cada complemento está activo.
   - Ordena por `order` y luego por `id`.
   - Comprueba `api` (máximo 1), `requires` y carga `plugin.py` con `importlib`.
   - Llama `register(api)` (o `setup(api)`).
   - Si falla, guarda el error en `info["error"]`, deshace los `wrap`/`override` ya aplicados y
     **sigue con los demás**.
5. `ADDONS.load()` termina antes de que uvicorn empiece a escuchar. Las rutas de los complementos ya
   están registradas.
6. En el arranque real de FastAPI se emite `app.started`.

> **Compatibilidad:** esta versión de FastAPI (0.165) ya no tiene `app.add_event_handler`; por eso
> `app/addons.py` usa `_add_event()`, que agrega a `app.router.on_startup` / `on_shutdown`. Si se
> actualiza FastAPI, revisar esa función.

### 3.2 Navegador

1. `index.html` carga `app.js` y después `addons.js` (no antes: necesita las funciones globales).
2. `app.js` define `S`, `MENUS`, `TOOLS`, `buildMenus`, `buildToolbox`, etc. y llama `init()`.
3. `addons.js`:
   - crea `Addons` y `Craft`;
   - agrega el menú **Complementos** con «Administrar complementos…»;
   - instrumenta `openPage`, `detectCurrent`, `translateCurrent`, `cleanDetectedPage`,
     `cleanDetectedAll` y `render` para emitir eventos `before:`/`after:`;
   - hace `GET /api/addons`;
   - carga los `style` y `web` de cada complemento activo;
   - los `plugin.js` llaman `Addons.register({id, setup})`;
   - ejecuta cada `setup(Craft)`;
   - reconstruye menús y herramientas;
   - deja un resumen en `document.documentElement.dataset.addons` (para depurar).

`init()` puede seguir cargando páginas mientras los complementos se cargan. Por eso un complemento
que dependa de una página debe escuchar `page:open` o `addons:ready`, no asumir que ya hay una.

---

## 4. Manifiesto `plugin.json`

```json
{
  "id": "mi-complemento",
  "name": "Mi complemento",
  "version": "1.0.0",
  "description": "Qué hace.",
  "author": "Tu nombre",
  "api": 1,
  "enabled": true,
  "main": "plugin.py",
  "web": "plugin.js",
  "style": "plugin.css",
  "permissions": ["server", "ui"],
  "order": 50,
  "requires": []
}
```

| Campo | Detalle |
|---|---|
| `id` | Obligatorio. `^[a-z0-9][a-z0-9_-]{0,63}$`. Es la clave de rutas, estado y assets. |
| `main` | Ruta relativa a la carpeta del complemento. Debe existir si se declara. |
| `web` / `style` | Uno o varios archivos; el frontend acepta string o lista. |
| `enabled` | Solo se usa si `data/addons.json` no tiene una entrada para ese `id`. |
| `permissions` | `server`, `ui` son declarativos; `source` es obligatorio para `patch_source`. |
| `requires` | IDs que deben estar cargados antes; si faltan, el complemento no se carga. |
| `order` | Menor primero (por defecto 100). |
| `api` | Si es mayor que `1`, no se carga y se muestra el error. |

La carpeta puede llamarse distinto del `id`; el `id` del manifiesto manda. Las carpetas que empiezan
por `.` o `_` se ignoran.

---

## 5. API del servidor (`plugin.py`)

### 5.1 `register(api)` o `setup(api)`

El archivo `main` debe definir una de las dos. Se llama una vez al cargar. Puede ser una función
normal; no debe quedarse bloqueada.

### 5.2 Rutas

```python
@api.get("stats")
def stats(): ...

@api.post("analizar")
def analizar(body: dict): ...

@api.route("/ruta/absoluta", handler, methods=("GET",))
```

- Sin `/` inicial: `/api/addons/<id>/<ruta>`.
- Con `/` inicial: se usa tal cual.
- `api.get/post/put/delete` son atajos.
- Devuelven la función; se pueden usar como decorador.
- No hay comprobación de colisiones: dos complementos pueden registrar la misma ruta y gana la
  última.

### 5.3 `api.wrap(module, attr, wrapper)`

```python
def wrapper(original, *args, **kwargs):
    return original(*args, **kwargs)

api.wrap("server", "_skip_detected", wrapper)
```

- `module` puede ser el nombre (`"server"`, `"cleaner"`, `"llm"`, `"local_reader"`, `"lama"`,
  `"brushes"`, `"ocr"`, `"chatgpt_auth"`) o un objeto módulo.
- `"server"` resuelve al módulo **`__main__`** real que está ejecutando la app, no a una copia.
- El wrapper recibe la función original como primer argumento. Debe llamarla si quiere conservar el
  comportamiento base.
- Se guarda `(módulo, atributo, original)` en `api.patches`; `api.restore()` los deshace.
- `api.wrap` no puede envolver una `const`/binding léxico; solo atributos de módulos.

### 5.4 `api.override(module, attr, value)`

Reemplaza por completo un atributo. Sirve para funciones, constantes o clases. También se registra
para `api.restore()`.

### 5.5 `api.patch_source(relpath, find, replace, count=1)`

Avanzado. Requiere `"permissions": ["source"]`.

```python
# cambia una línea real de un archivo del programa
api.patch_source("app/static/app.css", "texto que ya existe", "texto nuevo")
```

- `relpath` debe ser relativo a la raíz del programa; no se permiten rutas absolutas.
- El archivo debe existir y contener `find`; si no, lanza error.
- Copia el original a `data/addons/backups/<id>/<YYYYmmdd-HHMMSS>/<relpath>`.
- Reemplaza y escribe. Devuelve `{"file", "backup", "restart_required": True}`.
- Los cambios en `.py`, `.html` o `.js` no se recargan solos: hay que reiniciar la app y, en el
  navegador, recargar la pestaña.
- No hay «deshacer» automático: se restaura desde la copia.

### 5.6 `api.hook(name, fn, priority=100)`

```python
@api.hook("pages.saved", priority=50)
def al_guardar(pages):
    ...
```

Eventos del servidor:

| Evento | Argumentos | Cuándo |
|---|---|---|
| `pages.saved` | `pages` | Después de `save_index` |
| `config.saved` | `cfg` | Después de `POST /api/config` |
| `app.started` | — | Arranque de FastAPI |
| `addons.loaded` | lista de `info` | Al terminar la carga |

`emit` atrapa las excepciones de los hooks y las imprime; un hook roto no tumba la petición.

> No llames a `save_index` dentro de `pages.saved`: recursión. Si necesitas guardar, hazlo en una
> tarea aparte o en una ruta propia.

### 5.7 `api.config` / `api.save_config`

```python
cfg = api.config({"mi_opcion": True})   # data/addons/<id>.json
cfg["mi_opcion"] = False
api.save_config(cfg)
```

Si el archivo no existe, se crea con los valores por defecto. Si existe, se completa con las claves
que falten.

### 5.8 Arranque/cierre

```python
api.add_startup(fn)   # al arrancar FastAPI
api.add_shutdown(fn)  # al cerrar
```

Internamente usan `_add_event`, compatible con FastAPI viejo y nuevo.

### 5.9 Otros

| Miembro | Uso |
|---|---|
| `api.server` | Módulo `server` real (`__main__`). |
| `api.module("cleaner")` | Cualquier módulo cargado. |
| `api.app` | App FastAPI, para casos avanzados. |
| `api.asset("archivo")` | URL `/api/addons/<id>/asset/archivo`. |
| `api.log(...)` | Log con prefijo `[addon:<id>]`. |
| `api.restore()` | Deshace `wrap`/`override`; no quita rutas ya añadidas. |

---

## 6. API del navegador (`plugin.js`)

### 6.1 Registro

```js
Addons.register({
  id: "mi-complemento",
  setup(craft) {
    // aquí se engancha todo
  },
});
```

`setup` se ejecuta después de cargar el JS, con `Craft` como argumento. Si el complemento se carga
después de `addons:ready`, se ejecuta inmediatamente.

### 6.2 Menús

```js
craft.addMenuItem("Complementos", ["Mi acción…", "", () => ...]);
craft.addMenuItem("Herramientas", ["Otra acción", "Ctrl+Alt+M", fn, () => !!craft.curPage()]);
craft.addMenu("Mi menú");
```

- El ítem usa el mismo formato que los menús base: `[texto, atajo, función, habilitado, marcado]`.
- Si el menú no existe, se crea.
- `Craft.addMenuItem` reconstruye la barra de menús.

### 6.3 Herramientas

```js
craft.addTool({
  id: "mi-tool",
  name: "Mi tool",
  tip: "Qué hace",
  icon: "★",           // HTML o texto; si falta, usa ICON[id] o la inicial
  onclick: () => ...,
});
```

`app.js` fue modificado para que `buildToolbox()` use `t.onclick` y `t.icon`. Una herramienta de
complemento es un **botón de acción**; no recibe automáticamente eventos del lienzo. Para algo que
pinte o arrastre hay que envolver las funciones de puntero del editor (`Craft.wrap`) o añadir un
hook en el código base.

### 6.4 Envolver funciones

```js
craft.wrap("detectCurrent", (original, ...args) => {
  craft.toast("Antes de detectar");
  return original(...args);
});
```

- Solo funciona con funciones **globales** (`window[nombre]`), que es como están declaradas
  `detectCurrent`, `translateCurrent`, `openPage`, `render`, `commit`, `toast`, etc.
- No funciona con `const` léxicos (`S`, `MENUS`, `TOOLS`): para eso se usan las referencias de
  `Craft`.
- El wrapper recibe la original como primer argumento.

### 6.5 Eventos

```js
craft.on("page:open", (page) => ...);
craft.on("after:page:detect", (page) => ...);
craft.emit("mi-evento", datos);
```

Eventos automáticos:

- `page:open`, `page:detect`, `page:translate`, `page:clean`, `pages:clean`, `render`
- `before:…` y `after:…` alrededor de cada uno.
- `addons:ready` al terminar la carga.

### 6.6 Diálogos y estado

```js
craft.dialog("Título", "<p>HTML</p>", [
  { label: "Hacer", primary: true, fn: async (close) => { ...; close(); } },
]);
```

`Craft` también expone:

| Miembro | Uso |
|---|---|
| `Craft.S` | Estado real del editor (`pages`, `cur`, `sel`, `cfg`…). |
| `Craft.MENUS` / `Craft.TOOLS` | Listas reales de menús y herramientas. |
| `Craft.api(ruta, opciones)` | `fetch` con cabeceras de proyecto/cliente. |
| `Craft.curPage()` / `Craft.stateForSave(p)` / `Craft.commit(p, etiqueta)` | Página, estado serializable y guardado con historial. |
| `Craft.openPage(id)`, `Craft.render()`, `Craft.buildMenus()`, `Craft.buildToolbox()` | Navegación/repintado. |
| `Craft.toast`, `Craft.status`, `Craft.esc`, `Craft.uid` | Utilidades. |
| `Craft.asset(id, "archivo")` | URL de un asset. |

### 6.7 Diagnóstico

`document.documentElement.dataset.addons` contiene:

```json
{"loaded":["chapter-stats","external-bridge","force-numbers"],
 "registry":["chapter-stats","external-bridge"],
 "menu":["Administrar complementos…","-","Estadísticas del capítulo…"],
 "tools":["move","text","…","chapter-stats-tool"],"errors":[]}
```

Se puede abrir el administrador directamente con `?addons=1`.

---

## 7. Administración

Menú **Complementos**:

- **Guía para crear complementos…**: guía completa dentro de la app
  (`app/static/addons-guide.html`), con manifiesto, API del servidor y del navegador, cómo cambiar
  el funcionamiento base, seguridad y ejemplos.
- **Crear complemento…**: crea una carpeta con manifiesto, `plugin.py` y/o `plugin.js` de ejemplo.
- **Administrar complementos…**: lista, estado, errores, activar/desactivar, abrir carpeta y volver
  a leer.

También:
- `?addons=1`: administrador.
- `?addons=guide`: guía.
- `?addons=create`: creador.

Rutas:

```
GET  /api/addons
POST /api/addons/scaffold            crea una carpeta de complemento
POST /api/addons/{id}/toggle        {"enabled": true|false}
POST /api/addons/reload
POST /api/addons/open-folder
GET  /api/addons/{id}/asset/{ruta}
```

- `/api/addons` devuelve `{"api":1,"plugins":[…],"plugins_dir":"…"}`.
- `/toggle` devuelve `restart_required: true`; no descarga el Python ya cargado.
- `/asset` solo sirve archivos dentro de la carpeta del complemento y manda `Cache-Control:
  no-store`; una ruta con `..` da 404.
- `/open-folder` usa `os.startfile` en Windows, `open` en macOS o `xdg-open` en Linux.
- El acceso remoto (`--lan`) también puede llamar a estas rutas; la clave de acceso de la app sigue
  aplicando.

### 7.1 Documentación completa dentro de la app

Además de la guía de plugins, se agregó **Ayuda → Documentación para desarrolladores…**
(también en **Complementos → Documentación para desarrolladores…** y con `?addons=docs`):

- **Manual**: las 17 secciones de `manual/` (`README` + 01–16), convertidas a HTML dentro de un
  diálogo con navegación lateral. Cubren arquitectura, traducción, OCR, borrado, editor, textos y
  capas, render/lienzo, pinceles, fuentes/exportación, series, API, atajos, mantenimiento y plugins.
- **API del servidor**: índice **vivo** generado con `inspect` desde `server`, `cleaner`, `llm`,
  `local_reader`, `ocr`, `lama`, `brushes`, `addons`, `sysfonts` y `chatgpt_auth`: nombre, firma,
  descripción, clases y métodos. En la prueba: 124 funciones de `server`, 23 de `cleaner`, 30 de
  `llm`, 29 de `local_reader`, 16 de `ocr`, 4 de `lama`, 52 de `brushes`, 12 de `sysfonts` y 18 de
  `chatgpt_auth`.
- **API del navegador**: funciones globales que `Craft.wrap` puede envolver, claves de `Craft`, del
  estado `S`, de `MENUS` y de `TOOLS`.
- **Mapa para plugins**: qué manual y qué archivo corresponden a lienzo/render, pinceles,
  traducción/OCR/borrado, editor/textos/estado y API. Incluye la advertencia: lo que está dentro de
  un cierre y no es global no se puede envolver con `Craft.wrap`; se usa `api.patch_source` o se
  agrega un hook.
- **Guía de plugins**: la misma guía de creación.

Rutas nuevas:

```
GET /api/docs/manual             lista de capítulos
GET /api/docs/manual/{slug}      capítulo convertido a HTML
GET /api/docs/api                índice de módulos/funciones/clases
GET /api/docs/image/{nombre}     imágenes del manual (solo raíz del programa)
```

El conversor de Markdown (`app/docs.py`) soporta títulos, párrafos, listas, tablas, citas, código,
negrita, enlaces e imágenes; no es un Markdown completo, pero cubre el manual actual. Las imágenes
del manual se sirven desde la raíz con `/api/docs/image/…`.

**Límite importante y honesto:** esto documenta el manual completo y las funciones **expuestas** del
servidor/navegador. No existe una lista mágica de cada cierre interno del frontend. Para cambiar un
pincel o el lienzo se puede envolver una función global o usar `api.patch_source` sobre
`app/static/brush*.js`, `kgl.js`, `render.js`, etc.; el mapa y el manual dicen dónde está cada cosa.

---

## 8. Cómo crear un complemento (paso a paso)

1. **Copiar** una carpeta de ejemplo o usar **Complementos → Crear complemento…** (crea
   manifiesto, `plugin.py`/`plugin.js` y `README.md`):

   ```text
   plugins/chapter-stats  →  plugins/mi-complemento
   ```

2. **Cambiar el manifiesto** `plugin.json`:

   - `id` único;
   - `name`, `version`, `description`;
   - `main`/`web`/`style` según los archivos;
   - `permissions` (`server`, `ui` y, solo si hace falta, `source`);
   - `enabled: true`.

3. **Servidor** (`plugin.py`):

   ```python
   def register(api):
       @api.get("hola")
       def hola():
           return {"ok": True}

       # opcional: modificar una función real
       # api.wrap("server", "_skip_detected", mi_wrapper)
   ```

4. **Navegador** (`plugin.js`):

   ```js
   Addons.register({
     id: "mi-complemento",
     setup(craft) {
       craft.addMenuItem("Complementos", ["Mi acción…", "", async () => {
         const r = await craft.api("/api/addons/mi-complemento/hola");
         craft.dialog("Mi complemento", `<p>${craft.esc(JSON.stringify(r))}</p>`, []);
       }]);
     },
   });
   ```

5. **Reiniciar la app** (`iniciar.bat` o `iniciar_movil.bat`).

6. **Comprobar**:
   - menú **Complementos → Administrar complementos…**;
   - `GET /api/addons` muestra `loaded: true` y `error: ""`;
   - si hay JS, la acción aparece en el menú;
   - si hay error, se ve en el administrador y en la consola `[addon:…]`.

7. **Depurar**:
   - consola del servidor: `[addons]`, `[addon:id]`;
   - consola del navegador: errores del JS;
   - `dataset.addons`.

### Instalar / desinstalar

- **Instalar**: copiar la carpeta a `plugins/` y reiniciar. No hay que registrarla en ningún lado.
- **Desactivar**: administrador → desmarcar → reiniciar.
- **Desinstalar**: desactivar, reiniciar, borrar la carpeta. Opcionalmente borrar su entrada de
  `data/addons.json` y `data/addons/<id>.json`.
- **Deshacer `patch_source`**: copiar el archivo desde `data/addons/backups/<id>/<fecha>/` y
  reiniciar.

---

## 9. Ejemplos incluidos

### 9.1 `chapter-stats`

- `plugin.py`:
  - `GET /api/addons/chapter-stats/stats`: páginas, textos, traducidos, pendientes y caracteres.
  - `GET /api/addons/chapter-stats/find?text=…`: busca un texto y devuelve páginas/cajas.
- `plugin.js`:
  - acción **Complementos → Estadísticas del capítulo…**;
  - herramienta `Σ` en la caja de herramientas;
  - diálogo con los datos.
- No modifica funciones base; demuestra servidor + interfaz + tool.

### 9.2 `force-numbers`

- `plugin.py` envuelve `server._skip_detected`:

```python
def wrapper(original, item, cfg, W=0, H=0):
    if original(item, cfg, W, H):
        return True
    text = unicodedata.normalize("NFKC", (item.get("orig") or "").strip())
    return len(text) <= 12 and NUM_ONLY.fullmatch(text) is not None and any(c.isdigit() for c in text)

api.wrap("server", "_skip_detected", wrapper)
```

- Ruta de prueba: `GET /api/addons/force-numbers/check?text=410` con `skip_numbers=False` devuelve
  `{"skipped": true}`; `text=hola` devuelve `false`.
- **Modifica el comportamiento real** del filtro del servidor; está activo por defecto. Se puede
  desactivar desde el administrador y reiniciar.

### 9.3 `external-bridge`: conectar con otra aplicación

Este es el ejemplo que faltaba para el caso «buscar un capítulo usando otra aplicación».

- `plugin.py`:
  - `GET /api/addons/external-bridge/config` y `POST …/config`: lee/guarda el modo, comando,
    argumentos, carpeta, timeout, URL y cabeceras.
  - `GET /api/addons/external-bridge/search?query=…`: si el modo es `command`, ejecuta la
    aplicación local y devuelve `stdout`, `stderr` y código de salida; si es `http`, consulta la URL
    desde el servidor y devuelve el cuerpo (JSON o texto).
  - `POST /api/addons/external-bridge/open`: abre la aplicación sin esperar salida (para apps con
    ventana).
- `plugin.js`:
  - **Complementos → Buscar capítulo en otra aplicación…**: diálogo con el texto a buscar y la
    salida.
  - **Complementos → Configurar puente externo…**: comando/argumentos/carpeta o URL/timeout.
- Configuración inicial vacía en `data/addons/external-bridge.json`. El menú existe, pero hasta
  configurar el comando o la URL la búsqueda devuelve un error explicativo.
- Seguridad: no usa `shell=True`; el comando lo escribe el usuario; tiene timeout; el proceso corre
  en el **PC del servidor**, no en el móvil/tablet. En modo HTTP, la llamada sale del servidor (evita
  CORS y no manda la API key al navegador).

Prueba realizada con un comando inocuo:

```json
POST /api/addons/external-bridge/config
{"mode":"command","command":"cmd","args":"/c echo {query}","timeout":10}
→ {"ok":true}

GET /api/addons/external-bridge/search?query=cap12
→ {"ok":true,"returncode":0,"stdout":"cap12\n","stderr":"","mode":"command"}
```

Después se vació el comando para dejar el ejemplo sin una aplicación concreta.

---

## 10. Pruebas realizadas

| Prueba | Resultado |
|---|---|
| `GET /api/addons` | 3 plugins, `chapter-stats`, `external-bridge` y `force-numbers`, `loaded: true`, sin errores |
| `GET /api/addons/chapter-stats/stats` | `{"pages":18,"texts":143,"translated":0,"pending":143,"chars":1440}` |
| `GET /api/addons/force-numbers/check?text=410` | `{"skipped": true}` |
| `GET /api/addons/force-numbers/check?text=hola` | `{"skipped": false}` |
| `GET /api/addons/external-bridge/config` | configuración vacía por defecto |
| `POST /api/addons/external-bridge/config` + `search?query=cap12` | `stdout: "cap12\n"` con `cmd /c echo` |
| `POST /api/addons/scaffold` | crea `demo-guide` con manifiesto, `plugin.py`, `plugin.js` y `README.md`; JS válido; se borra después |
| `?addons=guide` | guía completa dentro de la app, con manifiesto, APIs y `patch_source` |
| `GET /api/docs/manual` | 17 capítulos; `09-render-y-vista` devuelve HTML |
| `GET /api/docs/api` | 10 módulos; 124 funciones de `server`, 52 de `brushes`, etc. |
| `?addons=docs` | centro de documentación con manual, API, mapa y guía |
| Activar/desactivar por API | `restart_required: true`; estado escrito en `data/addons.json` |
| Asset `plugin.js` | 200 |
| Asset con `../../server.py` | 404 |
| Complemento roto a propósito | `error: RuntimeError: fallo a proposito`; los otros siguen cargados y la app responde |
| Chrome sin interfaz | menú **Complementos**, acciones de estadísticas y puente externo, herramienta `chapter-stats-tool`, `errors: []` |
| `?addons=1` | administrador visible con los 3 plugins y checkboxes |
| Sintaxis | `server.py`, `addons.py`, plugins `.py`, `app.js`, `addons.js`, `plugin.js` correctos |

No se probó en esta sesión:

- `api.patch_source` sobre un archivo real (sí está implementado y documentado);
- reiniciar con un complemento desactivado (la lógica está, pero la prueba fue por API);
- ejecución desde otro dispositivo de la red con la clave de acceso.

---

## 11. Seguridad, permisos y límites

- **Código de confianza:** un complemento corre en el mismo proceso que la app; puede leer/escribir
  archivos y cambiar el servidor. No hay sandbox. No instalar complementos de desconocidos.
- `permissions`: `server` y `ui` son declarativos (no bloquean nada); `source` **sí** se comprueba
  antes de `patch_source`.
- `patch_source` puede romper la app. Copia de seguridad en `data/addons/backups/`; restaurar a mano.
- **Desactivar no descarga el Python ya cargado.** Hay que reiniciar. Las rutas añadidas por un
  complemento tampoco se quitan hasta reiniciar.
- `api.restore()` deshace `wrap`/`override`, pero no elimina rutas ya registradas.
- **JS no se descarga en caliente:** recargar la pestaña; si se desactiva, reiniciar y recargar.
- Un error en un complemento se aísla y se muestra; no tumba la app.
- `Craft.wrap` solo envuelve funciones globales (`window`), no `const` léxicos.
- Una herramienta de complemento es un botón de acción; para pintar/arrastrar hay que envolver las
  funciones de puntero o añadir un hook en el editor.
- Los complementos viven en el PC; no se sincronizan entre dispositivos.
- El acceso por LAN expone las rutas de los complementos; la clave de acceso de la app sigue
  aplicando, pero no publiques rutas peligrosas.

---

## 12. Relación con el resto del programa

- **No** se tocó la lógica de detección, borrado, traducción, pinceles ni exportación.
- Los complementos pueden envolver esas funciones sin modificarlas:
  - `server._skip_detected`, `_build_bubbles`, `_repeated_bubbles`, `save_index`, `load_config`…
  - `cleaner`, `llm`, `local_reader`, `lama`, `brushes`, `ocr`.
- El frontend expone el estado y las funciones globales; los plugins pueden añadir menús,
  herramientas y eventos sin editar `app.js`.
- Para cambios que no se puedan hacer con `wrap`/`override`, `api.patch_source` modifica el archivo
  base con copia.

---

## 13. Checklist para otra IA

Si tenés que continuar este sistema:

1. Leé `app/addons.py` (cargador y API) y `app/static/addons.js` (Craft y UI).
2. Revisá `app/server.py:26`, `449-467`, `564-569` y `2151-2159` para los puntos de enganche.
3. Revisá `app/static/index.html:432` (orden de scripts) y `app/static/app.js:139-140` (tools).
4. Si agregás una función base nueva que los plugins deberían poder cambiar, no hace falta un hook:
   `api.wrap` puede envolver cualquier atributo de módulo. Si querés un evento, usá
   `ADDONS.emit("nombre", …)` en el servidor o `Craft.emit` en el navegador.
5. Si cambiás la API de plugins, subí `API_VERSION` en `app/addons.py` y documentá la migración.
6. Si agregás un ejemplo, actualizá `plugins/README.md`, `PLUGINS.md` y `manual/16-complementos.md`.
7. No rompas el orden `app.js → addons.js`; los plugins dependen de las funciones globales.
8. No importes `server` desde un plugin: usá `api.server` (importarlo crea otra app).
9. Cuidado con `save_index` dentro de `pages.saved` (recursión).
10. Si tocás FastAPI, revisá `_add_event` (`app.router.on_startup`).

---

## 14. Enlaces

- Guía de uso: [`PLUGINS.md`](PLUGINS.md)
- Manual: [`manual/16-complementos.md`](manual/16-complementos.md)
- Cargador: [`app/addons.py`](app/addons.py)
- Frontend: [`app/static/addons.js`](app/static/addons.js)
- Ejemplos:
  - [`plugins/chapter-stats/plugin.json`](plugins/chapter-stats/plugin.json)
  - [`plugins/chapter-stats/plugin.py`](plugins/chapter-stats/plugin.py)
  - [`plugins/force-numbers/plugin.py`](plugins/force-numbers/plugin.py)
  - [`plugins/external-bridge/plugin.py`](plugins/external-bridge/plugin.py)
  - [`plugins/external-bridge/plugin.js`](plugins/external-bridge/plugin.js)
- Cambios anteriores:
  - [`CAMBIOS-OCR-VERTICAL.md`](CAMBIOS-OCR-VERTICAL.md)
  - [`CAMBIOS-CAJAS-TEXTO.md`](CAMBIOS-CAJAS-TEXTO.md)
  - [`CAMBIOS-FILTRO-DETECCION.md`](CAMBIOS-FILTRO-DETECCION.md)
