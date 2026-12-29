# Macros

Una macro es un código corto (JavaScript) que hace varias cosas seguidas con un clic en el menú **Macros** o con una tecla.
Se crean en **Macros → Administrar macros…**, escribiéndolas o pidiéndoselas a la IA. No hay que reiniciar el programa.

## Ejemplo

```js
// ==Macro==
// @nombre      Mochiy con contorno blanco
// @descripcion Pone la fuente Mochiy y el contorno blanco a los textos elegidos.
// ==/Macro==

const textos = macro.elegidos();
if (!textos.length) return macro.aviso("Primero elige un texto.");

await macro.cambiar(textos, { fuente: "mochiy", contorno: "blanco" });
```

La cabecera solo hace falta en los archivos sueltos: en la ventana, el nombre, la descripción, la tecla y cuándo se ejecuta van en sus casillas.
El código puede usar `return` para terminar y `await` para esperar. Las funciones marcadas con **await** lo necesitan.

## Grabar una macro

**Macros → Grabar una macro**: elige un texto, haz los cambios que quieras repetir y pulsa **Terminar**. Se convierten en código, que puedes
guardar tal cual o editar.

- Se graban los cambios de Propiedades (fuente, tamaño, color, contorno, posición, efectos…), las acciones de los menús, también con su tecla
  o su botón, el cambio de página y de herramienta, y otras macros.
- No se graban los trazos de pincel, el formato de una parte del texto ni la vista (zoom, giro). Queda un comentario donde faltó algo.
- Deshacer mientras grabas quita lo último grabado.
- Lo grabado se aplica a los textos elegidos. Si después la haces automática, cambia `macro.elegidos()` por `macro.afectados()`.

## Macros automáticas

En **Se ejecuta sola → ＋ Añadir…** eliges antes o después de qué se ejecuta. Puede tener varios momentos, y sigue funcionando a mano.
En un archivo se escribe en la cabecera, una línea por cada uno:

```js
// ==Macro==
// @nombre Mi estilo al traducir
// @cuando despues traducir
// @cuando despues editar-texto
// ==/Macro==
const cambios = macro.reglas(macro.afectados(), [
  { si: { exclamaciones: 2 }, cambia: { negrita: true, contorno: "blanco" } },
  { si: { entra: false }, cambia: { tamaño: "cabe" } },
]);
await macro.aplicar(cambios);
```

| `@cuando` | Momento |
|---|---|
| `antes traducir`, `despues traducir` | Una página, todo el capítulo o un solo texto. |
| `antes detectar`, `despues detectar` | Detectar textos. |
| `antes preparar`, `despues preparar` | «Preparar capítulo». |
| `antes exportar`, `despues exportar` | Cualquier exportación. |
| `antes abrir-pagina`, `despues abrir-pagina` | Cambiar de página. |
| `despues editar-texto` | Al terminar de escribir en un texto. |
| `despues texto-nuevo` | Al crear un texto o leer una zona. |
| `despues elegir-texto` | Al elegir un texto. |
| `despues cambio` | Cualquier cambio guardado en la página. |
| `despues abrir-capitulo`, `despues abrir-programa`, `despues herramienta` | |
| `antes menu Duplicar capa`, `despues menu Duplicar capa` | Cualquier entrada de los menús, con su texto exacto sin los puntos suspensivos. |
| `antes funcion mergeDown`, `despues funcion mergeDown` | Una función del programa, para quien conoce el código. |
| `cada 10` | Cada 10 minutos. |

| Función | Qué hace |
|---|---|
| `macro.afectados()` | Los textos que tocó la acción. A mano: los elegidos o, si no hay, los de la página. Así la misma macro sirve de las dos formas. |
| `macro.evento` | `{ momento, que, accion, paginas }`, o `null` si se ejecutó a mano. |
| `macro.cancelar("motivo")` | En una de «antes»: la acción no se hace. |

- Las de «después» esperan a que termine el proceso y a que dejes de escribir o arrastrar.
- Lo que hace una macro no activa otras macros, para que no se persigan. Para encadenar, usa `macro.ejecutar("Otra macro")`.
- Si una falla tres veces seguidas o se repite sin parar, queda en pausa hasta que recargues.
- **Macros → Macros automáticas** las pausa todas.
- «Preparar capítulo» trabaja en segundo plano: ahí una macro no puede hacer preguntas ni mostrar `macro.revisar`.

## Páginas y textos

| Función | Qué hace |
|---|---|
| `macro.elegidos()` | Lista de los textos elegidos en la página abierta (uno, varios o un grupo). Vacía si no hay ninguno. |
| `macro.textos()` | Todos los textos de la página abierta. Con una página, los de esa: `macro.textos(pagina)`. |
| `macro.pagina()` | La página abierta, o `null`. |
| `macro.paginas()` | Todas las páginas del capítulo, en orden. |
| `await macro.cambiar(textos, {…})` | Cambia uno o varios textos (ver la lista de abajo). Devuelve cuántos cambió. Se salta los bloqueados. |
| `await macro.nuevoTexto("Hola", {…})` | Crea un texto en la página abierta y lo devuelve. |
| `macro.elegir(textos)` | Deja elegidos esos textos de la página abierta. |
| `await macro.irPagina(3)` | Abre la página 3. |

### Lo que se puede cambiar con `macro.cambiar`

| Nombre | Valores |
|---|---|
| `texto`, `original` | El texto traducido y el original. Cambiar `texto` quita el formato por partes. |
| `fuente` | El nombre, completo o en parte: `"mochiy"` encuentra «Mochiy Pop One». `""` = automática. |
| `tamaño` | En px, o `"auto"`. |
| `negrita`, `cursiva`, `visible` | `true` o `false`. |
| `color` | Un nombre (`"blanco"`, `"rojo"`…) o un código como `"#ff0000"`. |
| `contorno` | `"auto"`, `"ninguno"`, `"blanco"`, `"negro"` u otro color. |
| `grosorContorno` | De 2 a 60 (el mismo % de Propiedades). |
| `alinear` | `"izquierda"`, `"centro"` o `"derecha"`. |
| `interlineado` | De 70 a 220 (%). |
| `espaciado` | De -10 a 30 (px entre letras). |
| `giro` | En grados. |
| `opacidad` | De 0 a 100. |
| `x`, `y`, `ancho`, `alto` | La caja, en px de la página. |
| `mover` | `[derecha, abajo]` en px desde donde está. |
| `efectos` | Los efectos de otro texto: `efectos: otro.fx`. `null` los quita. |
| `lugar` | Dónde va en la página: `"abajo derecha"`, `"arriba centro"`… |
| `estilo` | El nombre de un estilo de Efectos, tuyo o incluido, o `"ninguno"`. |

### Lo que se puede leer de un texto

`t.text` (traducción), `t.orig` (original), `t.box` (`[x, y, ancho, alto]`), `t.kind` (`"bubble"` globo, `"narration"` narración, `"background"` fondo,
`"sfx"` onomatopeya, `"manual"` creado a mano), `t.font`, `t.size` (`null` = automático), `t.color`, `t.outline`, `t.rot`, `t.show`, `t.lock`.
Un texto detectado y sin traducir tiene `t.orig` y no tiene `t.text`. De una página: `p.name`, `p.w`, `p.h`.

## Tu estilo: reglas

`macro.reglas(textos, reglas)` busca los textos que cumplen cada regla y devuelve los cambios que harían falta, sin hacerlos. Después se
muestran con `macro.revisar(cambios)` o se hacen directamente con `await macro.aplicar(cambios)`. Lo que ya está así no se propone otra vez.

```js
const reglas = [
  { nombre: "grito", si: { exclamaciones: 2 }, cambia: { fuente: "mochiy", contorno: "blanco" } },
  { nombre: "sorpresa", si: { mezcla: true }, cambia: { cursiva: true } },
  { nombre: "puntos aparte", si: { termina: "…", renglones: 3 }, cambia: { salto: { antes: /…$/ } } },
];
const textos = macro.paginas().flatMap((p) => macro.textos(p));
const n = await macro.revisar(macro.reglas(textos, reglas), "Mi estilo");
macro.aviso(n + " textos cambiados.");
```

Las reglas se aplican en orden; si dos cambian lo mismo, vale la última.

| En `si` (tienen que cumplirse todas) | Qué mira |
|---|---|
| `exclamaciones`, `preguntas`, `signos` | Cuántos signos de cierre seguidos hay: `!`, `?`, o los dos sumados. |
| `mezcla: true` | Mezcla `!` y `?` juntos, como `?!`. |
| `largo`, `palabras`, `renglones`, `tamaño` | Letras, palabras, renglones que ocupa y tamaño actual en px. |
| `contiene`, `empieza`, `termina`, `original` | Un texto o una expresión como `/no+/i`. `original` mira el texto sin traducir. |
| `mayusculas: true` | Todo en mayúsculas. |
| `cortada: true` | Tiene una palabra partida con guion. |
| `lleno` | Qué parte de su globo ocupan las letras, en %. Más de 100: se sale. |
| `densidad` | Letras por cada 100×100 px de globo: cuánto texto hay para el espacio, sin importar el tamaño de la letra. |
| `cabe`, `entra` | `cabe`: el tamaño más grande en que entraría, en px. `entra: false`: no entra con el que tiene. |
| `ancho`, `alto`, `area`, `proporcion` | La caja en px, el espacio del globo en px² y ancho dividido por alto. |
| `palabraLarga` | Letras de la palabra más larga. |
| `soloSignos: true` | No tiene letras ni números, como `…` o `!?`. |
| `fuente`, `negrita`, `cursiva`, `pagina` | Cómo está ahora y en qué página. |
| `no: { … }` | Que no se cumpla eso. |
| `alguna: [{ … }, { … }]` | Que se cumpla al menos una. |
| `tipo` | `"globo"`, `"narracion"`, `"onomatopeya"`, `"fondo"` o `"manual"`. |

Los números se leen como «o más»: `exclamaciones: 2` es dos o más. Con dos números es un rango: `[2, 3]`; `[1, 1]` es justo uno.
`si` también puede ser una función: `(t) => t.box[2] < 100`.
En `cambia` va lo mismo que en `macro.cambiar`, y además `salto: { antes: … }` o `salto: { despues: … }` para poner un salto de línea (en cada lugar donde
aparezca, salvo al comienzo y al final).
`tamaño: "cabe"` pone el tamaño más grande en que entra. Cualquier valor puede ser una función, `tamaño: (t) => macro.cabe(t) - 2`, y todo
`cambia` también: `(t) => ({ texto: t.text.toUpperCase() })`.

Por ejemplo, según el texto y el espacio que tiene:

```js
{ nombre: "mucho texto",  si: { densidad: 25 },                cambia: { interlineado: 100, tamaño: "cabe" } },
{ nombre: "corto en globo grande", si: { largo: [1, 8], lleno: [0, 25] }, cambia: { tamaño: (t) => Math.min(50, macro.cabe(t)) } },
```

## Cómo queda el texto en su globo

| Función | Qué hace |
|---|---|
| `macro.renglones(t)` | Los renglones tal como se ven: `[{ texto, guion }]`. `guion` es `true` si el programa partió ahí una palabra. |
| `macro.cortadas(t)` | Las palabras partidas con guion. |
| `macro.tamañoReal(t)` | El tamaño con que se ve, también si es automático. |
| `macro.sinCortes(t)` | El tamaño más grande en que no se parte ninguna palabra, o `null`. |
| `macro.cabe(t, "otro texto")` | El tamaño en que entraría ese texto. Sin el segundo dato, el que tiene. |
| `macro.entra(t, "otro texto")` | Si entra con el tamaño que tiene ahora. |
| `macro.medidas(t)` | Todo junto: `{ letras, largo, palabras, renglones, tamaño, cabe, ancho, alto, area, lleno, densidad }`. |
| `macro.signos(t)` | `{ exclamaciones, preguntas, total, mezcla, puntos }`. |
| `macro.salto("a, b", { despues: "," })` | El texto con el salto de línea puesto. |

## Cambiar palabras y revisar antes de aplicar

| Función | Qué hace |
|---|---|
| `await macro.reemplazar(textos, "sensei", "maestro")` | Reemplaza sin perder el formato por partes. También acepta `/expresiones/i`. Devuelve cuántos cambió. |
| `await macro.revisar([{ t, texto: "…", tamaño: 30, nota: "…" }], "Título")` | Muestra cada cambio con una casilla y deja corregir el texto. Aplica los marcados y devuelve cuántos. |
| `macro.numero(t)` | El número de página de un texto. |

## La IA dentro de una macro

Usa el motor que tienes en Configuración, así que cada llamada gasta de tu plan o de tu clave.

| Función | Qué hace |
|---|---|
| `await macro.iaTextos(textos, "quita las muletillas")` | La IA mira los textos con ese criterio y devuelve `[{ t, texto }]` solo de los que cambiaría. Va directo a `macro.revisar`. |
| `await macro.ia("pregunta")` | Una pregunta cualquiera; devuelve su respuesta. |

## Secuencias: un capítulo completo

Estas trabajan sin abrir ventanas y esperan a terminar, así que se ponen una tras otra. La macro «Capítulo completo» es un ejemplo.
**Esc** para la secuencia; antes de empezar se guarda una versión.

```js
await macro.detectar();
await macro.traducir();
await macro.normalizar(28);
await macro.marcaDeAgua("Mi marca", { lugar: "abajo derecha", ancho: 20, opacidad: 60 });
await macro.imagen("C:/Imagenes/creditos.png", { paginas: 1, lugar: "abajo centro", ancho: "50%" });
await macro.exportar("cbz");
```

| Función | Qué hace |
|---|---|
| `await macro.detectar()` | Lee las páginas que faltan. Con páginas, esas otra vez: `macro.detectar(macro.pagina())`. |
| `await macro.traducir()` | Traduce todo lo que falte. Con páginas, lo que les falte; con textos, esos otra vez. |
| `await macro.preparar({…})` | Lo mismo que «Preparar capítulo», hasta el final. Opciones: `portada`, `unir`, `vacias`, `parar`, `normalizar`, `tamaño`, `gritos`, `fuenteGritos`, `estiloGritos`, `marca`. Sin una, usa la que tienes en esa ventana. |
| `await macro.normalizar(28)` | Ese tamaño para todos; sin número, la media del capítulo. También `{ tamaño, onomatopeyas: true, respetar: false, paginas }`. |
| `await macro.leerVacias()` | Lee las cajas que quedaron sin leer. |
| `await macro.quitarSobrantes()` | Quita números de página, créditos, fichas y marcas repetidas. |
| `await macro.unirCortadas()` | Une las páginas con globos cortados. |
| `await macro.revisarCapitulo()` | Lo que conviene mirar: `[{ que, pagina, t }]`. |
| `await macro.omitir(pagina)` | La marca para omitir; con `false`, la quita. |
| `await macro.exportar("cbz")` | `"cbz"`, `"zip"` o `"psd"`: el capítulo. `"png"` o `"jpg"`: la página abierta. |
| `await macro.version("nombre")` | Guarda una versión del capítulo. |
| `macro.capitulos()` | Los de la serie: `[{ id, nombre, capitulo, paginas, abierto }]`. |
| `await macro.abrirCapitulo(31)` | Abre otro capítulo de la serie. Sirve para repetir lo mismo en varios. |
| `macro.paso("Traduciendo…")` | Muestra en qué va. |

Después de `quitarSobrantes`, `unirCortadas`, `preparar`, `recortar` o `abrirCapitulo` hay que volver a pedir los textos y las páginas.

## Varios capítulos

```js
const cuales = await macro.elegirCapitulos({ despuesDelUltimo: true, cantidad: 3, saltarDesde: 90, preguntar: true });
const r = await macro.porCapitulo(cuales, async (c) => {
  await macro.detectar();
  await macro.traducir();
  await macro.normalizar(28);
});
macro.aviso(r.hechos.length + " listos, " + r.errores.length + " con error.");
```

`await macro.elegirCapitulos({…})` devuelve los que cumplen **todas** las reglas, en orden. Sin reglas: todos los que no están terminados.

| Regla | Qué hace |
|---|---|
| `desde: 28`, `hasta: 35` | El intervalo, con los dos incluidos. Valen `"10.5"`, `"abierto"` (el que tienes abierto) y, en `hasta`, `"ultimo"`. |
| `despuesDelUltimo: true` | Solo los que siguen al capítulo hecho de número más alto. Un 10.5 agregado después, con el 20 ya hecho, no entra. |
| `cantidad: 3` | Como mucho esos, después de aplicar lo demás. |
| `saltarDesde: 80` | Da por hechos los que llevan 80 % o más. Sin esto, solo los de 100 %. |
| `hechos: true` | Incluye también los ya hechos. |
| `avance: [1, 50]` | Solo los que llevan entre 1 % y 50 %. |
| `solo: [28, "30.5"]`, `saltar: [29]` | Solo esos, o todos menos esos. |
| `serie: "Otra serie"` | Otra serie, o `"todas"`. Sin esto, la del capítulo abierto. |
| `orden: "bajando"` | Del último al primero. |
| `si: (c) => c.paginas < 30` | Cualquier otra regla. |
| `preguntar: true` | Muestra la lista antes, para marcar y desmarcar. |

De cada capítulo se sabe: `{ id, nombre, capitulo, serie, paginas, usadas, listas, sinDetectar, errores, avance }`. `avance` es el % de sus páginas
que está listo, sin contar las omitidas; una página detectada cuenta por la parte ya traducida.

| Función | Qué hace |
|---|---|
| `await macro.porCapitulo(cuales, async (c, i, total) => {…})` | Abre cada uno y hace eso. Si uno falla sigue con el siguiente; con dos fallos seguidos se para (`{ seguir: true }` lo evita). Al final vuelve al que tenías (`{ volver: false }` lo evita). Devuelve `{ hechos, errores, faltaron }`. También acepta las reglas en lugar de la lista. |
| `await macro.traerCapitulos({ desde, hasta, cantidad })` | Crea los capítulos que están en tu carpeta de trabajos y todavía no en la biblioteca. Devuelve sus `id`. |

En un capítulo ya hecho, `macro.detectar()` y `macro.traducir()` no repiten nada. Para rehacerlo: `await macro.detectar(macro.paginas())` y después
`await macro.traducir()`. Lo hecho a mano en esos textos se pierde; antes se guarda una versión.
La ventana va pasando por los capítulos; para seguir trabajando mientras tanto, marca **Correr en segundo plano**.

## Otra IA u otras opciones, solo en esta macro

`await macro.config({…})` cambia opciones mientras corre la macro. La configuración del programa no se toca, y al terminar todo vuelve a como estaba.
Se puede llamar otra vez en medio, para usar una IA en cada paso. `await macro.config(null)` vuelve a la del programa.

```js
await macro.config({ ia: "gemini", modelo: "gemini-flash-latest" });
await macro.traducir();
await macro.config({ ia: "chatgpt" });
const cambios = await macro.iaTextos(macro.textos(), "frases poco naturales");
```

Al elegir `ia` o `modelo` se hace una consulta mínima para comprobar que funciona. Si falta la clave, el modelo no existe o llegó a su límite, la
macro se detiene ahí y dice qué pasó. `probar: false` se salta la consulta, y con un modelo elegido no se usa el de respaldo salvo que pongas `respaldo`.
Para manejar el problema: `try { await macro.config({ ia: "gemini" }); } catch (e) { await macro.config({ ia: "ollama" }); }`.

| Opción | Valores |
|---|---|
| `ia`, `modelo`, `respaldo` | `"gemini"`, `"openai"`, `"anthropic"`, `"openrouter"`, `"deepseek"`, `"chatgpt"` u `"ollama"`, con el modelo que quieras. Tiene que estar lista en ⚙ Configuración. |
| `instrucciones` | Se suman a las tuyas y al glosario. |
| `modo` | `"local"` (tu PC lee, la IA traduce) o `"ia"` (la IA recibe la imagen). |
| `traductor` | En modo local: `"ia"` o `"google"`. |
| `ocr` | `"auto"`, `"rapidocr"`, `"windows"` o `"paddlevl"`. |
| `revision` | Segunda pasada de revisión de la traducción. |
| `paginasPorConsulta` | De 1 a 10. |
| `origen`, `destino` | Idiomas: `"japonés"` o `"ja"`. |
| `onomatopeyas`, `fondo`, `contexto`, `otrosCapitulos`, `correcciones` | `true` o `false`: las casillas de Traducir. |
| `ejemplos` | Cuántos ejemplos de otros capítulos se mandan. |
| `borrado` | Al detectar: `"lama"` o `"simple"`. |
| `motorBorrar`, `lector` | Para `borrarZona`: `"lama"`, `"color"`, `"chatgpt"`… Para `leerZona` y `leerVacias`: `"ia"` u `"ocr"`. |
| `quitarNumeros`, `quitarCreditos`, `quitarFichas`, `quitarRepetidos` | Lo que se descarta al detectar. |
| `contextoOllama` | Tokens de contexto en Ollama. |

`await macro.ias()` da las que hay: `[{ id, nombre, modelo, lista, falta, enUso }]`. Las claves y la dirección del servicio solo se cambian en Configuración.

## Macros dentro de macros

Una macro puede usar otras como si fueran funciones: les pasa datos y recibe lo que devuelvan con `return`.

```js
// Macro «Ajustar textos»
const { tamaño = 28 } = macro.datos || {};
const textos = macro.afectados();
await macro.cambiar(textos, { tamaño });
return textos.length;
```

```js
// Una macro más grande
const ajustar = macro.funcion("Ajustar textos");
const n = await ajustar({ textos: macro.textos(), tamaño: 30 });
await macro.secuencia(["Mi estilo", "Quitar guiones de corte"]);
macro.aviso(n + " textos ajustados.");
```

| Función | Qué hace |
|---|---|
| `await macro.ejecutar("Nombre", datos)` | Ejecuta otra macro y devuelve su resultado. Los datos son opcionales. |
| `macro.funcion("Nombre")` | La misma, como función para llamarla varias veces. |
| `await macro.secuencia(["A", "B", ["C", datos]])` | Varias seguidas. También puede llevar funciones. Devuelve la lista de resultados. |
| `macro.datos` | En la macro llamada: lo que le pasaron, o `null` si se ejecutó sola. |

- Si en los datos va `textos`, `macro.afectados()` devuelve esos.
- Todo cuenta como una sola macro: un Ctrl+Z por página, y Esc para el conjunto.
- La configuración que cambie una macro llamada no pasa a la que la llamó.
- Una que solo usan otras se puede desmarcar en la lista: no sale en el menú y sigue funcionando.
- **Unir varias…** arma una secuencia sin escribir código.

### Una principal y sus piezas

Lo normal es una sola macro que lo haga todo. Si quieres separarla (una maestra y sus servicios), va un bloque por macro, cada uno con su
cabecera: primero la principal, después las piezas. La principal las llama por su nombre exacto; cada pieza lee `macro.datos`, hace una sola
cosa y devuelve el resultado.

```js
// ==Macro==
// @nombre      Maestra
// @descripcion Une los textos cortados y ajusta el tamaño.
// ==/Macro==
const unidos = await macro.ejecutar("Servicio unir");
const n = await macro.ejecutar("Servicio tamaño", { textos: macro.textos(), tamaño: 28 });
macro.aviso(unidos + " cortes unidos, " + n + " textos ajustados.");

// ==Macro==
// @nombre      Servicio unir
// @descripcion Une los textos cortados del capítulo. Devuelve cuántos cortes unió.
// ==/Macro==
return await macro.unirCortadas();

// ==Macro==
// @nombre      Servicio tamaño
// @descripcion Recibe { textos, tamaño }. Devuelve cuántos textos cambió.
// ==/Macro==
const { textos, tamaño } = macro.datos;
await macro.cambiar(textos, { tamaño });
return textos.length;
```

Al pegar esto en la ventana (o al recibirlo de la IA), cada macro queda en su pestaña y **Guardar** las guarda todas. Las piezas nuevas quedan
desmarcadas: no salen en el menú, y la principal las usa igual. Un archivo `.js` con varias también se importa.

## En segundo plano

Con **Correr en segundo plano** marcado, la macro trabaja en una copia invisible del programa, como «Preparar capítulo», y tú sigues en lo tuyo.
La barra de abajo dice en qué va y permite pararla. Conviene para las que recorren capítulos.

- Corre una a la vez; las demás esperan su turno.
- Si pregunta algo (por ejemplo, qué capítulos), la pregunta sale en tu ventana.
- Lo que cambia no se deshace con Ctrl+Z: antes de empezar a cambiar guarda una versión de cada capítulo.
- Hay que dejar abierta la pestaña. `macro.panel` no se puede usar.
- En una automática vale para las de «después»; las de «antes» siempre se esperan.

En la cabecera de un archivo es `// @fondo si`. Desde otra macro: `await macro.enSegundoPlano("Nombre", datos)`, que la deja corriendo y sigue sin
esperar su resultado. `macro.enFondo` dice si se está corriendo así.

## Pedírsela a una IA

- **La del programa**: escribe lo que quieres y pulsa **Crear con IA**. Hace una sola macro, salvo que le pidas varias.
- **Otra IA**: **Copiar para otra IA** copia esta guía con tu pedido y el código que haya en la ventana. Pega aquí lo que te responda.
- La IA no ve tus macros. Con **Usar macros que ya tengo**, el programa busca las que se parecen a tu pedido (hasta 5, sin gastar IA) y las muestra
  para quitar o añadir. Solo se mandan su nombre, qué hacen y qué datos reciben. También puedes nombrar una entre comillas: usa «Mi estilo».

## Imágenes y marca de agua

| Función | Qué hace |
|---|---|
| `await macro.imagen("C:/ruta/logo.png", {…})` | Pone una imagen de tu PC. En la ruta usa `/`. Devuelve las imágenes puestas. |
| `await macro.elegirArchivo()` | Pide el archivo al ejecutar; el resultado va en lugar de la ruta. |
| `macro.imagenes()` | Las imágenes y marcas de la página. Se cambian con `macro.cambiar`: `opacidad`, `giro`, `lugar`, `ancho`, `x`, `y`, `visible`. |
| `await macro.marcaDeAgua("Mi marca", {…})` | Pone una de tus marcas de agua. Sin opciones, como la tienes configurada. |
| `await macro.quitarMarca("Mi marca")` | La quita de todo el capítulo. |

Opciones de `imagen`:

| Opción | Valores |
|---|---|
| `paginas` | `"todas"`, `"1, 5-8"`, `{ cada: 5, desde: 1 }`, un número o una lista. Sin esto, la página abierta. |
| `ancho`, `alto` | En px o en `"30%"` de la página. Con uno solo no se deforma. |
| `lugar`, `margen` | `"abajo derecha"`, `"centro"`…, y la distancia al borde, en px o en `"3%"`. |
| `x`, `y` | El punto exacto, en px o en `%`, en vez de `lugar`. |
| `opacidad`, `giro` | De 1 a 100, y en grados. |
| `encima: true` | Por encima de los textos. |

`marcaDeAgua` acepta `paginas`, `ancho` (en % de la página), `lugar`, `margen`, `opacidad` y `giro`, solo para esa vez.

## Zonas, capas y dibujo

Una zona es `[x, y, ancho, alto]` en px, o un texto (se usa su caja).

| Función | Qué hace |
|---|---|
| `await macro.borrarZona([10, 20, 200, 90])` | La borra con IA y reconstruye el dibujo. `{ motor: "lama" }`. |
| `await macro.leerZona(zona)` | Lee el texto de ahí, lo borra y crea el texto. `{ traducir: false }` lo deja sin traducir. |
| `await macro.borrarOriginal(textos)` | Vuelve a borrar el texto original debajo de su caja. |
| `await macro.caja(zona, "blanco")` | Tapa la zona con un color. |
| `macro.seleccionarZona(zona)` | La deja seleccionada. |
| `await macro.recortar(zona)` | Recorta la página. |
| `macro.capas()`, `macro.cambiarCapa(capa, {…})` | Las capas de pintura; cambia `nombre`, `visible`, `opacidad`, `bloqueada`. |
| `await macro.dibujarCapa("Marco", (g, p) => {…})` | Una capa nueva donde dibujas con el lienzo del navegador: `g.fillRect(0, 0, p.w, 20)`. |
| `macro.pincel("nombre", { tamaño: 20, color: "rojo" })` | Elige un pincel. |

## El programa

| Función | Qué hace |
|---|---|
| `await macro.accion("Duplicar capa")` | Lo mismo que hacer clic en esa entrada de los menús. Vale el texto de cualquier entrada, sin los puntos suspensivos. |
| `macro.acciones()` | La lista de todas las entradas. |
| `macro.panel("Mis botones", [{ texto: "Grito", hacer: async (macro) => {…} }])` | Una ventanita con botones propios que se queda en la pantalla. Con `@cuando despues abrir-programa` aparece siempre. |
| `macro.herramienta("Pincel")` | Elige una herramienta de la barra. |
| `macro.fuentes()` | Los nombres de las fuentes que hay. |

Algunas acciones abren una ventana y ahí terminan: la macro no puede contestar por ti en esa ventana.

## Hablar con la persona

| Función | Qué hace |
|---|---|
| `macro.aviso("Listo")` | Muestra un mensaje. |
| `macro.estado("Página 3…")` | Mensaje en la barra de abajo. |
| `await macro.confirmar("¿Seguir?")` | `true` o `false`. |
| `await macro.preguntar("¿Qué tamaño?", "30")` | Lo que escriba, o `null` si cancela. |
| `await macro.escoger("Fuente", ["A", "B"])` | La opción elegida, o `null`. |
| `await macro.esperar(500)` | Espera esos milisegundos. |
| `macro.guardar("clave", valor)`, `macro.leer("clave", porDefecto)` | Recuerda algo entre una vez y otra, en este dispositivo. |

## Más ejemplos

Una pregunta y un cambio en todo el capítulo:

```js
const px = await macro.preguntar("¿Tamaño para las onomatopeyas?", macro.leer("px", "40"));
if (px === null) return;
macro.guardar("px", px);

let n = 0;
for (const pagina of macro.paginas()) {
  const sfx = macro.textos(pagina).filter((t) => t.kind === "sfx");
  if (sfx.length) n += await macro.cambiar(sfx, { tamaño: px });
}
macro.aviso(n + " onomatopeyas cambiadas.");
```

Varias acciones de los menús seguidas:

```js
await macro.accion("Detectar textos de la página");
await macro.accion("Traducir solo los textos detectados");
```

## Deshacer y parar

- Todo lo que cambia una macro en una página se deshace con un solo **Ctrl+Z**. Si cambió varias páginas, hay que deshacer en cada una, o volver
  a la versión «Antes de la macro…» en **Archivo → Versiones anteriores…**.
- **Esc** para una macro larga en su siguiente paso. Un bucle sin fin (`while (true)`) no se puede parar: hay que recargar la pestaña.

## Para ir más lejos

Una macro ve lo mismo que el código del programa: `S` (el estado), `curPage()`, `document` y las funciones del editor, además de `Craft`
(lo que usan los complementos). Si cambias textos sin `macro.cambiar`, termina con `macro.dibujar()`.
`await macro.servidor("/api/…", { method: "POST", json: {…} })` habla con el servidor. Eso puede cambiar de una versión a otra; las
funciones de `macro` se mantienen.
Para cambiar el servidor o cómo funciona una parte del programa conviene un complemento (menú Complementos).

## Archivos, importar y seguridad

- Cada macro es un archivo `.js`. Las de todas las obras están en `data/macros/`; las de una serie, en `data/macros/series/`.
- Se exportan de a una (`.js`) o varias juntas (`.zip`), y se importan igual. También se pueden copiar en la carpeta.
- **Una macro puede hacer todo lo que hace el programa**: borrar capítulos o leer tus claves de API. Por eso las que vienen de afuera no se
  ejecutan hasta que las abres y las activas. Si el archivo cambia por fuera, hay que activarla otra vez.
- Se crean y se editan desde el PC. En el móvil o la tablet se pueden ejecutar.
