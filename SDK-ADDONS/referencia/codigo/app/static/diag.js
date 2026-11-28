"use strict";
/* Prueba de velocidad de los pinceles en este dispositivo: abrir la app con «?diag» en la dirección
   (p. ej. http://192.168.1.10:7870/?diag) con una página abierta. Pinta trazos de prueba de verdad (con el
   lápiz simulado) en una capa nueva, con la tarjeta de video y sin ella, y mide cada cuadro de la pantalla.
   No guarda nada: mientras dura, la app no envía cambios al PC, y al terminar se recarga la página (la capa
   de prueba desaparece). El resultado queda en el PC (data/diag/). Dura alrededor de un minuto. */
(function () {
  if (!/[?&]diag\b/.test(location.search)) return;
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;left:12px;right:12px;bottom:12px;max-height:45%;z-index:99999;background:rgba(255,255,255,.95);color:#111;font:13px/1.35 system-ui,sans-serif;padding:12px;overflow:auto;border:2px solid #333;border-radius:8px;white-space:pre-wrap;pointer-events:none";
  const log = (t) => { box.textContent += t + "\n"; box.scrollTop = box.scrollHeight; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // «&sinraf»: solo para probar la prueba en una pestaña de fondo (ahí la pantalla no dibuja cuadros)
  const frame = /[?&]sinraf\b/.test(location.search) ? () => new Promise((r) => setTimeout(() => r(performance.now()), 16))
    : () => new Promise((r) => requestAnimationFrame(r));
  const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
  const pct = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };
  // mientras dura la prueba, nada se guarda
  const realFetch = window.fetch;
  window.fetch = function (u, o) {
    const m = ((o && o.method) || "GET").toUpperCase();
    if (m !== "GET" && !String(u).includes("/api/diag")) return Promise.resolve(new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }));
    return realFetch.apply(this, arguments);
  };
  async function run() {
    document.body.appendChild(box);
    log("Prueba de velocidad de los pinceles: no toques la pantalla hasta que diga TERMINADO (~1-2 minutos).");
    for (let i = 0; i < 120 && !(S.brushes && S.brushes.length && S.pages && S.pages.length); i++) await wait(250);
    if (!curPage() && S.pages && S.pages.length) { await openPage(S.pages[0].id); }
    for (let i = 0; i < 80 && !(curPage() && imgNow(curPage().url)); i++) await wait(250);
    const p = curPage();
    if (!p) { log("Abre un proyecto con alguna página y vuelve a cargar con ?diag."); return; }
    const info = { fecha: new Date().toString(), ua: navigator.userAgent, dpr: devicePixelRatio, zoom: S.zoom,  pantalla: [screen.width, screen.height],
      ventana: [innerWidth, innerHeight], nucleos: navigator.hardwareConcurrency, memoria: navigator.deviceMemory, pagina: [p.w, p.h] };
    try {
      const c = document.createElement("canvas").getContext("webgl2"), e = c && c.getExtension("WEBGL_debug_renderer_info");
      info.gpu = e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : c ? c.getParameter(c.RENDERER) : "sin WebGL 2";
    } catch (e) { info.gpu = "error " + e; }
    info.kgl = typeof kglInit === "function" ? kglInit() : false;
    try { info.kglApagado = localStorage.getItem("kgl") === "off"; } catch (e) { /* nada */ }
    if (!info.kgl && info.kglApagado) log("(la tarjeta de video está apagada con ?nogl: abre una vez con ?gl para medir con ella)");
    log(`${info.gpu}\n${info.ua}\npágina ${p.w}×${p.h}, pantalla ×${info.dpr}`);
    setTool("brush"); fitView(); newPaintLayer("raster");
    await wait(500);
    const find = (n) => S.brushes.find((b) => b.name === n);
    const list = [["PW5-02-thin-sketchy", 40], ["PW5-01-thin-noisy", 30], ["PW5-04-thick-glaze", 146], ["PW5-10-smoke-on-the-water", 135],
      ["b) Basic-5 Size", 30], ["b) Nacho-Pen", 30], ["Sketch chrome", 60], ["Hatch cross regular", 40]]
      .map(([n, sz]) => [find(n), sz]).filter((x) => x[0]);
    if (typeof BUILTIN_BRUSHES !== "undefined" && BUILTIN_BRUSHES[0]) list.push([BUILTIN_BRUSHES[0], 20]);
    const rp = curPage(), res = [];
    // cuánto trabaja la app en cada parte (ms de procesador, no de pantalla)
    const P = {};
    for (const n of ["liveRender", "render", "render2", "paintViewRect", "paintView", "paintUI", "drawUI", "kAdvance", "kglFlush",
      "kMaskComposite", "parallelBlit", "advanceStroke", "drawStroke", "pushPoint", "rsBakeStroke", "rsSync"]) {
      const f = window[n];
      if (typeof f !== "function") continue;
      window[n] = function (...a) {
        const t = performance.now();
        try { return f.apply(this, a); } finally { P[n] = (P[n] || 0) + performance.now() - t; }
      };
    }
    // y lo que tarda cada cuadro de animación de la app (todo junto)
    const rafOrig = window.requestAnimationFrame.bind(window);
    let rafBusy = 0;
    window.requestAnimationFrame = (cb) => rafOrig((ts) => { const t = performance.now(); try { cb(ts); } finally { rafBusy += performance.now() - t; } });
    // sin trazo: lo que tarda un cuadro vacío
    { const iv = []; let t = await frame(); for (let i = 0; i < 30; i++) { const n = await frame(); iv.push(n - t); t = n; } info.cuadroVacio = +med(iv).toFixed(1); log(`cuadro sin pintar: ${info.cuadroVacio} ms`); }
    for (const [br, size] of list) {
      for (const [modo, gl] of [["tarjeta", true], ["2D", false]]) {
        if (gl && !info.kgl) continue;
        if (typeof KG !== "undefined") KG.ok = gl && info.kgl;
        useBrush(br); prefs.size = size;
        const r = vp.getBoundingClientRect();
        let ph = 0;
        const pos = () => { const [sx, sy] = imgToScr(rp.w * (0.5 + 0.35 * Math.sin(ph)), rp.h * (0.5 + 0.3 * Math.sin(ph * 0.37))); return [sx + r.left, sy + r.top]; };
        const ev = (type, [x, y], pr) => new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 77, pointerType: "pen",
          pressure: pr, button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, isPrimary: true });
        const pxPerPh = Math.max(1, rp.w * 0.35 * S.zoom);
        // el primer trazo carga las puntas
        vp.dispatchEvent(ev("pointerdown", pos(), 0.8));
        for (let i = 0; i < 6; i++) { await frame(); for (let k = 0; k < 4; k++) { ph += 6 / pxPerPh; vp.dispatchEvent(ev("pointermove", pos(), 0.8)); } }
        vp.dispatchEvent(ev("pointerup", pos(), 0)); await wait(400);
        // el trazo medido: 8 movimientos por cuadro, rápido (unos 64 px de pantalla por cuadro)
        const iv = [];
        vp.dispatchEvent(ev("pointerdown", pos(), 0.8));
        let t = await frame(), evMs = 0;
        for (const k in P) P[k] = 0;
        rafBusy = 0;
        for (let f = 0; f < 60; f++) {
          const te = performance.now();
          for (let k = 0; k < 8; k++) { ph += 8 / pxPerPh; vp.dispatchEvent(ev("pointermove", pos(), 0.8)); }
          evMs += performance.now() - te;
          const n = await frame(); iv.push(n - t); t = n;
        }
        const partes = { eventos: +(evMs / 60).toFixed(2), cuadrosApp: +(rafBusy / 60).toFixed(2) };
        for (const [k, v] of Object.entries(P)) if (v > 0.3) partes[k] = +(v / 60).toFixed(2);
        vp.dispatchEvent(ev("pointerup", pos(), 0));
        const tu = performance.now(); await frame(); await frame(); const soltar = performance.now() - tu;
        const o = { pincel: br.name, size, modo, mediana: +med(iv).toFixed(1), p90: +pct(iv, 0.9).toFixed(1), peor: +Math.max(...iv).toFixed(1), soltar: +soltar.toFixed(0), partes };
        res.push(o);
        log(`${br.name} ${size}px · ${modo}: cuadro ${o.mediana} ms (90 %: ${o.p90}) · trabajo por cuadro: eventos ${partes.eventos} + dibujo ${partes.cuadrosApp} ms`);
        await wait(300);
      }
    }
    if (typeof KG !== "undefined") KG.ok = !!info.kgl;
    // la tarjeta de video entregando el resultado de dos formas: como imagen (OffscreenCanvas) o con el lienzo
    // normal que guarda su contenido entre cuadros
    const modosGL = [];
    if (info.kgl && typeof kglReset === "function") {
      for (const m of ["offscreen", "canvas", "offscreen"]) {
        try { if (m === "canvas") localStorage.setItem("kgl_mode", "canvas"); else localStorage.removeItem("kgl_mode"); } catch (e) { /* nada */ }
        kglReset(); kglInit();
        for (const [br, size] of [[find("PW5-02-thin-sketchy"), 40], [find("PW5-04-thick-glaze"), 146], [find("PW5-10-smoke-on-the-water"), 135], [find("Hatch cross regular"), 40]]) {
          if (!br) continue;
          useBrush(br); prefs.size = size;
          const r = vp.getBoundingClientRect();
          let ph = 2;
          const pos = () => { const [sx, sy] = imgToScr(rp.w * (0.5 + 0.35 * Math.sin(ph)), rp.h * (0.5 + 0.3 * Math.sin(ph * 0.37))); return [sx + r.left, sy + r.top]; };
          const ev = (type, [x, y], pr) => new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 77, pointerType: "pen",
            pressure: pr, button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, isPrimary: true });
          const pxPerPh = Math.max(1, rp.w * 0.35 * S.zoom), iv = [];
          vp.dispatchEvent(ev("pointerdown", pos(), 0.8));
          let t = await frame();
          for (let f = 0; f < 60; f++) {
            for (let k = 0; k < 8; k++) { ph += 8 / pxPerPh; vp.dispatchEvent(ev("pointermove", pos(), 0.8)); }
            const n = await frame(); iv.push(n - t); t = n;
          }
          vp.dispatchEvent(ev("pointerup", pos(), 0)); await frame(); await frame();
          const o = { pincel: br.name, modo: KG.mode, mediana: +med(iv).toFixed(1), p90: +pct(iv, 0.9).toFixed(1) };
          modosGL.push(o);
          log(`${br.name} · tarjeta (${KG.mode === "offscreen" ? "como imagen" : "lienzo normal"}): cuadro ${o.mediana} ms (90 %: ${o.p90})`);
          await wait(300);
        }
      }
      try { localStorage.removeItem("kgl_mode"); } catch (e) { /* nada */ }
    }
    info.modosGL = modosGL;
    // qué parte del dibujo de cada cuadro pesa en este dispositivo: se apaga una a la vez
    const variantes = [];
    const vlist = [[find("b) Basic-5 Size") || (typeof BUILTIN_BRUSHES !== "undefined" && BUILTIN_BRUSHES[0]), 30], [find("PW5-04-thick-glaze"), 146],
      [find("PW5-02-thin-sketchy"), 40]].filter((x) => x[0]);
    const pUI = window.paintUI, pVR = window.paintViewRect, oc = ox.clearRect, dbc = window.drawBrushCursor;
    // resolución de la vista: se cambia lo que el programa cree que es la densidad de la pantalla y se redibuja todo
    const dprDesc = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
    const setDpr = (v) => { Object.defineProperty(window, "devicePixelRatio", { configurable: true, get: () => v }); paintView(); paintUI(); };
    const resetDpr = () => {
      if (dprDesc) Object.defineProperty(window, "devicePixelRatio", dprDesc); else delete window.devicePixelRatio;
      paintView(); paintUI();
    };
    const modos = [["normal", () => {}], ["sin cursor ni marcos", () => { window.KCUR_OFF = true; ox.clearRect = () => {}; window.drawBrushCursor = () => {}; }],
      ["cursor en la capa de siempre (antes)", () => { window.KCUR_OFF = true; }],
      ["sin actualizar la vista", () => { window.paintViewRect = () => {}; }], ["sin nada de la interfaz", () => { window.paintUI = () => {}; }],
      ["sin la capa de interfaz", () => { overlay.style.display = "none"; }]];
    for (const [br, size] of vlist) for (const [nm, on] of modos) {
      const conDpr = nm.startsWith("vista a");
      on();
      try {
        useBrush(br); prefs.size = size;
        const r = vp.getBoundingClientRect();
        let ph = 1;
        const pos = () => { const [sx, sy] = imgToScr(rp.w * (0.5 + 0.35 * Math.sin(ph)), rp.h * (0.5 + 0.3 * Math.sin(ph * 0.37))); return [sx + r.left, sy + r.top]; };
        const ev = (type, [x, y], pr) => new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 77, pointerType: "pen",
          pressure: pr, button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, isPrimary: true });
        const pxPerPh = Math.max(1, rp.w * 0.35 * S.zoom), iv = [];
        vp.dispatchEvent(ev("pointerdown", pos(), 0.8));
        let t = await frame();
        for (let f = 0; f < 60; f++) {
          for (let k = 0; k < 8; k++) { ph += 8 / pxPerPh; vp.dispatchEvent(ev("pointermove", pos(), 0.8)); }
          const n = await frame(); iv.push(n - t); t = n;
        }
        vp.dispatchEvent(ev("pointerup", pos(), 0)); await frame(); await frame();
        const o = { pincel: br.name, variante: nm, mediana: +med(iv).toFixed(1), p90: +pct(iv, 0.9).toFixed(1) };
        variantes.push(o);
        log(`${br.name} · ${nm}: cuadro ${o.mediana} ms (90 %: ${o.p90})`);
      } finally {
        window.paintUI = pUI; window.paintViewRect = pVR; ox.clearRect = oc; window.drawBrushCursor = dbc; overlay.style.display = ""; window.KCUR_OFF = false;
        if (conDpr) resetDpr();
      }
      await wait(300);
    }
    info.variantes = variantes;
    info.resultados = res;
    try {
      const rr = await realFetch("/api/diag", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(info) });
      const j = rr.ok ? await rr.json() : null;
      log(j && j.file ? `\nTERMINADO. Guardado en el PC: data/diag/${j.file}. La página se recarga en 20 s (la capa de prueba no queda).`
        : "\nTERMINADO, pero el PC no lo guardó (¿reiniciaste el servidor?). Saca una captura de esta pantalla. Se recarga en 60 s.");
      await wait(j && j.file ? 20000 : 60000);
    } catch (e) { log("\nTERMINADO, pero no se pudo guardar en el PC: " + e + "\nSaca una captura. Se recarga en 60 s."); await wait(60000); }
    location.href = location.pathname;
  }
  window.addEventListener("load", () => setTimeout(() => run().catch((e) => log("Error: " + (e && e.stack || e))), 2000));
})();
