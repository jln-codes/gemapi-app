/* Suivi direct et photographies dans la fiche desktop. */
(() => {
  "use strict";
  const date = DisplayDate.format;
  const photoPath = id => `/api/photos/${encodeURIComponent(id)}/content`;
  const followupPath = (key, id) => `/api/base/suivi/${key}/${encodeURIComponent(id)}`;
  function create({json, request}) {
    const dialog = document.createElement("dialog");
    dialog.className = "base-photo-dialog";
    dialog.setAttribute("aria-labelledby", "base-photo-title");
    const title = document.createElement("strong");
    title.id = "base-photo-title";
    const heading = document.createElement("header");
    const close = document.createElement("button");
    const size = document.createElement("button");
    size.type = "button";
    size.textContent = "Taille réelle";
    size.onclick = () => { size.textContent = dialog.toggleAttribute("data-original-size") ? "Ajuster à la fenêtre" : "Taille réelle"; };
    close.type = "button";
    close.textContent = "Fermer";
    close.onclick = () => dialog.close();
    heading.append(title, size, close);
    const message = document.createElement("p");
    message.setAttribute("role", "status");
    const image = document.createElement("img");
    image.hidden = true;
    dialog.append(heading, message, image);
    document.body.append(dialog);
    let originalUrl, previewGeneration = 0, album;
    function resetPreview() {
      ++previewGeneration;
      if (originalUrl) URL.revokeObjectURL(originalUrl);
      originalUrl = null;
      image.removeAttribute("src");
      image.classList.remove("base-photo-preview");
      image.hidden = true;
      size.hidden = true;
      size.textContent = "Taille réelle";
      dialog.removeAttribute("data-original-size");
    }
    dialog.addEventListener("close", () => { if (!dialog.open) resetPreview(); });
    function clear() {
      album?.observer.disconnect();
      for (const url of album?.urls || []) URL.revokeObjectURL(url);
      album = null;
      if (dialog.open) dialog.close();
      resetPreview();
    }
    async function show(url, label, active) {
      resetPreview();
      const generation = previewGeneration;
      title.textContent = image.alt = label;
      message.textContent = "Chargement de la photographie…";
      dialog.showModal();
      close.focus();
      try {
        const res = await request(url);
        if (!res.ok) throw new Error("Photographie indisponible.");
        const data = await res.blob();
        if (!active() || !dialog.open || generation !== previewGeneration) return;
        originalUrl = URL.createObjectURL(data);
        image.src = originalUrl;
        await image.decode();
        if (generation !== previewGeneration || !dialog.open) return;
        image.hidden = false;
        image.classList.add("base-photo-preview");
        size.hidden = false;
        message.textContent = "";
      } catch (error) {
        if (active() && dialog.open && generation === previewGeneration)
          message.textContent = "Photographie indisponible.";
      }
    }
    function open({view, item, navigate, isCurrent, canCreate, createRelated}) {
      clear();
      const {resource, id, definition, payload} = item;
      const pending = new WeakMap();
      const current = {urls: new Set(), observer: new IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting) {
          current.observer.unobserve(entry.target);
          void pending.get(entry.target)?.();
        }
      }, {root: view.scroll})};
      album = current;
      const active = () => album === current && isCurrent();
      const media = (url, label) => view.button(label, () => show(url, label, active));
      function page(container, path, render, empty, offset = 0, restore = 0) {
        const status = view.node("p", "base-followup__status", "Chargement…");
        status.setAttribute("role", "status");
        container.append(status);
        return json(`${path}?offset=${offset}`).then(result => {
          if (!active()) return;
          status.remove();
          if (!offset && !result.items.length) container.append(view.node("p", "base-followup__status", empty));
          for (const row of result.items) render(row);
          if (result.suite != null && result.suite < restore) return page(container,path,render,empty,result.suite,restore);
          if (result.suite != null) container.append(view.button("Afficher la suite", () => {
            container.lastElementChild.remove();
            void page(container, path, render, empty, result.suite);
          }));
        }).catch(error => {
          if (!active() || error.name === "AbortError") return;
          status.textContent = error.message;
          const retry = view.button("Réessayer", () => {
            status.remove(); retry.remove(); void page(container, path, render, empty, offset, restore);
          });
          container.append(retry);
        });
      }
      const previewUrls = new WeakMap();
      function discardPreview(thumb) {
        if (!thumb) return;
        current.observer.unobserve(thumb);
        const source = previewUrls.get(thumb);
        if (source) { URL.revokeObjectURL(source); current.urls.delete(source); }
        thumb.remove();
      }
      function previewButton(photo, label) {
        const visible = () => active() && thumb.isConnected;
        const url = photoPath(photo.id);
        const thumb = view.node("button", "base-followup__thumbnail");
        thumb.type = "button";
        thumb.setAttribute("aria-label", `Ouvrir en grand · ${label}`);
        thumb.onclick = () => show(url, label, active);
        const placeholder = view.node("span", null, photo.media ? "Chargement de la photographie…" : "Photographie indisponible");
        thumb.append(placeholder);
        thumb.disabled = !photo.media;
        if (photo.media) {
          pending.set(thumb, async () => {
            if (!visible()) return;
            try {
              const res = await request(url + "?variant=preview");
              if (!res.ok) throw new Error("Photographie indisponible.");
              const blob = await res.blob();
              if (!visible()) return;
              const source = URL.createObjectURL(blob);
              current.urls.add(source);
              previewUrls.set(thumb,source);
              const mini = view.node("img");
              mini.alt = "";
              mini.src = source;
              await mini.decode();
              if (visible()) thumb.replaceChildren(mini);
            } catch (error) {
              if (visible()) { placeholder.textContent = "Photographie indisponible"; thumb.disabled = true; }
            }
          });
          current.observer.observe(thumb);
        }
        return thumb;
      }
      function command(label, shortLabel, action) {
        const control = view.button(shortLabel, action);
        control.classList.add("base-followup__command");
        control.title = label;
        control.setAttribute("aria-label", label);
        return control;
      }
      function gallery(container, observationId, actions, contextLabel = "") {
        const path = followupPath("observations", observationId);
        const albumView = view.node("div", "base-followup__album");
        container.append(albumView);
        const controls = actions || view.node("div", "base-followup__actions");
        if (canCreate("photos")) controls.append(command("Ajouter une photographie", "+ Photo", () =>
          createRelated("photos", {observation_id: observationId}, contextLabel)));
        if (!actions && controls.childElementCount) albumView.append(controls);
        albumView.dataset.galleryFor = observationId;
        carousel(albumView, path, item.followupState?.localIndices?.[observationId] || 0, true);
      }
      function carousel(container, path, initialIndex, local = false) {
        const status = view.node("p", "base-followup__status", "Chargement…");
        status.setAttribute("role", "status");
        const navigation = view.node("div", "base-followup__navigation");
        const counter = view.node("span");
        counter.setAttribute("aria-live", "polite");
        const previous = command("Photo précédente", "‹", () => select(index - 1));
        const next = command("Photo suivante", "›", () => select(index + 1));
        const figure = view.node("figure", "base-followup__slide");
        navigation.hidden = figure.hidden = true;
        navigation.append(previous, counter, next);
        container.append(status, navigation, figure);
        let index = initialIndex, first = -1, items = [], total = 0, generation = 0, thumb;
        async function select(position) {
          const token = ++generation;
          previous.disabled = next.disabled = true;
          status.hidden = Boolean(thumb);
          status.textContent = "Chargement…";
          try {
            if (position < first || position >= first + items.length) {
              const offset = Math.floor(position / 20) * 20;
              const result = await json(path + "?photographies=true&offset=" + offset);
              if (!active() || token !== generation) return;
              first = offset; items = result.items; total = result.total;
              if (total && position >= total) return select(total - 1);
            }
            if (!total) {
              discardPreview(thumb);
              thumb = null;
              navigation.hidden = figure.hidden = true;
              status.hidden = false;
              status.textContent = "Aucune photographie.";
              return;
            }
            navigation.hidden = total === 1;
            index = position;
            container.dataset.photoIndex = String(index);
            const photo = items[index - first], label = photo.designation || "Photographie";
            const caption = view.node("figcaption");
            const taken = view.node("time", null, (photo.date_photo ? "Date de la photographie · " : "Date de l’observation · ")
              + date(photo.date_photo || photo.date_observation));
            taken.dateTime = photo.date_photo || photo.date_observation;
            caption.append(view.node("strong", null, label), taken);
            if (local) {
              const notes = [photo.photographe, photo.commentaire].filter(Boolean).join(" · ");
              if (notes) caption.append(view.node("span", null, notes));
            } else {
              caption.append(view.node("span", null, photo.observation || "Observation du " + date(photo.date_observation)));
            }
            const actions = view.node("div", "base-followup__actions");
            actions.append(command("Ouvrir la fiche photographique", "Fiche ↗", () => navigate("photos", photo.id)));
            caption.append(actions);
            discardPreview(thumb);
            thumb = previewButton(photo, label);
            thumb.title = "Agrandir la photographie";
            figure.replaceChildren(thumb,caption);
            figure.hidden = false;
            status.hidden = true;
            counter.textContent = (index + 1) + " / " + total;
            previous.disabled = index === 0;
            next.disabled = index + 1 === total;
          } catch (error) {
            if (!active() || token !== generation || error.name === "AbortError") return;
            status.hidden = false;
            status.textContent = "Lecture des photographies indisponible. ";
            status.append(view.button("Réessayer", () => select(position)));
          }
        }
        void select(index);
      }
      if (definition.observationParent) {
        const restored = item.followupState;
        const block = view.slot("suivi", "Suivi", {parent:view.children});
        const modes = view.node("div", "base-followup__modes");
        modes.setAttribute("role", "group");
        modes.setAttribute("aria-label", "Présentation du suivi");
        const observations = view.node("div");
        const photographs = view.node("div", "base-followup__carousel");
        const timeline = view.node("div", "base-followup__timeline");
        const byObservation = view.button("Observations", () => switchMode(false));
        const byPhoto = view.button("Carrousel", () => switchMode(true));
        modes.append(byObservation, byPhoto);
        const add = canCreate("observations") && command("Ajouter une observation", "+ Observation", () =>
          createRelated("observations", {[definition.observationParent]: id}));
        if (add) modes.append(add);
        observations.append(timeline);
        block.append(modes, observations, photographs);
        function switchMode(photos) {
          byObservation.setAttribute("aria-pressed", String(!photos));
          byPhoto.setAttribute("aria-pressed", String(photos));
          observations.hidden = photos;
          photographs.hidden = !photos;
          if (add) add.hidden = photos;
          if (photos && !photographs.childElementCount) carousel(photographs, followupPath(resource,id), restored?.photoIndex || 0);
        }
        switchMode(Boolean(restored?.photosMode));
        void page(timeline, followupPath(resource, id), row => {
          const card = view.node("details", "base-followup__observation");
          card.dataset.observationId = row.id;
          const summary = view.node("summary");
          summary.append(view.node("time", null, date(row.date_observation)),
            view.node("strong", null, row.designation || "Observation"));
          summary.querySelector("time").dateTime = row.date_observation;
          const badges = [row.observateur, row.urgence].filter(Boolean).join(" · ");
          if (badges) summary.append(view.node("small", null, badges));
          const body = view.node("div", "base-followup__observation-body");
          const details = view.node("div", "base-followup__observation-meta");
          const fields = [["Évolution",row.evolution], ["Suite",row.suite], ["Suite à apporter",row.suite_apporter],
            ["Nombre de désordres",row.nombre_desordres]];
          const list = view.node("dl", "base-detail__properties");
          for (const [title, value] of fields) if (value != null && value !== "") {
            const cell = view.node("div", title === "Évolution" || title === "Suite" ? "base-field--text" : "base-field--short");
            cell.append(view.node("dt", null, title), view.node("dd", null, value)); list.append(cell);
          }
          const commands = view.node("div", "base-followup__actions");
          commands.append(command("Ouvrir l’observation", "Ouvrir ↗", () => navigate("observations", row.id)));
          details.append(list, commands);
          body.append(details);
          card.append(summary, body);
          timeline.append(card);
          let loaded = false;
          card.addEventListener("toggle", () => {
            if (!card.open || loaded || !active()) return;
            loaded = true;
            gallery(body, row.id, commands, row.designation ? `Observation — ${row.designation}` : "Observation");
          });
          card.open = restored?.observations.includes(row.id) || false;
        }, "Aucune observation.", 0, restored?.observationCount).then(() => {
          if (active() && !view.grid.hidden && restored?.scroll) view.scroll.scrollTop = restored.scroll;
        });
      } else if (resource === "observations") {
        const block = view.slot("photos", "Photographies de l’observation", {parent:view.children});
        gallery(block, id);
      } else if (resource === "photos") {
        const section = view.slot("photo", "Photographie", {parent:view.children});
        section.classList.add("base-photo-sheet");
        section.append(previewButton({id, media: true}, item.title || "Photographie"));
      } else if (resource === "prestations") {
        for (const n of [1,2]) if (payload.champs[`photo_${n}_presente`]) {
          const url = `/api/consultation/prestations/${encodeURIComponent(id)}/photos/${n}`;
          view.slot("photos-prestation", "Photographies de la prestation").append(media(url, `Photographie ${n}`));
        }
      }
    }
    return {open, clear};
  }
  window.BaseFollowup = {create};
})();
