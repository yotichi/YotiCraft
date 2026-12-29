"use strict";
// ---------- macros: código corto que escribe la persona (o la IA) para automatizar el editor ----------
// El código corre en esta misma página, con «macro» (funciones simples, guía en manual/17-macros.md) y «Craft» (lo mismo
// que los complementos). Todo lo que cambia una macro en una página queda como un solo paso del historial.
const MAC = { items: [], own: { label: "", kind: "serie" }, run: null, stop: false, cur: null, base: "", proj: null, cap: false, busy: false };
// otra IA u opciones mientras corre una macro: van en cada pedido (X-Macro-Config) y se quitan al terminar. La global no se toca
MAC.cfg = null;
const MAC_CFG = {
  ia: (c, v) => { c.server.engine = macEngine(v); }, modelo: (c, v) => { c.server.model = String(v); }, respaldo: (c, v) => { c.server.fallback = String(v || ""); }, contextoOllama: (c, v) => { c.server.num_ctx = Math.round(macNum(v, "contextoOllama")); },
  instrucciones: (c, v) => { c.server.extra = String(v || ""); }, revision: (c, v) => { c.server.refine = !!v; }, ejemplos: (c, v) => { c.server.memory_max = Math.round(macNum(v, "ejemplos")); },
  modo: (c, v) => { c.server.mode = c.local.mode = macPick({ ia: "ai", local: "local" }, v, "modo"); }, traductor: (c, v) => { c.server.local_translator = macPick({ ia: "ai", google: "google" }, v, "traductor"); },
  ocr: (c, v) => { c.server.ocr_engine = macPick({ auto: "auto", automatico: "auto", rapidocr: "rapid", windows: "windows", paddlevl: "paddlevl", paddle: "paddlevl", "paddlevl solo en zonas": "paddlevl_zone" }, v, "ocr"); },
  borrado: (c, v) => { c.server.inpaint = macPick({ lama: "lama", simple: "simple" }, v, "borrado"); }, paginasPorConsulta: (c, v) => { c.local.batch_pages = clamp(Math.round(macNum(v, "paginasPorConsulta")), 1, 10); },
  quitarNumeros: (c, v) => { c.server.skip_numbers = !!v; }, quitarCreditos: (c, v) => { c.server.skip_credits = !!v; }, quitarFichas: (c, v) => { c.server.skip_profiles = !!v; }, quitarRepetidos: (c, v) => { c.server.skip_repeated = !!v; },
  origen: (c, v) => { c.opts.source = macLang("#srcLang", v); }, destino: (c, v) => { c.opts.target = macLang("#tgtLang", v); }, onomatopeyas: (c, v) => { c.opts.sfx = !!v; }, fondo: (c, v) => { c.opts.bg_text = !!v; },
  otrosCapitulos: (c, v) => { c.opts.memory = !!v; }, correcciones: (c, v) => { c.opts.learn = !!v; }, contexto: (c, v) => { c.context = !!v; },
  lector: (c, v) => { c.reader = macPick({ ia: "ai", ocr: "ocr" }, v, "lector"); }, motorBorrar: (c, v) => { if (!MAGIC_ENG[v]) throw new Error(`«motorBorrar» puede ser: ${Object.keys(MAGIC_ENG).join(", ")}`); c.magic = v; },
};
function macEngine(v) {
  const n = macNorm(v), ids = Object.keys(S.engines || {}), alias = { claude: "anthropic", google: "gemini", gpt: "openai", "chat gpt": "chatgpt" };
  const hit = ids.find((k) => k === n) || (ids.includes(alias[n]) && alias[n]) || ids.find((k) => macNorm(S.engines[k]).includes(n));
  if (!hit || !n) throw new Error(`No conozco la IA «${v}». Puede ser: ${ids.join(", ")}`);
  return hit;
}
function macLang(sel, v) {
  const o = [...$(sel).options].find((x) => x.value === v || macNorm(x.textContent) === macNorm(v) || macNorm((window.I18N && I18N.esText ? I18N.esText(x) : x.textContent)) === macNorm(v));
  if (!o) throw new Error(`No conozco el idioma «${v}»`);
  return o.value;
}
function macCfgSet(c) {
  if (MAC.cfgWas) { S.cfg = MAC.cfgWas; MAC.cfgWas = null; }
  MAC.cfg = c;
  if (c && Object.keys(c.local).length) { MAC.cfgWas = S.cfg; S.cfg = { ...S.cfg, ...c.local }; }
}
(() => {
  const heads = window.syncHeaders, opts = window.langOpts, ctx = window.contextFor, set = window.openSettings;
  window.syncHeaders = function (x) { const h = heads.apply(this, arguments); if (MAC.run && MAC.cfg && Object.keys(MAC.cfg.server).length) h["X-Macro-Config"] = encodeURIComponent(JSON.stringify(MAC.cfg.server)); return h; };
  window.langOpts = function () { const o = opts.apply(this, arguments); return MAC.run && MAC.cfg ? { ...o, ...MAC.cfg.opts } : o; };
  window.contextFor = function (p) {
    if (!(MAC.run && MAC.cfg && MAC.cfg.context !== undefined)) return ctx.apply(this, arguments);
    const c = $("#optCtx"), was = c.checked; c.checked = MAC.cfg.context; try { return ctx.apply(this, arguments); } finally { c.checked = was; }
  };
  window.openSettings = function () { if (MAC.run && MAC.cfg) return toast("Una macro está usando otra configuración: espera a que termine para cambiar la tuya.", true); return set.apply(this, arguments); };
  const b = document.querySelector("#btnSettings"); if (b) b.onclick = () => openSettings();
})();
const macReader = async (fn) => { const was = prefs.reader; if (MAC.cfg && MAC.cfg.reader) prefs.reader = MAC.cfg.reader; try { return await fn(); } finally { prefs.reader = was; } };
const MAC_ASYNC = Object.getPrototypeOf(async () => {}).constructor;
const macNorm = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[…."«»]/g, "").replace(/\s+/g, " ").trim();
const macActive = () => MAC.items.filter((m) => m.ok && m.on);

// ---------- lo que puede usar una macro ----------
const MAC_COLORS = { blanco: "#ffffff", negro: "#000000", rojo: "#e02020", azul: "#2050e0", verde: "#20a040", amarillo: "#ffe000", naranja: "#ff8000",
  morado: "#8030c0", rosa: "#ff70b0", rosado: "#ff70b0", gris: "#808080", celeste: "#60b8ff", cafe: "#804020", marron: "#804020" };
function macColor(v) {
  const n = macNorm(v);
  if (MAC_COLORS[n]) return MAC_COLORS[n];
  const g = nszCtx();
  g.fillStyle = "#010203"; g.fillStyle = String(v);
  const a = g.fillStyle;
  g.fillStyle = "#030201"; g.fillStyle = String(v);
  if (a !== g.fillStyle || !/^#[0-9a-f]{6}$/i.test(a)) throw new Error(`No conozco el color «${v}»: usa un nombre (blanco, rojo…) o un código como #ff0000`);
  return a;
}
function macFont(name) {
  if (!name) return "";
  const all = [...new Set(fontCatalog().flatMap((g) => g.fonts))], n = macNorm(name), k = (f) => macNorm(f).replace(/[^a-z0-9]/g, ""), q = n.replace(/[^a-z0-9]/g, "");
  const hit = all.find((f) => macNorm(f) === n) || all.filter((f) => k(f).startsWith(q)).sort((a, b) => a.length - b.length)[0]
    || all.filter((f) => k(f).includes(q)).sort((a, b) => a.length - b.length)[0];
  if (!hit || !q) throw new Error(`No encuentro la fuente «${name}». Añádela en Archivo → Añadir fuente…`);
  return hit;
}
const macNum = (v, k) => { const n = +v; if (!Number.isFinite(n)) throw new Error(`«${k}» tiene que ser un número`); return n; };
function macBox(b, i, v) {
  const old = b.box.slice();
  b.box[i] = i >= 2 ? Math.max(10, Math.round(v)) : Math.round(v);
  if (i >= 2 && b.shape) { const q = scaleShape(b.shape, b.shapeAt, old, b.box); b.shape = q.shape; b.shapeAt = q.at; }
}
const macPick = (map, v, k) => { const n = macNorm(v); if (!(n in map)) throw new Error(`«${k}» puede ser: ${Object.keys(map).join(", ")}`); return map[n]; };
// «abajo derecha», «centro»… -> esquina de una caja de w×h. margen: px o "3%" del ancho de la página
const macPx = (v, len, k) => (/^\s*-?[\d.]+\s*%\s*$/.test(String(v)) ? parseFloat(v) * len / 100 : macNum(v, k));
function macSide(v) {
  const n = macNorm(v), ax = /izquierda/.test(n) ? 0 : /derecha/.test(n) ? 1 : 0.5, ay = /arriba/.test(n) ? 0 : /abajo/.test(n) ? 1 : 0.5;
  if (!/^(?:(?:arriba|abajo|izquierda|derecha|centro|medio)[ ,-]*)+$/.test(n)) throw new Error("«lugar» se escribe con: arriba, abajo, izquierda, derecha y centro. Por ejemplo «abajo derecha»");
  return [ax, ay];
}
function macPlace(p, w, h, lugar, margen = "3%") {
  const [ax, ay] = macSide(lugar), g = macPx(margen, p.w, "margen"), at = (a, len, size) => Math.round(a === 0 ? g : a === 1 ? len - size - g : (len - size) / 2);
  return [at(ax, p.w, w), at(ay, p.h, h)];
}
const macRect = (z) => { const r = Array.isArray(z) ? z : z && z.box ? z.box : [z.x, z.y, z.ancho, z.alto]; r.slice(0, 4).forEach((v, i) => macNum(v, ["x", "y", "ancho", "alto"][i])); if (!(r[2] > 0 && r[3] > 0)) throw new Error("La zona necesita ancho y alto"); return r.slice(0, 4).map(Math.round); };
const MAC_PROPS = {
  texto: (b, v) => { b.text = String(v ?? ""); delete b.rich; },
  original: (b, v) => { b.orig = String(v ?? ""); },
  fuente: (b, v) => { b.font = macFont(v); },
  tamaño: (b, v) => { b.size = v === null || macNorm(v) === "auto" ? null : clamp(macNum(v, "tamaño"), 4, 400); },
  negrita: (b, v) => { b.bold = !!v; },
  cursiva: (b, v) => { b.italic = !!v; },
  color: (b, v) => { b.color = macColor(v); },
  contorno: (b, v) => {
    const std = { auto: "auto", automatico: "auto", ninguno: "none", "sin contorno": "none", blanco: "white", negro: "black" }[macNorm(v)];
    if (std) b.outline = std; else { b.outlineColor = macColor(v); b.outline = "custom"; }
  },
  grosorContorno: (b, v) => { b.outlineW = clamp(macNum(v, "grosorContorno"), 2, 60) / 100; },
  alinear: (b, v) => { b.align = macPick({ izquierda: "left", centro: "center", derecha: "right" }, v, "alinear"); },
  interlineado: (b, v) => { b.lh = clamp(macNum(v, "interlineado"), 70, 220) / 100; },
  espaciado: (b, v) => { b.ls = clamp(macNum(v, "espaciado"), -10, 30); },
  giro: (b, v) => { b.rot = normRot(macNum(v, "giro")); },
  opacidad: (b, v) => { b.opacity = clamp(macNum(v, "opacidad"), 0, 100); },
  x: (b, v) => macBox(b, 0, macNum(v, "x")), y: (b, v) => macBox(b, 1, macNum(v, "y")),
  ancho: (b, v) => { const k = b.box[3] / b.box[2]; macBox(b, 2, macNum(v, "ancho")); if (b.img) macBox(b, 3, b.box[2] * k); },  // una imagen no se deforma
  lugar: (b, v) => { const p = S.pages.find((q) => q.state && q.state.bubbles.includes(b)); if (p) [b.box[0], b.box[1]] = macPlace(p, b.box[2], b.box[3], v); }, alto: (b, v) => macBox(b, 3, macNum(v, "alto")),
  visible: (b, v) => { b.show = !!v; },
  mover: (b, v) => { if (!Array.isArray(v)) throw new Error("«mover» es una lista: [derecha, abajo]"); macBox(b, 0, b.box[0] + macNum(v[0], "mover")); macBox(b, 1, b.box[1] + macNum(v[1], "mover")); },
  efectos: (b, v) => { if (v) b.fx = JSON.parse(JSON.stringify(v)); else delete b.fx; },
  datos: (b, v) => { for (const k of Object.keys(v || {})) { if (["id", "box", "text", "rich"].includes(k) || k.startsWith("_")) throw new Error(`«datos» no puede cambiar «${k}»`); if (v[k] === null) delete b[k]; else b[k] = v[k]; } },
  estilo: (b, v) => {
    const n = macNorm(v);
    if (!n || n === "ninguno") { delete b.fx; return; }
    const st = [...FX_MINE, ...Object.values(FX_PRESETS)].find((x) => macNorm(x.name) === n);
    if (!st) throw new Error(`No encuentro el estilo «${v}»`);
    b.fx = JSON.parse(JSON.stringify(st.fx));
  },
};
MAC_PROPS.tamano = MAC_PROPS.tamaño; MAC_PROPS.rotacion = MAC_PROPS["rotación"] = MAC_PROPS.giro;
function macMenuItems() {
  const out = [];
  for (const [menu, items] of MENUS) if (menu !== "Macros") for (const it of items) if (it !== "-" && it[0]) out.push({ menu, it });
  return out;
}
// en segundo plano, el texto que la misma persona tiene elegido en su ventana no cuenta como tomado por otro
const macLock = (p, id) => { const o = lockOwner(p, id), me = BG && meUser(); return o && !(me && (o.user ? o.user === me.id : o.name === me.name)) ? o : null; };
function macApi(ctx) {
  const chk = () => { if (MAC.stop) throw cancelError(); };
  const track = (p) => {
    if (p && p.state && !ctx.pages.has(p)) { const h = hist(p); ctx.pages.set(p, { h, last: h.list[h.idx] }); }
    return p;
  };
  const list = (x) => (Array.isArray(x) ? x : x ? [x] : []);
  const pageOf = (b) => S.pages.find((p) => p.state && p.state.bubbles.includes(b));
  const ask = (title, body, get, cls = "") => new Promise((res, no_) => {
    if (BG && ctx.ev) return no_(new Error("hace una pregunta, y en segundo plano no hay quién conteste"));
    const doc = BG ? parent.document : document;  // la copia invisible pregunta en la ventana de la persona
    let done = false;
    const end = (v) => { if (!done) { done = true; back.remove(); doc.removeEventListener("keydown", esc_, true); res(v); } };
    const back = frEl("div", "modal"), d = frEl("div", "dialog mac-ask " + cls);
    const esc_ = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(null); } };
    back.style.zIndex = "70";
    const row = frEl("div", "dialog-actions"), no = frEl("button", "ghost", "Cancelar"), ok = frEl("button", "primary", "Aceptar"); MAC.asks = new Set([...(MAC.asks || [])].filter((b) => b.isConnected)).add(no);
    no.onclick = () => end(null); ok.onclick = () => end(get());
    row.append(no, ok); d.append(frEl("h2", "", title), body(end), row); back.append(d); doc.body.append(back);
    d.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter" && e.target.tagName === "INPUT") end(get()); });
    doc.addEventListener("keydown", esc_, true);
    (d.querySelector("input, select") || ok).focus();
  });
  // una versión del capítulo antes de lo grande (una sola por ejecución y capítulo)
  const before = async () => { if (!ctx.ver) { ctx.ver = true; await verBefore(`Antes de la macro «${ctx.name}»`); } };
  const flush = async () => { chk(); await macSettle(ctx, ctx.name); ctx.pages.clear(); };
  const yes = async (fn) => { const was = window.confirm; window.confirm = () => true; try { return await fn(); } finally { window.confirm = was; } };  // la macro ya decidió
  // «todas», «1, 5-8», { cada: 5, desde: 1 }, una página, un número o una lista
  const pagesOf = (v) => {
    if (typeof v === "string" && macNorm(v) === "todas") return prpUse();
    if (typeof v === "string") { const n = wmPages({ pages: { mode: "list", list: v } }, S.pages.length); return S.pages.filter((_, i) => n.has(i + 1)); }
    if (v && v.cada) { const n = wmPages({ pages: { mode: "every", every: v.cada, from: v.desde || 1 } }, S.pages.length); return S.pages.filter((_, i) => n.has(i + 1)); }
    return list(v).map((x) => { const p = typeof x === "number" ? S.pages[x - 1] : x; if (!p || !p.state) throw new Error(`No existe la página ${typeof x === "number" ? x : ""}`); return p; });
  };
  const work = async (label, fn) => {
    chk(); await before();
    if (S.busy) return fn();
    setBusy(true); jobStart(label);
    try { return await fn(); } finally { jobEnd(); setBusy(false); }
  };
  const m = {
    // páginas y textos
    pagina: () => { chk(); return track(curPage()) || null; },
    paginas: () => { chk(); return S.pages.map(track); },
    textos: (p) => { chk(); p = track(p || curPage()); return p ? p.state.bubbles.filter((b) => !b.img) : []; },
    elegidos: () => { chk(); const p = track(curPage()), c = p && curSet(p); const t = c && c.kind === "text" ? c.items.filter((b) => !b.img) : []; return t.length || !c || c.kind !== "text" ? t : c.items.slice(); },  // si solo hay imágenes elegidas, esas
    elegir: (ts) => {
      chk();
      const p = curPage(), ids = list(ts).filter((b) => p && p.state.bubbles.includes(b)).map((b) => b.id);
      if (!ids.length) { select(null); return; }
      S.multi = ids.length > 1 ? { kind: "text", ids } : null;
      select({ kind: "text", id: ids[ids.length - 1] });
    },
    cambiar: async (ts, props) => {
      chk();
      const keys = Object.keys(props || {});
      const bad = keys.filter((k) => !Object.prototype.hasOwnProperty.call(MAC_PROPS, k));
      if (bad.length) throw new Error(`macro.cambiar no conoce «${bad.join(", ")}». Puede cambiar: ${Object.keys(MAC_PROPS).filter((k) => !/^tamano|^rotaci/.test(k)).join(", ")}`);
      if (props.fuente && S.sysFontsReady) await S.sysFontsReady;
      let n = 0;
      for (const b of list(ts)) {
        const p = b && pageOf(b);
        if (!p) throw new Error("Ese texto no está en ninguna página del capítulo");
        track(p);
        if (b.lock || macLock(p, b.id)) { ctx.locked++; continue; }
        for (const k of keys) MAC_PROPS[k](b, props[k]);
        n++;
      }
      if (props.fuente) await wantFont(macFont(props.fuente));
      return n;
    },
    nuevoTexto: async (texto, props = {}) => {
      chk();
      const p = track(curPage());
      if (!p) throw new Error("No hay una página abierta");
      const was = new Set(p.state.bubbles.map((b) => b.id));
      addBubble("none");
      const b = p.state.bubbles.find((x) => !was.has(x.id));
      if (!b) throw new Error("No se pudo crear el texto");
      await m.cambiar(b, { texto, ...props });
      return b;
    },
    numero: (t) => S.pages.indexOf(pageOf(t) || t) + 1,
    // cómo se ve un texto en su globo
    renglones: (t) => { chk(); return macLines(t); },
    cortadas: (t) => { chk(); return macLines(t).cut; },
    tamañoReal: (t) => { chk(); return nszCurrent(pageOf(t), t); },
    cabe: (t, texto) => { chk(); return Math.floor(shoFit(pageOf(t), t, texto === undefined ? t.text : String(texto))); },
    entra: (t, texto) => { chk(); return !t.size && texto === undefined ? true : shoFit(pageOf(t), t, texto === undefined ? t.text : String(texto)) * 1.05 + 0.5 >= nszCurrent(pageOf(t), t); },
    sinCortes: (t) => {  // el tamaño más grande (hasta el actual) en que no se parte ninguna palabra; null si no hay
      chk();
      const now = Math.round(nszCurrent(pageOf(t), t)), was = t.size;
      try { for (let s = now; s >= Math.max(6, now * 0.5); s--) { t.size = s; if (!macLines(t).cut.length) return s; } return null; } finally { t.size = was; }
    },
    // cambiar palabras sin perder el formato por partes
    reemplazar: async (ts, busca, pone = "") => {
      chk();
      let n = 0;
      const re = busca instanceof RegExp ? new RegExp(busca.source, busca.flags.includes("g") ? busca.flags : busca.flags + "g") : new RegExp(String(busca).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g");
      if (!re.source || re.source === "(?:)") throw new Error("macro.reemplazar: falta qué buscar");
      for (const b of list(ts)) {
        const p = pageOf(b), hits = [...(b.text || "").matchAll(re)].filter((q) => q[0]);
        if (!p) throw new Error("Ese texto no está en ninguna página del capítulo");
        if (!hits.length) continue;
        track(p);
        if (b.lock || macLock(p, b.id)) { ctx.locked++; continue; }
        const arr = richChars(b);
        let t = b.text;
        for (const q of hits.reverse()) {
          const r = typeof pone === "function" ? String(pone(...q)) : busca instanceof RegExp ? String(pone).replace(/\$(\$|&|\d)/g, (a, k) => (k === "$" ? "$" : k === "&" ? q[0] : q[+k] ?? "")) : String(pone);
          t = t.slice(0, q.index) + r + t.slice(q.index + q[0].length);
          arr.splice(q.index, q[0].length, ...new Array(r.length).fill(arr[q.index]));
          n++;
        }
        const R = richPack(arr);
        b.text = t;
        if (R.length) b.rich = { t, r: R }; else delete b.rich;
      }
      return n;
    },
    // el estilo de cada uno, por reglas: «si el texto es así, cambia esto». Devuelve solo lo que de verdad cambiaría
    signos: (t) => macSigns(typeof t === "string" ? t : t.text),
    salto: (texto, donde) => macBreak(String(texto), donde),
    reglas: (ts, reglas) => {
      chk();
      const out = [];
      for (const t of list(ts)) {
        if (!(t.text || "").trim()) continue;
        const props = {}, why = [];
        list(reglas).forEach((r, i) => {
          if (!macMatch(t, r.si || {}, i)) return;
          const { salto, ...ch } = (typeof r.cambia === "function" ? r.cambia(t) : r.cambia) || {};
          for (const k of Object.keys(ch)) if (typeof ch[k] === "function") ch[k] = ch[k](t);
          if (ch.tamaño === "cabe") ch.tamaño = macMeasure(t).cabe;
          for (const k of Object.keys(ch)) if (!Object.prototype.hasOwnProperty.call(MAC_PROPS, k)) throw new Error(`Regla ${i + 1}: no conozco «${k}» en «cambia»`);
          Object.assign(props, ch);
          if (salto) props.texto = macBreak(props.texto ?? t.text, salto);
          why.push(r.nombre || `regla ${i + 1}`);
        });
        for (const k of Object.keys(props)) {  // lo que ya está así no se vuelve a proponer
          const a = JSON.parse(JSON.stringify(t, (n, v) => (n.startsWith("_") ? undefined : v))), was = JSON.stringify(a);
          MAC_PROPS[k](a, props[k]);
          const same = k === "negrita" ? (t.bold ?? t.kind !== "sfx") === !!props[k] : k === "cursiva" ? !!t.italic === !!props[k] : k === "contorno" ? (t.outline || "auto") === a.outline && (a.outline !== "custom" || t.outlineColor === a.outlineColor) : k === "texto" ? a.text === t.text : JSON.stringify(a) === was;
          if (same) delete props[k];
        }
        if (Object.keys(props).length) out.push({ t, ...props, nota: why.join(", ") });
      }
      return out;
    },
    aplicar: async (cambios) => { let n = 0; for (const { t, nota, ...props } of list(cambios)) n += await m.cambiar(t, props); return n; },
    // muestra los cambios antes de hacerlos: cada uno con su casilla, y se pueden corregir ahí mismo
    revisar: async (cambios, titulo = "") => {
      chk();
      const l = list(cambios).filter((c) => c && c.t && Object.keys(c).some((k) => k !== "t" && k !== "nota" && c[k] !== null && c[k] !== undefined && !(k === "texto" && c[k] === c.t.text)));
      if (!l.length) { m.aviso("No hay nada que cambiar."); return 0; }
      for (const c of l) for (const k of Object.keys(c)) if (k !== "t" && k !== "nota" && !Object.prototype.hasOwnProperty.call(MAC_PROPS, k)) throw new Error(`macro.revisar no conoce «${k}»`);
      const ok = await macReview(l, titulo || ctx.name, ask, (t) => S.pages.indexOf(pageOf(t)) + 1);
      if (!ok) return 0;
      let n = 0;
      for (const { c, texto } of ok) {
        const { t, nota, ...props } = c;
        if (texto !== undefined) props.texto = texto;
        for (const k of Object.keys(props)) if (props[k] === null || props[k] === undefined || (k === "texto" && props[k] === t.text)) delete props[k];
        if (Object.keys(props).length) n += await m.cambiar(t, props);
      }
      return n;
    },
    // la IA del programa
    ia: async (pedido) => { chk(); return (await api("/api/macros/preguntar", { method: "POST", json: { ask: String(pedido) } })).text; },
    iaTextos: async (ts, pedido) => {  // [{t, texto}] solo de los que la IA cambiaría
      chk();
      const l = list(ts).filter((b) => (b.text || "").trim()), out = [];
      for (let i = 0; i < l.length; i += 60) {
        chk();
        if (l.length > 60) m.estado(`La IA está mirando los textos… ${Math.min(i + 60, l.length)} de ${l.length}`);
        const part = l.slice(i, i + 60);
        const r = await api("/api/macros/preguntar", { method: "POST", json: { ask: String(pedido), texts: part.map((b) => ({ orig: b.orig || "", text: b.text })) } });
        part.forEach((b, k) => { const x = r.texts[k]; if (typeof x === "string" && x.trim() && x !== b.text) out.push({ t: b, texto: x }); });
      }
      return out;
    },
    // el trabajo del capítulo, sin ventanas ni preguntas: para armar secuencias completas
    detectar: async (ps) => {  // sin páginas: las que faltan. Con páginas: esas, aunque ya tengan textos (los hechos a mano quedan)
      const l = ps === undefined ? prpToRead() : list(ps), per = clamp(parseInt(S.cfg.batch_pages || 4, 10) || 1, 1, 10);
      if (!l.length) return 0;
      l.forEach(track);
      return work("la detección", async () => {
        if (S.cfg.mode === "local" && per > 1 && l.length > 1) await translateBatches(l, per, true);
        else for (const [i, p] of l.entries()) { jobCheck(); chk(); status(`Detectando ${i + 1}/${l.length}: ${p.name}…`, true); try { await translatePage(p, true); } catch (e) { if (isCancel(e) || /429|quota|rate|503|satur/i.test(e.message)) throw e; } }
        const bad = l.filter((p) => p.status === "err");
        if (bad.length === l.length) throw new Error(PAGE_ERR.get(bad[0].id) || "No se pudo leer ninguna página");
        return l.length - bad.length;
      });
    },
    leerVacias: async (ps) => {
      chk();
      const l = unreadIn(ps === undefined ? prpUse() : list(ps)), was = prefs.readTranslate;
      if (!l.length) return 0;
      l.forEach(([p]) => track(p)); await before();
      prefs.readTranslate = false;
      try { await macReader(() => readUnread(l)); } finally { prefs.readTranslate = was; }
      chk(); return l.filter(([p, b]) => !p.state.bubbles.includes(b)).length;
    },
    unirCortadas: async () => { await flush(); const r = await api("/api/cut_candidates"); if (r.pairs.length) { await before(); await mergeGroups(chainPairs(r.pairs)); ctx.pages.clear(); } return r.pairs.length; },
    quitarSobrantes: async () => {  // números de página, créditos, fichas y marcas repetidas
      await flush(); await before(); await Promise.all(S.pages.map((q) => saveNow(q)));
      const cur = S.cur, r = await api("/api/clean_detected", { method: "POST", json: { profiles: true } });
      if (r.removed) { await reloadPages(); if (cur && S.pages.some((q) => q.id === cur)) await openPage(cur); }
      return r.removed || 0;
    },
    normalizar: async (o = {}) => {  // px o { tamaño, onomatopeyas, respetar, paginas }. Sin tamaño: la media del capítulo
      chk();
      if (typeof o === "number") o = { tamaño: o };
      const ref = prpW(), ps = (o.paginas ? list(o.paginas) : prpUse()).filter((p) => p.state), it = [];
      if (S.sysFontsReady) await S.sysFontsReady;
      for (const p of ps) await fontsForPage(p);
      await document.fonts.ready;
      for (const p of ps) { track(p); tagPageWidth(p); for (const b of p.state.bubbles) if (nszEligible(b, !!o.onomatopeyas) && !b.img && !b.lock && !(o.respetar !== false && b.normSz != null && b.size !== b.normSz)) { const cur = nszCurrent(p, b); if (cur) it.push({ p, b, cur }); } }
      if (!it.length) return 0;
      const T = o.tamaño ? macNum(o.tamaño, "tamaño") : Math.round(nszTrimmed(it.map((x) => x.cur * ref / x.p.w), 15).mean);
      if (!(T >= 4)) throw new Error("El tamaño tiene que ser de 4 px o más");
      for (const { p, b, cur } of it) { const sz = Math.max(4, Math.round(T * p.w / ref)), R = richRanges(b); if (R) for (const r of R) if (r[2] && r[2].s) r[2].s = Math.max(2, Math.round(r[2].s * (sz / cur) * 10) / 10); b.size = sz; b.normSz = sz; }
      return it.length;
    },
    // imágenes y marca de agua
    imagenes: (p) => { chk(); p = track(p || curPage()); return p ? p.state.bubbles.filter((b) => b.img) : []; },
    imagen: async (de, o = {}) => {  // de: la ruta de un archivo del PC, o lo que devuelve macro.elegirArchivo()
      chk();
      const ks = ["paginas", "ancho", "alto", "lugar", "margen", "x", "y", "opacidad", "giro", "nombre", "encima"], bad = Object.keys(o).filter((k) => !ks.includes(k));
      if (bad.length) throw new Error(`macro.imagen no conoce «${bad.join(", ")}». Puede ser: ${ks.join(", ")}`);
      const fd = new FormData();
      if (de && typeof de === "object" && typeof de.arrayBuffer === "function") fd.append("file", de, de.name || "imagen.png"); else fd.append("path", String(de || ""));
      const im = await api("/api/macros/imagen", { method: "POST", body: fd }), out = [];
      const ps = o.paginas === undefined ? [curPage()].filter(Boolean) : pagesOf(o.paginas);
      if (ps.length > 1) await before();
      for (const p of ps) {
        track(p);
        let w = o.ancho !== undefined ? macPx(o.ancho, p.w, "ancho") : null, h = o.alto !== undefined ? macPx(o.alto, p.h, "alto") : null;
        if (w === null && h === null) w = Math.min(im.w, p.w * 0.5);
        if (w === null) w = h * im.w / im.h; if (h === null) h = w * im.h / im.w;
        let [x, y] = macPlace(p, w, h, o.lugar || "centro", o.margen ?? "3%");
        if (o.x !== undefined) x = macPx(o.x, p.w, "x"); if (o.y !== undefined) y = macPx(o.y, p.h, "y");
        const b = { id: uid(), kind: "manual", name: o.nombre || im.name, orig: "", text: "", box: [x, y, w, h].map(Math.round), src: null, patch: null, mode: "box", show: true, size: null, outline: "auto", color: "#000000",
          rot: normRot(macNum(o.giro ?? 0, "giro")), opacity: clamp(macNum(o.opacidad ?? 100, "opacidad"), 1, 100), img: { url: im.url, w: im.w, h: im.h } };
        p.state.bubbles = o.encima ? [...p.state.bubbles, b] : [b, ...p.state.bubbles];
        out.push(b);
      }
      await loadImg(im.url);
      return out;
    },
    elegirArchivo: async (titulo = "Elige una imagen", tipos = "image/*") => { chk(); let i; return ask(String(titulo), () => { i = frEl("input", "mac-in"); i.type = "file"; i.accept = tipos; return i; }, () => i.files[0] || null); },
    quitarMarca: async (nombre) => { chk(); WM.marks = (await api("/api/marcas")).marks; const k = WM.marks.find((x) => macNorm(x.name) === macNorm(nombre)); if (!k) throw new Error(`No hay una marca de agua llamada «${nombre}»`); S.pages.forEach(track); WM.cur = k.id; await yes(wmRemove); ctx.ver = true; },
    // zonas de la página: [x, y, ancho, alto] en px, o un texto (usa su caja)
    borrarZona: async (z, o = {}) => {  // la reconstruye la IA de «Borrar IA»
      chk();
      const p = track(o.pagina || curPage()), [x, y, w, h] = macRect(z), l = activePaint(p), d = clamp(Math.min(w, h) / 4, 6, 40), pts = [];
      if (l.lock) throw new Error(`La capa «${l.name}» está bloqueada`);
      if (o.motor && !MAGIC_ENG[o.motor]) throw new Error(`«motor» puede ser: ${Object.keys(MAGIC_ENG).join(", ")}`);
      for (let yy = y + d * 0.35, k = 0; ; yy = Math.min(yy + d * 0.7, y + h - d * 0.35), k++) { const a = x + d * 0.35, b = x + w - d * 0.35; pts.push(...(k % 2 ? [[b, yy], [a, yy]] : [[a, yy], [b, yy]]).map((q) => q.map(Math.round))); if (yy >= y + h - d * 0.35 - 0.01) break; }
      const s = { type: "magic", size: Math.max(2, Math.round(d)), pts, layer: l.id, eng: o.motor || (MAC.cfg && MAC.cfg.magic) || "lama", _retry: true }, n = p.state.strokes.length;
      p.state.strokes.push(s); await magicErase(p, s); chk();
      return p.state.strokes.length > n || !p.state.strokes.includes(s);
    },
    leerZona: async (z, o = {}) => {  // la lee, borra el original y crea el texto
      chk();
      const p = track(o.pagina || curPage()), was = prefs.readTranslate, old = new Set(p.state.bubbles.map((b) => b.id));
      if (p.id !== S.cur) await openPage(p.id);
      prefs.readTranslate = o.traducir !== false;
      try { await macReader(() => readRegion(p, macRect(z))); } finally { prefs.readTranslate = was; }
      chk(); return p.state.bubbles.find((b) => !old.has(b.id)) || null;
    },
    borrarOriginal: async (ts) => { chk(); let n = 0; for (const b of list(ts)) { const p = track(pageOf(b)); if (!p || b.lock || b.img) continue; b.mode = "text"; await reclean(p, b, b.box, true); chk(); n++; } return n; },  // «Borrar de nuevo aquí»
    caja: async (z, color = "blanco", o = {}) => {  // tapa una zona con un color
      chk(); const p = track(o.pagina || curPage()), b = { id: uid(), kind: "manual", name: "", orig: "", text: "", box: macRect(z), src: null, patch: null, mode: "box", show: true, size: null, outline: "auto", color: prefs.fg, bg: macColor(color), font: "", opacity: clamp(macNum(o.opacidad ?? 100, "opacidad"), 0, 100) };
      p.state.bubbles.push(b); return b;
    },
    seleccionarZona: (z) => { chk(); const r = macRect(z); selApply(curPage(), (g) => g.fillRect(...r)); },
    recortar: async (z, p) => {
      chk(); p = p || curPage(); const r = macRect(z); await flush(); await saveNow(p);
      const res = await api(`/api/pages/${p.id}/crop`, { method: "POST", json: { mode: "keep", rect: r } }); await swapPage(p, res.page); return track(res.page);
    },
    // capas de pintura
    capas: (p) => { chk(); p = track(p || curPage()); return p ? p.state.paint : []; },
    cambiarCapa: (l, o) => {
      chk(); const p = S.pages.find((q) => q.state && q.state.paint.includes(l)); if (!p) throw new Error("Esa capa no está en ninguna página"); track(p);
      for (const [k, v] of Object.entries(o)) { if (k === "nombre") l.name = String(v); else if (k === "visible") l.show = !!v; else if (k === "opacidad") l.opacity = clamp(macNum(v, k), 0, 100); else if (k === "bloqueada") l.lock = !!v; else throw new Error("macro.cambiarCapa puede cambiar: nombre, visible, opacidad, bloqueada"); }
    },
    dibujarCapa: async (nombre, fn, o = {}) => {  // una capa de píxeles nueva; fn recibe el lienzo (CanvasRenderingContext2D) del tamaño de la página
      chk();
      const p = track(o.pagina || curPage()), cv = mkCanvas(p.w, p.h);
      await fn(cv.getContext("2d"), p);
      const l = { id: "p" + uid(), name: String(nombre), show: true, opacity: clamp(macNum(o.opacidad ?? 100, "opacidad"), 0, 100), kind: "raster", px: "" };
      rsSetFrom(p, l, cv); p.state.paint.push(l); return l;
    },
    pincel: (nombre, o = {}) => {
      chk(); const b = [...BUILTIN_BRUSHES, ...S.brushes].find((x) => macNorm(x.name) === macNorm(nombre)); if (!b) throw new Error(`No existe el pincel «${nombre}»`);
      useBrush(b); if (o.tamaño) prefs.size = clamp(macNum(o.tamaño, "tamaño"), 0.01, 1000); if (o.opacidad) prefs.alpha = clamp(macNum(o.opacidad, "opacidad"), 1, 100); if (o.color) setColor("fg", macColor(o.color)); savePrefs(); buildToolOptions(); drawUI();
    },
    marcaDeAgua: async (nombre, o = {}) => {  // o: solo para esta vez, sin cambiar la configuración guardada de la marca
      chk();
      WM.marks = (await api("/api/marcas")).marks;
      const k = WM.marks.find((x) => macNorm(x.name) === macNorm(nombre)); if (!k) throw new Error(`No hay una marca de agua llamada «${nombre}»`);
      const std = k.std, now = wmStd(k), bad = Object.keys(o).filter((x) => !["ancho", "lugar", "margen", "opacidad", "giro", "paginas"].includes(x));
      if (bad.length) throw new Error(`macro.marcaDeAgua no conoce «${bad.join(", ")}». Puede ser: ancho, lugar, margen, opacidad, giro, paginas`);
      if (o.ancho !== undefined) now.w = clamp(parseFloat(o.ancho), 1, 100);
      if (o.lugar) [now.ax, now.ay] = macSide(o.lugar);
      if (o.lugar || o.margen !== undefined) { const g = macPx(o.margen ?? "3%", 100, "margen") / 100; now.mx = now.ax === 0.5 ? 0 : g; now.my = now.ay === 0.5 ? 0 : g; }
      if (o.opacidad !== undefined) now.op = clamp(macNum(o.opacidad, "opacidad"), 1, 100);
      if (o.giro !== undefined) now.rot = normRot(macNum(o.giro, "giro"));
      if (o.paginas !== undefined) now.pages = { ...now.pages, mode: "list", list: pagesOf(o.paginas).map((p) => S.pages.indexOf(p) + 1).join(", ") };
      S.pages.forEach(track); WM.cur = k.id; k.std = now; $("#wmKeep").checked = true;
      try { await wmApply(); } finally { k.std = std; await wmSave(k); }
      ctx.ver = true;
    },
    preparar: async (o = {}) => {  // lo mismo que «Preparar capítulo», en esta ventana y hasta el final
      chk();
      const names = { portada: "cover", unir: "join", vacias: "unread", parar: "stop", normalizar: "norm", tamaño: "size", gritos: "big", fuenteGritos: "font", estiloGritos: "fx", marca: "mark" }, q = { ...prpOpts(), stop: false };
      for (const k of Object.keys(o)) { if (!names[k]) throw new Error(`macro.preparar no conoce «${k}». Puede ser: ${Object.keys(names).join(", ")}`); q[names[k]] = o[k]; }
      if (q.font) q.font = macFont(q.font);
      if (q.fx && !FX_MINE.some((x) => x.id === q.fx)) { const f = FX_MINE.find((x) => macNorm(x.name) === macNorm(q.fx)); if (!f) throw new Error(`No encuentro tu estilo «${q.fx}»`); q.fx = f.id; }
      if (q.mark) { WM.marks = (await api("/api/marcas")).marks; if (!WM.marks.some((x) => x.id === q.mark)) { const w = WM.marks.find((x) => macNorm(x.name) === macNorm(q.mark)); if (!w) throw new Error(`No hay una marca de agua llamada «${q.mark}»`); q.mark = w.id; } }
      if (q.norm && !(q.size >= 4)) q.size = Math.round(28 * prpW() / 850);
      const keys = [prpKey(), "mt_prep:*"], was = keys.map((k) => localStorage.getItem(k));  // no cambia lo elegido en «Preparar capítulo»
      await flush();
      try { await work("la preparación del capítulo", () => prpChapter(q)); }
      finally { keys.forEach((k, i) => { if (was[i] === null) localStorage.removeItem(k); else localStorage.setItem(k, was[i]); }); }
      const bad = prpUse().filter((p) => p.status === "err").length;
      ctx.pages.clear(); buildPageList(); render2(); refreshPanels();
      return { paginas: prpUse().length, errores: bad };
    },
    revisarCapitulo: async () => { await prpScan(); return prpCollect().filter(prpTodo).map((x) => ({ que: x.kind, pagina: S.pages.findIndex((p) => p.id === x.page) + 1, t: x.bub ? S.pages.find((p) => p.id === x.page).state.bubbles.find((b) => b.id === x.bub) : null })); },
    omitir: async (p, si = true) => { chk(); for (const x of list(p)) { await api(`/api/pages/${x.id}/skip`, { method: "PUT", json: { skip: !!si } }); x.skip = !!si; } buildPageList(); },
    exportar: async (tipo = "cbz") => {
      await flush(); const t = macNorm(tipo);
      if (t === "png" || t === "jpg") return exportPage(t);
      if (!["cbz", "zip", "psd"].includes(t)) throw new Error("macro.exportar puede ser: cbz, zip, psd (todo el capítulo), png o jpg (la página)");
      await exportAll(t === "cbz" ? "cbz" : "zip", t === "psd" ? "psd" : "png");
    },
    version: async (nombre = "") => { await flush(); await bkFlush(); await api("/api/versiones", { method: "POST", json: { manual: true, label: String(nombre).trim() } }); },
    // otra IA u otras opciones, solo mientras corre esta macro
    config: async (o) => {
      chk();
      if (!o) { macCfgSet(null); return null; }
      const c = MAC.cfg ? JSON.parse(JSON.stringify(MAC.cfg)) : { server: {}, local: {}, opts: {} }, { probar, ...set } = o;
      const bad = Object.keys(set).filter((k) => !Object.prototype.hasOwnProperty.call(MAC_CFG, k));
      if (bad.length) throw new Error(`macro.config no conoce «${bad.join(", ")}». Puede cambiar: ${Object.keys(MAC_CFG).join(", ")}`);
      if (set.ia && macEngine(set.ia) !== c.server.engine) { delete c.server.model; delete c.server.fallback; }  // el modelo era de la otra IA
      for (const k of Object.keys(set)) MAC_CFG[k](c, set[k]);
      const was = MAC.cfg; macCfgSet(c);
      if (set.ia === undefined && set.modelo === undefined && !probar) return null;
      try { status("Probando la IA…", true); return await api("/api/macros/probar-ia", { method: "POST", json: { test: probar !== false } }); }
      catch (e) { macCfgSet(was); throw e; }
      finally { status(""); }
    },
    ias: async () => (await api("/api/macros/ias")).items,
    // varios capítulos, según lo que pidas
    elegirCapitulos: async (o = {}) => {
      chk();
      const ks = ["serie", "desde", "hasta", "despuesDelUltimo", "solo", "saltar", "cantidad", "saltarDesde", "hechos", "avance", "orden", "si", "preguntar"], bad = Object.keys(o).filter((k) => !ks.includes(k));
      if (bad.length) throw new Error(`macro.elegirCapitulos no conoce «${bad.join(", ")}». Puede ser: ${ks.join(", ")}`);
      await flush(); await bkFlush(); await loadProjects();
      const me = S.projects.find((q) => q.id === S.project) || {}, all = o.serie !== undefined && macNorm(o.serie) === "todas";
      let sid = me.series || "";
      if (o.serie !== undefined && !all) { const s = S.series.find((x) => macNorm(x.name) === macNorm(o.serie)); if (!s) throw new Error(`No existe la serie «${o.serie}»`); sid = s.id; }
      const cmp = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }), num = (v) => (macNorm(v) === "abierto" ? me.chapter || "" : String(v));
      let l = (await api("/api/macros/capitulos?serie=" + encodeURIComponent(all ? "*" : sid))).items.map((c) => ({ ...c, abierto: c.id === S.project }));
      l.sort((a, b) => cmp(a.serie, b.serie) || cmp(a.capitulo, b.capitulo) || a.creado - b.creado);
      const full = o.saltarDesde === undefined ? 100 : macNum(o.saltarDesde, "saltarDesde"), lim = {};
      // el último hecho es el de número más alto: un 10.5 agregado después, sin hacer, queda atrás
      if (o.despuesDelUltimo) for (const c of l) if (c.capitulo && c.usadas && c.avance >= full && (!lim[c.serie] || cmp(c.capitulo, lim[c.serie]) > 0)) lim[c.serie] = c.capitulo;
      const has = (v, c) => list(v).some((x) => x === c.id || (c.capitulo && cmp(num(x), c.capitulo) === 0));
      l = l.filter((c) => c.usadas > 0
        && (o.desde === undefined || (c.capitulo && cmp(c.capitulo, num(o.desde)) >= 0)) && (o.hasta === undefined || macNorm(o.hasta) === "ultimo" || (c.capitulo && cmp(c.capitulo, num(o.hasta)) <= 0))
        && (!lim[c.serie] || (c.capitulo && cmp(c.capitulo, lim[c.serie]) > 0)) && (o.solo === undefined || has(o.solo, c)) && !(o.saltar !== undefined && has(o.saltar, c))
        && (o.hechos || c.avance < full) && (o.avance === undefined || macRange(c.avance, o.avance)));
      if (typeof o.si === "function") { const k = []; for (const c of l) if (await o.si(c)) k.push(c); l = k; }
      if (o.orden !== undefined && macPick({ subiendo: 0, bajando: 1 }, o.orden, "orden")) l.reverse();
      if (o.cantidad !== undefined) l = l.slice(0, Math.max(0, Math.round(macNum(o.cantidad, "cantidad"))));
      if (!o.preguntar || !l.length) return l;
      let cs;
      return (await ask("¿Qué capítulos?", () => {
        const box = frEl("div", "mac-rl"); cs = l.map((c) => { const lb = frEl("label", "chkline mac-chap"), i = frEl("input"); i.type = "checkbox"; i.checked = true; lb.append(i, frEl("span", "", (all && c.serie ? c.serie + " · " : "") + c.nombre, true), frEl("small", "muted", `${c.usadas} páginas · ${c.avance} %`)); box.append(lb); return i; });
        return box;
      }, () => l.filter((_, i) => cs[i].checked))) || [];
    },
    porCapitulo: async (cuales, fn, o = {}) => {  // hace fn(capitulo) con cada uno abierto. Si uno falla sigue; con dos seguidos se para
      chk();
      const l = Array.isArray(cuales) ? cuales : await m.elegirCapitulos(cuales || {}), home = S.project, out = { hechos: [], errores: [], faltaron: [] };
      let bad = 0;
      for (const [i, c] of l.entries()) {
        if (bad >= 2 && !o.seguir) { out.faltaron = l.slice(i); break; }
        chk(); m.paso(`Capítulo ${i + 1} de ${l.length}: ${c.nombre}`);
        try {
          if (prpOn() && PRW.st && PRW.st.id === c.id) throw new Error("se está preparando en segundo plano");
          await m.abrirCapitulo(c.id); await fn(c, i, l.length); await flush(); await bkFlush();
          out.hechos.push(c); bad = 0;
        } catch (e) {
          if (isCancel(e)) throw e;
          try { await flush(); await bkFlush(); } catch (_) { /* lo que se pueda */ }
          out.errores.push({ capitulo: c, error: e.message || String(e) }); bad++;
          console.error(`[macro] ${c.nombre}`, e); toast(`${c.nombre}: ${e.message || e}`, true, 9000);
        }
      }
      if (out.faltaron.length) toast(`Se paró: dos capítulos seguidos fallaron. Quedaron ${out.faltaron.length} sin hacer.`, true, 9000);
      if (o.volver !== false && home !== S.project && S.projects.some((q) => q.id === home)) await m.abrirCapitulo(home);
      return out;
    },
    traerCapitulos: async (o = {}) => {  // crea los capítulos que están en tu carpeta de trabajos y todavía no en la biblioteca
      chk();
      const me = S.projects.find((q) => q.id === S.project) || {}, ser = S.series.find((x) => x.id === me.series), src = S.projects.filter((q) => q.series === me.series && q.source).map((q) => q.source.split("/").slice(0, -1).join("/")).pop();
      const root = await api("/api/folders?path="), dir = o.carpeta !== undefined ? String(o.carpeta) : src || (root.entries.find((e) => e.type === "dir" && ser && macNorm(e.name) === macNorm(ser.name)) || {}).rel;
      if (!dir) throw new Error("No encontré la carpeta de esta serie en tu carpeta de trabajos. Escríbela con «carpeta»");
      const cmp = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
      let l = (await api("/api/folders?path=" + encodeURIComponent(dir))).entries.filter((e) => !e.imported.length && (e.type === "dir" ? e.images > 0 : e.kind === "zip")).map((e) => ({ rel: e.rel, nombre: e.name, capitulo: e.chapter || "" }));
      l = l.filter((e) => (o.desde === undefined || (e.capitulo && cmp(e.capitulo, o.desde) >= 0)) && (o.hasta === undefined || (e.capitulo && cmp(e.capitulo, o.hasta) <= 0))).sort((a, b) => cmp(a.capitulo, b.capitulo));
      if (o.cantidad !== undefined) l = l.slice(0, Math.round(macNum(o.cantidad, "cantidad")));
      if (!l.length) return [];
      const r = await api("/api/folders/import", { method: "POST", json: { items: l.map((e) => e.rel), mode: "new" } });
      await loadProjects(); return r.done.map((d) => d.id);
    },
    capitulos: () => { const me = S.projects.find((q) => q.id === S.project); return (me && me.series ? chaptersOf(me.series) : [me]).filter(Boolean).map((q) => ({ id: q.id, nombre: chapterLabel(q), capitulo: q.chapter || "", paginas: q.pages, abierto: q.id === S.project })); },
    abrirCapitulo: async (c) => {
      const l = m.capitulos(), id = c && c.id || c, p0 = S.projects.find((q) => q.id === id), x = l.find((q) => q.id === id) || (p0 && { id: p0.id, nombre: chapterLabel(p0), capitulo: p0.chapter || "", paginas: p0.pages, abierto: false }) || l.find((q) => String(q.capitulo) === String(c));
      if (!x) throw new Error(`No existe el capítulo «${c && c.nombre || c}» en esta serie`);
      if (x.abierto) return x;
      await flush(); await bkFlush();
      if (!(await openProject(x.id))) throw new Error("No se pudo abrir el capítulo");
      ctx.pages.clear(); ctx.ver = false;
      if (S.pages.length && !curPage()) await openPage(S.pages[0].id);
      return x;
    },
    paso: (t) => { chk(); status(String(t), true); },
    traducir: async (ts) => {  // nada: todo lo que falte. Páginas: lo que les falte. Textos: esos, aunque ya estén traducidos
      chk();
      if (ts === undefined || (list(ts).length && list(ts).every((x) => x.state))) {
        const ps = (ts === undefined ? prpUse() : list(ts)).filter(hasPending), n = ps.reduce((a, p) => a + p.state.bubbles.filter(isPending).length, 0);
        if (!ps.length) return 0;
        ps.forEach(track); await work("la traducción", () => translatePending(ps));
        return n;
      }
      const l = list(ts).filter((b) => (b.orig || "").trim() && !b.lock);
      if (!l.length) return 0;
      const r = await api("/api/translate_texts", { method: "POST", json: { items: l.map((b) => ({ page: pageOf(b).id, id: b.id, orig: b.orig })), opts: langOpts() } });
      let n = 0;
      for (const b of l) if (r.translations[b.id]) { track(pageOf(b)); b.text = r.translations[b.id]; delete b.rich; aiNote(b); n++; }
      return n;
    },
    // el programa
    accion: async (name) => {
      chk();
      const n = macNorm(String(name).split(/→|>/).pop()), all = macMenuItems();
      const hit = all.find((x) => macNorm(x.it[0]) === n) || all.filter((x) => macNorm(x.it[0]).startsWith(n)).sort((a, b) => a.it[0].length - b.it[0].length)[0];
      if (!hit || !n) throw new Error(`No existe la acción «${name}». Es el texto de una entrada de los menús.`);
      if (hit.it[3] && !hit.it[3]()) throw new Error(`«${hit.it[0]}» no se puede usar ahora`);
      const r = await hit.it[2]();
      track(curPage());
      return r;
    },
    // otra macro, dentro de esta: recibe «datos» (los lee en macro.datos) y devuelve lo que esa macro devuelva con return.
    // Sirve también con las desmarcadas: así una pieza que solo usan otras no ocupa lugar en el menú
    datos: null,
    ejecutar: async (nombre, datos = null) => {
      chk();
      const o = (MAC.drafts || []).find((x) => macNorm(x.name) === macNorm(nombre)) || MAC.items.find((x) => macNorm(x.name) === macNorm(nombre));
      if (!o) throw new Error(`No hay una macro llamada «${nombre}»`);
      if (!o.ok) throw new Error(`La macro «${o.name}» está sin revisar: ábrela y actívala una vez`);
      if ((ctx.deep = (ctx.deep || 0) + 1) > 10) throw new Error("Las macros se llaman unas a otras sin parar");
      const cfg = MAC.cfg;  // la configuración que ponga la otra no queda para esta
      const mm = Object.create(m); mm.datos = datos;
      const its = datos && (datos.textos || (Array.isArray(datos) ? datos : null));
      if (its) mm.afectados = () => { chk(); const t = list(its); t.forEach((b) => track(pageOf(b))); return t; };  // «los textos que toca» son los que le pasaron
      try { return await new MAC_ASYNC("macro", "Craft", `${o.code}\n//# sourceURL=yc-macro.js`)(mm, window.Craft); }
      catch (e) {
        if (!isCancel(e) && !(e && e.macro)) { const n = macLine(e), x = new Error(`en «${o.name}»${n ? `, línea ${n}` : ""}: ${(e && e.message) || e}`); x.macro = o.name; console.error(`[macro] ${o.name}`, e); throw x; }
        throw e;
      } finally { ctx.deep--; macCfgSet(cfg); }
    },
    enSegundoPlano: async (nombre, datos = null) => {  // sigue sola en una copia invisible; esta no la espera
      chk(); if (BG) return m.ejecutar(nombre, datos);
      const o = MAC.items.find((x) => macNorm(x.name) === macNorm(nombre)); if (!o || !o.ok) throw new Error(`No hay una macro activa llamada «${nombre}»`);
      let d; try { d = JSON.parse(JSON.stringify(datos)); } catch (_) { throw new Error("A una macro en segundo plano solo se le pueden pasar textos, números y listas"); }
      await flush(); await macBgStart({ name: o.name, code: `return await macro.ejecutar(${JSON.stringify(o.name)}, ${JSON.stringify(d)});` });
    },
    enFondo: BG,
    funcion: (nombre) => (datos) => m.ejecutar(nombre, datos),  // una macro como función: const estilo = macro.funcion("Mi estilo")
    secuencia: async (pasos, comun = null) => {  // varias seguidas: ["A", "B", ["C", datos]]. Devuelve lo que devolvió cada una
      const out = [];
      for (const [i, x] of list(pasos).entries()) { const [n, d] = Array.isArray(x) ? x : [x, comun]; if (typeof n !== "function") m.paso(`${i + 1} de ${list(pasos).length}: ${n}`); out.push(typeof n === "function" ? await n(m) : await m.ejecutar(n, d)); }
      status(""); return out;
    },
    acciones: () => macMenuItems().map((x) => `${x.menu} → ${x.it[0]}`),
    herramienta: (id) => { chk(); const t = TOOLS.find((x) => x !== "-" && !x.action && (x.id === id || macNorm(x.name) === macNorm(id))); if (!t) throw new Error(`No existe la herramienta «${id}»`); setTool(t.id); },
    irPagina: async (n) => { chk(); const p = typeof n === "object" ? n : S.pages[n - 1]; if (!p) throw new Error(`No existe la página ${n}`); await openPage(p.id); return track(p); },
    fuentes: () => [...new Set(fontCatalog().flatMap((g) => g.fonts))],
    // automáticas: qué la activó (null si se ejecutó a mano), los textos que toca y cómo frenar la acción
    evento: ctx.ev ? { momento: ctx.ev.mom, que: ctx.ev.what, accion: ctx.ev.label || "", paginas: [...(ctx.ev.pages || [])].filter((p) => S.pages.includes(p)) } : null,
    afectados: () => {
      chk();
      if (ctx.ev) {
        const live = [...(ctx.ev.texts || [])].filter(pageOf);
        if (ctx.ev.texts && ctx.ev.texts.size) { live.forEach((b) => track(pageOf(b))); return live; }
        const ps = [...(ctx.ev.pages || [])].filter((p) => S.pages.includes(p));
        if (ps.length) return ps.flatMap((p) => m.textos(p));
      }
      const e = m.elegidos();
      return e.length ? e : m.textos();
    },
    cancelar: (motivo = "") => { ctx.cancel = true; if (motivo) toast(String(motivo), true); throw cancelError(); },
    // una ventanita que se queda en la pantalla, con botones que ejecutan lo que quieras
    panel: (titulo, botones) => { chk(); if (BG) throw new Error("macro.panel no se puede usar en segundo plano"); return macPanel(String(titulo), botones); },
    medidas: (t) => { chk(); return macMeasure(t); },
    dibujar: () => { chk(); render2(); },
    servidor: (path, opts) => { chk(); return api(path, opts); },
    // hablar con la persona
    aviso: (t, err = false) => { ctx.said = true; MAC.saying = true; try { toast(String(t), err); } finally { MAC.saying = false; } },
    estado: (t) => { chk(); status(String(t), false, 4000); },
    confirmar: (t) => { chk(); return ask(String(t), () => frEl("span"), () => true).then(Boolean); },
    preguntar: (t, def = "") => { chk(); let i; return ask(String(t), () => { i = frEl("input", "mac-in"); i.type = "text"; i.value = def; setTimeout(() => i.select()); return i; }, () => i.value); },
    escoger: (t, ops) => {
      chk(); let s;
      return ask(String(t), () => { s = frEl("select", "mac-in", undefined, true); list(ops).forEach((o, i) => { const q = frEl("option", "", String(o)); q.value = i; s.append(q); }); return s; }, () => ops[+s.value]);
    },
    ventana: (title, html, buttons) => { chk(); return (BG ? parent.Craft : Craft).dialog(title, html, buttons); },
    esperar: async (ms) => { chk(); await new Promise((r) => setTimeout(r, Math.min(60000, +ms || 0))); chk(); },
    // recordar algo entre una vez y otra
    guardar: (k, v) => localStorage.setItem(`yc_macro:${ctx.name}:${k}`, JSON.stringify(v ?? null)),
    leer: (k, def = null) => { try { const v = localStorage.getItem(`yc_macro:${ctx.name}:${k}`); return v === null ? def : JSON.parse(v); } catch (_) { return def; } },
  };
  m.tamanoReal = m.tamañoReal;
  return m;
}

// signos del final de una frase: el grupo más largo de cada texto («¡¿Qué?!» → 1 y 1, mezcla)
function macSigns(text) {
  const runs = String(text || "").replace(/！/g, "!").replace(/？/g, "?").replace(/‼/g, "!!").replace(/⁇/g, "??").replace(/[⁉]/g, "!?").replace(/⁈/g, "?!").match(/[!?]+/g) || [];
  const n = (r, c) => r.split(c).length - 1, max = (f) => runs.reduce((a, r) => Math.max(a, f(r)), 0);
  return { exclamaciones: max((r) => n(r, "!")), preguntas: max((r) => n(r, "?")), total: max((r) => r.length), mezcla: runs.some((r) => r.includes("!") && r.includes("?")), puntos: /…|\.{3}/.test(text || "") };
}
// un salto de línea antes o después de algo (texto o expresión), nunca al comienzo ni al final
function macBreak(text, w) {
  const one = (t, x, after) => {
    const re = x instanceof RegExp ? new RegExp(x.source, x.flags.includes("g") ? x.flags : x.flags + "g") : new RegExp(String(x).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g");
    const at = [...t.matchAll(re)].filter((q) => q[0]).map((q) => q.index + (after ? q[0].length : 0)).reverse();
    for (const i of at) { const a = t.slice(0, i).replace(/[ \t]+$/, ""), z = t.slice(i).replace(/^[ \t]+/, ""); if (a.trim() && z.trim() && !a.endsWith("\n") && !z.startsWith("\n")) t = a + "\n" + z; }
    return t;
  };
  if (!w || (w.antes === undefined && w.despues === undefined)) throw new Error("«salto» necesita «antes» o «despues»");
  if (w.antes !== undefined) text = one(text, w.antes, false);
  if (w.despues !== undefined) text = one(text, w.despues, true);
  return text;
}
const MAC_IF = {
  exclamaciones: (t, v, s) => macRange(s.exclamaciones, v), preguntas: (t, v, s) => macRange(s.preguntas, v), signos: (t, v, s) => macRange(s.total, v), mezcla: (t, v, s) => s.mezcla === !!v,
  largo: (t, v) => macRange([...t.text.trim()].length, v), palabras: (t, v) => macRange(t.text.trim().split(/\s+/).length, v), renglones: (t, v) => macRange(macLines(t).length, v), tamaño: (t, v) => macRange(nszCurrent(null, t), v),
  // el texto contra el espacio de su globo
  lleno: (t, v) => macRange(macMeasure(t).lleno, v), densidad: (t, v) => macRange(macMeasure(t).densidad, v), cabe: (t, v) => macRange(macMeasure(t).cabe, v),
  entra: (t, v) => (!t.size || macMeasure(t).cabe * 1.05 + 0.5 >= t.size) === !!v,
  ancho: (t, v) => macRange(t.box[2], v), alto: (t, v) => macRange(t.box[3], v), area: (t, v) => macRange(macMeasure(t).area, v), proporcion: (t, v) => macRange(t.box[2] / t.box[3], v),
  pagina: (t, v) => macRange(S.pages.findIndex((p) => p.state && p.state.bubbles.includes(t)) + 1, v),
  fuente: (t, v) => macNorm(t.font || "automatica").includes(macNorm(v) || "automatica"), negrita: (t, v) => (t.bold ?? t.kind !== "sfx") === !!v, cursiva: (t, v) => !!t.italic === !!v,
  palabraLarga: (t, v) => macRange(Math.max(...t.text.split(/\s+/).map((w) => [...w].length)), v), soloSignos: (t, v) => !/[\p{L}\p{N}]/u.test(t.text) === !!v,
  // combinar: no: {…} (que no se cumpla), alguna: [{…}, {…}] (basta con una)
  no: (t, v, s, i) => !macMatch(t, v, i), alguna: (t, v, s, i) => [].concat(v).some((x) => macMatch(t, x, i)),
  contiene: (t, v) => macHas(t.text, v), original: (t, v) => macHas(t.orig || "", v),
  empieza: (t, v) => (v instanceof RegExp ? new RegExp(`^(?:${v.source})`, v.flags.replace("g", "")).test(t.text.trim()) : t.text.trim().startsWith(v)),
  termina: (t, v) => (v instanceof RegExp ? new RegExp(`(?:${v.source})$`, v.flags.replace("g", "")).test(t.text.trim()) : t.text.trim().endsWith(v)),
  mayusculas: (t, v) => (/\p{L}{2}/u.test(t.text) && t.text === t.text.toUpperCase()) === !!v, cortada: (t, v) => (macLines(t).cut.length > 0) === !!v,
  tipo: (t, v) => [].concat(v).some((x) => t.kind === ({ globo: "bubble", narracion: "narration", onomatopeya: "sfx", fondo: "background", manual: "manual" }[macNorm(x)] || x)),
};
MAC_IF["mayúsculas"] = MAC_IF.mayusculas; MAC_IF.tamano = MAC_IF.tamaño;
// lo que mide un texto en su globo. lleno: % del globo que ocupan las letras; densidad: letras por cada 100×100 px; cabe: el
// tamaño más grande en que entraría
function macMeasure(b) {
  const g = nszCtx(), L = (b.text || "").trim() ? (() => { try { return layoutText(g, b); } catch (_) { return null; } })() : null;
  const sh = ["zones"].includes(textShapeMode(b)) ? null : shapeOf(b), raw = (b.text || "").trim(), letras = [...raw.replace(/\s/g, "")].length;
  const area = Math.max(1, Math.round(sh ? sh.sh.rows.reduce((a, r) => a + Math.max(0, r ? r[1] - r[0] : 0), 0) * sh.sh.step : b.box[2] * b.box[3]));
  let ink = 0;
  if (L && L.pos) { g.font = fontCss(b, L.size); setSpacing(g, b); for (const q of L.pos) ink += g.measureText(q.t || "").width * L.size * (b.lh || 1.12); }
  return { letras, largo: [...raw].length, palabras: raw ? raw.split(/\s+/).length : 0, renglones: L && L.pos ? L.pos.length : 0, tamaño: L ? L.size : 0, cabe: raw ? Math.floor(shoFit(null, b, b.text)) : 0,
    ancho: b.box[2], alto: b.box[3], area, lleno: Math.round(ink / area * 100), densidad: Math.round(letras / area * 1e5) / 10 };
}
const macHas = (s, v) => (v instanceof RegExp ? new RegExp(v.source, v.flags.replace(/[gy]/g, "")).test(s) : macNorm(v) ? s.toLowerCase().includes(String(v).toLowerCase()) : s.includes(v));
const macRange = (n, v) => (Array.isArray(v) ? n >= v[0] && (v[1] === undefined || n <= v[1]) : n >= v);  // 2 = dos o más; [2, 3] = de dos a tres
function macMatch(t, si, i) {
  if (typeof si === "function") return !!si(t);
  const s = macSigns(t.text);
  return Object.keys(si).every((k) => { if (!Object.prototype.hasOwnProperty.call(MAC_IF, k)) throw new Error(`Regla ${i + 1}: no conozco «${k}» en «si». Puede ser: ${Object.keys(MAC_IF).filter((x) => x !== "tamano" && x !== "mayúsculas").join(", ")}`); return MAC_IF[k](t, si[k], s, i); });
}
// los renglones de un texto tal como quedan en su globo: [{texto, guion}], y en .cut las palabras partidas con un guion agregado
function macLines(b) {
  const out = []; out.cut = [];
  let L = null;
  try { L = (b.text || "").trim() ? layoutText(nszCtx(), b) : null; } catch (_) { /* sin renglones */ }
  if (!L || !L.pos) return out;
  const raw = [...b.text], sp = /\s/;
  let i = 0;
  for (const ln of L.pos) {
    let g = false, last = -1;
    const cs = [...String(ln.t || "")].filter((c) => !sp.test(c));
    for (let k = 0; k < cs.length; k++) {
      while (i < raw.length && sp.test(raw[i])) i++;
      if (raw[i] === cs[k]) { last = i; i++; } else if (cs[k] === "-" && k === cs.length - 1) g = true;
    }
    out.push({ texto: ln.t, guion: g });
    if (g && last >= 0) { let a = last, z = last; while (a > 0 && !sp.test(raw[a - 1])) a--; while (z < raw.length && !sp.test(raw[z])) z++; const w = raw.slice(a, z).join(""); if (out.cut[out.cut.length - 1] !== w) out.cut.push(w); }
  }
  return out;
}
const MAC_SHOW = { tamaño: "Tamaño", fuente: "Fuente", contorno: "Contorno", color: "Color", negrita: "Negrita", cursiva: "Cursiva", giro: "Giro", grosorContorno: "Grosor del contorno", alinear: "Alinear", interlineado: "Interlineado", espaciado: "Espaciado", opacidad: "Opacidad", estilo: "Estilo", original: "Original", visible: "Visible", ancho: "Ancho", alto: "Alto" };
function macReview(l, title, ask, page) {
  let rows;
  return ask(title, () => {
    const box = frEl("div"), top = frEl("label", "chkline"), all = frEl("input"), ls = frEl("div", "mac-rl");
    all.type = "checkbox"; all.checked = true;
    all.onchange = () => rows.forEach((r) => { r.on.checked = all.checked; });
    top.append(all, frEl("span", "", `${l.length} cambio(s). Desmarca los que no quieras; el texto nuevo se puede corregir aquí.`));
    rows = l.map((c) => {
      const d = frEl("div", "mac-rr"), on = frEl("input"), body = frEl("div", "mac-rb"), r = { c, on, ta: null };
      on.type = "checkbox"; on.checked = true;
      body.append(frEl("small", "", `pág. ${page(c.t)}${c.nota ? " · " + c.nota : ""}`), frEl("div", "mac-old", c.t.text || "", true));
      if (typeof c.texto === "string") { const ta = r.ta = frEl("textarea", "", undefined, true); ta.value = c.texto; ta.rows = Math.min(5, Math.max(2, c.texto.split("\n").length)); ta.oninput = () => { on.checked = true; }; body.append(ta); }
      const rest = Object.keys(c).filter((k) => !["t", "texto", "nota"].includes(k) && c[k] !== undefined).map((k) => `${MAC_SHOW[k] || k}: ${c[k] === true ? "sí" : c[k] === false ? "no" : c[k]}`);
      if (rest.length) body.append(frEl("small", "", rest.join(" · ")));
      d.append(on, body); ls.append(d);
      return r;
    });
    box.append(top, ls);
    return box;
  }, () => rows.filter((r) => r.on.checked).map((r) => ({ c: r.c, texto: r.ta ? r.ta.value : undefined })), "mac-wide");
}

// ---------- ejecutar ----------
const macUsed = () => { try { return JSON.parse(localStorage.getItem("yc_macro_used") || "[]"); } catch (_) { return []; } };
const macLine = (e) => { if (e && e.macro) return 0; const q = /yc-macro\.js:(\d+)/.exec(e && e.stack || ""); return q ? Math.max(1, +q[1] - 2) : 0; };
async function macExec(name, code, ev = null) {  // {ok, error, line, ms, cancelled, cancel}. ev: lo que activó una automática (ya se esperó el momento)
  if (ev) { if (MAC.run) return { ok: false, busy: true }; }
  else if (MAC.run) { toast(`Espera a que termine la macro «${MAC.run}»`, true); return { ok: false, busy: true }; }
  if (!ev && (S.busy || jobBusy())) { toast("Espera a que termine lo que se está haciendo.", true); return { ok: false, busy: true }; }
  if (!ev && (S.tf || S.pe || S.zoneMulti || S.zoneFor || S.mergeFor)) { toast("Primero termina lo que estás editando (Listo o Cancelar).", true); return { ok: false, busy: true }; }
  const ctx = { name, ev, pages: new Map(), locked: 0, said: false, cancel: false }, t0 = performance.now(), out = { ok: true };
  MAC.run = name; MAC.stop = false; macCfgSet(null);
  const slow = setTimeout(() => status(`Macro «${name}» en marcha… (Esc para pararla)`, true), 600);
  const start = curPage();
  if (start) { const h = hist(start); ctx.pages.set(start, { h, last: h.list[h.idx] }); }  // aunque use S o Craft por su cuenta
  try {
    const fn = typeof code === "function" ? code : new MAC_ASYNC("macro", "Craft", `${code}\n//# sourceURL=yc-macro.js`);
    out.value = await fn(macApi(ctx), window.Craft);
  } catch (e) {
    out.ok = false; out.cancelled = isCancel(e); out.error = (e && e.message) || String(e); out.line = macLine(e);
    if (!out.cancelled) console.error(`[macro] ${name}`, e);
  }
  clearTimeout(slow);
  try { await macSettle(ctx, name); } catch (e) { out.ok = false; out.error = out.error || e.message; console.error("[macro]", e); }
  macCfgSet(null); MAC.run = null; MAC.stop = false;
  out.ms = performance.now() - t0; out.said = ctx.said; out.cancel = ctx.cancel || out.cancelled; out.changed = ctx.changed;
  if (ctx.locked && !ev) toast(`${ctx.locked} texto(s) no se tocaron: están bloqueados o los edita otra persona.`, true);
  if (ev && out.ok && !out.changed) { if (/^Macro «/.test($("#stMsg").textContent)) status(""); }
  else if (out.ok || out.cancelled) status(out.cancelled ? `Macro «${name}» detenida` : `Macro «${name}» lista`, false, 2500); else status("");
  return out;
}
// deja lo que cambió como un solo paso por página y pone la pantalla al día
async function macSettle(ctx, name) {
  const label = `Macro: ${name}`, dirty = [];
  for (const [p, t] of ctx.pages) {
    if (!S.pages.includes(p) || S.H[p.id] !== t.h) continue;
    if (JSON.stringify(stateForSave(p)) !== t.last.json) dirty.push([p, t]);
  }
  ctx.changed = (ctx.changed || 0) + dirty.length;
  if ((dirty.length > 1 || (BG && dirty.length && !ctx.ev)) && !ctx.ver) await verBefore(`Antes de la macro «${name}»`);
  for (const [p, t] of dirty) {
    commit(p, label);
    const h = t.h, i = h.list.indexOf(t.last);
    if (i >= 0 && h.idx > i) { const json = h.list[h.idx].json; h.list.length = i + 1; h.list.push({ label, json, t: Date.now() }); h.idx = i + 1; }
    if (p.status === "detected" && !hasPending(p)) p.status = "done";
  }
  if (S.sel && S.sel.kind === "text" && curPage() && !curPage().state.bubbles.some((b) => b.id === S.sel.id)) { S.sel = null; S.multi = null; }
  if (dirty.length) { buildPageList(); refreshPanels(); render2(); drawUI(); }
}
async function macRun(m) {
  closeMenu();
  if (MAC.rec) macRecPush({ run: m.name });
  try { localStorage.setItem("yc_macro_used", JSON.stringify([m.id, ...macUsed().filter((x) => x !== m.id)].slice(0, 200))); } catch (_) { /* nada */ }
  if (!m.ok) { openMacros(m.id); return; }
  if (m.bg) return macBgStart({ name: m.name, code: m.code });
  const r = await macExec(m.name, m.code);
  if (!r.ok && !r.busy && !r.cancelled) toast(`Macro «${m.name}»: ${r.error}${r.line ? ` (línea ${r.line})` : ""}`, true, 9000);
}

// ---------- automáticas: antes o después de algo ----------
// Lo habitual. fns: por dónde pasa la acción (menú, tecla y botón llaman a lo mismo). Lo de «después» de detectar, traducir y editar
// se mira en commit(), por donde pasa todo cambio guardado, y se ejecuta cuando la persona y el programa quedan libres.
const MAC_EV = [
  ["traducir", "traducir", ["antes", "despues"], ["translateCurrent", "translateAll", "translateDetected"]],
  ["detectar", "detectar textos", ["antes", "despues"], ["detectCurrent", "detectAll"]],
  ["preparar", "preparar el capítulo", ["antes", "despues"], ["prpRun"]],
  ["exportar", "exportar", ["antes", "despues"], ["exportPage", "exportAll", "exportPsd"]],
  ["editar-texto", "editar un texto", ["despues"]],
  ["texto-nuevo", "crear o leer un texto nuevo", ["despues"]],
  ["elegir-texto", "elegir un texto", ["despues"], ["select"]],
  ["cambio", "cualquier cambio en la página", ["despues"]],
  ["abrir-pagina", "abrir una página", ["antes", "despues"], ["openPage"]],
  ["abrir-capitulo", "abrir un capítulo", ["despues"]],
  ["abrir-programa", "abrir el programa", ["despues"]],
  ["herramienta", "cambiar de herramienta", ["despues"], ["setTool"]],
];
const MAC_NOHOOK = new Set(["undo", "redo", "openMacros", "macFind"]);
// una entrada de los menús -> la función que llama y su dato: «() => exportPage("png")» = exportPage, png
const MAC_ITEM = new WeakMap();
function macItemFn(it) {
  if (!MAC_ITEM.has(it[2])) MAC_ITEM.set(it[2], macItemFn_(it));
  return MAC_ITEM.get(it[2]);
}
function macItemFn_(it) {
  const f = it[2], own = (n) => typeof window[n] === "function" && !MAC_NOHOOK.has(n) && !/\[native code\]/.test(Function.prototype.toString.call(window[n]));
  if (f.name && own(f.name)) return { name: f.name };
  const q = /^\(\)\s*=>\s*([A-Za-z_$][\w$]*)\(\s*("[^"]*"|-?\d+|true|false)?[^()]*(?:\(\))?\s*\)$/.exec(Function.prototype.toString.call(f).trim());
  return q && own(q[1]) ? { name: q[1], arg: q[2] === undefined ? undefined : JSON.parse(q[2]) } : null;
}
const macCan = (it) => !MAC_NOHOOK.has(it[2].name) && !/^\(?\)?\s*=>\s*(?:undo|redo)\b/.test(String(it[2]));
function macWhenText(w) {  // «despues traducir» -> «Después de traducir»
  let q = /^cada (\d+)$/.exec(w);
  if (q) return `Cada ${q[1]} min`;
  q = /^(antes|despues) (?:(menu|funcion) )?(.+)$/.exec(w) || [];
  const e = !q[2] && MAC_EV.find((x) => x[0] === q[3]);
  return `${q[1] === "antes" ? "Antes de" : "Después de"} ${q[2] === "menu" ? `«${q[3]}»` : q[2] === "funcion" ? `${q[3]}()` : e ? e[1] : q[3]}`;
}
const macAutoOn = () => prefs.macAuto !== false && !MAC.rec;
const macAuto = (key) => (macAutoOn() ? MAC.items.filter((m) => m.ok && m.on && !MAC.paused.has(m.id) && (m.when || []).includes(key)) : []);
MAC.queue = []; MAC.paused = new Set(); MAC.hooked = new Set(); MAC.hist = {}; MAC.opening = 0; MAC.fails = {}; MAC.last = {};
const macTyping = () => { const a = document.activeElement; return !!a && (a.isContentEditable || /TEXTAREA|SELECT/.test(a.tagName) || (a.tagName === "INPUT" && !["range", "checkbox", "color", "button"].includes(a.type))); };
const macIdle = () => !MAC.run && !MAC.opening && !S.busy && !jobBusy() && !drag && !S.tf && !S.pe && !S.poly && !S.zoneMulti && !S.zoneFor && !S.mergeFor && !WS.edit && !macTyping()
  && !document.querySelector(".modal:not([hidden])") && !(MAC.bar && !MAC.bar.hidden);
async function macAutoRun(m, ev) {
  const now = Date.now(), h = (MAC.hist[m.id] || []).filter((t) => now - t < 10000); h.push(now); MAC.hist[m.id] = h;
  if (h.length > 20) { MAC.paused.add(m.id); toast(`La macro «${m.name}» se estaba ejecutando sin parar: quedó en pausa hasta que recargues.`, true, 9000); return { ok: false }; }
  if (m.bg && ev.mom === "despues" && !BG) { await macBgStart({ name: m.name, code: m.code, ev: { ...ev, pages: [...(ev.pages || [])].map((p) => p.id), texts: [...(ev.texts || [])].map((b) => b.id) } }); return { ok: true }; }
  const r = await macExec(m.name, m.code, ev);
  if (r.ok || r.cancelled) MAC.fails[m.id] = 0;
  else if (!r.busy) {
    const n = MAC.fails[m.id] = (MAC.fails[m.id] || 0) + 1, t = `Macro «${m.name}» (${macWhenText(ev.key)}): ${r.error}${r.line ? ` (línea ${r.line})` : ""}`;
    if (n >= 3) MAC.paused.add(m.id);
    const say = t + (n >= 3 ? " · Falló 3 veces seguidas: queda en pausa hasta que recargues." : "");
    if (BG) parent.postMessage({ macro: say }, location.origin); else toast(say, true, 9000);
  }
  return r;
}
// «antes»: una por una, y la acción espera. Devuelve false si alguna la frenó con macro.cancelar()
async function macBefore(keys, ev) {
  for (const key of keys) for (const m of macAuto(key)) { const r = await macAutoRun(m, { ...ev, key, mom: "antes" }); if (r.cancel) return false; }
  return true;
}
// «después»: a la fila; si la misma ya espera, se juntan sus páginas y textos
function macAfter(key, ev = {}) {
  for (const m of macAuto(key)) {
    const q = MAC.queue.find((x) => x.m.id === m.id && x.ev.key === key);
    if (q) { for (const k of ["pages", "texts"]) if (ev[k]) q.ev[k] = new Set([...(q.ev[k] || []), ...ev[k]]); q.ev.label = ev.label || q.ev.label; q.at = Date.now(); continue; }
    MAC.queue.push({ m, at: Date.now(), proj: S.project, ev: { ...ev, pages: new Set(ev.pages || []), texts: new Set(ev.texts || []), key, mom: "despues" } });
  }
  if (MAC.queue.length && !MAC.tick && !BG) MAC.tick = setInterval(macDrain, 150);
}
async function macDrain(force = false) {
  if (MAC.draining) return;
  MAC.draining = true;
  try {
    while (MAC.queue.length && (force || macIdle())) {
      const i = force ? 0 : MAC.queue.findIndex((q) => Date.now() - q.at > (q.ev.what === "cambio" || q.ev.what === "editar-texto" ? 700 : 120));  // que termine de moverse
      if (i < 0) break;
      const [q] = MAC.queue.splice(i, 1);
      if (q.ev.pages.size && ![...q.ev.pages].some((p) => S.pages.includes(p))) continue;  // eran de otro capítulo
      if (!macAuto(q.ev.key).some((m) => m.id === q.m.id)) continue;
      if (q.ev.what === "elegir-texto" && ![...q.ev.texts].some((b) => S.sel && S.sel.id === b.id)) continue;
      await macAutoRun(q.m, q.ev);
    }
  } finally { MAC.draining = false; }
  if (!MAC.queue.length && MAC.tick) { clearInterval(MAC.tick); MAC.tick = null; }
}
// se engancha una función del programa solo cuando alguna macro la usa; sin macros para esa llamada, pasa de largo
function macHook(name) {
  const orig = window[name];
  if (MAC.hooked.has(name) || typeof orig !== "function") return;
  MAC.hooked.add(name);
  const w = function (...a) {
    if (MAC.run || BG) return orig.apply(this, a);
    const std = MAC_EV.find((e) => (e[3] || []).includes(name)), keys = [`funcion ${name}`];
    if (std && !(name === "openPage" && (!a[0] || a[0] === S.cur)) && !(name === "select" && !(a[0] && a[0].kind === "text"))) keys.push(std[0]);
    let label = "";
    for (const { it } of macMenuItems()) { const f = macItemFn(it); if (f && f.name === name && (f.arg === undefined || f.arg === a[0])) { const k = `menu ${it[0].replace(/…$/, "")}`; if (!keys.includes(k)) keys.push(k); label ||= it[0]; } }
    const has = (mom) => keys.some((k) => macAuto(`${mom} ${k}`).length);
    const pages = () => { const p = curPage(); return /All$|Detected$|^prpRun$/.test(name) ? S.pages.filter((x) => !x.skip) : p ? [p] : []; };
    const after = () => {
      for (const k of keys) {
        if (["traducir", "detectar", "preparar"].includes(k)) continue;  // esas se avisan cuando de verdad terminan
        const b = selBubble();
        macAfter(`despues ${k}`, { what: k, label, pages: pages(), texts: k === "elegir-texto" ? (b ? [b] : []) : [] });
      }
    };
    const go = () => { const r = macRecCall(name, a, label, () => orig.apply(this, a)); if (r && typeof r.then === "function") return r.then((v) => { after(); return v; }); after(); return r; };
    if (!has("antes")) return has("despues") || MAC.rec ? go() : orig.apply(this, a);
    return (async () => { if (!(await macBefore(keys.map((k) => `antes ${k}`), { what: std ? std[0] : label || name, label, pages: new Set(pages()), texts: new Set() }))) return undefined; return go(); })();
  };
  Object.defineProperty(w, "name", { value: name });
  window[name] = w;
  for (const [, items] of MENUS) for (const it of items) if (it !== "-" && it[2] && it[2].name === name) it[2] = w;
  document.querySelectorAll("button").forEach((b) => { if (typeof b.onclick === "function" && b.onclick.name === name) b.onclick = w; });
}
function macWire() {
  const need = new Set(macActive().flatMap((m) => m.when || []));
  for (const w of need) {
    const q = /^(?:antes|despues) (?:(menu|funcion) )?(.+)$/.exec(w);
    if (!q) continue;
    if (q[1] === "funcion") { if (!MAC_NOHOOK.has(q[2])) macHook(q[2]); continue; }
    if (!q[1]) { ((MAC_EV.find((e) => e[0] === q[2]) || [])[3] || []).forEach(macHook); continue; }
    const x = macMenuItems().find((y) => y.it[0].replace(/…$/, "") === q[2].replace(/…$/, ""));
    if (!x || !macCan(x.it)) continue;
    const f = macItemFn(x.it);
    if (f) { macHook(f.name); continue; }
    if (x.it[2].macro) continue;  // no llama a una función suelta: se engancha solo la entrada del menú
    const orig = x.it[2], k = `menu ${q[2]}`;
    x.it[2] = Object.assign(async () => { const p = curPage(), ev = { what: q[2], label: q[2], pages: new Set(p ? [p] : []), texts: new Set() }; if (MAC.run) return orig(); if (!(await macBefore([`antes ${k}`], ev))) return undefined; const r = await orig(); macAfter(`despues ${k}`, ev); return r; }, { macro: true });
  }
}
// todo cambio guardado pasa por commit()
(() => {
  const orig = window.commit;
  window.commit = function (p, label, merge) {
    const h = hist(p), was = h.list[h.idx], json = was.json, r = orig.apply(this, arguments);
    if (MAC.run || (h.list[h.idx] === was && was.json === json)) return r;
    if (MAC.rec) { if (!MAC.rec.depth) macRecCommit(p, label, json); return r; }
    const say = (what, x = {}) => macAfter(`despues ${what}`, { what, label, pages: [p], ...x }), b = p.id === S.cur ? selBubble(p) : null;
    if (label === "Detectar textos") say("detectar");
    else if (label === "Traducir página" || label === "Traducir textos detectados") say("traducir");
    if (BG) return r;
    if (label === "Retraducir globo") say("traducir", { texts: b ? [b] : [] });
    else if (label === "Editar texto") say("editar-texto", { texts: b ? [b] : [] });
    else if (["Nuevo texto", "Leer zona", "Leer onomatopeya"].includes(label)) say("texto-nuevo", { texts: p.state.bubbles.slice(-1) });
    say("cambio", { texts: b ? [b] : [] });
    return r;
  };
  if (BG) return;
  const back = window.goHistory;  // deshacer mientras se graba quita lo último grabado; rehacer lo devuelve
  window.goHistory = function (i) {
    const p = curPage(), h = p && hist(p), was = h && h.idx, r = back.apply(this, arguments);
    if (MAC.rec && h && h.idx !== was) { const R = MAC.rec; for (let k = Math.abs(h.idx - was); k > 0; k--) { if (h.idx < was) { if (R.steps.length) R.undone.push(R.steps.pop()); } else if (R.undone.length) R.steps.push(R.undone.pop()); } macRecBar(); }
    return r;
  };
  const open = window.openProject;  // mientras se abre un capítulo las páginas son todavía las del anterior
  window.openProject = async function (...a) { MAC.opening++; try { return await open.apply(this, a); } finally { MAC.opening--; } };
  addEventListener("message", (e) => { if (e.origin === location.origin && e.data && typeof e.data.macro === "string") toast(e.data.macro, true, 9000); });
  setInterval(() => {  // «cada N minutos»
    for (const m of macActive()) for (const w of m.when || []) {
      const q = /^cada (\d+)$/.exec(w); if (!q) continue;
      const k = m.id + w, now = Date.now(); MAC.last[k] ??= now;
      if (now - MAC.last[k] >= Math.max(1, +q[1]) * 60000) { MAC.last[k] = now; const p = curPage(); if (p) macAfter(w, { what: "cada", pages: [p] }); }
    }
  }, 5000);
})();
// en la copia que prepara capítulos en segundo plano: al terminar cada uno, antes de pasar al siguiente
async function macAfterPrep(stopped) {
  if (!BG) return;
  await macLoad();
  for (const w of ["detectar", "traducir"]) macAfter(`despues ${w}`, { what: w, pages: S.pages.filter((p) => !p.skip && (w === "detectar" || p.status === "done")) });
  if (stopped) MAC.queue = MAC.queue.filter((q) => q.ev.what === "detectar"); else macAfter("despues preparar", { what: "preparar", pages: S.pages.filter((p) => !p.skip) });
  await macDrain(true);
}
// ventanita de una macro: título, botones (o HTML) y ✕; se arrastra y recuerda dónde quedó
function macPanel(title, items) {
  const id = "yc_panel:" + title;
  document.querySelectorAll(".mac-panel").forEach((x) => { if (x.dataset.id === id) x.remove(); });
  const el = frEl("div", "mac-panel"), h = frEl("div", "mac-ph"), x = frEl("button", "ghost small", "✕"), body = frEl("div", "mac-pb");
  el.dataset.id = id; h.append(frEl("b", "", title, true), x); el.append(h, body); x.title = "Cerrar"; x.onclick = () => el.remove();
  if (typeof items === "string") body.innerHTML = items;
  else for (const it of items || []) { const b = frEl("button", "", String(it.texto || "?"), true); if (it.titulo) b.title = it.titulo; b.onclick = async () => { b.blur(); const r = await macExec(it.texto || title, async (m, c) => it.hacer(m, c)); if (!r.ok && !r.busy && !r.cancelled) toast(`${it.texto}: ${r.error}`, true, 8000); }; body.append(b); }
  let at = null; try { at = JSON.parse(localStorage.getItem(id) || "null"); } catch (_) { /* nada */ }
  document.body.append(el);
  const put = (l, t) => { el.style.left = clamp(l, 0, innerWidth - 60) + "px"; el.style.top = clamp(t, 0, innerHeight - 40) + "px"; };
  put(at ? at[0] : 80, at ? at[1] : 110);
  h.onpointerdown = (e) => {
    if (e.target === x) return;
    const r = el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top; h.setPointerCapture(e.pointerId);
    h.onpointermove = (q) => put(q.clientX - dx, q.clientY - dy);
    h.onpointerup = () => { h.onpointermove = h.onpointerup = null; localStorage.setItem(id, JSON.stringify([parseInt(el.style.left), parseInt(el.style.top)])); };
  };
  return body;
}

// ---------- en segundo plano: la macro corre en una copia invisible del programa (como «Preparar capítulo») ----------
// Lo que guarda llega a esta ventana igual que los cambios de otra persona. De a una; las demás esperan su turno.
const MBG = { frame: null, job: null, st: null, last: null, queue: [], stop: false };
async function macBgStart(job) {
  if (!job.cap) job = { ...job, cap: S.project, page: S.cur, sel: S.multi && S.multi.kind === "text" ? S.multi.ids.slice() : S.sel && S.sel.kind === "text" ? [S.sel.id] : [], kids: (MAC.drafts || job.kids || []).map((k) => ({ name: k.name, code: k.code, ok: true })) };
  if (MBG.frame || prpOn()) {
    if (MBG.queue.some((q) => q.name === job.name && q.cap === job.cap && !!q.ev)) return;  // la misma automática ya espera
    MBG.queue.push(job); toast(`«${job.name}» queda en espera: hay algo en segundo plano.`, false, 5000); macBgNext(); return;
  }
  await bkFlush();
  const f = document.createElement("iframe");
  f.className = "prp-frame"; f.tabIndex = -1; f.setAttribute("aria-hidden", "true"); f.inert = true; f.src = `/?fondo=1&cap=${encodeURIComponent(job.cap)}`;
  Object.assign(MBG, { frame: f, job, st: { cap: job.cap, title: "", now: "Empezando…" }, last: null, stop: false });
  document.body.append(f); macBgChip();
  if (!job.ev) toast("Corre en segundo plano: puedes seguir trabajando, también en otro capítulo. No cierres esta pestaña.", false, 6000);
}
function macBgNext() {
  if (MBG.wait || !MBG.queue.length) return;
  MBG.wait = setInterval(() => { if (MBG.frame || prpOn()) return; clearInterval(MBG.wait); MBG.wait = null; const j = MBG.queue.shift(); if (j) macBgStart(j).then(macBgNext); }, 800);
}
function macBgChip() {  // la barrita de abajo: en qué va, o cómo terminó
  if (!MBG.chip) {
    const c = MBG.chip = frEl("div", "prp-bar prp-chip"), v = frEl("button"), x = frEl("button", "ghost");
    c.append(frEl("i"), frEl("span"), frEl("small"), v, x); document.body.append(c);
    v.onclick = async () => { const l = MBG.last; if (!l) return; MBG.last = null; macBgChip(); await openMacros(l.id); if (l.error && MAC.cur) macErr(l); };
    x.onclick = () => { if (MBG.frame) { if (MBG.stop) return; MBG.stop = true; try { MBG.frame.contentWindow.postMessage({ mbg: "para" }, location.origin); } catch (_) { /* aún cargando: se corta al empezar */ } macBgChip(); } else { MBG.last = null; macBgChip(); } };
  }
  const c = MBG.chip, on = !!MBG.frame, l = MBG.last, [, t, d, v, x] = c.children;
  c.hidden = !on && !l; if (c.hidden) return;
  c.classList.toggle("done", !on); c.classList.toggle("bad", !on && !!l.error); c.style.bottom = !$("#prpChip").hidden ? "84px" : "";
  t.textContent = on ? `Macro «${MBG.job.name}»${MBG.st.title ? ` · ${MBG.st.title}` : ""}` : l.cancelled ? `Macro «${l.name}» detenida` : l.error ? `Macro «${l.name}»: ${l.error}` : `Macro «${l.name}» lista`;
  d.textContent = on ? (MBG.stop ? "Parando…" : MBG.st.now || "") : "";
  v.hidden = on || !l.error; v.textContent = "Ver la macro"; x.textContent = on ? "Parar" : "✕";
}
async function macBgEnd(r) {
  const j = MBG.job; MBG.frame.remove();
  Object.assign(MBG, { frame: null, job: null, st: null });
  try { await loadProjects(); await syncTick(); await syncIndex(); } catch (_) { /* llega en el próximo ciclo */ }
  const own = MAC.items.find((m) => m.name === j.name);
  MBG.last = r.ok && j.ev ? null : { name: j.name, id: own && own.id, error: r.ok || r.cancelled ? "" : `${r.error}${r.line ? ` (línea ${r.line})` : ""}`, cancelled: r.cancelled, line: r.line };
  macBgChip();
  if (MBG.last && !MBG.last.error) setTimeout(() => { if (MBG.last && !MBG.last.error) { MBG.last = null; macBgChip(); } }, 15000);
  macBgNext();
}
async function macBgWork(job) {  // solo en la copia invisible
  await macLoad(); MAC.drafts = job.kids && job.kids.length ? job.kids : null;
  window.toast = (t, err, ms) => { if (err || MAC.saying) parent.toast(t, err, ms); };  // los avisos de siempre no salen; los errores y macro.aviso, sí
  if (job.page && job.page !== S.cur && S.pages.some((p) => p.id === job.page)) await openPage(job.page);
  const p = curPage(), has = (job.sel || []).filter((id) => p && p.state.bubbles.some((b) => b.id === id));
  if (has.length) { S.multi = has.length > 1 ? { kind: "text", ids: has } : null; S.sel = { kind: "text", id: has[has.length - 1] }; }
  const ev = job.ev && { ...job.ev, pages: new Set(S.pages.filter((q) => job.ev.pages.includes(q.id))), texts: new Set(S.pages.flatMap((q) => q.state.bubbles.filter((b) => job.ev.texts.includes(b.id)))) };
  let lock = null; try { lock = await navigator.wakeLock?.request("screen"); } catch (_) { /* nada */ }
  const tell = setInterval(() => parent.postMessage({ mbg: "va", st: { cap: S.project, title: frChap(S.project), now: $("#stMsg").textContent } }, location.origin), 600);
  const r = MAC.halt ? { ok: false, cancelled: true } : await macExec(job.name, job.code, ev);
  clearInterval(tell);
  try { await bkFlush(); } catch (e) { r.ok = false; r.error = r.error || e.message; }
  try { if (lock) await lock.release(); } catch (_) { /* nada */ }
  return { ok: r.ok, error: r.error, line: r.line, cancelled: r.cancelled };
}
addEventListener("message", (e) => {
  const m = e.data; if (e.origin !== location.origin || !m) return;
  if (BG) {
    if (m.mbg === "empieza") macBgWork(m.job).catch((x) => ({ ok: false, error: x.message || String(x) })).then((r) => parent.postMessage({ mbg: "fin", r }, location.origin));
    else if (m.mbg === "para") { MAC.halt = MAC.stop = true; jobCancel(); for (const b of MAC.asks || []) if (b.isConnected) b.click(); }
    return;
  }
  if (!MBG.frame || e.source !== MBG.frame.contentWindow) return;
  if (m.prp === "listo") { if (MBG.stop) macBgEnd({ ok: false, cancelled: true }); else MBG.frame.contentWindow.postMessage({ mbg: "empieza", job: MBG.job }, location.origin); }
  else if (m.prp === "fin") macBgEnd({ ok: false, error: m.fail || "No se pudo abrir la copia en segundo plano" });
  else if (m.mbg === "va") { MBG.st = m.st; macBgChip(); }
  else if (m.mbg === "fin") macBgEnd(m.r);
});
if (!BG) {
  addEventListener("beforeunload", (e) => { if (MBG.frame) { e.preventDefault(); e.returnValue = ""; } });
  const prep = window.prpRun;  // «Preparar capítulo» usa la misma copia invisible: de a uno
  window.prpRun = $("#prpGo").onclick = function prpRun() { if (MBG.frame) { toast("Hay una macro en segundo plano: espera a que termine o párala.", true); return; } return prep.apply(this, arguments); };
  const here = window.prpHere;  // detectar o traducir justo el capítulo que está haciendo la macro
  window.prpHere = function () { if (MBG.frame && MBG.st && MBG.st.cap === S.project && !MAC.run) { toast("Una macro está trabajando en este capítulo en segundo plano: espera a que termine o párala.", true); return true; } return here.apply(this, arguments); };
}

// ---------- grabar: lo que hace la persona, convertido en código ----------
// Los cambios de un texto salen de comparar la página antes y después de cada commit(); las acciones, de los ganchos de arriba.
const MAC_RAW = ["shapeMode", "flow", "spread", "mode", "bg", "lock"];
function macDiff(a, b) {  // qué cambió en un texto, con los nombres de macro.cambiar
  const o = {}, ne = (k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null);
  if (ne("font")) o.fuente = b.font || "";
  if (ne("size")) o.tamaño = b.size || "auto";
  if (ne("bold")) o.negrita = b.bold ?? b.kind !== "sfx";
  if (ne("italic")) o.cursiva = !!b.italic;
  if (ne("color")) o.color = b.color;
  if (ne("outline") || (b.outline === "custom" && ne("outlineColor"))) o.contorno = { auto: "auto", none: "ninguno", white: "blanco", black: "negro" }[b.outline || "auto"] || b.outlineColor || "blanco";
  if (ne("outlineW")) o.grosorContorno = Math.round((b.outlineW ?? 0.2) * 100);
  if (ne("align")) o.alinear = { left: "izquierda", center: "centro", right: "derecha" }[b.align || "center"];
  if (ne("lh")) o.interlineado = Math.round((b.lh || 1.12) * 100);
  if (ne("ls")) o.espaciado = b.ls || 0;
  if (ne("rot")) o.giro = b.rot || 0;
  if (ne("opacity")) o.opacidad = b.opacity ?? 100;
  if (ne("show")) o.visible = b.show !== false;
  if (ne("fx")) o.efectos = b.fx || null;
  if (ne("box")) {
    const dx = Math.round(b.box[0] - a.box[0]), dy = Math.round(b.box[1] - a.box[1]);
    if (dx || dy) o.mover = [dx, dy];
    if (Math.round(b.box[2]) !== Math.round(a.box[2])) o.ancho = Math.round(b.box[2]);
    if (Math.round(b.box[3]) !== Math.round(a.box[3])) o.alto = Math.round(b.box[3]);
  }
  if (ne("text")) o.texto = b.text || "";
  if (ne("orig")) o.original = b.orig || "";
  const raw = {}; for (const k of MAC_RAW) if (ne(k)) raw[k] = b[k] ?? null;
  if (Object.keys(raw).length) o.datos = raw;
  return o;
}
function macRecPush(s) { const R = MAC.rec; R.undone = []; R.steps.push(s); macRecBar(); }
const macRecNote = (t) => { const l = MAC.rec.steps[MAC.rec.steps.length - 1]; if (!(l && l.note === t)) macRecPush({ note: t }); };
function macRecCommit(p, label, was) {
  const a = JSON.parse(was), b = stateForSave(p), old = new Map(a.bubbles.map((x) => [x.id, x])), c = curSet(p), sel = new Set(c && c.kind === "text" ? c.items.map((x) => x.id) : []);
  const ch = b.bubbles.filter((x) => old.has(x.id) && JSON.stringify(old.get(x.id)) !== JSON.stringify(x));
  if (JSON.stringify(a.strokes) !== JSON.stringify(b.strokes) || JSON.stringify(a.paint) !== JSON.stringify(b.paint)) return macRecNote(`«${label}»: lo que se pinta no se graba.`);
  if (!ch.length || ch.some((x) => !sel.has(x.id))) return macRecNote(`«${label}»: no se pudo grabar.`);
  const d = macDiff(old.get(ch[0].id), ch[0]);
  if (!Object.keys(d).length) return macRecNote(`«${label}»: no se pudo grabar (formato de una parte del texto u otro ajuste fino).`);
  // cada paso del historial, uno grabado: así deshacer quita justo ese. Los que el historial junta (arrastrar un control) se juntan aquí
  const h = hist(p), l = MAC.rec.steps[MAC.rec.steps.length - 1];
  if (l && l.set && l.at === h.list[h.idx]) { if (d.mover && l.set.mover) d.mover = [d.mover[0] + l.set.mover[0], d.mover[1] + l.set.mover[1]]; Object.assign(l.set, d); macRecBar(); } else macRecPush({ set: d, at: h.list[h.idx] });
}
function macRecCall(name, a, label, fn) {
  const R = MAC.rec;
  if (!R || R.depth || name === "select") return fn();
  const it = macMenuItems().find((x) => { const f = macItemFn(x.it); return f && f.name === name && (f.arg === undefined || f.arg === a[0]); });
  if (name === "setTool") { if (a[0] !== "move" && a[0] !== S.tool) macRecPush({ tool: a[0] }); return fn(); }
  if (name === "openPage") { const n = S.pages.findIndex((p) => p.id === a[0]) + 1; if (n && a[0] !== S.cur) macRecPush({ page: n }); return fn(); }
  if (!it || ["Ver", "Ayuda", "Complementos"].includes(it.menu) || /…$/.test(it.it[0])) return fn();  // la vista no se graba, y lo que se cambia en una ventana se graba al cambiarse
  macRecPush({ act: it.it[0] });
  R.depth++;
  let r;
  try { r = fn(); } catch (e) { R.depth--; throw e; }
  if (r && typeof r.then === "function") return r.finally(() => { R.depth--; });
  R.depth--;
  return r;
}
function macRecCode(steps) {
  const val = (v) => JSON.stringify(v), out = [], join = [];
  for (const s of steps) {  // cambios seguidos: uno solo
    const l = join[join.length - 1];
    if (s.set && l && l.set) { const m = { ...l.set, ...s.set }; if (s.set.mover && l.set.mover) m.mover = [s.set.mover[0] + l.set.mover[0], s.set.mover[1] + l.set.mover[1]]; l.set = m; } else join.push(s.set ? { set: { ...s.set } } : s);
  }
  if (join.some((s) => s.set)) out.push("// Se aplica a los textos que tengas elegidos al ejecutarla.", "if (!macro.elegidos().length) return macro.aviso(\"Primero elige un texto.\");", "");
  for (const s of join) {
    if (s.note) out.push(`// ${s.note.replace(/\s+/g, " ")}`);
    else if (s.act) out.push(`await macro.accion(${val(s.act)});`);
    else if (s.tool) out.push(`macro.herramienta(${val(s.tool)});`);
    else if (s.page) out.push(`await macro.irPagina(${s.page});`);
    else if (s.run) out.push(`await macro.ejecutar(${val(s.run)});`);
    else {
      const { texto, original, ...set } = s.set, k = Object.keys(set), line = (x) => `  ${x}: ${val(set[x])},`;
      if (k.length === 1) out.push(`await macro.cambiar(macro.elegidos(), { ${k[0]}: ${val(set[k[0]])} });`);
      else if (k.length) out.push("await macro.cambiar(macro.elegidos(), {", ...k.map(line), "});");
      for (const [n, v] of [["texto", texto], ["original", original]]) if (v !== undefined) out.push(`// Escribiste un texto. Quita las barras si quieres poner siempre el mismo:`, `// await macro.cambiar(macro.elegidos(), { ${n}: ${val(v)} });`);
    }
  }
  return out.join("\n") + "\n";
}
function macRecBar() {
  const R = MAC.rec, bar = MAC.recBar; if (!bar) return;
  bar.hidden = !R; if (!R) return;
  const n = R.steps.filter((s) => !s.note).length;
  bar.querySelector("span").textContent = n === 1 ? "Grabando: 1 acción" : `Grabando: ${n} acciones`;
}
function macRecStart() {
  if (MAC.rec) return;
  if (MAC.run || S.busy || jobBusy()) return toast("Espera a que termine lo que se está haciendo.", true);
  closeMenu();
  if (MAC.el && !MAC.el.hidden) { if (!macLeave()) return; MAC.el.hidden = true; MAC.cur = null; }
  if (MAC.bar) MAC.bar.hidden = true;
  for (const { it } of macMenuItems()) { const f = macItemFn(it); if (f) macHook(f.name); }
  ["setTool", "openPage"].forEach(macHook);
  MAC.rec = { steps: [], undone: [], depth: 0 };
  if (!MAC.recBar) {
    const b = MAC.recBar = frEl("div", "prp-bar mac-rec"), ok = frEl("button", "primary", "Terminar"), no = frEl("button", "ghost", "Cancelar");
    ok.onclick = () => macRecStop(true); no.onclick = () => macRecStop(false);
    b.append(frEl("i"), frEl("span"), ok, no); document.body.append(b);
  }
  macRecBar(); macMenu();
  toast("Grabando: elige un texto y haz los cambios que quieras repetir. Al final pulsa «Terminar».", false, 6000);
}
async function macRecStop(keep) {
  const R = MAC.rec; if (!R) return;
  if (macTyping()) document.activeElement.blur();
  MAC.rec = null; macRecBar(); macMenu();
  if (!keep) return;
  if (!R.steps.length) return toast("No se grabó nada: no hubo cambios.");
  await openMacros("new");
  $("#macName").value = "Macro grabada"; $("#macDesc").value = ""; $("#macCode").value = macRecCode(R.steps);
  macRead(); macButtons(); $("#macName").select();
}

// ---------- teclas ----------
const MAC_NAMES = { " ": "Espacio", Enter: "Intro", Escape: "Esc", Delete: "Supr", Backspace: "Retroceso", Tab: "Tab", PageUp: "Re Pág", PageDown: "Av Pág", Insert: "Insert",
  Home: "Inicio", End: "Fin", ArrowUp: "Flecha arriba", ArrowDown: "Flecha abajo", ArrowLeft: "Flecha izquierda", ArrowRight: "Flecha derecha" };
function macCombo(e) {  // {combo, char}: «Ctrl+Alt+Mayús+K», y el signo que escribe esa tecla en este teclado; null si solo hay Ctrl, Mayús…
  if (["Control", "Shift", "Alt", "Meta", "AltGraph", "CapsLock", "NumLock", "Process", "Unidentified"].includes(e.key)) return null;
  let k = MAC_NAMES[e.key];
  if (!k) {
    if (/^F\d{1,2}$/.test(e.key)) k = e.key;
    else if (/^[a-zñç]$/i.test(e.key)) k = e.key.toUpperCase();
    else if (/^Digit\d$/.test(e.code)) k = e.code.slice(5);
    else if (/^Numpad\d$/.test(e.code)) k = "Num " + e.code.slice(6);
    else if (/^Key[A-Z]$/.test(e.code)) k = e.code.slice(3);
    else if (e.key.length === 1) k = e.key;
    else return null;
  }
  return { combo: [e.metaKey && "Win", e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Mayús", k].filter(Boolean).join("+"), char: e.key.length === 1 ? e.key : "" };
}
const MAC_BROWSER = new Set(["Ctrl+W", "Ctrl+N", "Ctrl+P", "Ctrl+L", "Ctrl+H", "Ctrl+U", "Ctrl+D", "Ctrl+K", "Ctrl+Q", "Ctrl+Tab", "Ctrl+Mayús+Tab", "Ctrl+Mayús+W", "Ctrl+Mayús+N", "Ctrl+Mayús+T",
  "Ctrl+Mayús+I", "Ctrl+Mayús+J", "Ctrl+Mayús+C", "Ctrl+Mayús+R", "Ctrl+Mayús+P", "Ctrl+Mayús+B", "Ctrl+Mayús+O", "Ctrl+Mayús+Q", "Ctrl+Mayús+M", "Ctrl+Mayús+Supr", "F3", "F5", "F6", "F7", "F10", "F11", "F12",
  "Ctrl+F4", "Ctrl+F5", "Mayús+F3", "Mayús+F5", "Mayús+F6", "Mayús+F7", "Mayús+F10", "Mayús+F12", "Ctrl+F3", "Ctrl+F6", "Ctrl+Mayús+F5", "Alt+F4", "Alt+D", "Alt+E", "Alt+F", "Alt+Flecha izquierda", "Alt+Flecha derecha", "Alt+Inicio", "Alt+Tab", "Alt+Esc", "Alt+Espacio", "Ctrl+Esc", "Ctrl+Mayús+Esc", "Ctrl+Alt+Supr", "Ctrl+Alt+Tab",
  ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => "Ctrl+" + n)]);
const MAC_APP = {  // lo que no sale en los menús ni en las herramientas
  "Espacio": "Mover la vista", "Mayús+Espacio": "Girar la vista", "Ctrl+Espacio": "Mover la vista", "Esc": "Deseleccionar / cancelar", "Intro": "Aceptar", "Retroceso": "Eliminar la capa elegida", "Mayús+Supr": "Eliminar la capa elegida",
  "X": "Intercambiar colores", "D": "Colores por defecto", "C": "Ver el original / la traducción", "M": "Vista en espejo", "Mayús+M": "Vista en espejo", "4": "Girar la vista", "5": "Enderezar la vista", "6": "Girar la vista",
  "Num 4": "Girar la vista", "Num 5": "Enderezar la vista", "Num 6": "Girar la vista", "Ctrl+Y": "Rehacer", "Ctrl+R": "Seleccionar con un rectángulo", "Ctrl+C": "Copiar", "Ctrl+X": "Cortar", "Ctrl+V": "Pegar", "Ctrl+Mayús+V": "Pegar",
  "F4": "Buscar y ejecutar una macro", "Ctrl+S": "Guardar", "Ctrl+B": "Negrita", "Ctrl+I": "Cursiva", "Ctrl+Num 0": "Ajustar a la ventana", "Ctrl+Num 1": "Tamaño real (100 %)",
  ...Object.fromEntries(["arriba", "abajo", "izquierda", "derecha"].flatMap((d) => ["", "Mayús+"].map((s) => [`${s}Flecha ${d}`, "Mover el texto elegido"]))),
};
const MAC_KRITA = { "E": "Modo borrador del pincel", "I": "Opacidad del pincel", "O": "Opacidad del pincel", "K": "Color más oscuro", "L": "Color más claro", "V": "Línea recta", "H": "Historial de colores",
  "1": "Tamaño real (100 %)", "2": "Ajustar a la ventana", "3": "Ajustar al ancho", "Num 1": "Tamaño real (100 %)", "Num 2": "Ajustar a la ventana", "Num 3": "Ajustar al ancho", "Insert": "Capa de pintura nueva" };
// ¿quién usa ya esa tecla? null = libre. macros: también se miran las otras macros (menos «skip»)
function macTaken(k, skip = null, macros = true) {
  const { combo, char } = typeof k === "string" ? { combo: k, char: "" } : k;
  if (/^Win\+/.test(combo)) return "Windows";
  if (MAC_BROWSER.has(combo)) return "el navegador o Windows";
  for (const [menu, items] of MENUS) if (menu !== "Macros") for (const it of items) if (it !== "-" && it[1] && it[1] === combo) return it[0].replace(/…$/, "");
  const t = TOOLS.find((x) => x !== "-" && !x.action && toolKey(x.id) && toolKey(x.id).toUpperCase() === combo);
  if (t) return t.name;
  if (krKeys() && MAC_KRITA[combo]) return MAC_KRITA[combo];
  if (MAC_APP[combo]) return MAC_APP[combo];
  // el programa mira el signo que se escribe, y eso depende del teclado («/» es Mayús+7 en español, «[» es Alt Gr)
  const ctrl = /Ctrl\+/.test(combo);
  if (char && !ctrl && !/Alt\+/.test(combo) && { "/": 1, "\\": 1, "[": 1, "]": 1 }[char]) return { "/": "Pincel anterior", "\\": "Ver el original / la traducción" }[char] || "Tamaño del pincel";
  if (char && ctrl && ["[", "]", "+", "-", "="].includes(char)) return "[]".includes(char) ? "Subir / bajar la capa" : "Zoom";
  if (macros) { const m = MAC.items.find((x) => x.id !== skip && x.key === combo); if (m) return `la macro «${m.name}»`; }
  return null;
}
function macSuggest(combo, skip) {  // combinaciones libres parecidas a la que se quería
  const k = combo.replace(/^(?:(?:Win|Ctrl|Alt|Mayús)\+)+/, ""), out = [];
  const simple = /^[A-ZÑÇ0-9]$/.test(k) ? [`Ctrl+Alt+${k}`, `Alt+Mayús+${k}`, `Mayús+${k}`, `Alt+${k}`, `Ctrl+Alt+Mayús+${k}`] : /^F\d+$/.test(k) ? [`Mayús+${k}`, `Alt+${k}`, `Ctrl+Mayús+${k}`] : [];
  for (const c of [...simple, "F2", "F4", "F8", "F9", ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `Ctrl+Alt+${n}`)]) {
    if (c !== combo && !macTaken(c, skip) && !out.includes(c)) out.push(c);
    if (out.length === 3) break;
  }
  return out;
}
window.addEventListener("keydown", (e) => {  // en window: antes que los atajos del programa que también se adelantan
  if (BG) return;
  if (MAC.cap) {  // «Pulsa la combinación…»
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.repeat) return;
    if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey) { macCapture(false); return; }
    const k = macCombo(e);
    if (k) { macCapture(false); macKeyTry(k); }
    return;
  }
  if (MAC.el && !MAC.el.hidden) {  // con la ventana abierta las teclas no llegan al editor
    if (document.querySelector(".mac-ask")) return;
    const top = document.querySelector(".addon-modal");  // la guía o «Exportar varias», encima
    if (top) { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); top.remove(); } else if (!top.contains(e.target)) e.stopPropagation(); return; }
    if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); macClose(); }
    else if (!MAC.el.contains(e.target)) e.stopPropagation();
    return;
  }
  if (MAC.run && e.key === "Escape" && !document.querySelector(".mac-ask")) { MAC.stop = true; return; }
  if (document.querySelector(".mac-find") || e.repeat || S.space) return;
  const a = document.activeElement;
  if (a && (a.isContentEditable || /TEXTAREA|SELECT/.test(a.tagName) || (a.tagName === "INPUT" && !["range", "checkbox", "color", "button"].includes(a.type)))) return;
  const k = macCombo(e), m = k && macActive().find((x) => x.key === k.combo);
  if (k && k.combo === "F4" && macActive().length && !document.querySelector(".modal:not([hidden])") && !WS.edit) { e.preventDefault(); e.stopImmediatePropagation(); macFind(); return; }
  if (!m || macTaken(k, null, false)) return;  // si el programa ya usa esa tecla, manda el programa
  if (document.querySelector(".modal:not([hidden])") || WS.edit) return;
  e.preventDefault(); e.stopImmediatePropagation();
  macRun(m);
}, true);

// ---------- lista, menú y ayuda de teclas ----------
const MAC_MENU = ["Macros", []], MAC_MAX = 10;
// con pocas, el menú las muestra todas; con muchas, las marcadas con ★ y, si no hay, las últimas usadas. El resto, en el buscador
function macShown() {
  const act = macActive();
  if (act.length <= MAC_MAX) return act;
  const star = act.filter((m) => m.star);
  if (star.length) return star.slice(0, 20);
  const u = macUsed(), pos = (m) => { const i = u.indexOf(m.id); return i < 0 ? 1e9 : i; };
  return [...act].sort((a, b) => pos(a) - pos(b)).slice(0, MAC_MAX);
}
const macHit = (m, q) => { const t = macNorm(`${m.name} ${m.desc} ${m.key}`); return macNorm(q).split(" ").every((w) => t.includes(w)); };
// buscar y ejecutar (F4): escribir, flechas, Intro
function macFind() {
  closeMenu();
  if (document.querySelector(".mac-find")) return;
  const back = frEl("div", "modal mac-find"), d = frEl("div", "dialog"), inp = frEl("input", "mac-in"), ls = frEl("div", "mac-fl");
  let i = 0, rows = [];
  const end = () => { back.remove(); window.removeEventListener("keydown", keys, true); };
  const go = (m) => { if (m) { end(); macRun(m); } };
  const draw = () => {
    const u = macUsed(), pos = (m) => { const k = u.indexOf(m.id); return k < 0 ? 1e9 : k; };
    rows = macActive().filter((m) => macHit(m, inp.value)).sort((a, b) => pos(a) - pos(b)); i = clamp(i, 0, Math.max(0, rows.length - 1));
    ls.innerHTML = "";
    rows.forEach((m, k) => { const r = frEl("div", "mac-fr" + (k === i ? " on" : "")), t = frEl("div", "mac-t"); t.append(frEl("span", "", m.name, true)); if (m.desc) t.append(frEl("small", "", m.desc, true)); r.append(t, frEl("kbd", "", m.key || "")); if (!m.key) r.lastChild.remove(); r.onclick = () => go(m); ls.append(r); });
    if (!rows.length) ls.append(frEl("div", "mac-none", MAC.items.length ? "Ninguna macro con ese nombre" : "(todavía no hay macros)"));
    ls.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  };
  const keys = (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); end(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopImmediatePropagation(); i = rows.length ? (i + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length : 0; draw(); }
    else if (e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); go(rows[i]); }
    else if (e.target !== inp) inp.focus();
  };
  inp.type = "text"; inp.placeholder = "Buscar una macro…"; inp.spellcheck = false; inp.oninput = () => { i = 0; draw(); };
  back.onpointerdown = (e) => { if (e.target === back) end(); };
  d.addEventListener("keydown", (e) => e.stopPropagation());
  d.append(inp, ls); back.append(d); document.body.append(back);
  window.addEventListener("keydown", keys, true); draw(); inp.focus();
}
function macMenu() {
  const own = [["Buscar y ejecutar una macro…", "F4", macFind, () => macActive().length > 0], ["Administrar macros…", "", () => openMacros()], ["Nueva macro…", "", () => openMacros("new"), null, null, () => !S.remote],
    MAC.rec ? ["Terminar de grabar", "", () => macRecStop(true)] : ["Grabar una macro", "", macRecStart, hasPage, null, () => !S.remote], "-"];
  const act = macShown().map((m) => [m.name, m.key && !macTaken(m.key, null, false) ? m.key : "", () => macRun(m)]);
  if (macActive().some((m) => (m.when || []).length)) own.splice(4, 0, ["Macros automáticas", "", () => { prefs.macAuto = prefs.macAuto === false; savePrefs(); MAC.queue = []; toast(macAutoOn() ? "Las macros automáticas están activas." : "Las macros automáticas están en pausa: solo se ejecutan a mano.", false, 3500); }, null, () => prefs.macAuto !== false]);
  macWire();
  MAC_MENU[1].splice(0, MAC_MENU[1].length, ...own, ...(act.length ? act : [["(todavía no hay macros)", "", () => {}, () => false]]));
  for (let i = KEYS_COMMON.length - 1; i >= 0; i--) if (KEYS_COMMON[i].macro) KEYS_COMMON.splice(i, 1);
  for (const m of macActive()) if (m.key && !macTaken(m.key, null, false)) KEYS_COMMON.push(Object.assign([m.key, `Macro: ${m.name}`], { macro: true }));
}
async function macLoad() {
  try { const r = await api("/api/macros"); MAC.items = r.items; MAC.own = r.own; } catch (e) { MAC.items = []; console.error("[macros]", e); }
  MAC.proj = S.project;
  macMenu();
  if (!BG && S.project && MAC.opened !== S.project) {
    const first = !MAC.opened; MAC.opened = S.project;
    for (let i = 0; i < 100 && (MAC.opening || !curPage()); i++) await new Promise((r) => setTimeout(r, 100));  // que terminen de cargar las páginas
    if (MAC.opened !== S.project) return;
    const p = curPage(), ev = { pages: p ? [p] : [] };
    if (first) macAfter("despues abrir-programa", { ...ev, what: "abrir-programa" });
    macAfter("despues abrir-capitulo", { ...ev, what: "abrir-capitulo" });
  }
}

// ---------- la ventana ----------
const MAC_RISK = [
  [/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|\bimport\s*\(|EventSource|https?:\/\/|\.src\s*=/, "Puede conectarse a internet o enviar datos afuera."],
  [/api\/config|\bengines\b|cookie|chatgpt|api\/access/i, "Mira la configuración, donde están tus claves de API."],
  [/\beval\s*\(|\bFunction\s*\(|\batob\s*\(|fromCharCode|\\x[0-9a-f]{2}|\\u00[0-9a-f]{2}/i, "Tiene código escondido o armado sobre la marcha."],
  [/["'`]DELETE["'`]|deletePage|deleteProject|clearAll|papelera|deleteLayer|[Ee]liminar|[Bb]orrar/, "Puede borrar cosas (textos, páginas o capítulos)."],
  [/\bservidor\s*\(|\bapi\s*\(/, "Habla directamente con el servidor del programa."],
];
const macRisks = (code) => MAC_RISK.filter(([r]) => r.test(code)).map((x) => x[1]);
function macBuild() {
  const el = MAC.el = frEl("div", "modal"); el.id = "macDlg"; el.hidden = true;
  el.innerHTML = `<div class="dialog mac-dialog"><h2>Macros</h2><div class="mac-body">
    <div class="mac-side"><input id="macQ" type="text" placeholder="Buscar…" spellcheck="false" hidden><div class="mac-list" id="macList"></div>
      <div class="mac-sb"><button id="macNew" class="primary">＋ Nueva macro</button><button id="macRecB" title="Haz los cambios en la página y se convierten en una macro que puedes editar">● Grabar</button><button id="macJoin" title="Elige varias en orden y se arma una macro que las ejecuta una tras otra">Unir varias…</button><button id="macImp" title="Archivos .js, o un .zip con varias">Importar…</button>
        <button id="macExpAll" title="Un .zip con todas las macros de la lista que elijas">Exportar varias…</button><button id="macDir" title="Las macros son archivos .js: puedes copiarlos ahí directamente">Abrir la carpeta</button></div></div>
    <div class="mac-main" id="macMain">
      <div class="mac-rev" id="macRev" hidden></div>
      <div class="row2"><label>Nombre<input id="macName" type="text" maxlength="80" spellcheck="false"></label>
        <label>Dónde vale<select id="macScope"><option value="todas">En todas las obras</option><option value="propia"></option></select></label></div>
      <label>Qué hace<input id="macDesc" type="text" maxlength="300"></label>
      <div class="mac-keyrow"><span>Tecla</span><button id="macKey"></button><button id="macKeyX" class="ghost small" title="Quitar la tecla">✕</button><span id="macKeyMsg"></span></div>
      <div class="mac-keyrow"><span>Se ejecuta sola</span><span id="macWhen"></span><button id="macWhenAdd" class="small">＋ Añadir…</button>
        <span id="macWhenEd" hidden><select id="macWm"><option value="antes">Antes de</option><option value="despues">Después de</option><option value="cada">Cada</option></select><select id="macWw"></select><input id="macWn" type="number" min="1" max="9999" value="10"><span id="macWu">minutos</span><button id="macWok" class="small primary">Añadir</button><button id="macWno" class="small ghost">✕</button></span></div>
      <label class="chkline" title="Para las largas: sigue trabajando mientras corre. Lo que cambia no se deshace con Ctrl+Z; antes se guarda una versión"><input type="checkbox" id="macBg"> Correr en segundo plano</label>
      <div class="mac-aih"><b id="macAiT"></b> <span class="muted">Ej.: a los textos elegidos, fuente Mochiy, contorno blanco y un poco más grandes</span></div>
      <div class="mac-ai"><textarea id="macAsk" rows="2" translate="no"></textarea><button id="macAi">Crear con IA</button></div>
      <div class="mac-mine"><label class="chkline" title="Sin marcar, la IA no ve tus macros. Para nombrar una sin marcar esto, escribe su nombre entre comillas"><input type="checkbox" id="macMine"> Usar macros que ya tengo</label><span id="macMineL"></span><select id="macMineA" hidden></select></div>
      <div class="mac-ch"><b>Código</b><span class="spacer"></span><button class="ghost small" id="macGuide">Guía: qué puede hacer una macro</button><button class="ghost small" id="macCopy" title="Copia la guía, tu pedido y el código que haya aquí: pégalo en ChatGPT, Claude u otra IA. Lo que responda se pega aquí, aunque sean varias macros">Copiar para otra IA</button></div>
      <div class="mac-tabs" id="macTabs" hidden></div>
      <textarea id="macCode" class="mac-code" spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off" translate="no"></textarea>
      <div class="mac-err" id="macErr" hidden></div>
    </div>
    <div class="mac-main mac-empty" id="macEmpty"></div></div>
    <div class="dialog-actions"><button id="macDel" class="ghost danger">Borrar</button><button id="macExp" class="ghost">Exportar</button><button id="macDup" class="ghost">Duplicar</button>
      <span class="spacer"></span><button id="macClose" class="ghost">Cerrar</button><button id="macTry" title="La ejecuta tal como está escrita, sin guardarla">Probar</button><button id="macSave" class="primary">Guardar</button></div></div>`;
  const inp = MAC.file = frEl("input"); inp.type = "file"; inp.multiple = true; inp.accept = ".js,.txt,.zip"; inp.hidden = true;
  const bar = MAC.bar = frEl("div", "prp-bar mac-bar"); bar.hidden = true;
  document.body.append(el, inp, bar);
  el.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); if (!$("#macSave").disabled) macSave(); }
    if (e.target.id === "macCode" && e.key === "Tab" && !e.shiftKey && !e.ctrlKey) { e.preventDefault(); document.execCommand("insertText", false, "  "); }
  });
  $("#macCode").addEventListener("paste", () => setTimeout(() => {  // código de otra IA con varias macros juntas
    const l = macSplit($("#macCode").value); if (!l.length || !MAC.cur || MAC.cur.at >= 0 || (l.length < 2 && !l[0].name)) return; macTake(l); if (l.length > 1) { toast(`Había ${l.length} macros: quedaron separadas en pestañas. «Guardar» las guarda todas.`, false, 6000); }
  }));
  for (const id of ["macName", "macDesc", "macCode", "macScope", "macBg"]) $("#" + id).addEventListener("input", () => { macRead(); macButtons(); });
  $("#macQ").oninput = macList;
  $("#macJoin").onclick = macJoin;
  $("#macRecB").onclick = macRecStart;
  $("#macNew").onclick = () => macLeave() && macOpen(null);
  $("#macImp").onclick = () => macLeave() && inp.click();
  inp.onchange = () => { const f = [...inp.files]; inp.value = ""; macImport(f); };
  $("#macExpAll").onclick = macExportMany;
  $("#macDir").onclick = () => macDo(() => api("/api/macros/carpeta", { method: "POST", json: { scope: MAC.cur ? MAC.cur.scope : "todas" } }));
  $("#macKey").onclick = () => macCapture(!MAC.cap);
  const wd = $("#macWm"), ww = $("#macWw");
  const fillW = () => {
    const every = wd.value === "cada"; ww.hidden = every; $("#macWn").hidden = $("#macWu").hidden = !every;
    if (every) return;
    const keep = ww.value; ww.innerHTML = "";
    const g = frEl("optgroup"); g.label = "Lo habitual";
    for (const [id, label, moms] of MAC_EV) if (moms.includes(wd.value)) g.append(new Option(label, id));
    ww.append(g);
    for (const [menu, items] of MENUS) {
      if (menu === "Macros") continue;
      const o = frEl("optgroup"); o.label = menu;
      for (const it of items) if (it !== "-" && it[0] && macCan(it)) o.append(new Option(it[0].replace(/…$/, ""), "menu " + it[0].replace(/…$/, "")));
      if (o.children.length) ww.append(o);
    }
    if ([...ww.options].some((o) => o.value === keep)) ww.value = keep;
  };
  wd.onchange = fillW;
  $("#macWhenAdd").onclick = () => { wd.value = "despues"; fillW(); $("#macWhenEd").hidden = false; $("#macWhenAdd").hidden = true; };
  $("#macWno").onclick = () => macWhenShow();
  $("#macWok").onclick = () => { const w = wd.value === "cada" ? `cada ${clamp(Math.round(+$("#macWn").value) || 10, 1, 9999)}` : `${wd.value} ${ww.value}`; if (!MAC.cur.when.includes(w)) MAC.cur.when.push(w); macWhenShow(); macButtons(); };
  $("#macKeyX").onclick = () => { MAC.cur.key = ""; macKeyShow(); macButtons(); };
  $("#macAi").onclick = () => macAi();
  $("#macGuide").onclick = macGuide;
  $("#macCopy").onclick = async () => {
    macRead(); const ask = $("#macAsk").value.trim(); let t;
    try { t = (await api("/api/macros/ia", { method: "POST", json: { ...macAsked(ask), copy: true } })).text; } catch (e) { return toast(e.message, true); }
    try { await navigator.clipboard.writeText(t); toast(ask ? "Copiado con tu pedido: pégalo en la otra IA y después pega aquí el código que te dé." : "Guía copiada: pégala en la otra IA y escribe al final lo que quieres. Después pega aquí el código que te dé."); }
    catch (_) { toast("El navegador no dejó copiar", true); }
  };
  $("#macMine").onchange = () => { MAC.mine = null; macMineShow(); };
  $("#macAsk").addEventListener("input", macMineShow);
  $("#macMineA").onchange = (e) => { const m = MAC.items.find((x) => x.id === e.target.value); if (m) { MAC.mine = [...macMine($("#macAsk").value), m]; macMineShow(); } };
  $("#macTry").onclick = macTry; $("#macSave").onclick = () => macSave(); $("#macClose").onclick = macClose;
  $("#macDel").onclick = macDelete; $("#macExp").onclick = () => macExport([MAC.cur.id]);
  $("#macDup").onclick = () => { if (!macLeave()) return; const m = MAC.cur; macOpen({ ...m, id: null, key: "", name: `${m.name} (copia)`, ok: true }); };
}
const macDo = async (fn) => { try { return await fn(); } catch (e) { if (!isCancel(e)) toast(e.message, true, 7000); return null; } };
const macSig = () => { const c = MAC.cur; return c ? JSON.stringify([c.name, c.desc, c.key, c.when, c.scope, !!c.bg, c.code.trimEnd(), (c.kids || []).map((k) => [k.name, k.desc, k.code.trimEnd()])]) : ""; };
// las piezas que vienen con la macro que se está editando (de la IA o pegadas), todavía sin guardar: una pestaña cada una
function macTabs() {
  const c = MAC.cur, box = $("#macTabs"), ks = (c && c.kids) || []; box.hidden = !ks.length; box.innerHTML = "";
  if (!ks.length) return;
  [c, ...ks].forEach((k, i) => {
    const b = frEl("button", "small" + (i === c.at + 1 ? " on" : "")), old = i > 0 && MAC.items.some((m) => macNorm(m.name) === macNorm(k.name));
    b.append(frEl("span", "", k.name || "?", true)); if (i === 0) b.append(frEl("small", "", "principal")); else if (old) b.append(frEl("small", "warn", "reemplaza la que tienes"));
    b.title = k.desc || ""; b.onclick = () => { macRead(); c.at = i - 1; $("#macCode").value = k.code; $("#macCode").scrollTop = 0; macTabs(); macButtons(); };
    if (i > 0) { const x = frEl("span", "mac-tx", "✕"); x.title = "No guardar esta pieza"; x.onclick = (e) => { e.stopPropagation(); macRead(); ks.splice(i - 1, 1); c.at = -1; $("#macCode").value = c.code; macTabs(); macButtons(); }; b.append(x); }
    box.append(b);
  });
}
// un texto con varias cabeceras ==Macro== (pegado de otra IA) -> sus macros
function macSplit(text) {
  const parts = text.replace(/\r\n?/g, "\n").split(/^(?=[ \t]*\/\/[ \t]*==Macro==)/m).filter((x) => /==Macro==/.test(x)).map((x) => x.replace(/^```\w*[ \t]*$/gm, ""));
  return parts.map((x) => {
    const h = /==Macro==[^\n]*\n([\s\S]*?)^[ \t]*\/\/[ \t]*==\/Macro==[^\n]*\n?/m.exec(x), get = (k) => (h && (new RegExp(`^[ \\t]*//[ \\t]*@${k}[ \\t]+(.*)$`, "m").exec(h[1]) || [])[1] || "").trim();
    return { name: get("nombre"), desc: get("descripcion"), when: h ? [...h[1].matchAll(/^[ \t]*\/\/[ \t]*@cuando[ \t]+(.*)$/gm)].map((q) => q[1].trim()) : [], bg: /^s[ií]$/i.test(get("fondo")), code: (h ? x.slice(h.index + h[0].length) : x).trim() + "\n" };
  }).filter((x) => x.code.trim());
}
function macTake(l) {  // la primera va a la que se edita; las demás, como piezas (si ya estaba esa pieza, se cambia)
  const c = MAC.cur, [a, ...ks] = l;
  c.code = a.code; c.at = -1; if (!c.name.trim()) c.name = (a.name || "").slice(0, 80); if (!c.desc.trim()) c.desc = (a.desc || "").slice(0, 300); if (a.bg) c.bg = true;
  c.when = [...new Set([...c.when, ...(a.when || [])])];
  for (const k of ks) { const i = c.kids.findIndex((x) => macNorm(x.name) === macNorm(k.name)); if (i >= 0) c.kids[i] = k; else c.kids.push(k); }
  $("#macName").value = c.name; $("#macDesc").value = c.desc; $("#macCode").value = c.code; $("#macBg").checked = !!c.bg; $("#macCode").scrollTop = 0;
  macWhenShow(); macTabs(); macButtons();
}
const macDirty = () => !!MAC.cur && macSig() !== MAC.base;
const macLeave = () => !MAC.busy && (!macDirty() || confirm("Hay cambios sin guardar en esta macro. ¿Seguir y perderlos?"));
const MAC_TPL = "const textos = macro.elegidos();\nif (!textos.length) return macro.aviso(\"Primero elige un texto.\");\n\nawait macro.cambiar(textos, { contorno: \"blanco\" });\n";
// sin guardar y con el código de muestra (o vacío): la IA la escribe entera, aunque ya tenga nombre, tecla o lugar
const macFresh = () => !!MAC.cur && !MAC.cur.id && (!MAC.cur.code.trim() || MAC.cur.code === MAC_TPL);
function macRead() { const c = MAC.cur; if (!c) return; c.name = $("#macName").value; c.desc = $("#macDesc").value; c.scope = $("#macScope").value; c.bg = $("#macBg").checked; (c.at >= 0 && c.kids[c.at] ? c.kids[c.at] : c).code = $("#macCode").value; }
async function openMacros(id) {
  closeMenu();
  if (!MAC.el) macBuild();
  MAC.bar.hidden = true;
  if (!MAC.el.hidden) return;
  if (MAC.opened) await macLoad(); else macLoad();
  MAC.el.hidden = false;
  MAC.el.classList.toggle("ro", !!S.remote);
  const m = id === "new" ? null : MAC.items.find((x) => x.id === id) || (id ? undefined : MAC.items[0]);
  if (id === "new" || m) macOpen(m); else macOpen(undefined);
}
function macClose() { if (!macLeave()) return; macCapture(false); MAC.el.hidden = true; MAC.bar.hidden = true; MAC.cur = null; }
function macOpen(m) {  // null = nueva; undefined = ninguna
  macCapture(false);
  MAC.cur = m === undefined ? null : m ? { ...m, when: [...(m.when || [])] } : { id: null, name: "", desc: "", key: "", when: [], scope: "todas", ok: true, on: true, code: MAC_TPL };
  const c = MAC.cur; if (c) { c.kids = []; c.at = -1; }
  $("#macMain").hidden = !c; $("#macEmpty").hidden = !!c;
  $("#macEmpty").textContent = "Una macro hace varias cosas seguidas con un clic o una tecla. Crea una con «＋ Nueva macro», escribiéndola o pidiéndosela a la IA.";
  if (c) {
    $("#macName").value = c.name; $("#macDesc").value = c.desc; $("#macCode").value = c.code; $("#macScope").value = c.scope; $("#macBg").checked = !!c.bg;
    $("#macScope").options[1].textContent = MAC.own.kind === "serie" ? `Solo en la serie «${MAC.own.label}»` : `Solo en este capítulo («${MAC.own.label}»)`;
    $("#macCode").scrollTop = 0; $("#macAsk").value = ""; $("#macMine").checked = false; MAC.mine = null; macMineShow();
    macRead();
  }
  MAC.base = c && c.id ? macSig() : "";
  if (c && !c.id) MAC.base = c.name ? "" : macSig();
  macErr(); macKeyShow(); macWhenShow(); macTabs(); macRev(); macList(); macButtons();
  if (c && !c.id) $("#macName").focus();
}
function macList() {
  const box = $("#macList"), q = $("#macQ"), top = box.scrollTop; box.innerHTML = "";
  q.hidden = MAC.items.length <= 8; if (q.hidden) q.value = "";
  for (const [sc, title] of [["todas", "En todas las obras"], ["propia", MAC.own.label]]) {
    const l = MAC.items.filter((m) => m.scope === sc && macHit(m, q.value));
    box.append(frEl("div", "mac-h", title, sc === "propia"));
    if (!l.length) box.append(frEl("div", "mac-none", "Ninguna"));
    for (const m of l) {
      const row = frEl("div", "mac-i" + (MAC.cur && MAC.cur.id === m.id ? " on" : "") + (m.ok && m.on ? "" : " off")), ck = frEl("input"), t = frEl("div", "mac-t");
      ck.type = "checkbox"; ck.checked = m.ok && m.on; ck.disabled = !!S.remote; ck.title = m.ok ? "Activada: sale en el menú y responde a su tecla" : "Vino de afuera: ábrela y revísala antes de activarla";
      ck.onclick = (e) => { e.stopPropagation(); if (!m.ok) { e.preventDefault(); if (macLeave()) macOpen(m); return; } macToggle(m, ck.checked); };
      const clash = m.key && macTaken(m.key, m.id);
      const auto = [(m.when || []).length ? "⚡ " + m.when.map(macWhenText).join(", ") : "", m.bg ? "En segundo plano" : ""].filter(Boolean).join(" · ");
      const sub = MAC.paused.has(m.id) ? "En pausa por errores" : !m.ok ? "Sin revisar" : clash ? `${m.key}: la usa ${clash}` : m.key;
      t.append(frEl("span", "", m.name, true)); if (sub) t.append(frEl("small", !m.ok || clash || MAC.paused.has(m.id) ? "warn" : "", sub));
      if (auto) t.append(frEl("small", "", auto));
      const go = frEl("button", "small ghost", "▶"); go.title = "Ejecutar"; go.disabled = !m.ok; go.onclick = (e) => { e.stopPropagation(); if (!macLeave()) return; macCapture(false); MAC.el.hidden = true; MAC.cur = null; macRun(m); };
      const st = frEl("button", "small ghost mac-star" + (m.star ? " on" : ""), m.star ? "★" : "☆"); st.disabled = !!S.remote;
      st.title = "Siempre en el menú: cuando hay más de 10 macros, el menú muestra las que tienen ★";
      st.onclick = async (e) => { e.stopPropagation(); if (await macDo(() => api("/api/macros/estado", { method: "POST", json: { id: m.id, star: !m.star } }))) { m.star = !m.star; macMenu(); macList(); } };
      row.append(ck, t, st, go); row.title = m.desc || ""; row.onclick = () => { if (!(MAC.cur && MAC.cur.id === m.id) && macLeave()) macOpen(m); };
      box.append(row);
    }
  }
  box.scrollTop = top;
}
function macButtons() {
  const c = MAC.cur, ro = !!S.remote;
  $("#macSave").disabled = MAC.busy || !c || !(macDirty() || (c && !c.id));
  $("#macTry").disabled = MAC.busy || !c || !c.ok;
  $("#macSave").textContent = c && c.kids.length ? `Guardar las ${c.kids.length + 1}` : "Guardar";
  $("#macTry").title = c && !c.ok ? "Primero revísala y actívala" : "La ejecuta tal como está escrita, sin guardarla";
  for (const id of ["macDel", "macExp", "macDup"]) $("#" + id).hidden = !c || !c.id || (ro && id !== "macExp");
  for (const id of ["macSave", "macTry"]) $("#" + id).hidden = !c || (ro && id === "macSave");
  $("#macAi").textContent = MAC.busy ? "Escribiendo…" : macFresh() ? "Crear con IA" : "Cambiar con IA"; $("#macAiT").textContent = macFresh() ? "Pídesela a la IA." : "Pídele un cambio a la IA."; $("#macAi").disabled = MAC.busy;
  for (const id of ["macName", "macDesc", "macScope", "macCode", "macKey", "macWhenAdd", "macBg"]) $("#" + id).disabled = ro || MAC.busy;
}
async function macToggle(m, on) {
  if (!await macDo(() => api("/api/macros/estado", { method: "POST", json: { id: m.id, on } }))) { macList(); return; }
  m.on = on; if (MAC.cur && MAC.cur.id === m.id) MAC.cur.on = on;
  macMenu(); macList();
}
// las que vinieron de afuera: se muestran con lo que conviene mirar, y no se ejecutan hasta activarlas
function macRev() {
  const box = $("#macRev"), c = MAC.cur;
  box.hidden = !c || c.ok; box.innerHTML = "";
  if (box.hidden) return;
  const rs = macRisks(c.code), ul = frEl("ul");
  box.append(frEl("b", "", "Esta macro vino de afuera y todavía no se puede ejecutar."), frEl("div", "", "Una macro puede hacer todo lo que hace el programa. Actívala solo si confías en quien la hizo o entiendes el código."));
  if (c.when.length) ul.append(frEl("li", "", `Se ejecuta sola: ${c.when.map(macWhenText).join(", ")}`));
  for (const r of rs) ul.append(frEl("li", "", r));
  if (ul.children.length) box.append(ul);
  if (!rs.length) box.append(frEl("div", "muted", "No se ve nada raro en el código, pero esta revisión es automática y no lo ve todo."));
  if (S.remote) { box.append(frEl("div", "muted", "Se activa desde el PC.")); return; }
  const b = frEl("button", rs.length ? "" : "primary", "La revisé: activarla");
  b.onclick = async () => {
    if (macDirty()) return toast("Guarda o descarta tus cambios primero.", true);
    const r = await macDo(() => api("/api/macros/estado", { method: "POST", json: { id: c.id, on: true, code: c.code, when: c.when } }));
    if (r) { await macLoad(); macOpen(MAC.items.find((x) => x.id === r.id)); }
  };
  box.append(b);
}
function macErr(r) {
  const box = $("#macErr"); box.hidden = !r; box.innerHTML = "";
  if (!r) return;
  MAC.err = r;
  box.append(frEl("span", "", `${r.line ? `Línea ${r.line}: ` : ""}${r.error}`));
  if (!S.remote) { const b = frEl("button", "small", "Que la IA lo arregle"); b.onclick = () => macAi(`${r.line ? `Line ${r.line}: ` : ""}${r.error}`); box.append(b); }
  if (r.line) { const t = $("#macCode"), L = t.value.split("\n"), a = L.slice(0, r.line - 1).join("\n").length + (r.line > 1 ? 1 : 0); t.focus(); t.setSelectionRange(a, a + (L[r.line - 1] || "").length); }
}
async function macTry() {
  macRead(); macErr();
  const c = MAC.cur; MAC.el.hidden = true;
  if (c.bg) { await macBgStart({ name: c.name || "sin nombre", code: c.code, kids: c.kids }); return macTryBar(c, "Se está probando en segundo plano."); }
  MAC.drafts = c.kids.length ? c.kids.map((k) => ({ ...k, ok: true })) : null;
  let r; try { r = await macExec(c.name || "sin nombre", c.code); } finally { MAC.drafts = null; }
  if (MAC.cur !== c) return;
  if (!r.ok && !r.cancelled) { MAC.el.hidden = false; if (!r.busy) macErr(r); return; }
  macTryBar(c, r.cancelled ? "Prueba detenida." : r.changed ? "Prueba lista. Se deshace con Ctrl+Z." : "Prueba lista: no cambió nada en las páginas.");
}
function macTryBar(c, text) {
  const bar = MAC.bar; bar.innerHTML = "";
  const back = frEl("button", "primary", "Volver a la macro"), x = frEl("button", "ghost", "✕");
  back.onclick = () => { bar.hidden = true; MAC.el.hidden = false; };
  x.title = "Cerrar"; x.onclick = () => { if (!macLeave()) return; bar.hidden = true; MAC.cur = null; };
  bar.append(frEl("span", "", text), back, x);
  bar.hidden = false;
}
async function macSave() {
  macRead(); macErr();
  const c = MAC.cur;
  for (const [i, k] of [c, ...c.kids].entries()) try { new MAC_ASYNC("macro", "Craft", k.code); } catch (e) {
    if (c.kids.length) { c.at = i - 1; $("#macCode").value = k.code; macTabs(); }
    macErr({ error: `${i ? `«${k.name}»: ` : ""}El código tiene un error de escritura: ${e.message}` }); return false;
  }
  const own = (k) => MAC.items.find((m) => macNorm(m.name) === macNorm(k.name) && m.id !== c.id), over = c.kids.filter(own);
  if (over.length && !confirm(`Se van a reemplazar estas macros que ya tienes: ${over.map((k) => `«${k.name}»`).join(", ")}. ¿Seguir?`)) return false;
  if (!c.ok && !confirm("Esta macro vino de afuera: al guardarla queda activada. ¿La revisaste?")) return false;
  const old = c.id && MAC.items.find((m) => m.id === c.id), by = old && macNorm(old.name) !== macNorm(c.name) ? MAC.items.filter((m) => m.id !== c.id && macUses(m).has(old)) : [];
  // las piezas nuevas quedan fuera del menú (desmarcadas): las usa la principal
  const kids = c.kids.map((k) => { const o = own(k); return o ? { id: o.id, scope: o.scope, name: o.name, desc: k.desc || o.desc, key: o.key, when: o.when, bg: o.bg, code: k.code } : { scope: c.scope, name: k.name, desc: k.desc, when: k.when || [], code: k.code, on: !!(k.when || []).length }; });
  const got = await macDo(() => api("/api/macros/varias", { method: "POST", json: { items: [...kids, { id: c.id, scope: c.scope, name: c.name, desc: c.desc, key: c.key, when: c.when, bg: c.bg, code: c.code }] } }));
  const r = got && got.items[got.items.length - 1];
  if (r) { MAC.paused.delete(c.id); MAC.paused.delete(r.id); MAC.fails[r.id] = 0; }
  if (!r) return false;
  await macLoad(); macOpen(MAC.items.find((x) => x.id === r.id));
  if (by.length) toast(`Le cambiaste el nombre, y estas la llaman por el anterior: ${by.map((m) => `«${m.name}»`).join(", ")}. Corrígelo en su código.`, true, 10000);
  toast(`Macro «${r.name}» guardada. Está en el menú Macros${r.key ? ` y en ${r.key}` : ""}.`, false, 3500);
  return true;
}
async function macDelete() {
  const c = MAC.cur, by = MAC.items.filter((m) => m.id !== c.id && macUses(m).has(MAC.items.find((x) => x.id === c.id)));
  if (by.length && !confirm(`La usan otras macros: ${by.map((m) => `«${m.name}»`).join(", ")}. Si la borras, esas van a fallar. ¿Seguir?`)) return;
  if (!confirm(`¿Borrar la macro «${c.name}»? Queda una copia en la carpeta de macros, en «borradas».`)) return;
  if (await macDo(() => api("/api/macros/borrar", { method: "POST", json: { id: c.id } }))) { await macLoad(); macOpen(MAC.items[0]); }
}
// las macros que otra llama por su nombre (y las que esas llaman)
function macUses(m, got = new Set()) {
  for (const x of MAC.items) if (x.id !== m.id && !got.has(x) && [`"${x.name}"`, `'${x.name}'`, `\`${x.name}\``].some((q) => m.code.includes(q))) { got.add(x); macUses(x, got); }
  return got;
}
async function macExport(ids) {
  const deps = ids.length === 1 ? [...macUses(MAC.items.find((m) => m.id === ids[0]) || { id: "", code: "" })].filter((m) => m.id !== ids[0]) : [];
  if (deps.length && confirm(`Esta macro usa también: ${deps.map((m) => `«${m.name}»`).join(", ")}. ¿Exportarlas juntas?`)) ids = [...ids, ...deps.map((m) => m.id)];
  await macDo(async () => {
    const r = await api("/api/macros/exportar", { method: "POST", json: { ids } });
    const one = ids.length === 1 && MAC.items.find((m) => m.id === ids[0]);
    downloadBlob(await r.blob(), one ? one.file : "Macros YotiCraft.zip");
  });
}
function macExportMany() {
  const g = MAC.items.filter((m) => m.scope === "todas"), s = MAC.items.filter((m) => m.scope === "propia");
  const d = Craft.dialog("Exportar macros", "", [{ label: "Exportar", primary: true, fn: async (close) => {
    const ids = [...d.body.querySelectorAll("input:checked")].map((x) => x.value);
    if (!ids.length) return toast("Marca al menos una.", true);
    close(); await macExport(ids);
  } }]);
  for (const [title, l] of [["En todas las obras", g], [MAC.own.label, s]]) {
    if (!l.length) continue;
    d.body.append(frEl("div", "mac-h", title, l === s));
    for (const m of l) { const lb = frEl("label", "chkline"), c = frEl("input"); c.type = "checkbox"; c.checked = true; c.value = m.id; lb.append(c, frEl("span", "", m.name, true)); d.body.append(lb); }
  }
}
function macImport(fs) {
  if (!fs.length) return;
  const go = (label, scope) => ({ label, primary: scope === "todas", fn: (close) => { close(); macImportTo(fs, scope); } });
  Craft.dialog("¿Dónde quieres usarlas?", `<p>Son ${fs.length} archivo(s). Después puedes cambiar cada una en «Dónde vale».</p>`,
    [go("En todas las obras", "todas"), go(MAC.own.kind === "serie" ? "Solo en esta serie" : "Solo en este capítulo", "propia")]);
}
// una macro que ejecuta otras, en el orden en que se marcan
function macJoin() {
  if (!macLeave()) return;
  const pick = [], l = MAC.items.filter((m) => m.ok);
  const d = Craft.dialog("Unir varias macros", "<p>Márcalas en el orden en que se tienen que ejecutar.</p>", [{ label: "Crear", primary: true, fn: async (close) => {
    if (pick.length < 2) return toast("Marca al menos dos.", true);
    close(); macOpen(null);
    $("#macName").value = "Secuencia"; $("#macDesc").value = pick.map((m) => m.name).join(" → ").slice(0, 300);
    $("#macCode").value = `// Cada una se ejecuta cuando termina la anterior. Se pueden cambiar de orden, quitar o repetir.\nawait macro.secuencia([\n${pick.map((m) => `  ${JSON.stringify(m.name)},`).join("\n")}\n]);\n`;
    macRead(); macButtons(); $("#macName").select();
  } }]);
  const rows = l.map((m) => {
    const b = frEl("button", "mac-jr"), n = frEl("span", "mac-jn"); b.append(n, frEl("span", "", m.name, true));
    b.onclick = () => { const i = pick.indexOf(m); if (i < 0) pick.push(m); else pick.splice(i, 1); rows.forEach((r) => { const k = pick.indexOf(r.m); r.n.textContent = k < 0 ? "" : k + 1; r.b.classList.toggle("on", k >= 0); }); };
    d.body.append(b); return { m, b, n };
  });
}
async function macImportTo(fs, scope) {
  const fd = new FormData();
  for (const f of fs) fd.append("files", f);
  fd.append("scope", scope);
  const r = await macDo(() => api("/api/macros/importar", { method: "POST", body: fd }));
  if (!r) return;
  await macLoad();
  const lost = r.items.filter((m) => m.lost_key || (m.key && macTaken(m.key, m.id))).map((m) => m.name);
  const say = [r.items.length ? `${r.items.length} macro(s) importadas: revísalas y actívalas` : "", r.same ? `${r.same} ya las tenías` : "", r.bad.length ? `No se pudieron leer: ${r.bad.join(", ")}` : "",
    lost.length ? `Su tecla ya está ocupada: ${lost.join(", ")}` : ""].filter(Boolean).join(" · ");
  toast(say || "No había macros en esos archivos.", !r.items.length && !r.same, 8000);
  macOpen(r.items.length ? MAC.items.find((m) => m.id === r.items[0].id) : MAC.items[0]);
}
// ---------- cuándo se ejecuta sola ----------
function macWhenShow() {
  const c = MAC.cur, box = $("#macWhen"); $("#macWhenEd").hidden = true; $("#macWhenAdd").hidden = !!S.remote; box.innerHTML = "";
  if (!c) return;
  if (!c.when.length) box.append(frEl("span", "muted", "No: solo a mano o con su tecla."));
  for (const w of c.when) { const t = frEl("span", "mac-chip"), x = frEl("button", "ghost small", "✕"); t.append(frEl("span", "", macWhenText(w)), x); x.title = "Quitar"; x.hidden = !!S.remote; x.onclick = () => { c.when = c.when.filter((y) => y !== w); macWhenShow(); macButtons(); }; box.append(t); }
}
// ---------- la tecla ----------
function macCapture(on) {
  MAC.cap = on;
  if (!MAC.el) return;
  $("#macKey").classList.toggle("cap", on);
  if (on) { $("#macKeyMsg").innerHTML = ""; $("#macKey").textContent = "Pulsa la combinación… (Esc: cancelar)"; $("#macKey").blur(); } else macKeyShow();
}
function macKeyShow() {
  const c = MAC.cur; if (!c) return;
  $("#macKey").textContent = c.key || "Asignar una tecla…"; $("#macKeyX").hidden = !c.key || !!S.remote;
  $("#macKeyMsg").innerHTML = "";
  const t = c.key && macTaken(c.key, c.id);
  if (t) macKeyClash(c.key, t);
}
function macKeyClash(combo, who) {
  const box = $("#macKeyMsg"); box.innerHTML = "";
  box.append(frEl("span", "warn", `${combo} ya la usa ${who}.`), frEl("span", "", "Libres:"));
  for (const s of macSuggest(combo, MAC.cur.id)) { const b = frEl("button", "small", s); b.onclick = () => { MAC.cur.key = s; macKeyShow(); macButtons(); }; box.append(b); }
}
function macKeyTry(k) {
  const t = macTaken(k, MAC.cur.id);
  if (t) { macKeyClash(k.combo, t); return; }
  if (/^[^+]$|^Mayús\+[^+]$/.test(k.combo) && !/[A-ZÑÇ0-9]$/.test(k.combo)) { $("#macKeyMsg").append(frEl("span", "warn", "Ese signo cambia según el teclado: usa una letra, un número o una tecla F.")); return; }
  MAC.cur.key = k.combo; macKeyShow(); macButtons();
}
// ---------- IA y guía ----------
// Qué macros de la persona se le cuentan a la IA. Las busca el programa comparando palabras, sin gastar IA, y solo van el nombre,
// qué hacen y qué datos reciben. Sin la casilla: ninguna, salvo las que se nombren entre comillas.
const macTakes = (m) => (/^.*macro\.datos.*$/m.exec(m.code) || [""])[0].trim();
const macRoots = (t) => new Set((macNorm(t).match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !/^(que|los|las|una|uno|con|por|para|del|todo|todos|todas|haga|hacer|macro|macros|usa|usar|use|como|cada|the|and|with|for|texto|textos)$/.test(w)).map((w) => w.slice(0, 5)));
const macNamed = (t) => { const q = [...t.matchAll(/["«“'`]([^"»”'`\n]{2,80})["»”'`]/g)].map((x) => macNorm(x[1])); return MAC.items.filter((m) => m.ok && q.includes(macNorm(m.name))); };
function macMine(ask) {
  const c = MAC.cur, not = (m) => !c || m.id !== c.id, named = macNamed(ask).filter(not);
  if (!$("#macMine").checked) return named;
  if (MAC.mine) return [...new Set([...named, ...MAC.mine])];  // la persona ya tocó la lista
  const all = MAC.items.filter((m) => m.ok && not(m)), words = all.map((m) => [macRoots(m.name), macRoots(m.desc)]), freq = {};
  for (const [a, b] of words) for (const w of new Set([...a, ...b])) freq[w] = (freq[w] || 0) + 1;
  const plain = macNorm(ask), want = macRoots(ask);
  const got = all.map((m, i) => { let n = macNorm(m.name).length > 3 && plain.includes(macNorm(m.name)) ? 100 : 0; for (const w of want) { const v = Math.log(1 + all.length / (freq[w] || 1)); if (words[i][0].has(w)) n += 3 * v; else if (words[i][1].has(w)) n += v; } return [n, m]; })
    .filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0]), top = Math.max(0, ...got.map((x) => x[0] % 100));
  return [...new Set([...named, ...got.filter((x) => x[0] >= top * .3).slice(0, 5).map((x) => x[1])])];
}
function macMineShow() {  // las que se le van a contar, para quitar o añadir
  const on = $("#macMine").checked, ask = $("#macAsk").value, l = MAC.cur ? macMine(ask) : [], box = $("#macMineL"), add = $("#macMineA"); box.innerHTML = "";
  for (const m of l) {
    const b = frEl("button", "small"); b.append(frEl("span", "", m.name, true), frEl("span", "mac-tx", "✕")); b.title = m.desc || ""; const named = macNamed(ask).includes(m); if (named) b.lastChild.remove();
    b.onclick = () => { if (!named) { MAC.mine = l.filter((x) => x !== m); macMineShow(); } }; box.append(b);
  }
  if (on && !l.length) box.append(frEl("small", "muted", ask.trim() ? "Ninguna se parece a lo que pides: elígela en la lista." : "Escribe lo que quieres y aquí salen las que sirven."));
  add.hidden = !on; add.innerHTML = "";
  if (on) { add.append(new Option("＋ Añadir…", "")); for (const m of MAC.items) if (m.ok && !l.includes(m) && (!MAC.cur || m.id !== MAC.cur.id)) { const o = new Option(m.name, m.id); o.translate = false; add.append(o); } }
}
// lo que se manda a la IA (la del programa o una de fuera)
function macAsked(ask, error = "") {
  const c = MAC.cur, sig = (m) => ({ name: m.name, desc: m.desc, takes: macTakes(m) }), used = [...macUses(c)].filter((m) => !c.kids.some((k) => macNorm(k.name) === macNorm(m.name)));
  const open = used.filter((m) => macNamed(`${ask} ${error}`).includes(m));  // de las que ya llama, el código solo si se habla de ella
  return { ask, error, code: macFresh() ? "" : c.code, parts: [...c.kids, ...open].map((k) => ({ name: k.name, code: k.code })), others: [...new Set([...used, ...macMine(ask)])].filter((m) => !open.includes(m)).map(sig),
    actions: macMenuItems().map((x) => x.it[0]), fonts: [...new Set([...(S.fontFavs || []), ...(S.fonts || []).map((f) => f.family)])] };
}
async function macAi(error = "") {
  macRead();
  const c = MAC.cur, ask = $("#macAsk").value.trim() || (error ? "Fix the error, keeping what the macro does." : "");
  if (!ask) { $("#macAsk").focus(); return toast("Escribe qué quieres que haga la macro."); }
  if (!c.ok) return toast("Primero revísala y actívala.", true);
  MAC.busy = true; macButtons(); jobStart("la macro");
  try {
    const r = await api("/api/macros/ia", { method: "POST", job: true, json: macAsked(ask, error) });
    if (MAC.cur === c) {
      macTake([r, ...(r.parts || [])]); macErr();
      const rs = [...new Set([c, ...c.kids].flatMap((k) => macRisks(k.code)))];
      if (c.kids.length) toast(`La IA escribió ${c.kids.length + 1} macros: la principal y sus piezas, una en cada pestaña.`, false, 6000);
      toast("Macro escrita: léela y pruébala con «Probar» antes de guardarla." + (rs.length ? " Ojo: " + rs.join(" ") : ""), !!rs.length, rs.length ? 9000 : 5000);
    }
  } catch (e) { if (!isCancel(e)) toast(e.message, true, 8000); }
  jobEnd(); MAC.busy = false; macButtons();
}
async function macGuide() {
  const d = Craft.dialog("Qué puede hacer una macro", "<p>Cargando…</p>");
  try { d.body.innerHTML = `<article class="docs-article">${(await api("/api/docs/manual/17-macros")).html}</article>`; } catch (e) { d.body.textContent = e.message; }
}

(() => {
  if (BG) return;
  const s = document.createElement("style");
  s.textContent = `
    .mac-dialog { width: min(1080px, 97vw) !important; height: min(760px, 94vh); max-height: 94vh; display: flex; flex-direction: column; }
    .mac-body { flex: 1; min-height: 0; display: flex; gap: 14px; margin-bottom: 12px; }
    .mac-side { width: 250px; flex: none; display: flex; flex-direction: column; gap: 8px; min-height: 0; }
    .mac-list { flex: 1; overflow: auto; border: 1px solid var(--line); border-radius: 6px; padding: 4px; background: var(--bg); }
    .mac-h { font-size: 11px; color: var(--muted); padding: 6px 6px 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mac-none { padding: 3px 8px 6px; color: var(--dim); }
    .mac-i { display: flex; align-items: center; gap: 7px; padding: 4px 6px; border-radius: 4px; cursor: pointer; }
    .mac-i:hover { background: var(--panel2); } .mac-i.on { background: var(--sel2); } .mac-i.off .mac-t span { opacity: .55; }
    .mac-i input { margin: 0; flex: none; } .mac-t { flex: 1; min-width: 0; } .mac-t span, .mac-t small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mac-t small { color: var(--muted); } .mac-dialog .warn { color: #ffb86b !important; }
    .mac-sb { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; } .mac-sb .primary { grid-column: 1 / 3; }
    .mac-main { flex: 1; min-width: 0; display: flex; flex-direction: column; min-height: 0; overflow: auto; }
    .mac-empty { align-items: center; justify-content: center; text-align: center; color: var(--muted); padding: 0 60px; }
    .mac-main label { margin-bottom: 8px; }
    .mac-keyrow { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; min-height: 26px; }
    .mac-keyrow .cap { border-color: var(--sel); background: var(--sel2); } #macKeyMsg { display: inline-flex; gap: 6px; align-items: center; flex-wrap: wrap; }
    .mac-ai { display: flex; gap: 8px; align-items: stretch; margin-bottom: 10px; } .mac-ai textarea { flex: 1; resize: none; }
    .mac-ch { display: flex; align-items: center; gap: 4px; margin-bottom: 4px; flex-wrap: wrap; }
    .mac-code { flex: 1; min-height: 170px; resize: none; font: 12.5px/1.5 Consolas, "Cascadia Mono", monospace; tab-size: 2; white-space: pre; }
    .mac-err { display: flex; gap: 10px; align-items: center; justify-content: space-between; margin-top: 6px; padding: 6px 8px; border-radius: 4px; background: #4a2020; color: #ffc9c2; user-select: text; }
    .mac-rev { padding: 9px 11px; margin-bottom: 10px; border: 1px solid #8a6a2a; background: #3a3020; border-radius: 6px; } .mac-rev ul { margin: 6px 0; padding-left: 20px; color: #ffcf8a; } .mac-rev button { margin-top: 7px; } .mac-rev > div { margin-top: 3px; }
    .modal.ro .mac-ai, .modal.ro .mac-sb { display: none; }
    .mac-rec i { width: 10px; height: 10px; border-radius: 50%; background: #ff4040; animation: macRec 1.2s infinite; } @keyframes macRec { 50% { opacity: .25; } }
    #macWhen { display: inline-flex; gap: 6px; flex-wrap: wrap; align-items: center; } .mac-chip { display: inline-flex; align-items: center; gap: 2px; padding: 1px 2px 1px 8px; border: 1px solid var(--line2); border-radius: 12px; background: var(--panel2); }
    #macWhenEd { display: inline-flex; gap: 6px; align-items: center; flex-wrap: wrap; } #macWw { max-width: 320px; }
    .mac-panel { position: fixed; z-index: 45; min-width: 130px; max-width: 320px; background: var(--panel); border: 1px solid var(--line2); border-radius: 7px; box-shadow: 0 6px 20px #000a; } .mac-ph { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 4px 4px 4px 10px; cursor: move; touch-action: none; border-bottom: 1px solid var(--line); } .mac-pb { padding: 8px; display: flex; flex-direction: column; gap: 6px; max-height: 60vh; overflow: auto; }
    .mac-jr { display: flex; width: 100%; align-items: center; gap: 10px; text-align: left; margin-bottom: 4px; } .mac-jr.on { border-color: var(--sel); background: var(--sel2); } .mac-jn { width: 20px; height: 20px; border-radius: 50%; border: 1px solid var(--line2); display: inline-flex; align-items: center; justify-content: center; font-size: 11px; flex: none; }
    .mac-mine { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; } .mac-mine label.chkline { flex: none; margin: 0; } .mac-mine > span { display: contents; } .mac-mine button { display: inline-flex; gap: 6px; } .mac-mine select { width: auto; max-width: 150px; }
    .mac-tabs { display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 5px; } .mac-tabs button { display: inline-flex; align-items: center; gap: 6px; } .mac-tabs .on { background: var(--sel2); border-color: var(--sel); } .mac-tabs small { color: var(--muted); } .mac-tx { opacity: .6; padding: 0 2px; } .mac-tx:hover { opacity: 1; }
    .mac-chap { padding: 6px 10px; margin: 0 !important; border-bottom: 1px solid var(--line); } .mac-chap small { margin-left: auto; }
    .mac-star { padding: 2px 4px !important; color: var(--dim); opacity: 0; } .mac-i:hover .mac-star, .mac-star.on { opacity: 1; } .mac-star.on { color: var(--warn); } @media (hover: none) { .mac-star { opacity: 1; } }
    .mac-aih { margin-bottom: 4px; } #macQ { width: 100%; padding: 5px 7px; }
    .mac-find { align-items: flex-start; padding-top: 14vh; } .mac-find .dialog { width: min(520px, 94vw); } .mac-find .mac-in { margin-bottom: 8px; } .mac-fl { max-height: 50vh; overflow: auto; }
    .mac-fr { display: flex; gap: 10px; align-items: center; padding: 6px 8px; border-radius: 4px; cursor: pointer; } .mac-fr:hover { background: var(--panel2); } .mac-fr.on { background: var(--sel2); } .mac-fr kbd { color: var(--muted); font: inherit; font-size: 11px; }
    .mac-wide { width: min(680px, 95vw) !important; } .mac-rl { max-height: 56vh; overflow: auto; border: 1px solid var(--line); border-radius: 6px; margin-bottom: 12px; }
    .mac-rr { display: flex; gap: 9px; padding: 8px 10px; border-bottom: 1px solid var(--line); } .mac-rr > input { margin: 3px 0 0; flex: none; align-self: flex-start; } .mac-rb { flex: 1; min-width: 0; } .mac-rb small { color: var(--muted); display: block; }
    .mac-old { white-space: pre-wrap; margin: 2px 0 4px; } .mac-rb textarea { background: var(--bg); }
    .mac-ask { width: min(420px, 92vw); } .mac-in { width: 100%; margin: 0 0 14px; padding: 6px 8px !important; }
    @media (max-width: 760px) { .mac-dialog { height: 100dvh; } .mac-body { flex-direction: column; overflow: auto; } .mac-side { width: auto; } .mac-list { max-height: 30vh; flex: none; } .mac-main { overflow: visible; flex: none; } .mac-code { min-height: 240px; } }`;
  document.head.append(s);
  MENUS.splice(Math.max(0, MENUS.findIndex((m) => m[0] === "Ayuda")), 0, MAC_MENU);
  macMenu(); buildMenus();
  setInterval(() => { if (S.project && S.project !== MAC.proj && !MAC.run && !(MAC.el && (!MAC.el.hidden || !MAC.bar.hidden))) { MAC.proj = S.project; macLoad(); } }, 800);
})();
