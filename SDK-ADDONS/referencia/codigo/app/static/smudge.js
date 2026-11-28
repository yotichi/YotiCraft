"use strict";
/* Mezcla de color de Krita (KisColorSmudgeOp) con la tarjeta de video (WebGL 2), en capas de píxeles.
   Al empezar un trazo la capa se sube a la tarjeta; cada estampa lee los píxeles de la capa donde estuvo la
   estampa anterior (arrastrar) o su color promedio (difuminar), les agrega algo del color del pincel y los pinta
   donde está ahora, a través de la forma de la punta. Al soltar, el resultado vuelve a la capa (con deshacer).
   Se siguen las fórmulas de Krita 5: el motor «viejo» (KisColorSmudgeStrategyMaskLegacy, la mayoría de los
   pinceles) y el nuevo (KisColorSmudgeStrategyMask). Todo va con alfa premultiplicado, como los «composite ops». */

let SM = null;  // { gl, canvas, progs, ... } compartido
const SM_HALTON = (() => {  // puntos de Halton (2, 3), como KisColorSmudgeSampleUtils
  const h = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
  const a = [];
  for (let i = 1; i <= 64; i++) a.push(h(i, 2), h(i, 3));
  return new Float32Array(a);
})();
const SM_VS = `#version 300 es
in vec2 a; uniform vec4 uRect; uniform vec2 uSize; uniform bool uFlip;
void main() {
  vec2 p = uRect.xy + a * uRect.zw;            // en píxeles de la imagen (y hacia abajo)
  vec2 c = p / uSize * 2.0 - 1.0;
  gl_Position = vec4(c.x, uFlip ? -c.y : c.y, 0.0, 1.0);
}`;
const SM_FS_DAB = `#version 300 es
precision highp float;
uniform sampler2D uLayer, uTip, uDull;
uniform vec2 uCenter, uHalf, uOff; uniform float uCos, uSin; uniform vec2 uFlipXY;
uniform vec4 uPaint;           // color del pincel (premultiplicado, alfa 1)
uniform int uEngine;           // 0 = Krita viejo (legacy), 1 = Krita nuevo, 2 = MyPaint / mezcla húmeda de Procreate
uniform bool uDullMode, uSmearAlpha;
uniform float uFinal, uColorRate, uSmear;
uniform int uColorOp;          // cómo entra el color del pincel: 0 normal, 1 «parallel», 2 oscurecer, 3 multiplicar
uniform int uFilter;           // filtro: 0 desenfoque gaussiano, 1 desenfoque, 2 enfocar (máscara de desenfoque)
uniform float uRadius, uAmount;
out vec4 o;
vec4 over(vec4 dst, vec4 src, float k) { src *= k; return src + dst * (1.0 - src.a); }
vec3 cf(vec3 s, vec3 d) {
  if (uColorOp == 1) {         // cfParallel de Krita
    vec3 a = mix(vec3(1.0), 1.0 / max(s, vec3(1e-6)), step(vec3(1e-6), s));
    vec3 b = mix(vec3(1.0), 1.0 / max(d, vec3(1e-6)), step(vec3(1e-6), d));
    vec3 r = clamp(2.0 / (a + b), 0.0, 1.0);
    return mix(r, vec3(0.0), step(s + d, vec3(1e-6)));
  }
  if (uColorOp == 2) return min(s, d);
  return s * d;
}
// el color del pincel sobre lo de antes con el modo del pincel (fórmula de los modos separables de Krita)
vec4 colorOp(vec4 dst, vec4 src, float k) {
  if (uColorOp == 0) return over(dst, src, k);
  float sa = src.a * k, da = dst.a, na = sa + da - sa * da;
  if (na <= 0.0) return vec4(0.0);
  vec3 sc = src.rgb / max(src.a, 1e-6), dc = dst.rgb / max(da, 1e-6);
  return vec4((1.0 - sa) * da * dc + (1.0 - da) * sa * sc + sa * da * cf(sc, dc), na);
}
vec4 tap(ivec2 p) { ivec2 sz = textureSize(uLayer, 0); return texelFetch(uLayer, clamp(p, ivec2(0), sz - 1), 0); }
// desenfoque alrededor de un píxel (gaussiano o parejo), con hasta 21×21 muestras
vec4 blurAt(ivec2 p, float r, bool gauss) {
  int R = int(clamp(ceil(r), 1.0, 10.0));
  float sig = max(0.5, r / 2.0);
  vec4 acc = vec4(0.0); float w = 0.0;
  for (int y = -10; y <= 10; y++) { if (y < -R || y > R) continue;
    for (int x = -10; x <= 10; x++) { if (x < -R || x > R) continue;
      float d2 = float(x * x + y * y);
      float k = gauss ? exp(-d2 / (2.0 * sig * sig)) : (d2 <= r * r + 0.5 ? 1.0 : 0.0);
      acc += tap(p + ivec2(x, y)) * k; w += k; } }
  return acc / max(w, 1e-6);
}
void main() {
  ivec2 ip = ivec2(gl_FragCoord.xy);
  vec4 dst = texelFetch(uLayer, ip, 0);
  // forma de la punta en este píxel (girada y escalada como la estampa)
  vec2 d = gl_FragCoord.xy - uCenter;
  vec2 l = vec2(uCos * d.x + uSin * d.y, -uSin * d.x + uCos * d.y) * uFlipXY;
  vec2 uv = l / (2.0 * uHalf) + 0.5;
  float m = (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? 0.0 : texture(uTip, uv).a;
  if (m <= 0.0) { o = dst; return; }
  ivec2 sz = textureSize(uLayer, 0);
  ivec2 sp = clamp(ip + ivec2(uOff), ivec2(0), sz - 1);
  vec4 src = texelFetch(uLayer, sp, 0);
  vec4 dull = texelFetch(uDull, ivec2(0), 0);
  vec4 blend;
  if (uEngine == 4) {               // pincel de filtro (Krita «filter»): el filtro de lo de debajo, a través de la punta
    vec4 f;
    if (uFilter == 2) { vec4 b = blurAt(ip, uRadius, true); f = clamp(dst + uAmount * (dst - b), 0.0, 1.0); f.rgb = min(f.rgb, vec3(f.a)); }
    else f = blurAt(ip, uRadius, uFilter == 0);
    o = mix(dst, f, m * uFinal);
    return;
  }
  if (uEngine == 5) {               // clonar (Krita «duplicate»): lo que hay en el punto de origen
    o = mix(dst, src, m * uFinal);
    return;
  }
  if (uEngine >= 2) {               // MyPaint (2) y Procreate (3): el color del pincel con el que lleva recogido
    blend = mix(uPaint, dull, uSmear);
    // MyPaint reemplaza (también la transparencia: puede «borrar» hacia lo que recogió); Procreate se pinta encima
    o = uEngine == 2 ? mix(dst, blend, m * uFinal) : over(dst, blend, m * uFinal);
    return;
  }
  if (uEngine == 0) {
    blend = uDullMode ? dull : src;                 // se copia lo de antes (o su promedio)
    blend = colorOp(blend, uPaint, uColorRate);     // con algo del color del pincel (con su modo de mezcla)
    float k = m * uFinal;
    o = uSmearAlpha ? mix(dst, blend, k) : over(dst, blend, k);
  } else {
    vec4 s = uDullMode ? dull : src;
    blend = uSmearAlpha ? mix(dst, s, uSmear) : over(dst, s, uSmear);
    blend = colorOp(blend, uPaint, uColorRate);
    o = mix(dst, blend, m);
  }
}`;
// color promedio de un rectángulo (difuminar): 128 muestras de Halton; con «pesos», según la punta, o en un
// círculo con más peso al centro (MyPaint). uKeep > 0: se mezcla con el color que el pincel ya llevaba (uPrev)
const SM_FS_DULL = `#version 300 es
precision highp float;
uniform sampler2D uLayer, uTip, uPrev; uniform vec4 uSamp; uniform vec2 uPts[64]; uniform bool uWeighted, uRadial;
uniform vec2 uCenterPx; uniform float uKeep;
out vec4 o;
void main() {
  ivec2 sz = textureSize(uLayer, 0);
  vec4 acc = vec4(0.0); float w = 0.0;
  for (int i = 0; i < 64; i++) {
    for (int j = 0; j < 2; j++) {
      vec2 q = j == 0 ? uPts[i] : fract(uPts[i] + vec2(0.5, 0.25));
      vec2 p = uSamp.xy + q * uSamp.zw;
      float k = uWeighted ? texture(uTip, q).a : 1.0;
      if (uRadial) { float r2 = dot(q * 2.0 - 1.0, q * 2.0 - 1.0); k = max(0.0, 1.0 - r2); }
      acc += texelFetch(uLayer, clamp(ivec2(p), ivec2(0), sz - 1), 0) * k; w += k;
    }
  }
  vec4 avg = w < 0.5 ? texelFetch(uLayer, clamp(ivec2(uCenterPx), ivec2(0), sz - 1), 0) : acc / w;
  o = uKeep > 0.0 ? mix(avg, texelFetch(uPrev, ivec2(0), 0), uKeep) : avg;
}`;
const SM_FS_SHOW = `#version 300 es
precision highp float;
uniform sampler2D uLayer; out vec4 o;
void main() { o = texelFetch(uLayer, ivec2(gl_FragCoord.x, float(textureSize(uLayer, 0).y) - gl_FragCoord.y), 0); }`;

function smInit() {
  if (SM) return SM.ok ? SM : null;
  SM = { ok: false };
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false, alpha: true });
    if (!gl) return null;
    const mk = (fs) => {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, SM_VS], [gl.FRAGMENT_SHADER, fs]]) {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src); gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
        gl.attachShader(p, sh);
      }
      gl.bindAttribLocation(p, 0, "a");
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const nm = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, ""); u[nm] = gl.getUniformLocation(p, nm); }
      return { p, u };
    };
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    Object.assign(SM, { ok: true, canvas, gl, dab: mk(SM_FS_DAB), dull: mk(SM_FS_DULL), show: mk(SM_FS_SHOW),
      max: gl.getParameter(gl.MAX_TEXTURE_SIZE), tips: new WeakMap() });
    canvas.addEventListener("webglcontextlost", () => { SM = { ok: false }; });
    return SM;
  } catch (e) {
    console.warn("Mezcla de color sin tarjeta de video:", e);
    SM = { ok: false };
    return null;
  }
}
function smTex(gl, w, h, src) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  if (src) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  return t;
}
function smFbo(gl, tex) {
  const f = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, f);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  return f;
}
// empieza la mezcla sobre los píxeles de una capa (layerCanvas: el lienzo de la capa, del tamaño de la página)
function smBegin(page, layerCanvas) {
  const S = smInit();
  if (!S || page.w > S.max || page.h > S.max) return null;
  const gl = S.gl, W = page.w, H = page.h;
  if (S.canvas.width !== W || S.canvas.height !== H) { S.canvas.width = W; S.canvas.height = H; }
  const a = smTex(gl, W, H, layerCanvas), b = smTex(gl, W, H, null), c = smTex(gl, 1, 1, null), c2 = smTex(gl, 1, 1, null);
  const st = { W, H, a, b, c, c2, fa: smFbo(gl, a), fb: smFbo(gl, b), fc: smFbo(gl, c), fc2: smFbo(gl, c2), last: null, dist: 0,
    bbox: [Infinity, Infinity, -Infinity, -Infinity], canvas: S.canvas };
  // la copia de trabajo empieza igual que la capa
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, st.fa);
  gl.bindTexture(gl.TEXTURE_2D, b);
  gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, W, H);
  return st;
}
function smTipTex(img) {
  const S = SM, gl = S.gl;
  let t = S.tips.get(img);
  if (!t) { t = smTex(gl, 0, 0, img); S.tips.set(img, t); }
  return t;
}
function smRect(gl, prog, x, y, w, h, W, H, flip = false) {
  gl.uniform4f(prog.u.uRect, x, y, w, h);
  gl.uniform2f(prog.u.uSize, W, H);
  gl.uniform1i(prog.u.uFlip, flip ? 1 : 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}
const smHex = (hex) => { const n = parseInt((hex || "#000000").slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
/* una estampa. d: { x, y, w, h, ang, fx, fy, img (la punta, en blanco), opacity, smudge, color, radius, paint }
   (smudge, color y radius ya con sus sensores, como computeSizeLikeValue en Krita) */
function smDab(st, sm, d) {
  const S = SM, gl = S && S.gl;
  if (!gl || !st) return;
  // el rectángulo de la estampa, en píxeles enteros (Krita lee de áreas alineadas)
  const rad = Math.hypot(d.w, d.h) / 2 + 1;
  const cx = Math.round(d.x), cy = Math.round(d.y);
  const X0 = Math.max(0, Math.floor(cx - rad)), Y0 = Math.max(0, Math.floor(cy - rad));
  const X1 = Math.min(st.W, Math.ceil(cx + rad)), Y1 = Math.min(st.H, Math.ceil(cy + rad));
  if (sm.engine === "filter" || sm.engine === "clone") { smTool(st, sm, d, X0, Y0, X1, Y1); return; }
  const prev = st.last, pick = sm.engine === "mypaint" || sm.engine === "procreate";
  if (prev) st.dist += Math.hypot(cx - prev[0], cy - prev[1]);
  st.last = [cx, cy];
  if (!prev && !pick) return;  // Krita: la primera estampa solo marca dónde se empieza a arrastrar
  if (X1 <= X0 || Y1 <= Y0) return;
  const w = X1 - X0, h = Y1 - Y0, off = prev ? [prev[0] - cx, prev[1] - cy] : [0, 0];
  const legacy = sm.engine !== "new", op = d.opacity;
  const tip = smTipTex(d.img);
  if (pick) { smPick(st, sm, d, cx, cy, w, h, tip, X0, Y0, X1, Y1); return; }
  // difuminar: color promedio de donde estuvo la estampa anterior (agrandado o achicado según el radio)
  if (sm.dull) {
    const rr = legacy ? Math.max(0, d.radius) : Math.min(1, Math.max(0, d.radius));
    const sw = Math.max(1, w * rr), sh = Math.max(1, h * rr);
    const P = S.dull;
    gl.useProgram(P.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, st.fc); gl.viewport(0, 0, 1, 1); gl.disable(gl.SCISSOR_TEST);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, st.a); gl.uniform1i(P.u.uLayer, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tip); gl.uniform1i(P.u.uTip, 1);
    gl.uniform4f(P.u.uSamp, prev[0] - sw / 2, prev[1] - sh / 2, sw, sh);
    gl.uniform2fv(P.u.uPts, SM_HALTON);
    gl.uniform1i(P.u.uWeighted, legacy ? 0 : 1);
    gl.uniform1i(P.u.uRadial, 0); gl.uniform1f(P.u.uKeep, 0);
    gl.uniform2f(P.u.uCenterPx, prev[0], prev[1]);
    smRect(gl, P, 0, 0, 1, 1, 1, 1);  // un solo píxel: el color promedio
  }
  const P = S.dab;
  gl.useProgram(P.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, st.fb); gl.viewport(0, 0, st.W, st.H);
  gl.enable(gl.SCISSOR_TEST); gl.scissor(X0, Y0, w, h);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, st.a); gl.uniform1i(P.u.uLayer, 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tip); gl.uniform1i(P.u.uTip, 1);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, st.c); gl.uniform1i(P.u.uDull, 2);
  // el centro va en el medio de la estampa entera (como QRectF(dstDabRect).center())
  gl.uniform2f(P.u.uCenter, cx, cy);
  gl.uniform2f(P.u.uHalf, d.w / 2, d.h / 2);
  gl.uniform2f(P.u.uOff, off[0], off[1]);
  gl.uniform1f(P.u.uCos, Math.cos(d.ang)); gl.uniform1f(P.u.uSin, Math.sin(d.ang));
  gl.uniform2f(P.u.uFlipXY, d.fx, d.fy);
  const pc = smHex(d.paint);
  gl.uniform4f(P.u.uPaint, pc[0], pc[1], pc[2], 1);
  gl.uniform1i(P.u.uEngine, legacy ? 0 : 1);
  gl.uniform1i(P.u.uDullMode, sm.dull ? 1 : 0);
  gl.uniform1i(P.u.uSmearAlpha, sm.smearAlpha ? 1 : 0);
  gl.uniform1i(P.u.uColorOp, { parallel: 1, darken: 2, multiply: 3 }[d.blend] || 0);
  if (legacy) {
    const maxColor = Math.max(1 - (sm.maxRate ?? 0.5), 0.2);
    gl.uniform1f(P.u.uColorRate, Math.min(1, Math.max(0, maxColor * d.color * op)));
    gl.uniform1f(P.u.uFinal, Math.min(1, Math.max(0, d.smudge * op)));
    gl.uniform1f(P.u.uSmear, 1);
  } else {
    gl.uniform1f(P.u.uColorRate, Math.min(1, d.color * d.color * op));
    gl.uniform1f(P.u.uFinal, 1);
    gl.uniform1f(P.u.uSmear, Math.min(1, (sm.dull ? 0.8 : 1) * d.smudge * op));
  }
  smRect(gl, P, X0, Y0, w, h, st.W, st.H);
  gl.disable(gl.SCISSOR_TEST);
  // lo nuevo pasa a la copia de trabajo (la próxima estampa lee de ahí)
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, st.fb);
  gl.bindTexture(gl.TEXTURE_2D, st.a);
  gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, X0, Y0, X0, Y0, w, h);
  const bb = st.bbox;
  bb[0] = Math.min(bb[0], X0); bb[1] = Math.min(bb[1], Y0); bb[2] = Math.max(bb[2], X1); bb[3] = Math.max(bb[3], Y1);
}
// deja el resultado en el lienzo de WebGL (rect: solo esa parte; sin rect, entero) y lo devuelve para dibujarlo
function smShow(st, rect) {
  const S = SM, gl = S && S.gl;
  if (!gl || !st) return null;
  if (S.owner !== st) { S.owner = st; rect = null; }  // el lienzo es de otro trazo: se muestra entero
  if (S.canvas.width !== st.W || S.canvas.height !== st.H) { S.canvas.width = st.W; S.canvas.height = st.H; rect = null; }
  const P = S.show;
  gl.useProgram(P.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, st.W, st.H);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, st.a); gl.uniform1i(P.u.uLayer, 0);
  if (rect) {
    const x = Math.max(0, Math.floor(rect[0])), y = Math.max(0, Math.floor(rect[1]));
    const w = Math.min(st.W, Math.ceil(rect[0] + rect[2])) - x, h = Math.min(st.H, Math.ceil(rect[1] + rect[3])) - y;
    if (w <= 0 || h <= 0) return S.canvas;
    gl.enable(gl.SCISSOR_TEST); gl.scissor(x, st.H - y - h, w, h);  // el lienzo visible tiene y hacia arriba
    smRect(gl, P, x, y, w, h, st.W, st.H, true);
    gl.disable(gl.SCISSOR_TEST);
  } else smRect(gl, P, 0, 0, st.W, st.H, st.W, st.H, true);
  return S.canvas;
}
/* MyPaint (libmypaint, brush.c) y la mezcla húmeda de Procreate (aproximada): el pincel lleva un color recogido
   («smudge state»); en cada estampa se mezcla con el promedio de lo que hay debajo (cuanto más largo el «smudge
   length», más recuerda lo de antes), y lo que se pinta es el color del pincel mezclado con ese color recogido.
   Con alfa premultiplicado, así también arrastra la transparencia (como el «eraser target alpha» de MyPaint). */
function smPick(st, sm, d, cx, cy, w, h, tip, X0, Y0, X1, Y1) {
  const S = SM, gl = S.gl;
  let keep, smudge, opacity = d.opacity, R = Math.max(d.w, d.h) / 2;
  if (sm.engine === "mypaint") {
    keep = Math.max(0.01, Math.min(1, sm.length ?? 0.5));
    smudge = Math.min(1, Math.max(0, sm.smudge ?? 0));
    R = Math.max(0.5, R * (sm.radius ?? 1));
  } else {  // Procreate: dilución, carga, ataque, arrastre, gradación, sangrado (Procreate no publica sus fórmulas)
    const amt = (1 - (sm.dilution || 0)) * Math.min(1, (sm.attack || 0) + (sm.charge || 0) * Math.exp(-st.dist / Math.max(4, 6 * R * 2)));
    const pickUp = Math.min(1, (sm.pull || 0) + (sm.bleed || 0) * (d.pressure ?? 1));
    smudge = Math.min(1, Math.max(0, pickUp * (1 - amt) + (1 - pickUp) * (1 - Math.max(amt, 0.05)) * (sm.dilution || 0)));
    keep = Math.min(0.95, 0.5 + 0.45 * (sm.grade || 0));
    opacity *= 1 - 0.6 * (sm.dilution || 0);
  }
  if (!st.picked) { keep = 0; st.picked = true; }  // MyPaint: la primera vez el color recogido es el de la tela
  // 1) el color recogido: promedio debajo de la estampa (círculo, más peso al centro) mezclado con el de antes
  const P = S.dull;
  gl.useProgram(P.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, st.fc2); gl.viewport(0, 0, 1, 1); gl.disable(gl.SCISSOR_TEST);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, st.a); gl.uniform1i(P.u.uLayer, 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tip); gl.uniform1i(P.u.uTip, 1);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, st.c); gl.uniform1i(P.u.uPrev, 2);
  gl.uniform4f(P.u.uSamp, cx - R, cy - R, 2 * R, 2 * R);
  gl.uniform2fv(P.u.uPts, SM_HALTON);
  gl.uniform1i(P.u.uWeighted, 0); gl.uniform1i(P.u.uRadial, 1);
  gl.uniform2f(P.u.uCenterPx, cx, cy);
  gl.uniform1f(P.u.uKeep, keep);
  smRect(gl, P, 0, 0, 1, 1, 1, 1);
  [st.c, st.c2] = [st.c2, st.c]; [st.fc, st.fc2] = [st.fc2, st.fc];
  if (smudge <= 0 && opacity <= 0) return;
  // 2) la estampa: el color del pincel con el color recogido, a través de la punta
  const Q = S.dab;
  gl.useProgram(Q.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, st.fb); gl.viewport(0, 0, st.W, st.H);
  gl.enable(gl.SCISSOR_TEST); gl.scissor(X0, Y0, w, h);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, st.a); gl.uniform1i(Q.u.uLayer, 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tip); gl.uniform1i(Q.u.uTip, 1);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, st.c); gl.uniform1i(Q.u.uDull, 2);
  gl.uniform2f(Q.u.uCenter, d.x, d.y);
  gl.uniform2f(Q.u.uHalf, d.w / 2, d.h / 2);
  gl.uniform2f(Q.u.uOff, 0, 0);
  gl.uniform1f(Q.u.uCos, Math.cos(d.ang)); gl.uniform1f(Q.u.uSin, Math.sin(d.ang));
  gl.uniform2f(Q.u.uFlipXY, d.fx, d.fy);
  const pc = smHex(d.paint);
  gl.uniform4f(Q.u.uPaint, pc[0], pc[1], pc[2], 1);
  gl.uniform1i(Q.u.uEngine, sm.engine === "mypaint" ? 2 : 3);
  gl.uniform1i(Q.u.uDullMode, 0); gl.uniform1i(Q.u.uSmearAlpha, 1);
  gl.uniform1f(Q.u.uSmear, smudge);
  gl.uniform1f(Q.u.uFinal, Math.min(1, Math.max(0, opacity)));
  gl.uniform1f(Q.u.uColorRate, 0);
  smRect(gl, Q, X0, Y0, w, h, st.W, st.H);
  gl.disable(gl.SCISSOR_TEST);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, st.fb);
  gl.bindTexture(gl.TEXTURE_2D, st.a);
  gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, X0, Y0, X0, Y0, w, h);
  const bb = st.bbox;
  bb[0] = Math.min(bb[0], X0); bb[1] = Math.min(bb[1], Y0); bb[2] = Math.max(bb[2], X1); bb[3] = Math.max(bb[3], Y1);
}
// pincel de filtro y clonar: una pasada por estampa, leyendo la capa (el clon, desde el punto de origen)
function smTool(st, sm, d, X0, Y0, X1, Y1) {
  const S = SM, gl = S.gl, w = X1 - X0, h = Y1 - Y0;
  if (w <= 0 || h <= 0) return;
  const off = sm.engine === "clone" ? (st.cloneOff || [0, 0]) : [0, 0];
  if (sm.engine === "clone" && !st.cloneOff) return;  // sin punto de origen no se clona
  const P = S.dab, tip = smTipTex(d.img);
  gl.useProgram(P.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, st.fb); gl.viewport(0, 0, st.W, st.H);
  gl.enable(gl.SCISSOR_TEST); gl.scissor(X0, Y0, w, h);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, st.a); gl.uniform1i(P.u.uLayer, 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tip); gl.uniform1i(P.u.uTip, 1);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, st.c); gl.uniform1i(P.u.uDull, 2);
  gl.uniform2f(P.u.uCenter, d.x, d.y);
  gl.uniform2f(P.u.uHalf, d.w / 2, d.h / 2);
  gl.uniform2f(P.u.uOff, Math.round(off[0]), Math.round(off[1]));
  gl.uniform1f(P.u.uCos, Math.cos(d.ang)); gl.uniform1f(P.u.uSin, Math.sin(d.ang));
  gl.uniform2f(P.u.uFlipXY, d.fx, d.fy);
  gl.uniform1i(P.u.uEngine, sm.engine === "filter" ? 4 : 5);
  gl.uniform1i(P.u.uFilter, { gaussian: 0, blur: 1, unsharp: 2 }[sm.filter] ?? 0);
  gl.uniform1f(P.u.uRadius, sm.radius ?? 5);
  gl.uniform1f(P.u.uAmount, sm.amount ?? 0.5);
  gl.uniform1f(P.u.uFinal, Math.min(1, Math.max(0, d.opacity)));
  smRect(gl, P, X0, Y0, w, h, st.W, st.H);
  gl.disable(gl.SCISSOR_TEST);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, st.fb);
  gl.bindTexture(gl.TEXTURE_2D, st.a);
  gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, X0, Y0, X0, Y0, w, h);
  const bb = st.bbox;
  bb[0] = Math.min(bb[0], X0); bb[1] = Math.min(bb[1], Y0); bb[2] = Math.max(bb[2], X1); bb[3] = Math.max(bb[3], Y1);
}
function smEnd(st) {
  const gl = SM && SM.gl;
  if (!gl || !st) return;
  for (const t of [st.a, st.b, st.c, st.c2]) gl.deleteTexture(t);
  for (const f of [st.fa, st.fb, st.fc, st.fc2]) gl.deleteFramebuffer(f);
  if (SM.owner === st) SM.owner = null;
  st.a = st.b = st.c = st.c2 = null;
}
// el trazo de mezcla que se está pintando en esta capa (su lienzo con el resultado), o null
function smLive(page, layer, rect) {
  const s = typeof liveBrushStroke !== "undefined" ? liveBrushStroke : null;
  if (!s || !s._sm || s.layer !== layer.id) return null;
  const sc = strokeCache.get(strokeKey(s));
  return sc && sc.sm ? smShow(sc.sm, rect) : null;
}
