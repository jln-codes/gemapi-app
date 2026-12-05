/* Adaptation au registre v0.8.0 du cycle préparation, intention, revendication et confirmation. */
(() => {
  "use strict";
  const entity = (family, id) => family + "/" + id;
  const localRevision = (id) => "local:" + id;
  function initial(identite) {
    return { format: 1, identite, forms: {}, records: {}, references: {}, operations: [], drafts: {} };
  }
  function checkOwner(expected, actual) {
    if (
      !actual ||
      (expected.srid ?? 3950) !== (actual.srid ?? 3950) ||
      ["instance", "generation", "modele", "proprietaire"].some(
        (k) => !expected[k] || expected[k] !== actual[k],
      )
    )
      throw new Error("Le compte, l’instance, le modèle, le CRS ou la génération diffère du dossier préparé.");
  }
  function install(data, pack) {
    checkOwner(data.identite, pack.identite);
    const key = entity(pack.famille, pack.objet.id);
    if (data.operations.some((o) => o.entity === key && o.status !== "confirmee"))
      throw new Error("Cette fiche comporte une saisie locale.");
    for (const [family, form] of Object.entries(pack.formulaires)) {
      const saved = data.forms[family];
      if (saved)
        for (const [field, opts] of Object.entries(form.options)) {
          const all = new Map([...(saved.options[field] || []), ...opts].map((o) => [o.id, o]));
          form.options[field] = [...all.values()];
        }
      data.forms[family] = form;
    }
    if (pack.apercu) data.references[pack.apercu.id] = pack.apercu;
    data.records[key] = {
      family: pack.famille,
      state: pack.objet,
      detail: pack.fiche,
      links: pack.relations,
      medias: data.records[key]?.medias || {},
    };
  }
  function spatialDetail(record, data) {
    const fields = record.state.champs;
    const prepared = record.detail;
    const own = fields.geometry ?? fields.geom;
    const derived = ["rattachement", "référence"].includes(prepared?.origine);
    const hasPhysicalField = "geometry" in fields || "geom" in fields;
    const geometry = own ?? (derived || !hasPhysicalField ? prepared?.geometry : null);
    const result = {
      famille: record.family, srid: data.identite.srid ?? 3950, geometry, champs: prepared?.champs,
      origine: own ? "propre" : (derived || geometry ? prepared.origine : "aucune"),
      spatialNotice: !own && prepared?.spatialNotice,
      geometry_reperage: fields.geometry_reperage,
    };
    const pendingAxis = data.operations?.some(op => op.status !== "confirmee" &&
      op.family === "troncons" && op.id === fields.troncon_id && "geometry_reperage" in op.champs);
    if (!pendingAxis) result.reperage_metrique = prepared?.reperage_metrique;
    if (own || !["observations", "photos", "prestations"].includes(record.family)) return result;
    // Les cibles localisables du dossier sont déjà décrites par le formulaire préparé.
    const reference = data.forms[record.family]?.champs.find(field => fields[field.name] && (
      record.family === "photos" ? field.name === "observation_id" :
      record.family === "observations" ? field.parent_unique || EntityNavigation.ENTITY_CLASSES.includes(field.reference) :
      ["ah_stockage_id", "ah_ouvrage_id", "mobilier_id", "cheminement_id", "vegetation_id"].includes(field.name)
    ));
    const target = reference && data.records[entity(reference.reference, fields[reference.name])];
    if (target) {
      const parent = spatialDetail(target, data);
      result.geometry = parent.geometry;
      result.origine = parent.geometry ? "rattachement" : "aucune";
      result.spatialNotice = parent.spatialNotice;
    }
    return result;
  }
  function label(record) {
    return (
      ["libelle", "nom", "intitule", "designation"].map((k) => record.state.champs[k]).find(Boolean) ||
      record.detail?.libelle ||
      record.state.id
    );
  }
  function intent(data, family, old, fields, extra, media) {
    const rights = data.forms[family]?.droits;
    if (!rights?.[old ? "edition" : "creation"])
      throw new Error("Cette opération ne figure pas dans la préparation.");
    const id = old?.id || extra.creation_id,
      key = entity(family, id),
      prior = data.records[key];
    if ((old && old.revision !== prior?.state.revision) || (!old && prior))
      throw new Error("La fiche locale a changé.");
    const op = {
      op: crypto.randomUUID(),
      entity: key,
      family,
      id,
      action: media ? "media" : old ? "update" : "create",
      base: old?.revision || null,
      champs: fields,
      extra,
      media,
      status: "attente",
      deps: [],
    };
    op.references = {};
    function reference(field, target, identifier, form = data.forms[family], option = field) {
      if (!identifier) return;
      const revision =
        data.records[entity(target, identifier)]?.state.revision ||
        form?.options[option]?.find((x) => x.id === identifier)?.revision;
      if (!revision) throw new Error("Préparez de nouveau le rattachement avant la saisie.");
      (op.references[field] ||= {})[identifier] = revision;
    }
    for (const field of data.forms[family].champs)
      if (field.reference) reference(field.name, field.reference, fields[field.name]);
    if (extra.repere)
      reference(
        "repere.riviere_id",
        "cours_eau",
        extra.repere.riviere_id,
        data.forms.digues_reperes,
        "riviere_id",
      );
    for (const link of extra.liens || [])
      if (link.action === "ajouter") reference("lien_" + link.champ, null, link.cible);
    const ids = new Set();
    const walk = (v) => {
      if (typeof v === "string") ids.add(v);
      else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    walk(fields);
    walk(extra);
    walk(op.references);
    for (const previous of data.operations) {
      if (
        op.base === localRevision(previous.op) ||
        ids.has(localRevision(previous.op)) ||
        (previous.action === "create" && ids.has(previous.id))
      )
        op.deps.push(previous.op);
    }
    const state = {
      id,
      revision: localRevision(op.op),
      champs: { ...old?.champs, ...fields },
      objets_lies: [...(old?.objets_lies || [])],
    };
    for (const change of extra.liens || []) {
      if (change.action === "retirer")
        state.objets_lies = state.objets_lies.filter((l) => l.id !== change.id);
      else state.objets_lies.push({ ...change, revision: state.revision });
    }
    const record = { ...prior, family, state, medias: { ...prior?.medias } };
    if (record.detail?.reperage_metrique && ["geometry", "geom", "troncon_id"].some(key => key in fields))
      record.detail = {...record.detail, reperage_metrique:null};
    if (family === "troncons" && "geometry_reperage" in fields) {
      for (const child of Object.values(data.records)) {
        if (child.state.champs.troncon_id === id && child.detail?.reperage_metrique)
          child.detail = {...child.detail, reperage_metrique:null};
      }
    }
    if (["rattachement","référence"].includes(record.detail?.origine) &&
        Object.keys(fields).some(k => old?.champs[k] !== fields[k] &&
          (data.forms[family].champs.some(f => f.name === k && f.parent_unique) ||
           ["observation_id","desordre_id","riviere_id","cours_eau_id","debut_fraction","fin_fraction"].includes(k))))
      record.detail = {...record.detail, geometry:null, spatialNotice:"Localisation à préparer pour le nouveau rattachement ou la nouvelle référence."};
    if (media) record.medias[media.slot] = media;
    data.records[key] = record;
    data.operations.push(op);
    return state;
  }
  function adapter(vault, getData) {
    const api = GemapiEditing;
    async function read(url) {
      const u = new URL(url, location.origin),
        parts = u.pathname.split("/");
      const data = await vault.read();
      if (parts[3] === "reference" && parts[5] === "apercu" && data.references[parts[4]])
        return data.references[parts[4]];
      if (parts[4] !== "options") throw new Error("Préparez la référence en ligne avant de partir.");
      const family = parts[3],
        field = parts[5],
        form = data.forms[family],
        target = form?.champs.find((f) => f.name === field)?.reference;
      const choices = new Map((form?.options[field] || []).map((o) => [o.id, o.label]));
      for (const record of Object.values(data.records))
        if (target && record.family === target) choices.set(record.state.id, label(record));
      const id = u.searchParams.get("id"),
        q = (u.searchParams.get("q") || "").toLocaleLowerCase(),
        start = Number(u.searchParams.get("offset") || 0);
      const rows = [...choices].filter(
        ([value, name]) => (!id || id === value) && String(name).toLocaleLowerCase().includes(q),
      );
      return {
        items: rows.slice(start, start + 50).map(([id, label]) => ({ id, label })),
        suite: rows.length > start + 50 ? start + 50 : null,
      };
    }
    return {
      ...api,
      local: true,
      send: read,
      owner: () => getData().identite.proprietaire,
      get capabilities() {
        return new Map(
          Object.entries(getData().forms).map(([k, f]) => [k, { ...f.droits, suppression: false }]),
        );
      },
      attachOptions: (input, url, live, error) => api.attachOptions(input, url, live, error, read),
      async loadForm(key, id) {
        const data = await vault.read(),
          form = data.forms[key],
          record = data.records[entity(key, id)];
        if (!form || (id && !record)) throw new Error("Cette fiche ne fait pas partie du dossier préparé.");
        let champs = form.champs;
        // Les dossiers v0.8 préparés avant FORMULAIRES-02 contiennent déjà les tables référencées.
        if (["desordres","observations","prestations","vegetation","mobilier","cheminements"].includes(key)
            && !champs.some(field => field.parent_unique)) {
          champs = champs.map(field => EntityNavigation.ENTITY_CLASSES.includes(field.reference)
            ? {...field, parent_unique:true} : field);
        }
        return { champs, objet: record?.state, srid: data.identite.srid ?? 3950 };
      },
      mutation: (key, old, changes, extra) => vault.update((d) => intent(d, key, old, changes, extra)),
      async upload(key, state, slot, file) {
        if (file.size > 16 * 1024 * 1024 || !["image/jpeg", "image/webp", "image/png"].includes(file.type))
          throw new Error("Original JPEG, PNG ou WebP de 16 Mio au plus attendu.");
        const meta = { ref: crypto.randomUUID(), nom: file.name, type: file.type, slot };
        return vault.update((d) => intent(d, key, state, {}, {}, meta), [{ id: meta.ref, blob: file }]);
      },
    };
  }
  async function synchronize(vault, api = GemapiEditing) {
    const capture = api.context();
    if (!capture) throw new Error("Reconnectez-vous à PostgreSQL pour synchroniser.");
    const data = await vault.read(),
      expected = data.identite;
    function same() {
      if (capture !== api.context()) throw new Error("La session a changé.");
    }
    return OfflineOperations.coordinateReplay(
      navigator.locks,
      "gemapi-replay:" + expected.proprietaire,
      async () => {
        same();
        checkOwner(expected, await api.send("/api/terrain/identite"));
        const capabilities = await api.send("/api/edition/capacites");
        for (const item of data.operations) {
          same();
          if (item.status !== "attente") continue;
          const claim = await vault.update((d) => {
            const op = d.operations.find((x) => x.op === item.op);
            if (
              op.status !== "attente" ||
              op.deps.some((id) => d.operations.find((x) => x.op === id)?.status !== "confirmee")
            )
              return null;
            let revision = op.base;
            if (revision?.startsWith("local:"))
              revision = d.operations.find((x) => localRevision(x.op) === op.base)?.receipt?.revision;
            if (op.base && !revision) throw new Error("La confirmation de l’opération précédente manque.");
            const references = structuredClone(op.references || {});
            for (const proofs of Object.values(references))
              for (const [k, v] of Object.entries(proofs)) {
                if (v.startsWith("local:")) {
                  proofs[k] = d.operations.find((x) => localRevision(x.op) === v)?.receipt?.revision;
                  if (!proofs[k]) throw new Error("Confirmation du rattachement manquante.");
                }
              }
            op.status = "envoi";
            return { revision, op, references };
          });
          if (!claim) continue;
          const { op, revision } = claim,
            headers = { "X-Gemapi-Terrain": expected.proprietaire };
          if (revision) headers["If-Match"] = '"' + revision + '"';
          try {
            const rights = capabilities[op.family];
            if (!rights?.[op.action === "create" ? "creation" : "edition"])
              throw Object.assign(
                new Error("Les droits actuels du compte ne permettent pas cette écriture."),
                { status: 403 },
              );
            let response;
            if (op.media) {
              const file = await vault.file(op.media);
              headers["X-Content-Sha256"] = Array.from(
                new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())),
                (n) => n.toString(16).padStart(2, "0"),
              ).join("");
              headers["Content-Type"] = file.type;
              same();
              response = await api.send("/api/edition/" + op.entity + "/medias/" + op.media.slot, {
                method: "PUT",
                body: file,
                headers,
              });
            } else {
              same();
              response = await api.send(rights.path + (op.action === "create" ? "" : "/" + op.id), {
                method: op.action === "create" ? "POST" : "PUT",
                headers,
                json: { champs: op.champs, ...op.extra, references: claim.references },
              });
            }
            same();
            if (response.id !== op.id || !/^[a-f0-9]{64}$/.test(response.revision))
              throw new Error("Confirmation incomplète.");
            await vault.update((d) => {
              const current = d.operations.find((x) => x.op === op.op);
              current.status = "confirmee";
              current.receipt = { id: response.id, revision: response.revision };
              const record = d.records[op.entity];
              if (record.state.revision === localRevision(op.op)) record.state = response;
            });
          } catch (error) {
            const definite = [400, 401, 403, 404, 409, 413, 415, 422, 428].includes(error.status);
            await vault.update((d) => {
              const current = d.operations.find((x) => x.op === op.op);
              current.status = definite ? "refusee" : "a_verifier";
              current.message = error.message;
              current.http = error.status || null;
            });
            if (!definite || error.status === 401) throw error;
          }
        }
      },
      { wait: true },
    );
  }
  window.FieldOperations = { initial, checkOwner, install, spatialDetail, label, adapter, synchronize };
})();
