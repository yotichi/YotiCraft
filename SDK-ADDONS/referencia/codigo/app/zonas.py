"""Borrar IA por zonas: otros motores además de LaMa, marcas de color y repetir una marca en varias páginas.

- nube(): manda un recorte y su máscara a una IA que edita imágenes (tu plan de ChatGPT, OpenAI con API key o
  Gemini) y pega del resultado SOLO lo marcado, con el borde suave. Lo de afuera queda como estaba, aunque la IA
  lo haya cambiado (la máscara para estos modelos es una guía, no un límite).
- quitar_color(): marcas de agua de color semitransparentes sobre páginas en blanco y negro. El dibujo sigue
  debajo: se recupera su gris a partir del canal de color menos afectado por la marca (sin IA, al instante).
- buscar(): encuentra la misma marca cerca del mismo lugar en otra página (para borrarla en todas).
"""
import base64
import json

import cv2
import httpx
import numpy as np

OPENAI_IMAGE_MODEL = "gpt-image-2.5-sunburst"  # el que la documentación recomienda cuando importa la precisión
GEMINI_IMAGE_MODEL = "gemini-3.1-flash-image"
TIMEOUT = httpx.Timeout(300.0, connect=20.0)
SIDE = 1024  # lado mayor del recorte que se manda a la nube

PROMPT = ("This is a crop of a black-and-white manga or comic page. Repaint ONLY the region given by the mask so that it "
          "continues the surrounding artwork seamlessly: the same lines, screentone, hatching, textures and shading, in the "
          "same style, as if nothing had ever been drawn over it. Do not add any text, letters, symbols, logos or new "
          "objects. Leave everything outside the region exactly as it is.")
PROMPT_GEMINI = ("This is a crop of a black-and-white manga or comic page. The area painted in solid magenta (#FF00FF) is a "
                 "hole. Fill the hole so it continues the surrounding artwork seamlessly: the same lines, screentone, hatching, "
                 "textures and shading, in the same style, as if nothing had ever been drawn there. No magenta may remain. Do "
                 "not add any text, letters, symbols, logos or new objects, and do not change anything outside the hole. "
                 "Return only the edited image, at the same framing.")


class ZonaError(Exception):
    pass


def _png(img):
    ok, buf = cv2.imencode(".png", img)
    if not ok:
        raise ZonaError("No se pudo preparar la imagen")
    return buf.tobytes()


def _decode(b):
    a = cv2.imdecode(np.frombuffer(b, np.uint8), cv2.IMREAD_COLOR)
    if a is None:
        raise ZonaError("La IA devolvió una imagen que no se pudo leer")
    return a


def _scaled(img, m):
    """El recorte y la máscara al tamaño que se manda (lado mayor = SIDE)."""
    h, w = m.shape
    s = SIDE / max(h, w)
    size = (max(16, round(w * s)), max(16, round(h * s)))
    return (cv2.resize(img, size, interpolation=cv2.INTER_CUBIC if s > 1 else cv2.INTER_AREA),
            cv2.resize(m, size, interpolation=cv2.INTER_NEAREST))


def pegar(img, res, m, borde=2):
    """Del resultado `res` (cualquier tamaño) se pega en `img` solo la zona de `m`, con el borde suave."""
    h, w = m.shape
    if res.shape[:2] != (h, w):
        res = cv2.resize(res, (w, h), interpolation=cv2.INTER_AREA if res.shape[0] > h else cv2.INTER_CUBIC)
    k = np.ones((2 * borde + 1, 2 * borde + 1), np.uint8)
    a = cv2.dilate((m > 0).astype(np.float32), k)
    a = cv2.GaussianBlur(a, (0, 0), max(1.0, borde * 0.8))
    a = np.maximum(a, (m > 0).astype(np.float32))[..., None]
    return np.clip(img.astype(np.float32) * (1 - a) + res.astype(np.float32) * a, 0, 255).astype(np.uint8)


# ---------- IA en la nube ----------
def _openai(img, m, e):
    if not e.get("key"):
        raise ZonaError("Falta la API key de OpenAI (⚙ Configuración → OpenAI).")
    si, sm = _scaled(img, m)
    alpha = np.where(sm > 0, 0, 255).astype(np.uint8)  # para OpenAI, lo transparente es lo que se edita
    mask = cv2.merge([np.zeros_like(alpha)] * 3 + [alpha])
    base = (e.get("base_url") or "https://api.openai.com/v1").rstrip("/")
    files = {"image": ("zona.png", _png(si), "image/png"), "mask": ("mascara.png", _png(mask), "image/png")}
    data = {"model": e.get("image_model") or OPENAI_IMAGE_MODEL, "prompt": PROMPT, "n": "1", "size": "auto"}
    with httpx.Client(timeout=TIMEOUT) as cli:
        r = cli.post(base + "/images/edits", headers={"Authorization": f"Bearer {e['key']}"}, data=data, files=files)
    if r.status_code != 200:
        raise ZonaError(f"OpenAI respondió con error {r.status_code}: {_msg(r)}")
    try:
        b64 = r.json()["data"][0]["b64_json"]
    except (KeyError, IndexError, ValueError):
        raise ZonaError("OpenAI no devolvió una imagen")
    return _decode(base64.b64decode(b64))


def _gemini(img, m, e):
    if not e.get("key"):
        raise ZonaError("Falta la API key de Gemini (⚙ Configuración → Google Gemini).")
    si, sm = _scaled(img, m)
    hole = si.copy()
    hole[sm > 0] = (255, 0, 255)  # BGR magenta
    model = e.get("image_model") or GEMINI_IMAGE_MODEL
    body = {"contents": [{"role": "user", "parts": [
        {"text": PROMPT_GEMINI}, {"inline_data": {"mime_type": "image/png", "data": base64.b64encode(_png(hole)).decode()}}]}],
        "generationConfig": {"responseModalities": ["IMAGE", "TEXT"]}}
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    with httpx.Client(timeout=TIMEOUT) as cli:
        r = cli.post(url, headers={"x-goog-api-key": e["key"]}, json=body)
    if r.status_code != 200:
        raise ZonaError(f"Gemini respondió con error {r.status_code}: {_msg(r)}")
    d = r.json()
    try:
        parts = d["candidates"][0]["content"]["parts"]
    except (KeyError, IndexError):
        raise ZonaError("Gemini no devolvió una imagen (¿contenido bloqueado?)")
    for p in parts:
        inl = p.get("inline_data") or p.get("inlineData")
        if inl and inl.get("data"):
            return _decode(base64.b64decode(inl["data"]))
    raise ZonaError("Gemini respondió solo con texto, sin imagen: prueba de nuevo o usa otro motor")


def _chatgpt(img, m, e):
    import chatgpt_auth as cg
    si, sm = _scaled(img, m)
    mask = cv2.merge([np.zeros_like(sm)] * 3 + [np.where(sm > 0, 0, 255).astype(np.uint8)])
    try:
        b64 = cg.editar_imagen(e.get("model") or "", PROMPT, base64.b64encode(_png(si)).decode(),
                               base64.b64encode(_png(mask)).decode())
    except cg.ErrorChatGPT as err:  # incluye el límite de uso
        raise ZonaError(str(err))
    return _decode(base64.b64decode(b64))


def _msg(r):
    try:
        d = r.json()
        err = d.get("error")
        return (err.get("message") if isinstance(err, dict) else err) or json.dumps(d)[:300]
    except ValueError:
        return r.text[:300]


NUBE = {"chatgpt": _chatgpt, "openai": _openai, "gemini": _gemini}


def nube(engine, img, m, cfg):
    """Reconstruye lo marcado con la IA `engine` (chatgpt, openai o gemini). img BGR y m (0/1) del mismo tamaño."""
    if engine not in NUBE:
        raise ZonaError(f"Motor desconocido: {engine}")
    e = dict((cfg.get("engines") or {}).get(engine) or {})
    res = NUBE[engine](img, m, e)
    return pegar(img, res, m)


# ---------- marcas de color sobre blanco y negro ----------
def quitar_color(img, m):
    """Recupera el gris que hay debajo de una marca de color semitransparente (p. ej. un texto rosado encima del
    dibujo). Solo cambia los píxeles con color dentro de lo marcado; el resto queda igual."""
    f = img.astype(np.float32)
    sat = f.max(2) - f.min(2)
    inside = m > 0
    sel = inside & (sat > 18)
    if sel.sum() < 12:
        raise ZonaError("No hay color en la zona marcada: «Quitar marca de color» es para marcas de color "
                        "semitransparentes sobre páginas en blanco y negro.")
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
    # referencia del papel y la tinta: lo que rodea la zona (sin color)
    ring = cv2.dilate(inside.astype(np.uint8), np.ones((25, 25), np.uint8)) > 0
    ring &= ~inside & (sat < 12)
    if ring.sum() < 30:
        ring = ~inside & (sat < 12)
    ref = gray[ring] if ring.any() else gray[~sel]
    paper = float(np.percentile(ref, 97)) if ref.size else 255.0
    ink = float(np.percentile(ref, 2)) if ref.size else 0.0
    # el canal menos tapado por la marca (el que más se parece al dibujo de abajo)
    ch = int(np.argmax([f[..., c][sel].mean() for c in range(3)]))
    v = f[..., ch]
    # el rango se mide en el interior de la marca: el borde suavizado es más claro y correría el blanco del papel
    core = sel & (sat >= 0.6 * float(np.percentile(sat[sel], 90)))
    if core.sum() < 12:
        core = sel
    hi, lo = float(np.percentile(v[core], 97)), float(np.percentile(v[core], 3))
    if hi - lo > 0.25 * max(1.0, paper - ink):  # debajo hay dibujo: se estira el canal al rango papel–tinta
        L = (v - lo) / max(1.0, hi - lo) * (paper - ink) + ink
    else:  # debajo casi no hay dibujo: se lleva al tono del papel conservando lo poco que varía
        L = v + (paper - hi)
    # lo que queda apenas por debajo del papel es el «fantasma» de la marca: pasa a ser papel
    L = np.where(L > paper - 12, np.maximum(L, paper), L)
    L = np.clip(L, 0, 255)
    w = np.clip((sat - 10) / 30, 0, 1) * inside  # el borde antialiasado de la marca, de a poco
    out = gray * (1 - w) + L * w
    res = img.copy()
    touch = w > 0
    res[touch] = np.repeat(np.clip(out[touch], 0, 255).astype(np.uint8)[:, None], 3, axis=1)
    return res


# ---------- la misma marca en otra página ----------
def _chroma(img):
    f = img.astype(np.float32)
    return (f.max(2) - f.min(2))


def _feature(img, color):
    return _chroma(img) if color else cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)


def buscar(src, box, mask, dst, margen=0.08):
    """Busca en `dst` lo que hay en `src` dentro de `box` (x, y, w, h) = donde está `mask` (h×w).
    Devuelve (x, y, puntaje, escala) en coordenadas de dst, o None si no hay nada parecido."""
    x, y, w, h = box
    tpl = src[y:y + h, x:x + w]
    if tpl.size == 0:
        return None
    color = float(_chroma(tpl)[mask > 0].mean()) > 15 if (mask > 0).any() else False
    s = dst.shape[1] / src.shape[1]
    if abs(s - 1) > 0.01:
        tpl = cv2.resize(tpl, (max(4, round(w * s)), max(4, round(h * s))), interpolation=cv2.INTER_AREA)
        mask = cv2.resize(mask, (tpl.shape[1], tpl.shape[0]), interpolation=cv2.INTER_NEAREST)
    th, tw = tpl.shape[:2]
    H, W = dst.shape[:2]
    mg = round(margen * max(H, W))
    cx, cy = round(x * s), round(y * s)
    x0, y0 = max(0, cx - mg), max(0, cy - mg)
    x1, y1 = min(W, cx + tw + mg), min(H, cy + th + mg)
    if x1 - x0 < tw or y1 - y0 < th:
        return None
    area = dst[y0:y1, x0:x1]
    T, A = _feature(tpl, color), _feature(area, color)
    if float(T.std()) < 2:  # la marca no tiene detalle que buscar
        return None
    mk = cv2.dilate((mask > 0).astype(np.uint8), np.ones((5, 5), np.uint8)).astype(np.float32)
    try:
        r = cv2.matchTemplate(A, T, cv2.TM_CCOEFF_NORMED, mask=mk)
    except cv2.error:
        r = cv2.matchTemplate(A, T, cv2.TM_CCOEFF_NORMED)
    r = np.nan_to_num(r, nan=0.0, posinf=0.0, neginf=0.0)
    _, score, _, loc = cv2.minMaxLoc(r)
    return x0 + loc[0], y0 + loc[1], float(score), s
