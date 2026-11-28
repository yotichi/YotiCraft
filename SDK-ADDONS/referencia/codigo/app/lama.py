"""Borrado con IA: LaMa (big-lama en ONNX) reconstruye el dibujo debajo del texto."""
import hashlib
import logging
import threading
from pathlib import Path

import cv2
import httpx
import numpy as np

log = logging.getLogger("traductor")

MODELS = Path(__file__).resolve().parent.parent / "data" / "modelos"
URL = "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx"
SHA_PREFIX = "1faef5301d78db7d"
PATH = MODELS / "lama_fp32.onnx"
SIZE = 512

_s = None
_lock = threading.Lock()


def available():
    try:
        import onnxruntime  # noqa: F401
        return True
    except ImportError:
        return False


def load(status=lambda s: None):
    global _s
    with _lock:
        if _s is not None:
            return
        MODELS.mkdir(parents=True, exist_ok=True)
        if not PATH.exists():
            status("Descargando LaMa (208 MB, solo la primera vez)…")
            tmp = PATH.with_suffix(".part")
            h = hashlib.sha256()
            with httpx.stream("GET", URL, follow_redirects=True, timeout=180) as r:
                r.raise_for_status()
                with open(tmp, "wb") as f:
                    for chunk in r.iter_bytes(1 << 20):
                        f.write(chunk)
                        h.update(chunk)
            if not h.hexdigest().startswith(SHA_PREFIX):
                tmp.unlink(missing_ok=True)
                raise RuntimeError("El modelo LaMa descargado está dañado; vuelve a intentarlo.")
            tmp.replace(PATH)
        import onnxruntime as ort
        _s = ort.InferenceSession(str(PATH), providers=["CPUExecutionProvider"])
        log.info("LaMa listo")


def _run(crop_bgr, crop_mask):
    """crop_bgr y crop_mask del mismo tamaño -> imagen reconstruida (mismo tamaño)."""
    h, w = crop_mask.shape
    img = cv2.resize(crop_bgr, (SIZE, SIZE), interpolation=cv2.INTER_AREA if max(h, w) > SIZE else cv2.INTER_CUBIC)
    m = cv2.resize(crop_mask, (SIZE, SIZE), interpolation=cv2.INTER_NEAREST)
    x = cv2.cvtColor(img, cv2.COLOR_BGR2RGB).transpose(2, 0, 1)[None].astype(np.float32) / 255
    mk = (m > 0).astype(np.float32)[None, None]
    with _lock:
        out = _s.run(None, {"image": x, "mask": mk})[0][0]
    out = np.clip(out.transpose(1, 2, 0), 0, 255).astype(np.uint8)
    out = cv2.cvtColor(out, cv2.COLOR_RGB2BGR)
    return cv2.resize(out, (w, h), interpolation=cv2.INTER_AREA if max(h, w) < SIZE else cv2.INTER_CUBIC)


def inpaint(img, mask, status=lambda s: None):
    """Reconstruye las zonas marcadas en `mask` (uint8, mismo tamaño que img). Devuelve una copia de img.

    Trabaja sobre un recorte cuadrado alrededor de la máscara, con contexto suficiente para que LaMa
    entienda el dibujo, y solo reemplaza los píxeles marcados (con un borde suave)."""
    load(status)
    H, W = mask.shape
    ys, xs = np.nonzero(mask)
    if not len(xs):
        return img.copy()
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    side = int(max(x1 - x0, y1 - y0) * 2.0)
    side = max(side, 256)
    side = min(side, max(W, H))
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
    a0 = int(np.clip(cx - side // 2, 0, max(0, W - side)))
    b0 = int(np.clip(cy - side // 2, 0, max(0, H - side)))
    a1, b1 = min(W, a0 + side), min(H, b0 + side)
    crop, cm = img[b0:b1, a0:a1], mask[b0:b1, a0:a1]
    fixed = _run(crop, cm)
    # mezcla con borde suave para que no se note el corte
    soft = cv2.GaussianBlur((cm > 0).astype(np.float32), (0, 0), 1.5)
    soft = np.clip(soft * 1.5, 0, 1)[..., None]
    out = img.copy()
    out[b0:b1, a0:a1] = (fixed * soft + crop * (1 - soft)).astype(np.uint8)
    return out
