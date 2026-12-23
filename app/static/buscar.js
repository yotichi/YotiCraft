"use strict";
// ---------- buscar y reemplazar: esta página, el capítulo o toda la serie (servidor: app/buscar.py) ----------
// Los textos de la serie se piden una vez y se busca aquí. El capítulo abierto se lee siempre de la pantalla (S.pages).
// Un resultado: {it: el texto donde está, s, e: desde y hasta dónde}. it: {proj, page, n, bub, text, rich, live} o {glos, id, text}
const FR = { chaps: [], glos: "", hits: [], i: 0, went: false, off: new Set(), seq: 0, undo: null, timer: 0, busy: false, loaded: "" };
const frEl = (tag, cls, txt, raw) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; if (raw) e.setAttribute("translate", "no"); return e; };
const frProj = () => S.projects.find((x) => x.id === S.project) || {};
const frKey = (h) => `${h.it.glos || h.it.proj}|${h.it.page || h.it.id}|${h.it.bub || ""}|${h.s}`;
const frChap = (id) => { const q = S.projects.find((x) => x.id === id); return q ? chapterLabel(q) : ""; };

function frLive() {  // el capítulo abierto, tal como está ahora
  return { id: S.project, glossary: frProj().glossary || "", pages: S.pages.map((p, i) => ({ id: p.id, n: i + 1,
    b: ((p.state || {}).bubbles || []).filter((b) => (b.text || "").trim()).map((b) => ({ id: b.id, text: b.text, rich: b.rich })) })) };
}
async function frLoad() {
  const scope = $("#frScope").value, ser = frProj().series || "";
  FR.loaded = scope + "|" + S.project;
  if (scope !== "series") { FR.chaps = []; FR.glos = ""; return; }
  const r = await api("/api/textos?serie=" + encodeURIComponent(ser));
  FR.chaps = r.chapters; FR.glos = r.glossary;
}
function frItems() {
  const scope = $("#frScope").value, live = frLive(), out = [], q = frProj();
  const chaps = scope === "series" ? chaptersOf(q.series || NO_SERIES).map((x) => x.id === S.project ? live : FR.chaps.find((c) => c.id === x.id)).filter(Boolean) : [live];
  for (const c of chaps) for (const p of c.pages) {
    if (scope === "page" && p.id !== S.cur) continue;
    for (const b of p.b) out.push({ proj: c.id, page: p.id, n: p.n, bub: b.id, text: b.text, rich: b.rich, live: c === live, src: b });
  }
  if (scope === "series" && FR.glos) out.push({ glos: "serie", id: q.series, text: FR.glos });
  if (scope !== "page") for (const c of chaps) if ((c.glossary || "").trim()) out.push({ glos: "cap", id: c.id, text: c.glossary });
  return out;
}
function frRegex() {
  const t = $("#frFind").value.trim();
  if (!t) return null;
  const src = t.replace(/[.*+?^${}()|[\]\\\/-]/g, "\\$&").replace(/\s+/g, "\\s+");  // un nombre puede estar partido en dos líneas
  return new RegExp($("#frWord").checked ? `(?<![\\p{L}\\p{N}_])${src}(?![\\p{L}\\p{N}_])` : src, $("#frCase").checked ? "gu" : "giu");
}
const frUpper = (t) => t.length > 1 && t === t.toUpperCase() && t !== t.toLowerCase();
function frRep(m) {  // GRITADO se queda en mayúsculas, salvo que se busque distinguiéndolas
  const r = $("#frRep").value;
  return !$("#frCase").checked && frUpper(m) && !frUpper($("#frFind").value.trim()) ? r.toUpperCase() : r;
}
function frSearch(from) {
  const re = frRegex(), hits = [];
  if (re) for (const it of frItems()) for (const m of it.text.matchAll(re)) if (m[0]) hits.push({ it, s: m.index, e: m.index + m[0].length, m: m[0] });
  FR.hits = hits;
  if (from) {  // después de reemplazar: el que sigue
    const order = frItems().map((x) => frKey({ it: x, s: 0 })), at = order.indexOf(frKey({ it: from.it, s: 0 }));
    const k = hits.findIndex((h) => { const o = order.indexOf(frKey({ it: h.it, s: 0 })); return o > at || (o === at && h.s >= from.s); });
    FR.i = k < 0 ? 0 : k;
  } else {  // al escribir: el primero desde la página abierta
    const n = S.pages.findIndex((p) => p.id === S.cur) + 1;
    const k = hits.findIndex((h) => h.it.live && h.it.n >= n);
    FR.i = Math.max(0, k); FR.went = false;
  }
  frShow();
}
const frLater = () => { FR.off.clear(); clearTimeout(FR.timer); FR.timer = setTimeout(() => frSearch(), 120); };
const frWhere = (it) => it.glos === "serie" ? "Glosario de la serie" : it.glos ? "Glosario del capítulo" : `pág. ${it.n}`;
function frContext(h, to) {  // «…el rey [Kenji→Kenyi] no vino…»
  const t = h.it.text, a = Math.max(0, h.s - 32), z = Math.min(t.length, h.e + 32), box = frEl("span", "fr-ctx", undefined, true), one = (x) => x.replace(/\s+/g, " ");
  box.append((a ? "…" : "") + one(t.slice(a, h.s)));
  box.append(frEl(to ? "del" : "mark", "", one(h.m)));
  if (to) box.append(frEl("ins", "", frRep(h.m) || "∅"));
  box.append(one(t.slice(h.e, z)) + (z < t.length ? "…" : ""));
  return box;
}
const frTo = () => $("#frRep").value !== "" || FR.typedRep;
function frShow() {
  const n = FR.hits.length, h = FR.hits[FR.i], q = $("#frFind").value.trim();
  $("#frCount").textContent = q ? `${n ? FR.i + 1 : 0}/${n}` : "";
  $("#frCount").classList.toggle("none", !!q && !n);
  for (const id of ["#frPrev", "#frNext"]) $(id).disabled = !n;
  const now = $("#frNow");
  now.innerHTML = "";
  if (h) {
    const w = frEl("div", "fr-where");
    if ($("#frScope").value === "series" && !(h.it.glos === "serie")) w.append(frEl("b", "", frChap(h.it.proj || h.it.id), true), " · ");
    w.append(frEl("span", "", frWhere(h.it)));
    now.append(w, frContext(h, frTo()));
  } else if (q) now.append(frEl("span", "muted", "No aparece."));
  const pick = FR.hits.filter((x) => !FR.off.has(frKey(x))).length;
  $("#frOne").disabled = !h || FR.busy; $("#frAll").disabled = !pick || FR.busy;
  $("#frAll").textContent = pick === n || !n ? "Reemplazar todas" : `Reemplazar las ${pick} marcadas`;
  $("#frUndo").hidden = !FR.undo;
  if (!$("#frList").hidden) frList();
  const r = $("#frBox").getBoundingClientRect();  // al abrir la lista, que no se salga por abajo
  if (r.bottom > innerHeight && r.top > 0) frPut(r.left, Math.max(0, innerHeight - r.height - 8));
}
function frList() {
  const box = $("#frList");
  const top = box.scrollTop;
  box.innerHTML = "";
  let last = null, chk = null;
  FR.hits.slice(0, 600).forEach((h, i) => {
    const g = h.it.glos === "serie" ? "s" : h.it.proj || h.it.id;
    if (g !== last) {
      last = g;
      const mine = FR.hits.filter((x) => (x.it.glos === "serie" ? "s" : x.it.proj || x.it.id) === g), hd = frEl("label", "fr-chap");
      chk = frEl("input"); chk.type = "checkbox"; chk.checked = mine.some((x) => !FR.off.has(frKey(x)));
      chk.onchange = (e) => { for (const x of mine) e.target.checked ? FR.off.delete(frKey(x)) : FR.off.add(frKey(x)); frShow(); };
      hd.append(chk, g === "s" ? frEl("span", "nm", "Glosario de la serie") : frEl("span", "nm", frChap(g), true), frEl("span", "lib-n", String(mine.length)));
      box.append(hd);
    }
    const row = frEl("div", "fr-row" + (i === FR.i ? " on" : "")), c = frEl("input");
    c.type = "checkbox"; c.checked = !FR.off.has(frKey(h)); c.title = "Incluirla al reemplazar todas";
    c.onclick = (e) => e.stopPropagation();
    c.onchange = () => { c.checked ? FR.off.delete(frKey(h)) : FR.off.add(frKey(h)); frShow(); };
    row.append(c, frEl("span", "pg", h.it.glos ? "glosario" : `pág. ${h.it.n}`), frContext(h, frTo()));
    row.onclick = () => frGo(i);
    box.append(row);
  });
  if (FR.hits.length > 600) box.append(frEl("div", "lib-empty", `Se muestran las primeras 600 de ${FR.hits.length}. «Reemplazar todas» las incluye todas.`));
  box.scrollTop = top;
  const on = box.querySelector(".fr-row.on");
  if (on) on.scrollIntoView({ block: "nearest" });
}
// ir a un resultado: abre su capítulo y su página si hace falta, y elige el texto
async function frGo(i) {
  const n = FR.hits.length;
  if (!n) return;
  FR.i = ((i % n) + n) % n; FR.went = true;
  frShow();
  const seq = ++FR.seq, h = FR.hits[FR.i];
  if (h.it.glos) return;
  await new Promise((r) => setTimeout(r, h.it.live ? 0 : 220));  // pasando rápido, no se abre cada capítulo del camino
  if (seq !== FR.seq) return;
  while (FR.opening) await FR.opening;
  if (seq !== FR.seq) return;
  try {
    if (h.it.proj !== S.project) {
      FR.opening = (async () => {
        await bkFlush();
        const was = frLive(), k = FR.chaps.findIndex((c) => c.id === was.id);
        if (k >= 0) FR.chaps[k] = was;
        FR.moving = true;
        try { return await openProject(h.it.proj); } finally { FR.moving = false; }
      })();
      let ok;
      try { ok = await FR.opening; } finally { FR.opening = null; }
      if (!ok || seq !== FR.seq) return;
      FR.loaded = $("#frScope").value + "|" + S.project;
      const key = frKey(h);
      frSearch(); const k = FR.hits.findIndex((x) => frKey(x) === key);
      if (k >= 0) FR.i = k;
      FR.went = true; frShow();
    }
    if (S.cur !== h.it.page) await openPage(h.it.page);
    if (seq !== FR.seq) return;
    const b = curPage() && curPage().state.bubbles.find((x) => x.id === h.it.bub);
    if (!b) return;
    select({ kind: "text", id: b.id });
    const [x, y] = imgToScr(b.box[0] + b.box[2] / 2, b.box[1] + b.box[3] / 2), m = 40;
    if (x < m || y < m || x > vp.clientWidth - m || y > vp.clientHeight - m) { placeView(b.box[0] + b.box[2] / 2, b.box[1] + b.box[3] / 2, vp.clientWidth / 2, vp.clientHeight / 2); S.fitted = false; render2(); drawUI(); }
    frDodge(b);
  } catch (e) { toast(e.message, true); }
}
// el panel se corre a la esquina donde menos tape el texto encontrado (si lo arrastraste, se queda donde lo dejaste)
function frPut(x, y) {
  const el = $("#frBox");
  el.style.left = clamp(x, 0, Math.max(0, innerWidth - el.offsetWidth)) + "px"; el.style.top = clamp(y, 0, Math.max(0, innerHeight - 60)) + "px";
  el.style.right = "auto"; el.style.transform = "none";
}
function frDodge(b) {
  if (FR.pinned || $("#frBox").hidden) return;
  const v = vp.getBoundingClientRect(), el = $("#frBox"), w = el.offsetWidth, h = el.offsetHeight, now = el.getBoundingClientRect(), m = 8;
  const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([a, c]) => imgToScr(b.box[0] + a * b.box[2], b.box[1] + c * b.box[3])), xs = pts.map((q) => q[0] + v.left), ys = pts.map((q) => q[1] + v.top);
  const T = [Math.min(...xs), Math.min(...ys) - 24, Math.max(...xs), Math.max(...ys)];
  const over = (x, y) => Math.max(0, Math.min(x + w, T[2]) - Math.max(x, T[0])) * Math.max(0, Math.min(y + h, T[3]) - Math.max(y, T[1]));
  let best = [now.left, now.top], cost = over(...best);
  if (!cost) return;
  for (const [x, y] of [[v.right - w - m, v.top + m], [v.left + m, v.top + m], [v.right - w - m, v.bottom - h - m], [v.left + m, v.bottom - h - m]]) {
    const c = over(x, Math.max(v.top, y));
    if (c < cost) { cost = c; best = [x, Math.max(v.top, y)]; }
  }
  frPut(...best);
}
$("#frGrip").onpointerdown = (e) => {
  const q = $("#frBox").getBoundingClientRect(), dx = e.clientX - q.left, dy = e.clientY - q.top, g = $("#frGrip");
  e.preventDefault(); g.setPointerCapture(e.pointerId);
  g.onpointermove = (ev) => { FR.pinned = true; frPut(ev.clientX - dx, ev.clientY - dy); };
  g.onpointerup = g.onpointercancel = () => { g.onpointermove = null; };
};
const frStep = (d) => { if (FR.hits.length) frGo(FR.went ? FR.i + d : FR.i); };

// ---------- reemplazar ----------
function frChanges(hits) {  // un cambio por texto, aunque la palabra esté varias veces. El formato por partes se conserva
  const by = new Map();
  for (const h of hits) { const k = frKey({ it: h.it, s: 0 }); if (!by.has(k)) by.set(k, []); by.get(k).push(h); }
  return [...by.values()].map((hs) => {
    const it = hs[0].it, arr = richChars({ text: it.text, rich: it.rich });
    let t = it.text;
    for (const h of [...hs].sort((a, b) => b.s - a.s)) {
      const r = h.to !== undefined ? h.to : frRep(h.m);
      t = t.slice(0, h.s) + r + t.slice(h.e);
      arr.splice(h.s, h.e - h.s, ...new Array(r.length).fill(arr[h.s]));
    }
    const R = richPack(arr);
    return { it, old: it.text, oldRich: it.rich, text: t, rich: R.length ? { t, r: R } : undefined, n: hs.length };
  }).filter((c) => c.text !== c.old);
}
async function frApply(list, label, version) {  // devuelve los que se pudieron aplicar
  const done = [], far = [], pages = new Map();
  const live = list.filter((c) => !c.it.glos && c.it.proj === S.project);
  if (version && live.length) await verBefore(version);
  for (const c of list) {
    if (c.it.glos || c.it.proj !== S.project) { far.push(c); continue; }
    const p = S.pages.find((x) => x.id === c.it.page), b = p && p.state.bubbles.find((x) => x.id === c.it.bub);
    if (!b || b.text !== c.old || lockOwner(p, b.id)) continue;
    if (!pages.has(p)) { pages.set(p, 1); hist(p); }
    b.text = c.text;
    if (c.rich) b.rich = c.rich; else delete b.rich;
    done.push(c);
  }
  for (const p of pages.keys()) { commit(p, label); persist(p, 0); }
  if (pages.has(curPage())) { await preload(curPage()); render2(); refreshPanels(); }
  if (far.length) {
    const r = await api("/api/textos", { method: "POST", json: { label: version || "", changes: far.map((c) => c.it.glos === "serie" ? { series: c.it.id, old: c.old, text: c.text }
      : c.it.glos ? { project: c.it.id, glossary: true, old: c.old, text: c.text }
      : { project: c.it.proj, page: c.it.page, bubble: c.it.bub, old: c.old, text: c.text, rich: c.rich }) } });
    const no = new Set(r.skipped);
    done.push(...far.filter((_, i) => !no.has(i)));
    if (far.some((c) => c.it.glos)) await loadProjects();
    await frLoad();
  }
  return done;
}
async function frReplace(all) {
  if (FR.busy) return;
  if (S.busy || jobBusy()) return toast("Espera a que termine lo que se está haciendo.", true);
  clearTimeout(FR.timer);
  const was = FR.hits[FR.i];
  if (all) {
    frSearch(was ? { it: was.it, s: was.s } : null);  // con lo que hay ahora
    const hits = FR.hits.filter((h) => !FR.off.has(frKey(h))), ch = new Set(hits.filter((h) => h.it.glos !== "serie").map((h) => h.it.proj || h.it.id));
    if (!hits.length) return;
    const to = $("#frRep").value, find = $("#frFind").value.trim();
    if (!confirm((to ? `¿Reemplazar «${find}» por «${to}» ${hits.length} veces en ${ch.size} capítulo(s)?` : `¿Quitar «${find}» ${hits.length} veces en ${ch.size} capítulo(s)? No escribiste con qué reemplazarlo.`)
      + "\n\nAntes se guarda una versión de cada capítulo, y también podrás deshacerlo desde aquí.")) return;
    return frRun(hits, null, "Antes de buscar y reemplazar");
  }
  if (!was) return;
  if (!FR.went) return frGo(FR.i);  // primero se muestra en la página; el siguiente toque lo cambia
  if (!$("#frRep").value && !confirm(`¿Quitar «${was.m}» de este texto? No escribiste con qué reemplazarlo.`)) return;
  await frRun([was], { it: was.it, s: was.s + frRep(was.m).length });
}
async function frRun(hits, next, version) {
  FR.busy = true; frShow();
  try {
    const list = frChanges(hits), done = await frApply(list, "Buscar y reemplazar", version), n = done.reduce((a, c) => a + c.n, 0);
    if (version) {
      FR.undo = done.length ? done : null;
      const miss = list.length - done.length;
      toast(`${n} reemplazo(s) hechos.${miss ? ` ${miss} texto(s) no se tocaron porque alguien los cambió o los está editando.` : ""}`, !!miss, 6000);
    } else if (!done.length && list.length) toast("Ese texto cambió o lo está editando otra persona: no se tocó.", true);
    else if (!list.length) toast("Queda igual: no hay nada que cambiar.");
  } catch (e) { toast(e.message, true); }
  FR.busy = false; FR.off.clear();
  frSearch(next || undefined);
  if (next && FR.hits.length) frGo(FR.i);
}
async function frUndoLast() {
  const l = FR.undo;
  if (!l || FR.busy) return;
  if (S.busy || jobBusy()) return toast("Espera a que termine lo que se está haciendo.", true);
  FR.busy = true;
  try {
    const back = l.map((c) => ({ it: c.it, old: c.text, text: c.old, rich: c.oldRich, n: c.n })), done = await frApply(back, "Deshacer el reemplazo");
    FR.undo = null;
    const miss = back.length - done.length;
    toast(miss ? `Deshecho, menos ${miss} texto(s) que cambiaron después.` : "Reemplazo deshecho.", !!miss);
  } catch (e) { toast(e.message, true); }
  FR.busy = false;
  frSearch();
}

// ---------- abrir y cerrar ----------
async function openFind() {
  const q = frProj(), sc = $("#frScope"), o = sc.querySelector('[value="series"]');
  o.disabled = !q.series;
  if (!q.series && sc.value === "series") sc.value = "chapter";
  const t = String(getSelection() || "").trim();  // lo que esté marcado en un texto, listo para buscar
  $("#frBox").hidden = false;
  if (!FR.pinned) { const v = vp.getBoundingClientRect(); frPut(v.right - $("#frBox").offsetWidth - 8, v.top + 8); }
  if (t && t.length < 60 && !/\n/.test(t)) $("#frFind").value = t;
  $("#frFind").focus(); $("#frFind").select();
  try { await frLoad(); } catch (e) { toast(e.message, true); }
  frSearch();
}
function closeFind() { $("#frBox").hidden = true; FR.seq++; }
$("#frFind").oninput = frLater;
$("#frRep").oninput = () => { FR.typedRep = $("#frRep").value !== ""; frShow(); };
$("#frCase").onchange = $("#frWord").onchange = () => { FR.off.clear(); frSearch(); };
$("#frScope").onchange = async () => { FR.off.clear(); try { await frLoad(); } catch (e) { toast(e.message, true); } frSearch(); };
$("#frNext").onclick = () => frStep(1);
$("#frPrev").onclick = () => frStep(-1);
$("#frOne").onclick = () => frReplace(false);
$("#frAll").onclick = () => frReplace(true);
$("#frUndo").onclick = frUndoLast;
$("#frClose").onclick = closeFind;
$("#frMore").onclick = () => { $("#frList").hidden = !$("#frList").hidden; $("#frMore").textContent = $("#frList").hidden ? "Ver la lista" : "Ocultar la lista"; frShow(); };
$("#frBox").addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") return;
  e.stopPropagation();
  if (e.key === "Escape") closeFind();
  else if (e.key === "Enter" && e.target.id === "frFind") { e.preventDefault(); clearTimeout(FR.timer); if (!FR.hits.length || !FR.went) { frSearch(); frStep(0); } else frStep(e.shiftKey ? -1 : 1); }
  else if (e.key === "Enter" && e.target.id === "frRep") { e.preventDefault(); frReplace(false); }
});
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "f") return;
  if (document.querySelector(".modal:not([hidden])")) return;
  e.preventDefault(); e.stopPropagation(); openFind();
}, true);
// si se cambia de capítulo o de página por otro lado, el panel sigue al día
setInterval(async () => {
  if ($("#frBox").hidden || FR.busy || FR.opening || FR.moving) return;
  const k = $("#frScope").value + "|" + S.project;
  if (k !== FR.loaded) { try { await frLoad(); } catch (_) { return; } frSearch(); FR.page = S.cur; }
  else if ($("#frScope").value === "page" && FR.page !== S.cur) { FR.page = S.cur; frSearch(); }
}, 700);
