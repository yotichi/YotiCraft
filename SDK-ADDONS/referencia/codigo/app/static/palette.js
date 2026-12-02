"use strict";
/* Paleta emergente (clic derecho en el lienzo), como la de Krita:
   - anillo exterior: giro de la vista (arrastra la bolita; se pega en 0°, 90°, 180° y −90° si vas despacio)
   - círculos: los pinceles de la etiqueta elegida con 🏷 (como Krita; «★ Mis favoritos» de entrada) o los últimos usados
   - centro: color (anillo de tono + triángulo blanco/negro) y, alrededor, el historial de colores usados al pintar
   - barra de abajo: espejo, ajustar, zoom y 100 %
   - panel de la derecha (‹): tamaño, opacidad, flujo y ángulo de la punta */

const PAL = { el: null, hue: 210, w: 0, a: 1, open: false, side: !!prefs.palSide };
const PAL_D = 352, PAL_R = PAL_D / 2, COL = 188;  // COL: lado del lienzo del color
const RING_IN = 56, RING_OUT = 72, TRI_R = 50, HIST_IN = 76, HIST_OUT = 93, HIST_MAX = 20;

function recentBrushes(n = 10) {
  const all = BUILTIN_BRUSHES.concat(S.brushes);
  const ids = (prefs.recentBrushes || []).filter((id) => all.some((b) => b.id === id));
  for (const b of all) { if (ids.length >= n) break; if (!ids.includes(b.id)) ids.push(b.id); }
  return ids.slice(0, n).map((id) => all.find((b) => b.id === id));
}
function noteRecentBrush(id) {
  const r = (prefs.recentBrushes || []).filter((x) => x !== id);
  r.unshift(id);
  prefs.recentBrushes = r.slice(0, 30);
  savePrefs();
}
// los pinceles de la paleta: los de la etiqueta elegida, por nombre, hasta «count» (Krita: «favoritePresets», 10)
function paletteBrushes() {
  const { tag, count } = S.tags.palette;
  return tag === RECENT_TAG ? recentBrushes(count) : brushesWithTag(tag).slice(0, count);
}

// ---------- cómo se reparten los círculos (calculatePresetLayout de Krita: 1, 2 o 3 filas) ----------
const SLOT_IN = HIST_OUT + 3, SLOT_OUT = PAL_R - 3 - 9 - 1 - 2;  // entre el historial de colores y la pista del giro
function presetLayout(n) {
  const pt = (a, r) => [r * Math.cos((a - 90) * Math.PI / 180), r * Math.sin((a - 90) * Math.PI / 180)];
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const slice = 360 / Math.max(n, 2), inner = SLOT_IN, outer = SLOT_OUT;
  const half = (outer - inner) / 2, mid = inner + half, margin = 2;
  const oneMax = mid * Math.sin(slice / 2 * Math.PI / 180);
  if (oneMax - margin > half - oneMax * 0.2) return { rows: 1, r: [Math.min(half, oneMax - margin)], pos: [mid] };
  let tr = half;
  {  // dos filas: la primera toca el borde de adentro y la segunda el de afuera
    const s2 = 360 / Math.ceil(Math.max(n, 2) / 2);
    while (tr >= 0) {
      tr -= 0.2;
      const a = pt(s2 / 2, inner + tr), b = pt(s2 / 2 * 3, inner + tr), c = pt(s2, outer - tr);
      if (dist(a, c) >= (tr + margin) * 2) {
        if (dist(a, b) < (tr + margin) * 2) break;  // la fila de adentro se sigue tocando: tres filas
        return { rows: 2, r: [tr, tr], pos: [inner + tr, outer - tr] };
      }
    }
  }
  const s3 = 360 / Math.ceil(Math.max(n, 2) / 3);
  while (tr >= 0) {
    let r1p1 = pt(s3 / 2, inner + tr);
    const r1p2 = pt(s3 / 2 * 3, inner + tr), r2p1 = pt(s3, mid), r2p2 = pt(s3 * 2, mid);
    let r3p = pt(s3 / 2, outer - tr);
    let sib1 = dist(r1p1, r1p2), d12 = dist(r1p1, r2p1), d23 = dist(r2p1, r3p), d13 = dist(r1p1, r3p);
    if (d12 >= tr * 2 && d23 >= tr * 2 && d13 >= tr * 2 && sib1 >= tr * 2) {
      const sib2 = dist(r2p1, r2p2);
      let r1 = tr, r3 = tr, r2 = tr;
      if (sib1 - r1 * 2 < 1) {  // la primera fila se toca: agrandar la segunda y mover la tercera
        let t3 = r3p, t = r2, t23 = d23, t13 = d13;
        while (t * 2 < t23 && t * 2 < sib2 && t * 2 < t13 && t + r1 < d12) {
          r3p = t3; d23 = t23; d13 = t13; r2 = t;
          t += 1;
          t3 = pt(s3 / 2, outer - t); t23 = dist(r2p1, t3); t13 = dist(r1p1, t3);
        }
        r3 = r2;
      }
      {
        let t = r3, t3 = r3p, t23 = d23, t13 = d13;
        while (t < half && r2 + t < t23 && r1 + t < t13) {
          r3p = t3; d23 = t23; d13 = t13; r3 = t;
          t += 1;
          t3 = pt(s3 / 2, outer - t); t23 = dist(r2p1, t3); t13 = dist(r1p1, t3);
        }
      }
      const pos3 = outer - r3;
      let pos1 = inner + tr;
      {
        let tp = pos1, trr = r1, t12 = d12, t13 = d13, tp1 = r1p1;
        while (tp < mid && trr + r2 < t12 && trr + r3 < t13) {
          pos1 = tp; r1 = trr; d12 = t12; r1p1 = tp1;
          tp += 1;
          tp1 = pt(s3 / 2, tp);
          const tp2 = pt(s3 / 2 * 3, tp);
          trr = dist(tp1, tp2) / 2; t12 = dist(tp2, r2p1); t13 = dist(tp1, r3p);
        }
      }
      let pos2 = mid;
      const t21 = d12 - (r1 + r2) < 1, t23b = d23 - (r3 + r2) < 1;
      if (!t21 && !t23b) {
        const k = Math.sin(s3 / 2 * Math.PI / 180) / (r1 + r2);
        const a12 = Math.asin(k * pos1) * 180 / Math.PI;
        pos2 = Math.sin((180 - s3 / 2 - a12) * Math.PI / 180) / k;
      }
      if (!t23b) {
        let t = r2, t12 = d12, t23 = d23, tp = pos2;
        while (tp < pos3 && t + r3 < t23 && t < r3) {
          r2 = t; pos2 = tp;
          tp += 1;
          const q = pt(s3, pos2 + 1);
          t12 = dist(q, r1p1); t23 = dist(q, r3p); t = t12 - r1;
        }
      }
      return { rows: 3, r: [r1 - margin, r2 - margin, r3 - margin], pos: [pos1, pos2, pos3] };
    }
    tr -= 0.2;
  }
  return { rows: 1, r: [Math.max(4, half / 2)], pos: [mid] };
}
// centro y radio del círculo «i» (createPathFromPresetIndex de Krita): el primero arriba, en el sentido del reloj
function presetSlot(L, i, n) {
  let ang = -(i * 360 / Math.max(n, 2)) + 90, len = L.pos[0], r = L.r[0];
  if (L.rows === 2) {
    ang = -(i * 180 / Math.floor((n + 1) / 2)) + 90;
    if (i % 2) { len = L.pos[1]; r = L.r[1]; }
  } else if (L.rows === 3) {
    const s = 180 / Math.floor((n + 2) / 3), tp = Math.floor(i / 3);
    if (i % 3 === 0) ang = -(tp * 2 * s) + 90;
    else if (i % 3 === 1) { ang = -(tp * 2 * s) + 90; len = L.pos[2]; r = L.r[2]; }
    else { ang = -((tp * 2 + 1) * s) + 90; len = L.pos[1]; r = L.r[1]; }
  }
  const a = ang * Math.PI / 180;
  return [len * Math.cos(a), -len * Math.sin(a), r];
}

// ---------- historial de colores (los usados al pintar; se muestran ordenados por tono, como Krita) ----------
function noteRecentColor(hex) {
  if (!hex) return;
  hex = hex.toLowerCase();
  const h = (prefs.colorHistory || []).filter((c) => c !== hex);
  h.unshift(hex);
  prefs.colorHistory = h.slice(0, HIST_MAX);
  savePrefs();
}
function histSorted() {
  const key = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255), mx = Math.max(...c), mn = Math.min(...c), d = mx - mn;
    if (d < 0.08) return -2 + (mx + mn) / 2;  // grises primero, de oscuro a claro
    const h = mx === c[0] ? ((c[1] - c[2]) / d + 6) % 6 : mx === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4;
    return h / 6;
  };
  return (prefs.colorHistory || []).slice().sort((a, b) => key(a) - key(b));
}
function histAt(x, y) {  // x, y relativos al centro
  const list = histSorted(), d = Math.hypot(x, y);
  if (!list.length || d < HIST_IN - 2 || d > HIST_OUT + 2) return -1;
  const n = list.length, a = ((Math.atan2(y, x) * 180 / Math.PI + 90 + 180 / n) % 360 + 360) % 360;
  return Math.min(n - 1, Math.floor(a / (360 / n)));
}

// ---------- color: tono + pesos del triángulo (tono puro, blanco, negro) ----------
function hueRGB(h) {
  const k = (n) => (n + h / 60) % 6, f = (n) => 1 - Math.max(0, Math.min(k(n), 4 - k(n), 1));
  return [f(5), f(3), f(1)];
}
const toHex = (c) => "#" + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("");
function palFromHex(hex) {
  const n = parseInt(hex.slice(1), 16), c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const mx = Math.max(...c), mn = Math.min(...c), d = mx - mn;
  if (d > 1e-3) {
    let h = mx === c[0] ? ((c[1] - c[2]) / d) % 6 : mx === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4;
    PAL.hue = (h * 60 + 360) % 360;
  }
  PAL.w = mn; PAL.a = d;  // blanco = mín, tono = máx − mín, negro = 1 − máx
}
const palHex = () => toHex(hueRGB(PAL.hue).map((v) => PAL.a * v + PAL.w));
function triVerts() {
  const c = COL / 2, t = (PAL.hue - 90) * Math.PI / 180;
  const v = (a) => [c + TRI_R * Math.cos(a), c + TRI_R * Math.sin(a)];
  return [v(t), v(t + 2 * Math.PI / 3), v(t + 4 * Math.PI / 3)];  // tono, blanco, negro
}
function drawColor() {
  const cv = PAL.el.querySelector(".pal-col"), c = COL / 2, TAU = 2 * Math.PI;
  const q = Math.max(2, Math.ceil(window.devicePixelRatio || 1) * 2);  // resolución interna: bordes suaves en cualquier pantalla
  if (cv.width !== COL * q) { cv.width = cv.height = COL * q; }
  const g = cv.getContext("2d");
  g.setTransform(q, 0, 0, q, 0, 0);
  g.clearRect(0, 0, COL, COL);
  // historial: porciones iguales, la primera centrada arriba
  const hist = histSorted(), n = hist.length;
  hist.forEach((hx, i) => {
    const a0 = (-90 - 180 / n + i * 360 / n) * Math.PI / 180, a1 = a0 + TAU / n;
    g.beginPath(); g.arc(c, c, HIST_OUT, a0, a1); g.arc(c, c, HIST_IN, a1, a0, true); g.closePath();
    g.fillStyle = hx; g.fill();
    if (i === PAL.histHover) { g.lineWidth = 2; g.strokeStyle = "#fff"; g.stroke(); }
  });
  // anillo de tono (vuelta exacta: 2π, si no queda una cuña sin pintar)
  const cg = g.createConicGradient(-Math.PI / 2, c, c);
  for (let i = 0; i <= 12; i++) cg.addColorStop(i / 12, toHex(hueRGB(i * 30)));
  g.beginPath(); g.arc(c, c, RING_OUT, 0, TAU); g.moveTo(c + RING_IN, c); g.arc(c, c, RING_IN, 0, TAU);
  g.fillStyle = cg; g.fill("evenodd");
  // triángulo: se calcula en una capa aparte y se recorta con su forma (borde antialias)
  const [A, B, C] = triVerts(), H = hueRGB(PAL.hue), N = COL * q;
  const off = PAL.triCv || (PAL.triCv = document.createElement("canvas"));
  off.width = off.height = N;
  const og = off.getContext("2d"), im = og.createImageData(N, N), d = im.data;
  const det = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const px = (x + 0.5) / q, py = (y + 0.5) / q;
    let l1 = ((B[1] - C[1]) * (px - C[0]) + (C[0] - B[0]) * (py - C[1])) / det;
    let l2 = ((C[1] - A[1]) * (px - C[0]) + (A[0] - C[0]) * (py - C[1])) / det;
    const l3 = 1 - l1 - l2;
    if (l1 < -0.06 || l2 < -0.06 || l3 < -0.06) continue;  // un poco de margen; el recorte pone el borde exacto
    l1 = Math.min(1, Math.max(0, l1)); l2 = Math.min(1 - l1, Math.max(0, l2));
    const i = (y * N + x) * 4;
    for (let k = 0; k < 3; k++) d[i + k] = Math.round((l1 * H[k] + l2) * 255);
    d[i + 3] = 255;
  }
  og.putImageData(im, 0, 0);
  g.save();
  g.beginPath(); g.moveTo(A[0], A[1]); g.lineTo(B[0], B[1]); g.lineTo(C[0], C[1]); g.closePath(); g.clip();
  g.drawImage(off, 0, 0, COL, COL);
  g.restore();
  // marcas: tono en el anillo y color actual en el triángulo (con contorno doble para que se vean sobre cualquier color)
  const ring = (x, y, r, inner) => {
    g.beginPath(); g.arc(x, y, r, 0, TAU);
    g.lineWidth = 3; g.strokeStyle = "rgba(0,0,0,.55)"; g.stroke();
    g.lineWidth = 1.5; g.strokeStyle = inner; g.stroke();
  };
  const t = (PAL.hue - 90) * Math.PI / 180, rm = (RING_IN + RING_OUT) / 2;
  ring(c + rm * Math.cos(t), c + rm * Math.sin(t), 6, "#fff");
  const b = Math.max(0, 1 - PAL.a - PAL.w);
  const mx = PAL.a * A[0] + PAL.w * B[0] + b * C[0], my = PAL.a * A[1] + PAL.w * B[1] + b * C[1];
  ring(mx, my, 4.5, "#fff");
}
function palPick(ev, mode) {
  const r = PAL.el.querySelector(".pal-col").getBoundingClientRect(), c = COL / 2;
  const x = (ev.clientX - r.left) * COL / r.width, y = (ev.clientY - r.top) * COL / r.height;
  if (mode === "ring") {
    PAL.hue = ((Math.atan2(y - c, x - c) * 180 / Math.PI + 90) % 360 + 360) % 360;
    if (PAL.a < 0.05) { PAL.a = 1; PAL.w = 0; }  // venía de negro, blanco o gris: que el tono se note
  } else {
    const [A, B, C] = triVerts();
    const det = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
    let l1 = ((B[1] - C[1]) * (x - C[0]) + (C[0] - B[0]) * (y - C[1])) / det;
    let l2 = ((C[1] - A[1]) * (x - C[0]) + (A[0] - C[0]) * (y - C[1])) / det;
    let l3 = 1 - l1 - l2;
    l1 = Math.max(0, l1); l2 = Math.max(0, l2); l3 = Math.max(0, l3);
    const s = l1 + l2 + l3 || 1;
    PAL.a = l1 / s; PAL.w = l2 / s;
  }
  setColor("fg", palHex());
  drawColor();
  syncPalFg();
}
function syncPalFg() {
  PAL.el.querySelector(".pal-fg").style.background = prefs.fg;
  PAL.el.querySelector(".pal-bg").style.background = prefs.bg;
}

// Arrastre seguro: termina al soltar, si el navegador cancela el gesto (pasa con el lápiz en tabletas),
// si se pierde la captura o si llega un movimiento sin nada apretado (el lápiz ya en el aire).
function palDrag(tgt, e, move) {
  palDragEnd();
  const id = e.pointerId;
  try { tgt.setPointerCapture(id); } catch (_) {}
  const mv = (ev) => {
    if (ev.pointerId !== id) return;
    if (!ev.buttons) { palDragEnd(); return; }
    move(ev);
  };
  const end = (ev) => { if (!ev || ev.pointerId === id) palDragEnd(); };
  const evs = ["pointerup", "pointercancel", "lostpointercapture"];
  tgt.addEventListener("pointermove", mv);
  evs.forEach((t) => tgt.addEventListener(t, end));
  PAL.dragEnd = () => {
    PAL.dragEnd = null;
    tgt.removeEventListener("pointermove", mv);
    evs.forEach((t) => tgt.removeEventListener(t, end));
    try { if (tgt.hasPointerCapture(id)) tgt.releasePointerCapture(id); } catch (_) {}
  };
}
function palDragEnd() { if (PAL.dragEnd) PAL.dragEnd(); }

// ---------- armado ----------
function buildPalette() {
  const el = document.createElement("div");
  el.className = "pal";
  el.hidden = true;
  el.innerHTML = `
    <div class="pal-wheel" style="width:${PAL_D}px;height:${PAL_D}px">
      <div class="pal-ring" title="Girar la vista: arrastra la bolita (se pega en 0°, 90°, 180° y −90° si vas despacio)"></div>
      <div class="pal-knob" title="Girar la vista · doble clic: dejarla derecha (5)"></div>
      <div class="pal-slots"></div>
      <canvas class="pal-col" width="${COL}" height="${COL}"></canvas>
      <div class="pal-bg" title="Color de fondo"></div><div class="pal-fg" title="Color principal (clic: intercambiar con el de fondo · X)"></div>
      <button class="pal-btn pal-tag" title="Elegir qué pinceles muestra la paleta">🏷</button>
      <button class="pal-btn pal-hclear" title="Borrar el historial de colores">⟲</button>
      <button class="pal-btn pal-side-btn" title="Ajustes del pincel">‹</button>
    </div>
    <div class="pal-bar">
      <button class="pal-btn sq pal-mirror" title="Vista en espejo (M)">⇋</button>
      <input type="range" class="pal-zoom" min="0" max="1000" title="Zoom">
      <button class="pal-btn pal-z100" title="Volver al 100 % (Ctrl+1)">100 %</button>
      <button class="pal-btn sq pal-fit" title="Ajustar a la ventana (Ctrl+0)">▢</button>
    </div>
    <div class="pal-side">
      <div class="pal-side-h"></div>
      <input type="range" id="palSize" data-ks data-label="Tamaño" data-unit="px" data-dec="2" data-exp="3" min="0.01" max="1000" step="0.01">
      <input type="range" id="palAlpha" data-ks data-label="Opacidad" data-unit="%" min="1" max="100">
      <input type="range" id="palFlow" data-ks data-label="Flujo" data-unit="%" min="1" max="100">
      <input type="range" id="palRot" data-ks data-label="Ángulo" data-unit="°" min="-180" max="180">
    </div>`;
  document.body.appendChild(el);
  PAL.el = el;
  el.addEventListener("contextmenu", (e) => e.preventDefault());

  // color
  const col = el.querySelector(".pal-col");
  col.addEventListener("pointerdown", (e) => {
    const r = col.getBoundingClientRect(), x = (e.clientX - r.left) * COL / r.width - COL / 2, y = (e.clientY - r.top) * COL / r.height - COL / 2;
    const d = Math.hypot(x, y), hi = histAt(x, y);
    if (hi >= 0) {  // un color del historial
      e.preventDefault(); e.stopPropagation();
      setColor("fg", histSorted()[hi]); palFromHex(prefs.fg); drawColor(); syncPalFg();
      return;
    }
    const mode = d >= RING_IN - 4 && d <= RING_OUT + 3 ? "ring" : d < RING_IN ? "tri" : null;
    if (!mode) return;
    e.preventDefault(); e.stopPropagation();
    palPick(e, mode);
    palDrag(col, e, (ev) => palPick(ev, mode));
  });
  col.addEventListener("pointermove", (e) => {
    const r = col.getBoundingClientRect(), hi = histAt((e.clientX - r.left) * COL / r.width - COL / 2, (e.clientY - r.top) * COL / r.height - COL / 2);
    col.title = hi >= 0 ? histSorted()[hi] : "";
    col.style.cursor = hi >= 0 ? "pointer" : "crosshair";
    if (hi !== PAL.histHover) { PAL.histHover = hi; drawColor(); }
  });
  col.addEventListener("pointerleave", () => { if (PAL.histHover >= 0) { PAL.histHover = -1; drawColor(); } });
  el.querySelector(".pal-fg").onclick = () => { swapColors(); palFromHex(prefs.fg); drawColor(); syncPalFg(); };

  // giro de la vista con la bolita (o el anillo)
  const startRot = (e) => {
    e.preventDefault(); e.stopPropagation();
    const wheel = el.querySelector(".pal-wheel"), r = wheel.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const snap = {};
    const mv = (ev) => {
      let a = Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180 / Math.PI + 90;  // 0 arriba, sentido del reloj
      a = normRot(a);
      a = ev.ctrlKey ? Math.round(a / 15) * 15 : snapRot(a, snap);
      rotateView(a, undefined, undefined, true);
      placeKnob();
    };
    mv(e);
    palDrag(e.currentTarget, e, mv);
  };
  el.querySelector(".pal-knob").addEventListener("pointerdown", startRot);
  el.querySelector(".pal-ring").addEventListener("pointerdown", startRot);
  el.querySelector(".pal-knob").addEventListener("dblclick", (e) => { e.stopPropagation(); rotateView(0, undefined, undefined, true); placeKnob(); });
  el.querySelector(".pal-hclear").onclick = () => { prefs.colorHistory = []; savePrefs(); PAL.histHover = -1; drawColor(); syncHistBtn(); };
  el.querySelector(".pal-tag").onclick = (e) => { e.stopPropagation(); palTagMenu(e.currentTarget); };
  el.querySelector(".pal-side-btn").onclick = () => { PAL.side = !PAL.side; prefs.palSide = PAL.side; savePrefs(); syncSide(); };

  // barra de abajo
  el.querySelector(".pal-mirror").onclick = () => { mirrorView(); syncBar(); };
  el.querySelector(".pal-fit").onclick = () => { fitView(); syncBar(); };
  el.querySelector(".pal-z100").onclick = () => { zoomAt(1); syncBar(); };
  const zr = el.querySelector(".pal-zoom");
  zr.oninput = () => { zoomAt(0.05 * Math.pow(MAX_ZOOM / 0.05, zr.value / 1000)); viewOsd(); };

  // panel del pincel
  ksAll(el.querySelector(".pal-side"));
  const after = () => { savePrefs(); if (S.tool === "brush") buildToolOptions(); drawUI(); };
  $("#palSize").oninput = () => { prefs.size = +$("#palSize").value; after(); };
  $("#palAlpha").oninput = () => { prefs.alpha = +$("#palAlpha").value; after(); };
  $("#palFlow").oninput = () => { prefs.flow = +$("#palFlow").value; after(); };
  $("#palRot").oninput = () => { prefs.brushRot = +$("#palRot").value; after(); };

  // cerrar: clic afuera (sin pintar), Esc
  document.addEventListener("pointerdown", (e) => {
    if (!PAL.open || el.contains(e.target) || (tagMenuEl && tagMenuEl.contains(e.target))) return;
    closePalette();
    if (e.target.closest(".viewport")) { e.stopPropagation(); e.preventDefault(); }
  }, true);
  document.addEventListener("keydown", (e) => {
    if (PAL.open && e.key === "Escape") { e.stopPropagation(); e.preventDefault(); closePalette(); }
  }, true);
}
function placeKnob() {
  const k = PAL.el.querySelector(".pal-knob"), a = (S.rot - 90) * Math.PI / 180, r = PAL_R - 7;
  k.style.left = PAL_R + r * Math.cos(a) - 7 + "px";
  k.style.top = PAL_R + r * Math.sin(a) - 7 + "px";
}
function syncHistBtn() { PAL.el.querySelector(".pal-hclear").classList.toggle("dim", !(prefs.colorHistory || []).length); }
function syncBar() {
  PAL.el.querySelector(".pal-zoom").value = Math.round(Math.log(S.zoom / 0.05) / Math.log(MAX_ZOOM / 0.05) * 1000);
  PAL.el.querySelector(".pal-mirror").classList.toggle("on", !!S.mirror);
  placeKnob();
}
function syncSide() {
  const sd = PAL.el.querySelector(".pal-side");
  sd.hidden = !PAL.side;
  PAL.el.querySelector(".pal-side-btn").textContent = PAL.side ? "›" : "‹";
  if (!PAL.side) return;
  const cb = curBrush();
  sd.querySelector(".pal-side-h").textContent = cb.name;
  const set = (id, v) => { const x = $(id); x.value = v; x._ks && x._ks.sync(); };
  set("#palSize", prefs.size); set("#palAlpha", prefs.alpha); set("#palFlow", prefs.flow); set("#palRot", prefs.brushRot || 0);
}
function buildSlots() {
  if (!PAL.el) return;
  const box = PAL.el.querySelector(".pal-slots");
  box.innerHTML = "";
  const list = paletteBrushes(), max = S.tags.palette.count;
  // como Krita: tantos círculos como pinceles (hasta el máximo); si la etiqueta está vacía, el máximo vacío
  const n = list.length ? Math.min(max, list.length) : max, L = presetLayout(n);
  const tg = PAL.el.querySelector(".pal-tag");
  tg.title = `Pinceles de la paleta: «${tagLabel(S.tags.palette.tag)}» · clic para elegir otra etiqueta`;
  for (let i = list.length; i < n; i++) {
    const [x, y, r] = presetSlot(L, i, n);
    const e = document.createElement("div");
    e.className = "pal-slot empty";
    e.title = list.length ? "" : `«${tagLabel(S.tags.palette.tag)}» no tiene pinceles: pon la estrella ☆ en el panel de pinceles o elige otra etiqueta con 🏷`;
    Object.assign(e.style, { left: PAL_R + x - r + "px", top: PAL_R + y - r + "px", width: 2 * r + "px", height: 2 * r + "px" });
    box.appendChild(e);
  }
  list.slice(0, n).forEach((b, i) => {
    const [x, y, r] = presetSlot(L, i, n);
    const d = document.createElement("button");
    d.className = "pal-slot" + (b.id === prefs.brushId && S.tool === "brush" ? " on" : "");
    d.title = b.name + (b.erase ? " (borra)" : "");
    Object.assign(d.style, { left: PAL_R + x - r + "px", top: PAL_R + y - r + "px", width: 2 * r + "px", height: 2 * r + "px" });
    if (b.thumb) {  // ícono del pincel (los de Krita traen el suyo)
      const im = document.createElement("img");
      im.src = b.thumb; im.alt = ""; im.draggable = false;
      d.classList.add("img");
      d.appendChild(im);
    } else {
      const c = document.createElement("canvas");
      c.width = 120; c.height = 120;
      d.appendChild(c);
      const draw = (k) => { if (!brushPreview(c, { ...b, size: Math.min(26, Math.max(6, b.size || 12)) }) && k < 20) setTimeout(() => draw(k + 1), 250); };
      draw(0);
    }
    d.onclick = (e) => { e.stopPropagation(); useBrush(b); closePalette(); };
    box.appendChild(d);
  });
}

// 🏷: qué etiqueta muestra la paleta (como el botón de etiquetas de la paleta de Krita) y cuántos pinceles
function palTagMenu(btn) {
  const r = btn.getBoundingClientRect();
  popMenu(r.left, r.bottom + 4, (m, render) => {
    menuItem(m, "<b>Pinceles de la paleta</b>", null, "head");
    for (const t of [RECENT_TAG, ...allTags()]) {
      const on = tagKey(S.tags.palette.tag) === tagKey(t), k = t === RECENT_TAG ? "" : ` <span class="muted">${brushesWithTag(t).length}</span>`;
      menuItem(m, `<span class="ck">${on ? "✓" : ""}</span>${esc(tagLabel(t))}${k}`, async () => {
        if (await tagOp({ op: "palette", tag: t })) { closeTagMenu(); buildSlots(); }
      });
    }
    menuSep(m);
    const row = document.createElement("div");
    row.className = "tm-row";
    row.innerHTML = `<span>Cantidad</span><button class="ghost" data-d="-1">−</button><b>${S.tags.palette.count}</b><button class="ghost" data-d="1">+</button>`;
    row.querySelectorAll("button").forEach((b) => b.onclick = async (e) => {
      e.stopPropagation();
      const c = Math.max(1, Math.min(PAL_MAX, S.tags.palette.count + +b.dataset.d * (e.shiftKey ? 5 : 1)));
      if (c !== S.tags.palette.count && await tagOp({ op: "palette", count: c })) { render(); buildSlots(); }
    });
    m.appendChild(row);
    menuItem(m, `<span class="ck"></span>Todos los pinceles… <span class="muted">(B dos veces)</span>`, () => {
      closeTagMenu(); closePalette(); if (S.tool !== "brush") setTool("brush");
      if (S.tags.palette.tag !== RECENT_TAG) S.brSel = "t:" + S.tags.palette.tag;
      openBrushes();
    });
  });
}

function openPalette(x, y) {
  if (!PAL.el) buildPalette();
  const el = PAL.el;
  palFromHex(prefs.fg);
  PAL.histHover = -1;
  buildSlots(); drawColor(); syncPalFg(); syncBar(); syncSide(); syncHistBtn();
  refreshTags();  // por si se cambiaron en la otra pantalla (PC o tablet)
  el.hidden = false;
  PAL.open = true;
  // centrada en el cursor, sin salirse de la ventana
  const W = innerWidth, H = innerHeight, side = PAL.side ? 240 : 0;
  const left = Math.max(6, Math.min(W - PAL_D - side - 6, x - PAL_R)), top = Math.max(6, Math.min(H - PAL_D - 56, y - PAL_R));
  el.style.left = left + "px"; el.style.top = top + "px";
}
function closePalette() {
  if (!PAL.el || !PAL.open) return;
  palDragEnd();
  closeTagMenu();
  PAL.el.hidden = true;
  PAL.open = false;
}

// clic derecho en el lienzo: con el mouse, o con el botón lateral del lápiz. Mantener apretado el dedo o la punta
// del lápiz NO cuenta (el navegador lo convierte en «clic derecho» y cortaría el trazo que estás haciendo).
let palLastType = "mouse", palBarrel = false;
const palRight = (e) => e.button === 2 || (e.buttons & 2) === 2;  // botón lateral (el 5 es la goma)
vp.addEventListener("pointerdown", (e) => { palLastType = e.pointerType; palBarrel = palRight(e); }, true);
vp.addEventListener("pointermove", (e) => { if (e.pointerType === "pen" && palRight(e)) palBarrel = true; }, true);
vp.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  if (palLastType === "touch" || (palLastType === "pen" && !palBarrel)) return;  // pulsación larga: se ignora
  if (prefs.palette === false || !curPage()) return;
  if (PAL.open) { closePalette(); return; }
  if (drag) cancelDrag();
  openPalette(e.clientX, e.clientY);
});
