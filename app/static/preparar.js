"use strict";
// ---------- preparar capítulo: hace en orden lo que se hace a mano al empezar un capítulo, y al final deja la lista de
// lo que conviene mirar. Cada paso se salta lo que ya está hecho, así que se puede parar y seguir después. ----------
const PRP = { run: false, now: "", done: [], items: [], i: -1, queue: new Set(), res: [] };  // queue: otros capítulos por preparar; res: cómo quedó cada uno
const PRP_STD = { cover: true, join: false, unread: true, stop: true, norm: true, size: 0, big: true, font: "", fx: "", mark: "" };
const PRP_BIG = 1.6;  // letra original así de más grande que la típica del capítulo = grito
const prpKey = () => "mt_prep:" + (frProj().series || "-");
function prpOpts() {  // lo de esta serie; en una serie nueva, lo último que usaste (menos el tamaño)
  const get = (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (_) { return null; } };
  const own = get(prpKey()), last = get("mt_prep:*");
  return { ...PRP_STD, ...(own || { ...(last || {}), size: 0 }) };
}
function prpStore(o) { try { localStorage.setItem(prpKey(), JSON.stringify(o)); localStorage.setItem("mt_prep:*", JSON.stringify(o)); } catch (_) {} }
function prpW() {  // el ancho de página más común: el tamaño de letra se escribe para esas páginas
  const n = new Map();
  for (const p of S.pages) n.set(p.w, (n.get(p.w) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || 850;
}
const prpUse = () => S.pages.filter((p) => !p.skip);
const prpToRead = () => prpUse().filter((p) => p.status === "pending" || p.status === "err");
const prpIsText = (b) => b.mode !== "box" && !b.img && (b.orig || "").trim();

// ---------- medir ----------
// tamaño de la letra original: lo que ocupa cada carácter en su caja (sirve en vertical y en horizontal)
function prpGlyph(p, b) {
  const n = (b.orig || "").replace(/\s/g, "").length, s = b.src;
  return n && s ? Math.sqrt(s[2] * s[3] / n) / p.w : 0;
}
function prpTypical() {
  const v = prpUse().flatMap((p) => p.state.bubbles.filter((b) => prpIsText(b) && b.kind !== "sfx" && b.src).map((b) => prpGlyph(p, b))).filter(Boolean).sort((a, b) => a - b);
  return v.length ? v[v.length >> 1] : 0;
}
const prpShout = (p, b, typ) => prpIsText(b) && b.kind !== "sfx" && !!b.src && /[\p{L}\p{N}]/u.test(b.orig) && typ > 0 && prpGlyph(p, b) > PRP_BIG * typ;
// lo que muchas veces no es diálogo: solo se señala, no se borra
function prpDoubt(p, b, typ) {
  if (!prpIsText(b) || b.added || b.kind === "manual") return "";
  if (b.kind === "sfx") return "onomatopeya";
  if (!/\p{L}/u.test(b.orig)) return "solo signos o números";
  if (b.method !== "bubble" && prpGlyph(p, b) < 0.72 * typ) return "letra chica fuera de un globo";
  return "";
}

// ---------- la lista de revisión ----------
const PRP_SEC = { err: ["Páginas con error", "No se pudieron leer. Al preparar el capítulo otra vez solo se repiten estas."],
  unread: ["Cajas sin leer", "El programa vio un texto y no pudo leerlo. Escríbelo a mano o elimina la caja."],
  cut: ["Globos cortados entre páginas", "El globo sigue en la página de abajo. Para trabajarlo entero: Imagen → Unir páginas."],
  pend: ["Sin traducir", ""],
  over: ["No entran en su globo", "Con ese tamaño se salen. Achica la letra, acorta el texto o agranda la caja."],
  shout: ["Gritos (letra grande en el original)", "Mira si el tamaño y la fuente quedan bien."],
  doubt: ["¿Es diálogo?", "Notas, firmas u onomatopeyas que quizá no quieras traducir. No se borró nada."],
  wm: ["Páginas sin la marca de agua", ""],
  empty: ["Páginas sin texto", "Puro dibujo: no hay nada que traducir. Si alguna sí lleva texto, detéctala otra vez."],
  skip: ["Páginas omitidas", "No se detectan ni se traducen. Si alguna sí lleva texto, inclúyela otra vez."] };
function prpCollect(pairs = PRP.pairs || []) {
  const out = [], typ = prpTypical(), o = prpOpts(), add = (kind, p, b, why = "") => out.push({ kind, page: p.id, bub: b ? b.id : null, why });
  S.pages.forEach((p, i) => {
    if (p.skip) return add("skip", p, null, i === 0 ? "la portada" : "");
    if (p.status === "err") add("err", p, null, PAGE_ERR.get(p.id) || "");
    if (p.status === "empty" && noText(p)) add("empty", p);
    tagPageWidth(p);
    if (o.mark && WM.marks.some((m) => m.id === o.mark) && !wmOn(p, o.mark).length && PRP.marked) add("wm", p);
    for (const b of p.state.bubbles) {
      if (b.show === false) continue;
      if (isUnread(b)) { add("unread", p, b); continue; }
      const d = prpDoubt(p, b, typ);
      if (d) add("doubt", p, b, d);
      if (!PRP.first && isPending(b)) add("pend", p, b);
      if (b.size && nszEligible(b, false) && b.size > nszFit(p, b) * 1.05 + 0.5) add("over", p, b, `${b.size} px; entra a ${Math.floor(nszFit(p, b))}`);
      if (prpShout(p, b, typ)) add("shout", p, b, b.size ? `${b.size} px` : "");
    }
  });
  for (const x of pairs) { const p = S.pages.find((q) => q.id === x.a); if (p && S.pages.some((q) => q.id === x.b)) add("cut", p); }
  return out;
}
const prpTodo = (x) => x.kind !== "skip" && x.kind !== "empty";  // esas dos son solo para saber
const prpId = (x) => `${x.kind}|${x.page}|${x.bub || ""}`;
const prpSeenKey = () => "mt_prep_seen:" + S.project;
function prpSeen() { try { return new Set(JSON.parse(localStorage.getItem(prpSeenKey()) || "[]")); } catch (_) { return new Set(); } }
function prpMark(x, on = true) { const s = prpSeen(); on ? s.add(prpId(x)) : s.delete(prpId(x)); try { localStorage.setItem(prpSeenKey(), JSON.stringify([...s])); } catch (_) {} }
async function prpScan() {  // lo que prpCollect necesita saber del capítulo abierto
  PRP.first = prpToRead().length > 0 || !prpUse().some((p) => p.state.bubbles.some((b) => (b.text || "").trim()));  // todavía sin traducir nada
  // en un manga por páginas un texto junto al borde no es un globo cortado: solo se avisa en tiras verticales (o si pediste unir)
  PRP.pairs = [];
  if (prpOpts().join || $("#srcLang").value !== "ja") { try { PRP.pairs = (await api("/api/cut_candidates")).pairs; } catch (_) {} }
  if (prpOpts().mark && !WM.marks.length) { try { WM.marks = (await api("/api/marcas")).marks; } catch (_) {} }
  PRP.marked = !!prpOpts().mark && S.pages.some((p) => wmOn(p, prpOpts().mark).length);
}
async function openReview() {
  if (!S.pages.length) return;
  $("#prpBar").hidden = true;
  await prpScan();
  $("#prpDlg").hidden = true; $("#revDlg").hidden = false;
  prpList();
}
function prpList() {
  const box = $("#revList"), top = box.scrollTop, seen = prpSeen(), all = prpCollect();
  PRP.items = Object.keys(PRP_SEC).flatMap((k) => all.filter((x) => x.kind === k));
  box.innerHTML = "";
  for (const k of Object.keys(PRP_SEC)) {
    const xs = PRP.items.filter((x) => x.kind === k);
    if (!xs.length) continue;
    const left = xs.filter((x) => !seen.has(prpId(x))).length, h = frEl("div", "coh-sec rev-sec");
    h.append(frEl("b", "", PRP_SEC[k][0]), frEl("span", "lib-n", left < xs.length ? `${left} de ${xs.length}` : String(xs.length)));
    if (k === "over") h.append(bkBtn(`Acortar los ${xs.length} con la IA…`, "La IA propone versiones más cortas de cada uno y tú eliges (una consulta)", () => openShorten(), "small"));
    box.append(h);
    if (PRP_SEC[k][1]) box.append(frEl("div", "coh-help", PRP_SEC[k][1]));
    for (const x of xs) box.append(prpRow(x, seen.has(prpId(x))));
  }
  const left = PRP.items.filter((x) => prpTodo(x) && !seen.has(prpId(x))).length;
  $("#revInfo").textContent = !PRP.items.some(prpTodo) ? "No encontré nada que revisar." : left ? `${left} cosa(s) por mirar. Toca una para ir a ella.` : "Ya miraste todo.";
  const pend = prpUse().some(hasPending), read = prpToRead().length;
  $("#revGo").hidden = !(pend || read);
  $("#revGo").textContent = read ? "Seguir preparando" : "Seguir: traducir y ajustar";
  box.scrollTop = top;
}
function prpRow(x, seen) {
  const p = S.pages.find((q) => q.id === x.page), b = p && x.bub && p.state.bubbles.find((q) => q.id === x.bub);
  const row = frEl("div", "fr-row rev-row" + (seen ? " seen" : "")), c = frEl("input");
  c.type = "checkbox"; c.checked = seen; c.title = "Marcar como revisado";
  c.onclick = (e) => e.stopPropagation(); c.onchange = () => { prpMark(x, c.checked); prpList(); };
  row.append(c, frEl("span", "pg", `pág. ${S.pages.indexOf(p) + 1}`));
  row.append(frEl("span", "fr-ctx", b ? ((b.text || b.orig || "").replace(/\s+/g, " ").slice(0, 70) || "—") : p.name, true));
  if (x.why) row.append(frEl("small", "rev-why", x.why));
  if (x.kind === "over") row.append(bkBtn("Acortar…", "Que la IA proponga versiones más cortas de este texto", () => openShorten([[p, b]]), "ghost small"));
  if (x.kind === "doubt" || x.kind === "unread") row.append(bkBtn("Eliminar", "Quita este texto; en su página se puede deshacer con Ctrl+Z", () => prpDrop(p, b), "ghost small"));
  if (x.kind === "skip") row.append(bkBtn("Incluir", "Que se detecte y se traduzca", async () => { await toggleSkip(p); prpList(); }, "ghost small"));
  if (x.kind === "empty" || x.kind === "err") row.append(bkBtn("Detectar otra vez", "Vuelve a leer esta página", async () => { if (S.busy) return; setBusy(true); jobStart("la detección"); try { await translatePage(p, true); } catch (_) {} jobEnd(); setBusy(false); prpList(); }, "ghost small"));
  row.title = "Ver en la página";
  row.onclick = () => prpGo(PRP.items.findIndex((q) => prpId(q) === prpId(x)));
  return row;
}
function prpDrop(p, b) {  // vuelve a salir lo que estaba debajo, como al eliminar la capa
  hist(p);
  p.state.bubbles = p.state.bubbles.filter((q) => q.id !== b.id);
  if (S.sel && S.sel.id === b.id) S.sel = null;
  commit(p, "Eliminar capa de texto"); persist(p, 0);
  if (p === curPage()) { render2(); refreshPanels(); }
  prpList();
}
async function prpGo(i) {
  const n = PRP.items.length;
  if (!n) return openReview();
  i = ((i % n) + n) % n;
  const x = PRP.items[i], p = S.pages.find((q) => q.id === x.page);
  PRP.i = i;
  $("#revDlg").hidden = true; $("#prpBar").hidden = false;
  $("#prpPos").textContent = `${i + 1}/${n}`; $("#prpWhat").textContent = PRP_SEC[x.kind][0];
  prpMark(x);
  if (!p) return;
  if (S.cur !== p.id) await openPage(p.id);
  const b = x.bub && p.state.bubbles.find((q) => q.id === x.bub);
  if (!b) return;
  select({ kind: "text", id: b.id });
  const cx = b.box[0] + b.box[2] / 2, cy = b.box[1] + b.box[3] / 2, [sx, sy] = imgToScr(cx, cy);
  if (sx < 40 || sy < 40 || sx > vp.clientWidth - 40 || sy > vp.clientHeight - 40) { placeView(cx, cy, vp.clientWidth / 2, vp.clientHeight / 2); S.fitted = false; render2(); drawUI(); }
}

// ---------- los pasos ----------
function prpStep(txt) { if (PRP.now) PRP.done.push(PRP.now); PRP.now = txt; prpDraw(); }
function prpDraw() {
  const box = $("#prpLog");
  box.innerHTML = "";
  for (const t of PRP.done) box.append(frEl("div", "ok", "✓ " + t));
  if (PRP.now) box.append(frEl("div", "now", PRP.now + "…"));
}
async function prpFree(fn) { setBusy(false); try { return await fn(); } finally { setBusy(true); jobCheck(); } }  // funciones que comprueban por su cuenta que no haya nada en marcha
async function prpDetect() {
  const list = prpToRead(), per = clamp(parseInt(S.cfg.batch_pages || 4, 10) || 1, 1, 10);
  if (!list.length) return;
  if (S.cfg.mode === "local" && per > 1 && list.length > 1) { await translateBatches(list, per, true); return; }
  for (const [i, p] of list.entries()) {
    jobCheck();
    PRP.now = `Detectando los textos: ${i + 1} de ${list.length}`; prpDraw();
    try { await translatePage(p, true); } catch (e) { if (isCancel(e) || /429|quota|rate|503|satur/i.test(e.message)) throw e; }
  }
}
async function prpSkip(p) { await api(`/api/pages/${p.id}/skip`, { method: "PUT", json: { skip: true } }); p.skip = true; }
// tamaño igual para todos y gritos más grandes. Solo lo que nadie cambió a mano (sin tamaño, o el que puso el programa)
function prpSizes(o) {
  const typ = prpTypical(), ref = prpW(), fx = o.fx && FX_MINE.find((x) => x.id === o.fx), r = { norm: 0, big: 0 };
  for (const p of prpUse()) {
    const todo = p.state.bubbles.filter((b) => nszEligible(b, false) && !b.img && !(b.size && b.size !== b.normSz) && !b.prepShout);
    if (!todo.length) continue;
    hist(p); tagPageWidth(p);
    let ch = 0;
    for (const b of todo) {
      const T = Math.max(4, Math.round(o.size * p.w / ref)), was = b.size, shout = prpShout(p, b, typ);
      if (shout) {
        if (o.font && !b.font) { b.font = o.font; ch++; }
        if (fx && !hasFx(b)) { b.fx = JSON.parse(JSON.stringify(fx.fx)); ch++; }
        if (o.font || fx) b._auto = null;
      }
      if (o.norm) { b.size = T; b.normSz = T; r.norm++; }
      if (shout && o.big) {
        const base = o.norm ? T : nszFit(p, b), sz = Math.round(Math.min(nszFit(p, b), base * Math.min(2, 0.85 * prpGlyph(p, b) / typ)));
        if (sz > base * 1.1) { b.size = sz; b.normSz = Math.round(base); r.big++; }  // distinto de normSz: «Normalizar» lo respeta
      }
      if (shout && (o.big || o.font || fx)) b.prepShout = 1;
      if (b.size !== was) ch++;
    }
    if (ch) { commit(p, "Preparar el capítulo: tamaños"); persist(p, 0); }
  }
  return r;
}
// el capítulo abierto, de principio a fin (o hasta la parada). Devuelve true si paró antes de traducir
async function prpChapter(o) {
  const cont = !prpToRead().length;  // la detección ya está: se sigue con la traducción
  Object.assign(PRP, { now: "", done: [] });
  prpStore(o);
  try { localStorage.removeItem(prpSeenKey()); } catch (_) {}  // cambia todo: se vuelve a mirar
  prpFill(o); prpDraw();
  prpStep("Guardando una versión por si quieres volver atrás");
  S.pages.forEach(normalizeState);
  await verBefore("Antes de preparar el capítulo");
  if (!cont) {
    const first = S.pages[0];
    if (o.cover && S.pages.length > 1 && !first.skip && first.status === "pending" && !first.state.bubbles.length) { prpStep("Omitiendo la portada"); await prpSkip(first); }
    const fresh = new Set(prpToRead().map((p) => p.id));
    prpStep(`Detectando los textos de ${fresh.size} página(s)`);
    await prpDetect(); jobCheck();
    const read = S.pages.filter((p) => fresh.has(p.id)), bad = read.filter((p) => p.status === "err" || p.status === "pending");
    if (read.length && bad.length === read.length) throw new Error(bad.map((p) => PAGE_ERR.get(p.id)).find(Boolean) || "No se pudo leer ninguna página.");
    if (read.length > 2 && read.every((p) => p.status === "empty")) throw new Error(`No se encontró texto en ninguna página. ¿El original está en ${$("#srcLang").selectedOptions[0].textContent}?`);
    if (o.join) {
      const r = await api("/api/cut_candidates");
      if (r.pairs.length) { prpStep(`Uniendo ${r.pairs.length} globo(s) cortado(s) entre páginas`); await prpFree(() => mergeGroups(chainPairs(r.pairs))); }
    }
    if (o.unread) {
      const l = unreadIn(prpUse()), was = prefs.readTranslate;
      if (l.length) {
        prpStep(`Leyendo ${l.length} caja(s) que el OCR no pudo leer`);
        prefs.readTranslate = false;
        try { await prpFree(() => readUnread(l)); } finally { prefs.readTranslate = was; }
      }
    }
  }
  jobCheck();
  if (o.stop && !cont) return true;
  const l = prpUse().filter(hasPending), n = l.reduce((a, p) => a + p.state.bubbles.filter(isPending).length, 0);
  if (n) { prpStep(`Traduciendo ${n} textos`); await translatePending(l); }
  for (const p of prpUse()) if (p.status === "detected" && !hasPending(p)) { p.status = "done"; persist(p, 0); }
  jobCheck();
  if (o.norm || o.big || o.font || o.fx) {
    prpStep("Ajustando los tamaños y los gritos");
    if (S.sysFontsReady) await S.sysFontsReady;
    if (o.font) await wantFont(o.font);
    for (const p of prpUse()) await fontsForPage(p);
    await document.fonts.ready;
    prpSizes(o);
  }
  if (o.mark) {
    prpStep("Poniendo la marca de agua");
    WM.cur = o.mark; $("#wmKeep").checked = true;
    await prpFree(wmApply);
  }
  return false;
}
// ---------- en segundo plano ----------
// La preparación corre en otra copia del programa, dentro de un marco invisible (?fondo=1), que va de capítulo en capítulo
// sin mover a la persona de donde está. Lo que guarda llega a esta ventana igual que los cambios de otra persona (syncTick).
const PRW = { frame: null, job: null, st: null, ends: 0 };
const prpOn = () => !!PRW.frame;
function prpHere() {  // ¿se está preparando justo el capítulo abierto?
  if (!prpOn() || !PRW.st || PRW.st.id !== S.project) return false;
  toast("Este capítulo se está preparando ahora: espera a que termine o cancélalo.", true);
  return true;
}
async function prpRun() {
  if (prpOn()) return;
  if (S.busy || jobBusy()) return toast("Espera a que termine lo que se está haciendo.", true);
  const o = prpRead(), many = PRP.queue.size > 0;
  if (o.norm && !(o.size >= 4)) return toast("Escribe un tamaño de letra (4 px o más).", true);
  // con otros en la lista, el abierto solo entra si le falta detectar: si ya lo estás revisando no se toca
  const ids = [...(S.pages.length && (!many || prpToRead().length) ? [S.project] : []), ...prpWaiting().filter((q) => PRP.queue.has(q.id)).map((q) => q.id)];
  if (!ids.length) return;
  prpStore(o);
  await bkFlush();
  Object.assign(PRP, { run: true, res: [], done: [], now: "Empezando", total: ids.length, at: 1 });
  PRW.job = { o, ids, w0: prpW() }; PRW.st = { id: ids[0], title: frChap(ids[0]), at: 1, total: ids.length, now: "Empezando" };
  const f = document.createElement("iframe");
  f.className = "prp-frame"; f.tabIndex = -1; f.setAttribute("aria-hidden", "true"); f.inert = true;
  f.src = `/?fondo=1&cap=${encodeURIComponent(ids[0])}`;
  PRW.frame = f; document.body.append(f);
  $("#prpDlg").hidden = true;
  prpChip();
  toast("Se prepara en segundo plano: puedes seguir trabajando, también en otro capítulo. No cierres esta pestaña.", false, 7000);
}
function prpCancel() {
  if (!prpOn()) return;
  PRW.stop = true;
  try { PRW.frame.contentWindow.postMessage({ prp: "cancelar" }, location.origin); } catch (_) {}
  PRW.st.now = "Cancelando"; prpChip();
}
addEventListener("message", (e) => {
  const m = e.data;
  if (e.origin !== location.origin || !m || !m.prp) return;
  if (BG) {
    if (m.prp === "empieza") prpWork(m.job).then((r) => parent.postMessage({ prp: "fin", ...r }, location.origin));
    else if (m.prp === "cancelar") jobCancel();
    return;
  }
  if (!PRW.frame || e.source !== PRW.frame.contentWindow) return;
  if (m.prp === "listo") return PRW.stop ? prpEnd({ res: [], fail: PRP_CUT }) : PRW.frame.contentWindow.postMessage({ prp: "empieza", job: PRW.job }, location.origin);
  if (m.prp === "va") {
    if (PRW.stop) m.st.now = "Cancelando";
    PRW.st = m.st; Object.assign(PRP, { done: m.st.done, now: m.st.now, res: m.st.res, at: m.st.at });
    prpChip(); if (!$("#prpDlg").hidden) { prpFill(prpOpts()); prpDraw(); }
  }
  if (m.prp === "fin") prpEnd(m);
});
const PRP_CUT = "Cancelado. Lo que ya se hizo queda; puedes seguir después.";
function prpWorker() { parent.postMessage({ prp: "listo" }, location.origin); }  // la copia invisible terminó de cargar
function prpTell() {  // copia invisible -> ventana
  if (!BG) return;
  parent.postMessage({ prp: "va", st: { id: S.project, title: frChap(S.project), at: PRP.at, total: PRP.total, done: PRP.done, now: PRP.now, res: PRP.res, det: $("#stMsg").classList.contains("busy") ? $("#stMsg").textContent : "" } }, location.origin);
}
async function prpWork({ o, ids, w0 }) {  // solo en la copia invisible
  Object.assign(PRP, { run: true, res: [], total: ids.length });
  let fail = "", stopped = false, bad = 0, lock = null;
  setBusy(true); jobStart("la preparación del capítulo");
  const tick = setInterval(prpTell, 700);
  try { lock = await navigator.wakeLock?.request("screen"); } catch (_) {}  // que la pantalla no se apague a medias
  for (const id of ids) {
    const row = { id, title: frChap(id), err: "", n: 0, pages: 0, stop: false };
    PRP.at = ids.indexOf(id) + 1;
    try {
      jobCheck();
      if (id !== S.project) { await bkFlush(); await prpFree(() => openProject(id)); if (S.project !== id) throw new Error("No se pudo abrir el capítulo."); }
      await syncTick();
      const mine = { ...o, size: Math.max(4, Math.round(o.size * prpW() / w0)) };  // otra resolución: el mismo tamaño a la vista
      row.stop = await prpChapter(mine); stopped = row.stop || stopped;
      if (typeof macAfterPrep === "function") await macAfterPrep(row.stop);  // las macros automáticas (macros.js)
      await bkFlush();
      prpStep("");
      await prpScan();
      row.pages = S.pages.length; row.n = prpCollect().filter(prpTodo).length; bad = 0;
    } catch (e) {
      if (isCancel(e)) { fail = PRP_CUT; break; }
      row.err = e.message || String(e); bad++;
    }
    PRP.res.push(row);
    if (ids.length === 1) fail = row.err;
    if (bad > 1) { fail = "Se paró: dos capítulos seguidos fallaron. Revisa el error antes de seguir."; break; }
  }
  clearInterval(tick);
  try { await bkFlush(); } catch (_) {}
  try { if (lock) await lock.release(); } catch (_) {}
  return { res: PRP.res, fail, stopped, errs: [...PAGE_ERR] };
}
async function prpEnd(m) {
  const ids = PRW.job.ids, open = !$("#prpDlg").hidden;
  PRW.frame.remove();
  Object.assign(PRW, { frame: null, job: null, st: null, stop: false });
  Object.assign(PRP, { run: false, now: "", done: [], res: ids.length < 2 && !m.fail ? [] : m.res });
  for (const r of m.res) if (!r.err) PRP.queue.delete(r.id);
  for (const [k, v] of m.errs || []) PAGE_ERR.set(k, v);
  try { await loadProjects(); await syncTick(); await syncIndex(); } catch (_) {}  // que esta ventana ya tenga todo lo que hizo la otra
  if (m.fail) toast(m.fail, true, 8000);
  else if (ids.length > 1) toast(`Listo: ${m.res.filter((r) => !r.err).length} de ${ids.length} capítulos preparados.`, false, 6000);
  else toast(m.stopped ? "Textos detectados. Revisa la lista y después toca «Seguir: traducir y ajustar»." : "Capítulo preparado. Esta es la lista de lo que conviene mirar.", false, 6000);
  PRW.last = { ids, fail: m.fail };
  if (open) return prpShow();  // la ventana estaba a la vista: se muestra el resultado; si no, solo avisa abajo
  prpChip();
}
async function prpShow() {  // el resultado: la lista del capítulo, o el resumen si eran varios
  const l = PRW.last; PRW.last = null; prpChip();
  if (!l || l.fail || l.ids.length > 1) { prpFill(prpOpts()); prpDraw(); $("#prpDlg").hidden = false; return; }
  if (l.ids[0] !== S.project) { await bkFlush(); if (!(await openProject(l.ids[0]))) return; }
  await openReview();
}
function prpChip() {  // la barrita de abajo mientras se prepara, y al terminar
  const c = $("#prpChip"), s = PRW.st, on = prpOn(), l = PRW.last;
  c.hidden = !on && !l;
  if (c.hidden) return;
  c.classList.toggle("done", !on); c.classList.toggle("bad", !on && !!l.fail);
  $("#prpChipT").textContent = on ? (s.total > 1 ? `Preparando ${s.title} (${s.at} de ${s.total})` : `Preparando ${s.title}`) : l.fail ? "La preparación se detuvo" : l.ids.length > 1 ? "Capítulos preparados" : "Capítulo preparado";
  $("#prpChipD").textContent = on ? s.det || (s.now ? s.now + "…" : "") : "";
  $("#prpChipV").textContent = on ? "Ver" : l.fail || l.ids.length > 1 ? "Ver resultado" : "Ver la lista";
  $("#prpChipX").textContent = on ? "Cancelar" : "✕";
}
addEventListener("beforeunload", (e) => { if (prpOn()) { e.preventDefault(); e.returnValue = ""; } });

// ---------- otros capítulos por preparar ----------
// los de la misma serie a los que les falta detectar, y los que acabas de abrir desde tus carpetas
const prpWaiting = () => S.projects.filter((q) => q.id !== S.project && q.left > 0 && (PRP.queue.has(q.id) || (q.series || "") === (frProj().series || ""))).sort(byChapter);
function prpQueue() {
  const list = prpWaiting(), box = $("#prpQL");
  for (const id of [...PRP.queue]) if (!list.some((q) => q.id === id)) PRP.queue.delete(id);
  box.innerHTML = "";
  $("#prpQ").hidden = !list.length || PRP.run;
  for (const q of list) {
    const l = frEl("label", "chkline"), c = frEl("input");
    c.type = "checkbox"; c.checked = PRP.queue.has(q.id);
    c.onchange = () => { c.checked ? PRP.queue.add(q.id) : PRP.queue.delete(q.id); prpButtons(); };
    l.append(c, frEl("span", "", chapterLabel(q), true), frEl("small", "", `${q.left} página(s) sin detectar`));
    box.append(l);
  }
}
function prpResults() {
  const box = $("#prpRes");
  box.innerHTML = "";
  for (const r of PRP.res) {
    const row = frEl("div", "fr-row");
    row.append(frEl("span", "fr-ctx", (r.err ? "✕ " : "✓ ") + r.title, true), frEl("small", r.err ? "bad" : "muted", r.err || `${r.pages} páginas, ${r.n} cosa(s) por mirar`));
    if (!PRP.run && !r.err) {
      const go = async () => { if (r.id !== S.project) { await bkFlush(); if (!(await openProject(r.id))) return; } await openReview(); };
      row.append(bkBtn("Revisar", "Abre el capítulo con su lista", go, "small")); row.onclick = go;
    }
    box.append(row);
  }
}
function prpButtons() {
  const read = prpToRead().length, n = S.pages.length, k = PRP.queue.size + (PRP.queue.size && read ? 1 : 0);
  $("#prpGo").disabled = PRP.run || !(n || k);
  $("#prpGo").textContent = k > 1 ? `Preparar ${k} capítulos` : k || read || !n ? "Preparar" : "Seguir: traducir y ajustar";
  $("#prpA").classList.toggle("off", !read && !PRP.queue.size);
  $("#prpDoneA").hidden = !!read || !n || PRP.queue.size > 0;
}

// ---------- el diálogo ----------
function prpRead() {
  const v = (id) => $(id).checked;
  return { cover: v("#prpCover"), join: v("#prpJoin"), unread: v("#prpUnread"), stop: v("#prpStop"), norm: v("#prpNorm"),
    size: +$("#prpSize").value || 0, big: v("#prpBig"), font: $("#prpFont").value, fx: $("#prpFx").value, mark: v("#prpWm") ? $("#prpWmSel").value : "" };
}
function prpFill(o) {
  const q = frProj(), n = S.pages.length, read = prpToRead().length;
  $("#prpInfo").textContent = PRP.run && PRP.total > 1 ? `Capítulo ${PRP.at} de ${PRP.total} — ${PRW.st ? PRW.st.title : chapterLabel(q)}` : n ? `${chapterLabel(q)}: ${n} página(s), ${read} sin detectar.` : "Este capítulo no tiene páginas.";
  for (const [id, k] of [["#prpCover", "cover"], ["#prpJoin", "join"], ["#prpUnread", "unread"], ["#prpStop", "stop"], ["#prpNorm", "norm"], ["#prpBig", "big"]]) $(id).checked = !!o[k];
  $("#prpSize").value = o.size || Math.round(28 * prpW() / 850);
  const g = $("#prpLang");
  if (g.options.length !== $("#srcLang").options.length) g.innerHTML = $("#srcLang").innerHTML;
  g.value = $("#srcLang").value;
  const f = $("#prpFont");
  f.innerHTML = fontOptions(o.font); f.options[0].textContent = "La misma que los demás"; f.value = o.font;
  fontPicker(f); f._fpLabel();
  const x = $("#prpFx");
  x.innerHTML = ""; x.add(new Option("Sin efectos", ""));
  for (const s of FX_MINE) { const op = new Option(s.name, s.id); op.setAttribute("translate", "no"); x.add(op); }
  x.value = FX_MINE.some((s) => s.id === o.fx) ? o.fx : ""; $("#prpFxRow").hidden = !FX_MINE.length;
  const w = $("#prpWmSel");
  w.innerHTML = "";
  for (const m of WM.marks) { const op = new Option(m.name, m.id); op.setAttribute("translate", "no"); w.add(op); }
  $("#prpWmRow").hidden = !WM.marks.length;
  $("#prpWm").checked = !!o.mark && WM.marks.some((m) => m.id === o.mark);
  if ($("#prpWm").checked) w.value = o.mark;
  $("#prpBody").classList.toggle("off", PRP.run);
  prpQueue(); prpResults(); prpButtons();
  $("#prpClose").textContent = PRP.run ? "Seguir trabajando" : "Cerrar"; $("#prpStopB").hidden = !PRP.run;
  $("#prpRev").hidden = PRP.run || !n || read === prpUse().length;
  $("#prpPick").hidden = PRP.run;
}
async function openPrep() {
  $("#revDlg").hidden = true; $("#prpBar").hidden = true;
  if (!PRP.run) { PRW.last = null; prpChip(); }
  try { WM.marks = (await api("/api/marcas")).marks; } catch (_) {}
  if (!PRP.run) { PRP.done = []; PRP.now = ""; try { await loadProjects(); } catch (_) {} }
  S.pages.forEach(normalizeState);
  prpFill(prpOpts()); prpDraw();
  $("#prpDlg").hidden = false;
}
$("#prpLang").onchange = (e) => { $("#srcLang").value = e.target.value; $("#srcLang").dispatchEvent(new Event("change")); };
$("#prpGo").onclick = prpRun;
$("#prpClose").onclick = () => { $("#prpDlg").hidden = true; };
$("#prpStopB").onclick = prpCancel;
$("#prpChipV").onclick = () => { if (prpOn()) { $("#prpDlg").hidden = false; prpFill(prpOpts()); prpDraw(); } else prpShow(); };
$("#prpChipX").onclick = () => { if (prpOn()) prpCancel(); else { PRW.last = null; prpChip(); } };
$("#prpRev").onclick = openReview;
$("#prpPick").onclick = () => { $("#prpDlg").hidden = true; openFolders(); };
$("#fldPrep").onclick = async () => { const was = S.project, done = await fldImport("new"); if (S.project === was) return; for (const d of done || []) if (d.id !== S.project) PRP.queue.add(d.id); PRP.res = []; openPrep(); };
$("#revClose").onclick = () => { $("#revDlg").hidden = true; };
$("#revGo").onclick = openPrep;
$("#prpList").onclick = openReview;
$("#prpPrev").onclick = () => prpGo(PRP.i - 1);
$("#prpNext").onclick = () => prpGo(PRP.i + 1);
$("#prpX").onclick = () => { $("#prpBar").hidden = true; };
$("#btnPrep").onclick = openPrep;
