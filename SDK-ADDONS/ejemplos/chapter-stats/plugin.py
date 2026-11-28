"""Complemento de ejemplo: añade una ruta y una acción de interfaz.

No modifica ninguna función base; sirve para ver el ciclo completo servidor → navegador.
"""
from fastapi import Query


def register(api):
    @api.get("stats")
    def stats():
        pages = api.server.load_index()
        texts = [b for p in pages for b in (p.get("state") or {}).get("bubbles") or []]
        translated = [b for b in texts if (b.get("text") or "").strip()]
        return {
            "project": api.server.current_project(),
            "pages": len(pages),
            "texts": len(texts),
            "translated": len(translated),
            "pending": len(texts) - len(translated),
            "chars": sum(len((b.get("orig") or "")) for b in texts),
        }

    @api.get("find")
    def find(text: str = Query("", max_length=120)):
        """Busca un texto en el capítulo y devuelve en qué páginas aparece."""
        needle = text.strip().lower()
        if not needle:
            return {"pages": []}
        found = []
        for i, p in enumerate(api.server.load_index()):
            for b in (p.get("state") or {}).get("bubbles") or []:
                if needle in (b.get("orig") or "").lower():
                    found.append({"page": i + 1, "name": p.get("name"), "box": b.get("box"),
                                  "text": b.get("orig")})
        return {"pages": found}

    api.log("estadísticas disponibles en /api/addons/chapter-stats/stats")
