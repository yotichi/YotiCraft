"use strict";
// ---------- coherencia de la serie: lo mismo traducido de varias formas (servidor: app/memoria.py) ----------
const CO = { items: [], hidden: new Set(), open: null, ai: [], st: new Map(), calls: 0, info: "", folds: new Set(["frase"]) };
const CO_SEC = { glosario: ["No sigue tu glosario", "Líneas donde el original trae un término del glosario y la traducción no."],
  nombre: ["Nombres escritos de varias formas", "Lo que puede ser a propósito viene sin marcar: otro trato («Rihito» en vez de «Rihito-kun») o sin guion."],
  ia: ["Términos que cambian de palabra (IA)", "Lo que encontró la IA: revísalo antes de corregir."],
  frase: ["Frases iguales traducidas distinto", "Muchas están bien así: depende de la escena y de quién habla. Vienen sin marcar."] };
const coKey = (x) => x.kind + "|" + x.term;
function coState(x) {  // lo elegido en cada una: la forma correcta y las líneas desmarcadas
  const k = coKey(x);
  if (!CO.st.has(k)) CO.st.set(k, { to: x.main, off: new Set(), on: new Set(), glos: false });
  return CO.st.get(k);
}
async function openCoherence() {
  $("#cohBack").hidden = true; $("#cohDlg").hidden = false;
  if (CO.series !== frProj().series) { CO.ai = []; CO.st.clear(); CO.open = null; CO.series = frProj().series; }
  await coLoad();
}
async function coLoad() {
  try {
    await bkFlush();
    const r = await api("/api/coherencia");
    CO.items = r.items; CO.hidden = new Set(r.hidden); CO.calls = r.ai_calls;
    const ser = seriesOf(frProj().series);
    $("#cohInfo").textContent = `«${ser ? ser.name : ""}»: ${r.chapters} capítulo(s), ${r.lines} textos. Esta revisión no usa la IA.`;
    $("#cohAiTxt").textContent = `Buscar también con la IA los términos que cambian de palabra (gasta ${r.ai_calls} consulta(s) más o menos)`;
  } catch (e) { $("#cohDlg").hidden = true; return toast(e.message, true); }
  coBuild();
}
const coRe = (f) => new RegExp(`(?<![\\p{L}\\p{N}_])${f.replace(/[.*+?^${}()|[\]\\\/-]/g, "\\$&").replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}_]|-\\p{L})`, "giu");
function coHits(x, r) {  // qué se cambia en esa línea
  const to = coState(x).to.trim(), it = { proj: r.proj, page: r.page, n: r.n, bub: r.bub, text: r.text, rich: r.rich };
  if (!to || !r.form || r.form === to) return [];
  if (r.proj === S.project) {
    const p = S.pages.find((q) => q.id === r.page), b = p && p.state.bubbles.find((q) => q.id === r.bub);
    if (b) { it.text = b.text; it.rich = b.rich; }
  }
  if (x.kind === "frase") return it.text === to ? [] : [{ it, s: 0, e: it.text.length, m: it.text, to }];
  return [...it.text.matchAll(coRe(r.form))].map((m) => ({ it, s: m.index, e: m.index + m[0].length, m: m[0], to: frUpper(m[0]) && !frUpper(r.form) ? to.toUpperCase() : to })).filter((h) => h.m !== h.to);
}
const coId = (r) => `${r.proj}|${r.page}|${r.bub}`;
const coWhy = (x, r) => (x.forms.find((f) => f.t === r.form) || {}).why || "";
// lo que puede ser a propósito (otro trato, sin guion, una frase según la escena) viene sin marcar
const coAsk = (x, r) => x.kind === "frase" || !!coWhy(x, r);
const coOn = (x, r) => coAsk(x, r) ? coState(x).on.has(coId(r)) : !coState(x).off.has(coId(r));
function coBuild() {
  const list = $("#cohList"), top = list.scrollTop, all = [...CO.items.filter((x) => x.kind === "glosario"), ...CO.items.filter((x) => x.kind === "nombre"), ...CO.ai, ...CO.items.filter((x) => x.kind === "frase")];
  list.innerHTML = "";
  let shown = 0, hid = 0;
  for (const kind of ["glosario", "nombre", "ia", "frase"]) {
    const xs = all.filter((x) => x.kind === kind), vis = xs.filter((x) => $("#cohHid").checked || !CO.hidden.has(coKey(x)));
    hid += xs.filter((x) => CO.hidden.has(coKey(x))).length;
    if (!vis.length) continue;
    shown += vis.length;
    const fold = CO.folds.has(kind), h = frEl("button", "coh-sec");
    h.append(frEl("span", "tw", fold ? "▸" : "▾"), frEl("b", "", CO_SEC[kind][0]), frEl("span", "lib-n", String(vis.length)));
    h.onclick = () => { fold ? CO.folds.delete(kind) : CO.folds.add(kind); coBuild(); };
    list.append(h);
    if (fold) continue;
    if (CO_SEC[kind][1]) list.append(frEl("div", "coh-help", CO_SEC[kind][1]));
    for (const x of vis) list.append(...coItem(x));
  }
  if (!shown) list.append(frEl("div", "lib-empty", "No encontré nada disparejo."));
  $("#cohHidRow").hidden = !hid; $("#cohHidTxt").textContent = `Mostrar los ${hid} ocultos`;
  $("#cohUndo").hidden = !FR.undo;
  $("#cohAi").hidden = !$("#cohUseAi").checked;
  list.scrollTop = top;
}
function coItem(x) {
  const k = coKey(x), open = CO.open === k, st = coState(x), head = frEl("div", "coh-it" + (open ? " open" : ""));
  const forms = frEl("span", "coh-forms", undefined, true);
  x.forms.slice(0, 6).forEach((f, i) => forms.append(frEl("span", "coh-f" + (f.t === x.main ? " main" : ""), `${f.t} · ${f.n}`)));
  const why = [...new Set(x.forms.map((f) => f.why).filter(Boolean))];
  if (x.forms.length > 6) forms.append(frEl("span", "coh-f", "…"));
  head.append(frEl("span", "tw", open ? "▾" : "▸"), frEl("span", "coh-t", x.term, true), forms);
  for (const w of why) head.append(frEl("span", "coh-why", w === "trato" ? "cambia el trato" : "sin guion"));
  if (x.none) head.append(frEl("span", "lib-n", `${x.none} sin él`));
  head.onclick = () => { CO.open = open ? null : k; coBuild(); };
  if (!open) return [head];
  const box = frEl("div", "coh-box"), row = frEl("div", "coh-to"), inp = frEl("input", "", undefined, true);
  inp.type = "text"; inp.value = st.to; inp.spellcheck = false;
  row.append(frEl("span", "", "La correcta:"), inp);
  for (const f of x.forms.slice(0, 8)) { const b = frEl("button", "small" + (f.t === st.to ? " on" : ""), f.t, true); b.onclick = () => { st.to = f.t; coBuild(); }; row.append(b); }
  box.append(row);
  if (x.rows.some((r) => coAsk(x, r) && r.form !== st.to)) {  // marcar o desmarcar todas de una vez
    const all = frEl("button", "small ghost", "Marcar todas"), none = frEl("button", "small ghost", "Ninguna");
    const set = (v) => { for (const r of x.rows) { const s = coAsk(x, r) ? st.on : st.off; (coAsk(x, r) ? v : !v) ? s.add(coId(r)) : s.delete(coId(r)); } draw(); };
    all.onclick = () => set(true); none.onclick = () => set(false);
    row.append(frEl("span", "spacer"), all, none);
  }
  const rows = frEl("div", "coh-rows"), act = frEl("div", "coh-act"), go = frEl("button", "primary"), draw = () => {
    rows.innerHTML = "";
    let n = 0, total = 0;
    for (const r of x.rows) {
      const hs = coHits(x, r);
      if (!hs.length) continue;
      total++;
      const l = frEl("div", "fr-row"), c = frEl("input");
      c.type = "checkbox"; c.checked = coOn(x, r); n += c.checked;
      c.onclick = (e) => e.stopPropagation();
      c.onchange = () => { const s = coAsk(x, r) ? st.on : st.off, add = coAsk(x, r) ? c.checked : !c.checked; add ? s.add(coId(r)) : s.delete(coId(r)); draw(); };
      l.append(c, coWhere(r), coCtx(hs, r)); l.title = "Ver en la página"; l.onclick = () => coGo(r);
      rows.append(l);
    }
    if (!total) rows.append(frEl("div", "lib-empty", "Con esa forma no hay nada que cambiar."));
    if (x.none) {
      const d = frEl("details"), s = frEl("summary", "", `${x.none} línea(s) donde no aparece (puede estar bien: a veces se omite)`);
      d.append(s);
      for (const r of x.rows.filter((q) => !q.form)) { const l = frEl("div", "fr-row"); l.append(coWhere(r), coCtx([], r)); l.title = "Ver en la página"; l.onclick = () => coGo(r); d.append(l); }
      rows.append(d);
    }
    go.textContent = n ? `Corregir las ${n} marcadas` : st.glos ? "Añadir al glosario" : "Corregir";
    go.disabled = !(n || st.glos) || CO.busy;
  };
  inp.oninput = () => { st.to = inp.value; draw(); };
  go.onclick = () => coFix(x);
  act.append(go);
  if (x.kind === "nombre" || x.kind === "ia") {
    const g = frEl("label", "chkline"), c = frEl("input");
    c.type = "checkbox"; c.checked = st.glos; c.onchange = () => { st.glos = c.checked; draw(); };
    g.title = "Las próximas traducciones de la serie lo usarán siempre así";
    g.append(c, frEl("span", "", "Añadirlo al glosario de la serie")); act.append(g);
  }
  const hide = CO.hidden.has(k), hb = frEl("button", "ghost small", hide ? "Volver a mostrarlo" : "Está bien así: ocultar");
  hb.onclick = async () => { hide ? CO.hidden.delete(k) : CO.hidden.add(k); CO.open = null; coBuild(); try { await api("/api/coherencia/ocultos", { method: "PUT", json: { keys: [...CO.hidden] } }); } catch (e) { toast(e.message, true); } };
  act.append(frEl("span", "spacer"), hb);
  draw(); box.append(rows, act);
  return [head, box];
}
function coWhere(r) { const w = frEl("span", "pg"); w.append(frEl("span", "", frChap(r.proj).split(" · ")[0], true), " · ", frEl("span", "", `pág. ${r.n}`)); return w; }
function coCtx(hs, r) {
  const box = frEl("span", "coh-c", undefined, true), one = (t) => t.replace(/\s+/g, " ");
  box.append(frEl("small", "", one(r.orig)));
  const c = frEl("span", "fr-ctx");
  let a = 0;
  const t = hs.length ? hs[0].it.text : r.text;
  for (const h of hs) { c.append(one(t.slice(a, h.s)), frEl("del", "", one(h.m)), frEl("ins", "", one(h.to))); a = h.e; }
  c.append(one(t.slice(a))); box.append(c);
  return box;
}
async function coGo(r) {
  try {
    if (r.proj !== S.project) { await bkFlush(); if (!(await openProject(r.proj))) return; }
    if (S.cur !== r.page) await openPage(r.page);
    $("#cohDlg").hidden = true; $("#cohBack").hidden = false;
    const b = curPage() && curPage().state.bubbles.find((q) => q.id === r.bub);
    if (b) { select({ kind: "text", id: b.id }); const [x, y] = imgToScr(b.box[0] + b.box[2] / 2, b.box[1] + b.box[3] / 2);
      if (x < 40 || y < 40 || x > vp.clientWidth - 40 || y > vp.clientHeight - 40) { placeView(b.box[0] + b.box[2] / 2, b.box[1] + b.box[3] / 2, vp.clientWidth / 2, vp.clientHeight / 2); S.fitted = false; render2(); drawUI(); } }
  } catch (e) { toast(e.message, true); }
}
async function coFix(x) {
  if (CO.busy || FR.busy) return;
  if (S.busy || jobBusy()) return toast("Espera a que termine lo que se está haciendo.", true);
  const st = coState(x), hits = x.rows.filter((r) => coOn(x, r)).flatMap((r) => coHits(x, r)), list = frChanges(hits);
  if (list.length && !confirm(`¿Corregir ${list.length} texto(s) en ${new Set(hits.map((h) => h.it.proj)).size} capítulo(s)?\n\nAntes se guarda una versión de cada capítulo, y también podrás deshacerlo desde aquí.`)) return;
  CO.busy = true;
  try {
    let done = [];
    if (list.length) {
      done = await frApply(list, "Corregir la coherencia", "Antes de corregir la coherencia");
      FR.undo = done.length ? done : null;
    }
    if (st.glos) {
      const ser = seriesOf(frProj().series), old = ser.glossary || "", line = `${x.term} = ${st.to.trim()}`;
      const r = await api("/api/textos", { method: "POST", json: { changes: [{ series: ser.id, old, text: (old.trim() ? old.replace(/\s+$/, "") + "\n" : "") + line }] } });
      if (!r.done) throw new Error("El glosario cambió mientras tanto: inténtalo de nuevo.");
      await loadProjects();
    }
    const miss = list.length - done.length;
    toast((list.length ? `${done.length} texto(s) corregidos.` : "Añadido al glosario.") + (miss ? ` ${miss} no se tocaron porque alguien los cambió o los está editando.` : ""), !!miss, 6000);
    CO.ai = CO.ai.filter((q) => q !== x); CO.st.delete(coKey(x)); CO.open = null;
  } catch (e) { toast(e.message, true); }
  CO.busy = false;
  await coLoad();
}
async function coAi() {
  if (S.busy || jobBusy()) return toast("Espera a que termine lo que se está haciendo.", true);
  $("#cohAi").disabled = true; jobStart("la búsqueda con la IA");
  const found = [];
  try {
    for (let i = 0; i < CO.calls; i++) {
      jobCheck();
      $("#cohAi").textContent = `Buscando ${i + 1}/${CO.calls}…`;
      found.push(...(await api("/api/coherencia/ia", { method: "POST", job: true, json: { part: i, target: $("#tgtLang").value } })).items);
    }
    toast(found.length ? `La IA encontró ${found.length} término(s).` : "La IA no encontró términos disparejos.");
  } catch (e) { toast(isCancel(e) ? "Búsqueda cancelada." : e.message, !isCancel(e)); }
  jobEnd();
  if (found.length) { CO.ai = found; CO.folds.delete("ia"); }
  $("#cohAi").disabled = false; $("#cohAi").textContent = "Buscar con la IA";
  coBuild();
}
$("#cohUseAi").onchange = () => { $("#cohAi").hidden = !$("#cohUseAi").checked; };
$("#cohAi").onclick = coAi;
$("#cohHid").onchange = coBuild;
$("#cohUndo").onclick = async () => { await frUndoLast(); await coLoad(); };
$("#cohClose").onclick = () => { $("#cohDlg").hidden = true; };
$("#cohBack").onclick = openCoherence;
