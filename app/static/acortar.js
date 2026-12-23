"use strict";
// ---------- acortar: versiones más cortas (IA) de los textos que no entran en su globo ----------
// La IA propone y aquí se mide de verdad si cada versión entra con el tamaño que tiene el texto. Elige la persona.
const SHO = { rows: [], tight: 1, busy: false };
const shoSize = (p, b) => b.size || Math.round((prpOpts().size || Math.round(28 * prpW() / 850)) * p.w / prpW());
function shoFit(p, b, text) {  // el tamaño en que entraría ese texto en su caja, sin cambiar nada
  const k = { text: b.text, rich: b.rich, size: b.size, _auto: b._auto };
  b.text = text; delete b.rich; b.size = null; b._auto = null;
  try { return nszFit(p, b); } finally {
    Object.assign(b, k);
    if (k.rich === undefined) delete b.rich;
  }
}
const shoOk = (r, text) => shoFit(r.p, r.b, text) * 1.05 + 0.5 >= r.size;
function shoAsk(r) {  // cuántas letras caben: el espacio va con el cuadrado del tamaño
  const t = r.b.text.replace(/\s+/g, " ").trim(), k = Math.min(1, shoFit(r.p, r.b, r.b.text) / r.size);
  const long = t.split(" ").reduce((a, w) => (w.length > a.length ? w : a), ""), wf = shoFit(r.p, r.b, long);
  return { id: r.b.id, orig: r.b.orig || "", text: t, 
    // en una caja mínima no cabe nada con sentido: no se pide menos de un tercio (ahí toca achicar la letra o agrandar la caja)
    max: Math.max(4, Math.floor(t.length * Math.max(0.33, k * k * 0.95 * SHO.tight))), word: wf * 1.05 + 0.5 < r.size ? Math.max(5, Math.floor(long.length * wf / r.size)) : 0 };
}
async function openShorten(list) {  // [[página, texto], …]
  if (SHO.busy) return;
  if (S.busy || jobBusy()) return toast("Espera a que termine lo que se está haciendo.", true);
  list = list || prpCollect().filter((x) => x.kind === "over").map((x) => { const p = S.pages.find((q) => q.id === x.page); return [p, p.state.bubbles.find((q) => q.id === x.bub)]; });
  if (!list.length) return toast("Todos los textos entran en su globo.");
  SHO.back = !$("#revDlg").hidden; SHO.tight = 1;
  for (const [p] of list) { tagPageWidth(p); await fontsForPage(p); }
  await document.fonts.ready;
  SHO.rows = list.map(([p, b]) => ({ p, b, size: shoSize(p, b), old: b.text, text: b.text, opts: [], on: false }));
  $("#revDlg").hidden = true; $("#shoDlg").hidden = false;
  await shoLoad(SHO.rows);
}
async function shoLoad(rows) {
  if (!rows.length) return;
  SHO.busy = true; shoDraw(); jobStart("la búsqueda de versiones más cortas");
  try {
    const r = await api("/api/shorten", { method: "POST", job: true, json: { items: rows.map(shoAsk), opts: langOpts() } });
    let none = 0;
    for (const x of rows) {
      const got = r.options[x.b.id] || [];
      x.opts = [...new Set([...x.opts, ...got])];
      if (!got.length) none++;
      const fit = got.filter((t) => shoOk(x, t)).sort((a, b) => b.length - a.length)[0];  // la que menos cambia de las que entran
      if (fit) { x.text = fit; x.on = true; }
    }
    if (none) toast(`La IA no dio versiones para ${none} texto(s): prueba con «Pedir otras».`, true);
  } catch (e) { if (!isCancel(e)) toast(e.message, true, 8000); }
  jobEnd(); SHO.busy = false; shoDraw();
}
function shoDraw() {
  const box = $("#shoList"), top = box.scrollTop;
  box.innerHTML = "";
  for (const r of SHO.rows) box.append(shoRow(r));
  box.scrollTop = top;
  shoButtons();
}
function shoButtons() {
  const n = SHO.rows.filter((r) => r.on && r.text.trim() && r.text !== r.old).length, bad = SHO.rows.filter((r) => !shoOk(r, r.text)).length;
  $("#shoInfo").textContent = SHO.busy ? "La IA está buscando versiones más cortas…" : `${SHO.rows.length} texto(s). Elige una versión o escribe la tuya; solo se cambian los marcados.`;
  $("#shoGo").disabled = SHO.busy || !n; $("#shoGo").textContent = n ? `Cambiar los ${n} marcados` : "Cambiar";
  $("#shoMore").hidden = !bad; $("#shoMore").disabled = SHO.busy; $("#shoMore").textContent = `Pedir otras para los ${bad} que no entran`;
}
function shoRow(r) {
  const row = frEl("div", "sho-row"), c = frEl("input"), main = frEl("div", "sho-m"), head = frEl("div", "sho-h"), ta = frEl("textarea", "", undefined, true), fit = frEl("small", "sho-fit"), ops = frEl("div", "sho-o");
  c.type = "checkbox"; c.checked = r.on; c.onchange = () => { r.on = c.checked; shoButtons(); };
  head.append(frEl("span", "pg", `pág. ${S.pages.indexOf(r.p) + 1}`), frEl("span", "sho-orig", (r.b.orig || "").replace(/\s+/g, " "), true), fit);
  ta.rows = 2; ta.value = r.text; ta.spellcheck = false;
  const show = () => {
    const f = Math.floor(shoFit(r.p, r.b, r.text)), ok = shoOk(r, r.text);
    fit.textContent = ok ? `entra a ${r.size} px` : `no entra: cabe a ${f} px`; fit.className = "sho-fit " + (ok ? "ok" : "no");
    for (const b of ops.children) b.classList.toggle("on", b.dataset.t === r.text);
    shoButtons();
  };
  ta.oninput = () => { r.text = ta.value; r.on = c.checked = r.text !== r.old; show(); };
  for (const t of [r.old, ...r.opts]) {
    const b = frEl("button", "small" + (shoOk(r, t) ? " fits" : ""), t.replace(/\s+/g, " "), true);
    b.dataset.t = t; b.title = t === r.old ? "Como está ahora" : shoOk(r, t) ? "Entra en su globo" : "No entra con ese tamaño";
    b.onclick = () => { r.text = ta.value = t; r.on = c.checked = t !== r.old; show(); };
    ops.append(b);
  }
  main.append(head, ta, ops);
  if (richRanges(r.b)) main.append(frEl("small", "sho-fit no", "Tiene letras con formato propio: al cambiarlo se pierde."));
  row.append(c, main); show();
  return row;
}
async function shoApply() {
  const rows = SHO.rows.filter((r) => r.on && r.text.trim() && r.text !== r.old), pages = new Map();
  if (!rows.length || SHO.busy) return;
  if (new Set(rows.map((r) => r.p)).size > 1) await verBefore("Antes de acortar textos");
  let n = 0;
  for (const r of rows) {
    // la página pudo cambiar mientras tanto (otra persona, o volver atrás)
    const p = S.pages.find((q) => q.id === r.p.id), b = p && p.state.bubbles.find((q) => q.id === r.b.id);
    if (!b || b.text !== r.old || lockOwner(p, b.id)) continue;
    if (!pages.has(p)) { hist(p); pages.set(p, 1); }
    b.text = r.text.trim(); delete b.rich; b._auto = null; n++;
  }
  for (const p of pages.keys()) { commit(p, "Acortar textos"); persist(p, 0); }
  if (pages.has(curPage())) { render2(); refreshPanels(); }
  toast(`${n} texto(s) acortados.` + (n < rows.length ? ` ${rows.length - n} no se tocaron porque cambiaron mientras tanto.` : ""), n < rows.length);
  shoClose();
}
function shoClose() { if (SHO.busy) return jobCancel(); $("#shoDlg").hidden = true; if (SHO.back) openReview(); }
$("#shoClose").onclick = shoClose;
$("#shoGo").onclick = shoApply;
$("#shoMore").onclick = () => { SHO.tight *= 0.85; shoLoad(SHO.rows.filter((r) => !shoOk(r, r.text))); };

// ---------- lo que aprende de tus correcciones (servidor: app/memoria.py, learner) ----------
const LRN = { items: [], off: new Set(), t: 0 };
const lrnKey = (r) => `${r.proj}|${r.page}|${r.bub}`;
async function openLearn() {
  try {
    await bkFlush();
    const r = await api("/api/correcciones");
    LRN.items = r.items; LRN.off = new Set(r.off); LRN.known = r.known;
  } catch (e) { return toast(e.message, true); }
  $("#lrnOn").checked = $("#optLearn").checked;
  $("#lrnDlg").hidden = false;
  lrnDraw();
}
function lrnDraw() {
  const box = $("#lrnList"), n = LRN.items.filter((r) => !LRN.off.has(lrnKey(r))).length;
  box.innerHTML = "";
  $("#lrnInfo").textContent = LRN.items.length ? `${LRN.items.length} corrección(es) en ${LRN.known} textos traducidos; ${n} se usan como ejemplo.`
    : "Todavía no hay correcciones guardadas. Se anotan solas en lo que traduzcas desde ahora.";
  for (const r of LRN.items.slice(0, 500)) {
    const row = frEl("div", "fr-row" + (LRN.off.has(lrnKey(r)) ? " lrn-off" : "")), c = frEl("input"), t = frEl("span", "coh-c", undefined, true), x = frEl("span", "fr-ctx"), one = (s) => s.replace(/\s+/g, " ");
    c.type = "checkbox"; c.checked = !LRN.off.has(lrnKey(r)); c.title = "Usarla como ejemplo";
    c.onclick = (e) => e.stopPropagation();
    c.onchange = () => { c.checked ? LRN.off.delete(lrnKey(r)) : LRN.off.add(lrnKey(r)); lrnDraw(); clearTimeout(LRN.t); LRN.t = setTimeout(lrnSave, 400); };
    x.append(frEl("del", "", one(r.ai)), " ", frEl("ins", "", one(r.text)));
    t.append(frEl("small", "", one(r.orig)), x);
    row.append(c, coWhere(r), t); row.title = "Ver en la página";
    row.onclick = async () => { await coGo(r); $("#cohBack").hidden = true; $("#lrnDlg").hidden = true; };
    box.append(row);
  }
  if (LRN.items.length > 500) box.append(frEl("div", "lib-empty", `Se muestran las 500 más nuevas de ${LRN.items.length}.`));
}
async function lrnSave() { try { await api("/api/correcciones", { method: "PUT", json: { off: [...LRN.off] } }); } catch (e) { toast(e.message, true); } }
$("#lrnOn").onchange = () => { $("#optLearn").checked = $("#lrnOn").checked; saveOpts(); };
$("#lrnClose").onclick = () => { $("#lrnDlg").hidden = true; };
