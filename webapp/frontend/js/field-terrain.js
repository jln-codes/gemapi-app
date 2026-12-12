/* Le panneau et le formulaire de Carte sont partagés par la saisie en ligne et la saisie préparée. */
(() => {
  "use strict";
  const api = GemapiEditing,
    ops = FieldOperations,
    $ = (s) => document.querySelector(s);
  let display;
  function mount(map, selection, refreshMap) {
    const modal = $("#offline-consultation-modal"),
      status = $("#offline-status"),
      entry = $("#field-access-controls"),
      actions = $("#field-actions"),
      records = $("#field-records"),
      operations = $("#offline-operations"),
      code = $("#field-code"),
      issued = $("#field-code-issued"),
      editorHost = $("#field-editor");
    const summary = operations.querySelector("[data-summary]"),
      intentions = operations.querySelector("[data-intentions]"),
      sync = operations.querySelector("[data-synchronize-now]");
    let account,
      vault,
      data,
      editor,
      pendingCode,
      generation = 0,
      timer,
      queue = Promise.resolve(),
      busy = false,
      editing = null;
    const urls = new Set(),
      originalFiles = new WeakMap();
    const offline = () => !account || !navigator.onLine;
    const text = (value, error = false) => {
      status.textContent = value;
      status.setAttribute("role", error ? "alert" : "status");
    };
    const run =
      (fn) =>
      async (...args) => {
        const seq = generation;
        try {
          await fn(...args);
        } catch (e) {
          if (e.name === "VaultIntegrityError" && vault) doLock();
          if (seq === generation || !vault) text(e.message, true);
        }
      };
    function button(parent, name, action) {
      parent.append(api.button(name, run(action)));
    }
    function touch() {
      clearTimeout(timer);
      if (vault) timer = setTimeout(doLock, 5 * 60 * 1000);
    }
    function wipe() {
      editor?.discard(true);
      editor = null;
      editing = null;
      document.querySelector("main").classList.remove("editor-open");
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
      records.replaceChildren();
      intentions.replaceChildren();
      editorHost.replaceChildren();
      editorHost.hidden = true;
      $("#field-storage").textContent = "";
      $("#field-code-issued").textContent = "";
      issued.hidden = true;
      code.value = "";
      pendingCode = null;
      for (const node of summary.querySelectorAll("[data-count]")) node.textContent = "0";
      actions.hidden = operations.hidden = true;
      entry.hidden = false;
      $("#field-unlock").textContent = "Déverrouiller";
      $("#field-enrol").hidden = !account;
      sync.disabled = true;
    }
    function lock() {
      const previous = vault;
      editor?.hold();
      generation++;
      vault = null;
      data = null;
      clearTimeout(timer);
      wipe();
      const closing = queue;
      queue = Promise.resolve();
      text("Dossier verrouillé.");
      closing.finally(() => previous?.close()).catch(() => {});
    }
    const preserveQueue = (work) => {
      const active = vault,
        seq = generation;
      const next = queue.catch(() => {}).then(() => work(active));
      queue = next;
      next.then(
        () => {
          if (vault === active && seq === generation && editing) text("Brouillon conservé sur cet appareil.");
        },
        (e) => {
          if (vault === active)
            text(
              "Écriture locale impossible. Gardez l’original et cette fenêtre ouverte. " + e.message,
              true,
            );
        },
      );
      return next;
    };
    function prepareDraft(_owner, _surface, held) {
      if (!vault) return;
      const key = held.key + "/" + (held.id || held.creationId);
      if (editing) editing.draftKey = key;
      const snapshot = { ...held, initial: [...held.initial], uploads: {} };
      const assets = [];
      for (const [slot, file] of Object.entries(held.uploads)) {
        let ref = originalFiles.get(file);
        if (!ref) {
          ref = crypto.randomUUID();
          originalFiles.set(file, ref);
        }
        snapshot.uploads[slot] = { ref, nom: file.name, type: file.type };
        assets.push({ id: ref, blob: file });
      }
      return preserveQueue((active) =>
        active.update((d) => {
          d.drafts[key] = snapshot;
        }, assets),
      );
    }
    async function render() {
      const active = vault,
        seq = generation;
      if (!active) return;
      const next = await active.read();
      if (vault !== active || seq !== generation) return;
      data = next;
      touch();
      const currentModel = ops.compatible(data);
      records.hidden = false;
      entry.hidden = true;
      actions.hidden = operations.hidden = false;
      $("#prepare-offline").hidden = !currentModel;
      $("#prepare-offline").disabled = offline() || !currentModel;
      sync.disabled = offline() || busy || !currentModel;
      records.replaceChildren();
      intentions.replaceChildren();
      for (const row of Object.values(data.records)) {
        if (row.removed) continue;
        const line = document.createElement("div");
        button(line, ops.label(row), () => currentModel ? view(row) : viewArchive(row, Object.values(row.medias || {})));
        const rights = data.forms[row.family]?.droits;
        if (currentModel && rights?.edition && (row.family !== "photos" ||
            api.allowedPhoto(rights, row.state.champs.prestation_id ? "prestations" : "observations", "UPDATE")))
          button(line, "Modifier", () => form(row.family, row.state.id));
        records.append(line);
      }
      for (const [family, desc] of Object.entries(data.forms))
        if (currentModel && desc.droits.creation) button(records, "Créer · " + desc.titre, () => form(family));
      for (const [key, draft] of Object.entries(data.drafts)) {
        const title = data.forms[draft.key]?.titre || draft.key;
        if (currentModel) button(records, "Reprendre le brouillon · " + title, () => form(draft.key, draft.id, key));
        else button(records, "Consulter le brouillon · " + title, () => viewArchive(draft, Object.values(draft.uploads || {})));
      }
      const counts = { pending: 0, syncing: 0, synced: 0, conflict: 0, failed: 0 };
      let uncertain = false;
      for (const op of data.operations) {
        const name = {
          attente: "En attente",
          envoi: "Émission à vérifier",
          a_verifier: "Résultat à vérifier",
          confirmee: "Confirmée",
          refusee: "Refusée",
        }[op.status];
        const row = document.createElement("div");
        row.textContent =
          name + " · " + (data.forms[op.family]?.titre || op.family) + " · " + op.id + (op.message ? " · " + op.message : "");
        intentions.append(row);
        if (!currentModel)
          button(row, "Consulter l’intention conservée", () => viewArchive(op, op.media ? [op.media] : []));
        if (currentModel && ["envoi", "a_verifier", "refusee"].includes(op.status) && !offline())
          button(row, "Consulter l’état serveur", async () => {
            ops.checkOwner(next.identite, await api.send("/api/terrain/identite"));
            const current = (await api.loadForm(op.family, op.id)).objet;
            if (active !== vault || seq !== generation) return;
            const comparison = document.createElement("dl");
            for (const [key, local] of Object.entries(op.champs)) {
              const heading = document.createElement("dt"),
                value = document.createElement("dd");
              heading.textContent =
                data.forms[op.family].champs.find((field) => field.name === key)?.label || key;
              const describe = raw => DisplayDate.isField(key)
                ? (DisplayDate.format(raw) ?? "—") : JSON.stringify(raw);
              value.textContent =
                "Terrain · " + describe(local) + " / Serveur · " + describe(current.champs[key]);
              comparison.append(heading, value);
            }
            const note = document.createElement("p");
            note.textContent =
              "Révision actuelle · " +
              current.revision +
              ". Le rapprochement conserve l’intention et son original.";
            row.querySelector("dl")?.remove();
            comparison.append(note);
            row.append(comparison);
          });
        if (currentModel && op.status === "refusee" && [401, 403].includes(op.http) && !offline())
          button(intentions, "Réexaminer mes droits", async () => {
            const active = vault;
            ops.checkOwner(data.identite, await api.send("/api/terrain/identite"));
            await active.update((d) => {
              const found = d.operations.find((x) => x.op === op.op);
              if (found.status === "refusee" && [401, 403].includes(found.http)) found.status = "attente";
            });
            await render();
          });
        counts[
          {
            attente: "pending",
            envoi: "conflict",
            a_verifier: "conflict",
            confirmee: "synced",
            refusee: "failed",
          }[op.status]
        ]++;
        if (["envoi", "a_verifier"].includes(op.status)) uncertain = true;
      }
      for (const el of summary.querySelectorAll("[data-count]")) el.textContent = counts[el.dataset.count];
      operations.querySelector("[data-summary-message]").textContent = uncertain
        ? "Les émissions sans confirmation sont conservées pour rapprochement."
        : "";
    }
    async function viewArchive(saved, originals) {
      const active = vault, seq = generation;
      records.replaceChildren();
      const content = document.createElement("pre");
      content.textContent = JSON.stringify(saved, null, 2);
      records.append(content);
      for (const file of originals) {
        const blob = await active.file(file);
        if (vault !== active || seq !== generation) return;
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        urls.add(link.href);
        link.download = file.nom;
        link.textContent = file.nom;
        records.append(link);
      }
      button(records, "Retour au dossier", render);
    }
    async function view(record) {
      const active = vault,
        seq = generation;
      records.replaceChildren();
      const title = document.createElement("h3");
      title.textContent = ops.label(record);
      records.append(title);
      const local = ops.adapter(active, () => data);
      if (ops.compatible(data) && HeritageTransfer.available(local,record.family))
        button(records, "Transférer", () => HeritageTransfer.open(local,record.family,record.state.id,
          title.textContent, run(render)));
      const list = document.createElement("dl");
      records.append(list);
      const technical = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = "Informations techniques";
      const technicalFields = document.createElement("dl");
      technical.append(summary, technicalFields);
      const fields = data.forms[record.family].champs;
      for (const field of fields) {
        const value = record.state.champs[field.name];
        const validation = EntityFormView.validationLabel(field.name, record.family);
        if (value === undefined || (value === null && !validation) || field.types) continue;
        const dt = document.createElement("dt"),
          dd = document.createElement("dd");
        dt.textContent = validation || field.label;
        dd.textContent = validation ? EntityFormView.validationValue(value)
          : data.forms[record.family].options[field.name]?.find((x) => x.id === String(value))?.label ||
            (DisplayDate.isField(field.name) ? DisplayDate.format(value) : String(value));
        (validation ? technicalFields : list).append(dt, dd);
      }
      if (technicalFields.childElementCount) records.append(technical);
      const album = ["prestations", "observations"].includes(record.family);
      if (album) for (const photo of ops.children(data, record.family, record.state.id)) {
        const child = data.records["photos/" + photo.id];
        button(records, "Photo " + photo.champs.ordre + " · " + ops.label(child), () => view(child));
      }
      for (const link of record.links?.items || []) {
        if (album && link.famille === "photos") continue;
        const row = document.createElement("p");
        row.textContent = link.liens.join(", ") + " · " + link.libelle;
        records.append(row);
        const linked = data.records[link.famille + "/" + link.id];
        if (linked) button(row, "Ouvrir la fiche préparée", () => view(linked));
        else if (ops.compatible(data) && !offline()) button(row, "Préparer cette fiche", () => prepare(link));
      }
      if (record.links?.suite != null) {
        const note = document.createElement("p");
        note.textContent =
          "Seuls les cinquante premiers liens sont préparés. Les autres fiches restent sélectionnables dans Carte en ligne.";
        records.append(note);
      }
      const partial = data.forms[record.family].choix_partiels || [];
      if (partial.length) {
        const note = document.createElement("p");
        note.textContent =
          "Choix de formulaire partiellement préparés · " +
          fields
            .filter((f) => partial.includes(f.name))
            .map((f) => f.label)
            .concat(partial.filter((k) => !fields.some((f) => f.name === k)))
            .join(", ");
        records.append(note);
      }
      const detail = ops.spatialDetail(record, data);
      EntityGeometryDraft.mountReadDetail(records,detail,() => vault === active && generation === seq && title.isConnected);
      const g = detail.geometry;
      if (g)
        button(records, "Localiser la géométrie préparée", () => {
          const layer = L.geoJSON(g).addTo(map);
          if (layer.getBounds().isValid()) {
            map.fire("gemapi:focus");
            map.fitBounds(layer.getBounds());
          }
          modal.hidden = true;
          const clear = () => layer.remove();
          addEventListener("gemapi:field-lock", clear, { once: true });
        });
      for (const slot of record.absents || []) {
        const message = document.createElement("p");
        message.textContent = "Média indisponible à la préparation · " + slot;
        records.append(message);
      }
      for (const item of Object.values(record.medias || {})) {
        const file = await active.file(item);
        if (seq !== generation) return;
        const url = URL.createObjectURL(file);
        urls.add(url);
        const img = document.createElement("img");
        img.alt = "Photographie préparée";
        img.style.maxWidth = "100%";
        img.src = url;
        records.append(img);
      }
      button(records, "Retour au dossier", render);
    }
    async function form(family, id, draftKey) {
      const active = vault,
        seq = generation;
      if (!editor.discard()) return;
      const draft = draftKey && data.drafts[draftKey];
      let held = null;
      if (draft) {
        held = { ...draft, uploads: {}, initial: new Map(draft.initial) };
        for (const [slot, meta] of Object.entries(draft.uploads)) {
          held.uploads[slot] = await active.file(meta);
          originalFiles.set(held.uploads[slot], meta.ref);
        }
      }
      if (generation !== seq) return;
      editing = { family, id, draftKey };
      records.hidden = operations.hidden = true;
      actions.hidden = false;
      $("#prepare-offline").hidden = true;
      await editor.open(family, id, held);
      if (generation === seq) text("Saisie sur cet appareil. Enregistrer ajoute une intention au dossier.");
    }
    async function returnFromForm(key, id) {
      const active = vault;
      if (!active) return;
      const prior = editing;
      editing = null;
      await queue;
      if (prior?.draftKey)
        await active.update((d) => {
          delete d.drafts[prior.draftKey];
        });
      if (vault !== active) return;
      editorHost.hidden = true;
      records.hidden = false;
      document.querySelector("main").classList.remove("editor-open");
      await render();
      text("Dossier déverrouillé.");
    }
    async function activate(opened) {
      const seq = generation;
      vault = opened;
      const restored = await opened.read();
      if (seq !== generation || vault !== opened) return;
      data = restored;
      touch();
      const adapter = ops.adapter(vault, () => data);
      const local = {
        ...adapter,
        preserve: prepareDraft,
        recover: () => null,
        forget: () => {},
      };
      Object.defineProperty(local, "capabilities", { get: () => adapter.capabilities });
      editor = MapEditing.mount({
        map,
        host: editorHost,
        panel: modal,
        formId: "terrain-local-edition",
        api: local,
        onSave: run(returnFromForm),
        onReturn: run(returnFromForm),
      });
      await render();
      text(ops.compatible(data) ? "Dossier personnel déverrouillé." :
        "Dossier d’un modèle antérieur. Les fiches, brouillons et originaux sont consultables pour rapprochement.");
      const persistent = await navigator.storage?.persisted?.();
      if (vault === opened)
        $("#field-storage").textContent = persistent
          ? "Stockage persistant accordé."
          : "Stockage géré par le navigateur. Gardez les originaux avant synchronisation.";
    }
    $("#field-enrol").onclick = run(async () => {
      if (offline()) throw new Error("Connectez-vous en ligne pour créer le dossier.");
      pendingCode = FieldVault.newCode();
      issued.textContent = pendingCode;
      issued.hidden = false;
      text(
        "Conservez ce code personnel en lieu sûr. Ressaisissez-le pour confirmer. Il sera nécessaire après fermeture.",
      );
      $("#field-unlock").textContent = "Confirmer mon code";
      code.focus();
    });
    $("#field-unlock").onclick = run(async () => {
      const seq = generation,
        typed = code.value;
      code.value = "";
      if (!typed) throw new Error("Saisissez le code personnel du dossier.");
      let first;
      if (pendingCode) {
        if (typed.trim() !== pendingCode) throw new Error("Le code de confirmation diffère du code remis.");
        first = ops.initial(await api.send("/api/terrain/identite"));
      }
      const opened = await FieldVault.open(typed, first);
      try {
        const payload = await opened.read();
        if (!offline() && ops.compatible(payload)) ops.checkOwner(payload.identite, await api.send("/api/terrain/identite"));
        if (seq !== generation) {
          await opened.close();
          return;
        }
        pendingCode = null;
        issued.textContent = "";
        issued.hidden = true;
        if (first) await navigator.storage?.persist?.();
        await activate(opened);
      } catch (e) {
        await opened.close();
        throw e;
      }
    });
    async function prepare(selected) {
      const active = vault,
        seq = generation;
      if (!ops.compatible(data)) throw new Error("Utilisez un dossier du modèle courant pour préparer de nouvelles fiches.");
      if (!selected?.id) throw new Error("Ouvrez une fiche dans Carte, puis préparez-la depuis ce dossier.");
      if (offline()) throw new Error("La préparation nécessite PostgreSQL.");
      if (!navigator.serviceWorker?.controller)
        throw new Error("Ouvrez Carte en ligne pour terminer la préparation du shell PWA.");
      const pack = await api.send("/api/terrain/preparation/" + selected.famille + "/" + selected.id);
      if (active !== vault || seq !== generation) return;
      const assets = [], medias = new Map(), absents = [];
      if (["photos","observations","prestations"].includes(selected.famille)) {
        const photos = selected.famille === "photos" ? [pack.objet] : pack.objet.photos;
        for (const photo of photos) {
          if (photo.reference_fichier === false) continue;
          const url = "/api/photos/" + photo.id + "/content";
          const context = api.context(),
            res = await fetch(url, {
              cache: "no-store",
              credentials: "same-origin",
              headers: { "X-Gemapi-Context": context },
            });
          if (res.status === 404) {
            absents.push(photo.id);
            continue;
          }
          if (!res.ok || context !== api.context())
            throw new Error("Préparation photographique interrompue.");
          const blob = await res.blob(),
            ref = crypto.randomUUID();
          assets.push({ id: ref, blob });
          medias.set(photo.id, { slot:"original", ref, type: blob.type, nom: photo.id });
        }
        const current = await api.loadForm(selected.famille, selected.id);
        const signature = object => JSON.stringify(object.photos?.map(p => [p.id, p.revision]));
        if (current.objet.revision !== pack.objet.revision || signature(current.objet) !== signature(pack.objet))
          throw new Error(
            "La fiche a changé pendant la préparation des photographies. Préparez-la à nouveau.",
          );
      }
      if (active !== vault || seq !== generation) return;
      await active.update((d) => {
        ops.install(d, pack);
        const saved = d.records[selected.famille + "/" + selected.id];
        saved.medias = {};
        saved.absents = absents;
        for (const id of absents) d.records["photos/" + id].absents = ["original"];
        for (const [id, file] of medias) d.records["photos/" + id].medias.original = file;
      }, assets);
      await render();
      text("Fiche et choix de formulaire préparés.");
    }
    $("#prepare-offline").onclick = run(() => prepare(selection()));
    sync.onclick = run(async () => {
      if (busy || offline() || !vault) return;
      const active = vault;
      const previouslyConfirmed = data.operations.filter((op) => op.status === "confirmee").length;
      busy = true;
      sync.disabled = true;
      try {
        await queue;
        await ops.synchronize(active);
        if (vault === active) text("Vérifiez le résultat de chaque intention.");
      } finally {
        busy = false;
        if (vault === active) {
          await render();
          if (
            vault === active &&
            data.operations.filter((op) => op.status === "confirmee").length > previouslyConfirmed
          ) {
            refreshMap();
            window.InterPageBus?.publish("edition-validee", { terrain: true });
          }
        }
      }
    });
    const doLock = () => {
      lock();
      dispatchEvent(new Event("gemapi:field-lock"));
    };
    $("#field-lock").onclick = doLock;
    $("#close-offline-consultation-modal").onclick = () => {
      doLock();
      modal.hidden = true;
    };
    display = () => {
      modal.hidden = false;
      if (!vault) text("Dossier verrouillé.");
      touch();
    };
    modal.addEventListener("input", touch);
    modal.addEventListener("pointerdown", touch);
    addEventListener("pagehide", doLock);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) doLock();
    });
    addEventListener("gemapi:session", (event) => {
      if (account?.context !== event.detail?.context && (account || event.detail)) doLock();
      account = event.detail;
      $("#field-enrol").hidden = !account;
    });
    wipe();
  }
  window.FieldTerrain = { mount, show: () => display?.() };
})();
