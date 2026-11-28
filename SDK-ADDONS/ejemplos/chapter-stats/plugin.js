/* Complemento de ejemplo: una acción en el menú, un botón de herramienta y un diálogo. */
Addons.register({
  id: "chapter-stats",
  setup(craft) {
    async function showStats() {
      try {
        const r = await craft.api("/api/addons/chapter-stats/stats");
        craft.dialog("Estadísticas del capítulo", `
          <p><b>Páginas:</b> ${r.pages}</p>
          <p><b>Textos:</b> ${r.texts} (${r.translated} traducidos, ${r.pending} pendientes)</p>
          <p><b>Caracteres originales:</b> ${r.chars}</p>
          <p class="muted">Proyecto: ${craft.esc(r.project)}</p>`, []);
      } catch (e) { craft.toast(e.message, true); }
    }

    craft.addMenuItem("Complementos", ["Estadísticas del capítulo…", "", showStats]);
    craft.addTool({
      id: "chapter-stats-tool",
      name: "Estadísticas",
      tip: "Cuenta páginas, textos y traducciones del capítulo (complemento)",
      icon: "Σ",
      onclick: showStats,
    });
  }
});
