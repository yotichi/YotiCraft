"use strict";
// ---------- versiones anteriores, papelera, archivos .yoti y copias automáticas (servidor: app/respaldo.py) ----------
const BK = { poll: 0, vers: [], back: null };
const bkEl = (tag, cls, txt, raw) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; if (raw) e.setAttribute("translate", "no"); return e; };
const bkBtn = (txt, title, fn, cls = "") => { const b = bkEl("button", cls, txt); if (title) b.title = title; b.onclick = (e) => { e.stopPropagation(); fn(b); }; return b; };
const bkSize = (n) => n >= 1073741824 ? (n / 1073741824).toFixed(1) + " GB" : n >= 1 << 20 ? Math.round(n / (1 << 20)) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
const bkLoc = () => (window.I18N && I18N.code && I18N.code !== "es" ? I18N.code : "es");
const bkHour = (t) => new Date(t * 1000).toLocaleTimeString(bkLoc(), { hour: "2-digit", minute: "2-digit" });
function bkDay(t) {
  const d = new Date(t * 1000), a = new Date(); a.setHours(0, 0, 0, 0);
  if (d >= a) return "Hoy";
  a.setDate(a.getDate() - 1);
  if (d >= a) return "Ayer";
  return d.toLocaleDateString(bkLoc(), { weekday: "long", day: "numeric", month: "long" });
}
// lo que falta por guardar de todas las páginas, antes de una versión, una copia o de volver atrás
async function bkFlush() {
  for (const p of S.pages) if (saveTimers[p.id] !== undefined || saveChain[p.id] || p === curPage()) await saveNow(p);
}
// una versión del capítulo antes de algo grande. Si falla, avisa y sigue: no bloquea el trabajo
async function verBefore(label) {
  try { await bkFlush(); await api("/api/versiones", { method: "POST", json: { label } }); }
  catch (e) { if (S.pages.length) toast("No se pudo guardar una versión antes de empezar: " + e.message, true); }
}
async function verNow() {
  const name = prompt("Nombre de esta versión (opcional):", "");
  if (name === null) return;
  try {
    await bkFlush();
    await api("/api/versiones", { method: "POST", json: { manual: true, label: name.trim() } });
    toast("Versión guardada. Está en Archivo → Versiones anteriores…");
    if (!$("#verDlg").hidden) openVersions();
  } catch (e) { toast(e.message, true); }
}

// ---------- versiones anteriores ----------
async function openVersions() {
  let r;
  try { await bkFlush(); r = await api("/api/versiones"); } catch (e) { return toast(e.message, true); }
  const q = S.projects.find((x) => x.id === S.project), list = $("#verList");
  $("#verOf").textContent = q ? projTitle(q) : "";
  $("#verInfo").textContent = r.over ? `Ocupan ${bkSize(r.size)}: pasaron el tope de 100 MB. Usa «Liberar espacio» o elimina alguna guardada a mano.` : `Este capítulo: ${bkSize(r.size)} · Todos: ${bkSize(r.total)}`;
  $("#verFree").hidden = !r.versions.length;
  list.innerHTML = "";
  let day = "";
  for (const v of r.versions) {
    const dd = bkDay(v.t);
    if (dd !== day) { day = dd; list.appendChild(bkEl("div", "bk-day", dd)); }
    const row = bkEl("div", "bk-row " + v.kind), nm = bkEl("span", "nm");
    nm.append(v.label ? bkEl("span", "", v.label, v.kind === "manual") : bkEl("span", "auto", v.kind === "manual" ? "Guardada a mano" : "Automática"));
    const act = bkEl("span", "bk-act");
    act.append(bkBtn("Ver cambios", "Qué páginas han cambiado desde esta versión", () => verDiff(v, row)),
      bkBtn("Volver a esta", "Todo el capítulo vuelve a como estaba", () => verRestore(v)));
    if (v.kind === "manual") act.append(bkBtn("🗑", "Eliminar esta versión", () => verDelete(v), "ghost"));
    row.append(bkEl("span", "hr", bkHour(v.t)), nm, bkEl("span", "lib-n", `${v.pages} pág. · ${v.texts} textos`), act);
    list.appendChild(row);
  }
  if (!r.versions.length) list.appendChild(bkEl("div", "lib-empty", "Todavía no hay versiones de este capítulo. La primera se guarda sola cuando hagas un cambio."));
  $("#verDlg").hidden = false;
}
async function verDiff(v, row) {
  const old = row.nextElementSibling;
  if (old && old.classList.contains("bk-diff")) return old.remove();
  let r;
  try { r = await api(`/api/versiones/${v.id}`); } catch (e) { return toast(e.message, true); }
  const box = bkEl("div", "bk-diff");
  if (!r.changed.length && !r.gone.length && !r.added.length) box.appendChild(bkEl("div", "", "Está igual que ahora."));
  if (r.changed.length) {
    box.appendChild(bkEl("div", "", `${r.changed.length} página(s) distintas. Puedes recuperar solo una:`));
    const w = bkEl("div", "bk-pgs");
    for (const p of r.changed.slice(0, 200)) w.appendChild(bkBtn(String(p.n), `Recuperar solo la página ${p.n} de esta versión`, () => verRestore(v, p)));
    box.appendChild(w);
  }
  if (r.gone.length) box.appendChild(bkEl("div", "", `${r.gone.length} página(s) que ahora no están (se quitaron, unieron o recortaron).`));
  if (r.added.length) box.appendChild(bkEl("div", "", `${r.added.length} página(s) nuevas que esta versión no tiene.`));
  row.after(box);
}
async function verRestore(v, page) {
  if (S.busy || jobBusy()) return toast("Espera a que termine lo que se está haciendo.", true);
  const dd = bkDay(v.t).toLowerCase(), when = `${window.I18N ? I18N.tr(dd) || dd : dd} ${bkHour(v.t)}`;
  if (!confirm(page ? `¿Volver la página ${page.n} a como estaba (${when})?\n\nLas demás no cambian. Lo de ahora queda guardado como otra versión.`
    : `¿Volver todo el capítulo a como estaba (${when})?\n\nLo de ahora queda guardado como otra versión, por si te arrepientes.`)) return;
  const cur = S.cur;
  try {
    await bkFlush();
    const r = await api(`/api/versiones/${v.id}/restaurar`, { method: "POST", json: page ? { page: page.id } : {} });
    $("#verDlg").hidden = true;
    await loadProjects(); await reloadPages();
    const go = page ? page.id : cur;
    if (go && S.pages.some((p) => p.id === go)) await openPage(go);
    toast(r.lost ? `Listo, pero ${r.lost} archivo(s) de esa versión ya no estaban en el disco: revisa las páginas.` : "Listo: volviste a esa versión.", !!r.lost, 6000);
  } catch (e) { toast(e.message, true); }
}
async function verDelete(v) {
  if (!confirm("¿Eliminar esta versión? El capítulo no cambia.")) return;
  try { await api(`/api/versiones/${v.id}`, { method: "DELETE" }); openVersions(); } catch (e) { toast(e.message, true); }
}
$("#verClose").onclick = () => ($("#verDlg").hidden = true);
$("#verNow").onclick = verNow;
$("#verFree").onclick = async () => {
  if (!confirm("¿Borrar las versiones automáticas de este capítulo?\n\nQuedan la más nueva y las que guardaste a mano. Tus páginas no cambian.")) return;
  try { await bkFlush(); const r = await api("/api/versiones/limpiar", { method: "POST" }); toast(`Se liberaron ${bkSize(r.freed)}.`); openVersions(); } catch (e) { toast(e.message, true); }
};

// ---------- papelera ----------
async function openTrash() {
  let r;
  try { r = await api("/api/papelera"); } catch (e) { return toast(e.message, true); }
  const list = $("#binList"), ICO = { capitulo: "📖", serie: "📚", paginas: "🖼" };
  list.innerHTML = "";
  for (const x of r.items) {
    const row = bkEl("div", "bk-row"), nm = bkEl("span", "nm");
    nm.append(bkEl("span", "", x.title, true));
    if (x.where) nm.append(bkEl("small", "", x.where, true));
    const act = bkEl("span", "bk-act");
    act.append(bkBtn("Recuperar", "Lo devuelve a donde estaba", (b) => trashBack(x, b)), bkBtn("🗑", "Borrar para siempre", () => trashDel(x), "ghost"));
    row.append(bkEl("span", "ic", ICO[x.kind] || "•"), nm, bkEl("span", "lib-n", x.kind === "serie" ? `${x.n} cap.` : `${x.n} pág.`),
      bkEl("span", "lib-n", x.left > 1 ? `se borra en ${x.left} días` : "se borra pronto"), act);
    list.appendChild(row);
  }
  if (!r.items.length) list.appendChild(bkEl("div", "lib-empty", "La papelera está vacía."));
  $("#binEmpty").hidden = !r.items.length;
  $("#binDlg").hidden = false;
}
async function trashBack(x, b) {
  b.disabled = true;
  try {
    await bkFlush();
    const r = await api(`/api/papelera/${x.id}/restaurar`, { method: "POST" });
    await loadProjects();
    if (x.kind === "paginas" && r.project === S.project) {
      const cur = S.cur;
      await reloadPages();
      if (S.pages.some((p) => p.id === cur)) await openPage(cur);
    }
    toast(r.lost ? `Recuperado, pero ${r.lost} archivo(s) ya no estaban en el disco.` : x.kind === "capitulo" ? "Capítulo recuperado: está en la Biblioteca." : "Recuperado.", !!r.lost);
  } catch (e) { toast(e.message, true); }
  openTrash();
}
async function trashDel(x) {
  if (!confirm(`¿Borrar «${x.title}» para siempre? No se podrá recuperar.`)) return;
  try { await api(`/api/papelera/${x.id}`, { method: "DELETE" }); } catch (e) { toast(e.message, true); }
  openTrash();
}
$("#binClose").onclick = () => ($("#binDlg").hidden = true);
$("#binEmpty").onclick = async () => {
  if (!confirm("¿Vaciar la papelera? Todo lo que tiene se borra para siempre.")) return;
  try { const r = await api("/api/papelera", { method: "DELETE" }); if (!r.ok) toast("Algo no se pudo borrar porque está en uso. Inténtalo de nuevo en unos segundos.", true); } catch (e) { toast(e.message, true); }
  openTrash();
};

// ---------- archivos .yoti ----------
async function yotiSave(series) {
  const q = S.projects.find((x) => x.id === S.project);
  if (!q) return;
  try { await bkFlush(); } catch (e) { return toast("No se pudo guardar: " + e.message, true); }
  toast("Preparando el archivo… La descarga empieza sola cuando esté listo.", false, 6000);
  const a = document.createElement("a");
  a.href = series ? `/api/yoti/serie/${q.series}` : `/api/yoti/capitulo/${q.id}`;
  a.download = "";
  document.body.appendChild(a); a.click(); a.remove();
}
async function yotiOpen(files) {
  if (!files.length) return;
  if (S.busy) return toast("Espera a que termine la traducción.", true);
  const done = [];
  jobStart("la apertura del archivo");
  try {
    for (const f of files) {
      status(`Abriendo ${f.name}…`, true);
      const fd = new FormData();
      fd.append("file", f);
      done.push(...(await api("/api/yoti", { method: "POST", job: true, body: fd })).done);
    }
  } catch (e) { if (isCancel(e)) toast("Cancelado: no se creó nada de ese archivo."); else toast(e.message, true); }
  jobEnd(); status("");
  if (done.length) await yotiDone(done);
}
async function yotiDone(done) {
  await Promise.all([loadProjects(), loadFonts()]);
  await openProject(done[0].id);
  toast(done.length === 1 ? `Capítulo abierto: ${done[0].name}` : `${done.length} capítulos abiertos. Se muestra el primero; los demás están en la Biblioteca.`, false, 6000);
  if (S.sysFontsReady) await S.sysFontsReady;
  const have = new Set([...(S.fonts || []), ...(S.sysFonts || [])].map((f) => f.family).concat(["Comic Neue", "Bangers"], (S.sysFonts || []).length ? [] : WIN_FONTS));
  const miss = [...new Set(done.flatMap((c) => c.fonts || []))].filter((f) => !have.has(f));
  if (miss.length) toast(`En este PC faltan fuentes que usa el capítulo: ${miss.join(", ")}. Esos textos se ven con otra hasta que las añadas.`, true, 12000);
}
$("#yotiInput").onchange = (e) => { const f = [...e.target.files]; e.target.value = ""; yotiOpen(f); };

// ---------- copias automáticas ----------
async function openBackups() {
  let r;
  try { r = await api("/api/respaldo"); } catch (e) { return toast(e.message, true); }
  $("#bakOn").checked = r.on; $("#bakDir").value = r.dir; $("#bakDays").value = String(r.days);
  if (!$("#bakDays").value) { $("#bakDays").add(new Option(`Cada ${r.days} días`, r.days)); $("#bakDays").value = String(r.days); }
  for (const q of ["#bakOn", "#bakDir", "#bakDays", "#bakSave"]) { $(q).disabled = r.remote; }
  $("#bakRemote").hidden = !r.remote;
  bakShow(r);
  $("#bakDlg").hidden = false;
}
function bakShow(r) {
  clearTimeout(BK.poll);
  const s = $("#bakState"), run = r.run || {};
  s.classList.toggle("err", !run.on && !!r.error);
  s.textContent = run.on ? `Copiando ${run.i} de ${run.n}…` : r.error ? `La última copia falló: ${r.error}`
    : r.last ? `Última copia: ${new Date(r.last * 1000).toLocaleString(bkLoc(), { dateStyle: "medium", timeStyle: "short" })}. Capítulos copiados: ${r.copied}.` : "Todavía no hay copias.";
  $("#bakSame").hidden = !r.same_disk;
  $("#bakNow").disabled = !!run.on || !r.dir;
  if (run.on) BK.poll = setTimeout(async () => { if ($("#bakDlg").hidden) return; try { bakShow(await api("/api/respaldo")); } catch (_) { /* se vuelve a mirar al abrir */ } }, 1000);
}
async function bakSave() {
  const r = await api("/api/respaldo", { method: "PUT", json: { on: $("#bakOn").checked, dir: $("#bakDir").value.trim(), days: +$("#bakDays").value } });
  $("#bakDir").value = r.dir;
  bakShow(r);
}
$("#bakSave").onclick = async () => { try { await bakSave(); toast("Copias automáticas guardadas."); } catch (e) { toast(e.message, true); } };
$("#bakNow").onclick = async () => {
  try {
    await bkFlush();
    if (!$("#bakDir").disabled) await bakSave();
    bakShow(await api("/api/respaldo/ahora", { method: "POST" }));
  } catch (e) { toast(e.message, true); }
};
$("#bakDir").oninput = () => { $("#bakNow").disabled = !$("#bakDir").value.trim(); };
$("#bakClose").onclick = () => ($("#bakDlg").hidden = true);
// al abrir el programa: avisar si las copias están fallando (el disco no está conectado, por ejemplo)
setTimeout(async () => {
  try { const r = await api("/api/respaldo"); if (r.on && r.error) toast(`Las copias automáticas están fallando: ${r.error}`, true, 10000); } catch (_) { /* nada */ }
}, 6000);
