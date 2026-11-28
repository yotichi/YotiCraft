/* Ejemplo de complemento que habla con otra aplicación.
 * Menú Complementos → Buscar capítulo en otra aplicación…
 * El servidor hace la llamada (comando local o HTTP); el navegador solo muestra el resultado.
 * Por seguridad solo funciona desde el PC (no desde la tablet ni colaboradores).
 */
Addons.register({
  id: "external-bridge",
  setup(craft) {
    const base = "/api/addons/external-bridge";

    async function getConfig() {
      return craft.api(`${base}/config`);
    }

    async function openConfig(closeParent) {
      closeParent?.();
      let cfg;
      try { cfg = await getConfig(); } catch (e) { craft.toast(e.message, true); return; }
      const d = craft.dialog("Configurar puente externo", `
        <p class="muted">El comando o la URL se ejecutan en el PC donde corre la app, no en el navegador.</p>
        <p><label>Modo<br><select id="ebMode">
          <option value="command" ${cfg.mode !== "http" ? "selected" : ""}>Aplicación local (comando)</option>
          <option value="http" ${cfg.mode === "http" ? "selected" : ""}>API HTTP</option>
        </select></label></p>
        <p><label>Comando / ejecutable<br><input id="ebCommand" value="${craft.esc(cfg.command || "")}" placeholder="C:\\ruta\\buscador.exe" style="width:100%"></label></p>
        <p><label>Argumentos (usá {query})<br><input id="ebArgs" value="${craft.esc(cfg.args || "{query}")}" style="width:100%"></label></p>
        <p><label>Carpeta de trabajo (opcional)<br><input id="ebCwd" value="${craft.esc(cfg.cwd || "")}" style="width:100%"></label></p>
        <p><label>URL (para modo HTTP; usá {query})<br><input id="ebUrl" value="${craft.esc(cfg.url || "")}" placeholder="http://127.0.0.1:9000/buscar?q={query}" style="width:100%"></label></p>
        <p><label>Timeout (segundos)<br><input id="ebTimeout" type="number" min="1" max="120" value="${Number(cfg.timeout) || 20}"></label></p>`,
        [{ label: "Guardar", primary: true, fn: async (close) => {
          try {
            await craft.api(`${base}/config`, { method: "POST", json: {
              mode: d.body.querySelector("#ebMode").value,
              command: d.body.querySelector("#ebCommand").value,
              args: d.body.querySelector("#ebArgs").value,
              cwd: d.body.querySelector("#ebCwd").value,
              url: d.body.querySelector("#ebUrl").value,
              timeout: Number(d.body.querySelector("#ebTimeout").value) || 20,
            }});
            close();
            craft.toast("Puente externo guardado.");
          } catch (e) { craft.toast(e.message, true); }
        }}]);
      return d;
    }

    async function openSearch() {
      const d = craft.dialog("Buscar capítulo en otra aplicación", `
        <p>Escribí el capítulo o la búsqueda. La app llama a la otra aplicación desde el servidor.</p>
        <p><input id="ebQuery" placeholder="Ej.: capítulo 12" style="width:100%"></p>
        <pre id="ebOut" class="muted" style="white-space:pre-wrap;max-height:240px;overflow:auto"></pre>`,
        [
          { label: "Configurar…", fn: (close) => openConfig(close) },
          { label: "Buscar", primary: true, fn: async (close) => {
            const q = d.body.querySelector("#ebQuery").value.trim();
            const out = d.body.querySelector("#ebOut");
            if (!q) { out.textContent = "Escribí una búsqueda."; return; }
            out.textContent = "Buscando…";
            try {
              const r = await craft.api(`${base}/search`, { method: "POST", json: { query: q } });
              out.textContent = r.error ? `Error: ${r.error}` :
                (r.mode === "http" ? JSON.stringify(r.data, null, 2) : (r.stdout || r.stderr || `Salió con ${r.returncode}`));
            } catch (e) { out.textContent = `Error: ${e.message}`; }
          }},
        ]);
      setTimeout(() => d.body.querySelector("#ebQuery")?.focus(), 50);
    }

    craft.addMenuItem("Complementos", ["Buscar capítulo en otra aplicación…", "", openSearch]);
    craft.addMenuItem("Complementos", ["Configurar puente externo…", "", () => openConfig()]);
  },
});
