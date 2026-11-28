# Publicar YotiCraft (por ejemplo en GitHub)

`publicacion/preparar_github.bat` (o `python publicacion/preparar.py`) arma, al lado del programa, la
carpeta **«YotiCraft (GitHub)»** con lo que se puede compartir. Se vuelve a ejecutar cada vez
que cambies el programa: la carpeta se regenera entera (menos `.git/`), así que no se edita ahí.

## Qué va y qué no

| Va | No va nunca |
|---|---|
| `app/` (código, interfaz, fuentes y librerías incluidas) | `data/`: API keys, sesión de ChatGPT, clave de acceso, capítulos con sus páginas, pinceles importados, perfiles, estilos, modelos descargados |
| `plugins/`, `idiomas/`, `manual/`, `SDK-ADDONS/` | `.venv/`, `__pycache__/`, registros |
| instaladores y lanzadores, `requirements.txt`, `LEEME.md`, `PLUGINS.md` | las capturas `.png` de la raíz y `SDK-ADDONS/imagenes/` (muestran páginas de manga) |
| las notas `CAMBIOS-*.md`, en `docs/cambios/` | `publicacion/` (es la herramienta, no el programa) |
| `README.md`, `LICENSE` (GPL-3.0), `TERCEROS.md`, `.gitignore`, `.gitattributes` | archivos con nombre de datos privados (`config.json`, `chatgpt-auth.json`, `acceso.json`, `.env`) aunque estén en otro lugar |

## Qué limpia

- En los textos: la ruta de la carpeta del programa (cualquier unidad), `C:\Users\<usuario>`, y el nombre de
  tu PC en los documentos (`.md`, `.txt`). Tu usuario «Yotichi» se deja, porque es tu nombre público en
  GitHub. El código se copia sin tocar.
- Las imágenes y filas de tabla que apuntan a capturas que no se publican: queda «captura no incluida».
- En `LEEME.md` y `PLUGINS.md`, los enlaces a las notas apuntan a `docs/cambios/`.
- `SDK-ADDONS/`: sus copias de `LEEME.md`, `PLUGINS.md`, `CAMBIOS-PLUGINS.md`, del manual y de los
  ejemplos se ponen al día con el programa, y `referencia/codigo/` se vuelve a copiar del código actual.

## Revisión antes de publicar

Antes de tocar la carpeta de destino, revisa todo lo armado:

- Lee en tu PC los valores de `data/config.json`, `data/acceso.json` y `data/chatgpt-auth.json` (keys,
  tokens, clave, correo) y busca que no aparezca ninguno en lo que se va a publicar.
- Busca cualquier cosa con forma de API key o token (`sk-…`, `AIza…`, `ghp_…`, tokens JWT).
- Si encuentra algo, **no publica**, dice en qué archivo está (sin mostrar el valor) y deja lo armado en una
  carpeta oculta `.YotiCraft (GitHub).preparando` para mirarlo.
- Si la carpeta de destino ya existe y no la armó este script (no tiene el archivo `.preparado`), no la
  toca.

## Subirlo

Con Git instalado, en la carpeta «(GitHub)»:

```
git init
git add -A
git commit -m "Primera versión"
git branch -M main
git remote add origin https://github.com/Yotichi/YotiCraft.git
git push -u origin main
```

Las veces siguientes: ejecutar `preparar_github.bat`, y en esa carpeta `git add -A`, `git commit` y
`git push`. El `.gitignore` también bloquea `data/` y los archivos de keys, por si alguien los copia a mano.

## Licencia

GPL-3.0, porque el motor de pinceles (`app/static/brushk.js`) sigue el código de Krita (GPL-3.0). Los
componentes de terceros están en `publicacion/plantilla/TERCEROS.md` (se publica como `TERCEROS.md`). Se
agregó `app/static/fonts/OFL-Bangers.txt`: la licencia de la fuente Bangers, que faltaba.
