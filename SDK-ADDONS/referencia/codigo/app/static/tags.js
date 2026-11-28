"use strict";
/* Etiquetas de pinceles, como en Krita:
   - cada pincel puede tener varias; «★ Mis favoritos» siempre existe
   - los .bundle de Krita traen las suyas (Krita las muestra igual); lo que cambias a mano queda guardado aparte,
     así «Reimportar» no lo pierde
   - la paleta del clic derecho muestra los pinceles de UNA etiqueta (o los últimos usados), ordenados por nombre
   - se guardan en el programa (data/brushes/tags.json): valen igual en el PC y en la tablet */

const FAV_TAG = "★ Mis favoritos", RECENT_TAG = "@recent", PAL_MAX = 30;
S.tags = { tags: [FAV_TAG], assign: {}, palette: { tag: FAV_TAG, count: 10 }, seeded: true };

const allBrushes = () => BUILTIN_BRUSHES.concat(S.brushes);
function brushTagsOf(b) {
  const a = S.tags.assign[b.id];
  return a ? a : (b.tags || []);
}
const tagKey = (t) => String(t).toLocaleLowerCase();  // como Krita: «Paint» y «paint» son la misma
const hasTag = (b, t) => brushTagsOf(b).some((x) => tagKey(x) === tagKey(t));
const isFav = (b) => hasTag(b, FAV_TAG);
const byName = (a, b) => a.name.localeCompare(b.name, "es", { numeric: true, sensitivity: "base" });
// todas las etiquetas: primero las del orden guardado, después las que traen los paquetes
function allTags() {
  const seen = new Map();
  for (const t of S.tags.tags) if (!seen.has(tagKey(t))) seen.set(tagKey(t), t);
  const extra = new Map();
  for (const b of allBrushes()) for (const t of brushTagsOf(b)) {
    const k = tagKey(t);
    if (seen.has(k)) continue;
    // de dos escrituras se queda la que empieza con mayúscula
    if (!extra.has(k) || (t[0] !== t[0].toLowerCase() && extra.get(k)[0] === extra.get(k)[0].toLowerCase())) extra.set(k, t);
  }
  const out = [...seen.values(), ...[...extra.values()].sort((a, b) => a.localeCompare(b, "es", { sensitivity: "base" }))];
  return [FAV_TAG, ...out.filter((t) => tagKey(t) !== tagKey(FAV_TAG))];
}
function brushesWithTag(t) { return allBrushes().filter((b) => hasTag(b, t)).sort(byName); }
const tagLabel = (t) => (t === RECENT_TAG ? "Últimos usados" : t);

function setTags(d) {
  if (d && Array.isArray(d.tags)) S.tags = d;
  if (typeof PAL !== "undefined" && PAL.open) buildSlots();
}
async function tagOp(op, quiet = false) {
  try {
    setTags(await api("/api/brushes/tags", { method: "POST", json: op }));
    return true;
  } catch (e) { if (!quiet) toast(e.message, true); return false; }
}
async function refreshTags() {  // otra pantalla (la tablet o el PC) pudo cambiarlas
  try { setTags(await api("/api/brushes/tags")); } catch (_) {}
}
// la primera vez, «★ Mis favoritos» empieza con los pinceles que ya tenías en la paleta
function seedTags() {
  if (S.tags.seeded) return;
  const ids = (prefs.recentBrushes || []).filter((id) => allBrushes().some((b) => b.id === id));
  tagOp({ op: "seed", ids: ids.length ? ids : BUILTIN_BRUSHES.map((b) => b.id) }, true);
}

// ---------- menú de etiquetas de un pincel (clic derecho en la lista, o «+» en el editor) ----------
let tagMenuEl = null;
function closeTagMenu() { if (tagMenuEl) { tagMenuEl.remove(); tagMenuEl = null; } }
function popMenu(x, y, build) {
  closeTagMenu();
  const m = document.createElement("div");
  m.className = "tag-menu";
  document.body.appendChild(m);
  tagMenuEl = m;
  const place = () => {
    m.style.left = Math.max(4, Math.min(innerWidth - m.offsetWidth - 4, x)) + "px";
    m.style.top = Math.max(4, Math.min(innerHeight - m.offsetHeight - 4, y)) + "px";
  };
  const render = () => { m.innerHTML = ""; build(m, render); place(); };
  render();
  return m;
}
function menuItem(m, html, fn, cls = "") {
  const b = document.createElement("button");
  b.className = "tm-it " + cls;
  b.innerHTML = html;
  if (fn) b.onclick = (e) => { e.stopPropagation(); fn(e); };
  else b.disabled = true;
  m.appendChild(b);
  return b;
}
const menuSep = (m) => m.appendChild(Object.assign(document.createElement("div"), { className: "tm-sep" }));
function brushTagMenu(b, x, y, after) {
  popMenu(x, y, (m, render) => {
    menuItem(m, `<b>${esc(b.name)}</b>`, null, "head");
    for (const t of allTags()) {
      const on = hasTag(b, t);
      menuItem(m, `<span class="ck">${on ? "✓" : ""}</span>${esc(t)}`, async () => {
        if (await tagOp({ op: "toggle", id: b.id, tag: t, on: !on })) { render(); if (after) after(); }
      });
    }
    menuSep(m);
    menuItem(m, `<span class="ck">＋</span>Etiqueta nueva…`, async () => {
      const t = (prompt(`Etiqueta nueva para «${b.name}»:`) || "").trim();
      if (!t) return;
      if (await tagOp({ op: "toggle", id: b.id, tag: t, on: true })) { render(); if (after) after(); }
    });
  });
}
document.addEventListener("pointerdown", (e) => { if (tagMenuEl && !tagMenuEl.contains(e.target)) closeTagMenu(); }, true);
document.addEventListener("keydown", (e) => { if (tagMenuEl && e.key === "Escape") { e.stopImmediatePropagation(); e.preventDefault(); closeTagMenu(); } }, true);

// ---------- en el panel de pinceles ----------
// estrella de favorito y clic derecho (o mantener apretado en la tablet) para las etiquetas
function decorateBrushItem(d, b) {
  const st = document.createElement("button");
  st.className = "br-star" + (isFav(b) ? " on" : "");
  st.textContent = isFav(b) ? "★" : "☆";
  st.title = isFav(b) ? "Quitar de «★ Mis favoritos»" : "Agregar a «★ Mis favoritos» (sale en la paleta del clic derecho)";
  st.onclick = async (e) => {
    e.stopPropagation();
    if (await tagOp({ op: "toggle", id: b.id, tag: FAV_TAG, on: !isFav(b) })) afterTagChange();
  };
  d.appendChild(st);
  d.addEventListener("contextmenu", (e) => { e.preventDefault(); brushTagMenu(b, e.clientX, e.clientY, afterTagChange); });
}
function afterTagChange() {
  if (!$("#brushDlg").hidden) {
    const sc = $("#brList").scrollTop;
    fillBrushSelect(); buildBrushList(); buildBrushEdit();
    $("#brList").scrollTop = sc;
  }
}
// barra arriba de la lista cuando se filtra por una etiqueta
function tagBar(t, n) {
  const bar = document.createElement("div");
  bar.className = "br-tagbar";
  const inPal = tagKey(S.tags.palette.tag) === tagKey(t);
  bar.innerHTML = `<b>🏷 ${esc(t)}</b><span class="muted">${n} ${n === 1 ? "pincel" : "pinceles"}</span>`;
  const btn = (txt, title, fn, cls = "") => {
    const x = document.createElement("button");
    x.className = "ghost " + cls; x.textContent = txt; x.title = title;
    x.onclick = (e) => { e.stopPropagation(); fn(); };
    bar.appendChild(x);
  };
  btn(inPal ? "✓ En la paleta" : "Mostrar en la paleta", "La paleta del clic derecho muestra los pinceles de esta etiqueta (como en Krita)",
    async () => { if (await tagOp({ op: "palette", tag: t })) afterTagChange(); }, inPal ? "on" : "");
  if (t !== FAV_TAG) {
    btn("Renombrar", "Cambiar el nombre de la etiqueta", async () => {
      const to = (prompt("Nuevo nombre de la etiqueta:", t) || "").trim();
      if (!to || to === t) return;
      if (await tagOp({ op: "rename", tag: t, to })) { S.brSel = "t:" + to; openBrushes(true); }
    });
    btn("Borrar etiqueta", "Quita la etiqueta de todos los pinceles (los pinceles no se borran)", async () => {
      if (!confirm(`¿Borrar la etiqueta «${t}»?\n\nLos pinceles no se borran: solo dejan de tener esta etiqueta.`)) return;
      if (await tagOp({ op: "delete", tag: t })) { S.brSel = ""; openBrushes(true); }
    });
  }
  return bar;
}
// fila del editor: las etiquetas del pincel elegido
function tagChips(b) {
  const box = document.createElement("div");
  box.className = "br-tags";
  for (const t of brushTagsOf(b)) {
    const c = document.createElement("span");
    c.className = "chip" + (t === FAV_TAG ? " fav" : "");
    c.innerHTML = `${esc(t)} <button title="Quitar la etiqueta">×</button>`;
    c.querySelector("button").onclick = async () => { if (await tagOp({ op: "toggle", id: b.id, tag: t, on: false })) afterTagChange(); };
    box.appendChild(c);
  }
  const add = document.createElement("button");
  add.className = "ghost chip-add";
  add.textContent = "+ Etiqueta";
  add.title = "Poner o quitar etiquetas (también con clic derecho en la lista)";
  add.onclick = (e) => { const r = add.getBoundingClientRect(); brushTagMenu(b, r.left, r.bottom + 2, afterTagChange); e.stopPropagation(); };
  box.appendChild(add);
  return box;
}

// ---------- traer las etiquetas del Krita de este PC ----------
async function importKritaTags(file) {
  status("Leyendo las etiquetas de Krita…", true);
  let j;
  try {
    const fd = new FormData();
    if (file) fd.append("file", file, file.name);
    const r = await fetch("/api/brushes/tags/krita", { method: "POST", body: fd });
    j = await r.json().catch(() => ({}));
    if (r.status === 404 && !file) {
      status("", false);
      alert("No encontré los recursos de Krita en este equipo.\n\nElige el archivo «resourcecache.sqlite» de Krita 5. Está en la carpeta de recursos de Krita (Configuración → Gestionar recursos → Abrir carpeta de recursos); en Windows suele ser %APPDATA%\\krita.\n\nSolo se lee: no se cambia nada en Krita.");
      const inp = document.createElement("input");
      inp.type = "file"; inp.accept = ".sqlite";
      inp.onchange = () => { if (inp.files.length) importKritaTags(inp.files[0]); };
      inp.click();
      return;
    }
    if (!r.ok) throw new Error(j.detail || r.statusText);
  } catch (e) { status("", false); toast("No se pudieron leer las etiquetas de Krita: " + e.message, true); return; }
  // cada pincel de Krita se busca aquí por su nombre; si viene de un .bundle, primero en lo importado de ese bundle
  const norm = (s) => String(s || "").toLowerCase().replace(/[\s_]+/g, " ").trim();
  const srcFiles = (b) => (b.src || []).map((x) => x.split("__").slice(1).join("__"));
  const all = allBrushes(), byN = new Map();
  for (const b of all) { const k = norm(b.name); if (!byN.has(k)) byN.set(k, []); byN.get(k).push(b); }
  const assign = {}, remove = {}, missing = new Set(), tags = new Set();
  const put = (o, id, t) => (o[id] = o[id] || []).includes(t) || o[id].push(t);
  const rows = j.rows || [];
  for (const r of rows) {
    let c = byN.get(norm(r.name)) || byN.get(norm(r.file.replace(/(\.\d{4})?\.kpp$/i, ""))) || [];
    if (r.bundle) { const inB = c.filter((b) => srcFiles(b).includes(r.bundle)); if (inB.length) c = inB; }
    if (!c.length) { if (r.on) missing.add(r.name); continue; }
    if (r.on) tags.add(r.tag);
    // las que le quitaste en Krita (venían con el paquete) también se quitan aquí
    for (const b of c) put(r.on ? assign : remove, b.id, r.tag);
  }
  for (const id in remove) remove[id] = remove[id].filter((t) => !(assign[id] || []).includes(t));
  status("", false);
  const n = Object.keys(assign).length;
  if (!n) { toast(`Krita tiene ${rows.filter((r) => r.on).length} etiquetas puestas, pero ninguno de esos pinceles está importado aquí.`, true, 8000); return; }
  if (!(await tagOp({ op: "merge", assign, remove }))) return;
  const fav = brushesWithTag(FAV_TAG).length;
  toast(`Etiquetas de Krita: ${tags.size} etiquetas en ${n} pinceles.${missing.size ? ` ${missing.size} pinceles de Krita no están importados aquí.` : ""}`
    + ` «★ Mis favoritos» tiene ${fav} pinceles${fav > S.tags.palette.count ? ` (la paleta muestra ${S.tags.palette.count}; súbelo con 🏷 en la paleta)` : ""}.`, false, 9000);
  afterTagChange();
}
