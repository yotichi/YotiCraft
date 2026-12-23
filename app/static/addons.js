"use strict";
/* Complementos del navegador.
 *
 * Este archivo se carga después de app.js. Los complementos declaran su parte de interfaz con:
 *
 *   Addons.register({
 *     id: "mi-complemento",
 *     setup(craft) {
 *       craft.addMenuItem("Complementos", ["Mi acción…", "", () => ...]);
 *       craft.on("page:open", (page) => ...);
 *       craft.wrap("detectCurrent", (original, ...args) => { ...; return original(...args); });
 *     }
 *   });
 *
 * El objeto Craft expone el estado y las funciones reales del editor; no es una copia.
 */

const Addons = (() => {
  const VERSION = 1;
  const registry = [];
  const setupDone = new Set();
  const errors = [];
  let info = { plugins: [], plugins_dir: "" };
  let started = false;

  // ---------- eventos ----------
  const listeners = new Map();
  const on = (name, fn) => {
    if (!listeners.has(name)) listeners.set(name, []);
    listeners.get(name).push(fn);
    return () => {
      const arr = listeners.get(name) || [];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    };
  };
  const emit = (name, ...args) => {
    for (const fn of [...(listeners.get(name) || [])]) {
      try { fn(...args); } catch (e) { console.error(`[addon] ${name}`, e); errors.push(`${name}: ${e.message}`); }
    }
  };

  // ---------- menús y herramientas ----------
  function ensureMenu(name) {
    let m = MENUS.find((x) => x[0] === name);
    if (!m) { m = [name, []]; MENUS.push(m); }
    return m;
  }

  function addMenuItem(menu, item) {
    if (!Array.isArray(item)) throw new Error("addMenuItem espera [texto, atajo, función, habilitado]");
    const m = ensureMenu(menu || "Complementos");
    m[1].push(item);
    if (typeof buildMenus === "function") buildMenus();
    return item;
  }

  function addMenu(name) {
    ensureMenu(name);
    if (typeof buildMenus === "function") buildMenus();
  }

  function addTool(tool) {
    if (!tool || !tool.id || !tool.name) throw new Error("addTool espera {id, name, ...}");
    if (TOOLS.some((t) => t.id === tool.id)) throw new Error(`ya existe la herramienta ${tool.id}`);
    TOOLS.push(tool);
    if (typeof buildToolbox === "function") buildToolbox();
    return tool;
  }

  // ---------- modificar funciones reales ----------
  function wrap(name, wrapper) {
    const original = window[name];
    if (typeof original !== "function") throw new Error(`no existe la función global ${name}`);
    const patched = function (...args) { return wrapper.call(this, original, ...args); };
    patched.__wrapped__ = original;
    window[name] = patched;
    return original;
  }

  // ---------- interfaz ----------
  function dialog(title, html, buttons = []) {
    const back = document.createElement("div");
    back.className = "modal addon-modal";
    back.innerHTML = `<div class="dialog"><h2>${esc(title)}</h2><div class="addon-dialog-body">${html}</div>
      <div class="dialog-actions"><span class="spacer"></span></div></div>`;
    const actions = back.querySelector(".dialog-actions");
    const close = () => { back.hidden = true; back.remove(); };
    for (const b of buttons) {
      const btn = document.createElement("button");
      btn.textContent = b.label;
      if (b.primary) btn.className = "primary";
      btn.onclick = async () => { try { await b.fn?.(close); } catch (e) { toast(e.message, true); } };
      actions.appendChild(btn);
    }
    const cancel = document.createElement("button");
    cancel.textContent = "Cerrar"; cancel.onclick = close;
    actions.appendChild(cancel);
    document.body.appendChild(back);
    return { el: back, body: back.querySelector(".addon-dialog-body"), close };
  }

  function assetUrl(id, rel) {
    return `/api/addons/${encodeURIComponent(id)}/asset/${String(rel).split("/").map(encodeURIComponent).join("/")}`;
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src; s.async = false;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`no se pudo cargar ${src}`));
      document.head.appendChild(s);
    });
  }

  function loadStyle(href) {
    if ([...document.querySelectorAll("link[rel=stylesheet]")].some((l) => l.href === new URL(href, location.href).href)) return;
    const l = document.createElement("link");
    l.rel = "stylesheet"; l.href = href;
    document.head.appendChild(l);
  }

  // ---------- centro de documentación ----------
  async function openDocs() {
    const d = dialog("Documentación para desarrolladores", `
      <div class="docs-shell">
        <aside class="docs-nav" id="docsNav"><p>Cargando…</p></aside>
        <main class="docs-main" id="docsMain"><p>Cargando…</p></main>
      </div>`, []);
    d.el.classList.add("docs-dialog");  // el CSS es «.docs-dialog .dialog»: sin esto no había alto fijo ni desplazamiento
    const nav = d.body.querySelector("#docsNav");
    const main = d.body.querySelector("#docsMain");
    let slugs = new Set();
    const mark = (el) => { nav.querySelectorAll("button.on").forEach((b) => b.classList.remove("on")); el?.classList.add("on"); };

    function button(label, fn) {
      const b = document.createElement("button");
      b.className = "docs-tab"; b.textContent = label; b.onclick = fn;
      nav.appendChild(b); return b;
    }

    async function showManual(slug, btn) {
      mark(btn);
      main.innerHTML = "<p>Cargando…</p>";
      try {
        const r = await api(`/api/docs/manual/${encodeURIComponent(slug)}`);
        main.innerHTML = `<article class="docs-article">${r.html}</article>`;
        main.querySelectorAll("a[href]").forEach((a) => {
          const href = a.getAttribute("href") || "";
          if (href.endsWith(".md")) {
            const target = href.split("/").pop().replace(/\.md$/, "");
            if (slugs.has(target)) {
              a.onclick = (e) => { e.preventDefault(); const b = [...nav.querySelectorAll("button")].find((x) => x.dataset.slug === target); showManual(target, b); };
            }
          } else if (!/^https?:|^#|^mailto:/.test(href)) {
            a.removeAttribute("href");
          }
        });
        main.querySelectorAll("img").forEach((img) => {
          const src = (img.getAttribute("src") || "").split("/").pop();
          if (src) { img.src = `/api/docs/image/${encodeURIComponent(src)}`; img.onerror = () => { img.style.display = "none"; }; }
        });
        main.scrollTop = 0;
        tocFor(btn);
      } catch (e) { main.innerHTML = `<p>Error: ${esc(e.message)}</p>`; }
    }

    // índice del artículo abierto: sus secciones bajo su botón de la izquierda (clic = ir a esa parte)
    function tocFor(btn) {
      nav.querySelectorAll(".docs-toc").forEach((x) => x.remove());
      main.querySelectorAll("a[href^='#']").forEach((a) => {
        a.onclick = (e) => {
          const t = main.querySelector(`[id="${CSS.escape(decodeURIComponent(a.getAttribute("href").slice(1)))}"]`);
          if (t) { e.preventDefault(); main.scrollTo({ top: t.offsetTop - 8, behavior: "smooth" }); }
        };
      });
      const heads = [...main.querySelectorAll(".docs-article h2, .docs-article h3")];
      if (!btn || heads.length < 2) return;
      const toc = document.createElement("div");
      toc.className = "docs-toc";
      heads.forEach((h) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "docs-toc-i" + (h.tagName === "H3" ? " sub" : "");
        b.textContent = h.textContent.replace(/[¶#]\s*$/, "").trim();
        b.title = b.textContent;
        b.onclick = () => main.scrollTo({ top: h.offsetTop - 8, behavior: "smooth" });
        toc.appendChild(b);
      });
      btn.after(toc);
    }
    if (!document.getElementById("docsTocCss")) {
      const st = document.createElement("style");
      st.id = "docsTocCss";
      st.textContent = `
        .docs-toc { margin: 2px 0 8px 10px; padding-left: 6px; border-left: 2px solid rgba(128,128,128,.3); }
        .docs-toc-i { display: block; width: 100%; text-align: left; background: none; border: 0; padding: 3px 6px; border-radius: 4px; cursor: pointer;
          font: inherit; font-size: 11.5px; color: inherit; opacity: .8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-height: 0; }
        .docs-toc-i.sub { padding-left: 16px; font-size: 11px; opacity: .65; }
        .docs-toc-i:hover { background: rgba(128,128,128,.15); opacity: 1; }
        .docs-article { padding-bottom: 40vh; }  /* el último título también puede quedar arriba */
        @media (max-width: 760px) {
          .docs-dialog .docs-shell { flex-direction: column; }
          .docs-dialog .docs-nav { width: auto; max-height: 34%; border-right: 0; border-bottom: 1px solid rgba(128,128,128,.25); }
        }`;
      document.head.appendChild(st);
    }

    async function showApi() {
      mark(null);
      main.innerHTML = "<p>Cargando API del servidor…</p>";
      try {
        const data = await api("/api/docs/api");
        let html = `<h2>API del servidor</h2><p class="muted">Funciones y clases reales de los módulos cargados. Se pueden envolver con <code>api.wrap("módulo", "función", wrapper)</code>.</p>
          <p><input id="docsFilter" placeholder="Filtrar por nombre, firma o descripción…" style="width:100%"></p>`;
        for (const m of data.modules) {
          html += `<details open><summary><b>${esc(m.name)}</b> <span class="muted">${esc(m.doc || "")}</span></summary>`;
          if (m.functions.length) {
            html += `<table class="docs-table"><thead><tr><th>Función</th><th>Firma</th><th>Descripción</th></tr></thead><tbody>`;
            for (const f of m.functions) {
              html += `<tr><td><code>${esc(f.name)}</code></td><td><code>${esc(f.signature)}</code></td><td>${esc(f.doc || "")}</td></tr>`;
            }
            html += `</tbody></table>`;
          }
          if (m.classes.length) {
            html += `<table class="docs-table"><thead><tr><th>Clase</th><th>Métodos</th></tr></thead><tbody>`;
            for (const c of m.classes) {
              html += `<tr><td><code>${esc(c.name)}</code></td><td>${c.methods.map((x) => `<code>${esc(x.name)}${esc(x.signature)}</code>`).join("<br>")}</td></tr>`;
            }
            html += `</tbody></table>`;
          }
          html += `</details>`;
        }
        main.innerHTML = html;
        const filter = main.querySelector("#docsFilter");
        filter.oninput = () => {
          const q = filter.value.toLowerCase();
          main.querySelectorAll(".docs-table tbody tr").forEach((tr) => { tr.hidden = q && !tr.textContent.toLowerCase().includes(q); });
        };
      } catch (e) { main.innerHTML = `<p>Error: ${esc(e.message)}</p>`; }
    }

    function showFrontend() {
      mark(null);
      const fns = Object.keys(window).filter((k) => {
        try { return typeof window[k] === "function" && !/\[native code\]/.test(Function.prototype.toString.call(window[k])); }
        catch (_) { return false; }
      }).sort();
      const rows = (obj, prefix) => Object.keys(obj || {}).sort().map((k) => {
        const v = obj[k]; const t = Array.isArray(v) ? "array" : typeof v;
        return `<tr><td><code>${esc(prefix + k)}</code></td><td>${esc(t)}</td></tr>`;
      }).join("");
      main.innerHTML = `<h2>API del navegador</h2>
        <p class="muted">Funciones globales que <code>craft.wrap(nombre, wrapper)</code> puede envolver, y objetos reales expuestos por <code>Craft</code>.</p>
        <h3>Funciones globales (${fns.length})</h3>
        <p><input id="docsFilter" placeholder="Filtrar…" style="width:100%"></p>
        <table class="docs-table" id="docsFns"><thead><tr><th>Nombre</th><th>Tipo</th></tr></thead><tbody>${fns.map((k) => `<tr><td><code>${esc(k)}</code></td><td>function</td></tr>`).join("")}</tbody></table>
        <h3>Objetos de Craft</h3>
        <table class="docs-table"><thead><tr><th>Nombre</th><th>Tipo</th></tr></thead><tbody>${rows(Craft, "Craft.")}</tbody></table>
        <h3>Estado S</h3>
        <table class="docs-table"><thead><tr><th>Nombre</th><th>Tipo</th></tr></thead><tbody>${rows(Craft.S, "S.")}</tbody></table>`;
      const filter = main.querySelector("#docsFilter");
      filter.oninput = () => {
        const q = filter.value.toLowerCase();
        main.querySelectorAll("#docsFns tbody tr").forEach((tr) => { tr.hidden = q && !tr.textContent.toLowerCase().includes(q); });
      };
    }

    function showMap() {
      mark(null);
      main.innerHTML = `<h2>Mapa para plugins: dónde está cada cosa</h2>
        <p class="muted">El manual explica el funcionamiento; el código está en los archivos que se indican. Para cambiar algo, envolv&eacute; una función con <code>api.wrap</code> / <code>craft.wrap</code> o, si no está expuesta, usá <code>api.patch_source</code>.</p>
        <h3>Lienzo y render</h3>
        <p>Manual <code>09-render-y-vista.md</code>. Archivos: <code>app/static/render.js</code>, <code>app/static/app.js</code> (eventos del lienzo y <code>render</code>), <code>app/static/raster.js</code>. Prueba: <code>craft.wrap("render", ...)</code>; el estado de la página está en <code>Craft.curPage().state</code>.</p>
        <h3>Pinceles</h3>
        <p>Manual <code>10-pinceles.md</code>. Archivos: <code>brush.js</code>, <code>brushk.js</code>, <code>krita.js</code>, <code>kgl.js</code>, <code>smudge.js</code>, <code>raster.js</code>. Los trazos viven en <code>state.paint</code> de cada página; la caja de herramientas es <code>Craft.TOOLS</code>.</p>
        <h3>Traducción, OCR y borrado</h3>
        <p>Manuales <code>04</code>, <code>05</code> y <code>06</code>. Servidor: <code>server.py</code> (rutas <code>/api/translate*</code>, <code>/api/pages/.../translate</code>), <code>llm.py</code>, <code>local_reader.py</code>, <code>ocr.py</code>, <code>cleaner.py</code>, <code>lama.py</code>. Desde un plugin: <code>api.wrap("server", ...)</code>, <code>api.wrap("llm", ...)</code>, <code>api.wrap("cleaner", ...)</code>.</p>
        <h3>Editor, textos, capas y estado</h3>
        <p>Manuales <code>07</code> y <code>08</code>. Archivos: <code>app/static/app.js</code> (estado <code>S</code>, <code>normalizeState</code>, <code>stateForSave</code>, <code>commit</code>, <code>MENUS</code>, <code>TOOLS</code>) y <code>app/static/render.js</code>. Usá <code>Craft.S</code>, <code>Craft.MENUS</code>, <code>Craft.TOOLS</code>; <code>craft.addMenuItem</code> y <code>craft.addTool</code>.</p>
        <h3>API y archivos</h3>
        <p>Manual <code>13-api-y-archivos.md</code>. Rutas en <code>app/server.py</code>; estado en <code>data/projects/&lt;id&gt;/pages.json</code>. Desde un plugin, <code>api.get/post</code> y <code>api.server.load_index()</code>.</p>
        <h3>Plugins</h3>
        <p>Manual <code>16-complementos.md</code>; guía completa en <b>Complementos → Guía para crear complementos…</b>.</p>
        <p class="addon-hint">Si una función no está en la lista de la API del navegador, está dentro de un cierre y <code>craft.wrap</code> no la alcanza: usá <code>api.patch_source</code> o pedí un hook nuevo en el código base.</p>`;
    }

    async function showGuide() {
      mark(null);
      main.innerHTML = "<p>Cargando guía…</p>";
      try { main.innerHTML = await (await api("/static/addons-guide.html", { cache: "no-store" })).text(); }
      catch (e) { main.innerHTML = `<p>Error: ${esc(e.message)}</p>`; }
    }

    try {
      const list = await api("/api/docs/manual");
      slugs = new Set(list.manual.map((x) => x.slug));
      nav.innerHTML = "";
      button("API del servidor", showApi);
      button("API del navegador", showFrontend);
      button("Mapa para plugins", showMap);
      button("Guía de plugins", showGuide);
      const sep = document.createElement("div"); sep.className = "docs-sep"; sep.textContent = "Manual"; nav.appendChild(sep);
      for (const item of list.manual) {
        const b = button(item.title, () => showManual(item.slug, b));
        b.dataset.slug = item.slug;
      }
      const first = nav.querySelector('button[data-slug="README"]') || nav.querySelector("button[data-slug]");
      showManual(first?.dataset.slug || "README", first);
    } catch (e) { nav.innerHTML = `<p>Error: ${esc(e.message)}</p>`; }
  }

  // ---------- guía y creación ----------
  async function openGuide() {
    const d = dialog("Guía para crear complementos", "<p>Cargando…</p>", [
      { label: "Crear complemento…", primary: true, fn: (close) => { close(); openScaffold(); } },
      { label: "Abrir carpeta", fn: async () => {
        try { await api("/api/addons/open-folder", { method: "POST", json: {} }); } catch (e) { toast(e.message, true); }
      }},
    ]);
    try {
      const r = await api("/static/addons-guide.html", { cache: "no-store" });
      d.body.innerHTML = await r.text();
    } catch (e) {
      d.body.innerHTML = `<p>No se pudo cargar la guía: ${esc(e.message)}</p>
        <p>Está en <code>app/static/addons-guide.html</code>, <code>PLUGINS.md</code> y <code>CAMBIOS-PLUGINS.md</code>.</p>`;
    }
  }

  async function openScaffold() {
    const d = dialog("Crear complemento", `
      <p>Crea una carpeta con manifiesto, servidor y/o interfaz de ejemplo. Después hay que reiniciar
      la app para cargarla.</p>
      <p><label>ID (minúsculas, números, _ y -)<br><input id="scId" placeholder="mi-complemento" style="width:100%"></label></p>
      <p><label>Nombre visible<br><input id="scName" placeholder="Mi complemento" style="width:100%"></label></p>
      <p><label>Descripción<br><input id="scDesc" placeholder="Qué hace" style="width:100%"></label></p>
      <p><label class="chkline"><input type="checkbox" id="scServer" checked> Incluir servidor (plugin.py)</label></p>
      <p><label class="chkline"><input type="checkbox" id="scWeb" checked> Incluir interfaz (plugin.js)</label></p>`,
      [{ label: "Crear", primary: true, fn: async (close) => {
        const id = d.body.querySelector("#scId").value.trim();
        if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) { toast("ID inválido: usá minúsculas, números, _ y -", true); return; }
        try {
          const r = await api("/api/addons/scaffold", { method: "POST", json: {
            id, name: d.body.querySelector("#scName").value.trim() || id,
            description: d.body.querySelector("#scDesc").value.trim(),
            server: d.body.querySelector("#scServer").checked,
            web: d.body.querySelector("#scWeb").checked,
          }});
          close();
          toast(`Creado en ${r.folder}. Reiniciá la app para cargarlo.`, false, 8000);
        } catch (e) { toast(e.message, true); }
      }}]);
    setTimeout(() => d.body.querySelector("#scId")?.focus(), 50);
  }

  // ---------- administración ----------
  async function openAdmin() {
    const d = dialog("Complementos", "<p>Cargando…</p>", []);
    try {
      info = await api("/api/addons");
      const rows = (info.plugins || []).map((p) => `
        <div class="addon-row">
          <label class="addon-check"><input type="checkbox" data-addon="${esc(p.id)}" ${p.enabled ? "checked" : ""}></label>
          <div class="addon-main">
            <div><b>${esc(p.name)}</b> <span class="addon-id">${esc(p.id)} · v${esc(p.version)}</span></div>
            <div class="addon-desc">${esc(p.description || "")}</div>
            <div class="addon-meta">${p.loaded ? "cargado" : "no cargado"}${p.error ? ` · <span class="addon-err">${esc(p.error)}</span>` : ""}</div>
          </div>
        </div>`).join("") || "<p>No hay complementos en <code>plugins/</code>.</p>";
      d.body.innerHTML = `${rows}<p class="addon-hint">Los complementos son código de confianza: pueden modificar el servidor y el editor. Activar o desactivar requiere reiniciar la app. Carpeta: <code>${esc(info.plugins_dir || "")}</code></p>`;
      d.body.querySelectorAll("[data-addon]").forEach((chk) => {
        chk.onchange = async () => {
          try {
            const r = await api(`/api/addons/${encodeURIComponent(chk.dataset.addon)}/toggle`, { method: "POST", json: { enabled: chk.checked } });
            toast(r.enabled ? "Complemento activado. Se carga con «Reiniciar la app»." : "Complemento desactivado. Se quita con «Reiniciar la app».", false, 7000);
          } catch (e) {
            chk.checked = !chk.checked;
            toast(e.message, true);
          }
        };
      });
      const actions = d.el.querySelector(".dialog-actions");
      const guide = document.createElement("button");
      guide.textContent = "Guía para crear complementos";
      guide.onclick = () => { d.close(); openGuide(); };
      actions.insertBefore(guide, actions.firstChild);
      const create = document.createElement("button");
      create.textContent = "Crear complemento…";
      create.onclick = () => { d.close(); openScaffold(); };
      actions.insertBefore(create, actions.firstChild);
      const open = document.createElement("button");
      open.textContent = "Abrir carpeta de complementos";
      open.onclick = async () => { try { await api("/api/addons/open-folder", { method: "POST", json: {} }); } catch (e) { toast(e.message, true); } };
      actions.insertBefore(open, actions.firstChild);
      const restart = document.createElement("button");
      restart.textContent = "Reiniciar la app";
      restart.className = "primary";
      restart.title = "Cierra y vuelve a abrir el programa para cargar los complementos activados o desactivados";
      restart.onclick = () => { d.close(); restartApp(); };
      actions.insertBefore(restart, actions.firstChild);
      const reload = document.createElement("button");
      reload.textContent = "Volver a leer";
      reload.onclick = async () => { await api("/api/addons/reload", { method: "POST", json: {} }); toast("Listo. Para cargar los cambios usa «Reiniciar la app».", false, 7000); };
      actions.insertBefore(reload, actions.firstChild);
    } catch (e) {
      d.body.textContent = e.message;
    }
  }

  // ---------- reiniciar la app (el programa se cierra y su iniciador lo vuelve a abrir) ----------
  async function restartApp() {
    if (typeof jobBusy === "function" && jobBusy()
      && !confirm("Hay un proceso en curso (detectar, traducir…). Si reinicias, se corta. ¿Reiniciar igual?")) return;
    if (!confirm("¿Reiniciar el programa? Lo que tienes abierto se guarda antes; la página se recarga sola en unos segundos.")) return;
    try { if (typeof saveNow === "function") await Promise.all(S.pages.map((p) => saveNow(p).catch(() => {}))); } catch (_) { /* se sigue */ }
    try { await api("/api/restart", { method: "POST", json: {} }); }
    catch (e) { toast("No se pudo reiniciar: " + e.message, true); return; }
    const back = document.createElement("div");
    back.className = "modal addon-modal";
    back.style.zIndex = "95";
    back.innerHTML = `<div class="dialog" style="text-align:center"><h2>Reiniciando el programa…</h2><p class="rs-msg">La página se recarga sola cuando vuelva a abrir.</p></div>`;
    document.body.appendChild(back);
    await new Promise((r) => setTimeout(r, 2500));
    for (let i = 0; i < 90; i++) {
      try { const x = await fetch("/api/config", { cache: "no-store" }); if (x.ok) { location.reload(); return; } } catch (_) { /* todavía no */ }
      await new Promise((r) => setTimeout(r, 1000));
    }
    back.querySelector(".rs-msg").innerHTML = "No volvió a abrirse solo. Ábrelo con <b>iniciar.bat</b> (o iniciar_movil.bat) y recarga esta página.";
  }
  window.restartApp = restartApp;

  function coreMenu() {
    ensureMenu("Complementos");
    const m = MENUS.find((x) => x[0] === "Complementos");
    if (!m[1].length) {
      m[1].push(["Documentación para desarrolladores…", "", openDocs]);
      m[1].push(["Guía para crear complementos…", "", openGuide]);
      m[1].push(["Crear complemento…", "", openScaffold]);
      m[1].push(["Administrar complementos…", "", openAdmin]);
      m[1].push(["Reiniciar la app", "", restartApp]);
      m[1].push("-");
    }
    const help = MENUS.find((x) => x[0] === "Ayuda");
    if (help && !help[1].some((i) => i[0] === "Documentación para desarrolladores…")) {
      help[1].push("-");
      help[1].push(["Documentación para desarrolladores…", "", openDocs]);
      help[1].push(["Guía de complementos…", "", openGuide]);
    }
    if (typeof buildMenus === "function") buildMenus();
  }

  // ---------- cargar un complemento JS ----------
  function register(def) {
    if (!def || !def.id) throw new Error("Addons.register necesita un id");
    registry.push(def);
    if (started) setup(def);
  }

  function setup(def) {
    if (setupDone.has(def.id)) return;
    setupDone.add(def.id);
    try {
      def.setup?.(Craft);
    } catch (e) {
      errors.push(`${def.id}: ${e.message}`);
      console.error(`[addon:${def.id}]`, e);
      toast(`Complemento ${def.id}: ${e.message}`, true);
    }
  }

  async function start() {
    coreMenu();
    // enganchar eventos del editor sin cambiar su código
    for (const [name, event] of [
      ["openPage", "page:open"], ["detectCurrent", "page:detect"], ["translateCurrent", "page:translate"],
      ["cleanDetectedPage", "page:clean"], ["cleanDetectedAll", "pages:clean"], ["render", "render"],
    ]) {
      if (typeof window[name] === "function" && !window[name].__addonHooked) {
        const original = window[name];
        const hooked = function (...args) {
          emit(`before:${event}`, ...args);
          const out = original.apply(this, args);
          if (out && typeof out.then === "function") return out.then((v) => { emit(`after:${event}`, ...args); return v; });
          emit(`after:${event}`, ...args);
          return out;
        };
        hooked.__addonHooked = true;
        window[name] = hooked;
      }
    }
    started = true;
    try {
      info = await api("/api/addons");
      for (const p of info.plugins || []) {
        if (!p.enabled || !p.loaded) continue;
        try {
          for (const css of (Array.isArray(p.style) ? p.style : [p.style]).filter(Boolean)) loadStyle(assetUrl(p.id, css));
          for (const js of (Array.isArray(p.web) ? p.web : [p.web]).filter(Boolean)) await loadScript(assetUrl(p.id, js));
        } catch (e) {
          errors.push(`${p.id}: ${e.message}`);
          console.error(`[addon:${p.id}]`, e);
        }
      }
      for (const def of registry) setup(def);
      if (typeof buildMenus === "function") buildMenus();
      document.documentElement.dataset.addons = JSON.stringify({
        loaded: (info.plugins || []).filter((p) => p.loaded).map((p) => p.id),
        registry: registry.map((d) => d.id),
        menu: ((MENUS.find((m) => m[0] === "Complementos") || [])[1] || []).map((i) => i[0]),
        tools: TOOLS.map((t) => t.id),
        errors,
      });
      emit("addons:ready", info.plugins || []);
    } catch (e) {
      errors.push(e.message);
      console.error("[addons]", e);
      toast("No se pudieron cargar los complementos: " + e.message, true);
    }
  }

  // ---------- API pública ----------
  const Craft = {
    version: VERSION,
    S, MENUS, TOOLS, prefs,
    api, toast, status, uid, esc,
    curPage, stateForSave, commit, render, openPage, buildMenus, buildToolbox, setTool,
    detectCurrent, translateCurrent, cleanDetectedPage, cleanDetectedAll,
    on, emit, wrap, addMenuItem, addMenu, addTool, dialog,
    asset: assetUrl,
    get plugins() { return info.plugins || []; },
    get errors() { return errors; },
  };
  window.Craft = Craft;

  return {
    version: VERSION,
    register,
    start,
    get plugins() { return info.plugins || []; },
    get registry() { return registry.slice(); },
    get errors() { return errors.slice(); },
    openAdmin,
    openDocs,
    openGuide,
    openScaffold,
  };
})();
window.Addons = Addons;

// estilos propios del administrador (no dependen de app.css)
(() => {
  const s = document.createElement("style");
  s.textContent = `
    .addon-modal .dialog { width: min(760px, 94vw); max-height: 86vh; display: flex; flex-direction: column; }
    .addon-modal .addon-dialog-body { overflow: auto; padding: 4px 2px 10px; }
    .addon-row { display: flex; gap: 10px; padding: 10px 6px; border-bottom: 1px solid rgba(128,128,128,.25); }
    .addon-check { padding-top: 2px; }
    .addon-main { flex: 1; min-width: 0; }
    .addon-id { opacity: .65; font-size: 12px; margin-left: 6px; }
    .addon-desc { font-size: 13px; opacity: .85; margin-top: 2px; }
    .addon-meta { font-size: 12px; opacity: .7; margin-top: 3px; }
    .addon-err { color: #d33; }
    .addon-hint { font-size: 12px; opacity: .7; margin-top: 12px; }
    .addon-guide h3 { margin: 18px 0 6px; font-size: 15px; }
    .addon-guide p, .addon-guide li { font-size: 13px; line-height: 1.45; }
    .addon-guide pre { background: rgba(128,128,128,.12); padding: 8px 10px; border-radius: 6px; overflow: auto; font-size: 12px; }
    .addon-guide code { font-size: 12px; }
    .addon-guide ul, .addon-guide ol { padding-left: 20px; }
    .docs-dialog .dialog { width: min(1180px, 97vw); height: 88vh; max-height: 88vh; display: flex; flex-direction: column; }
    .docs-dialog .addon-dialog-body { flex: 1; min-height: 0; overflow: hidden; padding: 0; }
    .docs-shell { display: flex; height: 100%; min-height: 0; }
    .docs-nav { width: 260px; overflow: auto; border-right: 1px solid rgba(128,128,128,.25); padding: 8px; }
    .docs-tab { display: block; width: 100%; text-align: left; background: none; border: 0; padding: 6px 8px; border-radius: 5px; cursor: pointer; font: inherit; font-size: 12px; color: inherit; }
    .docs-tab:hover, .docs-tab.on { background: rgba(128,128,128,.18); }
    .docs-sep { font-size: 11px; text-transform: uppercase; opacity: .55; margin: 12px 8px 4px; }
    .docs-main { flex: 1; overflow: auto; padding: 10px 20px 24px; }
    .docs-article h1 { font-size: 20px; } .docs-article h2 { font-size: 17px; } .docs-article h3 { font-size: 14px; }
    .docs-article p, .docs-article li { font-size: 13px; line-height: 1.45; }
    .docs-article table, .docs-table { border-collapse: collapse; width: 100%; margin: 8px 0; font-size: 12px; }
    .docs-article th, .docs-article td, .docs-table th, .docs-table td { border: 1px solid rgba(128,128,128,.25); padding: 4px 6px; vertical-align: top; }
    .docs-article pre, .docs-main pre { background: rgba(128,128,128,.12); padding: 8px 10px; border-radius: 6px; overflow: auto; font-size: 12px; }
    .docs-main input { background: rgba(128,128,128,.1); border: 1px solid rgba(128,128,128,.3); color: inherit; padding: 5px 7px; border-radius: 5px; }
    .docs-main details { margin: 8px 0; } .docs-main summary { cursor: pointer; }
    .docs-main code { font-size: 12px; }
    code { font-size: 12px; }
  `;
  document.head.appendChild(s);
})();

if (!BG) Addons.start().then(() => {
  try {
    const q = new URLSearchParams(location.search).get("addons");
    if (q === "1") setTimeout(() => Addons.openAdmin(), 300);
    else if (q === "guide") setTimeout(() => Addons.openGuide(), 300);
    else if (q === "create") setTimeout(() => Addons.openScaffold(), 300);
    else if (q === "docs") setTimeout(() => Addons.openDocs(), 300);
  } catch (_) { /* nada */ }
});
