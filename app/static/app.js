"use strict";
/* YotiCraft — editor estilo editor de imágenes */

const $ = (s) => document.querySelector(s);
const uid = () => Math.random().toString(36).slice(2, 10);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const PREFS_KEY = "craft_prefs";
const prefs = Object.assign({ tool: "move", fg: "#000000", bg: "#ffffff", size: 24, alpha: 100, frames: true,
  pagesPanel: true, textFont: "", brushId: "b-hard", flow: 100, pressure: true, smooth: 0 }, JSON.parse(localStorage.getItem(PREFS_KEY) || "{}"));
const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
// suavizado del trazo como Krita (antes había un solo «Suavizado %»: si estaba puesto, pasa a «Ponderado»)
if (!prefs.smoothing) prefs.smoothing = { ...SMOOTH_DEFAULTS, ...(prefs.smooth > 0 ? { mode: "weighted", distance: Math.max(3, Math.round(prefs.smooth)) } : {}) };
prefs.smoothing = { ...SMOOTH_DEFAULTS, ...prefs.smoothing };
if (!prefs.outline) prefs.outline = "shape";      // contorno del pincel: «shape» (la punta), «circle», «none»
if (prefs.outlinePaint === undefined) prefs.outlinePaint = true;  // mostrarlo también al pintar (Krita: sí)
if (!prefs.keys) prefs.keys = "app";               // perfil de atajos: «app» o «krita»
const krKeys = () => prefs.keys === "krita";
const toolKey = (id) => (TOOL_KEYS[krKeys() ? "krita" : "app"] || TOOL_KEYS.app)[id] || "";

const S = {
  pages: [], cur: null, sel: null,  // sel: {kind: "text"|"paint"|"clean"|"bg", id}
  tool: prefs.tool, zoom: 1, panX: 0, panY: 0, showOrig: false,
  H: {}, busy: false, fonts: [], cfg: null, engines: {}, langs: {}, projects: [], project: null, series: [],
  activePaint: {}, mouse: null, space: false,
  coarse: matchMedia("(pointer: coarse)").matches,  // el último toque fue con el dedo (asas más grandes)
  fitted: true,  // la página está "ajustada a la ventana" (se reajusta si cambia el tamaño)
  pickBg: false, zoomOut: false, remote: false,
};

// ---------- utilidades ----------
// ?fondo=1: esta copia corre dentro de un marco invisible, preparando capítulos mientras se trabaja en la ventana (preparar.js)
const BG = new URLSearchParams(location.search).get("fondo") === "1" && self !== top;
if (BG) { S.project = new URLSearchParams(location.search).get("cap"); self.confirm = () => true; self.alert = () => {}; }
const OCR_MISSING = /Windows no tiene el OCR de|Falta el lector de texto de/;
function toast(msg, err = false, ms = 4500) {
  if (err && OCR_MISSING.test(msg) && typeof openOcr === "function") setTimeout(() => openOcr($("#srcLang").value, "error"), 0);
  const d = document.createElement("div");
  d.className = "t" + (err ? " err" : "");
  d.textContent = msg;
  $("#toast").appendChild(d);
  setTimeout(() => d.remove(), err ? Math.max(ms, 9000) : ms);
}
let stTimer = null;
function status(msg, busy = false, ms = 0) {
  const el = $("#stMsg");
  el.textContent = msg || "";
  el.classList.toggle("busy", busy);
  clearTimeout(stTimer);
  if (ms) stTimer = setTimeout(() => { el.textContent = ""; el.classList.remove("busy"); }, ms);
}
// ---------- varios usuarios a la vez ----------
// cada pestaña tiene su identificador; cada persona, su nombre y color (guardados en este dispositivo)
const SYNC = { tab: (self.crypto && crypto.randomUUID ? crypto.randomUUID() : uid() + uid()).slice(0, 36), since: -1,
  users: [], elsewhere: [], busy: false, timer: 0 };
const USER_COLORS = ["#e8590c", "#2f9e44", "#1c7ed6", "#ae3ec9", "#f08c00", "#0c8599", "#d6336c", "#5c940d"];
function meUser() {
  let u = null;
  try { u = JSON.parse(localStorage.getItem("mt_user") || "null"); } catch (_) { /* nada */ }
  return u && u.name ? u : null;
}
// cabeceras que van en cada pedido al programa: quién pide y en qué capítulo trabaja
function syncHeaders(extra = {}) {
  return { ...extra, "X-Cliente": SYNC.tab, ...(S.project ? { "X-Proyecto": S.project } : {}) };
}
// ---------- procesos largos que se pueden cancelar (detectar, traducir, leer zona, borrar con IA…) ----------
// Un proceso puede tener varios pedidos (Traducir todo = una página tras otra): todos llevan el mismo id
// (X-Trabajo). «Cancelar» corta el pedido en curso y avisa al programa, que descarta lo que estaba haciendo
// antes de tocar los parches de la página (ver /api/cancel en server.py): la página queda como estaba.
const JOB = { id: "", ctrl: null, depth: 0, cancelled: false, label: "" };
function jobStart(label = "") {
  if (JOB.depth++ === 0) {
    JOB.id = (uid() + uid()).slice(0, 32); JOB.ctrl = new AbortController(); JOB.cancelled = false; JOB.label = label;
    const b = $("#btnCancel"); if (b) { b.hidden = false; b.disabled = false; b.title = `Cancelar ${label || "el proceso"} (Esc)`; }
  }
}
function jobEnd() {
  if (JOB.depth > 0 && --JOB.depth === 0) { JOB.ctrl = null; const b = $("#btnCancel"); if (b) b.hidden = true; }
}
const jobBusy = () => JOB.depth > 0;
const isCancel = (e) => !!(e && (e.cancelled || e.name === "AbortError"));
function cancelError() { const e = new Error("Cancelado"); e.cancelled = true; return e; }
function jobCheck() { if (JOB.cancelled) throw cancelError(); }  // entre página y página
async function asJob(label, fn) { jobStart(label); try { return await fn(); } finally { jobEnd(); } }
async function jobCancel() {
  if (!JOB.depth || JOB.cancelled) return;
  JOB.cancelled = true;
  const id = JOB.id, b = $("#btnCancel");
  if (b) b.disabled = true;
  status("Cancelando…", true);
  try {
    await fetch("/api/cancel", { method: "POST", headers: syncHeaders({ "Content-Type": "application/json" }), body: JSON.stringify({ job: id }) });
  } catch (_) { /* si el programa no contesta, igual se corta del lado del navegador */ }
  JOB.ctrl?.abort();
}
async function api(path, opts = {}) {
  const job = opts.job && JOB.depth ? JOB : null;  // job: true = este pedido es parte del proceso cancelable
  delete opts.job;
  if (job && job.cancelled) throw cancelError();
  if (opts.json !== undefined) {
    opts.body = JSON.stringify(opts.json);
    opts.headers = { "Content-Type": "application/json" };
    delete opts.json;
  }
  opts.headers = syncHeaders(opts.headers || {});
  if (job) { opts.headers["X-Trabajo"] = job.id; opts.signal = job.ctrl.signal; }
  let r;
  try { r = await fetch(path, opts); } catch (e) { if (e.name === "AbortError") throw cancelError(); throw e; }
  if (!r.ok) {
    let t = await r.text();
    try { t = JSON.parse(t).detail || t; } catch (_) {}
    if (r.status === 409 && t === "Cancelado") throw cancelError();
    throw new Error(typeof t === "string" ? t : JSON.stringify(t));
  }
  const ct = r.headers.get("content-type") || "";
  return ct.includes("json") ? r.json() : r;
}
function downloadBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const canvasBlob = (c) => new Promise((res) => c.toBlob(res, "image/png"));

// ---------- íconos ----------
const svg = (d, extra = "") => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;
const ICON = {
  move: svg('<path d="M5 3l13 8-6 1.5L15 20l-2.5 1-3-7.3L5 17z" fill="currentColor" stroke="none"/>'),
  text: svg('<path d="M5 6V4h14v2M12 4v16M9 20h6"/>'),
  box: svg('<rect x="4" y="6" width="16" height="12" rx="2"/><path d="M8 10h8M8 14h5"/>'),
  brush: svg('<path d="M14.5 4.5l5 5L11 18l-5-5z"/><path d="M6 13c-2 .3-3 2-3 4 0 1.3-.6 2.2-1.5 2.7C5 20.5 8.5 20 9.5 17"/>'),
  restore: svg('<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.6"/><path d="M4 4v4.6h4.6"/><path d="M12 8v4l3 2"/>'),
  magic: svg('<path d="M4 20L15 9M13 7l4 4"/><path d="M18 3v3M16.5 4.5h3M20 9v2M19 10h2M10 3v2M9 4h2"/>'),
  transform: svg('<rect x="5" y="5" width="14" height="14" stroke-dasharray="3 2"/><rect x="3" y="3" width="4" height="4"/><rect x="17" y="3" width="4" height="4"/><rect x="3" y="17" width="4" height="4"/><rect x="17" y="17" width="4" height="4"/>'),
  eyedrop: svg('<path d="M14.5 5.5l4 4"/><path d="M16 3.5a2 2 0 0 1 3 0l1.5 1.5a2 2 0 0 1 0 3L18 10.5 13.5 6z"/><path d="M13.5 8.5L5 17v2h2l8.5-8.5"/>'),
  hand: svg('<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v7c0 4-2.5 7-6 7-2.5 0-4-1.2-5.3-3.2L3.5 13.3a1.5 1.5 0 0 1 2.4-1.7L8 14"/>'),
  zoom: svg('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21M8 10.5h5M10.5 8v5"/>'),
  crop: svg('<path d="M7 2v15h15"/><path d="M2 7h15v15"/>'),
  select: svg('<rect x="4" y="4" width="16" height="16" rx="1" stroke-dasharray="3 2.5"/><path d="M13 13l7 3-3 1-1 3z"/>'),
  read: svg('<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M9 9h6M12 9v7"/>'),
  undo: svg('<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
  redo: svg('<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>'),
  menu: svg('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  pages: svg('<rect x="8" y="3" width="12" height="15" rx="1.5"/><path d="M16 21H5.5A1.5 1.5 0 0 1 4 19.5V7"/>'),
  sliders: svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
  layers: svg('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>'),
};

// ---------- herramientas ----------
const TOOLS = [
  { id: "move", key: "v", name: "Mover", tip: "Seleccionar, mover, cambiar el tamaño y girar textos" },
  { id: "text", key: "t", name: "Texto", tip: "Arrastra para crear un cuadro de texto nuevo" },
  { id: "box", key: "u", name: "Caja", tip: "Arrastra para tapar algo con una caja del color de fondo" },
  { id: "read", key: "o", name: "Leer zona", tip: "Encierra una onomatopeya o un texto que faltó: se lee, se borra el original y se traduce (o queda en la lista para traducirlo después con el resto; Mayús invierte)" },
  "-",
  { id: "brush", key: "b", name: "Pincel", tip: "Pintar en la capa de pintura activa (B otra vez: elegir pincel; importa pinceles de Krita)" },
  { id: "restore", key: "r", name: "Restaurar", tip: "Pinta para devolver la imagen original" },
  { id: "magic", key: "e", name: "Borrar IA", tip: "Pinta lo que quieras borrar y la IA reconstruye el dibujo (LaMa en tu PC, o el motor que elijas)" },
  { id: "select", key: "s", name: "Seleccionar", tip: "Marcar una zona (rectángulo, elipse, lazo, puntos o varita) para copiarla, cortarla, borrarla o transformarla; sirve también sobre el fondo (Ctrl+R: rectángulo)" },
  { id: "eyedrop", key: "i", name: "Cuentagotas", tip: "Toma un color de la imagen (Alt: color de fondo)" },
  { id: "crop", key: "", name: "Recortar", tip: "Recorta la página: arrastra los bordes para quitar los lados, o quita una franja de en medio y junta lo que queda" },
  { id: "transform", action: true, name: "Transformar", tip: "Mover, escalar y girar la capa de pintura elegida (Ctrl+T)" },
  "-",
  { id: "hand", key: "h", name: "Mano", tip: "Mover la vista (también: mantener Espacio)" },
  { id: "zoom", key: "z", name: "Zoom", tip: "Clic para acercar, Alt+clic para alejar" },
];
const toolById = (id) => TOOLS.find((t) => t.id === id);

function buildToolbox() {
  const box = $("#toolbox");
  // lo que el espacio de trabajo trajo de otra barra se conserva al rearmar (workspace.js)
  const foreign = [...box.children].filter((c) => c.dataset.wsForeign !== undefined);
  foreign.forEach((c) => c.remove());
  box.innerHTML = "";
  for (const t of TOOLS) {
    if (t === "-") { box.insertAdjacentHTML("beforeend", '<div class="tool-sep"></div>'); continue; }
    const d = document.createElement("div");
    d.className = "tool" + (S.tool === t.id ? " on" : "");
    d.dataset.tool = t.id;
    d.title = t.action ? `${t.name} — ${t.tip}` : `${t.name}${toolKey(t.id) ? ` (${toolKey(t.id).toUpperCase()})` : ""} — ${t.tip}`;
    d.innerHTML = t.icon || ICON[t.id] || `<span>${(t.name || "?").slice(0, 1)}</span>`;
    d.onclick = () => (t.onclick ? t.onclick() : t.action ? transformActive() : setTool(t.id));
    box.appendChild(d);
  }
  box.insertAdjacentHTML("beforeend", `<div class="swatches" title="Color principal y de fondo (X: intercambiar, D: negro y blanco)">
    <div class="sw fg" id="swFg"></div><div class="sw bg" id="swBg"></div><span class="swap" id="swSwap">⇄</span>
    <input type="color" id="pickFg"><input type="color" id="pickBg"></div>`);
  $("#swFg").onclick = () => $("#pickFg").click();
  $("#swBg").onclick = () => $("#pickBg").click();
  $("#pickFg").oninput = (e) => setColor("fg", e.target.value);
  $("#pickBg").oninput = (e) => setColor("bg", e.target.value);
  $("#swSwap").onclick = swapColors;
  syncSwatches();
  foreign.forEach((c) => box.appendChild(c));
  if (typeof wsAfterToolbox === "function") wsAfterToolbox();
}
function syncSwatches() {
  $("#swFg").style.background = prefs.fg; $("#swBg").style.background = prefs.bg;
  $("#pickFg").value = prefs.fg; $("#pickBg").value = prefs.bg;
  const o = $("#optFg"); if (o) o.value = prefs.fg;
}
function setColor(which, v) { prefs[which] = v; savePrefs(); syncSwatches(); }
function swapColors() { [prefs.fg, prefs.bg] = [prefs.bg, prefs.fg]; savePrefs(); syncSwatches(); }

const PAINT_TOOLS = ["brush"];
function setTool(id) {
  if (!toolById(id)) id = "move";
  S.tool = id; prefs.tool = id === "crop" ? "move" : id; savePrefs();
  S.poly = null; S.crop = null;
  if ($("#brushMore")) $("#brushMore").hidden = true;
  if (typeof layoutMode === "function" && $(".tr-opts")) layoutMode();
  document.querySelectorAll(".tool").forEach((el) => el.classList.toggle("on", el.dataset.tool === id));
  buildToolOptions();
  updateCursor();
  drawUI();
}

// ventanita «▾» del pincel (como el desplegable de la barra de Krita)
function toggleBrushMore(force) {
  let pop = $("#brushMore");
  const open = force ?? !(pop && !pop.hidden);
  if (!pop) {
    pop = document.createElement("div");
    pop.id = "brushMore"; pop.className = "ks-pop"; pop.hidden = true;
    document.body.appendChild(pop);
    document.addEventListener("pointerdown", (e) => {
      if (pop.hidden || pop.contains(e.target) || e.target.id === "optMore") return;
      pop.hidden = true;
      // el clic que cierra la ventanita no pinta (como en Krita)
      if (e.target.closest(".viewport")) { e.stopPropagation(); e.preventDefault(); }
    }, true);
  }
  if (!open) { pop.hidden = true; return; }
  const cb = curBrush(), tex = !!(cb.texture && !cb.texture.off), sm = prefs.smoothing;
  pop.innerHTML = `
    <input type="range" id="pmFlow" data-ks data-label="Flujo" data-unit="%" min="1" max="100" value="${prefs.flow}" title="Cuánta pintura deja cada toque: bajo = se va acumulando">
    <input type="range" id="pmAlpha" data-ks data-label="Opacidad" data-unit="%" min="1" max="100" value="${prefs.alpha}">
    <input type="range" id="pmSize" data-ks data-label="Tamaño" data-unit="px" data-dec="2" data-exp="3" min="0.01" max="1000" step="0.01" value="${prefs.size}">
    <input type="range" id="pmRot" data-ks data-label="Rotación" data-unit="°" min="-180" max="180" value="${prefs.brushRot || 0}" title="Gira la punta del pincel (se suma al ángulo del pincel)">
    <input type="range" id="pmTex" data-ks data-label="Escala de la textura" data-unit="x" data-dec="2" min="0.1" max="4" step="0.01" value="${prefs.texScale || 1}" ${tex ? "" : 'title="Este pincel no tiene textura"'}>
    <label class="chk"><input type="checkbox" id="pmPress" ${prefs.pressure ? "checked" : ""}> Usar la presión del lápiz</label>
    ${prefs.pressure ? `<div class="pm-curve" title="Curva de presión general (como en Krita: Configuración → Tableta). Arrastra los puntos; clic para agregar uno; doble clic para quitarlo">
      <canvas id="pmCurve" width="240" height="120"></canvas>
      <div class="pm-curve-row"><span>Curva de presión</span><button id="pmCurveReset" class="ghost">Recta</button></div></div>` : ""}
    <div class="pm-sec">Suavizado del trazo</div>
    <select id="pmSmMode" title="Como en Krita: Básico redondea las curvas · Ponderado promedia el trazo según la distancia · Estabilizador sigue al cursor con retraso (líneas muy limpias)">
      ${Object.entries(SMOOTH_MODES).map(([k, v]) => `<option value="${k}" ${sm.mode === k ? "selected" : ""}>${v}</option>`).join("")}</select>
    ${sm.mode === "weighted" ? `
    <input type="range" id="pmSmDist" data-ks data-label="Distancia" data-unit="px" data-exp="2" min="3" max="500" value="${sm.distance}" title="Cuánto trazo se promedia: más = más suave y con más retraso">
    <input type="range" id="pmSmTail" data-ks data-label="Final del trazo" data-dec="2" min="0" max="1" step="0.01" value="${sm.tail}" title="Cuánto se afina el final del trazo cuando levantas el lápiz">
    <label class="chk"><input type="checkbox" id="pmSmPress" ${sm.smoothPressure ? "checked" : ""}> Suavizar la presión</label>
    <label class="chk" title="La distancia se mide en la pantalla: con zoom el suavizado se siente igual"><input type="checkbox" id="pmSmScale" ${sm.scalable ? "checked" : ""}> Distancia según el zoom</label>` : ""}
    ${sm.mode === "stabilizer" ? `
    <input type="range" id="pmSmDist" data-ks data-label="Distancia" data-exp="2" min="3" max="500" value="${sm.distance}" title="Cuántas muestras se promedian (1 por milisegundo): más = más suave y con más retraso">
    <label class="chk" title="El pincel no se mueve hasta que el cursor sale de este círculo: esquinas más precisas"><input type="checkbox" id="pmSmDelay" ${sm.delay ? "checked" : ""}> Retraso</label>
    ${sm.delay ? `<input type="range" id="pmSmDelayD" data-ks data-label="Zona muerta" data-unit="px" min="0" max="500" value="${sm.delayDist}">` : ""}
    <label class="chk" title="Al soltar, el trazo llega hasta donde dejaste el cursor"><input type="checkbox" id="pmSmFinish" ${sm.finish ? "checked" : ""}> Terminar la línea</label>
    <label class="chk" title="Suaviza también la presión y la velocidad"><input type="checkbox" id="pmSmSens" ${sm.sensors ? "checked" : ""}> Estabilizar sensores</label>` : ""}
    <div class="pm-sec">Cursor</div>
    <select id="pmOutline" title="Qué se dibuja donde está el pincel">
      <option value="shape" ${prefs.outline === "shape" ? "selected" : ""}>Contorno de la punta</option>
      <option value="circle" ${prefs.outline === "circle" ? "selected" : ""}>Círculo</option>
      <option value="none" ${prefs.outline === "none" ? "selected" : ""}>Solo una cruz</option></select>
    <label class="chk"><input type="checkbox" id="pmOutPaint" ${prefs.outlinePaint ? "checked" : ""}> Mostrarlo también al pintar</label>
    <button id="pmReset" class="ghost" title="Vuelve al tamaño, la opacidad y el flujo de fábrica de este pincel">Valores del pincel</button>`;
  ksAll(pop);
  if (!tex) $("#pmTex")._ks.root.classList.add("off");
  const sync = (id, v) => { const x = $(id); if (x && x._ks) { x.value = v; x._ks.sync(); } };
  $("#pmFlow").oninput = () => { prefs.flow = +$("#pmFlow").value; savePrefs(); };
  $("#pmAlpha").oninput = () => { prefs.alpha = +$("#pmAlpha").value; savePrefs(); sync("#optAlpha", prefs.alpha); };
  $("#pmSize").oninput = () => { prefs.size = +$("#pmSize").value; savePrefs(); sync("#optSize", prefs.size); drawUI(); };
  $("#pmRot").oninput = () => { prefs.brushRot = +$("#pmRot").value; savePrefs(); };
  $("#pmTex").oninput = () => { prefs.texScale = +$("#pmTex").value; savePrefs(); };
  const smSet = (k, v, rebuild) => { prefs.smoothing[k] = v; savePrefs(); if (rebuild) toggleBrushMore(true); };
  $("#pmSmMode").onchange = () => smSet("mode", $("#pmSmMode").value, true);
  const bind = (id, k, ev = "oninput", get = (el) => +el.value, rebuild = false) => { const el = $(id); if (el) el[ev] = () => smSet(k, get(el), rebuild); };
  bind("#pmSmDist", "distance"); bind("#pmSmTail", "tail"); bind("#pmSmDelayD", "delayDist");
  bind("#pmSmPress", "smoothPressure", "onchange", (el) => el.checked);
  bind("#pmSmScale", "scalable", "onchange", (el) => el.checked);
  bind("#pmSmDelay", "delay", "onchange", (el) => el.checked, true);
  bind("#pmSmFinish", "finish", "onchange", (el) => el.checked);
  bind("#pmSmSens", "sensors", "onchange", (el) => el.checked);
  $("#pmOutline").onchange = () => { prefs.outline = $("#pmOutline").value; savePrefs(); drawUI(); };
  $("#pmOutPaint").onchange = () => { prefs.outlinePaint = $("#pmOutPaint").checked; savePrefs(); };
  $("#pmPress").onchange = () => { prefs.pressure = $("#pmPress").checked; savePrefs(); toggleBrushMore(true); };
  if ($("#pmCurve")) pressureCurveEditor($("#pmCurve"), $("#pmCurveReset"));
  $("#pmReset").onclick = () => { prefs.brushRot = 0; prefs.texScale = 1; useBrush(curBrush(), true); toggleBrushMore(true); };
  const r = $("#optMore").getBoundingClientRect();
  pop.hidden = false;
  pop.style.left = Math.max(4, Math.min(innerWidth - pop.offsetWidth - 4, r.left - 120)) + "px";
  pop.style.top = r.bottom + 4 + "px";
}
const round2 = (v) => Math.round(v * 100) / 100;
// editor de la curva de presión general: horizontal = lo que aprieta el lápiz, vertical = la presión que recibe el pincel
function pressureCurveEditor(cv, reset) {
  const W = cv.width, H = cv.height, pad = 8;
  let pts = (prefs.pressureCurve || [[0, 0], [1, 1]]).map((q) => q.slice(0, 2));
  let drag = -1;
  const toPx = ([x, y]) => [pad + x * (W - 2 * pad), H - pad - y * (H - 2 * pad)];
  const fromEv = (e) => {
    const r = cv.getBoundingClientRect(), sx = W / r.width, sy = H / r.height;
    return [clamp(((e.clientX - r.left) * sx - pad) / (W - 2 * pad), 0, 1), clamp((H - pad - (e.clientY - r.top) * sy) / (H - 2 * pad), 0, 1)];
  };
  const save = () => {
    const straight = pts.length === 2 && pts[0][1] === 0 && pts[1][1] === 1;
    prefs.pressureCurve = straight ? null : pts.map(([x, y]) => [round2(x), round2(y)]);
    savePrefs();
  };
  const draw = () => {
    const g = cv.getContext("2d");
    g.clearRect(0, 0, W, H);
    g.strokeStyle = "#3a3a40"; g.lineWidth = 1;
    for (let i = 1; i < 4; i++) { const x = pad + i * (W - 2 * pad) / 4, y = pad + i * (H - 2 * pad) / 4; g.beginPath(); g.moveTo(x, pad); g.lineTo(x, H - pad); g.moveTo(pad, y); g.lineTo(W - pad, y); g.stroke(); }
    g.strokeStyle = "#5b9cff"; g.lineWidth = 2; g.beginPath();
    for (let i = 0; i <= 100; i++) { const [x, y] = toPx([i / 100, kCurveAt(pts, i / 100)]); i ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.stroke();
    for (const q of pts) { const [x, y] = toPx(q); g.fillStyle = "#fff"; g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); }
  };
  const near = (e) => { const r = cv.getBoundingClientRect(), k = W / r.width, m = [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; return pts.findIndex((q) => { const [x, y] = toPx(q); return Math.hypot(x - m[0], y - m[1]) < 9; }); };
  cv.onpointerdown = (e) => {
    e.preventDefault(); cv.setPointerCapture(e.pointerId);
    drag = near(e);
    if (drag < 0) { const q = fromEv(e); pts.push(q); pts.sort((a, b) => a[0] - b[0]); drag = pts.indexOf(q); }
    draw();
  };
  cv.onpointermove = (e) => {
    if (drag < 0) return;
    const [x, y] = fromEv(e), last = pts.length - 1;
    const lo = drag === 0 ? 0 : pts[drag - 1][0] + 0.01, hi = drag === last ? 1 : pts[drag + 1][0] - 0.01;
    pts[drag] = [drag === 0 ? 0 : drag === last ? 1 : clamp(x, lo, hi), y];  // los extremos solo suben y bajan
    draw();
  };
  cv.onpointerup = cv.onpointercancel = () => { if (drag >= 0) { drag = -1; save(); } };
  cv.ondblclick = (e) => { const i = near(e); if (i > 0 && i < pts.length - 1) { pts.splice(i, 1); save(); draw(); } };
  reset.onclick = () => { pts = [[0, 0], [1, 1]]; save(); draw(); };
  draw();
}

// velocidad del trazo como la mide Krita: px de PANTALLA por ms (no depende del zoom), promediada en las
// últimas muestras (al menos 3 y 5 px), con el tiempo entre eventos estimado como un promedio;
// se guarda normalizada (÷ 30, máximo 1) en cada punto del trazo
function speedStart(e) { return { x: e.clientX, y: e.clientY, t: e.timeStamp, buf: [], dt: 0, v: 0 }; }
function speedNext(sm, e) {
  const d = Math.hypot(e.clientX - sm.x, e.clientY - sm.y);
  if (d < 1e-6) return sm.v;
  const dt = Math.max(0.5, e.timeStamp - sm.t);
  sm.dt = sm.dt ? sm.dt * 0.8 + dt * 0.2 : dt;
  sm.x = e.clientX; sm.y = e.clientY; sm.t = e.timeStamp;
  sm.buf.push(d);
  if (sm.buf.length > 64) sm.buf.shift();
  let dist = 0, time = 0, n = 0;
  for (let i = sm.buf.length - 1; i >= 0; i--) {
    dist += sm.buf[i]; time += sm.dt; n++;
    if (n > 3 && dist > 5) break;
  }
  if (time > 0 && dist > 5) sm.v = Math.min(1, dist / time / 30);
  return sm.v;
}

// presión del lápiz (0-1); el mouse y el dedo cuentan como presión completa
function penPressure(e) {
  if (!prefs.pressure || e.pointerType !== "pen") return 1;
  const v = e.pressure > 0 ? Math.min(1, e.pressure) : 0.5;
  return prefs.pressureCurve ? kCurveAt(prefs.pressureCurve, v) : v;  // curva de presión general, como Krita
}
// datos del lápiz de un evento para el trazo: tiempo desde que empezó, inclinación y giro
function penExtra(ev, t0) {
  const o = { t: Math.max(0, Math.round(ev.timeStamp - t0)) };
  if (ev.pointerType === "pen") {
    if (ev.tiltX || ev.tiltY) { o.tx = ev.tiltX || 0; o.ty = ev.tiltY || 0; }
    if (ev.twist) o.tw = ev.twist > 180 ? ev.twist - 360 : ev.twist;
  }
  return o;
}
S.brushes = [];
function curBrush() {
  if (S.brushTweak && S.brushTweak.id === prefs.brushId) return S.brushTweak;  // ajustado en el panel (sin guardar)
  return BUILTIN_BRUSHES.concat(S.brushes).find((b) => b.id === prefs.brushId) || BUILTIN_BRUSHES[0];
}
// Como Krita («guardar los ajustes en los pinceles» mientras dure la sesión): al volver a un pincel vuelve con
// el tamaño, la opacidad y el flujo que le dejaste. fresh: con sus valores de fábrica.
S.brushTweaks = {};
function useBrush(b, fresh = false) {
  if (prefs.brushId && prefs.brushId !== b.id) S.brushTweaks[prefs.brushId] = { size: prefs.size, alpha: prefs.alpha, flow: prefs.flow };
  S.brushTweak = null;
  prefs.brushId = b.id;
  if (typeof noteRecentBrush === "function") noteRecentBrush(b.id);
  const tw = !fresh && S.brushTweaks[b.id];
  prefs.size = tw ? tw.size : Math.max(0.01, Math.min(1000, round2(b.size || 12)));
  prefs.alpha = tw ? tw.alpha : Math.max(1, Math.round((b.opacity ?? 1) * 100));
  prefs.flow = tw ? tw.flow : Math.max(1, Math.round((b.flow ?? 1) * 100));
  if (fresh) delete S.brushTweaks[b.id];
  savePrefs();
  if (S.tool !== "brush") setTool("brush"); else buildToolOptions();
  drawUI();
}
// ---------- panel de pinceles ----------
const SENS = { none: "Nada", pressure: "Presión", direction: "Dirección", random: "Azar", fade: "Desvanecer", speed: "Velocidad", strokeRandom: "Azar del trazo", tilt: "Inclinación",
  // nombres de Krita (pinceles importados con el lector nuevo)
  pressurein: "Presión máxima", tangentialpressure: "Rueda del aerógrafo", drawingangle: "Dirección", xtilt: "Inclinación X", ytilt: "Inclinación Y",
  ascension: "Dirección de la inclinación", declination: "Inclinación", rotation: "Giro del lápiz", fuzzy: "Azar", fuzzystroke: "Azar del trazo",
  distance: "Distancia", time: "Tiempo", perspective: "Perspectiva" };
S.brEdit = null;  // copia del pincel que se está ajustando
const PC_DUAL_NAMES = { normal: "Normal", multiply: "Multiplicar", screen: "Trama", add: "Añadir", lighten: "Aclarar", exclusion: "Exclusión",
  difference: "Diferencia", subtract: "Restar", linear_burn: "Subexposición lineal", color_dodge: "Sobreexponer color", color_burn: "Subexponer color",
  overlay: "Superponer", hard_light: "Luz fuerte", soft_light: "Luz suave", darken: "Oscurecer", hard_mix: "Mezcla definida", vivid_light: "Luz intensa",
  linear_light: "Luz lineal", pin_light: "Luz focal", lighter_color: "Color más claro", darker_color: "Color más oscuro", divide: "Dividir",
  hue: "Tono", saturation: "Saturación", color: "Color", luminosity: "Luminosidad" };
function brushGroups() {
  const g = ["Básicos"];
  for (const b of S.brushes) if (!g.includes(b.group || "Importados")) g.push(b.group || "Importados");
  return g;
}
// qué muestra la lista: «» todos, «g:<grupo>» o «t:<etiqueta>» (se recuerda, como la etiqueta elegida en Krita)
S.brSel = "";
function fillBrushSelect() {
  const sel = $("#brGroup");
  sel.innerHTML = "";
  sel.add(new Option("Todos los pinceles", ""));
  const og = (label, items, pre) => {
    const o = document.createElement("optgroup");
    o.label = label;
    for (const [v, txt] of items) o.appendChild(new Option(txt, pre + v));
    sel.appendChild(o);
  };
  og("Etiquetas", allTags().map((t) => [t, `${t} (${brushesWithTag(t).length})`]), "t:");
  og("Grupos", brushGroups().map((g) => [g, g]), "g:");
  if (![...sel.options].some((o) => o.value === S.brSel)) S.brSel = "";
  sel.value = S.brSel;
}
function openBrushes(keepScroll = false) {
  const cur = curBrush();
  fillBrushSelect();
  if (!keepScroll) $("#brFilter").value = "";
  S.brEdit = JSON.parse(JSON.stringify(cur));
  $("#brushDlg").hidden = false;
  buildBrushList();
  buildBrushEdit();
  if (!keepScroll) setTimeout(() => { const on = $("#brList .br-it.on"); if (on) on.scrollIntoView({ block: "center" }); }, 0);
  if (!keepScroll) refreshTags().then(() => { if (!$("#brushDlg").hidden) { fillBrushSelect(); afterTagChange(); } });
}
function showBrushGroup(g) { S.brSel = "g:" + g; fillBrushSelect(); buildBrushList(); }
let brObs = null;
function buildBrushList() {
  const list = $("#brList"), f = $("#brFilter").value.trim().toLowerCase(), sv = $("#brGroup").value;
  const grp = sv.startsWith("g:") ? sv.slice(2) : "", tag = sv.startsWith("t:") ? sv.slice(2) : "";
  list.innerHTML = "";
  if (brObs) brObs.disconnect();
  // las vistas previas se dibujan solo cuando se ven (puede haber cientos de pinceles)
  brObs = new IntersectionObserver((ents) => {
    for (const en of ents) {
      if (!en.isIntersecting) continue;
      const c = en.target, b = c._b;
      brObs.unobserve(c);
      const draw = (n) => { if (!brushPreview(c, b) && n < 20) setTimeout(() => draw(n + 1), 250); };
      draw(0);
    }
  }, { root: list });
  const all = BUILTIN_BRUSHES.concat(S.brushes);
  if (tag) list.appendChild(tagBar(tag, brushesWithTag(tag).length));
  let lastG = null, n = 0;
  for (const b of all) {
    const g = b.group || "Importados";
    if (grp && g !== grp) continue;
    if (tag && !hasTag(b, tag)) continue;
    if (f && !(b.name.toLowerCase().includes(f) || g.toLowerCase().includes(f))) continue;
    if (g !== lastG) {
      lastG = g;
      const h = document.createElement("div");
      h.className = "br-g";
      h.textContent = g;
      if (g !== "Básicos") {
        const x = document.createElement("button");
        x.textContent = "Borrar grupo"; x.title = "Borrar todos los pinceles de este grupo";
        x.onclick = (e) => { e.stopPropagation(); deleteBrush(b, true); };
        if (all.some((y) => y.group === g && !String(y.id).startsWith("u") && y.source)) {
          const rb = document.createElement("button");
          rb.textContent = "Reimportar";
          rb.title = "Volver a convertir los pinceles de este grupo con el importador actual (los que guardaste tú no se tocan)";
          rb.onclick = (e) => { e.stopPropagation(); reimportGroup(g); };
          h.appendChild(rb);
        }
        h.appendChild(x);
      }
      list.appendChild(h);
    }
    const d = document.createElement("div");
    d.className = "br-it" + (b.id === prefs.brushId ? " on" : "");
    d.setAttribute("translate", "no");
    d.title = b.name + (b.notes && b.notes.length ? "\n• " + b.notes.join("\n• ") : "");
    let c = null;
    if (b.thumb) {  // los importados traen su propia imagen (como en Krita); el trazo de muestra queda en el panel de la derecha
      d.classList.add("ico");
      const im = document.createElement("img");
      im.src = b.thumb; im.alt = ""; im.draggable = false; im.loading = "lazy";
      im.onerror = () => {  // si la imagen no está, se vuelve al trazo de muestra
        d.classList.remove("ico");
        const cv = document.createElement("canvas");
        cv.width = 220; cv.height = 60; cv._b = b;
        im.replaceWith(cv);
        brObs.observe(cv);
      };
      d.appendChild(im);
    } else {
      c = document.createElement("canvas");
      c.width = 220; c.height = 60; c._b = b;
      d.appendChild(c);
    }
    const nm = document.createElement("div");
    nm.className = "nm";
    nm.setAttribute("translate", "no");  // los nombres de los pinceles son datos (los importados vienen en inglés)
    nm.innerHTML = (b.erase ? "⌫ " : "") + esc(b.name) + (b.notes && b.notes.length ? ' <i title="Se aproxima: el motor de Krita original hace más cosas">≈</i>' : "");
    d.appendChild(nm);
    d.onclick = () => {
      useBrush(b);
      S.brEdit = JSON.parse(JSON.stringify(b));
      list.querySelectorAll(".br-it").forEach((x) => x.classList.toggle("on", x === d));
      buildBrushEdit();
    };
    d.ondblclick = () => { $("#brushDlg").hidden = true; };
    decorateBrushItem(d, b);  // estrella de favorito y clic derecho para las etiquetas (tags.js)
    list.appendChild(d);
    if (c) brObs.observe(c);
    n++;
  }
  if (!n) list.insertAdjacentHTML("beforeend", tag && !f
    ? `<div class="br-g">Esta etiqueta todavía no tiene pinceles. Ponla con clic derecho sobre un pincel (o mantenlo apretado en la tablet), o con «+ Etiqueta» a la derecha.</div>`
    : `<div class="br-g">Ningún pincel coincide.</div>`);
  $("#brInfo").textContent = `${all.length} pinceles · suelta aquí archivos .kpp, .bundle, .myb (con su _prev.png), .brushset, .gbr, .gih, .abr, .svg o imágenes para importarlos.`;
}
function buildBrushEdit() {
  const b = S.brEdit, el = $("#brEdit");
  if (!b) { el.innerHTML = ""; return; }
  const t = b.tip, d = b.dyn || (b.dyn = {});
  const pct = (v) => Math.round((v ?? 0) * 100);
  const range = (id, label, val, min, max, unit = "%") =>
    `<label class="row">${label}<input type="range" id="${id}" data-ks data-unit="${unit}" min="${min}" max="${max}" value="${val}"><span class="v" id="${id}V">${val}${unit}</span></label>`;
  const sensSel = (id, val, opts) => `<select id="${id}">${opts.map((k) => `<option value="${k}" ${k === val ? "selected" : ""}>${SENS[k]}</option>`).join("")}</select>`;
  const dynRow = (key, label) => {
    const dn = d[key];
    const multi = dn && dn.sensors ? `<option value="multi" selected>${dn.sensors.map((x) => SENS[x.sensor] || x.sensor).join(" × ")}</option>` : "";
    const opts = ["none", "pressure", "random", "fade", "speed", "direction", "declination", "time"];
    if (dn && dn.sensor && !dn.sensors && !opts.includes(dn.sensor)) opts.push(dn.sensor);  // un sensor de Krita que no está en la lista
    return `<label class="row">${label}${sensSel("bd_" + key, dn ? dn.sensor : "none", opts).replace("</select>", multi + "</select>")}
      <span class="v">${dn ? pct(dn.strength ?? 1) + "%" : ""}</span></label>
      ${dn ? range("bds_" + key, "  · fuerza", pct(dn.strength ?? 1), 0, 100) : ""}`;
  };
  el.innerHTML = `<h3 translate="no">${esc(b.name)}</h3><canvas class="big" id="brBig" width="620" height="140"></canvas>
    ${(b.notes || []).map((n) => `<div class="note">≈ ${esc(n)}</div>`).join("")}
    <div class="sec">Punta</div>
    ${t.kind === "auto" ? `
      <label class="row">Forma<select id="bt_shape"><option value="circle">Círculo</option><option value="rect">Cuadrado</option></select><span></span></label>
      <label class="row">Borde<select id="bt_prof"><option value="default">Lineal</option><option value="gauss">Gaussiano</option><option value="soft">Curva</option></select><span></span></label>
      ${range("bt_fade", "Suavidad", pct(t.fade), 0, 100)}
      ${range("bt_ratio", "Proporción", pct(t.ratio ?? 1), 2, 100)}
      ${range("bt_dens", "Densidad", pct(t.density ?? 1), 1, 100)}
      ${range("bt_rand", "Grano", pct(t.randomness ?? 0), 0, 100)}`
    : `<div class="muted">Punta de imagen: ${t.frames.length} ${t.frames.length > 1 ? "puntas (" + t.select + ")" : "punta"}, ${{ mask: "usa el color del pincel", color: "a color propio", light: "conserva la luminosidad" }[t.mode] || t.mode}</div>`}
    ${range("b_angle", "Ángulo", Math.round(b.angle || 0), -180, 180, "°")}
    ${range("b_sp", "Espaciado", pct(b.spacing ?? 0.1), 1, 300)}
    ${range("b_sc", "Dispersión", pct((b.scatter && b.scatter.amount) || 0), 0, 500)}
    <div class="sec">Dinámicas (qué cambia el trazo)</div>
    ${dynRow("size", "Tamaño")}${dynRow("opacity", "Opacidad")}${dynRow("flow", "Flujo")}
    <label class="row">Giro${sensSel("bd_rotation", d.rotation ? d.rotation.sensor : "none", ["none", "direction", "random", "pressure", "fade"])}<span></span></label>
    ${range("bj_size", "Azar tamaño", pct((b.jitter || {}).size), 0, 100)}
    ${range("bj_angle", "Azar giro", pct((b.jitter || {}).angle), 0, 100)}
    ${b.texture ? `<div class="sec">Textura</div>
      <label class="row">Usar<input type="checkbox" id="bx_on" ${b.texture.off ? "" : "checked"}><span></span></label>
      ${range("bx_str", "Fuerza", pct(b.texture.strength ?? 1), 0, 100)}
      ${range("bx_sc", "Escala", pct(b.texture.scale ?? 1), 5, 400)}` : ""}
    <div class="sec">Modo</div>
    <label class="row">Borrar<input type="checkbox" id="b_erase" ${b.erase ? "checked" : ""}><span class="v"></span></label>
    <label class="row" title="Lavar: el trazo entero llega como mucho a la opacidad del pincel. Acumular: cada estampa suma (como en Krita)">Pintura<select id="b_mode">
      <option value="wash" ${b.paintMode !== "buildup" ? "selected" : ""}>Lavar</option><option value="buildup" ${b.paintMode === "buildup" ? "selected" : ""}>Acumular</option></select><span></span></label>
    ${b.dual ? `<label class="row" title="Pincel doble de Procreate: la segunda punta se pinta junto con la primera y se combinan con el modo «${esc(PC_DUAL_NAMES[b.dual.op] || b.dual.op)}»">Segunda punta<input type="checkbox" id="b_dual" ${b.dual.off ? "" : "checked"}><span class="v">${esc(PC_DUAL_NAMES[b.dual.op] || b.dual.op)}</span></label>` : ""}
    ${b.mask ? `<label class="row" title="Un segundo pincel que recorta al principal (el «pincel enmascarado» de Krita): mezcla «${esc(b.mask.op)}»">Pincel de máscara<input type="checkbox" id="b_mask" ${b.mask.off ? "" : "checked"}><span class="v"></span></label>` : ""}
    ${b.airbrush ? `<div class="muted">Aerógrafo: ${Math.round(b.airbrush.rate)} estampas por segundo, también con el lápiz quieto</div>` : ""}
    <div class="btns">
      ${b.builtin ? "" : `<button id="brSave">Guardar cambios</button>`}
      <button id="brSaveNew">Guardar como nuevo…</button>
      ${b.builtin ? "" : `<button id="brDel" class="ghost danger">Borrar</button>`}
    </div>`;
  el.querySelector("h3").after(tagChips(b));
  ksAll(el);
  const big = $("#brBig");
  const redraw = () => { const draw = (n) => { if (!brushPreview(big, { ...b, size: Math.min(60, b.size || 12) }) && n < 20) setTimeout(() => draw(n + 1), 250); }; draw(0); };
  redraw();
  const changed = () => { applyBrEdit(); redraw(); };
  const bindR = (id, fn, unit = "%") => {
    const x = $("#" + id);
    if (x) x.oninput = () => { $("#" + id + "V").textContent = x.value + unit; fn(+x.value); changed(); };
  };
  if (t.kind === "auto") {
    $("#bt_shape").value = t.shape || "circle"; $("#bt_prof").value = t.profile || "default";
    $("#bt_shape").onchange = () => { t.shape = $("#bt_shape").value; changed(); };
    $("#bt_prof").onchange = () => { t.profile = $("#bt_prof").value; if (t.profile === "soft" && !t.curve) t.curve = [[0, 1], [1, 0]]; changed(); };
    bindR("bt_fade", (v) => (t.fade = v / 100));
    bindR("bt_ratio", (v) => (t.ratio = v / 100));
    bindR("bt_dens", (v) => (t.density = v / 100));
    bindR("bt_rand", (v) => (t.randomness = v / 100));
  }
  bindR("b_angle", (v) => (b.angle = v), "°");
  bindR("b_sp", (v) => { b.spacing = v / 100; b.autoSpacing = null; });
  bindR("b_sc", (v) => { b.scatter = v ? { amount: v / 100, x: true, y: true } : null; });
  bindR("bj_size", (v) => ((b.jitter ||= {}).size = v / 100));
  bindR("bj_angle", (v) => ((b.jitter ||= {}).angle = v / 100));
  for (const key of ["size", "opacity", "flow"]) {
    $("#bd_" + key).onchange = () => {
      const v = $("#bd_" + key).value;
      if (v === "multi") return;
      if (v === "none") delete d[key];
      else d[key] = { sensor: v, curve: d[key] && d[key].sensor === v ? d[key].curve : (key === "size" ? [[0, 0.1], [1, 1]] : [[0, 0], [1, 1]]), strength: (d[key] && d[key].strength) ?? 1 };
      changed(); buildBrushEdit();
    };
    bindR("bds_" + key, (v) => { if (d[key]) d[key].strength = v / 100; });
  }
  $("#bd_rotation").onchange = () => {
    const v = $("#bd_rotation").value;
    if (v === "none") delete d.rotation; else d.rotation = { sensor: v, curve: [[0, 0], [1, 1]], strength: 1 };
    changed();
  };
  if (b.texture) {
    $("#bx_on").onchange = () => { b.texture.off = !$("#bx_on").checked; changed(); };
    bindR("bx_str", (v) => (b.texture.strength = v / 100));
    bindR("bx_sc", (v) => (b.texture.scale = v / 100));
  }
  $("#b_erase").onchange = () => { b.erase = $("#b_erase").checked; changed(); };
  $("#b_mode").onchange = () => { b.paintMode = $("#b_mode").value; changed(); };
  if ($("#b_mask")) $("#b_mask").onchange = () => { b.mask.off = !$("#b_mask").checked; changed(); };
  if ($("#b_dual")) $("#b_dual").onchange = () => { b.dual.off = !$("#b_dual").checked; changed(); };
  if ($("#brSave")) $("#brSave").onclick = async () => {
    try {
      const r = await api(`/api/brushes/${b.id}`, { method: "PUT", json: b });
      const i = S.brushes.findIndex((x) => x.id === b.id);
      if (i >= 0) S.brushes[i] = r;
      toast("Pincel guardado.");
      buildBrushList();
    } catch (e) { toast(e.message, true); }
  };
  $("#brSaveNew").onclick = async () => {
    const name = prompt("Nombre del pincel nuevo:", b.name + " (mío)");
    if (!name) return;
    try {
      const r = await api("/api/brushes", { method: "POST", json: { ...b, builtin: undefined, id: undefined, name, group: "Mis pinceles" } });
      S.brushes.push(r);
      useBrush(r);
      S.brEdit = JSON.parse(JSON.stringify(r));
      buildBrushList(); buildBrushEdit();
      toast(`Guardado en «Mis pinceles».`);
    } catch (e) { toast(e.message, true); }
  };
  if ($("#brDel")) $("#brDel").onclick = () => deleteBrush(b, false);
}
// los ajustes valen al tiro para pintar (sin guardar); "Guardar" los deja en el pincel
function applyBrEdit() {
  const b = S.brEdit;
  if (!b) return;
  const tgt = BUILTIN_BRUSHES.concat(S.brushes).find((x) => x.id === b.id);
  if (tgt) { S.brushTweak = JSON.parse(JSON.stringify(b)); prefs.brushId = b.id; }
  if (S.tool === "brush") buildToolOptions();
}
async function deleteBrush(b, group) {
  const q = group ? `¿Borrar todos los pinceles del grupo «${b.group}»?` : `¿Borrar el pincel «${b.name}»?`;
  if (!confirm(q)) return;
  try {
    await api(`/api/brushes/${b.id}?group=${group}`, { method: "DELETE" });
    refreshTags();
    S.brushes = S.brushes.filter((x) => (group ? x.group !== b.group : x.id !== b.id));
    if (!BUILTIN_BRUSHES.concat(S.brushes).some((x) => x.id === prefs.brushId)) useBrush(BUILTIN_BRUSHES[0]);
    S.brEdit = JSON.parse(JSON.stringify(curBrush()));
    openBrushes();
  } catch (e) { toast(e.message, true); }
}
// Reimportar: vuelve a convertir un grupo con el importador actual (mismos ids: sigue elegido y en la paleta)
async function reimportGroup(g, files) {
  if (!files && !confirm(`¿Reimportar «${g}» con la conversión actual?\n\nLos pinceles de este grupo se reemplazan por la versión nueva. Si cambiaste alguno con «Guardar cambios», ese cambio se pierde (los que guardaste como nuevos no se tocan). Lo que ya pintaste no cambia.`)) return;
  const fd = new FormData();
  fd.append("group", g);
  for (const f of files || []) fd.append("files", f, f.name);
  status(`Reimportando «${g}»…`, true);
  try {
    const r = await fetch("/api/brushes/reimport", { method: "POST", body: fd });
    const j = await r.json().catch(() => ({}));
    if (r.status === 409 && j.detail === "need_files") {
      status("", false);
      alert(`«${g}» se importó antes de que el programa guardara los archivos originales.\n\nElige los archivos de ese grupo (el .bundle, .brushset, .kpp, .myb…). Desde ahora quedan guardados y la próxima vez se reimporta en un paso.`);
      const inp = document.createElement("input");
      inp.type = "file"; inp.multiple = true; inp.accept = $("#brFile").accept;
      inp.onchange = () => { if (inp.files.length) reimportGroup(g, [...inp.files]); };
      inp.click();
      return;
    }
    if (!r.ok) throw new Error(j.detail || r.statusText);
    S.brushes = S.brushes.filter((x) => x.group !== g || String(x.id).startsWith("u"));
    S.brushes.push(...j.brushes);
    const cur = BUILTIN_BRUSHES.concat(S.brushes).find((x) => x.id === prefs.brushId);
    if (cur) useBrush(cur); else useBrush(BUILTIN_BRUSHES[0]);
    status("", false);
    const approx = j.brushes.filter((b) => b.notes && b.notes.length).length;
    toast(`«${g}»: ${j.brushes.length} pinceles reimportados.${approx ? ` ${approx} se aproximan (≈).` : ""}${j.warnings.length ? "\n" + j.warnings.slice(0, 4).join("\n") : ""}`);
    openBrushes();
    showBrushGroup(g);
  } catch (e) { status("", false); toast("No se pudo reimportar: " + e.message, true); }
}
async function importBrushFiles(files) {
  if (!files.length) return;
  const fd = new FormData();
  for (const f of files) fd.append("files", f, f.name);
  status(`Importando ${files.length} archivo(s) de pinceles…`, true);
  try {
    const r = await fetch("/api/brushes/import", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.statusText);
    const j = await r.json();
    S.brushes.push(...j.added);
    status("", false);
    const approx = j.added.filter((b) => b.notes && b.notes.length).length;
    toast(`Importados ${j.added.length} pinceles.${approx ? ` ${approx} se aproximan (marcados con ≈).` : ""}${j.warnings.length ? "\n" + j.warnings.slice(0, 5).join("\n") : ""}`, !j.added.length);
    if (!$("#brushDlg").hidden) {
      const g = j.added[0] && j.added[0].group;
      openBrushes();
      if (g) showBrushGroup(g);
    }
  } catch (e) { status("", false); toast("No se pudieron importar: " + e.message, true); }
}
$("#brClose").onclick = () => ($("#brushDlg").hidden = true);
$("#brFilter").oninput = buildBrushList;
$("#brGroup").onchange = () => { S.brSel = $("#brGroup").value; buildBrushList(); };
$("#brKrTags").onclick = () => importKritaTags();
$("#brImport").onclick = () => $("#brFile").click();
$("#brFile").onchange = () => { importBrushFiles([...$("#brFile").files]); $("#brFile").value = ""; };
{
  const dl = $("#brushDlg");
  dl.addEventListener("dragover", (e) => { e.preventDefault(); e.stopPropagation(); $("#brList").classList.add("drop"); });
  dl.addEventListener("dragleave", () => $("#brList").classList.remove("drop"));
  dl.addEventListener("drop", (e) => { e.preventDefault(); e.stopPropagation(); $("#brList").classList.remove("drop"); importBrushFiles([...e.dataTransfer.files]); });
}

async function loadBrushes() {
  try {
    const j = await api("/api/brushes");
    S.brushes = j.brushes || [];
    if (j.tags) { setTags(j.tags); seedTags(); }
  } catch (_) { S.brushes = []; }
  if (S.tool === "brush") buildToolOptions();
}

// ---------- simetría del lienzo (reflejo horizontal / vertical de los trazos) ----------
// Los botones aparecen en la barra de opciones solo con el Pincel (también en modo borrador) y con Restaurar;
// los ejes y sus asas sobre el lienzo, también solo con esas herramientas. La posición de los ejes es de cada
// página (en esta pestaña); encendido, oculto y bloqueado se recuerdan en este dispositivo.
const SYM_TOOLS = ["brush", "restore"];
const SYM_KEY = "craft-simetria-lienzo-v1";  // el mismo que usaba el complemento: se conservan sus ajustes
const SYM = { def: {}, pages: new WeakMap(), moving: null, nodes: null };
try { SYM.def = JSON.parse(localStorage.getItem(SYM_KEY) || "{}") || {}; } catch (_) { SYM.def = {}; }
const SYM_LABEL = { x: "Reflejo horizontal (izquierda ↔ derecha)", y: "Reflejo vertical (arriba ↔ abajo)" };
const SYM_ICON = {
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3 3 21h7zM14 3l7 18h-7z" fill="currentColor"/><path d="M12 2v20" stroke="currentColor"/></svg>',
  y: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 18-7v7zM3 14l18 7v-7z" fill="currentColor"/><path d="M2 12h20" stroke="currentColor"/></svg>',
};
function symState(page = curPage()) {
  if (!page) return null;
  if (!SYM.pages.has(page)) {
    const d = SYM.def;
    SYM.pages.set(page, {
      x: { on: !!(d.x && d.x.on), hidden: !!(d.x && d.x.hidden), locked: !!(d.x && d.x.locked), pos: page.w / 2 },
      y: { on: !!(d.y && d.y.on), hidden: !!(d.y && d.y.hidden), locked: !!(d.y && d.y.locked), pos: page.h / 2 },
    });
  }
  return SYM.pages.get(page);
}
function symRemember() {
  const st = symState();
  if (!st) return;
  SYM.def = Object.fromEntries(["x", "y"].map((k) => [k, { on: st[k].on, hidden: st[k].hidden, locked: st[k].locked }]));
  try { localStorage.setItem(SYM_KEY, JSON.stringify(SYM.def)); } catch (_) { /* sin almacenamiento: igual funciona */ }
}
// al empezar un trazo: guarda en él los ejes activos (se dibuja reflejado en render.js / raster.js)
function symTag(s) {
  const st = symState();
  if (!st || !(st.x.on || st.y.on) || !SYM_TOOLS.includes(s.type)) return;
  // estos motores leen los píxeles del lugar donde pintan: reflejarlos daría otra cosa
  if ((s.b && s.b.smudge && !s.b.erase) || (s.b && s.b.blend === "parallel")) {
    toast("Este pincel de mezcla, clon, filtro o fusión Parallel no admite simetría: el trazo va sin reflejo.", false, 3500);
    return;
  }
  s.craftSymmetry = { version: 1, horizontal: st.x.on, vertical: st.y.on, x: st.x.pos, y: st.y.pos };
}
const symCtlHtml = () => `<span class="sym-ctl" role="group" aria-label="Simetría de trazos">${["x", "y"].map((k) =>
  `<span class="sym-pair"><button type="button" class="sym-btn" id="sym_${k}" title="${SYM_LABEL[k]}" aria-label="${SYM_LABEL[k]}">${SYM_ICON[k]}</button><button type="button" class="sym-opt" id="symo_${k}" title="Opciones: ${SYM_LABEL[k]}" aria-haspopup="dialog">▾</button></span>`).join("")}</span>`;
function symWire() {
  for (const k of ["x", "y"]) {
    const b = $(`#sym_${k}`), o = $(`#symo_${k}`);
    if (!b) continue;
    b.onclick = () => { const st = symState(); if (st) { st[k].on = !st[k].on; symRemember(); symRefresh(); } };
    o.onclick = () => symOptions(k, o);
  }
  symRefresh();
}
function symNodes() {  // los ejes (líneas) y sus asas, sobre el lienzo
  if (SYM.nodes) return SYM.nodes;
  const ns = "http://www.w3.org/2000/svg", axes = document.createElementNS(ns, "svg");
  axes.id = "symAxes"; axes.setAttribute("aria-hidden", "true");
  vp.appendChild(axes);
  const nodes = {};
  for (const k of ["x", "y"]) {
    const line = document.createElementNS(ns, "line"), handle = document.createElement("button");
    handle.type = "button"; handle.className = "sym-handle"; handle.innerHTML = SYM_ICON[k];
    handle.title = `${SYM_LABEL[k]}: arrastra para mover el eje · doble clic: centrar · flechas: ajustar (Mayús: 10 px)`;
    axes.appendChild(line); vp.appendChild(handle);
    nodes[k] = { line, handle };
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || SYM.moving || S.space) return;
      const st = symState();
      if (!st || st[k].locked || st[k].hidden) return;
      e.preventDefault(); e.stopPropagation();
      SYM.moving = { k, id: e.pointerId, start: st[k].pos, page: curPage() };
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener("pointermove", (e) => {
      e.stopPropagation();
      const m = SYM.moving;
      if (!m || m.id !== e.pointerId || m.k !== k) return;
      if (m.page !== curPage()) { SYM.moving = null; return; }
      const r = vp.getBoundingClientRect(), pt = scrToImg(e.clientX - r.left, e.clientY - r.top);
      symState()[k].pos = pt[k === "x" ? 0 : 1];
      symRefresh();
    });
    const finish = (e) => {
      e.stopPropagation();
      const m = SYM.moving;
      if (!m || m.id !== e.pointerId || m.k !== k) return;
      if (e.type === "pointercancel" && m.page === curPage()) symState()[k].pos = m.start;
      SYM.moving = null;
      if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
      symRefresh();
    };
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) handle.addEventListener(ev, finish);
    handle.addEventListener("dblclick", (e) => { e.stopPropagation(); symCenter(k); });
    handle.addEventListener("keydown", (e) => {
      e.stopPropagation();
      const st = symState();
      if (!st || st[k].locked || st[k].hidden) return;
      const d = k === "x" ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1 };
      if (d[e.key]) { e.preventDefault(); st[k].pos += d[e.key] * (e.shiftKey ? 10 : 1); symRefresh(); }
      if (e.key === "Home") { e.preventDefault(); symCenter(k); }
    });
  }
  return (SYM.nodes = nodes);
}
function symCenter(k) {
  const p = curPage(), st = symState();
  if (!st || st[k].locked || st[k].hidden) return;
  st[k].pos = (k === "x" ? p.w : p.h) / 2;
  symRefresh();
}
function symRefresh() {
  const p = curPage(), st = symState(p), tool = SYM_TOOLS.includes(S.tool);
  for (const k of ["x", "y"]) {
    const b = $(`#sym_${k}`);
    if (b) { b.setAttribute("aria-pressed", String(!!(st && st[k].on))); b.disabled = $(`#symo_${k}`).disabled = !p; }
  }
  if (!SYM.nodes && !(tool && st && (st.x.on || st.y.on))) return;  // nada que mostrar todavía
  const nodes = symNodes();
  for (const k of ["x", "y"]) {
    const { line, handle } = nodes[k];
    const visible = tool && !!st && st[k].on && !st[k].hidden;
    line.style.display = visible ? "" : "none";
    handle.hidden = !visible || st[k].locked;
    if (!visible) continue;
    const pos = st[k].pos;
    const a = imgToScr(k === "x" ? pos : 0, k === "y" ? pos : 0), z = imgToScr(k === "x" ? pos : p.w, k === "y" ? pos : p.h);
    const dx = z[0] - a[0], dy = z[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const ext = Math.hypot(vp.clientWidth, vp.clientHeight) + Math.hypot(a[0], a[1]);
    line.setAttribute("x1", a[0] - dx / len * ext); line.setAttribute("y1", a[1] - dy / len * ext);
    line.setAttribute("x2", a[0] + dx / len * ext); line.setAttribute("y2", a[1] + dy / len * ext);
    // el asa va donde el eje cruza cerca del centro de la vista: se alcanza con zoom y desplazamiento
    const an = k === "x" ? [vp.clientWidth / 2, vp.clientHeight * 0.42] : [vp.clientWidth * 0.34, vp.clientHeight / 2];
    const t = ((an[0] - a[0]) * dx + (an[1] - a[1]) * dy) / (len * len);
    handle.style.left = `${a[0] + t * dx}px`; handle.style.top = `${a[1] + t * dy}px`;
  }
}
let symPop = null;
function symOptions(k, anchor) {
  if (symPop) { const same = symPop.k === k; symPop.close(); if (same) return; }
  const p = curPage(), st = symState(p);
  if (!st) return;
  const ax = st[k], el = document.createElement("div");
  el.className = "menu-pop sym-pop";
  el.innerHTML = `<div class="sym-h">${SYM_LABEL[k]}</div>
    <label><input type="checkbox" data-o="on"> Activar reflejo</label>
    <label><input type="checkbox" data-o="hidden"> Ocultar el eje (también impide moverlo)</label>
    <label><input type="checkbox" data-o="locked"> Bloquear la posición del eje</label>
    <label>Posición ${k.toUpperCase()} (px) <input type="number" step="0.1" data-pos></label>
    <button type="button" data-center>Centrar en el lienzo</button>
    <p>Arrastra el asa del eje para moverlo. Con los dos reflejos activos salen cuatro copias del trazo. Solo afecta a los trazos nuevos.</p>`;
  document.body.appendChild(el);
  const r = anchor.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8)) + "px";
  el.style.top = (r.bottom + 4) + "px";
  const pos = el.querySelector("[data-pos]"), cen = el.querySelector("[data-center]");
  const sync = () => { pos.value = String(Math.round(ax.pos * 10) / 10); pos.disabled = cen.disabled = ax.locked || ax.hidden; };
  for (const key of ["on", "hidden", "locked"]) {
    const inp = el.querySelector(`[data-o="${key}"]`);
    inp.checked = ax[key];
    inp.onchange = () => { if (p !== curPage()) return close(); ax[key] = inp.checked; sync(); symRemember(); symRefresh(); };
  }
  pos.onkeydown = (e) => e.stopPropagation();
  pos.onchange = () => {
    if (p !== curPage()) return close();
    const n = pos.valueAsNumber;
    if (Number.isFinite(n) && !ax.locked && !ax.hidden) ax.pos = n;
    sync(); symRefresh();
  };
  cen.onclick = () => { if (p !== curPage()) return close(); symCenter(k); sync(); };
  const out = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target)) close(); };
  const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  function close() { el.remove(); document.removeEventListener("pointerdown", out, true); document.removeEventListener("keydown", key, true); symPop = null; }
  document.addEventListener("pointerdown", out, true);
  document.addEventListener("keydown", key, true);
  symPop = { k, close };
  sync();
}
function buildToolOptions() {
  const t = toolById(S.tool);
  $("#optTool").innerHTML = `${ICON[t.id]}<b>${t.name}</b>`;
  const o = $("#toolOpts");
  const sizeCtl = (brush) => brush
    ? `<input type="range" id="optSize" data-ks data-label="Tamaño" data-unit="px" data-dec="2" data-exp="3" min="0.01" max="1000" step="0.01" value="${prefs.size}" title="Doble clic para escribirlo · ↑↓ o flechas: ±1 px · Mayús al arrastrar: fino">`
    : `<input type="range" id="optSize" data-ks data-label="Tamaño" data-unit="px" data-exp="2" min="1" max="300" value="${Math.max(1, Math.round(prefs.size))}" title="Doble clic para escribirlo · ↑↓: ±1 px">`;
  if (S.tool === "brush") {
    const cb = curBrush();
    o.innerHTML = `<button id="optBrush" class="brush-pick" title="Elegir pincel (B dos veces)"><canvas width="96" height="26"></canvas><span translate="no">${esc(cb.name)}</span>▾</button>
      <input type="range" id="optAlpha" data-ks data-label="Opacidad" data-unit="%" min="1" max="100" value="${prefs.alpha}" title="Doble clic para escribirla · ↑↓: ±1 %">
      ${sizeCtl(true)}
      <button id="optMore" class="ks-more" title="Más opciones del pincel: flujo, rotación, escala de la textura, suavizado y presión">▾</button>
      <label>Color <input type="color" id="optFg" value="${prefs.fg}"></label>
      <button id="optErase" class="opt-erase ${S.eraseMode ? "on" : ""}" title="Modo borrador: el pincel borra en vez de pintar${krKeys() ? " (E)" : ""}">Borrador</button>
      ${symCtlHtml()}
      <span class="hint">${(cb.erase !== !!S.eraseMode) ? "Ahora borra la pintura de la capa · " : ""}Mayús+arrastrar: tamaño · Mayús+clic: línea recta · Mayús mientras pintas: horizontal/vertical · Ctrl+clic: color · / pincel anterior${krKeys() ? " · V: línea" : ""}</span>`;
  } else if (S.tool === "magic") {
    const eng = prefs.magicEng || "lama", lm = S.lastMagic && S.lastMagic.project === S.project && S.lastMagic;
    o.innerHTML = sizeCtl(false) + `<label title="Con qué se reconstruye lo que pintas">Motor <select id="optMagicEng">
      ${Object.entries(MAGIC_ENG).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join("")}</select></label>
      <button id="optMagicRep" ${lm ? "" : "disabled"} title="${lm ? "Busca la misma marca cerca del mismo lugar en las otras páginas del capítulo y la borra igual" : "Primero borra una marca en esta página"}">Repetir en todas las páginas</button>
      <span class="hint">${MAGIC_ENG[eng].hint}</span>`;
  } else if (S.tool === "restore") {
    o.innerHTML = sizeCtl(false) + symCtlHtml() + `<span class="hint">Devuelve la imagen original donde pintes</span>`;
  } else if (S.tool === "text") {
    o.innerHTML = `<label>Fuente <select id="optFont">${fontOptions(prefs.textFont)}</select></label>
      <label>Color <input type="color" id="optFg" value="${prefs.fg}"></label><span class="hint">Arrastra para crear el cuadro · clic en un texto para editarlo</span>`;
  } else if (S.tool === "crop") {
    const m = S.cropMode || "keep";
    o.innerHTML = `<label>Recorte <select id="optCropMode"><option value="keep">Dejar solo el área</option>
      <option value="cut_y">Quitar una franja a lo ancho (junta arriba y abajo)</option>
      <option value="cut_x">Quitar una franja a lo alto (junta izquierda y derecha)</option></select></label>
      <span id="cropInfo" class="crop-info" translate="no"></span>
      <button id="optCropGo" class="primary" title="Aplicar el recorte a esta página (Intro)">Recortar</button>
      <button id="optCropReset" title="Volver a empezar (Esc)">Reiniciar</button>
      <span class="hint">${m === "keep" ? "Arrastra un borde o una esquina, o dibuja el área que quieres dejar" : "Arrastra para marcar la franja que se quita"} · lo rojo se quita</span>`;
    $("#optCropMode").value = m;
    $("#optCropMode").onchange = (e) => { S.cropMode = e.target.value; S.crop = null; buildToolOptions(); drawUI(); };
    $("#optCropGo").onclick = () => cropApply();
    $("#optCropReset").onclick = () => { S.crop = null; cropInfo(); drawUI(); };
    cropInfo();
  } else if (S.tool === "read") {
    o.innerHTML = `<label>Leer con <select id="optReader"><option value="ai">IA con imagen (onomatopeyas y letras dibujadas)</option>
      <option value="ocr">OCR local (texto normal, sin gastar IA)</option></select></label>
      <label class="chk" title="Si lo desmarcas, el texto solo se lee y queda en la lista para traducirlo después con la IA junto al resto (con todo el contexto)"><input type="checkbox" id="optReadTr" ${prefs.readTranslate === false ? "" : "checked"}> Traducir al leer</label>
      <label>Forma <select id="optReadShape"><option value="rect">Rectángulo</option><option value="lasso">Lazo (a mano)</option><option value="poly">Puntos (clic a clic)</option></select></label>
      <span class="hint">${{ rect: "Arrastra un rectángulo alrededor del texto", lasso: "Dibuja un contorno alrededor del texto (sirve para textos ladeados)",
        poly: "Haz clic en cada esquina; cierra con doble clic, Intro o clic en el primer punto · Retroceso borra el último · Esc cancela" }[prefs.readShape || "rect"]}
      · con Mayús: ${prefs.readTranslate === false ? "leer y traducir al tiro" : "solo leer (se traduce después con el resto)"}</span>`;
  } else if (S.tool === "select") {
    const sh = prefs.selShape || "rect", act = selActive();
    o.innerHTML = `<label>Forma <select id="optSelShape"><option value="rect">Rectángulo</option><option value="ellipse">Elipse</option>
      <option value="lasso">Lazo (a mano)</option><option value="poly">Puntos (clic a clic)</option><option value="wand">Varita (por color)</option></select></label>
      <label title="Mayús al empezar: añadir · Alt: quitar · Mayús+Alt: dejar solo lo común">Modo <select id="optSelOp"><option value="replace">Nueva</option>
      <option value="add">Añadir (Mayús)</option><option value="sub">Quitar (Alt)</option><option value="inter">Común (Mayús+Alt)</option></select></label>
      ${sh === "wand" ? `<input type="range" id="optSelTol" data-ks data-label="Tolerancia" min="0" max="255" value="${prefs.selTol ?? 40}">
      <label class="chk" title="Solo la zona pegada a donde hiciste clic; sin marcar: todo lo de un color parecido en la página"><input type="checkbox" id="optSelCont" ${prefs.selCont === false ? "" : "checked"}> Contigua</label>` : ""}
      <label title="De dónde salen los píxeles al copiar (y lo que mira la varita)">Copiar de <select id="optSelSrc"><option value="layer">La capa elegida (o el fondo)</option><option value="visible">Todo lo que se ve</option></select></label>
      <button id="optSelAll" title="Ctrl+A">Todo</button><button id="optSelInv" title="Ctrl+Alt+I">Invertir</button><button id="optSelNone" ${act ? "" : "disabled"} title="Ctrl+Mayús+A">Quitar</button>
      <input type="range" id="optSelPx" data-ks data-label="Borde" data-unit="px" min="1" max="100" value="${prefs.selPx || 4}" title="Cuántos píxeles agrandar, achicar o suavizar">
      <button id="optSelGrow" ${act ? "" : "disabled"} title="Agrandar la selección">+</button><button id="optSelShrink" ${act ? "" : "disabled"} title="Achicar la selección">−</button><button id="optSelFeather" ${act ? "" : "disabled"} title="Suavizar el borde (difuminado)">Suavizar</button>
      <span class="hint">${{ rect: "Arrastra un rectángulo", ellipse: "Arrastra una elipse", lasso: "Dibuja el contorno a mano",
        poly: "Clic en cada punto; cierra con doble clic, Intro o clic en el primero", wand: "Clic en un color: marca lo parecido" }[sh]}
      · Ctrl+C copia · Ctrl+V pega como capa nueva · Supr borra · Ctrl+T transforma · el pincel pinta solo adentro</span>`;
  } else if (S.tool === "box") {
    o.innerHTML = `<label>Color de la caja <input type="color" id="optBg" value="${prefs.bg}"></label><span class="hint">Arrastra sobre lo que quieras tapar</span>`;
  } else if (S.tool === "move") {
    o.innerHTML = `<label class="chk"><input type="checkbox" id="optFrames" ${prefs.frames ? "checked" : ""}> Mostrar marcos de texto</label>
      <span class="hint">Arrastra el círculo de arriba para girar · Mayús: de 15° en 15° · flechas: mover 1 px</span>`;
  } else if (S.tool === "zoom") {
    o.innerHTML = `<label class="chk" title="Cada toque aleja en vez de acercar"><input type="checkbox" id="optZoomOut" ${S.zoomOut ? "checked" : ""}> Alejar</label>
      <button id="optFit">Ajustar a la ventana</button><button id="opt100">100 %</button><span class="hint">Alt+clic para alejar · Ctrl+rueda en cualquier herramienta</span>`;
  } else if (S.tool === "eyedrop") {
    o.innerHTML = `<label class="chk"><input type="checkbox" id="optPickBg" ${S.pickBg ? "checked" : ""}> Al color de fondo</label>
      <span class="hint">Clic: color principal · Alt+clic: color de fondo</span>`;
  } else o.innerHTML = `<span class="hint">Arrastra para mover la vista</span>`;
  const sz = $("#optSize");
  if (sz) sz.oninput = () => { prefs.size = +sz.value; savePrefs(); drawUI(); };
  const al = $("#optAlpha");
  if (al) al.oninput = () => { prefs.alpha = +al.value; savePrefs(); };
  if ($("#optMore")) $("#optMore").onclick = (e) => { e.stopPropagation(); toggleBrushMore(); };
  if ($("#optErase")) $("#optErase").onclick = () => { S.eraseMode = !S.eraseMode; buildToolOptions(); };
  ksAll(o);
  const ob = $("#optBrush");
  if (ob) {
    ob.onclick = () => openBrushes();
    const c = ob.querySelector("canvas");
    const draw = () => { if (!brushPreview(c, { ...curBrush(), size: 12 }, "#e8e8ea")) setTimeout(draw, 300); };
    draw();
  }
  const fg = $("#optFg");
  if (fg) fg.oninput = () => setColor("fg", fg.value);
  const bg = $("#optBg");
  if (bg) bg.oninput = () => setColor("bg", bg.value);
  const fr = $("#optFrames");
  if (fr) fr.onchange = () => { prefs.frames = fr.checked; savePrefs(); drawUI(); };
  const ff = $("#optFont");
  if (ff) { ff.onchange = () => { prefs.textFont = ff.value; savePrefs(); }; fontPicker(ff); }
  if ($("#optFit")) $("#optFit").onclick = () => fitView();
  const me = $("#optMagicEng");
  if (me) { me.value = prefs.magicEng || "lama"; me.onchange = () => { prefs.magicEng = me.value; savePrefs(); buildToolOptions(); }; }
  const mr = $("#optMagicRep");
  if (mr) mr.onclick = () => magicRepeat();
  const rd = $("#optReader");
  if (rd) { rd.value = prefs.reader || "ai"; rd.onchange = () => { prefs.reader = rd.value; savePrefs(); }; }
  const rt = $("#optReadTr");
  if (rt) rt.onchange = () => { prefs.readTranslate = rt.checked; savePrefs(); buildToolOptions(); };
  const rs = $("#optReadShape");
  if (rs) { rs.value = prefs.readShape || "rect"; rs.onchange = () => { prefs.readShape = rs.value; S.poly = null; savePrefs(); buildToolOptions(); drawUI(); }; }
  const ss = $("#optSelShape");
  if (ss) {
    ss.value = prefs.selShape || "rect";
    ss.onchange = () => { prefs.selShape = ss.value; S.poly = null; savePrefs(); buildToolOptions(); drawUI(); };
    const so = $("#optSelOp"); so.value = prefs.selOp || "replace"; so.onchange = () => { prefs.selOp = so.value; savePrefs(); };
    const sc = $("#optSelSrc"); sc.value = prefs.selSrc || "layer"; sc.onchange = () => { prefs.selSrc = sc.value; savePrefs(); };
    const st = $("#optSelTol"); if (st) st.oninput = () => { prefs.selTol = +st.value; savePrefs(); };
    const sk = $("#optSelCont"); if (sk) sk.onchange = () => { prefs.selCont = sk.checked; savePrefs(); };
    $("#optSelAll").onclick = () => selAll();
    $("#optSelInv").onclick = () => selInvert();
    $("#optSelNone").onclick = () => selClear();
    const sp = $("#optSelPx"); sp.oninput = () => { prefs.selPx = +sp.value; savePrefs(); };
    $("#optSelGrow").onclick = () => selGrow(prefs.selPx || 4);
    $("#optSelShrink").onclick = () => selGrow(-(prefs.selPx || 4));
    $("#optSelFeather").onclick = () => selFeather(prefs.selPx || 4);
  }
  if ($("#opt100")) $("#opt100").onclick = () => zoomAt(1);
  const zo = $("#optZoomOut");
  if (zo) zo.onchange = () => { S.zoomOut = zo.checked; };
  const pb = $("#optPickBg");
  if (pb) pb.onchange = () => { S.pickBg = pb.checked; };
  if (symPop) symPop.close();
  symWire();  // simetría: sus botones (si esta herramienta los tiene) y los ejes sobre el lienzo
  if (typeof fitTrBar === "function") fitTrBar();  // otra herramienta, otras opciones: ¿cabe la barra de traducción?
}

// ---------- fuentes ----------
const WIN_FONTS = ["Arial", "Arial Black", "Comic Sans MS", "Impact", "Segoe UI", "Segoe Print", "Tahoma",
  "Trebuchet MS", "Verdana", "Georgia", "Times New Roman", "Courier New", "Yu Gothic UI", "Meiryo"];
// Las fuentes en grupos, con las favoritas (★) primero. Una favorita no se repite en su grupo.
// ---------- efectos del texto (Propiedades → Efectos; se dibujan en render.js: drawTextFx) ----------
// Estilos listos: se pueden ajustar después. Las medidas son fracción del tamaño de letra.
const FX_PRESETS = {
  eco: { name: "Eco", fx: { shadow: { on: true, copies: 2, dx: 0.05, dy: 0.05, color: "#8a8a8a", alpha: 0.85, blur: 0 } } },
  magia: { name: "Dorado brillante", fx: {
    grad: { on: true, colors: ["#fff4b8", "#f0c75e", "#b9811f"], angle: 90 },
    out2: { on: true, color: "#3b2a0e", w: 0.05 },
    glow: { on: true, color: "#ffe28a", size: 0.35, strength: 2 },
    shadow: { on: true, copies: 3, dx: -0.06, dy: -0.05, color: "#f5d27a", alpha: 0.45, blur: 0.08 } } },
  oro: { name: "Dorado y negro", fx: { grad: { on: true, colors: ["#d9c47c", "#111111", "#d9c47c"], angle: 90 } } },
  brillo: { name: "Borde blanco", fx: {
    grad: { on: true, colors: ["#f3dd8a", "#141414"], angle: 90 },
    out2: { on: true, color: "#ffffff", w: 0.1 },
    glow: { on: true, color: "#ffffff", size: 0.18, strength: 1 } } },
  multi: { name: "Multicolor", fx: { grad: { on: true, colors: ["#1c1c12", "#e9e6c2", "#202020", "#efb9ea"], angle: 0 } } },
  sombra: { name: "Sombra suave", fx: { shadow: { on: true, copies: 1, dx: 0.06, dy: 0.08, color: "#000000", alpha: 0.6, blur: 0.12 } } },
  grano: { name: "Granulado", fx: { grain: { on: true, amount: 0.4, size: 2, mode: "mix" } } },
  grito: { name: "Tembloroso", fx: {
    shake: { on: true, amount: 0.07, rot: 10, seed: 1 },
    shadow: { on: true, copies: 2, dx: 0.05, dy: 0.05, color: "#8a8a8a", alpha: 0.85, blur: 0 } } },
  arco: { name: "Arco dorado", fx: {
    arc: { on: true, bend: 0.3 },
    grad: { on: true, colors: ["#fff4b8", "#f0c75e", "#b9811f"], angle: 90 },
    out2: { on: true, color: "#3b2a0e", w: 0.05 },
    glow: { on: true, color: "#ffe28a", size: 0.35, strength: 2 } } },
  ola: { name: "Ondulado", fx: { wave: { on: true, amp: 0.18, len: 3.5, follow: true } } },
};
const FX_NAMES = { shake: "Temblor", arc: "Curva", wave: "Onda", grad: "Degradado", shadow: "Sombra / eco", glow: "Resplandor", out2: "Contorno exterior", grain: "Granulado" };
function fxSectionHtml(b) {
  const v = (k) => fxVal(b, k), on = (k) => fxOn(b, k);
  const pct = (path, min, max, step = 1) => {
    const [k, f] = path.split("."), val = Math.round(v(k)[f] * 100);
    return `<input type="range" data-fx="${path}" data-pct="1" min="${min}" max="${max}" step="${step}" value="${val}"><span class="val">${val}%</span>`;
  };
  const num = (path, min, max) => {
    const [k, f] = path.split("."), val = v(k)[f];
    return `<input type="range" data-fx="${path}" min="${min}" max="${max}" step="1" value="${val}"><span class="val">${val}</span>`;
  };
  const col = (path) => { const [k, f] = path.split("."); return `<input type="color" data-fx="${path}" value="${v(k)[f]}">`; };
  const blk = (k, body) => `<details class="fx-b" data-k="${k}" ${FX_OPEN.has(k) ? "open" : ""}><summary><label class="chk" onclick="event.stopPropagation()"><input type="checkbox" data-on="${k}" ${on(k) ? "checked" : ""}> ${FX_NAMES[k]}</label></summary>${body}</details>`;
  const g = v("grad"), vert = b.flow === "vertical";
  const nOn = Object.keys(FX_NAMES).filter((k) => on(k)).length;
  return `<div class="sec"><div class="sec-h">Efectos${nOn ? ` <span class="sec-n">${nOn} activo${nOn > 1 ? "s" : ""}</span>` : ""}</div>
    <div class="r"><span class="l">Estilo</span><select id="fxPreset"><option value="">Aplicar un estilo…</option>
      ${FX_MINE.length ? `<optgroup label="Mis estilos">${FX_MINE.map((x) => `<option value="u:${esc(x.id)}">${esc(x.name)}</option>`).join("")}</optgroup>` : ""}
      <optgroup label="Incluidos">${Object.entries(FX_PRESETS).map(([id, x]) => `<option value="${id}">${esc(x.name)}</option>`).join("")}</optgroup>
      <option value="none">Quitar todos los efectos</option></select></div>
    <div class="btns fx-mine"><button class="small" id="fxSave" title="Guarda los efectos de este texto como un estilo tuyo" ${hasFx(b) ? "" : "disabled"}>★ Guardar como estilo…</button></div>
    <details class="fx-b fx-mylist" data-k="_mine" ${FX_OPEN.has("_mine") ? "open" : ""}><summary>Mis estilos (${FX_MINE.length})</summary>
      ${FX_MINE.length ? FX_MINE.map((x) => `<div class="fx-st" data-id="${esc(x.id)}"><span class="nm" translate="no" title="${esc(x.name)}">${esc(x.name)}</span>
        <button class="small" data-a="use" title="Aplicar a este texto">Aplicar</button><button class="small" data-a="ren" title="Renombrar">✎</button><button class="small danger" data-a="del" title="Borrar este estilo">🗑</button></div>`).join("")
        : `<p class="info">Aún no tienes estilos. Ajusta los efectos de un texto y pulsa «★ Guardar como estilo…».</p>`}
    </details>
    ${blk("shake", `<div class="r"><span class="l">Movimiento</span>${pct("shake.amount", 0, 30)}</div>
      <div class="r"><span class="l">Giro</span>${num("shake.rot", 0, 40)}<span class="val">°</span></div>
      <div class="btns"><button class="small" id="fxSeed" title="Mueve las letras de otra forma (al azar, pero fija)">Otra variación</button></div>
      <p class="info">Cada letra se mueve y gira un poco. El azar es fijo: no cambia al mover o exportar.</p>`)}
    ${blk("arc", `<div class="r"><span class="l">Curvatura</span>${pct("arc.bend", -100, 100)}</div>
      <p class="info">${vert ? "No se aplica al texto vertical." : "Positivo: arco hacia arriba (las puntas bajan). Negativo: hacia abajo."}</p>`)}
    ${blk("wave", `<div class="r"><span class="l">Altura</span>${pct("wave.amp", 0, 80)}</div>
      <div class="r"><span class="l">Largo</span><input type="range" data-fx="wave.len" data-num="1" min="1" max="12" step="0.5" value="${v("wave").len}"><span class="val">${v("wave").len}</span></div>
      <div class="r"><span class="l"></span><label class="chk"><input type="checkbox" data-fx="wave.follow" ${v("wave").follow ? "checked" : ""}> Las letras siguen la inclinación de la onda</label></div>
      ${vert ? `<p class="info">No se aplica al texto vertical.</p>` : ""}`)}
    ${blk("grad", `<div class="r"><span class="l">Colores</span><span class="fx-cols">${(g.colors || []).map((c, i) =>
        `<input type="color" data-gc="${i}" value="${c}">`).join("")}</span>
        <button class="small" id="fxGAdd" title="Otro color" ${(g.colors || []).length >= 5 ? "disabled" : ""}>＋</button><button class="small" id="fxGDel" title="Quitar el último color" ${(g.colors || []).length <= 2 ? "disabled" : ""}>−</button></div>
      <div class="r"><span class="l">Dirección</span><select data-fx="grad.angle" data-num="1">
        ${[[90, "De arriba a abajo"], [270, "De abajo a arriba"], [0, "De izquierda a derecha"], [180, "De derecha a izquierda"], [45, "Diagonal ↘"], [135, "Diagonal ↙"]]
          .map(([a, t]) => `<option value="${a}" ${+g.angle === a ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      <p class="info">Reemplaza el color del texto (también los colores por partes).</p>`)}
    ${blk("shadow", `<div class="r"><span class="l">Copias</span>${num("shadow.copies", 1, 8)}</div>
      <div class="r"><span class="l">Distancia X</span>${pct("shadow.dx", -40, 40)}</div>
      <div class="r"><span class="l">Distancia Y</span>${pct("shadow.dy", -40, 40)}</div>
      <div class="r"><span class="l">Color</span>${col("shadow.color")}</div>
      <div class="r"><span class="l">Opacidad</span>${pct("shadow.alpha", 5, 100)}</div>
      <div class="r"><span class="l">Difuminado</span>${pct("shadow.blur", 0, 60)}</div>
      <p class="info">Con 1 copia es una sombra; con varias, un eco o estela (cada copia más clara).</p>`)}
    ${blk("glow", `<div class="r"><span class="l">Color</span>${col("glow.color")}</div>
      <div class="r"><span class="l">Tamaño</span>${pct("glow.size", 5, 120)}</div>
      <div class="r"><span class="l">Intensidad</span>${num("glow.strength", 1, 4)}</div>`)}
    ${blk("out2", `<div class="r"><span class="l">Color</span>${col("out2.color")}</div>
      <div class="r"><span class="l">Grosor</span>${pct("out2.w", 2, 50)}</div>
      <p class="info">Un segundo contorno por fuera del de «Contorno».</p>`)}
    ${blk("grain", `<div class="r"><span class="l">Cantidad</span>${pct("grain.amount", 5, 90)}</div>
      <div class="r"><span class="l">Tamaño</span>${num("grain.size", 1, 10)}</div>
      <div class="r"><span class="l">Tipo</span><select data-fx="grain.mode">
        ${[["mix", "Claro y oscuro"], ["dark", "Oscuro"], ["light", "Claro"]].map(([m, t]) => `<option value="${m}" ${v("grain").mode === m ? "selected" : ""}>${t}</option>`).join("")}</select></div>`)}
  </div>`;
}
function fxWire(b, ch) {
  const ensure = (k) => { b.fx ||= {}; b.fx[k] = { ...FX_DEF[k], ...(b.fx[k] || {}) }; return b.fx[k]; };
  // al desactivar un efecto se guardan sus ajustes (con on: false): al volver a marcarlo quedan como estaban.
  // Solo «Quitar todos los efectos» los borra.
  document.querySelectorAll("#props [data-on]").forEach((c) => (c.onchange = () => {
    const k = c.dataset.on;
    ensure(k).on = c.checked;
    if (c.checked) { c.closest("details").open = true; FX_OPEN.add(k); }
    ch(FX_NAMES[k], false);
  }));
  document.querySelectorAll("#props [data-fx]").forEach((inp) => {
    const [k, f] = inp.dataset.fx.split(".");
    const apply = (merge) => {
      const o = ensure(k);
      o[f] = inp.type === "checkbox" ? inp.checked : inp.dataset.pct ? +inp.value / 100 : inp.type === "range" || inp.dataset.num ? +inp.value : inp.value;
      if (!o.on) { o.on = true; const c = document.querySelector(`#props [data-on="${k}"]`); if (c) c.checked = true; }
      const lab = inp.nextElementSibling;
      if (lab && lab.classList.contains("val")) lab.textContent = inp.value + (inp.dataset.pct ? "%" : "");
      ch(FX_NAMES[k], merge);
    };
    inp.oninput = () => apply(true);
    if (inp.tagName === "SELECT" || inp.type === "checkbox") inp.onchange = () => apply(false);
  });
  document.querySelectorAll("#props [data-gc]").forEach((inp) => (inp.oninput = () => {
    const o = ensure("grad"); o.colors = [...o.colors]; o.colors[+inp.dataset.gc] = inp.value; o.on = true;
    const c = document.querySelector('#props [data-on="grad"]'); if (c) c.checked = true;
    ch("Degradado");
  }));
  const seed = $("#fxSeed");
  if (seed) seed.onclick = () => { const o = ensure("shake"); o.seed = (o.seed || 1) + 1; o.on = true; ch("Temblor: otra variación", false); };
  const add = $("#fxGAdd"), del = $("#fxGDel");
  if (add) add.onclick = () => { const o = ensure("grad"); o.colors = [...o.colors, o.colors[o.colors.length - 1] || "#ffffff"].slice(0, 5); o.on = true; ch("Degradado", false); buildProps(); };
  if (del) del.onclick = () => { const o = ensure("grad"); if (o.colors.length > 2) o.colors = o.colors.slice(0, -1); ch("Degradado", false); buildProps(); };
  const pre = $("#fxPreset");
  if (pre) pre.onchange = () => {
    const id = pre.value;
    if (!id) return;
    let name = "";
    if (id === "none") delete b.fx;
    else if (id.startsWith("u:")) {
      const st = FX_MINE.find((x) => x.id === id.slice(2));
      if (!st) return;
      b.fx = JSON.parse(JSON.stringify(st.fx)); name = st.name;
    } else { b.fx = JSON.parse(JSON.stringify(FX_PRESETS[id].fx)); name = FX_PRESETS[id].name; }
    ch(id === "none" ? "Quitar efectos" : "Estilo: " + name, false);
    buildProps();
  };
  document.querySelectorAll("#props details.fx-b").forEach((d) => d.addEventListener("toggle", () => {
    if (d.open) FX_OPEN.add(d.dataset.k); else FX_OPEN.delete(d.dataset.k);
    try { localStorage.setItem("mt_fx_open", JSON.stringify([...FX_OPEN])); } catch (_) {}
  }));
  const save = $("#fxSave");
  if (save) save.onclick = () => fxSaveStyle(b);
  document.querySelectorAll("#props .fx-st [data-a]").forEach((bt) => (bt.onclick = async () => {
    const st = FX_MINE.find((x) => x.id === bt.closest(".fx-st").dataset.id);
    if (!st) return;
    const a = bt.dataset.a;
    if (a === "use") { b.fx = JSON.parse(JSON.stringify(st.fx)); ch("Estilo: " + st.name, false); buildProps(); return; }
    if (a === "ren") {
      const n = (prompt("Nuevo nombre:", st.name) || "").trim().slice(0, 40);
      if (!n || n === st.name) return;
      st.name = n;
    } else {
      if (!confirm(`¿Borrar el estilo «${st.name}»? Los textos que ya lo usan no cambian.`)) return;
      FX_MINE = FX_MINE.filter((x) => x !== st);
    }
    await fxStoreMine();
    if (a === "del") toast(`Borrado: «${st.name}»`, false, 2500);
    buildProps();
  }));
}
// ---------- «Mis estilos»: combinaciones de efectos guardadas, de cada persona (en el programa) ----------
let FX_MINE = [], FX_MINE_USER = null;
// qué bloques de efectos tiene abiertos esta persona (al inicio, todos cerrados: la sección no crece sola)
const FX_OPEN = new Set((() => { try { return JSON.parse(localStorage.getItem("mt_fx_open") || "[]"); } catch (_) { return []; } })());
const fxUser = () => { const u = typeof meUser === "function" ? meUser() : null; return u ? u.name : ""; };
async function fxLoadMine() {
  const u = fxUser();
  if (u === FX_MINE_USER) return;
  FX_MINE_USER = u;
  try {
    FX_MINE = u ? (await api(`/api/fx_styles?user=${encodeURIComponent(u)}`)).styles || []
      : JSON.parse(localStorage.getItem("mt_fx_styles") || "[]");
  } catch (_) { FX_MINE = []; }
  if (S.sel) buildProps();
}
async function fxStoreMine() {
  const u = fxUser();
  try {
    if (u) await api("/api/fx_styles", { method: "PUT", json: { user: u, styles: FX_MINE } });
    else localStorage.setItem("mt_fx_styles", JSON.stringify(FX_MINE));
  } catch (e) { toast("No se pudo guardar el estilo: " + e.message, true); }
}
async function fxSaveStyle(b) {
  if (!hasFx(b)) return;
  const name = (prompt("Nombre del estilo:", "Mi estilo " + (FX_MINE.length + 1)) || "").trim().slice(0, 40);
  if (!name) return;
  // solo lo que está activo
  const fx = Object.fromEntries(Object.entries(b.fx).filter(([, v]) => v && v.on).map(([k, v]) => [k, JSON.parse(JSON.stringify(v))]));
  const same = FX_MINE.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (same) {
    if (!confirm(`Ya tienes un estilo «${same.name}». ¿Reemplazarlo?`)) return;
    same.fx = fx;
  } else FX_MINE.push({ id: Math.random().toString(36).slice(2, 10), name, fx });
  await fxStoreMine();
  toast(`Guardado: «${name}». Está en Estilo → Mis estilos.`, false, 3500);
  buildProps();
}
// ---------- secciones plegables en Propiedades (Texto, Carácter, Contorno, Efectos…) ----------
// Toca el título para plegar o desplegar. Se recuerda por persona y por sección (en este navegador).
// Doble toque en un título: deja abierta solo esa. Los botones ⊟/⊞ del primer título pliegan o abren todas.
const SEC_KEY = () => "mt_secs_closed:" + (fxUser() || "-");
const esTxt = (n) => (window.I18N && I18N.esText ? I18N.esText(n) : n.textContent);  // en español aunque se vea traducido
const secName = (h) => (h.firstChild && h.firstChild.nodeType === 3 ? esTxt(h.firstChild) : esTxt(h))
  .replace(/[0-9]+/g, "#").replace(/\s+/g, " ").trim().toLowerCase();
function secClosed() { try { return new Set(JSON.parse(localStorage.getItem(SEC_KEY()) || "[]")); } catch (_) { return new Set(); } }
function secStore(set) { try { localStorage.setItem(SEC_KEY(), JSON.stringify([...set])); } catch (_) {} }
function secEnhance(box) {
  const heads = [...box.querySelectorAll(":scope > .sec > .sec-h")];
  if (!heads.length) return;
  const closed = secClosed();
  const setAll = (close) => {
    const c = secClosed();
    heads.forEach((h) => { h.parentElement.classList.toggle("closed", close); close ? c.add(h.dataset.sec) : c.delete(h.dataset.sec); });
    secStore(c);
  };
  heads.forEach((h, i) => {
    if (h.dataset.sec) return;
    const name = secName(h);
    h.dataset.sec = name;
    h.classList.add("fold");
    h.title = "Toca para plegar o desplegar · doble toque: dejar solo esta abierta";
    h.parentElement.classList.toggle("closed", closed.has(name));
    h.onclick = (e) => {
      if (e.target.closest("button, input, select, label")) return;
      const c = secClosed(), sec = h.parentElement, now = !sec.classList.contains("closed");
      sec.classList.toggle("closed", now);
      now ? c.add(name) : c.delete(name);
      secStore(c);
    };
    h.ondblclick = (e) => {
      if (e.target.closest("button, input, select, label")) return;
      const c = secClosed();
      heads.forEach((o) => { const cl = o !== h; o.parentElement.classList.toggle("closed", cl); cl ? c.add(o.dataset.sec) : c.delete(o.dataset.sec); });
      secStore(c);
    };
    if (i === 0 && heads.length > 2) {
      const t = document.createElement("span");
      t.className = "sec-all";
      t.innerHTML = `<button class="small" data-f="1" title="Plegar todas las secciones">⊟</button><button class="small" data-f="0" title="Desplegar todas las secciones">⊞</button>`;
      t.onclick = (e) => { const bt = e.target.closest("button"); if (bt) { e.stopPropagation(); setAll(bt.dataset.f === "1"); } };
      h.appendChild(t);
    }
  });
}
setTimeout(() => {
  const box = $("#props");
  if (!box) return;
  secEnhance(box);
  new MutationObserver(() => secEnhance(box)).observe(box, { childList: true });
}, 0);
setTimeout(fxLoadMine, 0);
setInterval(fxLoadMine, 4000);  // otra persona entró con su nombre: sus estilos
function fontCatalog() {
  const prog = ["Comic Neue", "Bangers"], mine = (S.fonts || []).map((f) => f.family);
  const sysAll = (S.sysFonts || []).map((f) => f.family);
  // las instaladas en el PC (se cargan desde el PC, así que también se ven en la tablet); si no se pudieron
  // leer, la lista corta de siempre, que solo se ve donde esté instalada
  const pc = sysAll.length ? sysAll.filter((f) => !prog.includes(f) && !mine.includes(f)) : WIN_FONTS;
  const all = new Set([...prog, ...mine, ...pc]);
  const favs = (S.fontFavs || []).filter((f) => all.has(f)), fav = new Set(favs);
  const groups = [];
  if (favs.length) groups.push({ label: "★ Favoritas", fonts: favs });
  groups.push({ label: "Del programa", fonts: prog.filter((f) => !fav.has(f)) });
  if (mine.length) groups.push({ label: "Tus fuentes", fonts: mine.filter((f) => !fav.has(f)) });
  groups.push({ label: sysAll.length ? `Instaladas en el PC (${pc.length})` : "De Windows", fonts: pc.filter((f) => !fav.has(f)) });
  return groups.filter((g) => g.fonts.length);
}
function fontOptions(cur) {
  const opt = (v, label) => `<option value="${esc(v)}" ${v ? 'translate="no"' : ""} ${v === (cur || "") ? "selected" : ""}>${esc(label)}</option>`;
  let h = opt("", "Automática (según el tipo de texto)");
  const listed = new Set();
  for (const g of fontCatalog()) {
    h += `<optgroup label="${esc(g.label)}">${g.fonts.map((f) => opt(f, f)).join("")}</optgroup>`;
    g.fonts.forEach((f) => listed.add(f));
  }
  if (cur && !listed.has(cur)) h += opt(cur, cur);
  return h;
}
// ---------- selector de fuentes con buscador y favoritas ----------
// Se pone en lugar de un <select> de fuentes, que sigue ahí escondido (su valor y su onchange siguen igual).
async function toggleFontFav(f) {
  const before = (S.fontFavs || []).slice();
  S.fontFavs = before.includes(f) ? before.filter((x) => x !== f) : [...before, f];
  try { S.fontFavs = (await api("/api/fonts/favorites", { method: "PUT", json: { favorites: S.fontFavs } })).favorites; }
  catch (e) { S.fontFavs = before; toast("No se pudo guardar la favorita: " + e.message, true); }
}
function refreshFontSelects() {  // las listas abiertas en pantalla, con las favoritas nuevas arriba
  for (const sel of document.querySelectorAll("select#pFont, select#optFont, select#rF")) {
    const v = sel.value, first = sel.options[0] && sel.options[0].textContent;
    sel.innerHTML = fontOptions(v);
    sel.value = v;
    if (sel.id === "rF" && first) sel.options[0].textContent = first;
    if (sel._fpLabel) sel._fpLabel();
  }
}
const easyPreview = (f) => ["Comic Neue", "Bangers"].includes(f) || (S.fonts || []).some((x) => x.family === f);
function fontPicker(sel) {
  if (!sel || sel._fpLabel) return;
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "font-pick";
  sel._fpLabel = () => {
    const o = sel.selectedOptions[0], name = o ? o.textContent : "Automática";
    btn.textContent = ((S.fontFavs || []).includes(sel.value) ? "★ " : "") + name;
    btn.title = `Fuente: ${name} (clic para elegir; ☆ la marca como favorita)`;
    if (sel.value) { wantFont(sel.value); btn.style.fontFamily = `"${sel.value.replace(/"/g, "")}", ${FONT}`; } else btn.style.fontFamily = "";
  };
  sel.hidden = true;
  sel.after(btn);
  sel._fpLabel();
  sel.addEventListener("change", sel._fpLabel);
  btn.onclick = (e) => { e.preventDefault(); openFontPop(sel, btn); };
}
let fontPop = null;
function closeFontPop() {
  if (!fontPop) return;
  const st = fontPop;
  fontPop = null;
  document.removeEventListener("pointerdown", st.out, true);
  st.el.remove();
  if (st.changed) refreshFontSelects();
}
function openFontPop(sel, btn) {
  if (fontPop) { const same = fontPop.sel === sel; closeFontPop(); if (same) return; }
  const el = document.createElement("div");
  el.className = "font-pop";
  el.innerHTML = `<input type="search" class="fp-q" placeholder="Buscar fuente…" autocomplete="off" spellcheck="false">
    <div class="fp-list"></div><div class="fp-foot">☆ = favorita: aparece arriba, en el PC y en la tablet</div>`;
  document.body.appendChild(el);
  const r = btn.getBoundingClientRect(), W = Math.min(320, innerWidth - 16), H = Math.min(440, innerHeight - 16);
  el.style.width = W + "px"; el.style.maxHeight = H + "px";
  el.style.left = Math.max(8, Math.min(r.left, innerWidth - W - 8)) + "px";
  const below = innerHeight - r.bottom - 8;
  el.style.top = (below >= Math.min(H, 260) ? r.bottom + 2 : Math.max(8, r.top - Math.min(H, r.top - 8) - 2)) + "px";
  const q = el.querySelector(".fp-q"), list = el.querySelector(".fp-list");
  const st = { el, sel, changed: false, out: (e) => { if (!el.contains(e.target) && !btn.contains(e.target)) closeFontPop(); } };
  fontPop = st;
  document.addEventListener("pointerdown", st.out, true);
  const row = (v, label, star, fav) => {
    const pv = v && (fav || easyPreview(v) || v === sel.value) ? ` style="font-family:&quot;${esc(v.replace(/"/g, ""))}&quot;, ${esc(FONT)}"` : "";
    if (pv) wantFont(v);
    return `<div class="fp-i${v === sel.value ? " on" : ""}" data-v="${esc(v)}"><span class="fp-n"${pv}${v ? ' translate="no"' : ""}>${esc(label)}</span>${star
      ? `<button type="button" class="fp-star${fav ? " on" : ""}" data-star="${esc(v)}" title="${fav ? "Quitar de favoritas" : "Marcar como favorita"}">${fav ? "★" : "☆"}</button>` : ""}</div>`;
  };
  const draw = () => {
    const f = q.value.trim().toLowerCase(), favs = new Set(S.fontFavs || []);
    let h = f ? "" : row("", "Automática (según el tipo de texto)", false, false);
    for (const g of fontCatalog()) {
      const fs = g.fonts.filter((x) => !f || x.toLowerCase().includes(f));
      if (fs.length) h += `<div class="fp-g">${esc(g.label)}</div>` + fs.map((x) => row(x, x, true, favs.has(x))).join("");
    }
    list.innerHTML = h || `<div class="fp-empty">Ninguna fuente con «${esc(q.value)}»</div>`;
  };
  list.onclick = async (e) => {
    const s = e.target.closest("[data-star]");
    if (s) {
      e.stopPropagation();
      const top = list.scrollTop;
      await toggleFontFav(s.dataset.star);
      st.changed = true;
      if (fontPop === st) { draw(); list.scrollTop = top; }
      return;
    }
    const it = e.target.closest(".fp-i");
    if (!it) return;
    sel.value = it.dataset.v;
    sel.dispatchEvent(new Event("change"));
    closeFontPop();
  };
  q.oninput = draw;
  q.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Escape") closeFontPop();
    else if (e.key === "Enter") { const first = list.querySelector(".fp-i"); if (first) first.click(); }
  };
  draw();
  const on = list.querySelector(".fp-i.on");
  if (on && sel.value) on.scrollIntoView({ block: "center" });
  if (!S.coarse) q.focus();  // en la tablet no se abre el teclado solo
}
// carga una fuente del PC la primera vez que se usa (son cientos: no se cargan todas al abrir)
const sysLoading = new Map();
function wantFont(family) {
  if (!family || sysLoading.has(family)) return sysLoading.get(family);
  const f = (S.sysFonts || []).find((q) => q.family === family);
  if (!f) return null;
  // solo las variantes que usa el editor (normal y negrita, con y sin cursiva): una familia puede traer 18
  const pick = new Set();
  for (const [w, it] of [[400, false], [700, false], [400, true], [700, true]]) {
    const same = f.faces.filter((q) => q.italic === it), pool = same.length ? same : f.faces;
    pick.add(pool.reduce((a, q) => (Math.abs(q.weight - w) < Math.abs(a.weight - w) ? q : a)));
  }
  const pr = Promise.all([...pick].map(async (fc) => {
    const face = new FontFace(family, `url("/sysfont/${encodeURIComponent(fc.id)}")`,
      { weight: String(fc.weight), style: fc.italic ? "italic" : "normal" });
    document.fonts.add(face);
    try { await face.load(); } catch (_) { /* esa variante no se pudo abrir: se usa otra */ }
  })).then(() => render2());
  sysLoading.set(family, pr);
  return pr;
}
// antes de exportar: las fuentes del PC que usa la página, ya cargadas
async function fontsForPage(p) {
  if (S.sysFontsReady) await S.sysFontsReady;
  const fams = new Set((p.state.bubbles || []).flatMap((b) => [b.font, ...((b.rich && b.rich.r) || []).map((q) => q[2] && q[2].f)]).filter(Boolean));
  await Promise.all([...fams].map((f) => wantFont(f)).filter(Boolean));
}
async function loadFonts() {
  api("/api/fonts/favorites").then((r) => {
    S.fontFavs = r.favorites || [];
    buildToolOptions(); if (S.sel) buildProps();
  }).catch(() => { S.fontFavs = S.fontFavs || []; });
  S.sysFontsReady = api("/api/sysfonts").then((r) => {
    S.sysFonts = Array.isArray(r) ? r : [];
    buildToolOptions(); if (S.sel) buildProps();
    render2();  // los textos que ya usan una fuente del PC la piden ahora
  }).catch(() => { S.sysFonts = []; });
  try {
    S.fonts = await api("/api/fonts");
    await Promise.all(S.fonts.map(async (f) => {
      if ([...document.fonts].some((x) => x.family.replace(/"/g, "") === f.family)) return;
      const face = new FontFace(f.family, `url("${f.url}")`);
      document.fonts.add(face);
      try { await face.load(); } catch (_) { toast(`No se pudo cargar la fuente ${f.file}`, true); }
    }));
  } catch (e) { S.fonts = []; }
  render2(); buildToolOptions();
}
$("#fontInput").onchange = async (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  if (!files.length) return;
  const fd = new FormData();
  for (const f of files) fd.append("files", f);
  try {
    const r = await api("/api/fonts", { method: "POST", body: fd });
    await loadFonts();
    buildProps();
    toast(`Fuente añadida: ${r.added.join(", ")}. Elígela en Propiedades → Fuente.`);
  } catch (err) { toast(err.message, true); }
};

// ---------- página actual, guardado e historial ----------
const curPage = () => S.pages.find((p) => p.id === S.cur);
const selBubble = (p = curPage()) => p && S.sel && S.sel.kind === "text" ? p.state.bubbles.find((b) => b.id === S.sel.id) : null;
function activePaint(p) {
  const st = p.state;
  let id = S.activePaint[p.id];
  if (!st.paint.some((l) => l.id === id)) id = S.activePaint[p.id] = st.paint[st.paint.length - 1].id;
  return st.paint.find((l) => l.id === id);
}
function stateForSave(p) {
  const st = p.state;
  // _pe / _tm: lo que había antes de «Editar borrado» / «Pintar máscara» (lo que se está pintando no se guarda hasta «Listo»)
  const clean = ({ _auto, _sh, _shk, _pe, _tm, _zv, _zk, _zl, _rl, ...b }) => {
    let o = _pe ? { ...b, ..._pe } : b;
    if (_tm !== undefined) { o = { ...o }; if (_tm) o.tmask = _tm; else delete o.tmask; }
    return o;
  };
  return { bubbles: st.bubbles.map(clean), strokes: st.strokes, paint: st.paint, vis: st.vis, groups: st.groups || [] };
}
const saveTimers = {}, saveChain = {};
function persist(p, delay = 700) {
  clearTimeout(saveTimers[p.id]);
  saveTimers[p.id] = setTimeout(() => {
    delete saveTimers[p.id];
    // en fila: primero los píxeles nuevos de las capas de píxeles, después el estado que los usa
    saveChain[p.id] = (saveChain[p.id] || Promise.resolve()).then(async () => {
      try {
        await rsSync(p);
        const st = stateForSave(p);  // solo lo que cambió desde la última vez (ver syncPatch)
        const r = await api(`/api/pages/${p.id}/state`, { method: "PUT", json: { patch: syncPatch(p, st), status: p.status } });
        syncBase(p, st);
        if (r && r.rejected && r.rejected.length) {  // otra persona estaba editando esos textos: vuelven como los tiene ella
          const u = SYNC.users.find((x) => r.rejected.includes(x.sel));
          toast(`${u ? u.name : "Otra persona"} está editando ese texto: tu cambio no se guardó.`, true);
          await syncPull(p.id, r.rejected);
        }
        if (r && r.missing && r.missing.length) { rsMissing(p, r.missing); persist(p, 50); }
      } catch (e) { toast("No se pudo guardar: " + e.message, true); }
    });
  }, delay);
}
// guarda ya lo pendiente de una página (solo lo que cambió), antes de pedirle algo al servidor que lea su estado
async function saveNow(p) {
  const pending = saveTimers[p.id] !== undefined;
  clearTimeout(saveTimers[p.id]); delete saveTimers[p.id];
  await (saveChain[p.id] || Promise.resolve());
  await rsSync(p);
  const st = stateForSave(p), patch = syncPatch(p, st);
  if (!pending && !patch.upd.length && !patch.del.length && !patch.order && !patch.other) return;
  await api(`/api/pages/${p.id}/state`, { method: "PUT", json: { patch, status: p.status } });
  syncBase(p, st);
}
function hist(p) {
  let h = S.H[p.id];
  if (!h) h = S.H[p.id] = { list: [{ label: "Abrir página", json: JSON.stringify(stateForSave(p)), t: 0 }], idx: 0 };
  return h;
}
// registra el estado actual como un paso del historial (merge: junta cambios seguidos del mismo tipo)
function commit(p, label, merge = false) {
  grpTidy(p);
  const h = hist(p);
  const json = JSON.stringify(stateForSave(p));
  if (json === h.list[h.idx].json) return;
  h.list.length = h.idx + 1;
  const last = h.list[h.idx];
  if (merge && h.idx > 0 && last.label === label && Date.now() - last.t < 1500) { last.json = json; last.t = Date.now(); }
  else {
    h.list.push({ label, json, t: Date.now() });
    if (h.list.length > 100) h.list.shift();
    h.idx = h.list.length - 1;
  }
  persist(p);
  if (p.id === S.cur) buildHistory();
}
function goHistory(i) {
  if (S.tf) endTransform(false);
  if (S.pe) { toast("Primero termina de editar el borrado (Listo o Cancelar)", true); return; }
  const p = curPage();
  if (!p) return;
  const h = hist(p);
  if (i < 0 || i >= h.list.length || i === h.idx) return;
  h.idx = i;
  p.state = JSON.parse(h.list[i].json);
  normalizeState(p);
  if (S.sel && S.sel.kind === "text" && !p.state.bubbles.some((b) => b.id === S.sel.id)) S.sel = null;
  if (S.sel && S.sel.kind === "paint" && !p.state.paint.some((l) => l.id === S.sel.id)) S.sel = null;
  persist(p);
  preload(p).then(() => render2());
  refreshPanels();
  status(`Historial: ${h.list[i].label}`, false, 2500);
}
// mientras se edita un borrado, deshacer/rehacer (botones, gestos de dos y tres dedos) va trazo por trazo
const undo = () => { if (S.zoneMulti && S.zoneFor) return zoneUndo(false); if (S.tf) return endTransform(false); if (S.pe) return peUndo(false); const p = curPage(); if (!p) return; if (p.cropped && !hist(p).idx) return uncropPage(p); goHistory(hist(p).idx - 1); };
const redo = () => { if (S.zoneMulti && S.zoneFor) return zoneUndo(true); if (S.pe) return peUndo(true); const p = curPage(); if (p) goHistory(hist(p).idx + 1); };

// ---------- vista: zoom y desplazamiento ----------
const vp = $("#viewport");
const canvas = $("#canvas");
const cx = canvas.getContext("2d");
// lo que se ve: un lienzo del tamaño de la ventana donde se pinta solo la parte visible de la página
// (así se puede acercar hasta 6400 % sin un lienzo gigante, y con los píxeles nítidos como en Krita)
const view = document.createElement("canvas");
view.id = "view";
view.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:none;";
vp.appendChild(view);
// (se probó la vista «desincronizada» del navegador: en la tablet dejaba cortes y basura en la pantalla, así que
// no se usa; esto solo borra la marca que quedó guardada en el dispositivo de esa prueba)
try { localStorage.removeItem("kview_desync"); } catch (e) { /* nada */ }
const vx = view.getContext("2d");
const MAX_ZOOM = 64;
// vista: pantalla = pan + zoom · R(giro) · imagen. El giro es solo de la vista (como en Krita): la página
// no cambia, ni lo que se exporta.
S.rot = 0;
S.mirror = false;  // espejo horizontal de la vista (M), también solo de la vista
const vRad = () => S.rot * Math.PI / 180;
const mf = () => (S.mirror ? -1 : 1);
// matriz de la vista (sin el desplazamiento), para setTransform: [a, b, c, d]
function viewMat(k = 1) {
  const a = vRad(), c = Math.cos(a) * S.zoom * k, sn = Math.sin(a) * S.zoom * k, f = mf();
  return [c * f, sn * f, -sn, c];
}
function imgToScr(x, y) {
  const [a, b, c, d] = viewMat();
  return [S.panX + a * x + c * y, S.panY + b * x + d * y];
}
function scrToImg(sx, sy) {
  const [a, b, c, d] = viewMat(), det = a * d - b * c, dx = sx - S.panX, dy = sy - S.panY;
  return [(d * dx - c * dy) / det, (-b * dx + a * dy) / det];
}
// deja el punto (ix, iy) de la imagen en (sx, sy) de la pantalla
function placeView(ix, iy, sx, sy) {
  const [a, b, c, d] = viewMat();
  S.panX = sx - (a * ix + c * iy); S.panY = sy - (b * ix + d * iy);
}
function mirrorView() {
  if (!curPage()) return;
  const cx = vp.clientWidth / 2, cy = vp.clientHeight / 2, [ix, iy] = scrToImg(cx, cy);
  S.mirror = !S.mirror;
  placeView(ix, iy, cx, cy);
  applyView();
  status(S.mirror ? "Vista en espejo (M para volver)" : "Vista normal", false, 1500);
}
// «imán» de los ángulos rectos al girar a mano, como Krita: si vas despacio cerca de 0°, 90°, 180° o −90°,
// la vista se queda justo ahí; si vas rápido pasa de largo; al seguir girando se suelta
const SNAP_DEG = 5, SNAP_SLOW = 0.12;  // grados de margen · grados por ms
function snapRot(raw, st) {
  const now = performance.now();
  const speed = st.t ? Math.abs(normRot(raw - st.raw)) / Math.max(1, now - st.t) : 0;
  st.v = st.t ? st.v * 0.6 + speed * 0.4 : 0;
  st.raw = raw; st.t = now;
  const target = Math.round(raw / 90) * 90;
  const near = Math.abs(normRot(raw - target)) <= SNAP_DEG;
  if (!near) { st.held = null; return raw; }
  if (st.held === target || st.v < SNAP_SLOW) { st.held = target; return target; }
  return raw;
}
const normRot = (r) => { r = ((r % 360) + 360) % 360; return r > 180 ? r - 360 : r; };
function rotateView(deg, cx = vp.clientWidth / 2, cy = vp.clientHeight / 2, abs = false) {
  if (!curPage()) return;
  const [ix, iy] = scrToImg(cx, cy);
  S.rot = normRot(abs ? deg : S.rot + deg);
  if (Math.abs(S.rot) < 0.01) S.rot = 0;
  placeView(ix, iy, cx, cy);
  S.fitted = false;
  applyView();
  viewOsd();
}
let osdT = 0;
function viewOsd() {  // aviso flotante como el de Krita: «Ampliación / Rotación»
  let o = $("#viewOsd");
  if (!o) { o = document.createElement("div"); o.id = "viewOsd"; vp.appendChild(o); }
  o.innerHTML = `Ampliación: ${(S.zoom * 100).toFixed(1)} %<br>Rotación: ${S.rot.toFixed(1)}°${S.mirror ? "<br>Espejo" : ""}`;
  o.hidden = false;
  clearTimeout(osdT);
  osdT = setTimeout(() => (o.hidden = true), 1200);
}
// aviso flotante de un valor del pincel (tamaño, opacidad…), como los de Krita
function osdMsg(html) {
  let o = $("#viewOsd");
  if (!o) { o = document.createElement("div"); o.id = "viewOsd"; vp.appendChild(o); }
  o.innerHTML = html;
  o.hidden = false;
  clearTimeout(osdT);
  osdT = setTimeout(() => (o.hidden = true), 1000);
}
const sizeOsd = () => osdMsg(`Tamaño del pincel: ${prefs.size < 10 ? prefs.size.toFixed(2) : prefs.size.toFixed(1)} px`);
function syncSizeCtl() {
  for (const id of ["#optSize", "#pmSize"]) { const x = $(id); if (x && x._ks) { x.value = prefs.size; x._ks.sync(); } }
}
function syncAlphaCtl() {
  for (const id of ["#optAlpha", "#pmAlpha"]) { const x = $(id); if (x && x._ks) { x.value = prefs.alpha; x._ks.sync(); } }
}
const overlay = document.createElement("canvas");
overlay.id = "overlay";
overlay.style.cssText = "position:absolute;inset:0;width:100%;height:100%;";
vp.appendChild(overlay);
const ox = overlay.getContext("2d");
// el cursor del pincel (ver cursorToElement)
const curEl = document.createElement("canvas");
curEl.style.cssText = "position:absolute;left:0;top:0;pointer-events:none;display:none;transform-origin:0 0;will-change:transform;";
vp.appendChild(curEl);
const curG = curEl.getContext("2d");
let curKey = "", curBase = 0, oxSig = null;

function paintView() {
  const dpr = window.devicePixelRatio || 1;
  const W = vp.clientWidth, H = vp.clientHeight;
  if (view.width !== Math.round(W * dpr) || view.height !== Math.round(H * dpr)) {
    view.width = Math.round(W * dpr); view.height = Math.round(H * dpr);
  }
  vx.setTransform(1, 0, 0, 1, 0, 0);
  vx.clearRect(0, 0, view.width, view.height);
  const p = curPage();
  if (!p || !canvas.width) return;
  const z = S.zoom, M = viewMat(dpr);
  const setT = () => vx.setTransform(M[0], M[1], M[2], M[3], S.panX * dpr, S.panY * dpr);
  // parte visible de la página (las 4 esquinas de la ventana llevadas a la imagen), en píxeles enteros
  const cs = [[0, 0], [W, 0], [0, H], [W, H]].map(([x, y]) => scrToImg(x, y));
  const x0 = Math.max(0, Math.floor(Math.min(...cs.map((q) => q[0])))), y0 = Math.max(0, Math.floor(Math.min(...cs.map((q) => q[1]))));
  const x1 = Math.min(p.w, Math.ceil(Math.max(...cs.map((q) => q[0]))) + 1), y1 = Math.min(p.h, Math.ceil(Math.max(...cs.map((q) => q[1]))) + 1);
  // sombra y fondo blanco de la hoja
  vx.save();
  setT();
  vx.shadowColor = "rgba(0,0,0,.8)"; vx.shadowBlur = 30 * dpr; vx.shadowOffsetY = 4 * dpr;
  vx.fillStyle = "#fff";
  if (x1 > x0 && y1 > y0) vx.fillRect(Math.max(0, x0 - 2), Math.max(0, y0 - 2), Math.min(p.w, x1 + 2) - Math.max(0, x0 - 2), Math.min(p.h, y1 + 2) - Math.max(0, y0 - 2));
  vx.restore();
  if (x1 <= x0 || y1 <= y0) return;
  setT();
  const sharp = prefs.pixelSharp !== false && z >= 2;  // al acercar: píxeles cuadrados, sin difuminar
  vx.imageSmoothingEnabled = !sharp;
  if (!sharp) vx.imageSmoothingQuality = "high";
  vx.drawImage(canvas, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
  vx.strokeStyle = "#000"; vx.lineWidth = 1 / (z * dpr);
  vx.strokeRect(0, 0, p.w, p.h);
  vx.setTransform(1, 0, 0, 1, 0, 0);
}
// redibuja en la vista solo un rectángulo de la página (lo que cambió al pintar). Se copia ese pedazo (con un
// margen, para que el suavizado del borde sea igual al del resto) y se dibuja recortado a su lugar en la pantalla.
let viewTmp = null;
const viewTmps = new Map();
function paintViewRect(r) {
  const p = curPage();
  if (!p || !canvas.width) return;
  const dpr = window.devicePixelRatio || 1, z = S.zoom;
  const pad = Math.ceil(4 / Math.min(1, z)) + 2;
  const x0 = Math.max(0, r[0] - pad), y0 = Math.max(0, r[1] - pad);
  const x1 = Math.min(p.w, r[0] + r[2] + pad), y1 = Math.min(p.h, r[1] + r[3] + pad);
  if (x1 <= x0 || y1 <= y0) return;
  const w = x1 - x0, h = y1 - y0;
  // un lienzo de paso por tamaño (potencias de 2): si es el mismo grande de siempre, el navegador lo copia entero
  // en cada cuadro (se acaba de usar y se vuelve a pintar), y eso pesa sobre todo en tablets
  const bw = 2 ** Math.ceil(Math.log2(Math.max(16, w))), bh = 2 ** Math.ceil(Math.log2(Math.max(16, h))), vk = bw + "x" + bh;
  viewTmp = viewTmps.get(vk);
  if (!viewTmp) { viewTmp = newCanvas(bw, bh); viewTmps.set(vk, viewTmp); }
  const tg = viewTmp.getContext("2d");
  tg.clearRect(0, 0, w, h);
  tg.drawImage(canvas, x0, y0, w, h, 0, 0, w, h);
  // dónde cae el rectángulo (sin el margen) en la pantalla
  const cs = [[r[0], r[1]], [r[0] + r[2], r[1]], [r[0], r[1] + r[3]], [r[0] + r[2], r[1] + r[3]]].map(([x, y]) => imgToScr(x, y));
  const sx0 = Math.floor(Math.min(...cs.map((q) => q[0])) * dpr) - 1, sy0 = Math.floor(Math.min(...cs.map((q) => q[1])) * dpr) - 1;
  const sx1 = Math.ceil(Math.max(...cs.map((q) => q[0])) * dpr) + 1, sy1 = Math.ceil(Math.max(...cs.map((q) => q[1])) * dpr) + 1;
  const M = viewMat(dpr);
  vx.save();
  vx.setTransform(1, 0, 0, 1, 0, 0);
  vx.beginPath(); vx.rect(sx0, sy0, sx1 - sx0, sy1 - sy0); vx.clip();
  vx.setTransform(M[0], M[1], M[2], M[3], S.panX * dpr, S.panY * dpr);
  // solo dentro de la hoja (afuera queda la sombra que ya estaba). La página es opaca, así que el pedazo se dibuja
  // encima sin limpiar: con la vista girada, limpiar dejaba líneas finas en los bordes de cada pedazo
  vx.beginPath(); vx.rect(0, 0, p.w, p.h); vx.clip();
  const sharp = prefs.pixelSharp !== false && z >= 2;
  vx.imageSmoothingEnabled = !sharp;
  if (!sharp) vx.imageSmoothingQuality = "high";
  vx.drawImage(viewTmp, 0, 0, w, h, x0, y0, w, h);
  vx.restore();
  // el borde de la hoja, igual que en paintView
  vx.save();
  vx.setTransform(1, 0, 0, 1, 0, 0);
  vx.beginPath(); vx.rect(sx0, sy0, sx1 - sx0, sy1 - sy0); vx.clip();
  vx.setTransform(M[0], M[1], M[2], M[3], S.panX * dpr, S.panY * dpr);
  vx.strokeStyle = "#000"; vx.lineWidth = 1 / (z * dpr);
  vx.strokeRect(0, 0, p.w, p.h);
  vx.restore();
}
function applyView() {
  $("#zoomInput").value = Math.round(S.zoom * 100) + "%";
  if ($("#rotInput") && document.activeElement !== $("#rotInput")) $("#rotInput").value = S.rot.toFixed(1) + "°";
  if ($("#rotReset")) $("#rotReset").hidden = !S.rot;
  updateDocTab();
  drawUI();
}
function fitView() {
  const p = curPage();
  if (!p) return;
  const W = vp.clientWidth, H = vp.clientHeight;
  const a = vRad(), bw = Math.abs(Math.cos(a)) * p.w + Math.abs(Math.sin(a)) * p.h, bh = Math.abs(Math.sin(a)) * p.w + Math.abs(Math.cos(a)) * p.h;
  S.zoom = clamp(Math.min((W - 40) / bw, (H - 40) / bh), 0.05, 8);  // ajustar nunca pasa de 800 %
  placeView(p.w / 2, p.h / 2, W / 2, H / 2);
  S.fitted = true;
  applyView();
}
function zoomAt(z, cxp = vp.clientWidth / 2, cyp = vp.clientHeight / 2) {
  z = clamp(z, 0.05, MAX_ZOOM);
  const [ix, iy] = scrToImg(cxp, cyp);
  S.zoom = z;
  placeView(ix, iy, cxp, cyp);
  S.fitted = false;
  applyView();
}
const ZSTEPS = [0.05, 0.08, 0.12, 0.17, 0.25, 0.33, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
const nextZoom = (dir) => dir > 0 ? (ZSTEPS.find((z) => z > S.zoom + 1e-6) || MAX_ZOOM) : ([...ZSTEPS].reverse().find((z) => z < S.zoom - 1e-6) || 0.05);
const zoomStep = (dir) => zoomAt(nextZoom(dir));

function toImg(e) {
  const r = vp.getBoundingClientRect();
  return scrToImg(e.clientX - r.left, e.clientY - r.top);
}

// ---------- dibujo ----------
let rafMain = false, rafUI = false;
onImageLoaded = () => render2();
// render2(): rehace la página entera; render2Live(): solo cambió el trazo que se está pintando (se recompone
// únicamente el rectángulo que tocó, y la vista también), así pintar rápido no se traba en páginas grandes
let rNeedFull = false, viewFull = true, viewRect = null, viewSig = "";
function render2() { rNeedFull = true; renderFrame(); }
function render2Live() { renderFrame(); }
function renderFrame() {
  if (rafMain) return;
  rafMain = true;
  requestAnimationFrame(() => {
    rafMain = false;
    const p = curPage();
    if (!p) return;
    let r = null;
    const iso = isoOpts(p);
    if (!rNeedFull && !iso) r = liveRender(cx, p, { showOrig: S.showOrig });
    rNeedFull = false;
    if (r === null) {
      liveReset();
      render(cx, p, { showOrig: S.showOrig, iso });
      viewFull = true;
      syncAutoSize();
    } else if (r) {
      viewRect = viewRect ? [Math.min(viewRect[0], r[0]), Math.min(viewRect[1], r[1]),
        Math.max(viewRect[0] + viewRect[2], r[0] + r[2]) - Math.min(viewRect[0], r[0]),
        Math.max(viewRect[1] + viewRect[3], r[1] + r[3]) - Math.min(viewRect[1], r[1])] : r;
    }
    drawUI();
  });
}
function drawUI() {
  if (rafUI) return;
  rafUI = true;
  requestAnimationFrame(() => { rafUI = false; paintUI(); });
}
function rotPt(px, py, cx0, cy0, ang) {
  const c = Math.cos(ang), s = Math.sin(ang), dx = px - cx0, dy = py - cy0;
  return [cx0 + dx * c - dy * s, cy0 + dx * s + dy * c];
}
function corners(b) {
  const [x, y, w, h] = b.box, a = (b.rot || 0) * Math.PI / 180, c0 = x + w / 2, c1 = y + h / 2;
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([px, py]) => rotPt(px, py, c0, c1, a));
}
function paintUI() {
  symRefresh();  // los ejes de simetría siguen al zoom, al giro y al desplazamiento
  const dpr = window.devicePixelRatio || 1;
  const W = vp.clientWidth, H = vp.clientHeight;
  if (overlay.width !== Math.round(W * dpr) || overlay.height !== Math.round(H * dpr)) {
    overlay.width = Math.round(W * dpr); overlay.height = Math.round(H * dpr);
  }
  // la vista se vuelve a dibujar entera solo si cambió la página o el zoom, el giro, el desplazamiento…;
  // al pintar, solo la parte que cambió; y al mover el cursor, nada (antes se redibujaba en cada movimiento)
  const sig = [S.cur, S.zoom, S.panX, S.panY, S.rot, S.mirror, W, H, dpr, canvas.width, canvas.height, prefs.pixelSharp, S.showOrig].join("|");
  if (viewFull || sig !== viewSig) { paintView(); viewSig = sig; viewFull = false; viewRect = null; }
  else if (viewRect) { paintViewRect(viewRect); viewRect = null; }
  const p = curPage();
  // la capa de interfaz ocupa toda la pantalla: borrarla y redibujarla en cada cuadro le cuesta a la tablet
  // un cuadro entero al pintar. Si lo que lleva no cambió (o está vacía), no se toca; el cursor del pincel va
  // aparte, en un lienzo chico que solo se mueve
  const curOnEl = cursorToElement();
  const cb0 = S.tool === "brush" && S.cloneSrc && S.cloneSrc.page === S.cur ? curBrush() : null;
  const dyn = !curOnEl && S.mouse && ["brush", "restore", "magic"].includes(S.tool) && !S.space && !S.ctrl
    || (!S.showOrig && ["move", "text", "box", "read"].includes(S.tool)) || (drag && (drag.rect || drag.lasso))
    || !!S.pe || !!S.tf || S.tool === "crop" || !!S.zoneMulti || (S.poly && (polyTool() || S.poly.zoneFor)) || (S.stab && drag && drag.stroke) || (cb0 && cb0.smudge && cb0.smudge.engine === "clone");
  let oxS = "";
  if (p && !dyn) {
    const sb0 = selBubble(p);
    oxS = [viewSig, overlay.width, overlay.height, prefs.pixelGrid !== false && S.zoom >= (prefs.gridFrom || 24),
      sb0 && !S.showOrig ? JSON.stringify(corners(sb0)) + S.tool + S.coarse + textShapeMode(sb0) + JSON.stringify(sb0.tpoly || "") + JSON.stringify(sb0.tzones || "") : "",
      prefs.showNums && !S.showOrig ? trOffset(p) + JSON.stringify(trList(p).map((b) => [corners(b)[0], b.show])) : "",
      selActive(p) ? S.msel.rev : "",
      S.multi ? S.multi.ids.join(",") : S.sel && S.sel.kind === "group" ? S.sel.id + ((curSet(p) || { items: [] }).items.map((b) => b.box && b.box.join(",")).join(";")) : ""].join("|");
  }
  if (!dyn && p && oxS === oxSig) return;
  oxSig = dyn || !p ? null : oxS;
  ox.setTransform(1, 0, 0, 1, 0, 0);
  ox.clearRect(0, 0, overlay.width, overlay.height);
  if (!p) return;
  { const M = viewMat(dpr); ox.setTransform(M[0], M[1], M[2], M[3], S.panX * dpr, S.panY * dpr); }
  // cuadrícula de píxeles (muy cerca, como Krita)
  if (prefs.pixelGrid !== false && S.zoom >= (prefs.gridFrom || 24)) {
    const cs = [[0, 0], [W, 0], [0, H], [W, H]].map(([x, y]) => scrToImg(x, y));
    const x0 = Math.max(0, Math.floor(Math.min(...cs.map((q) => q[0])))), x1 = Math.min(p.w, Math.ceil(Math.max(...cs.map((q) => q[0]))));
    const y0 = Math.max(0, Math.floor(Math.min(...cs.map((q) => q[1])))), y1 = Math.min(p.h, Math.ceil(Math.max(...cs.map((q) => q[1]))));
    ox.beginPath();
    for (let i = x0; i <= x1; i++) { ox.moveTo(i, y0); ox.lineTo(i, y1); }
    for (let j = y0; j <= y1; j++) { ox.moveTo(x0, j); ox.lineTo(x1, j); }
    ox.lineWidth = 1 / (S.zoom * dpr); ox.strokeStyle = "rgba(128,128,128,.55)"; ox.stroke();
  }

  const k = 1 / S.zoom;  // 1 px de pantalla en px de imagen
  const showFrames = !S.showOrig && ["move", "text", "box", "read"].includes(S.tool);
  const sb = selBubble(p);
  const cs0 = curSet(p), inSet = new Set(cs0 && cs0.kind === "text" && (cs0.g || cs0.items.length > 1) ? cs0.items.map((b) => b.id) : []);
  if (showFrames || inSet.size) {
    for (const b of p.state.bubbles) {
      const pend = isPending(b), mem = inSet.has(b.id);
      if (b === sb || (!mem && (!showFrames || (!prefs.frames && !pend))) || !shownIn(p.state, b)) continue;
      const c = corners(b);
      ox.setLineDash(mem ? [] : [4 * k, 4 * k]); ox.lineWidth = (pend || mem ? 1.5 : 1) * k;
      ox.strokeStyle = mem ? "#3b8cff" : pend ? "rgba(255,170,40,.9)" : b.mode === "box" ? "rgba(242,92,76,.6)" : "rgba(91,156,255,.55)";
      ox.beginPath(); c.forEach(([a, bb], i) => (i ? ox.lineTo(a, bb) : ox.moveTo(a, bb))); ox.closePath(); ox.stroke();
    }
  }
  // los textos que otras personas tienen elegidos: su color y su nombre
  if (!S.showOrig) for (const o of SYNC.users) {
    if (o.page !== p.id || !o.sel) continue;
    const ob = p.state.bubbles.find((b) => b.id === o.sel);
    if (!ob) continue;
    const c = corners(ob);
    ox.setLineDash([]); ox.lineWidth = 2.5 * k; ox.strokeStyle = o.color;
    ox.beginPath(); c.forEach(([a, bb], i) => (i ? ox.lineTo(a, bb) : ox.moveTo(a, bb))); ox.closePath(); ox.stroke();
    const top = c.reduce((m, q) => (q[1] < m[1] ? q : m), c[0]);
    ox.font = `600 ${12 * k}px system-ui, sans-serif`;
    const label = o.name + (o.editing ? " ✎" : ""), tw = ox.measureText(label).width + 10 * k;
    ox.fillStyle = o.color; ox.fillRect(top[0], top[1] - 18 * k, tw, 17 * k);
    ox.fillStyle = "#fff"; ox.textAlign = "left"; ox.textBaseline = "middle";
    ox.fillText(label, top[0] + 5 * k, top[1] - 9.5 * k);
  }
  if (sb && !S.showOrig) {
    const c = corners(sb);
    ox.setLineDash([]); ox.lineWidth = 1.5 * k; ox.strokeStyle = "#3b8cff";
    ox.beginPath(); c.forEach(([a, bb], i) => (i ? ox.lineTo(a, bb) : ox.moveTo(a, bb))); ox.closePath(); ox.stroke();
    // la forma elegida para el texto (elipse o zona dibujada), punteada dentro del marco
    const tm = textShapeMode(sb);
    if (tm === "zones" && sb.tzones && !S.zoneFor) {  // varias zonas: cada una punteada y con su número
      const [bx, by, bw, bh] = sb.box;
      ox.save();
      if (sb.rot) { ox.translate(bx + bw / 2, by + bh / 2); ox.rotate(sb.rot * Math.PI / 180); ox.translate(-(bx + bw / 2), -(by + bh / 2)); }
      sb.tzones.forEach((z, zi) => {
        ox.beginPath();
        z.forEach(([u, v], i) => (i ? ox.lineTo(bx + u * bw, by + v * bh) : ox.moveTo(bx + u * bw, by + v * bh)));
        ox.closePath();
        ox.setLineDash([4 * k, 3 * k]); ox.lineWidth = k; ox.strokeStyle = "#3b8cff"; ox.stroke();
        const [u0, v0] = z.reduce((m, q) => (q[1] < m[1] ? q : m), z[0]);
        ox.setLineDash([]);
        ox.beginPath(); ox.arc(bx + u0 * bw, by + v0 * bh, 7 * k, 0, 7); ox.fillStyle = "#3b8cff"; ox.fill();
        ox.fillStyle = "#fff"; ox.font = `bold ${10 * k}px sans-serif`; ox.textAlign = "center"; ox.textBaseline = "middle";
        ox.fillText(String(zi + 1), bx + u0 * bw, by + v0 * bh + 0.5 * k);
      });
      ox.restore(); ox.setLineDash([]);
    }
    if (tm === "ellipse" || (tm === "free" && sb.tpoly)) {
      const [bx, by, bw, bh] = sb.box;
      ox.save();
      if (sb.rot) { ox.translate(bx + bw / 2, by + bh / 2); ox.rotate(sb.rot * Math.PI / 180); ox.translate(-(bx + bw / 2), -(by + bh / 2)); }
      ox.beginPath();
      if (tm === "ellipse") ox.ellipse(bx + bw / 2, by + bh / 2, bw / 2, bh / 2, 0, 0, Math.PI * 2);
      else sb.tpoly.forEach(([u, v], i) => (i ? ox.lineTo(bx + u * bw, by + v * bh) : ox.moveTo(bx + u * bw, by + v * bh)));
      ox.closePath();
      ox.setLineDash([4 * k, 3 * k]); ox.lineWidth = k; ox.strokeStyle = "#3b8cff"; ox.stroke();
      ox.restore(); ox.setLineDash([]);
    }
    if (S.tool === "move") {
      const hs = (S.coarse ? 6 : 4) * k;
      for (const [hx, hy] of handlePoints(sb)) {
        ox.fillStyle = "#fff"; ox.fillRect(hx - hs, hy - hs, 2 * hs, 2 * hs);
        ox.strokeRect(hx - hs, hy - hs, 2 * hs, 2 * hs);
      }
      const [rx, ry] = rotHandle(sb), [tx, ty] = topMid(sb);
      ox.beginPath(); ox.moveTo(tx, ty); ox.lineTo(rx, ry); ox.stroke();
      ox.beginPath(); ox.arc(rx, ry, (S.coarse ? 8 : 5) * k, 0, 7); ox.fillStyle = "#fff"; ox.fill(); ox.stroke();
    }
  }
  if (selActive(p) && S.msel.path && !S.tf) drawSelOutline(k);
  if (S.zoneMulti && S.zoneFor) {  // «Varias zonas»: las que ya se marcaron
    S.zoneMulti.forEach((pts, zi) => {
      ox.beginPath(); pts.forEach(([a, bb], i) => (i ? ox.lineTo(a, bb) : ox.moveTo(a, bb))); ox.closePath();
      ox.setLineDash([]); ox.fillStyle = "rgba(59,140,255,.18)"; ox.fill();
      ox.lineWidth = 1.5 * k; ox.strokeStyle = "#3b8cff"; ox.stroke();
      const [x0, y0] = pts.reduce((m, q) => (q[1] < m[1] ? q : m), pts[0]);
      ox.beginPath(); ox.arc(x0, y0, 8 * k, 0, 7); ox.fillStyle = "#3b8cff"; ox.fill();
      ox.fillStyle = "#fff"; ox.font = `bold ${11 * k}px sans-serif`; ox.textAlign = "center"; ox.textBaseline = "middle";
      ox.fillText(String(zi + 1), x0, y0 + 0.5 * k);
    });
  }  // al transformar se ve el marco de la transformación
  if (drag && drag.rect && drag.selShape === "ellipse") {
    const [x0, y0, x1, y1] = drag.rect;
    ox.setLineDash([5 * k, 3 * k]); ox.lineWidth = k; ox.strokeStyle = "#fff";
    ox.beginPath(); ox.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, 7);
    ox.fillStyle = "rgba(59,140,255,.15)"; ox.fill(); ox.stroke();
  } else if (drag && drag.rect) {
    const [x0, y0, x1, y1] = drag.rect;
    ox.setLineDash([5 * k, 3 * k]); ox.lineWidth = k; ox.strokeStyle = "#fff";
    ox.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    if (S.tool === "box") { ox.fillStyle = prefs.bg + "aa"; ox.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); }
    if (S.tool === "read" || S.tool === "select" || drag.zoneFor) { ox.fillStyle = "rgba(59,140,255,.15)"; ox.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); }
  }
  const pl = drag && drag.lasso ? { pts: drag.lasso, open: false } : S.poly && (polyTool() || S.poly.zoneFor) ? { pts: S.poly.pts, open: true } : null;
  if (pl && pl.pts.length) {
    const pts = pl.open && S.mouse ? [...pl.pts, S.mouse] : pl.pts;
    ox.setLineDash([5 * k, 3 * k]); ox.lineWidth = 1.5 * k; ox.strokeStyle = "#fff";
    ox.beginPath(); pts.forEach(([a, bb], i) => (i ? ox.lineTo(a, bb) : ox.moveTo(a, bb)));
    if (!pl.open || pts.length > 2) ox.closePath();
    ox.fillStyle = "rgba(59,140,255,.15)"; ox.fill(); ox.stroke();
    ox.setLineDash([]); ox.strokeStyle = "#3b8cff";
    if (pl.open) {
      for (const [a, bb] of pl.pts) { ox.beginPath(); ox.arc(a, bb, 3 * k, 0, 7); ox.fillStyle = "#fff"; ox.fill(); ox.stroke(); }
      const [fx, fy] = pl.pts[0];
      ox.beginPath(); ox.arc(fx, fy, (S.coarse ? 9 : 6) * k, 0, 7); ox.stroke();  // aquí se cierra
    }
  }
  if (S.tool === "crop") { cropDraw(p, k); return; }
  if (prefs.showNums && !S.showOrig) drawTrNums(p, k);
  if (S.pe && S.pe.p === p) drawPeUI(k);
  if (S.tf && S.tf.p === p) drawTfUI(k);
  if (!curOnEl && S.mouse && ["brush", "restore", "magic"].includes(S.tool) && !S.space && !S.ctrl) drawBrushCursor(k);
  else if (S.stab && drag && drag.stroke) drawBrushCursor(k, true);
  // clonar: una cruz donde está el origen (sigue al pincel con la misma distancia, como en Krita)
  if (S.tool === "brush" && S.cloneSrc && S.cloneSrc.page === S.cur) {
    const cb = curBrush();
    if (cb && cb.smudge && cb.smudge.engine === "clone") {
      const [cx0, cy0] = S.cloneOff && S.mouse ? [S.mouse[0] + S.cloneOff[0], S.mouse[1] + S.cloneOff[1]] : [S.cloneSrc.x, S.cloneSrc.y];
      const r = 9 * k, c = new Path2D();
      c.moveTo(cx0 - r, cy0); c.lineTo(cx0 + r, cy0); c.moveTo(cx0, cy0 - r); c.lineTo(cx0, cy0 + r);
      c.moveTo(cx0 + r * 0.5, cy0); c.arc(cx0, cy0, r * 0.5, 0, Math.PI * 2);
      ox.setLineDash([]);
      ox.lineWidth = 2.5 * k; ox.strokeStyle = "rgba(0,0,0,.6)"; ox.stroke(c);
      ox.lineWidth = k; ox.strokeStyle = "#7fd4ff"; ox.stroke(c);
    }
  }
  ox.setLineDash([]);
}
// el cursor de las herramientas de pintar: el contorno de la punta (como Krita), una cruz si es muy chico,
// y con el estabilizador, la cuerda hasta el cursor y la zona muerta
function cursorTwo(g, k, path) {
  g.lineWidth = 2.5 * k; g.strokeStyle = "rgba(0,0,0,.6)"; g.stroke(path);
  g.lineWidth = k; g.strokeStyle = S.tool === "magic" ? "#ff9a8f" : "#fff"; g.stroke(path);
}
// dónde va el cursor (en la imagen) y si se ve; con el estabilizador, el pincel va atrás del cursor
function cursorAt() {
  const painting = drag && drag.stroke;
  if (painting && !prefs.outlinePaint) return null;
  if (S.stab && painting) return [S.stab.x, S.stab.y];
  return drag && drag.resize ? drag.at : S.mouse;
}
function drawBrushCursor(k, ropeOnly = false) {
  const painting = drag && drag.stroke;
  if (painting && !prefs.outlinePaint) return;
  let [mx, my] = drag && drag.resize ? drag.at : S.mouse;
  ox.setLineDash([]);
  const two = (path) => cursorTwo(ox, k, path);
  if (S.stab && painting) {  // estabilizador: el pincel va atrás del cursor
    const cur = new Path2D();
    cur.moveTo(S.stab.x, S.stab.y); cur.lineTo(mx, my);
    const sm = prefs.smoothing;
    if (sm.delay && sm.delayDist > 0) { const R = sm.delayDist / S.zoom; cur.moveTo(mx + R, my); cur.arc(mx, my, R, 0, Math.PI * 2); }
    ox.save(); ox.globalAlpha = 0.7; two(cur); ox.restore();
    [mx, my] = [S.stab.x, S.stab.y];
  }
  if (ropeOnly) return;
  const sh = cursorShape();
  ox.save();
  ox.translate(mx, my);
  drawCursorShape(ox, k, sh);
  ox.restore();
}
// la forma del cursor: tamaño (con la presión al pintar), contorno y si lleva cruz
function cursorShape() {
  const painting = drag && drag.stroke;
  let size = prefs.size, path = null, key = "";
  if (S.tool === "brush") {
    const b = curBrush();
    // al pintar, el contorno sigue la presión (como Krita)
    if (painting && prefs.pressure && b.dyn && b.dyn.size) {
      const last = drag.stroke.pts[drag.stroke.pts.length - 1];
      size *= Math.max(0.05, dynMul(b.dyn.size, { speed: 0.5, dist: 0, strokeRand: 1 }, last[2] ?? 1, 0, () => 1));
    }
    const ang = (b.angle || 0) + ((b.tip && b.tip.angle) || 0) + (prefs.brushRot || 0);
    const f0 = b.tip && b.tip.frames && b.tip.frames[0];  // el contorno de una punta de imagen llega después de cargarla
    key = [b.name, ang, (b.tip && b.tip.kind) || "", f0 && outlineCache.has(f0) ? "L" : ""].join("/");
    if (prefs.outline !== "none") path = (sz) => brushOutlinePath(b, sz, ang, prefs.outline);
  } else if (prefs.outline !== "none") path = (sz) => { const q = new Path2D(); q.arc(0, 0, sz / 2, 0, Math.PI * 2); return q; };
  return { size, path, key };
}
function drawCursorShape(g, k, sh, size = sh.size) {
  const path = sh.path && sh.path(size), scr = size * S.zoom;
  if (path) cursorTwo(g, k, path);
  // muy chico (o sin contorno): una cruz para saber dónde cae; muy grande: una cruz al centro (Krita)
  if (!path || scr < 8 || scr > vp.clientWidth + vp.clientHeight) {
    const a = 6 * k, gap = path && scr < 8 ? (scr / 2) * k : 0;
    const cr = new Path2D();
    cr.moveTo(-a - gap, 0); cr.lineTo(-gap - k, 0); cr.moveTo(gap + k, 0); cr.lineTo(a + gap, 0);
    cr.moveTo(0, -a - gap); cr.lineTo(0, -gap - k); cr.moveTo(0, gap + k); cr.lineTo(0, a + gap);
    cursorTwo(g, k, cr);
  }
}
// el cursor del pincel en su propio lienzo chico, que se mueve con CSS (el navegador solo lo cambia de lugar,
// sin volver a dibujar la pantalla). Se redibuja solo si cambia la forma; con la presión se escala con CSS y
// se redibuja cuando la escala se aleja mucho. Si el pincel es enorme en pantalla, va en la capa de siempre
function cursorToElement() {
  const show = S.mouse && ["brush", "restore", "magic"].includes(S.tool) && !S.space && !S.ctrl && curPage() && window.KCUR_OFF !== true;
  const at = show ? cursorAt() : null;
  if (!at) { curEl.style.display = "none"; return show ? true : false; }
  const sh = cursorShape(), dpr = window.devicePixelRatio || 1, z = S.zoom;
  if (sh.size * z > Math.max(vp.clientWidth, vp.clientHeight) * 1.5) { curEl.style.display = "none"; return false; }
  const key = [sh.key, S.tool, prefs.outline, z, S.rot, S.mirror, dpr].join("|");
  let sc = curBase ? sh.size / curBase : 1;
  if (key !== curKey || !curBase || (sc !== 1 && !(drag && drag.stroke)) || sc < 0.8 || sc > 1.25) {
    curKey = key; curBase = sh.size; sc = 1;
    // radio en pantalla: el contorno (las puntas de imagen llegan a ~0.71 del tamaño) y la cruz
    const R = Math.max(sh.size * 0.75 * z, 0) + 14, n = Math.ceil(2 * R * dpr);
    if (curEl.width !== n || curEl.height !== n) { curEl.width = n; curEl.height = n; curEl.style.width = n / dpr + "px"; curEl.style.height = n / dpr + "px"; }
    else curG.clearRect(0, 0, n, n);
    const M = viewMat(dpr);
    curG.setTransform(M[0], M[1], M[2], M[3], n / 2, n / 2);
    curG.setLineDash([]);
    drawCursorShape(curG, 1 / z, sh, curBase);
    curG.setTransform(1, 0, 0, 1, 0, 0);
  }
  const [sx, sy] = imgToScr(at[0], at[1]), h = curEl.width / dpr / 2;
  curEl.style.transform = `translate(${sx}px,${sy}px) scale(${sc}) translate(${-h}px,${-h}px)`;
  curEl.style.display = "";
  return true;
}
function handlePoints(b) {
  const [x, y, w, h] = b.box, a = (b.rot || 0) * Math.PI / 180, c0 = x + w / 2, c1 = y + h / 2;
  const pts = [[x, y], [x + w / 2, y], [x + w, y], [x + w, y + h / 2], [x + w, y + h], [x + w / 2, y + h], [x, y + h], [x, y + h / 2]];
  return pts.map(([px, py]) => rotPt(px, py, c0, c1, a));
}
const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
function topMid(b) { const [x, y, w, h] = b.box; return rotPt(x + w / 2, y, x + w / 2, y + h / 2, (b.rot || 0) * Math.PI / 180); }
function rotHandle(b) { const [x, y, w, h] = b.box; return rotPt(x + w / 2, y - (S.coarse ? 36 : 26) / S.zoom, x + w / 2, y + h / 2, (b.rot || 0) * Math.PI / 180); }
function toLocal(b, px, py) {  // punto en el sistema de la caja sin girar
  const [x, y, w, h] = b.box;
  return rotPt(px, py, x + w / 2, y + h / 2, -(b.rot || 0) * Math.PI / 180);
}
function hitBubble(p, x, y) {
  return [...p.state.bubbles].reverse().find((b) => {
    if (!shownIn(p.state, b)) return false;
    const [lx, ly] = toLocal(b, x, y), [bx, by, bw, bh] = b.box;
    return lx >= bx && lx <= bx + bw && ly >= by && ly <= by + bh;
  });
}
function hitHandle(b, x, y) {
  // con el dedo la zona de agarre es más grande, pero sin tapar el interior de las cajas chicas
  const big = (S.coarse ? 18 : 7) / S.zoom;
  const tol = Math.max(7 / S.zoom, Math.min(big, Math.min(b.box[2], b.box[3]) * 0.3));
  const [rx, ry] = rotHandle(b);
  if (Math.hypot(x - rx, y - ry) < big + 2 / S.zoom) return "rot";
  const hp = handlePoints(b);
  for (let i = 0; i < hp.length; i++) if (Math.abs(x - hp[i][0]) < tol && Math.abs(y - hp[i][1]) < tol) return HANDLES[i];
  return "";
}
function syncAutoSize() {
  const b = selBubble();
  const el = $("#pSize");
  if (b && el && !b.size && document.activeElement !== el) el.value = b._auto || "";
}

// ---------- ratón ----------
let drag = null;
function updateCursor() {
  const t = S.space ? "hand" : S.pe ? "none" : S.zoneFor || S.mergeFor ? "zone" : S.tool;
  vp.style.cursor = t === "hand" ? (drag && drag.pan ? "grabbing" : "grab") : t === "zoom" ? "zoom-in"
    : t === "none" ? "none" : ["brush", "restore", "magic"].includes(t) ? (S.ctrl ? "crosshair" : "none") : t === "move" ? "default" : "crosshair";
}
// dedos sobre el lienzo: con dos se hace zoom y se mueve la vista; con uno se usa la herramienta
const touches = new Map();  // pointerId -> [x, y] en pantalla
let gesture = null, ignoreTouch = false, lastTap = { t: 0, id: null };
// toque breve con varios dedos: 2 = deshacer, 3 = rehacer
let multi = null;  // {t0, max, start: Map(id -> [x, y]), moved}
function multiTapEnd() {
  const m = multi;
  multi = null;
  if (!m || m.moved || m.max < 2 || performance.now() - m.t0 > 450) return false;
  if (m.view) { S.zoom = m.view[0]; S.panX = m.view[1]; S.panY = m.view[2]; S.fitted = m.view[3]; S.rot = m.view[4] ?? S.rot; applyView(); }
  if (m.max === 2) { undo(); status("Deshacer (toque con 2 dedos)", false, 1500); }
  else { redo(); status("Rehacer (toque con 3 dedos)", false, 1500); }
  return true;
}
let penHinted = false;
function pinchNow() {
  const [a, b] = [...touches.values()];
  return { cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, ang: Math.atan2(b[1] - a[1], b[0] - a[0]) };
}
// deshace la acción que estaba a medias (al apoyar el segundo dedo o si el navegador cancela el toque)
function cancelDrag() {
  const d = drag, p = curPage();
  drag = null;
  if (!d || !p) return;
  if (d.crop) { if (S.crop) S.crop.rect = d.r0; cropInfo(); return; }
  if (d.smoother) d.smoother.cancel();
  if (d.air) clearInterval(d.air);
  S.stab = null;
  if (d.stroke) {
    p.state.strokes = p.state.strokes.filter((q) => q !== d.stroke);
    if (d.stroke === liveBrushStroke) liveBrushStroke = null;
    const sc = d.stroke.engine === 2 && strokeCache.get(strokeKey(d.stroke));
    if (sc && sc.sm) { smEnd(sc.sm); sc.sm = null; }  // mezcla cancelada: la capa queda como estaba
  }
  else if (d.b && d.moved) { d.b.box = d.box.slice(); d.b.rot = d.rot0; d.b.shape = d.shape0; d.b.shapeAt = d.at0; }
  if ("prevSel" in d && d.prevSel !== S.sel) select(d.prevSel);  // el primer dedo de un pellizco no cambia lo elegido
  render2();
}
function pickColor(p, x, y, toBg) {
  const d = cx.getImageData(clamp(Math.floor(x), 0, p.w - 1), clamp(Math.floor(y), 0, p.h - 1), 1, 1).data;
  const hex = "#" + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, "0")).join("");
  setColor(toBg ? "bg" : "fg", hex);
  status(`Color ${hex} copiado al color ${toBg ? "de fondo" : "principal"}`, false, 2500);
}
// goma del lápiz (como Krita): al dar vuelta el lápiz se pasa a un borrador, y al volver, al pincel que tenías.
// Cada extremo se acuerda de su pincel, tamaño, opacidad, flujo y herramienta.
function penSide(e) {
  if (e.pointerType !== "pen") return;
  const er = !!(e.buttons & 32) || e.button === 5;
  if (er === !!S.penEraser) return;
  prefs[er ? "penTip" : "eraserTip"] = { tool: S.tool, brushId: prefs.brushId, size: prefs.size, alpha: prefs.alpha, flow: prefs.flow };
  S.penEraser = er;
  const want = prefs[er ? "eraserTip" : "penTip"], all = BUILTIN_BRUSHES.concat(S.brushes);
  let b = want && all.find((x) => x.id === want.brushId);
  if (!b && er) b = all.find((x) => x.name === "a) Eraser Circle") || all.find((x) => x.erase);
  if (!b) { savePrefs(); return; }
  useBrush(b);
  if (want && want.brushId === b.id) { prefs.size = want.size; prefs.alpha = want.alpha; prefs.flow = want.flow; savePrefs(); }
  if (want && want.tool && want.tool !== "brush" && toolById(want.tool)) setTool(want.tool);
  else { buildToolOptions(); drawUI(); }
  toast((er ? "Goma del lápiz: " : "Punta del lápiz: ") + (S.tool === "brush" ? b.name : toolById(S.tool).name), false, 1800);
}
vp.addEventListener("pointerdown", (e) => {
  const p = curPage();
  if (!p) return;
  const touch = e.pointerType === "touch";
  S.coarse = touch;
  penSide(e);
  if (e.pointerType === "pen" && !penHinted && !prefs.penOnly) {
    penHinted = true;
    toast("Se detectó un lápiz. Si quieres que el dedo solo mueva la vista y se edite con el lápiz, actívalo en Ver → «El dedo solo mueve la vista».");
  }
  if (touch) {
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (touches.size === 1) multi = { t0: performance.now(), max: 1, start: new Map(), moved: false, view: [S.zoom, S.panX, S.panY, S.fitted, S.rot] };
    if (multi) { multi.max = Math.max(multi.max, touches.size); multi.start.set(e.pointerId, [e.clientX, e.clientY]); }
    if (touches.size === 2) {
      cancelDrag();
      const g0 = pinchNow(), r0 = vp.getBoundingClientRect();
      gesture = { ...g0, zoom: S.zoom, rot: S.rot, img: scrToImg(g0.cx - r0.left, g0.cy - r0.top), twist: false, snap: {} };
      S.mouse = null; drawUI();
      e.preventDefault();
      return;
    }
    if (touches.size > 2 || ignoreTouch) return;
  }
  try { vp.setPointerCapture(e.pointerId); } catch (_) {}
  const [x, y] = toImg(e);
  const scr = { sx: e.clientX, sy: e.clientY };
  if ((S.space && e.shiftKey) || S.tool === "rotview") {  // Mayús+Espacio+arrastrar: girar la vista (Krita)
    const r = vp.getBoundingClientRect(), cx0 = r.width / 2, cy0 = r.height / 2;
    drag = { vrot: true, a0: Math.atan2(e.clientY - r.top - cy0, e.clientX - r.left - cx0), rot0: S.rot, img: scrToImg(cx0, cy0), snap: {} };
    e.preventDefault(); return;
  }
  if (e.button === 1 || S.space || S.tool === "hand" || (touch && prefs.penOnly)) {
    drag = { pan: true, ...scr, px: S.panX, py: S.panY };
    updateCursor(); e.preventDefault(); return;
  }
  if (e.button !== 0 && !(e.pointerType === "pen" && e.button === 5)) return;  // 5 = goma del lápiz
  if (S.tool === "zoom") { drag = { tap: "zoom", ...scr, out: e.altKey || S.zoomOut }; return; }
  if (S.showOrig) { status("Estás viendo el original: pulsa «Ver original» de nuevo para editar", false, 3000); return; }
  if (S.tf) { e.preventDefault(); tfDown(x, y, e); return; }  // transformando una capa
  if (S.pe) {  // editando un borrado; Mayús+arrastrar cambia el tamaño (como en los pinceles)
    e.preventDefault();
    if (e.shiftKey) { drag = { pe: true, peResize: true, sx: e.clientX, sy: e.clientY, at: [x, y], size0: prefs.peSize || 24 }; S.mouse = [x, y]; return; }
    drag = { pe: true, last: [x, y] }; peStrokeStart(); peStroke(x, y, x, y); return;
  }
  if (S.tool === "crop") { e.preventDefault(); cropDown(p, x, y); return; }
  if (S.mergeFor) {  // «Unir con otro texto»: el toque elige el otro texto
    const hit = (prefs.showNums && trNumAt(p, x, y)) || hitBubble(p, x, y);
    if (hit && hit !== S.mergeFor && isTr(hit)) { e.preventDefault(); mergeTexts(p, S.mergeFor, hit); }
    else if (hit === S.mergeFor) status("Ese es el mismo texto: toca el otro (Esc para cancelar)", false, 3000);
    else status("Toca otro texto a traducir (Esc para cancelar)", false, 3000);
    return;
  }
  if (prefs.showNums && !S.zoneFor) {  // tocar un número: cambiar el orden de ese texto
    const hit = trNumAt(p, x, y);
    if (hit) { e.preventDefault(); openNumEdit(p, hit); return; }
  }
  if (S.zoneFor) {  // dibujando la zona del texto: rectángulo, elipse (en «Varias zonas»), a mano (lazo) o punto a punto
    const zs = S.zoneMulti ? (prefs.zoneMShape || "lasso") : prefs.zoneShape;
    if (S.zoneMulti) S.zoneRedo = [];  // algo nuevo: lo deshecho ya no se rehace
    if (zs === "rect" || zs === "ellipse") { drag = { rect: [x, y, x, y], zoneFor: S.zoneFor, selShape: zs }; return; }
    if (zs !== "poly") { drag = { lasso: [[x, y]], zoneFor: S.zoneFor }; return; }
    if (!S.poly) { S.poly = { pts: [[x, y]], zoneFor: S.zoneFor }; drawUI(); return; }
    const [fx, fy] = S.poly.pts[0];
    if (S.poly.pts.length >= 3 && Math.hypot(x - fx, y - fy) * S.zoom < (touch ? 18 : 10)) { finishPoly(); return; }
    S.poly.pts.push([x, y]); drawUI(); return;
  }
  if (S.tool === "move") {
    const sb = selBubble(p);
    const h = sb && !sb.lock && hitHandle(sb, x, y);
    const start = (b, hh) => ({ b, h: hh, x, y, ...scr, box: b.box.slice(), rot: b.rot || 0, rot0: b.rot, shape0: b.shape, at0: b.shapeAt, crop0: b.img && (b.img.crop || [0, 0, 1, 1]) });
    if (h) { drag = start(sb, h); return; }
    const hit = hitBubble(p, x, y), prevSel = S.sel;
    if (hit) {
      const now = performance.now();
      const twice = touch && lastTap.id === hit.id && now - lastTap.t < 450;  // doble toque: editar el texto
      lastTap = { t: now, id: hit.id };
      const cs = curSet(p);
      if (!twice && cs && cs.kind === "text" && (cs.g || cs.items.length > 1) && cs.items.includes(hit)) {  // el grupo se arrastra entero
        if (hit.lock) { status("Ese texto está bloqueado (🔒 en el panel de capas)", false, 2500); drag = { tap: "none", prevSel }; return; }
        const busy = cs.items.map((b) => lockOwner(p, b.id)).find(Boolean);
        if (busy) { status(`${busy.name} está editando un texto de ese grupo`, false, 3000); drag = { tap: "none", prevSel }; return; }
        drag = { ...start(hit, "move"), prevSel, others: cs.items.filter((b) => b !== hit && !b.lock).map((b) => [b, b.box.slice()]) };
        return;
      }
      if (!sb || sb.id !== hit.id) select({ kind: "text", id: hit.id });
      if (!S.sel || S.sel.id !== hit.id) { drag = { tap: "none", prevSel }; return; }  // lo tiene otra persona
      if (twice) { lastTap.id = null; focusText(); return; }
      if (hit.lock) { status("Ese texto está bloqueado: quita el candado 🔒 en el panel de capas para moverlo", false, 2500); drag = { tap: "none", prevSel }; return; }
      drag = { ...start(hit, "move"), prevSel };
    } else { lastTap.id = null; select(null); drag = { tap: "none", prevSel }; }
    return;
  }
  if (S.tool === "select") {
    const shape = prefs.selShape || "rect";
    const op = e.shiftKey && e.altKey ? "inter" : e.shiftKey ? "add" : e.altKey ? "sub" : (prefs.selOp || "replace");
    if (e.altKey) e.preventDefault();
    if (shape === "wand") { selWand(p, x, y, op); return; }
    if (shape === "lasso") { drag = { lasso: [[x, y]], selOp: op }; return; }
    if (shape === "poly") {
      if (!S.poly) { S.poly = { pts: [[x, y]], selOp: op }; drawUI(); return; }
      const [fx, fy] = S.poly.pts[0];
      if (S.poly.pts.length >= 3 && Math.hypot(x - fx, y - fy) * S.zoom < (touch ? 18 : 10)) { finishPoly(); return; }
      S.poly.pts.push([x, y]); drawUI(); return;
    }
    drag = { rect: [x, y, x, y], selOp: op, selShape: shape }; return;
  }
  if (S.tool === "read") {
    const shape = prefs.readShape || "rect";
    if (shape === "lasso") { drag = { lasso: [[x, y]], invert: e.shiftKey }; return; }
    if (shape === "poly") {
      if (!S.poly) { S.poly = { pts: [[x, y]], invert: e.shiftKey }; drawUI(); return; }
      const [fx, fy] = S.poly.pts[0];
      if (S.poly.pts.length >= 3 && Math.hypot(x - fx, y - fy) * S.zoom < (touch ? 18 : 10)) { finishPoly(); return; }
      S.poly.pts.push([x, y]); drawUI(); return;
    }
    drag = { rect: [x, y, x, y], invert: e.shiftKey }; return;
  }
  if (S.tool === "text" || S.tool === "box") {
    const hit = hitBubble(p, x, y);
    if (hit && S.tool === "text" && hit.mode !== "box") { select({ kind: "text", id: hit.id }); if (S.sel && S.sel.id === hit.id) focusText(); return; }
    drag = { rect: [x, y, x, y] };
    return;
  }
  if (["brush", "restore", "magic"].includes(S.tool)) {
    // Ctrl+clic: tomar el color de la imagen (como Krita); Mayús+arrastrar: cambiar el tamaño (Krita);
    // Mayús+clic sin arrastrar: línea recta desde el último punto
    if (ctrlNow(e) && !e.shiftKey) {
      // con un pincel de clonar, Ctrl+clic marca de dónde se copia (como en Krita)
      const cb = S.tool === "brush" && curBrush();
      if (cb && cb.smudge && cb.smudge.engine === "clone") {
        S.cloneSrc = { page: p.id, x: Math.round(x), y: Math.round(y) }; S.cloneOff = null;
        toast("Origen del clon marcado: ahora pinta donde quieras copiarlo");
        drawUI(); return;
      }
      drag = { tap: "eyedrop", x, y, toBg: false }; pickColor(p, x, y, false); return;
    }
    if (e.shiftKey && !drag) { drag = { resize: true, pending: true, ...scr, at: [x, y], size0: prefs.size, pr: penPressure(e), last: e.clientX }; S.mouse = [x, y]; return; }
    startPaintStroke(p, x, y, e);
    return;
  }
  if (S.tool === "eyedrop") { drag = { tap: "eyedrop", x, y, toBg: e.altKey || S.pickBg }; pickColor(p, x, y, drag.toBg); }
});
const ctrlNow = (e) => (e.ctrlKey || e.metaKey) && !e.altKey;
// empieza un trazo de pintura; line: [x0, y0] para una línea recta desde ese punto (Mayús+clic)
function startPaintStroke(p, x, y, e, line = null) {
  {
    const layer = activePaint(p);
    if (!shownIn(p.state, layer) && S.tool !== "magic") { toast(layer.show === false ? `La capa «${layer.name}» está oculta: muéstrala con el ojo para pintar en ella` : `El grupo de la capa «${layer.name}» está oculto: muéstralo con el ojo para pintar`, true); return; }
    if (layer.lock) { toast(`La capa «${layer.name}» está bloqueada: quita el candado 🔒 en el panel de capas para pintar en ella`, true); return; }
    // con una selección se pinta solo adentro (como en Krita); con la transparencia bloqueada, solo donde ya hay
    // algo pintado. Las dos cosas necesitan una capa de píxeles
    if ((selActive(p) || layer.alock) && S.tool !== "magic" && !isRaster(layer)) {
      const why = layer.alock ? "con la transparencia bloqueada (α)" : "solo dentro de la selección";
      if (confirm(`Para pintar ${why}, la capa «${layer.name}» (de trazos) se convierte en capa de píxeles (se puede deshacer). ¿Seguir?`))
        rasterizeLayer(p, layer).then(() => { if (isRaster(layer)) status("Listo: ahora vuelve a pintar", false, 3000); });
      return;
    }
    const pt = [Math.round(x), Math.round(y)];
    const s = { type: S.tool, size: S.tool === "brush" ? prefs.size : Math.max(1, Math.round(prefs.size)), pts: [pt], layer: layer.id };
    if (S.tool !== "magic") {
      let clip = selActive(p) ? S.msel.mask : null;
      if (layer.alock) {  // transparencia bloqueada: la máscara es lo que la capa ya tiene pintado
        const ras = rasterCanvas(p, layer);
        if (ras) {
          const m = mkCanvas(ras.width, ras.height), mg = m.getContext("2d");
          mg.drawImage(ras, 0, 0);
          if (clip) { mg.globalCompositeOperation = "destination-in"; mg.drawImage(clip, 0, 0); }
          clip = m;
        }
      }
      if (clip) s._clip = clip;
    }
    if (S.tool === "brush") {
      const cb = curBrush();
      const bb = brushForStroke(cb);
      if (prefs.brushRot) bb.angle = (bb.angle || 0) + prefs.brushRot;
      if (bb.texture && prefs.texScale && prefs.texScale !== 1) bb.texture.scale = (bb.texture.scale ?? 1) * prefs.texScale;
      if (S.eraseMode) bb.erase = !bb.erase;  // E en el perfil de Krita: modo borrador
      Object.assign(s, { engine: 2, sid: uid(), seed: (Math.random() * 2 ** 31) | 0, b: bb, color: prefs.fg,
        alpha: prefs.alpha / 100, flow: prefs.flow / 100 });
      const pr = Math.round(penPressure(e) * 1000) / 1000, ex = penExtra(e, e.timeStamp);
      s.pts = [ptRow({ x, y, p: pr, v: 0, ...ex })];
      const tool = bb.smudge && (bb.smudge.engine === "filter" || bb.smudge.engine === "clone") ? bb.smudge.engine : null;
      if (tool && !isRaster(layer)) {  // filtro y clon trabajan sobre píxeles
        toast(`Este pincel (${tool === "clone" ? "clonar" : "filtro"}) solo funciona en capas de píxeles: crea una con ▦ o convierte esta capa`, true);
        return;
      }
      if (tool === "clone") {
        if (!S.cloneSrc || S.cloneSrc.page !== p.id) { toast("Primero marca de dónde copiar: Ctrl+clic en ese lugar", true); return; }
        // el origen acompaña al pincel (Krita «mover el punto de origen»): la distancia queda fija entre trazos
        if (!S.cloneOff || bb.smudge.move === false) S.cloneOff = [S.cloneSrc.x - Math.round(x), S.cloneSrc.y - Math.round(y)];
        s._cloneOff = S.cloneOff.slice();
      }
      if (bb.smudge && !bb.erase && isRaster(layer)) s._sm = true;  // mezcla de color (smudge.js)
      if (bb.kv === 2) {  // motor de Krita: la punta acompaña el giro de la vista; el fondo para «mezcla» y degradado
        if (S.rot || S.mirror) s.view = { rot: Math.round(S.rot * 100) / 100, mir: !!S.mirror };
        if (bb.colorSource === "gradient" || (bb.dyn && bb.dyn.mix)) s.bg = prefs.bg;
      }
      if (line) s.pts = [[Math.round(line[0] * 10) / 10, Math.round(line[1] * 10) / 10, pr, 0], s.pts[0]];
      liveBrushStroke = s;
      if (typeof noteRecentColor === "function" && !bb.erase) noteRecentColor(prefs.fg);  // historial de la paleta
    } else if (line) s.pts = [line.map(Math.round), pt];
    symTag(s);  // simetría: el trazo guarda los ejes activos
    p.state.strokes.push(s);
    drag = { stroke: s, sm: [x, y], speed: speedStart(e), t0: e.timeStamp };
    if (s.engine === 2 && s.b.airbrush && !line) {  // aerógrafo: sigue echando pintura aunque el lápiz esté quieto
      const iv = Math.max(8, 1000 / Math.max(1, s.b.airbrush.rate || 20)), d0 = drag;
      d0.air = setInterval(() => {
        if (drag !== d0) { clearInterval(d0.air); return; }
        const last = s.pts[s.pts.length - 1].slice();
        last[3] = 0; last[4] = Math.round(performance.now() - d0.t0);  // mismo reloj que timeStamp
        s.pts.push(last); render2Live();
      }, iv);
    }
    // V (perfil de Krita): línea recta mientras se arrastra
    if (S.vLine && !line) drag.straight = true;
    else if (s.engine === 2 && !line) {
      // los puntos que el suavizado agrega solo (al quedarse quieto el lápiz) también se ven al tiro
      const sm = new StrokeSmoother(prefs.smoothing, () => S.zoom, (q) => { pushPoint(s, q); if (liveBrushStroke === s) render2Live(); });
      sm.start({ x, y, p: s.pts[0][2], v: 0, ...penExtra(e, e.timeStamp) });
      if (prefs.smoothing.mode === "stabilizer") sm.onPoll = () => { if (drag && drag.stroke === s) { S.stab = sm.brush; render2Live(); } };
      drag.smoother = sm;
    }
    S.mouse = [x, y];
    render2();
    return line ? s : null;
  }
}
const strokeChanged = (s) => strokeCache.delete(strokeKey(s));
// Mayús mantenida mientras se pinta: el trazo sigue en línea recta horizontal o vertical desde donde se apretó
// (la dirección la decide el primer movimiento). Al soltar Mayús, vuelve a ser a mano alzada.
function axisLock(d, x, y, on) {
  if (!on) { d.axis = null; d.raw = [x, y]; return [x, y]; }
  // desde donde iba el lápiz justo antes de apretar Mayús (así la recta sigue el trazo, sin saltos)
  if (!d.axis) { const o = d.raw || [x, y]; d.axis = { x: o[0], y: o[1], ax: null }; status("Mayús: línea recta horizontal o vertical (suéltala para seguir a mano)", false, 2000); }
  const L = d.axis;
  if (!L.ax) {
    const dx = x - L.x, dy = y - L.y;
    if (Math.hypot(dx, dy) * S.zoom < 6) return [L.x, L.y];  // todavía no se sabe hacia dónde va
    L.ax = Math.abs(dx) >= Math.abs(dy) ? "h" : "v";
  }
  return L.ax === "h" ? [x, L.y] : [L.x, y];
}
// el punto (x, y) llevado a la recta más cercana en 0°, 45°, 90°… desde (x0, y0)
function snap45(x0, y0, x, y) {
  const dx = x - x0, dy = y - y0, len = Math.hypot(dx, dy), a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return [x0 + Math.cos(a) * len, y0 + Math.sin(a) * len];
}  // el trazo cambió entero (línea recta)
// agrega un punto al trazo (los que quedan muy cerca del anterior solo suben la presión)
function pushPoint(s, q) {
  const last = s.pts[s.pts.length - 1], thr = Math.max(0.6, Math.min(3, (s.size || 1) * 0.04));  // pinceles grandes: menos puntos
  if (Math.hypot(q.x - last[0], q.y - last[1]) < thr) { last[2] = Math.max(last[2], Math.round(q.p * 1000) / 1000); return; }
  s.pts.push(ptRow(q));
}
// un punto del trazo: [x, y, presión, velocidad, ms desde el inicio, inclinación x, inclinación y, giro del lápiz]
function ptRow(q) {
  const r = [Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10, Math.round(q.p * 1000) / 1000, Math.round((q.v || 0) * 10000) / 10000];
  if (q.t !== undefined) r.push(Math.round(q.t));
  if (q.tx || q.ty || q.tw) r.push(Math.round(q.tx || 0), Math.round(q.ty || 0), Math.round(q.tw || 0));
  return r;
}
vp.addEventListener("pointermove", (e) => {
  const p = curPage();
  if (!p) return;
  if (e.pointerType === "touch") {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    const st = multi && multi.start.get(e.pointerId);
    if (st && Math.hypot(e.clientX - st[0], e.clientY - st[1]) > 12) multi.moved = true;
    if (gesture) {
      if (touches.size < 2) return;
      const g = pinchNow(), r = vp.getBoundingClientRect();
      S.zoom = clamp(gesture.zoom * g.d / gesture.d, 0.05, MAX_ZOOM);
      // girar con dos dedos (después de girarlos un poco, para que pellizcar no gire sin querer)
      let da = (g.ang - gesture.ang) * 180 / Math.PI;
      da = normRot(da);
      if (!gesture.twist && Math.abs(da) > 12 && !prefs.noTwist) gesture.twist = true;
      if (gesture.twist) S.rot = normRot(snapRot(normRot(gesture.rot + (S.mirror ? -da : da)), gesture.snap));
      placeView(gesture.img[0], gesture.img[1], g.cx - r.left, g.cy - r.top); S.fitted = false;
      viewOsd();
      applyView();
      return;
    }
    if (ignoreTouch) return;
  }
  const [x, y] = toImg(e);
  S.lastClient = [e.clientX, e.clientY];
  S.mouse = e.pointerType === "touch" && !(drag && drag.stroke) ? null : [x, y];
  $("#stPos").textContent = x >= 0 && y >= 0 && x <= p.w && y <= p.h ? `${Math.round(x)}, ${Math.round(y)} px` : "";
  if (drag && drag.crop) { cropMove(p, x, y); return; }
  if (S.tool === "crop" && !drag && !S.space) vp.style.cursor = cropCursor(p, x, y);
  if (drag && drag.tf) { tfMove(x, y, e); return; }
  if (S.tf && !drag) tfHover(x, y);
  if (drag && drag.peResize) {  // misma fórmula que el tamaño del pincel: medio ancho de pantalla = tamaño máximo
    const half = 0.5 * (screen.availWidth || innerWidth), coeff = Math.min(PE_MAX, half / S.zoom) / half;
    setPeSize(drag.size0 + coeff * (e.clientX - drag.sx));
    S.mouse = drag.at; drawUI(); return;
  }
  if (drag && drag.pe) { peStroke(drag.last[0], drag.last[1], x, y); drag.last = [x, y]; drawUI(); return; }
  if (!drag) {
    if (S.pe) drawUI();  // el círculo de la goma
    if (S.poly) drawUI();  // línea guía hasta el cursor
    if (S.tool === "move" && !S.space) {
      const sb = selBubble(p);
      const h = sb && hitHandle(sb, x, y);
      const CUR = { n: "ns", s: "ns", e: "ew", w: "ew", ne: "nesw", sw: "nesw", nw: "nwse", se: "nwse" };
      vp.style.cursor = h === "rot" ? "alias" : h ? CUR[h] + "-resize" : hitBubble(p, x, y) ? "move" : "default";
    }
    if (["brush", "restore", "magic"].includes(S.tool)) drawUI();
    return;
  }
  if (drag.vrot) {
    const r = vp.getBoundingClientRect(), cx0 = r.width / 2, cy0 = r.height / 2;
    let rot = drag.rot0 + (Math.atan2(e.clientY - r.top - cy0, e.clientX - r.left - cx0) - drag.a0) * 180 / Math.PI;
    if (S.mirror) rot = drag.rot0 - (rot - drag.rot0);  // en espejo el giro va al revés en pantalla
    rot = normRot(rot);
    rot = e.ctrlKey ? Math.round(rot / 15) * 15 : snapRot(rot, drag.snap);  // Ctrl: de 15° en 15°
    S.rot = normRot(rot);
    placeView(drag.img[0], drag.img[1], cx0, cy0); S.fitted = false;
    applyView(); viewOsd(); return;
  }
  if (drag.pan) { S.panX = drag.px + e.clientX - drag.sx; S.panY = drag.py + e.clientY - drag.sy; S.fitted = false; applyView(); return; }
  if (drag.tap === "eyedrop") { pickColor(p, x, y, drag.toBg); return; }
  if (drag.tap) return;
  if (drag.resize) {  // Mayús+arrastrar: tamaño del pincel (fórmula de Krita: medio ancho de pantalla = tamaño máximo)
    if (drag.pending && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
    drag.pending = false;
    const half = 0.5 * (screen.availWidth || innerWidth), maxB = S.tool === "brush" ? 1000 : 300;
    const coeff = Math.min(maxB, half / S.zoom) / half;
    let v = drag.size0 + coeff * (e.clientX - drag.sx);
    v = S.tool === "brush" ? clamp(round2(v), 0.01, 1000) : clamp(Math.round(v), 1, 300);
    if (v !== prefs.size) { prefs.size = v; savePrefs(); syncSizeCtl(); }
    S.mouse = drag.at;
    sizeOsd();
    drawUI(); return;
  }
  if (drag.stroke) {
    const s = drag.stroke;
    if (s.engine === 2) {
      const evs = (e.getCoalescedEvents && e.getCoalescedEvents().length) ? e.getCoalescedEvents() : [e];
      for (const ev of evs) {
        let [ex, ey] = toImg(ev);
        const v = speedNext(drag.speed, ev), pr = penPressure(ev);
        const xt = penExtra(ev, drag.t0);
        if (drag.straight) {  // línea recta: el segundo punto sigue al cursor (con Mayús, en ángulos de 45°)
          if (e.shiftKey && s.pts.length) [ex, ey] = snap45(s.pts[0][0], s.pts[0][1], ex, ey);
          const end = ptRow({ x: ex, y: ey, p: pr, v, ...xt });
          if (s.pts.length < 2) s.pts.push(end); else s.pts[1] = end;
          continue;
        }
        [ex, ey] = axisLock(drag, ex, ey, e.shiftKey);  // Mayús mientras se pinta: horizontal o vertical
        if (drag.smoother) drag.smoother.add({ x: ex, y: ey, p: pr, v, ...xt });
        else pushPoint(s, { x: ex, y: ey, p: pr, v, ...xt });
      }
      if (drag.straight) { strokeChanged(s); render2(); return; }  // la recta se rehace entera
      render2Live(); return;
    } else { const [lx, ly] = axisLock(drag, x, y, e.shiftKey); s.pts.push([Math.round(lx), Math.round(ly)]); }
    render2(); return;
  }
  if (drag.rect) { drag.rect[2] = x; drag.rect[3] = y; drawUI(); return; }
  if (drag.lasso) {
    const [lx, ly] = drag.lasso[drag.lasso.length - 1];
    if (Math.hypot(x - lx, y - ly) * S.zoom >= 3) { drag.lasso.push([x, y]); drawUI(); }
    return;
  }
  if (drag.b) {
    const b = drag.b;
    // un toque con el dedo siempre tiembla un poco: no cuenta como arrastre hasta moverse de verdad
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < (e.pointerType === "touch" ? 7 : 2)) return;
    if (drag.h === "move") {
      b.box = [Math.round(drag.box[0] + x - drag.x), Math.round(drag.box[1] + y - drag.y), drag.box[2], drag.box[3]];
      if (drag.others) for (const [o, b0] of drag.others) o.box = [Math.round(b0[0] + x - drag.x), Math.round(b0[1] + y - drag.y), b0[2], b0[3]];
    } else if (drag.h === "rot") {
      const [bx, by, bw, bh] = b.box;
      let a = Math.atan2(y - (by + bh / 2), x - (bx + bw / 2)) * 180 / Math.PI + 90;
      if (e.shiftKey) a = Math.round(a / 15) * 15;
      a = ((a + 540) % 360) - 180;
      if (e.pointerType === "touch" && Math.abs(a) < 3) a = 0;  // con el dedo, se "pega" al derecho
      b.rot = Math.round(a * 10) / 10;
    } else resizeDrag(b, x, y);
    drag.moved = true;
    render2();
  }
});
function resizeDrag(b, x, y) {
  const [x0, y0, w0, h0] = drag.box, a = (drag.rot || 0) * Math.PI / 180;
  const c0 = [x0 + w0 / 2, y0 + h0 / 2];
  const loc = (px, py) => { const [lx, ly] = rotPt(px, py, c0[0], c0[1], -a); return [lx - c0[0], ly - c0[1]]; };
  const [sx, sy] = loc(drag.x, drag.y), [cx1, cy1] = loc(x, y);
  const dx = cx1 - sx, dy = cy1 - sy;
  let L = -w0 / 2, R = w0 / 2, T = -h0 / 2, B = h0 / 2;
  const h = drag.h;
  if (b.img && h.length === 2) {  // marca de agua: las esquinas cambian el tamaño sin deformarla
    const f = Math.max(12 / Math.min(w0, h0), (w0 + (h.includes("w") ? -dx : dx)) / w0, (h0 + (h.includes("n") ? -dy : dy)) / h0);
    if (h.includes("w")) L = R - w0 * f; else R = L + w0 * f;
    if (h.includes("n")) T = B - h0 * f; else B = T + h0 * f;
  } else if (b.img) {  // y los lados la cortan (o devuelven lo cortado)
    const c = drag.crop0.slice(), fw = w0 / (c[2] - c[0]), fh = h0 / (c[3] - c[1]);
    if (h === "w") { c[0] = clamp(c[0] + dx / fw, 0, c[2] - 10 / fw); L += (c[0] - drag.crop0[0]) * fw; }
    if (h === "e") { c[2] = clamp(c[2] + dx / fw, c[0] + 10 / fw, 1); R += (c[2] - drag.crop0[2]) * fw; }
    if (h === "n") { c[1] = clamp(c[1] + dy / fh, 0, c[3] - 10 / fh); T += (c[1] - drag.crop0[1]) * fh; }
    if (h === "s") { c[3] = clamp(c[3] + dy / fh, c[1] + 10 / fh, 1); B += (c[3] - drag.crop0[3]) * fh; }
    b.img = { ...b.img, crop: c };
  } else {
    if (h.includes("w")) L += dx;
    if (h.includes("e")) R += dx;
    if (h.includes("n")) T += dy;
    if (h.includes("s")) B += dy;
  }
  if (R - L < 10) { if (h.includes("w")) L = R - 10; else R = L + 10; }
  if (B - T < 10) { if (h.includes("n")) T = B - 10; else B = T + 10; }
  const [ccx, ccy] = rotPt(c0[0] + (L + R) / 2, c0[1] + (T + B) / 2, c0[0], c0[1], a);
  const w = R - L, hh = B - T;
  b.box = [Math.round(ccx - w / 2), Math.round(ccy - hh / 2), Math.round(w), Math.round(hh)];
  // la forma del globo detectado se estira con la caja (antes se perdía y el texto pasaba a rectángulo);
  // las formas elipse y dibujada ya son relativas a la caja
  if (drag.shape0) { const q = scaleShape(drag.shape0, drag.at0, drag.box, b.box); b.shape = q.shape; b.shapeAt = q.at; }
}
function scaleShape(sh, at, oldBox, newBox) {
  if (!sh || !at) return { shape: sh, at };
  const [ox, oy, ow, oh] = oldBox, [nx, ny, nw, nh] = newBox;
  const sx = nw / Math.max(1, ow), sy = nh / Math.max(1, oh);
  const dx = ox - at[0], dy = oy - at[1];  // la forma se mueve con la caja: en pantalla va en forma + (caja - shapeAt)
  const n = Math.max(1, Math.round(sh.rows.length * sy)), rows = [];
  for (let k = 0; k < n; k++) {
    const r = sh.rows[Math.min(sh.rows.length - 1, Math.floor(k / sy))];
    rows.push(r ? [nx + (r[0] + dx - ox) * sx, nx + (r[1] + dx - ox) * sx] : null);
  }
  return { shape: { y: ny + (sh.y + dy - oy) * sy, step: sh.step, rows }, at: [nx, ny] };
}
function releaseTouch(e) {  // true = este dedo era parte de un gesto y no hay nada más que hacer
  if (e.pointerType !== "touch") return false;
  touches.delete(e.pointerId);
  S.mouse = null;
  const wasMulti = !!multi && multi.max >= 2, m0 = multi;
  if (!touches.size && multiTapEnd()) { gesture = null; ignoreTouch = false; drawUI(); return true; }
  // «El dedo solo mueve la vista»: un toque breve con un solo dedo abre la paleta (como Krita)
  if (!touches.size && prefs.penOnly && m0 && m0.max === 1 && !m0.moved && performance.now() - m0.t0 < 350
      && typeof openPalette === "function" && prefs.palette !== false && curPage()) {
    if (m0.view) { S.zoom = m0.view[0]; S.panX = m0.view[1]; S.panY = m0.view[2]; S.fitted = m0.view[3]; S.rot = m0.view[4] ?? S.rot; applyView(); }
    drag = null; gesture = null; ignoreTouch = false;
    updateCursor();
    openPalette(e.clientX, e.clientY);
    return true;
  }
  if (!touches.size) multi = null;
  if (gesture) {
    if (touches.size < 2) { gesture = null; ignoreTouch = touches.size > 0; }
    drawUI();
    return true;
  }
  if (ignoreTouch || wasMulti) { if (!touches.size) ignoreTouch = false; else ignoreTouch = true; return true; }
  return false;
}
vp.addEventListener("pointercancel", (e) => { if (multi) multi.moved = true; if (!releaseTouch(e)) { cancelDrag(); updateCursor(); } });
vp.addEventListener("pointerup", (e) => {
  if (releaseTouch(e)) return;
  const p = curPage();
  const d = drag;
  drag = null;
  updateCursor();
  if (e.pointerType === "touch") drawUI();
  if (!d || !p) return;
  if (d.tap === "zoom") {
    const r = vp.getBoundingClientRect();
    zoomAt(nextZoom(d.out ? -1 : 1), d.sx - r.left, d.sy - r.top);
    return;
  }
  if (d.tap || d.pe || d.tf) return;
  if (d.crop) { cropUp(p, d); return; }
  if (d.resize) {
    if (!d.pending) { drawUI(); return; }
    // Mayús+clic sin arrastrar: línea recta desde el último punto pintado
    if (!S.lastPt) { toast("Mayús+clic hace una línea recta desde el último punto pintado: primero pinta algo", false, 2500); return; }
    const [x, y] = d.at;
    const s = startPaintStroke(p, x, y, e, S.lastPt);
    if (s) { drag = null; finishPaintStroke(p, s); }
    return;
  }
  if (d.stroke) {
    if (d.air) clearInterval(d.air);
    if (d.smoother) d.smoother.end();
    S.stab = null;
    finishPaintStroke(p, d.stroke);
    return;
  }
  if (d.lasso && d.zoneFor) { applyTextZone(p, d.zoneFor, d.lasso); return; }
  if (d.rect && d.zoneFor) {  // zona con forma de rectángulo o elipse
    const [x0, y0, x1, y1] = d.rect;
    const bx = Math.min(x0, x1), by = Math.min(y0, y1), bw = Math.abs(x1 - x0), bh = Math.abs(y1 - y0);
    if (bw * S.zoom < 12 || bh * S.zoom < 12) { status("Arrastra para dibujar la zona", false, 2000); drawUI(); return; }
    const pts = d.selShape === "ellipse"
      ? Array.from({ length: 48 }, (_, i) => [bx + bw / 2 + bw / 2 * Math.cos(i * Math.PI / 24), by + bh / 2 + bh / 2 * Math.sin(i * Math.PI / 24)])
      : [[bx, by], [bx + bw, by], [bx + bw, by + bh], [bx, by + bh]];
    applyTextZone(p, d.zoneFor, pts);
    return;
  }
  if (d.selOp && d.lasso) {
    if (d.lasso.length >= 3) selApply(p, (g) => { polyPath(g, d.lasso); g.fill(); }, d.selOp);
    else drawUI();
    return;
  }
  if (d.selOp && d.rect) {
    const [x0, y0, x1, y1] = d.rect;
    const bx = Math.min(x0, x1), by = Math.min(y0, y1), bw = Math.abs(x1 - x0), bh = Math.abs(y1 - y0);
    // un clic sin arrastrar (como en Krita): quita la selección
    if (bw * S.zoom < 3 || bh * S.zoom < 3) { if (d.selOp === "replace") selClear(); else drawUI(); return; }
    selApply(p, (g) => {
      g.beginPath();
      if (d.selShape === "ellipse") g.ellipse(bx + bw / 2, by + bh / 2, bw / 2, bh / 2, 0, 0, Math.PI * 2);
      else g.rect(Math.round(bx), Math.round(by), Math.round(bw), Math.round(bh));
      g.fill();
    }, d.selOp);
    return;
  }
  if (d.lasso) {
    if (d.lasso.length >= 3) readPoly(p, d.lasso, d.invert);
    else { status("Dibuja un contorno alrededor del texto", false, 2500); drawUI(); }
    return;
  }
  if (d.rect && S.tool === "read") {
    const [x0, y0, x1, y1] = d.rect;
    const box = [Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)].map(Math.round);
    if (box[2] * S.zoom < 12 || box[3] * S.zoom < 12) { status("Arrastra un rectángulo alrededor del texto", false, 2500); drawUI(); return; }
    readRegion(p, box, d.invert);
    return;
  }
  if (d.rect) {
    let [x0, y0, x1, y1] = d.rect;
    let w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
    let bx = Math.min(x0, x1), by = Math.min(y0, y1);
    if (w * S.zoom < 12 || h * S.zoom < 12) { w = Math.round(p.w * 0.22); h = Math.round(p.h * 0.08); bx = x0 - w / 2; by = y0 - h / 2; }
    addBubble(S.tool === "box" ? "box" : "none", [bx, by, w, h].map(Math.round));
    drawUI();
    return;
  }
  if (d.b && d.moved) {
    if (d.b.img) { commit(p, d.h === "move" ? "Mover la marca de agua" : d.h === "rot" ? "Girar la marca de agua" : d.h.length === 2 ? "Tamaño de la marca de agua" : "Cortar la marca de agua"); buildProps(); return; }
    commit(p, d.h === "move" ? "Mover texto" : d.h === "rot" ? "Girar texto" : "Cambiar tamaño del texto");
    buildProps();
  }
});
function finishPaintStroke(p, s) {
  if (s === liveBrushStroke) { liveBrushStroke = null; render2(); }
  S.lastPt = s.pts[s.pts.length - 1];
  if (s.type === "magic") magicErase(p, s);
  else {
    rsBakePending(p);  // en una capa de píxeles el trazo pasa a ser píxeles
    commit(p, s.type === "brush" ? "Pincel" : "Restaurar"); buildLayers(); if (S.sel && S.sel.kind === "paint") buildProps();
  }
}
vp.addEventListener("pointerleave", () => { S.mouse = null; drawUI(); $("#stPos").textContent = ""; });
vp.addEventListener("dblclick", (e) => {
  const p = curPage();
  if (p && S.poly && (polyTool() || S.poly.zoneFor)) { finishPoly(); return; }
  if (!p || S.tool !== "move") return;
  const [x, y] = toImg(e);
  const hit = hitBubble(p, x, y);
  if (hit) { select({ kind: "text", id: hit.id }); if (S.sel && S.sel.id === hit.id) focusText(); }
});
vp.addEventListener("wheel", (e) => {
  if (!curPage()) return;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey || S.tool === "zoom" || (krKeys() && !e.shiftKey)) {
    const r = vp.getBoundingClientRect();
    zoomAt(S.zoom * Math.pow(1.0015, -e.deltaY), e.clientX - r.left, e.clientY - r.top);
    viewOsd();
  } else {
    if (e.shiftKey) S.panX -= e.deltaY; else { S.panX -= e.deltaX; S.panY -= e.deltaY; }
    S.fitted = false;
    applyView();
  }
}, { passive: false });
vp.addEventListener("contextmenu", (e) => e.preventDefault());

// arrastrar archivos
vp.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); vp.classList.add("drag"); } });
vp.addEventListener("dragleave", () => vp.classList.remove("drag"));
vp.addEventListener("drop", (e) => {
  e.preventDefault(); vp.classList.remove("drag");
  const files = [...e.dataTransfer.files];
  const fonts = files.filter((f) => /\.(ttf|otf|woff2?)$/i.test(f.name));
  if (fonts.length) { const dt = new DataTransfer(); fonts.forEach((f) => dt.items.add(f)); $("#fontInput").files = dt.files; $("#fontInput").onchange({ target: $("#fontInput") }); }
  const imgs = files.filter((f) => !fonts.includes(f));
  if (imgs.length) addFiles(imgs);
});

// ---------- capas ----------
const KIND = { bubble: "globo", narration: "narración", sfx: "onomatopeya", background: "fondo", manual: "manual" };
const isPending = (b) => !!(b.orig || "").trim() && !(b.text || "").trim() && b.mode !== "box";
const hasPending = (p) => p.state.bubbles.some(isPending);
function bubbleName(b) {
  if (b.name) return b.name;
  if (isPending(b)) return "⋯ " + (b.orig.length > 30 ? b.orig.slice(0, 29) + "…" : b.orig);
  const t = (b.text || "").replace(/\s+/g, " ").trim();
  if (t) return t.length > 34 ? t.slice(0, 33) + "…" : t;
  if (b.img) return "Marca de agua";
  if (b.mode === "box") return "Caja";
  return b.orig ? b.orig.slice(0, 20) : "(texto vacío)";
}
function select(sel, scroll = true) {
  if (sel && sel.kind === "text" && !(S.sel && S.sel.kind === "text" && S.sel.id === sel.id)) {
    const o = lockOwner(curPage(), sel.id);
    if (o) { status(`${o.name} está editando ese texto: espera a que lo suelte`, false, 3000); return; }
  }
  const was = S.sel && S.sel.kind === "text" ? S.sel.id : null;
  if (S.multi && !(sel && S.multi.kind === sel.kind && S.multi.ids.includes(sel.id))) S.multi = null;
  S.sel = sel;
  const p = curPage();
  if (p && sel && sel.kind === "paint") S.activePaint[p.id] = sel.id;
  buildLayers(scroll);
  buildProps();
  drawUI();
  updateDocTab();
  if ((sel && sel.kind === "text" ? sel.id : null) !== was) syncSoon();  // los demás ven al tiro qué texto quedó tomado
}
// ---------- más opciones de capa (como el clic derecho de Krita) ----------
// etiquetas de color, bloquear, bloquear transparencia, aislar, seleccionar opaco, capa desde lo visible y fusionar
// con la de abajo
const LABELS = ["", "#4f8fd1", "#77b24a", "#e2c23c", "#e3893a", "#93613b", "#d8433c", "#a05ec4", "#7c7c80"];
function layerExtras(p, d, x, kind) {
  if (x.label) d.style.boxShadow = `inset 3px 0 0 ${LABELS[x.label]}`;
  const lk = d.querySelector(".lk"), al = d.querySelector(".al");
  if (lk) lk.onclick = (e) => { e.stopPropagation(); x.lock = !x.lock; if (!x.lock) delete x.lock; commit(p, x.lock ? "Bloquear capa" : "Desbloquear capa"); buildLayers(); };
  if (al) al.onclick = (e) => { e.stopPropagation(); x.alock = !x.alock; if (!x.alock) delete x.alock; commit(p, x.alock ? "Bloquear transparencia" : "Desbloquear transparencia"); buildLayers(); };
  // Alt+clic en una capa: aislarla (como en Krita)
  d.onmousedown = (e) => { if (e.altKey && !e.target.closest(".eye,.lk,.al")) { e.preventDefault(); S.multi = null; select({ kind, id: x.id }, false); toggleIsolate(); } };
}
function setLabel(i) {
  const p = curPage(), c = curSet(p);
  if (!c) return;
  const xs = c.g && !S.multi ? [c.g] : c.items;
  for (const x of xs) { if (i) x.label = i; else delete x.label; }
  commit(p, "Etiqueta de color"); buildLayers();
}
function toggleLock(field) {
  const p = curPage(), c = curSet(p);
  if (!c) return;
  const xs = c.items.filter((x) => field === "lock" || c.kind === "paint");
  if (!xs.length) return;
  const on = !xs.every((x) => x[field]);
  for (const x of xs) { if (on) x[field] = true; else delete x[field]; }
  commit(p, (on ? "" : "Des") + (field === "lock" ? (on ? "Bloquear capa" : "bloquear capa") : (on ? "Bloquear transparencia" : "bloquear transparencia")));
  buildLayers();
}
const setLocked = (field) => { const p = curPage(), c = p && curSet(p); return !!(c && c.items.length && c.items.every((x) => x[field])); };
// aislar: se ve solo la capa, el grupo o las capas elegidas (no cambia nada guardado, ni lo que se exporta)
S.iso = null;  // {page, kind, ids}
function toggleIsolate() {
  const p = curPage();
  if (!p) return;
  if (S.iso && S.iso.page === p.id) { S.iso = null; status("Ya no está aislada: se ve todo", false, 2000); }
  else {
    const c = curSet(p);
    if (!c) { toast("Elige una capa, un grupo o varias capas para aislarlas"); return; }
    S.iso = { page: p.id, kind: c.kind, gid: c.g && !S.multi ? c.g.id : null, ids: c.items.map((x) => x.id) };
    status("Capa aislada: solo se ve esto (Alt+clic en la capa o el menú para volver a ver todo)", false, 4000);
  }
  render2(); updateDocTab();
}
function isoOpts(p) {
  const I = S.iso;
  if (!I || !p || I.page !== p.id) return null;
  const g = I.gid && grpById(p, I.gid);
  return { kind: I.kind, ids: new Set(g ? grpMembers(p, g).map((x) => x.id) : I.ids) };
}
// la página tal como se ve (todas las capas), aunque haya una capa aislada en pantalla
function visibleCanvas(p) {
  const c = mkCanvas(p.w, p.h);
  render(c.getContext("2d"), p, {});
  return c;
}
// selección con la forma de lo pintado (lo opaco) en la capa, el grupo o las capas elegidas
function selOpaque(op = "replace") {
  const p = curPage();
  if (!p) return;
  const c = curSet(p);
  if (!c && S.sel && S.sel.kind === "bg") { selAll(); return; }
  if (!c) { toast("Elige una capa (o un grupo) para seleccionar lo que tiene pintado"); return; }
  const m = mkCanvas(p.w, p.h), g = m.getContext("2d"), base = imgNow(p.url);
  for (const x of c.items) {
    if (c.kind === "text") { if (x.mode === "box") drawBox(g, x); else if (x.text) drawText(g, x); continue; }
    if (isRaster(x)) { const ras = rasterCanvas(p, x); if (!ras) { toast("La capa todavía se está cargando: prueba de nuevo en un momento", true); return; } g.drawImage(ras, 0, 0); }
    for (const st of p.state.strokes.filter((q) => q.layer === x.id)) drawStroke(g, st, base, p);
  }
  const before = S.msel;
  selApply(p, (gg) => gg.drawImage(m, 0, 0), op);
  if (!selActive(p) || S.msel === before) toast("No hay nada pintado ahí para seleccionar");
}
function newLayerFromVisible() {
  const p = curPage();
  if (!p) return;
  const l = { id: "p" + uid(), name: "Visible", show: true, opacity: 100, kind: "raster", px: "" };
  rsSetFrom(p, l, visibleCanvas(p));
  const ap = p.state.paint.indexOf(activePaint(p));
  p.state.paint.splice(ap >= 0 ? ap + 1 : p.state.paint.length, 0, l);
  S.activePaint[p.id] = l.id;
  commit(p, "Nueva capa a partir de lo visible"); render2(); select({ kind: "paint", id: l.id });
  status("Capa «Visible»: toda la página (con los textos) como píxeles", false, 2500);
}
// Ctrl+Alt+M: la capa elegida se junta con la de abajo (queda una capa de píxeles con el nombre de la de abajo)
async function mergeDown() {
  const p = curPage();
  if (!p || !S.sel || S.sel.kind !== "paint" || S.multi) { toast("Elige una capa de pintura para fusionarla con la de abajo"); return; }
  const arr = p.state.paint, i = arr.findIndex((l) => l.id === S.sel.id);
  if (i <= 0) { toast("No hay ninguna capa de pintura debajo de esta"); return; }
  const up = arr[i], lo = arr[i - 1];
  if (up.lock || lo.lock) { toast("Una de las dos capas está bloqueada (🔒)", true); return; }
  await preload(p);
  const base = imgNow(p.url), cv = newCanvas(p.w, p.h), g = cv.getContext("2d");
  // cada una con su opacidad propia (la de abajo entera: su opacidad queda en la capa nueva), sin la del grupo
  const draw = (l, op) => {
    const o = l.opacity, gp = l.grp;
    l.opacity = op; delete l.grp;
    try { return drawPaintLayer(g, p, l, base) !== false; } finally { l.opacity = o; if (gp) l.grp = gp; }
  };
  const ok = (lo.show === false || draw(lo, 100)) && (up.show === false || draw(up, up.opacity ?? 100));
  if (!ok) { toast("Todavía se está cargando algo de esas capas: prueba de nuevo en un momento", true); return; }
  const nl = { id: "p" + uid(), name: lo.name, show: lo.show !== false, opacity: lo.opacity ?? 100, kind: "raster", px: "" };
  for (const k of ["grp", "label", "alock"]) if (lo[k]) nl[k] = lo[k];
  rsSetFrom(p, nl, cv);
  arr.splice(i - 1, 2, nl);
  p.state.strokes = p.state.strokes.filter((s) => s.layer !== up.id && s.layer !== lo.id);
  S.activePaint[p.id] = nl.id;
  commit(p, "Fusionar con la capa inferior"); render2(); select({ kind: "paint", id: nl.id });
}

// ---------- grupos de capas (como las carpetas de Krita) ----------
// Un grupo junta capas de pintura (trazos, píxeles, imágenes pegadas…) o textos, que quedan seguidas en la lista:
// se ocultan, se mueven, se copian, se transforman y se fusionan juntas. Cada capa dice su grupo (grp) y los grupos
// van en state.groups. Ctrl+clic / Mayús+clic en el panel eligen varias capas a la vez (S.multi).
S.multi = null;  // {kind: "text"|"paint", ids: [...]}
const grpArr = (p, kind) => (kind === "text" ? p.state.bubbles : p.state.paint);
const grpById = (p, id) => (p.state.groups || []).find((g) => g.id === id);
const grpMembers = (p, g) => grpArr(p, g.kind).filter((x) => x.grp === g.id);
const inMulti = (kind, id) => !!(S.multi && S.multi.kind === kind && S.multi.ids.includes(id));
// deja cada grupo con sus capas seguidas (donde estaba la de más arriba); una capa sin grupo que quedó entre dos del
// mismo grupo entra en él (p. ej. una capa nueva creada dentro); los grupos vacíos se borran
function grpTidy(p) {
  const st = p.state;
  st.groups ||= [];
  for (const kind of ["text", "paint"]) {
    const arr = grpArr(p, kind);
    for (let i = 1; i < arr.length - 1; i++) if (!arr[i].grp && arr[i - 1].grp && arr[i - 1].grp === arr[i + 1].grp) arr[i].grp = arr[i - 1].grp;
    const seen = new Set(), out = [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const x = arr[i];
      if (!x.grp) { out.push(x); continue; }
      if (seen.has(x.grp)) continue;
      seen.add(x.grp);
      const ms = arr.filter((y) => y.grp === x.grp);
      for (let j = ms.length - 1; j >= 0; j--) out.push(ms[j]);
    }
    out.reverse();
    arr.splice(0, arr.length, ...out);
  }
  const all = [...st.bubbles, ...st.paint];
  const used = new Set(all.map((x) => x.grp).filter(Boolean));
  st.groups = st.groups.filter((g) => used.has(g.id));
  for (const x of all) if (x.grp && !st.groups.some((g) => g.id === x.grp)) delete x.grp;
}
// las capas con las que se trabaja: las elegidas a la vez, las del grupo elegido o la capa elegida
function curSet(p) {
  if (!p) return null;
  if (S.multi) {
    const items = grpArr(p, S.multi.kind).filter((x) => S.multi.ids.includes(x.id));
    if (items.length) return { kind: S.multi.kind, items };
  }
  if (S.sel && S.sel.kind === "group") { const g = grpById(p, S.sel.id); if (g) return { kind: g.kind, items: grpMembers(p, g), g }; }
  if (S.sel && (S.sel.kind === "text" || S.sel.kind === "paint")) {
    const x = grpArr(p, S.sel.kind).find((y) => y.id === S.sel.id);
    if (x) return { kind: S.sel.kind, items: [x] };
  }
  return null;
}
const isMultiSet = (p) => { const c = curSet(p); return !!(c && (c.g || c.items.length > 1)); };
// clic en una capa del panel: solo (una), Ctrl (sumar o quitar) o Mayús (desde la elegida hasta esta)
function layerClick(e, kind, id) {
  const p = curPage();
  if (!p) return;
  if (!(e.ctrlKey || e.metaKey || e.shiftKey)) { S.multi = null; select({ kind, id }, false); return; }
  if ((S.multi && S.multi.kind !== kind) || (S.sel && (S.sel.kind === "text" || S.sel.kind === "paint") && S.sel.kind !== kind))
    status("Los textos y la pintura se eligen (y se agrupan) por separado", false, 2500);
  const gsel = S.sel && S.sel.kind === "group" && grpById(p, S.sel.id);
  let ids = S.multi && S.multi.kind === kind ? S.multi.ids.slice()
    : S.sel && S.sel.kind === kind ? [S.sel.id] : gsel && gsel.kind === kind ? grpMembers(p, gsel).map((x) => x.id) : [];
  const arr = grpArr(p, kind);
  if (e.shiftKey && S.sel && S.sel.kind === kind) {
    const a = arr.findIndex((x) => x.id === S.sel.id), b = arr.findIndex((x) => x.id === id);
    if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) if (!ids.includes(arr[i].id)) ids.push(arr[i].id);
    S.multi = ids.length > 1 ? { kind, ids } : null;
    select(S.sel, false);
    return;
  }
  ids = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
  if (!ids.length) { S.multi = null; select(null, false); return; }
  const prim = ids.includes(id) ? id : ids[ids.length - 1];
  S.multi = ids.length > 1 ? { kind, ids } : null;
  select({ kind, id: prim }, false);
}
// la fila de un grupo y debajo sus capas (con sangría), o nada si está cerrado
function eachWithGroups(p, kind, addRow, fn) {
  let last = null;
  for (const x of [...grpArr(p, kind)].reverse()) {
    const g = x.grp ? grpById(p, x.grp) : null;
    if (g && g !== last) groupRow(p, g, addRow);
    last = g;
    if (g && g.open === false) continue;
    const d = fn(x);
    if (g && d) d.classList.add("in-grp");
  }
}
function groupRow(p, g, addRow) {
  const n = grpMembers(p, g).length, on = S.sel && S.sel.kind === "group" && S.sel.id === g.id;
  const d = addRow(`<span class="eye ${g.show === false ? "off" : ""}" title="Mostrar u ocultar todo el grupo">👁</span><span class="tw" title="Abrir o cerrar el grupo">${g.open === false ? "▸" : "▾"}</span>
    <div class="thumb">📁</div><span class="nm" translate="no"></span><span class="badge">${n} capa${n === 1 ? "" : "s"}${(g.opacity ?? 100) < 100 ? ` · ${g.opacity}%` : ""}</span>`,
  "lgrp " + (on ? "on " : "") + (g.show === false ? "hidden-layer" : ""), () => { S.multi = null; select({ kind: "group", id: g.id }, false); });
  d.querySelector(".nm").textContent = g.name;
  d.dataset.gid = g.id;
  if (g.label) d.style.boxShadow = `inset 3px 0 0 ${LABELS[g.label]}`;
  d.onmousedown = (e) => { if (e.altKey) { e.preventDefault(); S.multi = null; select({ kind: "group", id: g.id }, false); toggleIsolate(); } };
  d.querySelector(".eye").onclick = (e) => { e.stopPropagation(); g.show = g.show === false; commit(p, g.show ? "Mostrar grupo" : "Ocultar grupo"); render2(); buildLayers(); };
  d.querySelector(".tw").onclick = (e) => { e.stopPropagation(); g.open = g.open === false; persist(p); buildLayers(); };
  d.ondblclick = (e) => { if (e.target.closest(".tw,.eye")) return; renameLayer(d, g.name, (v) => { g.name = v || g.name; commit(p, "Renombrar grupo"); buildLayers(); buildProps(); }); };
  dragReorder(d, g.kind, g.id, true);
  d.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); S.multi = null; select({ kind: "group", id: g.id }, false); openLayerCtx(e); };
}
// arrastrar en el panel: una capa sobre otra queda encima de ella (y entra o sale del grupo de esa); sobre la fila
// de un grupo entra arriba en el grupo; un grupo entero se mueve sin partir a otro grupo
function layerDrop(p, kind, dragGroup, dragId, ontoGroup, targetId) {
  const arr = grpArr(p, kind);
  const moving = dragGroup ? arr.filter((x) => x.grp === dragId) : arr.filter((x) => x.id === dragId);
  if (!moving.length) return;
  let anchor, grp = null;
  if (ontoGroup) {
    const ms = arr.filter((x) => x.grp === targetId);
    if (!ms.length) return;
    anchor = ms[ms.length - 1];
    if (!dragGroup) grp = targetId;
  } else {
    const t = arr.find((x) => x.id === targetId);
    if (!t) return;
    if (dragGroup && t.grp && t.grp !== dragId) { const ms = arr.filter((x) => x.grp === t.grp); anchor = ms[ms.length - 1]; }
    else anchor = t;
    if (!dragGroup) grp = t.grp || null;
  }
  if (moving.includes(anchor)) return;
  for (const m of moving) arr.splice(arr.indexOf(m), 1);
  arr.splice(arr.indexOf(anchor) + 1, 0, ...moving);  // la lista se muestra al revés: soltar encima = quedar por encima
  if (!dragGroup) for (const m of moving) { if (grp) m.grp = grp; else delete m.grp; }
  commit(p, dragGroup ? "Mover grupo" : "Reordenar capas"); render2(); buildLayers();
}
// subir o bajar un grupo entero (salta por encima de la capa o del grupo de al lado)
function moveBlock(p, c, dir) {
  const arr = grpArr(p, c.kind), items = c.items;
  const lo = arr.indexOf(items[0]), hi = arr.indexOf(items[items.length - 1]);
  const nb = dir > 0 ? arr[hi + 1] : arr[lo - 1];
  if (!nb) return;
  const span = nb.grp ? arr.filter((x) => x.grp === nb.grp) : [nb];
  const rest = arr.filter((x) => !items.includes(x));
  const at = dir > 0 ? rest.indexOf(span[span.length - 1]) + 1 : rest.indexOf(span[0]);
  rest.splice(at, 0, ...items);
  arr.splice(0, arr.length, ...rest);
  commit(p, dir > 0 ? "Subir grupo" : "Bajar grupo"); render2(); buildLayers();
}
function newGroupName(p) {
  const used = new Set((p.state.groups || []).map((g) => g.name));
  let n = 1;
  while (used.has(`Grupo ${n}`)) n++;
  return `Grupo ${n}`;
}
// Ctrl+G: las capas elegidas (o la elegida) quedan en un grupo nuevo, donde estaba la de más arriba
function groupLayers() {
  const p = curPage();
  if (!p) return;
  const c = curSet(p);
  if (!c) { toast("Elige las capas a agrupar: Ctrl+clic o Mayús+clic en el panel de capas"); return; }
  if (c.g) { toast("Ya es un grupo (para desagruparlo: Ctrl+Alt+G)"); return; }
  const arr = grpArr(p, c.kind), items = c.items, top = items[items.length - 1];
  const nested = items.some((x) => x.grp);
  const below = arr.slice(0, arr.indexOf(top)).filter((x) => !items.includes(x)).length;
  const rest = arr.filter((x) => !items.includes(x));
  rest.splice(below, 0, ...items);
  arr.splice(0, arr.length, ...rest);
  const g = { id: "g" + uid(), name: newGroupName(p), kind: c.kind, show: true, open: true, opacity: 100 };
  p.state.groups ||= [];
  p.state.groups.push(g);
  for (const x of items) x.grp = g.id;
  S.multi = null;
  commit(p, "Agrupar capas"); render2();
  select({ kind: "group", id: g.id });
  status(`«${g.name}»: ${items.length} capa${items.length === 1 ? "" : "s"}${nested ? " (salieron de su grupo anterior: no hay grupos dentro de grupos)" : ""} · doble clic en el nombre para renombrarlo`, false, 4000);
}
// Ctrl+Alt+G: deshace el grupo elegido (o el de la capa elegida); sus capas quedan elegidas
function ungroupLayers() {
  const p = curPage();
  if (!p) return;
  const c = curSet(p);
  const g = c && (c.g || (c.items.length && c.items.every((x) => x.grp === c.items[0].grp) && c.items[0].grp && grpById(p, c.items[0].grp)));
  if (!g) { toast("Elige un grupo (o una capa de un grupo) para desagrupar"); return; }
  const ms = grpMembers(p, g);
  for (const x of ms) delete x.grp;
  commit(p, "Desagrupar");
  S.multi = ms.length > 1 ? { kind: g.kind, ids: ms.map((x) => x.id) } : null;
  render2();
  select(ms.length ? { kind: g.kind, id: ms[ms.length - 1].id } : null);
}
// saca las capas elegidas de su grupo: quedan justo encima de él
function leaveGroup() {
  const p = curPage(), c = curSet(p);
  if (!c || c.g) return;
  const arr = grpArr(p, c.kind);
  for (const x of c.items.filter((y) => y.grp)) {
    const gid = x.grp, i = arr.indexOf(x);
    delete x.grp;
    arr.splice(i, 1);
    const ms = arr.filter((y) => y.grp === gid);
    arr.splice(ms.length ? arr.indexOf(ms[ms.length - 1]) + 1 : i, 0, x);
  }
  commit(p, "Sacar del grupo"); render2(); select(S.sel);
}
function deleteSet(p, c) {
  const ids = new Set(c.items.map((x) => x.id));
  if (c.kind === "text") p.state.bubbles = p.state.bubbles.filter((b) => !ids.has(b.id));
  else {
    p.state.paint = p.state.paint.filter((l) => !ids.has(l.id));
    p.state.strokes = p.state.strokes.filter((s) => !ids.has(s.layer));
    if (!p.state.paint.length) p.state.paint.push({ id: "p" + uid(), name: "Retoques", show: true, opacity: 100 });
  }
  S.multi = null; S.sel = null;
  commit(p, c.g ? "Eliminar grupo" : "Eliminar capas"); render2(); select(null);
}
function duplicateSet(p, c) {
  const arr = grpArr(p, c.kind);
  if (c.kind === "paint" && c.items.some((l) => isRaster(l) && !rasterCanvas(p, l))) { toast("La capa todavía se está cargando: prueba de nuevo en un momento", true); return; }
  const ng = c.g ? { ...c.g, id: "g" + uid(), name: c.g.name + " copia" } : null;
  const copies = c.items.map((x) => {
    let y;
    if (c.kind === "text") { y = textCopy(x, x.name ? x.name + " copia" : ""); y.box = [x.box[0] + 12, x.box[1] + 12, x.box[2], x.box[3]]; }
    else {
      y = { ...x, id: "p" + uid(), name: x.name + " copia" };
      if (isRaster(x)) rsSetFrom(p, y, rasterCanvas(p, x));
      for (const s of p.state.strokes.filter((q) => q.layer === x.id)) p.state.strokes.push({ ...JSON.parse(JSON.stringify(s)), layer: y.id });
    }
    if (ng) y.grp = ng.id; else if (x.grp) y.grp = x.grp; else delete y.grp;
    return y;
  });
  arr.splice(arr.indexOf(c.items[c.items.length - 1]) + 1, 0, ...copies);
  if (ng) p.state.groups.push(ng);
  commit(p, ng ? "Duplicar grupo" : "Duplicar capas"); render2();
  if (ng) select({ kind: "group", id: ng.id });
  else { S.multi = { kind: c.kind, ids: copies.map((x) => x.id) }; select({ kind: c.kind, id: copies[copies.length - 1].id }); }
}
function copySet(p, c, cut) {
  const items = [];
  for (const x of c.items) {
    if (c.kind === "text") { items.push({ b: JSON.parse(JSON.stringify(x, (k, v) => (k.startsWith("_") ? undefined : v))) }); continue; }
    let canvas = null;
    if (isRaster(x)) {
      const src = rasterCanvas(p, x);
      if (!src) { toast("La capa todavía se está cargando: prueba de nuevo en un momento", true); return false; }
      canvas = mkCanvas(src.width, src.height); canvas.getContext("2d").drawImage(src, 0, 0);
    }
    items.push({ l: JSON.parse(JSON.stringify(x)), strokes: p.state.strokes.filter((s) => s.layer === x.id).map((s) => JSON.parse(JSON.stringify(s))), canvas });
  }
  layerClip = { kind: "set", setKind: c.kind, g: c.g ? { name: c.g.name, opacity: c.g.opacity ?? 100, show: c.g.show !== false } : null, items, page: p.id };
  const what = c.g ? `el grupo «${c.g.name}»` : `${items.length} capas`;
  if (cut) { deleteSet(p, c); status(`Cortaste ${what}: pégalo con Ctrl+V (aquí o en otra página)`, false, 3000); }
  else status(`Copiaste ${what}: pégalo con Ctrl+V (aquí o en otra página)`, false, 3000);
  return true;
}
function pasteSet(p, c0) {
  const same = c0.page === p.id, kind = c0.setKind, arr = grpArr(p, kind);
  const g = c0.g ? { id: "g" + uid(), name: c0.g.name + (same ? " copia" : ""), kind, show: c0.g.show, open: true, opacity: c0.g.opacity } : null;
  const made = c0.items.map((it) => {
    let c;
    if (kind === "text") {
      c = textCopy(it.b, it.b.name ? it.b.name + (same ? " copia" : "") : "");
      const [x, y, w, h] = it.b.box, d = same ? 12 : 0;
      c.box = [Math.round(clamp(x + d, 0, Math.max(0, p.w - w))), Math.round(clamp(y + d, 0, Math.max(0, p.h - h))), w, h];
    } else {
      c = { ...JSON.parse(JSON.stringify(it.l)), id: "p" + uid() };
      if (same) c.name += " copia";
      if (it.canvas) rsSetFrom(p, c, it.canvas);
      for (const st of it.strokes) p.state.strokes.push({ ...JSON.parse(JSON.stringify(st)), layer: c.id });
    }
    if (g) c.grp = g.id; else delete c.grp;
    return c;
  });
  let at;
  if (kind === "text") { const sb = selBubble(p); at = sb ? arr.indexOf(sb) + 1 : arr.length; }
  else { const ap = arr.indexOf(activePaint(p)); at = ap >= 0 ? ap + 1 : arr.length; }
  arr.splice(at, 0, ...made);
  if (g) { p.state.groups ||= []; p.state.groups.push(g); }
  if (kind === "paint") S.activePaint[p.id] = made[made.length - 1].id;
  commit(p, g ? "Pegar grupo" : "Pegar capas"); render2();
  if (g) select({ kind: "group", id: g.id });
  else { S.multi = made.length > 1 ? { kind, ids: made.map((x) => x.id) } : null; select({ kind, id: made[made.length - 1].id }); }
}
// junta el grupo (o las capas de pintura elegidas) en una sola capa de píxeles, con lo que se ve de cada una
async function mergeSet() {
  const p = curPage(), c = curSet(p);
  if (!c || c.kind !== "paint" || (!c.g && c.items.length < 2)) { toast("Elige un grupo de pintura o varias capas de pintura para fusionarlas"); return; }
  if (c.items.some((l) => l.lock)) { toast("Hay capas bloqueadas (🔒): quítales el candado para fusionarlas", true); return; }
  await preload(p);
  const base = imgNow(p.url), cv = newCanvas(p.w, p.h), g = cv.getContext("2d");
  // capas elegidas dentro de un grupo: la opacidad del grupo no se hornea (la capa nueva sigue en el grupo)
  const og = !c.g && c.items[0].grp ? grpById(p, c.items[0].grp) : null, op0 = og && og.opacity;
  if (og) og.opacity = 100;
  let ok = true;
  try { for (const l of c.items) if (l.show !== false) ok = drawPaintLayer(g, p, l, base) !== false && ok; }
  finally { if (og) og.opacity = op0; }
  if (!ok) { toast("Todavía se está cargando algo de esas capas: prueba de nuevo en un momento", true); return; }
  const top = c.items[c.items.length - 1];
  const nl = { id: "p" + uid(), name: c.g ? c.g.name : top.name, show: true, opacity: 100, kind: "raster", px: "" };
  if (!c.g && top.grp) nl.grp = top.grp;
  rsSetFrom(p, nl, cv);
  const arr = p.state.paint;
  arr.splice(arr.indexOf(top) + 1, 0, nl);
  const ids = new Set(c.items.map((l) => l.id));
  p.state.paint = arr.filter((l) => !ids.has(l.id));
  p.state.strokes = p.state.strokes.filter((s) => !ids.has(s.layer));
  S.activePaint[p.id] = nl.id; S.multi = null;
  commit(p, c.g ? "Fusionar grupo" : "Fusionar capas"); render2();
  select({ kind: "paint", id: nl.id });
  status(`Fusionado en la capa de píxeles «${nl.name}»`, false, 2500);
}
function groupProps(box, p, g) {
  const ms = grpMembers(p, g), paint = g.kind === "paint";
  box.innerHTML = `<div class="sec"><div class="sec-h">Grupo de ${paint ? "pintura" : "textos"}</div>
    <div class="r"><span class="l">Nombre</span><input type="text" id="gpName" style="flex:1"></div>
    ${paint ? `<div class="r"><span class="l">Opacidad</span><input type="range" id="gpOp" min="0" max="100" value="${g.opacity ?? 100}"><span class="val" id="gpOpV">${g.opacity ?? 100}%</span></div>` : ""}
    <p class="info">${ms.length} capa${ms.length === 1 ? "" : "s"}. ${paint ? "Ctrl+T las transforma juntas; «Fusionar» las junta en una sola capa de píxeles."
      : "Arrastra cualquiera de sus textos con Mover (o usa las flechas) y se mueven todos juntos."} El ojo del grupo las oculta todas. Arrastra una capa sobre el grupo para meterla.</p>
    <div class="btns">${paint ? `<button id="gpTf">Transformar</button><button id="gpMerge">Fusionar</button>` : ""}<button id="gpUn">Desagrupar</button>
    <button id="gpDup">Duplicar</button><button id="gpDel" class="danger">Eliminar</button></div></div>`;
  $("#gpName").value = g.name;
  $("#gpName").onchange = () => { g.name = $("#gpName").value.trim() || g.name; commit(p, "Renombrar grupo"); buildLayers(); updateDocTab(); };
  if ($("#gpOp")) $("#gpOp").oninput = () => { g.opacity = +$("#gpOp").value; $("#gpOpV").textContent = g.opacity + "%"; render2(); commit(p, "Opacidad del grupo", true); buildLayers(); };
  if ($("#gpTf")) $("#gpTf").onclick = transformActive;
  if ($("#gpMerge")) $("#gpMerge").onclick = mergeSet;
  $("#gpUn").onclick = ungroupLayers;
  $("#gpDup").onclick = duplicateLayer;
  $("#gpDel").onclick = deleteLayer;
}
function multiProps(box, p, c) {
  const paint = c.kind === "paint", hidden = c.items.every((x) => x.show === false);
  box.innerHTML = `<div class="sec"><div class="sec-h">${c.items.length} ${paint ? "capas de pintura" : "textos"} elegidos</div>
    <p class="info">Ctrl+clic suma o quita una capa; Mayús+clic elige todas las de en medio. ${paint ? "Ctrl+T las transforma juntas." : "Arrastra uno de ellos con Mover y se mueven todos."}</p>
    <button class="primary big" id="mpGrp" title="Ctrl+G">Agrupar</button>
    <div class="btns">${paint ? `<button id="mpTf">Transformar</button><button id="mpMerge">Fusionar</button>` : ""}<button id="mpVis">${hidden ? "Mostrar" : "Ocultar"}</button>
    <button id="mpDup">Duplicar</button><button id="mpDel" class="danger">Eliminar</button></div></div>`;
  $("#mpGrp").onclick = groupLayers;
  if ($("#mpTf")) $("#mpTf").onclick = transformActive;
  if ($("#mpMerge")) $("#mpMerge").onclick = mergeSet;
  $("#mpVis").onclick = () => { for (const x of c.items) x.show = hidden; commit(p, hidden ? "Mostrar capas" : "Ocultar capas"); render2(); buildLayers(); buildProps(); };
  $("#mpDup").onclick = duplicateLayer;
  $("#mpDel").onclick = deleteLayer;
}

function buildLayers(scroll = false) {
  const box = $("#layerList");
  box.innerHTML = "";
  const p = curPage();
  $("#stLayers").textContent = p ? `${p.state.bubbles.length + p.state.paint.length + 2} capas` : "";
  if (!p) return;
  const st = p.state;
  const ap = activePaint(p);
  const row = (html, cls, onclick) => {
    const d = document.createElement("div");
    d.className = "layer " + (cls || "");
    d.innerHTML = html;
    if (onclick) d.onclick = onclick;
    box.appendChild(d);
    return d;
  };
  row(`<span class="nm">Textos (${st.bubbles.length})</span>`, "group");
  eachWithGroups(p, "text", row, (b) => {
    const on = (S.sel && S.sel.kind === "text" && S.sel.id === b.id) || inMulti("text", b.id);
    const thumb = b.img ? `<div class="thumb wm-thumb" style="background-image:url('${esc(b.img.url)}')"></div>` : b.mode === "box" ? `<div class="thumb" style="background:${esc(b.bg || "#fff")};color:#555">▭</div>` : `<div class="thumb">T</div>`;
    const d = row(`<span class="eye ${b.show === false ? "off" : ""}" title="Mostrar u ocultar">👁</span>${thumb}
      <span class="nm" translate="no"></span><span class="badge">${b.img ? "marca" : isPending(b) ? "sin traducir" : KIND[b.kind] || ""}</span>
      <span class="lk ${b.lock ? "on" : ""}" title="Bloquear (no se mueve ni se cambia de tamaño)">🔒</span>`,
    (on ? "on " : "") + (b.show === false ? "hidden-layer" : ""), (e) => layerClick(e, "text", b.id));
    d.querySelector(".nm").textContent = bubbleName(b);
    d.dataset.id = b.id;
    layerExtras(p, d, b, "text");
    d.querySelector(".eye").onclick = (e) => { e.stopPropagation(); b.show = b.show === false; commit(p, b.show ? "Mostrar capa" : "Ocultar capa"); render2(); buildLayers(); };
    d.ondblclick = () => renameLayer(d, b.name || "", (v) => { b.name = v; commit(p, "Renombrar capa"); buildLayers(); buildProps(); });
    dragReorder(d, "text", b.id);
    d.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); if (!inMulti("text", b.id)) select({ kind: "text", id: b.id }, false); openLayerCtx(e); };
    if (on && scroll) setTimeout(() => d.scrollIntoView({ block: "nearest" }), 0);
    return d;
  });
  row(`<span class="nm">Pintura (${st.paint.length})</span>`, "group");
  eachWithGroups(p, "paint", row, (l) => {
    const on = (S.sel && S.sel.kind === "paint" && S.sel.id === l.id) || inMulti("paint", l.id);
    const n = st.strokes.filter((s) => s.layer === l.id).length, ras = isRaster(l);
    const d = row(`<span class="eye ${l.show === false ? "off" : ""}">👁</span><div class="thumb" title="${ras ? "Capa de píxeles" : "Capa de trazos"}">${ras ? "▦" : "🖌"}</div>
      <span class="nm" translate="no"></span><span class="badge">${l.id === ap.id ? "activa · " : ""}${ras ? "píxeles" : `${n} trazos`}${(l.opacity ?? 100) < 100 ? ` · ${l.opacity}%` : ""}</span>
      <span class="al ${l.alock ? "on" : ""}" title="Bloquear transparencia: solo se pinta donde ya hay algo (para recolorear sin salirse)">α</span>
      <span class="lk ${l.lock ? "on" : ""}" title="Bloquear capa (no se pinta, ni se borra su contenido, ni se transforma)">🔒</span>`,
    (on ? "on " : "") + (l.show === false ? "hidden-layer" : ""), (e) => layerClick(e, "paint", l.id));
    d.querySelector(".nm").textContent = l.name;
    layerExtras(p, d, l, "paint");
    d.querySelector(".eye").onclick = (e) => { e.stopPropagation(); l.show = l.show === false; commit(p, l.show ? "Mostrar capa" : "Ocultar capa"); render2(); buildLayers(); };
    d.ondblclick = () => renameLayer(d, l.name, (v) => { l.name = v || l.name; commit(p, "Renombrar capa"); buildLayers(); buildProps(); });
    dragReorder(d, "paint", l.id);
    d.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); if (!inMulti("paint", l.id)) select({ kind: "paint", id: l.id }, false); openLayerCtx(e); };
    return d;
  });
  const patches = st.bubbles.filter((b) => b.mode === "text" && b.patch).length;
  const dc = row(`<span class="eye ${st.vis.clean ? "" : "off"}">👁</span><div class="thumb">✦</div><span class="nm">Limpieza</span>
    <span class="badge">${patches} globos borrados</span>`, (S.sel && S.sel.kind === "clean" ? "on " : "") + (st.vis.clean ? "" : "hidden-layer"),
  () => select({ kind: "clean" }, false));
  dc.querySelector(".eye").onclick = (e) => { e.stopPropagation(); st.vis.clean = !st.vis.clean; commit(p, st.vis.clean ? "Mostrar limpieza" : "Ocultar limpieza"); render2(); buildLayers(); };
  const db = row(`<span class="eye ${st.vis.bg ? "" : "off"}">👁</span><div class="thumb"><img src="${esc(p.url)}"></div><span class="nm">Fondo (original)</span>
    <span class="badge">🔒</span>`, (S.sel && S.sel.kind === "bg" ? "on " : "") + (st.vis.bg ? "" : "hidden-layer"), () => select({ kind: "bg" }, false));
  db.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); select({ kind: "bg" }, false); openLayerCtx(e); };
  db.querySelector(".eye").onclick = (e) => { e.stopPropagation(); st.vis.bg = !st.vis.bg; commit(p, st.vis.bg ? "Mostrar fondo" : "Ocultar fondo"); render2(); buildLayers(); };
}
function renameLayer(row, cur, done) {
  const nm = row.querySelector(".nm");
  nm.innerHTML = `<input type="text" value="${esc(cur)}">`;
  const inp = nm.querySelector("input");
  inp.focus(); inp.select();
  let finished = false;
  const end = (ok) => { if (finished) return; finished = true; if (ok) done(inp.value.trim()); else buildLayers(); };
  inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") end(true); if (e.key === "Escape") end(false); };
  inp.onblur = () => end(true);
  inp.onclick = (e) => e.stopPropagation();
}
function dragReorder(el, kind, id, isGroup = false) {
  el.draggable = true;
  el.ondragstart = (e) => { e.dataTransfer.setData("text/x-layer", `${isGroup ? "g" : "l"}:${kind}:${id}`); e.dataTransfer.effectAllowed = "move"; };
  el.ondragover = (e) => { if ([...e.dataTransfer.types].includes("text/x-layer")) { e.preventDefault(); el.classList.add("dragover"); } };
  el.ondragleave = () => el.classList.remove("dragover");
  el.ondrop = (e) => {
    e.preventDefault(); el.classList.remove("dragover");
    const [t2, k2, id2] = e.dataTransfer.getData("text/x-layer").split(":");
    if (k2 !== kind || id2 === id) return;
    layerDrop(curPage(), kind, t2 === "g", id2, isGroup, id);
  };
}
function moveLayer(dir) {
  const p = curPage();
  if (!p || !S.sel) return;
  if (S.sel.kind === "group") { const c = curSet(p); if (c) moveBlock(p, c, dir); return; }
  const arr = S.sel.kind === "text" ? p.state.bubbles : S.sel.kind === "paint" ? p.state.paint : null;
  if (!arr) return;
  const i = arr.findIndex((x) => x.id === S.sel.id), j = i + dir;
  if (i < 0 || j < 0 || j >= arr.length) return;
  if (arr[i].grp !== arr[j].grp) {  // en el borde de un grupo: primero sale de él (o entra al de al lado), como en Krita
    if (arr[i].grp) delete arr[i].grp; else arr[i].grp = arr[j].grp;
    commit(p, arr[i].grp ? "Meter en el grupo" : "Sacar del grupo"); render2(); buildLayers();
    return;
  }
  [arr[i], arr[j]] = [arr[j], arr[i]];
  commit(p, dir > 0 ? "Subir capa" : "Bajar capa"); render2(); buildLayers();
}
function duplicateLayer() {
  const p = curPage();
  if (!p || !S.sel) return;
  if (isMultiSet(p)) { duplicateSet(p, curSet(p)); return; }
  if (S.sel.kind === "text") {
    const b = selBubble(p);
    const c = textCopy(b, b.name ? b.name + " copia" : "");
    c.box = [b.box[0] + 12, b.box[1] + 12, b.box[2], b.box[3]];
    p.state.bubbles.splice(p.state.bubbles.indexOf(b) + 1, 0, c);
    commit(p, "Duplicar capa"); render2(); select({ kind: "text", id: c.id });
  } else if (S.sel.kind === "paint") {
    const l = p.state.paint.find((x) => x.id === S.sel.id);
    const c = { ...l, id: "p" + uid(), name: l.name + " copia" };
    if (isRaster(l)) {
      const src = rasterCanvas(p, l);
      if (!src) { toast("La capa todavía se está cargando: prueba de nuevo en un momento", true); return; }
      rsSetFrom(p, c, src);
    }
    p.state.paint.splice(p.state.paint.indexOf(l) + 1, 0, c);
    for (const s of p.state.strokes.filter((s) => s.layer === l.id)) p.state.strokes.push({ ...JSON.parse(JSON.stringify(s)), layer: c.id });
    commit(p, "Duplicar capa"); render2(); select({ kind: "paint", id: c.id });
  }
}
function deleteLayer() {
  const p = curPage();
  if (!p || !S.sel) return;
  if (isMultiSet(p)) { deleteSet(p, curSet(p)); return; }
  if (S.sel.kind === "text") {
    p.state.bubbles = p.state.bubbles.filter((b) => b.id !== S.sel.id);
    commit(p, "Eliminar capa de texto"); S.sel = null;
  } else if (S.sel.kind === "paint") {
    if (p.state.paint.length === 1) {
      if (!emptyPaintLayer(p, p.state.paint[0])) return;
      p.state.strokes = [];
      commit(p, "Vaciar capa de pintura");
    } else {
      const id = S.sel.id;
      p.state.paint = p.state.paint.filter((l) => l.id !== id);
      p.state.strokes = p.state.strokes.filter((s) => s.layer !== id);
      commit(p, "Eliminar capa de pintura"); S.sel = null;
    }
  } else { toast("El fondo y la limpieza no se pueden eliminar (puedes ocultarlos con el ojo)"); return; }
  render2(); select(S.sel);
}
// kind «raster»: capa de píxeles (como Krita); si no, capa de trazos (cada trazo se puede editar)
function newPaintLayer(kind) {
  const p = curPage();
  if (!p) return;
  const n = p.state.paint.length + 1, raster = kind === "raster";
  const l = raster ? { id: "p" + uid(), name: `Píxeles ${n}`, show: true, opacity: 100, kind: "raster", px: "" }
    : { id: "p" + uid(), name: `Pintura ${n}`, show: true, opacity: 100 };
  // se agrega encima de la capa activa, como en Krita
  const ap = p.state.paint.indexOf(activePaint(p));
  p.state.paint.splice(ap >= 0 ? ap + 1 : p.state.paint.length, 0, l);
  S.activePaint[p.id] = l.id;
  commit(p, raster ? "Nueva capa de píxeles" : "Nueva capa de pintura");
  select({ kind: "paint", id: l.id });
}
// vacía una capa de pintura: sus trazos y, si es de píxeles, sus píxeles
function emptyPaintLayer(p, l) {
  if (l.lock) { toast(`La capa «${l.name}» está bloqueada (🔒)`, true); return false; }
  p.state.strokes = p.state.strokes.filter((q) => q.layer !== l.id);
  if (isRaster(l) && l.px && !rsClear(p, l)) { toast("La capa todavía se está cargando: prueba de nuevo en un momento", true); return false; }
  return true;
}
// convierte una capa de trazos en capa de píxeles (los trazos dejan de ser editables uno por uno)
async function rasterizeLayer(p, l) {
  if (isRaster(l)) return;
  await preload(p);
  const c = newCanvas(p.w, p.h), g = c.getContext("2d"), base = imgNow(p.url);
  for (const s of p.state.strokes.filter((q) => q.layer === l.id)) {
    if (drawStroke(g, s, base, p) === false) { toast("Faltan puntas de pincel por cargar: prueba de nuevo en un momento", true); return; }
  }
  l.kind = "raster";
  rsSetFrom(p, l, c);
  p.state.strokes = p.state.strokes.filter((q) => q.layer !== l.id);
  commit(p, "Convertir en capa de píxeles");
  render2(); buildLayers(); buildProps();
}
function viewCenterBox(p, fw = 0.22, fh = 0.08) {
  const w = Math.round(p.w * fw), h = Math.round(p.h * fh);
  const [cxi, cyi] = scrToImg(vp.clientWidth / 2, vp.clientHeight / 2);
  return [Math.round(clamp(cxi - w / 2, 0, p.w - w)), Math.round(clamp(cyi - h / 2, 0, p.h - h)), w, h];
}
function addBubble(mode, box) {
  const p = curPage();
  if (!p) return;
  const b = {
    id: uid(), kind: "manual", name: "", orig: "", text: mode === "box" ? "" : "", box: box || viewCenterBox(p),
    src: null, patch: null, mode, show: true, size: null, outline: "auto", color: prefs.fg, bg: prefs.bg,
    font: mode === "box" ? "" : prefs.textFont || "",
  };
  p.state.bubbles.push(b);
  commit(p, mode === "box" ? "Nueva caja" : "Nuevo texto");
  render2();
  if (S.tool !== "move" && S.tool !== "text" && S.tool !== "box") setTool("move");
  select({ kind: "text", id: b.id });
  if (mode !== "box") focusText();
}
function focusText() {
  if (compact()) setSheet("props");  // en pantallas chicas el texto se edita en la hoja de Propiedades
  const go = () => {
    const t = $("#pText");
    if (!t || document.activeElement === t) return;
    t.focus();
    const n = richText(t).length;
    if (S.coarse) richSelSet(t, n, n);  // con el dedo: cursor al final, sin seleccionar todo
    else richSelSet(t, 0, n);
  };
  go(); setTimeout(go, 30);
}

// ---------- propiedades ----------
function buildProps() {
  const box = $("#props");
  box.className = "panel-body props";
  const p = curPage();
  if (!p) { box.innerHTML = '<p class="info">Añade páginas con Archivo → Añadir páginas o arrastrándolas.</p>'; return; }
  const sel = S.sel;
  if (sel && sel.kind === "group") { const g = grpById(p, sel.id); if (g) return groupProps(box, p, g); }
  if (S.multi) { const c = curSet(p); if (c && c.items.length > 1) return multiProps(box, p, c); }
  if (sel && sel.kind === "text") {
    const b = selBubble(p);
    if (b) return textProps(box, p, b);
  }
  if (sel && sel.kind === "paint") {
    const l = p.state.paint.find((x) => x.id === sel.id);
    if (l) return paintProps(box, p, l);
  }
  if (sel && sel.kind === "clean") return cleanProps(box, p);
  pageProps(box, p);
}
function pageProps(box, p) {
  const n = p.state.bubbles.length;
  const STATUS = { pending: "Sin traducir", work: "Trabajando…", done: "Traducida", err: "Error", detected: "Textos detectados, sin traducir", empty: noText(p) ? "Sin texto" : "Traducida" };
  const np = p.state.bubbles.filter(isPending).length;
  box.innerHTML = `<div class="sec"><div class="sec-h">Página</div>
    <div class="r"><span class="l">Archivo</span><span class="nmv"></span></div>
    <div class="r"><span class="l">Tamaño</span><span>${p.w} × ${p.h} px</span></div>
    <div class="r"><span class="l">Estado</span><span>${STATUS[p.status] || p.status} · ${n} textos${np ? ` (${np} sin traducir)` : ""}</span></div>
    <label class="r chk"><input type="checkbox" id="ppSkip" ${p.skip ? "checked" : ""}><span>Omitir al traducir y detectar todo</span></label></div>
    <div class="sec"><div class="sec-h">Acciones</div>
    <button class="primary big" id="ppTr">${np ? `Traducir los ${np} textos detectados` : "Traducir esta página"}</button>
    <button class="big" id="ppDet" title="${p.state.bubbles.some((b) => !isKept(b)) ? "Lee otra vez la página y reemplaza sus textos. Los que agregaste a mano se quedan" : ""}">${p.state.bubbles.some((b) => !isKept(b)) ? "Volver a detectar esta página" : "Detectar textos (sin traducir)"}</button>
    ${p.state.bubbles.some(isUnread) ? `<button class="big" id="ppUnread" title="El detector vio texto en estas cajas pero el OCR no lo leyó: se leen con el lector de «Leer zona» (${prefs.reader === "ocr" ? "OCR local" : "IA"})">${p.state.bubbles.filter(isUnread).length === 1 ? "Leer la caja vacía" : `Leer las ${p.state.bubbles.filter(isUnread).length} cajas vacías`}</button>` : ""}
    <div class="btns"><button id="ppOrig" title="Atajo: C">${S.showOrig ? "Ver traducción" : "Ver original"}</button><button id="ppExp">Exportar PNG</button>
    <button id="ppText">+ Texto</button><button id="ppBox">+ Caja</button></div></div>
    <div class="sec"><div class="sec-h">Tamaño de texto</div>
    <button class="big" id="ppNorm" title="Pone todos los textos en un mismo tamaño (la media sin los extremos), para después ajustar a mano">Normalizar tamaño de texto…</button></div>
    <div class="sec"><div class="sec-h">Quitar lo que no es diálogo</div>
    <button class="big" id="ppClean">Números, créditos y repetidos de esta página</button>
    <button class="big" id="ppCleanAll">Números, créditos, fichas y marcas repetidas</button>
    <p class="info">Borra textos ya detectados, sin volver a leer la imagen. «Fichas» quita el nombre/edad y su descripción.</p></div>
    <p class="info">${S.coarse ? "Toca un texto para elegirlo y tócalo dos veces para editarlo (herramienta Mover). Con dos dedos acercas y mueves la vista."
      : "Clic en un texto del lienzo (herramienta Mover) para editarlo. Doble clic en el nombre de una capa para renombrarla."}</p>`;
  box.querySelector(".nmv").textContent = p.name;
  $("#ppSkip").onchange = () => toggleSkip(p);
  $("#ppTr").onclick = () => translateCurrent();
  $("#ppDet").onclick = () => detectCurrent();
  $("#ppOrig").onclick = toggleOrig;
  $("#ppExp").onclick = () => exportPage("png");
  $("#ppText").onclick = () => addBubble("none");
  $("#ppBox").onclick = () => addBubble("box");
  $("#ppClean").onclick = () => cleanDetectedPage();
  $("#ppCleanAll").onclick = () => cleanDetectedAll();
  $("#ppNorm").onclick = () => openNormSize("page");
  if ($("#ppUnread")) $("#ppUnread").onclick = () => readUnread(unreadIn([p]));
}

async function cleanDetectedPage() {
  const p = curPage();
  if (!p || S.busy) return;
  if (!confirm("¿Quitar de esta página los números, créditos y marcas repetidas?")) return;
  try {
    status("Quitando números, créditos y marcas repetidas…", true);
    await saveNow(p);
    const r = await api(`/api/pages/${p.id}/clean_detected`, { method: "POST", json: { profiles: false } });
    if (!r.removed) { status(""); toast("No había números ni créditos en esta página", false, 3000); return; }
    // normalizeState recibe la página (no el estado) y la base de sincronización queda igual al programa
    p.state = r.state; normalizeState(p); syncBase(p);
    S.sel = null; S.multi = null;
    commit(p, "Quitar números, créditos y repetidos");
    render2(); buildLayers(); buildProps(); buildPageList();
    status("");
    toast(`Quitados ${r.removed} textos`, false, 3000);
  } catch (e) { status(""); toast(e.message, true); }
}

async function cleanDetectedAll() {
  if (S.busy) return;
  if (!confirm("¿Quitar números, créditos, fichas y marcas repetidas de todas las páginas del capítulo?")) return;
  const cur = S.cur;
  try {
    status("Quitando de todas las páginas…", true);
    await verBefore("Antes de quitar números, créditos y marcas");
    await Promise.all(S.pages.map((q) => saveNow(q)));
    const r = await api("/api/clean_detected", { method: "POST", json: { profiles: true } });
    if (!r.removed) { status(""); toast("No había nada que quitar", false, 3000); return; }
    await reloadPages();
    if (cur && S.pages.some((q) => q.id === cur)) await openPage(cur);
    status("");
    toast(`Quitados ${r.removed} textos en ${r.pages} páginas`, false, 4000);
  } catch (e) { status(""); toast(e.message, true); }
}
function paintProps(box, p, l) {
  const n = p.state.strokes.filter((s) => s.layer === l.id).length, ras = isRaster(l);
  box.innerHTML = `<div class="sec"><div class="sec-h">${ras ? "Capa de píxeles" : "Capa de trazos"}</div>
    <div class="r"><span class="l">Nombre</span><input type="text" id="plName" style="flex:1"></div>
    <div class="r"><span class="l">Opacidad</span><input type="range" id="plOp" min="0" max="100" value="${l.opacity ?? 100}"><span class="val" id="plOpV">${l.opacity ?? 100}%</span></div>
    <p class="info">${ras ? "Lo que pintas queda como píxeles, como en Krita: el borrador borra de verdad y los trazos ya no se editan uno por uno."
      : `${n} trazos: cada uno se puede deshacer o volver a dibujar con otro pincel.`} El pincel, Restaurar y Borrar IA pintan en la capa activa (esta).</p>
    <div class="btns"><button id="plClear">Vaciar capa</button><button id="plDup">Duplicar</button><button id="plDel" class="danger">Eliminar</button></div>
    ${ras ? "" : `<button class="big" id="plRaster" title="Los trazos de esta capa pasan a ser píxeles (se puede deshacer con Ctrl+Z)">Convertir en capa de píxeles</button>`}</div>`;
  $("#plName").value = l.name;
  $("#plName").onchange = () => { l.name = $("#plName").value.trim() || l.name; commit(p, "Renombrar capa"); buildLayers(); };
  $("#plOp").oninput = () => { l.opacity = +$("#plOp").value; $("#plOpV").textContent = l.opacity + "%"; render2(); commit(p, "Opacidad de la capa", true); buildLayers(); };
  $("#plClear").onclick = () => { if (!emptyPaintLayer(p, l)) return; commit(p, "Vaciar capa de pintura"); render2(); buildLayers(); buildProps(); };
  if ($("#plRaster")) $("#plRaster").onclick = () => rasterizeLayer(p, l);
  $("#plDup").onclick = duplicateLayer;
  $("#plDel").onclick = deleteLayer;
}
function cleanProps(box, p) {
  const ts = p.state.bubbles.filter((b) => b.orig);
  box.innerHTML = `<div class="sec"><div class="sec-h">Limpieza</div>
    <p class="info">Aquí están los globos donde se borró el texto original (${p.state.bubbles.filter((b) => b.patch).length}) y las cajas para tapar. Oculta esta capa con el ojo para comparar.</p>
    <button class="big" id="clAll">Volver a borrar el texto de todos los globos</button>
    <p class="info">Útil si cambiaste el tipo de borrado en ⚙ Configuración.</p></div>`;
  $("#clAll").onclick = async () => {
    const btn = $("#clAll"); btn.disabled = true;
    let i = 0;
    jobStart("el borrado");
    for (const b of ts) {
      if (JOB.cancelled) break;  // el globo que se estaba borrando termina; los demás quedan como estaban
      if (b.mode !== "text") continue;
      status(`Borrando ${++i}/${ts.length}…`, true);
      await reclean(p, b, b.src || b.box);
    }
    const stopped = JOB.cancelled;
    jobEnd();
    commit(p, "Volver a borrar globos"); render2(); buildLayers(); status(stopped ? `Cancelado: se borraron ${i} globos` : "Listo", false, 3000);
    btn.disabled = false;
  };
}
function textProps(box, p, b) {
  if (b.img) return markProps(box, p, b);
  const outline = b.outline || "auto";
  box.innerHTML = `
  <div class="sec"><div class="sec-h">Texto</div>
    ${isUnread(b) ? `<p class="info">El detector vio texto aquí, pero el OCR no lo pudo leer.</p>
      <button class="primary big" id="pReadBox" title="Lee esta caja con el lector de «Leer zona» (${prefs.reader === "ocr" ? "OCR local" : "IA"}) y la llena aquí mismo">Leer esta caja</button>` : ""}
    ${b.kind !== "manual" || b.orig ? `<div class="r" style="align-items:flex-start"><textarea class="orig" id="pOrig" rows="2" placeholder="Texto original (corrígelo si el OCR leyó mal)" title="Texto original: puedes corregirlo antes de traducir"></textarea>
      <button class="icon-btn" id="pRetr" title="Traducir este texto (usa el original de la izquierda)">↻</button></div>` : ""}
    <div class="txt rich" id="pText" spellcheck="false" data-ph="${isPending(b) ? "Sin traducir: pulsa ↻ o «Traducir página»" : "Escribe el texto (Intro = salto de línea manual)"}"></div>
    <div class="rich-bar" id="pRich" title="Formato de la parte que selecciones en el texto">
      <span class="seg"><button class="small" id="rB" title="Negrita en lo seleccionado (Ctrl+B)"><b>N</b></button><button class="small" id="rI" title="Cursiva en lo seleccionado (Ctrl+I)"><i>K</i></button></span>
      <select id="rF" title="Fuente de lo seleccionado">${fontOptions("")}</select>
      <input type="number" id="rS" min="4" max="400" placeholder="px" title="Tamaño en px de lo seleccionado (vacío: el mismo del texto)">
      <input type="color" id="rC" title="Color de lo seleccionado"><button class="small" id="rCx" title="Que lo seleccionado tenga el color del resto">✕</button>
      <select id="rO" title="Contorno de lo seleccionado"><option value="">Contorno: igual</option><option value="none">Sin contorno</option><option value="color">Contorno de color</option></select>
      <input type="color" id="rOc" title="Color del contorno de lo seleccionado">
      <button class="small" id="rClr" title="Quitar el formato de lo seleccionado">Limpiar</button>
    </div>
    <p class="info rich-hint" id="pRichHint">Selecciona una parte del texto para darle otra fuente, tamaño, color, contorno, negrita o cursiva.</p>
  </div>
  <div class="sec"><div class="sec-h">Carácter</div>
    <div class="r"><span class="l">Fuente</span><select id="pFont">${fontOptions(b.font || "")}</select></div>
    <div class="r"><span class="l">Tamaño</span><input type="number" id="pSize" min="4" max="400" value="${b.size || b._auto || ""}">
      <button class="small auto ${b.size ? "" : "on"}" id="pAuto" title="El tamaño se ajusta solo al globo">Auto</button>
      <span class="seg"><button class="small ${(b.bold ?? b.kind !== "sfx") ? "on" : ""}" id="pBold" title="Negrita"><b>N</b></button><button class="small ${b.italic ? "on" : ""}" id="pItal" title="Cursiva"><i>K</i></button></span>
      <input type="color" id="pColor" value="${b.color || "#000000"}" title="Color del texto"></div>
    <div class="r"><span class="l">Interlineado</span><input type="range" id="pLh" min="70" max="220" value="${Math.round((b.lh || 1.12) * 100)}"><span class="val" id="pLhV">${Math.round((b.lh || 1.12) * 100)}%</span></div>
    <div class="r"><span class="l">Espaciado</span><input type="range" id="pLs" min="-10" max="30" value="${b.ls || 0}"><span class="val" id="pLsV">${b.ls || 0} px</span></div>
    <div class="r"><span class="l">Alinear</span><span class="seg" id="pAlign">
      <button class="small" data-a="left" title="Izquierda">⯇</button><button class="small" data-a="center" title="Centro">≡</button><button class="small" data-a="right" title="Derecha">⯈</button></span></div>
  </div>
  <div class="sec"><div class="sec-h">Contorno</div>
    <div class="r"><span class="l">Tipo</span><select id="pOutline">
      <option value="auto">Automático</option><option value="none">Sin contorno</option><option value="white">Blanco</option>
      <option value="black">Negro</option><option value="custom">Otro color</option></select>
      <input type="color" id="pOutCol" value="${b.outlineColor || "#ffffff"}" ${outline === "custom" ? "" : "hidden"}></div>
    <div class="r"><span class="l">Grosor</span><input type="range" id="pOutW" min="2" max="60" value="${Math.round((b.outlineW ?? 0.2) * 100)}"><span class="val" id="pOutWV">${Math.round((b.outlineW ?? 0.2) * 100)}%</span></div>
  </div>
  ${fxSectionHtml(b)}
  <div class="sec"><div class="sec-h">Transformar</div>
    <div class="r"><span class="l">Posición</span>X <input type="number" id="pX" value="${b.box[0]}"> Y <input type="number" id="pY" value="${b.box[1]}"></div>
    <div class="r"><span class="l">Caja</span>An <input type="number" id="pW" value="${b.box[2]}"> Al <input type="number" id="pH" value="${b.box[3]}"></div>
    <div class="r"><span class="l">Forma</span><select id="pTShape" ${b.flow ? "disabled" : ""} title="${b.flow ? "Con «Respetar mis renglones» o «Vertical» el texto usa toda la caja" : "Dónde se acomoda el texto (el tamaño automático se ajusta a esta forma)"}">
      ${b.shape ? `<option value="auto">Globo detectado</option>` : ""}<option value="rect">Rectángulo (toda la caja)</option>
      <option value="ellipse">Elipse</option>${b.tpoly ? `<option value="free">Zona dibujada</option>` : ""}${b.tzones ? `<option value="zones">Varias zonas (${b.tzones.length})</option>` : ""}
      <option value="lasso">Lazo (a mano)…</option><option value="poly">Puntos (clic a clic)…</option>
      <option value="multi">Varias zonas…</option></select></div>
    <div class="r"><span class="l">Renglones</span><select id="pFlow" title="Cómo se arman los renglones">
      <option value="">Acomodar automáticamente</option>
      <option value="lines" ${b.flow === "lines" ? "selected" : ""}>Respetar mis renglones (no los parte)</option>
      <option value="vertical" ${b.flow === "vertical" ? "selected" : ""}>Vertical (letra bajo letra, en columnas)</option></select></div>
    ${b.flow ? `<p class="info">${b.flow === "vertical"
      ? "Cada renglón es una columna (de derecha a izquierda). «Alinear» pone las columnas arriba, al centro o abajo. Interlineado = separación entre columnas; Espaciado = entre letras."
      : "Cada salto de línea que escribas queda tal cual: el texto no se reparte según la forma. Usa espacios al comienzo para correr una línea."}</p>` : ""}
    <div class="r" ${b.flow ? "hidden" : ""}><span class="l"></span><label class="chk" title="Separa las líneas para llenar todo el alto de la forma, en vez de juntarlas al centro"><input type="checkbox" id="pSpread" ${b.spread ? "checked" : ""}> Repartir las líneas en toda la zona</label></div>
    <div class="r"><span class="l">Rotación</span><input type="range" id="pRot" min="-180" max="180" step="1" value="${b.rot || 0}"><span class="val" id="pRotV">${b.rot || 0}°</span></div>
    <div class="r"><span class="l">Opacidad</span><input type="range" id="pOp" min="0" max="100" value="${b.opacity ?? 100}"><span class="val" id="pOpV">${b.opacity ?? 100}%</span></div>
  </div>
  <div class="sec"><div class="sec-h">Debajo del texto</div>
    <div class="r"><span class="l">Fondo</span><select id="pMode">
      <option value="text">Borrar solo el texto original</option><option value="box">Caja de color</option><option value="none">No borrar nada</option></select>
      <input type="color" id="pBg" value="${b.bg || "#ffffff"}" ${b.mode === "box" ? "" : "hidden"} title="Color de la caja"></div>
    ${b.mode === "text" && bPatches(b).length ? `<div class="btns"><button id="pPatchEdit" title="Retoca el borrado del texto original: con la goma quitas partes (vuelve a verse el original) y con «Devolver» las recuperas">Editar borrado…</button></div>` : ""}
    ${isTr(b) ? `<div class="btns"><button id="pMerge" title="Une este texto con otro que es parte del mismo globo o diálogo (toca el otro texto o su número)">Unir con otro texto…</button></div>` : ""}
    <div class="btns"><button id="pMask" title="Pinta sobre tu texto para ocultar partes (por ejemplo donde tapa a un personaje). No toca la imagen; con «Mostrar» lo devuelves.">${b.tmask ? "Editar máscara…" : "Pintar máscara…"}</button>
      ${b.tmask ? `<button id="pMaskDel" title="Vuelve a mostrar todo el texto">Quitar máscara</button>` : ""}</div>
    <div class="btns"><button id="pReclean" title="Vuelve a borrar el texto original usando la posición actual de la caja">Borrar de nuevo aquí</button>
      <button id="pDup">Duplicar</button><button id="pDel" class="danger">Eliminar</button></div>
    <p class="info">${KIND[b.kind] || b.kind}${{ auto: " · el texto sigue la forma del globo", ellipse: " · el texto va en una elipse",
      free: b.tpoly ? " · el texto sigue la zona dibujada" : "",
      zones: b.tzones ? ` · el texto se reparte en ${b.tzones.length} zonas (con un salto de línea por zona, eliges qué va en cada una)` : "" }[textShapeMode(b)] || ""}</p>
  </div>`;
  if ($("#pReadBox")) $("#pReadBox").onclick = () => readUnread([[p, b]]);
  const po = $("#pOrig");
  if (po) {
    po.value = b.orig || "";
    po.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Escape") po.blur(); };
    po.oninput = () => { b.orig = po.value; commit(p, "Corregir original", true); refreshLayerName(b); };
  }
  const txt = $("#pText");
  $("#pOutline").value = outline;
  $("#pMode").value = b.mode;
  document.querySelectorAll("#pAlign button").forEach((x) => x.classList.toggle("on", x.dataset.a === (b.align || "center")));
  const ch = (label, merge = true) => { render2(); commit(p, label, merge); };
  richEditor(txt, p, b, ch);
  $("#pFont").onchange = (e) => { b.font = e.target.value; ch("Cambiar fuente", false); };
  fontPicker($("#pFont"));
  $("#pSize").oninput = (e) => { const v = +e.target.value; if (v >= 4) { b.size = v; $("#pAuto").classList.remove("on"); ch("Tamaño del texto"); } };
  $("#pAuto").onclick = () => { b.size = null; $("#pAuto").classList.add("on"); ch("Tamaño automático", false); };
  $("#pBold").onclick = (e) => { b.bold = !(b.bold ?? b.kind !== "sfx"); e.currentTarget.classList.toggle("on", b.bold); ch("Negrita", false); };
  $("#pItal").onclick = (e) => { b.italic = !b.italic; e.currentTarget.classList.toggle("on", b.italic); ch("Cursiva", false); };
  $("#pColor").oninput = (e) => { b.color = e.target.value; ch("Color del texto"); };
  $("#pLh").oninput = (e) => { b.lh = +e.target.value / 100; $("#pLhV").textContent = e.target.value + "%"; ch("Interlineado"); };
  $("#pLs").oninput = (e) => { b.ls = +e.target.value; $("#pLsV").textContent = e.target.value + " px"; ch("Espaciado"); };
  document.querySelectorAll("#pAlign button").forEach((x) => (x.onclick = () => {
    b.align = x.dataset.a; document.querySelectorAll("#pAlign button").forEach((y) => y.classList.toggle("on", y === x)); ch("Alinear texto", false);
  }));
  $("#pOutline").onchange = (e) => { b.outline = e.target.value; $("#pOutCol").hidden = b.outline !== "custom"; ch("Contorno", false); };
  $("#pOutCol").oninput = (e) => { b.outlineColor = e.target.value; ch("Color del contorno"); };
  $("#pOutW").oninput = (e) => { b.outlineW = +e.target.value / 100; $("#pOutWV").textContent = e.target.value + "%"; ch("Grosor del contorno"); };
  fxWire(b, ch);
  const boxIn = (i, id) => ($(id).oninput = (e) => {
    const v = Math.round(+e.target.value);
    if (!Number.isFinite(v)) return;
    const old = b.box.slice();
    b.box[i] = i >= 2 ? Math.max(10, v) : v;
    if (i >= 2 && b.shape) { const q = scaleShape(b.shape, b.shapeAt, old, b.box); b.shape = q.shape; b.shapeAt = q.at; }
    ch("Transformar");
  });
  boxIn(0, "#pX"); boxIn(1, "#pY"); boxIn(2, "#pW"); boxIn(3, "#pH");
  const tsh = $("#pTShape");
  $("#pSpread").onchange = (e) => { b.spread = e.target.checked || undefined; ch("Repartir líneas", false); };
  const curShape = () => ((textShapeMode(b) === "free" && !b.tpoly) || (textShapeMode(b) === "zones" && !b.tzones) ? "rect" : textShapeMode(b));
  tsh.value = curShape();
  tsh.onchange = () => {
    // «Lazo» y «Puntos» dibujan una zona nueva (como en «Leer zona»); la lista sigue mostrando la forma actual
    if (["lasso", "poly", "multi"].includes(tsh.value)) {
      const multi = tsh.value === "multi";
      if (!multi) { prefs.zoneShape = tsh.value; savePrefs(); }
      tsh.value = curShape(); tsh.blur();
      startTextZone(p, b, multi); return;
    }
    b.shapeMode = tsh.value; ch("Forma del texto", false); buildProps(); drawUI();
  };
  $("#pFlow").onchange = (e) => { if (e.target.value) b.flow = e.target.value; else delete b.flow; ch("Renglones del texto", false); buildProps(); drawUI(); };
  $("#pMask").onclick = () => startMaskEdit(p, b);
  if ($("#pMaskDel")) $("#pMaskDel").onclick = () => { delete b.tmask; ch("Quitar máscara", false); buildProps(); };
  $("#pRot").oninput = (e) => { b.rot = +e.target.value; $("#pRotV").textContent = b.rot + "°"; ch("Girar texto"); };
  $("#pRot").ondblclick = () => { b.rot = 0; $("#pRot").value = 0; $("#pRotV").textContent = "0°"; ch("Girar texto", false); };
  $("#pOp").oninput = (e) => { b.opacity = +e.target.value; $("#pOpV").textContent = b.opacity + "%"; ch("Opacidad del texto"); };
  $("#pMode").onchange = async (e) => {
    b.mode = e.target.value; $("#pBg").hidden = b.mode !== "box";
    if (b.mode === "text" && !b.patch) await reclean(p, b, b.src || b.box);
    ch("Cambiar fondo", false); buildLayers();
  };
  $("#pBg").oninput = (e) => { b.bg = e.target.value; ch("Color de la caja"); buildLayers(); };
  if ($("#pMerge")) $("#pMerge").onclick = () => startMerge(b);
  if ($("#pPatchEdit")) $("#pPatchEdit").onclick = () => startPatchEdit(p, b);
  $("#pReclean").onclick = async () => { b.mode = "text"; $("#pMode").value = "text"; await reclean(p, b, b.box, true); ch("Borrar de nuevo", false); buildLayers(); };
  $("#pDup").onclick = duplicateLayer;
  $("#pDel").onclick = deleteLayer;
  const retr = $("#pRetr");
  if (retr) retr.onclick = async () => {
    if (!(b.orig || "").trim()) { toast("Primero escribe el texto original a la izquierda"); return; }
    if (richRanges(b) && !confirm("Este texto tiene formato por partes (fuente, tamaño, color…): al retraducirlo se pierde. ¿Seguir?")) return;
    retr.disabled = true; status("Traduciendo el globo…", true); jobStart("la traducción del globo");
    try {
      const r = await api("/api/translate_text", { method: "POST", job: true, json: { orig: b.orig, ...langOpts(), context: p.state.bubbles.filter((q) => q !== b) } });
      b.text = r.text; aiNote(b); delete b.rich; richSet(txt, b); ch("Retraducir globo", false); refreshLayerName(b); status("Listo", false, 1500);
      if (!hasPending(p) && p.status === "detected") { p.status = "done"; persist(p); buildPageList(); }
      buildLayers();
    } catch (e) { if (isCancel(e)) status("Cancelado", false, 3000); else { toast(e.message, true); status(""); } }
    jobEnd();
    retr.disabled = false;
  };
}
// ---------- editor del texto con formato por partes ----------
// Un cuadro editable que muestra el formato (negrita, cursiva, fuente y tamaño; el color se ve como subrayado y el
// contorno como un brillo). Por dentro el texto sigue siendo b.text y el formato va en b.rich (ver render.js).
let richEd = null, richSel = [0, 0];
function richText(el) {  // el texto escrito: los saltos de línea también cuentan
  let t = "";
  const walk = (n) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) t += c.data;
      else if (c.nodeName === "BR") { if (!c.dataset || !c.dataset.x) t += "\n"; }
      else { if ((c.nodeName === "DIV" || c.nodeName === "P") && t && !t.endsWith("\n")) t += "\n"; walk(c); }
    }
  };
  walk(el);
  return t;
}
function richSelGet(el) {
  const s = window.getSelection();
  if (!s.rangeCount || !el.contains(s.anchorNode)) return null;
  const R = s.getRangeAt(0), off = (node, o) => {
    const r = document.createRange(); r.setStart(el, 0); r.setEnd(node, o);
    const d = document.createElement("div"); d.appendChild(r.cloneContents());
    return richText(d).length;
  };
  return [off(R.startContainer, R.startOffset), off(R.endContainer, R.endOffset)];
}
function richSelSet(el, a, z) {
  const find = (pos) => {
    let left = pos, last = null;
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) { if (left <= c.data.length) return [c, left]; left -= c.data.length; last = [c, c.data.length]; }
        else if (c.nodeName === "BR") { if (c.dataset && c.dataset.x) continue; if (left === 0) return [n, [...n.childNodes].indexOf(c)]; left -= 1; last = [n, [...n.childNodes].indexOf(c) + 1]; }
        else { const r = walk(c); if (r) return r; }
      }
      return null;
    };
    return walk(el) || last || [el, 0];
  };
  try {
    const r = document.createRange(), [an, ao] = find(a), [zn, zo] = find(z);
    r.setStart(an, ao); r.setEnd(zn, zo);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  } catch (_) {}
}
function richHtml(b) {
  const text = b.text || "", arr = richChars(b), base = b.size || b._auto || 20;
  let h = "";
  for (let i = 0; i < text.length;) {
    const st = arr[i];
    let j = i + 1;
    while (j < text.length && arr[j] === st) j++;
    const t = esc(text.slice(i, j));
    if (!st) h += t;
    else {
      const css = [];
      if (st.b !== undefined) css.push(`font-weight:${st.b ? 700 : 400}`);
      if (st.i !== undefined) css.push(`font-style:${st.i ? "italic" : "normal"}`);
      if (st.f) css.push(`font-family:'${st.f.replace(/['"\\]/g, "")}',sans-serif`);
      if (st.s) css.push(`font-size:${clamp(13 * st.s / base, 9, 22).toFixed(1)}px`);
      if (st.c) css.push(`text-decoration:underline 2px ${st.c}`, "text-underline-offset:3px");
      if (st.o && st.o !== "none") css.push(`text-shadow:0 0 2px ${st.o},0 0 1px ${st.o}`);
      if (st.o === "none") css.push("text-decoration-style:dotted");
      h += `<span style="${esc(css.join(";"))}">${t}</span>`;
    }
    i = j;
  }
  return h + (text ? '<br data-x="1">' : "");  // el último salto de línea necesita algo detrás para verse
}
function richSet(el, b, sel) {
  el.innerHTML = richHtml(b);
  if (sel) richSelSet(el, sel[0], sel[1]);
}
function richEditor(el, p, b, ch) {
  if (b.rich && !richRanges(b)) delete b.rich;  // el texto cambió por otro lado: el formato viejo ya no sirve
  try { el.contentEditable = "plaintext-only"; } catch (_) { el.contentEditable = "true"; }
  if (el.contentEditable !== "plaintext-only") el.contentEditable = "true";
  richEd = { el, p, b, ch };
  richSet(el, b);
  let composing = false;
  el.addEventListener("compositionstart", () => { composing = true; });
  el.addEventListener("compositionend", () => { composing = false; el.dispatchEvent(new Event("input")); });
  el.addEventListener("input", () => {
    if (composing) return;
    const nt = richText(el), ot = b.text || "";
    if (nt === ot) return;
    const R = richRanges(b);
    if (R) {  // lo escrito toma el formato de la letra de antes (como en cualquier editor)
      const arr = richChars(b);
      let a = 0;
      while (a < ot.length && a < nt.length && ot[a] === nt[a]) a++;
      let q = 0;
      while (q < ot.length - a && q < nt.length - a && ot[ot.length - 1 - q] === nt[nt.length - 1 - q]) q++;
      const inh = a > 0 ? arr[a - 1] : (arr[ot.length - q] ?? null);
      const na = [...arr.slice(0, a), ...new Array(nt.length - a - q).fill(inh), ...arr.slice(ot.length - q)];
      b.text = nt;
      b.rich = { t: nt, r: richPack(na) };
      if (!b.rich.r.length) delete b.rich;
      const sel = richSelGet(el);
      richSet(el, b, sel);
    } else b.text = nt;
    ch("Editar texto"); refreshLayerName(b);
  });
  el.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Escape") { el.blur(); return; }
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (ctrl && (k === "b" || k === "i")) { e.preventDefault(); richToggle(k === "b" ? "b" : "i"); return; }
    if (ctrl && (k === "z" || k === "y")) { e.preventDefault(); (k === "y" || e.shiftKey) ? redo() : undo(); return; }
    if (e.key === "Enter" && el.contentEditable !== "plaintext-only") { e.preventDefault(); document.execCommand("insertText", false, "\n"); }
  };
  el.onpaste = (e) => {
    if (el.contentEditable === "plaintext-only") return;
    e.preventDefault();
    document.execCommand("insertText", false, (e.clipboardData && e.clipboardData.getData("text/plain")) || "");
  };
  // la barra del formato
  const keep = (id) => { const x = $(id); x.onmousedown = (e) => e.preventDefault(); return x; };
  keep("#rB").onclick = () => richToggle("b");
  keep("#rI").onclick = () => richToggle("i");
  const rF = $("#rF");
  rF.options[0].textContent = "Fuente: la del texto";
  rF.onchange = () => richApply("f", rF.value || null);
  $("#rS").onchange = () => { const v = Math.round(+$("#rS").value); richApply("s", v >= 4 ? Math.min(400, v) : null); };
  $("#rS").onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") $("#rS").onchange(); };
  $("#rC").oninput = () => richApply("c", $("#rC").value, true);
  keep("#rCx").onclick = () => richApply("c", null);
  $("#rO").onchange = () => { const v = $("#rO").value; richApply("o", v === "color" ? $("#rOc").value : v || null); };
  $("#rOc").oninput = () => { $("#rO").value = "color"; richApply("o", $("#rOc").value, true); };
  keep("#rClr").onclick = () => richApply(null);
  richBarSync();
}
document.addEventListener("selectionchange", () => {
  if (!richEd || !document.body.contains(richEd.el)) { richEd = null; return; }
  const s = richSelGet(richEd.el);
  if (s) { richSel = s; richBarSync(); }
});
const baseBold = (b) => fontWeight(b) === "700";
function richBarSync() {
  if (!richEd) return;
  const { b } = richEd, [a, z] = richSel, has = z > a, arr = richChars(b).slice(a, z);
  const bar = $("#pRich"), hint = $("#pRichHint");
  if (!bar) return;
  bar.classList.toggle("dis", !has);
  if (hint) hint.hidden = has;
  const all = (f) => has && arr.every(f);
  const common = (k) => { const v = arr.map((st) => (st ? st[k] : undefined)); return has && v.every((x) => x === v[0]) ? v[0] : undefined; };
  $("#rB").classList.toggle("on", all((st) => (st && st.b !== undefined ? st.b : baseBold(b))));
  $("#rI").classList.toggle("on", all((st) => (st && st.i !== undefined ? st.i : !!b.italic)));
  $("#rF").value = common("f") || "";
  if (document.activeElement !== $("#rS")) $("#rS").value = common("s") || "";
  $("#rC").value = common("c") || b.color || "#000000";
  const o = common("o");
  $("#rO").value = o === "none" ? "none" : o ? "color" : "";
  if (o && o !== "none") $("#rOc").value = o;
}
function richToggle(k) {
  if (!richEd) return;
  const { b } = richEd, [a, z] = richSel;
  const arr = richChars(b).slice(a, z);
  const eff = (st) => (st && st[k] !== undefined ? st[k] : k === "b" ? baseBold(b) : !!b.italic);
  richApply(k, !(arr.length && arr.every(eff)));
}
// pone (o quita, con null) una propiedad en lo seleccionado; sin propiedad: quita todo el formato
function richApply(k, v, merge = false) {
  if (!richEd) return;
  const { el, p, b, ch } = richEd, [a, z] = richSel;
  if (z <= a) { status("Primero selecciona una parte del texto", false, 2000); return; }
  if (!richRanges(b)) b.rich = { t: b.text || "", r: [] };
  const arr = richChars(b);
  for (let i = a; i < Math.min(z, arr.length); i++) {
    const st = k ? { ...(arr[i] || {}) } : {};
    if (k) { if (v === null || v === undefined || v === "") delete st[k]; else st[k] = v; }
    arr[i] = Object.keys(st).length ? st : null;
  }
  b.rich = { t: b.text || "", r: richPack(arr) };
  if (!b.rich.r.length) delete b.rich;
  const keepFocus = document.activeElement === el;
  richSet(el, b, keepFocus ? [a, z] : null);
  ch("Formato del texto", merge);
  richBarSync();
}

// «Dibujar» la zona del texto: con el lazo se traza dónde va el texto; la caja pasa a ser el contorno de esa
// zona y el texto se acomoda a su forma (y se sigue estirando con la caja)
function startTextZone(p, b, multi = false) {
  S.zoneFor = b; S.poly = null;
  S.zoneMulti = multi ? [] : null;
  S.zoneRedo = [];
  updateCursor(); drawUI();
  if (multi) { showZoneBar(); zoneMultiHint(); return; }
  status(prefs.zoneShape === "poly"
    ? "Marca la zona del texto punto a punto; ciérrala tocando el primer punto, con doble clic o Intro (Retroceso quita el último, Esc cancela)"
    : "Dibuja con el lazo la zona donde va el texto (Esc para cancelar)", false, 8000);
}
// «Varias zonas»: se marcan una tras otra (en el orden en que se lee el texto) y se termina con «Listo» o Intro
const ZM_HOW = { rect: "Arrastra un rectángulo para la zona", ellipse: "Arrastra una elipse para la zona", lasso: "Dibuja con el lazo la zona",
  poly: "Marca punto a punto la zona" };
function zoneMultiHint() {
  const n = S.zoneMulti.length, sh = prefs.zoneMShape || "lasso";
  status(`${n ? `${n} zona${n === 1 ? "" : "s"} marcada${n === 1 ? "" : "s"}. ` : ""}${ZM_HOW[sh]} ${n + 1}${sh === "poly" ? " (ciérrala en el primer punto o con doble clic)" : ""} · en el orden en que se lee · Ctrl+Z / Ctrl+Y deshacer y rehacer · «Listo» o Intro para terminar · Esc cancela`, false, 15000);
  const info = $("#zmInfo");
  if (info) info.textContent = `${n} zona${n === 1 ? "" : "s"}`;
  if ($("#zmUndo")) $("#zmUndo").disabled = !n && !(S.poly && S.poly.pts.length);
  if ($("#zmRedo")) $("#zmRedo").disabled = !(S.zoneRedo && S.zoneRedo.length);
}
// deshacer y rehacer mientras se marcan las zonas: el último punto (si hay un contorno por puntos a medio hacer) o la última zona
function zoneUndo(again) {
  S.zoneRedo ||= [];
  if (!again) {
    if (S.poly && S.poly.pts.length) { S.zoneRedo.push({ pt: S.poly.pts.pop() }); if (!S.poly.pts.length) S.poly = null; }
    else if (S.zoneMulti.length) S.zoneRedo.push({ zone: S.zoneMulti.pop() });
    else { status("No hay nada que deshacer", false, 1500); return; }
  } else {
    const a = S.zoneRedo.pop();
    if (!a) { status("No hay nada que rehacer", false, 1500); return; }
    if (a.zone) { S.poly = null; S.zoneMulti.push(a.zone); }
    else { if (!S.poly) S.poly = { pts: [], zoneFor: S.zoneFor }; S.poly.pts.push(a.pt); }
  }
  zoneMultiHint(); drawUI();
}
function showZoneBar() {
  let bar = $("#zmBar");
  if (!bar) { bar = document.createElement("div"); bar.id = "zmBar"; bar.className = "pe-bar"; vp.appendChild(bar); }
  bar.innerHTML = `<b>Zonas del texto</b><span id="zmInfo">0 zonas</span>
    <select id="zmShape" title="Cómo se dibuja la siguiente zona (se puede cambiar entre una zona y otra)">
      <option value="rect">Rectángulo</option><option value="ellipse">Elipse</option><option value="lasso">A mano (lazo)</option><option value="poly">Puntos (clic a clic)</option></select>
    <button id="zmUndo" title="Deshacer (Ctrl+Z): quita el último punto o la última zona">↶</button><button id="zmRedo" title="Rehacer (Ctrl+Y)">↷</button>
    <button id="zmOk" class="primary">Listo</button><button id="zmCancel">Cancelar</button>`;
  bar.onpointerdown = (e) => e.stopPropagation();
  const zsel = $("#zmShape");
  zsel.value = prefs.zoneMShape || "lasso";
  zsel.onchange = () => { prefs.zoneMShape = zsel.value; savePrefs(); S.poly = null; zsel.blur(); zoneMultiHint(); drawUI(); };
  zsel.onkeydown = (e) => e.stopPropagation();
  $("#zmUndo").onclick = () => zoneUndo(false);
  $("#zmRedo").onclick = () => zoneUndo(true);
  $("#zmOk").onclick = () => finishZoneMulti(true);
  $("#zmCancel").onclick = () => finishZoneMulti(false);
}
function finishZoneMulti(ok) {
  const p = curPage(), b = S.zoneFor, zs = S.zoneMulti || [];
  S.zoneFor = null; S.zoneMulti = null; S.zoneRedo = []; S.poly = null;
  const bar = $("#zmBar");
  if (bar) bar.remove();
  updateCursor();
  if (!ok || !p || !b || !p.state.bubbles.includes(b)) { status("Zonas del texto: cancelado", false, 1500); return drawUI(); }
  if (!zs.length) { status("No marcaste ninguna zona", false, 2000); return drawUI(); }
  if (zs.length === 1) { applyTextZone(p, b, zs[0]); return; }  // una sola: es una zona dibujada normal
  const a = (b.rot || 0) * Math.PI / 180, [bx, by, bw, bh] = b.box, c = [bx + bw / 2, by + bh / 2];
  const locs = zs.map((pts) => pts.map(([px, py]) => rotPt(px, py, c[0], c[1], -a)));
  const all = locs.flat(), xs = all.map((q) => q[0]), ys = all.map((q) => q[1]);
  const L = Math.min(...xs), R = Math.max(...xs), T = Math.min(...ys), B = Math.max(...ys), w = R - L, h = B - T;
  const [wcx, wcy] = rotPt((L + R) / 2, (T + B) / 2, c[0], c[1], a);
  b.box = [Math.round(wcx - w / 2), Math.round(wcy - h / 2), Math.round(w), Math.round(h)];
  b.tzones = locs.map((loc) => {
    const stepN = Math.max(1, Math.ceil(loc.length / 300));
    return loc.filter((_, i) => i % stepN === 0).map(([lx, ly]) => [+((lx - L) / w).toFixed(4), +((ly - T) / h).toFixed(4)]);
  });
  b.shapeMode = "zones";
  commit(p, "Zonas del texto");
  render2(); buildProps(); drawUI();
  status(`Listo: el texto se reparte en ${zs.length} zonas (si escribes un salto de línea por zona, eliges qué va en cada una)`, false, 4000);
}
function applyTextZone(p, b, pts) {
  if (S.zoneMulti && S.zoneFor === b) {  // «Varias zonas»: se guarda y se sigue con la siguiente
    if (pts.length < 3) { status("Dibuja un contorno cerrado alrededor de la zona", false, 2500); return drawUI(); }
    S.zoneMulti.push(pts.map(([x, y]) => [x, y]));
    S.zoneRedo = [];
    zoneMultiHint(); drawUI();
    return;
  }
  S.zoneFor = null; updateCursor();
  if (!p.state.bubbles.includes(b)) return drawUI();
  if (pts.length < 3) { status("Dibuja un contorno cerrado alrededor de la zona", false, 2500); return drawUI(); }
  const a = (b.rot || 0) * Math.PI / 180, [bx, by, bw, bh] = b.box, c = [bx + bw / 2, by + bh / 2];
  // en el sistema de la caja sin girar (si el texto está girado, la zona se dibuja girada igual)
  const loc = pts.map(([px, py]) => rotPt(px, py, c[0], c[1], -a));
  const xs = loc.map((q) => q[0]), ys = loc.map((q) => q[1]);
  const L = Math.min(...xs), R = Math.max(...xs), T = Math.min(...ys), B = Math.max(...ys);
  if ((R - L) * S.zoom < 16 || (B - T) * S.zoom < 16) { status("La zona es demasiado chica", false, 2500); return drawUI(); }
  const [wcx, wcy] = rotPt((L + R) / 2, (T + B) / 2, c[0], c[1], a), w = R - L, h = B - T;
  b.box = [Math.round(wcx - w / 2), Math.round(wcy - h / 2), Math.round(w), Math.round(h)];
  const stepN = Math.max(1, Math.ceil(loc.length / 400));  // basta con unos cientos de puntos
  b.tpoly = loc.filter((_, i) => i % stepN === 0).map(([lx, ly]) => [+((lx - L) / w).toFixed(4), +((ly - T) / h).toFixed(4)]);
  b.shapeMode = "free";
  commit(p, "Zona del texto");
  render2(); buildProps(); drawUI();
  status("Listo: el texto se acomoda a la zona dibujada", false, 2500);
}
function refreshLayerName(b) {
  const el = document.querySelector(`#layerList .layer[data-id="${b.id}"] .nm`);
  if (el) el.textContent = bubbleName(b);
}
async function reclean(p, b, box, keepLayout = false) {
  try {
    const others = p.state.bubbles.filter((q) => q !== b && q.kind !== "sfx" && q.mode !== "box" && (q.orig || q.text)).map((q) => q.src || q.box);
    // un texto de «Leer zona» no se extiende más allá de su cuadro (la zona clara de alrededor puede ser enorme)
    const r = await api(`/api/pages/${p.id}/clean`, { method: "POST", json: { id: b.id, box, kind: b.kind, others, limit: b.added ? box : undefined } });
    b.patch = r.patch;
    if (r.patch) { delete b.xpatch; delete b.patchOrig; }  // el borrado nuevo cubre toda la caja (también lo de los textos unidos)
    if (!keepLayout && b.kind !== "sfx") { b.box = r.layout; b.shape = r.shape; b.shapeAt = r.layout.slice(0, 2); }
    if (r.patch) await loadImg(r.patch.url);
  } catch (e) { toast("No se pudo borrar el texto: " + e.message, true); }
}

// ---------- historial (panel) ----------
function buildHistory() {
  const box = $("#historyList");
  box.innerHTML = "";
  const p = curPage();
  $("#btnUndo").disabled = $("#btnRedo").disabled = true;
  if (!p) return;
  const h = hist(p);
  $("#btnUndo").disabled = h.idx <= 0;
  $("#btnRedo").disabled = h.idx >= h.list.length - 1;
  h.list.forEach((it, i) => {
    const d = document.createElement("div");
    d.className = "h" + (i === h.idx ? " on" : "") + (i > h.idx ? " future" : "");
    d.textContent = it.label;
    d.onclick = () => goHistory(i);
    box.appendChild(d);
  });
  box.lastChild && box.children[h.idx] && box.children[h.idx].scrollIntoView({ block: "nearest" });
}
document.querySelectorAll("#dockTabs button").forEach((b) => (b.onclick = () => {
  document.querySelectorAll("#dockTabs button").forEach((x) => x.classList.toggle("on", x === b));
  $("#layersBody").hidden = b.dataset.tab !== "layers";
  $("#historyBody").hidden = b.dataset.tab !== "history";
  if (b.dataset.tab === "history") buildHistory();
}));

// ---------- páginas ----------
const STATUS = { pending: "Sin traducir", work: "Trabajando…", done: "Listo", err: "Error", detected: "Detectado", empty: "Sin texto" };
const PAGE_ERR = new Map();  // página -> por qué falló (hasta recargar)
const pageErr = (p, why) => { p.status = p.state.bubbles.length ? "done" : "err"; if (why) PAGE_ERR.set(p.id, why); };
// se leyó y no tiene ningún texto (puro dibujo): no es un error ni queda pendiente
const noText = (p) => !p.state.bubbles.some((b) => !b.img && ((b.orig || "").trim() || (b.text || "").trim() || isUnread(b)));
function buildPageList() {
  const box = $("#pageList");
  box.innerHTML = "";
  S.pages.forEach((p, i) => {
    const d = document.createElement("div");
    d.className = "page-item" + (p.id === S.cur ? " on" : "") + (p.skip ? " skip" : "");
    const stc = p.status === "done" ? "done" : p.status === "err" ? "err" : p.status === "work" ? "work" : p.status === "detected" ? "det" : "";
    d.innerHTML = `<img src="${esc(p.url)}" loading="lazy"><div class="name" translate="no"></div>
      <div class="st ${p.skip ? "skp" : stc}">${p.skip ? "Omitida" : (p.status === "empty" && !noText(p) ? STATUS.done : STATUS[p.status] || p.status) + (p.status === "done" || p.status === "detected" ? ` · ${p.state.bubbles.length}` : "")}</div>
      <button class="sk" title="${p.skip ? "Volver a incluir esta página al traducir y detectar" : "Omitir esta página al traducir y detectar"}">${p.skip ? "↺" : "⊘"}</button>
      <button class="x" title="Quitar página">✕</button>`;
    d.querySelector(".sk").onclick = (e) => { e.stopPropagation(); toggleSkip(p); };
    d.querySelector(".name").textContent = `${i + 1}. ${isMerged(p) ? "⛓ " : ""}${p.name}`;
    if (p.status === "err" && PAGE_ERR.has(p.id)) d.title = PAGE_ERR.get(p.id);
    if (isMerged(p)) d.title = `Página unida: ${p.parts.map((q) => q.name).join(" + ")} (al exportar se separa de nuevo)`;
    const here = SYNC.users.filter((o) => o.page === p.id);
    if (here.length) {  // quién más está en esta página
      const w = document.createElement("div"); w.className = "pg-who";
      for (const o of here) { const s0 = document.createElement("span"); s0.style.background = o.color; s0.title = o.name; s0.textContent = o.name.charAt(0).toUpperCase(); w.appendChild(s0); }
      d.appendChild(w);
    }
    d.onclick = () => openPage(p.id);
    d.draggable = true;
    d.ondragstart = (e) => { e.dataTransfer.setData("text/x-page", p.id); e.dataTransfer.effectAllowed = "move"; };
    d.ondragover = (e) => { if ([...e.dataTransfer.types].includes("text/x-page")) { e.preventDefault(); d.classList.add("dragover"); } };
    d.ondragleave = () => d.classList.remove("dragover");
    d.ondrop = async (e) => {
      e.preventDefault(); e.stopPropagation(); d.classList.remove("dragover");
      const id = e.dataTransfer.getData("text/x-page");
      const from = S.pages.findIndex((q) => q.id === id), to = S.pages.indexOf(p);
      if (from < 0 || from === to) return;
      const [moved] = S.pages.splice(from, 1);
      S.pages.splice(to, 0, moved);
      buildPageList();
      try { await api("/api/pages/order", { method: "POST", json: S.pages.map((q) => q.id) }); }
      catch (err) { toast("No se pudo guardar el orden: " + err.message, true); }
    };
    d.querySelector(".x").onclick = async (e) => {
      e.stopPropagation();
      if (!confirm(`¿Quitar "${p.name}"?`)) return;
      await api(`/api/pages/${p.id}`, { method: "DELETE" });
      S.pages = S.pages.filter((q) => q.id !== p.id);
      delete S.H[p.id];
      if (S.cur === p.id) S.cur = S.pages[0]?.id || null;
      buildPageList(); openPage(S.cur);
    };
    box.appendChild(d);
  });
}
async function toggleSkip(p) {
  if (!p) return;
  if (p.status === "work") return toast("Esa página se está procesando.", true);
  const v = !p.skip;
  try {
    await api(`/api/pages/${p.id}/skip`, { method: "PUT", json: { skip: v } });
    p.skip = v || undefined;
    buildPageList();
    if (p.id === S.cur && !S.sel) buildProps();
    status(v ? `${p.name}: omitida al traducir y detectar` : `${p.name}: incluida de nuevo`, false, 3000);
  } catch (e) { toast(e.message, true); }
}
async function openPage(id) {
  const keepView = id && id === S.cur;
  SYM.moving = null;
  if (S.pe) endPatchEdit(false);
  if (S.tf) endTransform(false);
  if (!keepView) { S.poly = null; S.zoneFor = null; S.mergeFor = null; }
  closeNumEdit();
  S.cur = id;
  if (!keepView) S.sel = null;
  buildPageList();
  const p = curPage();
  $("#empty").style.display = p ? "none" : "";
  view.style.display = p ? "block" : "none";
  if (p) { normalizeState(p); hist(p); rsForget(p.id); }
  refreshPanels();
  if (!p) { drawUI(); return; }
  canvas.width = p.w; canvas.height = p.h;
  if (!keepView) fitView();
  await preload(p);
  if (S.cur === id) render2();
  setTimeout(() => document.querySelector(".page-item.on")?.scrollIntoView({ block: "nearest", inline: "nearest" }), 0);
}
function refreshPanels() { buildLayers(); buildProps(); buildHistory(); updateDocTab(); }
function updateDocTab() {
  const p = curPage();
  const proj = S.projects.find((q) => q.id === S.project);
  $("#docTitle").textContent = proj ? projTitle(proj) : "";
  if (!p) { $("#docTab").innerHTML = ""; $("#stDims").textContent = ""; return; }
  let layer = "";
  if (S.sel && S.sel.kind === "text") { const b = selBubble(p); if (b) layer = bubbleName(b); }
  else if (S.sel && S.sel.kind === "paint") layer = (p.state.paint.find((l) => l.id === S.sel.id) || {}).name || "";
  else if (S.sel && S.sel.kind === "clean") layer = "Limpieza";
  else if (S.sel && S.sel.kind === "bg") layer = "Fondo";
  else if (S.sel && S.sel.kind === "group") layer = (grpById(p, S.sel.id) || {}).name || "";
  if (S.multi) layer = `${S.multi.ids.length} capas`;
  $("#docTab").innerHTML = `<div class="tab"></div>`;
  $("#docTab .tab").textContent = `${p.name} @ ${Math.round(S.zoom * 100)}%${layer ? ` (${layer})` : ""}${S.showOrig ? " · ORIGINAL" : ""}${isoOpts(p) ? " · CAPA AISLADA" : ""}`;
  $("#stDims").textContent = `${p.w} × ${p.h} px`;
}
function toggleOrig() { S.showOrig = !S.showOrig; render2(); buildProps(); updateDocTab(); }
function goPage(d) { const i = S.pages.indexOf(curPage()); const q = S.pages[i + d]; if (q) openPage(q.id); }
async function movePage(d) {  // cambiar el orden sin arrastrar (en pantallas táctiles)
  const i = S.pages.indexOf(curPage()), j = i + d;
  if (i < 0 || j < 0 || j >= S.pages.length) return;
  [S.pages[i], S.pages[j]] = [S.pages[j], S.pages[i]];
  buildPageList();
  document.querySelector(".page-item.on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  try { await api("/api/pages/order", { method: "POST", json: S.pages.map((q) => q.id) }); }
  catch (err) { toast("No se pudo guardar el orden: " + err.message, true); }
}

// ---------- traducir ----------
function langOpts() {
  return { source: $("#srcLang").value, target: $("#tgtLang").value, sfx: $("#optSfx").checked, bg_text: $("#optBg").checked, memory: $("#optMem").checked, learn: $("#optLearn").checked };
}
function contextFor(page) {
  if (!$("#optCtx").checked) return [];
  const i = S.pages.indexOf(page);
  return S.pages.slice(Math.max(0, i - 2), i).flatMap((q) => q.state.bubbles.filter((b) => b.orig).map((b) => ({ orig: b.orig, text: b.text })));
}
async function translatePage(page, detect = false) {
  normalizeState(page);
  hist(page);
  if (!detect && hasPending(page)) return translatePending([page]);
  if (!detect && page.status === "detected") {
    if (!confirm(`«${page.name}» no tiene textos detectados por traducir. ¿Volver a leer la página desde la imagen? (se detecta todo de nuevo; lo que agregaste a mano se queda)`)) return;
  }
  const prevStatus = page.status;
  page.status = "work"; buildPageList();
  if (page.id === S.cur) buildProps();
  status(`Traduciendo ${page.name}… (si el servicio está saturado se reintenta solo)`, true);
  try {
    if (detect) status(`Detectando los textos de ${page.name}…`, true);
    const r = await api(`/api/pages/${page.id}/translate`, { method: "POST", job: true, json: { ...langOpts(), context: contextFor(page),
      keep_ids: keptIds(page), translate: !detect } });
    await applyTranslation(page, r.bubbles, detect);
    if (r.warning) toast(r.warning, true);
    if (!r.bubbles.length) toast(`${page.name}: no se encontró texto.`);
    status(`${page.name}: ${r.bubbles.length} textos${detect ? " detectados (sin traducir)" : ""}`, false, 4000);
  } catch (e) {
    if (isCancel(e)) {  // la página queda como estaba
      page.status = prevStatus; status("Cancelado", false, 3000);
      buildPageList(); if (page.id === S.cur) buildProps();
      throw e;
    }
    page.status = page.state.bubbles.length && prevStatus === "done" ? "done" : "err";  // si ya tenía traducción, se conserva
    PAGE_ERR.set(page.id, e.message);
    toast(`${page.name}: ${e.message}`, true);
    status("");
    persist(page, 0); buildPageList();
    if (page.id === S.cur) buildProps();
    throw e;
  }
  persist(page, 0);
  buildPageList();
  if (page.id === S.cur) { S.sel = null; render2(); refreshPanels(); }
}
// lo que agregaste a mano (texto, caja o "Leer zona") se conserva al volver a traducir
const isKept = (b) => b.kind === "manual" || b.added;
const keptIds = (page) => page.state.bubbles.filter(isKept).map((b) => b.id);
// Texto sin globo (sobre el dibujo): su caja es la del texto japonés, que suele ser una columna angosta. Si ahí
// la traducción queda con letra chica (menos de LOOSE_MIN px en una página de 850), la caja crece alrededor del
// texto, más a lo ancho que a lo alto, hasta que la letra llegue a ese tamaño, sin pisar otros textos ni salirse
// de la página. Solo cajas que nadie movió y con tamaño automático. Probado con 22 capítulos corregidos a mano:
// en los textos sin globo que se agrandaron a mano, el tamaño queda mucho más cerca del elegido (11 px -> 6 px).
const LOOSE_MIN = 18, LOOSE_STEPS = [1.25, 1.5, 1.75, 2, 2.5, 3];
let looseCtx = null;
function growLooseBoxes(page, only = null) {  // only: Set de ids (solo esos textos)
  if (!page || !page.w || !page.h || !page.state) return 0;
  looseCtx ||= mkCanvas(8, 8).getContext("2d");
  tagPageWidth(page);
  const min = LOOSE_MIN * page.w / 850, all = page.state.bubbles;
  const cut = (a, o) => Math.max(0, Math.min(a[0] + a[2], o[0] + o[2]) - Math.max(a[0], o[0]))
    * Math.max(0, Math.min(a[1] + a[3], o[1] + o[3]) - Math.max(a[1], o[1]));
  let n = 0;
  for (const b of all) {
    if (only && !only.has(b.id)) continue;
    if (b.kind === "sfx" || b.added || b.shape || b.size || b.mode === "box" || b.flow || b.rot || !b.src) continue;
    if (!b.method || b.method === "bubble" || !(b.text || "").trim()) continue;
    if (b.box.some((v, i) => Math.round(v) !== Math.round(b.src[i]))) continue;  // la caja ya la tocó alguien
    const size = () => { const L = layoutText(looseCtx, b); return L ? L.size : 0; };
    if (size() >= min) continue;
    const orig = b.box, [x, y, w, h] = b.src, cx = x + w / 2, cy = y + h / 2;
    const others = all.filter((q) => q !== b && q.box && q.mode !== "box" && (q.text || q.orig)).map((q) => q.box);
    let pick = null;
    for (const f of LOOSE_STEPS) {
      const nw = w * f, nh = h * Math.min(f, 1.5);
      const x0 = Math.max(0, cx - nw / 2), y0 = Math.max(0, cy - nh / 2);
      const box = [Math.round(x0), Math.round(y0), Math.round(Math.min(page.w, cx + nw / 2) - x0), Math.round(Math.min(page.h, cy + nh / 2) - y0)];
      // no se mete en otro texto (se tolera rozar un poco)
      if (others.some((o) => cut(box, o) > 0.12 * Math.min(box[2] * box[3], o[2] * o[3]))) break;
      pick = box;
      b.box = box;
      const ok = size() >= min;
      b.box = orig;
      if (ok) break;
    }
    if (pick) { b.box = pick; n++; }
  }
  return n;
}
// lo que propuso la IA, con su original: si después lo cambias, sirve de ejemplo (ver «Mis correcciones», memoria.py)
const aiNote = (b) => { if ((b.orig || "").trim() && (b.text || "").trim()) b.ai = [b.orig, b.text]; return b; };
async function applyTranslation(page, bubbles, detected = false) {
  const kept = page.state.bubbles.filter(isKept);
  page.state.bubbles = [...bubbles.map((b) => aiNote({ ...b, show: true, mode: "text", size: null, outline: "auto",
    color: b.color || (b.kind === "sfx" ? "#ffffff" : "#000000") })), ...kept];
  if (!detected) growLooseBoxes(page);
  page.status = !bubbles.length && noText(page) ? "empty" : detected || hasPending(page) ? "detected" : "done";
  await preload(page);
  commit(page, detected ? "Detectar textos" : "Traducir página");
}
$("#toolOpts").addEventListener("wheel", (e) => {  // la rueda mueve la barra de opciones si no cabe
  const o = e.currentTarget;
  if (o.scrollWidth <= o.clientWidth || e.target.type === "range" || e.target.closest(".ks")) return;
  o.scrollLeft += e.deltaY || e.deltaX; e.preventDefault();
}, { passive: false });
const BUSY_BTNS = ["#btnTranslate", "#btnTranslateAll", "#btnTranslateDet", "#btnDetect", "#btnDetectAll", "#btnPrep"];
const setBusy = (v) => { S.busy = v; BUSY_BTNS.forEach((x) => ($(x).disabled = v)); };
const skipOk = (p, what) => !p.skip || confirm(`«${p.name}» está marcada para omitirse. ¿${what} igual?`);
async function translateCurrent() {
  const p = curPage();
  if (!p || S.busy || prpHere() || !skipOk(p, "Traducirla")) return;
  setBusy(true); jobStart("la traducción");
  try { await translatePage(p); } catch (_) {}
  jobEnd(); setBusy(false);
}
async function detectCurrent() {
  const p = curPage();
  if (!p || S.busy || prpHere() || !skipOk(p, "Detectar sus textos")) return;
  if (p.state.bubbles.some((b) => !isKept(b)) && !confirm("Esta página ya tiene textos. ¿Detectarlos de nuevo? (se reemplazan; los que agregaste a mano se quedan)")) return;
  setBusy(true); jobStart("la detección");
  try { await translatePage(p, true); } catch (_) {}
  jobEnd(); setBusy(false);
}
// traduce los textos ya detectados (y quizá corregidos) de una o varias páginas, sin volver a leer las imágenes
async function translatePending(pages) {
  const items = pages.flatMap((p) => p.state.bubbles.filter(isPending).map((b) => ({ page: p.id, id: b.id, orig: b.orig })));
  if (!items.length) return 0;
  for (const p of pages) hist(p);
  const prev = new Map(pages.map((p) => [p, p.status]));
  pages.forEach((p) => (p.status = "work")); buildPageList();
  status(`Traduciendo ${items.length} textos detectados de ${pages.length} página(s) (una sola consulta)…`, true);
  try {
    // contexto: las páginas anteriores y lo ya traducido de estas mismas páginas (lo que rodea al texto nuevo)
    const same = pages.flatMap((p) => p.state.bubbles.filter((b) => (b.orig || "").trim() && (b.text || "").trim())
      .map((b) => ({ orig: b.orig, text: b.text })));
    const r = await api("/api/translate_texts", { method: "POST", job: true, json: { items, opts: { ...langOpts(), context: [...contextFor(pages[0]), ...same] } } });
    let n = 0;
    for (const p of pages) {
      const done = new Set();
      for (const b of p.state.bubbles) if (isPending(b) && r.translations[b.id]) { b.text = r.translations[b.id]; aiNote(b); done.add(b.id); n++; }
      growLooseBoxes(p, done);
      p.status = hasPending(p) ? "detected" : "done";
      commit(p, "Traducir textos detectados");
      persist(p, 0);
    }
    status(`${n} textos traducidos`, false, 4000);
  } catch (e) {
    pages.forEach((p) => (p.status = prev.get(p)));
    if (isCancel(e)) status("Cancelado", false, 3000); else { toast(e.message, true); status(""); }
    buildPageList();
    throw e;
  }
  buildPageList();
  if (pages.includes(curPage())) { render2(); refreshPanels(); }
  return pages.length;
}
async function translateAll() { return runAll(false); }
// traduce solo los textos ya detectados de todas las páginas; nunca vuelve a leer una imagen
async function translateDetected() {
  if (S.busy) return;
  S.pages.forEach(normalizeState);
  const usable = S.pages.filter((p) => !p.skip);
  const pend = usable.filter(hasPending);
  const empty = usable.filter((p) => p.status === "detected" && !hasPending(p));
  const notYet = usable.filter((p) => p.status === "pending" || p.status === "err").length;
  if (!pend.length && !empty.length) {
    return toast(notYet ? `No hay textos detectados sin traducir. ${notYet} página(s) todavía no se detectan (usa «Detectar todo»).`
      : "No hay textos detectados sin traducir.", true);
  }
  setBusy(true); jobStart("la traducción");
  let ok = 0;
  try {
    if (pend.length) ok = await translatePending(pend);
    for (const p of empty) { p.status = "done"; persist(p, 0); }
    buildPageList();
    toast(`Traducidos los textos detectados de ${ok} página(s).${notYet ? ` ${notYet} sin detectar no se tocaron.` : ""}`);
  } catch (e) { /* translatePending ya avisó */ }
  jobEnd(); setBusy(false);
}
async function detectAll() { return runAll(true); }
async function runAll(detect) {
  if (S.busy || prpHere()) return;
  const usable = S.pages.filter((p) => !p.skip);  // las marcadas como omitidas no se tocan
  const skipped = S.pages.length - usable.length;
  if (!usable.length) return toast("Todas las páginas están marcadas para omitirse.", true);
  const todo = usable.filter((p) => detect ? (p.status === "pending" || p.status === "err") : p.status !== "done" && !(p.status === "empty" && noText(p)));
  const ask = detect ? "Todas las páginas ya tienen textos. ¿Detectarlos de nuevo en todas?" : "Todas las páginas ya están traducidas. ¿Traducirlas de nuevo?";
  const list = todo.length ? todo : (confirm(ask + (skipped ? ` (sin contar las ${skipped} omitidas)` : "")) ? usable.slice() : []);
  if (!list.length) return;
  setBusy(true); jobStart(detect ? "la detección" : "la traducción");
  await verBefore(detect ? "Antes de detectar los textos de todas las páginas" : "Antes de traducir todo");
  let ok = 0, cancelled = false;
  try {
    // 1) las que ya tienen textos detectados: solo se traducen esos textos, todas juntas
    const pend = detect ? [] : list.filter((p) => { normalizeState(p); return hasPending(p); });
    if (pend.length) { try { ok += await translatePending(pend); } catch (e) { if (isCancel(e) || /429|quota|rate|503|satur/i.test(e.message)) throw e; } }
    jobCheck();
    // las detectadas que ya no tienen nada por traducir (lo revisaste y borraste lo que sobraba) quedan
    // listas: no se vuelven a leer desde la imagen
    const reviewed = detect ? [] : list.filter((p) => !pend.includes(p) && p.status === "detected");
    for (const p of reviewed) { p.status = "done"; persist(p, 0); ok++; }
    if (reviewed.length) buildPageList();
    // 2) el resto: detectar (y traducir) desde la imagen
    const rest = list.filter((p) => !pend.includes(p) && !reviewed.includes(p));
    const per = clamp(parseInt(S.cfg.batch_pages || 4, 10) || 1, 1, 10);
    if (S.cfg.mode === "local" && per > 1 && rest.length > 1) ok += await translateBatches(rest, per, detect);
    else {
      for (const [i, p] of rest.entries()) {
        jobCheck();
        status(`${detect ? "Detectando" : "Traduciendo"} ${i + 1}/${rest.length}: ${p.name}…`, true);
        try { await translatePage(p, detect); ok++; } catch (e) {
          if (isCancel(e) || /429|quota|rate|503|satur/i.test(e.message)) throw e;
        }
      }
    }
  } catch (e) {
    if (isCancel(e)) cancelled = true;
    else toast("Límite de uso alcanzado. Espera un minuto y vuelve a intentarlo.", true);
  }
  jobEnd(); setBusy(false);
  const verb = detect ? "Detectados los textos de" : "Traducidas";
  const head = cancelled ? "Cancelado. " : "";
  toast(`${head}${verb} ${ok} de ${list.length} páginas.${skipped ? ` ${skipped} omitida(s).` : ""}`);
  status(`${head}${verb} ${ok} de ${list.length} páginas`, false, 5000);
  cutHint();
}
// después de detectar o traducir todo: si hay globos cortados entre páginas (manhwa), se avisa una vez
async function cutHint() {
  const nu = unreadIn(S.pages).length;
  if (nu) toast(`Hay ${nu} caja(s) donde el OCR no pudo leer el texto. Para leerlas: Imagen → Leer las cajas vacías del capítulo.`, false, 9000);
  try {
    const r = await api("/api/cut_candidates");
    if (r.pairs.length) toast(`Hay ${r.pairs.length} globo(s) cortado(s) entre páginas. Para trabajarlos enteros: Imagen → Unir páginas.`, false, 8000);
  } catch (_) {}
}

// modo local: se leen varias páginas en tu PC y sus textos se traducen en una sola consulta
async function translateBatches(list, per, detect = false) {
  let ok = 0;
  for (let i = 0; i < list.length; i += per) {
    jobCheck();
    const group = list.slice(i, i + per);
    const prev = new Map(group.map((p) => [p, p.status]));
    for (const p of group) { normalizeState(p); hist(p); p.status = "work"; }
    buildPageList();
    status(detect ? `Detectando los textos de las páginas ${i + 1}-${i + group.length} de ${list.length}…`
      : `Leyendo y traduciendo páginas ${i + 1}-${i + group.length} de ${list.length} (una sola consulta)…`, true);
    const keep = Object.fromEntries(group.map((p) => [p.id, keptIds(p)]));
    try {
      const r = await api("/api/translate_batch", { method: "POST", job: true, json: { ids: group.map((p) => p.id), keep,
        opts: { ...langOpts(), context: contextFor(group[0]), translate: !detect } } });
      for (const p of group) {
        if (r.results[p.id]) { await applyTranslation(p, r.results[p.id], detect); ok++; }
        else if ((r.empty || []).includes(p.id)) { p.status = noText(p) ? "empty" : "done"; ok++; }
        else { pageErr(p, r.errors[p.id]); if (r.errors[p.id]) toast(`${p.name}: ${r.errors[p.id]}`, true); }
        persist(p, 0);
      }
      if (r.warning) toast(r.warning, true);
    } catch (e) {
      if (isCancel(e)) {  // las páginas de la tanda quedan como estaban
        for (const p of group) if (p.status === "work") p.status = prev.get(p);
        buildPageList();
        throw e;
      }
      for (const p of group) if (p.status === "work") pageErr(p, e.message);
      buildPageList();
      toast(e.message, true);
      if (/429|quota|rate|503|satur/i.test(e.message)) throw e;
      break;
    }
    buildPageList();
    if (group.some((p) => p.id === S.cur)) { S.sel = null; render2(); refreshPanels(); }
    if (!ok && i + per >= 8 && i + per < list.length) { toast("Ninguna página se pudo leer: se paró para no perder tiempo.", true); break; }
  }
  return ok;
}

// motores de «Borrar IA»: LaMa en tu PC, quitar una marca de color (sin IA) o una IA en la nube
const MAGIC_ENG = {
  lama: { name: "LaMa (local)", busy: "Borrando con IA… (la primera vez descarga el modelo, 208 MB)",
    hint: "Pinta encima de lo que quieras borrar; al soltar, la IA lo rellena" },
  color: { name: "Quitar marca de color (sin IA)", busy: "Quitando el color de la marca…",
    hint: "Para marcas de color semitransparentes sobre páginas en blanco y negro: recupera el dibujo que hay debajo" },
  chatgpt: { name: "ChatGPT (tu plan)", busy: "Borrando con ChatGPT… (puede tardar un minuto)",
    hint: "Para zonas difíciles (tramas, fondos con detalle): usa tu plan de ChatGPT. Solo se pega lo que pintaste" },
  openai: { name: "OpenAI (API key)", busy: "Borrando con OpenAI… (puede tardar un minuto)",
    hint: "Para zonas difíciles: usa tu API key de OpenAI (se cobra por imagen). Solo se pega lo que pintaste" },
  gemini: { name: "Gemini (API key)", busy: "Borrando con Gemini… (puede tardar un minuto)",
    hint: "Para zonas difíciles: usa tu API key de Gemini. Solo se pega lo que pintaste" },
};
// «Repetir en todas las páginas»: la última marca borrada se busca y se borra en las otras páginas del capítulo
async function magicRepeat() {
  const lm = S.lastMagic;
  if (!lm || lm.project !== S.project) { toast("Primero borra una marca en esta página", true); return; }
  if (S.busy || JOB.depth > 0) { toast("Espera a que termine el proceso en curso.", true); return; }
  const n = S.pages.length - 1;
  if (n < 1) { toast("El capítulo tiene una sola página.", true); return; }
  const cloud = !["lama", "color"].includes(lm.eng);
  if (!confirm(`Buscar la misma marca en las otras ${n} páginas y borrarla con ${MAGIC_ENG[lm.eng].name}?` +
    (cloud ? `\n\nOjo: puede hacer hasta ${n} consultas a la IA (una por página donde la encuentre).` : "") +
    "\n\nCada página se puede deshacer con Ctrl+Z.")) return;
  const fd = new FormData();
  fd.append("mask", lm.mask, "mask.png"); fd.append("x", lm.x); fd.append("y", lm.y); fd.append("engine", lm.eng);
  status(`Buscando la marca en ${n} páginas…`, true);
  jobStart("el borrado en todas las páginas");
  let res;
  try {
    res = await api(`/api/pages/${lm.page}/erase_repeat`, { method: "POST", job: true, body: fd });
  } catch (e) {
    jobEnd();
    if (isCancel(e)) status("Cancelado", false, 3000); else { toast("No se pudo: " + e.message, true); status(""); }
    return;
  }
  jobEnd();
  let ok = 0;
  for (const r of res.done) {
    const q = S.pages.find((x) => x.id === r.page);
    if (!q) continue;
    try {
      await preload(q);
      await loadImg(r.url);
      hist(q);  // el estado de antes queda como paso del historial (para deshacerlo con Ctrl+Z en esa página)
      q.state.strokes.push({ type: "patch", x: r.x, y: r.y, w: r.w, h: r.h, url: r.url, layer: activePaint(q).id });
      rsBakePending(q);
      commit(q, "Borrar marca (todas las páginas)");
      ok++;
    } catch (e) { console.warn("No se pudo aplicar en", q.name, e); }
  }
  render2(); buildLayers(); buildPageList();
  status("");
  toast(ok ? `Marca borrada en ${ok} página(s)` + (res.missing.length ? `; en ${res.missing.length} no se encontró.` : ".")
    : "No se encontró la misma marca en las otras páginas.", !ok, 6000);
}
// "Borrar IA": se manda la imagen actual (sin textos) alrededor de lo pintado y la máscara (a LaMa, o al motor elegido)
async function magicErase(p, s) {
  const r = s.size / 2 + 2;
  const xs = s.pts.map((q) => q[0]), ys = s.pts.map((q) => q[1]);
  const x0 = Math.min(...xs) - r, x1 = Math.max(...xs) + r, y0 = Math.min(...ys) - r, y1 = Math.max(...ys) + r;
  const pad = Math.max(64, Math.max(x1 - x0, y1 - y0));
  const cx0 = Math.floor(clamp(x0 - pad, 0, p.w)), cy0 = Math.floor(clamp(y0 - pad, 0, p.h));
  const cx1 = Math.ceil(clamp(x1 + pad, 0, p.w)), cy1 = Math.ceil(clamp(y1 + pad, 0, p.h));
  const W = cx1 - cx0, H = cy1 - cy0;
  if (W < 4 || H < 4) { p.state.strokes = p.state.strokes.filter((q) => q !== s); render2(); return; }
  await preload(p);
  const full = document.createElement("canvas");
  full.width = p.w; full.height = p.h;
  render(full.getContext("2d"), p, { noText: true, skip: s });
  const crop = document.createElement("canvas");
  crop.width = W; crop.height = H;
  crop.getContext("2d").drawImage(full, cx0, cy0, W, H, 0, 0, W, H);
  const mk = document.createElement("canvas");
  mk.width = W; mk.height = H;
  const mc = mk.getContext("2d");
  mc.fillStyle = "#000"; mc.fillRect(0, 0, W, H);
  mc.translate(-cx0, -cy0); mc.strokeStyle = "#fff"; strokePath(mc, s); mc.stroke();
  const fd = new FormData();
  fd.append("image", await canvasBlob(crop), "img.png");
  fd.append("mask", await canvasBlob(mk), "mask.png");
  fd.append("x", cx0); fd.append("y", cy0);
  const eng = s.eng || prefs.magicEng || "lama";
  fd.append("engine", eng);
  status(MAGIC_ENG[eng].busy, true);
  jobStart("el borrado con IA");
  try {
    const res = await api(`/api/pages/${p.id}/erase`, { method: "POST", job: true, body: fd });
    await loadImg(res.url);
    const patch = { type: "patch", x: res.x, y: res.y, w: res.w, h: res.h, url: res.url, layer: s.layer };
    const i = p.state.strokes.indexOf(s);
    if (i >= 0) p.state.strokes[i] = patch; else p.state.strokes.push(patch);
    rsBakePending(p);  // en una capa de píxeles el borrado queda en sus píxeles
    if (res.method === "simple") toast("LaMa no está disponible: se usó el borrado simple.", true);
    status("Borrado listo", false, 2000);
    commit(p, "Borrar IA");
    // para «Repetir en todas las páginas»: lo que se pintó, dónde y con qué
    S.lastMagic = { project: S.project, page: p.id, x: cx0, y: cy0, mask: await canvasBlob(mk), eng };
    if (S.tool === "magic") buildToolOptions();
  } catch (e) {
    p.state.strokes = p.state.strokes.filter((q) => q !== s);
    if (isCancel(e)) status("Cancelado", false, 3000);
    else if (eng !== "lama" && eng !== "color" && !s._retry) {
      status("");
      // la nube falló (sin permiso, sin key, rechazo…): ofrecer la misma zona con LaMa
      if (confirm(`No se pudo borrar con ${MAGIC_ENG[eng].name}: ${e.message}\n\n¿Borrar esta zona con LaMa (local)?`)) {
        jobEnd();
        const s2 = { ...s, eng: "lama", _retry: true };
        p.state.strokes.push(s2);
        return magicErase(p, s2);
      }
    } else { toast("No se pudo borrar: " + e.message, true); status(""); }
  }
  jobEnd();
  render2(); buildLayers();
  if (S.sel && S.sel.kind === "paint") buildProps();
}

// ---------- leer zona ----------
function finishPoly() {
  const p = curPage(), q = S.poly;
  S.poly = null;
  if (!p || !q) return;
  const pts = q.pts.filter((pt, i, a) => !i || Math.hypot(pt[0] - a[i - 1][0], pt[1] - a[i - 1][1]) * S.zoom > 2);
  if (pts.length < 3) { status(q.selOp ? "Faltan puntos: marca al menos tres" : "Faltan puntos: marca al menos tres alrededor del texto", false, 2500); drawUI(); return; }
  if (q.zoneFor) { applyTextZone(p, q.zoneFor, pts); return; }
  if (q.selOp) { selApply(p, (g) => { polyPath(g, pts); g.fill(); }, q.selOp); return; }
  readPoly(p, pts, q.invert);
}
function readPoly(p, pts, invert) {
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)].map(Math.round);
  if (box[2] * S.zoom < 12 || box[3] * S.zoom < 12) { status("El contorno es muy chico", false, 2500); drawUI(); return; }
  readRegion(p, box, invert, pts.map(([a, b]) => [Math.round(a), Math.round(b)]));
}
async function readRegion(p, box, invert = false, poly = null) {
  S.reading = box;
  status(prefs.reader === "ocr" ? "Leyendo la zona con el OCR local…" : "La IA está leyendo la zona…", true);
  jobStart("la lectura de la zona");
  const tr = (prefs.readTranslate !== false) !== invert;  // Mayús al arrastrar: lo contrario de la casilla
  try {
    const others = p.state.bubbles.filter((q) => q.kind !== "sfx" && q.mode !== "box" && (q.orig || q.text)).map((q) => q.src || q.box);
    const r = await api(`/api/pages/${p.id}/read_region`, { method: "POST", job: true, json: { box, poly, reader: prefs.reader || "ai", opts: langOpts(), translate: tr, others } });
    const b = aiNote({ ...r.bubble, show: true, mode: "text", size: null, outline: "auto", color: r.bubble.color || (r.bubble.kind === "sfx" ? prefs.fg : "#000000") });
    if (b.patch) await loadImg(b.patch.url);
    p.state.bubbles.push(b);
    commit(p, b.kind === "sfx" ? "Leer onomatopeya" : "Leer zona");
    render2();
    select({ kind: "text", id: b.id });
    if (!tr) { p.status = "detected"; persist(p, 0); buildPageList(); }  // tiene un texto esperando
    status(tr ? `${b.orig} → ${b.text}` : `Leído: ${b.orig || "(sin texto: escríbelo en Propiedades)"} · queda esperando a «Traducir detectados» (con el resto de la página como contexto)`, false, 6000);
  } catch (e) { if (isCancel(e)) status("Cancelado", false, 3000); else { toast(e.message, true); status(""); } }
  jobEnd();
  S.reading = null;
  drawUI();
}

// ---------- cajas «no se pudo leer»: el detector vio texto pero el OCR no lo leyó ----------
function isUnread(b) { return !!(b && b.method === "unread" && !(b.orig || "").trim() && !(b.text || "").trim()); }
// lee cada caja vacía con el lector de «Leer zona» (IA u OCR) y la llena en su lugar: [[página, globo], …]
async function readUnread(list) {
  if (!list.length) return;
  if (S.busy) return toast("Espera a que termine lo que se está haciendo.", true);
  const tr = prefs.readTranslate !== false;
  const touched = new Set();
  let ok = 0, miss = 0, failed = false;
  jobStart("la lectura de las cajas vacías");
  if (list.length > 5) await verBefore("Antes de leer las cajas vacías");
  try {
    for (let i = 0; i < list.length; i++) {
      const [p, b] = list[i];
      jobCheck();
      status(`${prefs.reader === "ocr" ? "Leyendo con el OCR" : "La IA está leyendo"} la caja ${i + 1}/${list.length}…`, true);
      S.reading = b.src || b.box;
      drawUI();
      try {
        const others = p.state.bubbles.filter((q) => q !== b && q.kind !== "sfx" && q.mode !== "box" && (q.orig || q.text)).map((q) => q.src || q.box);
        const r = await api(`/api/pages/${p.id}/read_region`, { method: "POST", job: true, json: { box: (b.src || b.box).map(Math.round), reader: prefs.reader || "ai", opts: langOpts(), translate: tr, others } });
        const k = p.state.bubbles.indexOf(b);
        if (k < 0) continue;
        if (!touched.has(p)) { hist(p); touched.add(p); }
        const nb = aiNote({ ...r.bubble, show: true, mode: "text", size: null, outline: "auto", color: r.bubble.color || (r.bubble.kind === "sfx" ? prefs.fg : "#000000") });
        delete nb.added;
        if (nb.patch) await loadImg(nb.patch.url);
        p.state.bubbles[k] = nb;
        ok++;
      } catch (e) {
        if (isCancel(e) || !/No se encontró texto/.test(e.message)) throw e;  // otro error (sin key, sin lector): se para y se avisa
        miss++;
      }
    }
  } catch (e) { failed = true; if (!isCancel(e)) toast(e.message, true); }
  jobEnd();
  S.reading = null;
  for (const p of touched) {
    commit(p, "Leer cajas vacías");
    if (!tr && p.state.bubbles.some(isPending)) p.status = "detected";
    persist(p, 0);
  }
  buildPageList(); render2(); refreshPanels(); drawUI();
  status("");
  if (failed && !ok) return;
  toast(`${ok} caja(s) leída(s)${miss ? `; en ${miss} no se encontró texto (quedan vacías: escríbelo a mano o bórralas)` : ""}.` + (ok && !tr ? " Quedan esperando a «Traducir detectados»." : ""), !ok && miss > 0, 7000);
}
function unreadIn(pages) { const out = []; for (const p of pages) for (const b of (p.state && p.state.bubbles) || []) if (isUnread(b)) out.push([p, b]); return out; }

// ---------- marcas de agua ----------
// WM.marks: las marcas guardadas (data/marcas). std = cómo va por defecto: w (ancho, % de la página), ax/ay (0, 0.5 o 1:
// a qué lado o esquina se pega), mx/my (distancia a ese lado, en proporción al ancho de la página), rot, op, y en qué
// páginas. En la página es una caja con img y wm: {id, sig}; si ya no coincide con sig, la cambiaste a mano.
// p.state.vis.wm anota qué marcas se pusieron: si está anotada y la marca no está, la eliminaste.
const WM = { marks: [], cur: null, base: null, saveT: 0 };
const WM_STD = { w: 25, ax: 1, ay: 1, mx: 0.03, my: 0.03, rot: 0, op: 60, pages: { mode: "all", every: 5, from: 1, list: "" } };
const wmStd = (m) => ({ ...WM_STD, ...m.std, pages: { ...WM_STD.pages, ...((m.std || {}).pages || {}) } });
function wmBox(p, m, s = wmStd(m)) {
  const c = s.crop || [0, 0, 1, 1], w = p.w * s.w / 100, h = w * (m.h * (c[3] - c[1])) / (m.w * (c[2] - c[0]));
  const at = (a, size, len, off) => (a === 0 ? off : a === 1 ? len - size - off : (len - size) / 2 + off);
  return [at(s.ax, w, p.w, s.mx * p.w), at(s.ay, h, p.h, s.my * p.w), w, h].map(Math.round);
}
// lo contrario: de una caja en la página a su lugar por defecto (se pega al lado más cercano)
function wmPlace(p, [x, y, w, h]) {
  const side = (c, len) => (c < len / 3 ? 0 : c > len * 2 / 3 ? 1 : 0.5), ax = side(x + w / 2, p.w), ay = side(y + h / 2, p.h);
  const off = (a, v, size, len) => (a === 0 ? v : a === 1 ? len - size - v : v - (len - size) / 2) / p.w;
  return { ax, ay, mx: off(ax, x, w, p.w), my: off(ay, y, h, p.h) };
}
const wmSig = (b) => JSON.stringify([b.box.map(Math.round), b.rot || 0, b.opacity ?? 100, b.img.crop || null, (b.tmask && b.tmask.url) || null, b.show !== false]);
const wmOn = (p, id) => p.state.bubbles.filter((b) => b.img && b.wm && b.wm.id === id);
function wmMake(p, m) {
  const s = wmStd(m);
  const b = { id: uid(), kind: "manual", name: m.name, orig: "", text: "", box: wmBox(p, m, s), src: null, patch: null, mode: "box", show: true,
    size: null, outline: "auto", color: "#000000", rot: s.rot, opacity: s.op, img: { url: m.url, w: m.w, h: m.h, ...(s.crop ? { crop: s.crop } : {}) } };
  b.wm = { id: m.id, sig: wmSig(b) };
  return b;
}
// números de página (desde 1) elegidos por la marca
function wmPages(s, n) {
  const g = s.pages, out = new Set();
  if (g.mode === "all") for (let i = 1; i <= n; i++) out.add(i);
  else if (g.mode === "every") for (let i = Math.max(1, +g.from || 1); i <= n; i += Math.max(1, +g.every || 1)) out.add(i);
  else for (const t of String(g.list || "").split(/[,;\s]+/)) {
    const q = /^(\d+)(?:-(\d+))?$/.exec(t);
    if (q) for (let i = Math.max(1, +q[1]); i <= Math.min(n, +(q[2] || q[1])); i++) out.add(i);
  }
  return out;
}
const wmCur = () => WM.marks.find((m) => m.id === WM.cur) || null;
async function openMarks() {
  const p = curPage();
  if (!p) return;
  try { WM.marks = (await api("/api/marcas")).marks; } catch (e) { return toast(e.message, true); }
  const last = localStorage.getItem("mt_marca");
  WM.cur = (WM.marks.find((m) => m.id === WM.cur) || WM.marks.find((m) => m.id === last) || WM.marks[0] || {}).id || null;
  $("#wmText").hidden = WM.marks.length > 0;
  $("#wmFont").innerHTML = fontOptions(prefs.textFont || "");
  $("#wmDlg").hidden = false;
  wmFill();
}
function wmFill() {
  const m = wmCur(), sel = $("#wmSel");
  sel.innerHTML = "";
  for (const q of WM.marks) { const o = new Option(q.name, q.id); o.setAttribute("translate", "no"); sel.add(o); }
  if (!m) sel.add(new Option("Todavía no tienes marcas: crea una", ""));
  sel.value = WM.cur || ""; sel.disabled = !m;
  $("#wmBody").hidden = !m;
  for (const q of ["#wmDel", "#wmApply", "#wmRemove"]) $(q).disabled = !m;
  if (!m) return;
  localStorage.setItem("mt_marca", m.id);
  const s = wmStd(m);
  $("#wmW").value = s.w; $("#wmOp").value = s.op; $("#wmRot").value = s.rot;
  $("#wmPages").value = s.pages.mode; $("#wmEvery").value = s.pages.every; $("#wmFrom").value = s.pages.from; $("#wmList").value = s.pages.list;
  WM.base = null;
  wmShow();
  wmBase();
}
// la página abierta sin esta marca, achicada: el fondo de la vista previa
async function wmBase() {
  const p = curPage(), m = wmCur();
  if (!p || !m) return;
  const q = { ...p, state: { ...p.state, bubbles: p.state.bubbles.filter((b) => !(b.wm && b.wm.id === m.id)) } };
  await Promise.all([preload(q), loadImg(m.url).catch(() => null)]);
  if (wmCur() !== m || curPage() !== p) return;
  const c = mkCanvas(p.w, p.h);
  render(c.getContext("2d"), q, {});
  const k = Math.min(1, 900 / Math.max(p.w, p.h * 0.6)), t = mkCanvas(Math.round(p.w * k), Math.round(p.h * k));
  t.getContext("2d").drawImage(c, 0, 0, t.width, t.height);
  WM.base = { c: t, k };
  wmShow();
}
function wmShow() {
  const p = curPage(), m = wmCur();
  if (!p || !m) return;
  const s = wmStd(m);
  $("#wmWV").textContent = s.w + "%"; $("#wmOpV").textContent = s.op + "%"; $("#wmRotV").textContent = s.rot + "°";
  $("#wmEveryRow").hidden = s.pages.mode !== "every"; $("#wmList").hidden = s.pages.mode !== "list";
  $("#wmCount").textContent = `Irá en ${wmPages(s, S.pages.length).size} de ${S.pages.length} páginas. El número es el de la lista de páginas.`;
  const g = $("#wmGrid");
  g.innerHTML = "";
  for (const ay of [0, 0.5, 1]) for (const ax of [0, 0.5, 1]) {
    const b = document.createElement("button");
    b.className = s.ax === ax && s.ay === ay ? "on" : "";
    b.onclick = () => wmSet({ ax, ay, mx: ax === 0.5 ? 0 : 0.03, my: ay === 0.5 ? 0 : 0.03 });
    g.appendChild(b);
  }
  if (!WM.base) return;
  const cv = $("#wmCv"), { c, k } = WM.base;
  cv.width = c.width; cv.height = c.height;
  const x = cv.getContext("2d");
  x.drawImage(c, 0, 0);
  x.scale(k, k);
  drawMark(x, wmMake(p, m));
}
function wmSet(ch) {
  const m = wmCur();
  if (!m) return;
  m.std = { ...wmStd(m), ...ch };
  wmShow();
  clearTimeout(WM.saveT);
  WM.saveT = setTimeout(() => wmSave(m), 400);
}
const wmSave = (m) => api(`/api/marcas/${m.id}`, { method: "PUT", json: { std: m.std } }).catch((e) => toast("No se pudo guardar la marca: " + e.message, true));
async function wmUpload(blob, name) {
  const fd = new FormData();
  fd.append("file", blob, name + ".png"); fd.append("name", name);
  try {
    const m = await api("/api/marcas", { method: "POST", body: fd });
    WM.marks.push(m); WM.cur = m.id;
    $("#wmText").hidden = true;
    wmFill();
  } catch (e) { toast(e.message, true); }
}
async function wmFromText() {
  const t = $("#wmTxt").value.trim();
  if (!t) return $("#wmTxt").focus();
  const css = fontCss({ font: $("#wmFont").value, kind: "bubble", bold: false }, 160);
  try { await document.fonts.load(css, t); } catch (_) { /* sin esa fuente: sale con la de reserva */ }
  const c = mkCanvas(10, 10), g = c.getContext("2d");
  g.font = css;
  c.width = Math.min(6000, Math.ceil(g.measureText(t).width) + 160); c.height = 340;
  g.font = css; g.textBaseline = "middle"; g.lineJoin = "round";
  if ($("#wmOut").checked) { g.lineWidth = 18; g.strokeStyle = $("#wmOutCol").value; g.strokeText(t, 80, 170); }
  g.fillStyle = $("#wmCol").value; g.fillText(t, 80, 170);
  wmUpload(await new Promise((r) => c.toBlob(r, "image/png")), t);
}
function wmCommit(p, label) { commit(p, label); persist(p, 0); }
function wmDone(pages) {
  if (pages.includes(curPage())) { if (S.sel && S.sel.kind === "text" && !curPage().state.bubbles.some((b) => b.id === S.sel.id)) S.sel = null; preload(curPage()).then(() => render2()); refreshPanels(); }
}
async function wmApply() {
  const m = wmCur();
  if (!m) return;
  if (S.busy) return toast("Espera a que termine lo que se está haciendo.", true);
  const nums = wmPages(wmStd(m), S.pages.length), keep = $("#wmKeep").checked, touched = [];
  if (!nums.size) return toast("Escribe en qué páginas va (por ejemplo: 1, 5-8, 20).", true);
  let put = 0, kept = 0, out = 0;
  await verBefore("Antes de poner la marca de agua");
  S.pages.forEach((p, i) => {
    const old = wmOn(p, m.id), noted = ((p.state.vis || {}).wm || {})[m.id], want = nums.has(i + 1);
    const mine = old.some((b) => wmSig(b) !== b.wm.sig) || (noted && !old.length);  // cambiada o eliminada a mano
    if (keep && mine) { if (want || old.length) kept++; return; }
    if (!want && !old.length && !noted) return;
    const nb = want ? wmMake(p, m) : null;
    if (nb && old.length === 1 && wmSig(old[0]) === nb.wm.sig && old[0].img.url === m.url) { put++; return; }  // ya está igual
    hist(p);
    const wm = { ...((p.state.vis || {}).wm || {}) };
    if (nb) { wm[m.id] = 1; put++; } else { delete wm[m.id]; if (old.length) out++; }
    p.state.vis = { ...p.state.vis, wm };
    p.state.bubbles = [...(nb ? [nb] : []), ...p.state.bubbles.filter((b) => !old.includes(b))];  // al principio: al tocar, los textos ganan
    wmCommit(p, "Poner la marca de agua");
    touched.push(p);
  });
  wmSave(m); clearTimeout(WM.saveT);
  wmDone(touched);
  $("#wmDlg").hidden = true;
  toast(`Marca de agua en ${put} página(s).${out ? ` Se quitó de ${out}.` : ""}${kept ? ` ${kept} quedaron como las cambiaste a mano.` : ""}`, false, 6000);
}
async function wmRemove() {
  const m = wmCur();
  if (!m) return;
  const ps = S.pages.filter((p) => wmOn(p, m.id).length || ((p.state.vis || {}).wm || {})[m.id]), n = ps.filter((p) => wmOn(p, m.id).length).length;
  if (!n) { for (const p of ps) { const wm = { ...p.state.vis.wm }; delete wm[m.id]; p.state.vis = { ...p.state.vis, wm }; persist(p, 0); } return toast("Este capítulo no tiene esa marca."); }
  if (!confirm(`¿Quitar «${m.name}» de las ${n} páginas que la tienen, también donde la cambiaste a mano?`)) return;
  await verBefore("Antes de quitar la marca de agua");
  for (const p of ps) {
    hist(p);
    const wm = { ...((p.state.vis || {}).wm || {}) };
    delete wm[m.id];
    p.state.vis = { ...p.state.vis, wm };
    p.state.bubbles = p.state.bubbles.filter((b) => !(b.img && b.wm && b.wm.id === m.id));
    wmCommit(p, "Quitar la marca de agua");
  }
  wmDone(ps);
  toast(`Marca quitada de ${n} página(s).`);
}
$("#wmSel").onchange = (e) => { WM.cur = e.target.value; wmFill(); };
$("#wmFile").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) wmUpload(f, f.name.replace(/\.[^.]+$/, "")); };
$("#wmNewTxt").onclick = () => { $("#wmText").hidden = !$("#wmText").hidden; if (!$("#wmText").hidden) $("#wmTxt").focus(); };
$("#wmMake").onclick = wmFromText;
$("#wmDel").onclick = async () => {
  const m = wmCur();
  if (!m || !confirm(`¿Sacar «${m.name}» de tus marcas?\n\nLas páginas que ya la tienen la conservan.`)) return;
  try { await api(`/api/marcas/${m.id}`, { method: "DELETE" }); } catch (e) { return toast(e.message, true); }
  WM.marks = WM.marks.filter((q) => q !== m); WM.cur = (WM.marks[0] || {}).id || null;
  wmFill();
};
$("#wmW").oninput = (e) => wmSet({ w: +e.target.value });
$("#wmOp").oninput = (e) => wmSet({ op: +e.target.value });
$("#wmRot").oninput = (e) => wmSet({ rot: +e.target.value });
const wmPg = (ch) => { const m = wmCur(); if (m) wmSet({ pages: { ...wmStd(m).pages, ...ch } }); };
$("#wmPages").onchange = (e) => wmPg({ mode: e.target.value });
$("#wmEvery").oninput = (e) => wmPg({ every: Math.max(1, +e.target.value || 1) });
$("#wmFrom").oninput = (e) => wmPg({ from: Math.max(1, +e.target.value || 1) });
$("#wmList").oninput = (e) => wmPg({ list: e.target.value });
$("#wmApply").onclick = wmApply;
$("#wmRemove").onclick = wmRemove;
$("#wmClose").onclick = () => ($("#wmDlg").hidden = true);
{ // arrastrar la marca en la vista previa
  const cv = $("#wmCv");
  let d = null;
  const pos = (e) => { const r = cv.getBoundingClientRect(), p = curPage(); return [(e.clientX - r.left) * p.w / r.width, (e.clientY - r.top) * p.h / r.height]; };
  cv.onpointerdown = (e) => {
    const p = curPage(), m = wmCur();
    if (!p || !m) return;
    cv.setPointerCapture(e.pointerId);
    const [x, y] = pos(e), b = wmBox(p, m);
    d = x >= b[0] && x <= b[0] + b[2] && y >= b[1] && y <= b[1] + b[3] ? [x - b[0], y - b[1]] : [b[2] / 2, b[3] / 2];  // fuera: salta a donde tocaste
    cv.onpointermove(e);
  };
  cv.onpointermove = (e) => {
    if (!d) return;
    const p = curPage(), b = wmBox(p, wmCur()), [x, y] = pos(e);
    wmSet(wmPlace(p, [clamp(x - d[0], 20 - b[2], p.w - 20), clamp(y - d[1], 20 - b[3], p.h - 20), b[2], b[3]]));
  };
  cv.onpointerup = cv.onpointercancel = () => (d = null);
}
// propiedades de una marca puesta en la página
function markProps(box, p, b) {
  const c = b.img.crop, cut = !!c && (c[0] > 0 || c[1] > 0 || c[2] < 1 || c[3] < 1), pct = Math.round(b.box[2] / p.w * 100);
  box.innerHTML = `<div class="sec"><div class="sec-h">Marca de agua</div>
    <div class="r"><span class="l">Tamaño</span><input type="range" id="wpW" min="3" max="100" value="${pct}"><span class="val" id="wpWV">${pct}%</span></div>
    <div class="r"><span class="l">Opacidad</span><input type="range" id="wpOp" min="1" max="100" value="${b.opacity ?? 100}"><span class="val" id="wpOpV">${b.opacity ?? 100}%</span></div>
    <div class="r"><span class="l">Rotación</span><input type="range" id="wpRot" min="-180" max="180" value="${b.rot || 0}"><span class="val" id="wpRotV">${b.rot || 0}°</span></div>
    <p class="info">En la página: las esquinas cambian el tamaño y los lados la cortan. Lo que cambies aquí es solo de esta página.</p>
    <div class="btns">${cut ? `<button id="wpCut">Quitar el corte</button>` : ""}
      <button id="wpMask" title="Pinta sobre la marca para ocultar partes">${b.tmask ? "Editar máscara…" : "Ocultar partes…"}</button>${b.tmask ? `<button id="wpMaskDel">Quitar máscara</button>` : ""}</div>
    <div class="btns"><button id="wpReset" title="Vuelve a dejarla como la versión estándar">Volver al estándar</button>
      <button id="wpStd" title="El tamaño, la posición, el giro, la opacidad y el corte de esta marca pasan a ser los de la versión estándar">Usar como estándar</button></div>
    <div class="btns"><button id="wpOpen">Marca de agua…</button><button id="wpDel" class="danger">Eliminar de esta página</button></div></div>`;
  const ch = (label, merge = true) => { render2(); commit(p, label, merge); };
  $("#wpW").oninput = (e) => {
    const [x, y, w, h] = b.box, nw = p.w * e.target.value / 100, nh = h * nw / w;
    b.box = [x + (w - nw) / 2, y + (h - nh) / 2, nw, nh].map(Math.round); $("#wpWV").textContent = e.target.value + "%"; ch("Tamaño de la marca de agua");
  };
  $("#wpOp").oninput = (e) => { b.opacity = +e.target.value; $("#wpOpV").textContent = b.opacity + "%"; ch("Opacidad de la marca de agua"); };
  $("#wpRot").oninput = (e) => { b.rot = +e.target.value; $("#wpRotV").textContent = b.rot + "°"; ch("Girar la marca de agua"); };
  if ($("#wpCut")) $("#wpCut").onclick = () => {
    const fw = b.box[2] / (c[2] - c[0]), fh = b.box[3] / (c[3] - c[1]);
    const x = b.box[0] + b.box[2] / 2, y = b.box[1] + b.box[3] / 2, r = (b.rot || 0) * Math.PI / 180;  // el centro se corre, también si está girada
    const [mx, my] = rotPt(x + ((c[0] + c[2]) / 2 - 0.5) * -fw, y + ((c[1] + c[3]) / 2 - 0.5) * -fh, x, y, r);
    b.box = [mx - fw / 2, my - fh / 2, fw, fh].map(Math.round);
    const { crop, ...img } = b.img; b.img = img;
    ch("Quitar el corte de la marca", false); buildProps();
  };
  $("#wpMask").onclick = () => startMaskEdit(p, b);
  if ($("#wpMaskDel")) $("#wpMaskDel").onclick = () => { delete b.tmask; ch("Quitar máscara", false); buildProps(); };
  const mark = async () => {
    WM.marks = (await api("/api/marcas")).marks;
    const m = WM.marks.find((q) => b.wm && q.id === b.wm.id);
    if (!m) toast("Esa marca ya no está en tu lista.", true);
    return m;
  };
  $("#wpReset").onclick = async () => {
    const m = await mark();
    if (!m) return;
    const { id, ...n } = wmMake(p, m);
    delete b.tmask; Object.assign(b, n);
    ch("Marca de agua: volver al estándar", false); buildProps();
  };
  $("#wpStd").onclick = async () => {
    const m = await mark();
    if (!m) return;
    m.std = { ...wmStd(m), w: Math.round(b.box[2] / p.w * 1000) / 10, ...wmPlace(p, b.box), rot: b.rot || 0, op: b.opacity ?? 100, crop: b.img.crop || null };
    await wmSave(m);
    b.wm = { ...b.wm, sig: wmSig({ ...b, tmask: null }) }; commit(p, "Marca de agua: usar como estándar");
    toast("Listo: así es ahora la versión estándar. Para llevarla a las demás páginas: Marca de agua… → Poner en el capítulo.", false, 6000);
  };
  $("#wpOpen").onclick = openMarks;
  $("#wpDel").onclick = () => deleteLayer();
}

// ---------- recortar la página ----------
// S.crop = {page, rect: [x, y, ancho, alto] | null}. «keep»: rect es lo que queda (parte siendo la página entera);
// «cut_y» / «cut_x»: rect es la franja que se quita, siempre de lado a lado.
const cropMode = () => S.cropMode || "keep";
function cropRect(p) {
  if (!S.crop || S.crop.page !== p.id) S.crop = { page: p.id, rect: cropMode() === "keep" ? [0, 0, p.w, p.h] : null };
  return S.crop.rect;
}
function cropDirty(p) {
  const r = cropRect(p);
  return !!r && (cropMode() !== "keep" || r[2] < p.w || r[3] < p.h);
}
// de dos esquinas cualesquiera a un rectángulo entero dentro de la página (la franja va de lado a lado)
function cropNorm(p, x0, y0, x1, y1) {
  const m = cropMode(), lim = (v, n) => clamp(Math.round(v), 0, n);
  let [a, b, c, d] = [lim(Math.min(x0, x1), p.w), lim(Math.min(y0, y1), p.h), lim(Math.max(x0, x1), p.w), lim(Math.max(y0, y1), p.h)];
  if (m === "cut_y") { a = 0; c = p.w; }
  if (m === "cut_x") { b = 0; d = p.h; }
  return [a, b, c - a, d - b];
}
// qué se toca: "n", "se"… (borde o esquina), "in" (dentro) o "" (fuera)
function cropHit(p, x, y) {
  const r = cropRect(p);
  if (!r) return "";
  const t = (S.coarse ? 22 : 9) / S.zoom, m = cropMode(), [a, b, w, h] = r, c = a + w, d = b + h;
  if (x < a - t || x > c + t || y < b - t || y > d + t) return "";
  const tx = Math.min(t, w / 3), ty = Math.min(t, h / 3);  // en un área chica queda lugar para tomarla por el medio
  const v = m === "cut_x" ? "" : y < b + ty ? "n" : y > d - ty ? "s" : "";
  const z = m === "cut_y" ? "" : x < a + tx ? "w" : x > c - tx ? "e" : "";
  return v + z || "in";
}
function cropCursor(p, x, y) {
  const q = cropHit(p, x, y);
  return q === "in" ? (cropDirty(p) ? "move" : "crosshair") : q ? q + "-resize" : "crosshair";
}
function cropDown(p, x, y) {
  let h = cropHit(p, x, y);
  if (h === "in" && !cropDirty(p)) h = "";  // con la página entera, arrastrar por dentro dibuja el área
  const r = cropRect(p);
  drag = { crop: h || "new", x, y, r0: r ? r.slice() : null };
}
function cropMove(p, x, y) {
  const d = drag, h = d.crop, r = d.r0;
  if (h === "new") S.crop.rect = cropNorm(p, d.x, d.y, x, y);
  else if (h === "in") {
    const nx = clamp(Math.round(r[0] + x - d.x), 0, p.w - r[2]), ny = clamp(Math.round(r[1] + y - d.y), 0, p.h - r[3]);
    S.crop.rect = [nx, ny, r[2], r[3]];
  } else {
    let [a, b, c, e] = [r[0], r[1], r[0] + r[2], r[1] + r[3]];
    if (h.includes("w")) a = Math.min(a + x - d.x, c - 1);
    if (h.includes("e")) c = Math.max(c + x - d.x, a + 1);
    if (h.includes("n")) b = Math.min(b + y - d.y, e - 1);
    if (h.includes("s")) e = Math.max(e + y - d.y, b + 1);
    S.crop.rect = cropNorm(p, a, b, c, e);
  }
  cropInfo(); drawUI();
}
function cropUp(p, d) {
  const r = S.crop && S.crop.rect;
  if (d.crop === "new" && r && (r[2] * S.zoom < 8 || r[3] * S.zoom < 8)) S.crop.rect = d.r0;  // fue un toque, no un arrastre
  cropInfo(); drawUI();
}
function cropSize(p) {
  const r = cropRect(p), m = cropMode();
  return !r ? [p.w, p.h] : m === "keep" ? [r[2], r[3]] : m === "cut_y" ? [p.w, p.h - r[3]] : [p.w - r[2], p.h];
}
function cropInfo() {
  const p = curPage(), el = $("#cropInfo");
  if (!el) return;
  const dirty = !!p && cropDirty(p), n = p ? cropSize(p) : [0, 0];
  el.textContent = !p ? "" : dirty ? `${p.w}×${p.h} → ${n[0]}×${n[1]}` : `${p.w}×${p.h}`;
  $("#optCropGo").disabled = $("#optCropReset").disabled = !dirty;
}
function cropDraw(p, k) {
  const r = cropRect(p), m = cropMode();
  if (!r) return;
  const [x, y, w, h] = r;
  ox.setLineDash([]);
  ox.fillStyle = "rgba(200,30,30,.5)";
  if (m === "keep") { ox.beginPath(); ox.rect(0, 0, p.w, p.h); ox.rect(x, y, w, h); ox.fill("evenodd"); } else ox.fillRect(x, y, w, h);
  ox.lineWidth = 3 * k; ox.strokeStyle = "rgba(0,0,0,.6)"; ox.strokeRect(x, y, w, h);
  ox.lineWidth = 1.5 * k; ox.strokeStyle = "#fff"; ox.strokeRect(x, y, w, h);
  const s = (S.coarse ? 9 : 5) * k, cx1 = x + w / 2, cy1 = y + h / 2;
  const hs = [...(m !== "cut_x" ? [[cx1, y], [cx1, y + h]] : []), ...(m !== "cut_y" ? [[x, cy1], [x + w, cy1]] : []),
    ...(m === "keep" ? [[x, y], [x + w, y], [x, y + h], [x + w, y + h]] : [])];
  ox.fillStyle = "#fff"; ox.strokeStyle = "#3b8cff";
  for (const [a, b] of hs) { ox.fillRect(a - s, b - s, 2 * s, 2 * s); ox.strokeRect(a - s, b - s, 2 * s, 2 * s); }
}
// cambia una página por otra en la lista (recortada o la de antes) y la abre
async function swapPage(p, q) {
  const i = S.pages.indexOf(p);
  normalizeState(q); syncBase(q);
  if (i >= 0) S.pages[i] = q; else S.pages.push(q);
  clearTimeout(saveTimers[p.id]); delete saveTimers[p.id];
  delete S.H[p.id]; delete S.H[q.id];
  S.crop = null; S.sel = null;
  await openPage(q.id);
  if (S.tool === "crop") cropInfo();
}
async function cropApply() {
  const p = curPage();
  if (!p || !cropDirty(p)) return;
  if (S.busy) return toast("Espera a que termine lo que se está haciendo.", true);
  const m = cropMode(), r = cropRect(p).slice(), [x, y, w, h] = r;
  const lost = p.state.bubbles.filter((b) => {  // su centro queda en lo que se quita
    const cx1 = b.box[0] + b.box[2] / 2, cy1 = b.box[1] + b.box[3] / 2, inside = cx1 >= x && cx1 < x + w && cy1 >= y && cy1 < y + h;
    return m === "keep" ? !inside : m === "cut_y" ? cy1 >= y && cy1 < y + h : cx1 >= x && cx1 < x + w;
  }).length;
  if (lost && !confirm(`${lost} texto(s) están en la parte que se quita y se irán con ella. ¿Recortar igual?`)) return;
  try {
    status("Recortando la página…", true);
    await saveNow(p);
    const res = await api(`/api/pages/${p.id}/crop`, { method: "POST", json: { mode: m, rect: r } });
    await swapPage(p, res.page);
    status("");
    toast(`Página recortada: ${res.page.w}×${res.page.h} px. Ctrl+Z la devuelve como estaba.`, false, 5000);
  } catch (e) { status(""); toast("No se pudo recortar: " + e.message, true); }
}
async function uncropPage(p) {
  if (!p || !p.cropped) return;
  if (S.busy) return toast("Espera a que termine lo que se está haciendo.", true);
  if (!confirm("¿Volver a la página de antes del recorte?\n\nLo que hayas hecho en ella después de recortarla se pierde.")) return;
  try {
    clearTimeout(saveTimers[p.id]); delete saveTimers[p.id];
    await (saveChain[p.id] || Promise.resolve());
    const res = await api(`/api/pages/${p.id}/uncrop`, { method: "POST" });
    await swapPage(p, res.page);
    toast("La página volvió a como estaba antes del recorte.");
  } catch (e) { toast(e.message, true); }
}

// ---------- exportar ----------
async function exportPage(fmt = "png") {
  const p = curPage();
  if (!p) return;
  const type = fmt === "jpg" ? "image/jpeg" : "image/png";
  if (isMerged(p)) {  // página unida: una imagen por cada página original
    const bl = await renderParts(p, type);
    bl.forEach((b, i) => downloadBlob(b, (p.parts[i].name || `${i + 1}`).replace(/\.[^.]+$/, "") + "_traducido." + fmt));
    return;
  }
  downloadBlob(await renderToBlob(p, type), p.name.replace(/\.[^.]+$/, "") + "_traducido." + fmt);
}
// ---------- páginas unidas (manhwa / webtoon) ----------
function isMerged(p) { return !!(p && Array.isArray(p.parts) && p.parts.length > 1); }
// la página entera y, si está unida, cortada por donde estaban las páginas originales
async function renderParts(page, type = "image/png") {
  if (!isMerged(page)) return [await renderToBlob(page, type)];
  if (typeof fontsForPage === "function") await fontsForPage(page);
  await preload(page);
  const c = mkCanvas(page.w, page.h);
  render(c.getContext("2d"), page, {});
  const out = [];
  for (const q of page.parts) {
    const t = mkCanvas(q.w, q.h), g = t.getContext("2d");
    if (type === "image/jpeg") { g.fillStyle = "#fff"; g.fillRect(0, 0, q.w, q.h); }
    g.drawImage(c, q.dx, q.y, q.w, q.h, 0, 0, q.w, q.h);
    out.push(await new Promise((res) => t.toBlob(res, type)));
  }
  return out;
}
// une grupos de páginas seguidas: [[id, id, …], …]; devuelve cuántos globos cortados quedaron enteros
async function mergeGroups(groups) {
  if (S.busy) return toast("Espera a que termine lo que se está haciendo.", true);
  let joined = 0, done = 0, last = null;
  const errs = [];
  jobStart("la unión de páginas");
  try {
    for (const ids of groups) {
      jobCheck();
      status(`Uniendo páginas (${done + 1}/${groups.length})…`, true);
      try {
        for (const id of ids) { const q = S.pages.find((x) => x.id === id); if (q) await saveNow(q); }
        const r = await api("/api/pages/merge", { method: "POST", job: true, json: { ids, opts: langOpts() } });
        joined += r.joined; done++; last = r.page.id;
        if (r.warning) toast(r.warning, true, 7000);
      } catch (e) { if (isCancel(e)) throw e; errs.push(e.message); }
    }
  } catch (e) { if (!isCancel(e)) errs.push(e.message); }
  jobEnd();
  status("");
  const cur = last || S.cur;
  await reloadPages();
  if (cur && S.pages.some((p) => p.id === cur)) await openPage(cur);
  if (done) toast(`${done} unión(es) hecha(s)${joined ? `: ${joined} globo(s) cortado(s) quedaron enteros` : ""}. Al exportar se vuelven a separar.`, false, 6000);
  if (errs.length) toast(errs.join(" · "), true, 8000);
}
// pares de páginas seguidas -> grupos (35-36 y 36-37 se unen juntas: 35-37)
function chainPairs(pairs) {
  const order = new Map(S.pages.map((p, i) => [p.id, i])), groups = [];
  for (const { a, b } of [...pairs].sort((x, y) => order.get(x.a) - order.get(y.a))) {
    const g = groups[groups.length - 1];
    if (g && g[g.length - 1] === a) g.push(b); else groups.push([a, b]);
  }
  return groups;
}
async function openCutDlg(scan = false) {
  const list = $("#cutList");
  list.innerHTML = `<p class="info">${scan ? `Mirando los ${S.pages.length - 1} cortes con el detector de globos…` : "Buscando…"}</p>`;
  $("#cutDlg").hidden = false;
  $("#cutNext").disabled = !curPage() || S.pages.indexOf(curPage()) >= S.pages.length - 1;
  $("#cutScan").disabled = scan;
  let r;
  if (scan) jobStart("la búsqueda de globos cortados");
  try { r = await api("/api/cut_candidates" + (scan ? "?scan=1" : ""), scan ? { job: true } : {}); }
  catch (e) { if (scan) jobEnd(); $("#cutScan").disabled = false; list.innerHTML = ""; return isCancel(e) ? null : toast(e.message, true); }
  if (scan) jobEnd();
  $("#cutScan").disabled = false;
  const idx = (id) => S.pages.findIndex((p) => p.id === id);
  const groups = chainPairs(r.pairs.filter((x) => idx(x.a) >= 0 && idx(x.b) >= 0));
  list.innerHTML = "";
  if (!groups.length) list.innerHTML = r.scanned
    ? `<p class="info">No encontré globos cortados entre páginas. Si ves uno, abre la primera página y usa «Unir la abierta con la siguiente».</p>`
    : `<p class="info">No encontré globos cortados entre los textos ya detectados. «Buscar en las imágenes» mira cada corte con el detector de globos (encuentra también los que no se detectaron).</p>`;
  for (const g of groups) {
    const row = document.createElement("label");
    row.className = "chkline cut-row";
    const tall = g.reduce((s, id) => s + (S.pages[idx(id)].h || 0), 0);
    row.innerHTML = `<input type="checkbox" checked> <span>p. ${g.map((id) => idx(id) + 1).join(" + ")}</span> <span class="muted" translate="no">${esc(g.map((id) => S.pages[idx(id)].name).join(" + "))}</span> <span class="muted">${tall} px</span>`;
    row.querySelector("input")._g = g;
    list.appendChild(row);
  }
  $("#cutHelp").textContent = groups.length ? "Los textos cortados que ya estaban traducidos se juntan y se traduce la frase entera. «Separar la página unida» (menú Imagen) la deshace." : "";
  $("#cutApply").disabled = !groups.length;
}
$("#cutClose").onclick = () => ($("#cutDlg").hidden = true);
$("#cutScan").onclick = () => openCutDlg(true);
$("#cutApply").onclick = async () => {
  const g = [...$("#cutList").querySelectorAll("input:checked")].map((x) => x._g);
  if (!g.length) return;
  $("#cutDlg").hidden = true;
  await mergeGroups(g);
};
$("#cutNext").onclick = async () => {
  const p = curPage(), i = S.pages.indexOf(p);
  if (!p || i < 0 || i >= S.pages.length - 1) return;
  $("#cutDlg").hidden = true;
  await mergeGroups([[p.id, S.pages[i + 1].id]]);
};
async function splitPage(p) {
  if (!isMerged(p)) return;
  if (!confirm(`¿Separar «${p.name}» en sus ${p.parts.length} páginas originales?\n\nCada texto vuelve a la página donde está su centro: un globo que cruza el corte queda en una sola (cortado).`)) return;
  try {
    const r = await api(`/api/pages/${p.id}/split`, { method: "POST" });
    await reloadPages();
    if (r.pages[0]) await openPage(r.pages[0].id);
    toast(`Separada en ${r.pages.length} páginas${r.crossed ? `. ${r.crossed} texto(s) cruzaban el corte: revísalos` : ""}.`, false, 6000);
  } catch (e) { toast(e.message, true); }
}
async function exportPsd() {
  const p = curPage();
  if (!p) return;
  status("Armando el PSD con capas…", true);
  try {
    downloadBlob(await buildPsd(p), p.name.replace(/\.[^.]+$/, "") + "_traducido.psd");
    status("PSD exportado. En Photoshop, si pregunta por las capas de texto, elige «Actualizar».", false, 8000);
  } catch (e) { toast("No se pudo exportar el PSD: " + e.message, true); status(""); }
}
async function exportAll(fmt, ext = "png") {
  if (!S.pages.length) return;
  jobStart("la exportación");
  try {
    const fd = new FormData();
    let n = 0;  // una página unida sale otra vez en sus páginas originales (en PSD queda entera)
    for (let i = 0; i < S.pages.length; i++) {
      jobCheck();
      status(`Preparando ${i + 1}/${S.pages.length}…`, true);
      normalizeState(S.pages[i]);
      if (ext === "psd") fd.append("files", await buildPsd(S.pages[i]), `${++n}.${ext}`);
      else for (const b of await renderParts(S.pages[i])) fd.append("files", b, `${++n}.${ext}`);
    }
    fd.append("fmt", fmt);
    fd.append("ext", ext);
    const proj = S.projects.find((q) => q.id === S.project);
    const name = ((proj && projTitle(proj).replace(/[\\/:*?"<>|]+/g, "").replace(/\s*·\s*/g, " - "))
      || S.pages[0].name.replace(/\.[^.]+$/, "") || "manga") + "_traducido";
    fd.append("name", name);
    const r = await api("/api/export", { method: "POST", job: true, body: fd });
    downloadBlob(await r.blob(), `${name}${ext === "psd" ? "_psd" : ""}.${fmt}`);
    status("Exportado", false, 3000);
  } catch (e) { if (isCancel(e)) status("Exportación cancelada", false, 3000); else { toast(e.message, true); status(""); } }
  jobEnd();
}

// ---------- añadir páginas y proyectos ----------
async function addFiles(files) {
  const yo = [...files].filter((f) => /\.yoti$/i.test(f.name));  // un .yoti es un capítulo completo: se abre aparte
  if (yo.length) { await yotiOpen(yo); files = [...files].filter((f) => !yo.includes(f)); }
  if (!files.length) return;
  const fd = new FormData();
  for (const f of files) fd.append("files", f);
  try {
    status(`Subiendo ${files.length} archivo(s)…`, true);
    const added = await api("/api/pages", { method: "POST", body: fd });
    for (const p of added) { normalizeState(p); syncBase(p); S.pages.push(p); }
    buildPageList();
    if (!S.cur && added[0]) await openPage(added[0].id);
    status(`${added.length} página(s) añadidas`, false, 3000);
    loadProjects().catch(() => {});
  } catch (e) { toast(e.message, true); status(""); }
}
// ---------- series y capítulos ----------
const SER_TYPES = { serie: "Serie", saga: "Saga", oneshot: "Oneshot", volumen: "Volumen", antologia: "Antología", otro: "Otro" };
const NO_SERIES = "";
const seriesOf = (sid) => S.series.find((x) => x.id === sid) || null;
const chapterLabel = (q) => {
  const c = (q.chapter || "").trim(), n = (q.name || "").trim();
  const cap = c ? (/^\d/.test(c) ? `Cap. ${c}` : c) : "";
  return cap && n && n !== "Proyecto nuevo" ? `${cap} · ${n}` : cap || n || "Sin nombre";
};
const projTitle = (q) => {
  const ser = q && seriesOf(q.series);
  return q ? (ser ? `${ser.name} · ${chapterLabel(q)}` : chapterLabel(q)) : "";
};
const byChapter = (a, b) => (a.chapter || "").localeCompare(b.chapter || "", undefined, { numeric: true })
  || (a.created || 0) - (b.created || 0);
const chaptersOf = (sid) => S.projects.filter((q) => (q.series || NO_SERIES) === sid).sort(byChapter);
const seriesSorted = () => [...S.series].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

async function loadProjects() {
  const r = await api("/api/projects");
  S.projects = r.projects; S.series = r.series || [];
  // cada navegador sigue en su capítulo (otra persona puede tener abierto otro)
  const has = (id) => id && S.projects.some((q) => q.id === id);
  const saved = localStorage.getItem("mt_project");
  S.project = has(S.project) ? S.project : has(saved) ? saved : r.current;
  if (!BG) localStorage.setItem("mt_project", S.project);
  const q = S.projects.find((x) => x.id === S.project);
  $("#projBtnName").textContent = q ? `${chapterLabel(q)} (${q.pages})` : "—";
  if (projPop) buildProjPop();
  updateDocTab();
  if (!$("#libDlg").hidden) buildLibrary();
}
async function reloadPages() {
  S.pages = await api("/api/pages");
  for (const p of S.pages) { normalizeState(p); syncBase(p); if (p.status === "work") p.status = "pending"; }
  S.H = {}; S.cur = null; S.sel = null;
  buildPageList();
  await workLang();
  await openPage(S.pages[0]?.id || null);
}
// cada obra recuerda el idioma de su original (en el programa, para todos los dispositivos). Si nunca se eligió, se
// deduce de lo ya leído: así, pasar de un manhwa a un manga no deja puesto el idioma del otro
async function workLang() {
  try {
    const r = await api("/api/obra/idioma"), s = $("#srcLang");
    if (!r.lang || s.value === r.lang || ![...s.options].some((o) => o.value === r.lang)) return;
    s.value = r.lang; saveOpts(); checkOcrNeed();
    toast(`Idioma del original: ${s.selectedOptions[0].textContent}`, false, 4000);
  } catch (_) {}
}
async function saveWorkLang() {
  saveOpts();
  try { await api("/api/obra/idioma", { method: "PUT", json: { lang: $("#srcLang").value } }); } catch (e) { toast(e.message, true); }
}
async function openProject(id) {
  if (id === S.project) return true;
  if (S.busy) { toast("Espera a que termine la traducción.", true); return false; }
  if (!BG) await api(`/api/projects/${id}/open`, { method: "POST" });
  S.project = id; if (!BG) localStorage.setItem("mt_project", id);
  await loadProjects(); await reloadPages(); syncSoon();
  return true;
}
// selector de capítulo: solo la serie abierta muestra sus capítulos; las demás, una línea cada una (se abren al tocarlas).
// El buscador encuentra capítulos de cualquier serie («noa 12»)
let projPop = null;  // {el, list, find, open: serie desplegada (null = ninguna)}
function closeProjPop() {
  if (!projPop) return;
  document.removeEventListener("pointerdown", projPop.out, true);
  projPop.el.remove(); projPop = null;
  $("#projBtn").classList.remove("open");
}
function openProjPop() {
  if (projPop) return closeProjPop();
  const el = document.createElement("div"), cur = S.projects.find((x) => x.id === S.project);
  el.className = "proj-pop";
  el.innerHTML = `<input type="search" placeholder="Buscar serie o capítulo…" autocomplete="off" spellcheck="false"><div class="pp-list"></div>`;
  document.body.appendChild(el);
  projPop = { el, list: el.querySelector(".pp-list"), find: el.querySelector("input"), open: cur ? cur.series || NO_SERIES : NO_SERIES,
    out: (e) => { if (!el.contains(e.target) && !$("#projBtn").contains(e.target)) closeProjPop(); } };
  document.addEventListener("pointerdown", projPop.out, true);
  $("#projBtn").classList.add("open");
  const r = $("#projBtn").getBoundingClientRect(), w = Math.min(320, innerWidth - 16);
  el.style.width = w + "px";
  el.style.left = clamp(r.left, 8, innerWidth - w - 8) + "px";
  const down = innerHeight - r.bottom, up = down < 360 && r.top > down;  // en la tablet el botón está abajo: se abre hacia arriba
  if (up) el.style.bottom = innerHeight - r.top + 4 + "px"; else el.style.top = r.bottom + 4 + "px";
  el.style.maxHeight = Math.min(640, (up ? r.top : down) - 16) + "px";
  projPop.find.oninput = buildProjPop;
  projPop.find.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Escape") closeProjPop();
    else if (e.key === "Enter") { const f = projPop.find.value.trim() && projPop.list.querySelector(".pp-ch"); if (f) f.click(); }
  };
  buildProjPop();
  const on = projPop.list.querySelector(".pp-ch.on");
  if (on) on.scrollIntoView({ block: "center" });
  if (!S.coarse && !compact()) projPop.find.focus();  // en la tablet no se abre el teclado solo
}
function buildProjPop() {
  const pp = projPop, words = pp.find.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const groups = seriesSorted().map((ser) => ({ id: ser.id, name: ser.name, chaps: chaptersOf(ser.id) }));
  const loose = chaptersOf(NO_SERIES);
  if (loose.length) groups.push({ id: NO_SERIES, name: "", chaps: loose });
  pp.list.innerHTML = "";
  const span = (cls, txt, raw) => { const e = document.createElement("span"); e.className = cls; e.textContent = txt; if (raw) e.setAttribute("translate", "no"); return e; };
  for (const g of groups) {
    const chaps = words.length ? g.chaps.filter((q) => { const t = `${g.name} ${chapterLabel(q)}`.toLowerCase(); return words.every((w) => t.includes(w)); }) : g.chaps;
    if (words.length && !chaps.length) continue;
    const open = !!words.length || pp.open === g.id;
    const h = document.createElement("button");
    h.className = "pp-ser" + (open ? " open" : "");
    h.append(span("tw", open ? "▾" : "▸"), g.name ? span("nm", g.name, true) : span("nm", "Sin serie"), span("n", `${chaps.length} cap.`));
    h.onclick = () => {
      if (words.length) return;
      pp.open = pp.open === g.id ? null : g.id;
      buildProjPop();
      const again = [...pp.list.querySelectorAll(".pp-ser")].find((x) => x.classList.contains("open"));
      if (again) again.scrollIntoView({ block: "nearest" });
    };
    pp.list.appendChild(h);
    if (!open) continue;
    for (const q of chaps) {
      const b = document.createElement("button");
      b.className = "pp-ch" + (q.id === S.project ? " on" : "");
      b.append(span("nm", chapterLabel(q), true), span("n", `${q.pages} pág.`));
      b.onclick = () => { closeProjPop(); openProject(q.id); };
      pp.list.appendChild(b);
    }
  }
  if (!pp.list.children.length) pp.list.appendChild(span("pp-none", "Nada coincide con la búsqueda."));
}
$("#projBtn").onclick = openProjPop;

// diálogo de capítulo (nuevo o existente)
let projEdit = null;  // id del capítulo que se edita, o null si es nuevo
function fillSeriesSelect(sel, value) {
  sel.innerHTML = "";
  sel.add(new Option("— Sin serie —", NO_SERIES));
  for (const ser of seriesSorted()) sel.add(new Option(`${ser.name} (${SER_TYPES[ser.type] || "Serie"})`, ser.id));
  sel.add(new Option("＋ Nueva serie…", "__new"));
  sel.value = value || NO_SERIES;
}
function nextChapter(sid) {
  const nums = chaptersOf(sid).map((q) => parseFloat(q.chapter)).filter((v) => !isNaN(v));
  return nums.length ? String(Math.floor(Math.max(...nums)) + 1) : (sid ? "1" : "");
}
function newProject(sid) {
  if (typeof sid !== "string") sid = (S.projects.find((x) => x.id === S.project) || {}).series || NO_SERIES;
  projEdit = null;
  $("#projTitle").textContent = "Nuevo capítulo";
  fillSeriesSelect($("#projSeries"), sid);
  $("#projChapter").value = nextChapter(sid);
  $("#projName").value = ""; $("#projGlossary").value = ""; $("#projReading").value = "";
  $("#projDelete").hidden = true;
  $("#projSave").textContent = "Crear";
  $("#projDlg").hidden = false;
  $("#projChapter").focus();
}
function editProject(id) {
  const q = S.projects.find((x) => x.id === (typeof id === "string" ? id : S.project));
  if (!q) return;
  projEdit = q.id;
  $("#projTitle").textContent = "Capítulo";
  fillSeriesSelect($("#projSeries"), q.series);
  $("#projChapter").value = q.chapter || "";
  $("#projName").value = q.name === "Proyecto nuevo" ? "" : q.name;
  $("#projGlossary").value = q.glossary || "";
  $("#projReading").value = q.reading || "";
  $("#projDelete").hidden = false;
  $("#projSave").textContent = "Guardar";
  $("#projDlg").hidden = false;
}
$("#projSeries").onchange = () => {
  if ($("#projSeries").value !== "__new") {
    if (!projEdit) $("#projChapter").value = nextChapter($("#projSeries").value);
    return;
  }
  $("#projSeries").value = NO_SERIES;
  openSeries(null, (ser) => {
    fillSeriesSelect($("#projSeries"), ser.id);
    if (!projEdit) $("#projChapter").value = nextChapter(ser.id);
  });
};
$("#btnProjNew").onclick = () => newProject();
$("#btnProjEdit").onclick = () => editProject();
$("#projCancel").onclick = () => ($("#projDlg").hidden = true);
$("#projSave").onclick = async () => {
  const body = { name: $("#projName").value.trim(), chapter: $("#projChapter").value.trim(),
    series: $("#projSeries").value || null, glossary: $("#projGlossary").value, reading: $("#projReading").value };
  try {
    if (projEdit) {
      if (!body.name && !body.chapter) body.name = "Capítulo";
      await api(`/api/projects/${projEdit}`, { method: "PUT", json: body });
      $("#projDlg").hidden = true;
      await loadProjects();
      toast("Capítulo guardado.");
    } else {
      if (S.busy) return toast("Espera a que termine la traducción.", true);
      const r = await api("/api/projects", { method: "POST", json: { ...body, name: body.name || (body.chapter ? "" : "Proyecto nuevo") } });
      if (body.glossary || body.reading) await api(`/api/projects/${r.id}`, { method: "PUT", json: { glossary: body.glossary, reading: body.reading } });
      $("#projDlg").hidden = true;
      await loadProjects(); await reloadPages();
      toast("Capítulo creado. Añade sus páginas (Archivo › Añadir páginas o arrastrándolas).");
    }
  } catch (e) { toast(e.message, true); }
};
async function deleteProject(id) {
  const q = S.projects.find((x) => x.id === id);
  if (!q || !confirm(`¿Borrar «${projTitle(q)}» con todas sus páginas y traducciones?\n\nQueda 30 días en Archivo → Papelera.`)) return false;
  if (S.busy && id === S.project) { toast("Espera a que termine la traducción.", true); return false; }
  await api(`/api/projects/${id}`, { method: "DELETE" });
  const wasCur = id === S.project;
  await loadProjects();
  if (wasCur) await reloadPages();
  return true;
}
$("#projDelete").onclick = async () => { if (await deleteProject(projEdit)) $("#projDlg").hidden = true; };

// diálogo de serie
let serEdit = null, serDone = null;
function openSeries(sid, done) {
  const ser = seriesOf(sid);
  serEdit = ser ? ser.id : null; serDone = done || null;
  $("#serTitle").textContent = ser ? "Serie" : "Nueva serie";
  $("#serName").value = ser ? ser.name : "";
  $("#serType").value = ser ? ser.type || "serie" : "serie";
  $("#serGlossary").value = ser ? ser.glossary || "" : "";
  $("#serReading").value = ser ? ser.reading || "" : "";
  $("#serDelete").hidden = !ser;
  $("#serSave").textContent = ser ? "Guardar" : "Crear";
  $("#serDlg").hidden = false;
  $("#serName").focus();
}
$("#serCancel").onclick = () => ($("#serDlg").hidden = true);
$("#serSave").onclick = async () => {
  const body = { name: $("#serName").value.trim() || "Serie", type: $("#serType").value, glossary: $("#serGlossary").value,
    reading: $("#serReading").value };
  try {
    const ser = serEdit ? await api(`/api/series/${serEdit}`, { method: "PUT", json: body })
      : await api("/api/series", { method: "POST", json: body });
    $("#serDlg").hidden = true;
    S.libOpen.add(ser.id);
    await loadProjects();
    if (serDone) serDone(ser);
    toast(serEdit ? "Serie guardada. El glosario se usa en las próximas traducciones de todos sus capítulos." : "Serie creada.");
  } catch (e) { toast(e.message, true); }
};
$("#serDelete").onclick = async () => {
  const ser = seriesOf(serEdit);
  if (!ser || !confirm(`¿Borrar la serie «${ser.name}»?`)) return;
  const n = chaptersOf(ser.id).length;
  let withCh = false;
  if (n) {
    withCh = confirm(`La serie tiene ${n} capítulo(s).\n\nAceptar: borrar TAMBIÉN los capítulos con sus páginas (quedan 30 días en la papelera).\nCancelar: conservarlos en «Sin serie».`);
    if (withCh && S.busy && chaptersOf(ser.id).some((q) => q.id === S.project)) return toast("Espera a que termine la traducción.", true);
  }
  const cur = S.project;
  await api(`/api/series/${ser.id}?chapters=${withCh}`, { method: "DELETE" });
  $("#serDlg").hidden = true;
  await loadProjects();
  if (S.project !== cur) await reloadPages();
};

// biblioteca
S.libOpen = new Set();
// ---------- abrir desde mis carpetas: la carpeta de trabajos del PC (series → capítulos), también desde la tablet ----------
const FLD = { path: "", sel: new Set(), entries: [] };
async function openFolders(path) {
  if (path === undefined) { FLD.sel.clear(); path = FLD.path; }
  let r;
  try { r = await api("/api/folders?path=" + encodeURIComponent(path || "")); }
  catch (e) {
    if (path) return openFolders("");  // la carpeta guardada ya no existe: desde el principio
    $("#fldDlg").hidden = true;
    if (!S.remote && confirm(e.message + "\n\n¿Abrir ⚙ Configuración para elegirla?")) { openSettings(); setTimeout(() => $("#cfgWorkRoot").focus(), 50); }
    else if (S.remote) toast(e.message, true, 7000);
    return;
  }
  FLD.path = r.path; FLD.entries = r.entries;
  const cr = $("#fldCrumbs");
  cr.innerHTML = "";
  const crumb = (txt, p) => { const b = document.createElement("button"); b.className = "ghost small"; b.textContent = txt; b.onclick = () => openFolders(p); cr.appendChild(b); };
  crumb("📁 " + r.root, "");
  for (const c of r.crumbs) { cr.appendChild(document.createTextNode(" › ")); crumb(c.name, c.path); }
  const list = $("#fldList");
  list.innerHTML = "";
  if (r.parent !== null) {
    const up = document.createElement("div"); up.className = "fld-row dir"; up.innerHTML = `<span class="ic">↩</span><span class="nm">..</span>`;
    up.onclick = () => openFolders(r.parent); list.appendChild(up);
  }
  if (!r.entries.length) list.insertAdjacentHTML("beforeend", `<p class="info" style="padding:10px">Esta carpeta no tiene capítulos (.cbz, .zip, imágenes) ni subcarpetas.</p>`);
  const fmtSz = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
  const fmtDt = (t) => new Date(t * 1000).toLocaleDateString(undefined, { day: "2-digit", month: "2-digit", year: "numeric" });
  for (const e of r.entries) {
    const row = document.createElement("div");
    const pick = e.type === "file" || e.images > 0;  // se puede abrir como capítulo
    row.className = "fld-row " + e.type + (FLD.sel.has(e.rel) ? " on" : "");
    const done = e.imported.length ? `<span class="lib-tag fld-done" title="Ya está en la biblioteca: ${esc(e.imported.map((x) => x.label).join(", "))}">✓ ${esc(e.imported[0].label)}</span>` : "";
    row.innerHTML = `${pick ? `<input type="checkbox" ${FLD.sel.has(e.rel) ? "checked" : ""}>` : `<span class="ck"></span>`}
      <span class="ic">${e.type === "dir" ? "📁" : e.kind === "yoti" ? "📦" : e.kind === "zip" ? "🗜" : "🖼"}</span>
      <span class="nm" translate="no">${esc(e.name)}</span>${done}
      <span class="lib-n">${e.type === "dir" ? (e.images ? `${e.images} imágenes` : "") : fmtSz(e.size)}</span>
      <span class="lib-n">${fmtDt(e.mtime)}</span>`;
    const cb = row.querySelector("input");
    const toggle = () => { if (FLD.sel.has(e.rel)) FLD.sel.delete(e.rel); else FLD.sel.add(e.rel); cb.checked = FLD.sel.has(e.rel); row.classList.toggle("on", cb.checked); fldButtons(); };
    if (cb) cb.onclick = (ev) => { ev.stopPropagation(); toggle(); };
    row.onclick = () => (e.type === "dir" ? openFolders(e.rel) : toggle());
    list.appendChild(row);
  }
  fldButtons();
  $("#fldDlg").hidden = false;
}
function fldButtons() {
  const n = FLD.sel.size;
  $("#fldSel").textContent = n ? `${n} elegido(s): ${[...FLD.sel].map((x) => x.split("/").pop()).slice(0, 4).join(", ")}${n > 4 ? "…" : ""}` : "Marca uno o varios capítulos (puedes entrar a otras carpetas sin perder lo marcado).";
  $("#fldNew").disabled = !n; $("#fldPrep").disabled = !n;
  $("#fldCurrent").disabled = !n || !S.project;
}
async function fldImport(mode) {
  const items = [...FLD.sel];
  if (!items.length) return;
  $("#fldDlg").hidden = true;
  status(`Abriendo ${items.length} archivo(s) desde tus carpetas…`, true);
  jobStart("la importación");
  let r;
  try { r = await api("/api/folders/import", { method: "POST", job: true, json: { items, mode } }); }
  catch (e) {
    jobEnd();
    if (isCancel(e)) status("Cancelado", false, 3000); else { toast("No se pudo abrir: " + e.message, true, 7000); status(""); }
    return;
  }
  jobEnd();
  FLD.sel.clear();
  status("");
  const pages = r.done.reduce((a, x) => a + x.pages, 0);
  if (mode === "current") {
    await reloadPages();
    toast(`${pages} página(s) añadidas al capítulo`);
  } else {
    await loadProjects();
    if (r.done.some((x) => x.fonts)) return yotiDone(r.done);
    if (r.done.length) await openProject(r.done[0].id);
    toast(r.done.length === 1 ? `Capítulo creado con ${pages} página(s)` : `${r.done.length} capítulos creados (${pages} páginas). Se abrió el primero; los demás están en la Biblioteca.`, false, 6000);
    return r.done;
  }
}
$("#fldClose").onclick = () => ($("#fldDlg").hidden = true);
$("#fldNew").onclick = () => fldImport("new");
$("#fldCurrent").onclick = () => fldImport("current");
$("#emptyFolders").onclick = () => openFolders();

function openLibrary() {
  const q = S.projects.find((x) => x.id === S.project);
  if (q && q.series) S.libOpen.add(q.series);
  S.libOpen.add(NO_SERIES);
  $("#libFilter").value = "";
  $("#libDlg").hidden = false;
  buildLibrary();
}
function buildLibrary() {
  const list = $("#libList"), f = $("#libFilter").value.trim().toLowerCase();
  list.innerHTML = "";
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
  const btn = (txt, title, fn) => { const b = el("button", "", txt); b.title = title; b.onclick = (e) => { e.stopPropagation(); fn(); }; return b; };
  const groups = seriesSorted().map((ser) => ({ id: ser.id, ser, chaps: chaptersOf(ser.id) }));
  const loose = chaptersOf(NO_SERIES);
  if (loose.length || !groups.length) groups.push({ id: NO_SERIES, ser: null, chaps: loose });
  let shown = 0;
  for (const g of groups) {
    const serMatch = !f || (g.ser ? g.ser.name : "sin serie").toLowerCase().includes(f);
    const chaps = serMatch ? g.chaps : g.chaps.filter((q) => chapterLabel(q).toLowerCase().includes(f));
    if (f && !serMatch && !chaps.length) continue;
    shown++;
    const open = !!f || S.libOpen.has(g.id);
    const box = el("div", "lib-ser"), sh = el("div", "lib-sh");
    sh.append(el("span", "tw", open ? "▾" : "▸"), el("b", "", g.ser ? g.ser.name : "Sin serie"));
    if (g.ser) sh.append(el("span", "lib-tag", SER_TYPES[g.ser.type] || "Serie"));
    const pages = g.chaps.reduce((t, q) => t + (q.pages || 0), 0);
    sh.append(el("span", "lib-n", `${g.chaps.length} cap. · ${pages} pág.`));
    const act = el("span", "lib-act");
    act.append(btn("＋", "Nuevo capítulo aquí", () => { $("#libDlg").hidden = true; newProject(g.id); }));
    if (g.ser) {
      act.append(btn("✎", "Nombre, tipo y glosario de la serie", () => openSeries(g.id)));
    }
    sh.append(act);
    sh.onclick = () => { S.libOpen.has(g.id) ? S.libOpen.delete(g.id) : S.libOpen.add(g.id); buildLibrary(); };
    // soltar un capítulo encima: se mueve a esta serie
    sh.ondragover = (e) => { e.preventDefault(); sh.classList.add("drop"); };
    sh.ondragleave = () => sh.classList.remove("drop");
    sh.ondrop = async (e) => {
      e.preventDefault(); sh.classList.remove("drop");
      const id = e.dataTransfer.getData("text/x-chapter");
      const q = S.projects.find((x) => x.id === id);
      if (!q || (q.series || NO_SERIES) === g.id) return;
      await api(`/api/projects/${id}`, { method: "PUT", json: { series: g.id || null } });
      S.libOpen.add(g.id);
      await loadProjects();
      toast(`«${chapterLabel(q)}» movido a ${g.ser ? "«" + g.ser.name + "»" : "Sin serie"}.`);
    };
    box.appendChild(sh);
    if (open) {
      if (!chaps.length) box.appendChild(el("div", "lib-empty", g.ser ? "Sin capítulos todavía: usa ＋." : "Vacío"));
      for (const q of chaps) {
        const row = el("div", "lib-ch" + (q.id === S.project ? " on" : ""));
        row.draggable = true;
        row.ondragstart = (e) => { e.dataTransfer.setData("text/x-chapter", q.id); e.dataTransfer.effectAllowed = "move"; };
        row.append(el("span", "nm", chapterLabel(q)), el("span", "lib-n", `${q.pages} pág.`));
        const a2 = el("span", "lib-act");
        a2.append(btn("✎", "Editar capítulo (serie, número, glosario)", () => editProject(q.id)),
          btn("🗑", "Borrar capítulo", () => deleteProject(q.id)));
        row.append(a2);
        row.onclick = async () => { if (await openProject(q.id)) $("#libDlg").hidden = true; };
        box.appendChild(row);
      }
    }
    list.appendChild(box);
  }
  if (!shown) list.appendChild(el("div", "lib-empty", "Nada coincide con la búsqueda."));
}
$("#btnLib").onclick = openLibrary;
$("#libClose").onclick = () => ($("#libDlg").hidden = true);
$("#libFilter").oninput = buildLibrary;
$("#libNewSeries").onclick = () => openSeries(null);
$("#libNewChapter").onclick = () => { $("#libDlg").hidden = true; newProject(NO_SERIES); };
async function clearAllPages() {
  if (!S.pages.length || !confirm("¿Borrar TODAS las páginas de este proyecto y sus traducciones?\n\nQuedan 30 días en Archivo → Papelera.")) return;
  await bkFlush();
  await api("/api/pages", { method: "DELETE" });
  S.pages = []; S.cur = null; S.H = {}; buildPageList(); openPage(null);
}

// ---------- configuración ----------
const HELP = {
  gemini: 'Gratis con límite diario. Saca tu key en <a href="https://aistudio.google.com/apikey" target="_blank">aistudio.google.com/apikey</a>.',
  openai: 'OpenAI u otro servicio compatible. Cambia la URL base si no es OpenAI. El modelo debe aceptar imágenes.',
  anthropic: 'Claude. Key en <a href="https://console.anthropic.com/" target="_blank">console.anthropic.com</a>.',
  openrouter: 'Un solo key para cientos de modelos. Key en <a href="https://openrouter.ai/keys" target="_blank">openrouter.ai/keys</a>. Elige el modelo con "Ver modelos"; los que terminan en <code>:free</code> son gratis (con límite). Para "IA con imagen" el modelo debe aceptar imágenes.',
  chatgpt: 'Usa tu plan de ChatGPT (Plus o Pro) con el inicio de sesión oficial de OpenAI, sin API key: no se cobra por token, pero cuenta para el límite de uso de tu plan. Pulsa «Conectar con ChatGPT»: se abre el navegador <b>del PC</b> para aceptar el permiso.',
  deepseek: 'Muy barato. Key en <a href="https://platform.deepseek.com/api_keys" target="_blank">platform.deepseek.com</a>. El modelo <code>deepseek-flash</code> también acepta imágenes.',
  ollama: 'Local y gratis. Instala <a href="https://ollama.com/download" target="_blank">Ollama</a> y descarga un modelo: <code>ollama pull gemma4:e4b-it-qat</code> (rápido, cabe en 8 GB) o <code>ollama pull gemma4:26b</code> (mejor calidad, usa también la RAM y es más lento). No necesita key.',
};
function fillEngineFields() {
  const eng = $("#cfgEngine").value;
  const e = S.cfgDraft.engines[eng] || {};
  $("#cfgEngineHelp").innerHTML = HELP[eng] || "";
  $("#cfgKey").value = e.key || "";
  $("#cfgModel").value = e.model || "";
  $("#cfgBase").value = e.base_url || "";
  $("#cfgCoords").value = e.coords || "norm";
  $("#cfgFallback").value = e.fallback || "";
  $("#cfgCtx").value = e.num_ctx || "";
  $("#rowCtx").hidden = eng !== "ollama";
  $("#rowKey").hidden = eng === "ollama" || eng === "chatgpt";
  $("#rowBase").hidden = !(eng === "openai" || eng === "ollama");
  $("#rowChatgpt").hidden = eng !== "chatgpt";
  if (eng === "chatgpt") chatgptStatus();
  $("#modelList").innerHTML = "";
  S.cfgEng = eng;
}
function readEngineFields(eng = S.cfgEng || $("#cfgEngine").value) {
  S.cfgDraft.engines[eng] = { ...(S.cfgDraft.engines[eng] || {}), key: $("#cfgKey").value.trim(),
    model: $("#cfgModel").value.trim(), fallback: $("#cfgFallback").value.trim(), base_url: $("#cfgBase").value.trim(), coords: $("#cfgCoords").value,
    num_ctx: parseInt($("#cfgCtx").value, 10) || undefined };
}
const MODE_HELP = {
  ai: "La IA recibe la imagen de la página. Encuentra globos sin borde y onomatopeyas, pero gasta más cuota y a veces se le escapan globos o marca mal su posición.",
  local: "Un detector de globos y el OCR corren en tu PC (japonés: manga-ocr; otros idiomas: OCR de Windows). Si marcas «SFX», la IA recibe además la imagen para buscar solo las onomatopeyas (el motor elegido debe aceptar imágenes). Lo que falte, enciérralo con la herramienta Leer zona (O).",
};
function fillModeFields() {
  const m = $("#cfgMode").value;
  $("#cfgModeHelp").textContent = MODE_HELP[m] || "";
  $("#rowLocalTr").hidden = m !== "local";
  $("#rowBatch").hidden = m !== "local";
  // en Linux no hay OCR de Windows: RapidOCR o PaddleOCR-VL
  const win = S.platform === "windows";
  $("#cfgOcrEng").querySelector('[value="windows"]').hidden = !win;
  $("#cfgOcrEng").querySelector('[value="auto"]').textContent = win
    ? "Automático: RapidOCR si ya descargaste su modelo; si no, el de Windows" : "Automático: RapidOCR";
  $("#cfgOcrEng").querySelector('[value="paddlevl_zone"]').textContent =
    `PaddleOCR-VL en «Leer zona»; al detectar la página, ${win ? "el automático" : "RapidOCR"}`;
  if (!win && $("#cfgOcrEng").value === "windows") $("#cfgOcrEng").value = "auto";
}
// PaddleOCR-VL (modelo de visión, opcional): estado, descarga y progreso en ⚙ Configuración
let pvlPoll = 0;
function pvlMB(b) { return Math.round(b / 1e6).toLocaleString("es"); }
async function pvlRefresh() {
  clearTimeout(pvlPoll);
  let st;
  try { st = (await ocrStatus(true)).paddlevl; } catch (e) { $("#pvlState").textContent = "PaddleOCR-VL: no se pudo revisar"; return; }
  if (!st) return;
  const bar = $("#pvlBar"), btn = $("#pvlGet"), lab = $("#pvlState");
  bar.hidden = !st.installing;
  btn.hidden = st.ok || st.installing;
  lab.classList.toggle("ok", !!st.ok);
  if (st.installing) {
    lab.textContent = `PaddleOCR-VL: ${st.step}${st.total ? ` · ${pvlMB(st.done)} de ${pvlMB(st.total)} MB` : ""}`;
    if (st.total) { bar.max = st.total; bar.value = st.done; } else bar.removeAttribute("value");
  } else if (st.ok) {
    lab.textContent = "PaddleOCR-VL: ✓ descargado" + (st.running ? " (funcionando)" : "");
  } else {
    lab.textContent = st.error ? `PaddleOCR-VL: ${st.error}` : `PaddleOCR-VL: no descargado (~${pvlMB(st.mb * 1e6)} MB)`;
    btn.textContent = st.error ? "Reintentar" : "Descargar PaddleOCR-VL";
  }
  const open = !$("#settings").hidden || !$("#ocrDlg").hidden;
  if (st.installing && open) pvlPoll = setTimeout(pvlRefresh, 1500);
  if (OCR.pvlWas && !st.installing)  // terminó mientras se miraba
    toast(st.ok ? "PaddleOCR-VL quedó descargado." : `No se pudo descargar PaddleOCR-VL: ${st.error || ""}`, !st.ok, 7000);
  OCR.pvlWas = !!st.installing;
  if (!$("#ocrDlg").hidden) renderOcr(OCR.st);  // el progreso también en Ayuda → Idiomas y OCR
}
async function pvlDownload() {
  try { await api("/api/ocr/install", { method: "POST", json: { engine: "paddlevl" } }); } catch (e) { toast(e.message, true); return; }
  toast("Descargando PaddleOCR-VL (~1.9 GB, una sola vez). Puedes seguir trabajando.", false, 6000);
  OCR.pvlWas = true;
  pvlRefresh();
}
$("#pvlGet").onclick = (e) => { e.preventDefault(); pvlDownload(); };
function openSettings() {
  S.cfgDraft = JSON.parse(JSON.stringify(S.cfg));
  $("#cfgMode").value = S.cfgDraft.mode || "ai";
  $("#cfgInpaint").value = S.cfgDraft.inpaint || "lama";
  $("#cfgLocalTr").value = S.cfgDraft.local_translator || "ai";
  $("#cfgBatch").value = S.cfgDraft.batch_pages || 4;
  $("#cfgMem").value = String(S.cfgDraft.memory_max || 20);
  $("#cfgOcrEng").value = S.cfgDraft.ocr_engine || "auto";
  $("#cfgRefine").checked = !!S.cfgDraft.refine;
  $("#cfgSkipNumbers").checked = S.cfgDraft.skip_numbers !== false;
  $("#cfgSkipCredits").checked = S.cfgDraft.skip_credits !== false;
  $("#cfgSkipProfiles").checked = S.cfgDraft.skip_profiles !== false;
  $("#cfgSkipRepeated").checked = S.cfgDraft.skip_repeated !== false;
  fillModeFields();
  pvlRefresh();
  $("#cfgEngine").value = S.cfgDraft.engine;
  $("#cfgExtra").value = S.cfgDraft.extra || "";
  $("#cfgWorkRoot").value = S.cfgDraft.work_root || "";
  $("#cfgWorkRoot").disabled = S.remote;  // es una carpeta del PC: se elige desde el PC
  $("#cfgWorkRoot").title = S.remote ? "Se elige desde el PC" : "";
  $("#cfgStatus").textContent = "";
  fillEngineFields();
  $("#settings").hidden = false;
}
$("#btnSettings").onclick = openSettings;
// ChatGPT con tu plan: conectar abre el inicio de sesión en el navegador del PC; mientras tanto se revisa el estado
let cgPoll = 0;
async function chatgptStatus() {
  clearTimeout(cgPoll);
  let st;
  try { st = await api("/api/chatgpt/status"); } catch (e) { $("#cgState").textContent = "No se pudo revisar: " + e.message; return; }
  const on = st.plan_habilitado;
  $("#cgState").textContent = on ? `Conectado${st.email ? ` (${st.email})` : ""}` : st.pendiente ? "Esperando que aceptes en el navegador…" : st.conectado ? "Conectado, pero sin permiso para usar el plan" : "Sin conectar";
  $("#cgState").classList.toggle("ok", !!on);
  $("#cgConnect").textContent = on ? "Volver a conectar" : "Conectar con ChatGPT";
  $("#cgDisc").hidden = !st.conectado;
  $("#cgHelp").innerHTML = st.error ? esc(st.error)
    : st.pendiente ? `Se abrió el navegador del PC. Si no se abrió, ábrelo <b>en el PC</b> con <a href="${esc(st.url)}" target="_blank" rel="noopener">este enlace</a> (desde la tablet no funciona: la respuesta vuelve al PC).`
    : on ? "Listo: «Ver modelos» muestra los que permite tu plan (vacío = el primero de la lista)." : "";
  if (st.pendiente && !$("#settings").hidden) cgPoll = setTimeout(chatgptStatus, 2000);
}
$("#cgConnect").onclick = async (e) => {
  e.preventDefault();
  try { await api("/api/chatgpt/connect", { method: "POST" }); } catch (err) { $("#cgHelp").textContent = err.message; return; }
  chatgptStatus();
};
$("#cgDisc").onclick = async (e) => {
  e.preventDefault();
  if (!confirm("¿Cerrar la sesión de ChatGPT en el traductor?")) return;
  try { await api("/api/chatgpt/disconnect", { method: "POST" }); } catch (_) {}
  chatgptStatus();
};
$("#cfgEngine").onchange = () => { readEngineFields(S.cfgEng); fillEngineFields(); };
$("#cfgMode").onchange = fillModeFields;
$("#cfgOcrLink2").onclick = (e) => { e.preventDefault(); openOcr(); };
$("#cfgCancel").onclick = () => ($("#settings").hidden = true);
$("#cfgSave").onclick = async () => {
  readEngineFields();
  Object.assign(S.cfgDraft, { engine: $("#cfgEngine").value, extra: $("#cfgExtra").value, mode: $("#cfgMode").value,
    inpaint: $("#cfgInpaint").value, local_translator: $("#cfgLocalTr").value,
    memory_max: +$("#cfgMem").value || 20, batch_pages: clamp(parseInt($("#cfgBatch").value, 10) || 4, 1, 10), refine: $("#cfgRefine").checked,
    ocr_engine: $("#cfgOcrEng").value, skip_numbers: $("#cfgSkipNumbers").checked,
    skip_credits: $("#cfgSkipCredits").checked, skip_profiles: $("#cfgSkipProfiles").checked,
    skip_repeated: $("#cfgSkipRepeated").checked, work_root: $("#cfgWorkRoot").value.trim().replace(/^"|"$/g, "") });
  try {
    await api("/api/config", { method: "POST", json: S.cfgDraft });
    S.cfg = S.cfgDraft; $("#settings").hidden = true;
    const pv = OCR.st && OCR.st.paddlevl;
    if (/^paddlevl/.test(S.cfg.ocr_engine) && pv && !pv.ok)
      toast(pv.installing ? "Configuración guardada. PaddleOCR-VL se usará cuando termine de descargarse."
        : "Configuración guardada. Falta descargar PaddleOCR-VL (botón «Descargar PaddleOCR-VL»).", !pv.installing, 7000);
    else toast("Configuración guardada");
    checkOcrNeed();
  } catch (e) { $("#cfgStatus").textContent = e.message; }
};
$("#btnListModels").onclick = async (e) => {
  e.preventDefault();
  readEngineFields();
  $("#cfgStatus").textContent = "Consultando modelos…";
  try {
    const r = await api("/api/models", { method: "POST", json: { ...S.cfgDraft, engine: $("#cfgEngine").value } });
    $("#modelList").innerHTML = r.models.map((m) => `<option value="${esc(m)}">`).join("");
    $("#cfgStatus").textContent = `${r.models.length} modelos. Haz doble clic en el campo Modelo para elegir.`;
  } catch (err) { $("#cfgStatus").textContent = err.message; }
};

// ---------- copiar, cortar y pegar capas (también entre páginas y capítulos) ----------
// Ctrl+C / Ctrl+X / Ctrl+V o clic derecho en el panel de capas. Con Ctrl+V también se pega una imagen copiada
// en otro programa (como capa de píxeles) o un texto copiado de otro lado (como cuadro de texto).
const CLIP_MARK = "[capa copiada en el traductor]";
let layerClip = null;
// la copia de un texto es un cuadro de texto normal: sin su borrado (es de otro lugar) ni su original (no es
// otro texto a traducir con número)
function textCopy(b, name) {
  const { _auto, _sh, _shk, _pe, _zv, _zk, _zl, _rl, ...rest } = b;
  const c = JSON.parse(JSON.stringify(rest));
  Object.assign(c, { id: uid(), name: name || "", kind: "manual", orig: "", patch: null, mode: b.mode === "box" ? "box" : "none" });
  delete c.xpatch; delete c.patchOrig; delete c.added;
  return c;
}
function copyLayer(cut = false) {
  const p = curPage();
  if (p && selActive(p)) return copySelection(p, cut);
  if (!p || !S.sel) return false;
  if (isMultiSet(p)) return copySet(p, curSet(p), cut);
  if (S.sel.kind === "text") {
    const b = selBubble(p);
    if (!b) return false;
    layerClip = { kind: "text", b: JSON.parse(JSON.stringify(b, (k, v) => (k.startsWith("_") ? undefined : v))), page: p.id };
  } else if (S.sel.kind === "paint" || S.sel.kind === "bg") {
    let l, canvas = null, strokes = [];
    if (S.sel.kind === "bg") {  // el fondo se copia como una capa de píxeles con la imagen original
      const im = imgNow(p.url);
      if (!im) { toast("La página todavía se está cargando: prueba de nuevo en un momento", true); return false; }
      canvas = mkCanvas(p.w, p.h); canvas.getContext("2d").drawImage(im, 0, 0, p.w, p.h);
      l = { id: "", name: "Fondo copiado", show: true, opacity: 100, kind: "raster", px: "" };
      cut = false;
    } else {
      l = p.state.paint.find((x) => x.id === S.sel.id);
      if (!l) return false;
      if (isRaster(l)) {
        const src = rasterCanvas(p, l);
        if (!src) { toast("La capa todavía se está cargando: prueba de nuevo en un momento", true); return false; }
        canvas = mkCanvas(src.width, src.height); canvas.getContext("2d").drawImage(src, 0, 0);
      }
      strokes = p.state.strokes.filter((x) => x.layer === l.id).map((x) => JSON.parse(JSON.stringify(x)));
    }
    layerClip = { kind: "paint", l: JSON.parse(JSON.stringify(l)), strokes, canvas, page: p.id };
  } else { toast("Esa capa no se puede copiar"); return false; }
  const what = layerClip.kind === "text" ? "el texto" : "la capa";
  if (cut) { deleteLayer(); status(`Cortaste ${what}: pégalo con Ctrl+V (aquí o en otra página)`, false, 3000); }
  else status(`Copiaste ${what}: pégalo con Ctrl+V (aquí o en otra página)`, false, 3000);
  return true;
}
function pasteLayer() {
  const p = curPage(), c0 = layerClip;
  if (!p || !c0) return false;
  const same = c0.page === p.id;
  if (c0.kind === "set") { pasteSet(p, c0); return true; }
  if (c0.kind === "text") {
    const c = textCopy(c0.b, c0.b.name ? c0.b.name + (same ? " copia" : "") : "");
    delete c.grp;
    const [x, y, w, h] = c0.b.box, d = same ? 12 : 0;
    c.box = [Math.round(clamp(x + d, 0, Math.max(0, p.w - w))), Math.round(clamp(y + d, 0, Math.max(0, p.h - h))), w, h];
    const sb = selBubble(p), at = sb ? p.state.bubbles.indexOf(sb) + 1 : p.state.bubbles.length;
    p.state.bubbles.splice(at, 0, c);
    commit(p, "Pegar texto"); render2();
    if (!["move", "text", "box"].includes(S.tool)) setTool("move");
    select({ kind: "text", id: c.id });
  } else {
    const c = { ...JSON.parse(JSON.stringify(c0.l)), id: "p" + uid() };
    delete c.grp;
    if (same && c.name && c0.l.id) c.name += " copia";
    if (c0.canvas) rsSetFrom(p, c, c0.canvas);
    const ap = p.state.paint.indexOf(activePaint(p));
    p.state.paint.splice(ap >= 0 ? ap + 1 : p.state.paint.length, 0, c);
    for (const st of c0.strokes) p.state.strokes.push({ ...JSON.parse(JSON.stringify(st)), layer: c.id });
    S.activePaint[p.id] = c.id;
    commit(p, "Pegar capa"); render2(); select({ kind: "paint", id: c.id });
  }
  return true;
}
// una imagen copiada en otro programa: capa de píxeles nueva, centrada en lo que se ve
async function pasteImage(blob) {
  const p = curPage();
  if (!p) return;
  let im;
  try { im = await createImageBitmap(blob); } catch (_) { toast("No se pudo leer la imagen pegada", true); return; }
  const cv = mkCanvas(p.w, p.h), [cx, cy] = scrToImg(vp.clientWidth / 2, vp.clientHeight / 2);
  const x = Math.round(clamp(cx - im.width / 2, Math.min(0, p.w - im.width), Math.max(0, p.w - im.width)));
  const y = Math.round(clamp(cy - im.height / 2, Math.min(0, p.h - im.height), Math.max(0, p.h - im.height)));
  cv.getContext("2d").drawImage(im, x, y);
  const l = { id: "p" + uid(), name: "Imagen pegada", show: true, opacity: 100, kind: "raster", px: "" };
  rsSetFrom(p, l, cv);
  const ap = p.state.paint.indexOf(activePaint(p));
  p.state.paint.splice(ap >= 0 ? ap + 1 : p.state.paint.length, 0, l);
  S.activePaint[p.id] = l.id;
  commit(p, "Pegar imagen"); render2(); select({ kind: "paint", id: l.id });
  status(`Imagen pegada como capa de píxeles (${im.width}×${im.height})`, false, 2500);
}
function pasteTextBox(text) {
  const p = curPage();
  if (!p) return;
  addBubble("none");
  const b = selBubble(p);
  if (!b) return;
  b.text = text.trim();
  commit(p, "Pegar texto"); render2(); buildProps(); buildLayers();
}
const clipTyping = () => {
  const a = document.activeElement;
  return a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || a.isContentEditable);
};
const clipBlocked = () => clipTyping() || !curPage() || [...document.querySelectorAll(".modal")].some((m) => !m.hidden) || !!S.pe;
document.addEventListener("copy", (e) => {
  if (clipBlocked() || (!S.sel && !selActive()) || window.getSelection().toString()) return;
  if (copyLayer(false)) { e.clipboardData.setData("text/plain", CLIP_MARK); e.preventDefault(); }
});
document.addEventListener("cut", (e) => {
  if (clipBlocked() || (!S.sel && !selActive()) || window.getSelection().toString()) return;
  if (copyLayer(true)) { e.clipboardData.setData("text/plain", CLIP_MARK); e.preventDefault(); }
});
document.addEventListener("paste", (e) => {
  if (clipBlocked()) return;
  const dt = e.clipboardData;
  const img = dt && [...dt.items].find((it) => it.kind === "file" && it.type.startsWith("image/"));
  const text = dt ? dt.getData("text/plain") : "";
  if (img && text !== CLIP_MARK) { e.preventDefault(); pasteImage(img.getAsFile()); return; }
  if (layerClip && (text === CLIP_MARK || !text)) { e.preventDefault(); pasteLayer(); return; }
  if (text && text !== CLIP_MARK) { e.preventDefault(); pasteTextBox(text); return; }
});
// clic derecho en el panel de capas
function openLayerCtx(e) {
  const p = curPage();
  if (!p) return;
  closeMenu();
  const k = S.sel && S.sel.kind, isLayer = k === "text" || k === "paint" || k === "group";
  const cs = curSet(p), pset = !!(cs && cs.kind === "paint"), inGrp = !!(cs && !cs.g && cs.items.some((x) => x.grp));
  const items = [
    ["Copiar", "Ctrl+C", () => copyLayer(false), () => isLayer || k === "bg" || selActive()],
    ["Cortar", "Ctrl+X", () => copyLayer(true), () => isLayer || (selActive() && k === "paint")],
    ["Pegar", "Ctrl+V", pasteLayer, () => !!layerClip],
    "-",
    ["Agrupar", "Ctrl+G", groupLayers, () => !!(cs && !cs.g)],
    ["Desagrupar", "Ctrl+Alt+G", ungroupLayers, () => !!(cs && (cs.g || inGrp))],
    ["Sacar del grupo", "", leaveGroup, () => inGrp],
    ["Fusionar en una capa", "", mergeSet, () => pset && (!!cs.g || cs.items.length > 1)],
    ["Fusionar con la capa inferior", "Ctrl+Alt+M", mergeDown, () => k === "paint" && !S.multi],
    ["Nueva capa a partir de lo visible", "", newLayerFromVisible, () => true],
    ["Transformar", "Ctrl+T", transformActive, () => pset],
    "-",
    ["Seleccionar opaco (sustituir)", "", () => selOpaque("replace"), () => !!cs || k === "bg"],
    ["Seleccionar opaco (añadir)", "", () => selOpaque("add"), () => !!cs],
    ["Seleccionar opaco (quitar)", "", () => selOpaque("sub"), () => !!cs && selActive()],
    "-",
    ["Bloquear capa", "", () => toggleLock("lock"), () => !!cs, () => setLocked("lock")],
    ["Bloquear transparencia (α)", "", () => toggleLock("alock"), () => pset, () => setLocked("alock")],
    ["Aislar capa", "Alt+clic", toggleIsolate, () => !!cs || !!isoOpts(p), () => !!isoOpts(p)],
    "-",
    ["Acortar este texto (IA)…", "", () => openShorten([[p, selBubble(p)]]), () => { const b = k === "text" && selBubble(p); return !!(b && b.mode !== "box" && (b.text || "").trim()); }],
    ["Duplicar", "Ctrl+J", duplicateLayer, () => isLayer],
    ["Eliminar", "Supr", deleteLayer, () => isLayer],
  ];
  const pop = $("#menuPop");
  pop.innerHTML = "";
  if (cs) {  // etiquetas de color, como la fila de colores de Krita
    const rowEl = document.createElement("div");
    rowEl.className = "lbl-row";
    LABELS.forEach((c, i) => {
      const b = document.createElement("span");
      b.className = "lbl" + (i ? "" : " none");
      b.title = i ? "Etiqueta de color" : "Sin etiqueta";
      if (i) b.style.background = c; else b.textContent = "✕";
      b.onclick = () => { closeMenu(); setLabel(i); };
      rowEl.appendChild(b);
    });
    pop.appendChild(rowEl);
    pop.insertAdjacentHTML("beforeend", '<div class="sep"></div>');
  }
  fillMenu(pop, items);
  menuOpen = -2;
  pop.hidden = false;
  const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.min(e.clientX, innerWidth - w - 4) + "px";
  pop.style.top = Math.min(e.clientY, innerHeight - h - 4) + "px";
}
$("#layerList").addEventListener("contextmenu", (e) => { e.preventDefault(); if (!e.target.closest(".layer:not(.group)")) openLayerCtx(e); });

// ---------- orden de los textos a traducir (los números sobre la página) ----------
// Solo cuentan los textos a traducir (los que tienen original), no los cuadros de texto puestos a mano.
// El orden es el de la lista de textos de la página: el mismo de «Textos del capítulo» y el que recibe la IA.
const isTr = (b) => !!(b.orig || "").trim() && b.mode !== "box";
const trList = (p) => p.state.bubbles.filter(isTr);
// el número del primer texto de la página, contando el capítulo entero (como «Textos del capítulo»);
// en una página omitida, la numeración es solo de esa página
function trOffset(p) {
  if (p.skip) return 0;
  let n = 0;
  for (const q of S.pages) {
    if (q === p) break;
    if (!q.skip) { normalizeState(q); n += q.state.bubbles.filter(isTr).length; }
  }
  return n;
}
const NUM_R = 12;  // radio del círculo en pantalla
function drawTrNums(p, k) {
  const list = trList(p), off = trOffset(p);
  ox.save();
  ox.setLineDash([]);
  list.forEach((b, i) => {
    const [cx0, cy0] = corners(b)[0], n = String(off + i + 1), r = (n.length > 2 ? NUM_R + 4 : NUM_R) * k;
    ox.globalAlpha = b.show === false ? 0.45 : 1;
    ox.beginPath(); ox.arc(cx0, cy0, r, 0, Math.PI * 2);
    ox.fillStyle = "#f25c4c"; ox.fill();
    ox.lineWidth = 2 * k; ox.strokeStyle = "#fff"; ox.stroke();
    ox.fillStyle = "#fff"; ox.font = `700 ${13 * k}px system-ui, sans-serif`;
    ox.textAlign = "center"; ox.textBaseline = "middle";
    ox.fillText(n, cx0, cy0 + 0.5 * k);
  });
  ox.restore();
}
function trNumAt(p, x, y) {
  const list = trList(p), tol = (NUM_R + (S.coarse ? 8 : 3)) / S.zoom;
  for (let i = list.length - 1; i >= 0; i--) {
    const [cx0, cy0] = corners(list[i])[0];
    if (Math.hypot(x - cx0, y - cy0) <= tol) return list[i];
  }
  return null;
}
function toggleNums() {
  prefs.showNums = !prefs.showNums; savePrefs();
  $("#btnNums").classList.toggle("on", prefs.showNums);
  closeNumEdit();
  drawUI();
  if (prefs.showNums) status("Toca un número para cambiar el orden de ese texto", false, 4000);
}
// mueve el texto al lugar `pos` (desde 0) entre los textos a traducir de la página; los demás se corren.
// Los cuadros de texto puestos a mano se quedan donde estaban en la lista de capas.
function moveTr(p, b, pos) {
  const list = trList(p), i = list.indexOf(b);
  if (i < 0) return false;
  pos = clamp(pos, 0, list.length - 1);
  if (pos === i) return false;
  hist(p);
  list.splice(i, 1); list.splice(pos, 0, b);
  const slots = [];
  p.state.bubbles.forEach((q, j) => { if (isTr(q)) slots.push(j); });
  slots.forEach((j, t) => { p.state.bubbles[j] = list[t]; });
  commit(p, "Orden de los textos");
  render2(); buildLayers(); drawUI();
  return true;
}
let numEdit = null;
function closeNumEdit() { if (numEdit) { const el = numEdit; numEdit = null; el.remove(); } }
function openNumEdit(p, b) {
  closeNumEdit();
  const list = trList(p), off = trOffset(p), cur = off + list.indexOf(b) + 1;
  const [ix, iy] = corners(b)[0], [sx, sy] = imgToScr(ix, iy);
  const el = document.createElement("input");
  el.type = "number"; el.className = "num-edit"; el.min = off + 1; el.max = off + list.length; el.value = cur;
  el.title = `Número de este texto (${off + 1} a ${off + list.length}); Intro para cambiarlo, Esc para dejarlo`;
  el.style.left = Math.round(Math.max(4, Math.min(vp.clientWidth - 70, sx - 32))) + "px";
  el.style.top = Math.round(Math.max(4, Math.min(vp.clientHeight - 40, sy - 18))) + "px";
  vp.appendChild(el);
  numEdit = el;
  let done = false;
  const apply = () => {
    if (done) return; done = true;
    const v = Math.round(+el.value);
    closeNumEdit();
    if (Number.isFinite(v) && v !== cur && moveTr(p, b, v - off - 1)) status(`Texto movido al número ${clamp(v, off + 1, off + list.length)}`, false, 2000);
  };
  el.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); apply(); }
    else if (e.key === "Escape") { done = true; closeNumEdit(); }
  };
  el.onblur = apply;
  el.onpointerdown = (e) => e.stopPropagation();
  setTimeout(() => { el.focus(); el.select(); }, 0);
}

// ---------- Selección (como las herramientas de selección de Krita) ----------
// Una máscara del tamaño de la página: no es una capa ni se guarda. Sirve para copiar/cortar un pedazo de una
// capa (o del fondo, que no se edita: solo se copia) y pegarlo como capa de píxeles nueva, para borrar o
// rellenar lo marcado en una capa de pintura, y para transformar solo lo marcado (Ctrl+T).
S.msel = null;  // {pid, mask, bbox, path, rev}
function askPx(q) {
  const v = Math.round(parseFloat(String(prompt(q, prefs.selPx || 4) || "").replace(",", ".")));
  if (!(v > 0)) return 0;
  prefs.selPx = Math.min(500, v); savePrefs();
  return prefs.selPx;
}
const polyTool = () => S.tool === "read" || S.tool === "select";
const selActive = (p = curPage()) => !!(S.msel && p && S.msel.pid === p.id);
function polyPath(g, pts) {
  g.beginPath();
  pts.forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b)));
  g.closePath();
}
// combina una forma nueva con la selección que había: nueva, añadir, quitar o dejar solo lo común
function selApply(p, draw, op = "replace") {
  const had = selActive(p);
  if (!had && (op === "sub" || op === "inter")) { if (op === "sub") { drawUI(); return; } op = "replace"; }
  const nm = mkCanvas(p.w, p.h), g = nm.getContext("2d");
  if (had && op !== "replace") g.drawImage(S.msel.mask, 0, 0);
  g.globalCompositeOperation = op === "sub" ? "destination-out" : op === "inter" ? "destination-in" : "source-over";
  g.fillStyle = "#fff";
  draw(g);
  selSet(p, nm);
}
let selRev = 0;
function selSet(p, mask) {
  const W = mask.width, H = mask.height, d = mask.getContext("2d").getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    const row = y * W * 4;
    for (let x = 0; x < W; x++) if (d[row + x * 4 + 3] >= 128) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
  }
  if (x1 < 0) { selClear(); return; }
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  // el contorno: los bordes entre píxeles de adentro y de afuera, juntados en tramos rectos
  const inside = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && d[(y * W + x) * 4 + 3] >= 128;
  const path = new Path2D();
  let segs = 0;
  for (let y = y0; y <= y1 + 1; y++) {
    let run = -1;
    for (let x = x0; x <= x1 + 1; x++) {
      const e = x <= x1 && inside(x, y) !== inside(x, y - 1);
      if (e && run < 0) run = x;
      else if (!e && run >= 0) { path.moveTo(run, y); path.lineTo(x, y); run = -1; segs++; }
    }
  }
  for (let x = x0; x <= x1 + 1; x++) {
    let run = -1;
    for (let y = y0; y <= y1 + 1; y++) {
      const e = y <= y1 && inside(x, y) !== inside(x - 1, y);
      if (e && run < 0) run = y;
      else if (!e && run >= 0) { path.moveTo(x, run); path.lineTo(x, y); run = -1; segs++; }
    }
  }
  S.msel = { pid: p.id, mask, bbox: [x0, y0, bw, bh], path: segs > 250000 ? null : path, rev: ++selRev };
  if (!S.msel.path) { const r = new Path2D(); r.rect(x0, y0, bw, bh); S.msel.path = r; }
  status(`Selección: ${bw} × ${bh} px · Ctrl+C copia · Supr borra en la capa · Ctrl+T transforma`, false, 3000);
  if (S.tool === "select") buildToolOptions();
  drawUI();
}
function selClear() {
  if (!S.msel) return;
  S.msel = null;
  if (S.tool === "select") buildToolOptions();
  drawUI();
}
function selAll() {
  const p = curPage();
  if (!p) return;
  selApply(p, (g) => g.fillRect(0, 0, p.w, p.h), "replace");
}
function selInvert() {
  const p = curPage();
  if (!p) return;
  if (!selActive(p)) { selAll(); return; }
  const m = S.msel.mask;
  selApply(p, (g) => { g.globalCompositeOperation = "copy"; g.fillRect(0, 0, p.w, p.h); g.globalCompositeOperation = "destination-out"; g.drawImage(m, 0, 0); }, "replace");
}
function drawSelOutline(k) {
  ox.save();
  ox.lineWidth = 1.2 * k;
  ox.setLineDash([]); ox.strokeStyle = "#000"; ox.stroke(S.msel.path);
  ox.setLineDash([4 * k, 4 * k]); ox.strokeStyle = "#fff"; ox.stroke(S.msel.path);
  ox.restore();
}
// de dónde salen los píxeles: la capa de pintura elegida, o si no, el fondo (la página original); o todo lo que se ve
function selSource(p, visible = false) {
  if (visible || (prefs.selSrc || "layer") === "visible") return { cv: visibleCanvas(p), name: "lo que se ve" };
  if (S.sel && S.sel.kind === "paint") {
    const l = p.state.paint.find((x) => x.id === S.sel.id);
    if (l) {
      if (isRaster(l)) { const c = rasterCanvas(p, l); return c ? { cv: c, l, name: l.name || "la capa" } : null; }
      const c = mkCanvas(p.w, p.h), g = c.getContext("2d"), base = imgNow(p.url);
      for (const s of p.state.strokes.filter((q) => q.layer === l.id)) if (drawStroke(g, s, base, p) === false) return null;
      return { cv: c, l, name: l.name || "la capa" };
    }
  }
  const im = imgNow(p.url);
  if (!im) return null;
  const c = mkCanvas(p.w, p.h);
  c.getContext("2d").drawImage(im, 0, 0, p.w, p.h);
  return { cv: c, name: "el fondo" };
}
function copySelection(p, cut, visible = false) {
  const src = selSource(p, visible);
  if (!src) { toast("Todavía se está cargando: prueba de nuevo en un momento", true); return false; }
  const cv = mkCanvas(p.w, p.h), g = cv.getContext("2d");
  g.drawImage(src.cv, 0, 0); g.globalCompositeOperation = "destination-in"; g.drawImage(S.msel.mask, 0, 0);
  layerClip = { kind: "paint", l: { id: "", name: "Selección copiada", show: true, opacity: 100, kind: "raster", px: "" }, strokes: [], canvas: cv, page: p.id };
  if (cut && src.l) { selErase(true); status(`Cortaste lo seleccionado de ${src.name}: pégalo con Ctrl+V`, false, 3000); }
  else status(`Copiaste lo seleccionado de ${src.name}${cut ? " (el fondo no se corta, solo se copia)" : ""}: pégalo con Ctrl+V como capa nueva`, false, 3500);
  return true;
}
// Ctrl+Alt+C: copiar lo que se ve (todas las capas juntas, con los textos), como «copiar fusionado» de Krita;
// sin selección, la página entera
function copyVisible() {
  const p = curPage();
  if (!p) return;
  if (selActive(p)) { copySelection(p, false, true); return; }
  const cv = visibleCanvas(p);
  layerClip = { kind: "paint", l: { id: "", name: "Copia de lo que se ve", show: true, opacity: 100, kind: "raster", px: "" }, strokes: [], canvas: cv, page: p.id };
  status("Copiaste la página tal como se ve: pégala con Ctrl+V como capa nueva", false, 3000);
}
// agrandar (px > 0) o achicar (px < 0) la selección, midiendo la distancia de verdad (no a saltos de un píxel)
function selGrow(px) {
  const p = curPage();
  if (!selActive(p) || !px) return;
  const M = S.msel.mask, W = M.width, H = M.height, r = Math.abs(px), grow = px > 0;
  const [bx, by, bw, bh] = S.msel.bbox;
  // zona de trabajo: lo marcado más el borde (al achicar alcanza con lo marcado y un píxel de afuera)
  const x0 = Math.max(0, bx - r - 1), y0 = Math.max(0, by - r - 1), x1 = Math.min(W, bx + bw + r + 1), y1 = Math.min(H, by + bh + r + 1);
  const w = x1 - x0, h = y1 - y0, a = M.getContext("2d").getImageData(x0, y0, w, h).data;
  const INF = 1e9, d = new Float32Array(w * h);
  // distancia al píxel «fuente» más cercano: al agrandar, los de adentro; al achicar, los de afuera
  for (let i = 0; i < w * h; i++) d[i] = (a[i * 4 + 3] >= 128) === grow ? 0 : INF;
  if (!grow) {  // lo que queda fuera de la página también cuenta como afuera
    for (let x = 0; x < w; x++) { if (y0 === 0) d[x] = Math.min(d[x], 1); if (y1 === H) d[(h - 1) * w + x] = Math.min(d[(h - 1) * w + x], 1); }
    for (let y = 0; y < h; y++) { if (x0 === 0) d[y * w] = Math.min(d[y * w], 1); if (x1 === W) d[y * w + w - 1] = Math.min(d[y * w + w - 1], 1); }
  }
  const D = Math.SQRT2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    let v = d[i];
    if (x > 0 && d[i - 1] + 1 < v) v = d[i - 1] + 1;
    if (y > 0) {
      if (d[i - w] + 1 < v) v = d[i - w] + 1;
      if (x > 0 && d[i - w - 1] + D < v) v = d[i - w - 1] + D;
      if (x < w - 1 && d[i - w + 1] + D < v) v = d[i - w + 1] + D;
    }
    d[i] = v;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x;
    let v = d[i];
    if (x < w - 1 && d[i + 1] + 1 < v) v = d[i + 1] + 1;
    if (y < h - 1) {
      if (d[i + w] + 1 < v) v = d[i + w] + 1;
      if (x < w - 1 && d[i + w + 1] + D < v) v = d[i + w + 1] + D;
      if (x > 0 && d[i + w - 1] + D < v) v = d[i + w - 1] + D;
    }
    d[i] = v;
  }
  const out = new ImageData(w, h), o = out.data;
  for (let i = 0; i < w * h; i++) {
    const inside = grow ? d[i] <= r : d[i] > r;
    if (inside) o[i * 4 + 3] = 255;
  }
  const nm = mkCanvas(W, H), g = nm.getContext("2d");
  g.drawImage(M, 0, 0);
  g.clearRect(x0, y0, w, h);
  g.putImageData(out, x0, y0);
  selSet(p, nm);
  status(`Selección ${grow ? "agrandada" : "achicada"} ${r} px`, false, 2000);
}
// suavizar el borde: lo marcado se difumina (al copiar o pintar, el borde queda suave)
function selFeather(px) {
  const p = curPage();
  if (!selActive(p) || px <= 0) return;
  const M = S.msel.mask, nm = mkCanvas(M.width, M.height), g = nm.getContext("2d");
  g.filter = `blur(${px / 2}px)`;
  g.drawImage(M, 0, 0);
  g.filter = "none";
  selSet(p, nm);
  status(`Borde suavizado ${px} px`, false, 2000);
}
// la capa de pintura a cambiar con la selección (si es de trazos, se pasa a píxeles avisando antes)
async function selTarget(p, what) {
  if (!S.sel || S.sel.kind !== "paint") { toast(`Para ${what}, elige una capa de pintura (el fondo y los textos no se cambian así)`); return null; }
  const l = p.state.paint.find((x) => x.id === S.sel.id);
  if (!l) return null;
  if (l.lock) { toast(`La capa «${l.name}» está bloqueada (🔒)`, true); return null; }
  if (!isRaster(l)) {
    if (!confirm(`Para ${what}, esta capa de trazos se convierte en capa de píxeles (se puede deshacer). ¿Seguir?`)) return null;
    await rasterizeLayer(p, l);
    if (!isRaster(l)) return null;
  }
  return rasterCanvas(p, l) ? l : null;
}
async function selErase(quiet = false) {
  const p = curPage();
  if (!selActive(p)) return;
  const m = S.msel.mask, l = await selTarget(p, "borrar lo seleccionado");
  if (!l) return;
  if (rsApply(p, l, S.msel.bbox, (g) => { g.globalCompositeOperation = "destination-out"; g.drawImage(m, 0, 0); })) {
    commit(p, "Borrar selección"); render2(); buildLayers();
    if (!quiet) status("Borraste lo seleccionado en la capa", false, 2000);
  }
}
async function selFill() {
  const p = curPage();
  if (!selActive(p)) return;
  const m = S.msel.mask, l = await selTarget(p, "rellenar lo seleccionado");
  if (!l) return;
  const t = mkCanvas(m.width, m.height), tg = t.getContext("2d");
  tg.drawImage(m, 0, 0); tg.globalCompositeOperation = "source-in"; tg.fillStyle = prefs.fg; tg.fillRect(0, 0, t.width, t.height);
  if (rsApply(p, l, S.msel.bbox, (g) => g.drawImage(t, 0, 0))) { commit(p, "Rellenar selección"); render2(); buildLayers(); }
}
// varita: lo de un color parecido al del clic (pegado a él, o en toda la página)
function selWand(p, x, y, op) {
  const src = selSource(p);
  if (!src) { toast("Todavía se está cargando: prueba de nuevo en un momento", true); return; }
  const W = p.w, H = p.h;
  x = Math.floor(x); y = Math.floor(y);
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  let c = src.cv;
  if (c.width !== W || c.height !== H) { const t = mkCanvas(W, H); t.getContext("2d").drawImage(c, 0, 0, W, H); c = t; }
  const d = c.getContext("2d").getImageData(0, 0, W, H).data;
  const tol = prefs.selTol ?? 40, i0 = (y * W + x) * 4;
  const r0 = d[i0], g0 = d[i0 + 1], b0 = d[i0 + 2], a0 = d[i0 + 3];
  const near = (i) => Math.max(Math.abs(d[i] - r0), Math.abs(d[i + 1] - g0), Math.abs(d[i + 2] - b0), Math.abs(d[i + 3] - a0)) <= tol;
  const out = new ImageData(W, H), o = out.data;
  if (prefs.selCont === false) {
    for (let i = 0; i < W * H; i++) if (near(i * 4)) o[i * 4 + 3] = 255;
  } else {
    const seen = new Uint8Array(W * H), st = new Int32Array(W * H);
    let n = 0;
    st[n++] = y * W + x; seen[y * W + x] = 1;
    while (n) {
      const q = st[--n], qx = q % W;
      o[q * 4 + 3] = 255;
      let v;
      if (qx > 0 && !seen[v = q - 1]) { seen[v] = 1; if (near(v * 4)) st[n++] = v; }
      if (qx < W - 1 && !seen[v = q + 1]) { seen[v] = 1; if (near(v * 4)) st[n++] = v; }
      if (q >= W && !seen[v = q - W]) { seen[v] = 1; if (near(v * 4)) st[n++] = v; }
      if (q < W * (H - 1) && !seen[v = q + W]) { seen[v] = 1; if (near(v * 4)) st[n++] = v; }
    }
  }
  const t = mkCanvas(W, H);
  t.getContext("2d").putImageData(out, 0, 0);
  selApply(p, (g) => g.drawImage(t, 0, 0), op);
}

// ---------- Transformar una capa de píxeles (como Ctrl+T en Krita): mover, escalar y girar ----------
// Arrastrar adentro: mover · tiradores: escalar (esquinas sin deformar; Mayús: libre) · afuera o el círculo de
// arriba: girar (Mayús: de 15° en 15°). Intro o «Aplicar» lo deja; Esc o «Cancelar» lo deshace.
// desde el botón: la capa de pintura elegida, o la activa si hay otra cosa elegida
function transformActive() {
  const p = curPage();
  if (!p) return;
  if (selActive(p) && S.sel && S.sel.kind === "bg") {
    toast("El fondo no se puede transformar: copia la selección (Ctrl+C), pégala (Ctrl+V) como capa nueva y transforma esa");
    return;
  }
  const c = curSet(p);
  if (c && c.kind === "text") { toast("Los textos se mueven con la herramienta Mover (un grupo de textos se arrastra entero) o con las flechas"); return; }
  if (!c) select({ kind: "paint", id: activePaint(p).id });
  startTransform();
}
async function startTransform() {
  const p = curPage();
  if (!p || S.pe || S.tf) return;
  const cs = curSet(p);
  if (!cs || cs.kind !== "paint" || !cs.items.length) return;
  const ls = cs.items;
  const lk = ls.find((l) => l.lock);
  if (lk) { toast(`La capa «${lk.name}» está bloqueada (🔒): quita el candado para transformarla`, true); return; }
  const strokeLs = ls.filter((l) => !isRaster(l));
  if (strokeLs.length) {
    const what = strokeLs.length === 1 ? `la capa de trazos «${strokeLs[0].name}» se convierte` : `las ${strokeLs.length} capas de trazos se convierten`;
    if (!confirm(`Para transformar, ${what} en capa de píxeles (se puede deshacer). ¿Seguir?`)) return;
    for (const l of strokeLs) await rasterizeLayer(p, l);
    if (strokeLs.some((l) => !isRaster(l))) return;
  }
  const cvs = ls.map((l) => rasterCanvas(p, l));
  if (cvs.some((cv) => !cv)) { toast("La capa todavía se está cargando: prueba de nuevo en un momento", true); return; }
  // con una selección: solo se transforma lo que quedó adentro (el resto de la capa no se mueve)
  const msk = selActive(p) ? S.msel.mask : null;
  const W = cvs[0].width, H = cvs[0].height;
  const parts = cvs.map((cv) => {
    if (!msk) return cv;
    const part = mkCanvas(cv.width, cv.height), pg = part.getContext("2d");
    pg.drawImage(cv, 0, 0); pg.globalCompositeOperation = "destination-in"; pg.drawImage(msk, 0, 0);
    return part;
  });
  // el rectángulo con algo pintado (de todas las capas juntas)
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (const part of parts) {
    const d = part.getContext("2d").getImageData(0, 0, W, H).data;
    for (let y = 0; y < H; y++) {
      const row = y * W * 4;
      for (let x = 0; x < W; x++) if (d[row + x * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  if (x1 < 0) { toast(msk ? "No hay nada pintado dentro de la selección" : ls.length > 1 ? "Esas capas están vacías: no hay nada que transformar" : "La capa está vacía: no hay nada que transformar"); return; }
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const items = ls.map((l, i) => {
    const cv = cvs[i], src = mkCanvas(bw, bh);
    src.getContext("2d").drawImage(parts[i], x0, y0, bw, bh, 0, 0, bw, bh);
    const snap = mkCanvas(W, H);
    snap.getContext("2d").drawImage(cv, 0, 0);
    let rest = null;
    if (msk) {
      rest = mkCanvas(W, H);
      const rg = rest.getContext("2d");
      rg.drawImage(cv, 0, 0); rg.globalCompositeOperation = "destination-out"; rg.drawImage(msk, 0, 0);
    }
    return { l, cv, src, snap, rest };
  });
  let msrc = null;
  if (msk) { msrc = mkCanvas(bw, bh); msrc.getContext("2d").drawImage(msk, x0, y0, bw, bh, 0, 0, bw, bh); }
  S.tf = { p, items, src: items[0].src, mask: msk, msrc, bbox: [x0, y0, bw, bh], cx: x0 + bw / 2, cy: y0 + bh / 2, w: bw, h: bh, rot: 0, hover: null };
  showTfBar(); tfPreview();
  status("Arrastra adentro para mover · tiradores para escalar · afuera para girar · Intro aplica, Esc cancela", false, 7000);
}
function tfDraw(g, T, src = T.src) {
  g.save();
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
  g.translate(T.cx, T.cy); g.rotate(T.rot); g.scale(T.w / src.width, T.h / src.height);
  g.drawImage(src, -src.width / 2, -src.height / 2);
  g.restore();
}
let tfRaf = 0;
function tfPreview() {
  const T = S.tf;
  if (!T) return;
  for (const it of T.items) {
    const g = it.cv.getContext("2d");
    if (it.rest) { g.save(); g.globalCompositeOperation = "copy"; g.drawImage(it.rest, 0, 0); g.restore(); }
    else g.clearRect(0, 0, it.cv.width, it.cv.height);
    tfDraw(g, T, it.src);
  }
  if (!tfRaf) tfRaf = requestAnimationFrame(() => { tfRaf = 0; render2(); drawUI(); });
  const bar = $("#tfInfo");
  if (bar) bar.textContent = `${Math.round(T.w)} × ${Math.round(T.h)} px · ${Math.round(T.w / T.src.width * 100)} % · ${Math.round(T.rot * 180 / Math.PI)}°`;
}
const tfLocal = (T, x, y) => rotPt(x, y, T.cx, T.cy, -T.rot).map((v, i) => v - (i ? T.cy : T.cx));
const tfWorld = (T, lx, ly) => rotPt(T.cx + lx, T.cy + ly, T.cx, T.cy, T.rot);
function tfHit(T, x, y) {
  const [lx, ly] = tfLocal(T, x, y), hw = T.w / 2, hh = T.h / 2, tol = (S.coarse ? 16 : 9) / S.zoom;
  if (Math.hypot(lx, ly + hh + 26 / S.zoom) <= tol) return { rot: true };
  for (const sx of [-1, 0, 1]) for (const sy of [-1, 0, 1]) {
    if (!sx && !sy) continue;
    if (Math.abs(lx - sx * hw) <= tol && Math.abs(ly - sy * hh) <= tol) return { sx, sy };
  }
  if (Math.abs(lx) <= hw && Math.abs(ly) <= hh) return { move: true };
  return { rot: true };
}
function tfHover(x, y) {
  const T = S.tf, h = tfHit(T, x, y);
  vp.style.cursor = h.move ? "move" : h.rot ? "alias" : (h.sx * h.sy > 0 ? "nwse" : h.sx * h.sy < 0 ? "nesw" : h.sx ? "ew" : "ns") + "-resize";
  if (!h.sx && !h.move) vp.style.cursor = "alias";
}
function tfDown(x, y, e) {
  const T = S.tf, h = tfHit(T, x, y);
  drag = { tf: true, h, x, y, cx: T.cx, cy: T.cy, w: T.w, h0: T.h, rot: T.rot, a0: Math.atan2(y - T.cy, x - T.cx) };
}
function tfMove(x, y, e) {
  const T = S.tf, d = drag, h = d.h;
  if (h.move) { T.cx = d.cx + x - d.x; T.cy = d.cy + y - d.y; }
  else if (h.rot) {
    let a = d.rot + Math.atan2(y - d.cy, x - d.cx) - d.a0;
    if (e.shiftKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
    T.rot = a;
  } else {
    // en el sistema de la capa al empezar: el lado o la esquina opuesta queda fija
    const [lx, ly] = rotPt(x, y, d.cx, d.cy, -d.rot).map((v, i) => v - (i ? d.cy : d.cx));
    const ax = -h.sx * d.w / 2, ay = -h.sy * d.h0 / 2;
    let ew = h.sx ? Math.max(2, (lx - ax) * h.sx) : d.w, eh = h.sy ? Math.max(2, (ly - ay) * h.sy) : d.h0;
    if (h.sx && h.sy && !e.shiftKey) { const k = Math.max(ew / d.w, eh / d.h0); ew = d.w * k; eh = d.h0 * k; }  // esquina: sin deformar
    const clx = h.sx ? ax + h.sx * ew / 2 : 0, cly = h.sy ? ay + h.sy * eh / 2 : 0;
    const [wx, wy] = rotPt(d.cx + clx, d.cy + cly, d.cx, d.cy, d.rot);
    T.cx = wx; T.cy = wy; T.w = ew; T.h = eh;
  }
  tfPreview();
}
function drawTfUI(k) {
  const T = S.tf, hw = T.w / 2, hh = T.h / 2;
  const pt = (lx, ly) => tfWorld(T, lx, ly);
  ox.save();
  ox.setLineDash([]);
  ox.beginPath();
  [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].forEach(([a, b], i) => { const [X, Y] = pt(a, b); i ? ox.lineTo(X, Y) : ox.moveTo(X, Y); });
  ox.closePath();
  ox.lineWidth = 2.5 * k; ox.strokeStyle = "rgba(0,0,0,.5)"; ox.stroke();
  ox.lineWidth = 1.2 * k; ox.strokeStyle = "#3b8cff"; ox.stroke();
  const [tx, ty] = pt(0, -hh), [rx, ry] = pt(0, -hh - 26 * k);
  ox.beginPath(); ox.moveTo(tx, ty); ox.lineTo(rx, ry); ox.stroke();
  ox.beginPath(); ox.arc(rx, ry, 5 * k, 0, Math.PI * 2); ox.fillStyle = "#fff"; ox.fill(); ox.stroke();
  const s = 4.5 * k;
  for (const sx of [-1, 0, 1]) for (const sy of [-1, 0, 1]) {
    if (!sx && !sy) continue;
    const [X, Y] = pt(sx * hw, sy * hh);
    ox.fillStyle = "#fff"; ox.fillRect(X - s, Y - s, 2 * s, 2 * s); ox.strokeRect(X - s, Y - s, 2 * s, 2 * s);
  }
  ox.restore();
}
function showTfBar() {
  let bar = $("#tfBar");
  if (!bar) { bar = document.createElement("div"); bar.id = "tfBar"; bar.className = "pe-bar"; vp.appendChild(bar); }
  bar.innerHTML = `<b>Transformar</b><span id="tfInfo"></span>
    <button id="tfReset" title="Vuelve al tamaño y posición de antes">Restablecer</button>
    <button id="tfOk" class="primary">Aplicar</button><button id="tfCancel">Cancelar</button>`;
  bar.onpointerdown = (e) => e.stopPropagation();
  $("#tfReset").onclick = () => { const T = S.tf, [x0, y0, bw, bh] = T.bbox; Object.assign(T, { cx: x0 + bw / 2, cy: y0 + bh / 2, w: bw, h: bh, rot: 0 }); tfPreview(); };
  $("#tfOk").onclick = () => endTransform(true);
  $("#tfCancel").onclick = () => endTransform(false);
}
function endTransform(apply) {
  const T = S.tf;
  if (!T) return;
  S.tf = null;
  const bar = $("#tfBar");
  if (bar) bar.remove();
  // el lienzo vuelve a como estaba; si se aplica, el cambio se hace como un paso (se puede deshacer)
  for (const it of T.items) {
    const g = it.cv.getContext("2d");
    g.save(); g.globalCompositeOperation = "copy"; g.drawImage(it.snap, 0, 0); g.restore();
  }
  const [x0, y0, bw, bh] = T.bbox;
  const moved = Math.abs(T.cx - (x0 + bw / 2)) > 0.01 || Math.abs(T.cy - (y0 + bh / 2)) > 0.01 || Math.abs(T.w - bw) > 0.01 || Math.abs(T.h - bh) > 0.01 || Math.abs(T.rot) > 1e-4;
  if (apply && moved) {
    const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => tfWorld(T, a * T.w / 2, b * T.h / 2));
    const nx0 = Math.min(...cs.map((q) => q[0])) - 2, ny0 = Math.min(...cs.map((q) => q[1])) - 2;
    const nx1 = Math.max(...cs.map((q) => q[0])) + 2, ny1 = Math.max(...cs.map((q) => q[1])) + 2;
    const rx0 = Math.min(x0, nx0), ry0 = Math.min(y0, ny0), rx1 = Math.max(x0 + bw, nx1), ry1 = Math.max(y0 + bh, ny1);
    let ok = true;
    for (const it of T.items) {
      ok = rsApply(T.p, it.l, [rx0, ry0, rx1 - rx0, ry1 - ry0], (gg) => {
        if (T.mask) { gg.globalCompositeOperation = "destination-out"; gg.drawImage(T.mask, 0, 0); gg.globalCompositeOperation = "source-over"; }
        else gg.clearRect(x0, y0, bw, bh);
        tfDraw(gg, T, it.src);
      }) && ok;
    }
    if (ok) {
      // la selección se va con lo que se movió
      if (T.mask && selActive(T.p)) {
        const nm = mkCanvas(T.mask.width, T.mask.height);
        tfDraw(nm.getContext("2d"), T, T.msrc);
        selSet(T.p, nm);
      }
      commit(T.p, T.mask ? "Transformar selección" : T.items.length > 1 ? "Transformar grupo" : "Transformar capa"); status("Transformación aplicada", false, 2000);
    }
    else toast("No se pudo aplicar la transformación", true);
  }
  updateCursor(); render2(); drawUI(); buildLayers();
}

// ---------- «Editar borrado»: retocar a mano lo que borró el programa en un texto ----------
// La goma quita partes del borrado (vuelve a verse el original de la página); «Devolver» recupera el borrado
// que hizo el programa. Se edita una copia; al terminar se guarda como imagen nueva (se puede deshacer).
function startPatchEdit(p, b) {
  if (S.pe) endPatchEdit(false);
  const pats = bPatches(b), ims = pats.map((q) => imgNow(q.url));
  if (!pats.length || ims.some((im) => !im)) { toast("El borrado todavía se está cargando: prueba de nuevo en un momento", true); return; }
  // los borrados del programa (los de la primera vez): de ahí sale lo que devuelve «Devolver»
  const orig = b.patchOrig || pats;
  const all = [...pats, ...orig];
  const x0 = Math.min(...all.map((q) => q.x)), y0 = Math.min(...all.map((q) => q.y));
  const x1 = Math.max(...all.map((q) => q.x + q.w)), y1 = Math.max(...all.map((q) => q.y + q.h));
  const w = Math.max(1, Math.round(x1 - x0)), h = Math.max(1, Math.round(y1 - y0));
  const cv = mkCanvas(w, h), g = cv.getContext("2d");
  pats.forEach((q, i) => g.drawImage(ims[i], q.x - x0, q.y - y0, q.w, q.h));
  const src = mkCanvas(w, h), sg = src.getContext("2d");
  let srcOk = true;
  for (const q of orig) { const im = imgNow(q.url); if (im) sg.drawImage(im, q.x - x0, q.y - y0, q.w, q.h); else srcOk = false; }
  if (!srcOk) { sg.clearRect(0, 0, w, h); sg.drawImage(cv, 0, 0); }
  hist(p);
  const key = `pe:${b.id}:${Date.now()}`;
  imgCache.set(key, { img: cv });
  b._pe = { patch: b.patch, xpatch: b.xpatch };
  b.patch = { x: x0, y: y0, w, h, url: key }; delete b.xpatch;
  S.pe = { p, b, x: x0, y: y0, w, h, cv, src, key, orig, mode: "erase", dirty: false, undo: [], redo: [] };
  showPeBar();
  updateCursor(); render2(); drawUI();
  status("Goma: quita partes del borrado · Devolver: lo recupera · Intro o «Listo» para guardar, Esc para cancelar", false, 7000);
}
let peRaf = 0;
// un trazo entero se arma con su propia máscara: así los pedazos del trazo no dejan bordes ni círculos
// (cada pedazo suave encima del otro dejaba anillos a medio borrar)
function peStrokeStart() {
  const pe = S.pe;
  const base = mkCanvas(pe.w, pe.h);
  base.getContext("2d").drawImage(pe.cv, 0, 0);
  pe.base = base;
  pe.undo.push(base); if (pe.undo.length > 40) pe.undo.shift();
  pe.redo = [];
  pe.smask = pe.smask || mkCanvas(pe.w, pe.h);
  pe.smask.getContext("2d").clearRect(0, 0, pe.w, pe.h);
}
function peStroke(ax, ay, bx, by) {
  const pe = S.pe;
  if (!pe || !pe.base) return;
  const r = (prefs.peSize || 24) / 2 * (pe.k || 1), mg = pe.smask.getContext("2d");
  const A = pe.map ? pe.map(ax, ay) : [ax - pe.x, ay - pe.y], Z = pe.map ? pe.map(bx, by) : [bx - pe.x, by - pe.y];
  mg.lineCap = "round"; mg.lineJoin = "round"; mg.lineWidth = r * 2; mg.strokeStyle = "#000";
  mg.beginPath(); mg.moveTo(A[0], A[1]); mg.lineTo(Z[0], Z[1]); mg.stroke();
  if (pe.kind === "mask") {  // máscara del texto: «Ocultar» suma lo pintado, «Mostrar» lo quita
    const g = pe.cv.getContext("2d");
    g.save();
    g.globalCompositeOperation = "copy"; g.drawImage(pe.base, 0, 0);
    g.globalCompositeOperation = pe.mode === "hide" ? "source-over" : "destination-out"; g.drawImage(pe.smask, 0, 0);
    g.restore();
    pe.dirty = true;
    if (!peRaf) peRaf = requestAnimationFrame(() => { peRaf = 0; render2(); });
    return;
  }
  // resultado = lo de antes del trazo, y donde pasó el trazo: nada (goma) o el borrado del programa (devolver)
  const g = pe.cv.getContext("2d");
  g.save();
  g.globalCompositeOperation = "copy"; g.drawImage(pe.base, 0, 0);
  g.globalCompositeOperation = "destination-out"; g.drawImage(pe.smask, 0, 0);
  if (pe.mode === "restore") {
    const t = pe.mtmp || (pe.mtmp = mkCanvas(pe.w, pe.h)), tg = t.getContext("2d");
    tg.globalCompositeOperation = "copy"; tg.drawImage(pe.src, 0, 0);
    tg.globalCompositeOperation = "destination-in"; tg.drawImage(pe.smask, 0, 0);
    g.globalCompositeOperation = "lighter"; g.drawImage(t, 0, 0);  // mezcla exacta en el borde suave del pincel
  }
  g.restore();
  pe.dirty = true;
  if (!peRaf) peRaf = requestAnimationFrame(() => { peRaf = 0; render2(); });
}
// Ctrl+Z / Ctrl+Mayús+Z mientras se edita el borrado: trazo por trazo
function peUndo(redo) {
  const pe = S.pe, from = redo ? pe.redo : pe.undo, to = redo ? pe.undo : pe.redo;
  if (!from.length) { status(redo ? "Nada que rehacer en este borrado" : "Ya está como al empezar a editar", false, 1500); return; }
  const cur = mkCanvas(pe.w, pe.h);
  cur.getContext("2d").drawImage(pe.cv, 0, 0);
  to.push(cur);
  const g = pe.cv.getContext("2d");
  g.save(); g.globalCompositeOperation = "copy"; g.drawImage(from.pop(), 0, 0); g.restore();
  pe.dirty = true;
  render2(); drawUI();
}
const PE_MAX = 400;
function setPeSize(v) {
  v = clamp(Math.round(v), 1, PE_MAX);
  if (v === prefs.peSize) return;
  prefs.peSize = v; savePrefs();
  const r = $("#peSize"), t = $("#peSizeV");
  if (r) r.value = v;
  if (t) t.textContent = v;
}
function drawPeUI(k) {
  const pe = S.pe;
  ox.save();
  ox.setLineDash([5 * k, 4 * k]); ox.lineWidth = k; ox.strokeStyle = "#f2a33c";
  if (pe.kind === "mask") {  // la zona que cubre la máscara: la caja y su margen
    const c = corners({ ...pe.b, box: maskRect(pe.b) });
    ox.beginPath(); c.forEach(([a, bb], i) => (i ? ox.lineTo(a, bb) : ox.moveTo(a, bb))); ox.closePath(); ox.stroke();
  } else ox.strokeRect(pe.x, pe.y, pe.w, pe.h);
  ox.setLineDash([]);
  if (S.mouse) {
    const r = (prefs.peSize || 24) / 2;
    ox.beginPath(); ox.arc(S.mouse[0], S.mouse[1], r, 0, Math.PI * 2);
    ox.lineWidth = 2.5 * k; ox.strokeStyle = "rgba(0,0,0,.6)"; ox.stroke();
    ox.lineWidth = k; ox.strokeStyle = pe.mode === "erase" || pe.mode === "hide" ? "#fff" : "#7fd47f"; ox.stroke();
  }
  ox.restore();
}
function showPeBar() {
  let bar = $("#peBar");
  if (!bar) { bar = document.createElement("div"); bar.id = "peBar"; bar.className = "pe-bar"; vp.appendChild(bar); }
  const pe = S.pe;
  bar.innerHTML = (pe.kind === "mask" ? `<b>Máscara del texto</b>
    <button data-m="hide" class="${pe.mode === "hide" ? "on" : ""}" title="Oculta tu texto donde pintes (la imagen no se toca)">Ocultar</button>
    <button data-m="show" class="${pe.mode === "show" ? "on" : ""}" title="Vuelve a mostrar el texto donde pintes">Mostrar</button>` : `<b>Editar borrado</b>
    <button data-m="erase" class="${pe.mode === "erase" ? "on" : ""}" title="Quita el borrado: vuelve a verse el original">Goma</button>
    <button data-m="restore" class="${pe.mode === "restore" ? "on" : ""}" title="Devuelve el borrado que hizo el programa">Devolver</button>`) + `
    <label title="También: Mayús + arrastrar sobre la página, o las teclas [ y ]">Tamaño <input type="range" id="peSize" min="1" max="${PE_MAX}" value="${prefs.peSize || 24}"> <span id="peSizeV">${prefs.peSize || 24}</span> px</label>
    <button id="peUndo" title="Deshacer el último trazo (Ctrl+Z)">↶</button><button id="peRedo" title="Rehacer (Ctrl+Mayús+Z)">↷</button>
    <button id="peOk" class="primary">Listo</button><button id="peCancel">Cancelar</button>`;
  bar.onpointerdown = (e) => e.stopPropagation();
  bar.querySelectorAll("[data-m]").forEach((bt) => (bt.onclick = () => { pe.mode = bt.dataset.m; showPeBar(); drawUI(); }));
  $("#peSize").oninput = (e) => setPeSize(+e.target.value);
  $("#peUndo").onclick = () => peUndo(false);
  $("#peRedo").onclick = () => peUndo(true);
  $("#peOk").onclick = () => endPatchEdit(true);
  $("#peCancel").onclick = () => endPatchEdit(false);
}
async function endPatchEdit(save) {
  const pe = S.pe;
  if (pe && pe.kind === "mask") return endMaskEdit(save);
  if (!pe || pe.saving) return;
  const { p, b } = pe;
  let r = null;
  if (save && pe.dirty) {
    // primero se sube; si falla, se sigue editando (no se pierde lo hecho)
    pe.saving = true;
    try {
      status("Guardando el borrado…", true);
      const blob = await new Promise((res) => pe.cv.toBlob(res, "image/png"));
      const fd = new FormData();
      fd.append("bid", b.id); fd.append("x", Math.round(pe.x)); fd.append("y", Math.round(pe.y));
      fd.append("file", blob, "borrado.png");
      r = await api(`/api/pages/${p.id}/patch_image`, { method: "POST", body: fd });
      await loadImg(r.url);
    } catch (e) {
      pe.saving = false;
      const nf = /not found/i.test(e.message);
      toast(nf ? "No se pudo guardar el borrado: el servidor no tiene esta función todavía. Reinícialo y pulsa «Listo» otra vez (lo editado no se pierde)."
        : "No se pudo guardar el borrado: " + e.message, true);
      status("");
      return;
    }
  }
  S.pe = null;
  const bar = $("#peBar");
  if (bar) bar.remove();
  Object.assign(b, b._pe); delete b._pe;
  if (!b.xpatch) delete b.xpatch;
  imgCache.delete(pe.key);
  updateCursor();
  if (r) {
    if (!b.patchOrig) b.patchOrig = pe.orig;  // para que «Devolver» siga recuperando lo que hizo el programa
    b.patch = r; delete b.xpatch;
    commit(p, "Editar borrado");
    status("Borrado guardado", false, 2000);
    buildProps();
  }
  render2(); drawUI();
}

// ---------- máscara del texto: pintar sobre un texto para ocultar partes (sin tocar la imagen) ----------
// Usa la misma barra, pincel, tamaño ([ ]), deshacer e Intro/Esc que «Editar borrado». La máscara cubre la caja
// del texto y se mueve, gira y estira con ella.
let teGhost = null;  // el texto cuya máscara se está pintando: lo oculto se ve tenue (render.js)
function startMaskEdit(p, b) {
  if (S.pe) endPatchEdit(false);
  const [, , bw, bh] = b.box;
  // margen alrededor de la caja: el contorno de las letras (y lo que se salga) también se puede ocultar
  const p0 = (b.tmask && b.tmask.pad) || 0;
  const pad = Math.max(p0, Math.round(Math.max(48, 0.3 * Math.max(bw, bh), (b._auto || b.size || 30) * 1.2)));
  const W0 = bw + 2 * pad, H0 = bh + 2 * pad;
  const k = Math.min(1, 2048 / Math.max(W0, H0, 1));
  const w = Math.max(1, Math.round(W0 * k)), h = Math.max(1, Math.round(H0 * k));
  const cv = mkCanvas(w, h);
  if (b.tmask && b.tmask.url) {
    const im = imgNow(b.tmask.url);
    if (!im) { loadImg(b.tmask.url).catch(() => {}); toast("La máscara todavía se está cargando: prueba de nuevo en un momento", true); return; }
    const o = (pad - p0) * k;  // la de antes cubría menos margen: va en su lugar dentro de la nueva
    cv.getContext("2d").drawImage(im, o, o, (bw + 2 * p0) * k, (bh + 2 * p0) * k);
  }
  hist(p);
  const key = `tm:${b.id}:${Date.now()}`;
  imgCache.set(key, { img: cv });
  b._tm = b.tmask ? { ...b.tmask } : null;
  b.tmask = { w, h, url: key, pad };
  teGhost = b;
  // del punto de la página al punto de la máscara (la caja puede estar girada)
  const map = (px, py) => {
    const [x0, y0, ww, hh] = b.box, a = -(b.rot || 0) * Math.PI / 180, cx = x0 + ww / 2, cy = y0 + hh / 2;
    const dx = px - cx, dy = py - cy;
    const ux = dx * Math.cos(a) - dy * Math.sin(a) + ww / 2 + pad, uy = dx * Math.sin(a) + dy * Math.cos(a) + hh / 2 + pad;
    return [ux * w / (ww + 2 * pad), uy * h / (hh + 2 * pad)];
  };
  S.pe = { kind: "mask", p, b, cv, key, w, h, pad, k: w / W0, map, mode: "hide", dirty: false, undo: [], redo: [] };
  showPeBar();
  updateCursor(); render2(); drawUI();
  status("Ocultar: pinta donde no quieres que se vea tu texto (también el contorno, dentro de la línea naranja) · Mostrar: lo devuelve · Intro o «Listo» para guardar, Esc para cancelar", false, 8000);
}
async function endMaskEdit(save) {
  const pe = S.pe;
  if (!pe || pe.saving) return;
  const { p, b } = pe;
  let r = null;
  if (save && pe.dirty) {
    pe.saving = true;
    try {
      const d = pe.cv.getContext("2d").getImageData(0, 0, pe.w, pe.h).data;
      let any = false;
      for (let i = 3; i < d.length; i += 4) if (d[i]) { any = true; break; }
      if (!any) r = "none";  // quedó vacía: sin máscara
      else {
        status("Guardando la máscara…", true);
        const blob = await new Promise((res) => pe.cv.toBlob(res, "image/png"));
        const fd = new FormData();
        fd.append("bid", b.id); fd.append("file", blob, "mascara.png");
        r = await api(`/api/pages/${p.id}/text_mask`, { method: "POST", body: fd });
        await loadImg(r.url);
      }
    } catch (e) {
      pe.saving = false;
      const nf = /not found/i.test(e.message);
      toast(nf ? "No se pudo guardar la máscara: reinicia el servidor y pulsa «Listo» otra vez (lo pintado no se pierde)."
        : "No se pudo guardar la máscara: " + e.message, true);
      status("");
      return;
    }
  }
  S.pe = null; teGhost = null;
  const bar = $("#peBar");
  if (bar) bar.remove();
  if (b._tm) b.tmask = b._tm; else delete b.tmask;
  delete b._tm;
  imgCache.delete(pe.key);
  updateCursor();
  if (r) {
    if (r === "none") delete b.tmask; else b.tmask = { w: r.w, h: r.h, url: r.url, pad: pe.pad };
    commit(p, "Máscara del texto");
    status(r === "none" ? "Máscara quitada" : "Máscara guardada", false, 2000);
    buildProps();
  }
  render2(); drawUI();
}

// ---------- unir dos textos que son un mismo globo o diálogo ----------
function startMerge(b) {
  S.mergeFor = b;
  updateCursor();
  status("Toca el otro texto (o su número) que va junto con este · Esc para cancelar", false, 8000);
}
// el que va primero en el orden se queda con todo: el original y la traducción de los dos (en orden), una caja
// que cubre a los dos y los dos borrados; el otro texto desaparece y los números se corren solos
function mergeTexts(p, a, c) {
  S.mergeFor = null; updateCursor();
  const list = trList(p);
  const [first, second] = list.indexOf(a) <= list.indexOf(c) ? [a, c] : [c, a];
  hist(p);
  const cjk = ["ja", "zh", "zh-Hant", "auto"].includes($("#srcLang").value);
  first.orig = [first.orig, second.orig].map((t) => (t || "").trim()).filter(Boolean).join(cjk ? "" : " ");
  const tr = [first.text, second.text].map((t) => (t || "").trim()).filter(Boolean);
  if (tr.length) first.text = tr.join(" ");
  const uni = (A, B) => {
    if (!A) return B; if (!B) return A;
    const x0 = Math.min(A[0], B[0]), y0 = Math.min(A[1], B[1]);
    return [x0, y0, Math.max(A[0] + A[2], B[0] + B[2]) - x0, Math.max(A[1] + A[3], B[1] + B[3]) - y0];
  };
  first.box = uni(first.box, second.box);
  first.src = uni(first.src || first.box, second.src || second.box);
  if (textShapeMode(first) === "auto") { first.shape = null; first.shapeAt = null; delete first.shapeMode; }  // la forma de uno ya no sirve
  first.xpatch = [...(first.xpatch || []), ...[second.patch, ...(second.xpatch || [])].filter(Boolean)];
  if (!first.xpatch.length) delete first.xpatch;
  if (!first.patch && first.xpatch) { first.patch = first.xpatch.shift(); if (!first.xpatch.length) delete first.xpatch; }
  delete first._auto;
  p.state.bubbles.splice(p.state.bubbles.indexOf(second), 1);
  if (S.sel && S.sel.id === second.id) select({ kind: "text", id: first.id });
  commit(p, "Unir textos");
  render2(); buildLayers(); buildProps(); drawUI();
  status("Textos unidos en uno. Si el borrado quedó raro, usa «Borrar de nuevo aquí».", false, 4000);
}

// ---------- textos del capítulo: copiar los originales numerados y pegar traducciones hechas en otro lado ----------
let txtList = [];  // [{p, b, n}] en el orden de la lista
function txtCollect() {
  const scope = (document.querySelector('input[name="txtScope"]:checked') || {}).value || "all";
  const pages = scope === "page" ? [curPage()].filter(Boolean) : S.pages.filter((p) => !p.skip);
  const out = [];
  for (const p of pages) {
    normalizeState(p);
    for (const b of p.state.bubbles) if ((b.orig || "").trim() && b.mode !== "box") out.push({ p, b, n: out.length + 1 });
  }
  return out;
}
const txtHead = (p) => `# Página ${S.pages.indexOf(p) + 1}${p.name ? ` (${p.name})` : ""}`;
// el original en una línea (el OCR deja saltos de columna); en japonés/chino sin espacios entre las partes
const txtOneLine = (t) => t.replace(/\s*\n\s*/g, ["ja", "zh", "zh-Hant", "auto"].includes($("#srcLang").value) ? "" : " ").trim();
function txtRender() {
  txtList = txtCollect();
  const o = [], tr = [];
  let lastP = null;
  for (const it of txtList) {
    if (it.p !== lastP) {
      if (lastP) { o.push(""); tr.push(""); }
      o.push(txtHead(it.p)); tr.push(txtHead(it.p)); lastP = it.p;
    }
    o.push(`${it.n}. ${txtOneLine(it.b.orig)}`);
    // la traducción guarda sus saltos de línea: las líneas siguientes sin número son parte del mismo texto
    tr.push(`${it.n}. ${(it.b.text || "").trim()}`);
  }
  $("#txtOrig").value = txtList.length ? o.join("\n") : "(no hay textos detectados: usa «Detectar textos» primero)";
  $("#txtTrans").value = tr.join("\n");
  txtCheck();
}
// lee lo pegado: «12. texto» (también «12)», «12:», «12 -»); las líneas sin número siguen al texto anterior
function txtParse(raw) {
  const map = new Map(), loose = [];
  let cur = null, numbered = 0;
  raw = raw.replace(/\r/g, "").replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0));  // números de ancho completo
  for (const line of raw.split("\n")) {
    if (/^\s*#/.test(line)) { cur = null; continue; }
    const m = line.match(/^\s*(\d{1,4})\s*[.)\]:：、．-]\s?(.*)$/);
    if (m) { cur = +m[1]; numbered++; map.set(cur, m[2].trim()); continue; }
    if (cur !== null) { if (line.trim()) map.set(cur, (map.get(cur) ? map.get(cur) + "\n" : "") + line.trim()); }
    else if (line.trim()) loose.push(line.trim());
  }
  if (!numbered && loose.length) {  // sin números: una línea por texto, en el mismo orden
    loose.forEach((t, i) => map.set(i + 1, t));
    return { map, plain: true };
  }
  return { map, plain: false };
}
function txtPlan() {
  const { map, plain } = txtParse($("#txtTrans").value);
  const N = txtList.length, changes = [], missing = [];
  for (const it of txtList) {
    const t = map.get(it.n);
    if (t === undefined) { missing.push(it.n); continue; }
    if (t && t !== (it.b.text || "").trim()) changes.push({ it, t });
  }
  const extra = [...map.keys()].filter((k) => k < 1 || k > N);
  return { changes, missing, extra, plain, count: map.size, N };
}
const txtNums = (a) => a.length > 12 ? a.slice(0, 12).join(", ") + ` y ${a.length - 12} más` : a.join(", ");
function txtCheck() {
  const el = $("#txtCheck");
  if (!txtList.length) { el.textContent = ""; el.className = "txt-check"; return; }
  const pl = txtPlan();
  const bad = pl.extra.length || (pl.plain && pl.count !== pl.N);
  const parts = pl.plain && pl.count !== pl.N ? [] : [`${pl.changes.length} texto(s) cambiarían.`];
  if (pl.plain) parts.push(pl.count === pl.N ? `Sin números: se toma una línea por texto (${pl.count} líneas para ${pl.N} textos).`
    : `Sin números: hay ${pl.count} líneas para ${pl.N} textos, no se puede saber cuál va en cuál. Numéralas como los originales.`);
  else if (pl.missing.length) parts.push(`Sin traducción pegada (quedan como están): ${txtNums(pl.missing)}.`);
  if (pl.extra.length) parts.push(`Estos números no existen en la lista: ${txtNums(pl.extra)}.`);
  el.textContent = parts.join(" ");
  el.className = "txt-check " + (bad ? "bad" : pl.changes.length ? "ok" : "");
}
// ---------- normalizar tamaño de texto ----------
// Calcula la media recortada (sin el % más chico ni el % más grande) de los tamaños de letra y pone todos los
// textos en ese tamaño (o el que escribas), exacto aunque alguno se salga de su globo: esos se listan para
// ajustarlos a mano. Entre páginas de distinta resolución se iguala el tamaño a la vista (relativo al ancho
// de la página): el número que ves es para una página tan ancha como la que tienes abierta.
// b.normSz recuerda el tamaño que puso la última normalización: si después lo cambias a mano, se respeta.
const NSZ = { ctx: null, items: [], refW: 850, mean: 0, edited: false };
function nszCtx() { return NSZ.ctx || (NSZ.ctx = mkCanvas(8, 8).getContext("2d")); }
// el tamaño en que entra el texto en su caja (tamaño automático), sin tocar cómo está ahora
function nszFit(p, b) {
  if (!b.size && b._auto) return b._auto;
  const sz = b.size;
  b.size = null;
  try { const L = layoutText(nszCtx(), b); return L ? L.size : 0; } catch (_) { return 0; } finally { b.size = sz; }
}
function nszCurrent(p, b) {
  if (b.size) return b.size;
  if (b._auto) return b._auto;
  return nszFit(p, b);
}
const nszEligible = (b, sfx) => (b.text || "").trim() && b.show !== false && b.mode !== "box" && (sfx || b.kind !== "sfx");
function nszCollect() {
  const all = document.querySelector('input[name="nszScope"]:checked').value === "all";
  const sfx = $("#nszSfx").checked, keep = $("#nszKeep").checked;
  const pages = all ? S.pages.filter((p) => !p.skip || p === curPage()) : [curPage()];
  const items = [];
  for (const p of pages) {
    if (!p || !p.state) continue;
    tagPageWidth(p);
    for (const b of p.state.bubbles) {
      if (!nszEligible(b, sfx)) continue;
      const cur = nszCurrent(p, b);
      if (!cur) continue;
      const manual = keep && b.normSz != null && b.size !== b.normSz;  // lo cambiaste a mano después de normalizar
      // cortado por el borde de arriba o de abajo (sigue en la otra página): su letra es más chica, no cuenta para la media
      const r = b.src || b.box, edge = !!r && (r[1] <= 0.012 * p.h || r[1] + r[3] >= 0.988 * p.h);
      items.push({ p, b, cur, v: (cur * NSZ.refW) / p.w, manual, edge });
    }
  }
  return items;
}
function nszTrimmed(vals, pct) {
  const a = [...vals].sort((x, y) => x - y), n = a.length;
  if (!n) return { mean: 0, lo: 0, hi: 0, med: 0, min: 0, max: 0, kept: 0 };
  let k = Math.floor((n * pct) / 100);
  if (n - 2 * k < 1) k = Math.floor((n - 1) / 2);
  const mid = a.slice(k, n - k), mean = mid.reduce((s, x) => s + x, 0) / mid.length;
  const med = n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
  return { mean, lo: mid[0], hi: mid[mid.length - 1], med, min: a[0], max: a[n - 1], kept: mid.length, cut: k };
}
function nszRender(keepTarget) {
  NSZ.items = nszCollect();
  const pct = +$("#nszTrim").value;
  $("#nszTrimV").textContent = pct + " %";
  const vals = NSZ.items.filter((x) => !x.manual && !x.edge).map((x) => x.v);
  const nedge = NSZ.items.filter((x) => !x.manual && x.edge).length;
  const st = nszTrimmed(vals, pct);
  NSZ.mean = st.mean;
  const r1 = (v) => Math.round(v * 10) / 10;
  if (!keepTarget || !NSZ.edited) { $("#nszTarget").value = st.mean ? Math.round(st.mean) : ""; NSZ.edited = false; }
  const nman = NSZ.items.filter((x) => x.manual).length;
  $("#nszStats").innerHTML = vals.length
    ? `<span>${vals.length} textos</span><span>mín. ${r1(st.min)}</span><span>máx. ${r1(st.max)}</span><span>mediana ${r1(st.med)}</span><span class="on"><span>media recortada</span> <b>${r1(st.mean)}</b></span>`
      + (st.cut ? `<span>sin ${st.cut} chico(s) y ${st.cut} grande(s)</span>` : "")
    : `<span>No hay textos para normalizar${nman ? " (todos los cambiaste a mano)" : ""}.</span>`;
  // histograma: barras de 2 px; en color la parte que cuenta para la media
  const H = $("#nszHist");
  H.innerHTML = "";
  if (vals.length) {
    const step = Math.max(1, Math.ceil((st.max - st.min + 1) / 40)), lo = Math.floor(st.min / step) * step;
    const nb = Math.floor((st.max - lo) / step) + 1, cnt = new Array(nb).fill(0);
    for (const v of vals) cnt[Math.min(nb - 1, Math.floor((v - lo) / step))]++;
    const top = Math.max(...cnt), T = +$("#nszTarget").value;
    cnt.forEach((c, i) => {
      const a = lo + i * step, d = document.createElement("div");
      d.className = "bar" + (a + step > st.lo && a <= st.hi ? " in" : "") + (T >= a && T < a + step ? " tg" : "");
      d.style.height = (c ? 8 + (c / top) * 92 : 0) + "%";
      d.title = `${a}${step > 1 ? "–" + (a + step - 1) : ""} px: ${c}`;
      H.appendChild(d);
    });
  }
  const all = document.querySelector('input[name="nszScope"]:checked').value === "all";
  const widths = new Set(NSZ.items.map((x) => x.p.w));
  const help = [];  // cada frase aparte, para que se traduzca
  if (all && widths.size > 1) help.push(`Las páginas tienen distinta resolución: el tamaño es para una página de ${NSZ.refW} px de ancho (como la abierta) y en las demás se ajusta para que se vea igual.`);
  if (nman) help.push(`${nman} texto(s) que cambiaste a mano no cuentan ni se cambian.`);
  if (nedge) help.push(`${nedge} texto(s) cortados por el borde de la página no cuentan para la media (sí se cambian). Si siguen en la otra página, únelas: Imagen → Unir páginas.`);
  if (all) help.push("Las páginas omitidas al traducir no se cuentan.");
  $("#nszHelp").innerHTML = help.map((t) => `<span>${esc(t)}</span>`).join(" ");
  nszOverflow();
}
// los que con el tamaño objetivo no entrarían en su caja
function nszOverflow() {
  const T = +$("#nszTarget").value, box = $("#nszOver");
  box.innerHTML = "";
  if (!T) return;
  const over = NSZ.items.filter((x) => !x.manual && (T * x.p.w) / NSZ.refW > nszFit(x.p, x.b) * 1.05 + 0.5);
  if (!over.length) return;
  box.insertAdjacentHTML("beforeend", `<div class="h">Con ${T} px, ${over.length} texto(s) se saldrían de su globo (quedan exactos; ajústalos después):</div>`);
  for (const x of over.slice(0, 40)) {
    const a = document.createElement("button");
    a.className = "ghost small";
    a.textContent = `p. ${S.pages.indexOf(x.p) + 1}: «${(x.b.text || "").replace(/\s+/g, " ").slice(0, 28)}»`;
    a.setAttribute("translate", "no");
    a.onclick = async () => { if (x.p.id !== S.cur) await openPage(x.p.id); S.sel = { kind: "text", id: x.b.id }; refreshPanels(); drawUI(); };
    box.appendChild(a);
  }
  if (over.length > 40) box.insertAdjacentHTML("beforeend", `<span class="muted">y ${over.length - 40} más</span>`);
}
function openNormSize(scope) {
  const p = curPage();
  if (!p) return;
  NSZ.refW = p.w || 850; NSZ.edited = false;
  if (scope) document.querySelector(`input[name="nszScope"][value="${scope}"]`).checked = true;
  nszRender();
  $("#nszDlg").hidden = false;
}
async function nszApply() {
  const T = +$("#nszTarget").value;
  if (!(T >= 4)) return toast("Escribe un tamaño objetivo (4 px o más).", true);
  const todo = NSZ.items.filter((x) => !x.manual);
  if (!todo.length) return toast("No hay textos para cambiar.");
  const pages = [...new Set(todo.map((x) => x.p))];
  if (pages.length > 1) await verBefore("Antes de normalizar el tamaño de texto");
  for (const p of pages) hist(p);
  for (const { p, b, cur } of todo) {
    const sz = Math.max(4, Math.round((T * p.w) / NSZ.refW));
    const R = richRanges(b);  // letras con su propio tamaño: se escalan igual que el resto
    if (R && cur) for (const r of R) if (r[2] && r[2].s) r[2].s = Math.max(2, Math.round(r[2].s * (sz / cur) * 10) / 10);
    b.size = sz; b.normSz = sz;
  }
  for (const p of pages) { commit(p, "Normalizar tamaño de texto"); persist(p, 0); }
  if (pages.includes(curPage())) { render2(); refreshPanels(); }
  toast(`${todo.length} texto(s) en ${pages.length} página(s) quedaron en ${T} px. Se puede deshacer con Ctrl+Z en cada página.`, false, 6000);
  nszRender(true);
}
document.querySelectorAll('input[name="nszScope"]').forEach((r) => (r.onchange = () => nszRender()));
$("#nszSfx").onchange = () => nszRender();
$("#nszKeep").onchange = () => nszRender();
$("#nszTrim").oninput = () => nszRender(true);
$("#nszTarget").oninput = () => { NSZ.edited = true; nszRender(true); };
$("#nszUseMean").onclick = () => { NSZ.edited = false; nszRender(); };
$("#nszClose").onclick = () => ($("#nszDlg").hidden = true);
$("#nszApply").onclick = nszApply;

function openTexts() {
  if (!S.pages.length) return;
  txtRender();
  $("#txtDlg").hidden = false;
}
async function txtApply() {
  const pl = txtPlan();
  if (pl.plain && pl.count !== pl.N) return toast("Las líneas no coinciden con los textos: numéralas como los originales.", true);
  if (pl.extra.length && !confirm(`Hay números que no existen en la lista (${txtNums(pl.extra)}); esos se ignoran. ¿Aplicar el resto?`)) return;
  if (!pl.changes.length) return toast("No hay traducciones nuevas o distintas para aplicar.");
  const pages = [...new Set(pl.changes.map((c) => c.it.p))];
  if (pages.length > 1) await verBefore("Antes de pegar traducciones");
  for (const p of pages) hist(p);
  for (const { it, t } of pl.changes) { it.b.text = t; aiNote(it.b); }
  for (const p of pages) {
    if (p.status === "detected" || p.status === "done") p.status = hasPending(p) ? "detected" : "done";
    commit(p, "Pegar traducciones");
    persist(p, 0);
  }
  buildPageList();
  if (pages.includes(curPage())) { render2(); refreshPanels(); }
  toast(`${pl.changes.length} traducción(es) aplicadas en ${pages.length} página(s). Se pueden deshacer con Ctrl+Z en cada página.`);
  txtRender();
}
$("#txtTrans").addEventListener("input", txtCheck);
document.querySelectorAll('input[name="txtScope"]').forEach((r) => (r.onchange = () => {
  if (txtPlan().changes.length && !confirm("Cambiar la lista borra lo que pegaste y no aplicaste. ¿Seguir?")) {
    document.querySelector(`input[name="txtScope"][value="${r.value === "all" ? "page" : "all"}"]`).checked = true;
    return;
  }
  txtRender();
}));
$("#txtCopy").onclick = async () => {
  const t = $("#txtOrig");
  try { await navigator.clipboard.writeText(t.value); }
  catch (_) { t.focus(); t.select(); document.execCommand("copy"); }
  toast("Originales copiados");
};
$("#txtApply").onclick = txtApply;
$("#txtCancel").onclick = () => ($("#txtDlg").hidden = true);

// ---------- menús ----------
const hasPage = () => !!curPage();
const hasLayer = () => !!(S.sel && (S.sel.kind === "text" || S.sel.kind === "paint" || S.sel.kind === "group"));
const hasSet = () => { const p = curPage(); return !!(p && curSet(p)); };
const paintSet = () => { const p = curPage(), c = p && curSet(p); return !!(c && c.kind === "paint"); };
const MENUS = [
  ["Archivo", [
    ["Biblioteca (series y capítulos)…", "", openLibrary],
    ["Nuevo capítulo…", "", () => newProject()],
    ["Nueva serie…", "", () => openSeries(null)],
    ["Capítulo y glosario…", "", () => editProject()],
    "-",
    ["Añadir páginas…", "Ctrl+O", () => $("#fileInput").click()],
    ["Abrir desde mis carpetas…", "", () => openFolders()],
    ["Añadir fuente…", "", () => $("#fontInput").click()],
    "-",
    ["Exportar página como PNG", "Ctrl+E", () => exportPage("png"), hasPage],
    ["Exportar página como JPG", "", () => exportPage("jpg"), hasPage],
    ["Exportar todo como cómic (.cbz)", "Ctrl+Mayús+E", () => exportAll("cbz"), () => S.pages.length > 0],
    ["Exportar todo como imágenes (.zip)", "", () => exportAll("zip"), () => S.pages.length > 0],
    "-",
    ["Exportar página con capas (.psd)", "Ctrl+Alt+E", exportPsd, hasPage],
    ["Exportar todo con capas (.zip de PSD)", "", () => exportAll("zip", "psd"), () => S.pages.length > 0],
    "-",
    ["Guardar una versión ahora…", "", () => verNow(), () => S.pages.length > 0],
    ["Versiones anteriores…", "", () => openVersions()],
    ["Papelera…", "", () => openTrash()],
    "-",
    ["Guardar el capítulo en un archivo (.yoti)", "", () => yotiSave(), () => S.pages.length > 0],
    ["Guardar la serie en un archivo (.yoti)", "", () => yotiSave(true), () => !!(S.projects.find((x) => x.id === S.project) || {}).series],
    ["Abrir un archivo .yoti…", "", () => $("#yotiInput").click()],
    ["Copias automáticas…", "", () => openBackups()],
    "-",
    ["Borrar todas las páginas…", "", clearAllPages, () => S.pages.length > 0],
    ["Configuración…", "", openSettings],
  ]],
  ["Editar", [
    ["Deshacer", "Ctrl+Z", undo, () => hasPage() && hist(curPage()).idx > 0],
    ["Rehacer", "Ctrl+Mayús+Z", redo, () => hasPage() && hist(curPage()).idx < hist(curPage()).list.length - 1],
    "-",
    ["Buscar y reemplazar…", "Ctrl+F", () => openFind(), hasPage],
    ["Lo que aprende de tus correcciones…", "", () => openLearn(), () => !!(S.projects.find((x) => x.id === S.project) || {}).series],
    ["Revisar la coherencia de la serie…", "", () => openCoherence(), () => !!(S.projects.find((x) => x.id === S.project) || {}).series],
    "-",
    ["Duplicar capa", "Ctrl+J", duplicateLayer, hasLayer],
    ["Eliminar capa", "Supr", deleteLayer, hasLayer],
    ["Deseleccionar", "Esc", () => select(null)],
    "-",
    ["Seleccionar todo", "Ctrl+A", () => selAll(), hasPage],
    ["Quitar la selección", "Ctrl+Mayús+A", () => selClear(), () => selActive()],
    ["Invertir la selección", "Ctrl+Alt+I", () => selInvert(), () => selActive()],
    ["Agrandar la selección…", "", () => { const v = askPx("¿Cuántos píxeles agrandar la selección?"); if (v) selGrow(v); }, () => selActive()],
    ["Achicar la selección…", "", () => { const v = askPx("¿Cuántos píxeles achicar la selección?"); if (v) selGrow(-v); }, () => selActive()],
    ["Suavizar el borde de la selección…", "", () => { const v = askPx("¿Cuántos píxeles de borde suave?"); if (v) selFeather(v); }, () => selActive()],
    ["Copiar lo que se ve (todas las capas)", "Ctrl+Alt+C", copyVisible, hasPage],
    ["Borrar lo seleccionado en la capa", "Supr", () => selErase(), () => selActive()],
    ["Rellenar lo seleccionado con el color principal", "", () => selFill(), () => selActive()],
    "-",
    ["Intercambiar colores", "X", swapColors],
    ["Colores por defecto", "D", () => { prefs.fg = "#000000"; prefs.bg = "#ffffff"; savePrefs(); syncSwatches(); }],
  ]],
  ["Imagen", [
    ["Preparar capítulo (todo en orden)…", "", () => openPrep()],
    ["Revisar el capítulo (lo que conviene mirar)…", "", () => openReview(), () => S.pages.length > 0],
    ["Acortar los textos que no entran en su globo (IA)…", "", () => openShorten(), () => S.pages.length > 0],
    "-",
    ["Detectar textos de la página (sin traducir)", "Ctrl+Mayús+D", detectCurrent, hasPage],
    ["Detectar textos de todas las páginas", "", detectAll, () => S.pages.length > 0],
    ["Traducir página", "Ctrl+Intro", translateCurrent, hasPage],
    ["Traducir todo", "", translateAll, () => S.pages.length > 0],
    ["Traducir solo los textos detectados", "", translateDetected, () => S.pages.some((p) => !p.skip && hasPending(p))],
    ["Textos del capítulo (copiar originales / pegar traducciones)…", "", openTexts, () => S.pages.length > 0],
    ["Normalizar tamaño de texto…", "", () => openNormSize(), hasPage],
    ["Unir páginas (globos cortados entre páginas)…", "", () => openCutDlg(), () => S.pages.length > 1],
    ["Leer las cajas vacías del capítulo", "", () => { const l = unreadIn(S.pages); if (confirm(`¿Leer las ${l.length} cajas que el OCR no pudo leer, con ${prefs.reader === "ocr" ? "el OCR local" : "la IA"}?`)) readUnread(l); }, () => unreadIn(S.pages).length > 0],
    ["Separar la página unida", "", () => splitPage(curPage()), () => !!(curPage() && isMerged(curPage()))],
    ["Marca de agua…", "", () => openMarks(), hasPage],
    ["Recortar la página…", "", () => setTool("crop"), hasPage],
    ["Deshacer el recorte de la página", "", () => uncropPage(curPage()), () => !!(curPage() && curPage().cropped)],
    ["Omitir esta página al traducir", "", () => toggleSkip(curPage()), hasPage, () => !!(curPage() && curPage().skip)],
    "-",
    ["Ver original / ver traducción", "C", toggleOrig, hasPage, () => S.showOrig],
    ["Página anterior", "Re Pág", () => goPage(-1), hasPage],
    ["Página siguiente", "Av Pág", () => goPage(1), hasPage],
    "-",
    ["Mover la página hacia atrás", "", () => movePage(-1), () => S.pages.indexOf(curPage()) > 0],
    ["Mover la página hacia adelante", "", () => movePage(1), () => hasPage() && S.pages.indexOf(curPage()) < S.pages.length - 1],
  ]],
  ["Capa", [
    ["Nuevo texto", "", () => addBubble("none"), hasPage],
    ["Nueva caja para tapar", "", () => addBubble("box"), hasPage],
    ["Nueva capa de trazos", "Ctrl+Mayús+N", newPaintLayer, hasPage],
    ["Nueva capa de píxeles", "", () => newPaintLayer("raster"), hasPage],
    ["Transformar la capa o el grupo (mover, escalar, girar)", "Ctrl+T", transformActive, paintSet],
    ["Convertir en capa de píxeles", "", () => { const p = curPage(), l = p && p.state.paint.find((x) => S.sel && x.id === S.sel.id); if (l) rasterizeLayer(p, l); },
      () => { const p = curPage(); return !!(p && S.sel && S.sel.kind === "paint" && !isRaster(p.state.paint.find((x) => x.id === S.sel.id))); }],
    "-",
    ["Subir capa", "Ctrl+]", () => moveLayer(1), hasLayer],
    ["Bajar capa", "Ctrl+[", () => moveLayer(-1), hasLayer],
    ["Duplicar capa", "Ctrl+J", duplicateLayer, hasLayer],
    ["Eliminar capa", "Supr", deleteLayer, hasLayer],
    "-",
    ["Agrupar las capas elegidas", "Ctrl+G", groupLayers, () => { const p = curPage(), c = p && curSet(p); return !!(c && !c.g); }],
    ["Desagrupar", "Ctrl+Alt+G", ungroupLayers, () => { const p = curPage(), c = p && curSet(p); return !!(c && (c.g || c.items.some((x) => x.grp))); }],
    ["Sacar del grupo", "", leaveGroup, () => { const p = curPage(), c = p && curSet(p); return !!(c && !c.g && c.items.some((x) => x.grp)); }],
    ["Fusionar el grupo o las capas elegidas", "", mergeSet, () => { const p = curPage(), c = p && curSet(p); return !!(c && c.kind === "paint" && (c.g || c.items.length > 1)); }],
    ["Fusionar con la capa inferior", "Ctrl+Alt+M", mergeDown, () => !!(S.sel && S.sel.kind === "paint" && !S.multi)],
    ["Nueva capa a partir de lo visible", "", newLayerFromVisible, hasPage],
    "-",
    ["Seleccionar opaco", "", () => selOpaque("replace"), hasSet],
    ["Bloquear capa", "", () => toggleLock("lock"), hasSet, () => setLocked("lock")],
    ["Bloquear transparencia (α)", "", () => toggleLock("alock"), paintSet, () => setLocked("alock")],
    ["Aislar capa", "Alt+clic", toggleIsolate, () => hasSet() || !!isoOpts(curPage()), () => !!isoOpts(curPage())],
  ]],
  ["Ver", [
    ["Acercar", "Ctrl++", () => zoomStep(1), hasPage],
    ["Alejar", "Ctrl+-", () => zoomStep(-1), hasPage],
    ["Ajustar a la ventana", "Ctrl+0", fitView, hasPage],
    ["Tamaño real (100 %)", "Ctrl+1", () => zoomAt(1), hasPage],
    ["Ver los píxeles (1600 %)", "", () => zoomAt(16), hasPage],
    "-",
    ["Girar la vista a la izquierda (15°)", "4", () => rotateView(-15), hasPage],
    ["Girar la vista a la derecha (15°)", "6", () => rotateView(15), hasPage],
    ["Restablecer el giro", "5", () => rotateView(0, undefined, undefined, true), hasPage],
    ["Vista en espejo", "M", mirrorView, hasPage, () => S.mirror],
    ["Paleta emergente con el clic derecho", "", () => { prefs.palette = prefs.palette === false; savePrefs(); }, null, () => prefs.palette !== false],
    ["Girar con dos dedos (pantallas táctiles)", "", () => { prefs.noTwist = !prefs.noTwist; savePrefs(); }, null, () => !prefs.noTwist],
    "-",
    ["Píxeles nítidos al acercar", "", () => { prefs.pixelSharp = prefs.pixelSharp === false; savePrefs(); drawUI(); }, null, () => prefs.pixelSharp !== false],
    ["Cuadrícula de píxeles (desde 2400 %)", "", () => { prefs.pixelGrid = prefs.pixelGrid === false; savePrefs(); drawUI(); }, null, () => prefs.pixelGrid !== false],
    "-",
    ["Marcos de texto", "", () => { prefs.frames = !prefs.frames; savePrefs(); buildToolOptions(); drawUI(); }, null, () => prefs.frames],
    ["Orden de los textos (números)", "", toggleNums, null, () => !!prefs.showNums],
    ["El dedo solo mueve la vista (editar con lápiz o mouse)", "", togglePenOnly, null, () => !!prefs.penOnly],
    "-",
    ["Editar espacio de trabajo…", "Ctrl+Alt+E", () => wsEditToggle(true)],
    ["Idioma / Language…", "", () => window.I18N && I18N.picker()],
    "-",
    ["Panel de páginas", "", togglePagesPanel, null, () => compact() ? document.body.dataset.sheet === "pages" : prefs.pagesPanel],
    ["Panel de propiedades y capas", "", toggleDockPanel, null, () => compact() ? document.body.dataset.sheet === "props" : !prefs.dockHidden],
    ["Solo el lienzo", "Tab", toggleCanvasOnly, null, () => document.body.classList.contains("canvas-only")],
    ["Pantalla completa", "Ctrl+Mayús+F", toggleFullscreen, null, () => !!fsElement()],
  ]],
  ["Herramientas", [
    ["Pinceles…", "", openBrushes],
    ["Importar pinceles (Krita, GIMP, Photoshop)…", "", () => $("#brFile").click()],
    "-",
    ["Quitar números, créditos y repetidos de esta página", "", cleanDetectedPage, hasPage],
    ["Quitar números, créditos, fichas y marcas repetidas", "", cleanDetectedAll, () => S.pages.length > 0],
    "-",
    ["Usar en el móvil o la tablet…", "", openLan, null, null, () => !S.remote],
  ]],
  ["Ayuda", [
    ["Idiomas y OCR (qué hace falta para leer cada idioma)…", "", () => openOcr($("#srcLang").value)],
    ["Revisar idioma del programa (textos sin traducir)…", "", () => window.I18N && I18N.review()],
    "-",
    ["Gestos en pantallas táctiles", "", showGestures],
    ["Atajos de teclado", "F1", showKeys],
  ]],
];
let menuOpen = null;
function buildMenus() {
  const nav = $("#menus");
  nav.innerHTML = "";
  MENUS.forEach(([name, items], i) => {
    const m = document.createElement("div");
    m.className = "menu-item";
    m.textContent = name;
    m.onmousedown = (e) => { e.preventDefault(); menuOpen === i ? closeMenu() : openMenu(i, m); };
    m.onmouseenter = () => { if (menuOpen !== null && menuOpen !== i) openMenu(i, m); };
    nav.appendChild(m);
  });
}
// cada entrada: [texto, atajo, acción, ¿activa?, ¿marcada?, ¿visible?]
function fillMenu(pop, items) {
  for (const it of items) {
    if (it === "-") { pop.insertAdjacentHTML("beforeend", '<div class="sep"></div>'); continue; }
    const [label, key, fn, enabled, checked, visible] = it;
    if (visible && !visible()) continue;
    const d = document.createElement("div");
    const on = !enabled || enabled();
    d.className = "mi" + (on ? "" : " dis");
    d.innerHTML = `<span class="ck">${checked && checked() ? "✓" : ""}</span><span></span><span class="k">${esc(key)}</span>`;
    d.children[1].textContent = label;
    d.onclick = () => { closeMenu(); if (on) fn(); };
    pop.appendChild(d);
  }
}
function openMenu(i, el) {
  closeMenu();
  menuOpen = i;
  el.classList.add("open");
  const pop = $("#menuPop");
  pop.innerHTML = "";
  fillMenu(pop, MENUS[i][1]);
  const r = el.getBoundingClientRect();
  pop.style.left = r.left + "px"; pop.style.top = r.bottom + 2 + "px";
  pop.hidden = false;
}
// en pantallas chicas todos los menús van juntos en un panel lateral (botón ☰)
function openDrawer() {
  closeMenu(); closeTr();
  menuOpen = -1;
  const pop = $("#menuPop");
  pop.innerHTML = "";
  pop.classList.add("drawer");
  for (const [name, items] of MENUS) {
    pop.insertAdjacentHTML("beforeend", `<div class="mh">${esc(name)}</div>`);
    fillMenu(pop, items);
  }
  pop.hidden = false; pop.scrollTop = 0;
  $("#scrim").hidden = false;
}
function closeMenu() {
  if (menuOpen === -1) $("#scrim").hidden = true;
  menuOpen = null;
  const pop = $("#menuPop");
  pop.hidden = true; pop.classList.remove("drawer");
  document.querySelectorAll(".menu-item.open").forEach((x) => x.classList.remove("open"));
}
// idiomas y botones de traducir, cuando no caben en la barra
function openTr() {
  closeMenu();
  const sh = $("#trSheet");
  sh.style.top = $(".optbar").getBoundingClientRect().bottom + 4 + "px";
  sh.hidden = false; $("#scrim").hidden = false;
}
function closeTr() {
  if (!$("#trSheet").hidden) { $("#trSheet").hidden = true; $("#scrim").hidden = true; }
}
$("#btnTr").onclick = () => ($("#trSheet").hidden ? openTr() : closeTr());
$("#trSheet").addEventListener("click", (e) => { if (e.target.closest("button")) closeTr(); });
$("#scrim").onclick = () => { closeMenu(); closeTr(); };
$("#btnMenu").onclick = () => (menuOpen === -1 ? closeMenu() : openDrawer());
document.addEventListener("pointerdown", (e) => {
  if (e.target.id === "scrim") return;  // el velo cierra con su propio clic (así el toque no llega a lo de abajo)
  if (menuOpen !== null && !e.target.closest("#menuPop") && !e.target.closest(".menu-item") && !e.target.closest("#btnMenu")) closeMenu();
}, true);

// ---------- pantallas chicas: hojas en vez de paneles fijos ----------
const mqCompact = matchMedia("(max-width: 900px), (max-height: 520px)");
const mqTr = matchMedia("(max-width: 1280px), (max-height: 520px)");
const compact = () => mqCompact.matches;
function setSheet(name) {  // "pages" | "props" | "layers" | null
  if (!compact()) name = null;
  if (name) document.body.dataset.sheet = name; else delete document.body.dataset.sheet;
  document.querySelectorAll("[data-sheet-btn]").forEach((b) => b.classList.toggle("on", b.dataset.sheetBtn === name));
  if (name === "pages") setTimeout(() => document.querySelector(".page-item.on")?.scrollIntoView({ block: "nearest", inline: "center" }), 0);
}
const toggleSheet = (name) => setSheet(document.body.dataset.sheet === name ? null : name);
document.querySelectorAll("[data-sheet-btn]").forEach((b) => {
  b.querySelector("i").innerHTML = ICON[{ pages: "pages", props: "sliders", layers: "layers" }[b.dataset.sheetBtn]];
  b.onclick = () => toggleSheet(b.dataset.sheetBtn);
});
function layoutMode() {
  const c = compact();
  // el selector de proyecto vive en la barra de menús o, si no cabe, en el encabezado de Páginas
  $(c ? "#projSlot" : "#projHome").appendChild($("#projBox"));
  fitTrBar();
  if (!c) { setSheet(null); if (menuOpen === -1) closeMenu(); }
}
// los controles de traducción viven en la barra de opciones o en el desplegable «Traducir ▾».
// Se pliegan con las herramientas de pintar, en pantallas angostas y, además, cada vez que no dejan
// espacio para las opciones de la herramienta (se mide: así no queda nada cortado en ningún tamaño).
function fitTrBar() {
  const tr = $(".tr-opts"), home = $("#trHome"), sheet = $("#trSheet"), to = $("#toolOpts");
  let fold = mqTr.matches || PAINT_TOOLS.includes(S.tool);
  if (!fold) {
    const was = tr.parentElement;
    if (was !== home) home.appendChild(tr);
    document.body.classList.remove("tr-fold");
    fold = to.scrollWidth > to.clientWidth + 1;  // las opciones de la herramienta no caben
    if (fold && was === sheet) sheet.appendChild(tr);  // vuelve a su lugar sin cerrar el desplegable
  }
  document.body.classList.toggle("tr-fold", fold);
  const dest = fold ? sheet : home;
  if (tr.parentElement !== dest) dest.appendChild(tr);
  if (!fold) closeTr();
}
let fitTrRaf = 0;
window.addEventListener("resize", () => { cancelAnimationFrame(fitTrRaf); fitTrRaf = requestAnimationFrame(fitTrBar); });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fitTrBar());
for (const mq of [mqCompact, mqTr]) mq.addEventListener ? mq.addEventListener("change", layoutMode) : mq.addListener(layoutMode);

// el lienzo cambia de tamaño (se abre una hoja, gira la pantalla, sale el teclado): la vista se acomoda
let vpSize = [0, 0];
new ResizeObserver(() => {
  const w = vp.clientWidth, h = vp.clientHeight;
  if (!w || !h || (w === vpSize[0] && h === vpSize[1])) return;
  const p = curPage();
  if (p && vpSize[0]) {
    if (S.fitted) { vpSize = [w, h]; fitView(); return; }
    S.panX += (w - vpSize[0]) / 2; S.panY += (h - vpSize[1]) / 2;
    const b = selBubble(p);
    if (b && compact()) {  // que el texto elegido no quede tapado
      const [bx, by] = imgToScr(b.box[0] + b.box[2] / 2, b.box[1] + b.box[3] / 2);
      if (bx < 24 || bx > w - 24 || by < 24 || by > h - 24) { S.panX += w / 2 - bx; S.panY += h / 2 - by; }
    }
  }
  vpSize = [w, h];
  applyView();
}).observe(vp);

// teclado en pantalla: se esconden las barras para dejar sitio y, donde el navegador no achica la página, se achica a mano
const isTextField = (el) => !!el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !["range", "checkbox", "color", "button", "file"].includes(el.type)));
function fitKeyboard() {
  const vv = window.visualViewport;
  const kb = document.body.classList.contains("kb");
  const need = kb && vv && Math.abs(vv.scale - 1) < 0.01 && vv.height < window.innerHeight - 80;
  document.body.style.height = need ? vv.height + "px" : "";
  if (need) window.scrollTo(0, 0);
}
document.addEventListener("focusin", (e) => {
  if (isTextField(e.target) && matchMedia("(pointer: coarse)").matches) { document.body.classList.add("kb"); fitKeyboard(); }
});
document.addEventListener("focusout", () => setTimeout(() => {
  if (!isTextField(document.activeElement)) { document.body.classList.remove("kb"); fitKeyboard(); }
}, 80));
if (window.visualViewport) visualViewport.addEventListener("resize", fitKeyboard);

// ---------- usar desde el móvil o la tablet ----------
const scripts = {};
function loadScript(src) {
  return (scripts[src] ||= new Promise((res, rej) => {
    const sc = document.createElement("script");
    sc.src = src; sc.onload = res;
    sc.onerror = () => { delete scripts[src]; rej(new Error("No se pudo cargar " + src)); };
    document.head.appendChild(sc);
  }));
}
function drawQr(cv, text) {
  const qr = qrcode(0, "M");
  qr.addData(text); qr.make();
  const n = qr.getModuleCount(), q = 4, sc = Math.max(3, Math.floor(240 / (n + 2 * q)));
  cv.width = cv.height = (n + 2 * q) * sc;
  const c = cv.getContext("2d");
  c.fillStyle = "#fff"; c.fillRect(0, 0, cv.width, cv.height);
  c.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (qr.isDark(r, k)) c.fillRect((k + q) * sc, (r + q) * sc, sc, sc);
}
async function openLan() {
  const body = $("#lanBody");
  body.innerHTML = '<p class="muted">Consultando…</p>';
  $("#lanDlg").hidden = false;
  try {
    const r = await api("/api/access");
    if (!r.lan) {
      body.innerHTML = `<p>Ahora el traductor solo se puede abrir desde este PC.</p>
        <p>Para usarlo desde el móvil o la tablet:</p>
        <ol><li>Cierra la ventana negra del traductor.</li>
        <li>Ábrelo con <b>iniciar_movil.${S.platform === "windows" ? "bat" : "sh"}</b> (está junto a iniciar.${S.platform === "windows" ? "bat" : "sh"}).</li>
        <li>Vuelve a este menú: aparecerán la dirección y un código QR para escanear.</li></ol>
        <p class="help" style="margin:0">Ese modo deja entrar a otros dispositivos de tu red solo con una clave. Las API keys no se muestran en ellos.</p>`;
      return;
    }
    if (!r.urls.length) { body.innerHTML = "<p>No se encontró ninguna red a la que esté conectado este PC.</p>"; return; }
    await loadScript("/static/vendor/qrcode.js");
    body.innerHTML = `<p>Con el móvil o la tablet en <b>la misma red Wi-Fi</b> que este PC, escanea el código con la cámara o escribe la dirección en el navegador:</p>
      <canvas class="lan-qr" id="lanQr"></canvas><div id="lanUrls"></div>
      <p>Clave de acceso: <span class="lan-key"></span> <button class="small" id="lanReset">Cambiar la clave</button></p>
      <p class="help" style="margin:0">La clave se pide una sola vez en cada dispositivo. ${S.platform === "windows" ? "Si no conecta, Windows puede estar bloqueándolo: al abrir iniciar_movil.bat, permite el acceso en «Redes privadas»." : "Si no conecta, puede que el cortafuegos de Linux lo bloquee: iniciar_movil.sh te dice cómo abrirlo."} Mientras edites desde el móvil, no edites la misma página en el PC.</p>`;
    body.querySelector(".lan-key").textContent = r.key;
    const show = (u) => drawQr($("#lanQr"), u.url);
    r.urls.forEach((u, i) => {
      const a = document.createElement("a");
      a.className = "lan-url"; a.href = u.url; a.target = "_blank";
      a.textContent = u.url.replace(/\?.*/, "") + (u.label ? `  (${u.label})` : "");
      a.onclick = (e) => { e.preventDefault(); show(u); };
      $("#lanUrls").appendChild(a);
      if (!i) show(u);
    });
    $("#lanReset").onclick = async () => {
      if (!confirm("¿Cambiar la clave? Los dispositivos que ya entraron tendrán que escribir la nueva.")) return;
      await api("/api/access/reset", { method: "POST" });
      openLan();
    };
  } catch (e) { body.innerHTML = ""; body.textContent = e.message; }
}
$("#lanClose").onclick = () => ($("#lanDlg").hidden = true);

function applyPanels() {
  $("#pagesPanel").classList.toggle("hidden", !prefs.pagesPanel);
  $("#dock").classList.toggle("hidden", !!prefs.dockHidden);
  document.body.classList.toggle("no-pages", !prefs.pagesPanel);
  document.body.classList.toggle("no-dock", !!prefs.dockHidden);
  setTimeout(() => { applyView(); }, 0);
}
function togglePagesPanel() { if (compact()) return toggleSheet("pages"); prefs.pagesPanel = !prefs.pagesPanel; savePrefs(); applyPanels(); }
function toggleDockPanel() { if (compact()) return toggleSheet("props"); prefs.dockHidden = !prefs.dockHidden; savePrefs(); applyPanels(); }
$("#pagesHide").onclick = togglePagesPanel;
$("#edgeLeft").onclick = togglePagesPanel;
$("#dockHide").onclick = toggleDockPanel;
$("#edgeRight").onclick = toggleDockPanel;

// «Solo el lienzo» (como Krita, Tab): oculta menús, barras y paneles; la paleta del clic derecho sigue a mano
function setCanvasOnly(on) {
  document.body.classList.toggle("canvas-only", on);
  if (on && compact() && document.body.dataset.sheet) setSheet(null);
  $("#btnCanvasOnly").classList.toggle("on", on);
  if (on) toast("Solo el lienzo: Tab o «Salir» (arriba a la derecha) para volver.", false, 2600);
}
function toggleCanvasOnly() { setCanvasOnly(!document.body.classList.contains("canvas-only")); }
$("#btnCanvasOnly").onclick = toggleCanvasOnly;
$("#btnNums").onclick = toggleNums;
$("#btnNums").classList.toggle("on", !!prefs.showNums);
$("#coExit").onclick = () => setCanvasOnly(false);
$("#coPal").onclick = (e) => {
  if (typeof openPalette !== "function") return;
  const r = vp.getBoundingClientRect();
  e.stopPropagation();
  openPalette(r.left + r.width / 2, r.top + r.height / 2);
};

// pantalla completa: oculta también la barra del navegador (útil en tablets)
function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
function toggleFullscreen() {
  const d = document.documentElement;
  if (fsElement()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
  const req = d.requestFullscreen || d.webkitRequestFullscreen;
  if (!req) { toast("Este navegador no permite la pantalla completa. Prueba con Chrome o agrega la página a la pantalla de inicio.", true); return; }
  try {
    const r = req.call(d, { navigationUI: "hide" });
    if (r && r.catch) r.catch((err) => toast("No se pudo poner en pantalla completa: " + err.message, true));
  } catch (err) { toast("No se pudo poner en pantalla completa: " + err.message, true); }
}
function syncFullscreen() {
  const on = !!fsElement();
  $("#btnFull").classList.toggle("on", on);
  $("#coFull").classList.toggle("on", on);
  $("#btnFull").title = on ? "Salir de la pantalla completa (Ctrl+Mayús+F)" : "Pantalla completa (Ctrl+Mayús+F): oculta también la barra del navegador";
}
document.addEventListener("fullscreenchange", syncFullscreen);
document.addEventListener("webkitfullscreenchange", syncFullscreen);
$("#btnFull").onclick = toggleFullscreen;
$("#coFull").onclick = toggleFullscreen;

const KEYS_COMMON = [
  ["Ctrl+F", "Buscar y reemplazar (página, capítulo o toda la serie)"], ["C", "Ver el original / volver a la traducción"], ["Ctrl+R", "Seleccionar con un rectángulo"], ["Ctrl+A / Ctrl+Mayús+A", "Seleccionar todo / quitar la selección"],
  ["Mayús / Alt al empezar (Seleccionar)", "Añadir a la selección / quitarle"], ["Ctrl+C / Ctrl+X / Ctrl+V", "Copiar / cortar / pegar (con una selección: solo lo marcado, y se pega como capa nueva)"],
  ["Supr (con selección)", "Borrar lo marcado en la capa de pintura"], ["Ctrl+T (con selección)", "Transformar solo lo marcado"],
  ["Ctrl+G / Ctrl+Alt+G", "Agrupar las capas elegidas / desagrupar"], ["Ctrl+clic · Mayús+clic (panel de capas)", "Elegir varias capas a la vez"],
  ["Ctrl+Alt+M", "Fusionar con la capa de abajo"], ["Alt+clic en una capa", "Aislarla (ver solo esa); otra vez para ver todo"],
  ["Ctrl+Alt+I", "Invertir la selección"], ["Ctrl+Alt+C", "Copiar lo que se ve (todas las capas juntas)"],
  ["Pincel con selección", "Pinta solo dentro de lo marcado"],
  ["Espacio (mantener)", "Mover la vista con cualquier herramienta"], ["Mayús+Espacio+arrastrar", "Girar la vista"],
  ["4 / 6 · 5", "Girar la vista 15° · enderezarla"], ["M", "Vista en espejo"],
  ["[ / ]", "Achicar / agrandar el pincel"], ["Mayús+arrastrar (pincel)", "Cambiar el tamaño del pincel, como en Krita"],
  ["Mayús+clic (pincel)", "Línea recta desde el último punto"], ["Mayús mientras pintas", "Seguir en línea horizontal o vertical"],
  ["Ctrl+clic (pincel)", "Tomar el color de la imagen"],
  ["/", "Volver al pincel anterior"], ["X / D", "Intercambiar colores / negro y blanco"],
  ["Ctrl+Z / Ctrl+Mayús+Z", "Deshacer / rehacer (también Ctrl+Y)"],
  ["Tab", "Solo el lienzo (oculta menús y paneles)"], ["Ctrl+Mayús+F", "Pantalla completa"],
  ["\\", "Ver el original / la traducción"], ["Ctrl+Mayús+D", "Detectar los textos de la página, sin traducir"], ["Ctrl+Intro", "Traducir la página"],
  ["Doble clic en un texto", "Editar su texto"],
];
const KEYS_APP = [
  ["V / T / U", "Mover · Texto · Caja"], ["B / R / E / I", "Pincel · Restaurar · Borrar IA · Cuentagotas"],
  ["O", "Leer zona: onomatopeyas o textos que faltaron"], ["S", "Seleccionar"], ["H / Z", "Mano · Zoom"],
  ["Ctrl+rueda", "Zoom donde está el mouse (la rueda sola mueve la vista)"],
  ["Ctrl+0 / Ctrl+1", "Ajustar a la ventana / 100 %"], ["Ctrl++ / Ctrl+-", "Acercar / alejar"],
  ["Flechas", "Mover el texto elegido 1 px (Mayús: 10 px)"], ["Re Pág / Av Pág", "Página anterior / siguiente"],
  ["Supr", "Eliminar la capa elegida"], ["Ctrl+J", "Duplicar la capa elegida"], ["Ctrl+] / Ctrl+[", "Subir / bajar la capa"],
  ["Ctrl+E", "Exportar la página como PNG"],
];
const KEYS_KRITA = [
  ["B / T / P", "Pincel · Mover · Cuentagotas"], ["W / U / A", "Texto · Caja · Leer zona"], ["R / Q / Z", "Restaurar · Borrar IA · Zoom"],
  ["E", "Modo borrador del pincel (otra vez E: vuelve a pintar)"], ["I / O", "Opacidad del pincel −10 % / +10 %"],
  ["K / L", "Color más oscuro / más claro"], ["V (mantener) + arrastrar", "Línea recta (con Mayús: cada 45°)"], ["H", "Paleta con el historial de colores"],
  ["Rueda", "Zoom donde está el mouse (Mayús+rueda: mover la vista)"], ["1 / 2 / 3", "100 % · ajustar a la ventana · ajustar al ancho"],
  ["Ctrl+0", "100 %"], ["Ctrl+[ / Ctrl+]", "Girar la vista 15°"], ["Ctrl+Alt+[ / Ctrl+Alt+]", "Bajar / subir la capa"],
  ["Insert", "Capa de pintura nueva"], ["Supr", "Borrar el contenido de la capa (Mayús+Supr: eliminar la capa)"],
  ["Ctrl+J", "Duplicar la capa"], ["Ctrl+Mayús+A", "Deseleccionar"], ["F5 / F6", "Pinceles"],
  ["Re Pág / Av Pág", "Página anterior / siguiente (en Krita cambian de capa; aquí se dejaron para las páginas)"],
  ["Flechas", "Mover el texto elegido 1 px (Mayús: 10 px)"], ["Ctrl+E", "Exportar la página como PNG"],
];
const keysList = () => (krKeys() ? KEYS_KRITA : KEYS_APP).concat(KEYS_COMMON);
function showKeys(_, list = null, title = "Atajos de teclado") {
  $("#keysTitle").textContent = title;
  $("#keysProfile").hidden = !!list;
  if (!list) {
    list = keysList();
    const sel = $("#keysProf");
    sel.value = prefs.keys;
    sel.onchange = () => {
      prefs.keys = sel.value; S.eraseMode = false; S.vLine = false; savePrefs();
      buildToolbox(); buildToolOptions(); showKeys();
      toast(prefs.keys === "krita" ? "Atajos como en Krita" : "Atajos de este programa", false, 2000);
    };
  }
  $("#keysList").innerHTML = list.map(([k, d]) => `<kbd>${esc(k)}</kbd><span>${esc(d)}</span>`).join("");
  $("#keysDlg").hidden = false;
}
const GESTURES = [
  ["Un dedo", "Usa la herramienta elegida: mover un texto, pintar, encerrar una zona… (o solo mueve la vista, si activas Ver → «El dedo solo mueve la vista»)"],
  ["Toque con 2 dedos", "Deshacer"],
  ["Toque con 3 dedos", "Rehacer"],
  ["Dos dedos", "Pellizca para acercar o alejar; arrastra con los dos para mover la vista"],
  ["Doble toque en un texto", "Abre sus Propiedades para escribir (herramienta Mover)"],
  ["Cuadrados del marco", "Cambian el tamaño de la caja; el círculo de arriba la gira"],
  ["Barra de arriba", "☰ menús · deshacer y rehacer · Páginas · Propiedades · Capas"],
  ["Traducir ▾", "Idiomas y botones de Detectar y Traducir"],
  ["Zoom y Cuentagotas", "Tienen las casillas «Alejar» y «Al color de fondo» en lugar de la tecla Alt"],
  ["Lápiz o mouse", "Funcionan igual que en el PC"],
];
function togglePenOnly() {
  prefs.penOnly = !prefs.penOnly; savePrefs();
  status(prefs.penOnly ? "El dedo ahora solo mueve la vista: edita con el lápiz o el mouse" : "El dedo vuelve a usar la herramienta elegida", false, 3500);
}
function showGestures() { showKeys(null, GESTURES, "Gestos en pantallas táctiles"); }
$("#keysClose").onclick = () => ($("#keysDlg").hidden = true);

// ---------- teclado ----------
document.addEventListener("keydown", (e) => {
  if ((e.key === "Control" || e.key === "Meta") && !S.ctrl) { S.ctrl = true; updateCursor(); drawUI(); }
  const ae = document.activeElement;
  const typing = ae && /INPUT|TEXTAREA|SELECT/.test(ae.tagName) && !["range", "checkbox", "color", "button"].includes(ae.type);
  const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  const dlgs = ["#shoDlg", "#lrnDlg", "#revDlg", "#prpDlg", "#cohDlg", "#verDlg", "#binDlg", "#bakDlg", "#serDlg", "#projDlg", "#txtDlg", "#libDlg", "#brushDlg", "#settings", "#keysDlg", "#lanDlg", "#ocrDlg"].map((q) => $(q)).filter((d) => !d.hidden);
  if (dlgs.length) {
    if (e.key === "Escape") dlgs[0].hidden = true;  // cierra solo el de más arriba
    else if (e.key === "Enter" && !e.shiftKey && ae && ae.tagName === "INPUT" && ae.type === "text") {
      ({ serDlg: "#serSave", projDlg: "#projSave" }[dlgs[0].id] && $({ serDlg: "#serSave", projDlg: "#projSave" }[dlgs[0].id]).click());
    }
    return;
  }
  if (S.tf && e.key === "Escape") { endTransform(false); return; }
  if (S.tf && e.key === "Enter" && !typing) { e.preventDefault(); endTransform(true); return; }
  if (S.tf && ctrl && k === "z" && !typing) { e.preventDefault(); endTransform(false); return; }
  if (S.pe && e.key === "Escape") { endPatchEdit(false); return; }
  if (S.pe && ctrl && k === "z" && !typing) { e.preventDefault(); peUndo(e.shiftKey); return; }
  if (S.pe && !ctrl && !typing && (e.key === "[" || e.key === "]")) {  // achicar / agrandar, como los pinceles
    e.preventDefault();
    const v = prefs.peSize || 24;
    setPeSize(e.key === "]" ? v * 1.15 + 1 : v / 1.15 - 1); drawUI(); return;
  }
  if (S.pe && ctrl && k === "y" && !typing) { e.preventDefault(); peUndo(true); return; }
  if (S.pe && e.key === "Enter" && !typing) { e.preventDefault(); endPatchEdit(true); return; }
  if (S.mergeFor && e.key === "Escape") { S.mergeFor = null; updateCursor(); status("Unir textos: cancelado", false, 1500); return; }
  if (S.zoneMulti && S.zoneFor && e.key === "Escape") { finishZoneMulti(false); return; }
  if (S.zoneMulti && S.zoneFor && ctrl && (k === "z" || k === "y") && !typing) { e.preventDefault(); zoneUndo(k === "y" || e.shiftKey); return; }
  if (S.zoneMulti && S.zoneFor && e.key === "Enter" && !S.poly && !typing) { e.preventDefault(); finishZoneMulti(true); return; }
  if (S.zoneFor && e.key === "Escape") { S.zoneFor = null; S.poly = null; updateCursor(); drawUI(); status("Zona del texto: cancelado", false, 1500); return; }
  if (e.key === "Escape" && jobBusy() && !typing) { e.preventDefault(); jobCancel(); return; }  // cancelar el proceso en curso
  if (ctrl && k === "z" && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (!typing && krKeys() && !ctrl && !e.altKey && k === "v") { if (!S.vLine) { S.vLine = true; status("V: línea recta mientras arrastras", false, 1500); } e.preventDefault(); return; }
  if (ctrl && k === "y" && !typing) { e.preventDefault(); redo(); return; }
  if (typing) { if (e.key === "Escape") ae.blur(); return; }
  if (e.key === "Tab" && !ctrl && !e.altKey) { e.preventDefault(); toggleCanvasOnly(); return; }
  if (ctrl && e.shiftKey && k === "f") { e.preventDefault(); toggleFullscreen(); return; }
  const p = curPage();
  if (ctrl) {
    const kc = e.altKey && /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : k;  // Ctrl+Alt = AltGr en teclados en español
    if (e.altKey && kc === "m") { e.preventDefault(); mergeDown(); return; }
    if (e.altKey && kc === "c") { e.preventDefault(); copyVisible(); return; }
    if (e.altKey && kc === "i") { e.preventDefault(); selInvert(); return; }
    if (e.altKey && kc === "g") { e.preventDefault(); ungroupLayers(); return; }
    if (e.altKey && kc === "e") { e.preventDefault(); exportPsd(); return; }
    if (k === "o") { e.preventDefault(); $("#fileInput").click(); }
    else if (k === "e") { e.preventDefault(); e.altKey ? exportPsd() : e.shiftKey ? exportAll("cbz") : exportPage("png"); }
    else if (k === "c" && e.altKey) { e.preventDefault(); copyVisible(); }  // Ctrl+Mayús+C es del navegador
    else if (k === "i" && e.altKey) { e.preventDefault(); selInvert(); }  // Ctrl+Mayús+I es del navegador
    else if (k === "g" && e.altKey) { e.preventDefault(); ungroupLayers(); }
    else if (k === "g") { e.preventDefault(); groupLayers(); }
    else if (k === "j") { e.preventDefault(); duplicateLayer(); }
    else if (k === "t") { e.preventDefault(); transformActive(); }
    else if (k === "0") { e.preventDefault(); if (krKeys()) zoomAt(1); else fitView(); }
    else if (k === "1") { e.preventDefault(); zoomAt(1); }
    else if (k === "+" || k === "=") { e.preventDefault(); zoomStep(1); }
    else if (k === "-") { e.preventDefault(); zoomStep(-1); }
    else if ((k === "]" || k === "[") && krKeys() && !e.altKey) { e.preventDefault(); rotateView(k === "]" ? 15 : -15); viewOsd(); }  // Krita: girar la vista
    else if (k === "]") { e.preventDefault(); moveLayer(1); }
    else if (k === "[") { e.preventDefault(); moveLayer(-1); }
    else if (k === "a" && e.shiftKey) { e.preventDefault(); if (selActive()) selClear(); else select(null); }
    else if (k === "a") { e.preventDefault(); selAll(); }
    else if (k === "r") { e.preventDefault(); prefs.selShape = "rect"; savePrefs(); setTool("select"); }
    else if (k === "enter") { e.preventDefault(); translateCurrent(); }
    else if (k === "n" && e.shiftKey) { e.preventDefault(); newPaintLayer(); }
    else if (k === "d" && e.shiftKey) { e.preventDefault(); detectCurrent(); }
    else if (k === "s") { e.preventDefault(); status("Los cambios se guardan solos", false, 2000); }
    return;
  }
  if (e.key === " ") { if (!S.space) { S.space = true; updateCursor(); drawUI(); } e.preventDefault(); return; }
  if (e.key === "F1") { e.preventDefault(); showKeys(); return; }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "m" || e.key === "M") && curPage()) { e.preventDefault(); mirrorView(); return; }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && ["4", "5", "6"].includes(e.key) && curPage()) {  // girar la vista (como Krita)
    e.preventDefault();
    if (e.key === "5") rotateView(0, undefined, undefined, true); else rotateView(e.key === "4" ? -15 : 15);
    return;
  }
  if (S.tool === "crop" && p) {
    if (e.key === "Enter") { e.preventDefault(); cropApply(); return; }
    if (e.key === "Escape") { if (cropDirty(p)) { S.crop = null; cropInfo(); drawUI(); } else setTool("move"); return; }
  }
  if (S.poly) {  // contorno por puntos a medio hacer
    if (e.key === "Escape") { S.poly = null; drawUI(); status("Contorno cancelado", false, 1500); return; }
    if (e.key === "Enter") { e.preventDefault(); finishPoly(); return; }
    if (e.key === "Backspace" || e.key === "Delete") { e.preventDefault(); S.poly.pts.pop(); if (!S.poly.pts.length) S.poly = null; drawUI(); return; }
  }
  if (e.key === "Escape") { closeMenu(); closeTr(); toggleBrushMore(false); if (S.tool === "select" && selActive()) { selClear(); return; } select(null); return; }
  if (e.key === "/") { e.preventDefault(); previousBrush(); return; }
  // con una selección, Supr borra lo marcado en la capa (como Krita); Mayús+Supr sigue igual
  if ((e.key === "Delete" || e.key === "Backspace") && !e.shiftKey && selActive()) { e.preventDefault(); selErase(); return; }
  if (krKeys() && kritaKey(e, k)) { e.preventDefault(); return; }
  if (e.key === "Delete" || e.key === "Backspace") { if (hasLayer()) { e.preventDefault(); deleteLayer(); } return; }
  if (e.key === "PageDown") { e.preventDefault(); goPage(1); return; }
  if (e.key === "PageUp") { e.preventDefault(); goPage(-1); return; }
  if (e.key.startsWith("Arrow")) {
    const cs = p && curSet(p), bs = cs && cs.kind === "text" ? cs.items.filter((b) => !b.lock) : [];  // un grupo de textos se mueve entero
    if (bs.length) {
      e.preventDefault();
      const d = e.shiftKey ? 10 : 1;
      for (const b of bs) {
        if (e.key === "ArrowLeft") b.box[0] -= d; if (e.key === "ArrowRight") b.box[0] += d;
        if (e.key === "ArrowUp") b.box[1] -= d; if (e.key === "ArrowDown") b.box[1] += d;
      }
      render2(); commit(p, bs.length > 1 ? "Mover textos" : "Mover texto", true);
    } else if (e.key === "ArrowRight") goPage(1); else if (e.key === "ArrowLeft") goPage(-1);
    return;
  }
  // C (o «\», que en teclados en español cuesta): ver el original / volver a la traducción
  if (e.key === "\\" || (k === "c" && !e.altKey && !e.shiftKey)) { toggleOrig(); osdMsg(S.showOrig ? "Viendo el original (C para volver)" : "Viendo la traducción"); return; }
  if (e.key === "[" || e.key === "]") {
    const up = e.key === "]", br = S.tool === "brush";
    prefs.size = br ? clamp(round2(prefs.size < 1 ? prefs.size + (up ? 0.1 : -0.1) : prefs.size * (up ? 1.2 : 1 / 1.2) + (up ? 0.5 : -0.5)), 0.01, 1000)
      : clamp(Math.round(prefs.size * (up ? 1.2 : 1 / 1.2)) + (up ? 1 : -1), 1, 300);
    savePrefs(); buildToolOptions(); drawUI(); return;
  }
  if (k === "x") { swapColors(); return; }
  if (k === "d") { prefs.fg = "#000000"; prefs.bg = "#ffffff"; savePrefs(); syncSwatches(); return; }
  const t = TOOLS.find((x) => x !== "-" && toolKey(x.id) === k);
  if (t && t.id === "brush" && S.tool === "brush" && !e.repeat) { openBrushes(); return; }
  if (t) setTool(t.id);
});
document.addEventListener("keyup", (e) => {
  if (e.key === " ") { S.space = false; updateCursor(); drawUI(); }
  if (e.key === "Control" || e.key === "Meta") { S.ctrl = false; updateCursor(); drawUI(); }
  if (e.key.toLowerCase() === "v") S.vLine = false;
});
window.addEventListener("blur", () => { S.space = false; S.ctrl = false; S.vLine = false; updateCursor(); });
// «/»: volver al pincel anterior (y otra vez «/» para volver), como Krita
function previousBrush() {
  const all = BUILTIN_BRUSHES.concat(S.brushes), id = (prefs.recentBrushes || []).find((x) => x !== prefs.brushId && all.some((b) => b.id === x));
  const b = id && all.find((x) => x.id === id);
  if (!b) { status("Todavía no usaste otro pincel", false, 1500); return; }
  useBrush(b);
  osdMsg(`Pincel: ${esc(b.name)}`);
}
// teclas del perfil «Como Krita» que no son de herramientas; true si la tecla se usó
function kritaKey(e, k) {
  const paint = S.tool === "brush";
  if (k === "e") {  // modo borrador del pincel
    S.eraseMode = !S.eraseMode;
    if (!paint) setTool("brush"); else buildToolOptions();
    osdMsg(S.eraseMode ? "Modo borrador: activado" : "Modo borrador: desactivado");
    return true;
  }
  if (k === "i" || k === "o") {  // opacidad −/+ 10 %
    prefs.alpha = clamp(Math.round(prefs.alpha + (k === "o" ? 10 : -10)), 1, 100); savePrefs(); syncAlphaCtl();
    osdMsg(`Opacidad del pincel: ${prefs.alpha} %`); return true;
  }
  if (k === "k" || k === "l") {  // color más oscuro / más claro
    setColor("fg", stepLuminosity(prefs.fg, k === "l" ? 0.1 : -0.1));
    osdMsg(`Color: <span style="display:inline-block;width:12px;height:12px;vertical-align:-2px;background:${prefs.fg};border:1px solid #fff"></span> ${prefs.fg}`);
    return true;
  }
  if (["1", "2", "3"].includes(e.key) && curPage()) {
    if (e.key === "1") zoomAt(1); else if (e.key === "2") fitView(); else fitWidth();
    viewOsd(); return true;
  }
  if (e.key === "Insert") { newPaintLayer("raster"); return true; }  // en Krita, Insert agrega una capa de píxeles
  if (e.key === "Delete" && e.shiftKey) { if (hasLayer()) deleteLayer(); return true; }
  if (e.key === "Delete" || e.key === "Backspace") { if (hasLayer()) clearLayerContent(); return true; }
  if (e.key === "F5" || e.key === "F6") { openBrushes(); return true; }
  if (k === "h" && typeof openPalette === "function" && S.lastClient) { openPalette(...S.lastClient); return true; }
  return false;
}
// Supr en el perfil de Krita: vacía la capa de pintura (la de texto se elimina, como antes)
function clearLayerContent() {
  const p = curPage();
  if (!p || !S.sel) return;
  const cs = curSet(p);
  if (cs && cs.kind === "paint" && (cs.g || cs.items.length > 1)) {  // varias capas o un grupo: se vacían todas
    for (const l of cs.items) if (!emptyPaintLayer(p, l)) return;
    commit(p, "Borrar las capas"); render2(); buildLayers(); return;
  }
  if (S.sel.kind !== "paint") { deleteLayer(); return; }
  const l = p.state.paint.find((x) => x.id === S.sel.id);
  const n = p.state.strokes.filter((q) => q.layer === S.sel.id).length;
  if (!n && !(isRaster(l) && l.px)) return;
  if (!emptyPaintLayer(p, l)) return;
  commit(p, "Borrar la capa"); render2(); buildLayers();
}
function fitWidth() {  // ajustar al ancho de la ventana (Krita: 3)
  const p = curPage();
  if (!p) return;
  zoomAt(vp.clientWidth / p.w);
}
window.addEventListener("resize", () => drawUI());

// ---------- botones fijos ----------
$("#fileInput").onchange = (e) => { addFiles([...e.target.files]); e.target.value = ""; };
$("#emptyAdd").onclick = () => $("#fileInput").click();
$("#btnMenu").innerHTML = ICON.menu;
$("#btnUndo").innerHTML = ICON.undo; $("#btnUndo").onclick = undo;
$("#btnRedo").innerHTML = ICON.redo; $("#btnRedo").onclick = redo;
$("#btnClearAll").onclick = clearAllPages;
$("#btnCancel").onclick = jobCancel;
$("#btnTranslate").onclick = translateCurrent;
$("#btnTranslateAll").onclick = translateAll;
$("#btnTranslateDet").onclick = translateDetected;
$("#btnDetect").onclick = detectCurrent;
$("#btnDetectAll").onclick = detectAll;
$("#lyNewText").onclick = () => addBubble("none");
$("#lyNewBox").onclick = () => addBubble("box");
$("#lyNewPaint").onclick = () => newPaintLayer();
$("#lyNewRaster").onclick = () => newPaintLayer("raster");
$("#lyUp").onclick = () => moveLayer(1);
$("#lyDown").onclick = () => moveLayer(-1);
$("#lyDup").onclick = duplicateLayer;
$("#lyDel").onclick = deleteLayer;
$("#zoomInput").onchange = (e) => { const v = parseFloat(e.target.value); if (v > 0) zoomAt(v / 100); else applyView(); e.target.blur(); };
$("#zoomInput").onkeydown = (e) => e.stopPropagation();
$("#rotInput").onchange = (e) => { const v = parseFloat(e.target.value.replace(",", ".")); if (!isNaN(v)) rotateView(v, undefined, undefined, true); else applyView(); e.target.blur(); };
$("#rotInput").onkeydown = (e) => e.stopPropagation();
$("#rotInput").onfocus = (e) => e.target.select();
$("#rotReset").onclick = () => rotateView(0, undefined, undefined, true);
function saveOpts() { if (!BG) localStorage.setItem("mt_opts", JSON.stringify({ ...langOpts(), ctx: $("#optCtx").checked })); }
["#srcLang", "#tgtLang", "#optSfx", "#optBg", "#optCtx", "#optMem", "#optLearn"].forEach((s) => ($(s).onchange = saveOpts));

// ---------- idiomas y OCR: qué hace falta para leer cada idioma, y ayuda para instalarlo ----------
// Japonés: manga-ocr (viene con el programa). Los demás, en modo local y en «Leer zona» con OCR: el OCR de
// Windows, que necesita el paquete de ese idioma. Se avisa en el momento en que hace falta, una vez.
const OCR = { st: null, at: 0, focus: null, reason: null, warned: {}, poll: 0, waiting: null };
async function ocrStatus(force) {
  if (!force && OCR.st && Date.now() - OCR.at < 30000) return OCR.st;
  OCR.st = await api("/api/ocr");
  OCR.at = Date.now();
  return OCR.st;
}
async function openOcr(focus, reason) {
  if (!$("#ocrDlg").hidden && reason === "error") return;
  OCR.focus = focus && focus !== "auto" ? focus : null;
  OCR.reason = reason || null;
  $("#ocrMute").checked = false;
  $("#ocrDlg").hidden = false;
  $("#ocrBody").innerHTML = '<p class="muted">Revisando los idiomas instalados en Windows…</p>';
  try { renderOcr(await ocrStatus(true)); } catch (e) { $("#ocrBody").innerHTML = `<p>${esc(e.message)}</p>`; }
}
function renderOcr(st) {
  const f = OCR.focus && st.langs.find((l) => l.code === OCR.focus);
  const win = st.system === "windows";
  const missing = !!(f && !f.ok && st.system);
  $("#ocrTitle").textContent = !missing ? "Idiomas y OCR" : f.engine === "paddlevl" ? "Falta descargar PaddleOCR-VL" : win ? `Falta el OCR de ${f.name} en Windows` : `Falta el lector de texto de ${f.name}`;
  $("#ocrMuteRow").hidden = !(missing && OCR.reason === "auto");
  $("#ocrUseAi").hidden = !(missing && S.cfg && S.cfg.mode === "local");
  let h = "";
  if (missing && f.engine === "paddlevl") {
    h += `<p>Para leer <b>${esc(f.name.toLowerCase())}</b> elegiste <b>PaddleOCR-VL</b> (⚙ Configuración), y todavía no está descargado.
      Se descarga <b>una sola vez</b> (~1.9 GB) y sirve para todos los idiomas menos el japonés.</p>`;
  } else if (missing && win) {
    h += `<p>Para leer <b>${esc(f.name.toLowerCase())}</b> en modo <b>Local</b> (y con «Leer zona» usando el OCR), el programa usa el
      lector de texto que trae Windows, y en este PC no está ese idioma. Se instala <b>una sola vez</b>, es gratis y pesa poco.</p>`;
  } else if (missing) {
    h += `<p>Para leer <b>${esc(f.name.toLowerCase())}</b> en modo <b>Local</b> (y con «Leer zona» usando el OCR), el programa usa
      RapidOCR, que necesita el modelo del ${esc(f.group_name || "idioma")}. Se descarga <b>una sola vez</b> (~${f.mb || 8} MB) y sirve
      también para los otros idiomas del mismo alfabeto.</p>`;
  } else {
    h += `<p class="help" style="margin:0 0 10px">En modo <b>IA con imagen</b> no hace falta nada: la IA lee la página.
      En modo <b>Local</b>, el japonés lo lee manga-ocr (viene con el programa) y los demás idiomas, ${st.ocr_engine === "paddlevl"
        ? "PaddleOCR-VL, un modelo de visión que corre en tu PC (se descarga una vez)" : win
        ? "el lector de texto de Windows, que necesita el paquete de cada idioma"
        : "RapidOCR, que necesita el modelo de cada alfabeto (se descarga una vez)"}.</p>`;
  }
  if (st.error) h += `<p class="help">${esc(st.error)}</p>`;
  const pv = st.paddlevl || {};
  const engName = { auto: win ? "automático (RapidOCR si está su modelo; si no, el de Windows)" : "RapidOCR", rapid: "RapidOCR",
    windows: "OCR de Windows", paddlevl: "PaddleOCR-VL siempre", paddlevl_zone: "PaddleOCR-VL en «Leer zona»" }[st.ocr_engine] || st.ocr_engine;
  if (win || /^paddlevl/.test(st.ocr_engine)) h += `<p class="help">${st.rapid_available || /^paddlevl/.test(st.ocr_engine)
    ? `Lector elegido para los demás idiomas: <b>${engName}</b> (se cambia en ⚙ Configuración). RapidOCR lee mejor las letras de cómic que el de Windows; PaddleOCR-VL, mejor que los dos.`
    : "RapidOCR (lee mejor las letras de cómic que el OCR de Windows) no está instalado: cierra el programa y vuelve a ejecutar <b>instalar.bat</b>."}</p>`;
  if (/^paddlevl/.test(st.ocr_engine) && !pv.ok)
    h += `<p class="help">Falta descargar PaddleOCR-VL (~${Math.round(pv.mb || 1900).toLocaleString("es")} MB, una sola vez). ${pv.installing
      ? `<b>Descargando…</b> ${pv.total ? `${Math.round(pv.done / 1e6)} de ${Math.round(pv.total / 1e6)} MB` : ""}`
      : `<button class="small" data-pvl-get>${pv.error ? "Reintentar" : "Descargar PaddleOCR-VL"}</button>${pv.error ? ` <span class="ocr-st no">${esc(pv.error)}</span>` : ""}`}</p>`;
  h += '<div class="ocr-list">';
  for (const l of st.langs) {
    const eng = l.engine === "manga-ocr" ? "manga-ocr · viene con el programa" : l.engine === "paddlevl" ? "PaddleOCR-VL"
      : l.engine === "rapidocr" ? `RapidOCR · ${l.group_name}` : "Lector de texto de Windows";
    let state, btn = "";
    if (l.engine === "paddlevl" && pv.installing) state = '<span class="ocr-st work">Descargando…</span>';
    else if (l.installing) state = '<span class="ocr-st work">Instalando…</span>';
    else if (l.ok) state = '<span class="ocr-st ok">✓ Listo</span>';
    else {
      state = '<span class="ocr-st no">Falta</span>';
      if (l.engine === "paddlevl") btn = "";  // el botón de descarga va arriba (uno solo para todos)
      else if (l.engine !== "manga-ocr" && (st.can_install || (l.engine === "rapidocr" && st.rapid_available)))
        btn = `<button class="small" data-ocr-inst="${l.code}"${l.engine === "rapidocr" && win ? ' data-ocr-eng="rapid"' : ""}>Instalar</button>`;
    }
    // en Windows: descargar también el modelo de RapidOCR (lee mejor las letras de cómic que el de Windows)
    if (win && l.group && st.rapid_available && !l.rapid_ok && l.engine !== "rapidocr")
      btn += ` <button class="small" data-ocr-inst="${l.code}" data-ocr-eng="rapid" title="Descarga el modelo de RapidOCR del ${esc(l.group_name)} (~${l.mb} MB, una vez)">${l.rapid_installing ? "Descargando…" : "Descargar RapidOCR"}</button>`;
    h += `<div class="ocr-row${l.code === OCR.focus ? " focus" : ""}"><b>${esc(l.name)}</b><span class="muted">${eng}</span>${state}<span>${btn}</span></div>`;
  }
  h += "</div>";
  const any = st.langs.filter((l) => l.engine !== "manga-ocr" && !l.ok);
  if (st.system === "rapidocr" && any.length && st.can_install) {
    h += `<p class="help">«Instalar» descarga el modelo de ese alfabeto (necesita internet, una sola vez) y queda en
      <code>data/modelos/rapidocr</code>. Un mismo modelo sirve para todos los idiomas de su alfabeto: por ejemplo, el de alfabeto latino
      lee español, polaco, turco y los demás.</p>`;
  }
  if (win && any.length) {
    if (!st.can_install && S.remote) h += `<p class="help">Para instalarlos, abre esta ventana en el PC: ahí Windows pide el permiso de administrador.</p>`;
    else if (st.can_install) h += `<p class="help">«Instalar» abre el aviso de Windows para dar permiso de administrador; acéptalo y espera un momento (necesita internet).</p>`;
    const ex = (f && !f.ok && f.capability) ? f : any[0];
    h += `<details class="ocr-manual"><summary>Instalarlo a mano</summary>
      <ol><li>Abre la <b>Configuración</b> de Windows → <b>Hora e idioma</b> → <b>Idioma y región</b>.</li>
      <li><b>Agregar un idioma</b> → elige <b>${esc(ex.name)}</b>.</li>
      <li>En las opciones basta con <b>Reconocimiento óptico de caracteres</b>; lo demás puedes desmarcarlo (no cambia el idioma de tu Windows).</li></ol>
      <p>O en <b>PowerShell como administrador</b>:</p>
      <div class="row"><input type="text" readonly id="ocrCmd" value="Add-WindowsCapability -Online -Name &quot;${esc(ex.capability)}&quot;"><button class="small" id="ocrCopy">Copiar</button></div>
      </details>`;
  }
  $("#ocrBody").innerHTML = h;
  const fr = $("#ocrBody").querySelector(".ocr-row.focus");
  if (fr) { const ls = fr.parentElement; ls.scrollTop = fr.offsetTop - ls.offsetTop - (ls.clientHeight - fr.offsetHeight) / 2; }
  $("#ocrBody").querySelectorAll("[data-ocr-inst]").forEach((b) => (b.onclick = () => installOcr(b.dataset.ocrInst, b.dataset.ocrEng)));
  $("#ocrBody").querySelectorAll("[data-pvl-get]").forEach((b) => (b.onclick = () => pvlDownload()));
  if (pv.installing) { clearTimeout(pvlPoll); pvlPoll = setTimeout(pvlRefresh, 1500); }
  const cp = $("#ocrCopy");
  if (cp) cp.onclick = async () => {
    const t = $("#ocrCmd");
    try { await navigator.clipboard.writeText(t.value); } catch (_) { t.select(); document.execCommand("copy"); }
    toast("Comando copiado");
  };
}
async function installOcr(code, engine) {
  try {
    await api("/api/ocr/install", { method: "POST", json: { lang: code, engine } });
  } catch (e) { toast(e.message, true); return; }
  const win = OCR.st && OCR.st.system === "windows" && engine !== "rapid";
  toast(win ? "Windows va a pedir permiso de administrador: acepta en el aviso de Windows." : "Descargando el lector de texto…", false, 6000);
  OCR.waiting = { code, t0: Date.now() };
  try { const st0 = await ocrStatus(true); if (!$("#ocrDlg").hidden) renderOcr(st0); } catch (_) {}
  clearInterval(OCR.poll);
  OCR.poll = setInterval(async () => {
    let st;
    try { st = await ocrStatus(true); } catch (_) { return; }
    if (!$("#ocrDlg").hidden) renderOcr(st);
    const l = st.langs.find((x) => x.code === code);
    if (!l) return;
    const done = (msg, err) => { clearInterval(OCR.poll); OCR.waiting = null; toast(msg, err, 7000); };
    if (l.ok || (engine === "rapid" && l.rapid_ok)) return done(`Listo: el lector de texto de ${l.name.toLowerCase()} quedó instalado.`);
    if (l.installing) return;
    if (l.install_rc === 5) return done("Se canceló el permiso de administrador: no se instaló nada.", true);
    if (l.install_rc === 0) {  // terminó bien: se revisa un par de veces más antes de pedir reiniciar
      OCR.waiting.okChecks = (OCR.waiting.okChecks || 0) + 1;
      if (OCR.waiting.okChecks < 3) return;
      return done(`Windows terminó, pero todavía no muestra el ${l.name.toLowerCase()}: cierra y vuelve a abrir el programa.`, true);
    }
    if (l.install_error) return done(`No se pudo instalar: ${l.install_error}`, true);
    if (l.install_rc !== undefined) return done(`No se pudo instalar (código ${l.install_rc}). Prueba a mano: Ayuda → Idiomas y OCR → «Instalarlo a mano».`, true);
    if (Date.now() - OCR.waiting.t0 > 6 * 60000) done("La instalación está tardando demasiado. Revisa «Instalarlo a mano».", true);
  }, 3000);
}
// aviso en el momento justo: modo local + un idioma que necesita el OCR de Windows y no está
async function checkOcrNeed() {
  const src = $("#srcLang").value;
  if (!S.cfg || S.cfg.mode !== "local" || !src || src === "ja" || src === "auto") return;
  if ((prefs.ocrMute || []).includes(src) || OCR.warned[src]) return;
  try {
    const st = await ocrStatus();
    const l = st.langs.find((x) => x.code === src);
    if (!st.system || st.error || !l || l.ok) return;
    OCR.warned[src] = true;
    openOcr(src, "auto");
  } catch (_) {}
}
$("#ocrClose").onclick = () => ($("#ocrDlg").hidden = true);
$("#ocrMute").onchange = () => {
  const list = new Set(prefs.ocrMute || []);
  if ($("#ocrMute").checked) list.add(OCR.focus); else list.delete(OCR.focus);
  prefs.ocrMute = [...list]; savePrefs();
};
$("#ocrUseAi").onclick = async () => {
  try {
    await api("/api/config", { method: "POST", json: { ...S.cfg, mode: "ai" } });
    S.cfg.mode = "ai";
    $("#ocrDlg").hidden = true;
    toast("Listo: ahora la IA lee la página (modo «IA con imagen»). Se cambia en ⚙ Configuración.");
  } catch (e) { toast(e.message, true); }
};
$("#cfgOcrLink").onclick = (e) => { e.preventDefault(); openOcr($("#srcLang").value); };
$("#srcLang").addEventListener("change", () => { checkOcrNeed(); saveWorkLang(); });

// ---------- inicio ----------
async function init() {
  buildMenus();
  buildToolbox();
  setTool(S.tool);
  layoutMode();
  applyPanels();
  if (typeof wsInit === "function") wsInit();  // espacio de trabajo: el perfil de esta persona (workspace.js)
  const r = await api("/api/config");
  S.cfg = r.config; S.engines = r.engines; S.langs = r.languages;
  S.remote = !!r.remote;  // abierto desde otro dispositivo de la red (móvil, tablet)
  S.platform = r.platform || "windows";
  const NAMES = { auto: "Detectar", ja: "Japonés", ko: "Coreano", zh: "Chino simplificado", "zh-Hant": "Chino tradicional",
    en: "Inglés", es: "Español", pt: "Portugués", fr: "Francés", de: "Alemán", it: "Italiano", ru: "Ruso",
    ar: "Árabe", bs: "Bosnio", bg: "Búlgaro", cs: "Checo", hr: "Croata", da: "Danés", sk: "Eslovaco", sl: "Esloveno",
    fi: "Finés", el: "Griego", hu: "Húngaro", nl: "Neerlandés", nb: "Noruego", pl: "Polaco", ro: "Rumano",
    "sr-Cyrl": "Serbio (cirílico)", "sr-Latn": "Serbio (latino)", sv: "Sueco", tr: "Turco" };
  const srcOnly = new Set(r.source_only || []);  // idiomas que se pueden leer, pero no elegir como destino
  for (const k of Object.keys(S.langs)) {
    $("#srcLang").add(new Option(NAMES[k] || k, k));
    if (k !== "auto" && !srcOnly.has(k)) $("#tgtLang").add(new Option(NAMES[k] || k, k));
  }
  const saved = JSON.parse(localStorage.getItem("mt_opts") || "{}");
  $("#srcLang").value = saved.source || "ja";
  $("#tgtLang").value = saved.target || "es";
  $("#optSfx").checked = !!saved.sfx; $("#optBg").checked = !!saved.bg_text;
  if (saved.ctx === false) $("#optCtx").checked = false;
  $("#optMem").checked = !!saved.memory; $("#optLearn").checked = !!saved.learn;
  for (const [k, v] of Object.entries(S.engines)) $("#cfgEngine").add(new Option(v, k));
  // las cuatro variantes de Comic Neue (normal, negrita y sus cursivas): sin la normal, quitar la negrita no cambiaba nada
  try {
    await Promise.all([`700 20px "Comic Neue"`, `400 20px "Comic Neue"`, `italic 400 20px "Comic Neue"`,
      `italic 700 20px "Comic Neue"`, `20px Bangers`].map((f) => document.fonts.load(f)));
  } catch (_) {}
  loadFonts();
  loadBrushes();
  await loadProjects();
  if (!meUser()) openUserDlg(true); else await syncTick();  // la versión desde la que se reciben cambios
  S.pages = await api("/api/pages");
  for (const p of S.pages) { normalizeState(p); syncBase(p); if (p.status === "work") p.status = "pending"; }
  buildPageList(); renderWho();
  await workLang();
  await openPage(S.pages[0]?.id || null);
  if (!S.cfg.engines[S.cfg.engine]?.key && S.cfg.engine !== "ollama" && S.cfg.engine !== "chatgpt") setTimeout(() => toast("Primero abre ⚙ Configuración y pega tu API key."), 600);
  setTimeout(checkOcrNeed, 1200);
}
// ---------- varios usuarios a la vez: sincronizar globos y avisar quién está ----------
// Cada página recuerda cómo la tiene el programa («base»). Al guardar se mandan solo los globos que cambiaron;
// cada 2 s se pregunta qué cambiaron los demás y se mezcla: lo que uno está cambiando y todavía no guardó se
// respeta, lo demás se toma del programa. El texto que otra persona tiene elegido queda bloqueado para el resto.
const otherOf = (st) => ({ strokes: st.strokes, paint: st.paint, vis: st.vis, groups: st.groups || [] });
function syncBase(p, st = stateForSave(p)) {
  p._base = { b: new Map(st.bubbles.map((b) => [b.id, JSON.stringify(b)])), o: JSON.stringify(otherOf(st)),
    order: st.bubbles.map((b) => b.id).join("|") };
}
function syncPatch(p, st) {
  const B = p._base;
  if (!B) return { upd: st.bubbles, del: [], order: st.bubbles.map((b) => b.id), other: otherOf(st) };
  const ids = new Set(), upd = [];
  for (const b of st.bubbles) { ids.add(b.id); if (B.b.get(b.id) !== JSON.stringify(b)) upd.push(b); }
  const order = st.bubbles.map((b) => b.id);
  const o = otherOf(st);
  return { upd, del: [...B.b.keys()].filter((id) => !ids.has(id)),
    ...(order.join("|") !== B.order ? { order } : {}), ...(JSON.stringify(o) !== B.o ? { other: o } : {}) };
}
// lo que cambió otra persona en el programa (sp = la página como la tiene el programa), sin perder lo propio
function mergeRemote(p, sp, force = []) {
  const tmp = { state: sp.state || {} };
  normalizeState(tmp);
  const ss = stateForSave(tmp);
  const B = p._base || { b: new Map(), o: "", order: "" };
  const local = stateForSave(p);
  const lj = new Map(local.bubbles.map((b) => [b.id, JSON.stringify(b)]));
  const rj = new Map(ss.bubbles.map((b) => [b.id, JSON.stringify(b)]));
  const dirty = (id) => !force.includes(id) && lj.get(id) !== B.b.get(id);
  const lobj = new Map(p.state.bubbles.map((b) => [b.id, b]));
  const robj = new Map(tmp.state.bubbles.map((b) => [b.id, b]));
  // cambios de los demás (para el historial de deshacer)
  const remUpd = [...rj.keys()].filter((id) => rj.get(id) !== B.b.get(id));
  const remDel = [...B.b.keys()].filter((id) => !rj.has(id));
  if (!remUpd.length && !remDel.length && JSON.stringify(otherOf(ss)) === B.o && ss.bubbles.map((b) => b.id).join("|") === B.order
      && sp.status === p.status) { syncBase(p, ss); return false; }
  const localOrder = local.bubbles.map((b) => b.id);
  const order = localOrder.join("|") !== B.order ? localOrder : ss.bubbles.map((b) => b.id);
  const ids = [...new Set([...order, ...ss.bubbles.map((b) => b.id), ...localOrder])];
  const out = [];
  for (const id of ids) {
    const inL = lobj.has(id), inR = robj.has(id), inB = B.b.has(id);
    if (inL && inR) {
      const lo = lobj.get(id);
      if (!dirty(id) && lj.get(id) !== rj.get(id)) {  // se actualiza el mismo objeto: el panel que lo muestra sigue conectado
        for (const k of Object.keys(lo)) delete lo[k];
        Object.assign(lo, robj.get(id));
      }
      out.push(lo);
    }
    else if (inR) { if (!(inB && dirty(id))) out.push(robj.get(id)); }        // otro lo agregó (o yo lo borré)
    else if (inL && (!inB || dirty(id))) out.push(lobj.get(id));              // mío y nuevo, o cambiado por mí
  }
  p.state.bubbles = out;
  const takeOther = JSON.stringify(otherOf(local)) === B.o;
  if (takeOther) Object.assign(p.state, JSON.parse(JSON.stringify(otherOf(ss))));
  p.status = sp.status;
  normalizeState(p);
  // historial: los cambios de los demás pasan a todos los pasos, para que deshacer no los borre
  const h = S.H[p.id];
  if (h) {
    const remOther = JSON.stringify(otherOf(ss)) !== B.o;
    for (const it of h.list) {
      const s0 = JSON.parse(it.json);
      s0.bubbles = s0.bubbles.filter((b) => !remDel.includes(b.id));
      for (const id of remUpd) {
        const nb = JSON.parse(rj.get(id)), i = s0.bubbles.findIndex((b) => b.id === id);
        if (i >= 0) s0.bubbles[i] = nb; else s0.bubbles.push(nb);
      }
      if (remOther) Object.assign(s0, otherOf(ss));
      it.json = JSON.stringify(s0);
    }
    if (h.list[h.idx]) h.list[h.idx].json = JSON.stringify(stateForSave(p));
  }
  syncBase(p, ss);
  if (S.sel && S.sel.kind === "text" && p.id === S.cur && !p.state.bubbles.some((b) => b.id === S.sel.id)) S.sel = null;
  return true;
}
async function syncPull(pid, force = []) {
  const p = S.pages.find((q) => q.id === pid);
  if (!p) return syncIndex();
  let sp;
  try { sp = await api(`/api/pages/${pid}`); } catch (_) { return; }
  if (!mergeRemote(p, sp, force)) return;
  buildPageList();
  if (p.id === S.cur) syncRefresh();
}
// redibuja tras un cambio de otra persona, sin tocar el panel de propiedades si estás escribiendo ahí
function syncRefresh() {
  buildLayers(); buildHistory(); updateDocTab();
  const pr = $("#props");
  if (!(pr && pr.contains(document.activeElement))) buildProps();
  render2();
}
// la lista de páginas cambió (otra persona agregó, quitó u ordenó páginas)
async function syncIndex() {
  let list;
  try { list = await api("/api/pages"); } catch (_) { return; }
  const mine = new Map(S.pages.map((p) => [p.id, p]));
  S.pages = list.map((sp) => {
    const p = mine.get(sp.id);
    if (!p) { normalizeState(sp); syncBase(sp); return sp; }
    mergeRemote(p, sp);
    Object.assign(p, { name: sp.name, skip: sp.skip, url: sp.url });
    return p;
  });
  for (const id of mine.keys()) if (!S.pages.some((p) => p.id === id)) delete S.H[id];
  buildPageList();
  if (S.cur && !S.pages.some((p) => p.id === S.cur)) { toast("Otra persona quitó la página que tenías abierta."); await openPage(S.pages[0]?.id || null); }
  else if (curPage()) syncRefresh();
}
// quién tiene elegido un texto (otra persona): queda bloqueado para los demás
function lockOwner(p, id) {
  return p && id ? SYNC.users.find((u) => u.page === p.id && u.sel === id) || null : null;
}
async function syncTick() {
  if (SYNC.busy || !S.project) return;
  const u = meUser();
  if (!u) return;
  SYNC.busy = true;
  try {
    const p = curPage(), sb = p && selBubble(p);
    const r = await api("/api/sync", { method: "POST", json: { since: SYNC.since, page: S.cur || null, sel: sb ? sb.id : null,
      editing: !!(sb && document.activeElement && document.activeElement.closest && document.activeElement.closest("#props")),
      name: u.name, color: u.color, user: u.id, bg: BG } });
    const first = SYNC.since < 0;
    const sig0 = JSON.stringify(SYNC.users.map((o) => [o.id, o.page, o.color, o.name]));
    SYNC.since = r.rev; SYNC.users = r.users || []; SYNC.elsewhere = r.elsewhere || [];
    if (JSON.stringify(SYNC.users.map((o) => [o.id, o.page, o.color, o.name])) !== sig0) buildPageList();
    if (!first) {
      if (r.index) await syncIndex();
      for (const pid of r.pages || []) if (S.pages.some((q) => q.id === pid)) await syncPull(pid);
    }
    if (sb && r.lock === false && S.sel && S.sel.id === sb.id) {
      const o = lockOwner(p, sb.id);
      select(null);
      toast(`${o ? o.name : "Otra persona"} ya estaba editando ese texto.`, true);
    }
    renderWho(); drawUI();
  } catch (_) { /* sin conexión: se reintenta en el próximo ciclo */ }
  finally { SYNC.busy = false; }
}
function syncSoon() { clearTimeout(SYNC.soon); SYNC.soon = setTimeout(syncTick, 120); }
setInterval(syncTick, 2000);
const mkEl = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };
// quién está conectado: círculos con la inicial y el color de cada uno (tocar uno lleva a su página)
function renderWho() {
  const box = $("#who");
  if (!box) return;
  const u = meUser();
  box.innerHTML = "";
  const dot = (x, title, me) => {
    const d = mkEl("button", "who-dot" + (me ? " me" : ""));
    d.style.background = x.color; d.textContent = (x.name || "?").trim().charAt(0).toUpperCase();
    d.title = title;
    return d;
  };
  for (const o of SYNC.users) {
    const pg = S.pages.findIndex((q) => q.id === o.page);
    const b = pg >= 0 && o.sel ? S.pages[pg].state.bubbles.find((x) => x.id === o.sel) : null;
    const d = dot(o, `${o.name}${pg >= 0 ? ` · página ${pg + 1}` : ""}${b ? ` · editando «${bubbleName(b)}»` : ""}`);
    d.onclick = () => { if (pg >= 0 && o.page !== S.cur) openPage(o.page); };
    box.appendChild(d);
  }
  if (SYNC.elsewhere.length) {
    const e = mkEl("span", "who-more"); e.textContent = `+${SYNC.elsewhere.length}`;
    e.title = `En otros capítulos: ${SYNC.elsewhere.join(", ")}`; box.appendChild(e);
  }
  if (u) {
    const d = dot(u, `Tú: ${u.name} (toca para cambiar tu nombre o color)`, true);
    d.onclick = () => openUserDlg(); box.appendChild(d);
  }
}
// nombre y color de esta persona (se pide la primera vez)
function openUserDlg(first = false) {
  const u = meUser() || { id: uid() + uid(), name: "", color: USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)] };
  const dlg = $("#userDlg");
  $("#userName").value = u.name;
  const sw = $("#userColors");
  sw.innerHTML = "";
  let color = u.color;
  for (const c of USER_COLORS) {
    const b = mkEl("button", "user-sw" + (c === color ? " on" : ""));
    b.style.background = c; b.title = c;
    b.onclick = (e) => { e.preventDefault(); color = c; sw.querySelectorAll(".user-sw").forEach((x) => x.classList.toggle("on", x === b)); };
    sw.appendChild(b);
  }
  $("#userCancel").hidden = first;
  dlg.hidden = false;
  setTimeout(() => $("#userName").focus(), 50);
  const done = () => {
    const name = $("#userName").value.trim().slice(0, 40);
    if (!name) { $("#userName").focus(); return; }
    localStorage.setItem("mt_user", JSON.stringify({ ...u, name, color }));
    dlg.hidden = true; renderWho(); syncSoon();
  };
  $("#userOk").onclick = (e) => { e.preventDefault(); done(); };
  $("#userName").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); done(); } e.stopPropagation(); };
  $("#userCancel").onclick = (e) => { e.preventDefault(); dlg.hidden = true; };
}
init().then(() => { if (BG) prpWorker(); }).catch((e) => { toast("Error al iniciar: " + e.message, true); if (BG) parent.postMessage({ prp: "fin", res: [], fail: e.message }, location.origin); });
