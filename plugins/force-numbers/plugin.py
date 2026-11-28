"""Ejemplo de complemento que modifica una función real del programa.

Envuelve ``server._skip_detected`` sin reemplazarla: primero llama a la original y, si no descarta
el texto, aplica su propia regla. Cualquier cambio posterior del filtro base sigue funcionando.

Viene desactivado: con él activo, apagar «Quitar números» en Configuración no tiene efecto
(un globo que diga solo «100» desaparecería igual).
"""
import re
import unicodedata

NUM_ONLY = re.compile(r"^[\s\d０-９:：./／\-–—]+$")


def register(api):
    def wrapper(original, item, cfg, W=0, H=0):
        if original(item, cfg, W, H):
            return True
        text = unicodedata.normalize("NFKC", (item.get("orig") or "").strip())
        return (len(text) <= 12 and NUM_ONLY.fullmatch(text) is not None
                and any(c.isdigit() for c in text))

    api.wrap("server", "_skip_detected", wrapper)

    @api.get("check")
    def check(text: str = "410"):
        """Prueba la regla con la opción de números apagada: aun así debe devolver true."""
        cfg = api.server.load_config()
        cfg["skip_numbers"] = False
        return {"text": text,
                "skipped": api.server._skip_detected({"orig": text, "box": [0, 0, 80, 24]}, cfg, 850, 1200)}
