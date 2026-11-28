"use strict";
// ---------- idiomas del programa ----------
// El programa está escrito en español; los demás idiomas son archivos aparte en la carpeta idiomas/ (junto a app/):
//   idiomas/en.json = { "_idioma": { "nombre": "English", "codigo": "en", ... }, "Guardar": "Save", ... }
// La clave es el texto en español tal como aparece en pantalla (sin espacios de más). Con {nombre} se marca una
// parte que cambia: "Borrado: «{nombre}»" sirve para "Borrado: «Eco»". Lo que no está en el archivo se ve en
// español. Este archivo se carga antes que los demás y traduce lo que aparece en pantalla (textos, títulos,
// marcadores de posición) y las preguntas (confirm, prompt, alert), sin tocar el código de la app.
// El idioma se elige por dispositivo (localStorage "mt_lang"); la primera vez se pregunta (en inglés).
// Lo que no se traduce nunca: lo marcado con translate="no", lo editable (textos del manga) y la documentación.
(function () {
  const KEY = "mt_lang";
  const SKIP = 'script, style, textarea, code, pre, [translate="no"], [contenteditable]:not([contenteditable="false"]), .docs-article';
  const ATTRS = ["title", "placeholder", "aria-label", "data-ph", "label"];
  const HAS_WORD = /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ¿¡]/;
  const I18N = (window.I18N = {
    code: "", info: null, dict: Object.create(null), pats: [], cache: new Map(), miss: new Map(), langs: null,
    tr, setLang, list, missing, applyAll,
  });
  let stored = "";
  try { stored = localStorage.getItem(KEY) || ""; } catch (_) { /* sin almacenamiento */ }

  function getJSON(url) {  // a propósito sincrónico: así la pantalla aparece ya traducida
    try {
      const r = new XMLHttpRequest();
      r.open("GET", url, false);
      r.send();
      if (r.status === 200) return JSON.parse(r.responseText);
    } catch (_) { /* sin servidor o archivo dañado */ }
    return null;
  }
  const norm = (s) => s.replace(/\s+/g, " ").trim();
  const reEsc = (s) => s.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
  function load(code) {
    I18N.code = code || "es";
    I18N.dict = Object.create(null); I18N.pkeys = Object.create(null); I18N.pats = []; I18N.cache.clear(); I18N.miss.clear(); I18N.info = null;
    if (I18N.code === "es") return true;
    const d = getJSON("/api/idioma/" + encodeURIComponent(I18N.code));
    if (!d) { I18N.code = "es"; return false; }
    I18N.info = d._idioma || { nombre: code, codigo: code };
    for (const [k, v] of Object.entries(d)) {
      if (k.startsWith("_") || typeof v !== "string" || !v) continue;
      const nk = norm(k);
      if (/\{\w+\}/.test(nk)) {
        const names = [];
        const src = reEsc(nk).replace(/\\?\{(\w+)\\?\}/g, (_, n) => { names.push(n); return /^n\d*$/.test(n) ? "(\\d+(?:[.,]\\d+)*)" : "(.+?)"; });  // {n}: solo números
        I18N.pats.push({ re: new RegExp("^" + src + "$"), names, to: v });
        I18N.pkeys[nk] = v;
      } else I18N.dict[nk] = v;
    }
    I18N.pats.sort((a, b) => b.re.source.length - a.re.source.length);  // las más largas (más precisas) primero
    document.documentElement.lang = I18N.code;
    return true;
  }
  let DEPTH = 0;  // traducir lo que cambia dentro de una frase (sin dar vueltas para siempre)
  // la frase entera (o con partes que cambian: {nombre}); null si no está
  function core(n) {
    const hit = I18N.dict[n];
    if (hit !== undefined) return hit;
    for (const p of I18N.pats) {
      const m = n.match(p.re);
      if (!m) continue;
      return p.to.replace(/\{(\w+)\}/g, (all, name) => {
        const i = p.names.indexOf(name);
        if (i < 0) return all;
        const v = norm(m[i + 1]);
        // lo que cambia también se traduce si es un texto conocido («Eco», «la capa», «el grupo «X»»)
        if (I18N.dict[v] !== undefined) return I18N.dict[v];
        if (DEPTH >= 2 || !HAS_WORD.test(v)) return m[i + 1];
        DEPTH++;
        try { return find(v, false) ?? m[i + 1]; } finally { DEPTH--; }
      });
    }
    return null;
  }
    // la frase; si no está: por partes («Pincel — Pinta…», «activa · 9 trazos») y sin el atajo final «(B)»
  function find(n, rec) {
    let out = core(n);
    if (out !== null) return out;
    const parts = n.split(/( — | · | – )/);
    if (parts.length > 1) {
      let changed = false;
      const res = parts.map((x, i) => {
        if (i % 2 || !HAS_WORD.test(x)) return x;
        const t = find(x.trim(), rec);
        if (t === null) return x;
        changed = true; return t;
      });
      return changed ? res.join("") : null;
    }
    // «No se pudo guardar: (motivo)»: la primera parte, y el motivo si es un texto conocido
    const c = n.match(/^([^:]{3,80}):\s+(.+)$/);
    if (c) {
      const head = core(c[1] + ":") ?? core(c[1]);
      if (head !== null) {
        const rest = find(c[2], rec) ?? c[2];
        return (head.endsWith(":") ? head : head + ":") + " " + rest;
      }
    }
    const h = n.match(/^(.*?\S)\s*(\([^()]{1,16}\)|…)$/);  // «Guardar (Ctrl+S)», «Abrir…»
    if (h) {
      const t = core(h[1]);
      if (t !== null) {
        const tail = h[2] === "…" ? "…" : "(" + (core(h[2].slice(1, -1)) ?? h[2].slice(1, -1)) + ")";
        return t + (h[2] === "…" ? "" : " ") + tail;
      }
    }
    // con números: «10 globos borrados» = «{n} globos borrados» (varios: {n}, {n2}, {n3}…)
    const nums = [];
    const gen = n.replace(/\d+(?:[.,]\d+)*/g, (d) => { nums.push(d); return nums.length === 1 ? "{n}" : `{n${nums.length}}`; });
    if (nums.length) {
      const to = I18N.pkeys[gen];
      if (to !== undefined) return to.replace(/\{n(\d*)\}/g, (_, i) => nums[(+i || 1) - 1] ?? "");
    }
    if (rec && I18N.miss.size < 5000) { const k = nums.length ? gen : n; I18N.miss.set(k, (I18N.miss.get(k) || 0) + 1); }
    return null;
  }
  // traduce un texto; si no está, lo devuelve igual (y lo anota en «faltantes»)
  function tr(s) {
    if (I18N.code === "es" || typeof s !== "string" || !s) return s;
    const n = norm(s);
    if (!n || !HAS_WORD.test(n)) return s;
    let out = I18N.cache.get(n);
    if (out === undefined) { out = find(n, true); I18N.cache.set(n, out); }
    if (out === null) return s;
    const lead = s.match(/^\s*/)[0], trail = s.match(/\s*$/)[0];
    return lead + out + trail;
  }

  // ---------- en pantalla ----------
  const ORIG = new WeakMap();   // nodo de texto -> su texto en español
  const DONE = new WeakMap();   // nodo de texto -> lo que se escribió (para no volver a traducir lo traducido)
  const AORIG = new WeakMap();  // elemento -> { atributo: español }
  let busy = false;
  const skipped = (el) => !!(el && el.closest && el.closest(SKIP));
  function doText(t) {
    if (skipped(t.parentElement)) return;
    if (DONE.get(t) !== t.data) ORIG.set(t, t.data);  // la app escribió un texto nuevo (en español)
    const es = ORIG.get(t);
    if (es === undefined) return;
    const out = tr(es);
    if (out !== t.data) t.data = out;
    DONE.set(t, t.data);
  }
  function doAttrs(el) {
    if (skipped(el)) return;
    let o = AORIG.get(el);
    for (const a of ATTRS) {
      if (!el.hasAttribute(a)) continue;
      const cur = el.getAttribute(a);
      o ||= {};
      if (!o[a] || (o[a].done !== cur)) o[a] = { es: cur, done: null };
      const out = tr(o[a].es);
      if (out !== cur) el.setAttribute(a, out);
      o[a].done = out;
    }
    if (o) AORIG.set(el, o);
  }
  function walk(root) {
    if (I18N.code === "es" && !ORIG_USED) return;
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) { if (skipped(root)) return; doAttrs(root); }
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeType === 1 && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    let n;
    while ((n = w.nextNode())) n.nodeType === 3 ? doText(n) : doAttrs(n);
  }
  let ORIG_USED = false;  // se tradujo algo alguna vez (al volver a español hay que deshacer)
  function applyAll() {
    busy = true;
    try { walk(document.documentElement); } finally { busy = false; }
  }
  const mo = new MutationObserver((list) => {
    if (busy || (I18N.code === "es" && !ORIG_USED)) return;
    busy = true;
    try {
      for (const m of list) {
        if (m.type === "childList") m.addedNodes.forEach(walk);
        else if (m.type === "characterData") doText(m.target);
        else if (m.type === "attributes") doAttrs(m.target);
      }
    } finally { busy = false; }
  });
  function start() {
    mo.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    if (I18N.code !== "es") { ORIG_USED = true; applyAll(); }
  }

  // preguntas del navegador
  const _alert = window.alert.bind(window), _confirm = window.confirm.bind(window), _prompt = window.prompt.bind(window);
  window.alert = (m) => _alert(tr(String(m ?? "")));
  window.confirm = (m) => _confirm(tr(String(m ?? "")));
  window.prompt = (m, d) => _prompt(tr(String(m ?? "")), d);

  // ---------- elegir idioma ----------
  function list() {
    if (!I18N.langs) {
      const r = getJSON("/api/idiomas");
      I18N.langs = (r && r.idiomas) || [{ codigo: "es", nombre: "Español", nombre_en: "Spanish" }];
    }
    return I18N.langs;
  }
  function setLang(code, opts = {}) {
    try { localStorage.setItem(KEY, code); } catch (_) { /* nada */ }
    load(code);
    if (I18N.code !== "es") ORIG_USED = true;
    applyAll();
    if (opts.reload) location.reload();
  }
  // textos vistos en pantalla que no están en el archivo del idioma (para completarlo)
  function missing() { return [...I18N.miss.keys()].sort((a, b) => a.localeCompare(b, "es")); }

  function css() {
    if (document.getElementById("i18nCss")) return;
    const st = document.createElement("style");
    st.id = "i18nCss";
    st.textContent = `.i18n-back{position:fixed;inset:0;z-index:1000;background:#0009;display:flex;align-items:center;justify-content:center}
.i18n-box{background:#2b2b2e;border:1px solid #4a4a50;border-radius:8px;padding:18px 20px;min-width:300px;max-width:min(460px,92vw);max-height:86vh;overflow:auto;color:#e6e6ea;font:14px "Segoe UI",system-ui,sans-serif;box-shadow:0 12px 40px #000a}
.i18n-box h2{margin:0 0 4px;font-size:18px;font-weight:600}.i18n-box p{margin:0 0 12px;color:#a8a8b0;font-size:12.5px}
.i18n-list{display:flex;flex-direction:column;gap:6px}
.i18n-list button{display:flex;justify-content:space-between;gap:14px;align-items:center;text-align:left;padding:9px 12px;border-radius:6px;border:1px solid #44444a;background:#333338;color:#eee;font-size:14px;cursor:pointer}
.i18n-list button:hover,.i18n-list button.on{border-color:#5aa9e6;background:#2a4f8f66}.i18n-list small{color:#9a9aa2}
.i18n-row{display:flex;gap:8px;justify-content:flex-end;margin-top:12px}.i18n-row button{padding:6px 12px}
.i18n-miss{width:100%;height:240px;margin-top:8px;font:12px Consolas,monospace;background:#1e1e20;color:#ddd;border:1px solid #44444a;border-radius:4px}`;
    document.head.appendChild(st);
  }
  // la primera vez (y desde el menú): lista de idiomas. Va en inglés para que todos la entiendan.
  function picker(first) {
    css();
    document.querySelector(".i18n-back")?.remove();
    const langs = list();
    let pre = I18N.code;
    if (first) {
      const nav = (navigator.languages || [navigator.language || "en"]).map((x) => String(x).toLowerCase());
      pre = (nav.map((n) => langs.find((l) => l.codigo === n || n.startsWith(l.codigo + "-"))).find(Boolean) || { codigo: "en" }).codigo;
    }
    const back = document.createElement("div");
    back.className = "i18n-back";
    back.setAttribute("translate", "no");
    back.innerHTML = `<div class="i18n-box" role="dialog" aria-label="Language">
      <h2>${first ? "Welcome · Bienvenido" : "Language · Idioma"}</h2>
      <p>Choose the language of the program. You can change it later in View → Language.<br>
      It is saved on this device.</p>
      <div class="i18n-list">${langs.map((l) => `<button type="button" data-c="${l.codigo}" class="${l.codigo === pre ? "on" : ""}">
        <span>${esc(l.nombre)}</span><small>${esc(l.nombre_en && l.nombre_en !== l.nombre ? l.nombre_en : l.codigo)}${l.completo != null ? ` · ${l.completo}%` : ""}</small></button>`).join("")}</div>
      ${first ? "" : `<div class="i18n-row"><button type="button" data-x="1">Cancel</button></div>`}</div>`;
    document.body.appendChild(back);
    back.onclick = (e) => {
      const b = e.target.closest("[data-c]");
      if (b) { back.remove(); setLang(b.dataset.c, { reload: !first && b.dataset.c !== I18N.code }); return; }
      if (e.target.closest("[data-x]") || (!first && e.target === back)) back.remove();
    };
  }
  // textos sin traducir: para quien completa un idioma
  function reviewDialog() {
    css();
    const miss = missing();
    const back = document.createElement("div");
    back.className = "i18n-back";
    back.setAttribute("translate", "no");
    const name = (I18N.info && I18N.info.nombre) || I18N.code;
    const json = JSON.stringify(Object.fromEntries(miss.map((m) => [m, ""])), null, 2);
    back.innerHTML = `<div class="i18n-box" role="dialog" style="max-width:min(640px,94vw)">
      <h2>Language review · Revisar idioma</h2>
      <p>${I18N.code === "es"
        ? "The program is in Spanish (the base language): there is nothing to translate. Choose another language first."
        : `${miss.length} texts seen on screen are not in <b>idiomas/${esc(I18N.code)}.json</b> (${esc(name)}). Copy them, add the translation after each colon and paste them into the file. Open more windows and menus to collect more.`}</p>
      ${I18N.code === "es" ? "" : `<textarea class="i18n-miss" readonly></textarea>`}
      <div class="i18n-row">${I18N.code === "es" ? "" : `<button type="button" data-a="copy">Copy</button>`}<button type="button" data-a="close">Close</button></div></div>`;
    document.body.appendChild(back);
    const ta = back.querySelector("textarea");
    if (ta) ta.value = json;
    back.onclick = async (e) => {
      const a = e.target.closest("[data-a]");
      if (e.target === back || (a && a.dataset.a === "close")) return back.remove();
      if (a && a.dataset.a === "copy") {
        try { await navigator.clipboard.writeText(json); a.textContent = "Copied ✓"; }
        catch (_) { ta.select(); document.execCommand("copy"); a.textContent = "Copied ✓"; }
      }
    };
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  I18N.picker = () => picker(false);
  // el texto en español de un elemento (aunque se vea traducido): para claves que no dependan del idioma
  I18N.esText = (el) => {
    if (!el) return "";
    if (el.nodeType === 3) return ORIG.get(el) ?? el.data;
    let out = "";
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) out += ORIG.get(n) ?? n.data;
    return out;
  };
  I18N.review = reviewDialog;

  load(stored || "es");
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => { start(); if (!stored) picker(true); });
  else { start(); if (!stored) picker(true); }
})();
