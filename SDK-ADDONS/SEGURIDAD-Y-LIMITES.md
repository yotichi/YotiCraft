# Seguridad, permisos y límites

## 1. Código de confianza

Un addon se ejecuta **en el mismo proceso** que la app. No hay sandbox. Puede:

- leer y escribir archivos del PC;
- abrir procesos;
- cambiar funciones del servidor y del editor;
- modificar archivos base con `patch_source`.

Por eso: **no instales addons de desconocidos** y revisá el código antes de activarlo.

## 2. Permisos

`plugin.json` puede declarar:

- `server`: usa el servidor;
- `ui`: agrega interfaz;
- `source`: habilita `api.patch_source`.

`server` y `ui` son declarativos (el cargador no bloquea nada). `source` **sí** se comprueba antes
de `patch_source`.

## 3. Contraseñas, API keys y datos

- No guardes API keys en el addon ni en `plugin.js`.
- La configuración de la app está en `data/config.json`; no la devuelvas desde una ruta.
- Si el addon necesita un secreto, documentá dónde se configura y no lo escribas en el README.
- `api.config()` guarda en `data/addons/<id>.json`; ese archivo tampoco debería tener secretos.
- El acceso por LAN (`--lan`) puede llamar a las rutas del addon; la clave de acceso de la app
  aplica, pero quien tenga la clave (tablet, colaboradores) también. Las rutas peligrosas
  (ejecutan programas, escriben archivos, llaman a otras direcciones) van con `local_only=True`.

## 4. Procesos externos

- No uses `shell=True` con texto del usuario.
- Usá una lista de argumentos (`[command, *args]`).
- Poné timeout.
- Validá `cwd` y el ejecutable.
- En Windows, `CREATE_NO_WINDOW` para no abrir consola.
- No ejecutes comandos que vengan de una página o de un campo sin confirmación.
- La ruta que ejecuta el proceso, y la que guarda qué comando ejecutar, con `local_only=True` y por
  POST (un GET se puede disparar desde cualquier página con una imagen o un enlace).

## 5. `patch_source`

- Requiere `source`.
- Hace copia en `data/addons/backups/<id>/<fecha>/<archivo>`.
- Puede romper la app.
- No hay rollback automático; restaurar a mano y reiniciar.
- Documentá el archivo, el `find`, el `replace` y la copia.

## 6. Reinicio y descarga

- El Python cargado no se descarga en caliente.
- Las rutas agregadas no se quitan hasta reiniciar.
- Desactivar no descarga el JS ya cargado: reiniciar y recargar la pestaña.
- `api.restore()` deshace `wrap`/`override`, no rutas.

## 7. Límites del frontend

- `Craft.wrap` solo envuelve funciones globales (`window[nombre]`).
- Las funciones dentro de cierres no se alcanzan; usá `patch_source`.
- Una herramienta de `Craft.addTool` es un botón de acción; no recibe eventos de puntero por sí
  sola.
- Los addons JS se cargan después de `app.js`; si dependen de una página, usá `page:open`.

## 8. Datos y concurrencia

- El estado se guarda por página completa; no escribas `pages.json` a mano mientras la app corre.
- Usá `api.server.load_index/save_index` con cuidado o las rutas HTTP.
- No borres parches que otra página use.
- No pises `_base`/`SYNC`; usá `Craft.commit` o las rutas de estado.

## 9. Qué no promete este SDK

- No hay garantía de compatibilidad si el programa cambia de versión.
- `API-SERVIDOR.md`/`API-NAVEGADOR.md` son una foto del código de referencia; verificá en la app
  real.
- Un addon que dependa de una función interna no global puede romperse al actualizar el programa.

## 10. Antes de entregar

- Revisá que no haya rutas absolutas de tu PC en `plugin.json`/código.
- Revisá que no haya secretos.
- Probá con timeout y errores.
- Documentá qué hace y qué necesita.
