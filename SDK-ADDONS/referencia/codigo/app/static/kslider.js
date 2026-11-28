"use strict";
/* Deslizador numérico al estilo de Krita: una barra que se rellena con el valor y lo muestra adentro
   («Tamaño: 37.37 px»). Reemplaza la vista de un <input type="range"> sin cambiar el código que lo usa:
   el input sigue existiendo (oculto), recibe el valor y dispara sus eventos "input" y "change".

   - Arrastrar: fija el valor según la posición. Con Mayús: ajuste fino (10 veces más lento).
   - Clic: va a ese valor. Doble clic (o doble toque): escribir el número a mano (Intro / Esc).
   - Flechas ▲▼ de la derecha, rueda del mouse o teclas ↑↓ (con el control enfocado): ±1 (data-inc).
     Mayús: ±10. RePág/AvPág: ±10.
   Atributos del input: data-label, data-unit, data-dec (decimales), data-exp (curva: >1 da más
   precisión en los valores chicos, como el tamaño del pincel en Krita), data-inc (paso de las flechas). */

function ksAll(root) {
  root.querySelectorAll('input[type="range"][data-ks]').forEach(ksUpgrade);
}

function ksUpgrade(inp) {
  if (inp._ks) { inp._ks.sync(); return inp._ks; }
  const num = (v, d) => (v === undefined || v === "" || isNaN(+v) ? d : +v);
  const o = {
    label: inp.dataset.label || "", unit: inp.dataset.unit ?? "", dec: num(inp.dataset.dec, 0),
    exp: num(inp.dataset.exp, 1), inc: num(inp.dataset.inc, 1),
  };
  const min = () => num(inp.min, 0), max = () => num(inp.max, 100);
  const root = document.createElement("div");
  root.className = "ks";
  root.tabIndex = 0;
  if (inp.title) root.title = inp.title;
  root.innerHTML = `<div class="ks-bar"><div class="ks-fill"></div><span class="ks-txt"></span>
    <input class="ks-edit" type="text" inputmode="decimal" hidden></div>
    <div class="ks-arr"><button type="button" tabindex="-1" data-d="1" aria-label="Subir">▴</button><button type="button" tabindex="-1" data-d="-1" aria-label="Bajar">▾</button></div>`;
  inp.hidden = true;
  inp.after(root);
  const bar = root.querySelector(".ks-bar"), fill = root.querySelector(".ks-fill"), txt = root.querySelector(".ks-txt");
  const edit = root.querySelector(".ks-edit");

  // con curva (exp > 1) y mínimo cercano a 0, la escala parte de 0 (así el arrastre da 1.00 y no 1.01)
  const zero = () => (o.exp > 1 && min() >= 0 && min() < 1 ? 0 : min());
  const toT = (v) => { const a = zero(), b = max(); return b > a ? Math.pow(Math.min(1, Math.max(0, (v - a) / (b - a))), 1 / o.exp) : 0; };
  const fromT = (t) => { const a = zero(), b = max(); return a + (b - a) * Math.pow(Math.min(1, Math.max(0, t)), o.exp); };
  const round = (v) => { const k = Math.pow(10, o.dec); return Math.round(v * k) / k; };
  const fmt = (v) => (+v).toFixed(o.dec);
  const value = () => num(inp.value, min());
  function show() {
    const v = value();
    fill.style.width = (toT(v) * 100).toFixed(2) + "%";
    txt.textContent = (o.label ? o.label + ": " : "") + fmt(v) + (o.unit ? (o.unit === "%" || o.unit === "°" ? " " : " ") + o.unit : "");
  }
  function set(v, fire = true) {
    v = round(Math.min(max(), Math.max(min(), v)));
    if (v === value()) { show(); return; }
    inp.value = String(v);
    // un <input type=range> redondea a su "step": se fuerza el valor exacto
    if (Math.abs(+inp.value - v) > 1e-9) { inp.step = "any"; inp.value = String(v); }
    show();
    if (fire) inp.dispatchEvent(new Event("input", { bubbles: true }));
  }
  const changed = () => inp.dispatchEvent(new Event("change", { bubbles: true }));
  const step = (d, big) => { set(value() + d * o.inc * (big ? 10 : 1)); };

  // arrastrar / clic / doble clic
  let drag = null, lastUp = 0, lastX = 0, clickTimer = 0;
  bar.addEventListener("pointerdown", (e) => {
    if (!edit.hidden || e.button !== 0) return;
    e.preventDefault();
    root.focus({ preventScroll: true });
    try { bar.setPointerCapture(e.pointerId); } catch (_) {}
    const r = bar.getBoundingClientRect();
    drag = { x0: e.clientX, t0: toT(value()), w: r.width, left: r.left, moved: false };
  });
  bar.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.moved && Math.abs(e.clientX - drag.x0) < 3) return;
    drag.moved = true;
    clearTimeout(clickTimer);
    if (e.shiftKey) {  // fino: relativo y más lento
      drag.t0 += (e.clientX - (drag.px ?? e.clientX)) / drag.w / 10;
      drag.px = e.clientX;
      set(fromT(drag.t0));
    } else {
      drag.px = e.clientX;
      drag.t0 = (e.clientX - drag.left) / drag.w;
      set(fromT(drag.t0));
    }
  });
  const up = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.moved) { changed(); return; }
    const now = performance.now();
    if (now - lastUp < 350 && Math.abs(e.clientX - lastX) < 8) {  // doble clic o doble toque: escribir
      clearTimeout(clickTimer);
      lastUp = 0;
      openEdit();
      return;
    }
    lastUp = now; lastX = e.clientX;
    // un clic solo va al valor (se espera un poco por si es el primero de un doble clic)
    const t = (e.clientX - d.left) / d.w;
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => { set(fromT(t)); changed(); }, 260);
  };
  bar.addEventListener("pointerup", up);
  bar.addEventListener("pointercancel", () => { drag = null; });

  function openEdit() {
    edit.hidden = false;
    txt.style.visibility = "hidden";
    edit.value = fmt(value());
    edit.focus();
    edit.select();
  }
  function closeEdit(ok) {
    if (edit.hidden) return;
    if (ok) {
      const v = parseFloat(edit.value.replace(",", ".").replace(/[^\d.+-]/g, ""));
      if (!isNaN(v)) { set(v); changed(); }
    }
    edit.hidden = true;
    txt.style.visibility = "";
    root.focus({ preventScroll: true });
  }
  edit.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); closeEdit(true); }
    else if (e.key === "Escape") { e.preventDefault(); closeEdit(false); }
  });
  edit.addEventListener("blur", () => closeEdit(true));
  edit.addEventListener("pointerdown", (e) => e.stopPropagation());

  // flechas ▲▼ (mantener apretado repite)
  root.querySelectorAll(".ks-arr button").forEach((b) => {
    let t1 = 0, t2 = 0;
    const stop = () => { if (t1 || t2) changed(); clearTimeout(t1); clearInterval(t2); t1 = t2 = 0; };
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const d = +b.dataset.d, big = e.shiftKey;
      step(d, big);
      t1 = setTimeout(() => { t2 = setInterval(() => step(d, big), 55); }, 380);
    });
    b.addEventListener("pointerup", stop);
    b.addEventListener("pointerleave", stop);
    b.addEventListener("pointercancel", stop);
  });
  // rueda
  root.addEventListener("wheel", (e) => {
    e.preventDefault();
    e.stopPropagation();
    step(e.deltaY < 0 || e.deltaX < 0 ? 1 : -1, e.shiftKey);
    clearTimeout(root._wt);
    root._wt = setTimeout(changed, 300);
  }, { passive: false });
  // teclado (con el control enfocado; no llega a los atajos del editor)
  root.addEventListener("keydown", (e) => {
    if (!edit.hidden) return;
    const k = e.key;
    let used = true;
    if (k === "ArrowUp" || k === "ArrowRight") step(1, e.shiftKey);
    else if (k === "ArrowDown" || k === "ArrowLeft") step(-1, e.shiftKey);
    else if (k === "PageUp") step(1, true);
    else if (k === "PageDown") step(-1, true);
    else if (k === "Home") set(min());
    else if (k === "End") set(max());
    else if (k === "Enter" || k === "F2") openEdit();
    else if (/^[\d.,-]$/.test(k)) { openEdit(); edit.value = k; }
    else used = false;
    if (used) { e.preventDefault(); e.stopPropagation(); }
  });
  root.addEventListener("keyup", (e) => { if (/Arrow|Page|Home|End/.test(e.key)) { e.stopPropagation(); changed(); } });

  const api = { sync: show, set, root, input: inp };
  inp._ks = api;
  show();
  return api;
}
