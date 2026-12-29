"""Borrado del texto original de los globos (sin GPU, solo OpenCV)."""
import math

import cv2
import numpy as np


def read_image(path):
    # np.fromfile + imdecode funciona con rutas con tildes en Windows (cv2.imread no)
    data = np.fromfile(str(path), dtype=np.uint8)
    img = cv2.imdecode(data, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError(f"No se pudo leer la imagen: {path}")
    return img


def write_png(path, img):
    ok, buf = cv2.imencode(".png", img)
    if not ok:
        raise ValueError("No se pudo codificar PNG")
    buf.tofile(str(path))


def _norm_box(box, W, H):
    x, y, w, h = [int(round(float(v))) for v in box]
    x = max(0, min(x, W - 2))
    y = max(0, min(y, H - 2))
    w = max(2, min(w, W - x))
    h = max(2, min(h, H - y))
    return x, y, w, h


def poly_mask(poly, X0, Y0, shape, grow=0):
    """Máscara (en coordenadas de la zona que empieza en X0, Y0) del contorno que dibujó el usuario."""
    m = np.zeros(shape[:2], np.uint8)
    pts = np.array([[int(round(px - X0)), int(round(py - Y0))] for px, py in poly], np.int32)
    cv2.fillPoly(m, [pts], 1)
    if grow:
        m = cv2.dilate(m, np.ones((2 * grow + 1, 2 * grow + 1), np.uint8))
    return m


MIN_TILT = 6.0


def _poly_tilt(pts):
    """Inclinación del rectángulo más chico que encierra el contorno: (grados, centro, ancho, alto).
    Grados entre -45 y 45, positivo = girado en el sentido del reloj (en la página, con y hacia abajo);
    ancho y alto son los del rectángulo derecho (sin girar)."""
    box = cv2.boxPoints(cv2.minAreaRect(np.asarray(pts, np.float32)))
    dx, dy = box[1] - box[0]
    t = math.degrees(math.atan2(dy, dx))
    while t > 45:
        t -= 90
    while t <= -45:
        t += 90
    c = box.mean(0)
    th = math.radians(t)
    ux, vx = np.array([math.cos(th), math.sin(th)]), np.array([-math.sin(th), math.cos(th)])
    q = np.asarray(pts, np.float32) - c
    pu, pv = q @ ux, q @ vx
    return t, (float(c[0]), float(c[1])), float(pu.max() - pu.min()), float(pv.max() - pv.min())


def poly_crop(img, poly):
    """Recorte de lo que está dentro del contorno (lo de afuera se pinta del color del fondo de adentro) y
    enderezado según la inclinación del contorno. Devuelve (recorte, grados): grados = cuánto está girado
    el texto en la página (positivo = en el sentido del reloj, como el giro de los textos del editor)."""
    pts = np.array(poly, np.float32)
    x, y, w, h = cv2.boundingRect(pts)
    pad = 6
    H, W = img.shape[:2]
    X0, Y0, X1, Y1 = max(0, x - pad), max(0, y - pad), min(W, x + w + pad), min(H, y + h + pad)
    roi = img[Y0:Y1, X0:X1].copy()
    m = poly_mask(poly, X0, Y0, roi.shape)
    inner = m - cv2.erode(m, np.ones((7, 7), np.uint8))
    color = np.median(roi[inner == 1], axis=0) if inner.any() else np.array([255, 255, 255])
    roi[m == 0] = color.astype(np.uint8)
    t = _poly_tilt(pts)[0]
    if abs(t) < MIN_TILT:  # un lazo a mano nunca sale perfecto: menos que esto cuenta como derecho
        return roi, 0.0
    cx, cy = roi.shape[1] / 2, roi.shape[0] / 2
    M = cv2.getRotationMatrix2D((cx, cy), t, 1.0)  # positivo = contra el reloj: deshace la inclinación
    cos, sin = abs(M[0, 0]), abs(M[0, 1])
    nw, nh = int(roi.shape[0] * sin + roi.shape[1] * cos) + 2, int(roi.shape[0] * cos + roi.shape[1] * sin) + 2
    M[0, 2] += nw / 2 - cx
    M[1, 2] += nh / 2 - cy
    out = cv2.warpAffine(roi, M, (nw, nh), flags=cv2.INTER_CUBIC, borderValue=tuple(float(c) for c in color))
    q = cv2.transform((pts - np.float32([X0, Y0])).reshape(-1, 1, 2), M).reshape(-1, 2)
    a, b, c, d = cv2.boundingRect(q.astype(np.float32))
    out = out[max(0, b - 4):b + d + 4, max(0, a - 4):a + c + 4]
    return out, float(t)


def poly_rect(poly):
    """Caja sin girar (x, y, w, h) y grados del rectángulo girado que encierra el contorno."""
    t, (cx, cy), w, h = _poly_tilt(poly)
    return (cx - w / 2, cy - h / 2, w, h), float(t)


def clean_art(img, box, poly=None):
    """Borra letras dibujadas sobre el dibujo (onomatopeyas): siempre reconstruye el fondo, sin buscar globo."""
    H, W = img.shape[:2]
    return _clean_inpaint(img, *_norm_box(box, W, H), poly=poly)


def clean_text(img, box, others=(), poly=None, limit=None):
    """Borra el texto dentro de `box` (x, y, w, h en px).
    `limit` (x, y, w, h): la zona que marcó el usuario («Leer zona»); el globo no se extiende más allá.

    Devuelve dict con:
      patch: (x, y, imagen_bgr) o None si no había nada que borrar
      layout: (x, y, w, h) zona recomendada para escribir la traducción
      method: 'bubble' | 'inpaint'
    """
    H, W = img.shape[:2]
    x, y, w, h = _norm_box(box, W, H)
    # letras claras sobre un recuadro oscuro: primero, porque el buscador de globos blancos podría tomar el papel
    # blanco de alrededor como el globo y «borrar» el recuadro negro entero
    res = None if poly else _clean_dark(img, x, y, w, h)
    if res is None:
        res = _clean_bubble(img, x, y, w, h, others=others, poly=poly, limit=limit)
    if res is None and not poly:
        res = _clean_light(img, x, y, w, h)
    if res is None:
        res = _clean_inpaint(img, x, y, w, h, poly=poly)
    return res


def _char_height(text):
    n, _lab, st, _ = cv2.connectedComponentsWithStats(text.astype(np.uint8), connectivity=8)
    hs = st[1:, 3][st[1:, 4] >= 6] if n > 1 else []
    return float(np.median(hs)) if len(hs) else 12.0


def _smooth_fill(roi, mask, keep):
    """El color de cada píxel de mask sale del promedio de lo que lo rodea (solo los píxeles de keep): sirve para
    fondos lisos o con degradado suave, donde la reconstrucción con IA deja manchas."""
    kf = keep.astype(np.float32)
    k = 9
    while True:  # se agranda hasta alcanzar todo: en un texto muy grande el centro quedaba sin color (mancha negra)
        num = cv2.blur(roi.astype(np.float32) * kf[..., None], (k, k))
        den = cv2.blur(kf, (k, k))[..., None]
        if (den[mask == 1] > 1e-3).all() or k > 2 * max(mask.shape):
            break
        k = k * 2 + 1
    return np.clip(cv2.GaussianBlur(num / np.maximum(den, 1e-3), (0, 0), 2.0), 0, 255).astype(np.uint8)


def _erase_with_glow(roi, gray, text, region):
    """Borra las letras y el brillo o contorno que las rodea (manhwa: letra negra con halo blanco ancho). El fondo
    se estima con lo que está lejos de las letras; se tapa todo lo cercano que no se parece a ese fondo.
    Devuelve (imagen, máscara de lo tapado)."""
    D = max(5.0, 0.8 * _char_height(text))
    dist = cv2.distanceTransform((1 - text).astype(np.uint8), cv2.DIST_L2, 3)
    far = (dist > D) & (region == 1)
    if far.sum() < 30:
        far = (dist > D * 0.6) & (region == 1)
    if far.sum() >= 30:  # sin lo oscuro (borde del globo, dibujo): el fondo es lo claro que rodea a la letra
        fv = gray[far]
        far &= gray >= np.percentile(fv, 20) - 10
    if far.sum() < 30:
        return None, None
    near = (dist <= D) & (region == 1)
    bg = _smooth_fill(roi, near | (text == 1), far)
    bgg = cv2.cvtColor(bg, cv2.COLOR_BGR2GRAY).astype(np.int16)
    off = np.abs(gray.astype(np.int16) - bgg) > 4
    mask = ((text == 1) | (near & off)).astype(np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8)) & region
    mask = cv2.dilate(mask, np.ones((3, 3), np.uint8)) & region
    out = roi.copy()
    soft = cv2.GaussianBlur(mask.astype(np.float32), (0, 0), 1.0)[..., None]
    out[:] = (out * (1 - soft) + bg * soft).astype(np.uint8)
    out[mask == 1] = bg[mask == 1]
    return out, mask


def _whole_strokes(gray, mark, box):
    """Letra muy grande: el centro de un trazo grueso se parece a su alrededor y no salía marcado (quedaban trozos de
    letra o una mancha). Las manchas negras que están casi enteras dentro de la zona se toman completas si ya tienen
    algo marcado, o si están rodeadas de claro (son un trazo de letra)."""
    n, lab, st, _ = cv2.connectedComponentsWithStats((gray < 120).astype(np.uint8), connectivity=8)
    if n < 2:
        return np.zeros_like(box)
    tot = st[:, 4].astype(float)
    inb = np.bincount(lab[box == 1].ravel(), minlength=n)
    hit = np.bincount(lab[(mark == 1) & (box == 1)].ravel(), minlength=n)
    solid = (inb >= 0.85 * tot) & (tot >= 12)
    solid[0] = False
    for i in np.nonzero(solid & (hit < 0.15 * tot))[0]:
        cx, cy, cw, ch = st[i, :4]
        sl = (slice(max(0, cy - 4), cy + ch + 4), slice(max(0, cx - 4), cx + cw + 4))
        me = (lab[sl] == i).astype(np.uint8)
        rim = gray[sl][(cv2.dilate(me, np.ones((7, 7), np.uint8)) - cv2.dilate(me, np.ones((3, 3), np.uint8))) == 1]
        solid[i] = rim.size > 0 and float(np.median(rim)) > 170
    return solid[lab].astype(np.uint8)


def _long_lines(dark, box):
    """De las manchas oscuras, las que son rayas que pasan por la zona (el borde de un globo que el texto cruza, una
    línea de la viñeta): las que llegan al borde del recorte o se salen bastante de la caja del texto."""
    n, lab, st, _ = cv2.connectedComponentsWithStats(dark.astype(np.uint8), connectivity=8)
    bx0, by0, bw, bh = box
    Hh, Ww = dark.shape
    keep = np.zeros(n, bool)
    for i in range(1, n):
        x, y, w, h, a = st[i]
        out = max(bx0 - x, by0 - y, x + w - (bx0 + bw), y + h - (by0 + bh), 0)
        edge = x == 0 or y == 0 or x + w >= Ww or y + h >= Hh
        if out > 0.25 * min(bw, bh) or (edge and out > 4):
            keep[i] = True
    return keep[lab]


def _clean_light(img, x, y, w, h):
    """Letras oscuras sobre un fondo claro y parejo que no es un globo blanco limpio (globo translúcido sobre el
    dibujo, degradado, o texto fuera del globo o cruzando su borde), muchas veces con un brillo blanco alrededor
    de cada letra. Se tapan las letras y el brillo con el color de alrededor; las rayas que pasan por ahí (el borde
    del globo) se dejan. None si el fondo tiene dibujo (eso lo reconstruye la IA)."""
    H, W = img.shape[:2]
    pad = int(0.15 * max(w, h)) + 8
    X0, Y0, X1, Y1 = max(0, x - pad), max(0, y - pad), min(W, x + w + pad), min(H, y + h + pad)
    roi = img[Y0:Y1, X0:X1]
    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    k = min(51, max(9, (min(w, h) // 3) | 1))
    bgm = cv2.medianBlur(gray, k)
    box = np.zeros(gray.shape, np.uint8)
    box[y - Y0:y - Y0 + h, x - X0:x - X0 + w] = 1
    dark = (cv2.absdiff(gray, bgm) > 40) & (gray < bgm)
    dark |= _whole_strokes(gray, dark.astype(np.uint8), box) == 1
    lines = _long_lines(dark | (gray < 140), (x - X0, y - Y0, w, h))
    text = (dark & ~lines).astype(np.uint8) & box
    if text.sum() < 15:
        return None
    D = 0.8 * _char_height(text)
    dist = cv2.distanceTransform((1 - text).astype(np.uint8), cv2.DIST_L2, 3)
    nolines = cv2.dilate(lines.astype(np.uint8), np.ones((5, 5), np.uint8)) == 0
    ring = (dist > D) & (dist <= D + 10) & nolines
    rv = gray[ring]
    if len(rv) < 30 or float(rv.mean()) < 150 or float(rv.std()) > 22:
        return None
    light = cv2.dilate((gray > 140).astype(np.uint8), np.ones((3, 3), np.uint8))  # sin el dibujo oscuro de alrededor
    region = (light | cv2.dilate(text, np.ones((5, 5), np.uint8))).astype(np.uint8) & nolines.astype(np.uint8)
    out, mask = _erase_with_glow(roi, gray, text, region)
    if out is None:
        return None
    # el pedazo de borde de globo que pasaba entre las letras se borró con ellas: se vuelve a dibujar
    for curve, thick, color in _outline_gaps(lines, roi, (x - X0, y - Y0, w, h)):
        pc = curve.reshape(-1, 2)
        ok = (pc[:, 0] >= 0) & (pc[:, 1] >= 0) & (pc[:, 0] < mask.shape[1]) & (pc[:, 1] < mask.shape[0])
        # solo si ahí se borró algo (letras encima) y en la imagen original por ahí pasaba algo oscuro (el borde)
        if ok.sum() and mask[pc[ok, 1], pc[ok, 0]].mean() >= 0.5 and (cv2.erode(gray, np.ones((5, 5), np.uint8))[pc[ok, 1], pc[ok, 0]] < 140).mean() >= 0.5:
            cv2.polylines(out, [curve], False, color, thick, cv2.LINE_AA)
            cv2.polylines(mask, [curve], False, 1, thick + 2)
    return {"patch": _crop_patch(out, mask, X0, Y0), "layout": (x, y, w, h), "shape": None, "method": "light"}


def _outline_gaps(lines, roi, box):
    """Donde el texto cruza el borde del globo, ese pedazo de borde queda pegado a las letras y se borra con ellas.
    Devuelve las curvas para volver a dibujarlo: ajustadas a los pedazos de borde que se ven a cada lado, con su
    grosor y su color. [(puntos, grosor, color)]"""
    res = []
    n, lab, st, _ = cv2.connectedComponentsWithStats(lines.astype(np.uint8), connectivity=8)
    if n < 3:
        return res
    bx, by, bw, bh = box
    m = 10
    near = np.zeros(lines.shape, bool)
    near[max(0, by - m):by + bh + m, max(0, bx - m):bx + bw + m] = True
    dist = cv2.distanceTransform(lines.astype(np.uint8), cv2.DIST_L2, 3)
    pts = []
    for i in range(1, n):
        # solo rayas finas (el borde de un globo), no manchas de dibujo o fondos oscuros
        if st[i, 4] > 6 * max(st[i, 2], st[i, 3]) or float(dist[lab == i].max()) > 4:
            continue
        ys, xs = np.nonzero((lab == i) & near)
        if len(xs) >= 5:
            pts.append(np.stack([xs, ys], 1).astype(np.float32))
    if len(pts) < 2:
        return res
    thick = max(1, int(round(2 * float(np.median(dist[lines])))))
    color = tuple(int(v) for v in np.median(roi[lines], axis=0))
    lim = 0.8 * max(bw, bh)
    used = set()
    for a in range(len(pts)):
        for b in range(a + 1, len(pts)):
            if a in used or b in used:
                continue
            A, B = pts[a][:: max(1, len(pts[a]) // 400)], pts[b][:: max(1, len(pts[b]) // 400)]
            d = np.sqrt(((A[:, None, :] - B[None, :, :]) ** 2).sum(-1))
            i, j = np.unravel_index(np.argmin(d), d.shape)
            if not (3 < d[i, j] < lim):
                continue
            p, q = A[i], B[j]
            R = max(25.0, 0.6 * float(d[i, j]))
            P = np.concatenate([pts[a][np.linalg.norm(pts[a] - p, axis=1) < R],
                                pts[b][np.linalg.norm(pts[b] - q, axis=1) < R]])
            c = P.mean(0)
            _u, _s, vt = np.linalg.svd(P - c, full_matrices=False)
            ax, nv = vt[0], vt[1]
            U, V = (P - c) @ ax, (P - c) @ nv
            try:
                co = np.polyfit(U, V, 2)
            except (np.linalg.LinAlgError, ValueError):
                continue
            if float(np.sqrt(np.mean((np.polyval(co, U) - V) ** 2))) > 2.5:  # los pedazos no son una misma curva
                continue
            u0, u1 = sorted([float((p - c) @ ax), float((q - c) @ ax)])
            us = np.linspace(u0 - 1, u1 + 1, max(8, int(u1 - u0) + 1))
            curve = c + np.outer(us, ax) + np.outer(np.polyval(co, us), nv)
            res.append((curve.round().astype(np.int32).reshape(-1, 1, 2), thick, color))
            used |= {a, b}
    return res


def _clean_dark(img, x, y, w, h):
    """Letras claras sobre un recuadro o globo oscuro y liso (muy común en manhwa: negro con letras blancas y un
    brillo alrededor). Reconstruir con IA deja la sombra de las letras; aquí se pinta encima el color del recuadro,
    tapando también el brillo. None si alrededor del texto no es un fondo oscuro parejo."""
    H, W = img.shape[:2]
    pad = max(4, int(0.06 * min(w, h)))
    X0, Y0, X1, Y1 = max(0, x - pad), max(0, y - pad), min(W, x + w + pad), min(H, y + h + pad)
    roi = img[Y0:Y1, X0:X1]
    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    ring = np.ones(gray.shape, bool)
    ring[pad:-pad or None, pad:-pad or None] = False
    if ring.sum() < 20:
        return None
    rv = gray[ring]
    if (rv < 70).mean() < 0.85:  # el borde de la zona no es oscuro: no es un recuadro negro
        return None
    dark = gray < 70
    if dark.mean() < 0.45 or float(gray[dark].std()) > 18:  # poco fondo, o fondo con textura (no es liso)
        return None
    base = np.median(roi[dark], axis=0).astype(np.uint8)
    med = float(np.median(gray[dark]))
    mask = (gray > med + 22).astype(np.uint8)  # las letras y su brillo
    if mask.sum() < 10:
        return None
    grow = max(2, int(0.05 * min(w, h)))
    mask = cv2.dilate(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * grow + 1, 2 * grow + 1)))
    out = roi.copy()
    soft = cv2.GaussianBlur(mask.astype(np.float32), (0, 0), 1.2)[..., None]
    out[:] = (out * (1 - soft) + base[None, None, :] * soft).astype(np.uint8)
    out[mask == 1] = base
    return {"patch": _crop_patch(out, cv2.dilate(mask, np.ones((3, 3), np.uint8)), X0, Y0), "layout": (x, y, w, h),
            "shape": None, "method": "dark", "fg": "#ffffff"}


def _crop_patch(roi_out, mask, X0, Y0):
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        return None
    a0, a1 = xs.min(), xs.max() + 1
    b0, b1 = ys.min(), ys.max() + 1
    return (int(X0 + a0), int(Y0 + b0), roi_out[b0:b1, a0:a1].copy())


def _split_region(filled, X0, Y0, box, others):
    """Varios globos pegados forman una sola mancha blanca. Si hay otros textos (que no son parte del mismo
    bloque: eso lo decide group_items) dentro de la misma mancha, cada texto se queda con la parte de la
    mancha que tiene más cerca. Devuelve la parte de `box` (o `filled` entero si no hay otros textos)."""
    if not others:
        return filled
    rh, rw = filled.shape

    def rect(b):
        bx, by, bw, bh = [int(round(float(v))) for v in b]
        m = np.zeros_like(filled)
        m[max(0, by - Y0):max(0, by - Y0 + bh), max(0, bx - X0):max(0, bx - X0 + bw)] = 1
        return m, max(1, bw * bh)

    me, _ = rect(box)
    if not (me & filled).any():
        return filled
    dists = []
    for o in others:
        m, area = rect(o)
        if (m & filled).sum() < 0.2 * area or (m & me).sum() > 0.5 * m.sum():
            continue  # está en otro globo, o es el mismo texto
        dists.append(cv2.distanceTransform(1 - m, cv2.DIST_L2, 3))
    if not dists:
        return filled
    mine = cv2.distanceTransform(1 - me, cv2.DIST_L2, 3)
    reach = 0.45 * max(float(box[2]), float(box[3])) + 12  # una parte no se aleja mucho de su texto
    region = ((mine <= np.minimum.reduce(dists)) & (mine <= reach) & (filled == 1)).astype(np.uint8)
    # solo la parte conectada a este texto (por si el reparto deja pedacitos sueltos)
    n, lab = cv2.connectedComponents(region)
    if n > 2:
        hits = np.bincount(lab[(me & region) == 1], minlength=n)
        hits[0] = 0
        region = (lab == int(np.argmax(hits))).astype(np.uint8)
    return region if region.sum() < 0.97 * filled.sum() else filled


def _whole_columns(text, part, X0, Y0, box, others):
    """Al repartir un globo entre dos textos cuyas cajas se pisan, la línea del reparto puede pasar por encima de una letra
    («昨» quedaba mitad en cada uno). Cada columna que queda partida va entera al texto cuya caja la contiene más.
    Devuelve (lo que se suma a este texto, lo que se le quita)."""
    zero = np.zeros_like(text)
    n, _l, st, _ = cv2.connectedComponentsWithStats(text, connectivity=8)
    side = [max(st[i, 2], st[i, 3]) for i in range(1, n) if st[i, 4] >= 12]
    if not side:
        return zero, zero
    c = float(np.percentile(side, 75))
    if c < 8:
        return zero, zero
    col = cv2.morphologyEx(text, cv2.MORPH_CLOSE, np.ones((max(3, int(0.5 * c)), max(3, int(0.2 * c))), np.uint8))
    n, lab, st, _ = cv2.connectedComponentsWithStats(col, connectivity=8)
    tot = np.bincount(lab[text == 1], minlength=n)
    got = np.bincount(lab[(text == 1) & (cv2.dilate(part, np.ones((5, 5), np.uint8)) == 1)], minlength=n)  # con el margen que se le da después

    def share(b, i):  # qué parte de la columna está dentro de esa caja
        x0, y0, w0, h0 = st[i, :4]
        bx, by = float(b[0]) - X0, float(b[1]) - Y0
        iw = min(x0 + w0, bx + float(b[2])) - max(x0, bx)
        ih = min(y0 + h0, by + float(b[3])) - max(y0, by)
        return max(0.0, iw) * max(0.0, ih) / (w0 * h0)
    add, sub = zero.copy(), zero.copy()
    for i in range(1, n):
        if not 0 < got[i] < tot[i] or st[i, 2] > 1.7 * c:
            continue
        a, b = share(box, i), max((share(o, i) for o in others), default=0.0)
        if abs(a - b) < 0.1:
            a, b = got[i] / tot[i], 0.5
        (add if a > b else sub)[lab == i] = 1
    k = np.ones((7, 7), np.uint8)
    return cv2.dilate(add, k), cv2.dilate(sub, k)


def _char_size(box, text):
    n = max(1, len("".join((text or "").split())))
    bw, bh = float(box[2]), float(box[3])
    return max(6.0, min(min(bw, bh), (bw * bh / (n * 1.25)) ** 0.5))


def same_block(a, b, ta="", tb=""):
    """¿Son dos pedazos del mismo texto (columnas o líneas vecinas de un mismo globo)? Se juntan si están
    alineados y la separación entre ellos es menor que el tamaño de una letra."""
    ax1, ay1, bx1, by1 = a[0] + a[2], a[1] + a[3], b[0] + b[2], b[1] + b[3]
    gx = max(0, max(a[0], b[0]) - min(ax1, bx1))
    gy = max(0, max(a[1], b[1]) - min(ay1, by1))
    ox = max(0, min(ax1, bx1) - max(a[0], b[0])) / max(1, min(a[2], b[2]))
    oy = max(0, min(ay1, by1) - max(a[1], b[1])) / max(1, min(a[3], b[3]))
    c = min(_char_size(a, ta), _char_size(b, tb))
    if gx == 0 and gy == 0:
        return True  # se tocan o se superponen
    if gy == 0 and oy > 0.3:  # uno al lado del otro (columnas verticales)
        return gx < 0.7 * c
    if gx == 0 and ox > 0.3:  # uno encima del otro (líneas horizontales)
        return gy < 0.7 * c
    return False


def group_items(items):
    """Índices de los textos agrupados: [[i, j], [k], …] (juntos = mismo bloque de texto)."""
    parent = list(range(len(items)))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for i in range(len(items)):
        for j in range(i + 1, len(items)):
            a, b = items[i], items[j]
            if a.get("kind") == "sfx" or b.get("kind") == "sfx":
                continue
            if a.get("whole") and b.get("whole"):  # bloques completos del detector local: ya vienen separados
                continue
            if same_block(a["box"], b["box"], a.get("orig", ""), b.get("orig", "")):
                parent[root(j)] = root(i)
    groups = {}
    for i in range(len(items)):
        groups.setdefault(root(i), []).append(i)
    return list(groups.values())


def _keep_near_box(text, bx, by, w, h, gray=None):
    """Qué se borra dentro del globo: las letras, no el dibujo del globo.
    - Lo que cae sobre todo en la zona del texto se borra (salvo rayos: líneas largas y finas con el
      centro fuera de la caja).
    - Fuera de esa zona solo se borran manchas con forma de letra (del tamaño de una letra, no líneas
      finas): el detector a veces deja columnas del mismo globo fuera de su caja.
    Los globos de rayos (líneas sueltas sin borde cerrado) dejan que el blanco se escape entre las líneas
    y el globo detectado las incluye; sin esto se borraban los rayos como si fueran letras."""
    n, lab, st, _ = cv2.connectedComponentsWithStats(text, connectivity=8)
    if n < 2:
        return text
    gx, gy = int(0.15 * w) + 3, int(0.15 * h) + 3
    core = np.zeros_like(text)
    core[max(0, by - gy):by + h + gy, max(0, bx - gx):bx + w + gx] = 1
    inside = np.bincount(lab[core == 1].ravel(), minlength=n)
    area = st[:, cv2.CC_STAT_AREA]
    near = inside >= 0.5 * area
    near[0] = False
    # tamaño de letra: las manchas grandes dentro de la caja
    big = [max(st[i, 2], st[i, 3]) for i in range(1, n) if near[i] and area[i] >= 12]
    c = float(np.percentile(big, 75)) if big else 0.0

    # oscuridad de cada mancha: las letras son negras; el dibujo visto a través de un globo translúcido,
    # gris claro
    if gray is not None:
        dark = np.zeros(n)
        for i in range(1, n):
            dark[i] = np.percentile(gray[lab == i], 20)  # lo más oscuro de la mancha (trazos finos)
    else:
        dark = np.zeros(n)

    def rect(i):
        pts = np.column_stack(np.nonzero(lab == i)).astype(np.float32)
        (_, _), (rw, rh), _ = cv2.minAreaRect(pts)
        return max(rw, rh), min(rw, rh)

    def line_like(i):
        lo, sh = rect(i)
        return lo > 5 * max(1.0, sh)
    cxs = st[:, 0] + st[:, 2] / 2
    cys = st[:, 1] + st[:, 3] / 2
    in_box = (bx - 2 <= cxs) & (cxs <= bx + w + 2) & (by - 2 <= cys) & (cys <= by + h + 2)
    keep = np.zeros(n, bool)
    for i in range(1, n):
        if near[i]:
            keep[i] = bool(in_box[i]) or not line_like(i)
    if c < 8:
        return keep[lab].astype(np.uint8)

    # Fuera de la zona: solo COLUMNAS de letras (3 o más manchas negras del tamaño de una letra, una
    # debajo de otra, de una letra de ancho) que quedan al lado del texto ya tomado, en cadena. El pelo,
    # las onomatopeyas y los rayos no forman columnas así y no se tocan.
    cand = []
    for i in range(1, n):
        if near[i] or dark[i] >= 70:
            continue
        side = max(st[i, 2], st[i, 3])
        if not (0.25 * c <= side <= 1.3 * c and area[i] >= 0.06 * c * c):
            continue
        lo, sh = rect(i)
        if lo > 4 * max(1.0, sh):
            continue
        cand.append(i)
    par = {i: i for i in cand}

    def root(i):
        while par[i] != i:
            par[i] = par[par[i]]
            i = par[i]
        return i
    for ai, i in enumerate(cand):
        x0, y0, w0, h0 = st[i, :4]
        for j in cand[ai + 1:]:
            x1, y1, w1, h1 = st[j, :4]
            ox = min(x0 + w0, x1 + w1) - max(x0, x1)
            gy = max(y0, y1) - min(y0 + h0, y1 + h1)
            same_col = ox >= 0.3 * min(w0, w1) and gy <= 0.8 * c
            same_char = abs(cxs[i] - cxs[j]) <= 0.7 * c and abs(cys[i] - cys[j]) <= 0.7 * c
            if same_col or same_char:
                par[root(j)] = root(i)
    cols = {}
    for i in cand:
        cols.setdefault(root(i), []).append(i)
    colbox = []
    for mem in cols.values():
        xs0 = min(st[i, 0] for i in mem); xs1 = max(st[i, 0] + st[i, 2] for i in mem)
        ys0 = min(st[i, 1] for i in mem); ys1 = max(st[i, 1] + st[i, 3] for i in mem)
        if len(mem) >= 3 and xs1 - xs0 <= 1.6 * c and ys1 - ys0 >= 1.5 * c:
            colbox.append([xs0, ys0, xs1, ys1, mem])
    ks = [i for i in range(1, n) if keep[i]]
    if not ks:
        return keep[lab].astype(np.uint8)
    taken = [[min(st[i, 0] for i in ks), min(st[i, 1] for i in ks),
              max(st[i, 0] + st[i, 2] for i in ks), max(st[i, 1] + st[i, 3] for i in ks)]]
    added = True
    while added and colbox:
        added = False
        for cb in list(colbox):
            for t in taken:
                gx = max(cb[0], t[0]) - min(cb[2], t[2])
                oy = min(cb[3], t[3]) - max(cb[1], t[1])
                if gx <= 1.3 * c and oy >= 0.3 * min(cb[3] - cb[1], t[3] - t[1]):
                    for i in cb[4]:
                        keep[i] = True
                    taken.append(cb[:4])
                    colbox.remove(cb)
                    added = True
                    break
    # signos finos (〜, ー, ｜) pegados a una letra de esas columnas: también son texto
    k2 = int(0.6 * c) | 1
    for _ in range(3):  # en cadena: 〜〜 (el segundo se pega al primero)
        kl = (keep & ~near)[lab].astype(np.uint8)
        if not kl.any():
            break
        got = False
        for i in range(1, n):
            if keep[i] or max(st[i, 2], st[i, 3]) > 1.6 * c or area[i] < 6 or dark[i] >= 70:
                continue
            m = (lab == i).astype(np.uint8)
            if (cv2.dilate(m, np.ones((k2, k2), np.uint8)) & kl).any():
                keep[i] = got = True
        if not got:
            break
    return keep[lab].astype(np.uint8)


def _drop_rays(text, gray):
    """En un globo de rayos (o con trama en las esquinas) la caja del texto agarra puntas de los rayos y polvo de la trama.
    Lo que está fuera de la zona de las letras no es texto si es una raya inclinada, una raya cortada (sigue más allá de lo
    marcado), un grupo de rayas o polvo. «…», 〜 y el furigana se quedan."""
    n, lab, st, _ = cv2.connectedComponentsWithStats(text, connectivity=8)
    if n < 4:
        return text
    area = st[:, 4]
    side = np.maximum(st[:, 2], st[:, 3])
    dark = np.bincount(lab[gray < 90], minlength=n)
    _fn, flab, fst, _ = cv2.connectedComponentsWithStats((gray < 185).astype(np.uint8), connectivity=8)
    lo, sh, ang, cut, way, ring = np.zeros(n), np.ones(n), np.zeros(n), np.zeros(n, bool), np.zeros(n), np.zeros(n, bool)
    for i in range(1, n):
        x0, y0, w0, h0 = st[i, :4]
        me = lab[y0:y0 + h0, x0:x0 + w0] == i
        if area[i] >= 6:
            pts = np.column_stack(np.nonzero(me)[::-1]).astype(np.float32)
            (_c, (rw, rh), a) = cv2.minAreaRect(pts)
            lo[i], sh[i] = max(rw, rh), max(1.0, min(rw, rh))
            a = a if rw >= rh else a + 90
            way[i] = a % 180  # hacia dónde va la raya: 0 horizontal, 90 vertical
            cs, _ = cv2.findContours(me.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
            ring[i] = max(cv2.contourArea(q) for q in cs) > 2.2 * area[i]  # solo el contorno: ♡, ☆
            ang[i] = min(a % 90, 90 - a % 90)  # 0 = derecha (vertical u horizontal), 45 = en diagonal
        f = np.bincount(flab[y0:y0 + h0, x0:x0 + w0][me]).argmax()
        cut[i] = f > 0 and fst[f, 4] > 1.25 * area[i] + 6
    line = lo > 3.2 * sh
    ok = (area >= 12) & ~line & ~cut & (dark >= 0.25 * area)
    ok[0] = False
    if not ok.any():
        return text
    dt = cv2.distanceTransform(text, cv2.DIST_L2, 3)
    fat = np.zeros(n)
    np.maximum.at(fat, lab.ravel(), dt.ravel())  # medio grosor del trazo
    c = float(np.percentile(side[ok], 75))
    if c < 10:
        return text
    big = ok & (side >= 0.45 * c)
    thick = float(np.percentile(fat[big], 60)) if big.any() else 0.0
    thin = (side >= 0.5 * c) & (fat < 0.62 * thick)  # manojo de rayos pegados: grande como una letra, pero de trazo fino
    core = big & ~thin
    if not core.any():
        return text
    x0, y0 = st[core, 0].min(), st[core, 1].min()
    x1, y1 = (st[core, 0] + st[core, 2]).max(), (st[core, 1] + st[core, 3]).max()
    cx, cy = st[:, 0] + st[:, 2] / 2, st[:, 1] + st[:, 3] / 2
    m = 0.1 * c
    out = (cx < x0 - m) | (cx > x1 + m) | (cy < y0 - m) | (cy > y1 + m)
    many = np.zeros(n, bool)
    ls = [i for i in range(1, n) if line[i]]
    for i in ls:
        many[i] = sum(abs(cx[i] - cx[j]) < c and abs(cy[i] - cy[j]) < c
                      and abs((way[i] - way[j] + 90) % 180 - 90) < 20 for j in ls) >= 3  # paralelas («に» también son tres rayas)
    # en línea con una columna de letras (la «！» o la 〜 del final, en cadena) o al costado de una (furigana): es texto,
    # salvo que sea un manojo de rayas
    fine = ~out | core
    # una 〜 o una ー que empieza su propia columna al lado de las letras
    fine |= (line & ~cut & ~many & (side >= 0.5 * c) & (np.abs(way - 90) < 13) & (cx > x0 - 1.4 * c) & (cx < x1 + 1.4 * c)
             & (st[:, 1] > y0 - 0.5 * c) & (st[:, 1] < y1 - 0.5 * c))
    fine[0] = False
    flat = x1 - x0 > 2.5 * (y1 - y0)  # texto horizontal: se sigue también hacia los lados
    x2, y2 = st[:, 0] + st[:, 2], st[:, 1] + st[:, 3]
    left = [i for i in range(1, n) if not fine[i] and not many[i] and not (thin[i] and sh[i] > 0.45 * c and not ring[i]) and not (cut[i] and ang[i] > 12)]
    grew = True
    while grew and left:
        grew = False
        ks = np.nonzero(fine)[0]
        for i in list(left):
            gap = np.maximum(st[ks, 1] - y2[i], st[i, 1] - y2[ks])
            same = (np.abs(cx[ks] - cx[i]) < 0.55 * c) & (gap < 0.9 * c)
            beside = (side[i] < 0.6 * c) & (side[i] > 0.12 * c) & core[ks] & (st[i, 0] - x2[ks] > -0.1 * c) & (st[i, 0] - x2[ks] < 0.6 * c) & (gap < 0.25 * c)
            row = flat & (np.abs(cy[ks] - cy[i]) < 0.5 * c) & (np.maximum(st[ks, 0] - x2[i], st[i, 0] - x2[ks]) < 0.9 * c)
            if same.any() or beside.any() or row.any():
                fine[i] = grew = True
                left.remove(i)
    out &= ~fine
    bad = out & (thin | cut | (line & (ang > 12)) | many | (side < 0.09 * c) | (area < 4))
    bad[0] = False
    if bad.any():  # lo suelto y chico pegado a los rayos es de los rayos
        near = cv2.distanceTransform(1 - bad[lab].astype(np.uint8), cv2.DIST_L2, 3)
        for i in np.nonzero(out & ~bad & (side < 0.5 * c))[0]:
            bad[i] = i > 0 and near[int(cy[i]), int(cx[i])] < 0.35 * c
    return text if not bad.any() else (text * (~bad)[lab]).astype(np.uint8)


def _find_bubble(gray, thr, bx0, by0, w, h, X0, Y0, X1, Y1, W, H):
    """Zona clara que toca la caja. Devuelve (white, comp, filled), None (no es globo) o "leak" (abierta)."""
    rh, rw = gray.shape
    white = (gray >= thr).astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(white, connectivity=4)
    if n < 2:
        return None
    # la caja de la IA puede venir corrida: se cuenta en una zona algo más amplia
    gx, gy = int(0.15 * w) + 2, int(0.15 * h) + 2
    inner = lab[max(0, by0 - gy):by0 + h + gy, max(0, bx0 - gx):bx0 + w + gx]
    counts = np.bincount(inner.ravel(), minlength=n)
    counts[0] = 0
    best = int(np.argmax(counts))
    if counts[best] < 0.08 * w * h:
        return None  # la caja no está sobre una zona clara: texto sobre dibujo

    comp = (lab == best).astype(np.uint8)
    vals = gray[comp == 1]
    if np.median(vals) < 215 or vals.std() > 22:
        return None  # zona clara pero no plana (degradado, trama, halo)

    sx, sy, sw, sh = (int(v) for v in stats[best, :4])
    # un globo rodea el texto: si la zona clara es mucho más chica que la caja, es el trazo de una letra
    # blanca sobre fondo oscuro, no un globo
    if sw < 0.7 * w or sh < 0.7 * h:
        return None
    # toca el borde de la zona analizada (sin ser el borde de la página) => zona abierta
    if ((sx == 0 and X0 > 0) or (sy == 0 and Y0 > 0)
            or (sx + sw >= rw and X1 < W) or (sy + sh >= rh and Y1 < H)):
        return "leak"

    cnts, _ = cv2.findContours(comp, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    c = max(cnts, key=cv2.contourArea)
    filled = np.zeros_like(comp)
    cv2.drawContours(filled, [c], -1, 1, thickness=-1)
    # un globo real tiene un trazo oscuro alrededor
    outer = cv2.dilate(filled, np.ones((7, 7), np.uint8)) - filled
    ov = gray[outer == 1]
    dark = (ov < 130).mean() if ov.size else 0
    if dark < 0.35:
        return "leak"
    return white, comp, filled


def _solid_letters(gray, text, box):
    """De lo marcado como texto, las letras de verdad: manchas negras de cierto tamaño y, si la trama del globo es clara,
    también las chicas (… ゛ y el furigana). Los puntos de la trama y las líneas claras de un dibujo visto a través del
    globo quedan fuera. Devuelve (letras, alto de letra)."""
    n, lab, st, _ = cv2.connectedComponentsWithStats((text & (gray < 135)).astype(np.uint8), connectivity=8)
    if n < 2:
        return None, 0.0
    area = st[:, 4]
    side = np.maximum(st[1:, 2], st[1:, 3])[area[1:] >= 25]
    if not len(side):
        return None, 0.0
    c = float(np.percentile(side, 75))
    on = lab > 0
    black = np.bincount(lab[on & (gray < 70)].ravel(), minlength=n)  # cuánto de cada mancha es negro de verdad
    keep = (area >= max(12, 0.012 * c * c)) & (black >= 0.25 * area)
    keep[0] = False
    rest = on & ~keep[lab]
    small = (area >= 4) & (black >= 0.3 * area) & ~keep
    small[0] = False
    # trama oscura: sus puntos se confundirían con «…»; se nota porque hay muchísimos
    if small.sum() <= 12 + 1.2 * keep.sum():
        keep |= small
    return keep[lab].astype(np.uint8), c


def _faint_lines(gray, look, med, c):
    """¿Se ve a través del globo un dibujo de pocas líneas, finas y claras? Son trazos largos de un gris suave: el polvo del
    escaneo es corto, y los restos del borde o de otras letras son oscuros."""
    d = ((gray < med - 14) & look).astype(np.uint8)
    if d.sum() < 0.025 * look.sum() or not 185 <= float(np.median(gray[d == 1])) <= 232:
        return False
    n, _l, st, _ = cv2.connectedComponentsWithStats(cv2.morphologyEx(d, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8)), connectivity=8)
    side = np.maximum(st[1:, 2], st[1:, 3])
    return bool(len(side)) and side.max() > 1.8 * c and int((side > 0.8 * c).sum()) >= 2


def _clean_toned(img, roi, gray, safe, comp, text, box, X0, Y0):
    """Globo translúcido o con trama: pintarlo de un color borraría el dibujo de atrás. Si el fondo del globo, lejos de
    las letras, tiene detalle fino, se tapan solo las letras y se reconstruye. None si el globo es liso."""
    letters, c = _solid_letters(gray, text, box)
    if letters is None or c < 10:
        return None
    bx, by, bw, bh = box
    dist = cv2.distanceTransform((1 - letters).astype(np.uint8), cv2.DIST_L2, 3)
    zone = np.zeros_like(letters)
    m = int(0.3 * c) + 2
    zone[max(0, by - m):by + bh + m, max(0, bx - m):bx + bw + m] = 1
    inner = cv2.erode(safe, np.ones((5, 5), np.uint8)) == 1
    look = (zone == 1) & inner & (dist > max(3.0, 0.3 * c)) & (dist < 1.3 * c)  # más allá del borde blanco de las letras
    if look.sum() < 150:
        return None
    med = float(np.median(gray[comp == 1]))
    fine = np.abs(gray.astype(np.int16) - cv2.medianBlur(gray, 9).astype(np.int16)) > 14
    off = gray < med - 14
    faint = False
    if float((fine & look).sum()) / look.sum() < TONE_MIN or float((off & look).sum()) / look.sum() < TONE_MIN:
        # lejos de las letras: el JPG deja alrededor de cada una un halo gris que no es dibujo
        if not _faint_lines(gray, inner & (dist > max(5.0, 0.35 * c)), med, c):
            return None
        faint = True
        # el dibujo que se ve es claro: toda mancha con negro de verdad es letra, también el furigana y los puntos chicos
        n, lab, st, _ = cv2.connectedComponentsWithStats(((text == 1) & (gray < 170)).astype(np.uint8), connectivity=8)
        ink = np.bincount(lab[gray < 85], minlength=n) >= 3
        ink[0] = False
        letters = letters | ink[lab].astype(np.uint8)
        dist = cv2.distanceTransform((1 - letters).astype(np.uint8), cv2.DIST_L2, 3)
    g = max(3.0, 0.09 * c)
    # letras con borde blanco: alrededor no hay trama. Se tapa también ese borde, o quedaría su forma
    far = inner & (dist > 0.5 * c) & (dist < 1.3 * c)
    if far.sum() > 100:
        base = float(off[far].mean())
        lim = max(g, 0.3 * c)
        while g < lim:
            band = inner & (dist > g) & (dist <= g + 1.5)
            if band.sum() < 40 or float(off[band].mean()) >= 0.5 * base:
                break
            g += 1.0
    mask = ((dist <= g) & (cv2.dilate(safe, np.ones((3, 3), np.uint8)) == 1)).astype(np.uint8)
    out = _tone_fill(img, mask, (inner & (dist > g + 1.5)).astype(np.uint8), X0, Y0)
    if out is not None:
        return out
    out = _rebuild(img, mask, X0, Y0)
    ring = inner & (dist > max(5.0, 0.35 * c)) & (dist < 1.1 * c)
    if faint and out is not None and med >= 249 and ring.any() and float(off[ring].mean()) < 0.07:
        # alrededor de las letras el fondo es blanco: de lo reconstruido solo valen las líneas. Se quitan la sombra tenue
        # que deja la IA y el halo del JPG
        px, py, patch = out
        sub = (slice(py - Y0, py - Y0 + patch.shape[0]), slice(px - X0, px - X0 + patch.shape[1]))
        flat = (dist[sub] <= g + 4) & (safe[sub] == 1) & (cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY) > med - 26)
        patch[flat] = np.median(roi[(comp == 1) & ~off], axis=0).astype(np.uint8)
    return out


TONE_MIN = 0.045  # parte del fondo del globo con detalle fino para tratarlo como trama


def _rebuild(img, mask, X0, Y0):
    """Reconstruye lo marcado (mask es un recorte que empieza en X0, Y0) y devuelve el parche."""
    H, W = img.shape[:2]
    full = np.zeros((H, W), np.uint8)
    full[Y0:Y0 + mask.shape[0], X0:X0 + mask.shape[1]] = mask
    ys, xs = np.nonzero(full)
    if not len(xs):
        return None
    out = None
    if INPAINTER is not None:
        try:
            out = INPAINTER(img, full)
        except Exception as err:
            import logging
            logging.getLogger("traductor").warning("LaMa falló (%s); se usa el borrado simple", err)
    if out is None:
        out = cv2.inpaint(img, full * 255, 5, cv2.INPAINT_TELEA)
    a0, a1, b0, b1 = max(0, xs.min() - 3), min(W, xs.max() + 4), max(0, ys.min() - 3), min(H, ys.max() + 4)
    return int(a0), int(b0), out[b0:b1, a0:a1].copy()


def _untoned(gray, box):
    """Globo con trama de puntos densa: los puntos cortan el blanco en pedacitos y el globo parecía terminar a mitad del
    texto. Devuelve el gris con los puntos rellenados (las letras quedan), o None si alrededor del texto no hay esa trama."""
    x, y, w, h = box
    sub = gray[max(0, y):y + h, max(0, x):x + w]
    if min(sub.shape) < 40:
        return None
    _n, _l, st, _ = cv2.connectedComponentsWithStats((sub < 120).astype(np.uint8), connectivity=4)
    dots = int(((st[1:, 4] <= 16) & (np.maximum(st[1:, 2], st[1:, 3]) <= 5)).sum())
    if dots < 200 or dots < 0.008 * sub.size:
        return None
    # solo los puntos sueltos: las letras y las líneas finas (el borde del globo) no se tocan
    _n, lab, st, _ = cv2.connectedComponentsWithStats((gray < 120).astype(np.uint8), connectivity=4)
    solid = (st[:, 4] > 16) | (np.maximum(st[:, 2], st[:, 3]) > 5)
    solid[0] = False
    keep = cv2.dilate(solid[lab].astype(np.uint8), np.ones((3, 3), np.uint8)) == 1
    flat = cv2.morphologyEx(gray, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
    return np.where(keep, gray, flat)


def _tone_fill(img, mask, valid, X0, Y0):
    """Tapa lo marcado siguiendo la trama: los puntos se repiten a distancias fijas, así que cada píxel se copia de otro
    del mismo globo que cae en el mismo lugar del dibujo de puntos y con el mismo tono (sirve con degradados).
    None si el fondo no es una trama regular."""
    ys, xs = np.nonzero(valid | mask)
    if not len(xs) or valid.sum() < 1500:
        return None
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    roi = img[Y0 + y0:Y0 + y1, X0 + x0:X0 + x1]
    v, m = valid[y0:y1, x0:x1].astype(np.float32), mask[y0:y1, x0:x1] == 1
    g = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY).astype(np.float32)
    H, W = g.shape
    base = cv2.GaussianBlur(g * v, (0, 0), 4) / np.maximum(cv2.GaussianBlur(v, (0, 0), 4), 1e-3)
    d = (g - base) * v
    if float((d * d).sum() / v.sum()) < 60:  # casi liso
        return None
    R = int(min(140, max(H, W) - 1))
    sh = (cv2.getOptimalDFTSize(H + R), cv2.getOptimalDFTSize(W + R))
    F, V, E = np.fft.rfft2(d, sh), np.fft.rfft2(v, sh), np.fft.rfft2(d * d, sh)
    num, cnt = np.fft.irfft2(F * np.conj(F), sh), np.fft.irfft2(V * np.conj(V), sh)
    ea = np.fft.irfft2(E * np.conj(V), sh)
    eb = np.fft.irfft2(V * np.conj(E), sh)
    corr = np.where(cnt > 400, num / np.sqrt(np.maximum(ea * eb, 1.0)), 0)
    # hacia dónde cambia el tono: se copia de donde es parecido
    yy, xx = np.nonzero(v > 0)
    step = max(1, len(yy) // 20000)
    A = np.column_stack([yy[::step], xx[::step], np.ones(len(yy[::step]))]).astype(np.float64)
    ky, kx, _ = np.linalg.lstsq(A, base[yy[::step], xx[::step]].astype(np.float64), rcond=None)[0]
    cand = []
    for dy in range(-min(R, H - 1), min(R, H - 1) + 1):
        for dx in range(-min(R, W - 1), min(R, W - 1) + 1):
            q = corr[dy, dx]
            if q >= 0.6 and dy * dy + dx * dx >= 9:
                cand.append((abs(ky * dy + kx * dx) * 4 + 0.05 * (abs(dy) + abs(dx)) + 25 * (1 - q), dy, dx))
    if len(cand) < 8:
        return None
    cand.sort()
    out, todo, ok = roi.copy(), m.copy(), v > 0
    total = int(m.sum())
    for _cost, dy, dx in cand[:1500]:
        a0, a1, b0, b1 = max(0, -dy), min(H, H - dy), max(0, -dx), min(W, W - dx)
        t = todo[a0:a1, b0:b1] & ok[a0 + dy:a1 + dy, b0 + dx:b1 + dx]
        if t.any():
            out[a0:a1, b0:b1][t] = roi[a0 + dy:a1 + dy, b0 + dx:b1 + dx][t]
            todo[a0:a1, b0:b1][t] = False
            if not todo.any():
                break
    left = int(todo.sum())
    if left > 0.04 * total:
        return None
    if left:
        out = cv2.inpaint(np.ascontiguousarray(out), todo.astype(np.uint8) * 255, 3, cv2.INPAINT_TELEA)
    ys, xs = np.nonzero(m)
    a0, a1, b0, b1 = max(0, xs.min() - 3), min(W, xs.max() + 4), max(0, ys.min() - 3), min(H, ys.max() + 4)
    return int(X0 + x0 + a0), int(Y0 + y0 + b0), out[b0:b1, a0:a1].copy()


def _clean_bubble(img, x, y, w, h, want_mask=False, others=(), poly=None, limit=None):
    """Globo claro con borde: encuentra el globo que toca la caja y borra todo su texto.
    `others`: las otras cajas de texto de la página, para separar globos pegados."""
    H, W = img.shape[:2]
    ex = max(int(max(w, h) * 1.2), int(0.30 * max(W, H))) + 4
    X0, Y0 = max(0, x - ex), max(0, y - ex)
    X1, Y1 = min(W, x + w + ex), min(H, y + h + ex)
    roi = img[Y0:Y1, X0:X1]
    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    rh, rw = gray.shape
    bx0, by0 = x - X0, y - Y0
    # Primero con un umbral normal; si el blanco se escapa (contorno fino y claro sobre fondo blanco),
    # se prueba con uno más estricto, donde el trazo claro del globo sí cierra.
    found = None
    plain = _untoned(gray, (bx0, by0, w, h))
    if plain is not None:
        found, thr = _find_bubble(plain, 185, bx0, by0, w, h, X0, Y0, X1, Y1, W, H), 185
        if found is None or found == "leak":
            plain = None
    for thr in (185, 230) if plain is None else ():
        found = _find_bubble(gray, thr, bx0, by0, w, h, X0, Y0, X1, Y1, W, H)
        if found != "leak":
            break
    if found is None or found == "leak":
        return None
    white, comp, filled = found

    safe = cv2.erode(filled, np.ones((5, 5), np.uint8), iterations=1)
    part = _split_region(filled, X0, Y0, (x, y, w, h), others)
    if part is not filled:
        mine, lost = _whole_columns(((safe == 1) & (white == 0)).astype(np.uint8), part, X0, Y0, (x, y, w, h), others)
        part = (((part == 1) & (lost == 0)) | ((mine == 1) & (filled == 1))).astype(np.uint8)
        safe &= cv2.dilate(part, np.ones((5, 5), np.uint8))  # el texto de la parte de esta caja
        safe &= 1 - lost
        filled = part
    if limit is not None:
        # zona marcada por el usuario: una zona clara abierta (una pantalla, un panel sin borde, una línea
        # cortada por una onomatopeya) puede ser mucho más grande que el globo real; no se pasa de lo marcado
        lx, ly, lw, lh = [int(round(float(v))) for v in limit]
        lm = np.zeros_like(filled)
        lm[max(0, ly - Y0):max(0, ly - Y0 + lh), max(0, lx - X0):max(0, lx - X0 + lw)] = 1
        if poly:
            lm &= poly_mask(poly, X0, Y0, lm.shape, grow=6)
        if (filled & lm).sum() < filled.sum():
            filled = filled & lm
            n_, lab_ = cv2.connectedComponents(filled)
            if n_ > 2:  # se queda con el pedazo que toca el texto
                me = np.zeros_like(filled)
                me[max(0, y - Y0):y - Y0 + h, max(0, x - X0):x - X0 + w] = 1
                hits = np.bincount(lab_[(me & filled) == 1], minlength=n_)
                hits[0] = 0
                filled = (lab_ == int(np.argmax(hits))).astype(np.uint8) if hits.any() else filled
            if not filled.any():
                return None
            safe &= filled
    text = ((safe == 1) & (white == 0)).astype(np.uint8)
    text = _keep_near_box(text, x - X0, y - Y0, w, h, gray)
    if poly:  # contorno dibujado por el usuario: solo se borra lo de adentro
        text &= poly_mask(poly, X0, Y0, text.shape, grow=4)
    if want_mask:  # para leer: sin puntas de rayos ni polvo (al borrar no se usa: no puede quedar una letra)
        return {"X0": X0, "Y0": Y0, "text": _drop_rays(text, gray), "filled": filled}
    toned = _clean_toned(img, roi, gray, safe, comp, text, (bx0, by0, w, h), X0, Y0)
    if toned is not None:  # globo con trama o dibujo por detrás: solo se tapan las letras y se reconstruye lo de atrás
        layout, shape = (x, y, w, h), _bubble_shape(filled, X0, Y0)
        if shape is not None:
            layout = shape.pop("bbox")
            if _leaked_bubble(filled, layout, (x, y, w, h), W, H):
                layout, shape = _tight_box((x, y, w, h), W, H), None
        return {"patch": toned, "layout": layout, "shape": shape, "method": "bubble"}
    core = cv2.dilate(text, np.ones((3, 3), np.uint8), iterations=1) & safe
    near = cv2.dilate(text, np.ones((7, 7), np.uint8)) & safe & (gray < 245) & (1 - core)  # bordes claros
    # Se pinta del color del globo donde el fondo alrededor es blanco liso; donde tiene dibujo o una
    # trama clara (globo translúcido sobre un personaje, líneas por detrás de la letra) el fondo se
    # reconstruye con lo que lo rodea.
    text = core | near
    color = np.median(roi[comp == 1], axis=0)
    # restos claros del borde de la letra (antialias) que no llegan al umbral: lo pegado a la letra que no es
    # del color del globo también se tapa
    med = int(np.median(gray[comp == 1]))
    rr = int(max(2, 0.3 * _char_height(text)))
    halo = cv2.dilate(text, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * rr + 1, 2 * rr + 1)))
    text = text | (halo & safe & (np.abs(gray.astype(np.int16) - med) > 2).astype(np.uint8))
    out = roi.copy()
    out[text == 1] = color.astype(np.uint8)
    # Letra con brillo o contorno blanco ancho, o globo translúcido/degradado: un solo color deja la forma de las
    # letras dibujada. Ahí se tapan letras y brillo con el color de alrededor (ver _erase_with_glow).
    glow = (cv2.dilate(text, np.ones((5, 5), np.uint8)) & safe & (gray > float(np.median(gray[comp == 1])) + 6)).sum()
    if glow > 0.15 * max(1, int(text.sum())):
        o2, m2 = _erase_with_glow(roi, gray, text, safe & (gray > med - 40).astype(np.uint8) | text)
        if o2 is not None:
            out, text = o2, (m2 | text).astype(np.uint8)
    # se mira solo el borde inmediato de la letra: si el dibujo deja un halo blanco alrededor del texto
    # (lo normal), se pinta blanco aunque haya dibujo unos píxeles más allá
    ring = (cv2.dilate(text, np.ones((7, 7), np.uint8)) == 1) & (cv2.dilate(text, np.ones((3, 3), np.uint8)) == 0)
    bg = ((gray < 235) & ring).astype(np.float32)
    dens = cv2.blur(bg, (9, 9)) / np.maximum(cv2.blur(ring.astype(np.float32), (9, 9)), 1e-3)
    busy = cv2.dilate((dens > 0.25).astype(np.uint8), np.ones((5, 5), np.uint8)) == 1
    redo = (text == 1) & busy
    if redo.any():
        ys, xs = np.nonzero(redo)
        y0, y1 = max(0, ys.min() - 12), ys.max() + 13
        x0, x1 = max(0, xs.min() - 12), xs.max() + 13
        mk = (cv2.dilate(text[y0:y1, x0:x1], np.ones((3, 3), np.uint8)) * 255).astype(np.uint8)
        fill = cv2.inpaint(np.ascontiguousarray(roi[y0:y1, x0:x1]), mk, 5, cv2.INPAINT_TELEA)
        sub = out[y0:y1, x0:x1]
        r = redo[y0:y1, x0:x1]
        sub[r] = fill[r]

    layout, shape = (x, y, w, h), _bubble_shape(filled, X0, Y0)
    if shape is not None:
        layout = shape.pop("bbox")
        if _leaked_bubble(filled, layout, (x, y, w, h), W, H):
            layout, shape = _tight_box((x, y, w, h), W, H), None

    return {"patch": _crop_patch(out, text, X0, Y0), "layout": layout, "shape": shape,
            "method": "bubble"}


def bubble_text(img, box, others=()):
    """Si la caja está dentro de un globo, devuelve (x, y, imagen_bgr_solo_texto, id_del_globo).

    La imagen tiene el texto del globo sobre blanco, sin el borde del globo ni el dibujo de afuera."""
    H, W = img.shape[:2]
    x, y, w, h = _norm_box(box, W, H)
    m = _clean_bubble(img, x, y, w, h, want_mask=True, others=others)
    if m is None:
        return None
    ys, xs = np.nonzero(m["text"])
    if not len(xs):
        return None
    pad = 6
    a0, a1 = max(0, xs.min() - pad), xs.max() + 1 + pad
    b0, b1 = max(0, ys.min() - pad), ys.max() + 1 + pad
    X0, Y0 = m["X0"], m["Y0"]
    roi = img[Y0 + b0:Y0 + b1, X0 + a0:X0 + a1].copy()
    keep = m["text"][b0:b1, a0:a1]
    keep = cv2.dilate(keep, np.ones((3, 3), np.uint8))  # conserva el antialias de las letras
    roi[keep[:roi.shape[0], :roi.shape[1]] == 0] = 255
    fx, fy, fw, fh = cv2.boundingRect(m["filled"])
    return X0 + a0, Y0 + b0, roi, (X0 + fx, Y0 + fy, fw, fh)


def _bubble_shape(filled, X0, Y0):
    """Ancho disponible del globo fila por fila, para que cada línea use el espacio real."""
    fx, fy, fw, fh = cv2.boundingRect(filled)
    if fw < 12 or fh < 12:
        return None
    margin = max(3, int(0.06 * min(fw, fh)))
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * margin + 1, 2 * margin + 1))
    er = cv2.erode(filled, k)
    ex, ey, ew, eh = cv2.boundingRect(er)
    if ew < 8 or eh < 8:
        return None
    step = max(2, eh // 150)
    rows = []
    for yy in range(ey, ey + eh, step):
        r = er[yy, ex:ex + ew]
        idx = np.flatnonzero(np.diff(np.concatenate(([0], r, [0]))))
        if len(idx) < 2:
            rows.append(None)
            continue
        runs = idx.reshape(-1, 2)
        a, b = max(runs, key=lambda t: t[1] - t[0])
        rows.append([int(X0 + ex + a), int(X0 + ex + b)])
    return {"y": int(Y0 + ey), "step": int(step), "rows": rows,
            "bbox": (int(X0 + ex), int(Y0 + ey), int(ew), int(eh))}


# La zona clara que toca el texto a veces no es un globo: el pelo, una tablet o un panel blanco
# forman una mancha enorme que pasa los controles de _find_bubble. Cuando la caja del "globo" es
# mucho más grande que el texto, el contorno no es convexo y el texto queda descentrado, se usa una
# caja ajustada al texto (probado contra capítulos corregidos a mano: mejora 11 de 14 escapes).
LEAK_AREA = 4.0      # área de la caja del globo / área del texto
LEAK_CONV = 0.68     # convexidad mínima de un globo de verdad (área / área del contorno convexo)
LEAK_OFFSET = 0.4    # cuánto puede estar el texto descentrado (0 = centro, 1 = borde)
LEAK_EXTREME = 20.0  # área absurda: se corrige aunque el texto esté centrado
TIGHT_PAD = 0.12     # margen de la caja ajustada (× lado del texto) + 4 px


def _convexity(filled):
    cnts, _ = cv2.findContours(filled, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not cnts:
        return 0.0
    c = max(cnts, key=cv2.contourArea)
    a = cv2.contourArea(c)
    h = cv2.contourArea(cv2.convexHull(c))
    return float(a / h) if h > 0 else 0.0


def _tight_box(box, W, H, pad=TIGHT_PAD):
    """Caja del texto con un margen proporcional, dentro de la página."""
    x, y, w, h = [int(round(float(v))) for v in box]
    px, py = int(pad * w) + 4, int(pad * h) + 4
    x0, y0 = max(0, x - px), max(0, y - py)
    x1, y1 = min(W, x + w + px), min(H, y + h + py)
    return (x0, y0, max(2, x1 - x0), max(2, y1 - y0))


def _leaked_bubble(filled, layout, box, W, H):
    """¿La zona clara es un globo de verdad o un escape (pelo, tablet, panel)?"""
    x, y, w, h = box
    lw, lh = layout[2], layout[3]
    if w <= 0 or h <= 0 or lw <= 0 or lh <= 0:
        return False
    area = (lw * lh) / float(w * h)
    if area <= LEAK_AREA:
        return False
    if area <= LEAK_EXTREME:
        if _convexity(filled) >= LEAK_CONV:
            return False
        ox = abs((x + w / 2) - (layout[0] + lw / 2)) / (lw / 2 or 1)
        oy = abs((y + h / 2) - (layout[1] + lh / 2)) / (lh / 2 or 1)
        if max(ox, oy) <= LEAK_OFFSET:
            return False
    return True


# Si se asigna (por ejemplo lama.inpaint), se usa para reconstruir el dibujo en vez de cv2.inpaint.
# Firma: INPAINTER(imagen_bgr_completa, mascara_uint8_completa) -> imagen_bgr_completa
INPAINTER = None


def _clean_inpaint(img, x, y, w, h, poly=None):
    """Texto sobre dibujo: detecta trazos que contrastan y reconstruye el fondo."""
    H, W = img.shape[:2]
    pad = int(0.10 * max(w, h)) + 4
    X0, Y0 = max(0, x - pad), max(0, y - pad)
    X1, Y1 = min(W, x + w + pad), min(H, y + h + pad)
    roi = img[Y0:Y1, X0:X1]
    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    k = max(9, (min(w, h) // 3) | 1)
    k = min(k, 51)
    bg = cv2.medianBlur(gray, k)
    diff = cv2.absdiff(gray, bg)
    mask = (diff > 40).astype(np.uint8)
    if poly:  # contorno dibujado por el usuario
        box = poly_mask(poly, X0, Y0, mask.shape)
    else:
        box = np.zeros_like(mask)
        box[y - Y0:y - Y0 + h, x - X0:x - X0 + w] = 1
    mask |= _whole_strokes(gray, mask, box)
    mask = cv2.dilate(mask & box, np.ones((3, 3), np.uint8), iterations=2)
    if poly:
        mask &= poly_mask(poly, X0, Y0, mask.shape, grow=4)
    if not mask.any():
        return {"patch": None, "layout": (x, y, w, h), "shape": None, "method": "inpaint"}
    if INPAINTER is not None:
        try:
            # más margen: las onomatopeyas suelen tener un contorno blanco alrededor de la letra
            grow = max(3, int(0.06 * min(w, h)))
            big = cv2.dilate(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * grow + 1, 2 * grow + 1)))
            full = np.zeros((H, W), np.uint8)
            full[Y0:Y1, X0:X1] = big
            fixed = INPAINTER(img, full)
            ys, xs = np.nonzero(full)
            a0, a1, b0, b1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
            return {"patch": (int(a0), int(b0), fixed[b0:b1, a0:a1].copy()), "layout": (x, y, w, h),
                    "shape": None, "method": "lama"}
        except Exception as err:  # si LaMa falla, se usa el método simple
            import logging
            logging.getLogger("traductor").warning("LaMa falló (%s); se usa el borrado simple", err)
    out = cv2.inpaint(roi, mask * 255, 5, cv2.INPAINT_TELEA)
    return {"patch": _crop_patch(out, mask, X0, Y0), "layout": (x, y, w, h), "shape": None,
            "method": "inpaint"}
