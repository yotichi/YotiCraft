# Prompt para otra IA

Copiá y pegá esto (o adaptá el final) cuando le entregues la carpeta `SDK-ADDONS` a otra IA.

---

Vas a trabajar sobre **YotiCraft**, una aplicación local Python/FastAPI +
JavaScript clásico. No tenés el programa abierto ni hace falta: en esta carpeta está el SDK completo
con el manual, el contrato de addons, la API real, el modelo de datos, ejemplos y una copia del
código de referencia.

## Tu tarea

Crear un addon para: **«[DESCRIBIR QUÉ QUERÉS QUE HAGA]»**.

## Antes de escribir código

1. Leé `README.md`.
2. Leé `SPEC-ADDON.md` y `GUIA-CREACION.md`.
3. Buscá en `RECETAS.md` una receta parecida.
4. Consultá `API-SERVIDOR.md` / `API-NAVEGADOR.md` para elegir qué función envolver.
5. Mirá `ejemplos/` y `plantillas/`.
6. Si el addon habla con otra aplicación, leé `PLUGINS.md` (sección «Conectar con otra aplicación»)
   y `ejemplos/external-bridge/`. Necesitás el comando/API real de esa app.

## Reglas

- Entregá una carpeta `plugins/<id>/` completa:
  `plugin.json`, `plugin.py` y/o `plugin.js`, `README.md` del addon.
- `id`: minúsculas, números, `_` y `-`; máximo 64.
- `plugin.json` con `"api": 1`, `"enabled": true`, `main`/`web` solo si existen.
- En `plugin.py`, definí `def register(api): ...`.
- En `plugin.js`, usá `Addons.register({id, setup(craft) {...}})`.
- Si modificás comportamiento, usá `api.wrap` / `Craft.wrap` antes que copiar funciones.
- Si necesitás tocar el código base, usá `api.patch_source` solo como último recurso y explicá el
  backup y el reinicio.
- No uses `shell=True` con texto del usuario.
- No inventes la interfaz de una app externa: si falta el dato, preguntá o dejá la configuración
  vacía y explicá qué falta.
- No agregues dependencias nuevas sin justificarlo.
- Escribí el `README.md` del addon con instalación, uso y configuración.

## Lo que tenés que devolver

1. La carpeta completa del addon.
2. Una explicación breve de qué envuelve/ruta/menú agrega.
3. Cómo se instala (copiar a `plugins/` y reiniciar).
4. Cómo se prueba (ruta, menú, datos esperados).
5. Qué limitaciones tiene.
6. Si usaste `patch_source`, el archivo, el `find`/`replace` y cómo restaurar.

## Validación

Ejecutá:

```bash
python herramientas/validar_addon.py ruta/a/plugins/<id>
```

El validador comprueba manifiesto, archivos, sintaxis Python y que `plugin.js` registre el addon.
No reemplaza probarlo en la app real.

## Contexto mínimo si no podés leer todo

- El servidor es `app/server.py`; los addons se cargan con `app/addons.py`.
- El frontend es `app/static/app.js` + `render.js`, `brush*.js`, `kgl.js`, etc.; el cargador de
  addons es `app/static/addons.js`.
- El estado de una página es `page.state` con `bubbles`, `paint`, `strokes`, `groups`, `vis`.
- `Craft.S` es el estado del editor; `Craft.MENUS` y `Craft.TOOLS` son las listas reales.
- `api.wrap("server", "funcion", wrapper)` recibe la función original como primer argumento.
- `Craft.wrap("funcionGlobal", wrapper)` hace lo mismo en el navegador.
- Rutas de addon: `/api/addons/<id>/...`; assets: `/api/addons/<id>/asset/...`.
- Activar/desactivar o cambiar Python: reiniciar la app.
- `patch_source` requiere `"permissions": ["source"]` y deja copia en
  `data/addons/backups/<id>/<fecha>/`.

## Si el pedido es vago

Hacé primero un addon mínimo que:
- agregue una acción al menú **Complementos**;
- abra un diálogo;
- llame a una ruta propia que devuelva datos del capítulo;
- tenga configuración persistente.

Después ampliá según lo que pida el usuario.

---

## Ejemplo de pedido concreto

> «Creá un addon que agregue en Complementos una opción “Buscar en mi aplicación X”. Tiene que
> abrir un diálogo para escribir el capítulo, llamar a `C:\Apps\BuscadorX.exe --chapter {query}` y
> mostrar la salida. Poné timeout de 20 s y un botón para configurar la ruta.»

Con el SDK, la IA debe:
- copiar `ejemplos/external-bridge` como base;
- adaptar `plugin.py` (`command`, `args`, timeout);
- adaptar `plugin.js` (textos del menú/diálogo);
- validar y documentar.
