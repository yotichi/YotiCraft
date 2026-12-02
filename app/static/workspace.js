"use strict";
// ---------- espacio de trabajo: perfiles de cómo está distribuida la pantalla ----------
// Cada persona (el nombre que eligió al entrar) tiene perfiles guardados en el programa (los ve en el PC y en
// la tablet); cada dispositivo recuerda cuál usa. Un perfil guarda:
//   hidden: elementos ocultos ·  order: el orden de cada barra (y lo que se pasó de una barra a otra)
//   panels: cada panel acoplado (izquierda / derecha, ancho) o flotante (posición y tamaño)
// «Ver → Editar espacio de trabajo» (Ctrl+Alt+E): arrastra botones y bloques entre barras, clic para ocultar o
// mostrar, y cada panel tiene botones para flotar, cambiar de lado u ocultarse.
// Si algo queda mal: «Restablecer» en la barra de edición, o abrir la app con ?espacio=original.

const WS = {
  profiles: [], active: "", user: null, edit: false, saveT: 0, drag: null,
  skip: new URLSearchParams(location.search).get("espacio") === "original",
  homes: new Map(),   // panel -> comentario que marca su lugar original
  boxes: {},          // nombre -> barra
  ready: false,
};
const WS_BOXES = { menubar: ".menubar", optbar: ".optbar", traduccion: ".tr-opts", toolbox: "#toolbox", statusbar: ".statusbar", capas: ".layer-foot" };
const WS_BOX_NAME = { menubar: "Barra de menús", optbar: "Barra de opciones", traduccion: "Traducción", toolbox: "Herramientas", statusbar: "Barra de estado", capas: "Botones de capas" };
const WS_PANELS = { toolbox: "#toolbox", pages: "#pagesPanel", props: "#propsPanel", layers: "#layersPanel" };
const WS_PANEL_NAME = { toolbox: "Herramientas", pages: "Páginas", props: "Propiedades", layers: "Capas e historial" };
const WS_LOCKED = new Set(["menus", "btnMenu"]);  // el menú no se oculta: ahí está «Editar espacio de trabajo»
const WS_SYS = new Set(["btnMenu", "btnTr"]);      // botones del modo tablet/teléfono: no se editan
const wsNewProfile = (name) => ({ id: "w" + Math.random().toString(36).slice(2, 10), name, hidden: [], order: {}, panels: {}, props: {} });
const wsProf = () => WS.profiles.find((p) => p.id === WS.active) || null;

// ---------- elementos: cada hijo directo de cada barra tiene un id estable ----------
function wsId(el, box, i) {
  if (el.dataset.wsId) return el.dataset.wsId;
  let id = el.id || (el.dataset.tool ? "tool:" + el.dataset.tool : "");
  if (!id) {
    const inner = el.querySelector("input[id], select[id], button[id]");
    if (el.tagName === "LABEL" && inner) id = "lbl:" + inner.id;
    else if (el.classList.contains("tr-langs")) id = "idiomas";
    else if (el.classList.contains("swatches")) id = "colores";
    else if (el.classList.contains("logo")) id = "logo";
    else id = `${box}:${(el.className || el.tagName).toString().split(" ")[0]}:${i}`;
  }
  el.dataset.wsId = id;
  return id;
}
function wsLabel(el) {
  const id = el.dataset.wsId || "";
  if (el.classList.contains("spacer")) return "Espacio flexible";
  if (/sep/.test(el.className)) return "Separador";
  if (id === "logo") return "Logo";
  if (id === "menus") return "Menús";
  if (id === "idiomas") return "Idiomas (origen → destino)";
  if (id === "colores") return "Colores (principal y fondo)";
  if (id === "toolOpts") return "Opciones de la herramienta";
  if (id === "optTool") return "Nombre de la herramienta";
  if (id === "trHome") return "Bloque de traducción";
  if (id === "projHome") return "Capítulo abierto";
  if (id === "docTitle") return "Título";
  if (id === "who") return "Personas conectadas";
  if (id === "stMsg") return "Mensajes";
  let t = (el.getAttribute("title") || el.getAttribute("aria-label") || el.textContent || "").trim();
  t = t.split(/ — |\s\(|: /)[0].replace(/\s+/g, " ");
  return (t || id).slice(0, 48);
}
function wsTag() {  // marca las barras y sus elementos (se vuelve a llamar cuando una barra se rearma)
  for (const [name, sel] of Object.entries(WS_BOXES)) {
    const box = document.querySelector(sel);
    if (!box) continue;
    WS.boxes[name] = box;
    box.dataset.wsBox = name;
    [...box.children].forEach((el, i) => {
      if (el.classList.contains("ws-ui") || el.dataset.wsHome) return;
      wsId(el, name, i);
      el.dataset.wsHome = name;
      el.dataset.wsI = String(i);
      if (WS_SYS.has(el.dataset.wsId)) el.classList.add("ws-sys");
    });
  }
}
const wsItems = () => [...document.querySelectorAll("[data-ws-home]")];
const wsItem = (id) => document.querySelector(`[data-ws-id="${CSS.escape(id)}"]`);

// la barra de herramientas se rearma (complementos, perfil de teclas): sus botones nuevos vuelven a su lugar
function wsAfterToolbox() {
  const box = $("#toolbox");
  // botones de herramientas que habían quedado en otra barra: el rearmado hizo unos nuevos
  document.querySelectorAll(".tool[data-tool]").forEach((el) => { if (!box.contains(el)) el.remove(); });
  [...box.children].forEach((el) => { if (el.dataset.wsHome === "toolbox" && !el.dataset.wsForeign) { delete el.dataset.wsHome; delete el.dataset.wsId; } });
  wsTag();
  if (WS.ready) wsApply();
}

// ---------- aplicar un perfil ----------
function wsResetLayout() {  // todo a su lugar original
  for (const [name, box] of Object.entries(WS.boxes)) {
    wsItems().filter((el) => el.dataset.wsHome === name)
      .sort((a, b) => +a.dataset.wsI - +b.dataset.wsI).forEach((el) => box.appendChild(el));
  }
  wsItems().forEach((el) => { delete el.dataset.wsForeign; el.classList.remove("ws-hidden"); });
  for (const key of Object.keys(WS_PANELS)) wsDockHome(key);
}
function wsApply() {
  if (!WS.ready) return;
  wsResetLayout();
  const P = wsProf();
  if (!P || WS.skip) { if (!compact()) wsZonesApply(null); wsSides(null); wsPropsApply(); wsAfterApply(); return; }
  // orden de las barras (y lo que se movió de una a otra)
  for (const [name, ids] of Object.entries(P.order || {})) {
    const box = WS.boxes[name];
    if (!box || !Array.isArray(ids)) continue;
    for (const id of ids) {
      const el = wsItem(id);
      if (el && !el.classList.contains("ws-sys")) box.appendChild(el);
    }
  }
  wsItems().forEach((el) => {
    const now = el.parentElement && el.parentElement.dataset.wsBox;
    if (now && now !== el.dataset.wsHome) el.dataset.wsForeign = ""; else delete el.dataset.wsForeign;
  });
  // ocultos
  for (const id of P.hidden || []) {
    if (WS_LOCKED.has(id)) continue;
    const el = id.startsWith("panel:") ? wsPanelEl(id.slice(6)) : wsItem(id);
    if (el) el.classList.add("ws-hidden");
  }
  // paneles: flotantes o acoplados a un lado (en pantallas chicas los paneles son hojas: se dejan como están)
  if (!compact()) {
    wsZonesApply(P);
    for (const key of Object.keys(WS_PANELS)) {
      const cfg = (P.panels || {})[key] || {};
      if (cfg.mode === "float") wsFloat(key, cfg);
    }
    wsSides(P);
  } else wsSides(null);
  wsPropsApply();
  wsAfterApply();
}
function wsAfterApply() {
  // el bloque de panel acoplado queda vacío si sus dos secciones flotan
  // (y entonces la pestaña del borde que lo abre tampoco tiene sentido)
  const vis = (col) => [...col.children].filter((x) => x.matches(".panel, .pages-panel") && !x.classList.contains("ws-hidden") && !x.classList.contains("hidden"));
  const dock = $("#dock"), dl = $("#dockL");
  const empty = !vis(dock).length;
  dock.classList.toggle("ws-empty", empty);
  $("#edgeRight").classList.toggle("ws-empty", empty || !dock.querySelector("#propsPanel, #layersPanel"));
  if (dl) {
    dl.classList.toggle("ws-empty", !vis(dl).length);
    dl.classList.toggle("ws-narrow", vis(dl).length === 1 && vis(dl)[0].id === "pagesPanel");
  }
  for (const col of [dock, dl]) if (col) {  // el último panel de cada columna ocupa lo que queda
    const v = vis(col);
    [...col.children].forEach((x) => x.classList.toggle("ws-last", x === v[v.length - 1]));
  }
  wsSplits();
  const pg = $("#pagesPanel");
  $("#edgeLeft").classList.toggle("ws-empty", !!pg.closest(".ws-float") || pg.classList.contains("ws-hidden"));
  if (typeof fitTrBar === "function") fitTrBar();
  setTimeout(() => { if (typeof applyView === "function") applyView(); }, 0);
  if (WS.edit) wsEditDecorate();
}
// lados y anchos de los paneles acoplados (con «order» de flexbox; en pantallas chicas lo maneja el CSS)
function wsSides(P) {
  const tb = $("#toolbox"), pg = $("#pagesPanel"), dk = $("#dock"), el = $("#edgeLeft"), er = $("#edgeRight"), doc = document.querySelector(".docarea");
  const dl = $("#dockL");
  if (dl) { dl.style.order = 25; dl.style.width = (P && ((P.panels || {}).dockL || {}).w) ? P.panels.dockL.w + "px" : ""; }
  const all = [tb, pg, dk, el, er, doc];
  if (compact()) {  // tablet/celular: el orden y los anchos los pone el CSS de pantallas chicas (herramientas abajo, hoja de paneles)
    for (const x of [...all, dl]) if (x) { x.style.order = ""; x.style.width = ""; }
    return;
  }
  if (!P) P = { panels: {} };  // sin perfil: el orden original (también ordena la columna izquierda nueva)
  const side = (k, def) => (((P.panels || {})[k] || {}).side || def);
  const s = { toolbox: side("toolbox", "left"), pages: side("pages", "left"), dock: side("dock", "right") };
  const L = { toolbox: 10, pages: 20, dock: 30 }, R = { dock: 60, pages: 70, toolbox: 80 };
  tb.style.order = s.toolbox === "left" ? L.toolbox : R.toolbox;
  pg.style.order = pg.parentElement && pg.parentElement.classList.contains("work") ? (s.pages === "left" ? L.pages : R.pages) : "";
  dk.style.order = s.dock === "left" ? L.dock : R.dock;
  el.style.order = s.pages === "left" ? L.pages + 1 : R.pages - 1;
  er.style.order = s.dock === "left" ? L.dock + 1 : R.dock - 1;
  doc.style.order = 50;
  for (const [k, x] of [["toolbox", tb], ["pages", pg], ["dock", dk]]) {
    x.classList.toggle("ws-right", s[k] === "right"); x.classList.toggle("ws-left", s[k] === "left");
  }
  const w = (k) => ((P.panels || {})[k] || {}).w;
  pg.style.width = w("pages") && pg.parentElement.classList.contains("work") ? w("pages") + "px" : "";
  dk.style.width = w("dock") ? w("dock") + "px" : "";
}
function wsPanelEl(key) { return key === "dock" ? $("#dock") : document.querySelector(WS_PANELS[key]); }

// ---------- alto de los paneles de una columna: barra divisoria entre uno y otro (siempre, no solo editando) ----------
const wsKeyOf = (el) => Object.keys(WS_PANELS).find((k) => wsPanelEl(k) === el);
function wsSplits() {
  document.querySelectorAll(".ws-split").forEach((x) => x.remove());
  const P = wsProf(), cfg = (k) => (((P || {}).panels || {})[k] || {});
  for (const k of WS_ZONED) {  // primero, cada panel con el alto guardado (o el de siempre)
    const el = wsPanelEl(k), col = el && el.parentElement;
    const inCol = col && (col.id === "dock" || col.id === "dockL") && !compact();
    const h = cfg(k).h;
    if (inCol && h && !el.classList.contains("ws-last")) { el.style.flex = `0 0 ${h}px`; el.style.maxHeight = "none"; }
    else { el.style.flex = ""; el.style.maxHeight = ""; }
  }
  if (compact()) return;
  for (const col of [$("#dock"), $("#dockL")]) {
    if (!col) continue;
    const v = [...col.children].filter((x) => x.matches(".panel, .pages-panel") && !x.classList.contains("ws-hidden") && !x.classList.contains("hidden"));
    for (let i = 0; i < v.length - 1; i++) {
      const sp = document.createElement("div");
      sp.className = "ws-split ws-ui";
      sp.title = "Arrastra para cambiar el alto de los paneles · doble clic: volver al alto de siempre";
      col.insertBefore(sp, v[i + 1]);
      wsSplitDrag(sp, v[i], v[i + 1]);
    }
  }
}
function wsSplitDrag(sp, a, b) {
  const MIN = 70;
  sp.addEventListener("pointerdown", (e) => {
    e.preventDefault(); e.stopPropagation();
    sp.setPointerCapture(e.pointerId);
    sp.classList.add("on");
    const ha = a.getBoundingClientRect().height, hb = b.getBoundingClientRect().height, y0 = e.clientY;
    const bLast = b.classList.contains("ws-last");
    let na = ha, nb = hb;
    const mv = (ev) => {
      na = Math.max(MIN, Math.min(ha + hb - MIN, ha + ev.clientY - y0)); nb = ha + hb - na;
      a.style.flex = `0 0 ${na}px`; a.style.maxHeight = "none";
      if (!bLast) { b.style.flex = `0 0 ${nb}px`; b.style.maxHeight = "none"; }
    };
    const up = () => {
      sp.removeEventListener("pointermove", mv); sp.removeEventListener("pointerup", up); sp.removeEventListener("pointercancel", up);
      sp.classList.remove("on");
      const P = wsEnsureProfile();
      P.panels ||= {};
      const ka = wsKeyOf(a), kb = wsKeyOf(b);
      P.panels[ka] = { ...(P.panels[ka] || {}), h: Math.round(na) };
      if (!bLast) P.panels[kb] = { ...(P.panels[kb] || {}), h: Math.round(nb) };
      wsSave();
      if (WS.edit) wsBarDraw();
      setTimeout(() => { if (typeof applyView === "function") applyView(); }, 0);
    };
    sp.addEventListener("pointermove", mv); sp.addEventListener("pointerup", up); sp.addEventListener("pointercancel", up);
  });
  sp.addEventListener("dblclick", () => {
    const P = wsProf();
    if (!P || !P.panels) return;
    for (const k of [wsKeyOf(a), wsKeyOf(b)]) if (P.panels[k]) delete P.panels[k].h;
    wsSave(); wsSplits();
  });
}

// ---------- zonas acopladas: columna izquierda (#dockL) y derecha (#dock); cada panel va arriba o abajo ----------
const WS_ZONED = ["pages", "props", "layers"];
const WS_ZONE_DEF = { pages: ["L", 0], props: ["R", 0], layers: ["R", 1] };
const wsZoneCol = (z) => (z === "L" ? $("#dockL") : $("#dock"));
function wsZoneOf(P, key) {
  const c = ((P && P.panels) || {})[key] || {};
  if (c.zone) return c.zone;
  if (key === "pages" && c.side === "right") return "R";  // perfiles de antes: «Lado» del panel de páginas
  return WS_ZONE_DEF[key][0];
}
function wsZonesApply(P) {
  if (!$("#dockL")) return;
  for (const z of ["L", "R"]) {
    const col = wsZoneCol(z);
    const keys = WS_ZONED.filter((k) => wsZoneOf(P, k) === z)
      .sort((a, b) => ((((P || {}).panels || {})[a] || {}).pos ?? WS_ZONE_DEF[a][1]) - ((((P || {}).panels || {})[b] || {}).pos ?? WS_ZONE_DEF[b][1]));
    const grip = col.querySelector(":scope > .ws-wgrip");
    for (const k of keys) col.insertBefore(wsPanelEl(k), grip || null);
  }
}
function wsMoveToZone(key, zone, at) {
  const P = wsEnsureProfile();
  P.panels ||= {};
  const list = WS_ZONED.filter((k) => k !== key && wsZoneOf(P, k) === zone)
    .sort((a, b) => ((P.panels[a] || {}).pos ?? WS_ZONE_DEF[a][1]) - ((P.panels[b] || {}).pos ?? WS_ZONE_DEF[b][1]));
  list.splice(Math.max(0, Math.min(at, list.length)), 0, key);
  list.forEach((k, i) => (P.panels[k] = { ...(P.panels[k] || {}), zone, pos: i }));
  P.panels[key].mode = "dock";
  wsSave(); wsApply(); wsBarDraw();
}
function wsZoneDrag(handle, key) {
  handle.addEventListener("pointerdown", (e) => {
    if (compact()) { toast("En pantallas chicas los paneles son hojas: las zonas se usan con la pantalla ancha.", true); return; }
    e.preventDefault(); e.stopPropagation();
    handle.setPointerCapture(e.pointerId);
    const me = wsPanelEl(key);
    const ghost = document.createElement("div"); ghost.className = "ws-ghost ws-ui"; ghost.textContent = "Panel: " + WS_PANEL_NAME[key];
    const line = document.createElement("div"); line.className = "ws-drop ws-ui";
    const zoneBox = document.createElement("div"); zoneBox.className = "ws-zonehint ws-ui";
    document.body.append(ghost, line, zoneBox);
    let drop = null;
    const work = document.querySelector(".work").getBoundingClientRect();
    const mv = (ev) => {
      ghost.style.left = ev.clientX + 12 + "px"; ghost.style.top = ev.clientY + 10 + "px";
      const doc = document.querySelector(".docarea").getBoundingClientRect();
      const zone = ev.clientX < doc.left + doc.width / 2 ? "L" : "R";
      const col = wsZoneCol(zone);
      const panels = [...col.children].filter((x) => x.matches(".panel, .pages-panel") && x !== me && x.offsetParent);
      let at = panels.length;
      for (let i = 0; i < panels.length; i++) { const r = panels[i].getBoundingClientRect(); if (ev.clientY < r.top + r.height / 2) { at = i; break; } }
      const cr = col.offsetParent ? col.getBoundingClientRect() : null;
      const x = cr ? cr.left : zone === "L" ? doc.left : doc.right - 240, w = cr ? cr.width : 240;
      Object.assign(zoneBox.style, { left: x + "px", top: work.top + "px", width: w + "px", height: work.height + "px", display: "block" });
      const y = !panels.length ? work.top + work.height / 2 : at < panels.length ? panels[at].getBoundingClientRect().top : panels[panels.length - 1].getBoundingClientRect().bottom;
      Object.assign(line.style, { left: x + "px", top: y - 2 + "px", width: w + "px", height: "4px", display: "block" });
      // posición entre todos los paneles de esa zona (también los ocultos), para guardarla
      const P = wsProf() || {};
      const all = WS_ZONED.filter((k) => k !== key && wsZoneOf(P, k) === zone)
        .sort((a, b) => (((P.panels || {})[a] || {}).pos ?? WS_ZONE_DEF[a][1]) - (((P.panels || {})[b] || {}).pos ?? WS_ZONE_DEF[b][1]));
      const ref = panels[at];
      const idx = ref ? all.indexOf(Object.keys(WS_PANELS).find((k) => wsPanelEl(k) === ref)) : all.length;
      drop = { zone, at: idx < 0 ? all.length : idx };
    };
    const up = () => {
      handle.removeEventListener("pointermove", mv); handle.removeEventListener("pointerup", up); handle.removeEventListener("pointercancel", up);
      ghost.remove(); line.remove(); zoneBox.remove();
      if (drop) wsMoveToZone(key, drop.zone, drop.at);
    };
    handle.addEventListener("pointermove", mv); handle.addEventListener("pointerup", up); handle.addEventListener("pointercancel", up);
  });
}

// ---------- paneles flotantes ----------
function wsDockHome(key) {
  const el = document.querySelector(WS_PANELS[key]);
  if (!el) return;
  const home = WS.homes.get(key);
  const win = el.closest(".ws-float");
  if (home && home.parentNode && (win || el.previousSibling !== home)) home.parentNode.insertBefore(el, home.nextSibling);
  if (win) win.remove();
  el.classList.remove("ws-hidden");
}
function wsFloat(key, cfg) {
  const el = document.querySelector(WS_PANELS[key]);
  if (!el) return;
  const win = document.createElement("div");
  win.className = "ws-float ws-ui";
  win.dataset.panel = key;
  win.innerHTML = `<div class="ws-fhead"><span class="ws-ftitle">${esc(WS_PANEL_NAME[key])}</span>
    <button type="button" class="ws-fbtn" data-act="dock" title="Acoplar a su lugar">⇲</button>
    <button type="button" class="ws-fbtn" data-act="hide" title="Ocultar (vuelve desde «Editar espacio de trabajo → Ocultos»)">✕</button></div>
    <div class="ws-fbody"></div><div class="ws-fresize" title="Arrastra para cambiar el tamaño"></div>`;
  win.querySelector(".ws-fbody").appendChild(el);
  document.body.appendChild(win);
  const def = { toolbox: [70, 120, 64, 420], pages: [110, 120, 190, 520], props: [innerWidth - 360, 110, 320, 420], layers: [innerWidth - 360, 540, 320, 320] }[key];
  const g = { x: cfg.x ?? def[0], y: cfg.y ?? def[1], w: cfg.w ?? def[2], h: cfg.h ?? def[3] };
  wsPlace(win, g);
  if (el.classList.contains("ws-hidden")) { win.classList.add("ws-hidden"); el.classList.remove("ws-hidden"); }
  const head = win.querySelector(".ws-fhead");
  head.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".ws-fbtn")) return;
    e.preventDefault();
    const r = win.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    head.setPointerCapture(e.pointerId);
    const mv = (ev) => wsPlace(win, { x: ev.clientX - dx, y: ev.clientY - dy, w: r.width, h: r.height });
    const up = () => { head.removeEventListener("pointermove", mv); head.removeEventListener("pointerup", up); head.removeEventListener("pointercancel", up); wsKeepGeom(key, win); };
    head.addEventListener("pointermove", mv); head.addEventListener("pointerup", up); head.addEventListener("pointercancel", up);
  });
  const rs = win.querySelector(".ws-fresize");
  rs.addEventListener("pointerdown", (e) => {
    e.preventDefault(); e.stopPropagation();
    const r = win.getBoundingClientRect();
    rs.setPointerCapture(e.pointerId);
    const mv = (ev) => wsPlace(win, { x: r.left, y: r.top, w: r.width + ev.clientX - e.clientX, h: r.height + ev.clientY - e.clientY });
    const up = () => { rs.removeEventListener("pointermove", mv); rs.removeEventListener("pointerup", up); rs.removeEventListener("pointercancel", up); wsKeepGeom(key, win); };
    rs.addEventListener("pointermove", mv); rs.addEventListener("pointerup", up); rs.addEventListener("pointercancel", up);
  });
  win.querySelector('[data-act="dock"]').onclick = () => wsSetPanel(key, { mode: "dock" });
  win.querySelector('[data-act="hide"]').onclick = () => wsToggleHidden("panel:" + key, true);
}
function wsPlace(win, g) {
  const minW = win.dataset.panel === "toolbox" ? 52 : 150;
  const w = Math.max(minW, Math.min(g.w, innerWidth - 16)), h = Math.max(120, Math.min(g.h, innerHeight - 16));
  const x = Math.max(0, Math.min(g.x, innerWidth - 60)), y = Math.max(0, Math.min(g.y, innerHeight - 40));
  Object.assign(win.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px" });
}
function wsKeepGeom(key, win) {
  const P = wsProf();
  if (!P) return;
  const r = win.getBoundingClientRect();
  P.panels ||= {};
  P.panels[key] = { ...(P.panels[key] || {}), mode: "float", x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
  wsSave();
  setTimeout(() => { if (typeof applyView === "function") applyView(); }, 0);
}
window.addEventListener("resize", () => document.querySelectorAll(".ws-float").forEach((w) => {
  const r = w.getBoundingClientRect(); wsPlace(w, { x: r.left, y: r.top, w: r.width, h: r.height });
}));

// ---------- cambios (siempre sobre el perfil activo; se guardan solos) ----------
function wsEnsureProfile() {
  if (wsProf()) return wsProf();
  const p = wsNewProfile("Mi espacio");
  WS.profiles.push(p); wsSetActive(p.id);
  return p;
}
function wsSetPanel(key, patch) {
  const P = wsEnsureProfile();
  P.panels ||= {};
  P.panels[key] = { ...(P.panels[key] || {}), ...patch };
  wsSave(); wsApply();
}
function wsToggleHidden(id, force) {
  if (WS_LOCKED.has(id)) { toast("Este elemento no se oculta: ahí está «Editar espacio de trabajo».", true); return; }
  const P = wsEnsureProfile();
  const set = new Set(P.hidden || []);
  const hide = force ?? !set.has(id);
  if (hide) set.add(id); else set.delete(id);
  P.hidden = [...set];
  wsSave(); wsApply();
  if (hide && !WS.edit) toast("Oculto. Se vuelve a mostrar en Ver → Editar espacio de trabajo → Ocultos.", false, 4000);
}
function wsRecordOrder(...names) {
  const P = wsEnsureProfile();
  P.order ||= {};
  for (const n of names) {
    const box = WS.boxes[n];
    if (box) P.order[n] = [...box.children].filter((c) => c.dataset.wsId && !c.classList.contains("ws-sys")).map((c) => c.dataset.wsId);
  }
  wsSave();
}

// ---------- perfiles: guardar y cargar ----------
const wsActiveKey = () => "mt_ws_active:" + (WS.user || "");
function wsSetActive(id) {
  WS.active = id;
  try { localStorage.setItem(wsActiveKey(), id); } catch (_) { /* sin almacenamiento */ }
}
function wsSave() {
  clearTimeout(WS.saveT);
  WS.saveT = setTimeout(async () => {
    if (!WS.user) { try { localStorage.setItem("mt_ws_local", JSON.stringify(WS.profiles)); } catch (_) { /* nada */ } return; }
    try { await api("/api/workspaces", { method: "PUT", json: { user: WS.user, profiles: WS.profiles } }); }
    catch (e) { toast("No se pudo guardar el espacio de trabajo: " + e.message, true); }
  }, 500);
}
async function wsLoad() {
  const u = typeof meUser === "function" ? meUser() : null;
  WS.user = u ? u.name : "";
  let profiles = [];
  try {
    if (WS.user) profiles = (await api(`/api/workspaces?user=${encodeURIComponent(WS.user)}`)).profiles || [];
    else profiles = JSON.parse(localStorage.getItem("mt_ws_local") || "[]");
  } catch (_) { profiles = []; }
  WS.profiles = Array.isArray(profiles) ? profiles.filter((p) => p && p.id) : [];
  let act = "";
  try { act = localStorage.getItem(wsActiveKey()) || ""; } catch (_) { /* nada */ }
  WS.active = WS.profiles.some((p) => p.id === act) ? act : (WS.profiles[0] ? WS.profiles[0].id : "");
  wsApply();
  if (WS.edit) wsBarDraw();
}
function wsInit() {
  if (WS.ready) return;
  document.querySelectorAll(Object.values(WS_PANELS).join(",")).forEach((el) => {
    const key = Object.keys(WS_PANELS).find((k) => el.matches(WS_PANELS[k]));
    const home = document.createComment("ws:" + key);
    el.parentNode.insertBefore(home, el);
    WS.homes.set(key, home);
  });
  if (!$("#dockL")) {  // segunda columna acoplada (a la izquierda): los paneles se pueden pasar a ella
    const dl = document.createElement("aside");
    dl.className = "dock dock-l ws-empty"; dl.id = "dockL";
    const pg = $("#pagesPanel");
    pg.parentNode.insertBefore(dl, pg.nextSibling);
  }
  wsTag();
  WS.ready = true;
  wsLoad();
  if (WS.skip) toast("Espacio de trabajo original (?espacio=original): tus perfiles no se aplicaron en esta vez.", false, 5000);
  // cambió la persona (otro nombre al entrar): sus perfiles
  setInterval(() => { const u = meUser(); if ((u ? u.name : "") !== WS.user) wsLoad(); }, 3000);
  if (typeof mqCompact !== "undefined") mqCompact.addEventListener("change", () => wsApply());
}

// ---------- modo edición ----------
function wsEditToggle(on = !WS.edit) {
  WS.edit = on;
  document.body.classList.toggle("ws-edit", on);
  if (on) { wsEnsureBar(); wsBarDraw(); wsEditDecorate(); }
  else { document.querySelector(".ws-bar")?.remove(); document.querySelectorAll(".ws-ptools,.ws-pop,.ws-drop").forEach((x) => x.remove()); }
  if (typeof fitTrBar === "function") fitTrBar();
}
function wsEnsureBar() {
  if (document.querySelector(".ws-bar")) return;
  const bar = document.createElement("div");
  bar.className = "ws-bar ws-ui";
  document.body.appendChild(bar);
}
function wsBarDraw() {
  const bar = document.querySelector(".ws-bar");
  if (!bar) return;
  const P = wsProf(), hidden = (P && P.hidden) || [];
  bar.innerHTML = `<b>Espacio de trabajo</b>
    <select class="ws-psel" title="Perfil">${WS.profiles.length ? "" : `<option value="">Original</option>`}${WS.profiles.map((p) =>
      `<option value="${esc(p.id)}" ${p.id === WS.active ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
    <button type="button" data-a="new" title="Perfil nuevo (empieza como el original)">Nuevo</button>
    <button type="button" data-a="dup" title="Copia del perfil actual" ${P ? "" : "disabled"}>Duplicar</button>
    <button type="button" data-a="ren" ${P ? "" : "disabled"}>Renombrar</button>
    <button type="button" data-a="del" ${P ? "" : "disabled"}>Borrar</button>
    <button type="button" data-a="reset" title="El perfil actual vuelve a la distribución original" ${P ? "" : "disabled"}>Restablecer</button>
    <button type="button" data-a="hidden" ${hidden.length ? "" : "disabled"}>Ocultos (${hidden.length}) ▾</button>
    <span class="ws-hint">Arrastra para mover · clic para ocultar o mostrar · Esc para salir</span>
    <button type="button" class="primary" data-a="done">Listo</button>`;
  bar.querySelector(".ws-psel").onchange = (e) => { wsSetActive(e.target.value); wsApply(); wsBarDraw(); };
  bar.querySelectorAll("[data-a]").forEach((b) => (b.onclick = () => wsBarAct(b.dataset.a, b)));
}
function wsBarAct(a, btn) {
  const P = wsProf();
  if (a === "done") return wsEditToggle(false);
  if (a === "new" || a === "dup") {
    const name = prompt("Nombre del perfil:", a === "dup" && P ? P.name + " (copia)" : "Perfil " + (WS.profiles.length + 1));
    if (!name || !name.trim()) return;
    const p = a === "dup" && P ? { ...JSON.parse(JSON.stringify(P)), id: wsNewProfile("").id, name: name.trim().slice(0, 40) } : wsNewProfile(name.trim().slice(0, 40));
    WS.profiles.push(p); wsSetActive(p.id); wsSave(); wsApply();
  } else if (a === "ren" && P) {
    const name = prompt("Nuevo nombre:", P.name);
    if (name && name.trim()) { P.name = name.trim().slice(0, 40); wsSave(); }
  } else if (a === "del" && P) {
    if (!confirm(`¿Borrar el perfil «${P.name}»?`)) return;
    WS.profiles = WS.profiles.filter((x) => x !== P);
    wsSetActive(WS.profiles[0] ? WS.profiles[0].id : ""); wsSave(); wsApply();
  } else if (a === "reset" && P) {
    if (!confirm(`¿Volver «${P.name}» a la distribución original? (no se borra el perfil)`)) return;
    Object.assign(P, { hidden: [], order: {}, panels: {}, props: {} }); wsSave(); wsApply();
  } else if (a === "hidden" && P) return wsHiddenPop(btn);
  wsBarDraw();
}
function wsHiddenPop(btn) {
  document.querySelector(".ws-pop")?.remove();
  const P = wsProf();
  const pop = document.createElement("div");
  pop.className = "ws-pop menu-pop ws-ui";
  pop.innerHTML = (P.hidden || []).map((id) => {
    const el = id.startsWith("panel:") || id.startsWith("prop:") ? null : wsItem(id);
    const name = id.startsWith("panel:") ? "Panel: " + (WS_PANEL_NAME[id.slice(6)] || id)
      : id.startsWith("prop:") ? "Propiedades: " + (((P.props || {}).labels || {})[id] || id.slice(5))
      : el ? wsLabel(el) : id + " (no está en esta pantalla)";
    return `<div class="mi" data-id="${esc(id)}"><span>${esc(name)}</span><span class="k">Mostrar</span></div>`;
  }).join("") + `<div class="sep"></div><div class="mi" data-all="1"><span>Mostrar todo</span></div>`;
  document.body.appendChild(pop);
  const r = btn.getBoundingClientRect();
  pop.style.left = Math.min(r.left, innerWidth - 280) + "px"; pop.style.top = r.bottom + 4 + "px";
  pop.onclick = (e) => {
    const it = e.target.closest(".mi");
    if (!it) return;
    if (it.dataset.all) { P.hidden = []; wsSave(); wsApply(); } else wsToggleHidden(it.dataset.id, false);
    pop.remove(); wsBarDraw();
  };
  setTimeout(() => document.addEventListener("pointerdown", function out(e) { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener("pointerdown", out, true); } }, true), 0);
}
// botones sobre cada panel en modo edición: flotar / acoplar, lado, ancho y ocultar
function wsEditDecorate() {
  document.querySelectorAll(".ws-ptools").forEach((x) => x.remove());
  if (!WS.edit) return;
  const P = wsProf() || { panels: {} };
  const deco = (key, host) => {
    if (!host || host.closest(".ws-float") && key !== "toolbox" && host.closest(".ws-float").dataset.panel !== key) return;
    const cfg = (P.panels || {})[key] || {};
    const floating = cfg.mode === "float" && !compact();
    const sideKey = key === "props" || key === "layers" ? "dock" : key;
    const zoned = WS_ZONED.includes(key);
    const zone = zoned ? wsZoneOf(P, key) : "";
    const side = zoned ? (zone === "L" ? "left" : "right") : ((P.panels || {})[sideKey] || {}).side || (sideKey === "dock" ? "right" : "left");
    const t = document.createElement("div");
    t.className = "ws-ptools ws-ui";
    const slim = key === "toolbox";  // columna angosta: solo íconos
    t.innerHTML = `${slim ? "" : `<span>${esc(WS_PANEL_NAME[key])}</span>`}
      ${zoned ? `<button type="button" data-p="move" class="ws-move" title="Arrastra para llevar el panel a otra zona: izquierda o derecha, arriba o abajo">✥</button>` : ""}
      <button type="button" data-p="float" title="${floating ? "Acoplar a su lugar" : "Panel flotante: lo mueves a cualquier lugar"}">${floating ? "⇲" : "⧉"}${slim ? "" : floating ? " Acoplar" : " Flotar"}</button>
      ${floating ? "" : `<button type="button" data-p="side" title="Pasar al otro lado de la pantalla">${side === "left" ? "→" : "←"}${slim ? "" : " Lado"}</button>`}
      <button type="button" data-p="hide" title="Ocultar este panel">✕</button>`;
    t.querySelector('[data-p="float"]').onclick = () => {
      if (compact()) { toast("En pantallas chicas los paneles son hojas: los flotantes se usan con la pantalla ancha.", true); return; }
      wsSetPanel(key, { mode: floating ? "dock" : "float" });
    };
    const sb = t.querySelector('[data-p="side"]');
    if (sb) sb.onclick = () => zoned ? wsMoveToZone(key, zone === "L" ? "R" : "L", Infinity)
      : wsSetPanel(sideKey, { side: side === "left" ? "right" : "left" });
    const mv = t.querySelector('[data-p="move"]');
    if (mv) wsZoneDrag(mv, key);
    t.querySelector('[data-p="hide"]').onclick = () => wsToggleHidden("panel:" + key, true);
    host.appendChild(t);
    // ancho de los paneles acoplados: se arrastra el borde que da al lienzo
    const col = zoned && !floating ? wsPanelEl(key).parentElement : null;
    if (col && (col.id === "dock" || col.id === "dockL") && !col.querySelector(":scope > .ws-wgrip")) {
      const target = col, gkey = col.id;
      const g = document.createElement("div");
      g.className = "ws-ptools ws-wgrip ws-ui " + (side === "left" ? "r" : "l");
      g.title = "Arrastra para cambiar el ancho";
      g.addEventListener("pointerdown", (e) => {
        e.preventDefault(); e.stopPropagation();
        const w0 = target.getBoundingClientRect().width, x0 = e.clientX;
        g.setPointerCapture(e.pointerId);
        const mv = (ev) => { target.style.width = Math.max(110, Math.min(700, w0 + (side === "left" ? 1 : -1) * (ev.clientX - x0))) + "px"; };
        const up = () => {
          g.removeEventListener("pointermove", mv); g.removeEventListener("pointerup", up);
          wsSetPanel(gkey, { w: Math.round(target.getBoundingClientRect().width) });
        };
        g.addEventListener("pointermove", mv); g.addEventListener("pointerup", up);
      });
      target.appendChild(g);
    }
  };
  for (const key of Object.keys(WS_PANELS)) {
    const el = document.querySelector(WS_PANELS[key]);
    if (!el || el.classList.contains("ws-hidden") || el.closest(".ws-float.ws-hidden")) continue;
    deco(key, el);
  }
}
// arrastrar y soltar entre barras; clic = ocultar / mostrar
function wsTarget(e) {
  if (!WS.edit) return null;
  if (e.target.closest(".ws-ui")) return null;
  if (e.target.closest("#props")) return null;  // el panel Propiedades tiene su propia edición (más abajo)
  const el = e.target.closest("[data-ws-id]");
  return el && !el.classList.contains("ws-sys") && el.parentElement && el.parentElement.dataset.wsBox ? el : null;
}
document.addEventListener("pointerdown", (e) => {
  const el = wsTarget(e);
  if (!el) return;
  e.preventDefault(); e.stopPropagation();
  WS.drag = { el, x: e.clientX, y: e.clientY, moving: false, id: e.pointerId };
}, true);
document.addEventListener("pointermove", (e) => {
  const d = WS.drag;
  if (!d || d.id !== e.pointerId) return;
  if (!d.moving && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
  e.preventDefault();
  if (!d.moving) {
    d.moving = true;
    d.ghost = document.createElement("div");
    d.ghost.className = "ws-ghost ws-ui"; d.ghost.textContent = wsLabel(d.el);
    document.body.appendChild(d.ghost);
    d.line = document.createElement("div"); d.line.className = "ws-drop ws-ui"; document.body.appendChild(d.line);
    d.el.classList.add("ws-dragging");
  }
  d.ghost.style.left = e.clientX + 12 + "px"; d.ghost.style.top = e.clientY + 10 + "px";
  d.drop = wsDropAt(e.clientX, e.clientY, d.el);
  if (d.drop) {
    const { box, before } = d.drop, vert = box.dataset.wsBox === "toolbox";
    const br = box.getBoundingClientRect();
    let pos;
    if (before) { const r = before.getBoundingClientRect(); pos = vert ? r.top : r.left; }
    else {
      const last = [...box.children].filter((c) => c.dataset.wsId && c !== d.el && c.offsetParent).pop();
      const r = last ? last.getBoundingClientRect() : br; pos = vert ? r.bottom : r.right;
    }
    Object.assign(d.line.style, vert
      ? { left: br.left + "px", top: pos - 1 + "px", width: br.width + "px", height: "3px", display: "block" }
      : { left: pos - 1 + "px", top: br.top + "px", width: "3px", height: br.height + "px", display: "block" });
  } else d.line.style.display = "none";
}, true);
document.addEventListener("pointerup", (e) => {
  const d = WS.drag;
  if (!d || d.id !== e.pointerId) return;
  WS.drag = null;
  e.preventDefault(); e.stopPropagation();
  if (!d.moving) { wsToggleHidden(d.el.dataset.wsId); return; }
  d.ghost.remove(); d.line.remove(); d.el.classList.remove("ws-dragging");
  if (!d.drop) return;
  const from = d.el.parentElement.dataset.wsBox, to = d.drop.box.dataset.wsBox;
  d.drop.box.insertBefore(d.el, d.drop.before || null);
  wsRecordOrder(from, to);
  wsApply();
}, true);
document.addEventListener("click", (e) => { if (wsTarget(e)) { e.preventDefault(); e.stopPropagation(); } }, true);
function wsDropAt(x, y, dragged) {
  const under = document.elementsFromPoint(x, y).find((n) => !n.closest(".ws-ui") && n.closest("[data-ws-box]"));
  const box = under && under.closest("[data-ws-box]");
  if (!box) return null;
  if (dragged.contains(box) || (box !== dragged.parentElement && dragged.contains(box))) return null;
  const vert = box.dataset.wsBox === "toolbox";
  const kids = [...box.children].filter((c) => c.dataset.wsId && c !== dragged && c.offsetParent && !c.classList.contains("ws-sys"));
  let before = null, best = Infinity;
  for (const c of kids) {
    const r = c.getBoundingClientRect();
    const sameRow = vert || (y >= r.top - 4 && y <= r.bottom + 4);
    const mid = vert ? r.top + r.height / 2 : r.left + r.width / 2;
    const dist = vert ? Math.abs(y - mid) : Math.abs(x - mid) + (sameRow ? 0 : 10000);
    if (dist < best) { best = dist; before = (vert ? y < mid : x < mid) ? c : c.nextElementSibling; }
  }
  while (before && (!before.dataset.wsId || before === dragged)) before = before.nextElementSibling;
  return { box, before };
}
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.altKey && e.key.toLowerCase() === "e") { e.preventDefault(); e.stopPropagation(); wsEditToggle(); return; }
  if (WS.edit && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); wsEditToggle(false); }
}, true);


// ---------- panel Propiedades: secciones y filas (se rearma con cada texto: el perfil se aplica cada vez) ----------
// Ids: "prop:<sección>" · "prop:<sección>/<fila>" · "prop:<sección>/<fila>/<botón>" (las secciones por su título).
// El perfil guarda props.order (orden de secciones), props.rows (orden de filas por sección), props.labels (nombres
// para la lista de ocultos); lo oculto va en hidden, como lo demás.
const wsPropsBox = () => document.getElementById("props");
const wsEs = (n) => (window.I18N && I18N.esText ? I18N.esText(n) : n.textContent);  // claves en español en cualquier idioma
function wsSecName(h) {
  if (h.dataset.sec) return h.dataset.sec;
  return (h.firstChild && h.firstChild.nodeType === 3 ? wsEs(h.firstChild) : wsEs(h))
    .replace(/[0-9]+/g, "#").replace(/\s+/g, " ").trim().toLowerCase();
}
function wsRowKey(row, i) {
  if (row.id) return "#" + row.id;
  if (row.dataset.k) return "fx:" + row.dataset.k;
  const inner = row.querySelector("[id]:not(option)");
  if (inner) return "#" + inner.id;
  const l = row.querySelector(":scope > .l");
  if (l && wsEs(l).trim()) return "r:" + wsEs(l).trim().toLowerCase();
  const fx = row.querySelector("[data-fx],[data-on]");
  if (fx) return "fx:" + (fx.dataset.fx || fx.dataset.on);
  if (row.matches("p.info")) return "info:" + i;
  return row.tagName.toLowerCase() + ":" + i;
}
function wsRowLabel(row, secTitle) {
  const l = row.querySelector(":scope > .l"), sum = row.querySelector(":scope > summary");
  let t = (sum && sum.textContent) || (l && l.textContent) || "";
  if (!t.trim()) { const b = row.querySelector("button, label, select"); t = b ? (b.getAttribute("title") || b.textContent) : row.textContent; }
  t = t.replace(/\s+/g, " ").trim().slice(0, 40);
  return secTitle + " · " + (t || "fila");
}
function wsPropsTag() {
  const box = wsPropsBox();
  if (!box) return [];
  const secs = [];
  [...box.children].forEach((sec) => {
    const h = sec.matches(".sec") && sec.querySelector(":scope > .sec-h");
    if (!h) return;
    const name = wsSecName(h), title = (h.firstChild && h.firstChild.textContent || name).trim();
    sec.dataset.wsPid = "prop:" + name; sec.dataset.wsKey = name; sec.dataset.wsLbl = "Sección «" + title + "»";
    let infos = 0;
    [...sec.children].forEach((row, i) => {
      if (row === h || row.classList.contains("ws-ui")) return;
      const key = wsRowKey(row, row.matches("p.info") ? infos++ : i);
      row.dataset.wsPid = sec.dataset.wsPid + "/" + key; row.dataset.wsKey = key; row.dataset.wsLbl = wsRowLabel(row, title);
      if (row.matches(".btns")) [...row.children].forEach((bt, j) => {
        if (!bt.matches("button")) return;
        bt.dataset.wsPid = row.dataset.wsPid + "/" + (bt.id ? "#" + bt.id : "b:" + (wsEs(bt).trim().toLowerCase() || j));
        bt.dataset.wsLbl = title + " · botón «" + (bt.textContent.trim() || bt.title).slice(0, 30) + "»";
      });
    });
    secs.push(sec);
  });
  return secs;
}
// pone en orden los elementos que tienen puesto (rank), en los lugares que ocupan; los demás no se mueven
function wsRankOrder(parent, items, rank) {
  const ranked = items.filter((x) => rank.has(x.dataset.wsKey));
  if (ranked.length < 2) return;
  const sorted = [...ranked].sort((a, b) => rank.get(a.dataset.wsKey) - rank.get(b.dataset.wsKey));
  if (sorted.every((x, i) => x === ranked[i])) return;  // ya está así (y no se toca: evita ciclos con el observador)
  const slots = ranked.map((x) => { const m = document.createComment(""); parent.insertBefore(m, x); return m; });
  sorted.forEach((x, i) => { parent.insertBefore(x, slots[i]); slots[i].remove(); });
}
function wsPropsApply() {
  const box = wsPropsBox();
  if (!box) return;
  const secs = wsPropsTag();
  const P = WS.skip ? null : wsProf();
  const pr = (P && P.props) || {}, hid = new Set((P && P.hidden) || []);
  box.querySelectorAll("[data-ws-pid]").forEach((el) => el.classList.toggle("ws-hidden", hid.has(el.dataset.wsPid)));
  wsRankOrder(box, secs, new Map((pr.order || []).map((n, i) => [n, i])));
  secs.forEach((sec) => {
    const rows = [...sec.children].filter((r) => r.dataset.wsPid && r !== sec);
    const want = (pr.rows || {})[sec.dataset.wsKey];
    if (want) wsRankOrder(sec, rows, new Map(want.map((n, i) => [n, i])));
  });
  // los botones ⊟/⊞ (plegar todas) van en el primer título que se ve
  const all = box.querySelector(".sec-all"), first = [...box.children].find((x) => x.matches(".sec") && !x.classList.contains("ws-hidden"));
  const fh = first && first.querySelector(":scope > .sec-h");
  if (all && fh && all.parentElement !== fh) fh.appendChild(all);
}
function wsPropsRecord(sec) {
  const P = wsEnsureProfile(), box = wsPropsBox();
  P.props ||= {};
  const merge = (old, now) => [...now, ...(old || []).filter((n) => !now.includes(n))];
  if (!sec) P.props.order = merge(P.props.order, [...box.children].filter((x) => x.dataset.wsKey && x.matches(".sec")).map((x) => x.dataset.wsKey));
  else {
    P.props.rows ||= {};
    P.props.rows[sec.dataset.wsKey] = merge(P.props.rows[sec.dataset.wsKey], [...sec.children].filter((r) => r.dataset.wsKey).map((r) => r.dataset.wsKey));
  }
  wsSave(); wsBarDraw();
}
function wsPropsToggle(el) {
  const P = wsEnsureProfile(), id = el.dataset.wsPid;
  P.props ||= {}; P.props.labels ||= {};
  P.props.labels[id] = el.dataset.wsLbl || id;
  wsToggleHidden(id);
  wsBarDraw();
}
(() => {
  let d = null;
  const target = (e) => {
    if (!WS.edit || e.target.closest(".ws-ui, .sec-all")) return null;
    const box = wsPropsBox();
    if (!box || !box.contains(e.target)) return null;
    return e.target.closest("[data-ws-pid]");
  };
  document.addEventListener("pointerdown", (e) => {
    const el = target(e);
    if (!el) return;
    e.preventDefault(); e.stopPropagation();
    // se arrastra la sección o la fila (un botón arrastra su fila)
    const unit = el.matches(".sec") ? el : el.closest(".sec > [data-ws-pid]");
    d = { el, unit, x: e.clientX, y: e.clientY, id: e.pointerId, moving: false };
  }, true);
  document.addEventListener("pointermove", (e) => {
    if (!d || d.id !== e.pointerId) return;
    if (!d.moving && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
    e.preventDefault();
    if (!d.moving) {
      d.moving = true;
      d.ghost = document.createElement("div"); d.ghost.className = "ws-ghost ws-ui"; d.ghost.textContent = d.unit.dataset.wsLbl;
      d.line = document.createElement("div"); d.line.className = "ws-drop ws-ui";
      document.body.append(d.ghost, d.line);
      d.unit.classList.add("ws-dragging");
    }
    d.ghost.style.left = e.clientX + 12 + "px"; d.ghost.style.top = e.clientY + 10 + "px";
    const parent = d.unit.parentElement;
    const sibs = [...parent.children].filter((c) => c.dataset.wsKey && c !== d.unit && c.offsetParent && (c.matches(".sec") === d.unit.matches(".sec")));
    let before = null;
    for (const c of sibs) { const r = c.getBoundingClientRect(); if (e.clientY < r.top + r.height / 2) { before = c; break; } }
    d.before = before;
    const pr = parent.getBoundingClientRect(), ref = before || sibs[sibs.length - 1];
    const y = ref ? (before ? ref.getBoundingClientRect().top : ref.getBoundingClientRect().bottom) : pr.top;
    Object.assign(d.line.style, { left: pr.left + "px", top: y - 1 + "px", width: pr.width + "px", height: "3px", display: "block" });
  }, true);
  document.addEventListener("pointerup", (e) => {
    if (!d || d.id !== e.pointerId) return;
    const x = d; d = null;
    e.preventDefault(); e.stopPropagation();
    if (!x.moving) return wsPropsToggle(x.el);
    x.ghost.remove(); x.line.remove(); x.unit.classList.remove("ws-dragging");
    const parent = x.unit.parentElement;
    parent.insertBefore(x.unit, x.before || null);
    wsPropsRecord(x.unit.matches(".sec") ? null : parent);
    wsPropsApply();
  }, true);
  document.addEventListener("click", (e) => { if (target(e)) { e.preventDefault(); e.stopPropagation(); } }, true);
  const box = wsPropsBox();
  if (box) new MutationObserver(() => { if (WS.ready) wsPropsApply(); }).observe(box, { childList: true });
})();

// app.js ya armó las barras al cargarse (este archivo va después): se arranca aquí
wsInit();
