"use strict";
/* Motor de pinceles de estampado (como el pincel de píxeles de Krita): a lo largo del trazo se estampa
   la punta cada cierto espacio, con su tamaño, opacidad, giro y posición controlados por la presión del
   lápiz, la dirección, el azar, etc. Sin interfaz: lo usan render.js (dibujar) y app.js (pintar).

   Un trazo nuevo guarda: {type:"brush", engine:2, b:{punta y dinámicas}, size, alpha, flow, color, seed,
   pts:[[x, y, presión], …]}. Los trazos viejos (sin engine) se siguen dibujando como antes. */

// ---------- pinceles incluidos ----------
const AUTO_TIP = (o = {}) => ({ kind: "auto", shape: "circle", profile: "default", fade: 0.05, ratio: 1, angle: 0, density: 1, randomness: 0, ...o });
const PRESS = (lo, mid) => ({ sensor: "pressure", curve: mid ? [[0, lo], [0.5, mid], [1, 1]] : [[0, lo], [1, 1]], strength: 1 });
const BASE_BRUSH = { tip: AUTO_TIP(), size: 12, spacing: 0.08, autoSpacing: null, opacity: 1, flow: 1, angle: 0, erase: false,
  scatter: null, dyn: {}, jitter: {}, texture: null, notes: [] };
const BI = (id, name, o) => ({ ...BASE_BRUSH, id, name, group: "Básicos", builtin: true, ...o });
const BUILTIN_BRUSHES = [
  BI("b-hard", "Redondo duro", { size: 12, dyn: { size: PRESS(0.25) } }),
  BI("b-ink", "Tinta (presión)", { size: 8, spacing: 0.04, tip: AUTO_TIP({ fade: 0.02 }), dyn: { size: PRESS(0.04, 0.7) } }),
  BI("b-soft", "Redondo suave", { size: 40, flow: 0.35, tip: AUTO_TIP({ profile: "gauss", fade: 1 }), dyn: { flow: PRESS(0.2) } }),
  BI("b-air", "Aerógrafo", { size: 90, flow: 0.06, spacing: 0.05, tip: AUTO_TIP({ profile: "soft", fade: 1, curve: [[0, 1], [0.5, 0.35], [1, 0]] }), dyn: { flow: PRESS(0.1) } }),
  BI("b-pencil", "Lápiz", { size: 4, opacity: 0.9, spacing: 0.1, tip: AUTO_TIP({ fade: 0.35, density: 0.7, randomness: 0.4 }),
    dyn: { size: PRESS(0.6), opacity: PRESS(0.15) } }),
  BI("b-marker", "Marcador", { size: 18, opacity: 0.6, spacing: 0.05, angle: 45, tip: AUTO_TIP({ shape: "rect", ratio: 0.35, fade: 0.04 }) }),
  BI("b-chalk", "Tiza", { size: 20, spacing: 0.15, scatter: { amount: 0.15, x: true, y: true }, tip: AUTO_TIP({ fade: 0.3, density: 0.45, randomness: 0.7 }),
    dyn: { size: PRESS(0.5) } }),
  BI("b-splat", "Salpicadura", { size: 10, spacing: 1.2, scatter: { amount: 2.5, x: true, y: true }, tip: AUTO_TIP({ fade: 0.1 }),
    jitter: { size: 0.8 } }),
  BI("b-erase", "Borrador", { size: 30, erase: true, tip: AUTO_TIP({ fade: 0.05 }) }),
  BI("b-erase-soft", "Borrador suave", { size: 50, erase: true, flow: 0.5, tip: AUTO_TIP({ profile: "gauss", fade: 1 }) }),
];

// lo que se guarda en cada trazo (el tamaño, la opacidad, el flujo y el color van aparte)
function brushForStroke(b) {
  const { tip, spacing, autoSpacing, angle, erase, scatter, dyn, jitter, texture, kv, paintMode, airbrush, colorSource, sharp, mask,
    taper, colorJitter, dual, smudge, blend, sketch, hatch } = b;
  return JSON.parse(JSON.stringify({ tip, spacing, autoSpacing, angle, erase, scatter, dyn, jitter, texture, kv, paintMode, airbrush,
    colorSource, sharp, mask, taper, colorJitter, dual, smudge, blend, sketch, hatch }));
}
// largo total de un trazo (para el afinado del final)
function strokeLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return L;
}
// variación de color de Procreate (por estampa y por trazo): tono, saturación, luminosidad y oscuridad
function pcJitterColor(hex, cj, st) {
  const n = parseInt(hex.slice(1), 16);
  let r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let h = 0, s = 0, l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  if (!st.cjStroke) st.cjStroke = [st.rnd(), st.rnd(), st.rnd(), st.rnd()];
  const [a, bb, c, d] = st.cjStroke, rnd = st.rnd;
  h += ((cj.h || 0) * (rnd() * 2 - 1) + (cj.sh || 0) * (a * 2 - 1)) * 0.5;
  s = Math.min(1, Math.max(0, s + (cj.s || 0) * (rnd() * 2 - 1) + (cj.ss || 0) * (bb * 2 - 1)));
  l = Math.min(1, Math.max(0, l + (cj.l || 0) * (rnd() * 2 - 1) * 0.5 + (cj.sl || 0) * (c * 2 - 1) * 0.5));
  l *= 1 - Math.min(1, (cj.d || 0) * rnd() + (cj.sd || 0) * d);
  h = ((h % 1) + 1) % 1;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => { t = ((t % 1) + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  const out = s === 0 ? [l, l, l] : [f(h + 1 / 3), f(h), f(h - 1 / 3)];
  return "#" + out.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
}

function brushUrls(b) {
  if (!b) return [];
  return [...((b.tip && b.tip.frames) || []), ...(b.texture ? [b.texture.url] : []), ...(b.mask ? brushUrls(b.mask.b) : []),
    ...(b.dual && !b.dual.off ? brushUrls(b.dual.b) : [])];
}

// ---------- utilidades ----------
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function curveAt(curve, x) {
  if (!curve || !curve.length) return x;
  x = Math.min(1, Math.max(0, x));
  if (x <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [x1, y1] = curve[i];
    if (x <= x1) {
      const [x0, y0] = curve[i - 1];
      return x1 - x0 < 1e-6 ? y1 : y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
  }
  return curve[curve.length - 1][1];
}
function erf(x) {  // aproximación de Abramowitz-Stegun
  const s = Math.sign(x); x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}
const newCanvas = (w, h) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
// lienzos del tamaño de la página para armar trazos: se reciclan (cada trazo usa uno o tres mientras se arma y
// después queda recortado), así abrir una página con cientos de trazos no pide gigas de memoria de golpe
const pagePool = [];
// rf: lienzo para leer píxeles seguido (queda en la memoria normal: leerlo no obliga a esperar a la tarjeta de video)
function pageCanvas(w, h, rf = false) {
  w = Math.max(1, Math.ceil(w)); h = Math.max(1, Math.ceil(h));
  const i = pagePool.findIndex((c) => c.width === w && c.height === h && !!c._rf === rf);
  if (i < 0) { const c = newCanvas(w, h); c._rf = rf; c.getContext("2d", { willReadFrequently: rf }); return c; }
  const c = pagePool.splice(i, 1)[0], g = c.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
  g.clearRect(0, 0, w, h);
  return c;
}
function releaseCanvas(c) {
  if (!c || c.width * c.height < 256 * 256 || pagePool.includes(c)) return;
  pagePool.push(c);
  if (pagePool.length > 4) pagePool.shift();
}

// ---------- puntas ----------
const tipCache = new Map();
function tipKey(t) { return JSON.stringify([t.shape, t.profile, t.fade, t.ratio, t.curve, t.density, t.randomness, t.star]); }

// punta automática (círculo o rectángulo con borde duro, gaussiano o con curva), en blanco con transparencia
function autoTipCanvas(t, D, variant) {
  const key = "a" + tipKey(t) + "|" + D + "|" + variant;
  let c = tipCache.get(key);
  if (c) return c;
  c = newCanvas(D, D);
  const g = c.getContext("2d"), im = g.createImageData(D, D), d = im.data;
  const r = D / 2, ratio = Math.max(0.02, t.ratio ?? 1), fade = Math.min(1, Math.max(0, t.fade ?? 0));
  const rnd = mulberry32(variant * 7919 + D), dens = t.density ?? 1, rand = t.randomness ?? 0;
  const rect = t.shape === "rect", prof = t.profile || "default";
  for (let y = 0; y < D; y++) {
    for (let x = 0; x < D; x++) {
      let px = x + 0.5 - r, py = y + 0.5 - r;
      if (t.star > 2) {  // puntas en estrella, como Krita: el punto se pliega al primer sector
        const sec = Math.PI / t.star, cs = Math.cos(-2 * sec), ss = Math.sin(-2 * sec);
        let a = Math.atan2(py, px);
        while (a > sec) { const sx = px, sy = py; px = cs * sx - ss * sy; py = ss * sx + cs * sy; a -= 2 * sec; }
      }
      const nx = px / r, ny = py / (r * ratio);
      const dist = rect ? Math.max(Math.abs(nx), Math.abs(ny)) : Math.hypot(nx, ny);
      if (dist >= 1.0 + 1 / r) continue;
      let v;
      if (prof === "soft") v = curveAt(t.curve || [[0, 1], [1, 0]], dist);
      else if (prof === "gauss") {
        if (fade < 0.01) v = 1;
        else { const sigma = Math.max(0.02, fade * 0.42); v = 0.5 * (1 - erf((dist - (1 - fade * 0.55)) / (sigma * Math.SQRT2))); }
      } else v = fade < 0.01 || dist <= 1 - fade ? 1 : (1 - dist) / fade;
      v *= Math.min(1, Math.max(0, (1 - dist) * r + 0.5));  // borde suavizado
      if (dens < 1 && rnd() > dens) v = 0;
      if (rand > 0) v *= 1 - rand * rnd();
      if (v <= 0) continue;
      const i = (y * D + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = Math.round(Math.min(1, v) * 255);
    }
  }
  g.putImageData(im, 0, 0);
  if (tipCache.size > 400) tipCache.clear();
  tipCache.set(key, c);
  return c;
}
// punta de imagen como máscara (o a color, tal cual)
function imageTip(url, mode, color, mid = 0.5) {
  const im = imgNow(url);
  if (!im) return null;
  if (mode === "color") return im;
  const key = "i" + url + "|" + mode + "|" + color;
  let c = tipCache.get(key);
  if (c) return c;
  c = newCanvas(im.naturalWidth, im.naturalHeight);
  const g = c.getContext("2d");
  g.drawImage(im, 0, 0);
  if (mode === "light") {
    // conservar luminosidad: el tono medio de la punta es el color del pincel; lo más oscuro lo oscurece y
    // lo más claro lo aclara
    const n = parseInt(color.slice(1), 16), col = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    const id = g.getImageData(0, 0, c.width, c.height), d = id.data, m = Math.min(0.95, Math.max(0.05, mid));
    for (let i = 0; i < d.length; i += 4) {
      const L = d[i] / 255;
      for (let k = 0; k < 3; k++) {
        d[i + k] = L <= m ? col[k] * (L / m) : col[k] + (255 - col[k]) * ((L - m) / (1 - m));
      }
    }
    g.putImageData(id, 0, 0);
  } else {
    g.globalCompositeOperation = "source-in";
    g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
  }
  if (tipCache.size > 400) tipCache.clear();
  tipCache.set(key, c);
  return c;
}
function tinted(src, color, key) {
  const k = "t" + key + "|" + color;
  let c = tipCache.get(k);
  if (c) return c;
  c = newCanvas(src.width, src.height);
  const g = c.getContext("2d");
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
  tipCache.set(k, c);
  return c;
}
// textura: canvas con "agujeros" (lo que la textura le quita a la pintura)
function textureHoles(tx) {
  const im = imgNow(tx.url);
  if (!im) return null;
  const key = "x" + JSON.stringify([tx.url, tx.brightness, tx.contrast, tx.invert]);
  let c = tipCache.get(key);
  if (c) return c;
  c = newCanvas(im.naturalWidth, im.naturalHeight);
  const g = c.getContext("2d");
  g.drawImage(im, 0, 0);
  const id = g.getImageData(0, 0, c.width, c.height), d = id.data;
  const br = tx.brightness || 0, ct = tx.contrast ?? 1;
  for (let i = 0; i < d.length; i += 4) {
    let v = d[i] / 255;
    if (tx.invert) v = 1 - v;
    v = Math.min(1, Math.max(0, (v - 0.5) * ct + 0.5 + br));
    d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = Math.round((1 - v) * 255);
  }
  g.putImageData(id, 0, 0);
  tipCache.set(key, c);
  return c;
}

const part0 = (part, d) => (part && part.length > 0 ? Math.min(1, Math.max(0, d / part.length)) : 1);
// ---------- trazo ----------
// caché de trazos: por el id fijo del trazo (deshacer / rehacer recrean los objetos desde el historial)
const strokeCache = new Map();
const strokeKey = (s) => `${s.sid}|${s.size}|${s.color}|${s.flow}|${s.seed}`;
let liveBrushStroke = null;  // el trazo que se está dibujando (no se recorta hasta soltar)

function brushReady(b) {
  const urls = brushUrls(b);
  let ok = true;
  for (const u of urls) if (!imgNow(u)) { ok = false; loadImg(u).then(() => onImageLoaded()).catch(() => {}); }
  return ok;
}

function sensorValue(dn, st, p, dir, rnd) {
  switch (dn.sensor) {
    case "pressure": return p;
    case "direction": return ((dir / (2 * Math.PI)) % 1 + 1) % 1;
    case "random": return rnd();
    case "strokeRandom": return st.strokeRand;
    case "fade": return Math.min(1, st.dist / (dn.length || 1000));
    case "speed": return st.speed;
    case "tilt": return 1;
    default: return 1;
  }
}
// valor (0-1) de una opción según sus sensores; con varios se combinan como en Krita
function dynValue(dn, st, p, dir, rnd) {
  if (!dn.sensors) return curveAt(dn.curve, sensorValue(dn, st, p, dir, rnd));
  let v = null;
  for (const sn of dn.sensors) {
    const x = curveAt(sn.curve, sensorValue(sn, st, p, dir, rnd));
    if (v === null) { v = x; continue; }
    switch (dn.mode) {
      case "add": v = Math.min(1, v + x); break;
      case "max": v = Math.max(v, x); break;
      case "min": v = Math.min(v, x); break;
      case "diff": v = Math.abs(v - x); break;
      default: v *= x;
    }
  }
  return v ?? 1;
}
function dynMul(dn, st, p, dir, rnd) {  // multiplicador de una opción (1 = sin cambio): fuerza × sensores, como Krita
  if (!dn) return 1;
  return Math.max(0, Math.min(1, (dn.strength ?? 1) * dynValue(dn, st, p, dir, rnd)));
}

function strokeState(page, s) {
  const st = {
    canvas: pageCanvas(page.w, page.h, s.b.blend === "parallel" && !s.b.erase), ox: 0, oy: 0, n: 0, carry: 0, dist: 0, dabs: 0, speed: 0.5,
    rnd: mulberry32(s.seed || 1), last: null, bbox: [Infinity, Infinity, -Infinity, -Infinity], cropped: false,
  };
  st.strokeRand = st.rnd();
  const tx = s.b.texture;
  if (tx && tx.randomOffset) st.tOff = [Math.floor(st.rnd() * (tx.maxOffset || 256)), Math.floor(st.rnd() * (tx.maxOffset || 256))];
  else st.tOff = [0, 0];
  return st;
}

function estSize(b, s, p, st) {  // tamaño esperado de la estampa (el azar cuenta como 1), para el espaciado
  const d = (b.dyn || {}).size;
  if (!d) return s.size;
  return s.size * Math.max(0.05, dynMul(d, st || { speed: 0, dist: 0, strokeRand: 1 }, p, 0, () => 1));
}
function spacingPx(b, size) {
  size = Math.max(1, size);
  if (b.autoSpacing) return Math.max(1, b.autoSpacing * (size < 1 ? size : Math.sqrt(size)) * 0.8);
  return Math.max(0.5, (b.spacing ?? 0.1) * size);
}

function dab(st, s, x, y, p, dir) {
  const b = s.b, t = b.tip, rnd = st.rnd, dn = b.dyn || {}, jt = b.jitter || {};
  let size = s.size * dynMul(dn.size, st, p, dir, rnd);
  if (jt.size) size *= 1 - jt.size * rnd();
  // radio al azar gaussiano (MyPaint «radius_by_random»): las estampas que crecen se aclaran según su área
  let grow = 1;
  if (jt.sizeGauss) {
    const z = Math.sqrt(-2 * Math.log(Math.max(1e-9, rnd()))) * Math.cos(2 * Math.PI * rnd());
    grow = Math.exp(jt.sizeGauss * Math.max(-3, Math.min(3, z)));
    size *= grow;
  }
  if (size < 0.005) return;
  let alpha = (s.flow ?? 1) * dynMul(dn.flow, st, p, dir, rnd) * dynMul(dn.opacity, st, p, dir, rnd);
  if (grow > 1) alpha /= grow * grow;
  if (b.taper) {  // afinado de Procreate: al comienzo, y al final cuando ya se sabe el largo del trazo
    const tp = b.taper, d0 = st.curDist ?? st.dist;
    for (const [part, k] of [[tp.start, part0(tp.start, d0)], [tp.end, part0(tp.end, (st.total ?? Infinity) - d0)]]) {
      if (!part || k >= 1) continue;
      size *= 1 - (part.size || 0) * (1 - k);
      alpha *= 1 - (part.opacity || 0) * (1 - k);
    }
  }
  // menos de 1 px: se pinta 1 px más transparente (cubre esa fracción del píxel), como Krita
  if (size < 1) { alpha *= size; size = 1; }
  if (jt.opacity) alpha *= 1 - jt.opacity * rnd();
  if (b.paintMode === "buildup") alpha *= s.alpha ?? 1;  // acumular: la opacidad va en cada estampa
  if (alpha <= 0.002) return;
  let ang = ((b.angle || 0) + (t.angle || 0)) * Math.PI / 180;
  if (dn.rotation) {
    const r = dn.rotation.sensors ? { ...dn.rotation.sensors[0], strength: dn.rotation.strength } : dn.rotation;
    if (r.sensor === "direction") ang += dir * (r.strength ?? 1);
    else ang += curveAt(r.curve, sensorValue(r, st, p, dir, rnd)) * 2 * Math.PI * (r.strength ?? 1);
  }
  if (jt.angle) ang += (rnd() * 2 - 1) * Math.PI * jt.angle;
  let ratio = dn.ratio ? dynMul(dn.ratio, st, p, dir, rnd) : 1;
  let fx = 1, fy = 1;
  if (dn.mirror) {
    const m = dn.mirror;
    if (m.h && sensorValue(m, st, p, dir, rnd) > 0.5) fx = -1;
    if (m.v && sensorValue(m, st, p, dir, rnd) > 0.5) fy = -1;
  }
  if (b.scatter && b.scatter.amount) {
    const amt = b.scatter.amount * size * dynMul(dn.scatter, st, p, dir, rnd);
    if (b.scatter.x !== false) x += (rnd() * 2 - 1) * amt;
    if (b.scatter.y !== false) y += (rnd() * 2 - 1) * amt;
  }
  // punta
  let img, w, h;
  let color = b.erase ? "#000000" : s.color || "#000000";
  const jit = b.colorJitter && !b.erase;
  if (jit) color = pcJitterColor(color, b.colorJitter, st);
  if (t.kind === "image") {
    const fr = t.frames || [];
    if (!fr.length) return;
    let i = 0;
    if (t.select === "incremental") i = st.dabs % fr.length;
    else if (t.select === "random") i = Math.floor(rnd() * fr.length);
    else if (t.select === "angular") i = Math.floor((((dir / (2 * Math.PI)) % 1 + 1) % 1) * fr.length);
    else if (t.select === "pressure") i = Math.min(fr.length - 1, Math.floor(p * fr.length));
    img = imageTip(fr[i], jit || st.sm ? "mask" : t.mode, jit || st.sm ? "#ffffff" : color, t.mid);
    if (!img) return;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, k = size / Math.max(iw, ih);
    w = iw * k; h = ih * k;  // el tamaño es el lado mayor de la punta (como en Krita)
    if (jit && !st.sm && typeof kTinted === "function") { const tt = kTinted(img, color, Math.ceil(w), Math.ceil(h)); img = newCanvas(tt._w, tt._h); img.getContext("2d").drawImage(tt, 0, 0); }
  } else {
    let D = 8;
    while (D < size * 1.05 && D < 512) D *= 2;
    const variant = (t.density ?? 1) < 1 || (t.randomness ?? 0) > 0 ? Math.floor(rnd() * 6) : 0;
    const base = autoTipCanvas(t, D, variant);
    img = jit || st.sm ? base : tinted(base, color, "a" + tipKey(t) + "|" + D + "|" + variant);
    if (jit && !st.sm && typeof kTinted === "function") { const tt = kTinted(base, color, Math.ceil(size), Math.ceil(size)); img = newCanvas(tt._w, tt._h); img.getContext("2d").drawImage(tt, 0, 0); }
    w = size; h = size;
  }
  h *= ratio;
  const g = st.canvas.getContext("2d");
  const rad = Math.hypot(w, h) / 2 + 1;
  st.bbox[0] = Math.min(st.bbox[0], x - rad); st.bbox[1] = Math.min(st.bbox[1], y - rad);
  st.bbox[2] = Math.max(st.bbox[2], x + rad); st.bbox[3] = Math.max(st.bbox[3], y + rad);
  if (st.ld) ldAdd(st.ld, x - rad, y - rad, x + rad, y + rad);  // lo que cambió desde el último cuadro (pintar en vivo)
  if (st.sm) {  // mezcla en una capa de píxeles (smudge.js): la punta en blanco es la forma
    smDab(st.sm, b.smudge, { x, y, w, h, ang, fx, fy, img, pressure: p, paint: color,
      opacity: Math.min(1, alpha * (b.paintMode === "buildup" ? 1 : s.alpha ?? 1)) });
    return;
  }
  if (st.dirty) {  // lo pintado desde la última combinación (pincel doble)
    const d = st.dirty;
    d[0] = Math.min(d[0], x - rad); d[1] = Math.min(d[1], y - rad); d[2] = Math.max(d[2], x + rad); d[3] = Math.max(d[3], y + rad);
  }
  const tx = b.texture && !b.texture.off && !b.texture.stroke && textureHoles(b.texture);  // «stroke»: va sobre el trazo entero
  if (tx) {
    // la punta va a un lienzo aparte, la textura le quita pintura y luego se pega en el trazo
    const S = Math.ceil(rad * 2) + 2;
    // lienzo de paso según el tamaño de la estampa (ver kPassCanvas en brushk.js: uno grande encarecía las chicas)
    const scratch = kPassCanvas("scr", S);
    const sc = scratch.getContext("2d");
    sc.setTransform(1, 0, 0, 1, 0, 0);
    sc.globalCompositeOperation = "source-over";
    sc.clearRect(0, 0, S, S);
    sc.translate(S / 2, S / 2); sc.rotate(ang); sc.scale(fx, fy);
    sc.drawImage(img, -w / 2, -h / 2, w, h);
    sc.setTransform(1, 0, 0, 1, 0, 0);
    const k = (b.texture.strength ?? 1) * dynMul(b.texture.dyn, st, p, dir, rnd);
    if (k > 0) {
      let scl = Math.max(0.01, b.texture.scale ?? 1);
      // «perSize»: el grano se mide respecto del pincel (grano «en movimiento» de Procreate)
      if (b.texture.perSize) scl = Math.max(0.001, scl * Math.max(w, h) / Math.max(1, tx.width));
      // la textura ya agrandada una vez (kTexPattern): agrandarla en cada estampa era lo más caro
      const [pat, rest] = b.texture.perSize ? [sc.createPattern(tx, "repeat"), scl] : kTexPattern(sc, tx, scl, false);
      // la textura queda fija en la página; con «moving» (0-1) viaja con cada estampa
      const mv = 1 - Math.max(0, Math.min(1, b.texture.moving || 0));
      pat.setTransform(new DOMMatrix().translate((-(x - S / 2) + st.tOff[0]) * mv + (1 - mv) * (S - w) / 2,
        (-(y - S / 2) + st.tOff[1]) * mv + (1 - mv) * (S - h) / 2).scale(rest));
      sc.globalCompositeOperation = "destination-out";
      sc.globalAlpha = Math.min(1, k);
      sc.fillStyle = pat; sc.fillRect(0, 0, S, S);
      sc.globalAlpha = 1;
    }
    g.globalAlpha = Math.min(1, alpha);
    g.drawImage(scratch, 0, 0, S, S, x - S / 2, y - S / 2, S, S);
    g.globalAlpha = 1;
  } else {
    g.save();
    g.globalAlpha = Math.min(1, alpha);
    g.translate(x, y); g.rotate(ang); g.scale(fx, fy);
    g.drawImage(img, -w / 2, -h / 2, w, h);
    g.restore();
  }
  st.dabs++;
}

// rectángulo [x0, y0, x1, y1] que crece con cada estampa
function ldAdd(d, x0, y0, x1, y1) { d[0] = Math.min(d[0], x0); d[1] = Math.min(d[1], y0); d[2] = Math.max(d[2], x1); d[3] = Math.max(d[3], y1); }
// estampa los puntos nuevos del trazo (desde st.n)
function advanceStroke(st, s) {
  const pts = s.pts, b = s.b;
  for (let i = st.n; i < pts.length; i++) {
    const q = pts[i], x = q[0], y = q[1], p = q[2] ?? 1, sp = q[3];
    if (!st.last) {
      st.last = [x, y, p, 0, sp ?? 0];
      if (sp !== undefined) st.speed = sp;
      dab(st, s, x, y, p, 0);
      st.carry = spacingPx(b, estSize(b, s, p, st));
      continue;
    }
    const [lx, ly, lp, , lsp] = st.last;
    const dx = x - lx, dy = y - ly, len = Math.hypot(dx, dy);
    if (len < 1e-3) { st.last[2] = p; if (sp !== undefined) st.last[4] = sp; continue; }
    const dir = Math.atan2(dy, dx);
    // velocidad como Krita: px de pantalla por ms / 30, medida al pintar y guardada en cada punto
    // (los trazos viejos, sin ese dato, se siguen calculando como antes para no cambiar cómo se ven)
    if (sp === undefined) st.speed = Math.min(1, len / Math.max(4, s.size) / 2);
    let pos = st.carry;
    while (pos <= len) {
      const k = pos / len, pp = lp + (p - lp) * k;
      if (sp !== undefined) st.speed = lsp + (sp - lsp) * k;
      st.curDist = st.dist + pos;
      dab(st, s, lx + dx * k, ly + dy * k, pp, dir);
      st.curDist = undefined;
      pos += spacingPx(b, estSize(b, s, pp, st));
      if (st.dabs > 200000) break;
    }
    st.carry = pos - len;
    st.dist += len;
    st.last = [x, y, p, dir, sp ?? 0];
  }
  st.n = pts.length;
}

// recorta el lienzo del trazo a lo pintado (ahorra memoria cuando ya no se va a seguir dibujando)
function cropStroke(st) {
  if (st.cropped) return;
  st.cropped = true;
  const [x0, y0, x1, y1] = st.bbox;
  const old = st.canvas;
  if (!isFinite(x0)) { st.canvas = newCanvas(1, 1); releaseCanvas(old); return; }
  const X0 = Math.max(0, Math.floor(x0)), Y0 = Math.max(0, Math.floor(y0));
  const X1 = Math.min(st.canvas.width, Math.ceil(x1)), Y1 = Math.min(st.canvas.height, Math.ceil(y1));
  const c = newCanvas(X1 - X0, Y1 - Y0);
  if (X1 > X0 && Y1 > Y0) c.getContext("2d").drawImage(st.canvas, X0, Y0, X1 - X0, Y1 - Y0, 0, 0, X1 - X0, Y1 - Y0);
  st.canvas = c; st.ox = X0; st.oy = Y0;
  releaseCanvas(old);
}

// dibuja un trazo del motor nuevo; devuelve false si falta cargar alguna punta o textura
function drawBrushStroke(ctx, s, page) {
  if (!s.pts || !s.pts.length || !s.b) return true;
  if (s.b.kv === 2 && typeof drawBrushStrokeK === "function") return drawBrushStrokeK(ctx, s, page);  // brushk.js
  if (!brushReady(s.b)) return false;
  const key = strokeKey(s);
  let st = strokeCache.get(key);
  const p0 = s.pts[0];
  if (!st || st.cropped && s.pts.length !== st.n || s.pts.length < st.n || st.p0[0] !== p0[0] || st.p0[1] !== p0[1]
      || st.W !== page.w || st.H !== page.h || (st.live && !st.sm && s !== liveBrushStroke && s.b.taper && s.b.taper.end)) {
    st = strokeState(page, s);
    st.p0 = p0; st.W = page.w; st.H = page.h;
    st.live = s === liveBrushStroke;
    // mezcla (MyPaint, mezcla húmeda de Procreate): solo mientras se pinta en una capa de píxeles
    if (s._sm && st.live && page.state && typeof smBegin === "function") {
      const L = page.state.paint.find((l) => l.id === s.layer), ras = L && isRaster(L) ? rasterCanvas(page, L) : null;
      if (ras) st.sm = smBegin(page, ras);
    }
    if (!st.live && s.b.taper && s.b.taper.end) st.total = strokeLength(s.pts);  // ya terminado: se afina el final
    strokeCache.set(key, st);
    if (strokeCache.size > 600) strokeCache.delete(strokeCache.keys().next().value);  // el más viejo
  } else { strokeCache.delete(key); strokeCache.set(key, st); }
  const du = s.b.dual && !s.b.dual.off && !st.sm;  // pincel doble de Procreate
  if (st.n < s.pts.length) { advanceStroke(st, s); if (du) dualAdvance(st, s, page); }
  if (st.sm) return true;  // la mezcla se ve en la capa misma (smudge.js)
  let out = null;
  if (du) { out = dualCombine(st, s); if (s !== liveBrushStroke) dualDone(st); }
  else if (s !== liveBrushStroke) cropStroke(st);
  ctx.save();
  ctx.globalAlpha *= s.b.paintMode === "buildup" ? 1 : Math.min(1, s.alpha ?? 1);
  if (s.b.erase) ctx.globalCompositeOperation = "destination-out";
  if (du) { if (out) strokeBlit(ctx, out.c, out.x, out.y, s); }
  else {
    const tex = strokeTexture(st, s);
    if (tex) strokeBlit(ctx, tex.c, tex.x, tex.y, s);
    else strokeBlit(ctx, st.canvas, st.ox, st.oy, s);
  }
  ctx.restore();
  return true;
}

// ---------- modos de mezcla del pincel (Krita «CompositeOp») ----------
// El trazo se pinta normal en su lienzo y se pega en la capa con el modo (como el modo «lavar» de Krita).
// Los que tiene el lienzo del navegador van directo; «parallel» (media armónica, usado en acuarelas) se calcula aquí.
const BLEND_CANVAS = { multiply: "multiply", screen: "screen", overlay: "overlay", darken: "darken", lighten: "lighten",
  dodge: "color-dodge", burn: "color-burn", hard_light: "hard-light", soft_light: "soft-light", soft_light_svg: "soft-light",
  difference: "difference", exclusion: "exclusion", hue: "hue", saturation: "saturation", color: "color",
  luminosity: "luminosity", add: "lighter", linear_dodge: "lighter" };
let blendClip = null;  // [x, y, w, h]: al pintar en vivo, solo se recalcula esa zona
// al pintar en vivo, una copia en la memoria normal de lo que hay debajo del trazo: así «parallel» no tiene que leer
// los píxeles del lienzo de la tarjeta de video en cada cuadro (eso obliga a esperar a la tarjeta y traba el trazo)
let blendDst = null;  // función que da esa copia (se arma solo si hace falta)
let blendSrc = null;  // el lienzo de la capa debajo del trazo (o "vacío"), para la mezcla con la tarjeta de video
function strokeBlit(ctx, img, x, y, s) {
  const op = !s.b.erase && s.b.blend;
  if (!op) { ctx.drawImage(img, x, y); return; }
  if (BLEND_CANVAS[op]) { ctx.globalCompositeOperation = BLEND_CANVAS[op]; ctx.drawImage(img, x, y); return; }
  if (op === "parallel") {
    // el lienzo de 1 px con que el trazo en vivo solo avanza no necesita la mezcla
    if (typeof liveDummy === "undefined" || ctx.canvas !== liveDummy) parallelBlit(ctx, img, x, y);
    return;
  }
  ctx.drawImage(img, x, y);
}
// cfParallel de Krita: 2 / (1/a + 1/b) (con 0 se usa 1 en vez de 1/0), mezclado como sus modos separables
function cfParallel(s, d) {
  if (s <= 0 && d <= 0) return 0;
  return Math.min(1, Math.max(0, 2 / ((s > 0 ? 1 / s : 1) + (d > 0 ? 1 / d : 1))));
}
function parallelBlit(ctx, img, x, y) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  let x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
  let x1 = Math.min(W, Math.floor(x) + img.width), y1 = Math.min(H, Math.floor(y) + img.height);
  if (blendClip) {
    x0 = Math.max(x0, blendClip[0]); y0 = Math.max(y0, blendClip[1]);
    x1 = Math.min(x1, blendClip[0] + blendClip[2]); y1 = Math.min(y1, blendClip[1] + blendClip[3]);
  }
  if (x1 <= x0 || y1 <= y0) return;
  const w = x1 - x0, h = y1 - y0, k = ctx.globalAlpha;
  // trazo de Krita armado en la tarjeta de video (kgl.js), pintando en vivo: la mezcla también se hace ahí
  if (img._kglSt && blendSrc && Math.floor(x) === 0 && Math.floor(y) === 0 && typeof kglParallel === "function"
      && kglParallel(ctx, img._kglSt, blendSrc === "vacío" ? null : blendSrc, x0, y0, w, h, k)) return;
  const S = img.getContext("2d", { willReadFrequently: !!img._rf }).getImageData(x0 - Math.floor(x), y0 - Math.floor(y), w, h).data;
  const id = (blendDst ? blendDst() : ctx).getImageData(x0, y0, w, h), D = id.data;
  for (let i = 0; i < D.length; i += 4) {
    const sa = (S[i + 3] / 255) * k;
    if (sa <= 0) continue;
    const da = D[i + 3] / 255, na = sa + da - sa * da;
    for (let c = 0; c < 3; c++) {
      const sc = S[i + c] / 255, dc = D[i + c] / 255;
      const r = (1 - sa) * da * dc + (1 - da) * sa * sc + sa * da * cfParallel(sc, dc);
      D[i + c] = Math.round(Math.min(1, r / na) * 255);
    }
    D[i + 3] = Math.round(na * 255);
  }
  ctx.putImageData(id, x0, y0);
}

// ---------- pincel doble de Procreate ----------
// La segunda punta se pinta como un trazo aparte (su propio tamaño, espaciado, grano…) por los mismos puntos y se
// combina con la primera con el «modo de combinación» del pincel, en tonos de gris: a = la primera, b = la segunda (0-1).
const PC_DUAL = (() => {
  const burn = (a, b) => (b <= 0 ? (a >= 1 ? 1 : 0) : Math.max(0, 1 - (1 - a) / b));
  const dodge = (a, b) => (b >= 1 ? (a > 0 ? 1 : 0) : Math.min(1, a / (1 - b)));
  const soft = (a, b) => (b <= 0.5 ? a - (1 - 2 * b) * a * (1 - a)
    : a + (2 * b - 1) * ((a <= 0.25 ? ((16 * a - 12) * a + 4) * a : Math.sqrt(a)) - a));
  const keepA = (a) => a;
  return {
    normal: (a, b) => b + a * (1 - b), multiply: (a, b) => a * b, screen: (a, b) => a + b - a * b,
    add: (a, b) => Math.min(1, a + b), lighten: Math.max, lighter_color: Math.max, darken: Math.min, darker_color: Math.min,
    exclusion: (a, b) => a + b - 2 * a * b, difference: (a, b) => Math.abs(a - b), subtract: (a, b) => Math.max(0, a - b),
    linear_burn: (a, b) => Math.max(0, a + b - 1), color_dodge: dodge, color_burn: burn,
    overlay: (a, b) => (a < 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b)),
    hard_light: (a, b) => (b < 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b)), soft_light: soft,
    hard_mix: (a, b) => (a + b >= 1 ? 1 : 0), vivid_light: (a, b) => (b < 0.5 ? burn(a, 2 * b) : dodge(a, 2 * (b - 0.5))),
    linear_light: (a, b) => Math.min(1, Math.max(0, a + 2 * b - 1)),
    pin_light: (a, b) => (b < 0.5 ? Math.min(a, 2 * b) : Math.max(a, 2 * b - 1)),
    divide: (a, b) => (b <= 0 ? (a > 0 ? 1 : 0) : Math.min(1, a / b)),
    hue: keepA, saturation: keepA, color: keepA, luminosity: (a, b) => b,  // sin color propio: queda la luminosidad
  };
})();
function dualAdvance(st, s, page) {
  if (!st.dual) {
    const d = s.b.dual;
    const s2 = { ...s, b: { ...d.b, erase: s.b.erase }, size: Math.max(0.01, s.size * (d.coeff ?? 1)), alpha: 1,
      sid: s.sid + "~2", seed: ((s.seed || 1) + 7919) | 0 };
    st.dual = { s: s2, st: strokeState(page, s2) };
    if (s2.b.taper && s2.b.taper.end && st.total !== undefined) st.dual.st.total = st.total;
    st.dirty = [Infinity, Infinity, -Infinity, -Infinity];
    st.dual.st.dirty = [Infinity, Infinity, -Infinity, -Infinity];
    if (st.dabs) st.dirty = st.bbox.slice();  // lo que ya se había pintado antes de empezar a combinar
  }
  st.dual.s.pts = s.pts;
  if (st.ld && !st.dual.st.ld) st.dual.st.ld = [Infinity, Infinity, -Infinity, -Infinity];
  advanceStroke(st.dual.st, st.dual.s);
  if (st.ld && st.dual.st.ld) {  // la segunda punta también cambia lo que se ve
    const d = st.dual.st.ld;
    if (isFinite(d[0])) ldAdd(st.ld, d[0], d[1], d[2], d[3]);
    d[0] = d[1] = Infinity; d[2] = d[3] = -Infinity;
  }
}
let dualA = null, dualB = null;
// combina solo lo que cambió desde la vez anterior, sobre un lienzo del tamaño de la página
function dualCombine(st, s) {
  const D = st.dual;
  if (st.dualFinal || !D) return st.dualOut || null;
  const W = st.canvas.width, H = st.canvas.height, d1 = st.dirty, d2 = D.st.dirty;
  const X0 = Math.max(0, Math.floor(Math.min(d1[0], d2[0]))), Y0 = Math.max(0, Math.floor(Math.min(d1[1], d2[1])));
  const X1 = Math.min(W, Math.ceil(Math.max(d1[2], d2[2]))), Y1 = Math.min(H, Math.ceil(Math.max(d1[3], d2[3])));
  d1[0] = d1[1] = d2[0] = d2[1] = Infinity; d1[2] = d1[3] = d2[2] = d2[3] = -Infinity;
  if (!st.dualPage) st.dualPage = pageCanvas(W, H);
  st.dualOut = { c: st.dualPage, x: 0, y: 0 };
  if (!(X1 > X0 && Y1 > Y0)) return st.dualOut;
  const w = X1 - X0, h = Y1 - Y0;
  const layer = (c, stt, ss) => {  // cada punta con su grano, en el mismo rectángulo
    if (!c || c.width < w || c.height < h) c = newCanvas(Math.max(w, c ? c.width : 0), Math.max(h, c ? c.height : 0));
    const g = c.getContext("2d", { willReadFrequently: true });
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = "source-over"; g.globalAlpha = 1;
    g.clearRect(0, 0, w, h);
    const t = strokeTexture(stt, ss);
    if (t) g.drawImage(t.c, t.x - X0, t.y - Y0); else g.drawImage(stt.canvas, stt.ox - X0, stt.oy - Y0);
    return c;
  };
  dualA = layer(dualA, st, s); dualB = layer(dualB, D.st, D.s);
  const A = dualA.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h);
  const B = dualB.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const op = PC_DUAL[s.b.dual.op] || PC_DUAL.normal, k = Math.min(1, s.b.dual.b.opacity ?? 1), a = A.data;
  for (let i = 0; i < a.length; i += 4) {
    const pa = a[i + 3], pb = B[i + 3];
    if (!pa && !pb) continue;
    const r = op(pa / 255, (pb / 255) * k);
    if (!pa) { a[i] = B[i]; a[i + 1] = B[i + 1]; a[i + 2] = B[i + 2]; }  // donde solo hay segunda punta, su color
    a[i + 3] = Math.round(Math.min(1, Math.max(0, r)) * 255);
  }
  st.dualPage.getContext("2d").putImageData(A, X0, Y0);
  return st.dualOut;
}
function dualDone(st) {  // trazo terminado: queda solo lo pintado, recortado (ahorra memoria)
  if (st.dualFinal) return;
  if (!st.dual) { cropStroke(st); return; }
  const b1 = st.bbox, b2 = st.dual.st.bbox, P = st.dualPage;
  const X0 = Math.max(0, Math.floor(Math.min(b1[0], b2[0]))), Y0 = Math.max(0, Math.floor(Math.min(b1[1], b2[1])));
  const X1 = Math.min(P ? P.width : 0, Math.ceil(Math.max(b1[2], b2[2]))), Y1 = Math.min(P ? P.height : 0, Math.ceil(Math.max(b1[3], b2[3])));
  if (P && X1 > X0 && Y1 > Y0) {
    const c = newCanvas(X1 - X0, Y1 - Y0);
    c.getContext("2d").drawImage(P, X0, Y0, X1 - X0, Y1 - Y0, 0, 0, X1 - X0, Y1 - Y0);
    st.dualOut = { c, x: X0, y: Y0 };
  } else st.dualOut = null;
  st.dualFinal = true; st.cropped = true;  // dualCombine ya dejó el resultado al día
  releaseCanvas(st.canvas); releaseCanvas(st.dual.st.canvas); releaseCanvas(P);
  st.canvas = newCanvas(1, 1); st.dual = null; st.dualPage = null;
}
// grano sobre el trazo entero (Procreate): se aplica una vez a lo pintado, así los huecos no se rellenan
function strokeTexture(st, s) {
  const t = s.b.texture;
  if (!t || !t.stroke || t.off) return null;
  const holes = textureHoles(t);
  if (!holes) return null;
  const [bx0, by0, bx1, by1] = st.bbox;
  if (!isFinite(bx0)) return null;
  const X0 = Math.max(st.ox, Math.floor(bx0)), Y0 = Math.max(st.oy, Math.floor(by0));
  const X1 = Math.min(st.ox + st.canvas.width, Math.ceil(bx1)), Y1 = Math.min(st.oy + st.canvas.height, Math.ceil(by1));
  if (X1 <= X0 || Y1 <= Y0) return null;
  if (st.texC && st.texN === st.dabs && st.texX === X0 && st.texY === Y0) return { c: st.texC, x: X0, y: Y0 };
  const W = X1 - X0, H = Y1 - Y0;
  const c = st.texC && st.texC.width === W && st.texC.height === H ? st.texC : newCanvas(W, H);
  const g = c.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = "source-over"; g.globalAlpha = 1;
  g.clearRect(0, 0, W, H);
  g.drawImage(st.canvas, X0 - st.ox, Y0 - st.oy, W, H, 0, 0, W, H);
  const k = Math.min(1, t.strength ?? 1);
  if (k > 0) {
    let scl = Math.max(0.01, t.scale ?? 1);
    if (t.perSize) scl = Math.max(0.001, scl * Math.max(1, s.size) / Math.max(1, holes.width));
    const [pat, rest] = t.perSize ? [g.createPattern(holes, "repeat"), scl] : kTexPattern(g, holes, scl, false);
    pat.setTransform(new DOMMatrix().translate(-X0 + st.tOff[0], -Y0 + st.tOff[1]).scale(rest));
    g.globalCompositeOperation = "destination-out";
    g.globalAlpha = k;
    g.fillStyle = pat; g.fillRect(0, 0, W, H);
    g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
  }
  st.texC = c; st.texN = st.dabs; st.texX = X0; st.texY = Y0;
  return { c, x: X0, y: Y0 };
}

// vista previa de un pincel (para la lista): una curva con presión que sube y baja
function brushPreview(canvas, preset, color = "#000000") {
  const W = canvas.width, H = canvas.height, g = canvas.getContext("2d");
  g.clearRect(0, 0, W, H);
  const b = brushForStroke(preset);
  b.erase = false;
  if (!brushReady(b)) return false;
  const size = Math.min(H * 0.55, Math.max(3, preset.size || 12));
  const pts = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    pts.push([W * 0.08 + t * W * 0.84, H / 2 + Math.sin(t * Math.PI * 2) * H * 0.22, Math.sin(t * Math.PI) * 0.9 + 0.1,
      0.01 + 0.05 * Math.sin(t * Math.PI)]);  // velocidad de un trazo normal, que sube al medio
  }
  const s = { type: "brush", engine: 2, b, size, alpha: preset.opacity ?? 1, flow: Math.max(0.15, preset.flow ?? 1), color, seed: 7, pts };
  if (b.kv === 2 && typeof kAdvance === "function") {  // motor de Krita: también tiempo (un trazo de ~0,6 s)
    if (b.mask && !brushReady(b.mask.b)) return false;
    pts.forEach((q, i) => (q[4] = i * 10));
    let st = kStrokeState({ w: W, h: H }, s);
    kAdvance(st, s);
    if (st.mask) kMaskComposite(st, s);
    g.globalAlpha = b.paintMode === "buildup" || b.sketch ? 1 : Math.min(1, s.alpha);
    g.drawImage(st.mask ? st.out : st.canvas, 0, 0);
    g.globalAlpha = 1;
    if (st.gl) kglEnd(st);
    if (st.mask) { releaseCanvas(st.canvas); releaseCanvas(st.mask.canvas); releaseCanvas(st.out); }
    return true;
  }
  const st = strokeState({ w: W, h: H }, s);
  if (b.taper && b.taper.end) st.total = strokeLength(pts);
  advanceStroke(st, s);
  g.globalAlpha = b.paintMode === "buildup" ? 1 : Math.min(1, s.alpha);
  if (b.dual && !b.dual.off) {  // pincel doble de Procreate
    s.sid = "prev"; dualAdvance(st, s, { w: W, h: H });
    const out = dualCombine(st, s);
    if (out) g.drawImage(out.c, out.x, out.y);
    g.globalAlpha = 1;
    return true;
  }
  const tex = strokeTexture(st, s);
  if (tex) g.drawImage(tex.c, tex.x, tex.y); else g.drawImage(st.canvas, 0, 0);
  g.globalAlpha = 1;
  return true;
}

// ---------- contorno del pincel (el cursor, como en Krita) ----------
// Punta de imagen: el borde de lo que tiene tinta, calculado una vez por punta (en una copia de ≤ 96 px).
// Coordenadas relativas al lado mayor de la punta, centradas en 0 (el tamaño del pincel es el lado mayor).
const outlineCache = new Map();
function imageTipOutline(url) {
  if (outlineCache.has(url)) return outlineCache.get(url);
  const im = imgNow(url);
  if (!im) return null;
  const iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height, k = Math.min(1, 96 / Math.max(iw, ih));
  const W = Math.max(1, Math.round(iw * k)), H = Math.max(1, Math.round(ih * k));
  const c = newCanvas(W, H), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(im, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data;
  let mx = 0;
  for (let i = 3; i < d.length; i += 4) mx = Math.max(mx, d[i]);
  const th = Math.max(8, mx * 0.12);
  const on = (x, y) => x >= 0 && y >= 0 && x < W && y < H && d[(y * W + x) * 4 + 3] > th;
  // bordes entre un píxel con tinta y uno sin, orientados (la tinta queda a la derecha), y unidos en contornos
  const next = new Map();
  const add = (x0, y0, x1, y1) => next.set(x0 + "," + y0, [x1, y1]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!on(x, y)) continue;
    if (!on(x, y - 1)) add(x, y, x + 1, y);
    if (!on(x + 1, y)) add(x + 1, y, x + 1, y + 1);
    if (!on(x, y + 1)) add(x + 1, y + 1, x, y + 1);
    if (!on(x - 1, y)) add(x, y + 1, x, y);
  }
  const loops = [];
  for (const start of [...next.keys()]) {
    if (!next.has(start)) continue;
    const loop = [];
    let key = start;
    while (next.has(key)) {
      const [x, y] = key.split(",").map(Number);
      loop.push([x, y]);
      const n = next.get(key);
      next.delete(key);
      key = n[0] + "," + n[1];
    }
    if (loop.length >= 12) loops.push(simplifyLoop(loop, 0.7));
  }
  const L = Math.max(W, H);
  const out = loops.map((lp) => lp.map(([x, y]) => [(x - W / 2) / L, (y - H / 2) / L]));
  outlineCache.set(url, out);
  return out;
}
function simplifyLoop(pts, eps) {  // Douglas-Peucker
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let best = -1, bi = -1;
    const [ax, ay] = pts[a], [bx, by] = pts[b], L = Math.hypot(bx - ax, by - ay) || 1;
    for (let i = a + 1; i < b; i++) {
      const dd = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L;
      if (dd > best) { best = dd; bi = i; }
    }
    if (best > eps) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
// contorno de un pincel en px de la imagen, centrado en (0, 0); mode: "shape" (la punta) o "circle"
function brushOutlinePath(b, size, angleDeg, mode = "shape") {
  const path = new Path2D(), t = (b && b.tip) || {}, r = size / 2;
  const ang = angleDeg * Math.PI / 180, cos = Math.cos(ang), sin = Math.sin(ang);
  const rot = (x, y) => [x * cos - y * sin, x * sin + y * cos];
  const poly = (pts) => { pts.forEach(([x, y], i) => { const [px, py] = rot(x, y); i ? path.lineTo(px, py) : path.moveTo(px, py); }); path.closePath(); };
  if (mode === "shape" && t.kind === "image" && t.frames && t.frames.length) {
    const loops = imageTipOutline(t.frames[0]);
    if (loops && loops.length) { for (const lp of loops) poly(lp.map(([x, y]) => [x * size, y * size])); return path; }
  }
  const ratio = mode === "shape" && t.kind !== "image" ? Math.max(0.02, t.ratio ?? 1) : 1;
  if (mode === "shape" && t.shape === "rect") { poly([[-r, -r * ratio], [r, -r * ratio], [r, r * ratio], [-r, r * ratio]]); return path; }
  path.ellipse(0, 0, r, r * ratio, ang, 0, Math.PI * 2);
  return path;
}
