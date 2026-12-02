"""Biblioteca Suwayomi: puente entre YotiCraft y un Suwayomi-Server.

El addon NO ejecuta extensiones: las extensiones (Mihon/Tachiyomi) corren dentro de Suwayomi. Este
archivo hace de intermediario con su API GraphQL (``/api/graphql``) y sus imágenes (``/api/v1/...``):

* tiendas de extensiones (Extension Stores) e instalación de extensiones;
* fuentes, explorar (populares, recientes, búsqueda), ficha y capítulos;
* páginas para el visor (las imágenes pasan por el servidor de YotiCraft);
* descarga de capítulos a CBZ en la carpeta que elijas para cada serie;
* importar un CBZ descargado como capítulo de YotiCraft.

Probado contra el esquema de Suwayomi-Server v2.4 (Extension Stores). La configuración, incluida la
contraseña de Suwayomi si usas autenticación, queda en ``data/addons/suwayomi-bridge.json``.
"""
from __future__ import annotations

import base64
import io
import json
import os
import queue
import re
import string
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from xml.sax.saxutils import escape as xml_escape

from fastapi import HTTPException, Request
from fastapi.responses import Response

ARCHIVE_EXT = {".cbz", ".zip", ".cbr", ".rar", ".cb7", ".7z", ".pdf", ".epub"}
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".bmp"}
MIME_EXT = {"image/jpeg": ".jpg", "image/jpg": ".jpg", "image/png": ".png", "image/webp": ".webp",
            "image/gif": ".gif", "image/avif": ".avif", "image/bmp": ".bmp"}
BAD_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
MASK = "********"

# ---------------------------------------------------------------- consultas GraphQL (Suwayomi v2.4)
Q_ABOUT = "query { aboutServer { name version revision buildType } }"
Q_LOGIN = """mutation($u:String!,$p:String!){ login(input:{username:$u,password:$p}){ accessToken refreshToken } }"""

F_STORE = "indexUrl name badgeLabel isLegacy contactWebsite extensions { totalCount }"
Q_STORES = "query { extensionStores { nodes { %s } } }" % F_STORE
Q_ADD_STORE = "mutation($u:String!){ addExtensionStore(input:{indexUrl:$u}){ extensionStore { %s } } }" % F_STORE
Q_DEL_STORE = "mutation($u:String!){ removeExtensionStore(input:{indexUrl:$u}){ extensionStore { indexUrl } } }"

F_EXT = ("pkgName name lang versionName iconUrl isInstalled hasUpdate isObsolete isNsfw "
         "extensionStore { name indexUrl }")
Q_EXT_FETCH = "mutation { fetchExtensions(input:{}){ extensions { %s } } }" % F_EXT
Q_EXT_LIST = "query { extensions { nodes { %s } } }" % F_EXT
Q_EXT_UPDATE = ("mutation($id:String!,$p:UpdateExtensionPatchInput!){ updateExtension(input:{id:$id,patch:$p})"
                "{ extension { %s } } }" % F_EXT)

Q_SOURCES = ("query { sources { nodes { id name displayName lang iconUrl supportsLatest isNsfw "
             "extension { pkgName name } meta { key value } } } }")
# preferencias que guarda la WebUI de Suwayomi (así el filtro es el mismo en los dos lados)
META_LANGS, META_NSFW, META_ENABLED = "webUI_browseLanguages", "webUI_showNsfw", "webUI_isEnabled"
Q_PREFS = ('query($k:[String!]){ metas(filter:{key:{in:$k}}){ nodes { key value } } }')
Q_SET_GLOBAL = "mutation($k:String!,$v:String!){ setGlobalMeta(input:{meta:{key:$k,value:$v}}){ meta { key value } } }"
Q_SET_SOURCES = ("mutation($items:[SetSourceMetasItemInput!]!){ setSourceMetas(input:{items:$items})"
                 "{ metas { key value } } }")

F_MANGA = ("id title thumbnailUrl inLibrary author artist description genre status realUrl url sourceId "
           "source { id displayName lang }")
Q_BROWSE = ("mutation($s:LongString!,$t:FetchSourceMangaType!,$p:Int!,$q:String){ fetchSourceManga("
            "input:{source:$s,type:$t,page:$p,query:$q}){ hasNextPage mangas { %s } } }" % F_MANGA)
Q_MANGA_FETCH = "mutation($id:Int!){ fetchManga(input:{id:$id}){ manga { %s } } }" % F_MANGA
Q_MANGA = "query($id:Int!){ manga(id:$id){ %s } }" % F_MANGA
Q_LIBRARY = ("query { categories { nodes { id name order default } } "
             "mangas(condition:{inLibrary:true}) { nodes { %s unreadCount downloadCount inLibraryAt "
             "categories { nodes { id } } } } }" % F_MANGA)
Q_SET_LIBRARY = "mutation($id:Int!,$v:Boolean!){ updateManga(input:{id:$id,patch:{inLibrary:$v}}){ manga { id inLibrary } } }"
F_CHAPTER = "id name chapterNumber scanlator uploadDate pageCount isRead isDownloaded sourceOrder realUrl"
Q_CHAPTERS_FETCH = "mutation($id:Int!){ fetchChapters(input:{mangaId:$id}){ chapters { %s } } }" % F_CHAPTER
Q_CHAPTERS = ("query($id:Int!){ chapters(condition:{mangaId:$id}){ nodes { %s } } }" % F_CHAPTER)
Q_PAGES = ("mutation($id:Int!){ fetchChapterPages(input:{chapterId:$id}){ pages "
           "chapter { id name chapterNumber scanlator pageCount mangaId } } }")


class SuwaError(Exception):
    pass


# ---------------------------------------------------------------- utilidades de nombres y números
def safe_name(text, limit=150):
    """Nombre válido en Windows: sin <>:"/\\|?*, sin puntos ni espacios al final."""
    s = BAD_CHARS.sub(" ", str(text or "")).strip()
    s = re.sub(r"\s+", " ", s).rstrip(". ")
    if s.upper() in {"CON", "PRN", "AUX", "NUL"} or re.fullmatch(r"(?i)(COM|LPT)\d", s):
        s = "_" + s
    return s[:limit].rstrip(". ") or "sin-nombre"


def fmt_num(num):
    """12 -> '012', 12.5 -> '012.5'."""
    try:
        n = float(num)
    except (TypeError, ValueError):
        return ""
    if n < 0:
        return ""
    if n.is_integer():
        return f"{int(n):03d}"
    whole, frac = f"{n:.4f}".rstrip("0").split(".")
    return f"{int(whole):03d}.{frac}"


NUM_PATTERNS = [
    re.compile(r"(?i)(?:cap(?:[ií]tulo)?|chap(?:ter)?|ch|ep(?:isodio)?|episode)\.?\s*#?\s*(\d+(?:[.,]\d+)?)"),
    re.compile(r"(?i)(?:^|[\s_\-\[(])c(\d+(?:[.,]\d+)?)(?=$|[\s_\-\])])"),
    re.compile(r"#\s*(\d+(?:[.,]\d+)?)"),
    re.compile(r"(\d+(?:[.,]\d+)?)"),
]


def number_from_name(name, title=""):
    """Saca el número de capítulo del nombre de un archivo o carpeta ya existente."""
    stem = Path(name).stem if Path(name).suffix.lower() in ARCHIVE_EXT else Path(name).name
    low = stem.lower()
    for t in {str(title or "").lower(), safe_name(title).lower()}:
        if t and low.startswith(t):
            stem = stem[len(t):]
            break
    stem = re.sub(r"(?i)\b(vol(?:umen|ume)?|v)\.?\s*\d+", " ", stem)  # el volumen no es el capítulo
    for rx in NUM_PATTERNS:
        m = rx.search(stem)
        if m:
            try:
                return float(m.group(1).replace(",", "."))
            except ValueError:
                pass
    return None


def num_key(n):
    try:
        n = float(n)
    except (TypeError, ValueError):
        return None
    return None if n < 0 else round(n, 3)


def is_local(request):
    host = request.client.host if request and request.client else ""
    return host in ("127.0.0.1", "::1")


# ---------------------------------------------------------------- registro
def register(api):
    def defaults():
        return {
            "url": "http://127.0.0.1:4567",
            "auth": "none",          # none | basic | ui_login
            "username": "",
            "password": "",
            "timeout": 60,
            "workers": 4,            # páginas en paralelo por capítulo
            "pattern": "{serie} - Cap {num}",
            "comicinfo": True,
            "allow_remote_download": False,
            "default_folder": "",
            "series": {},            # mangaId -> {folder, title, source, yoti_series}
        }

    lock = threading.RLock()
    state = {"token": ""}

    def cfg():
        c = api.config(defaults())
        for k, v in defaults().items():
            c.setdefault(k, v)
        if not isinstance(c.get("series"), dict):
            c["series"] = {}
        return c

    # ------------------------------------------------------------ HTTP hacia Suwayomi
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # localhost: sin proxy del sistema

    def base_url(c):
        u = (c.get("url") or "").strip().rstrip("/")
        if not re.match(r"^https?://", u):
            raise SuwaError("La dirección de Suwayomi debe empezar con http:// o https://")
        return u

    def auth_headers(c):
        mode = c.get("auth")
        if mode == "basic":
            raw = f"{c.get('username', '')}:{c.get('password', '')}".encode()
            return {"Authorization": "Basic " + base64.b64encode(raw).decode()}
        if mode == "ui_login":
            if not state["token"]:
                login(c)
            return {"Authorization": "Bearer " + state["token"]}
        return {}

    def raw_request(c, path, data=None, headers=None, timeout=None, auth=True):
        url = base_url(c) + path
        h = {"User-Agent": "YotiCraft-suwayomi-bridge/1.0", **(headers or {})}
        if auth:
            h.update(auth_headers(c))
        req = urllib.request.Request(url, data=data, headers=h, method="POST" if data is not None else "GET")
        try:
            with opener.open(req, timeout=timeout or int(c.get("timeout") or 60)) as r:
                return r.status, r.headers.get("Content-Type", ""), r.read()
        except urllib.error.HTTPError as e:
            body = e.read()[:2000].decode("utf-8", "replace")
            if e.code == 401:
                raise SuwaError("Suwayomi pidió usuario y contraseña (401). Revisa la autenticación en la "
                                "configuración del addon.") from e
            raise SuwaError(f"Suwayomi respondió {e.code}: {body or e.reason}") from e
        except urllib.error.URLError as e:
            raise SuwaError(f"No se pudo conectar con Suwayomi en {url.split('/api')[0]}: {e.reason}. "
                            "¿Está abierto?") from e
        except TimeoutError as e:
            raise SuwaError("Suwayomi tardó demasiado en responder.") from e

    def _gql_once(c, query, variables, auth=True):
        body = json.dumps({"query": query, "variables": variables or {}}).encode()
        _, _, raw = raw_request(c, "/api/graphql", data=body,
                                headers={"Content-Type": "application/json", "Accept": "application/json"},
                                auth=auth)
        try:
            out = json.loads(raw.decode("utf-8", "replace"))
        except ValueError as e:
            raise SuwaError("Suwayomi no devolvió JSON. ¿La dirección es la del servidor?") from e
        if out.get("errors"):
            msg = "; ".join(str(x.get("message", x)) for x in out["errors"])[:1500]
            raise SuwaError(msg)
        return out.get("data") or {}

    def login(c):
        d = _gql_once(c, Q_LOGIN, {"u": c.get("username", ""), "p": c.get("password", "")}, auth=False)
        state["token"] = d["login"]["accessToken"]

    def gql(query, variables=None, c=None):
        c = c or cfg()
        try:
            return _gql_once(c, query, variables)
        except SuwaError as e:
            text = str(e).lower()
            if c.get("auth") == "ui_login" and ("unauthorized" in text or "401" in text or "token" in text):
                state["token"] = ""
                return _gql_once(c, query, variables)
            raise

    def fetch_image(path, c=None):
        """Descarga una imagen de Suwayomi. Solo rutas /api/v1/ (no se puede usar para pedir otra cosa)."""
        c = c or cfg()
        if not path.startswith("/api/v1/") or ".." in path or "://" in path:
            raise SuwaError("Ruta de imagen no permitida.")
        status, ctype, data = raw_request(c, path, timeout=max(30, int(c.get("timeout") or 60)))
        ctype = (ctype or "").split(";")[0].strip().lower()
        if not ctype.startswith("image/"):
            # algunas fuentes devuelven octet-stream: miramos los primeros bytes
            ctype = sniff(data) or ""
            if not ctype:
                raise SuwaError("Suwayomi no devolvió una imagen.")
        return ctype, data

    def sniff(data):
        if data[:3] == b"\xff\xd8\xff":
            return "image/jpeg"
        if data[:8] == b"\x89PNG\r\n\x1a\n":
            return "image/png"
        if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            return "image/webp"
        if data[:6] in (b"GIF87a", b"GIF89a"):
            return "image/gif"
        if data[4:12] in (b"ftypavif", b"ftypavis"):
            return "image/avif"
        return None

    def fail(e):
        raise HTTPException(502 if isinstance(e, SuwaError) else 500, str(e))

    def img_url(path):
        if not path:
            return ""
        if path.startswith("http"):
            # una fuente puede dar la miniatura con dirección completa: la usamos solo si es del mismo Suwayomi
            p = urllib.parse.urlparse(path)
            path = p.path + (("?" + p.query) if p.query else "")
        return f"/api/addons/{api.id}/img?p=" + urllib.parse.quote(path, safe="")

    def manga_out(m):
        m = dict(m or {})
        m["thumb"] = img_url(m.get("thumbnailUrl"))
        return m

    def require_download_allowed(request):
        if not is_local(request) and not cfg().get("allow_remote_download"):
            raise HTTPException(403, "Las descargas solo se hacen desde el PC (actívalo en la configuración "
                                     "del addon si quieres descargar desde la tablet).")

    # ------------------------------------------------------------ configuración
    @api.get("config", local_only=True)
    def get_config():
        c = dict(cfg())
        c["password"] = MASK if c.get("password") else ""
        return c

    @api.post("config", local_only=True)
    def set_config(body: dict):
        with lock:
            c = cfg()
            if "url" in body:
                c["url"] = str(body["url"] or "").strip().rstrip("/") or defaults()["url"]
            if body.get("auth") in ("none", "basic", "ui_login"):
                c["auth"] = body["auth"]
            if "username" in body:
                c["username"] = str(body["username"] or "")
            if "password" in body and body["password"] != MASK:
                c["password"] = str(body["password"] or "")
            for key, lo, hi in (("timeout", 5, 300), ("workers", 1, 8)):
                if key in body:
                    try:
                        c[key] = max(lo, min(hi, int(body[key])))
                    except (TypeError, ValueError):
                        pass
            if "pattern" in body:
                pat = str(body["pattern"] or "").strip()
                c["pattern"] = pat if "{num}" in pat or "{capitulo}" in pat else defaults()["pattern"]
            for key in ("comicinfo", "allow_remote_download"):
                if key in body:
                    c[key] = bool(body[key])
            if "default_folder" in body:
                c["default_folder"] = str(body["default_folder"] or "").strip()
            api.save_config(c)
            state["token"] = ""
        return {"ok": True}

    @api.get("status")
    def status():
        c = cfg()
        try:
            d = gql(Q_ABOUT, c=c)["aboutServer"]
            return {"ok": True, "server": d, "url": c.get("url")}
        except Exception as e:
            return {"ok": False, "error": str(e), "url": c.get("url")}

    # ------------------------------------------------------------ tiendas y extensiones
    @api.get("stores")
    def stores():
        try:
            return {"stores": gql(Q_STORES)["extensionStores"]["nodes"]}
        except Exception as e:
            fail(e)

    @api.post("stores/add", local_only=True)
    def store_add(body: dict):
        url = str(body.get("url") or "").strip()
        if not re.match(r"^https?://\S+$", url):
            raise HTTPException(400, "Pega la dirección (URL) del índice de la tienda de extensiones.")
        try:
            return {"store": gql(Q_ADD_STORE, {"u": url})["addExtensionStore"]["extensionStore"]}
        except Exception as e:
            fail(e)

    @api.post("stores/remove", local_only=True)
    def store_remove(body: dict):
        try:
            gql(Q_DEL_STORE, {"u": str(body.get("url") or "")})
            return {"ok": True}
        except Exception as e:
            fail(e)

    def ext_out(items):
        out = []
        for x in items or []:
            x = dict(x)
            x["icon"] = img_url(x.get("iconUrl"))
            out.append(x)
        return sorted(out, key=lambda x: (not x.get("isInstalled"), x.get("name", "").lower(), x.get("lang", "")))

    @api.get("extensions")
    def extensions(refresh: bool = False):
        try:
            if refresh:
                items = gql(Q_EXT_FETCH)["fetchExtensions"]["extensions"]
            else:
                items = gql(Q_EXT_LIST)["extensions"]["nodes"]
            return {"extensions": ext_out(items)}
        except Exception as e:
            fail(e)

    @api.post("extensions/update", local_only=True)
    def extension_update(body: dict):
        action = body.get("action")
        if action not in ("install", "uninstall", "update"):
            raise HTTPException(400, "Acción inválida.")
        try:
            d = gql(Q_EXT_UPDATE, {"id": str(body.get("pkgName") or ""), "p": {action: True}})
            ext = d["updateExtension"]["extension"]
            return {"extension": ext_out([ext])[0] if ext else None}
        except Exception as e:
            fail(e)

    # ------------------------------------------------------------ fuentes, explorar, ficha, capítulos
    def read_prefs():
        """Idiomas y +18 tal como los dejó la WebUI de Suwayomi (None si nunca se tocaron)."""
        try:
            nodes = gql(Q_PREFS, {"k": [META_LANGS, META_NSFW]})["metas"]["nodes"]
        except SuwaError:
            nodes = []
        meta = {n["key"]: n["value"] for n in nodes}
        langs = None
        if META_LANGS in meta:
            try:
                langs = json.loads(meta[META_LANGS])
            except ValueError:
                langs = [x for x in meta[META_LANGS].split(",") if x]
            if not isinstance(langs, list):
                langs = None
        nsfw = meta.get(META_NSFW)
        return {"langs": langs, "showNsfw": True if nsfw is None else nsfw == "true"}

    @api.get("sources")
    def sources():
        try:
            items = gql(Q_SOURCES)["sources"]["nodes"]
            for s in items:
                s["icon"] = img_url(s.get("iconUrl"))
                meta = {m["key"]: m["value"] for m in (s.pop("meta", None) or [])}
                s["enabled"] = meta.get(META_ENABLED, "true") != "false"
                s["isLocal"] = str(s.get("id")) == "0"
            items.sort(key=lambda s: (s["isLocal"], s.get("displayName", "").lower()))
            langs = sorted({s.get("lang") or "" for s in items if not s["isLocal"]})
            return {"sources": items, "langs": langs, "prefs": read_prefs()}
        except Exception as e:
            fail(e)

    @api.post("prefs")
    def set_prefs(body: dict):
        """Guarda idiomas, +18 y fuentes activadas en Suwayomi (los mismos que usa su WebUI)."""
        try:
            if isinstance(body.get("langs"), list):
                langs = [str(x) for x in body["langs"]][:300]
                gql(Q_SET_GLOBAL, {"k": META_LANGS, "v": json.dumps(langs)})
            if "showNsfw" in body:
                gql(Q_SET_GLOBAL, {"k": META_NSFW, "v": "true" if body["showNsfw"] else "false"})
            src = body.get("sources")
            if isinstance(src, dict) and src:
                on = [str(k) for k, v in src.items() if v]
                off = [str(k) for k, v in src.items() if not v]
                items = ([{"sourceIds": on, "metas": [{"key": META_ENABLED, "value": "true"}]}] if on else []) + \
                        ([{"sourceIds": off, "metas": [{"key": META_ENABLED, "value": "false"}]}] if off else [])
                gql(Q_SET_SOURCES, {"items": items})
            return {"ok": True, "prefs": read_prefs()}
        except Exception as e:
            fail(e)

    # ------------------------------------------------------------ biblioteca de Suwayomi
    @api.get("library")
    def library():
        try:
            d = gql(Q_LIBRARY)
            cats = sorted(d["categories"]["nodes"], key=lambda c: c.get("order", 0))
            mangas = []
            for m in d["mangas"]["nodes"]:
                m = manga_out(m)
                m["categoryIds"] = [c["id"] for c in (m.pop("categories", None) or {}).get("nodes", [])]
                mangas.append(m)
            mangas.sort(key=lambda m: m.get("title", "").lower())
            return {"categories": cats, "mangas": mangas}
        except Exception as e:
            fail(e)

    @api.post("library/set")
    def library_set(body: dict):
        try:
            d = gql(Q_SET_LIBRARY, {"id": int(body.get("id")), "v": bool(body.get("inLibrary"))})
            return d["updateManga"]["manga"]
        except (TypeError, ValueError):
            raise HTTPException(400, "Falta la serie.")
        except Exception as e:
            fail(e)

    @api.post("browse")
    def browse(body: dict):
        kind = str(body.get("type") or "POPULAR").upper()
        if kind not in ("POPULAR", "LATEST", "SEARCH"):
            kind = "POPULAR"
        query = str(body.get("query") or "").strip() or None
        if kind == "SEARCH" and not query:
            kind = "POPULAR"
        try:
            page = max(1, int(body.get("page") or 1))
        except (TypeError, ValueError):
            page = 1
        try:
            d = gql(Q_BROWSE, {"s": str(body.get("source") or ""), "t": kind, "p": page, "q": query})
            r = d["fetchSourceManga"]
            return {"hasNextPage": r["hasNextPage"], "mangas": [manga_out(m) for m in r["mangas"]], "page": page}
        except Exception as e:
            fail(e)

    def chapters_sorted(chs):
        return sorted(chs or [], key=lambda ch: (ch.get("sourceOrder", 0)), reverse=True)

    @api.post("manga")
    def manga(body: dict):
        try:
            mid = int(body.get("id"))
        except (TypeError, ValueError):
            raise HTTPException(400, "Falta el id de la serie.")
        refresh = bool(body.get("refresh", True))
        try:
            try:
                m = gql(Q_MANGA_FETCH, {"id": mid})["fetchManga"]["manga"] if refresh else gql(Q_MANGA, {"id": mid})["manga"]
            except SuwaError:
                m = gql(Q_MANGA, {"id": mid})["manga"]  # la fuente falló: usamos lo que Suwayomi ya tenía
            try:
                chs = gql(Q_CHAPTERS_FETCH, {"id": mid})["fetchChapters"]["chapters"] if refresh else None
            except SuwaError as e:
                chs = None
                m["chapterError"] = str(e)
            if chs is None:
                chs = gql(Q_CHAPTERS, {"id": mid})["chapters"]["nodes"]
            return {"manga": manga_out(m), "chapters": chapters_sorted(chs), "local": local_info(mid, m)}
        except HTTPException:
            raise
        except Exception as e:
            fail(e)

    @api.post("pages")
    def pages(body: dict):
        try:
            d = gql(Q_PAGES, {"id": int(body.get("chapterId"))})["fetchChapterPages"]
            return {"chapter": d["chapter"], "pages": [img_url(p) for p in d["pages"]]}
        except (TypeError, ValueError):
            raise HTTPException(400, "Falta el id del capítulo.")
        except Exception as e:
            fail(e)

    @api.get("img")
    def img(p: str):
        try:
            ctype, data = fetch_image(p)
        except SuwaError as e:
            raise HTTPException(404, str(e))
        return Response(data, media_type=ctype, headers={"Cache-Control": "private, max-age=86400"})

    # ------------------------------------------------------------ carpetas y series locales
    def entry(mid):
        return (cfg().get("series") or {}).get(str(mid)) or {}

    def chapter_filename(c, title, ch):
        num = fmt_num(ch.get("chapterNumber"))
        name = safe_name(ch.get("name") or "")
        pat = c.get("pattern") or defaults()["pattern"]
        if not num:  # capítulo sin número (extra, oneshot…): usamos su nombre
            pat = re.sub(r"\s*(Cap(?:[ií]tulo)?|Ch(?:apter)?)?\s*\{num\}", " {capitulo}", pat).strip()
        text = (pat.replace("{serie}", safe_name(title)).replace("{num}", num)
                .replace("{capitulo}", name).replace("{scan}", safe_name(ch.get("scanlator") or "")))
        text = re.sub(r"\s*\[\s*\]|\(\s*\)", "", text)
        return safe_name(text, 180) + ".cbz"

    def scan_folder(folder, title):
        """Capítulos que ya están en la carpeta: archivos (cbz, zip, cbr, pdf…) y carpetas con imágenes."""
        out = []
        p = Path(folder)
        if not folder or not p.is_dir():
            return out
        try:
            items = list(p.iterdir())
        except OSError:
            return out
        for f in items:
            if f.name.startswith(".") or f.name.endswith(".part"):
                continue
            if f.is_file() and f.suffix.lower() in ARCHIVE_EXT:
                kind = "archivo"
            elif f.is_dir():
                try:
                    if not any(x.suffix.lower() in IMAGE_EXT for x in f.iterdir()):
                        continue
                except OSError:
                    continue
                kind = "carpeta"
            else:
                continue
            out.append({"name": f.name, "num": number_from_name(f.name, title), "kind": kind})
        out.sort(key=lambda x: (x["num"] is None, x["num"] or 0, x["name"].lower()))
        return out

    def local_info(mid, m=None):
        e = entry(mid)
        title = e.get("title") or (m or {}).get("title") or ""
        folder = e.get("folder") or ""
        files = scan_folder(folder, title)
        return {"folder": folder, "exists": bool(folder) and Path(folder).is_dir(), "files": files,
                "nums": sorted({f["num"] for f in files if f["num"] is not None}),
                "names": [f["name"] for f in files], "yoti_series": e.get("yoti_series"),
                "default_folder": cfg().get("default_folder") or "",
                "suggested": str(Path(cfg().get("default_folder")) / safe_name(title))
                if cfg().get("default_folder") and title else ""}

    @api.get("local/{mid}")
    def local(mid: int):
        return local_info(mid)

    @api.post("local/{mid}", local_only=True)
    def set_local(mid: int, body: dict):
        folder = str(body.get("folder") or "").strip().strip('"')
        if not folder:
            raise HTTPException(400, "Indica una carpeta.")
        p = Path(folder).expanduser()
        if not p.is_absolute():
            raise HTTPException(400, "Usa una ruta completa, por ejemplo D:\\Manga\\Mi serie")
        if not p.exists():
            if not body.get("create"):
                raise HTTPException(400, f"La carpeta no existe: {p}")
            try:
                p.mkdir(parents=True, exist_ok=True)
            except OSError as e:
                raise HTTPException(400, f"No se pudo crear la carpeta: {e}")
        elif not p.is_dir():
            raise HTTPException(400, "Esa ruta es un archivo, no una carpeta.")
        with lock:
            c = cfg()
            e = c["series"].get(str(mid)) or {}
            e.update({"folder": str(p), "title": str(body.get("title") or e.get("title") or ""),
                      "source": str(body.get("source") or e.get("source") or "")})
            c["series"][str(mid)] = e
            if body.get("remember_parent"):
                c["default_folder"] = str(p.parent)
            api.save_config(c)
        return local_info(mid)

    @api.get("dirs", local_only=True)
    def dirs(path: str = ""):
        """Explorador de carpetas del PC (para elegir dónde guardar)."""
        path = path.strip().strip('"')
        if not path:
            if os.name == "nt":
                roots = [f"{d}:\\" for d in string.ascii_uppercase if os.path.exists(f"{d}:\\")]
            else:
                roots = ["/", str(Path.home())]
            return {"path": "", "parent": None, "dirs": [{"name": r, "path": r} for r in roots]}
        p = Path(path)
        if not p.is_dir():
            raise HTTPException(400, f"No existe la carpeta: {path}")
        try:
            sub = sorted((x for x in p.iterdir() if x.is_dir() and not x.name.startswith(("$", "."))),
                         key=lambda x: x.name.lower())
        except OSError as e:
            raise HTTPException(400, f"No se pudo abrir: {e}")
        parent = str(p.parent) if p.parent != p else ""
        return {"path": str(p), "parent": parent, "dirs": [{"name": x.name, "path": str(x)} for x in sub[:500]]}

    @api.post("pick-folder", local_only=True)
    def pick_folder(body: dict = None):
        """Ventana nativa para elegir carpeta (en el PC). Si no se puede abrir, usa el explorador del addon."""
        start = str((body or {}).get("start") or "")
        try:
            import tkinter
            from tkinter import filedialog
            root = tkinter.Tk()
            root.withdraw()
            root.attributes("-topmost", True)
            chosen = filedialog.askdirectory(initialdir=start or None, title="Carpeta de la serie", parent=root)
            root.destroy()
            return {"ok": True, "folder": str(Path(chosen)) if chosen else ""}
        except Exception as e:
            return {"ok": False, "error": f"No se pudo abrir la ventana de carpetas: {e}"}

    @api.post("open-local/{mid}", local_only=True)
    def open_local(mid: int):
        folder = entry(mid).get("folder")
        if not folder or not Path(folder).is_dir():
            raise HTTPException(400, "Esta serie todavía no tiene carpeta.")
        try:
            if os.name == "nt":
                os.startfile(folder)  # noqa: S606 (carpeta elegida por el usuario)
            else:
                import subprocess
                subprocess.Popen(["xdg-open" if os.name != "darwin" else "open", folder])
        except Exception as e:
            raise HTTPException(500, str(e))
        return {"ok": True}

    # ------------------------------------------------------------ descargas en CBZ
    jobs = {}          # id -> estado
    order = []         # ids en orden
    work = queue.Queue()

    def comic_info(m, ch, pages_n, lang):
        def tag(name, value):
            return f"  <{name}>{xml_escape(str(value))}</{name}>\n" if value not in (None, "", []) else ""
        num = ch.get("chapterNumber")
        num_txt = (str(int(num)) if float(num).is_integer() else str(num)) if num is not None and num >= 0 else ""
        return ('<?xml version="1.0" encoding="utf-8"?>\n'
                '<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
                'xmlns:xsd="http://www.w3.org/2001/XMLSchema">\n'
                + tag("Title", ch.get("name"))
                + tag("Series", m.get("title"))
                + tag("Number", num_txt)
                + tag("Summary", m.get("description"))
                + tag("Writer", m.get("author"))
                + tag("Penciller", m.get("artist"))
                + tag("Genre", ", ".join(m.get("genre") or []))
                + tag("ScanInformation", ch.get("scanlator"))
                + tag("Web", ch.get("realUrl") or m.get("realUrl"))
                + tag("PageCount", pages_n)
                + tag("LanguageISO", lang)
                + "</ComicInfo>\n")

    def download_chapter(job, ch):
        c = cfg()
        m = job["manga"]
        folder = Path(job["folder"])
        folder.mkdir(parents=True, exist_ok=True)
        fname = chapter_filename(c, m.get("title"), ch)
        target = folder / fname
        if not job.get("overwrite"):
            if target.exists():
                return "existe", fname
            key = num_key(ch.get("chapterNumber"))
            if key is not None and key in job["existing"]:  # ya está con otro nombre (otra fuente, otro programa)
                return "existe", job["existing"][key]
        d = gql(Q_PAGES, {"id": int(ch["id"])}, c=c)["fetchChapterPages"]
        paths = d["pages"]
        if not paths:
            raise SuwaError("El capítulo no tiene páginas.")
        job["page_total"], job["page_done"] = len(paths), 0
        results = [None] * len(paths)

        def one(i):
            last = None
            for attempt in range(3):
                if job["cancel"]:
                    return
                try:
                    results[i] = fetch_image(paths[i], c)
                    job["page_done"] += 1
                    return
                except SuwaError as e:
                    last = e
                    time.sleep(1.5 * (attempt + 1))
            raise SuwaError(f"página {i + 1}: {last}")

        with ThreadPoolExecutor(max_workers=int(c.get("workers") or 4)) as pool:
            for f in [pool.submit(one, i) for i in range(len(paths))]:
                f.result()
        if job["cancel"]:
            return "cancelado", fname
        tmp = target.with_name(target.name + ".part")
        width = max(3, len(str(len(paths))))
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as z:  # las imágenes ya vienen comprimidas
            for i, (ctype, data) in enumerate(results, 1):
                z.writestr(f"{i:0{width}d}{MIME_EXT.get(ctype, '.jpg')}", data)
            if c.get("comicinfo", True):
                lang = (m.get("source") or {}).get("lang") or ""
                z.writestr("ComicInfo.xml", comic_info(m, ch, len(paths), lang if lang not in ("all", "other") else ""))
        os.replace(tmp, target)
        key = num_key(ch.get("chapterNumber"))
        if key is not None:
            job["existing"][key] = fname
        return "ok", fname

    def worker():
        while True:
            jid = work.get()
            job = jobs.get(jid)
            if not job or job["cancel"]:
                if job:
                    job["state"] = "cancelado"
                continue
            job["state"] = "descargando"
            job["existing"] = {num_key(f["num"]): f["name"]
                               for f in scan_folder(job["folder"], job["manga"].get("title")) if f["num"] is not None}
            for ch in job["chapters"]:
                if job["cancel"]:
                    break
                job["current"] = ch.get("name")
                try:
                    res, fname = download_chapter(job, ch)
                    job["results"].append({"id": ch["id"], "name": ch.get("name"), "file": fname, "result": res})
                except Exception as e:
                    job["results"].append({"id": ch["id"], "name": ch.get("name"), "result": "error", "error": str(e)})
                    api.log(f"error en {ch.get('name')}: {e}")
                job["done"] += 1
            job["current"] = ""
            job["state"] = "cancelado" if job["cancel"] else "terminado"
            job["finished"] = time.time()

    threading.Thread(target=worker, name="suwayomi-bridge-descargas", daemon=True).start()

    def job_public(j):
        return {k: v for k, v in j.items() if k not in ("chapters", "manga", "existing")} | {
            "title": j["manga"].get("title"), "total": len(j["chapters"])}

    @api.post("download")
    def download(body: dict, request: Request):
        require_download_allowed(request)
        try:
            mid = int(body.get("mangaId"))
        except (TypeError, ValueError):
            raise HTTPException(400, "Falta la serie.")
        e = entry(mid)
        folder = e.get("folder")
        if not folder:
            raise HTTPException(400, "Primero elige la carpeta de esta serie.")
        ids = {int(x) for x in body.get("chapterIds") or []}
        if not ids:
            raise HTTPException(400, "No elegiste capítulos.")
        try:
            m = gql(Q_MANGA, {"id": mid})["manga"]
            chs = [ch for ch in gql(Q_CHAPTERS, {"id": mid})["chapters"]["nodes"] if int(ch["id"]) in ids]
        except Exception as ex:
            fail(ex)
        chs.sort(key=lambda ch: ch.get("sourceOrder", 0))  # del más antiguo al más nuevo
        jid = uuid.uuid4().hex[:10]
        jobs[jid] = {"id": jid, "mangaId": mid, "manga": m, "chapters": chs, "folder": folder,
                     "overwrite": bool(body.get("overwrite")), "state": "en cola", "done": 0, "results": [],
                     "current": "", "page_done": 0, "page_total": 0, "cancel": False, "created": time.time(),
                     "existing": {}}
        order.append(jid)
        while len(order) > 30:  # guardar solo las últimas
            jobs.pop(order.pop(0), None)
        work.put(jid)
        return job_public(jobs[jid])

    @api.get("jobs")
    def list_jobs():
        return {"jobs": [job_public(jobs[j]) for j in reversed(order) if j in jobs]}

    @api.post("jobs/{jid}/cancel")
    def cancel_job(jid: str, request: Request):
        require_download_allowed(request)
        if jid in jobs:
            jobs[jid]["cancel"] = True
        return {"ok": True}

    # ------------------------------------------------------------ importar a YotiCraft
    @api.post("import")
    def import_chapter(body: dict):
        """Crea un capítulo de YotiCraft con las páginas de un CBZ descargado (dentro de la serie)."""
        srv = api.server
        try:
            mid = int(body.get("mangaId"))
        except (TypeError, ValueError):
            raise HTTPException(400, "Falta la serie.")
        e = entry(mid)
        folder = Path(e.get("folder") or "")
        name = Path(str(body.get("file") or "")).name
        src = folder / name
        if not e.get("folder") or not name or not src.is_file() or src.suffix.lower() not in (".cbz", ".zip"):
            raise HTTPException(400, "Ese capítulo no está descargado en CBZ en la carpeta de la serie.")
        title = e.get("title") or str(body.get("title") or "") or folder.name
        with lock:
            c = cfg()
            e = c["series"].get(str(mid)) or {}
            sid = e.get("yoti_series")
            if not srv.get_series(sid):
                found = next((s for s in srv.list_series()
                              if str(s.get("name", "")).strip().lower() == title.strip().lower()), None)
                sid = (found or srv.new_series({"name": title, "type": "serie"}))["id"]
                e["yoti_series"] = sid
                c["series"][str(mid)] = e
                api.save_config(c)
        num = number_from_name(name, title)
        chapter = ("" if num is None else (str(int(num)) if float(num).is_integer() else str(num)))
        pid = srv.create_project("" if chapter else Path(name).stem, sid, chapter)
        token = srv._REQ_PROJECT.set(pid)
        try:
            img_ext = getattr(srv, "IMG_EXT", IMAGE_EXT)
            nat = getattr(srv, "natural_key", lambda s: s)
            new = []
            with zipfile.ZipFile(src) as z:
                names = sorted((n for n in z.namelist()
                                if Path(n).suffix.lower() in img_ext and not n.startswith("__MACOSX")), key=nat)
                for n in names:
                    new.append(srv.add_image_bytes(n, z.read(n)))
            with srv.LOCK:
                srv.save_index(srv.load_index() + new)
        finally:
            srv._REQ_PROJECT.reset(token)
        return {"project": pid, "series": sid, "pages": len(new), "chapter": chapter}

    api.log("listo · configura la dirección de Suwayomi en Complementos → Biblioteca Suwayomi")
