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
    const previousPhoto = document.createElement("button");
    const nextPhoto = document.createElement("button");
    for (const [control, label] of [[previousPhoto,"Photo précédente"],[nextPhoto,"Photo suivante"]]) {
      control.type = "button";
      control.setAttribute("aria-label",label);
      control.textContent = control === previousPhoto ? "‹" : "›";
      control.hidden = true;
    }
    const ownerLinks = document.createElement("nav");
    ownerLinks.className = "base-followup__actions";
    heading.append(title, previousPhoto, nextPhoto, size, close);
    const message = document.createElement("p");
    message.setAttribute("role", "status");
    const image = document.createElement("img");
    image.hidden = true;
    dialog.append(heading, ownerLinks, message, image);
    document.body.append(dialog);
    let originalUrl, previewGeneration = 0, album, modalSelection;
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
    dialog.addEventListener("close", () => { if (!dialog.open) { modalSelection = null; resetPreview(); } });
    function clear() {
      album?.observer.disconnect();
      for (const url of album?.urls || []) URL.revokeObjectURL(url);
      album = null;
      if (dialog.open) dialog.close();
      resetPreview();
    }
    async function show(url, label, active, navigation = null, links = []) {
      resetPreview();
      const generation = previewGeneration;
      title.textContent = image.alt = label;
      message.textContent = "Chargement de la photographie…";
      modalSelection = navigation?.select;
      previousPhoto.hidden = nextPhoto.hidden = !navigation;
      previousPhoto.disabled = !navigation || navigation.index === 0;
      nextPhoto.disabled = !navigation || navigation.index + 1 === navigation.total;
      previousPhoto.onclick = () => navigation.select(navigation.index - 1);
      nextPhoto.onclick = () => navigation.select(navigation.index + 1);
      ownerLinks.replaceChildren(...links.map(([text,action]) => {
        const button = document.createElement("button");
        button.type = "button"; button.textContent = text;
        button.onclick = () => { dialog.close(); action(); };
        return button;
      }));
      if (!dialog.open) { dialog.showModal(); close.focus(); }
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
      const {resource, id, definition} = item;
      const records=Object.fromEntries(item.links.items.filter(row=>row.suivi).map(row=>
        [row.famille+":"+row.id,EntityFormView.followupRecord(row.suivi)]));
      const pending = new WeakMap();
      const current = {urls: new Set(), observer: new IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting) {
          current.observer.unobserve(entry.target);
          void pending.get(entry.target)?.();
        }
      }, {root: view.scroll})};
      album = current;
      const active = () => album === current && isCurrent();
      function page(container, path, render, offset = 0, restore = 0) {
        const status = view.node("p", "base-followup__status", "Chargement…");
        status.setAttribute("role", "status");
        container.append(status);
        return json(`${path}?offset=${offset}`).then(result => {
          if (!active()) return;
          status.remove();
          if (!offset && !result.items.length) container.append(EntityGraphics.emptyFollowup("observations"));
          for (const row of result.items) render(row,!offset && result.items.length===1 && result.suite==null);
          if (result.suite != null && result.suite < restore) return page(container,path,render,result.suite,restore);
          if (result.suite != null) container.append(view.button("Afficher la suite", () => {
            container.lastElementChild.remove();
            void page(container, path, render, result.suite);
          }));
        }).catch(error => {
          if (!active() || error.name === "AbortError") return;
          status.textContent = error.message;
          const retry = view.button("Réessayer", () => {
            status.remove(); retry.remove(); void page(container, path, render, offset, restore);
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
      function previewButton(photo, label, onOpen, small = false) {
        const visible = () => active() && thumb.isConnected;
        const url = photoPath(photo.id);
        const thumb = view.node("button", small ? "base-followup__miniature" : "base-followup__thumbnail");
        thumb.type = "button";
        thumb.setAttribute("aria-label", `${small ? "Sélectionner" : "Ouvrir en grand"} · ${label}`);
        thumb.onclick = onOpen || (() => show(url, label, active));
        const placeholder = view.node("span", null, photo.media ? "Chargement de la photographie…" : "Aucun original enregistré");
        thumb.append(placeholder);
        if (!photo.media) EntityGraphics.unavailable(thumb,small);
        if (photo.media) {
          pending.set(thumb, async () => {
            if (!visible()) return;
            try {
              const res = await request(url + (small ? "?miniature=true" : "?variant=preview"));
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
              if (visible()) EntityGraphics.unavailable(thumb,small);
            }
          });
          current.observer.observe(thumb);
        }
        return thumb;
      }
      function command(label, shortLabel, action) {
        const control = view.button(shortLabel, action);
        control.classList.add("base-followup__command","read-add");
        control.title = label;
        control.setAttribute("aria-label", label);
        return control;
      }
      function gallery(container, parentId, actions, contextLabel = "", family = "observations") {
        const path = followupPath(family, parentId);
        const albumView = view.node("div", "base-followup__album");
        container.append(albumView);
        const controls = actions || container.firstElementChild;
        if (canCreate("photos") && GemapiEditing.capabilities.get("photos")?.parents?.includes(family)) controls.append(command("Ajouter une photographie", "+ Photo", () =>
          createRelated("photos", {[family === "observations" ? "observation_id" : "prestation_id"]: parentId}, contextLabel)));
        albumView.dataset.galleryFor = parentId;
        carousel(albumView, path, item.followupState?.localIndices?.[parentId] || 0, null, null, parentId);
      }
      function carousel(container, path, initialIndex, category = null, onAvailability, parentId) {
        const status = view.node("p", "base-followup__status", "Chargement…");
        status.setAttribute("role", "status");
        let first = -1, items = [], total = 0, generation = 0;
        container.append(status);
        const context=[resource+":"+id];
        if (parentId) context.push("observations:"+parentId);
        const gallery=EntityGraphics.photoGallery(container,{
          select, records, context, open:navigate, dispose:discardPreview,
          preview:(photo,small)=>previewButton(photo,photo.label || "Photographie",photo.enlarge,small)
        });
        async function select(position) {
          const token = ++generation;
          gallery.previous.disabled = gallery.next.disabled = true;
          status.hidden = Boolean(container.dataset.activePhoto);
          status.textContent = "Chargement…";
          try {
            if (position < first || position >= first + items.length) {
              const offset = Math.floor(position / 20) * 20;
              const result = await json(path + "?photographies=true&offset=" + offset + (category ? "&galerie=" + category : ""));
              if (!active() || token !== generation) return;
              first = offset; items = result.items; total = result.total;
              if (total && position >= total) return select(total - 1);
            }
            if (!total) {
              gallery.clear();
              container.querySelector(".graphic-media")?.remove();
              container.classList.remove("base-followup__carousel");
              onAvailability?.(false);
              if (parentId && !container.closest("[data-observation-id]"))
                status.replaceWith(EntityGraphics.emptyFollowup("photos"));
              else status.remove();
              return;
            }
            const index=position;
            const photo=items[index-first], label=photo.designation || "Photographie";
            const links = [["Fiche photographique", () => navigate("photos", photo.id)]];
            if (photo.observation_id && photo.observation_id !== parentId && resource !== "observations")
              links.push([photo.observation || (photo.date_observation ? "Observation du " + date(photo.date_observation) : "Observation"), () => navigate("observations",photo.observation_id)]);
            if (photo.prestation_id && resource !== "prestations")
              links.push([photo.prestation || "Prestation", () => navigate("prestations",photo.prestation_id)]);
            if (photo.desordre_id && resource !== "desordres")
              links.push([photo.desordre || "Désordre", () => navigate("desordres",photo.desordre_id)]);
            const enlarge=()=>show(photoPath(photo.id),label,active,{select,index,total},links);
            gallery.update(items.map(row=>({...row,label:row.designation,date:row.date_photo,
              owner:EntityGraphics.photoOwner(row),enlarge})),index,first,total);
            if (dialog.open && modalSelection===select) void enlarge();
            status.hidden=true;
            if (parentId===id) EntityGraphics.followupCount(container.parentElement.firstElementChild,total);
            onAvailability?.(true);
          } catch (error) {
            if (!active() || token !== generation || error.name === "AbortError") return;
            status.hidden = false;
            status.textContent = "Lecture des photographies indisponible. ";
            status.append(view.button("Réessayer", () => select(position)));
            onAvailability?.(null);
          }
        }
        void select(initialIndex);
      }
      const patrimony = HeritagePanel.isPatrimony(resource) && resource !== "troncons_virtuels";
      const photoGallery = (category, title) => {
        const block = view.slot("galerie-" + category,title,{parent:view.children});
        const host = view.node("div","base-followup__carousel");
        host.dataset.galleryFor = category;
        block.append(host);
        carousel(host,followupPath(resource,id),item.followupState?.localIndices?.[category] || 0,category,available=>{
          const list=block.querySelector(".read-links");
          if (available===false && !list && item.links.suite==null) {
            if (!block.querySelector(".read-empty")) block.append(EntityGraphics.emptyFollowup(category));
          }
          if (available && list && !block.querySelector(".base-followup__modes"))
            EntityGraphics.followupModes(block.firstElementChild,list,host,null,item.followupState?.modes?.includes(category));
        });
      };
      if (patrimony && definition.observationParent) photoGallery("desordres","Désordres");
      if (definition.observationParent) {
        const restored = item.followupState;
        const block = view.slot("suivi", "Observations directes", {parent:view.children});
        const observations = view.node("div","followup-list");
        const timeline = view.node("div", "base-followup__timeline");
        const heading = block.firstElementChild;
        if (resource==="desordres") heading.firstElementChild.textContent="Observations du désordre";

        if (canCreate("observations")) heading.append(command("Ajouter une observation", "+ Observation", () =>
          createRelated("observations", {[definition.observationParent]: id})));
        observations.append(timeline);
        block.append(observations);
        let photographs;
        void page(timeline, followupPath(resource, id), (row,single) => {
          if (!single && !photographs) {
            photographs=view.node("div","base-followup__carousel");
            block.append(photographs);
            carousel(photographs, followupPath(resource,id), restored?.photoIndex || 0,
              patrimony ? "observations" : null, available=>{
                if (available && !heading.querySelector(".base-followup__modes"))
                  EntityGraphics.followupModes(heading,observations,photographs,null,restored?.photosMode);
              });
          }
          const card=EntityGraphics.observation(row.id,
            EntityGraphics.followupEntry("observations:"+row.id,EntityFormView.followupRecord(row)),single);
          const body = view.node("div", "base-followup__observation-body");
          const details = view.node("div", "base-followup__observation-meta");
          const fields = [["Commentaire",row.commentaire], ["Suite à apporter",row.suite_apporter]];
          const list = view.node("dl", "base-detail__properties");
          for (const [title, value] of fields) if (value != null && value !== "") {
            const cell = view.node("div", "base-field--wide");
            cell.append(view.node("dt", null, title), view.node("dd", null, value)); list.append(cell);
          }
          const commands = view.node("div", "base-followup__actions");
          const link=command("Ouvrir l’observation", "Fiche de l’observation ↗", () => navigate("observations", row.id));
          EntityGraphics.observationLink(card,link);
          if (!single) commands.append(link);
          details.append(list, commands);
          body.append(details);
          card.append(body);
          EntityFormView.appendReadItem(timeline,card);
          EntityGraphics.followupCount(heading,timeline.dataset.readCount);
          const loadAlbum=()=>gallery(body,row.id,commands,row.designation ? `Observation — ${row.designation}` : "Observation");
          if (single) { loadAlbum(); return; }
          function expand() {
            if (!active() || !card.open) return;
            card.removeEventListener("toggle",expand);
            loadAlbum();
          }
          card.addEventListener("toggle",expand);
          card.open = restored?.observations.includes(row.id) || false;
          if (card.open && card.parentElement !== timeline) card.parentElement.open = true;
        }, 0, restored?.observationCount).then(() => {
          if (active() && !view.grid.hidden && restored?.scroll) view.scroll.scrollTop = restored.scroll;
        });
      } else if (resource === "observations") {
        const block = view.slot("photos", "Photographies de l’observation", {parent:view.children});
        gallery(block, id);
      } else if (resource === "photos") {
        const section = view.slot("photo", "Photographie", {parent:view.children});
        section.classList.add("base-photo-sheet");
        section.append(previewButton({id, media: item.values.reference_fichier === true}, item.title || "Photographie"));
      } else if (resource === "prestations") {
        const block = view.slot("photos-prestation", "Photographies de la prestation", {parent:view.children});
        gallery(block, id, null, "Prestation", resource);
      }
      if ((patrimony || resource==="desordres") && (item.links.items.some(row=>row.famille==="prestations") || definition.observationParent || resource === "cours_eau"))
        photoGallery("prestations","Prestations");
    }
    return {open, clear};
  }
  window.BaseFollowup = {create};
})();
