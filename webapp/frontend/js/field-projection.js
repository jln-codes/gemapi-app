/* Projection terrain 911. Les pages sont activées ensemble après validation des effectifs. */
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
    const opening = indexedDB.open(NAME, 2);
    opening.onupgradeneeded = () => {
      const db = opening.result;
      db.createObjectStore("journal");
      db.createObjectStore("brouillons");
      db.createObjectStore("captures");
      if (db.objectStoreNames.contains("active")) return;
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

  // Conserver les fiches sources des saisies locales lorsque la prochaine
  // génération réduit le périmètre. Ces fiches ne constituent pas une page serveur.
  function retainDependencies(records, drafts, operations) {
    const byId = new Map(), pending = [], retained = {};
    for (const [key,row] of Object.entries(records)) {
      const id = row.state.id;
      if (!byId.has(id)) byId.set(id,[]);
      byId.get(id).push(key);
    }
    function inspect(value) {
      if (typeof value === "string") {
        if (byId.has(value)) pending.push(...byId.get(value));
        if (records[value]) pending.push(value);
      } else if (value && typeof value === "object" && !(value instanceof Blob)) {
        for (const [key,child] of Object.entries(value)) {
          if (records[key]) pending.push(key);
          inspect(child);
        }
      }
    }
    for (const draft of drafts) inspect(draft);
    for (const op of operations) inspect(op);
    while (pending.length) {
      const key = pending.pop();
      if (retained[key]) continue;
      retained[key] = records[key];
      inspect(records[key].state.champs);
      inspect(records[key].state.associations?.sources);
    }
    return retained;
  }

  async function open(identity, {recovery=false} = {}) {
    const historical = Number.isInteger(identity?.version_modele) && identity.version_modele > 0 && identity.version_modele < 911;
    if (!REVISION.test(identity?.proprietaire) || !UUID.test(identity.instance) ||
        !UUID.test(identity.generation) || !/^[a-f0-9]{32}$/.test(identity.modele) ||
        (identity.version_modele !== 911 && !(recovery && historical)) || !Number.isInteger(identity.srid)) {
      throw new Error("Identité du périmètre terrain invalide.");
    }
    const owner = identity.proprietaire;
    const writable = () => { if (historical) throw new Error("Dossier d’un modèle antérieur : rapprochement manuel uniquement."); };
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

    // La génération de lecture et les intentions ont des cycles de vie distincts.
    // Les captures ne figurent jamais parmi les magasins nettoyés à l’activation.
    async function snapshot(tx, pointer) {
      const prefix = range(owner, pointer.generation);
      const rows = tx.objectStore("fiches"), refs = tx.objectStore("references");
      const [keys, values, names, options] = await Promise.all([
        result(rows.getAllKeys(prefix)), result(rows.getAll(prefix)),
        result(refs.getAllKeys(prefix)), result(refs.getAll(prefix)),
      ]);
      const records = {}, catalogues = {};
      keys.forEach(([, , family, id], i) => {
        records[family + "/" + id] = {family, state:values[i], medias:{}};
      });
      names.forEach(([, , target], i) => (catalogues[target] ||= []).push(options[i]));
      const forms = pointer.manifest.formulaires;
      for (const form of Object.values(forms)) {
        form.options = {};
        for (const {name, reference} of form.champs)
          if (reference) form.options[name] = catalogues[reference] || [];
      }
      return {forms, records, pointer};
    }

    // Démarrer l’écriture avant le retour de l’événement input, même lors d’une fermeture immédiate.
    function draft(id, value) {
      writable();
      const tx = db.transaction("brouillons","readwrite");
      const store = tx.objectStore("brouillons");
      if (value) store.put(value,[owner,id]);
      else store.delete([owner,id]);
      return completed(tx);
    }

    async function access(change, assets = [], draftId) {
      if (change) writable();
      const tx = db.transaction(["active","fiches","references","journal","captures","brouillons"], change ? "readwrite" : "readonly");
      const done = completed(tx);
      try {
        const drafts = tx.objectStore("brouillons");
        const [pointer, journal, held] = await Promise.all([
          result(tx.objectStore("active").get(owner)), result(tx.objectStore("journal").get(owner)),
          result(drafts.getAll(IDBKeyRange.bound([owner],[owner,[]],false,true))),
        ]);
        if (!matches(identity, pointer?.manifest?.identite)) throw new Error("Préparez le périmètre en ligne.");
        const data = await snapshot(tx, pointer);
        data.identite = identity;
        data.operations = journal?.operations || [];
        data.drafts = Object.fromEntries(held.map(item => [item.draftId,item]));
        data.records = {...journal?.retained, ...data.records, ...journal?.records};
        if (!change) return data;
        const value = change(data);
        if (draftId) drafts.delete([owner,draftId]);
        const records = {};
        for (const op of data.operations) {
          for (const key of [op.entity,...(op.membres || [])]) {
            if (op.status !== "remplacee" && data.records[key] && (op.status !== "confirmee" ||
                journal?.records[key])) records[key] = data.records[key];
          }
        }
        for (const [id,item] of Object.entries(data.drafts))
          if (!held.includes(item)) drafts.put(item,[owner,id]);
        tx.objectStore("journal").put({records, operations:data.operations, retained:journal?.retained}, owner);
        for (const {id, blob} of assets) tx.objectStore("captures").put(blob, [owner,id]);
        await done;
        return value;
      } catch (error) {
        try { tx.abort(); } catch {}
        await done.catch(() => {});
        throw error;
      }
    }

    async function file(meta) {
      const blob = await result(db.transaction("captures").objectStore("captures").get([owner,meta.ref]));
      if (!blob) throw new Error("Original local indisponible.");
      return blob;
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

    async function estimate(choice, photoLimit, request, isCurrent, scope = {}, withBasemaps = false) {
      writable();
      if (!isCurrent()) throw new Error("Le contexte de consultation a changé.");
      const manifest = await request({choix: choice, ...scope, photos_par_album: photoLimit, ...(withBasemaps && {fonds:true})});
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
      return {choice, scope, photoLimit, manifest, available, cached, withBasemaps};
    }

    async function prepare(plan, request, { isCurrent, readOriginal, onProgress = () => {}, catalogue, incremental = false }) {
      writable();
      const {choice, manifest, scope = {}} = plan;
      const selection = {choix:choice,...scope};
      verifyManifest(manifest, isCurrent);
      const previous = await readActive();
      const confirmation = incremental ? manifest : await request({...selection, photos_par_album: plan.photoLimit, ...(plan.withBasemaps && {fonds:true})});
      verifyManifest(confirmation, isCurrent);
      if (confirmation.empreinte !== manifest.empreinte ||
          JSON.stringify(confirmation.estimation) !== JSON.stringify(manifest.estimation) ||
          JSON.stringify(confirmation.couverture_fonds) !== JSON.stringify(manifest.couverture_fonds))
        throw new Error("Le périmètre a changé depuis l’estimation. Actualisez le bilan.");
      const generation = crypto.randomUUID();
      const reuse = previous;
      const before = await result(db.transaction("journal").objectStore("journal").get(owner));
      const settled = new Set((before?.operations || []).filter(op => ["confirmee","remplacee"].includes(op.status)).map(op => op.op));
      let saved = 0;
      const total = Object.values(manifest.effectifs).reduce((a, b) => a + b, 0);
      let activated = false;
      try {
        for (const [family, expected] of Object.entries(manifest.effectifs)) {
          let count = 0, after;
          const previousRows = new Map();
          if (reuse && expected && previous.manifest.effectifs[family]) {
            const prefix = [owner, previous.generation, family];
            const stored = await result(db.transaction("fiches").objectStore("fiches")
              .getAll(IDBKeyRange.bound(prefix, [...prefix, []], false, true)));
            const oldRevisions = new Map((previous.manifest.revisions || []).map(r=>[r.famille,r.revision]));
            const sources = [...Object.values(manifest.parents?.[family] || {}), ...(family === "prestations" ? ["prestations_objets", "desordres"] : [])];
            const associationsChanged = family === "prestations" && (
              ["prestations_objets", "sources_prestations"].some(key => manifest.marques?.[key] !== previous.manifest.marques?.[key]) ||
              sources.some(key => manifest.marques?.[key] !== previous.manifest.marques?.[key]) ||
              stored.some(row => !row.associations?.sources));
            const divisionsChanged = family === "digues" && (manifest.marques?.decoupages !== previous.manifest.marques?.decoupages ||
              stored.some(row=>!row.decoupage));
            const geometryChanged = ["prestations","desordres"].includes(family) && manifest.revisions?.some(r=>sources.includes(r.famille) && oldRevisions.get(r.famille)!==r.revision);
            if (!divisionsChanged && !associationsChanged && !geometryChanged && manifest.marques?.[family] && manifest.marques[family] === previous.manifest.marques?.[family]
                && stored.length === expected) {
              const tx = db.transaction("fiches","readwrite");
              const done = completed(tx);
              for (const row of stored) tx.objectStore("fiches").add(row,[owner,generation,family,row.id]);
              await done;
              saved += expected;
              continue;
            }
            for (const row of stored) {
              const inherited = family === "prestations" ? row.mode_geometrique !== "PROPRE" : family === "desordres" && row.champs.geometry == null;
              if (!divisionsChanged && !associationsChanged && (!geometryChanged || !inherited)) previousRows.set(row.id, row);
            }
          }
          while (count < expected) {
            if (!isCurrent()) throw new Error("Le contexte de consultation a changé.");
            const page = await request({...selection, famille: family, empreinte: manifest.empreinte, apres: after,
              ...(previousRows.size && {revisions_seules:true})});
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
            if (previousRows.size) {
              const changed = page.items.filter(row => previousRows.get(row.id)?.revision !== row.revision);
              let cursor;
              while (changed.length) {
                const details = await request({...selection, famille:family, empreinte:manifest.empreinte,
                  objets:changed.map(row => row.id), apres:cursor});
                if (details.empreinte !== manifest.empreinte || !details.items?.length)
                  throw new Error("Actualisation des fiches incomplète.");
                for (const row of details.items) {
                  const expectedRow = changed.shift();
                  if (row.id !== expectedRow?.id || row.revision !== expectedRow.revision)
                    throw new Error("Révision de fiche incohérente.");
                  previousRows.set(row.id, row);
                }
                cursor = details.suite;
              }
              page.items = page.items.map(row => previousRows.get(row.id));
            }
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
          const stable = reuse && previous.manifest.revisions?.some(old => old.famille === target &&
            manifest.revisions.some(next => next.famille === target && old.revision === next.revision));
          const cachedRows = stable ? await references(target) : null;
          let offset = 0;
          while (offset !== null) {
            if (!isCurrent()) throw new Error("Le contexte de consultation a changé.");
            const page = cachedRows ? {items:cachedRows, suite:null, empreinte:manifest.empreinte} : await request({...selection, ...field, empreinte:manifest.empreinte, offset});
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
        const current = await request(selection);
        if (!isCurrent() || !matches(identity, current?.identite) || current.empreinte !== manifest.empreinte)
          throw new Error("Le périmètre a changé avant son activation.");

        const tx = db.transaction(["active", "journal", "brouillons", ...STORES], "readwrite");
        const done = completed(tx);
        const active = tx.objectStore("active");
        let accepted = false;
        try {
          const pointer = await result(active.get(owner));
          if (isCurrent() && pointer?.generation === previous?.generation) {
            const journal = tx.objectStore("journal");
            const local = await result(journal.get(owner));
            const drafts = await result(tx.objectStore("brouillons").getAll(IDBKeyRange.bound([owner],[owner,[]],false,true)));
            if (previous && (local || drafts.length)) {
              const pending = (local?.operations || []).filter(op => !settled.has(op.op));
              const older = drafts.length || pending.length ? (await snapshot(tx,previous)).records : {};
              const retained = retainDependencies({...local?.retained,...older,...local?.records}, drafts, pending);
              const records = {...local?.records};
              for (const key of Object.keys(records))
                if (!pending.some(op => op.entity === key || op.membres?.includes(key))) delete records[key];
              journal.put({operations:local?.operations || [],records,retained},owner);
            }
            let lidarMission=incremental ? previous?.lidarMission : plan.lidarKey || null;
            if (incremental && lidarMission && ["systemes","ah"]
                .some(family=>previous.manifest.marques?.[family]!==manifest.marques?.[family]))
              lidarMission={...lidarMission,stale:true};
            if (!isCurrent()) throw new Error("La session a changé avant l’activation.");
            active.put({ generation, manifest, choix: choice, scope, date: Date.now(), photoLimit:plan.photoLimit,
              catalogue:catalogue || previous?.catalogue, lidarMission }, owner);
            if (previous) for (const name of STORES) tx.objectStore(name).delete(range(owner, previous.generation));
            accepted = true;
          }
        } catch (error) {
          try { tx.abort(); } catch {}
          await done.catch(() => {});
          throw error;
        }
        await done;
        if (!accepted) throw new Error("Le périmètre a déjà été actualisé dans un autre onglet.");
        activated = true;
        return await readActive();
      } finally {
        if (!activated) await removeStaging(generation).catch(() => {});
      }
    }

    async function updateLidarMission(key, changes) {
      writable();
      const tx=db.transaction("active","readwrite");
      const done=completed(tx), active=tx.objectStore("active");
      const pointer=await result(active.get(owner));
      if (matches(identity,pointer?.manifest?.identite) && pointer.lidarMission?.key===key)
        active.put({...pointer,lidarMission:{...pointer.lidarMission,...changes}},owner);
      await done;
    }
    return {draft, updateLidarMission, read:() => access(), update:access, file, readActive, get, original, references, estimate, prepare, close: () => db.close()};
  }

  window.FieldProjection = {open};
})();
