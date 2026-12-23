"""Buscar y reemplazar en toda la serie: da los textos de varios capítulos y aplica cambios en los que no están abiertos.

La búsqueda se hace en el navegador (static/buscar.js). Aquí solo se cambia un texto si sigue igual a como se vio: si
alguien lo editó mientras tanto, ese se salta y se avisa.
"""
from fastapi import Body, HTTPException

import respaldo


def init(S):
    app = S.app

    @app.get("/api/textos")
    def texts(serie: str = ""):
        """Los textos traducidos de los capítulos de una serie (vacío = solo el capítulo abierto) y sus glosarios."""
        cur, out = S.current_project(), []
        for p in S.list_projects():
            if not (p["series"] == serie if serie else p["id"] == cur):
                continue
            d = S.project_dir(p["id"])
            pages = []
            for n, q in enumerate(S._read_json(d / "pages.json", []) if d is not None else [], 1):
                bs = [{"id": b["id"], "text": b["text"], **({"rich": b["rich"]} if b.get("rich") else {})}
                      for b in (q.get("state") or {}).get("bubbles") or []
                      if isinstance(b, dict) and b.get("id") and isinstance(b.get("text"), str) and b["text"].strip()]
                if bs:
                    pages.append({"id": q["id"], "n": n, "b": bs})
            out.append({"id": p["id"], "glossary": p["glossary"], "pages": pages})
        ser = S.get_series(serie)
        return {"chapters": out, "glossary": (ser or {}).get("glossary") or ""}

    @app.post("/api/textos")
    def change(body: dict = Body(...)):
        """changes: [{project, page, bubble, old, text, rich}], [{project, glossary, old, text}] o [{series, old, text}].
        Devuelve cuáles no se aplicaron. label: nombre de la versión que se guarda antes en cada capítulo."""
        ch = body.get("changes")
        if not isinstance(ch, list) or len(ch) > 50000 or not all(
                isinstance(c, dict) and isinstance(c.get("old"), str) and isinstance(c.get("text"), str) and len(c["text"]) < 200000 for c in ch):
            raise HTTPException(400, "Cambios inválidos")
        skipped, by = [], {}
        for i, c in enumerate(ch):
            if c.get("series"):
                with S.LOCK:
                    items = S.list_series()
                    x = next((x for x in items if x.get("id") == c["series"]), None)
                    if x is not None and (x.get("glossary") or "") == c["old"]:
                        x["glossary"] = c["text"]
                        S.save_series(items)
                    else:
                        skipped.append(i)
            else:
                by.setdefault(str(c.get("project")), []).append((i, c))
        for pid, cs in by.items():
            d = S.project_dir(pid)
            if d is None:
                skipped += [i for i, _ in cs]
                continue
            with respaldo._as_project(pid), S.LOCK:
                pages = S.load_index()
                at = {(q["id"], b.get("id")): (q["id"], b) for q in pages for b in (q.get("state") or {}).get("bubbles") or [] if isinstance(b, dict)}
                locks, todo = {}, []
                for i, c in cs:
                    if c.get("glossary"):
                        f = d / "project.json"
                        meta = S._read_json(f, {})
                        if (meta.get("glossary") or "") == c["old"]:
                            meta["glossary"] = c["text"]
                            S._write_json(f, meta)
                        else:
                            skipped.append(i)
                        continue
                    pg, b = at.get((c.get("page"), c.get("bubble")), (None, None))
                    if b is None or (b.get("text") or "") != c["old"]:
                        skipped.append(i)
                        continue
                    if pg not in locks:
                        locks[pg] = S._locks(pid, pg)
                    if locks[pg].get(b["id"], S._REQ_CLIENT.get()) != S._REQ_CLIENT.get():  # otra persona lo está editando
                        skipped.append(i)
                        continue
                    todo.append((b, c))
                if todo:
                    if body.get("label"):
                        respaldo.before(str(body["label"])[:120])
                    for b, c in todo:
                        b["text"] = c["text"]
                        if isinstance(c.get("rich"), dict):
                            b["rich"] = c["rich"]
                        else:
                            b.pop("rich", None)
                    S.save_index(pages)
        return {"done": len(ch) - len(skipped), "skipped": sorted(skipped)}
