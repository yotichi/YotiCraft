"""OCR local del traductor de manga: manga-ocr (japonés) y, para los demás idiomas, el OCR de Windows
(en Windows), RapidOCR o PaddleOCR-VL (el más preciso, opcional). Solo se usa para leer los globos."""
import hashlib
import logging
import os
import re
import threading
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

log = logging.getLogger("traductor")

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
MODELS_DIR = DATA / "modelos"

CJK = re.compile(r"[぀-ヿ㐀-鿿가-힯ｦ-ﾟ]")


WORD = re.compile(r"\w", re.UNICODE)


# ---------- OCR local ----------
def prep_for_ocr(img, invert="auto"):
    """manga-ocr espera texto oscuro sobre fondo claro: invierte si hace falta y agranda texto chico."""
    g = img.convert("L")
    arr = np.asarray(g)
    do_inv = invert == "always" or (invert == "auto" and _is_light_text(arr))
    if do_inv:
        g = ImageOps.invert(g)
    if g.height < 48:
        k = 48 / g.height
        g = g.resize((max(1, int(g.width * k)), 48), Image.LANCZOS)
    g = ImageOps.expand(g, border=10, fill=255)
    return g.convert("RGB")


def _is_light_text(arr):
    """True si el texto es claro sobre fondo oscuro (lo típico de los cuadros de diálogo)."""
    # el fondo es el valor más frecuente; si es oscuro, el texto es claro
    hist = np.bincount(arr.ravel() // 16, minlength=16)
    bg = int(np.argmax(hist)) * 16 + 8
    return bg < 128


def segment_lines(img, invert="auto"):
    """Separa un cuadro de texto horizontal en líneas (manga-ocr lee bien una línea, mal un bloque).

    Devuelve una lista de imágenes PIL (texto oscuro sobre blanco), en orden de lectura.
    Si el texto parece vertical o no se pueden separar líneas, devuelve [] (se lee como bloque)."""
    import cv2
    g = np.asarray(img.convert("L"))
    if invert == "always" or (invert == "auto" and _is_light_text(g)):
        g = 255 - g
    H, W = g.shape
    if H > 1.3 * W:
        return []  # probablemente texto vertical: se lee como bloque
    _, ink = cv2.threshold(g, 0, 1, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    # quitar bordes y marcos: columnas/filas casi completamente "tinta"
    clean = ink.copy()
    clean[:, ink.mean(0) > 0.6] = 0
    clean[ink.mean(1) > 0.5, :] = 0
    # quitar líneas largas (marcos del cuadro de diálogo)
    for k in ((max(15, W // 4), 1), (1, max(15, H // 2))):
        lines = cv2.morphologyEx(clean, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, k))
        clean[lines > 0] = 0
    rows = clean.sum(1) > max(1, W * 0.002)
    segs, y = [], 0
    while y < H:
        if rows[y]:
            s = y
            while y < H and rows[y]:
                y += 1
            if y - s >= 6:
                segs.append([s, y])
        y += 1
    # juntar segmentos muy cercanos (acentos, furigana pegada)
    merged = []
    for s in segs:
        if merged and s[0] - merged[-1][1] < 3:
            merged[-1][1] = s[1]
        else:
            merged.append(s)
    # descartar franjas mucho más bajas que una línea normal (esquinas del marco, furigana, rayas)
    if len(merged) >= 2:
        med = float(np.median([t - s for s, t in merged]))
        merged = [m for m in merged if (m[1] - m[0]) >= 0.55 * med]
    out = []
    base = Image.fromarray(g)
    for s, t in merged:
        lh = t - s
        band = clean[s:t]
        cols = np.flatnonzero(band.any(0))
        if len(cols) == 0:
            continue
        # tinta repartida en muy pocas columnas a lo ancho = restos de marco, no texto
        span = cols[-1] - cols[0] + 1
        if band[:, cols[0]:cols[-1] + 1].mean() < 0.03 or len(cols) < 0.15 * span:
            continue
        pad = max(4, lh // 6)
        x0, x1 = max(0, cols[0] - pad), min(W, cols[-1] + pad + 1)
        y0, y1 = max(0, s - pad), min(H, t + pad)
        # líneas muy largas: se parten en trozos por los espacios en blanco
        pieces, start = [], x0
        max_w = lh * 10
        if x1 - x0 > max_w:
            blank = ~band[:, x0:x1].any(0)
            cut = start
            while x1 - cut > max_w:
                lo, hi = cut + int(max_w * 0.6), cut + max_w
                cand = [i + x0 for i in range(lo - x0, min(hi, x1) - x0) if blank[i]]
                nxt = cand[len(cand) // 2] if cand else hi
                pieces.append((cut, nxt))
                cut = nxt
            pieces.append((cut, x1))
        else:
            pieces = [(x0, x1)]
        crops = [base.crop((a, y0, b, y1)) for a, b in pieces if band[:, a:b].mean() > 0.01]
        if crops:
            out.append(crops)
    return out


class MangaOcrEngine:
    """manga-ocr: OCR local para japonés, especializado en manga y juegos. Corre en el procesador."""

    def __init__(self):
        self._m = None
        self._lock = threading.Lock()
        self.error = None

    @property
    def ready(self):
        return self._m is not None

    def load(self):
        with self._lock:
            if self._m is not None:
                return
            os.environ.setdefault("HF_HOME", str(MODELS_DIR))
            os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
            if os.name != "nt":
                # con arranque dual la carpeta de modelos es la misma que usa Windows: si el modelo ya está,
                # no se consulta internet (así Linux no reescribe esa carpeta)
                snap = MODELS_DIR / "hub" / "models--kha-white--manga-ocr-base" / "snapshots"
                if any(f.exists() for f in snap.glob("*/*.safetensors")) or any(f.exists() for f in snap.glob("*/*.bin")):
                    os.environ.setdefault("HF_HUB_OFFLINE", "1")
            t0 = time.time()
            try:
                from manga_ocr import MangaOcr
            except ImportError as err:
                self.error = ("Falta instalar manga-ocr. Cierra todo y vuelve a ejecutar "
                              + ("instalar.bat. " if os.name == "nt" else "instalar.sh. ") + f"({err})")
                raise RuntimeError(self.error)
            self._m = None
            try:
                # si ya está descargado, se carga del disco sin consultar internet (más rápido)
                from huggingface_hub import snapshot_download
                path = snapshot_download("kha-white/manga-ocr-base", local_files_only=True)
                self._m = MangaOcr(path)
            except Exception as err:
                log.info("Modelo de OCR no encontrado en disco (%s); se descarga…", type(err).__name__)
            if self._m is None:
                self._m = MangaOcr()
            log.info("manga-ocr listo en %.1f s", time.time() - t0)

    def read_block(self, img, invert="auto"):
        """Lee un bloque de manga entero (vertical u horizontal), sin separarlo en líneas."""
        self.load()
        with self._lock:
            return self._m(prep_for_ocr(img, invert)).strip()

    def read(self, img, invert="auto"):
        self.load()
        try:
            lines = segment_lines(img, invert)
        except Exception:
            log.exception("No se pudieron separar las líneas")
            lines = []
        with self._lock:
            if not lines:
                return self._m(prep_for_ocr(img, invert)).strip()
            texts = []
            for pieces in lines:
                t = "".join(self._m(prep_for_ocr(p, "never")).strip() for p in pieces)
                if t and WORD.search(t):
                    texts.append(t)
            return "\n".join(texts)


# ---------- OCR de Windows (incluido en Windows 10/11, muchos idiomas) ----------
WIN_LANG_PREFS = {
    "ja": ["ja"], "en": ["en-US", "en"], "zh": ["zh-Hans", "zh-CN", "zh-SG"], "ko": ["ko"],
    "zh-Hant": ["zh-Hant", "zh-TW", "zh-HK", "zh-MO"],
    "es": ["es-MX", "es-ES", "es"], "pt": ["pt-BR", "pt"], "fr": ["fr"], "de": ["de"], "it": ["it"],
    "ru": ["ru"], "nb": ["nb", "no"], "bs": ["bs-Latn", "bs"], "sr-Latn": ["sr-Latn"], "sr-Cyrl": ["sr-Cyrl"],
}
CJK_LANGS = ("ja", "zh", "zh-Hant")  # sin espacios entre palabras; manga/manhua a menudo vertical
RTL_LANGS = CJK_LANGS + ("ar",)  # viñetas que se leen de derecha a izquierda


WIN_CAPABILITY = {"ja": "ja-JP", "en": "en-US", "zh": "zh-CN", "ko": "ko-KR", "es": "es-ES", "pt": "pt-BR",
                  "fr": "fr-FR", "de": "de-DE", "it": "it-IT", "ru": "ru-RU", "zh-Hant": "zh-TW",
                  "ar": "ar-SA", "bs": "bs-LATN-BA", "bg": "bg-BG", "cs": "cs-CZ", "hr": "hr-HR", "da": "da-DK",
                  "sk": "sk-SK", "sl": "sl-SI", "fi": "fi-FI", "el": "el-GR", "hu": "hu-HU", "nl": "nl-NL",
                  "nb": "nb-NO", "pl": "pl-PL", "ro": "ro-RO", "sr-Cyrl": "sr-CYRL-RS", "sr-Latn": "sr-LATN-RS",
                  "sv": "sv-SE", "tr": "tr-TR"}


WIN_LANG_NAME = {"ja": "Japonés", "en": "Inglés", "zh": "Chino (simplificado)", "ko": "Coreano",
                 "es": "Español", "pt": "Portugués", "fr": "Francés", "de": "Alemán", "it": "Italiano",
                 "ru": "Ruso", "zh-Hant": "Chino (tradicional)", "ar": "Árabe", "bs": "Bosnio",
                 "bg": "Búlgaro", "cs": "Checo", "hr": "Croata", "da": "Danés", "sk": "Eslovaco", "sl": "Esloveno",
                 "fi": "Finés", "el": "Griego", "hu": "Húngaro", "nl": "Neerlandés", "nb": "Noruego",
                 "pl": "Polaco", "ro": "Rumano", "sr-Cyrl": "Serbio (cirílico)", "sr-Latn": "Serbio (latino)",
                 "sv": "Sueco", "tr": "Turco"}


_CJK_SPACE = re.compile(r"(?<=[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef])\s+(?=[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef])")


class WindowsOcrEngine:
    """Windows.Media.Ocr: rápido (milisegundos) y liviano. Necesita el paquete de idioma instalado en Windows."""

    def __init__(self):
        self._engines = {}
        self._lock = threading.Lock()

    @staticmethod
    def _api():
        try:
            from winrt.windows.globalization import Language
            from winrt.windows.graphics.imaging import BitmapPixelFormat, SoftwareBitmap
            from winrt.windows.media.ocr import OcrEngine
            from winrt.windows.storage.streams import DataWriter
        except ImportError as err:
            raise RuntimeError("Falta instalar el OCR de Windows (paquetes winrt). Cierra la app y vuelve a "
                               f"ejecutar instalar.bat. ({err})")
        return OcrEngine, Language, DataWriter, SoftwareBitmap, BitmapPixelFormat

    @classmethod
    def installed_tags(cls):
        OcrEngine = cls._api()[0]
        return [lang.language_tag for lang in OcrEngine.available_recognizer_languages]

    @staticmethod
    def pick_tag(tags, src):
        prefs = WIN_LANG_PREFS.get(src, [src])
        for p in prefs:  # coincidencia exacta o por prefijo, en orden de preferencia
            for t in tags:
                if t.lower() == p.lower() or t.lower().startswith(p.lower() + "-"):
                    return t
        return None

    def _engine(self, src):
        if src in self._engines:
            return self._engines[src]
        OcrEngine, Language = self._api()[:2]
        tags = self.installed_tags()
        tag = self.pick_tag(tags, src)
        if not tag:
            cap = WIN_CAPABILITY.get(src, src)
            name = WIN_LANG_NAME.get(src, src)
            raise RuntimeError(
                f"Windows no tiene el OCR de {name}. Instálalo en Configuración → Hora e idioma → "
                f"Idioma y región → Agregar un idioma → {name} (basta \"Reconocimiento óptico de caracteres\"), "
                f"o en PowerShell como administrador: Add-WindowsCapability -Online -Name "
                f"\"Language.OCR~~~{cap}~0.0.1.0\". Instalados ahora: {', '.join(tags) or 'ninguno'}")
        eng = OcrEngine.try_create_from_language(Language(tag))
        if eng is None:
            raise RuntimeError(f"No se pudo iniciar el OCR de Windows para {tag}")
        log.info("OCR de Windows listo (%s)", tag)
        self._engines[src] = eng
        return eng

    def read(self, img, src="ja", invert="auto"):
        OcrEngine, _, DataWriter, SoftwareBitmap, BitmapPixelFormat = self._api()
        with self._lock:
            eng = self._engine(src)
            g = img.convert("L")
            arr = np.asarray(g)
            if invert == "always" or (invert == "auto" and _is_light_text(arr)):
                g = ImageOps.invert(g)  # funciona mejor con texto oscuro sobre fondo claro
            # agrandar texto chico (Windows OCR falla con letras de menos de ~20 px)
            if g.height < 80:
                k = min(3.0, 80 / g.height)
                g = g.resize((int(g.width * k), int(g.height * k)), Image.LANCZOS)
            # margen blanco: con el texto pegado al borde del recorte, el OCR suele saltarse letras o líneas
            g = ImageOps.expand(g, border=max(16, int(0.25 * min(g.size))), fill=255)
            lim = int(OcrEngine.max_image_dimension or 4000)
            if max(g.size) > lim:
                k = lim / max(g.size)
                g = g.resize((int(g.width * k), int(g.height * k)), Image.LANCZOS)
            rgba = g.convert("RGBA")
            writer = DataWriter()
            writer.write_bytes(rgba.tobytes())
            bmp = SoftwareBitmap.create_copy_from_buffer(writer.detach_buffer(), BitmapPixelFormat.RGBA8,
                                                         rgba.width, rgba.height)
            result = _run_async(eng.recognize_async(bmp))
            lines = [ln.text for ln in result.lines]
        if src in CJK_LANGS:
            # Windows separa cada carácter chino/japonés con espacios: se quitan
            lines = [_CJK_SPACE.sub("", ln) for ln in lines]
        return "\n".join(ln.strip() for ln in lines if ln.strip())


# ---------- RapidOCR (Linux): modelos PP-OCRv5 en ONNX, uno por alfabeto ----------
RAPID_DIR = MODELS_DIR / "rapidocr"
RAPID_DET = "ch_PP-OCRv5_det_mobile"
RAPID_GROUP = {"zh": "ch", "zh-Hant": "ch", "ko": "korean", "en": "en", "ru": "eslav", "bg": "cyrillic",
               "sr-Cyrl": "cyrillic", "el": "el", "ar": "arabic"}
RAPID_GROUP.update({c: "latin" for c in ("es", "pt", "fr", "de", "it", "bs", "cs", "hr", "da", "sk", "sl", "fi",
                                         "hu", "nl", "nb", "pl", "ro", "sr-Latn", "sv", "tr")})
RAPID_GROUP_NAME = {"ch": "chino", "korean": "coreano", "en": "inglés", "latin": "alfabeto latino",
                    "eslav": "ruso", "cyrillic": "cirílico", "el": "griego", "arabic": "árabe"}
# letras latinas que el modelo confunde con cirílicas o griegas de la misma forma
_HOMO = {"cyr": str.maketrans("ABCEHKMOPTXYaceopxy", "АВСЕНКМОРТХУасеорху"),
         "el": str.maketrans("ABEZHIKMNOPTYX", "ΑΒΕΖΗΙΚΜΝΟΡΤΥΧ")}
_NATIVE = {"cyr": re.compile(r"[Ѐ-ӿ]"), "el": re.compile(r"[Ͱ-Ͽ]")}
_LATIN = re.compile(r"[A-Za-z]")


def _fix_homoglyphs(line, script):
    """«HAM НАДО» -> «НАМ НАДО»: si la línea es casi toda cirílica/griega, las palabras hechas solo de
    letras latinas de forma idéntica se pasan al alfabeto de la línea."""
    if len(_NATIVE[script].findall(line)) <= len(_LATIN.findall(line)):
        return line
    tab = _HOMO[script]
    keys = set(chr(k) for k in tab)

    def fix(m):
        w = m.group(0)
        return w.translate(tab) if all(ch in keys or not ch.isalpha() for ch in w) else w
    return re.sub(r"\S+", fix, line)


def _word_spans(rgb):
    """Columnas de cada palabra de una línea (texto oscuro sobre claro): se corta donde hay un hueco
    sin tinta de más de ~1/4 de la altura del texto (entre letras de una palabra el hueco es mucho menor)."""
    import cv2
    g = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    _, ink = cv2.threshold(g, 0, 1, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    rows = np.nonzero(ink.sum(1))[0]
    cols = ink.sum(0) > 0
    if not len(rows) or not cols.any():
        return []
    th = rows[-1] - rows[0] + 1
    xs = np.nonzero(cols)[0]
    spans, start, prev = [], xs[0], xs[0]
    for x in xs[1:]:
        if x - prev - 1 > 0.25 * th:
            spans.append((start, prev + 1))
            start = x
        prev = x
    spans.append((start, prev + 1))
    pad = max(2, int(0.12 * th))
    W = g.shape[1]
    return [(max(0, a - pad), min(W, b + pad)) for a, b in spans]


class RapidOcrEngine:
    """RapidOCR (PP-OCRv5): corre en el procesador con onnxruntime. Cada alfabeto tiene su modelo (8-17 MB),
    que se descarga una vez a data/modelos/rapidocr."""

    def __init__(self):
        self._engines = {}
        self._lock = threading.Lock()

    @staticmethod
    def available():
        import importlib.util
        return importlib.util.find_spec("rapidocr") is not None

    @staticmethod
    def _catalog():
        """{nombre del modelo: (url, sha256)} según la lista que trae RapidOCR."""
        import rapidocr
        import yaml
        d = yaml.safe_load((Path(rapidocr.__file__).parent / "default_models.yaml").read_text("utf-8"))
        v5 = d["onnxruntime"]["PP-OCRv5"]
        out = {}
        for kind in ("det", "rec"):
            for k, m in v5[kind].items():
                out[k] = (m["model_dir"], m.get("SHA256"))
        return out

    @staticmethod
    def files_for(src):
        g = RAPID_GROUP.get(src)
        return [RAPID_DET, f"{g}_PP-OCRv5_rec_mobile"] if g else []

    @classmethod
    def has_model(cls, src):
        fs = cls.files_for(src)
        return bool(fs) and all((RAPID_DIR / (f + ".onnx")).is_file() for f in fs)

    @classmethod
    def download(cls, src):
        """Descarga (si faltan) el detector y el modelo del alfabeto de ese idioma, comprobando su suma."""
        import httpx
        if not cls.available():
            raise RuntimeError("Falta RapidOCR: cierra el programa y vuelve a ejecutar instalar.sh")
        cat = cls._catalog()
        RAPID_DIR.mkdir(parents=True, exist_ok=True)
        for name in cls.files_for(src):
            dst = RAPID_DIR / (name + ".onnx")
            if dst.is_file():
                continue
            url, sha = cat[name]
            tmp = dst.with_suffix(".part")
            h = hashlib.sha256()
            try:
                with httpx.stream("GET", url, follow_redirects=True, timeout=httpx.Timeout(60.0, connect=20.0)) as r:
                    r.raise_for_status()
                    with open(tmp, "wb") as f:
                        for chunk in r.iter_bytes(1 << 16):
                            f.write(chunk)
                            h.update(chunk)
            except httpx.HTTPError as err:
                tmp.unlink(missing_ok=True)
                raise RuntimeError(f"No se pudo descargar el modelo ({err}). Revisa la conexión a internet.")
            if sha and h.hexdigest() != sha:
                tmp.unlink(missing_ok=True)
                raise RuntimeError("El modelo se descargó dañado; vuelve a intentarlo.")
            os.replace(tmp, dst)
            log.info("Modelo de RapidOCR descargado: %s", dst.name)

    def _engine(self, src):
        g = RAPID_GROUP.get(src)
        if g in self._engines:
            return self._engines[g]
        name = WIN_LANG_NAME.get(src, src)
        if not g:
            raise RuntimeError(f"No hay lector de texto local para {name}: usa «IA con imagen».")
        if not self.available():
            raise RuntimeError("Falta RapidOCR: cierra el programa y vuelve a ejecutar instalar.sh")
        if not self.has_model(src):
            raise RuntimeError(f"Falta el lector de texto de {name}. Descárgalo en Ayuda → Idiomas y OCR "
                               "(botón «Instalar»; se hace una vez).")
        from rapidocr import LangDet, LangRec, ModelType, OCRVersion, RapidOCR
        eng = RapidOCR(params={
            "Global.model_root_dir": str(RAPID_DIR), "Global.log_level": "warning", "Global.use_cls": False,
            "Det.ocr_version": OCRVersion.PPOCRV5, "Det.lang_type": LangDet.CH, "Det.model_type": ModelType.MOBILE,
            "Rec.ocr_version": OCRVersion.PPOCRV5, "Rec.lang_type": LangRec(g), "Rec.model_type": ModelType.MOBILE})
        log.info("RapidOCR listo (%s)", g)
        self._engines[g] = eng
        return eng

    @staticmethod
    def _rec(eng, arr, with_score=False):
        r = eng(np.ascontiguousarray(arr), use_det=False, use_cls=False, use_rec=True)
        t = (r.txts[0] if r.txts else "").strip()
        if with_score:
            return t, float(r.scores[0]) if r.txts and r.scores is not None and len(r.scores) else 0.0
        return t

    def read(self, img, src="ko", invert="auto", with_score=False):
        """Con with_score=True devuelve (texto, calidad): suma de largo × seguridad de cada línea (para elegir entre
        dos versiones del mismo recorte)."""
        q = 0.0
        with self._lock:
            eng = self._engine(src)
            g = img.convert("L")
            if invert == "always" or (invert == "auto" and _is_light_text(np.asarray(g))):
                g = ImageOps.invert(g)  # texto oscuro sobre fondo claro, como se entrenó el modelo
            if g.height < 64:  # texto chico: se agranda para que el detector lo encuentre
                k = min(3.0, 64 / max(1, g.height))
                g = g.resize((max(1, int(g.width * k)), max(1, int(g.height * k))), Image.LANCZOS)
            # margen blanco alrededor: el detector de RapidOCR necesita aire. Con 8 px, un recorte justo al texto
            # (p. ej. el de un recuadro de narración) perdía la mitad de las palabras
            g = ImageOps.expand(g, border=max(24, int(0.3 * min(g.size))), fill=255)
            arr = np.asarray(g.convert("RGB"))
            H, W = arr.shape[:2]
            det = eng(arr, use_det=True, use_cls=False, use_rec=False)
            boxes = [] if det.boxes is None else [
                (float(b[:, 0].min()), float(b[:, 1].min()), float(b[:, 0].max()), float(b[:, 1].max()))
                for b in det.boxes]
            if not boxes:
                return ("", 0.0) if with_score else ""
            tall = sum(1 for b in boxes if (b[3] - b[1]) > 1.5 * (b[2] - b[0]))
            if src in CJK_LANGS and tall * 2 > len(boxes):
                # columnas verticales: el modelo las lee girándolas; se ordenan de derecha a izquierda
                r = eng(arr, use_det=True, use_cls=False, use_rec=True)
                cols = sorted(zip(r.boxes, r.txts), key=lambda t: -float(t[0][:, 0].mean())) if r.txts else []
                return ("".join(t for _, t in cols), 0.0) if with_score else "".join(t for _, t in cols)
            # palabras -> líneas (se solapan en altura más de la mitad); cada línea se lee entera
            boxes.sort(key=lambda b: (b[1] + b[3]) / 2)
            lines = []
            for b in boxes:
                for L in lines:
                    # se compara con la primera palabra de la línea (no con la línea ya agrandada): si no, con poco
                    # interlineado la línea de abajo se pegaba a la de arriba y se leía solo un pedazo de las dos
                    s0 = L["s"]
                    ov = min(s0[3], b[3]) - max(s0[1], b[1])
                    if ov > 0.5 * min(s0[3] - s0[1], b[3] - b[1]):
                        L["b"] = [min(L["b"][0], b[0]), min(L["b"][1], b[1]), max(L["b"][2], b[2]), max(L["b"][3], b[3])]
                        break
                else:
                    lines.append({"b": list(b), "s": list(b)})
            lines.sort(key=lambda L: (L["b"][1] + L["b"][3]) / 2)
            out = []
            for L in lines:
                x0, y0, x1, y1 = L["b"]
                p = int(0.12 * (y1 - y0)) + 2
                crop = lambda a, b, c, d: arr[max(0, int(b) - p):min(H, int(d) + p), max(0, int(a) - p):min(W, int(c) + p)]
                line = crop(x0, y0, x1, y1)
                text, score = self._rec(eng, line, True)
                if src == "ko":  # el modelo coreano a veces junta las palabras de una línea
                    spans = _word_spans(line)
                    if len(spans) > 1 and text.count(" ") < len(spans) - 1:
                        # se comió espacios (pasa con el coreano): se lee palabra por palabra
                        parts = [self._rec(eng, line[:, a:b]) for a, b in spans]
                        if all(parts):
                            text = " ".join(parts)
                if text:
                    out.append((text, score))
            # restos del dibujo leídos como letras sueltas («B», «MK», «'»): líneas cortas y dudosas, cuando hay
            # otras que se leyeron con seguridad
            if len(out) > 1 and max(sc for _, sc in out) >= 0.85:
                out = [(t, sc) for t, sc in out
                       if not (sc < 0.5 or (sc < 0.8 and len(re.sub(r"[\W_]", "", t)) <= 2))]
            q = sum(len(re.sub(r"[\W_]", "", t)) * (sc - 0.6) for t, sc in out)
            out = [t for t, _ in out]
            # Una sola línea (recorte ancho y bajo, p. ej. texto blanco en un recuadro negro): el detector de RapidOCR
            # a veces la parte en pedazos y lee basura («+» por «크크큭…»). Se lee también entera y gana la mejor.
            if len(out) <= 2 and g.width >= 2.2 * g.height:
                t1, s1 = self._rec(eng, arr, True)
                q1 = len(re.sub(r"[\W_]", "", t1)) * (s1 - 0.6)
                if t1 and s1 >= 0.7 and q1 > q:
                    out, q = [t1], q1
        if src in CJK_LANGS:
            out = [_CJK_SPACE.sub("", ln) for ln in out]
        elif RAPID_GROUP.get(src) in ("eslav", "cyrillic"):
            out = [_fix_homoglyphs(ln, "cyr") for ln in out]
        elif src == "el":
            out = [_fix_homoglyphs(ln, "el") for ln in out]
        return ("\n".join(out), q) if with_score else "\n".join(out)


# ---------- PaddleOCR-VL: modelo de visión que lee cada recorte (opción «alta calidad») ----------
PVL_DIR = MODELS_DIR / "paddleocr-vl"
PVL_URL = "https://huggingface.co/PaddlePaddle/PaddleOCR-VL-1.5-GGUF/resolve/main/"
PVL_MODEL, PVL_MMPROJ = "PaddleOCR-VL-1.5.gguf", "PaddleOCR-VL-1.5-mmproj.gguf"
PVL_FILES = {  # nombre: (bytes, sha256)
    PVL_MODEL: (935768992, "299051d54faa065abc505cc39b8383ea338fd3020c775ea3e0ba514a7022328c"),
    PVL_MMPROJ: (881770496, "e7f1a72400fba517046f90d964e2fa0f4dac7781ee3b1bc5d2022f5f8cecbd87"),
}
# las compilaciones (b12648…) salen como «prerelease»; «latest» puede ser una versión sin archivos (v1.0.0)
LLAMA_RELEASES = "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=15"
LLAMA_MB = 60  # llama.cpp (llama-server) comprimido, aproximado
PVL_IDLE = 600


class PaddleVlEngine:
    """PaddleOCR-VL 1.5 (0.9B, licencia Apache-2.0): lee el texto de cada globo mejor que RapidOCR (letras de cómic,
    ♡, márgenes grandes, fondos sucios). Corre con llama.cpp: un llama-server en segundo plano, solo en 127.0.0.1.
    En Windows es la versión Vulkan, que usa la tarjeta gráfica (AMD, NVIDIA o Intel); si no puede, el procesador.
    Todo queda en data/modelos/paddleocr-vl (~1.8 GB el modelo + llama.cpp)."""

    job = {}  # descarga en curso o terminada: {"running", "step", "done", "total", "error"}
    _proc = None
    _port = None
    _lock = threading.Lock()
    _log = None
    _last = 0.0  # última lectura: tras PVL_IDLE segundos sin usarlo se cierra (libera la memoria de la tarjeta)
    _watch = None
    _job = None  # Windows: «job» que cierra llama-server si el programa se cierra de golpe

    # --- qué hay instalado ---
    @staticmethod
    def server_path():
        """El llama-server descargado (o uno puesto a mano en LLAMA_SERVER / en el PATH)."""
        import shutil
        import sys
        exe = "llama-server.exe" if sys.platform == "win32" else "llama-server"
        d = PVL_DIR / "llama"
        if d.is_dir():
            for p in sorted(d.rglob(exe)):
                return p
        env = os.environ.get("LLAMA_SERVER")
        if env and Path(env).is_file():
            return Path(env)
        w = shutil.which("llama-server")
        return Path(w) if w else None

    @staticmethod
    def has_model():
        return all((PVL_DIR / n).is_file() and (PVL_DIR / n).stat().st_size == size for n, (size, _) in PVL_FILES.items())

    @classmethod
    def available(cls):
        return cls.has_model() and cls.server_path() is not None

    @classmethod
    def missing_mb(cls):
        mb = sum(size for n, (size, _) in PVL_FILES.items()
                 if not ((PVL_DIR / n).is_file() and (PVL_DIR / n).stat().st_size == size)) / 1e6
        return round(mb + (0 if cls.server_path() else LLAMA_MB))

    @classmethod
    def status(cls):
        j = dict(cls.job)
        return {"ok": cls.available(), "model": cls.has_model(), "server": cls.server_path() is not None,
                "mb": cls.missing_mb(), "installing": bool(j.get("running")), "step": j.get("step", ""),
                "done": j.get("done", 0), "total": j.get("total", 0), "error": j.get("error"),
                "running": cls._proc is not None and cls._proc.poll() is None}

    # --- descarga ---
    @classmethod
    def start_download(cls):
        if cls.job.get("running"):
            return
        cls.job = {"running": True, "step": "Preparando…", "done": 0, "total": 0, "error": None}

        def run():
            try:
                cls._download()
                cls.job.update(step="Listo", running=False)
            except Exception as e:  # el mensaje ya viene en español
                log.warning("PaddleOCR-VL: no se pudo descargar: %s", e)
                cls.job.update(error=str(e), running=False)
        threading.Thread(target=run, daemon=True).start()

    @classmethod
    def _fetch(cls, url, dst, step, sha=None, size=None):
        import httpx
        tmp = dst.with_name(dst.name + ".part")
        h = hashlib.sha256()
        cls.job.update(step=step, done=0, total=size or 0)
        try:
            with httpx.stream("GET", url, follow_redirects=True, timeout=httpx.Timeout(60.0, connect=20.0)) as r:
                r.raise_for_status()
                total = size or int(r.headers.get("content-length") or 0)
                cls.job["total"] = total
                n = 0
                with open(tmp, "wb") as f:
                    for chunk in r.iter_bytes(1 << 20):
                        f.write(chunk)
                        h.update(chunk)
                        n += len(chunk)
                        cls.job["done"] = n
        except httpx.HTTPError as err:
            tmp.unlink(missing_ok=True)
            raise RuntimeError(f"No se pudo descargar ({_http_why(err)}). Revisa la conexión a internet y vuelve a intentarlo.")
        if sha and h.hexdigest() != sha:
            tmp.unlink(missing_ok=True)
            raise RuntimeError("El archivo se descargó dañado; vuelve a intentarlo.")
        os.replace(tmp, dst)

    @staticmethod
    def _llama_asset(assets):
        """El paquete de llama.cpp para este sistema: Windows → Vulkan (tarjeta gráfica); Linux → Vulkan si está
        la librería de Vulkan, si no el del procesador; Mac → el de su procesador."""
        import ctypes.util
        import platform
        import sys
        arch = "arm64" if platform.machine().lower() in ("arm64", "aarch64") else "x64"
        if sys.platform == "win32":
            wanted = [f"-bin-win-vulkan-{arch}.zip", f"-bin-win-cpu-{arch}.zip"]
        elif sys.platform == "darwin":
            wanted = [f"-bin-macos-{arch}.tar.gz"]
        else:
            wanted = ([f"-bin-ubuntu-vulkan-{arch}.tar.gz"] if ctypes.util.find_library("vulkan") else []) + \
                     [f"-bin-ubuntu-{arch}.tar.gz"]
        for w in wanted:
            for a in assets:
                if a.get("name", "").startswith("llama-") and a["name"].endswith(w):
                    return a
        return None

    @classmethod
    def _download(cls):
        import shutil
        import httpx
        PVL_DIR.mkdir(parents=True, exist_ok=True)
        todo = [n for n, (size, _) in PVL_FILES.items()
                if not ((PVL_DIR / n).is_file() and (PVL_DIR / n).stat().st_size == size)]
        for i, n in enumerate(todo, 1):
            size, sha = PVL_FILES[n]
            cls._fetch(PVL_URL + n, PVL_DIR / n, f"Descargando el modelo ({i} de {len(todo)})", sha, size)
            log.info("PaddleOCR-VL: descargado %s", n)
        if cls.server_path():
            return
        cls.job.update(step="Buscando la última versión de llama.cpp…", done=0, total=0)
        try:
            r = httpx.get(LLAMA_RELEASES, follow_redirects=True, timeout=30.0,
                          headers={"Accept": "application/vnd.github+json"})
            r.raise_for_status()
            rels = r.json()
        except (httpx.HTTPError, ValueError) as err:
            raise RuntimeError(f"No se pudo consultar llama.cpp en GitHub ({_http_why(err)}). Vuelve a intentarlo en un rato.")
        a = None
        for rel in rels if isinstance(rels, list) else []:  # de la más nueva a la más vieja
            if not rel.get("draft"):
                a = cls._llama_asset(rel.get("assets") or [])
                if a:
                    break
        if not a:
            raise RuntimeError("No hay una versión de llama.cpp para este sistema.")
        arc = PVL_DIR / a["name"]
        cls._fetch(a["browser_download_url"], arc, "Descargando llama.cpp", size=a.get("size"))
        cls.job.update(step="Descomprimiendo llama.cpp…", done=0, total=0)
        tmp = PVL_DIR / "llama.part"
        shutil.rmtree(tmp, ignore_errors=True)
        tmp.mkdir()
        try:
            if arc.name.endswith(".zip"):
                import zipfile
                with zipfile.ZipFile(arc) as z:
                    for m in z.namelist():  # nada fuera de la carpeta
                        if m.startswith(("/", "\\")) or ".." in Path(m).parts:
                            raise RuntimeError("El paquete de llama.cpp viene raro; no se usó.")
                    z.extractall(tmp)
            else:
                import tarfile
                with tarfile.open(arc) as t:
                    t.extractall(tmp, filter="data")
        except RuntimeError:
            shutil.rmtree(tmp, ignore_errors=True)
            raise
        except Exception as err:  # zip/tar dañado, disco lleno…
            shutil.rmtree(tmp, ignore_errors=True)
            raise RuntimeError(f"No se pudo descomprimir llama.cpp ({err}).")
        finally:
            arc.unlink(missing_ok=True)
        shutil.rmtree(PVL_DIR / "llama", ignore_errors=True)
        os.replace(tmp, PVL_DIR / "llama")
        p = cls.server_path()
        if not p:
            raise RuntimeError("El paquete de llama.cpp no trae llama-server.")
        if os.name != "nt":
            for f in p.parent.iterdir():
                if f.is_file() and not f.suffix:
                    f.chmod(f.stat().st_mode | 0o111)
        log.info("PaddleOCR-VL: llama.cpp listo en %s", p.parent)

    # --- el servidor ---
    @classmethod
    def _start(cls, gpu=True):
        import socket
        import subprocess
        import sys
        import httpx
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        args = [str(cls.server_path()), "-m", str(PVL_DIR / PVL_MODEL), "--mmproj", str(PVL_DIR / PVL_MMPROJ),
                "--host", "127.0.0.1", "--port", str(port), "--temp", "0", "-c", "4096", "-np", "1", "--no-webui"]
        args += ["-ngl", "99"] if gpu else ["-dev", "none", "-ngl", "0"]
        logf = PVL_DIR / "llama-server.log"
        cls._log = open(logf, "w", encoding="utf-8", errors="replace")
        proc = subprocess.Popen(args, stdout=cls._log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                cwd=str(cls.server_path().parent),
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0,
                                preexec_fn=_die_with_parent if sys.platform.startswith("linux") else None)
        if sys.platform == "win32":
            cls._tie_to_us(proc)
        t0 = time.time()
        while time.time() - t0 < 240:
            if proc.poll() is not None:
                break
            try:
                if httpx.get(f"http://127.0.0.1:{port}/health", timeout=2.0).status_code == 200:
                    cls._proc, cls._port = proc, port
                    log.info("PaddleOCR-VL listo en %.1f s (%s)", time.time() - t0, "tarjeta gráfica si la hay" if gpu else "solo procesador")
                    return True
            except httpx.HTTPError:
                pass
            time.sleep(0.5)
        if proc.poll() is None:
            proc.kill()
        cls._log.close()
        try:
            tail = logf.read_text("utf-8", "replace").strip().splitlines()[-3:]
        except OSError:
            tail = []
        log.warning("PaddleOCR-VL no arrancó (%s): %s", "gpu" if gpu else "cpu", " | ".join(tail))
        return False

    @classmethod
    def ensure(cls):
        cls._last = time.time()
        with cls._lock:
            if cls._watch is None:
                cls._watch = threading.Thread(target=cls._idle_watch, daemon=True)
                cls._watch.start()
            if cls._proc is not None and cls._proc.poll() is None:
                return cls._port
            if not cls.available():
                raise RuntimeError("Falta PaddleOCR-VL: descárgalo en ⚙ Configuración → «Descargar PaddleOCR-VL» "
                                   f"(~{cls.missing_mb()} MB, una sola vez).")
            if not (cls._start(gpu=True) or cls._start(gpu=False)):
                raise RuntimeError("PaddleOCR-VL no pudo arrancar. Revisa data/modelos/paddleocr-vl/llama-server.log "
                                   "o elige otro lector en ⚙ Configuración.")
            import atexit
            atexit.register(cls.stop)
            return cls._port

    @classmethod
    def _tie_to_us(cls, proc):
        """Windows: mete llama-server en un «job» que Windows cierra cuando se cierra este programa (aunque sea
        cerrando la ventana de golpe), para que no quede abierto ocupando la tarjeta gráfica."""
        try:
            import ctypes
            from ctypes import wintypes
            k32 = ctypes.WinDLL("kernel32", use_last_error=True)
            k32.CreateJobObjectW.restype = wintypes.HANDLE
            k32.OpenProcess.restype = wintypes.HANDLE
            if cls._job is None:
                class LIMIT(ctypes.Structure):
                    _fields_ = [("a", ctypes.c_int64), ("b", ctypes.c_int64), ("LimitFlags", wintypes.DWORD),
                                ("c", ctypes.c_size_t), ("d", ctypes.c_size_t), ("e", wintypes.DWORD),
                                ("f", ctypes.c_size_t), ("g", wintypes.DWORD), ("h", wintypes.DWORD)]

                class EXT(ctypes.Structure):
                    _fields_ = [("Basic", LIMIT), ("Io", ctypes.c_uint64 * 6), ("p", ctypes.c_size_t),
                                ("j", ctypes.c_size_t), ("pp", ctypes.c_size_t), ("pj", ctypes.c_size_t)]
                job = k32.CreateJobObjectW(None, None)
                info = EXT()
                info.Basic.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                if not k32.SetInformationJobObject(wintypes.HANDLE(job), 9, ctypes.byref(info), ctypes.sizeof(info)):
                    raise OSError(ctypes.get_last_error())
                cls._job = job
            h = k32.OpenProcess(0x0101, False, proc.pid)  # PROCESS_SET_QUOTA | PROCESS_TERMINATE
            ok = k32.AssignProcessToJobObject(wintypes.HANDLE(cls._job), wintypes.HANDLE(h))
            k32.CloseHandle(wintypes.HANDLE(h))
            if not ok:
                raise OSError(ctypes.get_last_error())
        except Exception as e:  # sin esto igual se cierra al salir normal (atexit)
            log.info("PaddleOCR-VL: no se pudo atar llama-server al programa (%s)", e)

    @classmethod
    def _idle_watch(cls):
        while True:
            time.sleep(30)
            if cls._proc is not None and time.time() - cls._last > PVL_IDLE and cls._lock.acquire(blocking=False):
                try:
                    if cls._proc is not None and time.time() - cls._last > PVL_IDLE:
                        log.info("PaddleOCR-VL: sin usar hace %d min, se cierra", PVL_IDLE // 60)
                        cls.stop()
                finally:
                    cls._lock.release()

    @classmethod
    def stop(cls):
        p, cls._proc = cls._proc, None
        if p is not None and p.poll() is None:
            p.terminate()
            try:
                p.wait(5)
            except Exception:
                p.kill()
        if cls._log is not None:
            cls._log.close()
            cls._log = None

    # --- leer ---
    def read(self, img, src="en", invert="auto", with_score=False):
        """Texto del recorte, una línea por renglón. with_score: (texto, puntaje) como RapidOCR."""
        import base64
        import io
        import httpx
        port = self.ensure()
        im = img.convert("RGB")
        w, h = im.size
        if min(w, h) < 32:  # el modelo trabaja con trozos de 28 px: un recorte muy chico se agranda
            k = 32 / max(1, min(w, h))
            im = im.resize((max(1, round(w * k)), max(1, round(h * k))), Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, "PNG")
        url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
        body = {"messages": [{"role": "user", "content": [{"type": "image_url", "image_url": {"url": url}},
                                                           {"type": "text", "text": "OCR:"}]}],
                "temperature": 0, "max_tokens": 400, "cache_prompt": False}
        try:
            r = httpx.post(f"http://127.0.0.1:{port}/v1/chat/completions", json=body, timeout=180.0)
            r.raise_for_status()
            t = r.json()["choices"][0]["message"]["content"] or ""
        except (httpx.HTTPError, KeyError, ValueError) as err:
            p = PaddleVlEngine._proc
            if p is not None and p.poll() is not None:
                PaddleVlEngine._proc = None  # se cerró: la próxima lectura lo vuelve a abrir
            raise RuntimeError(f"PaddleOCR-VL no respondió ({_http_why(err)}).")
        PaddleVlEngine._last = time.time()
        t = _drop_loops(t.strip())
        return (t, float(len(t))) if with_score else t


def _die_with_parent():
    """Linux: llama-server se cierra solo si este programa muere (PR_SET_PDEATHSIG)."""
    try:
        import ctypes
        import signal
        ctypes.CDLL("libc.so.6").prctl(1, signal.SIGTERM)
    except Exception:
        pass


def _http_why(err):
    """Motivo corto de un error de red (sin la URL entera)."""
    r = getattr(err, "response", None)
    if r is not None:
        return f"error {r.status_code}"
    return type(err).__name__ if not str(err) else str(err).splitlines()[0][:120]


def _drop_loops(t):
    """Los modelos de visión a veces repiten un renglón sin parar: se deja una sola vez."""
    out = []
    for ln in (x.strip() for x in t.splitlines()):
        if ln and not (len(out) >= 1 and ln == out[-1]):
            out.append(ln)
    return "\n".join(out)


def text_engine():
    """El lector de texto de este sistema para los idiomas que no son japonés."""
    import sys
    return WindowsOcrEngine() if sys.platform == "win32" else RapidOcrEngine()


_READERS = {}


def text_reader(src, pref="auto", zone=False):
    """El lector para un idioma que no es japonés, según Configuración:
    «paddlevl» = PaddleOCR-VL (el más preciso) siempre; «paddlevl_zone» = PaddleOCR-VL solo en «Leer zona»
    (zone=True) y lo de «auto» al detectar la página; «rapid» = RapidOCR; «windows» = el OCR de Windows;
    «auto» = RapidOCR si ya está su modelo para ese idioma; si no, el de Windows. En Linux no hay OCR de Windows."""
    import sys
    if pref == "paddlevl" or (pref == "paddlevl_zone" and zone):
        if "pvl" not in _READERS:
            _READERS["pvl"] = PaddleVlEngine()
        return _READERS["pvl"]
    if sys.platform == "win32" and (pref == "windows" or (pref != "rapid" and not (
            RapidOcrEngine.available() and RapidOcrEngine.has_model(src)))):
        if "win" not in _READERS:
            _READERS["win"] = WindowsOcrEngine()
        return _READERS["win"]
    if "rapid" not in _READERS:
        _READERS["rapid"] = RapidOcrEngine()
    return _READERS["rapid"]


def _runs(mask):
    """Tramos seguidos de True: [(desde, hasta), …]."""
    out, i, n = [], 0, len(mask)
    while i < n:
        if mask[i]:
            j = i
            while j < n and mask[j]:
                j += 1
            out.append((i, j))
            i = j
        else:
            i += 1
    return out


def clean_for_ocr(img, info=False):
    """Deja en el recorte solo lo que parece letra: quita las rayas finas y largas (líneas de velocidad o de
    enfoque, el borde del globo, subrayados del dibujo), los puntitos de la trama y las manchas grandes. Sin esto,
    un texto sobre líneas de enfoque salía como «IT FEELS 30 GOOD. 5 / \\». Devuelve el recorte limpio (con
    info=True, también qué parte de la tinta se quitó: 0 = nada, 0,7 = casi todo era dibujo)."""
    if info:
        return _clean_for_ocr(img)
    return _clean_for_ocr(img)[0]


def _clean_for_ocr(img):
    import cv2
    g = np.asarray(img.convert("L"))
    H, W = g.shape
    if H < 12 or W < 12:
        return img, 0.0
    gi = 255 - g if _is_light_text(g) else g
    _, ink = cv2.threshold(gi, 0, 1, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    ink = ink.astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    if n < 3:
        return img, 0.0
    # alto de una letra: la mediana de las manchas «compactas» (ni rayas ni puntitos), pesada por su tinta: así
    # mandan las letras y no los trocitos de trama o de líneas punteadas, que son muchos pero chicos
    comp = [i for i in range(1, n)
            if st[i][4] >= 12 and st[i][3] < 0.95 * H and st[i][4] >= 0.2 * st[i][2] * st[i][3]
            and max(st[i][2], st[i][3]) <= 4 * min(st[i][2], st[i][3])]
    if len(comp) < 2:
        return img, 0.0

    def wmed(vals, ws):
        o = np.argsort(vals)
        c = np.cumsum(np.asarray(ws, float)[o])
        return float(np.asarray(vals, float)[o][np.searchsorted(c, c[-1] / 2)])
    lh = wmed([st[i][3] for i in comp], [st[i][4] for i in comp])
    dt = cv2.distanceTransform(ink, cv2.DIST_L2, 3)
    sw = wmed([2 * float(dt[lab == i].max()) for i in comp], [st[i][4] for i in comp])  # grosor del trazo
    ker = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (max(3, int(round(0.6 * sw))),) * 2)
    keep = np.zeros(n, bool)
    rescued = np.zeros((H, W), np.uint8)  # letras rescatadas de una raya que las tocaba
    for i in range(1, n):
        x, y, w, h, a = st[i]
        if a < (0.12 * lh) ** 2:  # trama
            continue
        if max(w, h) > 2.2 * lh:  # rayas, bordes, dibujos grandes… o letras pegadas a ellos
            sub = (lab[y:y + h, x:x + w] == i).astype(np.uint8)
            (_, _), (ra, rb), _ = cv2.minAreaRect(cv2.findNonZero(sub))
            if min(ra, rb) < 0.4 * lh:
                continue  # una raya sola (recta o en diagonal) o un pedazo del borde del globo
            # algo largo pero grueso: letras pegadas entre sí («UGHH»), o letras tocadas por una raya (una línea de
            # enfoque bajo «SO GOOD»). Se borra solo lo más fino que el trazo de las letras y quedan las letras
            core = cv2.morphologyEx(sub, cv2.MORPH_OPEN, ker)
            got = False
            if core.any():
                part = cv2.dilate(core, ker) & sub
                m2, l2, s2, _ = cv2.connectedComponentsWithStats(part, connectivity=8)
                for j in range(1, m2):
                    if 0.55 * lh <= s2[j][3] <= 1.7 * lh and s2[j][4] >= 0.15 * s2[j][2] * s2[j][3]:
                        rescued[y:y + h, x:x + w][l2 == j] = 1
                        got = True
            if not got and core.any():
                keep[i] = True  # no se pudo separar (la raya es tan gruesa como las letras): mejor dejarlo entero
            continue
        keep[i] = True
    if keep[1:].all() and not rescued.any():
        return img, 0.0  # no había nada que quitar
    m = (keep[lab] | (rescued > 0)).astype(np.uint8)
    # el texto es un grupo de letras juntas: lo que queda suelto lejos de él (montoncitos de rayas en las
    # esquinas, pedazos del dibujo) también se va. Se juntan las manchas cercanas (misma línea o la de abajo)
    m3, l3, s3, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
    big = [i for i in range(1, m3) if s3[i][3] >= 0.45 * lh]  # letras (los puntitos y signos no forman grupo)
    if len(big) > 1:
        par = {i: i for i in big}

        def root(i):
            while par[i] != i:
                par[i] = par[par[i]]
                i = par[i]
            return i
        ex, ey = 0.9 * lh, 0.6 * lh
        for k1, i in enumerate(big):
            xi, yi, wi, hi = s3[i][:4]
            for j in big[k1 + 1:]:
                xj, yj, wj, hj = s3[j][:4]
                if xi - ex < xj + wj and xj - ex < xi + wi and yi - ey < yj + hj and yj - ey < yi + hi:
                    par[root(i)] = root(j)
        tot = {}
        for i in big:
            tot[root(i)] = tot.get(root(i), 0) + int(s3[i][4])
        best = max(tot.values())
        good = [i for i in big if tot[root(i)] >= 0.3 * best]
        zone = np.zeros((H, W), np.uint8)  # alrededor de las letras que quedan: ahí sí van los signos chicos
        for i in good:
            x, y, w, h = s3[i][:4]
            zone[max(0, int(y - ey)):int(y + h + ey), max(0, int(x - ex)):int(x + w + ex)] = 1
        okset = set(good)
        for i in range(1, m3):
            if i not in big:
                x, y, w, h = s3[i][:4]
                if zone[y:y + h, x:x + w].any():
                    okset.add(i)
        m = np.isin(l3, sorted(okset)).astype(np.uint8)
    if not m.any():
        return img, 0.0
    m = cv2.dilate(m, np.ones((3, 3), np.uint8))  # con su borde suave
    out = np.where(m > 0, g, 255 if gi is g else 0).astype(np.uint8)
    tinta = max(1, int(ink.sum()))
    return Image.fromarray(out), 1.0 - float((ink.astype(bool) & (m > 0)).sum()) / tinta


def side_blocks(img, rtl=False):
    """Bloques de texto puestos uno al lado del otro dentro de un globo (p. ej. «IT'S NOA ♡» a la izquierda y
    «WELCOME BACK, MASTER.» a la derecha): se devuelven por separado, en orden de lectura, para que el OCR no
    junte en una línea las palabras de los dos bloques que quedan a la misma altura. Un solo bloque: [img]."""
    import cv2
    g = np.asarray(img.convert("L"))
    H, W = g.shape
    if H < 12 or W < 24:
        return [img]
    if _is_light_text(g):
        g = 255 - g
    _, ink = cv2.threshold(g, 0, 1, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    n, lab, st, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    touch = lambda i: st[i][0] == 0 or st[i][1] == 0 or st[i][0] + st[i][2] >= W or st[i][1] + st[i][3] >= H
    # alto de las letras: la mediana del alto de las manchas de tinta (las letras son la mayoría). Con las filas no
    # sirve: las líneas de dos bloques a distinta altura se tocan y parecen una sola línea gigante
    hs = [int(st[i][3]) for i in range(1, n) if st[i][4] >= 10 and st[i][3] >= 3 and st[i][3] < 0.5 * H and not touch(i)]
    if not hs:
        return [img]
    lh = float(np.median(hs))
    keep = np.zeros(n, bool)
    for i in range(1, n):
        x, y, w, h, a = st[i]
        if a < 4:  # puntitos sueltos
            continue
        if touch(i):  # el recorte deja margen alrededor del texto: lo que toca el borde es el globo o el dibujo
            continue
        if (w > 4 * lh and h > 4 * lh) or (max(w, h) > 6 * lh and min(w, h) < 0.5 * lh):  # contornos y rayas largas
            continue
        keep[i] = True
    if not keep.any():
        return [img]
    ink = keep[lab]
    cols = _runs(ink.any(0))
    if len(cols) < 2:
        return [img]
    # un bloque aparte necesita un hueco de arriba abajo más ancho que un espacio entre palabras
    gap_min = max(6.0, 0.9 * lh)
    blocks = [list(cols[0])]
    for a, b in cols[1:]:
        if a - blocks[-1][1] < gap_min:
            blocks[-1][1] = b
        else:
            blocks.append([a, b])
    i = 0  # un bloque muy angosto (un signo suelto) va con el vecino más cercano
    while len(blocks) > 1 and i < len(blocks):
        a, b = blocks[i]
        if b - a < 0.6 * lh:
            if i == 0:
                blocks[1][0] = a
            elif i == len(blocks) - 1:
                blocks[i - 1][1] = b
            elif a - blocks[i - 1][1] <= blocks[i + 1][0] - b:
                blocks[i - 1][1] = b
            else:
                blocks[i + 1][0] = a
            del blocks[i]
            continue
        i += 1
    if len(blocks) < 2:
        return [img]
    # en una sola línea, un hueco grande es solo entre palabras: se separa si algún bloque tiene varias líneas
    if not any(len([r for r in _runs(ink[:, a:b].any(1)) if r[1] - r[0] >= 0.5 * lh]) >= 2 for a, b in blocks):
        return [img]
    out = []
    for k, (a, b) in enumerate(blocks):
        ys = np.flatnonzero(ink[:, a:b].any(1))
        # margen: hasta la mitad del hueco con el bloque de al lado; hacia afuera y arriba/abajo, una línea entera
        pl = (a - blocks[k - 1][1]) / 2 if k else lh
        pr = (blocks[k + 1][0] - b) / 2 if k + 1 < len(blocks) else lh
        out.append(img.crop((max(0, int(a - pl)), max(0, int(ys[0] - lh / 2)), min(W, int(b + pr)), min(H, int(ys[-1] + 1 + lh / 2)))))
    return out[::-1] if rtl else out


def _run_async(op):
    import asyncio

    async def wait():
        return await op
    return asyncio.run(wait())


def clean_ocr(t):
    """Arreglos típicos de manga-ocr: puntos sueltos -> puntos suspensivos."""
    t = re.sub(r"[．.・]{2,}", lambda m: "…" * max(1, round(len(m.group(0)) / 3)), t)
    return t.strip()
