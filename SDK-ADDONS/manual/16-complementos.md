# 16. Complementos (plugins)

Esta sección explica el sistema que permite **añadir o cambiar funciones del programa sin editar
`server.py` ni `app.js` a mano**. La guía completa, con la referencia de cada método, está en
[`../PLUGINS.md`](../PLUGINS.md); el detalle de implementación y las pruebas están en
[`../CAMBIOS-PLUGINS.md`](../CAMBIOS-PLUGINS.md).

Dentro de la app, **Ayuda → Documentación para desarrolladores…** (o `?addons=docs`) reúne el manual
completo, la API viva del servidor, la API del navegador y un mapa de qué archivo corresponde al
lienzo, los pinceles, la traducción, el OCR, el borrado y el editor.

## 16.1 Qué es un complemento

Es una carpeta dentro de `plugins/` con un manifiesto `plugin.json`:

```
plugins/mi-complemento/
  plugin.json    manifiesto
  plugin.py      código del servidor (opcional)
  plugin.js      código del navegador (opcional)
  plugin.css     estilos (opcional)
```

El manifiesto declara `id`, `name`, `version`, `enabled`, `main` (Python), `web` (JS), `style`
(CSS), `permissions` y `order`. El estado activado/desactivado se guarda en `data/addons.json`;
activar o desactivar **pide reiniciar** porque el código Python se carga al arrancar.

## 16.2 Qué puede hacer el servidor

`app/addons.py` carga los `plugin.py` y les pasa un objeto `api`:

- `api.get/post/put/delete("ruta")`: añade una ruta FastAPI. Sin `/` inicial queda bajo
  `/api/addons/<id>/…`.
- `api.wrap("server", "funcion", wrapper)`: **envuelve una función real**. El wrapper recibe la
  original como primer argumento y puede dejarla pasar, cambiarla o combinarla.
- `api.override("server", "nombre", valor)`: reemplaza una función, constante o clase.
- `api.hook("pages.saved", fn)`: escucha eventos (`pages.saved`, `config.saved`, `app.started`,
  `addons.loaded`).
- `api.config(defaults)` / `api.save_config(d)`: datos propios en `data/addons/<id>.json`.
- `api.patch_source("archivo", "buscar", "reemplazar")`: **modifica el código base en disco**, con
  copia en `data/addons/backups/`. Requiere el permiso `source` y reiniciar.
- `api.route`, `api.add_startup`, `api.add_shutdown`, `api.asset`, `api.log`, `api.server`.

Ejemplo real incluido, `plugins/force-numbers/plugin.py`:

```python
def register(api):
    def wrapper(original, item, cfg, W=0, H=0):
        return original(item, cfg, W, H) or es_numero(item)
    api.wrap("server", "_skip_detected", wrapper)
```

No reemplaza el filtro: lo envuelve, así los cambios futuros del filtro base siguen funcionando.

## 16.3 Qué puede hacer el navegador

`app/static/addons.js` carga los `plugin.js` después de `app.js` y expone `Addons` y `Craft`:

```js
Addons.register({
  id: "mi-complemento",
  setup(craft) {
    craft.addMenuItem("Complementos", ["Mi acción…", "", () => craft.toast("Hola")]);
    craft.addTool({ id: "mi-tool", name: "Mi tool", icon: "★", onclick: () => ... });
    craft.on("page:open", (page) => ...);
    craft.wrap("detectCurrent", (original, ...args) => { ...; return original(...args); });
  },
});
```

`Craft` expone el estado real (`S`, `MENUS`, `TOOLS`), `api`, `toast`, `status`, `curPage`,
`stateForSave`, `commit`, `render`, `openPage`, `addMenuItem`, `addMenu`, `addTool`, `on`, `emit`,
`wrap`, `dialog` y `asset`. Los eventos `page:open`, `page:detect`, `page:translate`, `page:clean`,
`pages:clean`, `render` se emiten con prefijo `before:` / `after:`; `addons:ready` al terminar.

## 16.4 Administración

El menú **Complementos** aparece al cargar:

- **Guía para crear complementos…**: la guía completa dentro de la app (manifiesto, API del
  servidor y del navegador, cómo cambiar el funcionamiento base, seguridad y ejemplos). Está en
  `app/static/addons-guide.html`.
- **Crear complemento…**: pide `id`, nombre y si lleva servidor/interfaz; crea la carpeta con
  manifiesto, `plugin.py` y/o `plugin.js` y un `README.md`.
- **Administrar complementos…**: lista, estado, errores, activar/desactivar, abrir la carpeta y
  volver a leer los manifiestos.

Se puede abrir directo con `?addons=1` (administrador), `?addons=guide` (guía) o
`?addons=create` (creador). Las mismas operaciones existen por HTTP:

```
GET  /api/addons
POST /api/addons/scaffold      crea una carpeta de complemento
POST /api/addons/{id}/toggle   {"enabled": true|false}
POST /api/addons/reload
POST /api/addons/open-folder
GET  /api/addons/{id}/asset/{ruta}
```

## 16.5 Ejemplos incluidos

- `plugins/chapter-stats/`: ruta `/api/addons/chapter-stats/stats`, acción en el menú y herramienta
  `Σ` que muestra páginas, textos, traducciones y caracteres.
- `plugins/force-numbers/`: envuelve `_skip_detected` para descartar números sueltos aunque la
  opción esté apagada. Se prueba con
  `/api/addons/force-numbers/check?text=410` → `{"skipped": true}`.
- `plugins/external-bridge/`: buscador que llama a otra aplicación local (comando) o a una API HTTP
  desde el servidor, con menú, diálogo y configuración. Es la plantilla para «buscar un capítulo con
  otra aplicación».

## 16.6 Límites y seguridad

- Es código de confianza: puede leer/escribir archivos y cambiar el servidor. No instales
  complementos de desconocidos.
- `patch_source` es la vía para modificar el código base de verdad; puede romper la app. La copia de
  seguridad queda en `data/addons/backups/`.
- Desactivar no descarga el Python ya cargado: reinicia la app.
- Un error en un complemento no tumba la app: se aísla y se muestra en el administrador.
- Los complementos viven en el PC; no se sincronizan entre dispositivos.

## 16.7 Archivos del sistema

| Archivo | Papel |
|---|---|
| `app/addons.py` | Cargador, API del servidor, rutas de administración y assets |
| `app/static/addons.js` | Cargador del navegador, objeto `Craft`, menú Complementos y administrador |
| `app/server.py` | Importa `addons`, crea `ADDONS` y emite `pages.saved` / `config.saved` / `app.started` |
| `plugins/` | Complementos |
| `data/addons.json` | Estado activado/desactivado |
| `data/addons/<id>.json` | Configuración propia de cada complemento |
| `data/addons/backups/` | Copias de `patch_source` |
