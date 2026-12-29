# Macros

Menú nuevo **Macros**. Una macro hace varias cosas seguidas con un clic o una tecla: por ejemplo, poner la fuente Mochiy y el
contorno blanco a los textos elegidos (viene de ejemplo, con otras dos).

- **Crear**: se escribe el código, o se le pide a la IA del programa («Crear con IA»). «Copiar la guía para otra IA» sirve para
  pedírsela a ChatGPT, Claude u otra.
- **Probar** la ejecuta sin guardar. Si falla, dice la línea y la IA puede arreglarla.
- **Deshacer**: lo que cambia en una página es un solo Ctrl+Z. Si cambia varias, antes se guarda una versión del capítulo.
- **Tecla**: si la combinación ya la usa el programa, el navegador u otra macro, no la acepta y propone tres libres. No se
  activan mientras escribes. Si cambias al perfil «Como Krita» y una choca, manda el programa y la lista lo avisa.
- **Dónde vale**: en todas las obras o solo en una serie (o en un capítulo sin serie).
- **Importar y exportar**: una como `.js` o varias en un `.zip`. También se pueden copiar en la carpeta.
- **Seguridad**: una macro puede hacer lo mismo que el programa, incluso leer las claves de API. Las que vienen de afuera no se
  ejecutan hasta revisarlas y activarlas, y si el archivo cambia por fuera hay que activarla otra vez.
- Se crean y editan desde el PC; en la tablet o el móvil se pueden ejecutar.

## Segunda parte: muchas macros, reglas y cortes de palabra

- **F4** abre un buscador: escribes, eliges con las flechas y ejecutas con Intro. El menú muestra todas si son 10 o menos; con más,
  las marcadas con ★ (en la lista de Administrar) o, si no marcaste ninguna, las últimas usadas. La lista también tiene buscador.
- **Reglas**: `macro.reglas` da formato según los signos (`!!`, `??`, `?!`), cómo empieza o termina, el largo, el tipo… y puede poner saltos
  de línea. Ejemplo listo para editar: «Mi estilo».
- **Revisar antes de aplicar**: `macro.revisar` muestra los cambios con casillas y deja corregir el texto.
- Funciones nuevas para ver cómo queda el texto en su globo, reemplazar sin perder el formato, traducir y usar la IA con tu criterio.
- Ejemplos nuevos: «Mi estilo», «Quitar guiones de corte» y «Corregir con la IA según mi criterio».
- «Crear con IA» no cambia a «Cambiar con IA» hasta que haya código propio.

**Corte de palabras en los globos** (vale para todo el programa): si lo único que no entra son los signos del final («vergüenza…»), bajan solos
y la palabra no lleva guion. Las demás se parten por sílabas («termina-ron», no «terminar-on»).

## Tercera parte: automáticas, grabar y secuencias completas

- **Automáticas**: una macro puede ejecutarse sola antes o después de traducir, detectar, preparar, exportar, editar o elegir un texto, abrir una
  página o un capítulo, cualquier entrada de los menús, o cada cierto tiempo. Las de «antes» pueden frenar la acción. Se pausan todas en
  Macros → Macros automáticas. Lo que hace una macro no activa otras.
- **Grabar**: Macros → Grabar una macro. Lo que haces se convierte en código editable.
- **Secuencias**: detectar, traducir, preparar, normalizar, unir, marca de agua, exportar y pasar de capítulo, sin ventanas. Ejemplo: «Capítulo completo».
- **Imágenes** de tu PC con tamaño, lugar, transparencia, giro y páginas; marca de agua con sus opciones.
- **Zonas, capas y dibujo**: borrar con IA, leer, tapar, recortar, capas y dibujar en el lienzo.
- **Más condiciones** para las reglas: cuánto llena el texto su globo, letras por espacio, si entra, tamaño de la caja, y combinarlas con `no` y `alguna`.
- **Botones propios** en una ventanita (`macro.panel`) y macros que llaman a otras (`macro.ejecutar`).

## Cuarta parte: capítulos en lote, otra IA y macros dentro de macros

- **Capítulos en lote**: por intervalo, cantidad, los que siguen al último hecho, porcentaje de avance, una lista u otra serie. Si uno falla sigue con el
  siguiente. Ejemplo listo para editar: «Capítulos en lote». `macro.traerCapitulos` crea los que faltan desde la carpeta de trabajos.
- **Otra IA u opciones solo en la macro** (`macro.config`): se comprueba antes de empezar y, si falla, dice por qué. La configuración global no cambia:
  viaja en cada pedido, y el servidor no deja guardar la global mientras tanto. No se pueden cambiar claves ni direcciones.
- **Macros dentro de macros**: `macro.ejecutar`, `macro.funcion` y `macro.secuencia`, con datos y resultado. «Unir varias…» lo arma sin código. Al
  exportar una se ofrecen las que usa, y al renombrarla o borrarla avisa cuáles la llaman.

## Quinta parte: segundo plano y conjuntos de macros

- **Segundo plano**: casilla por macro (`@fondo si`) y `macro.enSegundoPlano`. Corre en una copia invisible, con su barra, botón para pararla y cola.
- **Una principal y sus piezas**: la IA, o un código pegado o importado con varias cabeceras, puede traer varias macros. Cada una en su pestaña; se prueban
  juntas sin guardarlas y se guardan todas de una vez.
- **Usar macros que ya tengo**: sin marcar, la IA no ve ninguna. Al marcarla, el programa elige las parecidas y se pueden cambiar.
- **Copiar para otra IA** incluye el pedido, el código de la ventana y las macros elegidas.

La guía completa está en `manual/17-macros.md` (también dentro de la ventana). Las macros se guardan en `data/macros/`, que no
se publica en GitHub.

Archivos: `app/macros.py`, `app/static/macros.js`, `manual/17-macros.md` (nuevos), `app/server.py`, `app/static/index.html`, `app/static/render.js`, `app/static/preparar.js`,
`idiomas/en.json`.
