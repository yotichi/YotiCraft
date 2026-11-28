# SPEC-ADDON · Contrato del complemento

Versión de API: **1**. Esta es la especificación que debe cumplir un addon para cargarse.

## 1. Carpeta

```
plugins/<id>/
  plugin.json      obligatorio
  plugin.py        opcional (servidor)
  plugin.js        opcional (navegador)
  plugin.css       opcional (estilos)
  README.md        recomendado
```

- `<id>` debe cumplir `^[a-z0-9][a-z0-9_-]{0,63}$`.
- El `id` del manifiesto manda; la carpeta puede llamarse distinto.
- Carpetas que empiezan con `.` o `_` se ignoran.
- No hay compilación ni instalador: copiar la carpeta y reiniciar.

## 2. `plugin.json`

```json
{
  "id": "mi-addon",
  "name": "Mi addon",
  "version": "1.0.0",
  "description": "Qué hace, en una línea.",
  "author": "Autor",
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

| Campo | Tipo | Obligatorio | Regla |
|---|---|---|---|
| `id` | string | sí | regex de arriba |
| `name` | string | no | visible en el administrador |
| `version` | string | no | texto libre |
| `description` | string | no | una línea |
| `author` | string | no | texto libre |
| `api` | int | no | 1; si es mayor, no carga |
| `enabled` | bool | no | por defecto true; `data/addons.json` manda |
| `main` | string | no | ruta relativa a `plugin.py` |
| `web` | string o array | no | ruta(s) a JS |
| `style` | string o array | no | ruta(s) a CSS |
| `permissions` | array | no | `server`, `ui`, `source` |
| `order` | int | no | menor primero; default 100 |
| `requires` | array | no | ids que deben estar cargados |

`permissions`:
- `server`/`ui`: declarativos (documentan intención).
- `source`: **obligatorio** para `api.patch_source`.

El estado activado/desactivado real está en `data/addons.json`:

```json
{"enabled": {"mi-addon": true}}
```

## 3. Ciclo de vida

1. La app arranca y recorre `plugins/`.
2. Lee `plugin.json`; valida `id`, `api`, `requires`.
3. Si está activo, importa `main` y llama `register(api)` (o `setup(api)`).
4. El addon registra rutas, envuelve funciones, hooks o configuración.
5. El navegador pide `/api/addons`, carga `style` y `web`.
6. `plugin.js` llama `Addons.register({id, setup})`; el `setup` recibe `Craft`.
7. Activar/desactivar o cambiar Python **requiere reiniciar**.

Si `register` lanza una excepción, el addon queda `loaded: false` con `error`, se deshacen sus
`wrap`/`override` y los demás siguen. Las rutas ya agregadas no se pueden quitar sin reiniciar.

## 4. API del servidor (`api`)

### Rutas

```python
@api.get("hola")
def hola(): ...

@api.post("guardar")
def guardar(body: dict): ...

api.route("/ruta/absoluta", handler, methods=("GET",))
```

- Sin `/` inicial: `/api/addons/<id>/<ruta>`.
- Con `/`: ruta absoluta.
- `api.get/post/put/delete` son atajos.
- Se pueden usar como decorador.

### Envolver

```python
def wrapper(original, *args, **kwargs):
    return original(*args, **kwargs)

api.wrap("server", "_skip_detected", wrapper)
```

- Módulos por nombre: `server`, `cleaner`, `llm`, `local_reader`, `ocr`, `lama`, `brushes`,
  `sysfonts`, `chatgpt_auth`, `addons`.
- El wrapper recibe la original como primer argumento.
- `api.restore()` deshace los `wrap`/`override` de este addon (no quita rutas).

### Reemplazar

```python
api.override("server", "MAX_BATCH_TEXTS", 80)
```

### Configuración

```python
cfg = api.config({"opcion": True})  # data/addons/<id>.json
cfg["opcion"] = False
api.save_config(cfg)
```

### Hooks

```python
@api.hook("pages.saved", priority=50)
def al_guardar(pages):
    ...
```

Eventos del servidor: `pages.saved`, `config.saved`, `app.started`, `addons.loaded`.

No llames a `save_index` dentro de `pages.saved` (recursión).

### Arranque/cierre

```python
api.add_startup(fn)
api.add_shutdown(fn)
```

### Parchear archivo base

```python
# requiere "permissions": ["source"]
api.patch_source("app/static/app.css", "texto que existe", "texto nuevo")
```

- Ruta relativa a la raíz del programa, sin `..` fuera.
- Copia a `data/addons/backups/<id>/<fecha>/<archivo>`.
- Devuelve `restart_required: true`.
- No hay rollback automático.

### Otros

| Miembro | Uso |
|---|---|
| `api.server` | módulo `server` real (`__main__`) |
| `api.module("cleaner")` | módulo cargado |
| `api.app` | FastAPI |
| `api.asset("x")` | `/api/addons/<id>/asset/x` |
| `api.log(...)` | log `[addon:<id>]` |

## 5. API del navegador (`Craft`)

```js
Addons.register({
  id: "mi-addon",
  setup(craft) {
    craft.addMenuItem("Complementos", ["Mi acción…", "", () => ...]);
  },
});
```

| Miembro | Firma/uso |
|---|---|
| `Craft.addMenuItem(menu, item)` | `item = [texto, atajo, fn, habilitado, marcado]`; crea el menú si no existe |
| `Craft.addMenu(nombre)` | crea menú vacío |
| `Craft.addTool({id,name,tip,icon,onclick})` | botón en la caja de herramientas |
| `Craft.wrap(nombreGlobal, wrapper)` | envuelve una función global; wrapper `(original, ...args)` |
| `Craft.on(evento, fn)` / `Craft.emit` | bus de eventos |
| `Craft.dialog(titulo, html, botones)` | modal; devuelve `{el, body, close}`; botones `{label, primary, fn(close)}` |
| `Craft.api(ruta, opciones)` | `fetch` con cabeceras de proyecto/cliente |
| `Craft.S` | estado real del editor |
| `Craft.MENUS` / `Craft.TOOLS` | listas reales |
| `Craft.curPage()` | página actual |
| `Craft.stateForSave(p)` | estado serializable |
| `Craft.commit(p, etiqueta)` | guarda con historial |
| `Craft.render()`, `buildMenus()`, `buildToolbox()`, `openPage(id)` | repintado/navegación |
| `Craft.toast`, `status`, `esc`, `uid`, `asset` | utilidades |

Eventos automáticos: `page:open`, `page:detect`, `page:translate`, `page:clean`, `pages:clean`,
`render`, con `before:`/`after:`; `addons:ready` al cargar.

`Craft.wrap` solo funciona con funciones **globales** (`window[nombre]`). Las `const`/funciones
dentro de cierres no se alcanzan; para eso está `patch_source`.

## 6. Rutas y assets

```
GET  /api/addons
POST /api/addons/scaffold       crea una carpeta de addon
POST /api/addons/{id}/toggle   {"enabled": true|false}
POST /api/addons/reload
POST /api/addons/open-folder
GET  /api/addons/{id}/asset/{ruta}
```

- `/api/addons` devuelve `{"api":1,"plugins":[...],"plugins_dir":"..."}`.
- `/toggle` y `/reload` devuelven `restart_required: true`.
- `/asset` solo sirve archivos dentro de la carpeta del addon; `..` da 404; `Cache-Control:
  no-store`.

## 7. Entrega mínima

- Carpeta `plugins/<id>/`.
- `plugin.json` válido.
- `plugin.py` con `def register(api):` si hay servidor.
- `plugin.js` con `Addons.register({id, setup})` si hay interfaz.
- `README.md` con instalación, uso, configuración y límites.
- Pasar `herramientas/validar_addon.py`.

## 8. Compatibilidad

- API 1.
- Si el addon necesita una función que no existe en esta API, usa `api.server`/`Craft` o
  `patch_source`; documenta el cambio.
- No importes `server` desde `plugin.py`: usarías otra copia de la app. Usá `api.server`.
- Un addon no debe asumir que la app está abierta en el PC: si se usa desde tablet, el servidor y
  los comandos externos corren en el PC.
