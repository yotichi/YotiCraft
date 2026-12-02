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

### Con la ventana «Subir a GitHub» (`publicacion/subir_github.bat`)

Hace lo mismo sin comandos. Necesita Git instalado; la sesión de GitHub es la que ya usa Git en tu PC, y si hace falta, Git abre su propia ventana para iniciar sesión.

- **Repositorio**: muestra la rama actual (verde si es `dev`, naranja si es `main`) y si estás al día con GitHub: cuántos cambios faltan por subir y cuántos hay nuevos allá.
  - **Ver en GitHub** abre la rama en el navegador.
  - Si la carpeta no tiene git, ofrece conectarla: `git init`, rama `main` y el remoto `origin`.
  - **Cambiar carpeta…**: arma la versión para GitHub en otra carpeta, en vez de «YotiCraft (GitHub)». Es lo mismo que `--destino`.
    - La elección se recuerda en `publicacion/subir_github.json`.
    - **↺ La de siempre** vuelve a la carpeta por defecto.
    - No acepta la carpeta del programa ni una que la contenga o esté dentro de ella.
    - Si eliges una carpeta con archivos que no armó el preparador, avisa: el preparador se negará a usarla, para no borrarte nada.
- **1. Preparar la carpeta**: ejecuta `preparar.py` y muestra lo que va diciendo.
  - Si la revisión encuentra datos privados, no deja subir nada.
  - Si estás en `main`, pregunta antes, porque lo normal es preparar en `dev`.
- **Qué se dejó fuera…**: se abre sola al terminar de preparar (y con el botón, cuando quieras) y muestra el informe de la última preparación (`publicacion/ultimo-informe.json`):
  - **No se copia**: cada cosa excluida (`data/`, `.venv/`, `__pycache__`, capturas, `publicacion/`…), con cuántos archivos tiene y por qué se excluye.
  - **Capturas que se quitan de los textos**: las imágenes cuyos enlaces se borran de los documentos.
  - **Archivos limpiados**: qué se cambió en cada archivo y cuántas veces (ruta de esta carpeta, ruta con tu usuario, nombre de tu PC, menciones de capturas, enlaces a `docs/cambios`).
  - Los valores nunca se muestran. `preparar.py` imprime el mismo resumen; con `--informe ARCHIVO.json` también lo guarda.
- **Lista de archivos**: muestra lo que cambió desde la última subida (nuevo, modificado, borrado, renombrado).
  - Los archivos que solo cambian en el fin de línea no cuentan.
- **2. Guardar y subir**: `git add -A`, `git commit` con tu mensaje y `git push` a la rama actual.
  - La primera vez, con `-u origin <rama>`.
  - Si GitHub tiene cambios que aquí no están, avisa que primero hay que traerlos.
  - Si estás en `main`, pregunta antes de subir.
- **Ramas**:
  - **Cambiar a esta rama**: solo funciona sin cambios pendientes, para no mezclar ramas.
  - **Nueva rama…**: sale de la rama actual y puede subirse a GitHub.
  - **Traer de GitHub**: `git pull --rebase`. Si hay choque, deshace el intento y todo queda como estaba.
  - **Publicar dev en main…**: muestra los cambios que pasarán a la versión estable y pide confirmación. Después:
    1. trae `main` de GitHub;
    2. junta `dev` en `main`;
    3. pone la etiqueta de versión, que es opcional (por ejemplo `v1.2`);
    4. sube `main` y la etiqueta;
    5. vuelve a `dev`.

    Si `dev` y `main` tienen cambios que chocan, no publica nada.

Nunca usa `push --force` ni borra ramas.

Lo que cambies directo en GitHub (por ejemplo, editar el README en la web) se quita la próxima vez que prepares, porque la carpeta se arma siempre desde el programa. Si quieres conservar ese cambio, cópialo al programa.

La ventana no se publica: queda en `publicacion/`, que nunca se sube.

## Licencia

GPL-3.0, porque el motor de pinceles (`app/static/brushk.js`) sigue el código de Krita (GPL-3.0). Los
componentes de terceros están en `publicacion/plantilla/TERCEROS.md` (se publica como `TERCEROS.md`). Se
agregó `app/static/fonts/OFL-Bangers.txt`: la licencia de la fuente Bangers, que faltaba.
