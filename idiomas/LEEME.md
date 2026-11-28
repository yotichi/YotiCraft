# Idiomas del programa

El programa está escrito en español. Cada otro idioma es un archivo de esta carpeta: `en.json` (inglés),
`pt.json` (portugués), etc. El nombre del archivo es el código del idioma (2 o 3 letras; también vale
`pt-BR`).

## Agregar un idioma

1. Copia `plantilla.json` con el nombre nuevo, por ejemplo `fr.json`.
2. Arriba, en `_idioma`, pon el nombre del idioma en ese idioma (`"Français"`), su nombre en inglés
   (`"French"`) y tu nombre si quieres.
3. Al lado de cada texto en español escribe la traducción. Lo que dejes vacío se ve en español: un idioma
   a medias funciona igual.
4. Recarga la app y elige el idioma en **Ver → Idioma / Language…**.

Ejemplo:

```json
{
 "_idioma": { "nombre": "Français", "nombre_en": "French", "codigo": "fr", "autor": "Ana" },
 "Guardar": "Enregistrer",
 "{n} capas": "{n} calques",
 "Borrado: «{nombre}»": "Supprimé : « {nombre} »"
}
```

- `{n}`, `{n2}`… son números que cambian (`{n} capas` sirve para «3 capas» y «10 capas»).
- `{nombre}`, `{x}`… son otras partes que cambian. Déjalas tal cual en la traducción; puedes moverlas de lugar.
- Los atajos entre paréntesis al final, como «(Ctrl+Z)», y los textos armados con « — » o « · » se traducen
  por partes solos: basta con traducir cada parte.

## Qué falta traducir

- **Ayuda → Revisar idioma del programa…** lista los textos que se vieron en pantalla y no están en el
  archivo del idioma elegido. Abre menús y ventanas para que junte más. «Copy» los copia listos para pegar.
- `python idiomas/extraer_textos.py` vuelve a armar `plantilla.json` buscando en el código y dice cuántos le
  faltan a cada idioma. Con `python idiomas/extraer_textos.py fr` además deja `fr.faltantes.json`.
  Esa búsqueda es aproximada; la lista exacta es la de «Revisar idioma».

## Qué no se traduce

Tus datos: los textos del manga, nombres de capas, páginas, capítulos, series, pinceles, fuentes y estilos.
Tampoco la documentación del programa (va aparte). Los idiomas de traducción del manga (japonés → español)
no tienen nada que ver con esto.

## Complementos

Un complemento puede traer su carpeta `idiomas/` con `en.json`, etc. Se suma al idioma del programa (si un
texto está en los dos, manda el del programa).
