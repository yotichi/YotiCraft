# Pruebas y depuración

## 1. Validar sin la app

```bash
python herramientas/validar_addon.py ruta/a/plugins/mi-addon
```

Comprueba:

- que exista `plugin.json` y sea JSON válido;
- `id` válido, `api` numérico;
- `main`/`web`/`style` existan;
- sintaxis de `plugin.py` (`compile`);
- que `plugin.py` defina `register`/`setup`;
- que `plugin.js` mencione `Addons.register`;
- avisos de `shell=True`, rutas absolutas y `api.patch_source` sin permiso `source`.

No reemplaza la prueba en la app real.

## 2. Probar en la app

1. Copiar `plugins/<id>/` al programa real.
2. Reiniciar (`iniciar.bat` / `iniciar_movil.bat`).
3. Abrir **Complementos → Administrar complementos…**.
4. Verificar:
   - `enabled: true`;
   - `loaded: true`;
   - `error: ""`.
5. Probar la ruta con `GET /api/addons/<id>/...` o la acción del menú.
6. Si el addon abre un diálogo, comprobar que los datos se ven.
7. Si modifica comportamiento, comparar antes/después.
8. Reiniciar de nuevo si cambiaste Python; recargar pestaña si cambiaste JS.

## 3. Consolas

- Servidor: líneas `[addons]` y `[addon:<id>]`.
- Navegador: errores JS; `document.documentElement.dataset.addons`:

```json
{
  "loaded": ["mi-addon"],
  "registry": ["mi-addon"],
  "menu": ["Administrar complementos…", "-", "Mi acción…"],
  "tools": ["move", "text", "...", "mi-tool"],
  "errors": []
}
```

## 4. Errores comunes

| Síntoma | Causa probable | Solución |
|---|---|---|
| No aparece en la lista | falta `plugin.json`, `id` inválido o `enabled: false` | revisar manifiesto y `data/addons.json` |
| `loaded: false` con error | excepción en `register` o `main` inexistente | leer el error y la consola |
| La ruta da 404 | ruta mal escrita o addon no cargado | recordar prefijo `/api/addons/<id>/` |
| El menú no aparece | `plugin.js` no se cargó o `setup` falló | revisar `web`, consola, `dataset.addons` |
| El menú aparece pero la acción no | error dentro de la función | envolver en try/catch y `toast` |
| `Craft.wrap` no cambia nada | la función no es global o el nombre cambió | buscar en `API-NAVEGADOR.md`; usar `patch_source` |
| Los cambios no se ven | Python no se recarga / pestaña cacheada | reiniciar app, recargar pestaña |
| `patch_source` no encuentra el texto | el archivo cambió | revisar la copia de `referencia/codigo` y ajustar |
| Se rompió el estado | escritura directa de `pages.json` | restaurar copia, usar rutas/`save_index` |

## 5. Prueba mínima de un addon nuevo

```python
def register(api):
    @api.get("ping")
    def ping():
        return {"pong": True}
```

```js
Addons.register({
  id: "mi-addon",
  setup(craft) {
    craft.addMenuItem("Complementos", ["Ping…", "", async () => {
      const r = await craft.api("/api/addons/mi-addon/ping");
      craft.toast(JSON.stringify(r));
    }]);
  },
});
```

Si `GET /api/addons/mi-addon/ping` devuelve `{"pong": true}` y el menú muestra "Ping…", la base del
addon funciona.

## 6. Prueba de una modificación real

En `force-numbers`, con `skip_numbers=False`:

```
GET /api/addons/force-numbers/check?text=410
→ {"skipped": true}
GET /api/addons/force-numbers/check?text=hola
→ {"skipped": false}
```

Eso demuestra que el `wrap` cambió el comportamiento del servidor.

## 7. Checklist antes de entregar

- [ ] Validador sin errores.
- [ ] `plugin.json` completo.
- [ ] `loaded: true` y `error: ""` en la app.
- [ ] Ruta/menú probados.
- [ ] Sin secretos.
- [ ] README con instalación/uso/límites.
- [ ] Si hay `patch_source`: backup, archivo, find/replace y reinicio documentados.
