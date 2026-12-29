"""Modo local del traductor de manga: detector de texto + OCR en tu PC. La IA (o Google) solo traduce texto."""
import hashlib
import logging
import re
import threading
import time
from pathlib import Path

import cv2
import httpx
import numpy as np
from PIL import Image

import llm
import ocr

log = logging.getLogger("traductor")

MODELS = ocr.MODELS_DIR
CTD_URL = "https://github.com/zyddnys/manga-image-translator/releases/download/beta-0.3/comictextdetector.pt.onnx"
CTD_SHA_PREFIX = "1a86ace74961413c"
CTD_FULL = MODELS / "comictextdetector.pt.onnx"
CTD_BLK = MODELS / "comictextdetector_blk.onnx"


class TextDetector:
    """comic-text-detector, recortado a la salida de bloques de texto.

    El modelo completo también dibuja una máscara de texto, pero esa parte usa una operación que en
    onnxruntime es muy lenta (más de 100 veces). Para encontrar los bloques basta la salida "blk"."""

    def __init__(self):
        self._s = None
        self._lock = threading.Lock()

    def _prepare_model(self, status):
        MODELS.mkdir(parents=True, exist_ok=True)
        if CTD_BLK.exists():
            return
        if not CTD_FULL.exists():
            status("Descargando el detector de texto (95 MB, solo la primera vez)…")
            tmp = CTD_FULL.with_suffix(".part")
            with httpx.stream("GET", CTD_URL, follow_redirects=True, timeout=120) as r:
                r.raise_for_status()
                h = hashlib.sha256()
                with open(tmp, "wb") as f:
                    for chunk in r.iter_bytes(1 << 20):
                        f.write(chunk)
                        h.update(chunk)
            if not h.hexdigest().startswith(CTD_SHA_PREFIX):
                tmp.unlink(missing_ok=True)
                raise RuntimeError("El detector descargado está dañado; vuelve a intentarlo.")
            tmp.replace(CTD_FULL)
        status("Preparando el detector de texto…")
        import onnx
        import onnx.utils
        onnx.utils.extract_model(str(CTD_FULL), str(CTD_BLK), ["images"], ["blk"])
        try:
            CTD_FULL.unlink()  # ya no hace falta el modelo completo
        except Exception:
            pass

    def load(self, status=lambda s: None):
        with self._lock:
            if self._s is not None:
                return
            self._prepare_model(status)
            import onnxruntime as ort
            self._s = ort.InferenceSession(str(CTD_BLK), providers=["CPUExecutionProvider"])
            log.info("Detector de texto listo")

    def detect(self, img_bgr, conf_thresh=0.4, nms_thresh=0.35):
        """Devuelve [(x, y, w, h, confianza)] en píxeles de la imagen original."""
        self.load()
        H, W = img_bgr.shape[:2]
        k = 1024 / max(H, W)
        rs = cv2.resize(img_bgr, (max(1, round(W * k)), max(1, round(H * k))), interpolation=cv2.INTER_AREA)
        canvas = np.full((1024, 1024, 3), 114, np.uint8)
        canvas[:rs.shape[0], :rs.shape[1]] = rs
        x = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB).transpose(2, 0, 1)[None].astype(np.float32) / 255
        with self._lock:
            blk = self._s.run(None, {"images": x})[0][0]
        conf = blk[:, 4] * blk[:, 5:].max(1)
        keep = conf > conf_thresh
        b, c = blk[keep], conf[keep]
        if not len(b):
            return []
        boxes = np.stack([b[:, 0] - b[:, 2] / 2, b[:, 1] - b[:, 3] / 2, b[:, 2], b[:, 3]], 1)
        idx = np.array(cv2.dnn.NMSBoxes(boxes.tolist(), c.tolist(), conf_thresh, nms_thresh)).flatten()
        out = []
        for i in idx:
            x0, y0, w, h = (boxes[i] / k).tolist()
            x0, y0 = max(0.0, x0), max(0.0, y0)
            w, h = min(W - x0, w), min(H - y0, h)
            if w > 4 and h > 4:
                out.append((x0, y0, w, h, float(c[i])))
        return drop_contained(out)


# detector de globos y texto de comic-translate (RT-DETR-v2, Apache-2.0): entrenado con ~11 mil páginas de manga,
# webtoon, manhua y cómic occidental. Separa cada globo y encuentra texto que el anterior pierde (gemidos, títulos)
BD_URL = "https://huggingface.co/ogkalu/comic-text-and-bubble-detector/resolve/main/detector.onnx"
BD_SHA = "065744e91c0594ad8663aa8b870ce3fb27222942eded5a3cc388ce23421bd195"
BD_FILE = MODELS / "comic-text-and-bubble-detector.onnx"
BD_CONF = 0.40


class BubbleDetector:
    """comic-text-and-bubble-detector. Clases: 0 = globo, 1 = texto dentro de un globo, 2 = texto fuera de globo."""

    def __init__(self):
        self._s = None
        self._lock = threading.Lock()
        self.failed = 0.0  # cuándo falló (descarga, sin internet): mientras tanto se usa solo el anterior

    def load(self, status=lambda s: None):
        with self._lock:
            if self._s is not None:
                return
            MODELS.mkdir(parents=True, exist_ok=True)
            if not BD_FILE.exists():
                status("Descargando el detector de globos (170 MB, solo la primera vez)…")
                tmp = BD_FILE.with_suffix(".part")
                h = hashlib.sha256()
                try:
                    with httpx.stream("GET", BD_URL, follow_redirects=True, timeout=httpx.Timeout(60.0, connect=20.0)) as r:
                        r.raise_for_status()
                        with open(tmp, "wb") as f:
                            for chunk in r.iter_bytes(1 << 20):
                                f.write(chunk)
                                h.update(chunk)
                except httpx.HTTPError:
                    tmp.unlink(missing_ok=True)
                    raise
                if h.hexdigest() != BD_SHA:
                    tmp.unlink(missing_ok=True)
                    raise RuntimeError("El detector de globos se descargó dañado")
                tmp.replace(BD_FILE)
            import onnxruntime as ort
            self._s = ort.InferenceSession(str(BD_FILE), providers=["CPUExecutionProvider"])
            log.info("Detector de globos listo")

    def detect(self, img_bgr, conf_thresh=BD_CONF):
        """(textos, globos): textos = [(x, y, w, h, confianza)] (dentro y fuera de globos); globos igual."""
        self.load()
        H, W = img_bgr.shape[:2]
        x = cv2.resize(cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB), (640, 640), interpolation=cv2.INTER_CUBIC)
        x = x.astype(np.float32).transpose(2, 0, 1)[None] / 255
        with self._lock:
            lab, box, sc = self._s.run(None, {"images": x, "orig_target_sizes": np.array([[W, H]], np.int64)})
        texts, bubbles = [], []
        for l, b, c in zip(lab[0], box[0], sc[0]):
            if c < conf_thresh:
                continue
            x0, y0 = max(0.0, float(b[0])), max(0.0, float(b[1]))
            x1, y1 = min(float(W), float(b[2])), min(float(H), float(b[3]))
            if x1 - x0 > 4 and y1 - y0 > 4:
                (bubbles if int(l) == 0 else texts).append((x0, y0, x1 - x0, y1 - y0, float(c)))
        return drop_contained(texts), bubbles


def _overlap(a, b):
    """Fracción del más chico de los dos rectángulos que pisa al otro."""
    iw = max(0.0, min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0]))
    ih = max(0.0, min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1]))
    return iw * ih / max(1.0, min(a[2] * a[3], b[2] * b[3]))


def merge_detections(new, old, frac=0.3):
    """Los bloques del detector nuevo, más los del anterior que el nuevo no encontró (no pisan a ninguno)."""
    extra = [b for b in old if all(_overlap(b, n) <= frac for n in new)]
    if extra:
        log.info("Detector anterior: %d bloques que el nuevo no vio", len(extra))
    return list(new) + extra


def merge_overlapping(boxes, frac=0.35):
    """Junta las cajas que se pisan bastante (la parte común es al menos `frac` de la más chica): el detector a
    veces da dos cajas para un mismo texto (una con la primera línea y un pedazo de la segunda, otra con la
    segunda), y leer cada una por separado repite palabras y corta otras («그리고 잡아당기지» + «잡아당기지마세요»)."""
    boxes = [list(b) for b in boxes]
    changed = True
    while changed:
        changed = False
        for i in range(len(boxes)):
            for j in range(i + 1, len(boxes)):
                a, b = boxes[i], boxes[j]
                ix = min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0])
                iy = min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1])
                if ix <= 0 or iy <= 0 or ix * iy < frac * min(a[2] * a[3], b[2] * b[3]):
                    continue
                x0, y0 = min(a[0], b[0]), min(a[1], b[1])
                x1, y1 = max(a[0] + a[2], b[0] + b[2]), max(a[1] + a[3], b[1] + b[3])
                boxes[i] = [x0, y0, x1 - x0, y1 - y0, max(a[4], b[4]), *a[5:]]
                del boxes[j]
                changed = True
                break
            if changed:
                break
    return [tuple(b) for b in boxes]


def _inside(b, g):
    """Qué parte de la caja b está dentro del globo g."""
    iw = min(b[0] + b[2], g[0] + g[2]) - max(b[0], g[0])
    ih = min(b[1] + b[3], g[1] + g[3]) - max(b[1], g[1])
    return max(0.0, iw) * max(0.0, ih) / max(1.0, b[2] * b[3])


def in_one_globo(b, globos):
    """¿La caja está en un solo globo? Se mira el más ajustado que la contiene: el detector a veces da además un recuadro
    grande alrededor de varios globos pegados, y ese no cuenta (si solo está ese, no se sabe: False)."""
    own = [g for g in globos if _inside(b, g) > 0.85]
    if not own:
        return False
    g = min(own, key=lambda g: g[2] * g[3])
    return sum(o is not g and _inside(o, g) > 0.8 for o in globos) < 2


def _globo_ink(img, g):
    """Caja de las letras de un globo: lo oscuro encerrado en su parte blanca. None si no hay."""
    H, W = img.shape[:2]
    x, y = max(0, int(g[0])), max(0, int(g[1]))
    roi = cv2.cvtColor(img[y:min(H, int(g[1] + g[3])), x:min(W, int(g[0] + g[2]))], cv2.COLOR_BGR2GRAY)
    if min(roi.shape) < 20:
        return None
    n, lab = cv2.connectedComponents((roi > 200).astype(np.uint8))
    h, w = roi.shape
    hits = np.bincount(lab[h // 4:h - h // 4, w // 4:w - w // 4].ravel(), minlength=n)
    hits[0] = 0
    if n < 2 or hits.max() < 0.3 * (h * w / 4):
        return None
    cs, _ = cv2.findContours((lab == int(hits.argmax())).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    full = cv2.drawContours(np.zeros_like(roi), cs, -1, 1, -1)
    n, _l, st, _ = cv2.connectedComponentsWithStats(((roi < 140) & (full == 1)).astype(np.uint8), connectivity=8)
    ok = [st[i] for i in range(1, n) if st[i, 4] >= 12 and st[i, 0] > 1 and st[i, 1] > 1 and st[i, 0] + st[i, 2] < w - 1
          and st[i, 1] + st[i, 3] < h - 1 and max(st[i, 2], st[i, 3]) < 0.6 * max(w, h)]
    if not ok or sum(int(c[4]) for c in ok) < 60:
        return None
    x0, y0 = min(c[0] for c in ok), min(c[1] for c in ok)
    x1, y1 = max(c[0] + c[2] for c in ok), max(c[1] + c[3] for c in ok)
    return x + x0 - 4, y + y0 - 4, x1 - x0 + 8, y1 - y0 + 8


def use_globos(img, boxes, globos):
    """Lo que saben los globos detectados: uno sin ninguna caja de texto adentro recibe la suya, y una caja que se mete
    en el globo de otro texto (la pantalla de un teléfono detrás de una nube) se recorta para no mezclarlos."""
    boxes = [tuple(b) for b in boxes]
    for g in globos:
        if g[4] < 0.6 or any(_inside(b, g) > 0.5 for b in boxes):
            continue
        t = _globo_ink(img, g)
        if t is not None:
            log.info("Globo sin caja de texto: se agrega %s", [int(v) for v in t])
            boxes.append((*t, float(g[4])))
    own = [(b, g) for b in boxes for g in globos if _inside(b, g) > 0.85]
    out = []
    for t in boxes:
        if any(_inside(t, g) > 0.5 for g in globos):  # tiene su propio globo: dos globos vecinos pueden rozarse
            out.append(t)
            continue
        x0, y0, x1, y1 = t[0], t[1], t[0] + t[2], t[1] + t[3]
        area = t[2] * t[3]
        for n, g in own:
            if n[2] * n[3] > 0.7 * area:
                continue
            nx0, ny0, nx1, ny1 = n[0], n[1], n[0] + n[2], n[1] + n[3]
            if min(x1, nx1) - max(x0, nx0) <= 2 or min(y1, ny1) - max(y0, ny0) <= 2:
                continue
            cut = [(x0, y0, nx0, y1), (nx1, y0, x1, y1), (x0, y0, x1, ny0), (x0, ny1, x1, y1)]  # se quita el lado que menos cuesta
            c = max(cut, key=lambda c: max(0, c[2] - c[0]) * max(0, c[3] - c[1]))
            if (c[2] - c[0]) * (c[3] - c[1]) >= 0.5 * area:
                x0, y0, x1, y1 = c
        out.append((x0, y0, x1 - x0, y1 - y0, *t[4:]))
    return out


def drop_contained(boxes, frac=0.8):
    """Quita las cajas que están casi enteras dentro de otra más grande (el detector a veces repite)."""
    boxes = sorted(boxes, key=lambda b: b[2] * b[3], reverse=True)
    kept = []
    for b in boxes:
        x, y, w, h = b[:4]
        inside = False
        for k in kept:
            ix = max(0, min(x + w, k[0] + k[2]) - max(x, k[0]))
            iy = max(0, min(y + h, k[1] + k[3]) - max(y, k[1]))
            if ix * iy >= frac * w * h:
                inside = True
                break
        if not inside:
            kept.append(b)
    return kept


def find_panels(img_bgr, size=1000, ink=200, min_area=0.015):
    """Las viñetas de la página: el blanco que entra desde el borde (márgenes y espacios entre viñetas, también los
    inclinados) se rellena, y lo que queda encerrado son las viñetas. Devuelve ([(x0, y0, x1, y1, n)], etiquetas, k):
    rectángulos en la página achicada a `size` px (k = escala) y el mapa con el número de viñeta de cada punto."""
    g = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY) if img_bgr.ndim == 3 else img_bgr
    H, W = g.shape
    k = size / max(H, W)
    s = cv2.resize(g, (max(1, round(W * k)), max(1, round(H * k))), interpolation=cv2.INTER_AREA)
    free = np.pad((s >= ink).astype(np.uint8), 1, constant_values=1)  # marco blanco: el borde queda unido
    h, w = free.shape
    cv2.floodFill(free, np.zeros((h + 2, w + 2), np.uint8), (0, 0), 2)
    pan = (free[1:-1, 1:-1] != 2).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(pan, connectivity=4)
    P = [(int(x), int(y), int(x + ww), int(y + hh), i) for i, (x, y, ww, hh, a) in enumerate(st)
         if i and a >= min_area * pan.size]
    return P, lab, k


def order_panels(P, rtl=True, tol=0.15):
    """Viñetas en orden de lectura: filas de arriba a abajo (se corta donde ninguna viñeta cruza) y cada fila de
    derecha a izquierda (manga) o al revés. Si no se pueden separar (viñetas inclinadas), arriba-derecha primero."""
    if len(P) <= 1:
        return list(P)
    for y in sorted({p[3] for p in P})[:-1]:
        top = [p for p in P if p[3] <= y + (p[3] - p[1]) * tol and (p[1] + p[3]) / 2 < y]
        bot = [p for p in P if p not in top]
        if top and bot and all(p[1] >= y - (p[3] - p[1]) * tol for p in bot):
            return order_panels(top, rtl, tol) + order_panels(bot, rtl, tol)
    for x in sorted({p[2] for p in P})[:-1]:
        left = [p for p in P if p[2] <= x + (p[2] - p[0]) * tol and (p[0] + p[2]) / 2 < x]
        right = [p for p in P if p not in left]
        if left and right and all(p[0] >= x - (p[2] - p[0]) * tol for p in right):
            a, b = order_panels(left, rtl, tol), order_panels(right, rtl, tol)
            return b + a if rtl else a + b
    return sorted(P, key=lambda p: (p[1] + p[3]) / 2 - 0.3 * (p[2] if rtl else -p[0]))


def _loose_panels(boxes, P, lab, k):
    """Los textos que no caen en ninguna viñeta: una viñeta sin borde (se funde con el margen, o es solo fondo claro).
    Los que están juntos, sin otra viñeta en medio, forman una viñeta más: así se leen en su lugar."""
    G = []
    for b in boxes:
        x0, y0 = max(0, int(b[0] * k)), max(0, int(b[1] * k))
        x1, y1 = int((b[0] + b[2]) * k) + 1, int((b[1] + b[3]) * k) + 1
        if not np.isin(lab[y0:y1, x0:x1], [p[4] for p in P]).any():
            G.append([x0, y0, x1, y1])

    def crosses(u):
        return any(min(u[2], p[2]) - max(u[0], p[0]) > 4 and min(u[3], p[3]) - max(u[1], p[1]) > 4 for p in P)
    G = [g for g in G if not crosses(g)]
    again = True
    while again:
        again = False
        for i in range(len(G)):
            for j in range(i + 1, len(G)):
                u = [min(G[i][0], G[j][0]), min(G[i][1], G[j][1]), max(G[i][2], G[j][2]), max(G[i][3], G[j][3])]
                if not crosses(u):
                    G[i], again = u, True
                    del G[j]
                    break
            if again:
                break
    return G


def reading_order(boxes, H, rtl=True, img=None):
    """Orden de lectura. Con la imagen: viñeta por viñeta (ver find_panels / order_panels) y, dentro de cada una,
    por franjas de un tercio de su alto, de derecha a izquierda (manga) o al revés. Probado con los capítulos 11-17
    de Noa-senpai ya corregidos a mano: 90 % de las páginas quedan perfectas (antes 74 %). Sin imagen (o si falla):
    franjas de un quinto de la página."""
    band = max(1.0, H / 5)

    def key(b):
        cx, cy = b[0] + b[2] / 2, b[1] + b[3] / 2
        return (int(b[1] // band), -cx if rtl else cx, cy)
    if img is None or len(boxes) < 2:
        return sorted(boxes, key=key)
    try:
        P, lab, k = find_panels(img)
        if not P:
            return sorted(boxes, key=key)
        base = int(lab.max()) + 1
        extra = [(*g, base + i) for i, g in enumerate(_loose_panels(boxes, P, lab, k))]
        O = order_panels(P + extra, rtl)
        rank = {q[4]: i for i, q in enumerate(O)}
        rect = {q[4]: [v / k for v in q[:4]] for q in O}

        def panel(b):  # la viñeta con más superficie del texto; si cae afuera, la más cercana
            x0, y0 = max(0, int(b[0] * k)), max(0, int(b[1] * k))
            x1, y1 = int((b[0] + b[2]) * k) + 1, int((b[1] + b[3]) * k) + 1
            for g in extra:
                if g[0] <= x0 and g[1] <= y0 and x1 <= g[2] and y1 <= g[3]:
                    return g[4]
            sub = lab[y0:y1, x0:x1].ravel()
            cnt = np.bincount(sub, minlength=lab.max() + 1) if sub.size else np.zeros(1, int)
            best = max(rank, key=lambda i: cnt[i] if i < len(cnt) else 0)
            if best >= len(cnt) or not cnt[best]:
                cx, cy = (b[0] + b[2] / 2) * k, (b[1] + b[3] / 2) * k
                best = min(P, key=lambda q: max(q[0] - cx, 0, cx - q[2]) + max(q[1] - cy, 0, cy - q[3]))[4]
            return best

        def key2(b):
            i = panel(b)
            top, bot = rect[i][1], rect[i][3]
            bd = max(1.0, (bot - top) / 3)
            cx = b[0] + b[2] / 2
            return (rank[i], int((b[1] - top) // bd), -cx if rtl else cx)
        return sorted(boxes, key=key2)
    except Exception as e:  # nunca deja la página sin orden
        log.warning("Orden por viñetas: %s; se usan franjas", e)
        return sorted(boxes, key=key)


# ---------- lectura (OCR) ----------
_detector = TextDetector()
_bubbles = BubbleDetector()
_manga = ocr.MangaOcrEngine()
# los demás idiomas: RapidOCR o el OCR de Windows (según Configuración), ver ocr.text_reader


def _text_ink(pil_crop):
    """Máscara de tinta del texto, sin el borde del globo (líneas largas que tocan el borde del recorte)."""
    g = np.asarray(pil_crop.convert("L"))
    if ocr._is_light_text(g):
        g = 255 - g
    _, ink = cv2.threshold(g, 0, 1, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    H, W = ink.shape
    n, lab, st, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    for i in range(1, n):
        x, y, w, h, area = st[i]
        # el recorte deja margen alrededor del texto: lo que toca el borde es el globo o el dibujo
        if x == 0 or y == 0 or x + w >= W or y + h >= H:
            ink[lab == i] = 0
    return ink


def tight_crop(pil_crop):
    ink = _text_ink(pil_crop)
    ys, xs = np.nonzero(ink)
    if not len(xs):
        return pil_crop, ink
    H, W = ink.shape
    pad = 6
    x0, x1 = max(0, xs.min() - pad), min(W, xs.max() + 1 + pad)
    y0, y1 = max(0, ys.min() - pad), min(H, ys.max() + 1 + pad)
    return pil_crop.crop((x0, y0, x1, y1)), ink[y0:y1, x0:x1]


def column_groups(pil_crop):
    """Separa un bloque de texto vertical en grupos de columnas de tamaño parecido, de derecha a izquierda.

    Así un "おっ。" gigante no se mezcla con las columnas de letra chica del mismo globo."""
    crop, ink = tight_crop(pil_crop)
    H, W = ink.shape
    cols = ink.sum(0) > 0
    runs, x = [], 0
    while x < W:
        if cols[x]:
            s0 = x
            while x < W and cols[x]:
                x += 1
            if x - s0 >= 3:
                runs.append([s0, x])
        x += 1
    if len(runs) <= 1:
        return [crop]
    groups = [[runs[-1]]]  # agrupar columnas vecinas de ancho parecido, de derecha a izquierda
    for r in reversed(runs[:-1]):
        last = groups[-1][-1]
        wr, wl = r[1] - r[0], last[1] - last[0]
        gap = last[0] - r[1]
        if max(wr, wl) / max(1, min(wr, wl)) < 1.8 and gap < 1.2 * max(wr, wl):
            groups[-1].append(r)
        else:
            groups.append([r])
    if len(groups) == 1:
        return [crop]
    out = []
    for grp in groups:
        x0, x1 = min(r[0] for r in grp), max(r[1] for r in grp)
        rows = np.flatnonzero(ink[:, x0:x1].any(1))
        if not len(rows):
            continue
        pad = 5
        out.append(crop.crop((max(0, x0 - pad), max(0, rows[0] - pad), min(W, x1 + pad), min(H, rows[-1] + 1 + pad))))
    return out or [crop]


# manga-ocr redimensiona cada recorte a 224x224 sin respetar la proporción: una columna vertical
# larga se aplasta y las letras quedan ilegibles. Estas columnas se leen por trozos, cortando por
# los huecos entre letras (probado con una tira de 66x873: antes devolvía texto sin sentido).
JA_CHUNK_PX = 240   # alto máximo de cada trozo que se manda a manga-ocr
JA_COL_RATIO = 2.2  # una columna larga es al menos así de alta por cada px de ancho
JA_COL_GAP = 0.6    # hueco (× ancho de letra) que ya separa dos columnas


def _glyph_width(ink):
    """Ancho típico de una letra: la mediana de las manchas compactas."""
    n, _lab, st, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    ws = [st[i][2] for i in range(1, n) if st[i][4] >= 12 and 3 <= st[i][2] <= 0.8 * ink.shape[1]]
    return float(np.median(ws)) if ws else 0.0


def _single_column(pil_crop):
    """¿El recorte es una sola columna de texto vertical?

    Si hay un hueco vertical de más de media letra, son dos columnas: ahí no se puede cortar por
    filas (se mezclarían los textos)."""
    try:
        _crop, ink = tight_crop(pil_crop)
    except Exception:
        return False
    H, W = ink.shape
    if W < 8 or H < 8:
        return False
    gw = _glyph_width(ink)
    cols = ink.any(0)
    i = 0
    while i < W:
        if not cols[i]:
            j = i
            while j < W and not cols[j]:
                j += 1
            if 0 < i and j < W and (j - i) >= max(5, JA_COL_GAP * gw):
                return False
            i = j
        else:
            i += 1
    return True


def _vertical_chunks(pil_crop, max_px=JA_CHUNK_PX):
    """Parte una columna vertical larga en trozos que manga-ocr lea bien.

    Corta por los huecos entre letras, lo más cerca posible de `max_px`, para no partir un
    carácter. Si no hay ningún hueco, corta a la altura fija."""
    if pil_crop.height <= max_px:
        return [pil_crop]
    try:
        crop, ink = tight_crop(pil_crop)
    except Exception:
        return [pil_crop]
    H, W = ink.shape
    if H <= max_px:
        return [pil_crop]
    rows = ink.any(1)
    cuts, i = [], 0
    while i < H:
        if not rows[i]:
            j = i
            while j < H and not rows[j]:
                j += 1
            if j - i >= 2:
                cuts.append((i + j) // 2)
            i = j
        else:
            i += 1
    if not cuts:
        return [crop.crop((0, y, W, min(H, y + max_px))) for y in range(0, H, max_px)]
    out, start = [], 0
    while start < H:
        end = min(H, start + max_px)
        if end < H:
            near = [c for c in cuts if start + max_px * 0.45 <= c <= end]
            if not near:
                near = [c for c in cuts if abs(c - end) <= 60]
            if near:
                end = min(near, key=lambda c: abs(c - (start + max_px)))
        if end <= start:
            end = min(H, start + max_px)
        out.append(crop.crop((0, start, W, end)))
        start = end
    return out if len(out) > 1 else [pil_crop]


def _runs(mask1d, join=2, min_len=3):
    """Tramos seguidos con tinta en un perfil 1D: [[inicio, fin], …]."""
    runs, i = [], 0
    while i < len(mask1d):
        if mask1d[i]:
            s0 = i
            while i < len(mask1d) and mask1d[i]:
                i += 1
            runs.append([s0, i])
        i += 1
    merged = []  # juntar pedacitos (signos ¡!? o rayas finas) con el tramo vecino
    for r in runs:
        if merged and r[0] - merged[-1][1] <= join:
            merged[-1][1] = r[1]
        else:
            merged.append(r)
    return [r for r in merged if r[1] - r[0] >= min_len]


def _drop_lines(ink):
    """Quita trazos finos y largos (líneas del dibujo); las letras quedan."""
    n, lab, st, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    keep = np.ones(n, bool)
    keep[0] = False
    for i in range(1, n):
        if st[i, 4] < 3:
            keep[i] = False
            continue
        pts = np.column_stack(np.nonzero(lab == i)).astype(np.float32)
        (_, _), (a, b), _ = cv2.minAreaRect(pts)
        if max(a, b) >= 8 and min(a, b) <= 3.5 and max(a, b) > 3 * max(1.0, min(a, b)):
            keep[i] = False
    return keep[lab].astype(np.uint8)


def _stacked_parts(ink, c):
    """Partes de arriba / abajo de un grupo de columnas. Se buscan las columnas (franjas verticales de
    letras, de una letra de ancho); en un mismo globo las columnas vecinas siempre se cruzan en altura,
    así que si un grupo de columnas termina antes de que empiece otro, son dos globos uno sobre otro.
    Lo que no tiene forma de columna (dibujo) no cuenta. Devuelve [(fila0, fila1), …]."""
    H = ink.shape[0]
    if c < 10:  # puntos suspensivos o letras diminutas: no se toca
        return [(0, H)]
    k = max(3, int(0.6 * c))
    strips = cv2.morphologyEx(ink, cv2.MORPH_CLOSE, np.ones((k, 1), np.uint8))
    n, _l, st, _ = cv2.connectedComponentsWithStats(strips, connectivity=8)
    good = [i for i in range(1, n) if 0.45 * c <= st[i, 2] <= 1.4 * c and st[i, 3] >= 0.8 * c]
    cols = [(st[i, 1], st[i, 1] + st[i, 3], st[i, 0] + st[i, 2] / 2) for i in good]
    if len(cols) < 2:
        return [(0, H)]
    cols.sort()
    parts = [list(cols[0][:2])]
    for k, (t, b, mid) in enumerate(cols[1:], 1):
        # la columna más larga puede tener un hueco (una «っ» chica): lo que sigue justo debajo, en línea con ella, es la
        # misma columna y no otro globo
        tail = any(abs(mid - m) < 0.35 * c and 0 <= t - b0 < 1.5 * c for _t, b0, m in cols[:k])
        if t - parts[-1][1] > 0.5 * c and not tail:
            parts.append([t, b])
        else:
            parts[-1][1] = max(parts[-1][1], b)
    if len(parts) == 1:
        return [(0, H)]
    prof = ink.sum(1)
    cuts = [0]
    for i in range(len(parts) - 1):  # el corte va en la fila más vacía entre las dos partes
        a, b = parts[i][1], parts[i + 1][0]
        seg = prof[a:b]
        z = np.flatnonzero(seg == seg.min())
        # último tramo de filas mínimas: lo que queda en medio sigue la columna de arriba
        brk = np.flatnonzero(np.diff(z) > 1)
        run = z[brk[-1] + 1:] if len(brk) else z
        cuts.append(int(a + (run[0] + run[-1]) // 2))
    cuts.append(H)
    return [(cuts[i], cuts[i + 1]) for i in range(len(parts))]


def _drop_dupes(boxes):
    """El detector puede dar dos bloques que se pisan: una caja casi entera dentro de otra ya tomada
    sobra (si no, el mismo globo sale dos veces)."""
    out = []
    for b in sorted(boxes, key=lambda b: -b[2] * b[3]):
        x, y, w, h = b[:4]
        dup = False
        for o in out:
            iw = max(0, min(x + w, o[0] + o[2]) - max(x, o[0]))
            ih = max(0, min(y + h, o[1] + o[3]) - max(y, o[1]))
            if iw * ih >= 0.7 * w * h:
                dup = True
                break
        if not dup:
            out.append(b)
    return [b for b in boxes if b in out]  # se conserva el orden de lectura


def split_block(img, box, whole=False):
    """El detector a veces entrega en un solo bloque el texto de varios globos pegados (un globo con varias
    "ondas", una nube unida a otro globo, dos globos uno encima del otro). Para texto vertical se separa:
    - en grupos de columnas donde el contorno del globo se mete entre dos columnas, o donde el espacio
      entre columnas es mucho mayor que el normal;
    - cada grupo, en partes de arriba / abajo si hay una franja vacía de más de una letra (en un mismo
      globo las columnas empiezan juntas arriba, así que eso no pasa).
    Funciona también sin globo cerrado (globo abierto o sobre el dibujo), solo con los espacios.
    whole=True: el detector vio un solo globo alrededor de este bloque: se le cree y no se separa.
    Devuelve una lista de cajas (la misma caja si no hay que separar)."""
    import cleaner
    x, y, w, h = [int(round(float(v))) for v in box[:4]]
    H, W = img.shape[:2]
    if w < 10 or h < 10:
        return [box]
    if whole:
        return [box]
    m = cleaner._clean_bubble(img, *cleaner._norm_box((x, y, w, h), W, H), want_mask=True)
    if m is not None:
        X0, Y0, text, filled = m["X0"], m["Y0"], m["text"], m["filled"]
    else:  # sin globo cerrado: la tinta oscura dentro de la caja
        X0, Y0, filled = 0, 0, None
        text = (cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) < 140).astype(np.uint8)
    a0, b0 = max(0, x - X0 - 3), max(0, y - Y0 - 3)
    ink = text[b0:y - Y0 + h + 3, a0:x - X0 + w + 3]
    if filled is None:
        ink = _drop_lines(ink)
    runs = _runs(ink.any(0))
    if not runs:
        return [box]
    c = float(np.median([r[1] - r[0] for r in runs]))
    if filled is None:  # las columnas pueden venir unidas por el dibujo: tamaño de letra por las manchas
        n, _l, st, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
        sz = [max(st[i, 2], st[i, 3]) for i in range(1, n) if st[i, 4] >= 12]
        if sz:
            c = min(c, float(np.percentile(sz, 75)))
    if len(runs) >= 2 and c > 0.45 * h:  # las "columnas" son anchas: texto horizontal, no se toca
        return [box]
    if len(runs) == 1 and w > 1.5 * h:
        return [box]

    def edge(xx, top):  # primera / última fila del globo en esa columna
        col = np.flatnonzero(filled[:, min(filled.shape[1] - 1, max(0, a0 + int(xx)))])
        if not len(col):
            return None
        return col[0] if top else col[-1]
    groups = [[runs[-1]]]  # de derecha a izquierda
    for r in reversed(runs[:-1]):
        last = groups[-1][-1]
        gap = last[0] - r[1]
        gx = (r[1] + last[0]) / 2
        cut = gap > 1.1 * c
        if not cut and filled is not None:
            t_l, t_r, t_g = edge((r[0] + r[1]) / 2, True), edge((last[0] + last[1]) / 2, True), edge(gx, True)
            b_l, b_r, b_g = edge((r[0] + r[1]) / 2, False), edge((last[0] + last[1]) / 2, False), edge(gx, False)
            if None not in (t_l, t_r, t_g, b_l, b_r, b_g):
                notch = max(t_g - max(t_l, t_r), min(b_l, b_r) - b_g)  # cuánto se mete el contorno
                cut = notch > max(4.0, 0.35 * c)
        if cut:
            groups.append([r])
        else:
            groups[-1].append(r)
    out = []
    for g in groups:
        g0, g1 = min(r[0] for r in g), max(r[1] for r in g)
        # partes de arriba / abajo solo sin globo cerrado: dentro de un globo (nubes) el texto puede ir
        # escalonado y sigue siendo un solo texto
        stacked = _stacked_parts(ink[:, g0:g1], c) if filled is None else [(0, ink.shape[0])]
        for p0, p1 in stacked:
            sub = ink[p0:p1, g0:g1]
            rs, cs = np.flatnonzero(sub.any(1)), np.flatnonzero(sub.any(0))
            if not len(rs) or not len(cs):
                continue
            out.append((X0 + a0 + g0 + cs[0], Y0 + b0 + p0 + rs[0], cs[-1] + 1 - cs[0], rs[-1] + 1 - rs[0]))
    if len(out) <= 1:
        return [box]
    log.info("Bloque %s separado en %d globos", (x, y, w, h), len(out))
    return out


# katakana, alargues y signos, de 1 a 6 letras (sin hiragana ni kanji)
_SFX_RE = re.compile(r"[\u30a0-\u30ffー〜～・…‥っッ!！?？゛゜\s]{1,8}")


def _one_row(pil_crop):
    """¿Texto horizontal de un solo renglón? Sin franjas vacías de lado a lado (salvo el hueco dentro de una letra)."""
    try:
        _crop, ink = tight_crop(pil_crop)
    except Exception:
        return False
    runs = _runs(ink.any(1))
    return bool(runs) and all(b[0] - a[1] < 0.12 * ink.shape[0] for a, b in zip(runs, runs[1:]))


def _looks_vertical(pil_crop):
    """Un bloque ancho puede ser texto vertical de muchas columnas (un globo grande): columnas angostas
    separadas por espacios, mucho más altas que anchas."""
    try:
        _crop, ink = tight_crop(pil_crop)
    except Exception:
        return False
    H = ink.shape[0]
    runs = _runs(ink.any(0))
    if len(runs) < 3:
        return False
    wmed = float(np.median([r[1] - r[0] for r in runs]))
    return wmed < 0.35 * H


LOW_CONF = 0.18   # el detector duda (0,18–0,40) con texto blanco sobre negro, letra grande o globos chicos
# letras latinas o coreanas sobre el dibujo (sin globo, con líneas de enfoque): el detector, entrenado con manga
# japonés, a veces las ve con muy poca seguridad (0,10). Se aceptan solo si después se lee texto con palabras de verdad
VERY_LOW_CONF = 0.08
SURE_CONF = 0.40


def _real_words(text):
    """¿Parece texto de verdad? Al menos una palabra de 3 letras y casi todo letras (no «ERC :3 •»)."""
    t = re.sub(r"\s+", "", text)
    letters = sum(ch.isalpha() for ch in t)
    return bool(re.search(r"[^\W\d_]{3,}", text)) and letters >= 4 and letters >= 0.7 * max(1, len(t))


def _confident(img, boxes):
    """Los bloques seguros pasan. Los dudosos solo si no pisan a uno seguro, no son dibujo (líneas finas)
    y tienen un tamaño de texto razonable; después se leen y, si no sale texto, se descartan igual."""
    sure = [b for b in boxes if b[4] >= SURE_CONF]
    out = list(sure)
    for b in boxes:
        if b[4] >= SURE_CONF:
            continue
        x, y, w, h = [float(v) for v in b[:4]]
        if max(w, h) < 24 or min(w, h) < 10:
            continue  # garabatos diminutos
        hit = False
        for o in out:
            iw = max(0.0, min(x + w, o[0] + o[2]) - max(x, o[0]))
            ih = max(0.0, min(y + h, o[1] + o[3]) - max(y, o[1]))
            if iw * ih > 0.3 * min(w * h, o[2] * o[3]):
                hit = True
                break
        if hit or _line_art(img, b):
            continue
        out.append(b)
    n = len(out) - len(sure)
    if n:
        log.info("Detector: %d bloques dudosos aceptados", n)
    return out


def _line_art(img, box):
    """¿La caja es dibujo (pelo, rayas) y no texto? En el texto casi no hay trazos largos y finos; en el
    pelo casi todo lo son."""
    x, y, w, h = [int(round(float(v))) for v in box[:4]]
    g = cv2.cvtColor(img[max(0, y):y + h, max(0, x):x + w], cv2.COLOR_BGR2GRAY)
    if g.size == 0:
        return False
    ink = (g < 120).astype(np.uint8)
    if ink.mean() > 0.55:  # recuadro oscuro con letras claras: los trazos son lo claro (el fondo negro no es una raya)
        ink = (g > 135).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    tot = int(st[1:, 4].sum()) if n > 1 else 0
    if tot < 20:
        return False
    lin = 0
    for i in range(1, n):
        if st[i, 4] < 4:
            continue
        pts = np.column_stack(np.nonzero(lab == i)).astype(np.float32)
        (_, _), (a, b), _ = cv2.minAreaRect(pts)
        if max(a, b) > 4 * max(1.0, min(a, b)):
            lin += int(st[i, 4])
    return lin > 0.6 * tot


def reading_rtl(cfg, src):
    """Sentido de lectura de la obra (serie o capítulo): manga de derecha a izquierda; cómic, manhwa y webtoon de
    izquierda a derecha. Sin elegir: según el idioma de origen. Ordena los globos de la página y los bloques de
    texto puestos lado a lado dentro de un mismo globo."""
    r = (cfg or {}).get("reading", "")
    return r == "rtl" if r in ("rtl", "ltr") else src in ocr.RTL_LANGS


def _vl_words(t):
    return re.findall(r"[^\W_]+", t.upper())


def _read_vl(eng, img, src, rtl):
    """PaddleOCR-VL: se lee el recorte entero. Si hay bloques uno al lado del otro, se leen además por separado
    para ordenarlos según el sentido de lectura, pero solo si cada parte repite lo de la lectura entera (un trozo
    casi vacío, como el borde del globo, hace que el modelo invente texto)."""
    def one(im):
        t = ocr.clean_ocr(eng.read(im, src)).replace("\n", " ").strip()
        return re.sub("\u2764\ufe0f?", "\u2661", t)  # ❤️ (emoji, casi ninguna fuente lo tiene) → ♡
    whole = one(img)
    parts = ocr.side_blocks(img, rtl)
    if len(parts) < 2 or not whole:
        return whole
    ref = _vl_words(whole)
    got = []
    for p in parts:
        t = one(p)
        ws = _vl_words(t)
        if not ws:
            continue
        if sum(w in ref for w in ws) < 0.7 * len(ws):
            return whole  # esa parte no coincide: mejor la lectura entera
        got.append(t)
    if len(got) < 2 or sum(len(_vl_words(t)) for t in got) < 0.8 * len(ref):
        return whole
    return " ".join(got)


def read_block(pil_crop, src, cfg=None, zone=False):
    """Lee un recorte. zone=True: lo pidió «Leer zona» (en Configuración se puede usar PaddleOCR-VL solo ahí)."""
    if src == "ja":
        w, h = pil_crop.size
        if w > 1.5 * h and not _looks_vertical(pil_crop):  # texto horizontal (narración, carteles): por líneas
            if w < 6 * h and _one_row(pil_crop):  # un solo renglón corto: entero (por líneas, el trazo largo de «残» parecía un marco)
                return ocr.clean_ocr(_manga.read_block(pil_crop)).replace("\n", "")
            return ocr.clean_ocr(_manga.read(pil_crop)).replace("\n", "")
        # Una columna larga se aplasta al redimensionarse (manga-ocr usa 224x224): se lee por trozos.
        if h > JA_CHUNK_PX and _single_column(pil_crop):
            parts = [pil_crop]
        else:
            parts = column_groups(pil_crop)
        texts = []
        for p in parts:
            # poco alto para su ancho: aunque no se vea hueco (restos de trama entre medio) son varias columnas, y cortarlas
            # por filas mezclaba las letras; entero se lee bien
            if p.height > max(JA_CHUNK_PX, JA_COL_RATIO * p.width) and _single_column(p):
                texts.extend(_manga.read_block(c) for c in _vertical_chunks(p))
            else:
                texts.append(_manga.read_block(p))
        return ocr.clean_ocr("".join(texts))
    eng = ocr.text_reader(src, (cfg or {}).get("ocr_engine", "auto"), zone)
    vl = isinstance(eng, ocr.PaddleVlEngine)
    if src in ocr.CJK_LANGS:
        sep = "" if vl and src != "ko" else " "  # chino sin espacios entre renglones; coreano con espacios
        return re.sub(r"\s*\n\s*", sep, ocr.clean_ocr(eng.read(pil_crop, src))).strip()
    rtl = reading_rtl(cfg, src)
    if vl:  # el modelo de visión lee bien el recorte tal cual (rayas, trama, márgenes): sin limpiar
        return _read_vl(eng, pil_crop, src, rtl)
    scored = isinstance(eng, ocr.RapidOcrEngine)

    def run(img):  # bloques uno al lado del otro: cada uno se lee aparte (si no, el OCR mezcla sus líneas)
        parts = ocr.side_blocks(img, rtl)
        rs = [eng.read(p, src, with_score=True) for p in parts] if scored else [(eng.read(p, src), 0.0) for p in parts]
        texts = [ocr.clean_ocr(t).replace("\n", " ").strip() for t, _ in rs]
        return " ".join(t for t in texts if t), sum(q for _, q in rs)
    # el mismo recorte sin rayas de velocidad, trama ni el borde del globo (ver ocr.clean_for_ocr). Con RapidOCR se
    # leen los dos y gana la lectura más segura; el OCR de Windows no dice qué tan seguro está, así que el limpio
    # se usa solo si casi todo lo que había era dibujo (texto sobre líneas de enfoque, sin globo)
    clean, gone = ocr.clean_for_ocr(pil_crop, info=True)
    if clean is pil_crop:
        return run(pil_crop)[0]
    if not scored:
        return run(clean if gone > 0.4 else pil_crop)[0]
    a, b = run(pil_crop), run(clean)
    return b[0] if b[1] > a[1] else a[0]


# ---------- traducción ----------
def translate_texts(cfg, texts, opts, labels=None):
    """Traduce una lista de textos. Con IA: una sola solicitud. Con Google: en lote."""
    if not texts:
        return []
    if cfg.get("local_translator", "ai") == "google":
        return google_batch(texts, opts.get("source", "ja"), opts.get("target", "es"))
    return llm.translate_blocks(cfg, texts, opts, labels=labels)


def google_batch(texts, src, tgt):
    joined = "\n".join(t.replace("\n", " ") for t in texts)
    out = llm.google_translate(joined, src, tgt).split("\n")
    out = [o.strip() for o in out if o.strip()]
    if len(out) == len(texts):
        return out
    res = []  # Google juntó o partió líneas: se traduce de a una, sin apurar
    for t in texts:
        res.append(llm.google_translate(t, src, tgt))
        time.sleep(0.8)
    return res


UNREAD_CONF = 0.85  # detector seguro: si el OCR no lee nada, el texto se marca como «no se pudo leer»
_REFUSAL = re.compile(r"(?i)\b(image|picture|text)\b.*\b(blurr?y|unclear|illegible|not visible|cannot|can't|unable|no text)\b"
                      r"|\b(cannot|can't|unable to)\b.*\b(read|see|identify|recogni[sz]e)\b|^(sorry|i'm sorry|lo siento)\b")
_ANY_CJK = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u1100-\u11ff\u3130-\u318f\uff66-\uff9f]")


def _hallucinated(text, src, conf):
    """¿Lo leído no es texto de la obra? La respuesta de un modelo de visión que no ve nada («The image is too blurry
    to read…») o, en una obra en japonés, chino o coreano, algo sin ninguna letra de ese alfabeto que el detector casi
    no veía (restos del dibujo: «K - + > 1 X 1», «0 | . . . L»)."""
    if _REFUSAL.search(text):
        return True
    if src in ("ja", "zh", "zh-Hant", "ko") and not _ANY_CJK.search(text):
        return conf < UNREAD_CONF or not _real_words(text)
    return False


_KANA_HANZI = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]")  # japonés y chino, sin el hangul


def read_page(path, opts, cfg, status=lambda s: None, translate=True):
    """Devuelve [{box, kind, orig, text}] como llm.translate_page, pero detectando y leyendo en local.
    Con translate=False solo detecta y lee (para traducir varias páginas juntas)."""
    src = opts.get("source", "ja")
    if src == "auto":
        src = "ja"
    t0 = time.time()
    _detector.load(status)
    img = read_image(path)
    H, W = img.shape[:2]
    thr = LOW_CONF if src in ocr.CJK_LANGS else VERY_LOW_CONF
    boxes = _confident(img, _detector.detect(img, conf_thresh=thr))
    globos = []
    if time.time() - _bubbles.failed > 600:  # el detector nuevo manda; el anterior agrega lo que a ese se le escapó
        try:
            _bubbles.load(status)
            new, globos = _bubbles.detect(img)
            boxes = merge_detections(new, [b for b in boxes if not _line_art(img, b)])
            boxes = use_globos(img, merge_overlapping(boxes), globos)
        except Exception as e:
            _bubbles.failed = time.time()  # se reintenta en 10 minutos
            log.warning("Detector de globos no disponible (%s): se usa solo el anterior", e)
    boxes = reading_order(boxes, H, rtl=reading_rtl(cfg, src), img=img)
    log.info("Detector: %d bloques en %.1f s", len(boxes), time.time() - t0)
    if src == "ja" and not _manga.ready:
        status("Cargando manga-ocr (la primera vez descarga ~450 MB)…")
        _manga.load()
    pil = Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
    import cleaner
    items, seen, foreign = [], {}, 0  # foreign: textos en otro alfabeto que el de la obra
    boxes = [b for b in boxes if not _line_art(img, b)]  # pelo / rayas que el detector toma por texto
    if src in ocr.CJK_LANGS:  # texto vertical: separar bloques que juntan varios globos pegados
        boxes = [tuple(sb[:4]) + (b[4],) for b in boxes for sb in split_block(img, b, in_one_globo(b, globos))]
    boxes = _drop_dupes(boxes)
    n0 = len(boxes)
    boxes = [b for b in boxes if not _line_art(img, b)]
    if len(boxes) < n0:
        log.info("Descartados %d bloques que eran dibujo (líneas finas)", n0 - len(boxes))
    allb = [(x, y, w, h) for x, y, w, h, _c in boxes]
    for i, (x, y, w, h, _c) in enumerate(boxes):
        # los otros bloques sirven para separar globos pegados (cada bloque lee solo su parte)
        bt = cleaner.bubble_text(img, (x, y, w, h), others=allb[:i] + allb[i + 1:])
        if bt is not None:
            bx, by, only_text, bubble_id = bt
            if bubble_id in seen:  # otro bloque del mismo globo: ya se leyó entero
                continue
            seen[bubble_id] = True
            crop = Image.fromarray(cv2.cvtColor(only_text, cv2.COLOR_BGR2RGB))
            box = [bx, by, only_text.shape[1], only_text.shape[0]]
        else:  # texto fuera de globo
            pad = int(0.04 * max(w, h)) + 3
            crop = pil.crop((max(0, int(x) - pad), max(0, int(y) - pad),
                             min(W, int(x + w) + pad), min(H, int(y + h) + pad)))
            box = [x, y, w, h]
        text = read_block(crop, src, cfg).strip()
        if text and _hallucinated(text, src, _c):
            log.info("Descartado (no es texto del idioma de la obra): %s", text[:60])
            if bt is not None:
                seen.pop(bubble_id, None)
            text = ""
        if not text and _c >= (UNREAD_CONF if bt is not None else 0.92) and 0.01 * H < y and y + h < 0.99 * H:
            # el detector está seguro de que hay texto en un globo, pero el OCR no lo pudo leer: se marca (sin borrar
            # nada) para que se vea y se lea a mano con «Leer zona» o se escriba
            items.append({"box": [x, y, w, h], "kind": "bubble", "orig": "", "unread": True})
            continue
        if text and _c < LOW_CONF and not _real_words(text):
            if bt is not None:
                seen.pop(bubble_id, None)  # otro bloque más seguro del mismo globo todavía puede leerlo
            continue  # el detector casi no lo veía y lo leído no parece texto: era dibujo
        if text and ocr.WORD.search(text):
            kind = "bubble"
            if bt is None and src == "ja" and _SFX_RE.fullmatch(text):
                # fuera de globo, corto y solo katakana (パラララ, ドサ, ガチャ): onomatopeya
                if not opts.get("sfx"):
                    log.info("Onomatopeya omitida: %s", text)
                    continue
                kind = "sfx"
            elif src not in ocr.CJK_LANGS and (_KANA_HANZI if src == "ko" else ocr.CJK).search(text):
                # obra en inglés (u otro idioma) con japonés/chino/coreano: es una onomatopeya o el logo del
                # original (モミ… GROPE, の友先輩は 夢オチ), no diálogo. En una obra coreana el hangul es el
                # diálogo: ahí solo cuenta como «del original» el japonés o el chino
                foreign += 1
                if not opts.get("sfx"):
                    log.info("Onomatopeya o logo del original omitido: %s", text)
                    continue
                kind = "sfx"
            items.append({"box": box, "kind": kind, "orig": text, "whole": True})
    log.info("OCR de %d bloques listo en %.1f s", len(items), time.time() - t0)
    if foreign >= 2 and not any(it["orig"] for it in items if it["kind"] != "sfx"):  # todo en otro alfabeto: es el idioma elegido lo que está mal
        raise RuntimeError("El texto de esta página está en otro idioma que el elegido. Revisa «Idioma del original» y vuelve a detectar.")
    if not translate:
        return items
    todo = [it for it in items if it["orig"]]  # los «no se pudo leer» no se traducen
    trans = translate_texts(cfg, [it["orig"] for it in todo], opts) if todo else []
    for it, t in zip(todo, trans):
        it["text"] = t
    for it in items:
        it.setdefault("text", "")
    return items


def read_image(path):
    import cleaner
    return cleaner.read_image(path)
