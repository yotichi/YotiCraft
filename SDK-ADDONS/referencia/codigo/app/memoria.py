"""Memoria de la serie: cómo se tradujo lo mismo en otros capítulos.

1. Revisar la coherencia (review): nombres, términos del glosario y frases repetidas que quedaron traducidos de más de una
   forma. Sin IA: se comparan los originales con sus traducciones. Con IA (opcional, terms_ai): términos que cambian de
   palabra (una profesión, un cargo…), que comparando letras no se ven.
2. Referencia para la IA (provider): al traducir, los nombres y las frases parecidas de los demás capítulos.
3. Aprender de las correcciones (learner): cada texto recuerda en «ai» lo que propuso la IA ([original, traducción]); si
   después lo cambiaste, ese par sirve de ejemplo al traducir. No hay entrenamiento: son ejemplos que se mandan en la consulta.
"""
import collections
import contextlib
import difflib
import re
import threading
import unicodedata

from fastapi import Body, HTTPException

S = None
LOCK = threading.Lock()
_CACHE = collections.OrderedDict()  # (capítulos y su fecha) -> líneas y lo que se calcula de ellas

HON = "さん|くん|君|ちゃん|様|さま|先輩|先生|氏|殿"
_JA_TERM = re.compile(rf"(?:[一-龯々]+|[ァ-ヴー]{{2,}}|[A-Za-z]{{2,}})(?:{HON})?")
_HIRA_NAME = re.compile(rf"([ぁ-んー]{{2,4}})(?:{HON})")
_KO_WORD = re.compile(r"[가-힣]{2,}")
_KO_PART = re.compile(r"(?:에게서|에서는|으로|에게|한테|에서|까지|부터|처럼|이라고|라고|이랑|이나|이야|은|는|이|가|을|를|의|에|와|과|도|로|만|야|아|랑)$")
_WORD = re.compile(r"[^\W\d_]+(?:-[^\W\d_]+)*")
_TAIL = re.compile(r"-(?:san|kun|chan|sama|senpai|sempai|sensei|dono|ssi|nim|hyung|noona|oppa|unnie)$", re.I)
_PUNCT = re.compile(r"[\s。、．，.,!?！？…‥・~〜～ーっッ―—\-「」『』♡♥☆★♪()（）\"'“”]+")


def fold(t):
    """El original sin signos ni alargues, para comparar frases."""
    return _PUNCT.sub("", unicodedata.normalize("NFKC", t or ""))


def _plain(t):
    return re.sub(r"[\W_]+", "", (t or "").lower())


def _src(t):  # el coreano lleva espacios entre palabras; en japonés un salto de línea parte palabras
    t = unicodedata.normalize("NFKC", t or "")
    return re.sub(r"\s+", " " if re.search(r"[가-힣]", t) else "", t)


# ---------- las líneas de la serie ----------
def lines_of(series, skip=None):
    """[{proj, page, n, bub, orig, text}] de los capítulos de la serie, en orden (sin el capítulo skip)."""
    ps = [p for p in S.list_projects() if p["series"] == series and p["id"] != skip]
    ps.sort(key=lambda p: S.natural_key(p.get("chapter") or ""))
    out, key = [], []
    for p in ps:
        d = S.project_dir(p["id"])
        if d is not None:
            with contextlib.suppress(OSError):
                key.append((p["id"], (d / "pages.json").stat().st_mtime_ns))
    key = tuple(key)
    with LOCK:
        if key in _CACHE:
            _CACHE.move_to_end(key)
            return _CACHE[key]
    for pid, _ in key:
        d = S.project_dir(pid)
        for n, q in enumerate(S._read_json(d / "pages.json", []) if d is not None else [], 1):
            for b in (q.get("state") or {}).get("bubbles") or []:
                if isinstance(b, dict) and b.get("id") and str(b.get("orig") or "").strip() and str(b.get("text") or "").strip():
                    ai = b.get("ai")
                    ai = str(ai[1]) if isinstance(ai, list) and len(ai) == 2 and str(ai[0]).strip() == b["orig"].strip() else ""
                    out.append({"proj": pid, "page": q["id"], "n": n, "bub": b["id"], "orig": b["orig"].strip(), "text": b["text"], "rich": b.get("rich"), "ai": ai})
    c = {"lines": out, "names": None, "index": None}
    with LOCK:
        _CACHE[key] = c
        while len(_CACHE) > 4:
            _CACHE.popitem(last=False)
    return c


def _terms(lines, least):
    """{término del original: índices de las líneas donde sale}, los que aparecen al menos `least` veces."""
    T = collections.defaultdict(set)
    for i, l in enumerate(lines):
        o = _src(l["orig"])
        for m in _JA_TERM.finditer(o):
            if len(m[0]) > 1:
                T[m[0]].add(i)
        for m in _HIRA_NAME.finditer(o):
            for k in range(len(m[1]) - 1):
                T[m[0][k:]].add(i)
        for m in _KO_WORD.finditer(o):
            w = m[0]
            T[w].add(i)
            s = _KO_PART.sub("", w)
            if s != w and len(s) > 1:
                T[s].add(i)
    for w in sorted(T, key=len):  # «先輩» dentro de «のあ先輩» no cuenta como «先輩» a secas
        for v in list(T):
            if len(v) > len(w) and v.endswith(w) and re.match(r"[ぁ-ん]", v):
                T[w] = T[w] - T[v]
    T = {w: ix for w, ix in T.items() if len(ix) >= least}
    drop = set()
    for w, ix in T.items():
        for k in range(1, len(w) - 1):  # «とのあ先輩» es «のあ先輩» con otra palabra pegada
            s = w[k:]
            if s in T and re.match(r"[ぁ-ん가-힣]", w) and (len(T[s]) >= 2 * len(ix) or T[s] == ix and re.match(r"[ぁ-ん]", w)):
                drop.add(w)
        if any(w != v and v.startswith(w) and T[v] == ix for v in T if len(v) > len(w)):
            drop.add(w)
    return {w: ix for w, ix in T.items() if w not in drop}


def _calm(w):  # «Rihito-kuuun» es «Rihito-kun» gritado: no es otra forma de escribirlo
    w = re.sub(r"(.)\1{2,}", r"\1", w.lower())
    return re.sub(r"^(?:([^\W\d_]{1,3})-)+(?=\1)", "", w)  # ni «Ri-Rihito», tartamudeado


def _alike(a, b):
    x, y = _TAIL.sub("", _calm(a)), _TAIL.sub("", _calm(b))
    if not x or not y:
        return False
    if x == y:
        return True
    r = difflib.SequenceMatcher(None, x.replace("-", ""), y.replace("-", "")).ratio()
    return r >= (0.8 if min(len(x), len(y)) <= 4 else 0.7) and abs(len(x) - len(y)) <= 4


def names(c):
    """Nombres propios: [(término, forma más usada, {forma: líneas}, líneas sin él)]. El nombre se reconoce porque la palabra
    va casi siempre con mayúscula en medio de la frase y aparece sobre todo en las líneas con ese término."""
    if c["names"] is not None:
        return c["names"]
    L = c["lines"]
    toks, seen, mid, midcap = [], collections.Counter(), collections.Counter(), collections.Counter()
    for l in L:
        t, ws = l["text"], []
        for m in _WORD.finditer(t):
            w = m[0]
            start = not re.search(r"[^\W_]\W*$", re.split(r"[.!?…¡¿:\n~—\"«]", t[:m.start()])[-1])  # primera de la frase
            ws.append(w)
            if not start:
                mid[w.lower()] += 1
                midcap[w.lower()] += w[0].isupper() and not (len(w) > 1 and w.isupper() and t.isupper())
        toks.append(ws)
        seen.update({w.lower() for w in ws})
    prop = {w for w in seen if len(w) > 2 and (midcap[w] >= max(1, 0.7 * mid[w]) if mid[w] else False)}
    N, out = max(1, len(L)), []
    for term, ix in _terms(L, 3).items():
        cnt = collections.Counter(w for i in ix for w in {w.lower() for w in toks[i]} if w in prop)
        best = [(n / len(ix) * min(40, (n / len(ix)) / (seen[w] / N)), n, w) for w, n in cnt.items() if n >= max(2, 0.3 * len(ix)) and (n / len(ix)) / (seen[w] / N) >= 5]
        if not best:
            continue
        main = max(best)[2]
        forms, none = collections.defaultdict(list), []
        for i in sorted(ix):
            hit = None
            for w in toks[i]:
                lw = w.lower()
                if _calm(lw) == _calm(main):
                    hit = main
                    break
                if len(lw) > 2 and lw not in (main + "s", main + "es") and w[0].isupper() and (lw in prop or not mid[lw]) and _alike(lw, main) and hit is None:
                    hit = _calm(lw)
            forms[hit].append(i) if hit else none.append(i)
        shown = {}
        for f, js in forms.items():  # como se escribe de verdad, con sus mayúsculas
            w = collections.Counter(w for i in js for w in toks[i] if _calm(w) == _calm(f) and not (w.isupper() and L[i]["text"].isupper()))
            w = w.most_common(1)[0][0] if w else f
            w = re.sub(r"^(?:([^\W\d_]{1,3})-)+(?=\1)", "", w, flags=re.I)
            nx = collections.Counter(m[1] for i in js if (m := re.search(rf"(?<![^\W_]){re.escape(w)} ([A-ZÁÉÍÓÚÑ][^\W\d_]+)", L[i]["text"])))
            if nx and nx.most_common(1)[0][1] >= max(2, 0.6 * len(js)):  # «Nokogiri Man»: el nombre son dos palabras
                w += " " + nx.most_common(1)[0][0]
            shown[w] = shown.get(w, []) + js
        out.append((term, max(shown, key=lambda f: len(shown[f])), shown, none))
    out.sort(key=lambda x: -sum(map(len, x[2].values())))
    owner = {}
    for x in out:
        owner.setdefault(x[1].lower(), x[0])
    out = [x for x in out if set(x[0]) & set(owner[x[1].lower()])]  # «cumpleaños» sale mucho junto a Haru-kun, pero no es él
    c["names"] = out
    return out


# ---------- revisar ----------
def glossary(txt):
    """Las líneas «original = traducción» del glosario: [(original, [formas aceptadas])]."""
    out = []
    for l in (txt or "").splitlines():
        m = re.match(r"^\s*[-•*]?\s*(.+?)\s*(?:=>|->|→|=|：|:)\s*(.+?)\s*$", l)
        if m and re.search(r"[぀-ヿ㐀-鿿가-힯]", m[1]):
            t = re.sub(r"[(（\[].*$", "", m[2]).strip()
            alt = [a.strip(" «»\"“”.") for a in re.split(r"\s*[/|]\s*|\s+o\s+|,", t)]
            if any(alt):
                out.append((unicodedata.normalize("NFKC", m[1]).strip(), [a for a in alt if a]))
    return out


def _has(text, w):
    return re.search(rf"(?<![^\W_]){re.escape(w)}(?![^\W_])", text, re.I) if re.match(r"\w", w) else w.lower() in text.lower()


def _why(f, main):
    """Por qué puede estar bien que sea distinta: «trato» (Rihito / Rihito-kun) o «guion» (Tachibanasan). "" = parece error."""
    a, b = _calm(f), _calm(main)
    if a.replace("-", "").replace(" ", "") == b.replace("-", "").replace(" ", ""):
        return "guion"
    return "trato" if _TAIL.sub("", a) == _TAIL.sub("", b) else ""


def _item(kind, term, main, forms, none, L, **kw):
    fs = sorted(forms.items(), key=lambda f: (f[0] != main, -len(f[1])))
    row = lambda i, f: {**{k: L[i][k] for k in ("proj", "page", "n", "bub", "orig", "text", "rich")}, "form": f}  # noqa: E731
    rows = [row(i, f) for f, ix in fs for i in ix] + [row(i, "") for i in none]
    return {"kind": kind, "term": term, "main": main, "forms": [{"t": f, "n": len(ix), "why": _why(f, main) if kind in ("nombre", "glosario") and f != main else ""} for f, ix in fs], "none": len(none), "rows": rows, **kw}


def review(series, glos):
    c = lines_of(series)
    L, out, done = c["lines"], [], set()
    for term, ok in glossary(glos):
        key = re.sub(r"\s+", "", term)
        ix = [i for i, l in enumerate(L) if key in re.sub(r"\s+", "", _src(l["orig"]))]
        good = [i for i in ix if any(_has(L[i]["text"], a) for a in ok)]
        done.add(key)
        bad = [i for i in ix if i not in set(good)]
        if not bad:
            continue
        forms = {ok[0]: good}
        rest = []
        for i in bad:  # lo que se le parece es otra forma de escribirlo; lo demás, líneas donde no aparece
            w = next((m[0] for m in _WORD.finditer(L[i]["text"]) if len(m[0]) > 2 and " " not in ok[0] and _alike(m[0], ok[0])), None)
            w = w and re.sub(r"^(?:([^\W\d_]{1,3})-)+(?=\1)", "", w, flags=re.I)
            forms.setdefault(w, []).append(i) if w else rest.append(i)
        if len(forms) > 1 or rest:
            out.append(_item("glosario", term, ok[0], forms, rest, L))
    for term, main, forms, none in names(c):
        if len(forms) > 1 and term not in done:
            out.append(_item("nombre", term, main, forms, none, L))
    same = collections.defaultdict(list)
    for i, l in enumerate(L):
        k = fold(l["orig"])
        if len(k) >= 5:
            same[k].append(i)
    for k, ix in same.items():
        g = collections.defaultdict(list)
        for i in ix:
            g[_plain(L[i]["text"])].append(i)
        if len(g) > 1:
            forms = {re.sub(r"\s+", " ", L[v[-1]]["text"]).strip(): v for v in g.values()}
            out.append(_item("frase", re.sub(r"\s+", " ", L[ix[0]]["orig"]), max(forms, key=lambda f: len(forms[f])), forms, [], L))
    return {"items": out, "lines": len(L), "chapters": len({l["proj"] for l in L})}


# ---------- con IA: términos que cambian de palabra ----------
AI_BATCH, AI_SAMPLES = 45, 6


def candidates(series, glos):
    c = lines_of(series)
    L, skip = c["lines"], {t for t, *_ in names(c)} | {re.sub(r"\s+", "", t) for t, _ in glossary(glos)}
    out = []
    for t, ix in _terms(L, 3).items():
        if t in skip or any(t in s for s in skip):
            continue
        ix = sorted(ix)
        step = max(1, len(ix) // AI_SAMPLES)
        out.append((t, ix, ix[::step][:AI_SAMPLES]))
    out.sort(key=lambda x: -len(x[1]))
    return L, out[:360]


def terms_ai(cfg, series, glos, part, target):
    import llm
    L, cand = candidates(series, glos)
    group = cand[part * AI_BATCH:(part + 1) * AI_BATCH]
    if not group:
        return []
    one = lambda t: re.sub(r"\s+", " ", t)[:90]  # noqa: E731
    body = "\n".join(f"## {t} ({len(ix)}x)\n" + "\n".join(f"- {one(L[i]['orig'])} => {one(L[i]['text'])}" for i in sm) for t, ix, sm in group)
    tgt = llm.LANGS.get(target, target)
    prompt = (f"You are the consistency editor of a manga series translated into {tgt}. Below are source terms, each with lines where it appears "
              "(original => translation).\nReport ONLY terms that a series must always translate the same way (people, places, groups, "
              "job titles and ranks, techniques, products, works, in-world terms) and that were translated in more than one way here. Skip common words "
              "(work, today, friend, good, really…), how characters address each other (honorifics, first or last name, "
              "tu/usted: it changes with the relationship), differences of number, gender or conjugation, and lines where the term was simply left out.\n"
              "For each one give the variants EXACTLY as they are written in the translations (shortest phrase that translates the term, no articles), and "
              "the best one.\n" + ("Series glossary (already decided): " + glos.strip()[:1500] + "\n" if glos.strip() else "")
              + f"\n{body}\n\nAnswer ONLY with JSON: " + '{"terms": [{"term": "", "best": "", "variants": ["", ""]}]} (empty list if none).')
    eng, e = llm._engine_cfg(cfg)
    data = llm.parse_json(llm._call(eng, e, prompt, None, json_mode=True))
    by, out = {t: ix for t, ix, _ in group}, []
    for x in (data.get("terms") if isinstance(data, dict) else None) or []:
        ix = by.get(str(x.get("term") or "").strip()) if isinstance(x, dict) else None
        if not ix or not isinstance(x.get("variants"), list):
            continue
        vs = list(dict.fromkeys(v.strip() for v in [str(x.get("best") or ""), *map(str, x["variants"])] if v.strip()))
        forms, none = collections.defaultdict(list), []
        for i in ix:
            f = next((v for v in sorted(vs, key=len, reverse=True) if _has(L[i]["text"], v)), None)
            forms[f].append(i) if f else none.append(i)
        if len(forms) > 1:
            best = str(x.get("best") or "").strip()
            out.append(_item("ia", str(x["term"]).strip(), best if best in forms else max(forms, key=lambda f: len(forms[f])), forms, none, L))
    return out


# ---------- referencia para la IA ----------
def _grams(k):
    return {k[i:i + 2] for i in range(len(k) - 1)}


def _index(c):
    if c["index"] is None:
        inv, G = collections.defaultdict(list), []
        for i, l in enumerate(c["lines"]):
            k = fold(l["orig"])
            G.append(_grams(k) if len(k) >= 5 else set())
            for q in G[-1]:
                inv[q].append(i)
        c["index"] = (inv, G)
    return c["index"]


def similar(c, texts, most):
    """Las líneas de otros capítulos más parecidas a los textos, sin repetir (las más nuevas ganan un empate)."""
    inv, G = _index(c)
    best = {}
    for t in texts:
        a = _grams(fold(t))
        if len(a) < 4:
            continue
        n = collections.Counter(i for q in a for i in inv.get(q, ()))
        top = sorted(((2 * k / (len(a) + len(G[i])), i) for i, k in n.items()), reverse=True)[:2]
        for r, i in top:
            if r >= 0.6:
                k = fold(c["lines"][i]["orig"])
                if k not in best or (r, i) > best[k]:
                    best[k] = (r, i)
    return [c["lines"][i] for _, i in sorted(best.values(), reverse=True)[:most]]


def provider(series, project, most):
    """Función que llm llama con los textos que va a traducir (None = la página en imagen, aún sin leer)."""
    def fn(texts):
        c = lines_of(series, skip=project)
        if not c["lines"]:
            return ""
        ns = [(t, m) for t, m, f, none in names(c) if t != m and len(f[m]) >= 3 and len(f[m]) >= 0.6 * (sum(map(len, f.values())) + len(none))]
        if texts is None:
            ns, sim = ns[:most], []
        else:
            joined = "\n".join(_src(t) for t in texts)
            ns, sim = [x for x in ns if x[0] in joined][:most], similar(c, texts, most)
        one = lambda t: re.sub(r"\s+", " ", t).strip()[:140]  # noqa: E731
        out = ""
        if ns:
            out += ("How names were written in other chapters of this series. This is only about the spelling of each name: how a character addresses another "
                    "(honorific, first or last name, tu/usted) can change with the scene and the relationship, so follow what this original line says. "
                    "The glossary wins:\n" + "\n".join(f"- {t} => {m}" for t, m in ns) + "\n")
        if sim:
            out += ("Similar lines already translated in other chapters (reference for terms and wording only; who is speaking, the tone and "
                    "how they address each other are decided by the current scene; do not copy a line that does not fit):\n"
                    + "\n".join(f"- {one(l['orig'])} => {one(l['text'])}" for l in sim) + "\n")
        if out:
            print(f"  [memoria] {len(ns)} nombres y {len(sim)} frases de otros capítulos (~{len(out) // 3} tokens más)")
        return out
    return fn


# ---------- aprender de las correcciones ----------
def fixes(series):
    """Las líneas donde cambiaste lo que propuso la IA (mayúsculas, signos y saltos de línea no cuentan), en orden."""
    return [l for l in lines_of(series)["lines"] if l["ai"] and _plain(l["ai"]) != _plain(l["text"])]


def fix_key(l):
    return f"{l['proj']}|{l['page']}|{l['bub']}"


def fixes_off(series):
    d = S._read_json(S.DATA / "correcciones.json", {})
    return set((d.get(series) or []) if isinstance(d, dict) else [])


def learner(series, most):
    def fn(texts):
        off = fixes_off(series)
        L = [l for l in fixes(series) if fix_key(l) not in off]
        if not L:
            return ""
        # primero las de frases parecidas a lo que se traduce; el resto, las más nuevas (muestran el estilo)
        pick = similar({"lines": L, "index": None}, texts, most // 2) if texts else []
        seen = {(l["orig"], l["text"]) for l in pick}
        for l in reversed(L):
            if len(pick) >= most:
                break
            if (l["orig"], l["text"]) not in seen:
                seen.add((l["orig"], l["text"]))
                pick.append(l)
        one = lambda t: re.sub(r"\s+", " ", t).strip()[:140]  # noqa: E731
        out = ("The human editor corrected these earlier machine translations of this series. Learn from them the editor's preferences (word choice, "
               "register, length, how things are phrased) and apply the same preferences where they fit; do not copy a line into a different scene:\n"
               + "\n".join(f"- {one(l['orig'])} | machine: {one(l['ai'])} | editor: {one(l['text'])}" for l in pick) + "\n")
        print(f"  [correcciones] {len(pick)} de {len(L)} (~{len(out) // 3} tokens más)")
        return out
    return fn


def attach(opts, cfg):
    """Si la opción está marcada (opts.memory), agrega la referencia a las opciones de una traducción."""
    opts = {k: v for k, v in opts.items() if k != "memory_fn"}
    meta = S.project_meta()
    most, fns = min(80, max(5, int(cfg.get("memory_max") or 20))), []
    if meta.get("series") and opts.get("memory"):
        fns.append(provider(meta["series"], S.current_project(), most))
    if meta.get("series") and opts.get("learn"):
        fns.append(learner(meta["series"], most))
    if fns:
        opts["memory_fn"] = lambda texts: "".join(f(texts) for f in fns)
    return opts


def init(srv):
    global S
    S = srv
    app = srv.app

    def series():
        sid = S.project_meta().get("series")
        ser = S.get_series(sid)
        if not ser:
            raise HTTPException(400, "Este capítulo no está en una serie: no hay otros capítulos con qué comparar")
        return sid, ser

    def hidden():
        d = S._read_json(S.DATA / "coherencia.json", {})
        return d if isinstance(d, dict) else {}

    @app.get("/api/correcciones")
    def fixes_get():
        sid, _ = series()
        L = fixes(sid)
        return {"items": [{k: l[k] for k in ("proj", "page", "n", "bub", "orig", "ai", "text")} for l in reversed(L)], "off": sorted(fixes_off(sid)),
                "known": sum(1 for l in lines_of(sid)["lines"] if l["ai"])}

    @app.put("/api/correcciones")
    def fixes_put(body: dict = Body(...)):
        sid, _ = series()
        with S.LOCK:
            d = S._read_json(S.DATA / "correcciones.json", {})
            d = d if isinstance(d, dict) else {}
            d[sid] = [str(x)[:200] for x in body.get("off") or []][:5000]
            S._write_json(S.DATA / "correcciones.json", d)
        return {"ok": True}

    @app.get("/api/coherencia")
    def coherence():
        sid, ser = series()
        r = review(sid, ser.get("glossary") or "")
        r["hidden"] = hidden().get(sid) or []
        r["ai_calls"] = -(-len(candidates(sid, ser.get("glossary") or "")[1]) // AI_BATCH)
        return r

    @app.post("/api/coherencia/ia")
    def coherence_ai(body: dict = Body(...)):
        import llm
        S._check_cancel()
        sid, ser = series()
        try:
            out = terms_ai(S.load_config(), sid, ser.get("glossary") or "", max(0, int(body.get("part") or 0)), str(body.get("target") or "es"))
        except llm.LLMError as e:
            raise HTTPException(400, str(e))
        S._check_cancel()
        return {"items": out}

    @app.put("/api/coherencia/ocultos")
    def coherence_hide(body: dict = Body(...)):
        sid, _ = series()
        with S.LOCK:
            d = hidden()
            d[sid] = [str(x)[:200] for x in body.get("keys") or []][:2000]
            S._write_json(S.DATA / "coherencia.json", d)
        return {"ok": True}
