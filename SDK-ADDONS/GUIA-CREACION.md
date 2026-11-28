# Guía de creación de un addon

Esta guía asume que **no tenés la app abierta**. Igual podés escribir el addon; después se copia a
`plugins/` en el programa real y se reinicia.

## 1. Elegí el tipo de addon

| Querés… | Necesitás |
|---|---|
| Una opción en un menú | `plugin.js` |
| Una ruta que devuelva datos | `plugin.py` |
| Cambiar una función del servidor | `plugin.py` + `api.wrap` |
| Cambiar el editor/lienzo | `plugin.js` + `Craft.wrap` |
| Hablar con otra app | `plugin.py` + `plugin.js` (menú/diálogo) |
| Cambiar un archivo base | `api.patch_source` (último recurso) |

## 2. Crear la carpeta

```
plugins/mi-addon/
  plugin.json
  plugin.py
  plugin.js
  README.md
```

## 3. Manifiesto

```json
{
  "id": "mi-addon",
  "name": "Mi addon",
  "version": "1.0.0",
  "description": "Qué hace.",
  "author": "Tu nombre",
  "api": 1,
  "enabled": true,
  "main": "plugin.py",
  "web": "plugin.js",
  "permissions": ["server", "ui"],
  "order": 50
}
```

- `id`: `^[a-z0-9][a-z0-9_-]{0,63}$`.
- Si no hay servidor, quitá `main` y `permissions` `server`.
- Si no hay interfaz, quitá `web` y `ui`.

## 4. Servidor mínimo

```python
def register(api):
    @api.get("hola")
    def hola():
        return {"ok": True, "addon": "mi-addon"}
```

Ruta: `/api/addons/mi-addon/hola`.

Para leer el capítulo:

```python
@api.get("resumen")
def resumen():
    pages = api.server.load_index()
    textos = [b for p in pages for b in (p.get("state") or {}).get("bubbles") or []]
    return {"paginas": len(pages), "textos": len(textos)}
```

## 5. Interfaz mínima

```js
Addons.register({
  id: "mi-addon",
  setup(craft) {
    craft.addMenuItem("Complementos", ["Mi acción…", "", async () => {
      try {
        const r = await craft.api("/api/addons/mi-addon/hola");
        craft.dialog("Mi addon", `<p>${craft.esc(JSON.stringify(r))}</p>`, []);
      } catch (e) { craft.toast(e.message, true); }
    }]);
  },
});
```

## 6. Envolver una función real

### Servidor

```python
def register(api):
    def wrapper(original, *args, **kwargs):
        resultado = original(*args, **kwargs)
        # cambiá/registrá resultado
        return resultado

    api.wrap("server", "_skip_detected", wrapper)
```

El wrapper recibe la original como primer argumento. No la reemplaces por una copia: así los
cambios futuros del programa siguen entrando.

### Navegador

```js
craft.wrap("translateCurrent", (original, ...args) => {
  craft.toast("Traduciendo…");
  return original(...args);
});
```

`Craft.wrap` solo funciona con funciones globales. Si no está en `API-NAVEGADOR.md` como global,
usá `api.patch_source` o agregá un hook.

## 7. Configuración propia

```python
@api.get("config")
def config():
    return api.config({"mi_opcion": True})

@api.post("config")
def save(body: dict):
    cfg = api.config({"mi_opcion": True})
    cfg.update(body or {})
    api.save_config(cfg)
    return {"ok": True}
```

```js
const cfg = await craft.api("/api/addons/mi-addon/config");
```

No guardes configuración en `data/config.json` (es de la app) ni API keys en el addon.

## 8. Menú, herramienta y diálogo

```js
craft.addMenu("Mi menú");
craft.addMenuItem("Mi menú", ["Abrir…", "", () => craft.toast("Hola")]);
craft.addTool({ id: "mi-tool", name: "Mi tool", tip: "Qué hace", icon: "★", onclick: () => ... });
craft.dialog("Título", "<p>HTML</p>", [
  { label: "Aceptar", primary: true, fn: async (close) => { close(); } },
]);
```

## 9. Conectar con otra aplicación

Usá `ejemplos/external-bridge/` como plantilla. Tiene dos modos:

- **command**: ejecuta un ejecutable con `{query}` y devuelve `stdout`;
- **http**: consulta una URL desde el servidor.

Adaptá `command`/`args` o `url`/`headers` en `data/addons/external-bridge.json` (o tu propia
configuración). Sin `shell=True`, con timeout y `cwd`.

## 10. Parchear el código base (último recurso)

`permissions: ["source"]` y:

```python
api.patch_source("app/static/app.css", "texto que existe", "texto nuevo")
```

- Copia en `data/addons/backups/<id>/<fecha>/`.
- Requiere reiniciar.
- Documentá el `find`/`replace` exacto en el README del addon.

## 11. Instalar y probar

1. Copiar la carpeta a `plugins/` en el programa real.
2. Reiniciar (`iniciar.bat` o `iniciar_movil.bat`).
3. **Complementos → Administrar complementos…** debe mostrar `loaded: true` y `error: ""`.
4. Probar la ruta/menú.
5. Si hay error, mirar la consola `[addon:<id>]` y el administrador.
6. Validar antes de entregar:

```bash
python herramientas/validar_addon.py plugins/mi-addon
```

## 12. Checklist de entrega

- [ ] `plugin.json` con `id`, `api: 1`, `enabled`.
- [ ] `main`/`web` apuntan a archivos existentes.
- [ ] `plugin.py` define `register(api)`.
- [ ] `plugin.js` llama `Addons.register`.
- [ ] Rutas bajo `/api/addons/<id>/` o absolutas justificadas.
- [ ] Sin secretos ni rutas absolutas de tu PC.
- [ ] Timeout en procesos externos.
- [ ] `README.md` con uso, configuración y límites.
- [ ] Validador ejecutado.
