# Abrir desde mis carpetas

Permite elegir capítulos de la carpeta de trabajos del PC (por ejemplo `F:\ProgresoTraduccion\<serie>\Chapter N.cbz`) **también desde la tablet o el celular**, sin tener que copiar archivos al dispositivo.

## Cómo se usa

1. En el PC: **⚙ Configuración → Carpeta de mis trabajos (en este PC)**. Pega la ruta, por ejemplo `F:\ProgresoTraduccion`.
   Desde otro dispositivo este campo aparece bloqueado: la carpeta solo se elige en el PC.
2. Desde cualquier dispositivo: **Archivo → Abrir desde mis carpetas…** o el botón del mismo nombre en la pantalla vacía.
3. Navega por las carpetas (migas arriba, `..` para subir). Marca uno o varios capítulos: `.cbz`, `.zip`, o carpetas con imágenes. Lo marcado se conserva aunque cambies de carpeta.
4. Elige cómo abrirlos:
   - **Crear capítulos nuevos**: cada elemento marcado se convierte en un capítulo. La carpeta de primer nivel (`Noa-senpai wa Tomodachi`) pasa a ser la serie; si no existe se crea. El número de capítulo se lee del nombre (`Chapter 12`, `Cap 20`, `Vol 3 Cap 20` → 20, `Ch.11 La cita` → 11, «La cita»).
   - **Añadir al capítulo abierto**: las páginas se suman al capítulo que tienes abierto.

Los elementos que ya se importaron muestran una etiqueta verde **✓ Capítulo N**. Se reconocen por el campo `source` que se guarda en el `project.json`.

## Seguridad

- La carpeta de trabajos **solo se lee**: nunca se borra ni se cambia nada en ella.
- Las rutas pedidas se comprueban siempre dentro de la carpeta configurada. Se rechazan `..`, las rutas absolutas y las letras de unidad.
- Un dispositivo remoto no puede cambiar `work_root`: si guarda la configuración, se conserva el valor del PC.
- Como máximo 200 elementos por importación. La importación se puede cancelar con el botón de cancelar.

## Archivos

- `app/server.py`: `GET /api/folders`, `POST /api/folders/import`, `_work_root`, `_inside`, `_chapter_from_name`, campo `source` en los proyectos; `set_config` protege `work_root`.
- `app/static/app.js`: `openFolders`, `fldButtons`, `fldImport`, campo `#cfgWorkRoot` en Configuración, opción en el menú Archivo.
- `app/static/index.html`: ventana `#fldDlg`, botón `#emptyFolders` y campo de Configuración.
- `app/static/app.css`: estilos `.fld-*`, con filas más altas en pantallas táctiles.
- `idiomas/en.json`: textos en inglés.
