/* Biblioteca Suwayomi · explorar, leer y descargar en CBZ desde tu Suwayomi-Server.
 * Menú Complementos → Biblioteca Suwayomi…
 * El navegador solo muestra: todas las llamadas a Suwayomi las hace el servidor de YotiCraft.
 */
Addons.register({
  id: "suwayomi-bridge",
  setup(craft) {
    const BASE = "/api/addons/suwayomi-bridge";
    const esc = craft.esc;
    // todos los diálogos del addon llevan la clase sb-ui (estilos propios encima de los de la app)
    const dlg = (...a) => { const d = craft.dialog(...a); d.el.classList.add("sb-ui"); return d; };
    const call = (path, json) => craft.api(BASE + path, json === undefined ? {} : { method: "POST", json });
    const st = {
      tab: localStorage.getItem("sb_tab") || "library", back: "explore", sources: [], langs: [], prefs: null,
      lib: null, libCat: localStorage.getItem("sb_libcat") || "all", libFilter: "",
      gq: "", gOnlyResults: localStorage.getItem("sb_gonly") !== "0", gResults: new Map(), gToken: 0, source: localStorage.getItem("sb_source") || "", mode: "POPULAR", query: "",
      page: 1, hasNext: false, mangas: [], manga: null, chapters: [], local: null, sel: new Set(),
      exts: [], extFilter: "", extLang: localStorage.getItem("sb_extlang") || "", jobs: [], poll: null, dlg: null,
      chFilter: "",
    };

    // ---------------------------------------------------------------- ventana principal
    function open() {
      if (st.dlg && document.body.contains(st.dlg.el)) return;
      const d = dlg("Biblioteca Suwayomi", `
        <div class="sb-tabs">
          <button data-tab="library">Biblioteca</button>
          <button data-tab="explore">Explorar</button>
          <button data-tab="global">Búsqueda global</button>
          <button data-tab="ext">Extensiones</button>
          <button data-tab="stores">Tiendas</button>
          <button data-tab="jobs">Descargas <span class="sb-badge" hidden></span></button>
          <button data-tab="config">Configuración</button>
          <span class="sb-conn muted"></span>
        </div>
        <div class="sb-view"></div>`, []);
      d.el.classList.add("sb-modal");
      st.dlg = d;
      d.body.querySelectorAll(".sb-tabs [data-tab]").forEach((b) => (b.onclick = () => show(b.dataset.tab)));
      checkConn();
      show(st.manga ? "manga" : (["manga"].includes(st.tab) ? st.back : st.tab));
      startPoll();
    }
    const view = () => st.dlg.body.querySelector(".sb-view");
    const alive = () => st.dlg && document.body.contains(st.dlg.el);

    function show(tab) {
      // la pestaña de donde se abrió la serie vuelve a la serie («← Volver» la cierra)
      if (tab === st.back && st.manga) tab = "manga";
      else if (tab !== "manga" && ["library", "explore", "global"].includes(tab)) { st.manga = null; st.back = tab; }
      st.tab = tab;
      if (tab !== "manga") localStorage.setItem("sb_tab", tab);
      st.dlg.body.querySelectorAll(".sb-tabs [data-tab]").forEach((b) =>
        b.classList.toggle("on", b.dataset.tab === (tab === "manga" ? st.back : tab)));
      ({ library: renderLibrary, explore: renderExplore, global: renderGlobal, manga: renderManga, ext: renderExt,
        stores: renderStores, jobs: renderJobs, config: renderConfig })[tab]();
    }

    async function checkConn() {
      const el = st.dlg.body.querySelector(".sb-conn");
      el.textContent = "Conectando…";
      const r = await call("/status").catch((e) => ({ ok: false, error: e.message }));
      if (!alive()) return;
      el.textContent = r.ok ? `${r.server.name} ${r.server.version}` : "Sin conexión con Suwayomi";
      el.title = r.ok ? r.url : r.error;
      el.classList.toggle("sb-err", !r.ok);
      return r.ok;
    }

    const loading = (txt = "Cargando…") => `<p class="muted sb-loading">${esc(txt)}</p>`;
    const errBox = (e, retry) => {
      const div = document.createElement("div");
      div.className = "sb-error";
      div.innerHTML = `<p>${esc(e.message || e)}</p>`;
      if (retry) { const b = document.createElement("button"); b.textContent = "Reintentar"; b.onclick = retry; div.appendChild(b); }
      return div;
    };


    // ---------------------------------------------------------------- idiomas y fuentes (los mismos de la WebUI)
    const LANG_NAMES = (() => { try { return new Intl.DisplayNames(["es"], { type: "language" }); } catch (_) { return null; } })();
    function langName(code) {
      const c = String(code || "").toLowerCase();
      if (c === "all" || c === "multi") return "Varios idiomas";
      if (c === "other" || c === "localsourcelang" || !c) return "Otros";
      try { const n = LANG_NAMES?.of(code); if (n && n.toLowerCase() !== c) return n.charAt(0).toUpperCase() + n.slice(1) + ` (${code})`; } catch (_) {}
      return code;
    }
    const sameLang = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
    async function loadSources(force = false) {
      if (st.sources.length && st.prefs && !force) return;
      const r = await call("/sources");
      st.sources = r.sources; st.langs = r.langs;
      const p = r.prefs || {};
      const fallback = [...new Set((navigator.languages || ["es"]).map((l) => l.split("-")[0].toLowerCase())), "all"];
      st.prefs = { langs: Array.isArray(p.langs) ? p.langs : fallback, showNsfw: p.showNsfw !== false, fromWebUI: Array.isArray(p.langs) };
    }
    // fuentes que se ven: idioma activado, fuente activada y +18 si corresponde (la fuente local siempre)
    function visibleSources(keepLocal) {
      const P = st.prefs || { langs: [], showNsfw: true };
      return st.sources.filter((s) => (s.isLocal ? keepLocal
        : s.enabled && (P.showNsfw || !s.isNsfw) && P.langs.some((l) => sameLang(l, s.lang))));
    }
    function groupByLang(list) {
      const m = new Map();
      for (const s of list) { const k = s.isLocal ? "other" : s.lang; if (!m.has(k)) m.set(k, []); m.get(k).push(s); }
      for (const items of m.values()) items.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      return [...m.entries()].sort((a, b) => (a[0] === "all" ? -1 : b[0] === "all" ? 1 : a[0] === "other" ? 1 : b[0] === "other" ? -1 : langName(a[0]).localeCompare(langName(b[0]))));
    }
    async function openLangs(after) {
      try { await loadSources(); } catch (e) { craft.toast(e.message, true); return; }
      const langs = new Set(st.prefs.langs.map((l) => l.toLowerCase()));
      const enabled = new Map(st.sources.map((s) => [s.id, s.enabled]));
      let nsfw = st.prefs.showNsfw;
      const d = dlg("Idiomas y fuentes", `
        <p class="muted">Lo mismo que «Enabled languages and sources» de la WebUI de Suwayomi: los cambios se ven en los dos lados.</p>
        <label class="sb-row"><input type="checkbox" class="sb-nsfw" ${nsfw ? "checked" : ""}> Mostrar fuentes +18</label>
        <input type="text" class="sb-lf" placeholder="Buscar idioma o fuente…" style="width:100%;margin:6px 0">
        <div class="sb-langlist"></div>`, [{
        label: "Aceptar", primary: true, fn: async (close) => {
          const changed = {};
          for (const s of st.sources) if (enabled.get(s.id) !== s.enabled) changed[s.id] = enabled.get(s.id);
          const keep = st.prefs.langs.filter((l) => langs.has(l.toLowerCase()));
          const added = [...langs].filter((l) => !keep.some((k) => k.toLowerCase() === l));
          await call("/prefs", { langs: [...keep, ...added], showNsfw: nsfw, sources: changed });
          st.prefs = { ...st.prefs, langs: [...keep, ...added], showNsfw: nsfw };
          for (const s of st.sources) s.enabled = enabled.get(s.id);
          close(); after?.();
        },
      }]);
      d.el.classList.add("sb-modal-small");
      d.body.querySelector(".sb-nsfw").onchange = (e) => { nsfw = e.target.checked; draw(); };
      d.body.querySelector(".sb-lf").oninput = draw;
      function draw() {
        const f = d.body.querySelector(".sb-lf").value.trim().toLowerCase();
        const box = d.body.querySelector(".sb-langlist");
        box.innerHTML = "";
        const byLang = new Map(groupByLang(st.sources.filter((s) => !s.isLocal && (nsfw || !s.isNsfw))));
        for (const lang of st.langs) {
          const items = byLang.get(lang) || [];
          const matchLang = !f || langName(lang).toLowerCase().includes(f) || lang.toLowerCase().includes(f);
          const shown = matchLang ? items : items.filter((s) => (s.name || "").toLowerCase().includes(f));
          if (!shown.length && !matchLang) continue;
          const on = langs.has(lang.toLowerCase());
          const sec = document.createElement("div"); sec.className = "sb-lang";
          sec.innerHTML = `<label class="sb-langhead"><span><b>${esc(langName(lang))}</b> <span class="muted">${items.length} fuente(s)</span></span>
            <input type="checkbox" class="sb-switch" ${on ? "checked" : ""}></label>`;
          sec.querySelector(".sb-switch").onchange = (e) => { e.target.checked ? langs.add(lang.toLowerCase()) : langs.delete(lang.toLowerCase()); draw(); };
          if (on || f) {
            for (const s of shown) {
              const row = document.createElement("label"); row.className = "sb-srcrow" + (on ? "" : " off");
              row.innerHTML = `${s.icon ? `<img src="${esc(s.icon)}" alt="" loading="lazy">` : `<span class="sb-noicon"></span>`}
                <span>${esc(s.name || s.displayName)}${s.isNsfw ? ` <span class="muted">+18</span>` : ""}</span>
                <input type="checkbox" ${enabled.get(s.id) ? "checked" : ""}>`;
              row.querySelector("input").onchange = (e) => enabled.set(s.id, e.target.checked);
              sec.appendChild(row);
            }
          }
          box.appendChild(sec);
        }
        if (!box.children.length) box.innerHTML = `<p class="muted">Sin coincidencias.</p>`;
      }
      draw();
    }

    // ---------------------------------------------------------------- biblioteca de Suwayomi
    async function renderLibrary(force = false) {
      const v = view();
      v.innerHTML = `
        <div class="sb-bar sb-cats"></div>
        <div class="sb-bar"><input type="text" class="sb-lq" placeholder="Filtrar la biblioteca…" value="${esc(st.libFilter)}">
          <button class="sb-lref" title="Volver a leer la biblioteca de Suwayomi">Actualizar</button></div>
        <div class="sb-grid">${loading()}</div>`;
      v.querySelector(".sb-lq").oninput = (e) => { st.libFilter = e.target.value; drawLibrary(); };
      v.querySelector(".sb-lref").onclick = () => renderLibrary(true);
      try { if (!st.lib || force) st.lib = await call("/library"); }
      catch (e) { if (alive()) v.querySelector(".sb-grid").replaceWith(errBox(e, () => renderLibrary(true))); return; }
      if (!alive() || st.tab !== "library") return;
      drawLibrary();
    }
    function inCat(m, c) {
      if (st.libCat === "all") return true;
      if (!c) return true;
      return c.default ? (!m.categoryIds.length || m.categoryIds.includes(c.id)) : m.categoryIds.includes(c.id);
    }
    function drawLibrary() {
      const v = view(), L = st.lib;
      if (!L) return;
      const cats = L.categories.filter((c) => !c.default || L.mangas.some((m) => !m.categoryIds.length || m.categoryIds.includes(c.id)));
      if (st.libCat !== "all" && !cats.some((c) => String(c.id) === st.libCat)) st.libCat = "all";
      const catBox = v.querySelector(".sb-cats");
      catBox.innerHTML = "";
      const chip = (id, label, n) => {
        const b = document.createElement("button"); b.className = "sb-chip" + (st.libCat === id ? " on" : "");
        b.innerHTML = `${esc(label)} <span class="muted">${n}</span>`;
        b.onclick = () => { st.libCat = id; localStorage.setItem("sb_libcat", id); drawLibrary(); };
        catBox.appendChild(b);
      };
      chip("all", "Todo", L.mangas.length);
      for (const c of cats) chip(String(c.id), c.default ? "Sin categoría" : c.name, L.mangas.filter((m) => (c.default ? !m.categoryIds.length || m.categoryIds.includes(c.id) : m.categoryIds.includes(c.id))).length);
      const cat = cats.find((c) => String(c.id) === st.libCat);
      const f = st.libFilter.trim().toLowerCase();
      const list = L.mangas.filter((m) => inCat(m, cat) && (!f || `${m.title} ${m.author || ""} ${m.source?.displayName || ""}`.toLowerCase().includes(f)));
      const grid = v.querySelector(".sb-grid");
      grid.innerHTML = list.length ? "" : `<p class="muted">${L.mangas.length ? "Nada coincide." : "Tu biblioteca de Suwayomi está vacía. Abre una serie y pulsa «Añadir a la biblioteca»."}</p>`;
      for (const m of list) {
        const card = mangaCard(m);
        if (m.unreadCount) card.querySelector(".sb-cover").insertAdjacentHTML("beforeend", `<span class="sb-unread">${m.unreadCount}</span>`);
        card.querySelector(".sb-title").insertAdjacentHTML("afterend", `<div class="sb-sub muted">${esc(m.source?.displayName || "")}</div>`);
        card.onclick = () => openManga(m.id, m, false);
        grid.appendChild(card);
      }
    }
    function mangaCard(m) {
      const card = document.createElement("button");
      card.className = "sb-card"; card.title = m.title;
      card.innerHTML = `<div class="sb-cover">${m.thumb ? `<img loading="lazy" src="${esc(m.thumb)}" alt="">` : ""}${m.inLibrary ? `<span class="sb-inlib" title="En la biblioteca">★</span>` : ""}</div>
        <div class="sb-title">${esc(m.title)}</div>`;
      card.onclick = () => openManga(m.id, m);
      return card;
    }

    // ---------------------------------------------------------------- búsqueda global (todas las fuentes visibles)
    async function renderGlobal() {
      const v = view();
      v.innerHTML = `
        <div class="sb-bar">
          <input type="text" class="sb-gq" placeholder="Buscar una serie en todas las fuentes…" value="${esc(st.gq)}">
          <button class="primary sb-ggo">Buscar</button>
          <label class="sb-row"><input type="checkbox" class="sb-gonly" ${st.gOnlyResults ? "checked" : ""}> Solo con resultados</label>
          <button class="sb-langs">Idiomas y fuentes</button>
        </div>
        <div class="sb-gsum muted"></div>
        <div class="sb-global"></div>`;
      const q = v.querySelector(".sb-gq");
      const go = () => { st.gq = q.value.trim(); runGlobal(); };
      v.querySelector(".sb-ggo").onclick = go;
      q.onkeydown = (e) => { if (e.key === "Enter") go(); };
      v.querySelector(".sb-gonly").onchange = (e) => { st.gOnlyResults = e.target.checked; localStorage.setItem("sb_gonly", e.target.checked ? "1" : "0"); drawGlobal(); };
      v.querySelector(".sb-langs").onclick = () => openLangs(() => { if (st.gq) runGlobal(); else renderGlobal(); });
      try { await loadSources(); } catch (e) { v.querySelector(".sb-global").replaceChildren(errBox(e, renderGlobal)); return; }
      if (!alive() || st.tab !== "global") return;
      if (st.gResults.size) drawGlobal();
      else v.querySelector(".sb-gsum").textContent = `Se buscará en ${visibleSources(false).length} fuente(s) de: ${st.prefs.langs.map(langName).join(", ")}.`;
      q.focus();
    }
    async function runGlobal() {
      if (!st.gq) { craft.toast("Escribe qué buscar.", true); return; }
      const token = ++st.gToken;
      const list = visibleSources(false);
      if (!list.length) { craft.toast("No hay fuentes visibles: revisa «Idiomas y fuentes».", true); return; }
      st.gResults = new Map(list.map((s) => [s.id, { source: s, state: "cola", mangas: [] }]));
      drawGlobal();
      const queue = [...list];
      const one = async () => {
        while (queue.length && token === st.gToken) {
          const s = queue.shift(); const r = st.gResults.get(s.id);
          r.state = "buscando"; drawGlobalSoon();
          try {
            const res = await call("/browse", { source: s.id, type: "SEARCH", query: st.gq, page: 1 });
            if (token !== st.gToken) return;
            r.mangas = res.mangas; r.hasNext = res.hasNextPage; r.state = "listo";
          } catch (e) { if (token !== st.gToken) return; r.state = "error"; r.error = e.message; }
          drawGlobalSoon();
        }
      };
      await Promise.all(Array.from({ length: Math.min(5, list.length) }, one));
      if (token === st.gToken) drawGlobal();
    }
    let gTimer = null;
    const drawGlobalSoon = () => { if (!gTimer) gTimer = setTimeout(() => { gTimer = null; drawGlobal(); }, 150); };
    function drawGlobal() {
      if (!alive() || st.tab !== "global") return;
      const box = view().querySelector(".sb-global"), sum = view().querySelector(".sb-gsum");
      if (!box) return;
      const all = [...st.gResults.values()];
      const pending = all.filter((r) => r.state === "cola" || r.state === "buscando").length;
      const withRes = all.filter((r) => r.mangas.length).length;
      sum.textContent = all.length ? `${withRes} de ${all.length} fuente(s) con resultados${pending ? ` · buscando en ${pending}…` : ""}` : "";
      // primero las que tienen resultados, luego las que siguen buscando
      const rank = (r) => (r.mangas.length ? 0 : r.state === "buscando" || r.state === "cola" ? 1 : 2);
      const rows = all.filter((r) => !st.gOnlyResults || r.mangas.length || (r.state !== "listo" && r.state !== "error"))
        .sort((a, b) => rank(a) - rank(b) || (a.source.name || "").localeCompare(b.source.name || ""));
      box.innerHTML = "";
      for (const r of rows) {
        const sec = document.createElement("div"); sec.className = "sb-gsrc";
        const status = r.state === "error" ? `<span class="sb-err">${esc(r.error)}</span>`
          : r.state === "listo" ? `<span class="muted">${r.mangas.length ? r.mangas.length + (r.hasNext ? "+" : "") + " resultado(s)" : "Sin resultados"}</span>`
          : `<span class="muted">${r.state === "buscando" ? "Buscando…" : "En espera"}</span>`;
        sec.innerHTML = `<div class="sb-ghead"><span><b>${esc(r.source.name || r.source.displayName)}</b> <span class="muted">${esc(langName(r.source.lang))}</span></span>
          ${status}<span class="spacer"></span><button class="sb-gopen" title="Ver la búsqueda completa en esta fuente">Abrir →</button></div>
          <div class="sb-grow"></div>`;
        sec.querySelector(".sb-gopen").onclick = () => {
          st.source = r.source.id; st.mode = "SEARCH"; st.query = st.gq; st.page = 1; st.mangas = [];
          localStorage.setItem("sb_source", st.source); show("explore");
        };
        const rowBox = sec.querySelector(".sb-grow");
        for (const m of r.mangas) rowBox.appendChild(mangaCard(m));
        box.appendChild(sec);
      }
      if (!rows.length && all.length && !pending) box.innerHTML = `<p class="muted">Ninguna fuente encontró «${esc(st.gq)}».</p>`;
    }

    // ---------------------------------------------------------------- explorar
    async function renderExplore() {
      const v = view();
      v.innerHTML = `
        <div class="sb-bar">
          <select class="sb-src"><option>Cargando fuentes…</option></select>
          <select class="sb-mode">
            <option value="POPULAR">Populares</option><option value="LATEST">Recientes</option><option value="SEARCH">Buscar</option>
          </select>
          <input type="text" class="sb-q" placeholder="Buscar en la fuente…" value="${esc(st.query)}">
          <button class="primary sb-go">Ver</button>
          <button class="sb-langs" title="Elegir idiomas, fuentes y contenido +18">Idiomas y fuentes</button>
        </div>
        <div class="sb-grid"></div>
        <div class="sb-more"></div>`;
      const sel = v.querySelector(".sb-src"), mode = v.querySelector(".sb-mode"), q = v.querySelector(".sb-q");
      mode.value = st.mode;
      const go = () => {
        st.source = sel.value; st.mode = q.value.trim() ? "SEARCH" : mode.value === "SEARCH" ? "POPULAR" : mode.value;
        st.query = q.value.trim(); st.page = 1; st.mangas = [];
        localStorage.setItem("sb_source", st.source);
        mode.value = st.mode;
        loadMangas();
      };
      v.querySelector(".sb-go").onclick = go;
      q.onkeydown = (e) => { if (e.key === "Enter") go(); };
      mode.onchange = () => { if (mode.value !== "SEARCH") { q.value = ""; go(); } else q.focus(); };
      sel.onchange = go;
      v.querySelector(".sb-langs").onclick = () => openLangs(() => { st.mangas = []; renderExplore(); });
      try { await loadSources(); }
      catch (e) { v.querySelector(".sb-grid").replaceWith(errBox(e, renderExplore)); return; }
      if (!alive() || st.tab !== "explore") return;
      const list = visibleSources(true);
      if (st.sources.length && !list.length) {
        sel.innerHTML = "<option>Ninguna fuente visible</option>";
        v.querySelector(".sb-grid").innerHTML = `<p class="muted">Ninguna fuente coincide con los idiomas elegidos. Revisa <b>Idiomas y fuentes</b>.</p>`;
        return;
      }
      if (!st.sources.length) {
        sel.innerHTML = "<option>No hay fuentes</option>";
        v.querySelector(".sb-grid").innerHTML = `<p class="muted">No tienes fuentes instaladas. Agrega una tienda en
          <b>Tiendas</b> e instala extensiones en <b>Extensiones</b>.</p>`;
        return;
      }
      const grouped = groupByLang(list);
      sel.innerHTML = grouped.map(([lang, items]) => `<optgroup label="${esc(langName(lang))}">${
        items.map((s) => `<option value="${esc(s.id)}">${esc(s.name || s.displayName)}${s.isNsfw ? " · +18" : ""}</option>`).join("")}</optgroup>`).join("");
      if (!list.some((s) => s.id === st.source)) { st.source = grouped[0][1][0].id; st.mangas = []; }
      sel.value = st.source;
      if (st.mangas.length) drawMangas(); else loadMangas();
    }

    async function loadMangas(more = false) {
      const grid = view().querySelector(".sb-grid"), moreBox = view().querySelector(".sb-more");
      if (!more) grid.innerHTML = loading();
      moreBox.innerHTML = more ? loading("Cargando más…") : "";
      try {
        const r = await call("/browse", { source: st.source, type: st.mode, query: st.query, page: st.page });
        if (!alive() || st.tab !== "explore") return;
        st.mangas = more ? st.mangas.concat(r.mangas) : r.mangas;
        st.hasNext = r.hasNextPage;
        drawMangas();
      } catch (e) {
        if (!alive()) return;
        (more ? moreBox : grid).replaceChildren(errBox(e, () => loadMangas(more)));
      }
    }

    function drawMangas() {
      const grid = view().querySelector(".sb-grid"), moreBox = view().querySelector(".sb-more");
      grid.innerHTML = st.mangas.length ? "" : `<p class="muted">Sin resultados.</p>`;
      const seen = new Set();
      for (const m of st.mangas) {
        if (seen.has(m.id)) continue; seen.add(m.id);
        grid.appendChild(mangaCard(m));
      }
      moreBox.innerHTML = "";
      if (st.hasNext) {
        const b = document.createElement("button"); b.textContent = "Cargar más";
        b.onclick = () => { st.page += 1; loadMangas(true); };
        moreBox.appendChild(b);
      }
    }

    // ---------------------------------------------------------------- ficha de la serie
    async function openManga(id, preview, refresh = true) {
      st.manga = preview || { id }; st.chapters = []; st.local = null; st.sel.clear(); st.chFilter = "";
      st.back = ["library", "explore", "global"].includes(st.tab) ? st.tab : st.back;
      show("manga");
      try {
        const r = await call("/manga", { id, refresh });
        if (!alive() || st.manga?.id !== id) return;
        st.manga = r.manga; st.chapters = r.chapters; st.local = r.local;
        renderManga();
      } catch (e) {
        if (alive()) view().querySelector(".sb-chapters").replaceChildren(errBox(e, () => openManga(id, preview, refresh)));
      }
    }

    const numKey = (n) => (n == null || n < 0 ? null : Math.round(n * 1000) / 1000);
    function isLocal(ch) {
      const L = st.local;
      if (!L) return false;
      const n = numKey(ch.chapterNumber);
      if (n != null && L.nums.some((x) => numKey(x) === n)) return true;
      const nm = safeName(ch.name).toLowerCase();
      return n == null && nm.length > 3 && L.names.some((x) => x.toLowerCase().includes(nm));
    }
    const fmtDate = (ms) => { const n = Number(ms); return n > 0 ? new Date(n).toLocaleDateString() : ""; };
    const fmtNum = (n) => (n == null || n < 0 ? "—" : Number.isInteger(n) ? String(n) : String(+n.toFixed(3)));

    function renderManga() {
      const m = st.manga || {}, L = st.local;
      const v = view();
      v.innerHTML = `
        <div class="sb-bar"><button class="sb-back">← Volver</button><span class="spacer"></span>
          ${m.title ? `<button class="sb-lib ${m.inLibrary ? "on" : ""}">${m.inLibrary ? "★ En la biblioteca" : "＋ Añadir a la biblioteca"}</button>` : ""}
          <button class="sb-refresh" title="Volver a pedir la ficha y los capítulos a la fuente">Actualizar</button></div>
        <div class="sb-head">
          <div class="sb-cover big">${m.thumb ? `<img src="${esc(m.thumb)}" alt="">` : ""}</div>
          <div class="sb-info">
            <h3>${esc(m.title || "Cargando…")}</h3>
            <p class="muted">${esc([m.author, m.artist && m.artist !== m.author ? m.artist : "", m.source?.displayName].filter(Boolean).join(" · "))}</p>
            ${m.genre?.length ? `<p class="sb-genres">${m.genre.map((g) => `<span>${esc(g)}</span>`).join("")}</p>` : ""}
            ${m.description ? `<p class="sb-desc">${esc(m.description)}</p>` : ""}
            ${m.chapterError ? `<p class="sb-err">No se pudo actualizar la lista de capítulos: ${esc(m.chapterError)}</p>` : ""}
            <div class="sb-folder"></div>
          </div>
        </div>
        <div class="sb-bar sb-chbar">
          <label class="sb-row"><input type="checkbox" class="sb-all"> Todos</label>
          <button class="sb-missing">Seleccionar los que faltan</button>
          <input type="text" class="sb-chf" placeholder="Filtrar capítulos…" value="${esc(st.chFilter)}">
          <span class="spacer"></span>
          <span class="sb-count muted"></span>
          <button class="primary sb-dl">Descargar en CBZ</button>
        </div>
        <div class="sb-chapters">${st.chapters.length ? "" : loading("Cargando capítulos…")}</div>`;
      v.querySelector(".sb-back").onclick = () => { st.manga = null; show(st.back); };
      v.querySelector(".sb-refresh").onclick = () => openManga(m.id, m, true);
      v.querySelector(".sb-lib")?.addEventListener("click", async (e) => {
        const b = e.target; b.disabled = true;
        try {
          const r = await call("/library/set", { id: m.id, inLibrary: !m.inLibrary });
          m.inLibrary = r.inLibrary; st.lib = null;
          b.classList.toggle("on", m.inLibrary);
          b.textContent = m.inLibrary ? "★ En la biblioteca" : "＋ Añadir a la biblioteca";
          craft.toast(m.inLibrary ? "Añadida a la biblioteca de Suwayomi." : "Quitada de la biblioteca.");
        } catch (err) { craft.toast(err.message, true); }
        b.disabled = false;
      });
      drawFolder();
      if (!st.chapters.length && L) v.querySelector(".sb-chapters").innerHTML = `<p class="muted">Esta serie no tiene capítulos.</p>`;
      if (st.chapters.length) drawChapters();
      v.querySelector(".sb-all").onchange = (e) => {
        for (const ch of visibleChapters()) e.target.checked ? st.sel.add(ch.id) : st.sel.delete(ch.id);
        drawChapters();
      };
      v.querySelector(".sb-missing").onclick = () => {
        st.sel.clear();
        for (const ch of visibleChapters()) if (!isLocal(ch)) st.sel.add(ch.id);
        drawChapters();
      };
      v.querySelector(".sb-chf").oninput = (e) => { st.chFilter = e.target.value; drawChapters(); };
      v.querySelector(".sb-dl").onclick = startDownload;
    }

    function visibleChapters() {
      const f = st.chFilter.trim().toLowerCase();
      return f ? st.chapters.filter((ch) => `${ch.name} ${ch.scanlator || ""} ${fmtNum(ch.chapterNumber)}`.toLowerCase().includes(f)) : st.chapters;
    }

    function drawChapters() {
      const box = view().querySelector(".sb-chapters");
      if (!box) return;
      const list = visibleChapters();
      box.innerHTML = "";
      for (const ch of list) {
        const row = document.createElement("div");
        const here = isLocal(ch);
        row.className = "sb-ch" + (here ? " local" : "");
        row.innerHTML = `
          <label class="sb-chk"><input type="checkbox" ${st.sel.has(ch.id) ? "checked" : ""}></label>
          <div class="sb-chmain"><div class="sb-chname">${esc(ch.name)}</div>
            <div class="muted sb-chmeta">${esc([ch.scanlator, fmtDate(ch.uploadDate), ch.pageCount > 0 ? ch.pageCount + " págs." : ""].filter(Boolean).join(" · "))}</div></div>
          <span class="sb-state">${here ? "✓ en la carpeta" : ""}</span>
          <button class="sb-read" title="Leer">Leer</button>
          ${here ? `<button class="sb-imp" title="Crear un capítulo en el traductor con este CBZ">Al traductor</button>` : ""}`;
        row.querySelector("input").onchange = (e) => { e.target.checked ? st.sel.add(ch.id) : st.sel.delete(ch.id); updateCount(); };
        row.querySelector(".sb-read").onclick = () => openReader(ch);
        row.querySelector(".sb-imp")?.addEventListener("click", () => importChapter(ch));
        box.appendChild(row);
      }
      updateCount();
    }

    function updateCount() {
      const c = view().querySelector(".sb-count");
      if (c) c.textContent = st.sel.size ? `${st.sel.size} elegido(s)` : `${st.chapters.length} capítulos`;
    }

    function drawFolder() {
      const box = view().querySelector(".sb-folder");
      if (!box) return;
      const L = st.local;
      if (!L) { box.innerHTML = ""; return; }
      const count = L.files.length;
      box.innerHTML = L.folder
        ? `<div class="sb-path"><b>Carpeta:</b> <span translate="no">${esc(L.folder)}</span>
             ${L.exists ? `<span class="muted">(${count} capítulo${count === 1 ? "" : "s"} ya dentro)</span>` : `<span class="sb-err">no existe</span>`}</div>
           <button class="sb-change">Cambiar carpeta</button> <button class="sb-openf">Abrir carpeta</button>`
        : `<div class="sb-path sb-warn">Elige dónde se guarda esta serie. Los capítulos que ya tengas ahí se detectan solos.</div>
           <button class="primary sb-change">Elegir carpeta…</button>`;
      box.querySelector(".sb-change").onclick = () => chooseFolder();
      box.querySelector(".sb-openf")?.addEventListener("click", () => call(`/open-local/${st.manga.id}`, {}).catch((e) => craft.toast(e.message, true)));
    }

    // ---------------------------------------------------------------- elegir carpeta
    function chooseFolder() {
      const m = st.manga, L = st.local || {};
      const start = L.folder || L.suggested || L.default_folder || "";
      const d = dlg("Carpeta de la serie", `
        <p>Dónde se guardan los CBZ de <b>${esc(m.title)}</b>. Si la carpeta ya tiene capítulos (de antes o de otra
          fuente), se reconocen por su número y no se vuelven a bajar.</p>
        <p><input type="text" class="sb-fpath" style="width:100%" placeholder="D:\\Manga\\${esc(m.title || "Serie")}" value="${esc(start)}"></p>
        <p><label class="sb-row"><input type="checkbox" class="sb-fcreate" checked> Crear la carpeta si no existe</label>
           <label class="sb-row"><input type="checkbox" class="sb-fparent" ${L.default_folder ? "" : "checked"}> Sugerir la carpeta de arriba para las próximas series</label></p>
        <p><button class="sb-native">Buscar en el PC…</button> <button class="sb-browse">Explorar aquí</button></p>
        <div class="sb-dirs"></div>`, [{
        label: "Guardar", primary: true, fn: async (close) => {
          st.local = await call(`/local/${m.id}`, {
            folder: d.body.querySelector(".sb-fpath").value, create: d.body.querySelector(".sb-fcreate").checked,
            remember_parent: d.body.querySelector(".sb-fparent").checked, title: m.title, source: m.source?.displayName,
          });
          close(); drawFolder(); drawChapters();
          craft.toast(`Carpeta guardada. ${st.local.files.length} capítulo(s) encontrados.`);
        },
      }]);
      const input = d.body.querySelector(".sb-fpath");
      d.body.querySelector(".sb-native").onclick = async () => {
        const r = await call("/pick-folder", { start: input.value }).catch((e) => ({ ok: false, error: e.message }));
        if (r.ok && r.folder) input.value = r.folder;
        else if (!r.ok) { craft.toast(r.error + " Usa «Explorar aquí».", true); browse(input.value); }
      };
      d.body.querySelector(".sb-browse").onclick = () => browse(input.value);
      async function browse(path) {
        const box = d.body.querySelector(".sb-dirs");
        box.innerHTML = loading();
        let r;
        try { r = await craft.api(`${BASE}/dirs?path=${encodeURIComponent(path || "")}`); }
        catch (e) { try { r = await craft.api(`${BASE}/dirs?path=`); } catch (e2) { box.replaceChildren(errBox(e2)); return; } }
        box.innerHTML = `<div class="sb-dirhead">${r.path ? `<button class="sb-up">↑ Subir</button> <span translate="no">${esc(r.path)}</span>` : "Unidades"}</div>`;
        if (r.path) {
          input.value = r.path;
          box.querySelector(".sb-up").onclick = () => browse(r.parent || "");
          const nb = document.createElement("button");
          nb.textContent = `＋ Usar «${m.title}» dentro de esta`;
          nb.className = "sb-newdir";
          nb.onclick = () => { input.value = r.path.replace(/[\\/]+$/, "") + (r.path.includes("\\") ? "\\" : "/") + safeName(m.title); };
          box.appendChild(nb);
        }
        const ul = document.createElement("div"); ul.className = "sb-dirlist";
        for (const x of r.dirs) {
          const b = document.createElement("button"); b.textContent = "📁 " + x.name; b.onclick = () => browse(x.path);
          ul.appendChild(b);
        }
        if (!r.dirs.length) ul.innerHTML = `<p class="muted">Sin subcarpetas.</p>`;
        box.appendChild(ul);
      }
    }
    const safeName = (s) => String(s || "Serie").replace(/[<>:"/\\|?*\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "") || "Serie";

    // ---------------------------------------------------------------- descargas
    async function startDownload() {
      if (!st.sel.size) { craft.toast("Elige al menos un capítulo.", true); return; }
      if (!st.local?.folder) { chooseFolder(); return; }
      const already = st.chapters.filter((ch) => st.sel.has(ch.id) && isLocal(ch)).length;
      let overwrite = false;
      if (already) {
        overwrite = await new Promise((res) => {
          dlg("Capítulos que ya tienes", `<p>${already} de los elegidos ya están en la carpeta. ¿Qué hago con ellos?</p>`, [
            { label: "Saltarlos", primary: true, fn: (c) => { c(); res(false); } },
            { label: "Reemplazar", fn: (c) => { c(); res(true); } },
          ]);
        });
        if (!overwrite) {
          for (const ch of st.chapters) if (st.sel.has(ch.id) && isLocal(ch)) st.sel.delete(ch.id);
          if (!st.sel.size) { drawChapters(); craft.toast("No quedó nada por descargar."); return; }
        }
      }
      try {
        const j = await call("/download", { mangaId: st.manga.id, chapterIds: [...st.sel], overwrite });
        craft.toast(`Descargando ${j.total} capítulo(s) de ${j.title}.`);
        st.sel.clear(); drawChapters();
        pollNow();
      } catch (e) { craft.toast(e.message, true); }
    }

    function startPoll() {
      if (st.poll) return;
      st.poll = setInterval(pollNow, 2000);
      pollNow();
    }
    let lastFinished = {};
    async function pollNow() {
      let r;
      try { r = await craft.api(`${BASE}/jobs`); } catch (_) { return; }
      st.jobs = r.jobs;
      const active = st.jobs.filter((j) => ["en cola", "descargando"].includes(j.state));
      // al terminar una descarga de la serie abierta, volver a mirar su carpeta
      for (const j of st.jobs) {
        if (j.state !== "terminado" && j.state !== "cancelado") continue;
        if (lastFinished[j.id]) continue;
        lastFinished[j.id] = true;
        const ok = j.results.filter((x) => x.result === "ok").length, bad = j.results.filter((x) => x.result === "error").length;
        if (Date.now() / 1000 - (j.finished || 0) < 10) craft.toast(`${j.title}: ${ok} descargado(s)${bad ? `, ${bad} con error` : ""}.`, bad > 0, 7000);
        if (alive() && st.manga?.id === j.mangaId) {
          craft.api(`${BASE}/local/${j.mangaId}`).then((L) => { st.local = L; if (st.tab === "manga") { drawFolder(); drawChapters(); } }).catch(() => {});
        }
      }
      if (alive()) {
        const badge = st.dlg.body.querySelector(".sb-badge");
        badge.hidden = !active.length; badge.textContent = active.length;
        if (st.tab === "jobs") drawJobs();
      }
      if (!alive() && !active.length) { clearInterval(st.poll); st.poll = null; }
    }

    function renderJobs() {
      view().innerHTML = `<div class="sb-jobs"></div>`;
      drawJobs();
    }
    function drawJobs() {
      const box = view().querySelector(".sb-jobs");
      if (!box) return;
      if (!st.jobs.length) { box.innerHTML = `<p class="muted">No hay descargas en esta sesión.</p>`; return; }
      box.innerHTML = "";
      for (const j of st.jobs) {
        const ok = j.results.filter((x) => x.result === "ok").length;
        const skip = j.results.filter((x) => x.result === "existe").length;
        const errs = j.results.filter((x) => x.result === "error");
        const pct = j.total ? Math.round(((j.done + (j.page_total ? j.page_done / j.page_total : 0)) / j.total) * 100) : 0;
        const row = document.createElement("div");
        row.className = "sb-job";
        row.innerHTML = `
          <div><b>${esc(j.title)}</b> <span class="muted">· ${esc(j.state)} · ${j.done}/${j.total}</span></div>
          <div class="sb-prog"><i style="width:${Math.min(100, pct)}%"></i></div>
          <div class="muted">${j.current ? `Ahora: ${esc(j.current)} (${j.page_done}/${j.page_total} págs.) · ` : ""}${ok} nuevo(s)${skip ? ` · ${skip} ya estaban` : ""}${errs.length ? ` · <span class="sb-err">${errs.length} con error</span>` : ""}</div>
          ${errs.length ? `<details><summary>Ver errores</summary>${errs.map((x) => `<div>${esc(x.name)}: ${esc(x.error)}</div>`).join("")}</details>` : ""}`;
        if (["en cola", "descargando"].includes(j.state)) {
          const b = document.createElement("button"); b.textContent = "Cancelar";
          b.onclick = () => call(`/jobs/${j.id}/cancel`, {}).then(pollNow).catch((e) => craft.toast(e.message, true));
          row.appendChild(b);
        }
        box.appendChild(row);
      }
    }

    // ---------------------------------------------------------------- importar al traductor
    async function importChapter(ch) {
      const n = numKey(ch.chapterNumber);
      const isZip = (x) => /\.(cbz|zip)$/i.test(x.name);
      const f = st.local.files.find((x) => isZip(x) && (n != null ? numKey(x.num) === n
        : x.name.toLowerCase().includes(safeName(ch.name).toLowerCase())));
      if (!f) { craft.toast("Ese capítulo está en la carpeta pero no en CBZ/ZIP: no se puede importar.", true); return; }
      if (craft.S.busy) { craft.toast("Espera a que termine lo que está haciendo el traductor.", true); return; }
      try {
        craft.status?.(`Importando ${f.name}…`);
        const r = await call("/import", { mangaId: st.manga.id, file: f.name, title: st.manga.title });
        craft.toast(`Capítulo creado en el traductor (${r.pages} páginas).`);
        if (typeof window.loadProjects === "function") await window.loadProjects();
        if (typeof window.openProject === "function") await window.openProject(r.project);
        st.dlg?.close();
      } catch (e) { craft.toast(e.message, true); }
    }

    // ---------------------------------------------------------------- visor
    function openReader(ch) {
      const idx = st.chapters.findIndex((x) => x.id === ch.id);
      const mode = localStorage.getItem("sb_reader") || "vertical";
      const rd = document.createElement("div");
      rd.className = "sb-reader";
      rd.tabIndex = -1;
      rd.innerHTML = `
        <div class="sb-rbar">
          <button class="sb-rclose" title="Cerrar (Esc)">✕</button>
          <span class="sb-rtitle"></span><span class="spacer"></span>
          <select class="sb-rmode"><option value="vertical">Vertical (webtoon)</option><option value="paged">Página a página</option></select>
          <select class="sb-rdir"><option value="ltr">Izq → Der</option><option value="rtl">Der → Izq</option></select>
          <button class="sb-rprev" title="Capítulo anterior">« Anterior</button>
          <button class="sb-rnext" title="Capítulo siguiente">Siguiente »</button>
        </div>
        <div class="sb-rbody"></div>
        <div class="sb-rpage muted"></div>`;
      document.body.appendChild(rd);
      rd.focus();
      const body = rd.querySelector(".sb-rbody"), info = rd.querySelector(".sb-rpage");
      const modeSel = rd.querySelector(".sb-rmode"), dirSel = rd.querySelector(".sb-rdir");
      modeSel.value = mode; dirSel.value = localStorage.getItem("sb_rdir") || "ltr";
      let pages = [], cur = 0, chIdx = idx;
      const close = () => { rd.remove(); document.removeEventListener("keydown", onKey, true); };
      // la lista va de lo más nuevo a lo más viejo: «siguiente» es el índice anterior
      const go = (delta) => { const n = chIdx - delta; if (n >= 0 && n < st.chapters.length) load(n); else craft.toast(delta > 0 ? "No hay capítulo siguiente." : "No hay capítulo anterior."); };
      rd.querySelector(".sb-rclose").onclick = close;
      rd.querySelector(".sb-rprev").onclick = () => go(-1);
      rd.querySelector(".sb-rnext").onclick = () => go(1);
      modeSel.onchange = () => { localStorage.setItem("sb_reader", modeSel.value); draw(); };
      dirSel.onchange = () => { localStorage.setItem("sb_rdir", dirSel.value); draw(); };

      async function load(i) {
        chIdx = i;
        const c = st.chapters[i];
        rd.querySelector(".sb-rtitle").textContent = `${st.manga.title} · ${c.name}`;
        body.innerHTML = loading("Pidiendo páginas a la fuente…");
        try {
          const r = await call("/pages", { chapterId: c.id });
          pages = r.pages; cur = 0; draw();
        } catch (e) { body.replaceChildren(errBox(e, () => load(i))); }
      }
      function draw() {
        body.className = "sb-rbody " + modeSel.value;
        body.innerHTML = "";
        if (!pages.length) { body.innerHTML = `<p class="muted">Sin páginas.</p>`; return; }
        if (modeSel.value === "vertical") {
          pages.forEach((src, i) => {
            const im = new Image(); im.loading = i < 3 ? "eager" : "lazy"; im.src = src; im.alt = `Página ${i + 1}`;
            im.onerror = () => { im.replaceWith(Object.assign(document.createElement("button"), { textContent: `Reintentar página ${i + 1}`, onclick: (e) => { const n = new Image(); n.src = src + "&r=" + Date.now(); e.target.replaceWith(n); } })); };
            body.appendChild(im);
          });
          body.scrollTop = 0;
          info.textContent = `${pages.length} páginas`;
          body.onscroll = () => {
            const imgs = body.querySelectorAll("img"); let k = 0;
            for (let j = 0; j < imgs.length; j++) if (imgs[j].offsetTop - body.scrollTop < body.clientHeight / 2) k = j;
            info.textContent = `Página ${k + 1} / ${pages.length}`;
          };
        } else {
          const im = new Image(); im.src = pages[cur];
          im.onclick = (e) => { const r = im.getBoundingClientRect(); const left = e.clientX < r.left + r.width / 2; step(left === (dirSel.value === "ltr") ? -1 : 1); };
          body.appendChild(im);
          if (pages[cur + 1]) new Image().src = pages[cur + 1];  // precarga
          info.textContent = `Página ${cur + 1} / ${pages.length}`;
          body.onscroll = null;
        }
      }
      function step(d) {
        const n = cur + d;
        if (n < 0) return go(-1);
        if (n >= pages.length) return go(1);
        cur = n; draw();
      }
      function onKey(e) {
        if (!document.body.contains(rd)) return;
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
        if (modeSel.value === "paged" && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
          e.preventDefault(); e.stopPropagation();
          const right = e.key === "ArrowRight";
          step(right === (dirSel.value === "ltr") ? 1 : -1);
        }
      }
      document.addEventListener("keydown", onKey, true);
      load(chIdx);
    }

    // ---------------------------------------------------------------- extensiones
    async function renderExt(refresh = false) {
      const v = view();
      v.innerHTML = `
        <div class="sb-bar">
          <input type="text" class="sb-ef" placeholder="Buscar extensión…" value="${esc(st.extFilter)}">
          <select class="sb-el"><option value="">Todos los idiomas</option></select>
          <span class="spacer"></span>
          <button class="sb-eref" title="Pedir la lista actualizada a las tiendas">Buscar actualizaciones</button>
        </div>
        <div class="sb-exts">${loading()}</div>`;
      v.querySelector(".sb-eref").onclick = () => renderExt(true);
      try {
        st.exts = (await craft.api(`${BASE}/extensions${refresh || !st.exts.length ? "?refresh=true" : ""}`)).extensions;
      } catch (e) { if (alive()) v.querySelector(".sb-exts").replaceChildren(errBox(e, () => renderExt(true))); return; }
      if (!alive() || st.tab !== "ext") return;
      const langs = [...new Set(st.exts.map((x) => x.lang))].sort();
      const ls = v.querySelector(".sb-el");
      ls.innerHTML += langs.map((l) => `<option value="${esc(l)}">${esc(l)}</option>`).join("");
      ls.value = langs.includes(st.extLang) ? st.extLang : "";
      ls.onchange = () => { st.extLang = ls.value; localStorage.setItem("sb_extlang", ls.value); drawExts(); };
      v.querySelector(".sb-ef").oninput = (e) => { st.extFilter = e.target.value; drawExts(); };
      drawExts();
    }
    function drawExts() {
      const box = view().querySelector(".sb-exts");
      if (!box) return;
      const f = st.extFilter.trim().toLowerCase();
      const list = st.exts.filter((x) => (!st.extLang || x.lang === st.extLang) && (!f || x.name.toLowerCase().includes(f)));
      if (!st.exts.length) { box.innerHTML = `<p class="muted">No hay extensiones. Agrega una tienda en la pestaña <b>Tiendas</b>.</p>`; return; }
      box.innerHTML = "";
      for (const x of list.slice(0, 400)) {
        const row = document.createElement("div");
        row.className = "sb-ext";
        row.innerHTML = `${x.icon ? `<img src="${esc(x.icon)}" alt="" loading="lazy">` : `<span class="sb-noicon"></span>`}
          <div class="sb-chmain"><div>${esc(x.name)} <span class="muted">${esc(x.lang)} · v${esc(x.versionName)}${x.isNsfw ? " · +18" : ""}</span></div>
          <div class="muted">${esc(x.extensionStore?.name || "")}${x.isObsolete ? " · obsoleta" : ""}</div></div>`;
        const act = (label, action, primary) => {
          const b = document.createElement("button"); b.textContent = label; if (primary) b.className = "primary";
          b.onclick = async () => {
            b.disabled = true; b.textContent = "…";
            try {
              const r = await call("/extensions/update", { pkgName: x.pkgName, action });
              if (r.extension) Object.assign(x, r.extension); else if (action === "uninstall") x.isInstalled = false;
              st.sources = []; st.prefs = null; // las fuentes cambian: se vuelven a pedir al explorar
              drawExts();
            } catch (e) { craft.toast(e.message, true); b.disabled = false; b.textContent = label; }
          };
          row.appendChild(b);
        };
        if (!x.isInstalled) act("Instalar", "install", true);
        else { if (x.hasUpdate) act("Actualizar", "update", true); act("Desinstalar", "uninstall"); }
        box.appendChild(row);
      }
      if (list.length > 400) box.insertAdjacentHTML("beforeend", `<p class="muted">Mostrando 400 de ${list.length}. Filtra por nombre o idioma.</p>`);
    }

    // ---------------------------------------------------------------- tiendas
    async function renderStores() {
      const v = view();
      v.innerHTML = `
        <p class="muted">Una tienda (Extension Store) es una lista de extensiones. Pega la dirección del índice que
          te dio el mantenedor del repositorio (suele terminar en <code>index.min.json</code>).</p>
        <div class="sb-bar"><input type="text" class="sb-surl" placeholder="https://…/index.min.json" style="flex:1">
          <button class="primary sb-sadd">Agregar</button></div>
        <div class="sb-stores">${loading()}</div>`;
      v.querySelector(".sb-sadd").onclick = async () => {
        const url = v.querySelector(".sb-surl").value.trim();
        try { await call("/stores/add", { url }); craft.toast("Tienda agregada."); st.exts = []; renderStores(); }
        catch (e) { craft.toast(e.message, true); }
      };
      let stores;
      try { stores = (await call("/stores")).stores; }
      catch (e) { if (alive()) v.querySelector(".sb-stores").replaceChildren(errBox(e, renderStores)); return; }
      if (!alive() || st.tab !== "stores") return;
      const box = v.querySelector(".sb-stores");
      box.innerHTML = stores.length ? "" : `<p class="muted">Todavía no hay tiendas.</p>`;
      for (const s of stores) {
        const row = document.createElement("div");
        row.className = "sb-ext";
        row.innerHTML = `<div class="sb-chmain"><div><b>${esc(s.name)}</b> <span class="muted">${s.extensions?.totalCount ?? 0} extensiones${s.isLegacy ? " · formato antiguo" : ""}</span></div>
          <div class="muted" translate="no">${esc(s.indexUrl)}</div></div>`;
        const b = document.createElement("button"); b.textContent = "Quitar";
        b.onclick = async () => { try { await call("/stores/remove", { url: s.indexUrl }); st.exts = []; renderStores(); } catch (e) { craft.toast(e.message, true); } };
        row.appendChild(b);
        box.appendChild(row);
      }
    }

    // ---------------------------------------------------------------- configuración
    async function renderConfig() {
      const v = view();
      v.innerHTML = loading();
      let c;
      try { c = await call("/config"); }
      catch (e) { v.replaceChildren(errBox(new Error(`${e.message} (la configuración solo se cambia desde el PC)`))); return; }
      if (!alive() || st.tab !== "config") return;
      v.innerHTML = `
        <div class="sb-form">
          <label>Dirección de Suwayomi<input type="text" class="c-url" value="${esc(c.url)}" placeholder="http://127.0.0.1:4567"></label>
          <label>Autenticación de Suwayomi<select class="c-auth">
            <option value="none">Ninguna</option><option value="basic">Basic Auth (usuario y contraseña)</option>
            <option value="ui_login">UI Login</option></select></label>
          <label>Usuario<input type="text" class="c-user" value="${esc(c.username)}" autocomplete="off"></label>
          <label>Contraseña<input type="text" class="c-pass" type="password" value="${esc(c.password)}" autocomplete="new-password"></label>
          <label>Nombre de los archivos<input type="text" class="c-pat" value="${esc(c.pattern)}">
            <small class="muted">{serie}, {num} (012, 012.5), {capitulo} (nombre del capítulo), {scan} (grupo)</small></label>
          <label>Carpeta sugerida para series nuevas<input type="text" class="c-def" value="${esc(c.default_folder)}" placeholder="D:\\Manga"></label>
          <label>Páginas en paralelo<input type="text" class="c-work" type="number" min="1" max="8" value="${c.workers}"></label>
          <label>Tiempo máximo por pedido (s)<input type="text" class="c-to" type="number" min="5" max="300" value="${c.timeout}"></label>
          <label class="row"><input type="checkbox" class="c-ci" ${c.comicinfo ? "checked" : ""}> Incluir ComicInfo.xml (título, número, autor, resumen) en el CBZ</label>
          <label class="row"><input type="checkbox" class="c-remote" ${c.allow_remote_download ? "checked" : ""}> Permitir descargar desde la tablet (los archivos igual se guardan en este PC)</label>
          <div class="sb-bar"><button class="primary c-save">Guardar</button><button class="c-test">Probar conexión</button></div>
        </div>`;
      v.querySelector(".c-auth").value = c.auth;
      const save = async () => {
        await call("/config", {
          url: v.querySelector(".c-url").value, auth: v.querySelector(".c-auth").value,
          username: v.querySelector(".c-user").value, password: v.querySelector(".c-pass").value,
          pattern: v.querySelector(".c-pat").value, default_folder: v.querySelector(".c-def").value,
          workers: v.querySelector(".c-work").value, timeout: v.querySelector(".c-to").value,
          comicinfo: v.querySelector(".c-ci").checked, allow_remote_download: v.querySelector(".c-remote").checked,
        });
        st.sources = []; st.prefs = null; st.mangas = []; st.exts = []; st.lib = null; st.gResults = new Map();
      };
      v.querySelector(".c-save").onclick = async () => { try { await save(); craft.toast("Guardado."); checkConn(); } catch (e) { craft.toast(e.message, true); } };
      v.querySelector(".c-test").onclick = async () => {
        try { await save(); } catch (e) { craft.toast(e.message, true); return; }
        const ok = await checkConn();
        craft.toast(ok ? "Conectado con Suwayomi." : "No se pudo conectar: " + (st.dlg.body.querySelector(".sb-conn").title || ""), !ok, 7000);
      };
    }

    // ---------------------------------------------------------------- menú
    craft.addMenuItem("Complementos", ["Biblioteca Suwayomi…", "", open]);
  },
});
