"use strict";
/* Etapa 3a: las estampas de los pinceles de Krita (brushk.js) en la tarjeta de video, con WebGL 2.
   brushk.js sigue calculando cada estampa (sensores, tamaño, giro, color, dispersión, nitidez, textura: todo igual);
   aquí solo se dibujan, de a cientos por llamada, en texturas del tamaño de la página: el trazo principal, la
   máscara (pincel de máscara) y el resultado. La punta se tiñe, la textura (grano) se resta y la nitidez se aplica
   en la tarjeta. Después, solo el rectángulo que cambió se copia al lienzo del trazo de siempre (de tarjeta a
   tarjeta, sin leer píxeles), así que el resto del programa (capas, modos de fusión, recortar, guardar) no cambia.
   Sin WebGL 2, o si la tarjeta se reinicia, los pinceles se dibujan como antes (brushk.js). */

const KG = { tried: false, ok: false, gl: null, canvas: null, sets: [], live: new Set(), tips: new Map(), max: 0 };
const KG_INST = 24;  // datos por estampa (floats)
const KG_OPS = { multiply: 0, darken: 1, subtract: 2, linear_dodge: 3, linear_burn: 4, hard_mix_softer_photoshop: 5,
  hard_mix_photoshop: 6, overlay: 7, dodge: 8, burn: 9 };

const KG_DAB_VS = `#version 300 es
layout(location=0) in vec4 aPos;    // x, y, radio de la caja, giro
layout(location=1) in vec4 aSize;   // ancho, alto, espejo x, espejo y
layout(location=2) in vec4 aCol;    // color (0-1) y opacidad de la estampa
layout(location=3) in vec4 aTex;    // fuerza de la textura, escala, umbral de nitidez (0-255; <0 = sin), piso
layout(location=4) in vec4 aH1;     // tramado: hasta 3 ángulos (radianes) y la separación
layout(location=5) in vec4 aH2;     // tramado: grosor, cuántas pasadas (0 = sin tramado), origen x, y
uniform vec2 uPage;
flat out vec4 vPos; flat out vec4 vSize; flat out vec4 vCol; flat out vec4 vTex; flat out vec4 vH1; flat out vec4 vH2;
void main() {
  vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vec2 p = aPos.xy + c * aPos.z;
  vPos = aPos; vSize = aSize; vCol = aCol; vTex = aTex; vH1 = aH1; vH2 = aH2;
  gl_Position = vec4(p / uPage * 2.0 - 1.0, 0.0, 1.0);
}`;
const KG_DAB_FS = `#version 300 es
precision highp float;
uniform sampler2D uTip, uHoles;
uniform int uTint;        // 1: la punta es una forma blanca y se tiñe con el color de la estampa
uniform vec2 uHolesSize, uTOff;
flat in vec4 vPos; flat in vec4 vSize; flat in vec4 vCol; flat in vec4 vTex; flat in vec4 vH1; flat in vec4 vH2;
out vec4 o;
float hatchLine(float a, vec2 p) {  // cobertura de la línea de tramado más cercana (HatchingBrush::hatch)
  float u;
  if (abs(abs(a) - 1.5707963) < 1e-6) u = p.x - vH2.z;
  else { float m = tan(a); u = (p.y - m * p.x - (vH2.w - m * vH2.z)) * abs(cos(a)); }
  float d = abs(u - vH1.w * floor(u / vH1.w + 0.5));
  return clamp(vH2.x * 0.5 - d + 0.5, 0.0, 1.0);
}
void main() {
  vec2 d = gl_FragCoord.xy - vPos.xy;          // el centro del píxel, en la página
  float c = cos(vPos.w), s = sin(vPos.w);
  vec2 r = vec2(c * d.x + s * d.y, -s * d.x + c * d.y) / vSize.zw;  // deshace giro y espejo
  vec2 uv = r / vSize.xy + 0.5;
  vec2 e = (0.5 - abs(uv - 0.5)) * vSize.xy;   // distancia al borde de la punta, en píxeles
  float cov = clamp(min(e.x, e.y) + 0.5, 0.0, 1.0);
  if (cov <= 0.0) discard;
  vec4 t = texture(uTip, uv);                  // premultiplicado
  vec4 col = uTint == 1 ? vec4(vCol.rgb * t.a, t.a) : t;
  col *= cov;
  if (vH2.y > 0.0) {
    float hc = vH2.y > 0.75 ? hatchLine(vH1.x, gl_FragCoord.xy) : 0.0;  // 0,5: tramado sin pasadas (no pinta)
    if (vH2.y > 1.5) hc = 1.0 - (1.0 - hc) * (1.0 - hatchLine(vH1.y, gl_FragCoord.xy));
    if (vH2.y > 2.5) hc = 1.0 - (1.0 - hc) * (1.0 - hatchLine(vH1.z, gl_FragCoord.xy));
    col *= hc;
  }
  if (vTex.x > 0.0) {                          // textura: le quita pintura (como «destination-out»)
    float h = texture(uHoles, (gl_FragCoord.xy - uTOff) / (uHolesSize * vTex.y)).a;
    col *= 1.0 - vTex.x * h;
  }
  if (vTex.z >= 0.0) {                         // nitidez: lo que pasa el umbral queda opaco; lo muy tenue, fuera
    float a = floor(col.a * 255.0 + 0.5);
    vec3 rgb = col.a > 0.0 ? col.rgb / col.a : vec3(0.0);
    float na = a > vTex.z ? 255.0 : (a <= vTex.w ? 0.0 : a);
    col = vec4(rgb * na / 255.0, na / 255.0);
  }
  o = col * vCol.a;
}`;
const KG_QUAD_VS = `#version 300 es
void main() {
  vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  gl_Position = vec4(c, 0.0, 1.0);
}`;
// pincel de máscara: la transparencia del trazo combinada con la de la máscara (K_MASK_OPS de brushk.js)
const KG_MASK_FS = `#version 300 es
precision highp float;
uniform sampler2D uMain, uMask; uniform int uOp;
out vec4 o;
void main() {
  ivec2 q = ivec2(gl_FragCoord.xy);
  vec4 A = texelFetch(uMain, q, 0);
  float a = floor(A.a * 255.0 + 0.5);
  if (a <= 0.0) { o = vec4(0.0); return; }
  float m = floor(texelFetch(uMask, q, 0).a * 255.0 + 0.5), r;
  if (uOp == 0) r = m * a / 255.0;
  else if (uOp == 1) r = min(m, a);
  else if (uOp == 2) r = max(0.0, a - m);
  else if (uOp == 3) r = min(255.0, m + a);
  else if (uOp == 4) r = max(0.0, m + a - 255.0);
  else if (uOp == 5) r = clamp(3.0 * a - 2.0 * (255.0 - m), 0.0, 255.0);
  else if (uOp == 6) r = m + a > 255.0 ? 255.0 : 0.0;
  else if (uOp == 7) { float s = m / 255.0, d = a / 255.0; r = 255.0 * (d > 0.5 ? 1.0 - (1.0 - s) * (1.0 - (2.0 * d - 1.0)) : s * 2.0 * d); }
  else if (uOp == 8) r = m >= 255.0 ? 255.0 : min(255.0, a * 255.0 / (255.0 - m));
  else r = m <= 0.0 ? (a >= 255.0 ? 255.0 : 0.0) : max(0.0, 255.0 - (255.0 - a) * 255.0 / m);
  r = floor(clamp(r, 0.0, 255.0) + 0.5) / 255.0;
  o = vec4(A.rgb / A.a * r, r);
}`;
// copia un rectángulo de una textura al lienzo visible del contexto (arriba a la izquierda), para pegarlo en 2D
const KG_COPY_FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc; uniform ivec2 uOrg; uniform int uH, uY0;
out vec4 o;
void main() {
  o = texelFetch(uSrc, uOrg + ivec2(int(gl_FragCoord.x), uH - 1 - (int(gl_FragCoord.y) - uY0)), 0);
}`;

// modo «parallel» de Krita mientras se pinta: el trazo (textura) sobre lo de debajo (copia de la memoria normal)
const KG_PAR_FS = `#version 300 es
precision highp float;
uniform sampler2D uS, uD; uniform float uK; uniform ivec2 uOrg; uniform int uH, uY0;
out vec4 o;
float cfp(float s, float d) {
  if (s <= 0.0 && d <= 0.0) return 0.0;
  return clamp(2.0 / ((s > 0.0 ? 1.0 / s : 1.0) + (d > 0.0 ? 1.0 / d : 1.0)), 0.0, 1.0);
}
void main() {
  ivec2 q = uOrg + ivec2(int(gl_FragCoord.x), uH - 1 - (int(gl_FragCoord.y) - uY0));
  vec4 S = texelFetch(uS, q, 0), D = texelFetch(uD, q - uOrg, 0);
  float sa = S.a * uK, da = D.a;
  if (sa <= 0.0) { o = D; return; }
  vec3 sc = S.rgb / S.a, dc = da > 0.0 ? D.rgb / da : vec3(0.0);
  vec3 b = vec3(cfp(sc.r, dc.r), cfp(sc.g, dc.g), cfp(sc.b, dc.b));
  o = vec4((1.0 - sa) * da * dc + (1.0 - da) * sa * sc + sa * da * b, sa + da - sa * da);
}`;
function kgProg(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    gl.attachShader(p, sh);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
  return { p, u };
}
function kglInit() {
  if (KG.tried) return KG.ok;
  KG.tried = true;
  if (typeof window !== "undefined" && window.KGL_OFF) return false;
  // «?nogl» en la dirección apaga la tarjeta de video para los pinceles en este dispositivo (queda guardado);
  // «?gl» la vuelve a encender
  try {
    if (/[?&]nogl\b/.test(location.search)) localStorage.setItem("kgl", "off");
    else if (/[?&]gl\b/.test(location.search)) localStorage.removeItem("kgl");
    if (localStorage.getItem("kgl") === "off") return false;
  } catch (e) { /* sin almacenamiento: sigue */ }
  try {
    // con OffscreenCanvas, cada resultado se entrega como imagen (transferToImageBitmap) sin pedirle a la tarjeta
    // que guarde el lienzo entre cuadros («preserveDrawingBuffer»), que en las tablets cuesta caro.
    // «kgl_mode» = "canvas" en el almacenamiento usa el lienzo normal (para comparar)
    let mode = "offscreen";
    try { if (localStorage.getItem("kgl_mode") === "canvas") mode = "canvas"; } catch (e) { /* nada */ }
    if (typeof OffscreenCanvas === "undefined") mode = "canvas";
    const canvas = mode === "offscreen" ? new OffscreenCanvas(256, 256) : document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, preserveDrawingBuffer: mode === "canvas", antialias: false, alpha: true, depth: false, stencil: false });
    if (!gl) return false;
    KG.mode = mode;
    KG.dab = kgProg(gl, KG_DAB_VS, KG_DAB_FS);
    KG.mask = kgProg(gl, KG_QUAD_VS, KG_MASK_FS);
    KG.copy = kgProg(gl, KG_QUAD_VS, KG_COPY_FS);
    KG.par = kgProg(gl, KG_QUAD_VS, KG_PAR_FS);
    KG.dTex = kgTexture(gl, 1, 1); KG.dW = KG.dH = 1;
    KG.vao = gl.createVertexArray();
    gl.bindVertexArray(KG.vao);
    KG.buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, KG.buf);
    for (let i = 0; i < 6; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, KG_INST * 4, i * 16);
      gl.vertexAttribDivisor(i, 1);
    }
    KG.empty = gl.createVertexArray();  // para los pasos sin estampas
    KG.white = kgTexture(gl, 1, 1, new Uint8Array([0, 0, 0, 0]));
    KG.gl = gl; KG.canvas = canvas; KG.max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    KG.data = new Float32Array(KG_INST * 4096);
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); KG.ok = false; KG.sets = []; KG.tips.clear(); });
    KG.ok = true;
  } catch (e) {
    console.warn("Estampas sin tarjeta de video:", e);
    KG.ok = false;
  }
  return KG.ok;
}
function kgTexture(gl, w, h, data = null, repeat = false) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  return t;
}
// la punta o la textura (un lienzo o una imagen) como textura de la tarjeta, una vez
function kgImageTex(src, repeat = false) {
  let e = KG.tips.get(src);
  if (e) { KG.tips.delete(src); KG.tips.set(src, e); return e.t; }
  const gl = KG.gl, t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  e = { t, w: src.naturalWidth || src.width, h: src.naturalHeight || src.height };
  KG.tips.set(src, e);
  if (KG.tips.size > 96) {  // las menos usadas se borran
    const [k0, e0] = KG.tips.entries().next().value;
    gl.deleteTexture(e0.t); KG.tips.delete(k0);
  }
  return t;
}
function kgTarget(gl, W, H) {
  const tex = kgTexture(gl, W, H), fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  return { tex, fbo };
}
function kgClear(gl, tg) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, tg.fbo);
  gl.disable(gl.SCISSOR_TEST);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
}
// ¿vale la pena la tarjeta de video para este pincel? Copiar el resultado a la pantalla tiene un costo fijo por
// cuadro que en una tablet (medido en una Galaxy Tab S9 FE) duplica lo que tarda un pincel simple; solo conviene
// cuando cada estampa es cara: pincel de máscara, textura, nitidez, tramado o el modo paralelo.
function kglWorth(b) {
  if (typeof window !== "undefined" && window.KGL_ALL) return true;
  const dn = b.dyn || {};
  return !!((b.mask && !b.mask.off) || (b.texture && !b.texture.off && !b.texture.stroke) || (dn.sharpness && b.sharp) || b.hatch
    || (b.blend === "parallel" && !b.erase));
}
// texturas para un trazo: principal, máscara y resultado (se reciclan entre trazos del mismo tamaño)
function kglBegin(page, s) {
  if (s.b.sketch || !kglInit() || s._sm || page.w > KG.max || page.h > KG.max) return null;  // boceto: líneas, en 2D
  if (!kglWorth(s.b)) return null;
  const gl = KG.gl, W = Math.ceil(page.w), H = Math.ceil(page.h), mask = !!(s.b.mask && !s.b.mask.off);
  // los trazos que se dejaron de pintar sin recortarse (deshacer a medio trazo, etc.) devuelven sus texturas
  if (KG.live.size >= 3) for (const o of [...KG.live].slice(0, KG.live.size - 2)) kglEnd(o);
  let i = KG.sets.findIndex((x) => x.W === W && x.H === H && (!mask || x.mask));
  let set;
  if (i >= 0) set = KG.sets.splice(i, 1)[0];
  else {
    set = { W, H, main: kgTarget(gl, W, H) };
    if (mask) { set.mask = kgTarget(gl, W, H); set.out = kgTarget(gl, W, H); }
  }
  kgClear(gl, set.main);
  if (set.mask) { kgClear(gl, set.mask); kgClear(gl, set.out); }
  const g = { set, pend: [], n: 0, reg: [Infinity, Infinity, -Infinity, -Infinity], mask };
  return g;
}
function kglEnd(st) {
  const g = st && st.gl;
  if (!g) return;
  const dest = st.mask ? st.out : st.canvas;
  if (dest && dest._kglSt === st) dest._kglSt = null;
  KG.live.delete(st);
  st.gl = null;
  if (!KG.ok) return;
  KG.sets.push(g.set);
  while (KG.sets.length > 3) {  // no más de 3 juegos guardados
    const x = KG.sets.shift(), gl = KG.gl;
    for (const k of ["main", "mask", "out"]) if (x[k]) { gl.deleteTexture(x[k].tex); gl.deleteFramebuffer(x[k].fbo); }
  }
}
// una estampa (la llama kDab con todo ya calculado)
function kglDab(st, isMask, x, y, w, h, ang, fx, fy, rad, tip, tint, alpha, holes, texK, texScl, tol, low, H = null) {
  const g = st.gl;
  KG.live.add(st);
  const rgb = tint ? kHexRgb(tint) : [0, 0, 0];
  let run = g.pend[g.pend.length - 1];
  if (!run || run.mask !== isMask || run.tip !== tip || run.tint !== !!tint || run.holes !== holes) {
    run = { mask: isMask, tip, tint: !!tint, holes, d: [] };
    g.pend.push(run);
  }
  run.d.push(x, y, rad, ang, w, h, fx, fy, rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, alpha, texK, texScl, tol, low);
  if (H) {
    const r = (i) => (H.A[i] ?? 0) * Math.PI / 180;
    run.d.push(r(0), r(1), r(2), H.sep, H.thick, H.A.length || 0.5, H.ox, H.oy);
  } else run.d.push(0, 0, 0, 1, 0, 0, 0, 0);
  g.n++;
  if (!isMask) { const r = g.reg; r[0] = Math.min(r[0], x - rad); r[1] = Math.min(r[1], y - rad); r[2] = Math.max(r[2], x + rad); r[3] = Math.max(r[3], y + rad); }
  if (g.n >= 4096) kglFlush(st);
}
// dibuja las estampas pendientes en sus texturas
function kglFlush(st) {
  const g = st.gl;
  if (!g || !g.pend.length) return;
  if (!KG.ok) { g.pend = []; g.n = 0; return; }
  const gl = KG.gl, P = KG.dab, set = g.set;
  gl.useProgram(P.p);
  gl.bindVertexArray(KG.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, KG.buf);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.blendEquation(gl.FUNC_ADD);
  gl.disable(gl.SCISSOR_TEST);
  gl.viewport(0, 0, set.W, set.H);
  gl.uniform2f(P.u.uPage, set.W, set.H);
  gl.uniform1i(P.u.uTip, 0); gl.uniform1i(P.u.uHoles, 1);
  gl.uniform2f(P.u.uTOff, st.tOff ? st.tOff[0] : 0, st.tOff ? st.tOff[1] : 0);
  for (const run of g.pend) {
    const n = run.d.length / KG_INST;
    if (!n) continue;
    gl.bindFramebuffer(gl.FRAMEBUFFER, run.mask ? set.mask.fbo : set.main.fbo);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, kgImageTex(run.tip));
    gl.activeTexture(gl.TEXTURE1);
    if (run.holes) { gl.bindTexture(gl.TEXTURE_2D, kgImageTex(run.holes, true)); gl.uniform2f(P.u.uHolesSize, run.holes.width, run.holes.height); }
    else gl.bindTexture(gl.TEXTURE_2D, KG.white);
    gl.uniform1i(P.u.uTint, run.tint ? 1 : 0);
    if (KG.data.length < run.d.length) KG.data = new Float32Array(run.d.length);
    KG.data.set(run.d);
    gl.bufferData(gl.ARRAY_BUFFER, KG.data.subarray(0, run.d.length), gl.STREAM_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
  }
  gl.disable(gl.BLEND);
  g.pend = []; g.n = 0;
  if (!g.mask) {  // sin máscara: lo nuevo va directo al lienzo del trazo
    const r = g.reg;
    g.reg = [Infinity, Infinity, -Infinity, -Infinity];
    kglCopyOut(set.main.tex, set, st.canvas, r);
  }
}
// pincel de máscara: combina el principal con la máscara en el rectángulo que cambió y lo copia al resultado
function kglMask(st, s) {
  const g = st.gl, d = st.main.dirty;
  kglFlush(st);
  if (!isFinite(d[0])) return;
  const set = g.set, W = set.W, H = set.H;
  const X0 = Math.max(0, Math.floor(d[0])), Y0 = Math.max(0, Math.floor(d[1])), X1 = Math.min(W, Math.ceil(d[2])), Y1 = Math.min(H, Math.ceil(d[3]));
  d[0] = d[1] = Infinity; d[2] = d[3] = -Infinity;
  if (X1 <= X0 || Y1 <= Y0 || !KG.ok) return;
  const gl = KG.gl, P = KG.mask;
  gl.useProgram(P.p);
  gl.bindVertexArray(KG.empty);
  gl.bindFramebuffer(gl.FRAMEBUFFER, set.out.fbo);
  gl.viewport(0, 0, W, H);
  gl.enable(gl.SCISSOR_TEST); gl.scissor(X0, Y0, X1 - X0, Y1 - Y0);
  gl.disable(gl.BLEND);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, set.main.tex);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, set.mask.tex);
  gl.uniform1i(P.u.uMain, 0); gl.uniform1i(P.u.uMask, 1);
  gl.uniform1i(P.u.uOp, KG_OPS[s.b.mask.op] ?? 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.disable(gl.SCISSOR_TEST);
  kglCopyOut(set.out.tex, set, st.out, [X0, Y0, X1, Y1]);
}
// el rectángulo r de la textura, al lienzo 2D (de tarjeta a tarjeta: se dibuja en el lienzo del contexto y se pega)
function kglCopyOut(tex, set, dest, r) {
  if (!dest) return;
  const X0 = Math.max(0, Math.floor(r[0])), Y0 = Math.max(0, Math.floor(r[1]));
  const X1 = Math.min(set.W, Math.ceil(r[2])), Y1 = Math.min(set.H, Math.ceil(r[3]));
  if (X1 <= X0 || Y1 <= Y0) return;
  const w = X1 - X0, h = Y1 - Y0, gl = KG.gl, c = KG.canvas;
  if (c.width < w || c.height < h) {
    c.width = Math.max(c.width, Math.min(KG.max, Math.ceil(w / 256) * 256));
    c.height = Math.max(c.height, Math.min(KG.max, Math.ceil(h / 256) * 256));
  }
  const CH = c.height, P = KG.copy;
  gl.useProgram(P.p);
  gl.bindVertexArray(KG.empty);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, CH - h, w, h);
  gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.uniform1i(P.u.uSrc, 0);
  gl.uniform2i(P.u.uOrg, X0, Y0); gl.uniform1i(P.u.uH, h); gl.uniform1i(P.u.uY0, CH - h);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  const g2 = dest.getContext("2d");
  g2.save();
  g2.setTransform(1, 0, 0, 1, 0, 0); g2.globalAlpha = 1; g2.globalCompositeOperation = "source-over";
  g2.clearRect(X0, Y0, w, h);
  kgPaste(g2, w, h, X0, Y0);
  g2.restore();
}

// «parallel» en vivo con la tarjeta (lo llama parallelBlit): S es la textura del trazo; D, lo de debajo (src, el
// lienzo de la capa: se copia solo el rectángulo, de tarjeta a tarjeta; null = capa vacía). false si no se puede.
function kglParallel(ctx, st, src0, x0, y0, w, h, k) {
  const g = st.gl;
  if (!g || !KG.ok || w > KG.max || h > KG.max) return false;
  kglFlush(st);
  const gl = KG.gl, set = g.set, src = g.mask ? set.out.tex : set.main.tex, c = KG.canvas;
  // lo de debajo, a una textura del tamaño del rectángulo (crece de a saltos)
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, KG.dTex);
  if (KG.dW < w || KG.dH < h) {
    KG.dW = Math.max(KG.dW, Math.ceil(w / 256) * 256); KG.dH = Math.max(KG.dH, Math.ceil(h / 256) * 256);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, KG.dW, KG.dH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }
  if (src0) {
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y0);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, src0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  } else {  // capa vacía: nada debajo
    KG.zero = KG.zero && KG.zero.length >= w * h * 4 ? KG.zero : new Uint8Array(Math.max(w * h * 4, 4));
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, KG.zero);
  }
  if (c.width < w || c.height < h) {
    c.width = Math.max(c.width, Math.min(KG.max, Math.ceil(w / 256) * 256));
    c.height = Math.max(c.height, Math.min(KG.max, Math.ceil(h / 256) * 256));
  }
  const CH = c.height, P = KG.par;
  gl.useProgram(P.p);
  gl.bindVertexArray(KG.empty);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, CH - h, w, h);
  gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src);
  gl.uniform1i(P.u.uS, 0); gl.uniform1i(P.u.uD, 1);
  gl.uniform1f(P.u.uK, k); gl.uniform2i(P.u.uOrg, x0, y0); gl.uniform1i(P.u.uH, h); gl.uniform1i(P.u.uY0, CH - h);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  ctx.clearRect(x0, y0, w, h);
  kgPaste(ctx, w, h, x0, y0);
  ctx.restore();
  return true;
}

// pega lo dibujado (arriba a la izquierda del lienzo del contexto, w×h) en el lienzo 2D, en (x, y)
function kgPaste(g2, w, h, x, y) {
  const c = KG.canvas;
  if (KG.mode === "offscreen") {
    const bmp = c.transferToImageBitmap();
    g2.drawImage(bmp, 0, 0, w, h, x, y, w, h);
    bmp.close();
  } else g2.drawImage(c, 0, 0, w, h, x, y, w, h);
}
// vuelve a crear todo (para la prueba de velocidad, al cambiar de modo)
function kglReset() {
  for (const st of [...KG.live]) kglEnd(st);
  Object.assign(KG, { tried: false, ok: false, gl: null, canvas: null, sets: [], live: new Set(), tips: new Map(), max: 0 });
}
