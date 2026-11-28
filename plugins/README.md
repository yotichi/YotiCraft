# Complementos

Cada carpeta es un complemento con un `plugin.json`. La guía completa está en
[`../PLUGINS.md`](../PLUGINS.md) y el detalle de implementación en
[`../CAMBIOS-PLUGINS.md`](../CAMBIOS-PLUGINS.md). Dentro de la app: **Complementos → Guía para crear
complementos…**; **Crear complemento…** genera una carpeta de ejemplo.

## Ejemplos

- `chapter-stats/`: ruta de servidor + acción de menú + herramienta `Σ`.
- `force-numbers/`: envuelve `_skip_detected` para forzar una regla real del servidor.
- `external-bridge/`: buscador que llama a otra aplicación local (comando) o a una API HTTP.

## Crear uno nuevo

1. Copia una carpeta de ejemplo y cambia el `id` y el `name` del `plugin.json`.
2. En `plugin.py`, define `def register(api): ...` y usa `api.get`, `api.wrap`, `api.override`,
   `api.hook`, `api.config` o `api.patch_source`.
3. En `plugin.js`, usa `Addons.register({ id, setup(craft) { ... } })`.
4. Reinicia la app. Aparecerá en **Complementos → Administrar complementos…**.

Los complementos son código de confianza: pueden modificar el servidor y el editor. Haz copia de
seguridad antes de usar `patch_source`.
