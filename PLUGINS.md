# Complementos (plugins) de YotiCraft

> Para el detalle de implementación (archivos tocados, flujo de arranque, decisiones y pruebas) está
> [`CAMBIOS-PLUGINS.md`](docs/cambios/CAMBIOS-PLUGINS.md).

Un complemento es una **carpeta dentro de `plugins/`** con un `plugin.json`. Puede traer código de
servidor (`plugin.py`), código de navegador (`plugin.js`), estilos (`plugin.css`) y sus propios
datos. Los complementos son código de confianza: se ejecutan en el mismo proceso que la app y
pueden cambiar funciones reales del programa, no solo la apariencia.

```
plugins/
  mi-complemento/
    plugin.json     ← manifiesto obligatorio
    plugin.py       ← servidor (opcional)
    plugin.js       ← navegador (opcional)
    plugin.css      ← estilos (opcional)
```

## Manifiesto

```json
{
  "id": "mi-complemento",
  "name": "Mi complemento",
  "version": "1.0.0",
  "description": "Qué hace, en una línea.",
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

| Campo | Obligatorio | Qué es |
|---|---|---|
| `id` | sí | Identificador único: minúsculas, números, `_` y `-` (máx. 64). |
| `name` | no | Nombre visible en **Complementos → Administrar complementos**. |
| `version` | no | Versión del complemento. |
| `description` | no | Texto corto para el administrador. |
| `api` | no | Versión de API que necesita (hoy `1`). Si es mayor, no se carga. |
| `enabled` | no | Activo por defecto (`true`). Se puede cambiar desde la app. |
| `main` | no | Archivo Python con `register(api)` o `setup(api)`. |
| `web` | no | Archivo JS, o lista de archivos, que se cargan en el navegador. |
| `style` | no | Archivo CSS, o lista, que se carga antes del JS. |
| `permissions` | no | `server`, `ui`, `source` (este último habilita `patch_source`). |
| `order` | no | Menor se carga antes (por defecto 100). |
| `requires` | no | IDs de otros complementos que deben estar cargados antes. |

El estado activado/desactivado se guarda en `data/addons.json`; no se reescribe el manifiesto.
Activar o desactivar **requiere reiniciar la app**, porque el código Python se carga al arrancar.

## Servidor: `plugin.py`

```python
def register(api):
    @api.get("hola")
    def hola():
        return {"ok": True}
```

La ruta queda en `/api/addons/mi-complemento/hola`. Si el camino empieza por `/`, se usa tal cual.

### `api.route` / `api.get` / `api.post` / `api.put` / `api.delete`

Añaden rutas FastAPI al servidor. Se pueden usar como decorador o pasar la función:

```python
@api.post("analizar")
def analizar(body: dict):
    return {"recibido": body}
```

Si la ruta ejecuta programas, escribe archivos o llama a otras direcciones, agregá
`local_only=True`: solo responderá desde el PC (no desde la tablet, colaboradores por LAN/Tailscale
ni páginas de otros sitios abiertas en el navegador):

```python
@api.post("ejecutar", local_only=True)
def ejecutar(body: dict): ...
```

Las rutas de administración (`/api/addons/reload`, `toggle`, `scaffold`, `open-folder`) también
son solo del PC.

### `api.wrap`: envolver una función real

Es la forma recomendada de **modificar el programa sin romperlo**. El primer argumento del wrapper
es la función original:

```python
def wrapper(original, item, cfg, W=0, H=0):
    if original(item, cfg, W, H):
        return True
    return (item.get("orig") or "").strip() == "MI TEXTO"

api.wrap("server", "_skip_detected", wrapper)
```

Se pueden envolver módulos por nombre: `server`, `cleaner`, `llm`, `local_reader`, `lama`,
`brushes`, `ocr`, `chatgpt_auth`. El cambio dura hasta cerrar la app; el complemento queda
registrado en `api.patches` y `api.restore()` deshace sus wrappers.

### `api.override`: reemplazar una función o valor

```python
api.override("server", "MAX_BATCH_TEXTS", 80)
```

### `api.hook` y eventos

```python
@api.hook("pages.saved", priority=50)
def al_guardar(pages):
    ...
```

Eventos que emite el servidor:

- `pages.saved` (lista de páginas, después de guardar; **no guardar de nuevo dentro del hook**).
- `config.saved` (configuración recién guardada).
- `app.started` (arranque de FastAPI).
- `addons.loaded` (lista de complementos, después de cargar).

### `api.config`: datos propios

```python
cfg = api.config({"mi_opcion": True})   # crea data/addons/mi-complemento.json
api.save_config(cfg)
```

### `api.patch_source`: tocar el código base en disco (avanzado)

```python
api.patch_source("app/static/app.css", "/* fin */", "/* parche */")
```

Requiere `"permissions": ["source"]`. Hace copia en
`data/addons/backups/<id>/<fecha>/...`, reemplaza el texto y devuelve `restart_required: true`.
Los cambios en `.py` o `.html` necesitan reiniciar. Es potente y peligroso: úsalo solo si
`wrap`/`override` no alcanzan.

### `api.add_startup` / `api.add_shutdown`

Registran funciones al arrancar/cerrar FastAPI. También existen `on_startup` / `on_shutdown` en el
cargador (`AddonManager`) para uso interno.

### Otros

- `api.server`: el módulo `server` real (no importes `server` desde un plugin: crearías otra app).
- `api.module("cleaner")`: cualquier módulo cargado.
- `api.log(...)`: escribe en la consola con el prefijo `[addon:id]`.
- `api.asset("archivo")`: URL pública del archivo dentro de la carpeta del complemento.
- `api.app`: la app FastAPI, para casos avanzados.

## Navegador: `plugin.js`

```js
Addons.register({
  id: "mi-complemento",
  setup(craft) {
    craft.addMenuItem("Complementos", ["Mi acción…", "", async () => {
      const r = await craft.api("/api/addons/mi-complemento/hola");
      craft.dialog("Mi complemento", `<p>${craft.esc(JSON.stringify(r))}</p>`, []);
    }]);

    craft.addTool({
      id: "mi-herramienta",
      name: "Mi herramienta",
      tip: "Qué hace",
      icon: "★",
      onclick: () => craft.toast("Hola"),
    });

    craft.on("page:open", (page) => console.log("página abierta", page?.name));
    craft.wrap("detectCurrent", (original, ...args) => {
      craft.toast("Antes de detectar…");
      return original(...args);
    });
  },
});
```

### Objeto `Craft`

| Miembro | Qué es |
|---|---|
| `Craft.S` | Estado global del editor (`pages`, `cur`, `sel`, `cfg`…). |
| `Craft.MENUS` / `Craft.TOOLS` | Las listas reales de menús y herramientas. |
| `Craft.api(ruta, opciones)` | El `fetch` de la app, con las cabeceras de proyecto/cliente. |
| `Craft.toast(msg, error, ms)` / `Craft.status(...)` | Avisos y barra de estado. |
| `Craft.addMenuItem(menu, [texto, atajo, fn, habilitado])` | Añade una acción a un menú (crea el menú si no existe). |
| `Craft.addMenu(nombre)` | Crea un menú vacío. |
| `Craft.addTool({id, name, tip, icon, onclick})` | Añade un botón a la caja de herramientas. |
| `Craft.wrap(nombreGlobal, wrapper)` | Envuelve una función global del editor (`detectCurrent`, `translateCurrent`, `openPage`, `render`, `commit`, `toast`…). |
| `Craft.on(evento, fn)` / `Craft.emit(evento, ...)` | Bus de eventos del navegador. |
| `Craft.dialog(titulo, html, botones)` | Diálogo modal; devuelve `{ el, body, close }`. Usa HTML: **escapa** lo que venga del usuario con `Craft.esc`. |
| `Craft.curPage()` / `Craft.stateForSave(p)` / `Craft.commit(p, etiqueta)` | Página actual, estado serializable y guardado con historial. |
| `Craft.openPage(id)`, `Craft.render()`, `Craft.buildMenus()`, `Craft.buildToolbox()` | Navegación y repintado. |
| `Craft.asset(id, "archivo")` | URL de un archivo del complemento. |

Eventos del navegador que se emiten automáticamente:

- `page:open`, `page:detect`, `page:translate`, `page:clean`, `pages:clean`, `render`
- con prefijo `before:` / `after:` alrededor de la función.
- `addons:ready` al terminar de cargar todos los complementos.

Los complementos JS se cargan **después** de `app.js`; si tu complemento necesita que el editor ya
haya abierto una página, escucha `page:open` o `addons:ready`.

## Documentación de todo el programa

Para cambiar lienzo, pinceles, traducción, OCR, borrado, editor, capas o render, la app tiene
**Ayuda → Documentación para desarrolladores…** (también en **Complementos → Documentación para
desarrolladores…** o `?addons=docs`). Ahí están:

- el **manual completo** (17 capítulos: arquitectura, traducción, OCR, borrado, editor, capas,
  render, pinceles, fuentes, series, API, atajos, mantenimiento y plugins);
- la **API viva del servidor**: funciones, firmas, descripciones, clases y métodos de `server`,
  `cleaner`, `llm`, `local_reader`, `ocr`, `lama`, `brushes`, `addons`, `sysfonts` y
  `chatgpt_auth`;
- la **API del navegador**: funciones globales que `Craft.wrap` puede envolver y las claves de
  `Craft`, `S`, `MENUS` y `TOOLS`;
- un **mapa para plugins**: qué manual y qué archivo corresponden a cada parte.

Ese centro es la respuesta a «¿dónde está documentado cómo funciona todo?». El manual explica el
funcionamiento y la API dice qué se puede envolver; para lo que está dentro de un cierre y no es
global, se usa `api.patch_source` o se agrega un hook nuevo.

## Administración

En el menú **Complementos**:

- **Guía para crear complementos…**: la guía completa dentro de la app (manifiesto, API del
  servidor, API del navegador, cómo modificar el funcionamiento base, seguridad y ejemplos).
- **Crear complemento…**: pide un `id`, un nombre y si lleva servidor/interfaz, y crea la carpeta
  con `plugin.json`, `plugin.py`, `plugin.js` y `README.md`. Después hay que reiniciar.
- **Administrar complementos…**: lista, estado, errores, activar/desactivar, abrir carpeta y
  volver a leer.

También se puede abrir directo con la URL:

- `?addons=1`: administrador.
- `?addons=guide`: guía.
- `?addons=create`: creador.

Rutas HTTP:

```
GET  /api/addons                    lista y errores
POST /api/addons/scaffold           crea una carpeta de complemento
POST /api/addons/{id}/toggle        {"enabled": true|false}
POST /api/addons/reload             vuelve a leer manifiestos
POST /api/addons/open-folder        abre plugins/ en el explorador
GET  /api/addons/{id}/asset/{ruta}  sirve un archivo del complemento
```

## Ejemplos incluidos

- **`chapter-stats`**: ruta `/api/addons/chapter-stats/stats`, acción en el menú y herramienta `Σ`
  con un diálogo de estadísticas. No modifica el programa; muestra el ciclo completo.
- **`force-numbers`** (viene desactivado): envuelve `server._skip_detected` para descartar números
  sueltos incluso con la opción apagada. Ruta de prueba:
  `/api/addons/force-numbers/check?text=410` → `{"skipped": true}`. Es un ejemplo de modificación
  real del servidor.
- **`external-bridge`** (viene desactivado; solo funciona desde el PC): ejemplo de buscador que llama a **otra aplicación** (comando local o API
  HTTP) desde el servidor, con menú, diálogo y configuración.

## Conectar con otra aplicación

`external-bridge` es la plantilla para «buscar un capítulo con otra aplicación». Tiene dos modos:

### Aplicación local (comando)

El servidor ejecuta la app con `subprocess.run` (sin `shell=True`), le pasa `{query}` y devuelve
`stdout`/`stderr`:

```python
@api.post("search", local_only=True)   # ejecuta un programa: solo desde el PC
def search(body: dict = None):
    query = (body or {}).get("query", "")
    p = subprocess.run(
        [command, *args],                 # args con {query} reemplazado
        cwd=cwd or None,
        capture_output=True, text=True, encoding="utf-8", errors="replace",
        timeout=20,
        creationflags=CREATE_NO_WINDOW,  # Windows
    )
    return {"ok": p.returncode == 0, "stdout": p.stdout, "stderr": p.stderr}
```

Configuración (`data/addons/external-bridge.json`):

```json
{
  "mode": "command",
  "command": "C:\\ruta\\buscador.exe",
  "args": "--chapter {query}",
  "cwd": "C:\\ruta",
  "timeout": 20
}
```

### API HTTP

El servidor consulta la URL (no el navegador): evita CORS y no expone la API key al cliente.

```json
{
  "mode": "http",
  "url": "http://127.0.0.1:9000/buscar?q={query}",
  "headers": {"Authorization": "Bearer …"},
  "timeout": 20
}
```

### Reglas para que funcione

1. **La otra aplicación debe tener una interfaz**: ejecutable con argumentos que devuelva algo por
   stdout, o una API HTTP. Si solo tiene ventana y no acepta argumentos, hay que usar su API, un
   script intermedio o automatización; eso ya depende de esa app.
2. **Corre en el PC del servidor**, no en el móvil/tablet. Si abrís la app desde la tablet, el
   comando se ejecuta en el PC.
3. **Usá rutas absolutas** en `command`/`cwd` y probá el comando a mano antes.
4. **Timeout** obligatorio; una app colgada no debe colgar la búsqueda.
5. **No uses `shell=True`** con texto del usuario. Si necesitás un intérprete, usá un ejecutable
   explícito (`cmd`, `powershell`, `bash`) y argumentos separados.
6. **Salida**: texto plano o JSON. El diálogo del ejemplo muestra `stdout`; si tu app devuelve JSON,
   conviene parsearlo en `plugin.py` y devolver solo los campos útiles.
7. **Errores**: devolvé `{"ok": false, "error": "..."}` y mostralo en el diálogo, no una excepción
   HTTP genérica.

El menú del ejemplo queda en **Complementos → Buscar capítulo en otra aplicación…** y
**Configurar puente externo…**. Se puede copiar la carpeta y cambiar solo `command`/`args` o
`url`/`headers`.

## Seguridad y límites

- Un complemento es **código de confianza**: puede leer/escribir archivos y cambiar el servidor.
  No instales complementos de desconocidos.
- `patch_source` puede romper la app; usa la copia de `data/addons/backups/` para volver atrás.
- Desactivar no descarga el código Python ya cargado: reinicia la app.
- Los errores de un complemento se aíslan y se muestran en el administrador; la app sigue abierta.
- Los complementos no se sincronizan entre dispositivos: viven en la carpeta del PC.
- El acceso remoto (`--lan`) también puede llamar a las rutas de los complementos; protege la app
  con la clave de acceso y no publiques rutas peligrosas.

## Depurar

- Consola del servidor: líneas `[addon:id]` y `[addons]`.
- Consola del navegador: `[addon:id]`; `document.documentElement.dataset.addons` tiene el resumen de
  cargados, registro, menú, herramientas y errores.
- Si un complemento no aparece: revisa `plugin.json`, que `enabled` sea `true`, que `api` sea 1 y
  que el archivo `main`/`web` exista. En **Administrar complementos** se ve el error.
