/* Plantilla mínima de interfaz. */
Addons.register({
  id: "mi-addon",
  setup(craft) {
    craft.addMenuItem("Complementos", ["Mi acción…", "", async () => {
      try {
        const r = await craft.api("/api/addons/mi-addon/hello");
        craft.dialog("Mi addon", `<p>${craft.esc(JSON.stringify(r))}</p>`, []);
      } catch (e) { craft.toast(e.message, true); }
    }]);
  },
});
