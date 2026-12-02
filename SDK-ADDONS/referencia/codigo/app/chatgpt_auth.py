"""
Usar tu plan de ChatGPT (Plus o Pro) para traducir, con el inicio de sesión oficial «Sign in with ChatGPT»
(sin API key). Basado en el mismo flujo que usa el Glosario de personajes.

La sesión se guarda en data/chatgpt-auth.json. NO lo compartas: con ese archivo se usa tu cuenta.
Docs: https://developers.openai.com/siwc/token-sharing-open-source
"""

import base64
import hashlib
import hmac
import json
import os
import secrets
import ssl
import threading
import time
import urllib.error
import urllib.request
import uuid
import webbrowser
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlparse

import httpx

DATA = Path(__file__).resolve().parent.parent / "data"
AUTH = DATA / "chatgpt-auth.json"
HOST = DATA / "chatgpt-host.json"
ISSUER = "https://auth.openai.com"
AUTORIZAR = ISSUER + "/api/accounts/authorize"
TOKEN = ISSUER + "/api/accounts/oauth/token"
API = "https://api.openai.com/v1"
NOMBRE_APP = "YotiCraft"
ALCANCES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
PUERTOS = (1470, 1471, 1472, 0)  # el Glosario usa 1460-1462: así no chocan si están los dos abiertos

_candado = threading.RLock()
_estado = {"pendiente": None, "error": "", "oidc": None, "jwks": None, "modelos": None, "url": ""}
_opciones = {"json": True}  # se apaga sola si la cuenta no admite el modo JSON


class ErrorChatGPT(Exception):
    pass


class LimiteDeUso(ErrorChatGPT):
    """Se llegó al límite del plan: no tiene sentido reintentar ahora."""


class Saturado(ErrorChatGPT):
    """Error pasajero (429/5xx): se puede reintentar."""


# ---------------------------------------------------------------- red

def _contexto_ssl():
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


SSL_CTX = _contexto_ssl()


def _abrir(req, timeout):
    try:
        return urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX)
    except urllib.error.HTTPError:
        raise
    except urllib.error.URLError as e:
        if isinstance(e.reason, ssl.SSLError):
            raise ErrorChatGPT(f"No se pudo verificar el certificado de la conexión ({e.reason}). "
                               "Prueba:  pip install -U certifi  y revisa la fecha y hora del PC.")
        raise ErrorChatGPT(f"Sin conexión con OpenAI: {e.reason}")


def _http_json(url, form=None, cabeceras=None, timeout=30):
    cab = dict(cabeceras or {})
    cuerpo = None
    if form is not None:
        cuerpo = urlencode(form).encode("ascii")
        cab["Content-Type"] = "application/x-www-form-urlencoded"
    req = urllib.request.Request(url, data=cuerpo, headers=cab, method="POST" if cuerpo is not None else "GET")
    try:
        with _abrir(req, timeout) as r:
            t = r.read().decode("utf-8", "replace")
            return r.status, (json.loads(t) if t.strip() else {})
    except urllib.error.HTTPError as e:
        t = e.read().decode("utf-8", "replace")
        try:
            return e.code, json.loads(t)
        except ValueError:
            return e.code, {"detail": t[:400]}


def _b64d(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _b64e(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode("ascii")


def _escribir(ruta: Path, datos):
    ruta.parent.mkdir(parents=True, exist_ok=True)
    tmp = ruta.with_name(ruta.name + ".tmp")
    tmp.write_text(json.dumps(datos, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, ruta)
    try:
        os.chmod(ruta, 0o600)
    except OSError:
        pass


def _leer(ruta: Path):
    try:
        return json.loads(ruta.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _oidc():
    if not _estado["oidc"]:
        st, d = _http_json(ISSUER + "/.well-known/openid-configuration")
        if st != 200 or "jwks_uri" not in d:
            raise ErrorChatGPT(f"No se pudo leer la configuración de inicio de sesión de OpenAI ({st}).")
        _estado["oidc"] = d
    return _estado["oidc"]


def _verificar_rs256(mensaje, firma, jwk):
    n = int.from_bytes(_b64d(jwk["n"]), "big")
    e = int.from_bytes(_b64d(jwk["e"]), "big")
    k = (n.bit_length() + 7) // 8
    if len(firma) != k:
        return False
    em = pow(int.from_bytes(firma, "big"), e, n).to_bytes(k, "big")
    info = bytes.fromhex("3031300d060960864801650304020105000420") + hashlib.sha256(mensaje).digest()
    return hmac.compare_digest(em, b"\x00\x01" + b"\xff" * (k - len(info) - 3) + b"\x00" + info)


def _validar_id_token(tok, client_id, nonce):
    try:
        c64, p64, f64 = tok.split(".")
        cab, carga = json.loads(_b64d(c64)), json.loads(_b64d(p64))
    except Exception:
        raise ErrorChatGPT("OpenAI devolvió un ID token ilegible.")
    if cab.get("alg") != "RS256":
        raise ErrorChatGPT(f"Algoritmo de firma no compatible: {cab.get('alg')}.")
    claves = []
    for intento in range(2):
        if not _estado["jwks"] or intento:
            _, _estado["jwks"] = _http_json(_oidc()["jwks_uri"])
        claves = [k for k in (_estado["jwks"] or {}).get("keys", []) if k.get("kid") == cab.get("kid")]
        if claves:
            break
    if not claves or not _verificar_rs256(f"{c64}.{p64}".encode("ascii"), _b64d(f64), claves[0]):
        raise ErrorChatGPT("La firma del ID token no es válida.")
    aud = carga.get("aud")
    if carga.get("iss") != ISSUER or client_id not in (aud if isinstance(aud, list) else [aud]):
        raise ErrorChatGPT("El ID token no corresponde a esta app.")
    if carga.get("exp", 0) < time.time() - 60 or carga.get("nonce") != nonce:
        raise ErrorChatGPT("El ID token no corresponde a este inicio de sesión.")
    return carga


def _host_id():
    h = _leer(HOST)
    if not h.get("ext_agent_host_id"):
        h = {"ext_agent_host_id": f"urn:uuid:{uuid.uuid4()}"}
        _escribir(HOST, h)
    return h["ext_agent_host_id"]


# ---------------------------------------------------------------- inicio de sesión

def estado() -> dict:
    c = _leer(AUTH)
    conectado = bool(c.get("access_token") and c.get("refresh_token"))
    p = _estado["pendiente"]
    pend = bool(p and time.time() - p["inicio"] < 600)
    return {"conectado": conectado, "email": c.get("email", ""),
            "plan_habilitado": conectado and "chatgpt.tokens.use.direct" in c.get("scopes", []),
            "pendiente": pend, "url": _estado["url"] if pend else "", "error": _estado["error"]}


class _Callback(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        u = urlparse(self.path)
        if u.path != "/auth/callback":
            self.send_response(404)
            self.end_headers()
            return
        ok, msg = _completar({k: v[0] for k, v in parse_qs(u.query).items()})
        html = ("<!doctype html><meta charset='utf-8'><title>YotiCraft</title><body style='font-family:system-ui;"
                f"max-width:34rem;margin:15vh auto;padding:0 1rem;line-height:1.5'><h1 style='font-size:1.4rem'>"
                f"{'Listo' if ok else 'No se pudo conectar'}</h1><p>{msg}</p></body>").encode("utf-8")
        self.send_response(200 if ok else 400)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(html)))
        self.end_headers()
        self.wfile.write(html)
        threading.Thread(target=self.server.shutdown, daemon=True).start()


def conectar(abrir_navegador=True) -> str:
    """Abre el navegador del PC para iniciar sesión. Devuelve la URL (por si no se abre sola)."""
    with _candado:
        viejo = _estado["pendiente"]
        if viejo:
            threading.Thread(target=viejo["srv"].shutdown, daemon=True).start()
        srv = None
        for puerto in PUERTOS:
            try:
                srv = ThreadingHTTPServer(("127.0.0.1", puerto), _Callback)
                break
            except OSError:
                continue
        if not srv:
            raise ErrorChatGPT("No se pudo abrir un puerto local para el inicio de sesión.")
        redirect = f"http://127.0.0.1:{srv.server_address[1]}/auth/callback"
        verif = _b64e(secrets.token_bytes(48))
        st, nonce = secrets.token_urlsafe(24), secrets.token_urlsafe(24)
        cred = _leer(AUTH)
        cid = cred.get("client_id") or "dynamic_agent_client"
        q = {"client_id": cid, "ext_agent_host_id": _host_id(), "response_type": "code", "redirect_uri": redirect,
             "scope": ALCANCES, "resource": API, "state": st, "nonce": nonce, "code_challenge_method": "S256",
             "code_challenge": _b64e(hashlib.sha256(verif.encode("ascii")).digest())}
        if cid == "dynamic_agent_client":
            q["agent_name_hint"] = NOMBRE_APP
        else:
            if cred.get("id_token"):
                q["id_token_hint"] = cred["id_token"]
            if cred.get("email"):
                q["login_hint"] = cred["email"]
        url = AUTORIZAR + "?" + urlencode(q)
        _estado["pendiente"] = {"estado": st, "nonce": nonce, "verif": verif, "redirect": redirect,
                                "client_id": cid, "inicio": time.time(), "srv": srv}
        _estado["error"], _estado["url"] = "", url
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        t = threading.Timer(600, srv.shutdown)
        t.daemon = True
        t.start()
    if abrir_navegador:
        try:
            webbrowser.open(url)
        except Exception:
            pass
    return url


def _completar(q):
    p = _estado["pendiente"]
    try:
        if not p or q.get("state") != p["estado"]:
            raise ErrorChatGPT("Este inicio de sesión ya no es válido. Vuelve a pulsar «Conectar con ChatGPT».")
        if q.get("error"):
            raise ErrorChatGPT("Cancelaste el permiso." if q["error"] == "access_denied" else f"Error: {q['error']}")
        cid = p["client_id"]
        if cid == "dynamic_agent_client":
            cid = q.get("client_id", "")
            if not cid:
                raise ErrorChatGPT("El registro no se completó.")
            previo = _leer(AUTH)
            if not previo.get("client_id"):  # se guarda ya, por si el canje falla
                previo.update({"client_id": cid, "ext_agent_host_id": _host_id()})
                _escribir(AUTH, previo)
        elif q.get("client_id") and q["client_id"] != cid:
            raise ErrorChatGPT("La respuesta corresponde a otra registración.")
        st, tok = _http_json(TOKEN, form={"grant_type": "authorization_code", "client_id": cid, "code": q.get("code", ""),
                                          "code_verifier": p["verif"], "redirect_uri": p["redirect"], "resource": API})
        if st != 200:
            raise ErrorChatGPT(f"No se pudo canjear el código ({st}): {tok.get('error_description') or tok.get('error') or tok}")
        ident = _validar_id_token(tok.get("id_token", ""), cid, p["nonce"])
        alcances = (tok.get("scope") or q.get("scope", "")).replace("+", " ").split()
        _escribir(AUTH, {"email": ident.get("email", ""), "issuer": ISSUER, "subject": ident.get("sub", ""),
                         "client_id": cid, "ext_agent_host_id": _host_id(), "id_token": tok.get("id_token", ""),
                         "access_token": tok.get("access_token", ""), "refresh_token": tok.get("refresh_token", ""),
                         "expira": time.time() + int(tok.get("expires_in", 3600)), "scopes": sorted(alcances),
                         "saved_at": datetime.now(timezone.utc).isoformat()})
        _estado["pendiente"], _estado["modelos"], _estado["url"] = None, None, ""
        if "chatgpt.tokens.use.direct" not in alcances:
            _estado["error"] = "Iniciaste sesión, pero sin permiso para usar tu plan de ChatGPT. Vuelve a conectar y acéptalo."
            return False, _estado["error"]
        return True, f"El traductor ya puede usar tu plan de ChatGPT ({ident.get('email', '')}). Puedes cerrar esta pestaña."
    except ErrorChatGPT as e:
        _estado["error"] = str(e)
        return False, str(e)
    except Exception as e:
        _estado["error"] = f"Error inesperado: {e}"
        return False, _estado["error"]


def token() -> str:
    with _candado:
        c = _leer(AUTH)
        if not c.get("refresh_token"):
            raise ErrorChatGPT("ChatGPT no está conectado: ve a Configuración y pulsa «Conectar con ChatGPT».")
        if "chatgpt.tokens.use.direct" not in c.get("scopes", []):
            raise ErrorChatGPT("Falta el permiso para usar tu plan de ChatGPT. Vuelve a conectar en Configuración.")
        if c.get("access_token") and c.get("expira", 0) - time.time() > 300:
            return c["access_token"]
        st, tok = _http_json(TOKEN, form={"grant_type": "refresh_token", "client_id": c["client_id"],
                                          "refresh_token": c["refresh_token"], "resource": API})
        if st != 200:
            if tok.get("error") in ("invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired",
                                    "refresh_token_invalidated", "refresh_token_reused"):
                c.pop("access_token", None)
                c.pop("refresh_token", None)
                _escribir(AUTH, c)
                raise ErrorChatGPT("La sesión de ChatGPT caducó. Vuelve a conectar en Configuración.")
            raise ErrorChatGPT(f"No se pudo renovar la sesión de ChatGPT ({st}).")
        c.update({"access_token": tok["access_token"], "refresh_token": tok.get("refresh_token", c["refresh_token"]),
                  "expira": time.time() + int(tok.get("expires_in", 3600))})
        if tok.get("scope"):
            c["scopes"] = sorted(tok["scope"].split())
        if tok.get("id_token"):
            c["id_token"] = tok["id_token"]
        _escribir(AUTH, c)
        return c["access_token"]


def modelos() -> list:
    if _estado["modelos"] is None:
        st, d = _http_json(API + "/models", cabeceras={"Authorization": f"Bearer {token()}"})
        if st != 200:
            raise ErrorChatGPT(f"No se pudo leer la lista de modelos ({st}).")
        _estado["modelos"] = [{"slug": m["slug"], "nombre": m.get("display_name") or m["slug"]}
                              for m in d.get("models", []) if m.get("visibility") == "list" and m.get("slug")]
    return _estado["modelos"]


def desconectar() -> bool:
    c = _leer(AUTH)
    ok = True
    if c.get("refresh_token"):
        try:
            st, _ = _http_json(_oidc()["revocation_endpoint"], form={
                "token": c["refresh_token"], "token_type_hint": "refresh_token", "client_id": c["client_id"]})
            ok = st == 200
        except Exception:
            ok = False
    for k in ("access_token", "refresh_token", "id_token", "expira"):
        c.pop(k, None)
    _escribir(AUTH, c)
    _estado["modelos"] = None
    return ok


# ---------------------------------------------------------------- pedirle algo a ChatGPT

def editar_imagen(modelo: str, prompt: str, img_b64: str, mask_b64: str, timeout=None) -> str:
    """Le pide a tu plan que edite una imagen (herramienta de imágenes de la API Responses). Lo transparente de
    la máscara PNG es lo que se repinta. Devuelve la imagen nueva en base64. Si el plan no permite editar
    imágenes desde apps, lo dice con un error claro (no se reintenta)."""
    if not modelo:
        lista = modelos()
        if not lista:
            raise ErrorChatGPT("Tu cuenta de ChatGPT no tiene modelos disponibles para apps.")
        modelo = lista[0]["slug"]
    cuerpo = {"model": modelo, "store": False, "stream": True,
              "input": [{"role": "user", "content": [
                  {"type": "input_text", "text": prompt},
                  {"type": "input_image", "image_url": f"data:image/png;base64,{img_b64}"}]}],
              "tools": [{"type": "image_generation", "action": "edit",
                         "input_image_mask": {"image_url": f"data:image/png;base64,{mask_b64}"}}],
              "tool_choice": {"type": "image_generation"}}
    cab = {"Content-Type": "application/json", "Authorization": f"Bearer {token()}", "Accept": "text/event-stream"}
    no_puede = ("Tu plan de ChatGPT no permite editar imágenes desde apps. Usa LaMa, o una API key de OpenAI o "
                "Gemini (⚙ Configuración) en el motor de «Borrar IA».")
    with httpx.Client(timeout=timeout or httpx.Timeout(600.0, connect=20.0)) as cli:
        with cli.stream("POST", API + "/responses", headers=cab, json=cuerpo) as r:
            if r.status_code != 200:
                t = r.read().decode("utf-8", "replace")
                try:
                    d = json.loads(t)
                except ValueError:
                    d = {"detail": t[:300]}
                err = d.get("error") if isinstance(d.get("error"), dict) else {}
                codigo = err.get("code", "")
                if codigo == "subscription_sharing_usage_limit_exceeded":
                    raise LimiteDeUso("Llegaste al límite de uso de tu plan de ChatGPT: vuelve a intentarlo más tarde "
                                      "(revisa chatgpt.com/settings/usage).")
                if codigo in ("subscription_sharing_unsupported_capability", "subscription_sharing_user_not_eligible"):
                    raise ErrorChatGPT(no_puede)
                msg = err.get("message") or d.get("detail") or t[:200]
                if r.status_code in (429, 500, 502, 503, 504):
                    raise Saturado(f"ChatGPT respondió con error {r.status_code}: {msg}")
                raise ErrorChatGPT(f"ChatGPT respondió con error {r.status_code}: {msg}")
            for linea in r.iter_lines():
                linea = linea.strip()
                if not linea.startswith("data:"):
                    continue
                try:
                    ev = json.loads(linea[5:].strip())
                except ValueError:
                    continue
                tipo = ev.get("type", "")
                item = ev.get("item") or {}
                if tipo == "response.output_item.done" and item.get("type") == "image_generation_call" and item.get("result"):
                    return item["result"]
                if tipo in ("response.failed", "error"):
                    err = (ev.get("response") or {}).get("error") or ev.get("error") or {}
                    code = err.get("code") if isinstance(err, dict) else str(err)
                    if code == "subscription_sharing_usage_limit_exceeded":
                        raise LimiteDeUso("Llegaste al límite de uso de tu plan de ChatGPT: vuelve a intentarlo más tarde.")
                    if code == "subscription_sharing_unsupported_capability":
                        raise ErrorChatGPT(no_puede)
                    msg = err.get("message") if isinstance(err, dict) else ""
                    raise ErrorChatGPT(f"ChatGPT no pudo editar la imagen ({code}){': ' + msg if msg else ''}")
    raise ErrorChatGPT("ChatGPT respondió sin imagen (puede que haya rechazado el pedido). Prueba con LaMa u otro motor.")


def responder(modelo: str, prompt: str, image=None, json_mode=True, timeout=None) -> str:
    """Una respuesta de texto (o JSON) del modelo. image = (b64, mime) o None."""
    if not modelo:
        lista = modelos()
        if not lista:
            raise ErrorChatGPT("Tu cuenta de ChatGPT no tiene modelos disponibles para apps.")
        modelo = lista[0]["slug"]
    content = [{"type": "input_text", "text": prompt}]
    if image:
        content.append({"type": "input_image", "image_url": f"data:{image[1]};base64,{image[0]}"})
    cuerpo = {"model": modelo, "store": False, "stream": True, "input": [{"role": "user", "content": content}]}
    if json_mode and _opciones["json"]:
        cuerpo["text"] = {"format": {"type": "json_object"}}
    cab = {"Content-Type": "application/json", "Authorization": f"Bearer {token()}", "Accept": "text/event-stream"}
    partes, completo = [], False
    with httpx.Client(timeout=timeout or httpx.Timeout(900.0, connect=20.0)) as cli:
        with cli.stream("POST", API + "/responses", headers=cab, json=cuerpo) as r:
            if r.status_code != 200:
                t = r.read().decode("utf-8", "replace")
                try:
                    d = json.loads(t)
                except ValueError:
                    d = {"detail": t[:300]}
                err = d.get("error") if isinstance(d.get("error"), dict) else {}
                codigo = err.get("code", "")
                if codigo == "subscription_sharing_usage_limit_exceeded":
                    raise LimiteDeUso("Llegaste al límite de uso de tu plan de ChatGPT: vuelve a intentarlo más tarde "
                                      "(revisa chatgpt.com/settings/usage).")
                if codigo == "subscription_sharing_unsupported_capability" and json_mode and _opciones["json"] \
                        and "text" in str(err.get("param", "")):
                    _opciones["json"] = False  # se pide el JSON en el texto, como con otros modelos
                    return responder(modelo, prompt, image, json_mode, timeout)
                if codigo == "subscription_sharing_unsupported_capability" and image:
                    raise ErrorChatGPT("Con tu plan de ChatGPT este modelo no acepta imágenes: usa el modo «Detector local + OCR» "
                                       "(Configuración) o elige otro modelo.")
                if codigo == "subscription_sharing_user_not_eligible":
                    raise LimiteDeUso("Tu cuenta o espacio de trabajo de ChatGPT no puede usar el plan en apps externas.")
                msg = err.get("message") or d.get("detail") or t[:200]
                if r.status_code in (429, 500, 502, 503, 504):
                    raise Saturado(f"ChatGPT respondió con error {r.status_code}: {msg}")
                raise ErrorChatGPT(f"ChatGPT respondió con error {r.status_code}: {msg}")
            for linea in r.iter_lines():
                linea = linea.strip()
                if not linea.startswith("data:"):
                    continue
                try:
                    ev = json.loads(linea[5:].strip())
                except ValueError:
                    continue
                tipo = ev.get("type", "")
                if tipo == "response.output_text.delta":
                    partes.append(ev.get("delta", ""))
                elif tipo == "response.completed":
                    completo = True
                elif tipo in ("response.failed", "error"):
                    err = (ev.get("response") or {}).get("error") or ev.get("error") or {}
                    if isinstance(err, dict) and err.get("code") == "subscription_sharing_usage_limit_exceeded":
                        raise LimiteDeUso("Llegaste al límite de uso de tu plan de ChatGPT: vuelve a intentarlo más tarde.")
                    raise Saturado(f"ChatGPT no pudo terminar la respuesta ({err.get('code') if isinstance(err, dict) else err}).")
                elif tipo == "response.incomplete":
                    raise ErrorChatGPT("ChatGPT dejó la respuesta incompleta.")
    if not completo:
        raise Saturado("La respuesta de ChatGPT se cortó antes de terminar.")
    return "".join(partes)
