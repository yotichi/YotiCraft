# Recetas para addons

Cada receta es un patrón completo. Adaptá nombres, textos y configuración. Si una función no está
en `API-NAVEGADOR.md` como global, `Craft.wrap` no la alcanza: usá `api.patch_source` o pedí un hook.

---

## 1. Opción en un menú + diálogo

```js
Addons.register({
  id: "mi-addon",
  setup(craft) {
    craft.addMenuItem("Complementos", ["Mi acción…", "", async () => {
      craft.dialog("Mi acción", "<p>Hola</p>", []);
    }]);
  },
});
```

Menús existentes: `Archivo`, `Editar`, `Imagen`, `Capa`, `Ver`, `Herramientas`, `Ayuda`,
`Complementos`. Si el menú no existe, se crea.

---

## 2. Botón en la caja de herramientas

```js
craft.addTool({
  id: "mi-tool",
  name: "Mi tool",
  tip: "Qué hace",
  icon: "★",             // HTML/texto
  onclick: () => craft.toast("Hola"),
});
```

Es un botón de acción. Para una herramienta que arrastre/pinte en el lienzo hace falta envolver
funciones de puntero o parchear el editor (ver receta 7).

---

## 3. Ruta de servidor + interfaz

```python
def register(api):
    @api.get("resumen")
    def resumen():
        pages = api.server.load_index()
        return {"paginas": len(pages)}
```

```js
const r = await craft.api("/api/addons/mi-addon/resumen");
```

---

## 4. Envolver una función del servidor

```python
def register(api):
    def wrapper(original, *args, **kwargs):
        # antes
        out = original(*args, **kwargs)
        # después
        return out

    api.wrap("server", "_skip_detected", wrapper)
```

Ejemplo real: `force-numbers` fuerza los números sueltos aunque la opción esté apagada.

### Traducción

```python
def wrapper(original, *args, **kwargs):
    # args/kwargs dependen de la función; mirá API-SERVIDOR.md
    return original(*args, **kwargs)

api.wrap("server", "translate", wrapper)
# o
api.wrap("llm", "translate_blocks", wrapper)
```

No cambies la firma; el wrapper debe aceptar `*args, **kwargs` y devolver lo que devolvía la original.

### OCR / detección / borrado

```python
api.wrap("local_reader", "read_page", wrapper)
api.wrap("cleaner", "clean_text", wrapper)
api.wrap("lama", "inpaint", wrapper)
```

---

## 5. Reemplazar por completo

```python
api.override("server", "MAX_BATCH_TEXTS", 80)
```

Úsalo solo si sabés que querés perder la implementación original.

---

## 6. Cambiar el render/lienzo (frontend)

La función principal es `render(ctx, page, opts)` (`render.js`), global. Ejemplo de adorno:

```js
Addons.register({
  id: "mi-render",
  setup(craft) {
    craft.wrap("render", (original, ctx, page, opts) => {
      const r = original(ctx, page, opts);
      // dibujar algo encima con ctx, usando page.w/h y craft.S.zoom/pan
      return r;
    });
  },
});
```

Otras funciones globales útiles: `drawText`, `drawRichLines`, `drawStroke`, `drawPaintLayer`,
`drawBox`, `paintView`, `fitView`, `zoomAt`, `drawUI`.

Para cambiar el **comportamiento de los eventos** del lienzo (arrastrar, pintar, seleccionar), mirá
`app.js` en `referencia/codigo/`; si la función es global, `craft.wrap`; si está dentro de un cierre,
`api.patch_source` sobre `app/static/app.js`.

---

## 7. Cambiar un pincel

Funciones globales en `brush.js`/`brushk.js`:

```js
craft.wrap("drawBrushStroke", (original, ...args) => {
  // args incluyen contexto/trazo; mirá referencia/codigo/app/static/brush.js
  return original(...args);
});

craft.wrap("brushForStroke", (original, ...args) => {
  return original(...args);
});
```

Para el motor WebGL, `kgl.js`; para mezcla, `smudge.js`; para píxeles, `raster.js`. Si la función
que querés cambiar no es global, `api.patch_source` sobre el archivo correspondiente.

---

## 8. Cambiar la traducción

### Envolver la traducción de una página

```js
craft.wrap("translateCurrent", (original, ...args) => {
  craft.toast("Traduciendo con mi regla…");
  return original(...args);
});
```

### Envolver el prompt/resultado del servidor

```python
api.wrap("llm", "translate_blocks", wrapper)
```

### Añadir contexto/glosario

La vía limpia es `api.config`/las opciones del proyecto, no reescribir el prompt a ciegas. Si
necesitás cambiar el prompt, envolvé `llm.translate_blocks` y modificá los argumentos con cuidado.

---

## 9. Detección/OCR/borrado

```python
api.wrap("local_reader", "read_page", wrapper)
api.wrap("server", "_local_read", wrapper)
api.wrap("cleaner", "clean_text", wrapper)
```

Para cambiar un filtro de detección, `api.wrap("server", "_skip_detected", wrapper)` o
`_drop_nontext`.

---

## 10. Leer/modificar páginas

```python
@api.get("textos")
def textos():
    out = []
    for i, p in enumerate(api.server.load_index()):
        for b in (p.get("state") or {}).get("bubbles") or []:
            out.append({"pagina": i + 1, "texto": b.get("orig"), "box": b.get("box")})
    return {"textos": out}
```

Para escribir, usá una ruta POST y `api.server.save_index(pages)`; no escribas `pages.json` a mano
con la app abierta. Si modificás un texto, actualizá `text`/`orig` y respetá `id`.

---

## 11. Configuración con interfaz

```python
@api.get("config")
def get_config():
    return api.config({"mi_opcion": True})

@api.post("config")
def set_config(body: dict):
    cfg = api.config({"mi_opcion": True})
    cfg.update(body or {})
    api.save_config(cfg)
    return {"ok": True}
```

```js
let cfg = await craft.api("/api/addons/mi-addon/config");
const d = craft.dialog("Configuración", `<p><input id="op" value="${cfg.mi_opcion}"></p>`, [
  { label: "Guardar", primary: true, fn: async (close) => {
    await craft.api("/api/addons/mi-addon/config", { method: "POST", json: {
      mi_opcion: d.body.querySelector("#op").checked
    }});
    close();
  }},
]);
```

---

## 12. Otra aplicación (comando/API)

Copiá `ejemplos/external-bridge/`. El patrón:

```python
p = subprocess.run([command, *args], capture_output=True, text=True,
                   encoding="utf-8", errors="replace", timeout=20,
                   creationflags=CREATE_NO_WINDOW)
return {"ok": p.returncode == 0, "stdout": p.stdout, "stderr": p.stderr}
```

- `args` con `{query}` reemplazado.
- Sin `shell=True`.
- `cwd` absoluto si hace falta.
- Para API HTTP, usá `urllib.request` desde el servidor (evita CORS).

---

## 13. Parchear un archivo base

Solo si no hay otra forma:

```python
# permissions: ["source"]
api.patch_source("app/static/app.css", "texto exacto que existe", "texto nuevo")
```

- Copia en `data/addons/backups/<id>/<fecha>/`.
- Reiniciar.
- Documentar el `find`/`replace` y cómo restaurar.

---

## 14. Estilos

`plugin.css` se carga solo. También podés inyectar estilos desde `setup`:

```js
const s = document.createElement("style");
s.textContent = `.mi-clase { color: red }`;
document.head.appendChild(s);
```

---

## 15. Eventos

```js
craft.on("page:open", (page) => ...);
craft.on("after:page:detect", (page) => ...);
craft.on("addons:ready", () => ...);
```

Servidor:

```python
@api.hook("pages.saved")
def al_guardar(pages): ...
```

No guardes dentro de `pages.saved` (recursión).

---

## 16. Diagnóstico

- `document.documentElement.dataset.addons` en el navegador: cargados, registro, menú, tools, errores.
- Consola del servidor: `[addon:<id>]`.
- Administrador: **Complementos → Administrar complementos…**.
- `?addons=1`, `?addons=guide`, `?addons=docs`, `?addons=create`.
