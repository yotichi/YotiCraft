# Carpetas por serie y capítulo

Antes cada capítulo era una carpeta con un código, todas juntas en `data/projects/`:

```
data/projects/p3a03cc78/
data/projects/pbd7e6f50/
...
```

Ahora cada capítulo vive dentro de la carpeta de su serie, con el nombre que se ve en la app:

```
data/projects/
  Noa Senpai/
    Capítulo 8.5/
    Capítulo 11 - El sueño/
  Sin serie/
    Mi primer proyecto/
  movimientos.log
```

Dentro de cada capítulo no cambia nada (`project.json`, `pages.json`, `pages/`, `patches/`, `raster/`…).

## Cómo se nombran

- **Serie**: su nombre. Dos series con el mismo nombre: la segunda lleva `(2)`.
- **Capítulo**: igual que en la lista de la app. `Capítulo 12`, `Capítulo 12 - Título` o el nombre si no tiene número.
  Si dos capítulos se llamarían igual, el segundo lleva `(2)`.
- Sin serie: carpeta `Sin serie`.
- Se quitan los caracteres que Windows no acepta (`\ / : * ? " < > |`) y el punto final; máximo 60 letras.

## Cuándo se mueven las carpetas

- **Al abrir la app**: los capítulos que no están en su sitio se mueven (los antiguos `p…` incluidos).
- **Al renombrar un capítulo**, cambiarle el número o cambiarlo de serie.
- **Al renombrar una serie**: se mueven todos sus capítulos a la carpeta nueva.
- **Al borrar una serie** sin borrar sus capítulos: pasan a `Sin serie`.
- La carpeta de una serie que queda vacía se borra (si tiene otros archivos tuyos, se deja).

Cada movimiento queda anotado en `data/projects/movimientos.log` (fecha, código, de dónde, a dónde).
Si Windows no deja mover una carpeta (un archivo abierto en otro programa, el Explorador dentro de
ella), el capítulo sigue funcionando donde está y se vuelve a intentar al abrir la app.

## Lo que no cambia

- El programa reconoce cada capítulo por el `id` de su `project.json` (el código `p…`), no por el
  nombre de la carpeta. Los antiguos reciben ese `id` antes de moverse.
- Las direcciones guardadas en las páginas (`/data/projects/<id>/patches/...`) siguen sirviendo: el
  servidor busca la carpeta real por el id. Por eso renombrar no rompe parches, máscaras ni capas.
- La cabecera `X-Proyecto` (varios usuarios) sigue siendo el id.

## Mover carpetas a mano

Se puede mover un capítulo a mano dentro de `data/projects/` (hasta dos niveles: `serie/capítulo`)
con la app cerrada. Al abrirla lo encuentra por su `project.json` y, si no coincide con su serie y
nombre, lo vuelve a acomodar. No copies un capítulo duplicando la carpeta: los dos tendrían el
mismo id y solo se usaría uno (el aviso sale en la ventana negra).

## Código (app/server.py)

- `project_dir(id)`: carpeta de un capítulo (índice en memoria; se rehace si no lo encuentra).
- `place_project(id)`: lo mueve a `<serie>/<capítulo>` si hace falta.
- `organize_projects()`: al iniciar, acomoda todos.
- `GET /data/projects/{id}/{archivo}` reemplaza al `StaticFiles` anterior; no deja salir de la
  carpeta del capítulo.
- `GET /api/projects` devuelve además `folder` (ruta relativa de cada capítulo).
- Complementos: usen `api.server.proj_dir()` / `api.server.project_dir(id)`, nunca
  `PROJECTS / id`.
