"use strict";
/* Motor de dibujo: compone una página (fondo, limpieza, capas de pintura, textos). Sin interfaz. */

const FONT = '"Comic Neue", "Comic Sans MS", "Segoe UI", sans-serif';
const SFX_FONT = 'Bangers, Impact, sans-serif';

// ---------- imágenes ----------
const imgCache = new Map();
function loadImg(url) {
  if (imgCache.has(url)) return imgCache.get(url);
  const p = new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error("No se pudo cargar " + url));
    im.src = url;
  });
  imgCache.set(url, p);
  p.then((im) => { p.img = im; }).catch(() => imgCache.delete(url));
  return p;
}
const imgNow = (url) => { const p = imgCache.get(url); return p && p.img; };
let onImageLoaded = () => {};

// los borrados de un texto: el suyo y los de los textos que se le unieron («Unir con otro texto»)
const bPatches = (b) => [b.patch, ...(b.xpatch || [])].filter(Boolean);
async function preload(page) {
  const st = page.state;
  const urls = [page.url, ...st.bubbles.flatMap((b) => bPatches(b).map((q) => q.url)),
    ...st.bubbles.filter((b) => b.tmask && b.tmask.url).map((b) => b.tmask.url),
    ...st.bubbles.filter((b) => b.img && b.img.url).map((b) => b.img.url),
    ...(st.strokes || []).filter((s) => s.type === "patch").map((s) => s.url),
    ...(st.strokes || []).flatMap((s) => (s.engine === 2 ? brushUrls(s.b) : []))];
  await Promise.all(urls.map((u) => loadImg(u).catch(() => null)));
  if (typeof rsEnsure === "function") await rsEnsure(page);  // capas de píxeles
}

// ---------- estado de la página (compatible con la versión clásica) ----------
function normalizeState(page) {
  const st = (page.state ||= { bubbles: [], strokes: [] });
  st.bubbles ||= [];
  st.strokes ||= [];
  st.vis ||= { bg: true, clean: true };
  if (!st.paint || !st.paint.length) st.paint = [{ id: "p0", name: "Retoques", show: true, opacity: 100 }];
  const ids = new Set(st.paint.map((l) => l.id));
  for (const s of st.strokes) if (!s.layer || !ids.has(s.layer)) s.layer = st.paint[0].id;
  for (const b of st.bubbles) if (b.show === undefined) b.show = true;
  st.groups ||= [];
  tagPageWidth(page);
  return st;
}
// Cada texto sabe el ancho de su página (sin guardarse: propiedad no enumerable), porque los mínimos de letra
// se miden en proporción a la página (22 px en una página de 850 px de ancho son 35 px en una de 1350).
function tagPageWidth(page) {
  if (!page || !page.w || !page.state) return;
  for (const b of page.state.bubbles || [])
    if (b._pw !== page.w) Object.defineProperty(b, "_pw", { value: page.w, writable: true, configurable: true, enumerable: false });
}
const pageScale = (b) => ((b && b._pw) || 850) / 850;
// grupos de capas: una capa se ve si ella y su grupo se ven; la opacidad del grupo se multiplica con la de la capa
const grpOf = (st, x) => (x && x.grp && st.groups ? st.groups.find((g) => g.id === x.grp) || null : null);
const shownIn = (st, x) => x.show !== false && (grpOf(st, x) || {}).show !== false;
const grpAlpha = (st, x) => ((grpOf(st, x) || {}).opacity ?? 100) / 100;

// ---------- texto ----------
function fontFamily(b) {
  if (b.font && typeof wantFont === "function") wantFont(b.font);  // fuente del PC: se carga la primera vez
  if (b.font) return `"${b.font.replace(/"/g, "")}", ${b.kind === "sfx" ? SFX_FONT : FONT}`;
  return b.kind === "sfx" ? SFX_FONT : FONT;
}
function fontWeight(b) {
  if (b.bold !== undefined && b.bold !== null) return b.bold ? "700" : "400";
  return b.kind === "sfx" ? "400" : "700";
}
function fontCss(b, sz) {
  return `${b.italic ? "italic " : ""}${fontWeight(b)} ${sz}px ${fontFamily(b)}`;
}
function setSpacing(ctx, b) {
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${b.ls || 0}px`;
}

// Dónde partir una palabra: en el comienzo de sílaba más cercano hacia atrás, como en español («termina-ron» y no
// «terminar-on»). Si no hay ninguno (otra escritura, «¡Aaah!») queda donde cabía.
const SYL_V = /[aeiouáéíóúüàèìòùâêîôûãõäëïö]/i, SYL_L = /\p{L}/u, SYL_2 = /^(?:[pbcgfkt][rl]|dr|ll|rr|ch|qu)$/i;
function sylCut(cs, n) {
  const con = (c) => !!c && SYL_L.test(c) && !SYL_V.test(c);
  for (let i = n; i >= 2; i--) {
    if (!con(cs[i]) || SYL_2.test(cs[i - 1] + cs[i]) || !SYL_L.test(cs[i - 1])) continue;
    if (!(cs[i + 1] && SYL_V.test(cs[i + 1])) && !SYL_2.test(cs[i] + (cs[i + 1] || ""))) continue;
    if (cs.slice(0, i).some((c) => SYL_V.test(c)) && cs.slice(0, i).filter((c) => SYL_L.test(c)).length >= 2) return i;
  }
  return n;
}
function wrapWords(ctx, words, maxW, breakLong) {
  const lines = [];
  let line = "";
  const push = (w) => {
    const t = line ? line + " " + w : w;
    if (ctx.measureText(t).width <= maxW || !line) line = t;
    else { lines.push(line); line = w; }
  };
  for (const w of words) {
    if (breakLong && ctx.measureText(w).width > maxW) {
      let rest = w;
      while (ctx.measureText(rest).width > maxW) {
        const cs = [...rest];
        // primero en un guion que la palabra ya tenga («Tachibana-san» → «Tachibana-» / «san»), sin agregar otro
        let cut = 0, own = 0, pre = "";
        for (let i = 0; i < cs.length - 1; i++) {
          pre += cs[i];
          if (cs[i] === "-" && /[\p{L}\p{N}]/u.test(cs[i + 1]) && /[\p{L}\p{N}]/u.test(pre) && ctx.measureText(pre).width <= maxW) own = i + 1;
          // si no, donde quepa, con un guion nuevo (nunca pegado a otro)
          if (cs[i] !== "-" && cs[i + 1] !== "-" && ctx.measureText(pre + "-").width <= maxW) cut = i + 1;
        }
        let n = own || cut || 1, bare = false;
        if (!own) {
          let core = cs.length;  // hasta dónde llegan las letras: «vergüenza…» termina en 9
          while (core > 0 && !/[\p{L}\p{N}-]/u.test(cs[core - 1])) core--;
          // lo que no entra son solo los puntos o signos del final: bajan enteros y la palabra no lleva guion
          if (core > 1 && core <= n + 1 && /^(?:[….!?~]*…[….!?~]*|~+|[.!?~]{2,})$/u.test(cs.slice(core).join("")) && ctx.measureText(cs.slice(0, core).join("")).width <= maxW) { n = core; bare = true; }
          else if (core - n < 2 && core >= 4 && cs.slice(0, core).every((c) => c !== "-")) n = Math.min(n, core - 2);  // una letra sola no pasa a la otra línea («interes-o»)
          if (!bare) n = sylCut(cs, n);
        }
        const part = cs.slice(0, n).join("");
        push(own || bare || part.endsWith("-") || cs[n] === "-" ? part : part + "-");
        lines.push(line); line = "";
        rest = cs.slice(n).join("");
        if (!rest) break;
      }
      if (rest) push(rest);
    } else push(w);
  }
  if (line) lines.push(line);
  return lines;
}

// devuelve líneas {t, l, r, y}: el texto va entre l y r (según la alineación) a la altura y
function fitRect(ctx, b, words, sz, br, lhK) {
  const [x, y, w, h] = b.box, lh = sz * lhK;
  const lines = wrapWords(ctx, words, w, br);
  if (lines.length * lh > h + sz * 0.1 || !lines.every((l) => ctx.measureText(l).width <= w + 0.5)) return null;
  const top = y + h / 2 - (lines.length * lh) / 2;
  return lines.map((t, i) => ({ t, l: x, r: x + w, y: top + i * lh + lh / 2 }));
}

// Forma donde va el texto. b.shapeMode: "auto" (el globo detectado, por defecto), "rect" (toda la caja),
// "ellipse" (una elipse dentro de la caja) o "free" (la zona que dibujó el usuario: b.tpoly, puntos de 0 a 1
// relativos a la caja, así que la forma se estira con la caja). Devuelve {sh, dx, dy} o null (rectángulo).
function textShapeMode(b) { return b.shapeMode || (b.shape ? "auto" : "rect"); }
function shapeOf(b) {
  const m = textShapeMode(b);
  if (m === "rect") return null;
  if (m === "auto") return b.shape && b.shapeAt ? { sh: b.shape, dx: b.box[0] - b.shapeAt[0], dy: b.box[1] - b.shapeAt[1] } : null;
  const key = m + "|" + b.box.join(",") + (m === "free" ? "|" + JSON.stringify(b.tpoly || null) : "");
  if (b._shk !== key) { b._sh = genShape(b, m); b._shk = key; }
  return b._sh ? { sh: b._sh, dx: 0, dy: 0 } : null;
}
// el ancho disponible fila por fila (igual que la forma de un globo detectado) para una elipse o un contorno
function genShape(b, mode) {
  const [x, y, w, h] = b.box;
  if (w < 12 || h < 12) return null;
  const m = Math.max(2, Math.round(0.04 * Math.min(w, h))), step = Math.max(2, Math.floor(h / 150)), rows = [];
  if (mode === "ellipse") {
    const cx = x + w / 2, cy = y + h / 2, a = w / 2 - m, e = h / 2 - m;
    for (let yy = y; yy < y + h; yy += step) {
      const t = (yy + step / 2 - cy) / e;
      if (a <= 0 || Math.abs(t) >= 1) { rows.push(null); continue; }
      const hw = a * Math.sqrt(1 - t * t);
      rows.push([cx - hw, cx + hw]);
    }
  } else if (mode === "free") {
    const P = (b.tpoly || []).map(([u, v]) => [x + u * w, y + v * h]);
    if (P.length < 3) return null;
    for (let yy = y; yy < y + h; yy += step) {
      const ys = yy + step / 2, xs = [];
      for (let i = 0; i < P.length; i++) {
        const [x1, y1] = P[i], [x2, y2] = P[(i + 1) % P.length];
        if ((y1 <= ys) !== (y2 <= ys)) xs.push(x1 + (ys - y1) * (x2 - x1) / (y2 - y1));
      }
      xs.sort((q, r) => q - r);
      let best = null;  // si el contorno tiene varias partes a esa altura, la más ancha
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const l = xs[i] + m, r = xs[i + 1] - m;
        if (r - l > 0 && (!best || r - l > best[1] - best[0])) best = [l, r];
      }
      rows.push(best);
    }
  } else return null;
  return rows.some(Boolean) ? { y, step, rows } : null;
}

// Ajusta el texto a la forma real del globo: cada línea usa el ancho disponible a su altura.
function fitShape(ctx, b, words, sz, lhK, shift = 0) {
  const { sh, dx, dy } = shapeOf(b);
  const H = sh.rows.length * sh.step, lh = sz * lhK;
  const maxN = Math.floor(H / lh);
  const span = (y0, y1) => {
    let L = -Infinity, R = Infinity;
    const a = Math.floor((y0 - dy - sh.y) / sh.step), z = Math.ceil((y1 - dy - sh.y) / sh.step);
    for (let k = a; k <= z; k++) {
      const r = sh.rows[k];
      if (!r) return null;
      L = Math.max(L, r[0]); R = Math.min(R, r[1]);
    }
    return R - L > 4 ? { l: L + dx, r: R + dx } : null;
  };
  const mw = new Map(), meas = (t) => { let v = mw.get(t); if (v === undefined) { v = ctx.measureText(t).width; mw.set(t, v); } return v; };
  const tryAt = (n, top) => {
    const lim = [];
    for (let i = 0; i < n; i++) {
      const v = span(top + i * lh + sz * 0.08, top + (i + 1) * lh - sz * 0.08);
      if (!v) return null;
      lim.push(v);
    }
    const lines = [];
    let li = 0, line = "";
    for (const w of words) {
      const t = line ? line + " " + w : w;
      if (meas(t) <= lim[li].r - lim[li].l) { line = t; continue; }
      if (!line) return null;
      lines.push(line); li++;
      if (li >= n || meas(w) > lim[li].r - lim[li].l) return null;
      line = w;
    }
    if (line) lines.push(line);
    if (lines.length !== n) return null;
    return lines.map((t, i) => ({ t, l: lim[i].l, r: lim[i].r, y: top + i * lh + lh / 2 }));
  };
  for (let n = 1; n <= maxN; n++) {
    // centrado primero; en una zona dibujada, si ahí no entra (la zona es angosta al medio), se prueba más
    // arriba o más abajo, lo más cerca del centro posible: así el texto usa la parte ancha de la zona
    const t0 = sh.y + dy, free = H - n * lh, mid = t0 + free / 2, st = Math.max(2, lh / 4);
    const tops = [mid];
    // en una zona dibujada a mano, a cualquier altura; en un globo normal solo si se pide (shift: fracción del
    // alto que se puede correr), para usar la parte ancha de un globo cortado por una cabeza, la cola o el borde
    const lim = textShapeMode(b) === "free" ? free / 2 : Math.min(free / 2, shift * H);
    for (let d = st; d <= lim + 0.01; d += st) tops.push(mid - d, mid + d);
    for (const top of tops) {
      const r = tryAt(n, top);
      if (r) return r;
    }
  }
  return fitShapeSkip(ctx, b, words, sz, lhK);
}

// Globos con "cuellos" (nubes de varias partes unidas por pasos angostos): el texto corrido no pasa por
// el paso angosto sin achicarse mucho. Aquí las líneas llenan las partes anchas de arriba hacia abajo y
// los pasos angostos quedan vacíos.
function fitShapeSkip(ctx, b, words, sz, lhK) {
  const { sh, dx, dy } = shapeOf(b);
  const H = sh.rows.length * sh.step, lh = sz * lhK;
  const widths = sh.rows.map((r) => (r ? r[1] - r[0] : 0));
  const maxW = Math.max(...widths);
  if (!(maxW > 0) || H < lh * 2) return null;
  // solo para globos con cuello: una franja angosta entre dos partes anchas
  const wide = widths.map((v) => v >= 0.6 * maxW);
  const first = wide.indexOf(true), last = wide.lastIndexOf(true);
  if (!widths.some((v, k) => k > first && k < last && v < 0.45 * maxW)) return null;
  const span = (y0, y1) => {
    let L = -Infinity, R = Infinity;
    const a = Math.floor((y0 - dy - sh.y) / sh.step), z = Math.ceil((y1 - dy - sh.y) / sh.step);
    if (a < 0 || z >= sh.rows.length) return null;
    for (let k = a; k <= z; k++) {
      const r = sh.rows[k];
      if (!r) return null;
      L = Math.max(L, r[0]); R = Math.min(R, r[1]);
    }
    return R - L > 4 ? { l: L + dx, r: R + dx } : null;
  };
  const meas = (t) => ctx.measureText(t).width;
  const total = Math.floor(H / lh);
  let best = null;
  for (let off = 0; off < 4; off++) {  // varias alturas de partida (un cuarto de línea cada una)
    const top0 = sh.y + dy + off * lh / 4;
    const slots = [];
    for (let i = 0; i < total; i++) {
      const y0 = top0 + i * lh;
      if (y0 + lh > sh.y + dy + H) break;
      const sp = span(y0 + sz * 0.08, y0 + lh - sz * 0.08);
      // se usa la franja si tiene un ancho razonable (los pasos angostos se saltan)
      slots.push(sp && sp.r - sp.l >= 0.45 * maxW ? { ...sp, y: y0 + lh / 2 } : null);
    }
    const lines = [];
    let si = 0, line = "", ok = true;
    const next = () => { while (si < slots.length && !slots[si]) si++; return si < slots.length; };
    if (!next()) continue;
    for (const w of words) {
      const t = line ? line + " " + w : w;
      if (meas(t) <= slots[si].r - slots[si].l) { line = t; continue; }
      if (!line) { ok = false; break; }
      lines.push({ t: line, l: slots[si].l, r: slots[si].r, y: slots[si].y });
      si++;
      if (!next() || meas(w) > slots[si].r - slots[si].l) { ok = false; break; }
      line = w;
    }
    if (!ok) continue;
    if (line) lines.push({ t: line, l: slots[si].l, r: slots[si].r, y: slots[si].y });
    // repartir: si sobran franjas abajo, se baja el texto para que quede centrado en el globo
    const free = slots.slice(si + 1).filter(Boolean).length;
    const score = Math.abs(free * lh - (lines[0].y - lh / 2 - (sh.y + dy)));
    if (!best || score < best.score) best = { score, lines, free };
  }
  if (!best) return null;
  // bajar el bloque completo por franjas libres (hasta la mitad de las que sobran), si todas siguen sirviendo
  const lines = best.lines;
  for (let k = Math.floor(best.free / 2); k > 0; k--) {
    const moved = [];
    let fine = true;
    for (const ln of lines) {
      const y0 = ln.y - lh / 2 + k * lh;
      const sp = span(y0 + sz * 0.08, y0 + lh - sz * 0.08);
      if (!sp || sp.r - sp.l < 0.45 * maxW || meas(ln.t) > sp.r - sp.l) { fine = false; break; }
      moved.push({ t: ln.t, l: sp.l, r: sp.r, y: ln.y + k * lh });
    }
    if (fine) return moved;
  }
  return lines;
}

// saltos de línea escritos a mano: se respetan (cada uno es un párrafo)
function forcedLines(ctx, b, sz, lhK) {
  const [x, y, w, h] = b.box, lh = sz * lhK;
  const lines = [];
  for (const para of (b.text || "").split("\n")) lines.push(...wrapWords(ctx, para.trim().split(/\s+/).filter(Boolean), w, true));
  const top = y + h / 2 - (lines.length * lh) / 2;
  return lines.map((t, i) => ({ t, l: x, r: x + w, y: top + i * lh + lh / 2 }));
}

// «Repartir las líneas en toda la zona»: con el tamaño ya elegido, las líneas se separan para llenar el alto
// de la zona (o de la caja) en vez de ir juntas al centro: primero con más líneas (menos palabras en cada una)
// y lo más separadas posible, siempre que cada línea quepa en el ancho que tiene la forma a su altura.
function fitSpread(ctx, b, words, sz, lhK) {
  const so = shapeOf(b), lh = sz * lhK;
  let y0, H, span;
  if (so) {
    const { sh, dx, dy } = so;
    y0 = sh.y + dy; H = sh.rows.length * sh.step;
    span = (a0, a1) => {
      let L = -Infinity, R = Infinity;
      const a = Math.floor((a0 - dy - sh.y) / sh.step), z = Math.ceil((a1 - dy - sh.y) / sh.step);
      if (a < 0 || z >= sh.rows.length) return null;
      for (let k = a; k <= z; k++) {
        const r = sh.rows[k];
        if (!r) return null;
        L = Math.max(L, r[0]); R = Math.min(R, r[1]);
      }
      return R - L > 4 ? { l: L + dx, r: R + dx } : null;
    };
  } else {
    const [x, y, w, h] = b.box;
    y0 = y; H = h; span = (a0, a1) => (a0 >= y - 0.5 && a1 <= y + h + 0.5 ? { l: x, r: x + w } : null);
  }
  const maxN = Math.min(words.length, Math.floor(H / lh));
  if (maxN < 1) return null;
  const mw = new Map(), meas = (t) => { let v = mw.get(t); if (v === undefined) { v = ctx.measureText(t).width; mw.set(t, v); } return v; };
  const join = (i, j) => words.slice(i, j).join(" ");
  const W = words.length, free = textShapeMode(b) === "free" && so;
  const place = (n, lim) => {  // las palabras en exactamente n líneas, en orden, cada una dentro de su ancho
    const ok = Array.from({ length: n + 1 }, () => new Array(W + 1).fill(-1));
    ok[0][0] = 0;
    for (let i = 1; i <= n; i++) {
      const lw = lim[i - 1].r - lim[i - 1].l;
      for (let k = i; k <= W - (n - i); k++) {
        for (let j = k - 1; j >= i - 1; j--) {
          if (meas(join(j, k)) > lw) break;  // con más palabras la línea solo se alarga
          if (ok[i - 1][j] >= 0) { ok[i][k] = j; break; }
        }
      }
    }
    if (ok[n][W] < 0) return null;
    const cut = [W];
    for (let i = n; i > 0; i--) cut.unshift(ok[i][cut[0]]);
    return lim.map((v, i) => ({ t: join(cut[i], cut[i + 1]), l: v.l, r: v.r, y: v.y }));
  };
  for (let n = maxN; n >= 1; n--) {
    const stp = Math.max(2, lh / 3);
    for (let pitch = n > 1 ? H / n : lh; pitch >= lh - 0.01; pitch -= stp) {
      const freeH = H - n * pitch, mid = y0 + freeH / 2, tops = [mid];
      if (free) for (let d = stp; d <= freeH / 2 + 0.01; d += stp) tops.push(mid - d, mid + d);
      for (const top of tops) {
        const lim = [];
        for (let i = 0; i < n; i++) {
          const c = top + (i + 0.5) * pitch, v = span(c - lh / 2 + sz * 0.08, c + lh / 2 - sz * 0.08);
          if (!v) break;
          lim.push({ ...v, y: c });
        }
        if (lim.length < n) continue;
        const r = place(n, lim);
        if (r) return r;
      }
      if (n === 1) break;
    }
  }
  return null;
}

// «Varias zonas» dentro de un mismo globo (b.tzones: varios contornos, de 0 a 1 relativos a la caja): el texto
// llena la primera zona y sigue en la siguiente, con el mismo tamaño de letra en todas. Cada zona funciona como
// una «zona dibujada» propia. Con tantos párrafos (saltos de línea) como zonas, cada párrafo va a su zona.
function polyArea(P) {
  let a = 0;
  for (let i = 0; i < P.length; i++) { const [x1, y1] = P[i], [x2, y2] = P[(i + 1) % P.length]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}
function zoneBubbles(b) {
  const key = b.box.join(",") + "|" + JSON.stringify(b.tzones);
  if (b._zk === key) return b._zv;
  const [x, y, w, h] = b.box;
  b._zv = b.tzones.map((z) => {
    const P = z.map(([u, v]) => [x + u * w, y + v * h]);
    const xs = P.map((q) => q[0]), ys = P.map((q) => q[1]);
    const L = Math.min(...xs), T = Math.min(...ys), zw = Math.max(1, Math.max(...xs) - L), zh = Math.max(1, Math.max(...ys) - T);
    return { box: [L, T, zw, zh], shapeMode: "free", tpoly: P.map(([a, c]) => [(a - L) / zw, (c - T) / zh]), area: Math.max(1, polyArea(P)) };
  });
  b._zk = key;
  return b._zv;
}
function fitZones(ctx, b, words, sz, lhK, paras) {
  const zv = zoneBubbles(b);
  if (paras) {
    const out = [];
    for (let k = 0; k < zv.length; k++) {
      const lines = fitShape(ctx, zv[k], paras[k], sz, lhK);
      if (!lines) return null;
      out.push({ k, words: paras[k], lines });
    }
    return out;
  }
  const W = words.length, n = Math.min(zv.length, W), memo = new Map();
  const fit = (k, i, j) => {
    const key = k + "," + i + "," + j;
    if (!memo.has(key)) memo.set(key, j > i ? fitShape(ctx, zv[k], words.slice(i, j), sz, lhK) : null);
    return memo.get(key);
  };
  const chars = [0];
  for (const w of words) chars.push(chars[chars.length - 1] + w.length + 1);
  // cada zona recibe más o menos lo que le toca según su tamaño (la primera que entre, de la más pareja a la menos)
  const solve = (k, i) => {
    if (k === n - 1) { const lines = fit(k, i, W); return lines ? [{ k, words: words.slice(i, W), lines }] : null; }
    const remA = zv.slice(k, n).reduce((s, z) => s + z.area, 0), target = (chars[W] - chars[i]) * zv[k].area / remA;
    const js = [];
    for (let j = i + 1; j <= W - (n - 1 - k); j++) js.push(j);
    js.sort((a, c) => Math.abs(chars[a] - chars[i] - target) - Math.abs(chars[c] - chars[i] - target));
    for (const j of js) {
      const lines = fit(k, i, j);
      if (!lines) continue;
      const rest = solve(k + 1, j);
      if (rest) return [{ k, words: words.slice(i, j), lines }, ...rest];
    }
    return null;
  };
  return solve(0, 0);
}
function layoutZones(ctx, b, raw, lhK, setF) {
  setF(20);
  const probe = ctx.measureText("Mg").width;  // cambia cuando termina de cargar la fuente: así no queda un cálculo viejo
  const key = [raw, b.box.join(","), JSON.stringify(b.tzones), fontCss(b, 20), b.ls || 0, lhK, b.size || 0, !!b.spread, probe].join("|");
  if (b._zl && b._zl.key === key) return b._zl.res;
  const words = raw.replace(/\s+/g, " ").trim().split(" ");
  const paras0 = raw.split("\n").map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean);
  const paras = raw.includes("\n") && paras0.length === b.tzones.length ? paras0.map((t) => t.split(" ")) : null;
  const tryAt = (sz) => { setF(sz); return fitZones(ctx, b, words, sz, lhK, paras); };
  let best = null;
  if (b.size) { const r = tryAt(b.size); if (r) best = { size: b.size, r }; }
  else {
    const zv = zoneBubbles(b);
    let lo = 6, hi = Math.max(8, Math.min(140, Math.round(Math.max(...zv.map((z) => z.box[3])))));
    const top0 = hi;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, r = tryAt(mid);
      if (r) { best = { size: mid, r }; lo = mid + 1; } else hi = mid - 1;
    }
    if (best) for (let sz = best.size + 1; sz <= Math.min(top0, best.size + 8); sz++) { const r = tryAt(sz); if (r) best = { size: sz, r }; }
  }
  let res;
  if (!best) {  // no entra de ninguna forma: como un rectángulo normal
    const sz = b.size || 6;
    setF(sz);
    res = { size: sz, pos: fitRect(ctx, b, words, sz, true, lhK) || forcedLines(ctx, b, sz, lhK) };
  } else {
    setF(best.size);
    const zv = zoneBubbles(b), pos = [];
    for (const part of best.r) {
      const sp = b.spread && fitSpread(ctx, zv[part.k], part.words, best.size, lhK);
      pos.push(...(sp || part.lines));
    }
    res = { size: best.size, pos };
  }
  b._zl = { key, res };
  return res;
}

// ---------- texto con formato por partes (como Krita o Photoshop) ----------
// b.rich = {t: el texto al que corresponde, r: [[desde, hasta, estilo], …]}; estilo: b (negrita), i (cursiva),
// f (fuente), s (tamaño en px), c (color), o («none» o color del contorno). Si el texto cambió por otro lado
// (retraducir, pegar traducciones), b.rich.t ya no coincide y el formato no se usa.
function richRanges(b) { const R = b.rich; return R && R.t === (b.text || "") && R.r && R.r.length ? R.r : null; }
function richChars(b) {
  const n = (b.text || "").length, arr = new Array(n).fill(null), R = richRanges(b);
  if (R) for (const [a, z, st] of R) for (let i = Math.max(0, a); i < Math.min(n, z); i++) arr[i] = st;
  return arr;
}
function richPack(arr) {
  const out = [];
  for (let i = 0; i < arr.length;) {
    const st = arr[i], k = st ? JSON.stringify(st) : "";
    let j = i + 1;
    while (j < arr.length && (arr[j] ? JSON.stringify(arr[j]) : "") === k) j++;
    if (st && Object.keys(st).length) out.push([i, j, st]);
    i = j;
  }
  return out;
}
// el globo con el estilo de un pedazo encima (para la fuente, la negrita, la cursiva y el color)
function segStyle(b, st) {
  if (!st) return b;
  const m = Object.create(b);
  if (st.b !== undefined) m.bold = st.b;
  if (st.i !== undefined) m.italic = st.i;
  if (st.f) m.font = st.f;
  if (st.c) m.color = st.c;
  return m;
}
// Se arma con el mismo acomodo de siempre: cada palabra se cambia por una letra «ficha» y el medidor de ancho
// suma los anchos reales de sus pedazos (cada uno con su fuente y tamaño). Así sirven todas las formas
// (globo, elipse, zonas, repartir…) sin cambiarlas. Después las líneas con letras más grandes se separan.
function layoutRich(ctx, b) {
  // cuánto mide «Mg» en cada fuente usada: cambia cuando una fuente termina de cargar (así no queda un cálculo viejo)
  let probe = "";
  for (const st of [null, ...richRanges(b).map((q) => q[2])]) { ctx.font = fontCss(segStyle(b, st), 20); probe += ctx.measureText("Mg").width.toFixed(2) + ","; }
  const key = JSON.stringify(b, (k, v) => (k.startsWith("_") ? undefined : v)) + "|" + probe;
  if (b._rl && b._rl.key === key) return b._rl.res;
  const text = b.text || "", arr = richChars(b);
  const words = [];
  let vt = "";
  const re = /\S+|\s+/g;
  let m;
  while ((m = re.exec(text))) {
    if (/^\s/.test(m[0])) { vt += m[0]; continue; }
    const a = m.index, z = a + m[0].length, segs = [];
    for (let i = a; i < z;) { const st = arr[i]; let j = i + 1; while (j < z && arr[j] === st) j++; segs.push({ t: text.slice(i, j), st }); i = j; }
    words.push({ segs, sp: z < text.length ? arr[z] : arr[z - 1] });
    vt += String.fromCharCode(0xE000 + words.length - 1);
  }
  if (!words.length || words.length > 6000) return layoutPlain(ctx, b);
  const real = ctx, info = { sz: 20, font: real.font }, cache = new Map();
  const fontOf = (st, sz) => fontCss(segStyle(b, st), st && st.s ? st.s : sz);
  const wW = (k, sz) => {
    const kk = k + "|" + sz;
    let v = cache.get(kk);
    if (v === undefined) { v = 0; for (const sg of words[k].segs) { real.font = fontOf(sg.st, sz); v += real.measureText(sg.t).width; } cache.set(kk, v); }
    return v;
  };
  const spW = (k, sz) => {
    const kk = "s" + k + "|" + sz;
    let v = cache.get(kk);
    if (v === undefined) { real.font = fontOf(words[k].sp, sz); v = real.measureText(" ").width; cache.set(kk, v); }
    return v;
  };
  const width = (s) => {
    let w = 0, prev = 0;
    for (const ch of s) {
      const c = ch.charCodeAt(0) - 0xE000;
      if (c >= 0 && c < words.length) { w += wW(c, info.sz); prev = c; } else if (ch === " ") w += spW(prev, info.sz);
    }
    real.font = info.font;
    return { width: w };
  };
  const px = new Proxy(real, {
    get(t, k) { if (k === "measureText") return width; const v = t[k]; return typeof v === "function" ? v.bind(t) : v; },
    set(t, k, v) { t[k] = v; if (k === "font") { info.font = v; const mm = /(\d+(?:\.\d+)?)px/.exec(v); if (mm) info.sz = +mm[1]; } return true; },
  });
  const vb = Object.create(b);
  vb.text = vt; vb.rich = null;
  const L = layoutPlain(px, vb);
  if (!L) return null;
  const lhK = b.lh || 1.12;
  const pos = L.pos.map((ln) => {
    const segs = [];
    let prev = 0, w = 0, ms = L.size;
    for (const ch of ln.t) {
      const c = ch.charCodeAt(0) - 0xE000;
      if (c >= 0 && c < words.length) {
        for (const sg of words[c].segs) { segs.push(sg); if (sg.st && sg.st.s) ms = Math.max(ms, sg.st.s); }
        w += wW(c, L.size); prev = c;
      } else if (ch === " ") { segs.push({ t: " ", st: words[prev].sp }); w += spW(prev, L.size); }
    }
    return { t: segs.map((s) => s.t).join(""), l: ln.l, r: ln.r, y: ln.y, segs, w, ms };
  });
  // líneas con letras más grandes: más alto para esa línea (el bloque sigue centrado donde estaba)
  if (pos.some((q) => q.ms > L.size) && pos.length > 1) {
    const lh = L.size * lhK, top = pos[0].y - lh / 2, bot = pos[pos.length - 1].y + lh / 2, mid = (top + bot) / 2;
    const hs = pos.map((q) => q.ms * lhK), H = hs.reduce((a, c) => a + c, 0);
    let y = mid - H / 2;
    pos.forEach((q, i) => { q.y = y + hs[i] / 2; y += hs[i]; });
  }
  real.font = fontCss(b, L.size);
  const res = { size: L.size, pos, rich: true };
  b._rl = { key, res };
  return res;
}
function layoutText(ctx, b) {
  if (b.flow === "vertical") return layoutVertical(ctx, b);
  return richRanges(b) ? layoutRich(ctx, b) : layoutPlain(ctx, b);
}
// «Respetar mis renglones»: cada línea queda tal cual se escribió (no se parte ni se juntan palabras de otra
// línea; los espacios del comienzo sirven para correrla). Tamaño automático: el más grande en que entran todas.
function layoutKeepLines(ctx, b, raw, lhK) {
  const paras = raw.split("\n").map((t) => t.replace(/\s+$/, ""));
  const [x, y, w, h] = b.box;
  const make = (sz) => {
    ctx.font = fontCss(b, sz); setSpacing(ctx, b);
    const lh = sz * lhK, top = y + h / 2 - (paras.length * lh) / 2;
    return paras.map((t, i) => ({ t, l: x, r: x + w, y: top + i * lh + lh / 2 }));
  };
  if (b.size) return { size: b.size, pos: make(b.size) };
  let lo = 4, hi = Math.max(8, Math.min(Math.round(h / Math.max(1, paras.length * lhK)) + 2, 400)), best = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, pos = make(mid);
    if (paras.length * mid * lhK <= h + mid * 0.1 && pos.every((q) => ctx.measureText(q.t).width <= w + 0.5)) { best = { size: mid, pos }; lo = mid + 1; }
    else hi = mid - 1;
  }
  return best || { size: 4, pos: make(4) };
}
// Texto vertical (como el japonés): cada renglón es una columna, letra bajo letra; las columnas van de derecha a
// izquierda. «Alinear» acomoda cada columna arriba, al centro o abajo. Signos como … ー ( ) se giran.
const V_ROT = new Set([..."…‥ー—–-~～〜()（）[]［］「」『』【】〈〉《》<>＜＞:;：；=＝→←"]);
function layoutVertical(ctx, b) {
  const text = b.text || "";
  if (!text.trim()) return null;
  const arr = richChars(b), cols = [];
  let cur = [], i = 0;
  for (const ch of text) {
    if (ch === "\n") { cols.push(cur); cur = []; }
    else cur.push({ ch, st: arr[i] });
    i += ch.length;
  }
  cols.push(cur);
  const lhK = b.lh || 1.12, [x, y, w, h] = b.box, ls = b.ls || 0;
  const adv = (q, sz) => { const s0 = (q.st && q.st.s) || sz; return /\s/.test(q.ch) ? s0 * 0.5 : s0 + ls; };
  const colH = (c, sz) => Math.max(0, c.reduce((a, q) => a + adv(q, sz), 0) - (c.length ? ls : 0));
  const fits = (sz) => cols.length * sz * lhK <= w + 0.5 && cols.every((c) => colH(c, sz) <= h + 0.5);
  let sz = b.size;
  if (!sz) {
    let lo = 4, hi = Math.max(8, Math.min(Math.round(w / Math.max(1, cols.length * lhK)) + 2, 400));
    sz = 4;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (fits(mid)) { sz = mid; lo = mid + 1; } else hi = mid - 1; }
  }
  const colW = sz * lhK, right = x + w / 2 + (cols.length * colW) / 2, align = b.align || "center", cells = [];
  cols.forEach((c, k) => {
    const cx = right - colW * (k + 0.5), H = colH(c, sz);
    let cy = align === "left" ? y : align === "right" ? y + h - H : y + h / 2 - H / 2;
    for (const q of c) {
      const a = adv(q, sz), s0 = (q.st && q.st.s) || sz;
      if (!/\s/.test(q.ch)) cells.push({ ch: q.ch, st: q.st, x: cx, y: cy + s0 / 2, s: s0, rot: V_ROT.has(q.ch) });
      cy += a;
    }
  });
  return { size: sz, vert: true, cells, pos: cols.map((c) => ({ t: c.map((q) => q.ch).join("") })) };
}
function drawVertical(ctx, b, L, oc, o = {}) {
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  for (const pass of [0, 1]) {
    if (pass ? o.fill === false : o.stroke === false) continue;
    for (const c of L.cells) {
      const st = c.st || {};
      ctx.font = fontCss(segStyle(b, c.st), c.s);
      ctx.save();
      ctx.translate(c.x, c.y);
      if (c.rot) ctx.rotate(Math.PI / 2);
      if (!pass) {
        const col = o.sc || (st.o === "none" ? null : st.o || oc);
        if (col) { ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, c.s * (o.sw ?? b.outlineW ?? 0.2)); ctx.strokeText(c.ch, 0, 0); }
      } else { ctx.fillStyle = o.fc || st.c || b.color || "#000000"; ctx.fillText(c.ch, 0, 0); }
      ctx.restore();
    }
  }
}
const SHIFT_BELOW = 22, SHIFT_MAX = 0.2;
function layoutPlain(ctx, b) {
  const raw = b.text || "";
  if (!raw.trim()) return null;
  const lhK = b.lh || 1.12;
  if (b.flow === "lines") return layoutKeepLines(ctx, b, raw, lhK);
  if (textShapeMode(b) === "zones" && b.tzones && b.tzones.length >= 2) return layoutZones(ctx, b, raw, lhK, (sz) => { ctx.font = fontCss(b, sz); setSpacing(ctx, b); });
  const manualBreaks = raw.includes("\n");
  const text = raw.replace(/\s+/g, " ").trim();
  const words = text.split(" ");
  const setF = (sz) => { ctx.font = fontCss(b, sz); setSpacing(ctx, b); };
  const SH = manualBreaks ? null : shapeOf(b), useShape = !!SH;
  const spread = !!b.spread && !manualBreaks;
  if (b.size) {
    setF(b.size);
    const pos = manualBreaks ? forcedLines(ctx, b, b.size, lhK)
      : (spread && fitSpread(ctx, b, words, b.size, lhK)) || (useShape && fitShape(ctx, b, words, b.size, lhK)) || fitRect(ctx, b, words, b.size, true, lhK)
        || forcedLines(ctx, b, b.size, lhK);
    return { size: b.size, pos };
  }
  if (manualBreaks) {
    // tamaño automático: el más grande en que entran todas las líneas a lo ancho y a lo alto
    let lo = 6, hi = Math.max(8, Math.min(Math.round(b.box[3]), 140)), best = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      setF(mid);
      const pos = forcedLines(ctx, b, mid, lhK);
      const fits = pos.length * mid * lhK <= b.box[3] + mid * 0.1
        && pos.every((p) => ctx.measureText(p.t).width <= b.box[2] + 0.5)
        && pos.length === raw.split("\n").filter((x) => x.trim()).length;
      if (fits) { best = { size: mid, pos }; lo = mid + 1; } else hi = mid - 1;
    }
    if (!best) { setF(6); best = { size: 6, pos: forcedLines(ctx, b, 6, lhK) }; }
    return best;
  }
  const attempts = useShape ? [(sz) => fitShape(ctx, b, words, sz, lhK), (sz) => fitRect(ctx, b, words, sz, false, lhK)]
      : [(sz) => fitRect(ctx, b, words, sz, false, lhK), (sz) => fitRect(ctx, b, words, sz, true, lhK)];
  const H = useShape ? SH.sh.rows.length * SH.sh.step : b.box[3];
  let best = null;
  for (const fit of attempts) {
    let lo = 6, hi = Math.max(8, Math.min(Math.round(H), 140));
    const top0 = hi;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      setF(mid);
      const pos = fit(mid);
      if (pos) { if (!best || mid > best.size) best = { size: mid, pos }; lo = mid + 1; } else hi = mid - 1;
    }
    if (best && useShape && textShapeMode(b) === "free") {  // en una zona dibujada, que un tamaño no entre no garantiza que uno mayor tampoco
      for (let sz = best.size + 1; sz <= Math.min(top0, best.size + 8); sz++) {
        setF(sz);
        const pos = fit(sz);
        if (pos) best = { size: sz, pos };
      }
    }
    if (best && best.size >= 11) break;
  }
  // Globo cortado: centrado, la letra queda chica (menos de SHIFT_BELOW px en una página de 850). Se prueba correr
  // el bloque de texto hasta un SHIFT_MAX del alto hacia la parte ancha del globo y se queda con lo que dé letra
  // más grande. Probado con 22 capítulos corregidos a mano: los textos de menos de 18 px bajan de 122 a 80 y el
  // tamaño queda más cerca del que se pone a mano (sin tocar los textos que ya salían bien).
  if (useShape && best && textShapeMode(b) !== "free" && best.size < SHIFT_BELOW * pageScale(b)) {
    let lo = best.size + 1, hi = Math.max(8, Math.min(Math.round(H), 140)), moved = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      setF(mid);
      const pos = fitShape(ctx, b, words, mid, lhK, SHIFT_MAX);
      if (pos) { moved = { size: mid, pos }; lo = mid + 1; } else hi = mid - 1;
    }
    if (moved) best = moved;
  }
  if (!best) { setF(6); best = { size: 6, pos: fitRect(ctx, b, words, 6, true, lhK) || forcedLines(ctx, b, 6, lhK) }; }
  if (spread) { setF(best.size); const sp = fitSpread(ctx, b, words, best.size, lhK); if (sp) best.pos = sp; }
  return best;
}

function isDark(hex) {
  const n = parseInt((hex || "#000000").slice(1), 16);
  return ((n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) < 128;
}
function outlineColor(b) {
  const o = b.outline || "auto";
  if (o === "none") return null;
  if (o === "white") return "#ffffff";
  if (o === "black") return "#000000";
  if (o === "custom") return b.outlineColor || "#ffffff";
  return b.mode === "none" || b.kind === "sfx" || b.kind === "background" ? (isDark(b.color) ? "#ffffff" : "#000000") : null;
}

function withRotation(ctx, b, fn) {
  const rot = (b.rot || 0) * Math.PI / 180;
  ctx.save();
  if (rot) {
    const [x, y, w, h] = b.box;
    ctx.translate(x + w / 2, y + h / 2);
    ctx.rotate(rot);
    ctx.translate(-(x + w / 2), -(y + h / 2));
  }
  try { fn(); } finally { ctx.restore(); }
}

// Máscara del texto (b.tmask: una imagen del tamaño de la caja; lo pintado oculta el texto ahí, sin tocar la
// imagen). El texto se dibuja aparte, se le quita lo enmascarado y se pega encima. Mientras se edita la máscara
// (teGhost), lo oculto se ve apenas, para saber dónde se pintó.
let maskTmp = null, maskTmp2 = null;
// zona que cubre la máscara: la caja más un margen (tmask.pad, en px de la página) para el contorno de las letras
// y lo que se salga de la caja
function maskRect(b) {
  const p = (b.tmask && b.tmask.pad) || 0, [x, y, w, h] = b.box;
  return [x - p, y - p, w + 2 * p, h + 2 * p];
}
function drawText(ctx, b) {
  const m = b.tmask;
  if (!m || !m.url) return drawTextRaw(ctx, b);
  const mi = imgNow(m.url);
  if (!mi) { loadImg(m.url).then(() => onImageLoaded()).catch(() => {}); return false; }
  const cw = ctx.canvas.width, chh = ctx.canvas.height, T = ctx.getTransform();
  const need = (c) => { if (!c || c.width !== cw || c.height !== chh) c = mkCanvas(cw, chh); return c; };
  maskTmp = need(maskTmp);
  const g = maskTmp.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cw, chh);
  g.setTransform(T);
  drawTextRaw(g, b);
  const ghost = typeof teGhost !== "undefined" && teGhost === b;
  if (ghost) {  // lo que queda oculto, para verlo tenue
    maskTmp2 = need(maskTmp2);
    const g2 = maskTmp2.getContext("2d");
    g2.setTransform(1, 0, 0, 1, 0, 0); g2.globalCompositeOperation = "copy"; g2.drawImage(maskTmp, 0, 0);
    g2.setTransform(T); g2.globalCompositeOperation = "destination-in";
    withRotation(g2, b, () => g2.drawImage(mi, ...maskRect(b)));
    g2.globalCompositeOperation = "source-over";
  }
  g.globalCompositeOperation = "destination-out";
  withRotation(g, b, () => g.drawImage(mi, ...maskRect(b)));
  g.globalCompositeOperation = "source-over";
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(maskTmp, 0, 0);
  if (ghost) { ctx.globalAlpha = 0.28; ctx.drawImage(maskTmp2, 0, 0); }
  ctx.restore();
}
// marca de agua: una caja con imagen (b.img: {url, w, h, crop: [x0, y0, x1, y1] de 0 a 1}). Va encima de todo
function drawMark(ctx, b) {
  const im = imgNow(b.img.url);
  if (!im) { loadImg(b.img.url).then(() => onImageLoaded()).catch(() => {}); return false; }
  const [c0, c1, c2, c3] = b.img.crop || [0, 0, 1, 1], W = im.naturalWidth || im.width, H = im.naturalHeight || im.height;
  withRotation(ctx, b, () => {
    ctx.globalAlpha *= (b.opacity ?? 100) / 100;
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    ctx.drawImage(im, c0 * W, c1 * H, Math.max(1, (c2 - c0) * W), Math.max(1, (c3 - c1) * H), ...b.box);
  });
}
function drawTextRaw(ctx, b) {
  if (b.img) return drawMark(ctx, b);
  const L = layoutText(ctx, b);
  if (!L) return;
  b._auto = L.size;
  if (hasFx(b)) return drawTextFx(ctx, b, L);
  withRotation(ctx, b, () => {
    ctx.globalAlpha = (b.opacity ?? 100) / 100;
    paintText(ctx, b, L);
  });
}
// pinta el texto ya armado. o: { stroke, fill } (false = no), sc / fc: color forzado del contorno / relleno,
// sw: grosor del contorno (fracción del tamaño de letra)
function paintText(ctx, b, L, o = {}) {
  ctx.font = fontCss(b, L.size);
  setSpacing(ctx, b);
  const align = b.align || "center";
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  const oc = outlineColor(b);
  ctx.lineJoin = "round";
  ctx.miterLimit = 2;
  if (fxGlyphs(b)) return drawGlyphs(ctx, b, L, oc, o);
  if (L.vert) return drawVertical(ctx, b, L, oc, o);
  if (L.rich) return drawRichLines(ctx, b, L, align, oc, o);
  const sc = o.sc || oc;
  for (const ln of L.pos) {
    const x = align === "left" ? ln.l : align === "right" ? ln.r : (ln.l + ln.r) / 2;
    if (sc && o.stroke !== false) {
      ctx.strokeStyle = sc;
      ctx.lineWidth = Math.max(1, L.size * (o.sw ?? b.outlineW ?? 0.2));
      ctx.strokeText(ln.t, x, ln.y);
    }
    if (o.fill !== false) {
      ctx.fillStyle = o.fc || b.color || "#000000";
      ctx.fillText(ln.t, x, ln.y);
    }
  }
}

// ---------- efectos del texto: degradado, sombra / eco, resplandor, contorno exterior y granulado ----------
// b.fx = { grad, shadow, glow, out2, grain }; cada uno con on: true y sus valores. Las medidas van en fracción
// del tamaño de letra (así un estilo sirve igual para un texto grande o uno chico).
// El texto se dibuja aparte (relleno → contornos → sombra y resplandor) y el resultado queda en memoria mientras
// no cambie nada: el editor no lo recalcula en cada cuadro.
const FX_DEF = {
  shake: { amount: 0.06, rot: 8, seed: 1 },
  arc: { bend: 0.35 },
  wave: { amp: 0.15, len: 3, follow: true },
  grad: { colors: ["#f6e27a", "#b8860b"], angle: 90 },
  shadow: { copies: 2, dx: 0.06, dy: 0.05, color: "#7a7a7a", alpha: 0.8, blur: 0 },
  glow: { color: "#ffe58a", size: 0.3, strength: 2 },
  out2: { color: "#ffffff", w: 0.12 },
  grain: { amount: 0.35, size: 2, mode: "mix" },
};
const fxOn = (b, k) => !!(b.fx && b.fx[k] && b.fx[k].on);
const fxVal = (b, k) => ({ ...FX_DEF[k], ...((b.fx && b.fx[k]) || {}) });
function hasFx(b) { return !!b.fx && Object.keys(FX_DEF).some((k) => fxOn(b, k)); }
const FX_CACHE = new WeakMap();
let FX_GEN = 0;  // sube cuando terminan de cargar fuentes: lo guardado en memoria se vuelve a dibujar
if (typeof document !== "undefined" && document.fonts && document.fonts.addEventListener)
  document.fonts.addEventListener("loadingdone", () => { FX_GEN++; });
function fxPad(b, sz) {
  let p = sz * ((b.outlineW ?? 0.2) / 2 + 0.6);
  if (fxOn(b, "out2")) p += sz * fxVal(b, "out2").w;
  if (fxOn(b, "glow")) p += sz * fxVal(b, "glow").size * 2;
  if (fxOn(b, "shadow")) {
    const v = fxVal(b, "shadow");
    p += sz * (Math.max(Math.abs(v.dx), Math.abs(v.dy)) * v.copies + v.blur * 2);
  }
  if (fxOn(b, "shake")) p += sz * (fxVal(b, "shake").amount + 0.3);
  if (fxOn(b, "wave")) p += sz * fxVal(b, "wave").amp;
  if (fxOn(b, "arc")) p += Math.abs(fxVal(b, "arc").bend) * Math.max(b.box[2], b.box[3]) * 0.5 + sz * 0.4;
  return Math.ceil(p);
}

// ---------- temblor, curva y onda: el texto se dibuja letra por letra ----------
// Cada letra se coloca donde iría normalmente y después se mueve y gira:
//   temblor: un poco al azar (siempre el mismo azar para el mismo texto; «Otra variación» cambia la semilla)
//   curva: sobre un arco (bend > 0: las puntas bajan, como un puente; < 0: suben)
//   onda: sube y baja como una ola (amp: altura, len: largo de cada ola, en tamaños de letra)
// Con texto vertical solo se aplica el temblor.
function fxGlyphs(b) { return fxOn(b, "shake") || fxOn(b, "arc") || fxOn(b, "wave"); }
function glyphRand(seed, i, k) {  // número fijo entre -1 y 1 para la letra i
  let h = (seed * 374761393 + i * 668265263 + k * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (((h ^ (h >>> 16)) >>> 0) / 4294967295) * 2 - 1;
}
function glyphCells(ctx, b, L) {
  const out = [];
  if (L.vert) {
    for (const c of L.cells) out.push({ ch: c.ch, st: c.st, s: c.s, cx: c.x, cy: c.y, ang: c.rot ? Math.PI / 2 : 0, vert: true });
    return out;
  }
  const align = b.align || "center", ls = b.ls || 0;
  const place = (ln, segs) => {
    let lineW = 0;
    for (const sg of segs) { ctx.font = fontCss(segStyle(b, sg.st), (sg.st && sg.st.s) || L.size); setSpacing(ctx, b); lineW += ctx.measureText(sg.t).width; }
    let x = align === "left" ? ln.l : align === "right" ? ln.r - lineW : (ln.l + ln.r) / 2 - lineW / 2;
    for (const sg of segs) {
      const sz = (sg.st && sg.st.s) || L.size;
      ctx.font = fontCss(segStyle(b, sg.st), sz); setSpacing(ctx, b);
      const chars = [...sg.t];
      let pre = 0;
      for (let i = 0; i < chars.length; i++) {
        const nxt = ctx.measureText(chars.slice(0, i + 1).join("")).width;
        const cw = nxt - pre;
        if (chars[i].trim()) out.push({ ch: chars[i], st: sg.st, s: sz, cx: x + pre + Math.max(0, cw - ls) / 2, cy: ln.y, ang: 0 });
        pre = nxt;
      }
      x += pre;
    }
  };
  for (const ln of L.pos) place(ln, ln.segs || [{ t: ln.t, st: null }]);
  return out;
}
function deformCells(b, L, cells) {
  const sz = L.size;
  if (!cells.length) return cells;
  if (fxOn(b, "arc") && !cells[0].vert) {
    const k = Math.max(-1, Math.min(1, fxVal(b, "arc").bend));
    if (Math.abs(k) > 0.001) {
      let x0 = Infinity, x1 = -Infinity;
      for (const c of cells) { x0 = Math.min(x0, c.cx); x1 = Math.max(x1, c.cx); }
      const cx = (x0 + x1) / 2, half = Math.max(1, (x1 - x0) / 2);
      const sweep = Math.abs(k) * Math.PI * 0.9, R = half / Math.sin(sweep / 2), sg = Math.sign(k);
      const lift = R * (1 - Math.cos(sweep / 2)) / 2;  // el conjunto sigue centrado en la caja
      for (const c of cells) {
        const phi = (c.cx - cx) / R;
        c.cx = cx + R * Math.sin(phi);
        c.cy += sg * (R * (1 - Math.cos(phi)) - lift);
        c.ang += sg * phi;
      }
    }
  }
  if (fxOn(b, "wave") && !cells[0].vert) {
    const v = fxVal(b, "wave"), A = v.amp * sz, len = Math.max(0.3, v.len) * sz;
    for (const c of cells) {
      const t = (2 * Math.PI * c.cx) / len;
      c.cy += A * Math.sin(t);
      if (v.follow) c.ang += Math.atan(A * (2 * Math.PI / len) * Math.cos(t));
    }
  }
  if (fxOn(b, "shake")) {
    const v = fxVal(b, "shake"), seed = v.seed || 1;
    cells.forEach((c, i) => {
      c.cx += glyphRand(seed, i, 1) * v.amount * c.s;
      c.cy += glyphRand(seed, i, 2) * v.amount * c.s;
      c.ang += glyphRand(seed, i, 3) * (v.rot || 0) * Math.PI / 180;
    });
  }
  return cells;
}
function drawGlyphs(ctx, b, L, oc, o = {}) {
  const cells = deformCells(b, L, glyphCells(ctx, b, L));
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";
  for (const pass of [0, 1]) {
    if (pass ? o.fill === false : o.stroke === false) continue;
    for (const c of cells) {
      const st = c.st || {};
      ctx.font = fontCss(segStyle(b, c.st), c.s);
      ctx.save();
      ctx.translate(c.cx, c.cy);
      if (c.ang) ctx.rotate(c.ang);
      if (!pass) {
        const col = o.sc || (st.o === "none" ? null : st.o || oc);
        if (col) { ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, c.s * (o.sw ?? b.outlineW ?? 0.2)); ctx.strokeText(c.ch, 0, 0); }
      } else { ctx.fillStyle = o.fc || st.c || b.color || "#000000"; ctx.fillText(c.ch, 0, 0); }
      ctx.restore();
    }
  }
}
function textBounds(L) {  // rectángulo de las letras (para el degradado)
  if (L.cells && L.cells.length) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of L.cells) { x0 = Math.min(x0, c.x - c.s / 2); x1 = Math.max(x1, c.x + c.s / 2); y0 = Math.min(y0, c.y - c.s / 2); y1 = Math.max(y1, c.y + c.s / 2); }
    return [x0, y0, x1 - x0, y1 - y0];
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ln of L.pos || []) {
    const ms = ln.ms || L.size;
    x0 = Math.min(x0, ln.l); x1 = Math.max(x1, ln.r); y0 = Math.min(y0, ln.y - ms * 0.55); y1 = Math.max(y1, ln.y + ms * 0.55);
  }
  return Number.isFinite(x0) ? [x0, y0, x1 - x0, y1 - y0] : [0, 0, 1, 1];
}
const GRAIN = new Map();
function grainTile(cell, mode) {  // ruido fijo (siempre el mismo dibujo), en celdas de «cell» píxeles
  const key = cell + mode;
  if (GRAIN.has(key)) return GRAIN.get(key);
  const n = 48, cv = mkCanvas(n * cell, n * cell), g = cv.getContext("2d");
  let seed = 1234567;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const r = rnd(), a = Math.abs(r - 0.5) * 2;
    const light = mode === "light" || (mode === "mix" && r > 0.5);
    g.fillStyle = light ? `rgba(255,255,255,${a.toFixed(3)})` : `rgba(0,0,0,${a.toFixed(3)})`;
    g.fillRect(x * cell, y * cell, cell, cell);
  }
  if (GRAIN.size > 24) GRAIN.clear();
  GRAIN.set(key, cv);
  return cv;
}
function drawTextFx(ctx, b, L) {
  const T = ctx.getTransform();
  const pad = fxPad(b, L.size), [x, y, w, h] = b.box;
  const rx = x - pad, ry = y - pad, rw = w + 2 * pad, rh = h + 2 * pad;
  const s = Math.max(0.05, Math.min(Math.hypot(T.a, T.b) || 1, 4, 4096 / rw, 4096 / rh));
  const key = JSON.stringify([b.fx, b.text, b.rich, b.box, L.size, b.font, b.color, b.outline, b.outlineColor, b.outlineW,
    b.bold, b.italic, b.align, b.ls, b.lh, b.flow, b.kind, b.mode, Math.round(s * 50), FX_GEN]);
  let c = FX_CACHE.get(b);
  if (!c || c.key !== key) { c = { key, cv: renderFx(b, L, rx, ry, rw, rh, s) }; FX_CACHE.set(b, c); }
  withRotation(ctx, b, () => {
    ctx.globalAlpha = (b.opacity ?? 100) / 100;
    ctx.drawImage(c.cv, rx, ry, rw, rh);
  });
}
function renderFx(b, L, rx, ry, rw, rh, s) {
  const W = Math.max(1, Math.ceil(rw * s)), H = Math.max(1, Math.ceil(rh * s)), sz = L.size;
  const layer = (page = true) => {
    const cv = mkCanvas(W, H), g = cv.getContext("2d");
    if (page) g.setTransform(s, 0, 0, s, -rx * s, -ry * s);  // coordenadas de la página
    return [cv, g];
  };
  // 1) relleno (con degradado y granulado)
  const [fill, fg] = layer();
  paintText(fg, b, L, { stroke: false });
  if (fxOn(b, "grad")) {
    const v = fxVal(b, "grad"), cols = (v.colors || []).filter(Boolean);
    if (cols.length) {
      const [bx, by, bw, bh] = textBounds(L), a = (v.angle || 0) * Math.PI / 180;
      const cx = bx + bw / 2, cy = by + bh / 2, half = (Math.abs(Math.cos(a)) * bw + Math.abs(Math.sin(a)) * bh) / 2 || 1;
      const gr = fg.createLinearGradient(cx - Math.cos(a) * half, cy - Math.sin(a) * half, cx + Math.cos(a) * half, cy + Math.sin(a) * half);
      cols.forEach((col, i) => gr.addColorStop(cols.length === 1 ? 0 : i / (cols.length - 1), col));
      fg.globalCompositeOperation = "source-in"; fg.fillStyle = gr; fg.fillRect(rx, ry, rw, rh);
      fg.globalCompositeOperation = "source-over";
    }
  }
  if (fxOn(b, "grain")) {
    const v = fxVal(b, "grain");
    const tile = grainTile(Math.max(1, Math.round(v.size * s)), v.mode || "mix");
    fg.save(); fg.setTransform(1, 0, 0, 1, 0, 0);
    fg.globalCompositeOperation = "source-atop"; fg.globalAlpha = Math.max(0, Math.min(1, v.amount));
    fg.fillStyle = fg.createPattern(tile, "repeat"); fg.fillRect(0, 0, W, H);
    fg.restore();
  }
  // 2) la forma completa: contorno exterior, contorno y encima el relleno
  const [sil, sg] = layer();
  const oc = outlineColor(b), ow = oc ? (b.outlineW ?? 0.2) : 0;
  if (fxOn(b, "out2")) {
    const v = fxVal(b, "out2");
    paintText(sg, b, L, { sc: v.color, fc: v.color, sw: ow + 2 * v.w });
  }
  if (oc) paintText(sg, b, L, { fill: false });
  sg.setTransform(1, 0, 0, 1, 0, 0); sg.drawImage(fill, 0, 0);
  // 3) resultado: sombra / eco y resplandor detrás
  const [out, og] = layer(false);
  const tinted = (color) => {
    const [tc, tg] = layer(false);
    tg.drawImage(sil, 0, 0); tg.globalCompositeOperation = "source-in"; tg.fillStyle = color; tg.fillRect(0, 0, W, H);
    return tc;
  };
  // difuminado con la sombra del canvas (funciona en todos los navegadores): se dibuja fuera y solo cae la sombra
  const soft = (img, dx, dy, blur, color, alpha) => {
    og.save(); og.globalAlpha = alpha;
    if (blur < 0.5) og.drawImage(img, dx, dy);
    else {
      og.shadowColor = color; og.shadowBlur = blur; og.shadowOffsetX = W * 3; og.shadowOffsetY = 0;
      og.drawImage(img, dx - W * 3, dy);
    }
    og.restore();
  };
  if (fxOn(b, "shadow")) {
    const v = fxVal(b, "shadow"), n = Math.max(1, Math.min(8, Math.round(v.copies))), img = tinted(v.color);
    for (let i = n; i >= 1; i--) soft(img, v.dx * sz * s * i, v.dy * sz * s * i, v.blur * sz * s, v.color, v.alpha * (1 - ((i - 1) / n) * 0.55));
  }
  if (fxOn(b, "glow")) {
    const v = fxVal(b, "glow"), img = tinted(v.color);
    for (let k = 0; k < Math.max(1, Math.min(4, Math.round(v.strength))); k++) soft(img, 0, 0, v.size * sz * s, v.color, 1);
  }
  og.drawImage(sil, 0, 0);
  return out;
}

// cada pedazo con su fuente, tamaño, color y contorno; primero todos los contornos de la línea y encima los rellenos
function drawRichLines(ctx, b, L, align, oc, o = {}) {
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const fontOf = (st) => fontCss(segStyle(b, st), st && st.s ? st.s : L.size);
  for (const ln of L.pos) {
    // misma altura que «middle» en el texto normal: la línea base queda a media altura de la letra más grande
    ctx.font = fontCss(b, ln.ms);
    const mt = ctx.measureText("Hg");
    const by = ln.y + (mt.fontBoundingBoxAscent !== undefined ? (mt.fontBoundingBoxAscent - mt.fontBoundingBoxDescent) / 2 : ln.ms * 0.34);
    const x0 = align === "left" ? ln.l : align === "right" ? ln.r - ln.w : (ln.l + ln.r) / 2 - ln.w / 2;
    for (const pass of [0, 1]) {
      if (pass ? o.fill === false : o.stroke === false) continue;
      let x = x0;
      for (const sg of ln.segs) {
        const st = sg.st || {}, sz = st.s || L.size;
        ctx.font = fontOf(sg.st);
        const w = ctx.measureText(sg.t).width;
        if (sg.t.trim()) {
          if (!pass) {
            const c = o.sc || (st.o === "none" ? null : st.o || oc);
            if (c) { ctx.strokeStyle = c; ctx.lineWidth = Math.max(1, sz * (o.sw ?? b.outlineW ?? 0.2)); ctx.strokeText(sg.t, x, by); }
          } else { ctx.fillStyle = o.fc || st.c || b.color || "#000000"; ctx.fillText(sg.t, x, by); }
        }
        x += w;
      }
    }
  }
}

// ---------- trazos ----------
function strokePath(ctx, s) {
  ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.lineWidth = s.size;
  ctx.beginPath();
  const p = s.pts;
  ctx.moveTo(p[0][0], p[0][1]);
  if (p.length === 1) ctx.lineTo(p[0][0] + 0.01, p[0][1]);
  for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0], p[i][1]);
}

const tmpCanvas = document.createElement("canvas");
// ---------- simetría: reflejo de trazos (antes era el complemento «Simetría del lienzo») ----------
// Cada trazo guarda sus ejes al crearse (s.craftSymmetry): mover o apagar un eje nunca cambia los trazos ya
// hechos. Se dibuja el mismo trazo reflejado, así también se reflejan las puntas asimétricas y la dispersión.
function strokeSym(s) {
  const m = s && s.craftSymmetry;
  return m && m.version === 1 && Number.isFinite(m.x) && Number.isFinite(m.y) ? m : null;
}
function symTransforms(sym) {
  const out = [[1, 1]];
  if (sym && sym.horizontal) out.push([-1, 1]);
  if (sym && sym.vertical) out.push([1, -1]);
  if (sym && sym.horizontal && sym.vertical) out.push([-1, -1]);
  return out;
}
function drawStroke(ctx, s, base, page) {
  const sym = strokeSym(s);
  if (!sym || (s.type !== "brush" && s.type !== "restore")) return drawStrokeOne(ctx, s, base, page);
  let ready = true;
  for (const [fx, fy] of symTransforms(sym)) {
    if (s.type === "restore") {  // Restaurar copia el ORIGINAL en el lugar reflejado (no refleja la imagen)
      const copy = fx === 1 && fy === 1 ? s
        : { ...s, pts: s.pts.map(([x, y, ...rest]) => [fx === 1 ? x : 2 * sym.x - x, fy === 1 ? y : 2 * sym.y - y, ...rest]) };
      ready = drawStrokeOne(ctx, copy, base, page) !== false && ready;
    } else {
      ctx.save();
      try {
        ctx.translate(fx === -1 ? 2 * sym.x : 0, fy === -1 ? 2 * sym.y : 0);
        ctx.scale(fx, fy);
        ready = drawStrokeOne(ctx, s, base, page) !== false && ready;
      } finally { ctx.restore(); }
    }
  }
  return ready;
}
function drawStrokeOne(ctx, s, base, page) {
  if (s.type === "patch") {  // resultado de "Borrar IA"
    const im = imgNow(s.url);
    if (im) ctx.drawImage(im, s.x, s.y, s.w, s.h);
    else loadImg(s.url).then(() => onImageLoaded()).catch(() => {});
    return;
  }
  if (!s.pts || !s.pts.length) return;
  if (s.type === "magic") {  // vista previa mientras la IA trabaja
    ctx.save(); ctx.globalAlpha = 0.45; ctx.strokeStyle = "#f25c4c"; strokePath(ctx, s); ctx.stroke(); ctx.restore();
    return;
  }
  if (s.type === "brush" && s.engine === 2) return drawBrushStroke(ctx, s, page);
  if (s.type === "brush") {
    ctx.save(); ctx.globalAlpha *= s.alpha ?? 1; ctx.strokeStyle = s.color; strokePath(ctx, s); ctx.stroke(); ctx.restore();
  } else if (s.type === "restore") {
    if (tmpCanvas.width !== page.w || tmpCanvas.height !== page.h) { tmpCanvas.width = page.w; tmpCanvas.height = page.h; }
    const t = tmpCanvas.getContext("2d");
    t.globalCompositeOperation = "source-over";
    t.clearRect(0, 0, page.w, page.h);
    t.strokeStyle = "#000"; strokePath(t, s); t.stroke();
    t.globalCompositeOperation = "source-in";
    t.drawImage(base, 0, 0, page.w, page.h);
    t.globalCompositeOperation = "source-over";
    ctx.drawImage(tmpCanvas, 0, 0);
  }
  return true;
}

function drawBox(ctx, b) {
  if (b.img) return drawText(ctx, b);  // marca de agua (drawText le aplica la máscara, si tiene)
  withRotation(ctx, b, () => {
    ctx.fillStyle = b.bg || "#ffffff";
    const [x, y, w, h] = b.box, p = b.boxPad ?? 6;
    ctx.beginPath();
    const rr = b.boxRadius ?? 8;
    if (ctx.roundRect) ctx.roundRect(x - p, y - p, w + 2 * p, h + 2 * p, rr); else ctx.rect(x - p, y - p, w + 2 * p, h + 2 * p);
    ctx.fill();
  });
}

// pintar dentro de una selección (Krita): lo que cambió el trazo queda solo donde marca la máscara.
// g ya tiene el resultado en el rectángulo; before (con su esquina en bx, by) tiene cómo estaba antes.
// resultado = después × máscara + antes × (1 − máscara), sumados ("lighter") para que el borde suave no deje marcas
// (si el trazo vino de un deshacer o de guardar, la máscara ya no es un lienzo: se pinta sin límite)
const hasClip = (s) => !!(s._clip && s._clip.getContext);
let clipTmp = null;
function clipMix(g, mask, x, y, w, h, before, bx = 0, by = 0) {
  x = Math.max(0, Math.floor(x)); y = Math.max(0, Math.floor(y));
  w = Math.min(g.canvas.width, Math.ceil(x + w)) - x; h = Math.min(g.canvas.height, Math.ceil(y + h)) - y;
  if (w <= 0 || h <= 0) return;
  if (!clipTmp || clipTmp.width < w || clipTmp.height < h) clipTmp = newCanvas(Math.max(w, clipTmp ? clipTmp.width : 0), Math.max(h, clipTmp ? clipTmp.height : 0));
  const t = clipTmp.getContext("2d");
  t.save(); t.setTransform(1, 0, 0, 1, 0, 0);
  t.globalCompositeOperation = "copy"; t.drawImage(g.canvas, x, y, w, h, 0, 0, w, h);
  t.globalCompositeOperation = "destination-in"; t.drawImage(mask, x, y, w, h, 0, 0, w, h);
  t.restore();
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.globalAlpha = 1;
  g.globalCompositeOperation = "copy"; g.drawImage(before, x - bx, y - by, w, h, x, y, w, h);
  g.globalCompositeOperation = "destination-out"; g.drawImage(mask, x, y, w, h, x, y, w, h);
  g.globalCompositeOperation = "lighter"; g.drawImage(clipTmp, 0, 0, w, h, x, y, w, h);
  g.restore();
}
// copia de un rectángulo de un lienzo (para tener el «antes» de clipMix)
function clipGrab(c, r) {
  const x = Math.max(0, Math.floor(r[0])), y = Math.max(0, Math.floor(r[1]));
  const w = Math.min(c.width, Math.ceil(r[0] + r[2])) - x, h = Math.min(c.height, Math.ceil(r[1] + r[3])) - y;
  if (w <= 0 || h <= 0) return null;
  const k = newCanvas(w, h);
  k.getContext("2d").drawImage(c, x, y, w, h, 0, 0, w, h);
  return { c: k, x, y, w, h };
}
let clipPre = null;
const layerCanvas = document.createElement("canvas");
function drawPaintLayer(ctx, page, layer, base) {
  const strokes = page.state.strokes.filter((s) => s.layer === layer.id);
  const op = (layer.opacity ?? 100) / 100 * grpAlpha(page.state, layer);
  let ok = true;
  if (isRaster(layer)) {  // capa de píxeles: sus píxeles y, encima, lo que se está pintando (el borrador borra los píxeles)
    const ras = smLive(page, layer) || rasterCanvas(page, layer);  // mientras se mezcla: el resultado de la mezcla
    // el borrador y los modos de mezcla (multiplicar, «parallel»…) actúan sobre los píxeles de esta capa: lienzo aparte
    const erase = strokes.some((s) => (s.engine === 2 && s.b && (s.b.erase || s.b.blend)) || hasClip(s));
    if (op >= 1 && !erase) {  // lo común: los píxeles y encima lo que se está pintando, sin lienzo aparte
      if (ras) ctx.drawImage(ras, 0, 0);
      for (const s of strokes) ok = drawStroke(ctx, s, base, page) !== false && ok;
      return ok && !!ras;
    }
    if (layerCanvas.width !== page.w || layerCanvas.height !== page.h) { layerCanvas.width = page.w; layerCanvas.height = page.h; }
    const lc = layerCanvas.getContext("2d");
    lc.clearRect(0, 0, page.w, page.h);
    if (ras) lc.drawImage(ras, 0, 0);
    for (const s of strokes) {
      if (hasClip(s)) {  // trazo dentro de una selección: lo de antes se guarda para devolverlo fuera de la máscara
        if (!clipPre || clipPre.width !== page.w || clipPre.height !== page.h) clipPre = newCanvas(page.w, page.h);
        const pg = clipPre.getContext("2d");
        pg.clearRect(0, 0, page.w, page.h); pg.drawImage(layerCanvas, 0, 0);
        ok = drawStroke(lc, s, base, page) !== false && ok;
        clipMix(lc, s._clip, 0, 0, page.w, page.h, clipPre);
      } else ok = drawStroke(lc, s, base, page) !== false && ok;
    }
    ctx.save(); ctx.globalAlpha = op; ctx.drawImage(layerCanvas, 0, 0); ctx.restore();
    return ok && !!ras;
  }
  if (!strokes.length) return true;
  // el borrador del pincel solo borra la pintura de su capa: la capa se arma en un lienzo aparte
  const erases = strokes.some((s) => s.engine === 2 && s.b && (s.b.erase || s.b.blend));  // también los modos de mezcla
  if (op >= 1 && !erases) { for (const s of strokes) ok = drawStroke(ctx, s, base, page) !== false && ok; return ok; }
  if (layerCanvas.width !== page.w || layerCanvas.height !== page.h) { layerCanvas.width = page.w; layerCanvas.height = page.h; }
  const lc = layerCanvas.getContext("2d");
  lc.clearRect(0, 0, page.w, page.h);
  for (const s of strokes) ok = drawStroke(lc, s, base, page) !== false && ok;
  ctx.save(); ctx.globalAlpha = op; ctx.drawImage(layerCanvas, 0, 0); ctx.restore();
  return ok;
}

// ---------- composición ----------
// opts: showOrig (solo el fondo), noText (sin textos), skip (trazo que no se dibuja)
// part «below» / «above» + layer: solo lo de abajo o lo de arriba de esa capa de pintura (para pintar en vivo)
function render(ctx, page, opts = {}) {
  const base = imgNow(page.url);
  ctx.clearRect(0, 0, page.w, page.h);
  if (!base) return false;
  if (opts.iso && !opts.showOrig) return renderIso(ctx, page, base, opts.iso);
  const st = page.state, part = opts.part, li = part ? st.paint.findIndex((l) => l.id === opts.layer) : -1;
  let complete = true;
  if (part !== "above") {
  if (st.vis.bg || opts.showOrig) ctx.drawImage(base, 0, 0, page.w, page.h);
  else { ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, page.w, page.h); }
  if (opts.showOrig) return true;
  if (st.vis.clean) {
    for (const b of st.bubbles) {
      if (b.mode === "text") for (const q of bPatches(b)) {
        const im = imgNow(q.url);
        if (im) ctx.drawImage(im, q.x, q.y, q.w, q.h);
        else { complete = false; loadImg(q.url).then(() => onImageLoaded()).catch(() => {}); }
      }
    }
    for (const b of st.bubbles) {
      if (b.mode === "box" && !b.img && shownIn(st, b)) drawBox(ctx, b);
    }
  }
  }
  const saved = st.strokes;
  if (opts.skip) st.strokes = saved.filter((s) => s !== opts.skip);
  try {
    st.paint.forEach((layer, i) => {
      if (part === "below" && i >= li) return;
      if (part === "above" && i <= li) return;
      if (shownIn(st, layer)) complete = drawPaintLayer(ctx, page, layer, base) !== false && complete;
    });
  } finally { st.strokes = saved; }
  if (opts.noText || part === "below") return complete;
  tagPageWidth(page);
  for (const b of st.bubbles) if (shownIn(st, b) && b.text) drawText(ctx, b);
  for (const b of st.bubbles) if (b.img && shownIn(st, b)) complete = drawText(ctx, b) !== false && complete;
  return complete;
}

// «Aislar capa» (Krita): solo se ve esa capa (o ese grupo), sobre un fondo de cuadritos que muestra lo transparente
let isoPat = null;
function renderIso(ctx, page, base, iso) {
  if (!isoPat) {
    const t = newCanvas(16, 16), g = t.getContext("2d");
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, 16, 16);
    g.fillStyle = "#d6d6d6"; g.fillRect(0, 0, 8, 8); g.fillRect(8, 8, 8, 8);
    isoPat = ctx.createPattern(t, "repeat");
  }
  ctx.save(); ctx.fillStyle = isoPat; ctx.fillRect(0, 0, page.w, page.h); ctx.restore();
  const st = page.state;
  let ok = true;
  tagPageWidth(page);
  if (iso.kind === "paint") { for (const l of st.paint) if (iso.ids.has(l.id)) ok = drawPaintLayer(ctx, page, l, base) !== false && ok; }
  else for (const b of st.bubbles) {
    if (!iso.ids.has(b.id)) continue;
    if (b.mode === "box") drawBox(ctx, b);
    else if (b.text) drawText(ctx, b);
  }
  return ok;
}

// ---------- pintar en vivo sin rehacer toda la página ----------
// Mientras se pinta, lo que está debajo de la capa activa, la capa sin el trazo nuevo y lo que está encima (capas
// de arriba y textos) quedan en tres lienzos; cada cuadro solo se recompone el rectángulo que cambió el trazo.
let liveC = null;
const livePool = [];
// lo que hay debajo del trazo, en la memoria normal (para «parallel»): se copia de a bloques la primera vez que el
// trazo pasa por ahí, y después leerlo no obliga a esperar a la tarjeta de video
const LIVE_TILE = 256;
function liveDst(page, src, x, y, w, h) {
  let d = liveC.dst;
  if (!d) {
    d = liveC.dst = { c: pageCanvas(page.w, page.h, true), done: new Set() };
    d.g = d.c.getContext("2d", { willReadFrequently: true });
  }
  for (let ty = Math.floor(y / LIVE_TILE); ty * LIVE_TILE < y + h; ty++)
    for (let tx = Math.floor(x / LIVE_TILE); tx * LIVE_TILE < x + w; tx++) {
      const k = ty * 10000 + tx;
      if (d.done.has(k)) continue;
      d.done.add(k);
      const X = tx * LIVE_TILE, Y = ty * LIVE_TILE, tw = Math.min(LIVE_TILE, page.w - X), th = Math.min(LIVE_TILE, page.h - Y);
      if (src && tw > 0 && th > 0) d.g.drawImage(src, X, Y, tw, th, X, Y, tw, th);
    }
  return d.g;
}
function liveReset() {
  if (liveC && liveC.dst) { releaseCanvas(liveC.dst.c); liveC.dst = null; }
  if (liveC) { livePool.push(...[liveC.below, liveC.act, liveC.above].filter(Boolean)); liveC = null; }
  livePool.length = Math.min(livePool.length, 3);
}
let liveDummy = null;
// devuelve el rectángulo recompuesto, false si no cambió nada, o null si hay que dibujar la página entera
function liveRender(ctx, page, opts = {}) {
  // el dibujo por partes sigue un solo rectángulo sin reflejar: con trazos reflejados en la página se compone
  // entero (igual reutiliza lo que el pincel ya tiene calculado)
  if (page.state.strokes.some(strokeSym)) return null;
  const s = typeof liveBrushStroke !== "undefined" ? liveBrushStroke : null;
  if (!s || s.engine !== 2 || opts.showOrig || !page.state.strokes.includes(s)) return null;
  const st0 = page.state, layer = st0.paint.find((l) => l.id === s.layer);
  const base = imgNow(page.url);
  if (!layer || !shownIn(st0, layer) || !base) return null;
  const ras = isRaster(layer) ? rasterCanvas(page, layer) : null;
  if (isRaster(layer) && !ras) return null;
  let full = false;
  if (!liveC || liveC.s !== s || liveC.page !== page.id || liveC.w !== page.w || liveC.h !== page.h) {
    liveReset();
    const take = () => { let c = livePool.pop(); if (!c || c.width !== page.w || c.height !== page.h) c = newCanvas(page.w, page.h); return c; };
    const below = take(), above = take(), act = ras ? null : take();
    let ok = render(below.getContext("2d"), page, { part: "below", layer: layer.id });
    ok = render(above.getContext("2d"), page, { part: "above", layer: layer.id }) && ok;
    if (act) {
      const g = act.getContext("2d");
      g.clearRect(0, 0, page.w, page.h);
      for (const q of st0.strokes) if (q.layer === layer.id && q !== s) ok = drawStroke(g, q, base, page) !== false && ok;
    }
    if (!ok) { livePool.push(below, above, ...(act ? [act] : [])); return null; }  // falta cargar algo: página entera
    liveC = { s, page: page.id, w: page.w, h: page.h, below, above, act };
    full = true;
  }
  // estampa lo nuevo (en un lienzo de 1 px: solo avanza el trazo) y mira qué rectángulo cambió
  if (!liveDummy) liveDummy = newCanvas(1, 1);
  if (drawStroke(liveDummy.getContext("2d"), s, base, page) === false) return null;
  const sc = strokeCache.get(strokeKey(s));
  if (!sc) return null;
  let r;
  if (full || !sc.ld) { r = [0, 0, page.w, page.h]; sc.ld = [Infinity, Infinity, -Infinity, -Infinity]; }
  else {
    const d = sc.ld;
    if (!isFinite(d[0])) return false;
    r = [d[0] - 2, d[1] - 2, d[2] - d[0] + 4, d[3] - d[1] + 4];
    d[0] = d[1] = Infinity; d[2] = d[3] = -Infinity;
  }
  const x = Math.max(0, Math.floor(r[0])), y = Math.max(0, Math.floor(r[1]));
  const w = Math.min(page.w, Math.ceil(r[0] + r[2])) - x, h = Math.min(page.h, Math.ceil(r[1] + r[3])) - y;
  if (w <= 0 || h <= 0) return false;
  if (layerCanvas.width !== page.w || layerCanvas.height !== page.h) { layerCanvas.width = page.w; layerCanvas.height = page.h; }
  const lc = layerCanvas.getContext("2d");
  lc.save(); lc.beginPath(); lc.rect(x, y, w, h); lc.clip();
  lc.clearRect(x, y, w, h);
  const src = (s._sm && smLive(page, layer, [x, y, w, h])) || ras || liveC.act;
  if (src) lc.drawImage(src, x, y, w, h, x, y, w, h);
  blendClip = [x, y, w, h];  // «parallel» se calcula a mano: solo en esta zona
  // lo de debajo del trazo para «parallel»: con la tarjeta de video se lee directo del lienzo de la capa (de
  // tarjeta a tarjeta); sin ella, de una copia en la memoria normal que se arma de a bloques (liveDst)
  if (s.b && s.b.blend === "parallel" && !s.b.erase && !s._sm) {
    blendSrc = src || "vacío";
    blendDst = () => liveDst(page, src, x, y, w, h);
  }
  try { drawStroke(lc, s, base, page); } finally { blendClip = null; blendDst = null; blendSrc = null; }
  lc.restore();
  if (hasClip(s) && (ras || liveC.act)) clipMix(lc, s._clip, x, y, w, h, ras || liveC.act);  // pintando dentro de la selección
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.clearRect(x, y, w, h);
  ctx.drawImage(liveC.below, x, y, w, h, x, y, w, h);
  ctx.globalAlpha = (layer.opacity ?? 100) / 100 * grpAlpha(st0, layer);
  ctx.drawImage(layerCanvas, x, y, w, h, x, y, w, h);
  ctx.globalAlpha = 1;
  ctx.drawImage(liveC.above, x, y, w, h, x, y, w, h);
  ctx.restore();
  return [x, y, w, h];
}

// las capas seguidas de un mismo grupo van dentro de una carpeta con su nombre (como en Krita)
function psdGroups(st, arr, make) {
  const out = [];
  let cur = null, curG = null;
  for (const x of arr) {
    const g = grpOf(st, x);
    if (!g) { cur = null; curG = null; }
    else if (g !== curG) {
      curG = g;
      cur = { name: g.name, opened: g.open !== false, hidden: g.show === false, opacity: (g.opacity ?? 100) / 100, children: [] };
      out.push(cur);
    }
    const L = make(x);
    if (!L) continue;
    if (g) { if (L.text) L.hidden = x.show === false; cur.children.push(L); } else out.push(L);
  }
  return out.filter((L) => !L.children || L.children.length);
}

async function renderToBlob(page, type = "image/png") {
  if (typeof fontsForPage === "function") await fontsForPage(page);  // que no salga con otra letra
  await preload(page);
  const c = document.createElement("canvas");
  c.width = page.w; c.height = page.h;
  render(c.getContext("2d"), page, {});
  return new Promise((res) => c.toBlob(res, type));
}

// ---------- exportar a Photoshop (.psd) con capas ----------
let agPsdLoading = null;
function loadAgPsd() {
  if (window.agPsd) return Promise.resolve();
  return (agPsdLoading ||= new Promise((res, rej) => {
    const sc = document.createElement("script");
    sc.src = "/static/vendor/ag-psd.js";
    sc.onload = () => res();
    sc.onerror = () => { agPsdLoading = null; rej(new Error("No se pudo cargar el exportador de PSD")); };
    document.head.appendChild(sc);
  }));
}
const mkCanvas = (w, h) => { const c = document.createElement("canvas"); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; };
const hexRgb = (h) => { const n = parseInt((h || "#000000").slice(1), 16); return { r: n >> 16, g: (n >> 8) & 255, b: n & 255 }; };
// nombre interno (PostScript) de las fuentes conocidas; Photoshop lo necesita para reconocerlas
const PS_FONTS = {
  "Comic Neue": ["ComicNeue-Regular", "ComicNeue-Bold"], "Bangers": ["Bangers-Regular", "Bangers-Regular"],
  "Arial": ["ArialMT", "Arial-BoldMT"], "Arial Black": ["Arial-Black", "Arial-Black"],
  "Comic Sans MS": ["ComicSansMS", "ComicSansMS-Bold"], "Impact": ["Impact", "Impact"],
  "Segoe UI": ["SegoeUI", "SegoeUI-Bold"], "Segoe Print": ["SegoePrint", "SegoePrint-Bold"], "Tahoma": ["Tahoma", "Tahoma-Bold"],
  "Trebuchet MS": ["TrebuchetMS", "TrebuchetMS-Bold"], "Verdana": ["Verdana", "Verdana-Bold"], "Georgia": ["Georgia", "Georgia-Bold"],
  "Times New Roman": ["TimesNewRomanPSMT", "TimesNewRomanPS-BoldMT"], "Courier New": ["CourierNewPSMT", "CourierNewPS-BoldMT"],
  "Yu Gothic UI": ["YuGothicUI-Regular", "YuGothicUI-Bold"], "Meiryo": ["Meiryo", "Meiryo-Bold"],
};
function psFontName(b) {
  const fam = b.font || (b.kind === "sfx" ? "Bangers" : "Comic Neue");
  const bold = fontWeight(b) === "700";
  const known = PS_FONTS[fam];
  if (known) return { name: known[bold ? 1 : 0], fauxBold: false };
  return { name: fam.replace(/\s+/g, ""), fauxBold: bold };
}
function textLayer(page, b) {
  const W = page.w, H = page.h;
  tagPageWidth(page);
  const cv = mkCanvas(W, H), ctx = cv.getContext("2d");
  const L = layoutText(ctx, b);
  if (!L) return null;
  drawText(ctx, b);
  const [x, y, w, h] = b.box, a = (b.rot || 0) * Math.PI / 180;
  const lh = L.size * (b.lh || 1.12);
  const blockH = L.pos.length * lh;
  const oy = y + (h - blockH) / 2;  // el bloque de texto va centrado en la caja, como en el editor
  const cx0 = x + w / 2, cy0 = y + h / 2, c = Math.cos(a), s = Math.sin(a);
  const tx = cx0 + (x - cx0) * c - (oy - cy0) * s, ty = cy0 + (x - cx0) * s + (oy - cy0) * c;
  const f = psFontName(b);
  const oc = outlineColor(b);
  const layer = {
    name: (b.name || (b.text || "").replace(/\s+/g, " ").trim()).slice(0, 60) || "Texto",
    canvas: cv, left: 0, top: 0, opacity: (b.opacity ?? 100) / 100, hidden: b.show === false,
    text: {
      text: L.pos.map((l) => l.t).join("\n"),
      transform: [c, s, -s, c, tx, ty],
      shapeType: "box", boxBounds: [0, 0, w, blockH + L.size * 0.5],
      antiAlias: "smooth",
      style: { font: { name: f.name }, fontSize: L.size, fillColor: hexRgb(b.color), autoLeading: false, leading: lh,
        tracking: Math.round((b.ls || 0) / L.size * 1000), fauxBold: f.fauxBold, fauxItalic: !!b.italic },
      paragraphStyle: { justification: b.align || "center" },
    },
  };
  if (L.rich) {  // en Photoshop, cada pedazo con su fuente, tamaño, color, negrita y cursiva
    const runs = [];
    L.pos.forEach((ln, li) => {
      ln.segs.forEach((sg, si) => {
        const st = sg.st || {}, sb = segStyle(b, sg.st), sf = psFontName(sb);
        const len = sg.t.length + (li < L.pos.length - 1 && si === ln.segs.length - 1 ? 1 : 0);
        runs.push({ length: len, style: { font: { name: sf.name }, fontSize: st.s || L.size, fillColor: hexRgb(st.c || b.color), autoLeading: false, leading: lh,
          tracking: Math.round((b.ls || 0) / L.size * 1000), fauxBold: sf.fauxBold, fauxItalic: !!sb.italic } });
      });
    });
    layer.text.styleRuns = runs;
  }
  if (L.vert || hasFx(b)) {  // Photoshop no arma igual el texto vertical ni estos efectos: va como imagen (se ve idéntico)
    delete layer.text; delete layer.effects;
    layer.name = (L.vert ? "Vertical · " : "Efectos · ") + layer.name;
  }
  const mi = b.tmask && b.tmask.url ? imgNow(b.tmask.url) : null;
  if (mi) {  // máscara de capa de Photoshop: blanco = se ve, negro = oculto
    const mc = mkCanvas(W, H), mg = mc.getContext("2d");
    mg.fillStyle = "#fff"; mg.fillRect(0, 0, W, H);
    withRotation(mg, b, () => mg.drawImage(mi, ...maskRect(b)));
    layer.mask = { canvas: mc, left: 0, top: 0, defaultColor: 255 };
  }
  if (L.vert || hasFx(b)) return layer;
  if (oc) layer.effects = { stroke: [{ enabled: true, present: true, showInDialog: true, position: "outside", fillType: "color",
    size: { units: "Pixels", value: Math.max(1, Math.round(L.size * (b.outlineW ?? 0.2) / 2)) }, color: hexRgb(oc), opacity: 1, blendMode: "normal" }] };
  return layer;
}
async function buildPsd(page) {
  if (typeof fontsForPage === "function") await fontsForPage(page);
  await loadAgPsd();
  normalizeState(page);
  await preload(page);
  const st = page.state, W = page.w, H = page.h, base = imgNow(page.url);
  if (!base) throw new Error("No se pudo cargar la imagen de la página");
  const bg = mkCanvas(W, H); bg.getContext("2d").drawImage(base, 0, 0, W, H);
  const clean = [];
  for (const b of st.bubbles) {
    if (b.mode === "text" && b.patch) {
      for (const q of bPatches(b)) {
        const im = imgNow(q.url);
        if (!im) continue;
        const cv = mkCanvas(q.w, q.h); cv.getContext("2d").drawImage(im, 0, 0, q.w, q.h);
        clean.push({ name: "Borrado · " + ((b.orig || "").slice(0, 30) || "globo"), canvas: cv, left: q.x, top: q.y });
      }
    } else if (b.mode === "box" && !b.img) {
      const cv = mkCanvas(W, H); drawBox(cv.getContext("2d"), b);
      clean.push({ name: b.name || "Caja", canvas: cv, left: 0, top: 0, hidden: !shownIn(st, b) });
    }
  }
  const paint = psdGroups(st, st.paint, (l) => {
    const cv = mkCanvas(W, H), ctx = cv.getContext("2d");
    const ras = isRaster(l) ? rasterCanvas(page, l) : null;
    if (ras) ctx.drawImage(ras, 0, 0);
    for (const s of st.strokes.filter((q) => q.layer === l.id)) drawStroke(ctx, s, base, page);
    return { name: l.name, canvas: cv, left: 0, top: 0, opacity: (l.opacity ?? 100) / 100, hidden: l.show === false };
  });
  const texts = psdGroups(st, st.bubbles, (b) => {
    if (b.img) { const cv = mkCanvas(W, H); drawText(cv.getContext("2d"), b); return { name: b.name || "Marca de agua", canvas: cv, left: 0, top: 0, hidden: b.show === false }; }
    return b.text && b.text.trim() ? textLayer(page, b) : null;
  });
  const comp = mkCanvas(W, H); render(comp.getContext("2d"), page, {});
  const psd = {
    width: W, height: H, canvas: comp,
    children: [
      { name: "Fondo (original)", canvas: bg, left: 0, top: 0, hidden: !st.vis.bg },
      { name: "Limpieza", opened: false, hidden: !st.vis.clean, children: clean },
      { name: "Pintura", opened: true, children: paint },
      { name: "Textos", opened: true, children: texts },
    ],
  };
  const buf = agPsd.writePsd(psd, { trimImageData: true, generateThumbnail: true, noBackground: true });
  return new Blob([buf], { type: "image/vnd.adobe.photoshop" });
}
