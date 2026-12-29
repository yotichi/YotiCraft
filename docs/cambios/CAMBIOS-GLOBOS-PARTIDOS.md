# Globos que se partían en dos

En un globo abierto (llega al borde de la página, o está hecho de líneas de enfoque), una columna más larga que las demás se
tomaba como otro globo: «いえ絶対に付き合ってません» salía como «いえ絶対に付き合ません» y «とてーん».

- Si el detector ve un solo globo alrededor del texto, ya no se parte. Cuenta el más ajustado: a veces da además un recuadro
  grande que abarca varios globos pegados («お酒» + «めっちゃあるよ～»).
- Sin globo, lo que sigue justo debajo de una columna y en línea con ella es la misma columna.

Comparado en 106 páginas (994 textos): cambian 41, todos falsas separaciones. Las páginas ya detectadas no cambian solas: hay que volver a
detectarlas, o usar «Unir textos».

## Globo delante de otra cosa con texto (la pantalla de un teléfono, un cartel)

- Si el detector ve un globo pero no da ninguna caja de texto dentro, se agrega la suya («楽しみだな～» no se leía ni se borraba).
- Una caja que no es de ningún globo ya no se mete en el globo de otro texto: antes dejaba letras a medio borrar.

En las mismas 106 páginas (933 globos) era el único caso.

## Letras de un texto metidas en el otro

Cuando las cajas de dos textos pegados se pisan, el reparto podía cortar una letra: «多分疲れてるんですよ乍ヨ» («昨日» era del texto
de al lado). Ahora cada columna va entera al texto que más la contiene. En las mismas páginas se corrigen 7 lecturas.

## Carteles y globos de rayos

- **Cartel con un solo renglón corto** («残骸» se leía «７文用Ｋ»): el trazo largo de una letra parecía un marco y se quitaba.
  Ahora se lee entero.
- **Rayos y polvo de la trama**: las puntas que quedan dentro de la caja ya no llegan al lector, que inventaba letras o
  desordenaba el texto. Lo que está en línea con las letras («！», 〜, furigana) se conserva. Solo afecta a la lectura, no al borrado.

## Orden de lectura con viñetas sin borde

Una viñeta que se funde con el margen no se reconocía, y sus textos se ordenaban con los de la viñeta más cercana. Con las
frases en mal orden, la IA podía cruzar las traducciones entre dos globos. Ahora esos textos cuentan como su propia viñeta.
En 106 páginas cambia el orden de 10.

## Globos con trama densa y columnas cruzadas

- Donde la trama de puntos es densa, los puntos cortaban el fondo del globo y el programa creía que empezaba más abajo: se
  perdía alguna letra («こ» en «このままだと») y no se borraba. Ahora los puntos se ignoran al buscar el globo.
- Al borrar, si el fondo es una trama regular, se continúa la misma trama (también en degradado) en vez de dejar manchas.
- Un bloque de varias columnas con restos entre ellas se cortaba por filas como si fuera una sola columna, y las letras
  salían cruzadas («理人く行きたんちい» por «理人くんち行きたい»). Ahora se lee entero.

Archivos: `app/local_reader.py`, `app/cleaner.py`.
