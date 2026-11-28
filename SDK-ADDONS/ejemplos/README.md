# Ejemplos

Tres addons completos para usar como plantilla:

- **`chapter-stats/`**: ruta `GET /api/addons/chapter-stats/stats`, acción en **Complementos** y
  herramienta `Σ`. No modifica la base; muestra servidor + interfaz + tool.
- **`force-numbers/`**: envuelve `server._skip_detected` para forzar los números sueltos. Ruta de
  prueba: `/api/addons/force-numbers/check?text=410`.
- **`external-bridge/`**: buscador que llama a otra aplicación local (comando) o a una API HTTP.
  Trae menú, diálogo y configuración. Adaptá `command`/`args` o `url`/`headers`.

Para probar uno:

1. Copiar la carpeta a `plugins/` en el programa real.
2. Reiniciar.
3. **Complementos → Administrar complementos…** debe mostrar `loaded: true`.
4. Usar la ruta o el menú.

Validar:

```bash
python herramientas/validar_addon.py ejemplos/chapter-stats
```
