/* Projection terrain 905. Les pages sont activées ensemble après validation des effectifs. */
(() => {
  "use strict";

  const NAME = "gemapi-field-projection-905";
  const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  const REVISION = /^[a-f0-9]{64}$/;
  const STORES = ["fiches", "originaux", "references"];
  const modelKeys = ["proprietaire", "instance", "generation", "modele", "version_modele", "srid"];

  function result(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function completed(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error("Transaction locale annulée."));
    });
  }

  function database() {
    const opening = indexedDB.open(NAME, 1);
    opening.onupgradeneeded = () => {
      const db = opening.result;
      db.createObjectStore("active");
      for (const name of STORES) db.createObjectStore(name);
    };
    return result(opening);
  }

  function matches(expected, actual) {
    return actual && modelKeys.every(key => expected[key] === actual[key]);
  }

  function range(owner, generation) {
    // Une borne de type tableau trie après les clés texte d’une fiche.
    return IDBKeyRange.bound([owner, generation], [owner, generation, []], false, true);
  }

  function manifestValid(value) {
    return value && REVISION.test(value.empreinte) && value.effectifs &&
      Object.values(value.effectifs).every(count => Number.isSafeInteger(count) && count >= 0);
  }

  async function open(identity) {
    if (!REVISION.test(identity?.proprietaire) || !UUID.test(identity.instance) ||
        !UUID.test(identity.generation) || !/^[a-f0-9]{32}$/.test(identity.modele) ||
        identity.version_modele !== 905 || !Number.isInteger(identity.srid)) {
      throw new Error("Identité du périmètre terrain invalide.");
    }
    const owner = identity.proprietaire;
    const db = await database();
    db.onversionchange = () => db.close();

    async function readActive() {
      const pointer = await result(db.transaction("active").objectStore("active").get(owner));
      return matches(identity, pointer?.manifest?.identite) ? pointer : null;
    }

    async function get(family, id) {
      const tx = db.transaction(["active", "fiches"]);
      const pointer = await result(tx.objectStore("active").get(owner));
      if (!matches(identity, pointer?.manifest?.identite)) return undefined;
      return result(tx.objectStore("fiches").get([owner, pointer.generation, family, id]));
    }

    async function original(id) {
      const tx = db.transaction(["active", "originaux"]);
      const pointer = await result(tx.objectStore("active").get(owner));
      if (!matches(identity, pointer?.manifest?.identite)) return undefined;
      return result(tx.objectStore("originaux").get([owner, pointer.generation, id]));
    }

    async function references(target) {
      const tx = db.transaction(["active", "references"]);
      const pointer = await result(tx.objectStore("active").get(owner));
      if (!matches(identity, pointer?.manifest?.identite)) return [];
      const prefix = [owner, pointer.generation, target];
      return result(tx.objectStore("references").getAll(IDBKeyRange.bound(prefix, [...prefix, []], false, true)));
    }

    async function removeStaging(generation) {
      const tx = db.transaction(STORES, "readwrite");
      const done = completed(tx);
      for (const name of STORES) tx.objectStore(name).delete(range(owner, generation));
      await done;
    }

    function verifyManifest(manifest, isCurrent) {
      if (!isCurrent() || !manifestValid(manifest) || !matches(identity, manifest.identite))
        throw new Error("Le périmètre ne correspond plus à la session.");
    }

    async function estimate(choice, photoLimit, request, isCurrent) {
      if (!isCurrent()) throw new Error("Le contexte de consultation a changé.");
      const manifest = await request({choix: choice, photos_par_album: photoLimit});
      verifyManifest(manifest, isCurrent);
      const { estimation } = manifest;
      if (!Array.isArray(estimation?.originaux))
        throw new Error("Estimation du périmètre incomplète.");
      const storage = await navigator.storage?.estimate?.().catch(() => undefined);
      const available = Number.isFinite(storage?.quota) && Number.isFinite(storage?.usage)
        ? Math.max(0, storage.quota - storage.usage) : null;
      let cached = 0;
      for (const plan of estimation.originaux) {
        const stored = await original(plan.id);
        if (stored?.version === plan.version && stored.blob.size === plan.octets) cached += plan.octets;
      }
      verifyManifest(manifest, isCurrent);
      return {choice, photoLimit, manifest, available, cached};
    }

    async function prepare(plan, request, { isCurrent, readOriginal, onProgress = () => {} }) {
      const {choice, manifest} = plan;
      verifyManifest(manifest, isCurrent);
      const previous = await readActive();
      const confirmation = await request({choix: choice, photos_par_album: plan.photoLimit});
      verifyManifest(confirmation, isCurrent);
      if (confirmation.empreinte !== manifest.empreinte ||
          JSON.stringify(confirmation.estimation) !== JSON.stringify(manifest.estimation))
        throw new Error("Le périmètre a changé depuis l’estimation. Actualisez le bilan.");
      const generation = crypto.randomUUID();
      let saved = 0;
      const total = Object.values(manifest.effectifs).reduce((a, b) => a + b, 0);
      let activated = false;
      try {
        for (const [family, expected] of Object.entries(manifest.effectifs)) {
          let count = 0, after;
          while (count < expected) {
            if (!isCurrent()) throw new Error("Le contexte de consultation a changé.");
            const page = await request({choix: choice, famille: family, empreinte: manifest.empreinte, apres: after});
            if (!isCurrent()) throw new Error("Le contexte de consultation a changé.");
            if (!Array.isArray(page?.items) || !page.items.length || page.empreinte !== manifest.empreinte ||
                count + page.items.length > expected) {
              throw new Error("Page de périmètre incomplète ou incohérente.");
            }
            let last = after || "";
            for (const row of page.items) {
              if (!UUID.test(row.id) || !REVISION.test(row.revision) || row.id <= last)
                throw new Error("Ordre ou identité de fiche incohérent.");
              last = row.id;
            }
            const finishing = (count + page.items.length === expected);
            if ((finishing && page.suite !== null) || (!finishing && page.suite !== last))
              throw new Error("Pagination du périmètre incomplète.");
            const tx = db.transaction("fiches", "readwrite");
            const done = completed(tx);
            const store = tx.objectStore("fiches");
            for (const row of page.items) store.add(row, [owner, generation, family, row.id]);
            await done;
            after = page.suite;
            count += page.items.length;
            saved += page.items.length;
            onProgress({saved, total});
          }
        }

        const catalogues = new Map();
        for (const [family, form] of Object.entries(manifest.formulaires || {})) {
          for (const {name, reference} of form.champs) {
            if (reference && !Object.hasOwn(manifest.effectifs, reference) && !catalogues.has(reference))
              catalogues.set(reference, {famille:family, champ:name});
          }
        }
        for (const [target, field] of catalogues) {
          let offset = 0;
          while (offset !== null) {
            if (!isCurrent()) throw new Error("Le contexte de consultation a changé.");
            const page = await request({choix:choice, ...field, empreinte:manifest.empreinte, offset});
            if (!isCurrent() || page?.empreinte !== manifest.empreinte || !Array.isArray(page.items) ||
                (page.suite !== null && (!Number.isSafeInteger(page.suite) || page.suite <= offset || !page.items.length)))
              throw new Error("Référentiel du périmètre incomplet.");
            const tx = db.transaction("references", "readwrite");
            const done = completed(tx);
            const store = tx.objectStore("references");
            for (const row of page.items) store.add(row, [owner, generation, target, row.id]);
            await done;
            offset = page.suite;
          }
        }

        for (const media of manifest.estimation.originaux) {
          if (!isCurrent()) throw new Error("Le contexte de consultation a changé.");
          const cached = await original(media.id);
          const stored = (cached?.version === media.version && cached.blob.size === media.octets)
            ? cached : await readOriginal(media);
          if (!isCurrent() || stored.version !== media.version || stored.blob.size !== media.octets)
            throw new Error("Une photographie a changé depuis l’estimation.");
          const tx = db.transaction("originaux", "readwrite");
          const done = completed(tx);
          tx.objectStore("originaux").add(stored, [owner, generation, media.id]);
          await done;
        }

        // Revalider après la dernière page, y compris les familles initialement vides.
        const current = await request({choix: choice});
        if (!isCurrent() || !matches(identity, current?.identite) || current.empreinte !== manifest.empreinte)
          throw new Error("Le périmètre a changé avant son activation.");

        const tx = db.transaction(["active", ...STORES], "readwrite");
        const done = completed(tx);
        const active = tx.objectStore("active");
        const getPrevious = active.get(owner);
        let accepted = false;
        getPrevious.onsuccess = () => {
          if (!isCurrent() || getPrevious.result?.generation !== previous?.generation) return;
          active.put({ generation, manifest, choix: choice, date: Date.now() }, owner);
          if (previous) {
            for (const name of STORES)
              tx.objectStore(name).delete(range(owner, previous.generation));
          }
          accepted = true;
        };
        await done;
        if (!accepted) throw new Error("Le périmètre a déjà été actualisé dans un autre onglet.");
        activated = true;
        return await readActive();
      } finally {
        if (!activated) await removeStaging(generation).catch(() => {});
      }
    }

    return {readActive, get, original, references, estimate, prepare, close: () => db.close()};
  }

  window.FieldProjection = {open};
})();
