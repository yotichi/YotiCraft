"use strict";
/* Capas de píxeles (como las de Krita): lo pintado queda como píxeles en un lienzo del tamaño de la página.
   - En el estado de la página la capa guarda solo su versión («px»); los píxeles van aparte, en
     data/projects/<proyecto>/raster/<página>_<capa>_<versión>.png.
   - Mientras pintas, el trazo se ve encima de la capa; al soltar, se «hornea» en los píxeles.
   - Deshacer: cada trazo guarda solo el rectángulo que cambió (antes y después), como Krita, así que deshacer y
     rehacer son al tiro y no hace falta una copia de la página entera por paso.
   - Al guardar se mandan al programa solo esos rectángulos (el programa los pega sobre la versión anterior);
     si no se puede, la capa entera. */

const RS = new Map();                        // `${página}:${capa}` -> { canvas, rev, nodes, server, … }
const RS_LIMIT = 400 * 1024 * 1024;          // memoria para deshacer (rectángulos antes/después)
let rsBytes = 0, rsTick = 0;
const isRaster = (l) => !!l && l.kind === "raster";
const rsKey = (p, l) => p.id + ":" + l.id;
const rsUid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function rasterUrl(p, l, rev) { return p.url.replace(/\/pages\/[^/]*$/, "") + `/raster/${p.id}_${l.id}_${rev}.png`; }

function rsEntry(p, l) {
  const k = rsKey(p, l);
  let E = RS.get(k);
  if (!E || E.w !== p.w || E.h !== p.h) {
    E = { page: p.id, canvas: newCanvas(p.w, p.h), w: p.w, h: p.h, rev: "", nodes: new Map([["", { rev: "", parent: null }]]),
      server: new Set([""]), loadingRev: null, used: 0 };
    RS.set(k, E);
  }
  E.used = ++rsTick;
  return E;
}
// el lienzo de la capa en la versión que pide el estado (o null mientras se carga)
function rasterCanvas(p, l) {
  const E = rsEntry(p, l), want = l.px || "";
  if (E.rev === want || rsSeek(E, want)) return E.canvas;
  if (E.loadingRev !== want) rsLoad(p, l, E, want);
  return null;
}
// va de la versión actual a otra por los rectángulos guardados (sube con «antes» y baja con «después»)
function rsSeek(E, target) {
  if (E.rev === target) return true;
  if (!E.nodes.has(target) || !E.nodes.has(E.rev)) return false;
  const anc = new Set();
  for (let r = target; r != null; r = E.nodes.get(r) ? E.nodes.get(r).parent : null) { if (anc.has(r)) return false; anc.add(r); }
  const up = [];
  let c = E.rev;
  while (!anc.has(c)) {
    const n = E.nodes.get(c);
    if (!n || n.parent == null || n.gone) return false;
    up.push(n); c = n.parent;
  }
  const down = [];
  for (let r = target; r !== c; ) { const n = E.nodes.get(r); if (!n || n.gone) return false; down.push(n); r = n.parent; }
  const g = E.canvas.getContext("2d");
  const put = (n, img) => { g.clearRect(n.x, n.y, n.w, n.h); if (img) g.drawImage(img, n.x, n.y); };
  for (const n of up) put(n, n.before);
  for (const n of down.reverse()) put(n, n.after);
  E.rev = target;
  return true;
}
function rsLoad(p, l, E, want) {
  E.loadingRev = want;
  (async () => {
    if (!want) { E.canvas.getContext("2d").clearRect(0, 0, E.w, E.h); E.rev = ""; return; }
    const r = await fetch(rasterUrl(p, l, want));
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
    const bm = await createImageBitmap(await r.blob());
    if (E.loadingRev !== want) return;
    const g = E.canvas.getContext("2d");
    g.clearRect(0, 0, E.w, E.h); g.drawImage(bm, 0, 0);
    if (bm.close) bm.close();
    E.rev = want;
    if (!E.nodes.has(want)) E.nodes.set(want, { rev: want, parent: null });
    E.server.add(want);
  })().then(() => {
    if (E.loadingRev === want) E.loadingRev = null;
    onImageLoaded();
  }, (e) => {
    if (E.loadingRev !== want) return;
    if (e.status === 404) {  // el archivo no está: la capa queda vacía (y se guarda así), para no reintentar sin fin
      E.canvas.getContext("2d").clearRect(0, 0, E.w, E.h);
      E.rev = want;
      if (!E.nodes.has(want)) E.nodes.set(want, { rev: want, parent: null });
      E.loadingRev = null;
      toast(`No se encontraron los píxeles de la capa «${l.name}»: queda vacía.`, true);
      onImageLoaded();
      return;
    }
    // falló la red (p. ej. la tablet por wifi): se reintenta, y mientras tanto no se pinta ni se guarda esa capa
    if (!E.warned) { E.warned = true; toast(`No se pudieron cargar los píxeles de la capa «${l.name}» (${e.message}). Reintentando…`, true); }
    setTimeout(() => { if (E.loadingRev === want) { E.loadingRev = null; onImageLoaded(); } }, 2500);
  });
}
// espera a que todas las capas de píxeles de la página estén listas (para exportar o borrar con IA)
async function rsEnsure(p) {
  for (const l of (p.state && p.state.paint) || []) {
    if (!isRaster(l)) continue;
    for (let i = 0; i < 300 && !rasterCanvas(p, l); i++) await new Promise((r) => setTimeout(r, 30));
  }
}

// ---------- cambiar los píxeles (un paso del historial) ----------
function rsCopy(src, x, y, w, h) { const c = newCanvas(w, h); c.getContext("2d").drawImage(src, x, y, w, h, 0, 0, w, h); return c; }
// draw(ctx) pinta sobre la capa; rect: la zona que puede cambiar. Devuelve false si la capa no está lista.
function rsApply(p, l, rect, draw) {
  const E = rsEntry(p, l), cur = l.px || "";
  if (E.rev !== cur && !rsSeek(E, cur)) return false;
  let [x, y, w, h] = rect;
  const X0 = Math.max(0, Math.floor(x)), Y0 = Math.max(0, Math.floor(y));
  const X1 = Math.min(E.w, Math.ceil(x + w)), Y1 = Math.min(E.h, Math.ceil(y + h));
  if (X1 <= X0 || Y1 <= Y0) return true;  // fuera de la página: no cambia nada
  x = X0; y = Y0; w = X1 - X0; h = Y1 - Y0;
  const before = rsCopy(E.canvas, x, y, w, h);
  const g = E.canvas.getContext("2d");
  g.save(); draw(g); g.restore();
  const after = rsCopy(E.canvas, x, y, w, h);
  const rev = rsUid();
  E.nodes.set(rev, { rev, parent: cur, x, y, w, h, before, after, t: ++rsTick });
  rsBytes += w * h * 8;
  E.rev = rev;
  l.px = rev;
  rsTrim();
  return true;
}
function rsTrim() {  // libera los pasos más viejos si se pasa del límite (esos ya no se deshacen al tiro)
  if (rsBytes <= RS_LIMIT) return;
  const all = [];
  for (const E of RS.values()) for (const n of E.nodes.values()) if (n.before && !n.gone) all.push([n, E]);
  all.sort((a, b) => a[0].t - b[0].t);
  for (const [n, E] of all) {
    if (rsBytes <= RS_LIMIT * 0.8) break;
    if (n.rev === E.rev) continue;
    n.before = n.after = null; n.gone = true;
    rsBytes -= n.w * n.h * 8;
  }
}
// el rectángulo que ocupa un trazo (con lo que el pincel desparrama: dispersión, máscara, segunda punta…)
function strokeRect(s, p) {  // con simetría: el rectángulo que cubre el trazo y todos sus reflejos
  const rect = strokeRectOne(s, p), sym = strokeSym(s);
  if (!sym) return rect;
  const [x, y, w, h] = rect;
  let x0 = x, y0 = y, x1 = x + w, y1 = y + h;
  for (const [fx, fy] of symTransforms(sym)) {
    const rx = fx === -1 ? 2 * sym.x - x - w : x, ry = fy === -1 ? 2 * sym.y - y - h : y;
    x0 = Math.min(x0, rx); y0 = Math.min(y0, ry); x1 = Math.max(x1, rx + w); y1 = Math.max(y1, ry + h);
  }
  return [x0, y0, x1 - x0, y1 - y0];
}
function strokeRectOne(s, p) {
  if (s.type === "patch") return [s.x, s.y, s.w, s.h];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const r = (s.size || 1) / 2 + 2;
  for (const q of s.pts || []) { x0 = Math.min(x0, q[0] - r); y0 = Math.min(y0, q[1] - r); x1 = Math.max(x1, q[0] + r); y1 = Math.max(y1, q[1] + r); }
  if (s.engine === 2 && typeof strokeCache !== "undefined") {
    const st = strokeCache.get(strokeKey(s));
    if (st) {
      if (st.dualOut) { const o = st.dualOut; x0 = Math.min(x0, o.x); y0 = Math.min(y0, o.y); x1 = Math.max(x1, o.x + o.c.width); y1 = Math.max(y1, o.y + o.c.height); }
      const b = st.bbox;
      if (b && isFinite(b[0])) { x0 = Math.min(x0, b[0] - 2); y0 = Math.min(y0, b[1] - 2); x1 = Math.max(x1, b[2] + 2); y1 = Math.max(y1, b[3] + 2); }
      if (st.cropped && st.canvas && st.canvas.width > 1) {
        x0 = Math.min(x0, st.ox); y0 = Math.min(y0, st.oy); x1 = Math.max(x1, st.ox + st.canvas.width); y1 = Math.max(y1, st.oy + st.canvas.height);
      }
    }
  }
  return isFinite(x0) ? [x0, y0, x1 - x0, y1 - y0] : [0, 0, 0, 0];
}
let rsDummy = null;
// pasa un trazo terminado a los píxeles de su capa y lo saca de la lista de trazos
function rsBakeStroke(p, s) {
  const l = p.state.paint.find((x) => x.id === s.layer);
  if (!isRaster(l)) return false;
  const base = imgNow(p.url);
  // un dibujo de prueba deja listo el trazo terminado (afinado del final, recorte, segunda punta…)
  if (!rsDummy) rsDummy = newCanvas(1, 1);
  if (drawStroke(rsDummy.getContext("2d"), s, base, p) === false) return false;  // falta cargar una punta: queda como trazo
  const sc = s.engine === 2 && strokeCache.get(strokeKey(s));
  let ok;
  if (sc && sc.sm) {  // mezcla de color: el resultado ya está hecho (en la tarjeta de video); se copia lo que cambió
    const sm = sc.sm, b = sm.bbox;
    const cv = smShow(sm, null);
    const br = [b[0], b[1], b[2] - b[0], b[3] - b[1]];
    ok = !isFinite(b[0]) || (cv && rsApply(p, l, br, (g) => {
      const pre = hasClip(s) && clipGrab(g.canvas, br);
      g.save();
      g.beginPath(); g.rect(br[0], br[1], br[2], br[3]); g.clip();
      g.clearRect(br[0], br[1], br[2], br[3]);
      g.drawImage(cv, 0, 0);
      g.restore();
      if (pre) clipMix(g, s._clip, pre.x, pre.y, pre.w, pre.h, pre.c, pre.x, pre.y);
    }));
    smEnd(sm); sc.sm = null;
  } else {
    const sr = strokeRect(s, p);
    ok = rsApply(p, l, sr, (g) => {
      const pre = hasClip(s) && clipGrab(g.canvas, sr);  // dentro de una selección: fuera de ella queda como estaba
      drawStroke(g, s, base, p);
      if (pre) clipMix(g, s._clip, pre.x, pre.y, pre.w, pre.h, pre.c, pre.x, pre.y);
    });
  }
  if (!ok) return false;
  p.state.strokes = p.state.strokes.filter((q) => q !== s);
  return true;
}
// los trazos que hayan quedado sin hornear en capas de píxeles (p. ej. si faltaba una punta al soltar)
function rsBakePending(p) {
  let n = 0;
  for (const s of p.state.strokes.slice()) {
    if (s === liveBrushStroke || s.type === "magic") continue;
    const l = p.state.paint.find((x) => x.id === s.layer);
    if (isRaster(l) && rsBakeStroke(p, s)) n++;
  }
  return n;
}
function rsClear(p, l) {
  return rsApply(p, l, [0, 0, p.w, p.h], (g) => g.clearRect(0, 0, p.w, p.h));
}
// una copia de la capa en otra (duplicar o convertir): versión nueva, sin pasos para atrás
function rsSetFrom(p, l, src) {
  const E = rsEntry(p, l), rev = rsUid();
  const g = E.canvas.getContext("2d");
  g.clearRect(0, 0, E.w, E.h);
  if (src) g.drawImage(src, 0, 0);
  E.nodes.set(rev, { rev, parent: null });
  E.rev = rev;
  l.px = rev;
}

// ---------- guardar en el programa ----------
const canvasPng = (c) => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("no se pudo convertir a PNG"))), "image/png"));
async function rsUpload(p, l, fields, canvas) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append("file", await canvasPng(canvas), "capa.png");
  const r = await fetch(`/api/pages/${p.id}/raster`, { method: "POST", body: fd, headers: syncHeaders() });
  if (r.status === 409) return false;  // el programa ya no tiene la versión de antes: hay que mandar la capa entera
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.statusText);
  return true;
}
// manda lo que el programa todavía no tiene, antes de guardar el estado de la página
async function rsSync(p) {
  for (const l of p.state.paint) {
    if (!isRaster(l) || !l.px) continue;
    const E = RS.get(rsKey(p, l));
    if (!E || E.server.has(l.px)) continue;  // nunca se abrió aquí (el programa ya la tiene) o ya se mandó
    const want = l.px, path = [];
    let r = want;
    while (r != null && !E.server.has(r)) {
      const n = E.nodes.get(r);
      if (!n || n.parent == null || n.gone || !n.after) { r = null; break; }
      path.push(n); r = n.parent;
    }
    let done = false;
    if (r != null && path.length && path.length <= 12) {  // solo los rectángulos que cambiaron
      done = true;
      for (const n of path.reverse()) {
        if (!(await rsUpload(p, l, { layer: l.id, rev: n.rev, parent: n.parent, x: n.x, y: n.y }, n.after))) { done = false; break; }
        E.server.add(n.rev);
      }
    }
    if (!done) {  // la capa entera
      if (E.rev !== want && !rsSeek(E, want)) continue;
      await rsUpload(p, l, { layer: l.id, rev: want, full: "1" }, E.canvas);
      E.server.add(want);
    }
  }
}
// el programa avisa que le falta una versión que el estado usa: se manda entera la próxima vez
function rsMissing(p, list) {
  for (const m of list || []) {
    const E = RS.get(p.id + ":" + m.layer);
    if (E) E.server.delete(m.rev);
  }
}
// libera las capas de páginas que no se están viendo (ya guardadas), si hay muchas abiertas
function rsForget(keepPage) {
  const pages = [...new Set([...RS.values()].map((E) => E.page))].filter((id) => id !== keepPage);
  if (pages.length <= 3) return;
  const lastUse = (id) => Math.max(...[...RS.values()].filter((E) => E.page === id).map((E) => E.used));
  pages.sort((a, b) => lastUse(a) - lastUse(b));
  for (const id of pages.slice(0, pages.length - 3)) {
    const es = [...RS.entries()].filter(([, E]) => E.page === id);
    if (es.some(([, E]) => !E.server.has(E.rev))) continue;  // todavía no se guardó
    for (const [k, E] of es) {
      for (const n of E.nodes.values()) if (n.before && !n.gone) rsBytes -= n.w * n.h * 8;
      RS.delete(k);
    }
  }
}
