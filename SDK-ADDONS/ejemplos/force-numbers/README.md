# force-numbers

Envuelve `server._skip_detected` para descartar números sueltos incluso con la opción apagada.

- `GET /api/addons/force-numbers/check?text=410` → `{"skipped": true}`
- `GET /api/addons/force-numbers/check?text=hola` → `{"skipped": false}`

Es el ejemplo de modificación real de una función del servidor con `api.wrap`.
