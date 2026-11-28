# SDK de addons · YotiCraft

Esta carpeta es **autocontenida**: sirve para que una persona o una IA que **no tiene el programa
delante** pueda entender cómo funciona y crear un addon/plugin completo.

No es la app. Es el **instructivo, el contrato y la referencia** para escribir complementos que
después se copian a `plugins/` dentro del programa real.

> Las rutas `app/...` que aparecen en `PLUGINS.md` y `CAMBIOS-PLUGINS.md` corresponden, dentro de
> esta carpeta, a `referencia/codigo/app/...`. El código de referencia es una foto; no se ejecuta
> desde acá.

---

## Si sos una IA y te pidieron crear un addon

Leé en este orden:

1. **`PROMPT-PARA-IA.md`** — cómo enfocar la tarea y qué entregar.
2. **`SPEC-ADDON.md`** — contrato exacto: manifiesto, API, ciclo de vida.
3. **`GUIA-CREACION.md`** — paso a paso con código.
4. **`RECETAS.md`** — ejemplos para menús, rutas, lienzo, pinceles, traducción, etc.
5. **`ARQUITECTURA.md`** y **`MAPA-ARCHIVOS.md`** — cómo está armado el programa y dónde tocar.
6. **`MODELO-DATOS.md`** — páginas, textos, capas, configuración.
7. **`API-SERVIDOR.md`** y **`API-NAVEGADOR.md`** — funciones reales que podés envolver.
8. **`ejemplos/`** — tres complementos completos.
9. **`manual/`** — el manual de funcionamiento, sección por sección.
10. **`referencia/codigo/`** — copia del código real, solo si necesitás una firma o un detalle.

Después de escribir el addon, pasalo por **`herramientas/validar_addon.py`** y entregá una carpeta
`plugins/<id>/` con `plugin.json` y los archivos que correspondan.

---

## Qué es el programa (resumen)

Aplicación **local** de traducción de manga:

- Servidor **Python/FastAPI** (`app/server.py`) que sirve una interfaz web y una API.
- Interfaz **JavaScript clásica** (`app/static/*.js`) tipo editor de imágenes: lienzo, capas,
  textos, pinceles, selección, exportación.
- Datos en **JSON** dentro de `data/projects/<id>/pages.json`, con imágenes en `pages/`, parches en
  `patches/` y capas de píxeles en `raster/`.
- Detección/OCR locales (`local_reader.py`, `ocr.py`, `cleaner.py`, `lama.py`) y traducción por IA
  (`llm.py`).
- Complementos en `plugins/<id>/`: un `plugin.json` y, opcionalmente, `plugin.py` y `plugin.js`.

No hay base de datos ni compilación: los addons son **archivos Python/JS que se cargan al arrancar**.

---

## Un addon en 30 segundos

```
plugins/mi-addon/
  plugin.json
  plugin.py     (servidor; opcional)
  plugin.js     (navegador; opcional)
  plugin.css    (opcional)
```

`plugin.json`:

```json
{
  "id": "mi-addon",
  "name": "Mi addon",
  "version": "1.0.0",
  "description": "Qué hace.",
  "api": 1,
  "enabled": true,
  "main": "plugin.py",
  "web": "plugin.js",
  "permissions": ["server", "ui"]
}
```

`plugin.py`:

```python
def register(api):
    @api.get("hola")
    def hola():
        return {"ok": True}
```

`plugin.js`:

```js
Addons.register({
  id: "mi-addon",
  setup(craft) {
    craft.addMenuItem("Complementos", ["Mi acción…", "", async () => {
      const r = await craft.api("/api/addons/mi-addon/hola");
      craft.dialog("Mi addon", `<p>${craft.esc(JSON.stringify(r))}</p>`, []);
    }]);
  },
});
```

La ruta queda en `/api/addons/mi-addon/hola`. Se instala copiando la carpeta a `plugins/` y
reiniciando la app.

---

## Las cinco formas de extender el programa

| Nivel | Herramienta | Cambia |
|---|---|---|
| 1. Añadir una acción | `Craft.addMenuItem`, `Craft.addTool`, `Craft.dialog` | Solo interfaz |
| 2. Añadir una ruta/dato | `api.get/post`, `api.config` | Servidor, sin tocar base |
| 3. Envolver una función | `api.wrap`, `Craft.wrap` | Comportamiento real, conservando la original |
| 4. Reemplazar | `api.override` | Función/constante completa |
| 5. Parchear el archivo | `api.patch_source` | Código base en disco, con copia de seguridad |

Para cambiar **lienzo/render, pinceles, traducción, OCR o borrado**, generalmente se usa el nivel 3:
buscar la función en `API-SERVIDOR.md`/`API-NAVEGADOR.md` y envolverla. Si la función está dentro de
un cierre y no es global, se usa el nivel 5.

---

## Índice de archivos

| Archivo/carpeta | Qué contiene |
|---|---|
| `PROMPT-PARA-IA.md` | Instrucción lista para pegarle a otra IA |
| `SPEC-ADDON.md` | Contrato formal del addon |
| `ARQUITECTURA.md` | Cómo funciona el programa por dentro |
| `MAPA-ARCHIVOS.md` | Qué hace cada archivo y dónde enganchar |
| `MODELO-DATOS.md` | Formato de páginas, textos, capas, config |
| `GUIA-CREACION.md` | Crear un addon desde cero |
| `RECETAS.md` | Cambiar menús, lienzo, pinceles, traducción, etc. |
| `API-SERVIDOR.md` | Funciones/clases reales del servidor |
| `API-NAVEGADOR.md` | Funciones del navegador y objetos `Craft` |
| `PRUEBAS.md` | Cómo validar y depurar |
| `SEGURIDAD-Y-LIMITES.md` | Permisos, riesgos y límites |
| `manual/` | Manual completo (17 capítulos) |
| `LEEME.md` | Guía rápida de uso del programa |
| `PLUGINS.md` | Guía de plugins original (referencia) |
| `CAMBIOS-PLUGINS.md` | Implementación del sistema de plugins (referencia) |
| `ejemplos/` | `chapter-stats`, `force-numbers`, `external-bridge` |
| `plantillas/` | Addon mínimo listo para copiar |
| `referencia/codigo/` | Copia del código real (servidor y frontend) |
| `referencia/API-SERVIDOR.md` | Referencia generada del servidor |
| `referencia/API-NAVEGADOR.md` | Referencia generada del navegador |
| `referencia/api-servidor.json` | Datos crudos de la API |
| `herramientas/validar_addon.py` | Validador sin dependencias del programa |
| `imagenes/` | Capturas del editor y de la documentación |

---

## Reglas de oro

1. **No inventes la interfaz de otra aplicación**: si el addon conecta con una app externa, necesita
   su comando/API real.
2. **No uses `shell=True`** con datos del usuario.
3. **Envolvé, no copies**: `api.wrap` conserva la función original y los cambios futuros de la base.
4. **No guardes secretos** en el addon; usá `api.config` (`data/addons/<id>.json`) si hace falta.
5. **Un addon es código de confianza**: puede leer/escribir archivos y cambiar el servidor.
6. **Activarlo/desactivarlo o cambiar el Python requiere reiniciar** la app.
7. **`patch_source` hace copia** en `data/addons/backups/`; no hay rollback automático.
8. **La app corre en el PC del servidor**, no en la tablet.
9. **El manual manda**: si el código y el manual discrepan, mirá `referencia/codigo/` (snapshot) y
   `API-SERVIDOR.md` (generado del código real).
10. Entregá una carpeta `plugins/<id>/` completa, con `README.md` del addon.

---

## Versión

- API de addons: **1**.
- Manual y código de referencia: 24 de noviembre de 2026.
- Si `plugin.json` declara `"api": 2` o mayor, el programa no lo carga.
