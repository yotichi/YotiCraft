"""Motores de IA: detectan los globos, leen el texto y lo traducen en una sola llamada."""
import base64
import io
import json
import re
import time

import httpx
from PIL import Image

LANGS = {
    "auto": "the language shown in the image",
    "ja": "Japanese", "ko": "Korean", "zh": "Chinese (Simplified)", "zh-Hant": "Chinese (Traditional)",
    "en": "English", "es": "Spanish (neutral Latin American)", "pt": "Portuguese", "fr": "French",
    "de": "German", "it": "Italian", "ru": "Russian",
    # solo como idioma de origen (los demás idiomas que lee el OCR de Windows)
    "ar": "Arabic", "bs": "Bosnian", "bg": "Bulgarian", "cs": "Czech", "hr": "Croatian", "da": "Danish",
    "sk": "Slovak", "sl": "Slovenian", "fi": "Finnish", "el": "Greek", "hu": "Hungarian", "nl": "Dutch",
    "nb": "Norwegian (Bokmål)", "pl": "Polish", "ro": "Romanian", "sr-Cyrl": "Serbian (Cyrillic script)",
    "sr-Latn": "Serbian (Latin script)", "sv": "Swedish", "tr": "Turkish",
}
SOURCE_ONLY = {"zh-Hant", "ar", "bs", "bg", "cs", "hr", "da", "sk", "sl", "fi", "el", "hu", "nl", "nb", "pl",
               "ro", "sr-Cyrl", "sr-Latn", "sv", "tr"}

ENGINES = {
    "gemini": {"label": "Google Gemini", "model": "gemini-flash-latest", "coords": "norm",
               "fallback": "gemini-flash-lite-latest"},
    "openai": {"label": "OpenAI / compatible", "model": "gpt-5-mini", "coords": "norm",
               "base_url": "https://api.openai.com/v1"},
    "anthropic": {"label": "Anthropic Claude", "model": "claude-sonnet-5-5", "coords": "pixels"},
    "openrouter": {"label": "OpenRouter", "model": "openrouter/auto", "coords": "norm",
                   "base_url": "https://openrouter.ai/api/v1"},
    "deepseek": {"label": "DeepSeek", "model": "deepseek-flash", "coords": "norm",
                 "base_url": "https://api.deepseek.com"},
    "chatgpt": {"label": "ChatGPT (tu plan, sin API key)", "model": "", "coords": "norm"},
    "ollama": {"label": "Ollama (local)", "model": "gemma4:e4b-it-qat", "coords": "norm",
               "base_url": "http://localhost:11434/v1"},
}

TIMEOUT = httpx.Timeout(240.0, connect=15.0)
OLLAMA_TIMEOUT = httpx.Timeout(1800.0, connect=15.0)  # un modelo grande con parte en la RAM puede tardar varios minutos
OLLAMA_CTX = 16384  # tokens de contexto: con el valor por defecto de Ollama (4096) se cortan las consultas largas


class LLMError(Exception):
    pass


def prepare_image(path, max_side=1600):
    im = Image.open(path).convert("RGB")
    W, H = im.size
    scale = min(1.0, max_side / max(W, H))
    if scale < 1.0:
        im = im.resize((round(W * scale), round(H * scale)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=90)
    return base64.b64encode(buf.getvalue()).decode(), "image/jpeg", scale, im.size, (W, H)


def _memory(opts, texts):
    """Cómo se tradujo lo mismo en otros capítulos de la serie (ver memoria.py), si la opción está marcada."""
    fn = opts.get("memory_fn")
    if not callable(fn):
        return ""
    try:
        return fn(texts) or ""
    except Exception as err:
        print("  No se pudo usar la memoria de la serie:", err)
        return ""


def build_page_prompt(opts, coords, sent_size):
    src = LANGS.get(opts.get("source", "ja"), opts.get("source"))
    tgt = LANGS.get(opts.get("target", "es"), opts.get("target"))
    kinds = ["speech bubbles", "thought bubbles", "narration boxes"]
    if opts.get("bg_text"):
        kinds.append("background/sign text")
    if opts.get("sfx"):
        kinds.append("sound effects (onomatopoeia)")
    if coords == "pixels":
        coord_txt = (f"box_2d = [ymin, xmin, ymax, xmax] in PIXELS of this image "
                     f"(width {sent_size[0]}, height {sent_size[1]}).")
    else:
        coord_txt = "box_2d = [ymin, xmin, ymax, xmax] normalized to 0-1000."

    ctx = ""
    if opts.get("context"):
        lines = [f"- {c.get('orig', '')} => {c.get('text', '')}" for c in opts["context"][-40:]]
        ctx = ("\nPrevious pages of the same chapter (keep names, tone and terminology "
               "consistent):\n" + "\n".join(lines) + "\n")
    if not opts.get("detect_only"):
        ctx += "\n" + _memory(opts, None)
    extra = opts.get("extra", "").strip()
    extra = f"\nExtra instructions from the user: {extra}\n" if extra else ""

    if opts.get("detect_only"):  # solo encontrar y transcribir (la traducción se hace después)
        tr_txt = '- translation: leave it empty ("")'
    else:
        tr_txt = (f"- translation: natural, fluent {tgt} that fits the character and the scene. Translate the meaning,\n"
                  "  not word by word. Keep it about as short as the original so it fits the bubble.\n"
                  f"  {expressive(tgt)}")
    return f"""You are a professional manga/comic translator and letterer.
Find every text region of these kinds in the page: {', '.join(kinds)}.
Ignore anything else{'' if opts.get('sfx') else ', including sound effects'}.
For each region return:
- box_2d: tight box around the TEXT of that region (not the whole bubble). {coord_txt}
- kind: "bubble", "narration", "sfx" or "background"
- original: the exact original text ({src}), lines of the same bubble joined
{tr_txt}
One entry per bubble (do not split a bubble into lines). If one sentence continues across
several bubbles, translate each bubble so that the reading flows naturally.
Order entries in reading order ({ {"rtl": "this work reads right-to-left, top-to-bottom, like Japanese manga", "ltr": "this work reads left-to-right, top-to-bottom, like western comics, manhwa and webtoons"}.get(opts.get("reading"), "manga: right-to-left, top-to-bottom; western comics, manhwa and webtoons: left-to-right") }).
{extra}{ctx}
Answer ONLY with JSON: {{"bubbles": [{{"box_2d": [0,0,0,0], "kind": "bubble", "original": "", "translation": ""}}]}}"""


def expressive(tgt):
    """Regla para no perder la intención del diálogo: los signos expresivos del original se conservan."""
    return (
        "Keep the expressive marks of the original, they carry the character's tone: a stretched ～ / 〜 / ー at the "
        f'end of a word or line becomes "~" at the end of the matching {tgt} word or sentence '
        '(…結婚したらしいね～！ → "…¡Parece que se casó~!"); keep ♡ ♥ ♪ ★ and similar symbols, "…", "!!", "!?" and "?!"; '
        f'keep stretched vowels and stutters in a natural {tgt} way ("¡Nooo~!", "e-espera"). Never drop these marks to '
        "make the line cleaner, and do not add marks the original does not have. "
        "This is only about these marks, not about the text: OCR noise is still ignored, so if a bubble's original "
        "has a stray fragment that clearly does not belong to it (a short exclamation or half sentence glued on by "
        "the OCR, often from a nearby bubble, e.g. これからも友達でいてあげて えっこれって。… → only "
        '"Sigue siendo su amigo, ¿sí?"), leave that fragment out. '
        "The marks are about tone only: always translate the words themselves, never leave a word in romaji (only "
        "names stay as names). If the original looks misread by the OCR (scrambled kana, letters out of order), "
        "translate the most likely intended line from the context instead of transcribing it. Punctuation follows "
        "the rules of the target language, not the position it had in the original: in Spanish an exclamation or "
        'question is wrapped by ¡…! / ¿…? around the whole sentence ("そ…そうだよね…！" → "¡S-sí, tienes razón…!", '
        'never "S… sí… ¡!").')


def build_text_prompt(text, opts):
    src = LANGS.get(opts.get("source", "ja"), opts.get("source"))
    tgt = LANGS.get(opts.get("target", "es"), opts.get("target"))
    ctx = ""
    if opts.get("context"):
        ctx = "\nContext (other bubbles of the page):\n" + "\n".join(
            f"- {c.get('orig', '')} => {c.get('text', '')}" for c in opts["context"][-40:])
    extra = opts.get("extra", "").strip()
    return (f"Translate this manga speech bubble from {src} into natural {tgt}. {expressive(tgt)} "
            f"Answer ONLY with JSON {{\"translation\": \"...\"}}.\n"
            f"{('Extra instructions: ' + extra) if extra else ''}{ctx}\n{_memory(opts, [text])}Bubble: {text}")


def parse_json(text):
    t = text.strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t)
    try:
        return json.loads(t)
    except Exception:
        pass
    m = re.search(r"\{.*\}", t, re.S)
    if m:
        try:
            return json.loads(m.group(0))
        except Exception:
            pass
    m = re.search(r"\[.*\]", t, re.S)
    if m:
        try:
            return {"bubbles": json.loads(m.group(0))}
        except Exception:
            pass
    raise LLMError("La IA no devolvió un JSON válido:\n" + text[:500])


def _engine_cfg(cfg):
    eng = cfg.get("engine", "gemini")
    if eng not in ENGINES:
        raise LLMError(f"Motor desconocido: {eng}")
    e = cfg.get("engines", {}).get(eng, {})
    d = ENGINES[eng]
    return eng, {
        "key": (e.get("key") or "").strip(),
        "model": (e.get("model") or d["model"]).strip(),
        "base_url": (e.get("base_url") or d.get("base_url", "")).rstrip("/"),
        "coords": e.get("coords") or d["coords"],
        "fallback": (e.get("fallback") or d.get("fallback", "")).strip(),
        "num_ctx": int(e.get("num_ctx") or OLLAMA_CTX),
    }


def _raise_http(r):
    try:
        body = r.json()
        msg = body.get("error", {}).get("message") if isinstance(body.get("error"), dict) else body.get("error")
        msg = msg or json.dumps(body)[:400]
    except Exception:
        msg = r.text[:400]
    cls = Busy if r.status_code in RETRY_CODES else LLMError
    raise cls(f"Error {r.status_code} del servicio: {msg}")


RETRY_CODES = {429, 500, 502, 503, 504}


class Busy(LLMError):
    """El servicio está saturado o limitando el uso (se puede reintentar)."""


def _call(eng, e, prompt, image=None, json_mode=True):
    """Llama al motor con reintentos y, si sigue saturado, prueba el modelo de respaldo."""
    models = [e["model"]] + [m for m in [e.get("fallback", "")] if m and m != e["model"]]
    last = None
    for mi, model in enumerate(models):
        for attempt, wait in enumerate([0, 4, 10, 20]):
            if wait:
                time.sleep(wait)
            try:
                return _call_once(eng, {**e, "model": model}, prompt, image, json_mode)
            except Busy as err:
                last = err
                print(f"  [{model}] saturado (intento {attempt + 1}/4): {err}")
            except httpx.TimeoutException:
                last = LLMError("El servicio tardó demasiado en responder.")
        if mi + 1 < len(models):
            print(f"  Probando el modelo de respaldo {models[mi + 1]} ...")
    raise LLMError(f"{last} (se reintentó varias veces"
                   + (" y también con el modelo de respaldo" if len(models) > 1 else "")
                   + "; prueba en un rato o elige otro modelo en Configuración)")


def _ollama_native(e, prompt, image=None, json_mode=True):
    """API propia de Ollama: a diferencia de la compatible con OpenAI, permite fijar el tamaño del contexto
    (num_ctx). Sin esto, Ollama usa 4096 tokens y corta en silencio las consultas largas."""
    base = re.sub(r"/v1/?$", "", e["base_url"].rstrip("/"))
    msg = {"role": "user", "content": prompt}
    if image:
        msg["images"] = [image[0]]
    body = {"model": e["model"], "messages": [msg], "stream": False,
            "options": {"num_ctx": e.get("num_ctx") or OLLAMA_CTX, "temperature": 0.3}}
    if json_mode:
        body["format"] = "json"
    with httpx.Client(timeout=OLLAMA_TIMEOUT) as cli:
        try:
            r = cli.post(f"{base}/api/chat", json=body)
        except httpx.ConnectError:
            raise LLMError(f"No se pudo conectar a Ollama en {base}. ¿Está Ollama abierto?")
        if r.status_code == 404 and "not found" in r.text.lower():
            raise LLMError(f"Ollama no tiene el modelo {e['model']}. Descárgalo con: ollama pull {e['model']}")
        if r.status_code != 200:
            _raise_http(r)
        d = r.json()
        if d.get("done_reason") == "length":
            print("  Aviso: la respuesta de Ollama se cortó por largo (sube el contexto en Configuración)")
        return (d.get("message") or {}).get("content") or ""


def _chatgpt(e, prompt, image=None, json_mode=True):
    """Tu plan de ChatGPT (Plus/Pro) con «Sign in with ChatGPT»: no hay costo por token, cuenta para el límite del plan."""
    import chatgpt_auth as cg
    try:
        return cg.responder(e["model"], prompt, image, json_mode)
    except cg.Saturado as err:
        raise Busy(str(err))
    except cg.ErrorChatGPT as err:  # incluye el límite de uso: reintentar no sirve
        raise LLMError(str(err))


def _call_once(eng, e, prompt, image=None, json_mode=True):
    """image = (b64, mime) o None. Devuelve el texto de la respuesta."""
    if eng == "ollama":
        return _ollama_native(e, prompt, image, json_mode)
    if eng == "chatgpt":
        return _chatgpt(e, prompt, image, json_mode)
    with httpx.Client(timeout=TIMEOUT) as cli:
        if eng == "gemini":
            if not e["key"]:
                raise LLMError("Falta la API key de Gemini (Configuración).")
            parts = [{"text": prompt}]
            if image:
                parts.append({"inline_data": {"mime_type": image[1], "data": image[0]}})
            body = {"contents": [{"role": "user", "parts": parts}]}
            if json_mode:
                body["generationConfig"] = {"responseMimeType": "application/json"}
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{e['model']}:generateContent"
            r = cli.post(url, headers={"x-goog-api-key": e["key"]}, json=body)
            if r.status_code == 400 and json_mode:
                # algunos modelos (p. ej. Gemma) no aceptan el modo JSON: se pide igual en el texto
                body.pop("generationConfig", None)
                r = cli.post(url, headers={"x-goog-api-key": e["key"]}, json=body)
            if r.status_code != 200:
                _raise_http(r)
            data = r.json()
            try:
                parts = data["candidates"][0]["content"]["parts"]
            except (KeyError, IndexError):
                raise LLMError("Gemini no devolvió respuesta (¿contenido bloqueado?): " + json.dumps(data)[:400])
            return "".join(p.get("text", "") for p in parts if not p.get("thought"))

        if eng == "anthropic":
            if not e["key"]:
                raise LLMError("Falta la API key de Anthropic (Configuración).")
            content = []
            if image:
                content.append({"type": "image", "source": {"type": "base64", "media_type": image[1], "data": image[0]}})
            content.append({"type": "text", "text": prompt})
            r = cli.post("https://api.anthropic.com/v1/messages",
                         headers={"x-api-key": e["key"], "anthropic-version": "2023-06-01"},
                         json={"model": e["model"], "max_tokens": 8192,
                               "messages": [{"role": "user", "content": content}]})
            if r.status_code != 200:
                _raise_http(r)
            return "".join(b.get("text", "") for b in r.json().get("content", []) if b.get("type") == "text")

        # openai / openrouter / deepseek / ollama (API compatible con OpenAI)
        if eng != "ollama" and not e["key"]:
            raise LLMError(f"Falta la API key de {ENGINES[eng]['label']} (Configuración).")
        content = [{"type": "text", "text": prompt}]
        if image:
            content.append({"type": "image_url", "image_url": {"url": f"data:{image[1]};base64,{image[0]}"}})
        body = {"model": e["model"], "messages": [{"role": "user", "content": content}]}
        headers = {"Authorization": f"Bearer {e['key'] or 'ollama'}"}
        if eng == "openrouter":  # opcionales: identifican la app en openrouter.ai
            headers.update({"HTTP-Referer": "https://github.com/Yotichi/YotiCraft", "X-OpenRouter-Title": "YotiCraft"})
        if json_mode:
            body["response_format"] = {"type": "json_object"}
        try:
            r = cli.post(f"{e['base_url']}/chat/completions", headers=headers, json=body)
        except httpx.ConnectError:
            raise LLMError(f"No se pudo conectar a {e['base_url']}. "
                           + ("¿Está Ollama abierto?" if eng == "ollama" else ""))
        if r.status_code == 400 and json_mode:
            body.pop("response_format", None)
            r = cli.post(f"{e['base_url']}/chat/completions", headers=headers, json=body)
        if r.status_code != 200:
            _raise_http(r)
        return r.json()["choices"][0]["message"]["content"] or ""


def _find_items(data):
    """Acepta variantes: {"bubbles": [...]}, una lista directa u otra clave con una lista."""
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        for k in ("bubbles", "regions", "texts", "text_regions", "items", "results"):
            if isinstance(data.get(k), list):
                return data[k]
        for v in data.values():
            if isinstance(v, list) and v and isinstance(v[0], dict):
                return v
    return []


def _pick(it, *keys):
    for k in keys:
        if it.get(k) not in (None, ""):
            return it[k]
    return ""


def translate_page(cfg, path, opts, log_path=None):
    eng, e = _engine_cfg(cfg)
    b64, mime, scale, sent, orig = prepare_image(path)
    prompt = build_page_prompt({**opts, "extra": cfg.get("extra", ""), "reading": cfg.get("reading", "")}, e["coords"], sent)
    out = []
    for attempt in range(2):  # si la IA no devuelve nada, se reintenta una vez
        raw = _call(eng, e, prompt, (b64, mime))
        if log_path:
            try:
                with open(log_path, "a", encoding="utf-8") as f:
                    f.write(f"\n===== {path.name if hasattr(path, 'name') else path} "
                            f"({e['model']}, intento {attempt + 1}) =====\n{raw}\n")
            except Exception:
                pass
        items = _find_items(parse_json(raw))
        out = _convert(items, e, scale, orig)
        if out:
            break
    return out


def _convert(items, e, scale, orig):
    W, H = orig
    out = []
    for it in items:
        if not isinstance(it, dict):
            continue
        bb = _pick(it, "box_2d", "box", "bbox", "bounding_box")
        if isinstance(bb, dict):
            bb = [bb.get("ymin"), bb.get("xmin"), bb.get("ymax"), bb.get("xmax")]
        if not bb or len(bb) != 4:
            continue
        try:
            y0, x0, y1, x1 = [float(v) for v in bb]
        except (TypeError, ValueError):
            continue
        pixels = e["coords"] == "pixels" or max(y0, x0, y1, x1) > 1000
        if pixels:
            x0, x1, y0, y1 = x0 / scale, x1 / scale, y0 / scale, y1 / scale
        else:
            x0, x1, y0, y1 = x0 / 1000 * W, x1 / 1000 * W, y0 / 1000 * H, y1 / 1000 * H
        x0, x1 = sorted((max(0, x0), min(W, x1)))
        y0, y1 = sorted((max(0, y0), min(H, y1)))
        if x1 - x0 < 4 or y1 - y0 < 4:
            continue
        kind = str(_pick(it, "kind", "type", "label") or "bubble")
        if kind not in ("bubble", "narration", "sfx", "background"):
            kind = "bubble"
        out.append({
            "box": [x0, y0, x1 - x0, y1 - y0],
            "kind": kind,
            "orig": str(_pick(it, "original", "text", "source")).strip(),
            "text": fix_open_marks(str(_pick(it, "translation", "translated", "target")).strip()),
        })
    return out


def translate_text(cfg, text, opts):
    eng, e = _engine_cfg(cfg)
    raw = _call(eng, e, build_text_prompt(text, {**opts, "extra": cfg.get("extra", "")}))
    try:
        return fix_open_marks(str(parse_json(raw).get("translation", "")).strip())
    except LLMError:
        return raw.strip()


def list_models(cfg):
    eng, e = _engine_cfg(cfg)
    if eng == "chatgpt":
        import chatgpt_auth as cg
        try:
            return [m["slug"] for m in cg.modelos()]
        except cg.ErrorChatGPT as err:
            raise LLMError(str(err))
    with httpx.Client(timeout=30) as cli:
        if eng == "gemini":
            r = cli.get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
                        headers={"x-goog-api-key": e["key"]})
            if r.status_code != 200:
                _raise_http(r)
            return sorted(m["name"].removeprefix("models/") for m in r.json().get("models", [])
                          if "generateContent" in m.get("supportedGenerationMethods", []))
        if eng == "anthropic":
            r = cli.get("https://api.anthropic.com/v1/models?limit=100",
                        headers={"x-api-key": e["key"], "anthropic-version": "2023-06-01"})
            if r.status_code != 200:
                _raise_http(r)
            return [m["id"] for m in r.json().get("data", [])]
        try:
            r = cli.get(f"{e['base_url']}/models", headers={"Authorization": f"Bearer {e['key'] or 'ollama'}"})
        except httpx.ConnectError:
            raise LLMError(f"No se pudo conectar a {e['base_url']}.")
        if r.status_code != 200:
            _raise_http(r)
        return sorted(m["id"] for m in r.json().get("data", []))


# ---------- modo local del traductor de manga: solo traducir textos ----------
def translate_blocks(cfg, texts, opts, labels=None):
    """Traduce todos los textos de una página (o de varias, con `labels` = página de cada texto)
    en una sola solicitud (sin imagen: muy pocos tokens)."""
    eng, e = _engine_cfg(cfg)
    src = LANGS.get(opts.get("source", "ja"), opts.get("source"))
    tgt = LANGS.get(opts.get("target", "es"), opts.get("target"))
    ctx = ""
    if opts.get("context"):
        ctx = ("Already translated lines of this chapter (previous pages and the rest of this page; keep names, "
               "tone and terminology consistent and make the new lines fit with them):\n"
               + "\n".join(f"- {c.get('orig', '')} => {c.get('text', '')}" for c in opts["context"][-60:]) + "\n")
    extra = (cfg.get("extra") or "").strip()
    if labels:
        numbered = "\n".join(f"{i + 1}. [p{labels[i]}] {t}" for i, t in enumerate(texts))
        what = ("These are the speech bubbles of several consecutive pages of the same manga chapter "
                "([pN] = page N), in reading order")
    else:
        numbered = "\n".join(f"{i + 1}. {t}" for i, t in enumerate(texts))
        what = "These are the speech bubbles of one manga page, in reading order"
    prompt = (
        f"You are a professional manga translator. {what}, read by OCR from {src} (ignore obvious OCR noise). "
        f"Translate each one into "
        f"natural, fluent {tgt} that fits the characters and the scene, keeping it about as short as the "
        "original so it fits the bubble. Use the other bubbles as context; if a sentence continues across "
        f"bubbles, make the reading flow. {expressive(tgt)}\n"
        # lo fijo primero (instrucciones y glosario) y lo que cambia en cada tanda al final: así el proveedor
        # reutiliza el comienzo del pedido de su caché (DeepSeek cobra esa parte mucho más barata)
        f"{('Extra instructions from the user: ' + extra + chr(10)) if extra else ''}{ctx}{_memory(opts, texts)}"
        f"Bubbles:\n{numbered}\n\n"
        f'Answer ONLY with JSON: {{"translations": ["...", "..."]}} with exactly {len(texts)} items, in the same order.')
    # si la IA devuelve más o menos líneas que globos, no se sabe cuál va en cuál (todo queda corrido):
    # se vuelve a pedir, avisándole del error; si nunca cuadra, se usa el intento que más se acercó
    best, tries = None, 3
    for attempt in range(tries):
        p = prompt if attempt == 0 else (
            prompt + "\n\nIMPORTANT: your previous answer " + (f"had {len(out)} items" if out else "was not valid JSON")
            + f", but there are exactly {len(texts)} bubbles. Return exactly {len(texts)} translations, one per numbered bubble, in the same order; "
            "never merge, split or skip bubbles (use \"\" for one you cannot translate).")
        try:
            data = parse_json(_call(eng, e, p, None, json_mode=True))
        except LLMError:
            if attempt + 1 < tries:
                print(f"  La IA no devolvió un JSON válido (intento {attempt + 1}/{tries}); se pide de nuevo")
                out = []
                continue
            if best is not None:
                break
            raise
        out = data.get("translations") if isinstance(data, dict) else data
        if not isinstance(out, list):
            out = _find_items(data)
        out = [(_clean_line(str(t.get("translation", t)) if isinstance(t, dict) else _clean_line(str(t)))) for t in out]
        if best is None or abs(len(out) - len(texts)) < abs(len(best) - len(texts)):
            best = out
        if len(out) == len(texts):
            break
        print(f"  La IA devolvió {len(out)} traducciones para {len(texts)} globos (intento {attempt + 1}/{tries})"
              + ("; se pide de nuevo" if attempt + 1 < tries else "; se usa el intento más cercano: revisa estos globos"))
    out = best
    if len(out) < len(texts):
        out += [""] * (len(texts) - len(out))
    out = out[:len(texts)]
    if cfg.get("refine"):
        out = refine_translations(cfg, texts, out, opts, labels)
    return out


def shorten(cfg, items, opts):
    """Versiones más cortas de traducciones que no entran en su globo, en una sola consulta.
    items: [{orig, text, max (letras que caben), word (la palabra más larga que cabe, o 0)}] -> [[opción, …], …]"""
    eng, e = _engine_cfg(cfg)
    tgt = LANGS.get(opts.get("target", "es"), opts.get("target"))
    one = lambda t: re.sub(r"\s+", " ", str(t or "")).strip()  # noqa: E731
    body = "\n".join(f"{i + 1}. (max {it['max']} characters{f', no word longer than ' + str(it['word']) + ' letters' if it.get('word') else ''}) "
                     f"{one(it.get('orig'))} => {one(it['text'])}" for i, it in enumerate(items))
    extra = (cfg.get("extra") or "").strip()
    prompt = (f"You are the editor of a manga translated into {tgt}. These lines (original => current translation) do not fit in their speech bubbles. "
              f"For each one write 3 different shorter versions in natural, fluent {tgt} that keep the meaning, the tone, the names and the way the characters "
              "address each other. Respect the maximum length given (counting spaces and signs): the first option as close as possible to the current wording, "
              "the last one the shortest. Do not abbreviate words and do not add anything.\n"
              f"{('Extra instructions from the user: ' + extra + chr(10)) if extra else ''}Lines:\n{body}\n\n"
              f'Answer ONLY with JSON: {{"items": [{{"n": 1, "options": ["", "", ""]}}]}} with exactly {len(items)} items.')
    data = parse_json(_call(eng, e, prompt, None, json_mode=True))
    out = [[] for _ in items]
    for x in (data.get("items") if isinstance(data, dict) else data) or []:
        if not isinstance(x, dict) or not str(x.get("n") or "").strip().isdigit() or not isinstance(x.get("options"), list):
            continue
        k = int(x["n"]) - 1
        if 0 <= k < len(items):
            now = one(items[k]["text"])
            out[k] = [t for t in dict.fromkeys(_clean_line(str(o)).strip() for o in x["options"] if isinstance(o, str)) if t and t != now][:4]
    return out


def refine_translations(cfg, origs, drafts, opts, labels=None):
    """Segunda pasada: la IA revisa su propia traducción (errores, nombres, naturalidad) antes de entregarla.
    Si algo falla, se quedan las traducciones de la primera pasada."""
    if not origs or not any(d for d in drafts):
        return drafts
    eng, e = _engine_cfg(cfg)
    src = LANGS.get(opts.get("source", "ja"), opts.get("source"))
    tgt = LANGS.get(opts.get("target", "es"), opts.get("target"))
    extra = (cfg.get("extra") or "").strip()
    rows = "\n".join(f"{i + 1}. {f'[p{labels[i]}] ' if labels else ''}{o}\n   => {d}"
                     for i, (o, d) in enumerate(zip(origs, drafts)))
    prompt = (
        f"You are the editor of a published {tgt} manga translation. Below are consecutive speech bubbles: the "
        f"{src} original (read by OCR, may have small errors) and a draft {tgt} translation of each.\n"
        "Review every draft and return the final version:\n"
        "- fix mistranslations, missing meaning and wrong readings of names; keep each name the same everywhere\n"
        f"- make it sound natural and fluent, as a native {tgt} reader expects in a manga, with each "
        "character's tone (casual, polite, rude…)\n"
        "- keep it about as short as the original so it fits the bubble; keep sentences that continue across "
        "bubbles flowing\n"
        "- if a draft is already good, return it unchanged. Never merge, split, drop or reorder bubbles.\n"
        f"- {expressive(tgt)} When polishing, never remove them; if the draft lost one that the original has, put it back.\n"
        f"{('Extra instructions from the user (glossary, style), they are mandatory: ' + extra + chr(10)) if extra else ''}"
        f"Bubbles:\n{rows}\n\n"
        f'Answer ONLY with JSON: {{"translations": ["...", "..."]}} with exactly {len(origs)} items, in the same order.')
    try:
        data = parse_json(_call(eng, e, prompt, None, json_mode=True))
        out = data.get("translations") if isinstance(data, dict) else data
        if not isinstance(out, list):
            out = _find_items(data)
        out = [_clean_line(str(t.get("translation", t)) if isinstance(t, dict) else str(t)) for t in out]
        if len(out) != len(origs):
            print(f"  Segunda pasada: la IA devolvió {len(out)} de {len(origs)}; se usa la primera traducción")
            return drafts
        return [o or d for o, d in zip(out, drafts)]
    except LLMError as err:
        print("  Segunda pasada falló, se usa la primera traducción:", err)
        return drafts


# ---------- onomatopeyas y zonas sueltas ----------
def build_sfx_prompt(opts, coords, sent_size, extra=""):
    src = LANGS.get(opts.get("source", "ja"), opts.get("source"))
    tgt = LANGS.get(opts.get("target", "es"), opts.get("target"))
    if coords == "pixels":
        coord_txt = (f"box_2d = [ymin, xmin, ymax, xmax] in PIXELS of this image "
                     f"(width {sent_size[0]}, height {sent_size[1]}).")
    else:
        coord_txt = "box_2d = [ymin, xmin, ymax, xmax] normalized to 0-1000."
    extra = extra.strip()
    return f"""You are a professional manga letterer.
Find ONLY the SOUND EFFECTS (onomatopoeia) of this manga page: the big stylized letters drawn as part of
the artwork, usually outside the speech bubbles ({src}, e.g. ドン, ゴゴゴ, バン, ザッ).
Ignore speech bubbles, thought bubbles, narration boxes, signs and any normal text.
For each sound effect return:
- box_2d: tight box around the drawn letters. {coord_txt}
- original: the sound effect as written
- translation: the {tgt} onomatopoeia a {tgt} comic would use for that sound (short, e.g. "¡PUM!", "¡CRAC!",
  "tum, tum"). If it is a mimetic word for a feeling or a state, use a short {tgt} word for it.
{('Extra instructions from the user: ' + extra) if extra else ''}
If there are none, answer {{"sfx": []}}.
Answer ONLY with JSON: {{"sfx": [{{"box_2d": [0,0,0,0], "original": "", "translation": ""}}]}}"""


def find_sfx(cfg, path, opts, log_path=None):
    """Solo las onomatopeyas de la página (para el modo local, donde el detector no las encuentra)."""
    eng, e = _engine_cfg(cfg)
    b64, mime, scale, sent, orig = prepare_image(path)
    raw = _call(eng, e, build_sfx_prompt(opts, e["coords"], sent, cfg.get("extra", "")), (b64, mime))
    if log_path:
        try:
            with open(log_path, "a", encoding="utf-8") as f:
                f.write(f"\n===== SFX {getattr(path, 'name', path)} ({e['model']}) =====\n{raw}\n")
        except Exception:
            pass
    items = _convert(_find_items(parse_json(raw)), e, scale, orig)
    for it in items:
        it["kind"] = "sfx"
    return [it for it in items if it["orig"] or it["text"]]


def read_crop(cfg, image_b64, opts, mime="image/png"):
    """La IA lee un recorte de la página (una onomatopeya o un texto que faltó) y lo traduce.
    Devuelve (original, traducción, tipo)."""
    eng, e = _engine_cfg(cfg)
    src = LANGS.get(opts.get("source", "ja"), opts.get("source"))
    tgt = LANGS.get(opts.get("target", "es"), opts.get("target"))
    extra = (cfg.get("extra") or "").strip()
    prompt = (
        f"This image is a crop of a manga page. Transcribe the {src} text in it exactly as written. It can be "
        "dialogue, narration, a sign or a sound effect (big stylized letters drawn in the artwork). Then translate "
        f"it into natural {tgt}: for a sound effect, use the {tgt} onomatopoeia a {tgt} comic would use. {expressive(tgt)}\n"
        f"{('Extra instructions: ' + extra + chr(10)) if extra else ''}{_memory(opts, None)}"
        'Answer ONLY with JSON: {"original": "...", "translation": "...", "kind": "sfx" or "bubble"}. '
        'If there is no text, answer {"original": "", "translation": "", "kind": "bubble"}.')
    d = parse_json(_call(eng, e, prompt, (image_b64, mime), json_mode=True))
    if isinstance(d, list):
        d = d[0] if d else {}
    kind = str(d.get("kind", "bubble")).lower()
    return (str(d.get("original", "")).strip(), _clean_line(str(d.get("translation", ""))),
            "sfx" if "sfx" in kind or "sound" in kind else "bubble")


# ---------- modo en tiempo real (líneas de diálogo) ----------
def _cfg_with_model(cfg, model):
    if not model:
        return cfg
    c = json.loads(json.dumps(cfg))
    eng = c.get("engine", "gemini")
    c.setdefault("engines", {}).setdefault(eng, {})["model"] = model
    return c


def _clean_line(t):
    t = t.strip()
    t = re.sub(r"^```\w*\s*|\s*```$", "", t).strip()
    t = re.sub(r"^(translation|traducci[oó]n)\s*:\s*", "", t, flags=re.I).strip()
    if len(t) >= 2 and t[0] in "\"'“«「" and t[-1] in "\"'”»」":
        t = t[1:-1].strip()
    return fix_open_marks(t)


def fix_open_marks(t):
    """«¡!» o «¿?» vacíos (la IA copió los signos donde iban en japonés): el ¡ / ¿ va al comienzo de la frase.
    «S… sí, tienes razón… ¡!» → «¡S… sí, tienes razón…!»."""
    for op, cl in (("¡", "!"), ("¿", "?")):
        for _ in range(20):
            m = re.search(re.escape(op) + r"\s*(?=" + re.escape(cl) + ")", t)
            if not m:
                break
            head = t[:m.start()].rstrip()
            t = head + t[m.end():]
            i = len(head)
            # comienzo de esa frase: después del último . ! ? (los … no cortan la frase)
            j = max(t.rfind(c, 0, i) for c in ".!?")
            k = j + 1
            while k < len(t) and t[k].isspace():
                k += 1
            if k < i and not t[k:i].lstrip("…").startswith(op):  # (frase vacía: solo se quita el signo suelto)
                t = t[:k] + op + t[k:]
    return t


def _history_txt(history):
    if not history:
        return ""
    lines = [f"- {h[0]} => {h[1]}" for h in list(history)[-8:]]
    return "Previous lines (already translated, for context and consistent names):\n" + "\n".join(lines) + "\n"


def translate_line(cfg, text, opts, history=(), model=None):
    """Traduce una línea de diálogo de juego / novela visual. Devuelve solo la traducción."""
    cfg = _cfg_with_model(cfg, model)
    eng, e = _engine_cfg(cfg)
    src = LANGS.get(opts.get("source", "ja"), opts.get("source"))
    tgt = LANGS.get(opts.get("target", "es"), opts.get("target"))
    extra = (cfg.get("extra") or "").strip()
    prompt = (
        f"You translate dialogue from a video game / visual novel in real time, from {src} into {tgt}.\n"
        f"{_history_txt(history)}"
        f"Translate ONLY the new line below into natural, fluent {tgt} that matches the tone. {expressive(tgt)} "
        "The text comes from OCR, so ignore obvious OCR noise. If it starts with a speaker name "
        "(e.g. 【名前】 or 名前「…」), write the name in romaji followed by a colon and the translated line.\n"
        "Answer with the translation only: no quotes, no notes, no romanization of the whole line.\n"
        f"{('Extra instructions: ' + extra + chr(10)) if extra else ''}"
        f"New line: {text}")
    return _clean_line(_call(eng, e, prompt, None, json_mode=False))


def read_and_translate(cfg, image_b64, opts, history=(), model=None, mime="image/png"):
    """La IA lee la imagen (sin OCR local) y traduce en la misma llamada. Devuelve (original, traducción)."""
    cfg = _cfg_with_model(cfg, model)
    eng, e = _engine_cfg(cfg)
    src = LANGS.get(opts.get("source", "ja"), opts.get("source"))
    tgt = LANGS.get(opts.get("target", "es"), opts.get("target"))
    extra = (cfg.get("extra") or "").strip()
    prompt = (
        f"This image is a crop of a game / visual novel screen. Transcribe the dialogue or narration text "
        f"({src}) exactly, ignoring menus, buttons and UI labels, then translate it into natural {tgt}. {expressive(tgt)}\n"
        f"{_history_txt(history)}"
        f"{('Extra instructions: ' + extra + chr(10)) if extra else ''}"
        'Answer ONLY with JSON: {"original": "...", "translation": "..."}. '
        'If there is no text, answer {"original": "", "translation": ""}.')
    d = parse_json(_call(eng, e, prompt, (image_b64, mime), json_mode=True))
    if isinstance(d, list):
        d = d[0] if d else {}
    return str(d.get("original", "")).strip(), _clean_line(str(d.get("translation", "")))


GOOGLE_CODES = {"zh": "zh-CN", "zh-Hant": "zh-TW", "nb": "no", "sr-Cyrl": "sr", "sr-Latn": "sr"}


def google_translate(text, src, tgt):
    """Google Translate gratuito (sin key). Rápido y sin límite práctico, pero sin contexto.

    Si el primer acceso responde 429 (demasiadas solicitudes), prueba un acceso alternativo."""
    sl, tl = GOOGLE_CODES.get(src, src), GOOGLE_CODES.get(tgt, tgt)
    last = None
    for url, params in (
        ("https://translate.googleapis.com/translate_a/single",
         {"client": "gtx", "sl": sl, "tl": tl, "dt": "t", "q": text}),
        ("https://clients5.google.com/translate_a/t",
         {"client": "dict-chrome-ex", "sl": sl, "tl": tl, "q": text}),
    ):
        try:
            r = httpx.get(url, params=params, timeout=20)
        except httpx.HTTPError as err:
            last = LLMError(f"No se pudo conectar con Google Translate: {err}")
            continue
        if r.status_code != 200:
            # 429, o 302/403 (redirige a su página de verificación): Google bloqueó por un rato
            blocked = r.status_code in RETRY_CODES or r.status_code in (302, 403)
            last = (Busy if blocked else LLMError)(f"Google Translate respondió {r.status_code}")
            continue
        try:
            out = _parse_google(r.json())
            if out:
                return out
        except Exception:
            last = LLMError("Respuesta inesperada de Google Translate")
    raise last or LLMError("Google Translate no respondió")


def _parse_google(data):
    # formato "gtx": [[["traducción", "original", ...], ...], ...]
    if isinstance(data, list) and data and isinstance(data[0], list) and data[0] and isinstance(data[0][0], list):
        return "".join(seg[0] for seg in data[0] if seg and seg[0]).strip()
    # formato "dict-chrome-ex": ["traducción"] o [["traducción", "ja"]]
    if isinstance(data, list) and data:
        first = data[0]
        if isinstance(first, list):
            first = first[0] if first else ""
        return str(first).strip()
    if isinstance(data, dict) and "sentences" in data:
        return "".join(s.get("trans", "") for s in data["sentences"]).strip()
    return ""
