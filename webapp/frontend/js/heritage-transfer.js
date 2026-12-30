/* Le transfert ne soumet que les clés du parent de gestion. */
(() => {
  "use strict";
  function available(api, family) {
    return Boolean(api.capabilities.get(family)?.transfert);
  }
  function open(api, family, id, label, onSaved) {
    const dialog = document.createElement("dialog");
    dialog.className = "app-modal-dialog heritage-transfer";
    dialog.setAttribute("aria-labelledby","transfer-title");
    dialog.innerHTML = `
      <header class="app-modal-header"><h2 id="transfer-title">Transférer le rattachement</h2></header>
      <strong data-subject></strong>
      <div>Parent actuel<p data-current></p></div>
      <fieldset disabled>
        <label>Nouvelle famille<select name="family"></select></label>
        <div data-choices></div>
      </fieldset>
      <div>Nouveau parent proposé<p data-proposal>Aucun choix</p></div>
      <div role="status">Lecture du rattachement…</div>
      <footer><button type="button" class="base-detail__button" data-cancel>Annuler</button>
        <button type="button" class="base-detail__button" data-confirm disabled>Prévisualiser le transfert</button></footer>`;
    const get = selector => dialog.querySelector(selector);
    const status = get("[role=status]"), confirm = get("[data-confirm]"), cancel = get("[data-cancel]");
    const group = get("fieldset"), familySelect = get("select"), choices = get("[data-choices]");
    const path = field => "/api/edition/" + family + "/options/" + field.name;
    const owner = api.owner();
    const alive = () => dialog.open && owner === api.owner();
    const lock = () => dialog.close();
    let pending = false;
    get("[data-subject]").textContent = label;
    cancel.onclick = lock;
    dialog.oncancel = event => { if (pending) event.preventDefault(); };
    dialog.onclose = () => {
      removeEventListener("gemapi:session", lock);
      dialog.remove();
    };
    addEventListener("gemapi:session", lock);
    document.body.append(dialog);
    dialog.showModal();
    async function prepare() {
      const {objet, champs, associations} = await api.loadForm(family,id);
      if (!alive()) return;
      const parents = champs.filter(f => f.parent_unique);
      const current = parents.find(f => objet.champs[f.name]);
      if (!current) throw new Error("Rattachement actuel indisponible.");
      const previous = objet.champs[current.name];
      const result = await api.send(path(current) + "?id=" + encodeURIComponent(previous));
      if (!alive()) return;
      const name = result.items.find(item => item.id === previous)?.label;
      get("[data-subject]").textContent = objet.champs.designation || label;
      get("[data-current]").textContent = current.label + " · " + (name || previous);
      for (const field of parents) familySelect.add(new Option(field.label, field.name));
      familySelect.value = current.name;
      function chooseFamily() {
        const field = parents.find(f => f.name === familySelect.value);
        const select = document.createElement("select");
        select.setAttribute("aria-label","Nouveau parent");
        select.name = field.name;
        select.add(new Option("Choisir un objet", ""));
        choices.replaceChildren(select);
        const live = () => alive() && select.isConnected;
        api.attachOptions(select,path(field),live,message=>{status.textContent=message;},undefined,
          {integrated:true,label:"Nouveau parent"});
        function preview() {
          const same = field === current && select.value === previous;
          confirm.disabled = !select.value || same;
          get("[data-proposal]").textContent = select.value
            ? field.label + " · " + select.selectedOptions[0].textContent : "Aucun choix";
          status.textContent = same ? "Cet objet est déjà le parent." :
            api.local ? "Le transfert sera conservé localement avant synchronisation."
              : "La géométrie, les caractéristiques et le suivi seront conservés.";
          if (!same && select.value && associations) {
            const outside = associations.filter(link => link.principal[field.name] !== select.value);
            if (outside.length) status.textContent += " Liens de prestation conservés hors branche · " + outside.length;
          }
        }
        select.onchange = preview;
        preview();
        confirm.onclick = async () => {
          if (!live() || pending || confirm.disabled) return;
          const values = Object.fromEntries(parents.map(f => [f.name, f === field ? select.value : null]));
          pending = group.disabled = cancel.disabled = confirm.disabled = true;
          status.textContent = "Transfert en cours…";
          try {
            if (api.local) await api.mutation(family,objet,values,{contexte:"terrain"});
            else await BusinessEditing.planned(api,family,objet,values,{contexte:BusinessEditing.contextFor(api)},"Transférer vers "+select.selectedOptions[0].textContent);
          } catch (error) {
            if (!alive()) return;
            pending = cancel.disabled = false;
            if (error.status === 422) {
              group.disabled = confirm.disabled = false;
              status.textContent = error.message;
              return;
            }
            cancel.textContent = "Fermer";
            status.textContent = error.status === 409
              ? "Transfert refusé. Relisez la fiche avant de recommencer. " + error.message
              : error.status || api.local ? error.message : "Résultat incertain. Vérifiez le rattachement avant toute reprise.";
            return;
          }
          if (!alive()) return;
          dialog.close();
          onSaved();
        };
      }
      if (api.local) confirm.textContent = "Confirmer le transfert";
      group.disabled = false;
      familySelect.onchange = chooseFamily;
      chooseFamily();
    }
    prepare().catch(error => { if (alive()) status.textContent = error.message; });
  }
  window.HeritageTransfer = {available,open};
})();
