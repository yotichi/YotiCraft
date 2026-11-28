"use strict";
/* Motor de los pinceles de Krita importados con la versión nueva del importador (b.kv === 2). Sigue el
   código de Krita (plugins/paintops/libpaintop y kis_brushop.cpp):
   - curvas cúbicas (KisCubicCurve: spline natural, con «esquinas»), muestreadas en 256 puntos;
   - todos los sensores: presión, presión máxima, rueda del aerógrafo, dirección, inclinación X/Y, dirección y
     elevación de la inclinación, giro del lápiz, azar (por estampa y por trazo), velocidad, desvanecer (estampas),
     distancia, tiempo y perspectiva; los «aditivos» suman y los demás se combinan con el modo de la opción;
   - opacidad y flujo como Krita (en «lavar», la opacidad del pincel va sobre el trazo entero; en «acumular»,
     sobre cada estampa), tamaño, proporción, dispersión, espaciado, espejo, giro (que acompaña el giro de la vista),
     suavidad, nitidez, oscurecer, mezcla, HSV, origen del color, aerógrafo y pincel de máscara (pincel doble).
   Los trazos viejos (sin kv) se siguen dibujando con brush.js tal cual. */

// ---------- curvas (KisCubicCurve) ----------
const kCurveCache = new Map();
function kSpline(pts) {  // spline cúbica natural (segunda derivada 0 en los extremos)
  const n = pts.length - 1;
  if (n === 0) return () => pts[0][1];
  if (n === 1) { const [[x0, y0], [x1, y1]] = pts; return (x) => y0 + (y1 - y0) * (x - x0) / ((x1 - x0) || 1e-9); }
  const h = [], a = pts.map((p) => p[1]);
  for (let i = 0; i < n; i++) h.push(Math.max(1e-9, pts[i + 1][0] - pts[i][0]));
  // sistema tridiagonal para las segundas derivadas interiores
  const m = n - 1, A = new Float64Array(m), B = new Float64Array(m), C = new Float64Array(m), F = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    B[i] = 2 * (h[i] + h[i + 1]); F[i] = 6 * ((a[i + 2] - a[i + 1]) / h[i + 1] - (a[i + 1] - a[i]) / h[i]);
    A[i] = h[i]; C[i] = h[i + 1];
  }
  const c = new Float64Array(n + 1);
  if (m === 1) c[1] = F[0] / B[0];
  else if (m > 1) {  // Thomas
    const cp = new Float64Array(m), dp = new Float64Array(m);
    cp[0] = C[0] / B[0]; dp[0] = F[0] / B[0];
    for (let i = 1; i < m; i++) { const den = B[i] - A[i] * cp[i - 1]; cp[i] = C[i] / den; dp[i] = (F[i] - A[i] * dp[i - 1]) / den; }
    c[m] = dp[m - 1];
    for (let i = m - 2; i >= 0; i--) c[i + 1] = dp[i] - cp[i] * c[i + 2];
  }
  const d = [], b = [];
  for (let i = 0; i < n; i++) {
    d.push((c[i + 1] - c[i]) / h[i]);
    b.push(-0.5 * c[i] * h[i] - d[i] * h[i] * h[i] / 6 + (a[i + 1] - a[i]) / h[i]);
  }
  return (x) => {
    let i = 0;
    while (i < n - 1 && x >= pts[i + 1][0]) i++;
    const t = x - pts[i][0];
    return a[i] + b[i] * t + 0.5 * c[i] * t * t + d[i] * t * t * t / 6;
  };
}
function kTransfer(pts) {
  const key = JSON.stringify(pts);
  let tr = kCurveCache.get(key);
  if (tr) return tr;
  const P = (pts && pts.length ? pts : [[0, 0], [1, 1]]).slice().sort((p, q) => p[0] - q[0]);
  // las «esquinas» parten la curva en tramos independientes (Krita: segunda derivada 0 a cada lado)
  const parts = [];
  let cur = [P[0]];
  for (let i = 1; i < P.length; i++) { cur.push(P[i]); if (P[i][2] && i < P.length - 1) { parts.push(cur); cur = [P[i]]; } }
  parts.push(cur);
  const fns = parts.map((pp) => ({ x0: pp[0][0], x1: pp[pp.length - 1][0], f: kSpline(pp) }));
  tr = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const x = Math.min(P[P.length - 1][0], Math.max(P[0][0], i / 255));
    const seg = fns.find((s) => x <= s.x1) || fns[fns.length - 1];
    tr[i] = Math.min(1, Math.max(0, seg.f(x)));
  }
  if (kCurveCache.size > 500) kCurveCache.clear();
  kCurveCache.set(key, tr);
  return tr;
}
function kCurveAt(pts, v) {
  const tr = kTransfer(pts), X = Math.min(255, Math.max(0, v * 255)), i = Math.floor(X), t = X - i;
  return t < 1e-6 ? tr[i] : tr[i] + (tr[Math.min(255, i + 1)] - tr[i]) * t;
}
const wrap01 = (v) => v - Math.floor(v);
const wrapPM1 = (v) => { const r = ((v + 1) % 2 + 2) % 2 - 1; return r; };
const signPZ = (v) => (v >= 0 ? 1 : -1);

// ---------- sensores ----------
const K_ALIAS = { random: "fuzzy", strokeRandom: "fuzzystroke", direction: "drawingangle", tilt: "declination",
  tiltdirection: "ascension", tiltelevation: "declination", fuzzydab: "fuzzy", totalstrokelength: "distance" };
const K_ADDITIVE = new Set(["ascension", "rotation", "fuzzy", "fuzzystroke"]);  // Krita 5: el azar también suma (−1..1)
// valor crudo del sensor (0-1; los aditivos -1..1; la dirección es «absoluta»)
function kSensorRaw(sn, info, st, opt) {
  const id = K_ALIAS[sn.sensor] || sn.sensor, L = Math.max(1e-6, sn.length || 1000);
  const len = (x) => (sn.periodic ? (x % L) : Math.min(x, L)) / L;
  switch (id) {
    case "pressure": return info.p;
    case "pressurein": return info.pmax;
    case "tangentialpressure": return info.tang || 0;
    case "speed": return info.v;
    case "drawingangle": {
      const a = sn.locked && st.lockedDir !== undefined ? st.lockedDir : info.dir;
      let r = 0.5 + a / (2 * Math.PI) + (sn.offset || 0) / 360;
      return r > 1 ? r - 1 : r < 0 ? r + 1 : r;
    }
    case "xtilt": return 1 - Math.abs(info.tx) / 60;
    case "ytilt": return 1 - Math.abs(info.ty) / 60;
    case "ascension": {
      const tx = info.tx, ty = info.ty;
      const d = (Math.abs(tx) < 1e-9 && Math.abs(ty) < 1e-9) ? -signPZ(tx) * signPZ(ty) * Math.PI / 2 : Math.atan2(-tx, ty);
      return -1 + 2 * (d / (2 * Math.PI) + 0.5);
    }
    case "declination": {
      const x = Math.max(-1, Math.min(1, info.tx / 60)), y = Math.max(-1, Math.min(1, info.ty / 60));
      const e = Math.abs(x) > Math.abs(y) ? Math.sqrt(1 + y * y) : Math.sqrt(1 + x * x);
      return Math.acos(Math.min(1, Math.sqrt(x * x + y * y) / e)) / (Math.PI / 2);
    }
    case "rotation": return (info.tw || 0) / 180;
    case "fuzzy": return 2 * st.rnd() - 1;
    case "fuzzystroke": { const k = "r" + opt; if (st[k] === undefined) st[k] = st.rnd(); return 2 * st[k] - 1; }
    case "fade": return len(st.dabs);
    case "distance": return len(st.dist);
    case "time": return len(info.t);
    case "perspective": return 1;
    default: return 1;
  }
}
function kSensor(sn, info, st, opt) {  // KisDynamicSensor::parameter
  const id = K_ALIAS[sn.sensor] || sn.sensor, val = kSensorRaw(sn, info, st, opt);
  const add = K_ADDITIVE.has(id), abs = id === "drawingangle";
  let x = add ? 0.5 * (1 + val) : abs ? wrap01(val + 0.5) : val;
  x = kCurveAt(sn.curve, x);
  return add ? -1 + 2 * x : abs ? wrap01(x + 0.5) : x;
}
// componentes de una opción (KisCurveOption::computeValueComponents)
function kComp(dn, info, st, opt, useStrength = true) {
  const c = { scaling: 1, hasScaling: false, additive: 0, hasAdd: false, abs: 0, hasAbs: false, k: useStrength ? (dn.strength ?? 1) : 1 };
  if (dn.useCurve === false) return c;
  const list = dn.sensors || (dn.sensor && dn.sensor !== "none" ? [dn] : []);
  const vals = [];
  for (const sn of list) {
    const id = K_ALIAS[sn.sensor] || sn.sensor;
    const v = kSensor(sn, info, st, opt);
    if (K_ADDITIVE.has(id)) { c.additive += v; c.hasAdd = true; }
    else if (id === "drawingangle") { c.abs = v; c.hasAbs = true; }
    else vals.push(v);
  }
  if (vals.length) {
    c.hasScaling = true;
    const m = dn.mode || "mul";
    c.scaling = vals.length === 1 ? vals[0] : m === "add" ? vals.reduce((s, v) => s + v, 0) : m === "max" ? Math.max(...vals)
      : m === "min" ? Math.min(...vals) : m === "diff" ? Math.max(...vals) - Math.min(...vals) : vals.reduce((s, v) => s * v, 1);
  }
  return c;
}
function kSize(dn, info, st, opt, useStrength = true) {  // sizeLikeValue
  if (!dn) return 1;
  const c = kComp(dn, info, st, opt, useStrength);
  const v = c.k * (c.hasAbs ? c.abs : 1) * (c.hasScaling ? c.scaling : 1) * (c.hasAdd ? 0.5 * (1 + c.additive) : 1);
  return Math.min(dn.max ?? 1, Math.max(dn.min ?? 0, v));
}
function kRotLike(dn, info, st, opt, baseNorm, flipped, coeff, noScaling = false) {  // rotationLikeValue
  const c = kComp(dn, info, st, opt, true);
  const off = !c.hasAbs ? baseNorm : flipped ? 0.5 - c.abs : c.abs;
  const sc = c.hasScaling && !noScaling ? -1 + 2 * c.scaling : 0;
  return wrapPM1(2 * off + c.k * (coeff * sc + (c.hasAdd ? c.additive : 0)));
}

// ---------- color (origen, mezcla, oscurecer, HSV), como Krita ----------
const kHexRgb = (h) => { const n = parseInt((h || "#000000").slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const kRgbHex = (c) => "#" + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");
function kHsv(rgb, dh, ds, dv) {  // HSVTransform de Krita (modo HSV, sin compatibilidad)
  let [r, g, b] = rgb.map((v) => v / 255), h;
  const M = Math.max(r, g, b), m = Math.min(r, g, b);
  let chroma = M - m, v = M;
  if (!(v > 1e-9)) { chroma = 0; h = 0; v = dv < 0 ? v * (dv + 1) : v + dv * (1 - v); }
  else {
    if (chroma > 1e-9) {
      h = r === M ? (g - b) / chroma : g === M ? 2 + (b - r) / chroma : 4 + (r - g) / chroma;
      h = ((h * 60 + dh * 180) % 360 + 360) % 360;
      chroma = ds > 0 ? Math.min(1, chroma * (1 + ds + 2 * ds * ds)) : chroma * (ds + 1);
    } else h = 0;
    const mv = Math.abs(dv);
    v += mv * ((dv > 0 ? 1 : 0) - v); chroma += mv * (0 - chroma);
    v = Math.min(1, Math.max(0, v)); chroma = Math.min(v, chroma);
  }
  if (v <= 1e-9) return [0, 0, 0];
  h /= 60;
  const sx = Math.min(5, Math.floor(h)), fr = h - sx, x = sx & 1 ? chroma - chroma * fr : chroma * fr, mm = v - chroma;
  const o = [[v, x + mm, mm], [x + mm, v, mm], [mm, v, x + mm], [mm, x + mm, v], [x + mm, mm, v], [v, mm, x + mm]][sx];
  return o.map((c) => c * 255);
}
function kColor(s, info, st) {
  const b = s.b, dn = b.dyn || {};
  const fg = kHexRgb(s.color), bg = kHexRgb(s.bg || "#ffffff");
  const mix = dn.mix ? kSize(dn.mix, info, st, "mix") : 1;
  let c;
  const src = b.colorSource || "plain";
  if (src === "uniform_random" || src === "total_random") c = [st.rnd() * 255, st.rnd() * 255, st.rnd() * 255];
  else if (src === "gradient") c = fg.map((v, i) => v + (bg[i] - v) * mix);  // degradado del color principal al de fondo
  else { const w = mix === 1 ? 255 : Math.floor(mix * 256); c = fg.map((v, i) => (bg[i] * (255 - w) + v * w) / 255); }
  if (dn.darken) { const k = (255 - 255 * kSize(dn.darken, info, st, "darken")) / 255; c = c.map((v) => v * k); }
  if (dn.hue || dn.sat || dn.val) {
    const hsvPart = (d, id) => {
      if (!d) return 0;
      if (id === "hue") return kRotLike(d, info, st, id, 0, false, 1);
      const v = kSize(d, info, st, id), k = d.strength ?? 1;
      return (v * k + (0.5 - k * 0.5)) * 2 - 1;
    };
    c = kHsv(c, hsvPart(dn.hue, "hue"), hsvPart(dn.sat, "sat"), hsvPart(dn.val, "val"));
  }
  return kRgbHex(c);
}

// ---------- estampa ----------
// estampas con textura o nitidez: se arman en un lienzo de paso (ver kPassCanvas) y después van al trazo
// Lienzos de paso de la estampa, uno por tamaño (16, 32, 64… px): el navegador copia el lienzo entero cada vez que se
// vuelve a pintar en uno que se acaba de usar, así que uno grande (el de la estampa más grande que hubo) hacía que
// cada estampa chica costara como una grande (en «thin sketchy», 460 µs en vez de 80).
const kPass = new Map();
function kPassCanvas(kind, n) {  // kind: "scr" | "scr-cpu" | "tint" | "tint-cpu"
  let b = 16;
  while (b < n) b *= 2;
  const key = kind + b;
  let c = kPass.get(key);
  if (!c) {
    const cpu = kind.endsWith("cpu");
    c = newCanvas(b, b);
    c.getContext("2d", { willReadFrequently: cpu });
    if (cpu) c._rf = true;
    if (kind.startsWith("tint")) c._tint = true;
    kPass.set(key, c);
  }
  return c;
}
// la punta copiada a la memoria normal, para armar ahí la estampa con nitidez: dibujar una punta que vive en la tarjeta
// de video en un lienzo de la memoria normal obliga a esperar a la tarjeta en cada estampa (se copia una sola vez)
const kCpuTips = new WeakMap();
// la textura (grano) ya agrandada a su escala, una vez: rellenar cada estampa con la textura de 512 px escalada
// obligaba al navegador a agrandarla entera en cada estampa (casi 2 ms cada una con «thin sketchy»)
const kTexCache = new WeakMap();
function kTexPattern(sc, tx, scl, cpu) {  // [patrón, escala que falta aplicar]
  const W = Math.round(tx.width * scl), H = Math.round(tx.height * scl);
  // solo al agrandar (así sale igual que antes); al achicar (tramas) se deja como estaba
  if (scl < 1 || W * H > 16e6) return [sc.createPattern(cpu ? kCpuTip(tx) : tx, "repeat"), scl];
  let m = kTexCache.get(tx);
  if (!m) { m = new Map(); kTexCache.set(tx, m); }
  const key = W + "x" + H + (cpu ? "c" : "g");
  let e = m.get(key);
  if (!e) {
    const c = newCanvas(W, H);
    if (cpu) c._rf = true;
    const g = c.getContext("2d", { willReadFrequently: cpu });
    g.drawImage(cpu ? kCpuTip(tx) : tx, 0, 0, W, H);
    e = { c, pats: new WeakMap() };
    m.set(key, e);
  }
  let pat = e.pats.get(sc);
  if (!pat) { pat = sc.createPattern(e.c, "repeat"); e.pats.set(sc, pat); }
  return [pat, 1];
}
/* Estampas con nitidez, de a muchas: cada lectura de píxeles (getImageData) cuesta ~0,5 ms aunque sea de 6×6 px (el
   navegador termina todo lo pendiente antes de leer), y un pincel fino pone miles de estampas: así se trababa. Ahora
   cada estampa se arma igual que antes, pero en su casilla de una hoja grande; al final del tramo se lee la hoja una
   sola vez, se aplica el umbral de cada una y se pegan en el mismo orden. Queda igual, píxel por píxel. */
const K_ATLAS = 1024;
let kAtlas = null, kAtlasG = null, kAtX = 0, kAtY = 0, kAtRow = 0;
const kSharpPend = [], kSharpTargets = new Set();  // lienzos con estampas pendientes
function kAtlasCell(S) {  // casilla libre de S×S (con 1 px de separación), o null si no cabe
  if (S + 2 > K_ATLAS) return null;
  if (!kAtlas) { kAtlas = newCanvas(K_ATLAS, K_ATLAS); kAtlas._rf = true; kAtlasG = kAtlas.getContext("2d", { willReadFrequently: true }); }
  if (kAtX + S + 1 > K_ATLAS) { kAtX = 0; kAtY += kAtRow + 1; kAtRow = 0; }
  if (kAtY + S + 1 > K_ATLAS) { kSharpFlush(); }
  const c = [kAtX, kAtY];
  kAtX += S + 1; kAtRow = Math.max(kAtRow, S);
  return c;
}
function kSharpFlush() {
  if (!kSharpPend.length) return;
  const H = Math.min(K_ATLAS, kAtY + kAtRow + 1);
  const id = kAtlasG.getImageData(0, 0, K_ATLAS, H), d = id.data;
  for (const e of kSharpPend) {  // todo lo que pasa el umbral queda opaco; lo muy tenue, fuera
    const { cx, cy, S, tol, low } = e;
    for (let yy = 0; yy < S; yy++) {
      let i = ((cy + yy) * K_ATLAS + cx) * 4 + 3;
      for (let xx = 0; xx < S; xx++, i += 4) { const a = d[i]; if (a > tol) d[i] = 255; else if (a <= low) d[i] = 0; }
    }
  }
  kAtlasG.putImageData(id, 0, 0);
  for (const e of kSharpPend) {
    const g = e.g, op = g.globalCompositeOperation;
    g.globalCompositeOperation = e.op; g.globalAlpha = e.alpha;
    g.drawImage(kAtlas, e.cx, e.cy, e.S, e.S, e.ox, e.oy, e.S, e.S);
    g.globalAlpha = 1; g.globalCompositeOperation = op;
  }
  kSharpPend.length = 0; kSharpTargets.clear();
  kAtlasG.setTransform(1, 0, 0, 1, 0, 0);
  kAtlasG.clearRect(0, 0, K_ATLAS, H);
  kAtX = kAtY = kAtRow = 0;
}
function kCpuTip(img) {
  if (!img || img._tint || img._rf || !(img instanceof HTMLCanvasElement || (typeof OffscreenCanvas !== "undefined" && img instanceof OffscreenCanvas))) return img;
  let c = kCpuTips.get(img);
  if (!c) {
    c = newCanvas(img.width, img.height); c._rf = true;
    c.getContext("2d", { willReadFrequently: true }).drawImage(img, 0, 0);
    kCpuTips.set(img, c);
  }
  return c;
}
// cpu: el trazo se arma en un lienzo de la memoria normal (pinceles con máscara): la punta teñida también, para no
// pasar de la tarjeta de video a la memoria en cada estampa (eso obliga a esperar a la tarjeta)
function kTinted(img, color, W, H, cpu = false) {  // la punta del color de esta estampa, ya a su tamaño (sin caché: el color puede cambiar)
  W = Math.max(1, W); H = Math.max(1, H);
  const c = kPassCanvas(cpu ? "tint-cpu" : "tint", Math.max(W, H));
  if (cpu) img = kCpuTip(img);
  const kTint_ = c;
  const g = c.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = "source-over"; g.globalAlpha = 1;
  g.clearRect(0, 0, W, H);
  g.drawImage(img, 0, 0, W, H);
  g.globalCompositeOperation = "source-in"; g.fillStyle = color; g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = "source-over";
  kTint_._w = W; kTint_._h = H;
  return kTint_;
}
// ---------- tramado (KisHatchingPaintOp / HatchingBrush) ----------
// líneas paralelas fijas en la imagen (pasan por el origen, separadas «sep» en perpendicular) que la punta recorta
function kSpinAngle(base, spin) {  // KisHatchingPaintOp::spinAngle: el ángulo llevado a -90..90
  let t = base + spin;
  const f = t < 0 ? -1 : 1;
  t = Math.abs(t % 180);
  return t <= 90 ? f * t : f * -(180 - t);
}
function kHatchSep(p, sep, n) {  // separationAsFunctionOfParameter
  if (n < 2 || n > 7) return sep;
  const si = 1 / n;
  let lo = 0, hi = 0, bf = Math.floor(n / 2);
  if (n % 2 === 0) bf--;
  for (let i = 0; i < n; i++) {
    lo = hi; hi += si;
    if (i === n - 1) hi = 1;
    if (p >= lo && p <= hi) return sep * Math.pow(2, bf - i);
  }
  return sep;
}
function kHatch(b, info, st) {  // las pasadas de esta estampa: {A: ángulos (grados), sep, thick, ox, oy}
  const h = b.hatch, dn = b.dyn || {}, sp = (v) => kSpinAngle(h.angle, v), A = [];
  const angV = dn.hAngle ? kSize(dn.hAngle, info, st, "hangle") : null;
  const cv = dn.cross ? kSize(dn.cross, info, st, "cross") : null;
  const sepV = dn.sep ? kSize(dn.sep, info, st, "sep") : 1;
  const thV = dn.thick ? kSize(dn.thick, info, st, "thick") : 1;
  if (cv !== null) {
    if (h.style === "perp") { if (cv > 0.5) A.push(sp(90)); }
    else if (h.style === "minusplus") { if (cv > 0.33) A.push(sp(-45)); if (cv > 0.67) A.push(sp(45)); }
    else if (h.style === "plusminus") { if (cv > 0.33) A.push(sp(45)); if (cv > 0.67) A.push(sp(-45)); }
    else if (h.style === "moire") A.push(sp(cv * 360));
  } else {
    if (h.style === "perp") A.push(sp(90));
    else if (h.style === "minusplus") A.push(sp(-45), sp(45));
    else if (h.style === "plusminus") A.push(sp(45), sp(-45));
    else if (h.style === "moire") A.push(sp(-10));
  }
  if (angV !== null) A.push(sp(angV * 360 + h.angle));  // así en Krita (el ángulo base se suma dos veces)
  if (h.style !== "moire" && angV === null) A.push(h.angle);
  return { A: A.slice(0, 3), sep: Math.max(0.5, dn.sep ? kHatchSep(sepV, h.sep, h.intervals) : h.sep),
    thick: Math.max(1, Math.round(h.thick * thV)), ox: h.ox, oy: h.oy };
}
function kHatchLines(g, H, ox, oy, S) {  // las líneas en un lienzo de S×S cuyo origen está en (ox, oy) de la página
  g.save();
  g.setTransform(1, 0, 0, 1, -ox, -oy);
  g.strokeStyle = "#000"; g.lineWidth = H.thick; g.lineCap = "butt";
  g.beginPath();
  const pad = H.thick + 2, x0 = ox - pad, x1 = ox + S + pad, y0 = oy - pad, y1 = oy + S + pad;
  for (const a of H.A) {
    if (Math.abs(Math.abs(a) - 90) < 1e-9) {
      for (let k = Math.ceil((x0 - H.ox) / H.sep); H.ox + k * H.sep <= x1; k++) { const X = H.ox + k * H.sep; g.moveTo(X, y0); g.lineTo(X, y1); }
      continue;
    }
    const r = a * Math.PI / 180, m = Math.tan(r), c = Math.abs(Math.cos(r)), base = H.oy - m * H.ox;
    const us = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => (y - m * x - base) * c);
    for (let k = Math.ceil(Math.min(...us) / H.sep); k * H.sep <= Math.max(...us); k++) {
      const off = base + k * H.sep / c;
      g.moveTo(x0, m * x0 + off); g.lineTo(x1, m * x1 + off);
    }
  }
  g.stroke();
  g.restore();
}
// dibuja una estampa; target: el lienzo y el rectángulo sucio del trazo (o de la máscara). Devuelve el tamaño.
function kDab(st, s, b, x, y, info, target, isMask) {
  const t = b.tip, dn = b.dyn || {}, jt = b.jitter || {}, rnd = st.rnd;
  let size = (isMask ? target.size : s.size) * (dn.size ? kSize(dn.size, info, st, "size") : 1);
  if (jt.size) size *= 1 - jt.size * rnd();
  if (size < 0.01) return size;
  // opacidad y flujo (Krita): en «lavar» la opacidad del pincel va sobre el trazo entero, no en cada estampa
  const build = b.paintMode === "buildup" || isMask;
  let alpha = (isMask ? (b.flow ?? 1) : (s.flow ?? 1)) * (dn.flow ? kSize(dn.flow, info, st, "flow", false) : 1);
  alpha *= (build ? (isMask ? (b.opacity ?? 1) : (s.alpha ?? 1)) : 1) * (dn.opacity ? kSize(dn.opacity, info, st, "opacity", false) : 1);
  if (size < 1) { alpha *= size; size = 1; }
  if (jt.opacity) alpha *= 1 - jt.opacity * rnd();
  if (alpha <= 0.002) return size;
  // giro (KisRotationOption): con la opción apagada, la punta acompaña el giro de la vista
  const vrot = (s.view && s.view.rot) || 0, vmir = !!(s.view && s.view.mir);
  let R;
  if (dn.rotation) {
    const v = kRotLike(dn.rotation, info, st, "rotation", -vrot / 360, vmir, -1);
    R = (((1 - v) * Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  } else R = vrot * Math.PI / 180;
  let ang = ((b.angle || 0) + (t.angle || 0)) * Math.PI / 180 - R;
  if (jt.angle) ang += (rnd() * 2 - 1) * Math.PI * jt.angle;
  const ratio = dn.ratio ? kSize(dn.ratio, info, st, "ratio") : 1;
  let fx = 1, fy = 1;
  if (dn.mirror && (dn.mirror.h || dn.mirror.v) && kSize(dn.mirror, info, st, "mirror") >= 0.5) { if (dn.mirror.h) fx = -1; if (dn.mirror.v) fy = -1; }
  if (vmir) { fx = -fx; ang = -ang; }
  // punta
  let img, w, h;
  const cpu = !!(target.canvas && target.canvas._rf);  // el trazo se arma en la memoria normal: todo lo de la estampa también
  const varies = !isMask && !b.erase && !!((b.colorSource && b.colorSource !== "plain") || dn.mix || dn.darken || dn.hue || dn.sat || dn.val);
  const smudging = !!st.sm && !isMask;  // mezcla de color en una capa de píxeles: la punta va en blanco (es la forma)
  let color = isMask ? "#ffffff" : b.erase ? "#000000" : varies ? kColor(s, info, st) : s.color || "#000000";
  const smPaint = color;
  if (smudging) color = "#ffffff";
  // con color que cambia y estampa armada en un lienzo de paso (textura o nitidez), el color se pone ahí mismo:
  // teñir antes la punta en otro lienzo costaba dibujar la estampa dos veces
  const tintInPass = varies && !smudging && ((b.texture && !b.texture.off && !b.texture.stroke) || (dn.sharpness && b.sharp) || b.hatch);
  let tintLater = null;
  // con la tarjeta de video (kgl.js): la punta tal cual y el color aparte; se tiñe al dibujar
  const useGL = !!st.gl && !smudging;
  let glTip = null, glTint = null;
  // con el color fijo, la punta teñida se guarda una vez (teñir en cada estampa en un lienzo compartido obliga a
  // la tarjeta de video a esperar en cada una: con pinceles de espaciado chico, como los de Nacho, se trababa)
  if (t.kind === "image") {
    const fr = t.frames || [];
    if (!fr.length) return size;
    let i = 0;
    if (t.select === "incremental") i = st.dabs % fr.length;
    else if (t.select === "random") i = Math.floor(rnd() * fr.length);
    else if (t.select === "angular") i = Math.floor((((info.dir / (2 * Math.PI)) % 1 + 1) % 1) * fr.length);
    else if (t.select === "pressure") i = Math.min(fr.length - 1, Math.floor(info.p * fr.length));
    const base = imageTip(fr[i], t.mode === "color" ? "color" : "mask", "#ffffff", t.mid);
    if (!base) return size;
    const iw = base.naturalWidth || base.width, ih = base.naturalHeight || base.height, k = size / Math.max(iw, ih);
    w = iw * k; h = ih * k;
    img = t.mode === "color" || t.mode === "light" ? imageTip(fr[i], t.mode, color, t.mid) : null;
    if (useGL) { if (img) glTip = img; else { glTip = base; glTint = color; } }
    else {
    if (!img && tintInPass) { img = base; tintLater = [color, Math.ceil(w), Math.ceil(h)]; }
    if (!img) img = varies ? kTinted(base, color, Math.ceil(w), Math.ceil(h), cpu) : imageTip(fr[i], "mask", color, t.mid);
    }
  } else {
    let D = 8;
    while (D < size * 1.05 && D < 512) D *= 2;
    let tip = t;
    // Suavidad (Krita, puntas automáticas): el borde se endurece o se ablanda en cada estampa
    if (dn.softness && (t.profile || "default") === "default") tip = { ...t, fade: Math.round(Math.min(1, (t.fade || 0) * kSize(dn.softness, info, st, "softness")) * 50) / 50 };
    const variant = (tip.density ?? 1) < 1 || (tip.randomness ?? 0) > 0 ? Math.floor(rnd() * 6) : 0;
    const base = autoTipCanvas(tip, D, variant);
    if (useGL) { glTip = base; glTint = color; }
    else if (tintInPass) { img = base; tintLater = [color, Math.ceil(size), Math.ceil(size)]; }
    else img = varies ? kTinted(base, color, Math.ceil(size), Math.ceil(size), cpu) : tinted(base, color, "a" + tipKey(tip) + "|" + D + "|" + variant);
    w = size; h = size;
  }
  h *= ratio;
  // dispersión (KisScatterOption): ±diámetro × valor; con un solo eje, a lo largo o a lo ancho del trazo
  if (dn.scatter && b.scatter) {
    const amt = Math.max(w, h) * kSize(dn.scatter, info, st, "scatter");
    const ax = b.scatter.x !== false, ay = b.scatter.y !== false;
    if (ax && ay) { x += (rnd() * 2 - 1) * amt; y += (rnd() * 2 - 1) * amt; }
    else if (ax || ay) {
      const j = (rnd() * 2 - 1) * amt, cx = Math.cos(info.dir), cy = Math.sin(info.dir);
      if (ax) { x += cx * j; y += cy * j; } else { x += -cy * j; y += cx * j; }
    }
  }
  // nitidez (KisSharpnessOption): alinear a los píxeles
  let thr = null;
  if (dn.sharpness && b.sharp) {
    const v = kSize(dn.sharpness, info, st, "sharpness");
    if (b.sharp.align) {
      if (Math.abs(v - 1) < 1e-6) { x = Math.round(x); y = Math.round(y); }
      else { x = v * Math.round(x) + (1 - v) * x; y = v * Math.round(y) + (1 - v) * y; }
    }
    thr = v;
  }
  const H = b.hatch && !isMask ? kHatch(b, info, st) : null;
  const rad = Math.hypot(w, h) / 2 + 1;
  const bb = target.bbox;
  bb[0] = Math.min(bb[0], x - rad); bb[1] = Math.min(bb[1], y - rad); bb[2] = Math.max(bb[2], x + rad); bb[3] = Math.max(bb[3], y + rad);
  if (target.dirty) { const d = target.dirty; d[0] = Math.min(d[0], x - rad); d[1] = Math.min(d[1], y - rad); d[2] = Math.max(d[2], x + rad); d[3] = Math.max(d[3], y + rad); }
  if (!isMask && st.ld) ldAdd(st.ld, x - rad, y - rad, x + rad, y + rad);  // pintar en vivo: lo que cambió
  if (smudging) {  // mezcla de color (smudge.js): lee la capa y pinta ahí mismo
    const sm = b.smudge;
    smDab(st.sm, sm, { x, y, w, h, ang, fx, fy, img,
      opacity: Math.min(1, (s.alpha ?? 1) * (dn.opacity ? kSize(dn.opacity, info, st, "opacity", false) : 1)),
      smudge: sm.rate ? kSize(sm.rate, info, st, "smudge") : 1, color: sm.color ? kSize(sm.color, info, st, "colorrate") : 0,
      radius: sm.radius && typeof sm.radius === "object" ? kSize(sm.radius, info, st, "smudgeradius") : 0, paint: smPaint, blend: b.blend });
    return Math.max(w, h);
  }
  if (useGL) {
    const tx = !isMask && b.texture && !b.texture.off && !b.texture.stroke && textureHoles(b.texture);
    let k = 0, scl = 1;
    if (tx) {
      k = Math.min(1, (b.texture.strength ?? 1) * (b.texture.dyn ? kSize(b.texture.dyn, info, st, "texture") : 1));
      scl = Math.max(0.01, b.texture.scale ?? 1);
      if (b.texture.perSize) scl = Math.max(0.001, scl * Math.max(w, h) / Math.max(1, tx.width));
    }
    let tol = -1, low = -1;
    if (thr !== null) { tol = 255 - thr * 255; low = (100 - (b.sharp.softness ?? 0)) * tol / 100; }
    kglDab(st, isMask, x, y, w, h, ang, fx, fy, rad, glTip, glTint, Math.min(1, alpha), k > 0 ? tx : null, k, scl, tol, low, H);
    return Math.max(w, h);
  }
  const g = target.canvas.getContext("2d");
  const iw = img._tint ? img._w : img.naturalWidth || img.width, ih = img._tint ? img._h : img.naturalHeight || img.height;
  if (cpu) img = kCpuTip(img);
  const tx = !isMask && b.texture && !b.texture.off && !b.texture.stroke && textureHoles(b.texture);
  if (tx || thr !== null || H) {
    const S = Math.ceil(rad * 2) + 2;
    const rf = thr !== null;
    const cell = rf && !H ? kAtlasCell(S) : null;
    if (cell) {
      const [cx, cy] = cell, sc = kAtlasG;
      const ox = Math.floor(x) - Math.floor(S / 2), oy = Math.floor(y) - Math.floor(S / 2);
      sc.save();
      sc.setTransform(1, 0, 0, 1, cx, cy); sc.globalCompositeOperation = "source-over"; sc.globalAlpha = 1;
      sc.beginPath(); sc.rect(0, 0, S, S); sc.clip();
      sc.clearRect(0, 0, S, S);
      sc.translate(x - ox, y - oy); sc.rotate(ang); sc.scale(fx, fy);
      sc.drawImage(kCpuTip(img), 0, 0, iw, ih, -w / 2, -h / 2, w, h);
      sc.setTransform(1, 0, 0, 1, cx, cy);
      if (tintLater) { sc.globalCompositeOperation = "source-in"; sc.fillStyle = tintLater[0]; sc.fillRect(0, 0, S, S); sc.globalCompositeOperation = "source-over"; }
      if (tx) {
        const k = (b.texture.strength ?? 1) * (b.texture.dyn ? kSize(b.texture.dyn, info, st, "texture") : 1);
        if (k > 0) {
          let scl = Math.max(0.01, b.texture.scale ?? 1);
          if (b.texture.perSize) scl = Math.max(0.001, scl * Math.max(w, h) / Math.max(1, tx.width));
          const [pat, rest] = b.texture.perSize ? [sc.createPattern(kCpuTip(tx), "repeat"), scl] : kTexPattern(sc, tx, scl, true);
          pat.setTransform(new DOMMatrix().translate(-ox + st.tOff[0], -oy + st.tOff[1]).scale(rest));
          sc.globalCompositeOperation = "destination-out"; sc.globalAlpha = Math.min(1, k);
          sc.fillStyle = pat; sc.fillRect(0, 0, S, S);
        }
      }
      sc.restore();
      const tol = 255 - thr * 255, soft = b.sharp.softness ?? 0;
      kSharpTargets.add(g);
      kSharpPend.push({ g, cx, cy, S, ox, oy, tol, low: (100 - soft) * tol / 100, alpha: Math.min(1, alpha), op: g.globalCompositeOperation });
      return Math.max(w, h);
    }
    if (kSharpTargets.has(g)) kSharpFlush();
    const onCpu = rf || cpu;
    const scr = kPassCanvas(onCpu ? "scr-cpu" : "scr", S);
    const sc = scr.getContext("2d");
    sc.setTransform(1, 0, 0, 1, 0, 0); sc.globalCompositeOperation = "source-over"; sc.globalAlpha = 1;
    sc.clearRect(0, 0, S, S);
    const ox = Math.floor(x) - Math.floor(S / 2), oy = Math.floor(y) - Math.floor(S / 2);  // en píxeles enteros
    sc.translate(x - ox, y - oy); sc.rotate(ang); sc.scale(fx, fy);
    sc.drawImage(rf ? kCpuTip(img) : img, 0, 0, iw, ih, -w / 2, -h / 2, w, h);
    sc.setTransform(1, 0, 0, 1, 0, 0);
    if (tintLater) { sc.globalCompositeOperation = "source-in"; sc.fillStyle = tintLater[0]; sc.fillRect(0, 0, S, S); sc.globalCompositeOperation = "source-over"; }
    if (H) {  // tramado: solo queda la punta donde pasan las líneas
      const hc = kPassCanvas(onCpu ? "hatch-cpu" : "hatch", S), hg = hc.getContext("2d");
      hg.setTransform(1, 0, 0, 1, 0, 0); hg.clearRect(0, 0, S, S);
      kHatchLines(hg, H, ox, oy, S);
      sc.globalCompositeOperation = "destination-in"; sc.drawImage(hc, 0, 0, S, S, 0, 0, S, S);
      sc.globalCompositeOperation = "source-over";
    }
    if (tx) {
      const k = (b.texture.strength ?? 1) * (b.texture.dyn ? kSize(b.texture.dyn, info, st, "texture") : 1);
      if (k > 0) {
        let scl = Math.max(0.01, b.texture.scale ?? 1);
        if (b.texture.perSize) scl = Math.max(0.001, scl * Math.max(w, h) / Math.max(1, tx.width));
        const [pat, rest] = b.texture.perSize ? [sc.createPattern(onCpu ? kCpuTip(tx) : tx, "repeat"), scl] : kTexPattern(sc, tx, scl, onCpu);
        pat.setTransform(new DOMMatrix().translate(-ox + st.tOff[0], -oy + st.tOff[1]).scale(rest));
        sc.globalCompositeOperation = "destination-out"; sc.globalAlpha = Math.min(1, k);
        sc.fillStyle = pat; sc.fillRect(0, 0, S, S);
        sc.globalAlpha = 1; sc.globalCompositeOperation = "source-over";
      }
    }
    if (thr !== null) {  // todo lo que pasa el umbral queda opaco; lo muy tenue, fuera
      const id = sc.getImageData(0, 0, S, S), d = id.data, tol = 255 - thr * 255, soft = b.sharp.softness ?? 0;
      const low = (100 - soft) * tol / 100;
      for (let i = 3; i < d.length; i += 4) { if (d[i] > tol) d[i] = 255; else if (d[i] <= low) d[i] = 0; }
      sc.putImageData(id, 0, 0);
    }
    g.globalAlpha = Math.min(1, alpha);
    g.drawImage(scr, 0, 0, S, S, ox, oy, S, S);
    g.globalAlpha = 1;
  } else {
    if (kSharpTargets.has(g)) kSharpFlush();  // lo pendiente en este lienzo va antes, para no cambiar el orden
    g.save();
    g.globalAlpha = Math.min(1, alpha);
    g.translate(x, y); g.rotate(ang); g.scale(fx, fy);
    if (tintLater) {  // la textura no estaba lista: se tiñe como siempre
      const ti = kTinted(img, tintLater[0], tintLater[1], tintLater[2], cpu);
      g.drawImage(ti, 0, 0, ti._w, ti._h, -w / 2, -h / 2, w, h);
    } else g.drawImage(img, 0, 0, iw, ih, -w / 2, -h / 2, w, h);
    g.restore();
  }
  return Math.max(w, h);
}

// ---------- trazo ----------
function kInfo(q, prev) {  // datos del lápiz en un punto: [x, y, presión, velocidad, ms, inclinación x, y, giro]
  return { p: q[2] ?? 1, v: q[3] ?? 0, t: q[4] ?? 0, tx: q[5] || 0, ty: q[6] || 0, tw: q[7] || 0 };
}
function kLerp(a, b, k) {
  const o = {};
  for (const key of ["p", "v", "t", "tx", "ty", "tw"]) o[key] = a[key] + (b[key] - a[key]) * k;
  return o;
}
function kSpacing(b, size, info, st) {
  let sp = b.autoSpacing ? Math.max(1, b.autoSpacing * (size < 1 ? size : Math.sqrt(size)) * 0.8) : Math.max(0.5, (b.spacing ?? 0.1) * Math.max(1, size));
  if (b.dyn && b.dyn.spacing) sp *= Math.max(0.01, kSize(b.dyn.spacing, info, st, "spacing"));
  return Math.max(0.5, sp);
}
function kStrokeState(page, s) {
  const st = strokeState(page, s);
  st.pmax = 0;
  st.main = { canvas: st.canvas, bbox: st.bbox, dirty: null };
  st.gl = typeof kglBegin === "function" ? kglBegin(page, s) : null;  // las estampas en la tarjeta de video (kgl.js)
  if (s.b.mask && !s.b.mask.off) {
    const m = s.b.mask;
    st.main.dirty = [Infinity, Infinity, -Infinity, -Infinity];
    // sin tarjeta de video, la máscara y el pincel principal se leen en cada cuadro para combinarlos: van en
    // lienzos de lectura; con ella, viven en texturas y aquí no hacen falta
    releaseCanvas(st.canvas);
    st.canvas = st.main.canvas = st.gl ? null : pageCanvas(page.w, page.h, true);
    st.mask = { canvas: st.gl ? null : pageCanvas(page.w, page.h, true), bbox: [Infinity, Infinity, -Infinity, -Infinity], dirty: st.main.dirty,
      size: m.useMaster === false ? (m.b.size || s.size) : s.size * (m.coeff ?? 1) };
    st.mrnd = mulberry32((s.seed || 1) ^ 0x5bd1e995);
    st.mcarry = 0; st.mdabs = 0;
    // «parallel» lo lee en cada cuadro (sin tarjeta de video: con ella, la mezcla se hace allá)
    st.out = pageCanvas(page.w, page.h, !st.gl && s.b.blend === "parallel" && !s.b.erase);
  } else if (st.gl && st.canvas._rf) { releaseCanvas(st.canvas); st.canvas = st.main.canvas = pageCanvas(page.w, page.h); }
  if (st.gl) (st.mask ? st.out : st.canvas)._kglSt = st;  // para que parallelBlit encuentre la textura del trazo
  return st;
}
// estampa los puntos nuevos del trazo (desde st.n)
const angDiff = (a, b) => { let d = (b - a) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return d; };
function kFanStep(b) {  // «abanico en las esquinas» del sensor de dirección en el giro (radianes) o 0
  const r = b.dyn && b.dyn.rotation;
  if (!r) return 0;
  const sn = (r.sensors || [r]).find((x) => (K_ALIAS[x.sensor] || x.sensor) === "drawingangle" && x.fan);
  return sn ? Math.max(1, sn.fan) * Math.PI / 180 : 0;
}
function kAdvance(st, s) {
  try { kAdvanceDabs(st, s); } finally { kSharpFlush(); if (st.gl) kglFlush(st); }
}
// ---------- boceto (KisSketchPaintOp, del proyecto Harmony de mrdoob) ----------
// en cada tramo del trazo, líneas del punto nuevo hacia los puntos anteriores que caen dentro del pincel
const kTipAlpha = new WeakMap();
function kSketchTipAlpha(b, size) {  // la transparencia de la punta (modo no simple), una vez por punta
  const t = b.tip;
  let base = null;
  if (t.kind === "image") { const fr = t.frames || []; base = fr.length ? imageTip(fr[0], t.mode === "color" ? "color" : "mask", "#ffffff", t.mid) : null; }
  else { let D = 8; while (D < size * 1.05 && D < 512) D *= 2; base = autoTipCanvas(t, D, 0); }
  if (!base) return null;
  let e = kTipAlpha.get(base);
  if (!e) {
    const w = base.naturalWidth || base.width, h = base.naturalHeight || base.height, c = newCanvas(w, h), g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(base, 0, 0);
    const d = g.getImageData(0, 0, w, h).data, a = new Uint8Array(w * h);
    for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
    e = { a, w, h };
    kTipAlpha.set(base, e);
  }
  return e;
}
function kSketchAdvance(st, s) {
  const b = s.b, sk = b.sketch, dn = b.dyn || {}, pts = s.pts, g = st.canvas.getContext("2d");
  if (!st.skPts) { st.skPts = []; st.skOp = 1; st.skCol = s.color || "#000000"; }
  const R = kHexRgb(s.color || "#000000");
  for (let i = st.n; i < pts.length; i++) {
    const q = pts[i], x = q[0], y = q[1], info = kInfo(q);
    const L = st.last || { x, y, info };
    const len = Math.hypot(x - L.x, y - L.y);
    info.dir = len > 1e-3 ? Math.atan2(y - L.y, x - L.x) : (L.info.dir || 0);
    info.pmax = st.pmax = Math.max(st.pmax, info.p);
    st.skPts.push(x, y);
    st.last = { x, y, info };
    const scale = dn.size ? kSize(dn.size, info, st, "size") : 1;
    if (s.size * scale <= 0.01) continue;
    const lw = Math.max(0.9, (dn.lineWidth ? kSize(dn.lineWidth, info, st, "linewidth") : 1) * sk.lineWidth);
    const offs = (dn.offsetScale ? kSize(dn.offsetScale, info, st, "offsetscale") : 1) * sk.offset * 0.01;
    const rot = dn.rotation ? (1 - kRotLike(dn.rotation, info, st, "rotation", 0, false, -1)) * Math.PI : 0;
    const prob = (dn.density ? kSize(dn.density, info, st, "density") : 1) * sk.probability;
    const lines = [];  // [x0, y0, x1, y1, opacidad, color]
    if (sk.connect && len > 1e-3) lines.push([L.x, L.y, x, y, st.skOp, st.skCol]);
    let thr, ta = null, tw = 0, th = 0;
    if (sk.simple) thr = Math.pow(s.size * 0.5 * scale, 2);
    else {  // la forma de la punta, a su tamaño y giro
      ta = kSketchTipAlpha(b, s.size * scale);
      if (!ta) continue;
      const k = s.size * scale / Math.max(ta.w, ta.h);
      tw = ta.w * k; th = ta.h * k * (b.tip.ratio && b.tip.kind !== "image" ? 1 : 1);
      const bw = Math.abs(tw * Math.cos(rot)) + Math.abs(th * Math.sin(rot)), bh = Math.abs(tw * Math.sin(rot)) + Math.abs(th * Math.cos(rot));
      thr = Math.pow(Math.max(bw, bh) * 0.5, 2);
    }
    const density = thr * prob;
    let probability = 1 - prob;
    const P = st.skPts, cr = Math.cos(-rot), sr = Math.sin(-rot);
    for (let j = 0; j < P.length; j += 2) {
      const dx = P[j] - x, dy = P[j + 1] - y, dist = dx * dx + dy * dy;
      if (sk.simple) { if (!(dist < thr)) continue; }
      else {  // ¿cae sobre la punta?
        if (dist > thr) continue;
        const lx = (dx * cr - dy * sr) / tw + 0.5, ly = (dx * sr + dy * cr) / th + 0.5;
        if (lx < 0 || ly < 0 || lx >= 1 || ly >= 1 || !ta.a[Math.floor(ly * ta.h) * ta.w + Math.floor(lx * ta.w)]) continue;
      }
      if (sk.distDensity) probability = dist / density;
      if (st.rnd() >= probability) {
        const ox = dx * offs, oy = dy * offs;
        if (sk.randomRGB) { const r1 = st.rnd(), r2 = st.rnd(), r3 = st.rnd(); st.skCol = kRgbHex([r1 * R[0], r2 * R[1], r3 * R[2]]); }
        let op = 1;
        if (sk.distOpacity) op *= Math.round(1 - dist / thr);
        if (sk.randomOpacity) op *= st.rnd();
        st.skOp = op;
        if (sk.magnet) lines.push([x + ox, y + oy, P[j] - ox, P[j + 1] - oy, op, st.skCol]);
        else lines.push([x + ox, y + oy, x - ox, y - oy, op, st.skCol]);
      }
    }
    if (!lines.length) continue;
    // el tramo se arma aparte y se pega con la opacidad del pincel (como el «dab» de Krita)
    let X0 = Infinity, Y0 = Infinity, X1 = -Infinity, Y1 = -Infinity;
    for (const l of lines) { X0 = Math.min(X0, l[0], l[2]); Y0 = Math.min(Y0, l[1], l[3]); X1 = Math.max(X1, l[0], l[2]); Y1 = Math.max(Y1, l[1], l[3]); }
    const pad = lw + 2;
    X0 = Math.floor(X0 - pad); Y0 = Math.floor(Y0 - pad); X1 = Math.ceil(X1 + pad); Y1 = Math.ceil(Y1 + pad);
    const W = X1 - X0, Hh = Y1 - Y0, pc = kPassCanvas("sketch", Math.max(W, Hh)), pg = pc.getContext("2d");
    pg.setTransform(1, 0, 0, 1, 0, 0); pg.globalAlpha = 1; pg.globalCompositeOperation = "source-over";
    pg.clearRect(0, 0, W, Hh);
    pg.translate(-X0, -Y0);
    pg.lineWidth = lw; pg.lineCap = lw > 1.5 ? "round" : "butt";
    let cur = null;
    const flushPath = () => { if (cur) { pg.stroke(); cur = null; } };
    for (const l of lines) {
      if (l[4] <= 0 || (l[0] === l[2] && l[1] === l[3])) continue;  // el punto mismo: línea de largo 0
      const key = l[4] + "|" + l[5];
      if (cur !== key || l[4] < 1) { flushPath(); pg.globalAlpha = l[4]; pg.strokeStyle = l[5]; pg.beginPath(); cur = key; }
      pg.moveTo(l[0], l[1]); pg.lineTo(l[2], l[3]);
      if (l[4] < 1) flushPath();  // las transparentes se acumulan una sobre otra, como en Krita
    }
    flushPath();
    const a = (s.alpha ?? 1) * (dn.opacity ? kSize(dn.opacity, info, st, "opacity", false) : 1);
    g.globalAlpha = Math.min(1, a);
    g.drawImage(pc, 0, 0, W, Hh, X0, Y0, W, Hh);
    g.globalAlpha = 1;
    const bb = st.bbox;
    bb[0] = Math.min(bb[0], X0); bb[1] = Math.min(bb[1], Y0); bb[2] = Math.max(bb[2], X1); bb[3] = Math.max(bb[3], Y1);
    if (st.ld) ldAdd(st.ld, X0, Y0, X1, Y1);
    st.dabs++;
  }
  st.n = pts.length;
}
function kAdvanceDabs(st, s) {
  if (s.b.sketch) { kSketchAdvance(st, s); return; }
  const pts = s.pts, b = s.b, air = b.airbrush, m = b.mask && !b.mask.off ? b.mask : null, fan = kFanStep(b);
  const paint = (x, y, info) => { info.pmax = st.pmax = Math.max(st.pmax, info.p); const r = kDab(st, s, b, x, y, info, st.main, false); st.dabs++; return r; };
  const mainDab = (x, y, info) => {
    const ld = st.lastDab;
    if (fan && ld) {  // KisPaintOpUtils::paintFan: estampas intermedias girando de a «paso» grados en la esquina
      const full = Math.abs(angDiff(ld.dir, info.dir));
      let last = ld.dir, i = 0;
      while (Math.abs(angDiff(last, info.dir)) > fan && i < 64) {
        last += Math.sign(angDiff(last, info.dir)) * fan;
        const t = full > 0 ? fan * i++ / full : 0, o = kLerp(ld.info, info, t);
        o.dir = last;
        paint(ld.x + (x - ld.x) * t, ld.y + (y - ld.y) * t, o);
      }
    }
    st.lastDab = { x, y, info, dir: info.dir };
    return paint(x, y, info);
  };
  const maskDab = (x, y, info) => {
    const keep = [st.rnd, st.dabs];
    st.rnd = st.mrnd; st.dabs = st.mdabs;
    const r = kDab(st, s, m.b, x, y, info, st.mask, true);
    st.mdabs = st.dabs + 1; [st.rnd, st.dabs] = keep;
    return r;
  };
  for (let i = st.n; i < pts.length; i++) {
    const q = pts[i], x = q[0], y = q[1], info = kInfo(q);
    if (!st.last) {
      info.dir = 0;
      st.last = { x, y, info };
      const sz = mainDab(x, y, { ...info });
      st.carry = air && air.ignoreSpacing ? Infinity : kSpacing(b, sz, info, st);
      if (m) st.mcarry = kSpacing(m.b, maskDab(x, y, { ...info }), info, st);
      if (air) st.nextAir = info.t + 1000 / Math.max(1, air.rate || 50);
      continue;
    }
    const L = st.last, dx = x - L.x, dy = y - L.y, len = Math.hypot(dx, dy);
    const dir = len > 1e-3 ? Math.atan2(dy, dx) : L.info.dir;
    if (st.lockedDir === undefined && len > 1e-3) st.lockedDir = dir;
    info.dir = dir;
    const at = (k) => { const o = kLerp(L.info, info, k); o.dir = dir; return o; };
    if (len > 1e-3 && !(air && air.ignoreSpacing)) {
      let pos = st.carry;
      while (pos <= len) {
        const k = pos / len, inf = at(k), d0 = st.dist;
        st.dist = d0 + pos;
        const sz = mainDab(L.x + dx * k, L.y + dy * k, inf);
        st.dist = d0;
        pos += kSpacing(b, sz, inf, st);
        if (st.dabs > 200000) break;
      }
      st.carry = pos - len;
    }
    if (m && len > 1e-3) {
      let pos = st.mcarry;
      while (pos <= len) {
        const k = pos / len, inf = at(k), d0 = st.dist;
        st.dist = d0 + pos;
        const sz = maskDab(L.x + dx * k, L.y + dy * k, inf);
        st.dist = d0;
        pos += kSpacing(m.b, sz, inf, st);
        if (st.mdabs > 200000) break;
      }
      st.mcarry = pos - len;
    }
    // aerógrafo: además, una estampa cada 1/rate segundos (también con el lápiz quieto)
    if (air) {
      const iv = 1000 / Math.max(1, air.rate || 50), dt = info.t - L.info.t;
      let n = 0;
      while (st.nextAir <= info.t && n++ < 2000) {
        const k = dt > 0 ? Math.min(1, Math.max(0, (st.nextAir - L.info.t) / dt)) : 1;
        mainDab(L.x + dx * k, L.y + dy * k, at(k));
        st.nextAir += iv;
      }
    }
    st.dist += len;
    st.last = { x, y, info };
  }
  st.n = pts.length;
}
// el resultado del pincel de máscara: la transparencia del trazo combinada con la de la máscara (como Krita)
const K_MASK_OPS = {
  multiply: (m, a) => (m * a) / 255,
  darken: (m, a) => Math.min(m, a),
  subtract: (m, a) => Math.max(0, a - m),
  linear_dodge: (m, a) => (a === 0 ? 0 : Math.min(255, m + a)),
  linear_burn: (m, a) => Math.max(0, m + a - 255),
  hard_mix_softer_photoshop: (m, a) => Math.min(255, Math.max(0, 3 * a - 2 * (255 - m))),
  hard_mix_photoshop: (m, a) => (m + a > 255 ? 255 : 0),
  overlay: (m, a) => { const s = m / 255, d = a / 255; return 255 * (d > 0.5 ? 1 - (1 - s) * (1 - (2 * d - 1)) : s * 2 * d); },
  dodge: (m, a) => (m >= 255 ? (a === 0 ? 0 : 255) : Math.min(255, (a * 255) / (255 - m))),
  burn: (m, a) => (m <= 0 ? (a >= 255 ? 255 : 0) : Math.max(0, 255 - ((255 - a) * 255) / m)),
};
function kMaskComposite(st, s) {
  if (st.gl) { kglMask(st, s); return; }
  const d = st.main.dirty;
  if (!isFinite(d[0])) return;
  const W = st.out.width, H = st.out.height;
  const X0 = Math.max(0, Math.floor(d[0])), Y0 = Math.max(0, Math.floor(d[1])), X1 = Math.min(W, Math.ceil(d[2])), Y1 = Math.min(H, Math.ceil(d[3]));
  d[0] = d[1] = Infinity; d[2] = d[3] = -Infinity;
  if (X1 <= X0 || Y1 <= Y0) return;
  const w = X1 - X0, h = Y1 - Y0;
  const a = st.main.canvas.getContext("2d", { willReadFrequently: true }).getImageData(X0, Y0, w, h);
  const mk = st.mask.canvas.getContext("2d", { willReadFrequently: true }).getImageData(X0, Y0, w, h).data;
  const op = K_MASK_OPS[s.b.mask.op] || K_MASK_OPS.multiply, ad = a.data;
  for (let i = 3; i < ad.length; i += 4) if (ad[i]) ad[i] = op(mk[i], ad[i]);
  st.out.getContext("2d").putImageData(a, X0, Y0);
}
function kCrop(st) {
  if (st.cropped) return;
  if (st.gl) kglEnd(st);  // el lienzo del trazo ya tiene todo: las texturas vuelven a quedar libres
  const src = st.mask ? st.out : st.canvas;
  if (st.mask) { releaseCanvas(st.canvas); releaseCanvas(st.mask.canvas); }  // el principal y la máscara ya no hacen falta
  st.canvas = src; cropStroke(st);
  if (st.main) st.main.canvas = null;
  st.mask = st.mask ? { ...st.mask, canvas: null } : null; st.out = null;
}
function drawBrushStrokeK(ctx, s, page) {
  const b = s.b;
  if (!brushReady(b) || (b.mask && !b.mask.off && !brushReady(b.mask.b))) return false;
  const key = strokeKey(s);
  let st = strokeCache.get(key);
  const p0 = s.pts[0];
  if (!st || st.cropped && s.pts.length !== st.n || s.pts.length < st.n || st.p0[0] !== p0[0] || st.p0[1] !== p0[1]
      || st.W !== page.w || st.H !== page.h) {
    st = kStrokeState(page, s);
    st.p0 = p0; st.W = page.w; st.H = page.h;
    // mezcla de color: solo mientras se pinta en una capa de píxeles (el resultado depende de lo que hay debajo)
    if (s._sm && s === liveBrushStroke && page.state && typeof smBegin === "function") {
      const L = page.state.paint.find((l) => l.id === s.layer), ras = L && isRaster(L) ? rasterCanvas(page, L) : null;
      if (ras) st.sm = smBegin(page, ras);
      if (st.sm && s._cloneOff) st.sm.cloneOff = s._cloneOff;
    }
    strokeCache.set(key, st);
    if (strokeCache.size > 600) strokeCache.delete(strokeCache.keys().next().value);
  } else { strokeCache.delete(key); strokeCache.set(key, st); }
  if (st.n < s.pts.length) { kAdvance(st, s); if (st.mask) kMaskComposite(st, s); }
  if (st.sm) return true;  // la mezcla se ve en la capa misma (render.js usa el resultado de la tarjeta de video)
  if (s !== liveBrushStroke) kCrop(st);
  ctx.save();
  // en «lavar», la opacidad del pincel se aplica al trazo entero; en «acumular» ya va en cada estampa
  ctx.globalAlpha *= b.paintMode === "buildup" || b.sketch ? 1 : Math.min(1, s.alpha ?? 1);  // boceto: va en cada tramo
  if (b.erase) ctx.globalCompositeOperation = "destination-out";
  if (!st.cropped && st.mask) strokeBlit(ctx, st.out, 0, 0, s);
  else {
    const tex = strokeTexture(st, s);
    if (tex) strokeBlit(ctx, tex.c, tex.x, tex.y, s); else strokeBlit(ctx, st.canvas, st.ox, st.oy, s);
  }
  ctx.restore();
  return true;
}
