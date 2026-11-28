"use strict";
/* Lo que funciona como en Krita, sin interfaz: el suavizado del trazo (los cuatro modos de la herramienta
   «Pincel a mano alzada» de Krita, portados de su código: kis_tool_freehand_helper.cpp), aclarar u oscurecer
   el color (K / L) y los perfiles de atajos. Lo usa app.js. */

// ---------- suavizado del trazo ----------
// Valores de fábrica de Krita (kis_config.cc). «distance» y «delayDist» son px de pantalla.
const SMOOTH_DEFAULTS = { mode: "basic", distance: 50, tail: 0.15, smoothPressure: false, scalable: true,
  delay: true, delayDist: 50, finish: true, sensors: true };
const SMOOTH_MODES = { none: "Ninguno", basic: "Básico", weighted: "Ponderado", stabilizer: "Estabilizador" };

const ptSub = (a, b) => [a.x - b.x, a.y - b.y];
const EXTRA = ["t", "tx", "ty", "tw"];  // tiempo (ms), inclinación x/y y giro del lápiz
function mixPt(a, b, k, x, y) {
  const o = { x, y, p: a.p + (b.p - a.p) * k, v: (a.v || 0) + ((b.v || 0) - (a.v || 0)) * k };
  for (const e of EXTRA) if (a[e] !== undefined || b[e] !== undefined) o[e] = (a[e] || 0) + ((b[e] || 0) - (a[e] || 0)) * k;
  return o;
}
const isNull = (v) => Math.abs(v[0]) < 1e-9 && Math.abs(v[1]) < 1e-9;
// intersección de dos rectas (a1→a2, b1→b2); bounded: si cae dentro de los dos segmentos
function lineIntersect(a1, a2, b1, b2) {
  const d1x = a2[0] - a1[0], d1y = a2[1] - a1[1], d2x = b2[0] - b1[0], d2y = b2[1] - b1[1];
  const den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((b1[0] - a1[0]) * d2y - (b1[1] - a1[1]) * d2x) / den;
  const u = ((b1[0] - a1[0]) * d1y - (b1[1] - a1[1]) * d1x) / den;
  return { p: [a1[0] + t * d1x, a1[1] + t * d1y], bounded: t >= 0 && t <= 1 && u >= 0 && u <= 1 };
}

class StrokeSmoother {
  // o: opciones (SMOOTH_DEFAULTS); zoom(): zoom actual; emit(pt): agrega un punto {x, y, p, v} al trazo
  constructor(o, zoom, emit) {
    this.o = { ...SMOOTH_DEFAULTS, ...o };
    this.zoom = zoom;
    this.emit = emit;
    this.timer = 0;
    this.raf = 0;
  }
  effDistance() {  // Krita: el estabilizador cuenta muestras (no se escala con el zoom); el ponderado, px de pantalla
    const st = this.o.mode === "stabilizer";
    const k = st !== !!this.o.scalable ? 1 / this.zoom() : 1;
    return k * this.o.distance;
  }
  start(pt) {
    this.prev = { ...pt };
    this.older = { ...pt };
    this.haveTangent = false;
    this.hist = []; this.distHist = [];
    if (this.o.mode === "stabilizer") this.stabStart(pt);
  }
  add(pt) {
    if (this.o.mode === "stabilizer") { this.events.push({ ...pt }); return; }
    if (this.o.mode === "none") { this.emit(pt); this.prev = { ...pt }; return; }
    let info = { ...pt };
    if (this.o.mode === "weighted" && this.o.distance > 0) info = this.weighted(info);
    // Básico y Ponderado: curva de Bézier entre los puntos (con la tangente de los vecinos)
    if (!this.haveTangent) {
      this.haveTangent = true;
      const d = ptSub(info, this.prev), dt = Math.max(1, info.t - this.prev.t);
      this.prevTangent = [d[0] / dt, d[1] / dt];
    } else {
      const d = ptSub(info, this.older), dt = Math.max(1, info.t - this.older.t);
      const nt = [d[0] / dt, d[1] / dt];
      if (isNull(nt) || isNull(this.prevTangent)) this.line(this.older, this.prev);
      else this.bezierSegment(this.older, this.prev, this.prevTangent, nt);
      this.prevTangent = nt;
    }
    this.older = this.prev;
    this.prev = info;
    // si el lápiz se queda quieto, a los 100 ms se termina el tramo pendiente (como Krita)
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.finishSegment(), 100);
  }
  end() {
    clearTimeout(this.timer);
    if (this.o.mode === "stabilizer") { this.stabEnd(); return; }
    if (this.o.mode !== "none") this.finishSegment();
  }
  cancel() { clearTimeout(this.timer); cancelAnimationFrame(this.raf); this.raf = 0; }
  finishSegment() {
    if (!this.haveTangent) return;
    this.haveTangent = false;
    const d = ptSub(this.prev, this.older), dt = Math.max(1, this.prev.t - this.older.t);
    this.bezierSegment(this.older, this.prev, this.prevTangent, [d[0] / dt, d[1] / dt]);
  }
  // ponderado: promedio gaussiano por distancia a lo largo del trazo; «Final del trazo» (tail) afina la punta
  weighted(info) {
    const prevPos = this.hist.length ? this.hist[this.hist.length - 1] : this.prev;
    this.distHist.push(Math.hypot(info.x - prevPos.x, info.y - prevPos.y));
    this.hist.push(info);
    if (this.hist.length > 4000) { this.hist.splice(0, 2000); this.distHist.splice(0, 2000); }
    const n = this.hist.length;
    if (n <= 3) return info;
    const sigma = this.effDistance() / 3;  // «Distancia» = 3 sigma
    const gw = 1 / (Math.sqrt(2 * Math.PI) * sigma), gw2 = sigma * sigma;
    let x = 0, y = 0, pr = 0, scale = 0, dsum = 0, base = 0;
    for (let i = n - 1; i >= 0; i--) {
      const ni = this.hist[i];
      let dist = this.distHist[i], rate = 0;
      if (i < n - 1) {
        let pg = ni.p - this.hist[i + 1].p;
        if (pg > 0) { pg *= 40 * this.o.tail * (1 - ni.p); dist += pg * 3 * sigma; }
      }
      if (gw2 !== 0) { dsum += dist; rate = gw * Math.exp(-dsum * dsum / (2 * gw2)); }
      if (n - i === 1) base = rate;
      else if (base / rate > 100) break;
      scale += rate; x += rate * ni.x; y += rate * ni.y;
      if (this.o.smoothPressure) pr += rate * ni.p;
    }
    if (scale !== 0) { x /= scale; y /= scale; if (this.o.smoothPressure) pr /= scale; }
    if ((x !== 0 && y !== 0) || (x === info.x && y === info.y)) {
      info = { ...info, x, y };
      if (this.o.smoothPressure) info.p = pr;
      this.hist[n - 1] = info;
    }
    return info;
  }
  line(a, b) {
    const L = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(L / 2));
    for (let i = 1; i <= n; i++) {
      const k = i / n;
      this.emit(mixPt(a, b, k, a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k));
    }
  }
  bezierSegment(p1, p2, t1, t2) {
    if (isNull(t1) || isNull(t2)) { this.line(p1, p2); return; }
    const P1 = [p1.x, p1.y], P2 = [p2.x, p2.y];
    const cd1 = [P1[0] + t1[0], P1[1] + t1[1]], cd2 = [P2[0] - t2[0], P2[1] - t2[1]];
    let ct1, ct2;
    const i34 = lineIntersect(cd1, cd2, P1, P2);
    if (i34 && i34.bounded) {
      const half = Math.hypot(P2[0] - P1[0], P2[1] - P1[1]) / 2;
      const L1 = Math.hypot(t1[0], t1[1]) || 1, L2 = Math.hypot(t2[0], t2[1]) || 1;
      ct1 = [P1[0] + t1[0] / L1 * half, P1[1] + t1[1] / L1 * half];
      ct2 = [P2[0] - t2[0] / L2 * half, P2[1] - t2[1] / L2 * half];
    } else {
      const i12 = lineIntersect(P1, cd1, P2, cd2);
      let p = i12 && i12.p;
      if (!p || Math.abs(p[0]) + Math.abs(p[1]) > 1e6) p = [(P1[0] + P2[0]) / 2, (P1[1] + P2[1]) / 2];
      ct1 = ct2 = p;
    }
    let coeff = 0.8;
    let v1 = Math.hypot(t1[0], t1[1]), v2 = Math.hypot(t2[0], t2[1]);
    if (!v1 || !v2) v1 = v2 = 1e-6;
    let sim = Math.max(0.5, Math.min(v1 / v2, v2 / v1));
    coeff *= 1 - Math.max(0, sim - 0.8);
    let c1, c2;
    const mix = (a, b, k) => [a[0] * (1 - k) + k * b[0], a[1] * (1 - k) + k * b[1]];
    if (v1 > v2) { c1 = mix(P1, ct1, coeff); coeff *= sim; c2 = mix(P2, ct2, coeff); }
    else { c2 = mix(P2, ct2, coeff); coeff *= sim; c1 = mix(P1, ct1, coeff); }
    const len = Math.hypot(c1[0] - P1[0], c1[1] - P1[1]) + Math.hypot(c2[0] - c1[0], c2[1] - c1[1]) + Math.hypot(P2[0] - c2[0], P2[1] - c2[1]);
    const n = Math.max(1, Math.ceil(len / 2));
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t;
      const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
      this.emit(mixPt(p1, p2, t, a * P1[0] + b * c1[0] + c * c2[0] + d * P2[0], a * P1[1] + b * c1[1] + c * c2[1] + d * P2[1]));
    }
  }
  // estabilizador: el pincel va al promedio de las últimas N muestras (1 por ms); con «Retraso» no se mueve
  // mientras el cursor esté dentro de la zona muerta. «Terminar la línea» lo lleva hasta el final al soltar.
  stabStart(pt) {
    const N = Math.max(3, Math.round(this.effDistance()));
    this.queue = Array.from({ length: N }, () => ({ ...pt }));
    this.events = [];
    this.lastEvent = { ...pt };
    this.lastPoll = performance.now();
    this.override = 0;
    this.brush = { ...pt };  // dónde está el pincel (para dibujar la cuerda en pantalla)
    const loop = () => { this.poll(); if (this.onPoll) this.onPoll(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }
  poll() {
    const now = performance.now();
    const elapsed = Math.max(0, Math.floor(now - this.lastPoll) + this.override);
    this.lastPoll = now; this.override = 0;
    const ev = this.events;
    if (!elapsed) return;
    const alpha = ev.length / elapsed, N = this.queue.length;
    const R = this.o.delay ? this.o.delayDist / this.zoom() : -1;
    for (let k = 0; k < elapsed; k++) {
      const j = Math.floor(alpha * k);
      const s = j < ev.length ? ev[j] : this.lastEvent;
      if (R >= 0 && !(Math.hypot(s.x - this.brush.x, s.y - this.brush.y) > R)) {
        const h = this.queue[0];
        if (h.x !== this.brush.x || h.y !== this.brush.y) for (let i = 0; i < N; i++) this.queue[i] = { ...this.brush };
        continue;
      }
      // promedio de la muestra y de la cola (sin su primer elemento)
      let x = s.x, y = s.y, p = s.p, v = s.v, tx = s.tx || 0, ty = s.ty || 0, tw = s.tw || 0;
      for (let i = 1; i < N; i++) {
        const q = this.queue[i], kk = i / (i + 1);
        x = x * kk + q.x * (1 - kk); y = y * kk + q.y * (1 - kk);
        if (this.o.sensors) {
          p = p * kk + q.p * (1 - kk); v = v * kk + q.v * (1 - kk);
          tx = tx * kk + (q.tx || 0) * (1 - kk); ty = ty * kk + (q.ty || 0) * (1 - kk); tw = tw * kk + (q.tw || 0) * (1 - kk);
        }
      }
      const nw = { x, y, p, v, t: s.t, tx, ty, tw };
      this.emit(nw);
      this.brush = nw;
      this.queue.shift(); this.queue.push(s);
    }
    if (ev.length) this.lastEvent = ev[ev.length - 1];
    this.events = [];
  }
  stabEnd() {
    cancelAnimationFrame(this.raf); this.raf = 0;
    if (this.o.finish) {
      this.poll();
      this.events = [];
      this.override = this.queue.length;  // el último punto se repite hasta llenar la cola
      this.lastPoll = performance.now();
      this.poll();
    }
  }
}

// ---------- K / L: oscurecer o aclarar el color del pincel (como Krita: luma HSY ± 0,1) ----------
const LUMA = [0.2126, 0.7152, 0.0722];  // sRGB
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
function rgbToHsy(r, g, b) {
  const [R, G, B] = LUMA, mn = Math.min(r, g, b), mx = Math.max(r, g, b);
  const luma = R * r + G * g + B * b, chroma = mx - mn;
  let hue = 0, sat = 0;
  if (chroma !== 0) {
    if (mx === r) hue = mn === b ? (g - b) / chroma : (g - b) / chroma + 6;
    else if (mx === g) hue = (b - r) / chroma + 2;
    else hue = (r - g) / chroma + 4;
    hue /= 6;
    if (hue > 1 || hue < 0) hue %= 1;
    const sg = 1 / 6;
    let ms = 0.5;
    if (hue < sg) ms = R + G * (hue * 6);
    else if (hue < 2 * sg) ms = (G + R) - R * ((hue - sg) * 6);
    else if (hue < 3 * sg) ms = G + B * ((hue - 2 * sg) * 6);
    else if (hue < 4 * sg) ms = (B + G) - G * ((hue - 3 * sg) * 6);
    else if (hue < 5 * sg) ms = B + R * ((hue - 4 * sg) * 6);
    else ms = (R + B) - B * ((hue - 5 * sg) * 6);
    const la = luma <= ms ? (luma / ms) * 0.5 : ((luma - ms) / (1 - ms)) * 0.5 + 0.5;
    sat = luma <= ms ? chroma / (2 * la) : chroma / (2 - 2 * la);
  }
  return [hue, Math.max(0, sat), Math.max(0, luma)];
}
function hsyToRgb(h, s, y) {
  const [R, G, B] = LUMA, sg = 1 / 6;
  const hue = h > 1 || h < 0 ? h % 1 : h, sat = Math.max(0, s), luma = Math.max(0, y);
  // cada sexto del círculo: [luma de saturación máxima, orden de los canales]
  const seg = [[R + G * (hue * 6), "cx0"], [(G + R) - R * (hue - sg) * 6, "xc0"], [G + B * (hue - 2 * sg) * 6, "0cx"],
    [(G + B) - G * (hue - 3 * sg) * 6, "0xc"], [B + R * ((hue - 4 * sg) * 6), "x0c"], [(B + R) - B * (hue - 5 * sg) * 6, "c0x"]];
  const [ms, ord] = seg[Math.min(5, Math.floor(hue * 6))];
  let la, chroma;
  if (luma <= ms) { la = (luma / ms) * 0.5; chroma = sat * 2 * la; } else { la = ((luma - ms) / (1 - ms)) * 0.5 + 0.5; chroma = sat * (2 - 2 * la); }
  const x = (1 - Math.abs(((hue * 6) % 2) - 1)) * chroma;
  const v = { c: chroma, x, 0: 0 };
  let [r, g, b] = [...ord].map((k) => v[k]);
  const m = luma - (R * r + B * b + G * g);
  return [r + m, g + m, b + m].map((c) => Math.max(0, c));
}
function stepLuminosity(hex, step) {
  const n = parseInt(hex.slice(1), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => toLin(c / 255));
  const [h, s, y0] = rgbToHsy(...rgb);
  let y = Math.pow(y0, 1 / 2.2);
  y = step > 0 ? Math.min(1, y + step) : Math.max(0, y + step);
  const out = hsyToRgb(h, s, Math.pow(y, 2.2)).map((c) => Math.round(Math.min(1, Math.max(0, toSrgb(c))) * 255));
  return "#" + out.map((c) => c.toString(16).padStart(2, "0")).join("");
}

// ---------- perfiles de atajos ----------
// Teclas de las herramientas. En «Como Krita», las que Krita usa para otra cosa (I, O, E, H, V) se mueven.
const TOOL_KEYS = {
  app: { move: "v", text: "t", box: "u", read: "o", select: "s", brush: "b", restore: "r", magic: "e", eyedrop: "i", hand: "h", zoom: "z" },
  krita: { move: "t", text: "w", box: "u", read: "a", brush: "b", restore: "r", magic: "q", eyedrop: "p", hand: "", zoom: "z" },
};
