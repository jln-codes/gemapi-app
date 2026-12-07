/* Adaptation au registre 901 du cycle préparation, intention, revendication et confirmation. */
(() => {
  "use strict";
  const entity = (family, id) => family + "/" + id;
  const localRevision = (id) => "local:" + id;
  function initial(identite) {
    return { format: 1, identite, forms: {}, records: {}, references: {}, operations: [], drafts: {} };
  }
  const compatible = data => data.identite?.version_modele === 901 && Number.isInteger(data.identite.srid);

  // Les dossiers antérieurs à CRS-01 étaient tous en CC50.
  const storedSrid = identity => identity.srid ?? (identity.version_modele === 901 ? null : 3950);

  function checkOwner(expected, actual) {
    if (
      !actual ||
      expected.version_modele !== 901 || actual.version_modele !== 901 ||
      !Number.isInteger(expected.srid) || expected.srid !== actual.srid ||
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
    const own = fields.geometry ?? fields.geom ?? fields.geom_reference;
    const derived = ["rattachement", "référence"].includes(prepared?.origine);
    const hasPhysicalField = "geometry" in fields || "geom" in fields || "geom_reference" in fields;
    const geometry = own ?? (derived || !hasPhysicalField ? prepared?.geometry : null);
    const result = {
      famille: record.family, srid: storedSrid(data.identite), geometry, champs: prepared?.champs,
      origine: own ? (record.state.origine_mesures === "Patrimoine de rattachement" ? "rattachement" : "propre")
        : (derived || geometry ? prepared.origine : "aucune"),
      spatialNotice: !own && prepared?.spatialNotice,
    };
    if (!compatible(data) && fields.geometry_reperage)
      result.geometry_reperage = fields.geometry_reperage;
    const pendingAxis = data.operations?.some(op => op.status !== "confirmee" &&
      op.family === "digues" && op.id === fields.digue_id && "geom" in op.champs);
    if (!pendingAxis) result.reperage_metrique = prepared?.reperage_metrique;
    if (own || !["observations", "photos"].includes(record.family)) return result;
    // Les cibles localisables du dossier sont déjà décrites par le formulaire préparé.
    const reference = data.forms[record.family]?.champs.find(field => fields[field.name] && (
      record.family === "photos" ? field.name === "observation_id" :
      field.parent_unique || EntityNavigation.ENTITY_CLASSES.includes(field.reference)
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
    if (!compatible(data))
      throw new Error("Ce dossier antérieur reste consultable. Conservez ses saisies pour rapprochement.");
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
      recu: !media,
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
      ...old, id, revision: localRevision(op.op), champs: { ...old?.champs, ...fields },
    };
    const record = { ...prior, family, state, medias: { ...prior?.medias } };
    if (family === "prestations" && !media) {
      const targets = data.forms[family].champs.filter(field => field.parent_unique);
      const changed = targets.some(field => old?.champs[field.name] !== state.champs[field.name]);
      if (extra.capture_parent || (changed && old?.origine_mesures === "Patrimoine de rattachement" && !fields.geom)) {
        const support = targets.find(field => state.champs[field.name]);
        const target = support && data.records[entity(support.reference, state.champs[support.name])];
        // Mémoriser ce qui est connu maintenant. Les éditions locales ultérieures
        // du parent laissent le cliché et l'intention de capture indépendants.
        state.champs.geom = target ? spatialDetail(target, data).geometry : null;
        state.origine_mesures = "Patrimoine de rattachement";
        state.capture_le = null;
        record.detail = {...record.detail, geometry:state.champs.geom,
          origine:state.champs.geom ? "rattachement" : "aucune",
          spatialNotice:state.champs.geom ? null : "La capture sera disponible après confirmation du serveur."};
      } else if (fields.geom) {
        state.origine_mesures = "Prestation";
        state.capture_le = null;
      }
    }
    if (record.detail?.reperage_metrique && ["geometry", "geom", "geom_reference", "digue_id"].some(key => key in fields))
      record.detail = {...record.detail, reperage_metrique:null};
    if (family === "digues" && "geom" in fields) {
      for (const child of Object.values(data.records)) {
        if (child.state.champs.digue_id === id && child.detail?.reperage_metrique)
          child.detail = {...child.detail, reperage_metrique:null};
      }
    }
    if (["observations","photos"].includes(family) && record.detail?.origine === "rattachement" &&
        data.forms[family].champs.some(f => (f.parent_unique || f.name === "observation_id") &&
          f.name in fields && old?.champs[f.name] !== fields[f.name]))
      record.detail = {...record.detail, geometry:null, spatialNotice:"Localisation à préparer pour le nouveau rattachement."};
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
          Object.entries(getData().forms).map(([k, f]) => [k, compatible(getData())
            ? { ...f.droits, suppression: false }
            : { ...f.droits, edition: false, creation: false, suppression: false }]),
        );
      },
      attachOptions: (input, url, live, error) => api.attachOptions(input, url, live, error, read),
      async loadForm(key, id) {
        const data = await vault.read(),
          form = data.forms[key],
          record = data.records[entity(key, id)];
        if (!form || (id && !record)) throw new Error("Cette fiche ne fait pas partie du dossier préparé.");
        const champs = form.champs;
        return { champs, objet: record?.state, srid: storedSrid(data.identite) };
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
    if (!compatible(data)) throw new Error("Le modèle du dossier a changé. Conservez les intentions pour rapprochement.");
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
          const replayable = op => op.status === "attente" ||
            (op.recu === true && ["envoi", "a_verifier"].includes(op.status));
          if (!replayable(item)) continue;
          const claim = await vault.update((d) => {
            const op = d.operations.find((x) => x.op === item.op);
            if (
              !replayable(op) ||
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
              headers["Operation-Id"] = op.op;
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
  window.FieldOperations = { compatible, initial, checkOwner, install, spatialDetail, label, adapter, synchronize };
})();
