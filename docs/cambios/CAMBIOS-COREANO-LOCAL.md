# Coreano en el modo local: los textos ya no se descartan

**El problema:** en el modo local, con el idioma de origen en **Coreano**, todas las páginas terminaban con «No se encontró texto en esta página». Pasaba aunque el detector encontraba los globos y el OCR leía bien el coreano.

**La causa:** hay un filtro pensado para obras en inglés u otros idiomas. Si un texto tiene japonés, chino o coreano, lo toma como una onomatopeya o el logo de la obra original y lo descarta. Ese filtro trataba el hangul como «idioma de otra obra», así que en un manhwa descartaba todo el diálogo. En el registro aparecía como «Onomatopeya o logo del original omitido: 세상의 모든 마족이 사라진다».

**La corrección:** en una obra coreana, el filtro solo toma como «del original» el japonés o el chino (kana y kanji). El hangul cuenta como diálogo. En las obras en inglés y otros idiomas el filtro sigue igual.

**Comprobado** con las páginas 003, 005 y 008 de «The Demon King's Friend» (modo local, RapidOCR coreano):
- 003: «세상의 모든 마족이 사라진다» y «한세기가넘는 세월동안».
- 005: «인류는 마족의위협에 맞서싸워왔고».
- 008: los dos textos.

**Archivo:** `app/local_reader.py` (`_KANA_HANZI` y la condición en `read_page`).
