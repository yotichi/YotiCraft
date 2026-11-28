# external-bridge

Buscador que llama a otra aplicación desde el servidor:

- **command**: ejecuta un ejecutable con `{query}` y devuelve `stdout`;
- **http**: consulta una URL desde el servidor (evita CORS).

Menús: **Complementos → Buscar capítulo en otra aplicación…** y **Configurar puente externo…**.

Configuración en `data/addons/external-bridge.json`:

```json
{"mode":"command","command":"C:\\ruta\\app.exe","args":"--chapter {query}","cwd":"","timeout":20}
```

o

```json
{"mode":"http","url":"http://127.0.0.1:9000/buscar?q={query}","headers":{},"timeout":20}
```

No usa `shell=True`, tiene timeout y el proceso corre en el PC del servidor.

Instalar: copiar a `plugins/external-bridge/`, reiniciar y configurar.
