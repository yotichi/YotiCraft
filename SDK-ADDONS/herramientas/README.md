# Herramientas

## `validar_addon.py`

Valida una carpeta de addon sin abrir la app:

```bash
python herramientas/validar_addon.py ruta/a/plugins/mi-addon
```

Comprueba manifiesto, `id`, archivos, sintaxis Python, `register`/`setup`, `Addons.register` y avisa
de `shell=True`, rutas absolutas o `patch_source` sin permiso `source`.

No ejecuta el addon. Después hay que copiarlo a `plugins/` en el programa real y reiniciar.
