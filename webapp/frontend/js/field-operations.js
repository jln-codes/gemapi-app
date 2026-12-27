/* Adaptation au registre du cycle préparation, intention, revendication et confirmation. */
(() => {
  "use strict";
  const entity = (family, id) => family + "/" + id;
  const localRevision = (id) => "local:" + id;
  const includesEntity = (op,key) => op.entity === key || op.membres?.includes(key);
  const MODEL_VERSION = 911;
  function initial(identite) {
    return { format: 1, identite, forms: {}, records: {}, operations: [], drafts: {} };
  }
  const compatible = data => data.identite?.version_modele === MODEL_VERSION && Number.isInteger(data.identite.srid);

  function checkOwner(expected, actual) {
    if (
      !actual ||
      expected.version_modele !== MODEL_VERSION || actual.version_modele !== MODEL_VERSION ||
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
    if (data.operations.some((o) => includesEntity(o,key) && o.status !== "confirmee"))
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
    if (pack.objet.photos) {
      for (const old of children(data, pack.famille, pack.objet.id)) {
        const child = entity("photos", old.id);
        if (data.operations.some(o => includesEntity(o,child) && o.status !== "confirmee") || data.drafts[child])
          throw new Error("Une photographie comporte une saisie locale.");
        // Une fiche détachée ailleurs reste consultable hors ligne, hors de l’album actualisé.
        data.records[child].detached = true;
      }
    }
    for (const photo of pack.objet.photos || []) {
      const child = entity("photos", photo.id);
      if (data.operations.some(o => includesEntity(o,child) && o.status !== "confirmee") || data.drafts[child])
        throw new Error("Une photographie comporte une saisie locale.");
      data.records[child] = {family:"photos", state:photo, medias:{}};
    }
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
    const derived = prepared?.origine === "rattachement" || record.state.mode_geometrique === "PARENT" || record.state.mode_geometrique === "ASSOCIATIONS";
    const hasPhysicalField = "geometry" in fields || "geom" in fields || "geom_reference" in fields;
    const geometry = own ?? (derived || !hasPhysicalField ? (record.state.geometry_effective ?? prepared?.geometry) : null);
    const result = {
      famille: record.family, srid: data.identite.srid, geometry, champs: prepared?.champs,
      origine: own ? "propre" : (record.state.mode_geometrique === "ASSOCIATIONS" ? "associée"
        : (derived || geometry ? "rattachement" : "aucune")),
      spatialNotice: !own && prepared?.spatialNotice,
      ...(["observations", "desordres", "prestations"].includes(record.family) ? {geometry_propre:own ?? null} : {}),
    };
    const pendingAxis = data.operations?.some(op => op.status !== "confirmee" &&
      op.family === "digues" && op.id === fields.digue_id && "geom" in op.champs);
    if (!pendingAxis) result.reperage_metrique = prepared?.reperage_metrique;
    if (record.state.mode_geometrique === "ASSOCIATIONS") {
      const links = record.state.associations?.liens?.filter(link=>link.contribue_emprise);
      const sources = links?.map(link=>data.records[entity(link.famille,link.objet)]);
      const changed = record.state.associations?.pending || sources?.some(source=>source &&
        (source.state.revision.startsWith("local:") || (source.family === "desordres" && !source.state.champs.geometry &&
          Object.entries(data.pointer?.manifest.parents.desordres || {}).some(([fk,parent])=>
            data.records[entity(parent,source.state.champs[fk])]?.state.revision.startsWith("local:")))));
      if (changed) {
        const shapes = sources?.map(source=>source && !source.removed ? spatialDetail(source,data).geometry : null);
        result.geometry = shapes?.length && shapes.every(Boolean) ?
          (shapes.length === 1 ? shapes[0] : {type:"GeometryCollection",geometries:shapes}) : null;
        result.spatialNotice = "Représentation locale des contributions. L’emprise et les mesures seront confirmées par PostgreSQL.";
      }
      return result;
    }
    if (own || !["observations", "photos", "desordres", "prestations"].includes(record.family)) return result;
    // Les cibles localisables du dossier sont déjà décrites par le formulaire préparé.
    const reference = data.forms[record.family]?.champs.find(field => fields[field.name] && (
      record.family === "photos" ? ["observation_id", "prestation_id"].includes(field.name) :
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
    const {id, champs} = record.state;
    if (!champs.designation?.trim()) {
      if (record.family === "ah_sections") return "Section " + id.slice(0, 8);
      if (record.family === "troncons_virtuels" && champs.debut_m != null && champs.fin_m != null)
        return [champs.debut_m, champs.fin_m].map(value=>new Intl.NumberFormat("fr-FR",{maximumFractionDigits:0}).format(value)).join(" – ") + " m";
    }
    return (
      ["designation", "nom", "libelle", "intitule"].map((k) => record.state.champs[k]).find(Boolean) ||
      record.detail?.libelle ||
      record.state.id
    );
  }
  function children(data, family, id) {
    const link = family === "prestations" ? "prestation_id" : "observation_id";
    const parent = data.records[entity(family,id)]?.state.champs;
    const date = photo => photo.champs.date_photo || parent?.date_observation || parent?.date_fin || "";
    return Object.values(data.records)
      .filter(r => r.family === "photos" && !r.removed && !r.detached && r.state.champs[link] === id)
      .map(r => r.state).sort((a,b) => date(b).localeCompare(date(a)) || a.id.localeCompare(b.id));
  }
  function divisionRows(data,digue) {
    const id = digue.state.id;
    const complete = new Map((digue.state.decoupage?.troncons || []).map(row=>[row.id,row]));
    for (const row of Object.values(data.records)) {
      if (row.family !== "troncons_virtuels" || row.state.champs.digue_id !== id) continue;
      if (row.removed) complete.delete(row.state.id);
      else complete.set(row.state.id,{id:row.state.id,...row.state.champs,revision:row.state.revision});
    }
    return [...complete.values()].sort((a,b)=>a.debut_m-b.debut_m || a.id.localeCompare(b.id));
  }
  function sourceProofs(data, family, id, proofs, refreshLocal=false) {
    const key = entity(family,id), record = data.records[key];
    if (!record || record.removed) {
      if (!proofs[key]) throw new Error("Préparez la source avant de modifier la composition.");
      return;
    }
    const state = record.state;
    if (!proofs[key] || (refreshLocal && state.revision.startsWith("local:"))) proofs[key] = state.revision;
    if (family === "desordres" && !state.champs.geometry) {
      for (const [fk,parent] of Object.entries(data.pointer.manifest.parents.desordres))
        if (state.champs[fk]) sourceProofs(data,parent,state.champs[fk],proofs,refreshLocal);
    }
  }
  function compositionIntent(data, old, merged, change) {
    change = {ajouts:[],retraits:[],roles:{}, ...change};
    if (old && !old.associations)
      throw new Error("Actualisez la collection d’associations avant de la modifier.");
    const initial = old?.associations?.liens || [];
    if (change.revision !== old?.associations?.revision) throw new Error("La collection locale a changé.");
    const prepared = old && data.records[entity("prestations",old.id)]?.state.associations;
    const proofs = {...(prepared?.revision === old?.associations?.revision ? prepared?.sources : {}),
      ...old?.associations?.sources, ...change.preuves};
    for (const [fk,family] of Object.entries(data.pointer.manifest.parents.prestations))
      if (merged[fk]) sourceProofs(data,family,merged[fk],proofs);
    for (const link of [...initial,...change.ajouts]) sourceProofs(data,link.famille,link.objet,proofs);
    const links = initial.filter(link=>!change.retraits.includes(link.id)).map(link=>({...link,
      contribue_emprise:change.roles[link.id] ?? link.contribue_emprise})).concat(change.ajouts);
    const active = links.some(link=>link.contribue_emprise);
    if (change.origine === "PARENT" && active) throw new Error("Rendez les liens contributeurs informatifs avant de confirmer.");
    if (change.origine === "ASSOCIATIONS" && !active) throw new Error("Une prestation associative exige un contributeur.");
    return {...change, ajouts:change.ajouts.map(link=>({...link,id:link.id || crypto.randomUUID()})), preuves:proofs};
  }
  function intent(data, family, old, fields, extra, media, remove = false) {
    if (!compatible(data))
      throw new Error("Ce dossier antérieur reste consultable. Conservez ses saisies pour rapprochement.");
    const rights = data.forms[family]?.droits;
    if (!rights?.[remove ? "suppression" : old ? "edition" : "creation"])
      throw new Error("Cette opération ne figure pas dans la préparation.");
    const id = old?.id || extra.creation_id,
      key = entity(family, id),
      prior = data.records[key];
    if (prior?.removed || (old && old.revision !== prior?.state.revision) || (!old && prior))
      throw new Error("La fiche locale a changé.");
    const merged = {...old?.champs, ...fields};
    if (extra.composition) extra = {...extra,composition:compositionIntent(data,old,merged,extra.composition)};
    if (!remove && !media) {
      const start = data.forms[family].champs.find(field => field.name === "date_debut");
      if (start?.required && !merged.date_debut) throw new Error("La date de début est obligatoire.");
      if (start?.required && merged.date_fin && merged.date_fin < merged.date_debut)
        throw new Error("La date de fin doit être supérieure ou égale à la date de début.");
      if (family === "observations" && merged.desordre_id) {
        if (merged.geometry) throw new Error("Retirez explicitement la géométrie propre avant de rattacher cette observation à un désordre.");
        const parent = data.records[entity("desordres", merged.desordre_id)]?.state.champs;
        if (parent?.date_debut && merged.date_observation < parent.date_debut)
          throw new Error("Une observation ne peut pas précéder le début de son désordre.");
      }
    }
    const op = {
      op: crypto.randomUUID(),
      entity: key,
      family,
      id,
      recu: true,
      action: remove ? "delete" : media ? "media" : old ? "update" : "create",
      base: old?.revision || null,
      initial: old?.champs || null,
      champs: fields,
      extra: {contexte:"terrain", ...extra},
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
    if (extra.source_geometrique) {
      const sourceDependencies = (family,id) => {
        const source = data.records[entity(family,id)];
        if (!source) return;
        const state = source.state;
        walk(state.revision);
        if (state.mode_geometrique === "ASSOCIATIONS") {
          for (const link of state.associations?.liens || [])
            if (link.contribue_emprise) sourceDependencies(link.famille,link.objet);
        } else if (["desordres","observations","prestations"].includes(family) && !(state.champs.geom || state.champs.geometry)) {
          for (const [fk,parent] of Object.entries(data.pointer?.manifest.parents[family] || {}))
            if (state.champs[fk]) sourceDependencies(parent,state.champs[fk]);
        }
      };
      sourceDependencies(extra.source_geometrique.famille,extra.source_geometrique.id);
    }
    for (const previous of data.operations) {
      if (
        op.base === localRevision(previous.op) ||
        ids.has(localRevision(previous.op)) ||
        (previous.action === "create" && (ids.has(previous.id) || previous.membres?.some(key=>ids.has(key.split("/")[1]))))
      )
        op.deps.push(previous.op);
    }
    const state = {
      ...old, id, revision: localRevision(op.op), champs: { ...old?.champs, ...fields },
    };
    if (!old && op.extra.contexte === "terrain" && data.forms[family].champs.some(f=>f.name==="valid"))
      state.champs.valid = false;
    const record = { ...prior, family, state, medias: { ...prior?.medias } };
    if (family === "prestations" && !media) {
      const targets = data.forms[family].champs.filter(field => field.parent_unique);
      const changed = targets.some(field => old?.champs[field.name] !== state.champs[field.name]);
      if (extra.composition) {
        const change = extra.composition;
        state.mode_geometrique = change.origine;
        if (change.origine !== "PROPRE") {
          state.champs.geom = null;
          state.origine_mesures = state.capture_le = null;
          state.geometry_effective = null;
          record.detail = {...record.detail,geometry:null,origine:change.origine === "PARENT" ? "rattachement" : "associée"};
        }
        const links = (old?.associations?.liens || []).filter(link=>!change.retraits.includes(link.id))
          .map(link=>({...link,contribue_emprise:change.roles[link.id] ?? link.contribue_emprise})).concat(change.ajouts);
        state.associations = {revision:localRevision(op.op),liens:links,sources:change.preuves,pending:true};
        state.objets = links.map(link=>({...old?.objets?.find(row=>row.id === link.id),...link}));
        delete state.mesures;
      } else if (extra.heriter_parent || (changed && old?.mode_geometrique === "PARENT" && !fields.geom)) {
        state.champs.geom = null;
        state.mode_geometrique = "PARENT";
        state.origine_mesures = null;
        state.capture_le = null;
        record.detail = {...record.detail, geometry:null, origine:"rattachement"};
      } else if (fields.geom) {
        state.mode_geometrique = "PROPRE";
      }
      if (fields.geom) { state.origine_mesures = "Prestation"; state.capture_le = null; }
      if (!old && !state.associations) state.associations = {revision:localRevision(op.op),liens:[],sources:{},pending:true};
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
    if (remove) record.removed = true;
    if (family === "photos" && ("prestation_id" in fields || "observation_id" in fields)) record.detached = false;
    if (media) {
      record.medias[media.slot] = media;
      record.absents = [];
      state.reference_fichier = true;
    }
    delete state.photos; // Recalculé depuis les fiches du dossier au prochain affichage.
    data.records[key] = record;
    data.operations.push(op);
    return state;
  }
  function compositeIntent(data,family,changes,extra) {
    // Réutiliser la construction des intentions pour les projections et preuves
    // de référence, puis regrouper les créations dans une seule commande.
    const context = extra.contexte ?? "terrain";
    const state = intent(data,family,null,changes,structuredClone({...extra,contexte:context}));
    const root = data.operations.at(-1);
    root.membres = [];
    let photoParent = family, photoParentId = state.id;
    function child(key,command,fk,parentId) {
      const row = intent(data,key,null,{...command.champs,[fk]:parentId},
        {creation_id:command.creation_id,contexte:context});
      const op = data.operations.pop();
      root.membres.push(op.entity);
      row.revision = localRevision(root.op);
      delete op.references[fk];
      command.references = op.references;
      root.deps = [...new Set([...root.deps,...op.deps.filter(id=>id!==root.op)])];
    }
    const observation = root.extra.observation_initiale;
    if (observation) {
      const parent = Object.entries(data.pointer?.manifest?.parents?.observations ||
        data.forms.observations.droits.rattachements).find(([,target])=>target===family);
      if (!parent) throw new Error("Ce patrimoine ne porte pas de première observation.");
      child("observations",observation,parent[0],state.id);
      photoParent = "observations";
      photoParentId = observation.creation_id;
    }
    for (const photo of root.extra.photographies || [])
      child("photos",photo,photoParent === "observations" ? "observation_id" : "prestation_id",photoParentId);
    return state;
  }
  function adapter(vault, getData) {
    const api = GemapiEditing;
    async function read(url) {
      const u = new URL(url, location.origin),
        parts = u.pathname.split("/");
      const data = await vault.read();
      if (parts[4] === "candidats" && parts[3] === "prestations") {
        const family = parts[5], query = u.searchParams;
        const offset = Number(query.get("offset") || 0), search = (query.get("q") || "").toLocaleLowerCase();
        const rows = Object.values(data.records).filter(row => row.family === family && !row.removed &&
          label(row).toLocaleLowerCase().includes(search) &&
          (family === "desordres" || row.state.champs[query.get("principal")] === query.get("id")) &&
          (!(query.has("debut") || query.has("fin")) || (row.state.champs.date_debut
            ? (!query.has("debut") || row.state.champs.date_debut >= query.get("debut")) && (!query.has("fin") || row.state.champs.date_debut <= query.get("fin"))
            : query.get("sans_date") === "true")));
        return {items:rows.slice(offset,offset+50).map(row=>{const proofs = {};
          sourceProofs(data,family,row.state.id,proofs);
          const rattachement = Object.fromEntries(Object.keys(data.pointer.manifest.parents[family]).filter(k=>row.state.champs[k]).map(k=>[k,row.state.champs[k]]));
          return {famille:family,objet:row.state.id,designation:label(row),date_debut:row.state.champs.date_debut,rattachement,preuves:proofs};
        }),suite:rows.length>offset+50?offset+50:null};
      }
      if (parts[4] !== "options") throw new Error("Préparez la référence en ligne avant de partir.");
      const family = parts[3],
        field = parts[5],
        form = data.forms[family],
        target = form?.champs.find((f) => f.name === field)?.reference;
      const category = u.searchParams.get("categorie");
      const choices = new Map((form?.options[field] || []).filter(o => !category || o.categorie_id === category ||
        (field === "type_desordre_id" && o.id === "RefTypeDesordre:99")).map(o => [o.id, o.label]));
      for (const record of Object.values(data.records))
        if (!record.removed && target && record.family === target) choices.set(record.state.id, label(record));
      const id = u.searchParams.get("id"),
        q = (u.searchParams.get("q") || "").toLocaleLowerCase(),
        start = Number(u.searchParams.get("offset") || 0);
      const near = !id && u.searchParams.has("rayon_m") && FieldProximity.local(data,u.searchParams);
      const rows = [...choices].filter(([value, name]) =>
        (!id || id === value) && (value === q || String(name).toLocaleLowerCase().includes(q)))
        .map(([id,label]) => near ? {id,label,distance_m:near.distance(target,id)} : {id,label})
        .filter(row => !near || row.distance_m !== null);
      if (near) rows.sort((a,b)=>a.distance_m-b.distance_m || a.label.localeCompare(b.label,"fr") || a.id.localeCompare(b.id));
      return {items:rows.slice(start,start+50),suite:rows.length > start+50 ? start+50 : null,partiel:Boolean(near)};
    }
    function original(file, slot = "original") {
      if (!file.size || file.size > 16 * 1024 * 1024 || !["image/jpeg", "image/webp", "image/png"].includes(file.type))
        throw new Error("Original JPEG, PNG ou WebP de 16 Mio au plus attendu.");
      return { ref: crypto.randomUUID(), nom: file.name, type: file.type, slot };
    }
    return {
      ...api,
      local: true,
      saisie: "terrain",
      send: read,
      owner: () => getData().identite.proprietaire,
      get capabilities() {
        const data = getData();
        return new Map(
          Object.entries(data.forms).map(([k, f]) => [k, compatible(data)
            ? { ...f.droits, rattachements: data.pointer?.manifest?.parents?.[k] || f.droits.rattachements, suppression: k === "troncons_virtuels" && f.droits.suppression }
            : { ...f.droits, edition: false, creation: false, suppression: false }]),
        );
      },
      attachOptions: (input, url, live, error, _read, options) => api.attachOptions(input, url, live, error, read, options),
      async loadForm(key, id) {
        const data = await vault.read(),
          form = data.forms[key],
          record = data.records[entity(key, id)];
        if (!form || (id && !record)) throw new Error("Cette fiche ne fait pas partie du dossier préparé.");
        if (record && ["observations", "prestations"].includes(key))
          record.state.photos = children(data, key, id);
        if (record && ["desordres","observations","prestations"].includes(key) && record.state.mode_geometrique !== "ASSOCIATIONS")
          record.state.geometry_effective = spatialDetail(record,data).geometry;
        if (key === "prestations" && record?.state.associations?.sources && data.pointer) {
          const proofs = {...record.state.associations.sources};
          for (const link of record.state.associations.liens) sourceProofs(data,link.famille,link.objet,proofs,true);
          for (const [fk,family] of Object.entries(data.pointer.manifest.parents.prestations))
            if (record.state.champs[fk]) sourceProofs(data,family,record.state.champs[fk],proofs,true);
          record.state.associations.sources = proofs;
        }
        const digue = key === "digues" ? record : key === "troncons_virtuels" && record && data.records[entity("digues",record.state.champs.digue_id)];
        if (digue && data.pointer) {
          const digueId = digue.state.id;
          if (!digue.state.decoupage && !data.operations.some(op=>op.entity===entity("digues",digueId) && op.action==="create"))
            throw new Error("Actualisez la préparation complète du découpage de cette digue.");
          const segments = divisionRows(data,digue);
          const value = new TextEncoder().encode([...segments].sort((a,b)=>a.id.localeCompare(b.id)).map(row => row.revision).join(""));
          const hash = new Uint8Array(await crypto.subtle.digest("SHA-256",value));
          const pending = data.operations.findLast(op => op.family === "troncons_virtuels" && op.status !== "confirmee" &&
            data.records[op.entity]?.state.champs.digue_id === digueId);
          const length = digue.state.revision.startsWith("local:") ? FieldMap.axis(digue,data.identite.srid).longueur : digue.state.longueur_m;
          digue.state.decoupage = {
            revision:pending ? localRevision(pending.op) : Array.from(hash,b => b.toString(16).padStart(2,"0")).join(""),
            troncons:segments.map((row,i,all) => ({...row,fin_m:all[i+1]?.debut_m ?? length})),
          };
          digue.state.longueur_m = length;
          if (key === "troncons_virtuels") {
            record.state.division = {revision_trace:digue.state.revision,revision_troncons:digue.state.decoupage.revision};
            record.state.champs.fin_m = digue.state.decoupage.troncons.find(row=>row.id === id)?.fin_m;
          }
        }
        const champs = form.champs;
        const links = record?.state.associations?.liens || [];
        const objets = links.map(link=>{
          const target = data.records[entity(link.famille,link.objet)];
          return {...record.state.objets?.find(row=>row.id === link.id),...link,
            ...(target && {designation:label(target),rattachement:Object.fromEntries(Object.keys(data.pointer?.manifest.parents[link.famille] || {}).filter(k=>target.state.champs[k]).map(k=>[k,target.state.champs[k]]))})};
        });
        return { champs, objet: record?.state, objets, srid: data.identite.srid, terrain:true };
      },
      mutation: (key, old, changes, extra, draftId) =>
        vault.update((d) => intent(d, key, old, changes, extra), [], draftId),
      remove:(key,old,headers) => vault.update(d => intent(d,key,old,{}, {
        revision_trace:headers?.["If-Trace"], revision_troncons:headers?.["If-Troncons"],
      },null,true)),
      savePhoto(key,old,changes,extra,file,draftId) {
        const media = original(file);
        return vault.update(d => {
          const child = !old || Object.keys(changes).length ? intent(d,key,old,changes,extra) : old;
          return intent(d,key,child,{}, {contexte:extra.contexte ?? "terrain"},media);
        }, [{id:media.ref,blob:file}],draftId);
      },
      // Le parent, ses intentions filles et les octets sont écrits ensemble.
      saveBundle(family, old, changes, extra, photos, draftId) {
        const assets = [];
        if (!old && photos.length && !extra.photographies) {
          const link = family === "observations" ? "observation_id" : "prestation_id";
          extra = {...extra,photographies:photos.map(({row,fields,remove}) => {
            if (row.original || remove) throw new Error("Une création composite exige de nouvelles photographies.");
            const {[link]:parentId,...champs} = fields;
            return {creation_id:row.id,champs};
          })};
        }
        return vault.update(d => {
          const composite = !old && (extra.observation_initiale || extra.photographies?.length);
          const state = composite ? compositeIntent(d,family,changes,extra)
            : !old || Object.keys(changes).length || extra.heriter_parent || extra.composition
              ? intent(d, family, old, changes, extra) : old;
          if (d.records[entity(family, state.id)]?.state.revision !== state.revision)
            throw new Error("La fiche locale a changé.");
          const context = {contexte: extra.contexte ?? "terrain"};
          for (const {row, fields, remove} of photos) {
            let child = composite ? d.records[entity("photos",row.id)]?.state : row.original;
            if (remove) {
              intent(d, "photos", child, {}, context, null, true);
              continue;
            }
            if (!composite && Object.keys(fields).length) {
              child = intent(d, "photos", child, fields, child ? context : {...context,creation_id:row.id});
            }
            if (row.file) {
              const media = original(row.file);
              assets.push({id:media.ref, blob:row.file});
              intent(d, "photos", child, {}, context, media);
            }
          }
          return state;
        }, assets, draftId);
      },
      async upload(key, state, slot, file, contexte="terrain") {
        const meta = original(file, slot);
        return vault.update((d) => intent(d, key, state, {}, {contexte}, meta), [{ id: meta.ref, blob: file }]);
      },
    };
  }
  async function reconcileObservation(vault, opId, api, confirmChange) {
    const data = await vault.read();
    const old = data.operations.find(op=>op.op===opId);
    if (old?.family !== "observations" || old.status !== "refusee" || ![404,409,422].includes(old.http))
      throw new Error("Cette intention ne peut pas être rapprochée par reclassement.");
    const parents = data.pointer.manifest.parents.observations;
    const merged = {...old.initial,...old.champs};
    const [fk,family] = Object.entries(parents).find(([key])=>merged[key]) || [];
    if (!fk) throw new Error("Rattachement d’origine absent.");
    const context = api.context();
    const target = await api.send(`/api/terrain/reclassement/${family}/${merged[fk]}`,
      {headers:{"X-Gemapi-Terrain":data.identite.proprietaire}});
    if (target.id !== merged[fk] || parents[target.champ] !== target.famille)
      throw new Error("Destination de reclassement incohérente.");
    if (merged.urgence_id && merged.urgence_id !== "RefUrgence:99")
      throw new Error("Une urgence définie est incompatible avec une observation patrimoniale directe.");
    let current;
    if (old.action === "update") {
      current = (await api.loadForm("observations",old.id)).objet;
      if (current.champs[target.champ] !== target.id || Object.keys(old.champs).some(key=>
        !Object.hasOwn(parents,key) && JSON.stringify(current.champs[key]) !== JSON.stringify(old.initial?.[key])))
        throw new Error("La fiche a aussi changé. Examinez les valeurs avant toute correction.");
    } else if (old.action !== "create") throw new Error("Seules les saisies d’observations peuvent être rapprochées.");
    if (context !== api.context()) throw new Error("La session a changé.");
    if (!confirmChange(target)) return false;
    await vault.update(d=>{
      const previous = d.operations.find(op=>op.op===opId);
      if (previous.status !== "refusee") throw new Error("L’état de l’intention a changé.");
      const replacement = structuredClone(previous);
      replacement.op = crypto.randomUUID();
      replacement.status = "attente";
      delete replacement.http; delete replacement.message; delete replacement.emitted;
      if (current) { replacement.base = current.revision; replacement.initial = current.champs; }
      if (!current || Object.hasOwn(replacement.champs,fk)) {
        if (current) replacement.champs[fk] = null;
        else delete replacement.champs[fk];
        replacement.champs[target.champ] = target.id;
        delete replacement.references[fk];
        replacement.references[target.champ] = {[target.id]:target.revision};
      }
      const from = localRevision(previous.op), to = localRevision(replacement.op);
      // Les dépendances non émises n'ont jamais reçu de révision serveur.
      for (const op of d.operations.filter(item=>item.deps.includes(previous.op))) {
        if (op.status !== "attente") throw new Error("Une dépendance a déjà été émise.");
        op.deps = op.deps.map(id=>id===previous.op?replacement.op:id);
        if (op.base === from) op.base = to;
        for (const proofs of Object.values(op.references || {}))
          for (const id of Object.keys(proofs)) if (proofs[id] === from) proofs[id] = to;
      }
      const record = d.records[previous.entity];
      if (record.state.revision === from) record.state.revision = to;
      for (const key of previous.membres || [])
        if (d.records[key]?.state.revision === from) d.records[key].state.revision = to;
      record.state.champs[fk] = null;
      record.state.champs[target.champ] = target.id;
      previous.status = "remplacee";
      previous.remplacement = replacement.op;
      d.operations.splice(d.operations.indexOf(previous)+1,0,replacement);
    });
    return true;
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
            const receiptFor = (value,id) => {
              const receipt = d.operations.find(x=>localRevision(x.op)===value)?.receipt;
              return receipt?.id === id || !id ? receipt : receipt?.enfants?.[id];
            };
            let revision = op.base;
            if (revision?.startsWith("local:")) revision = receiptFor(revision,op.id)?.revision;
            if (op.base && !revision) throw new Error("La confirmation de l’opération précédente manque.");
            const references = structuredClone(op.references || {});
            const extra = structuredClone(op.extra || {});
            const resolve = (value, collection=false, id=null) => {
              if (!value?.startsWith("local:")) return value;
              const receipt = receiptFor(value,id);
              const result = collection ? receipt?.decoupage : receipt?.revision;
              if (!result) throw new Error("Confirmation d’une dépendance manquante.");
              return result;
            };
            const resolveReferences = refs => {
              for (const proofs of Object.values(refs || {}))
                for (const [k,v] of Object.entries(proofs)) proofs[k] = resolve(v,false,k);
            };
            resolveReferences(references);
            resolveReferences(extra.observation_initiale?.references);
            for (const photo of extra.photographies || []) resolveReferences(photo.references);
            if (extra.composition?.preuves)
              for (const [k,v] of Object.entries(extra.composition.preuves)) extra.composition.preuves[k] = resolve(v,false,k.split("/")[1]);
            if (extra.composition?.revision?.startsWith("local:")) {
              extra.composition.revision = d.operations.find(x=>localRevision(x.op)===extra.composition.revision)?.receipt?.associations;
              if (!extra.composition.revision) throw new Error("Confirmation de la collection manquante.");
            }
            for (const key of ["revision_trace","revision_troncons","revalider_decoupage"])
              if (extra[key]) extra[key] = resolve(extra[key],key!=="revision_trace");
            const ambiguous = op.status !== "attente" || op.emitted === true;
            op.emitted = true;
            op.status = "envoi";
            return { revision, op, references, extra, ambiguous };
          });
          if (!claim) continue;
          const { op, revision } = claim,
            headers = { "X-Gemapi-Terrain": expected.proprietaire, "Operation-Id":op.op };
          if (revision) headers["If-Match"] = '"' + revision + '"';
          try {
            const rights = capabilities[op.family];
            if (!rights?.[op.action === "delete" ? "suppression" : op.action === "create" ? "creation" : "edition"])
              throw Object.assign(
                new Error("Les droits actuels du compte ne permettent pas cette écriture."),
                { status: 403 },
              );
            let response;
            if (op.action === "delete") {
              same();
              if (claim.extra.revision_trace) {
                headers["If-Trace"] = claim.extra.revision_trace;
                headers["If-Troncons"] = claim.extra.revision_troncons;
              }
              response = await api.send("/api/edition/" + op.entity, {method:"DELETE", headers});
              if (!response.supprime) throw new Error("Retrait non confirmé.");
            } else if (op.media) {
              const file = await vault.file(op.media);
              headers["X-Content-Sha256"] = Array.from(
                new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())),
                (n) => n.toString(16).padStart(2, "0"),
              ).join("");
              headers["Content-Type"] = file.type;
              if (op.extra?.contexte) headers["X-Gemapi-Saisie"] = op.extra.contexte;
              same();
              const url = "/api/edition/" + op.entity + "/medias/" + op.media.slot;
              if (claim.ambiguous) {
                const query = new URLSearchParams({format:file.type,taille:String(file.size)});
                response = (await api.send(url+"/recu?"+query,{headers})).recu;
                same();
              }
              if (!response) response = await api.send(url, {
                method: "PUT",
                body: file,
                headers,
              });
            } else {
              same();
              response = await api.send(rights.path + (op.action === "create" ? "" : "/" + op.id), {
                method: op.action === "create" ? "POST" : "PUT",
                headers,
                json: { champs: op.champs, ...claim.extra, references: claim.references },
              });
            }
            same();
            if (response.id !== op.id || !/^[a-f0-9]{64}$/.test(response.revision))
              throw new Error("Confirmation incomplète.");
            for (const member of op.membres || []) {
              const id = member.split("/")[1], child = response.enfants?.[id];
              if (child?.id !== id || !/^[a-f0-9]{64}$/.test(child.revision))
                throw new Error("Confirmation composite incomplète.");
            }
            await vault.update((d) => {
              const current = d.operations.find((x) => x.op === op.op);
              current.status = "confirmee";
              current.receipt = { id: response.id, revision: response.revision,
                decoupage:response.digue?.decoupage?.revision || response.decoupage?.revision,
                associations:response.associations?.revision };
              const {enfants,...parent} = response;
              if (op.membres?.length) current.receipt.enfants = {};
              for (const member of op.membres || []) {
                const child = enfants[member.split("/")[1]];
                current.receipt.enfants[child.id] = {id:child.id,revision:child.revision};
                if (d.records[member].state.revision === localRevision(op.op)) d.records[member].state = child;
              }
              const record = d.records[op.entity];
              if (record.state.revision === localRevision(op.op)) {
                if (op.action === "delete") record.removed = true;
                else record.state = parent;
              }
            });
          } catch (error) {
            const definite = [400, 401, 403, 404, 409, 413, 415, 422, 428].includes(error.status);
            await vault.update((d) => {
              const current = d.operations.find((x) => x.op === op.op);
              current.status = definite && error.status !== 401 ? "refusee" : "a_verifier";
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
  window.FieldOperations = { compatible, initial, checkOwner, install, children, divisionRows, spatialDetail, label, adapter, synchronize, reconcileObservation };
})();
