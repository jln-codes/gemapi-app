/* Adaptation des fiches de la projection aux lectures de Carte. */
(() => {
  "use strict";
  const {label, spatialDetail} = FieldOperations;
  const absent = () => new Error("Donnée non préparée pour le hors ligne.");
  const link = record => ({famille:record.family, id:record.state.id, libelle:label(record)});

  // Paramétrage métrique dans le SCR de stockage, en conservant les sommets intermédiaires.
  function axis(record, srid) {
    const source = record?.state.champs.geom;
    const definition = EntityGeometryDraft.projectedCRS[srid];
    if (!definition || source?.type !== "LineString") throw absent();
    const points = source.coordinates.map(xy => proj4("EPSG:4326", definition, xy));
    const distances = [0];
    for (let i=1; i<points.length; i++) {
      const [x,y] = points[i-1];
      distances.push(distances[i-1] + Math.hypot(points[i][0]-x, points[i][1]-y));
    }
    const length = distances.at(-1);
    // La projection se fait dans le même SCR métrique que la segmentation.
    function nearest(coordinates) {
      if (!Number.isFinite(length) || length <= 0) throw absent();
      let position;
      try { position = proj4("EPSG:4326", definition, coordinates); }
      catch { return null; }
      if (!position.every(Number.isFinite)) return null;
      let best = null, ambiguous = false;
      for (let i=1; i<points.length; i++) {
        const a = points[i-1], b = points[i];
        const dx = b[0]-a[0], dy = b[1]-a[1];
        const squared = dx*dx + dy*dy;
        if (!squared) continue;
        const ratio = Math.max(0, Math.min(1, ((position[0]-a[0])*dx + (position[1]-a[1])*dy)/squared));
        const foot = [a[0]+ratio*dx, a[1]+ratio*dy];
        const distance = Math.hypot(position[0]-foot[0], position[1]-foot[1]);
        const metres = distances[i-1]+ratio*Math.sqrt(squared);
        if (!best || distance < best.distance-1e-8) {
          best = {distance, metres};
          ambiguous = false;
        } else if (Math.abs(distance-best.distance) <= 1e-8 && Math.abs(metres-best.metres) > 1e-6) {
          ambiguous = true;
        }
      }
      if (!best || ambiguous) return null;
      return {...best, coordinates:at(best.metres)};
    }
    function at(m) {
      if (!(length > 0 && m >= 0 && m <= length + 1e-6)) throw new Error("Distance hors de l’axe préparé.");
      if (m >= length) return source.coordinates.at(-1);
      const i = distances.findIndex(d => d > m);
      const ratio = (m-distances[i-1]) / (distances[i]-distances[i-1]);
      return proj4(definition,"EPSG:4326",points[i-1].map((x,j) => x + ratio*(points[i][j]-x)));
    }
    return {
      longueur: length, nearest,
      section(start,end) {
        return {type:"LineString",coordinates:[at(start),...source.coordinates.filter((_,i) =>
          distances[i] > start && distances[i] < end),at(end)]};
      },
      position(query) {
        const signature = record.state.revision;
        if (query.has("signature") && query.get("signature") !== signature)
          throw new Error("L’axe a changé. Relisez la digue.");
        const positions = [];
        for (const suffix of ["","_fin"]) if (query.has("distance"+suffix)) {
          const m = Number(query.get("distance"+suffix));
          positions.push({type:"Point",coordinates:at(query.get("origine"+suffix)==="fin" ? length-m : m)});
        }
        return {longueur:length, signature, digue_id:record.state.id, points:positions,source_geometry:source};
      },
    };
  }
  // Projection de consultation seulement : PostgreSQL valide la segmentation à l’écriture.
  function proposedDivision(rows, length, identifier, start) {
    const index = rows.findIndex(row => row.id === identifier);
    if (!Number.isFinite(length) || !Number.isFinite(start) || start < 0 || start >= length)
      throw new Error("La borne de début doit précéder la fin du tracé.");
    if ((!rows.length || index === 0) && start !== 0)
      throw new Error("Le premier tronçon commence à l’origine de la digue (0 m).");
    if (rows.some(row => row.id !== identifier && Math.abs(row.debut_m-start) <= 1e-6))
      throw new Error("Une borne existe déjà à cet emplacement.");
    if (index > 0 && (start <= rows[index-1].debut_m || (rows[index+1] && start >= rows[index+1].debut_m)))
      throw new Error("La nouvelle borne doit rester entre les bornes voisines.");
    const proposed = [...rows.filter(row => row.id !== identifier), {id:identifier, debut_m:start}]
      .sort((a,b) => a.debut_m-b.debut_m);
    return proposed.map((row,i) => ({...row, fin_m:proposed[i+1]?.debut_m ?? length}));
  }
  function create(data, store) {
    const rows = Object.values(data.records).filter(row => !row.removed && !row.detached);
    const parents = new Map(), children = new Map();
    const {manifest,catalogue} = data.pointer;
    for (const row of rows) {
      for (const [field, family] of Object.entries(manifest.parents[row.family])) {
        const parent = data.records[family+"/"+row.state.champs[field]];
        if (!parent || parent.removed) continue;
        parents.set(row,parent);
        if (!children.has(parent)) children.set(parent,[]);
        children.get(parent).push(row);
      }
    }
    for (const [parent, list] of children) {
      const fields = parent.state.champs;
      const date = row => row.state.champs.date_photo || fields.date_observation || fields.date_fin || "";
      list.sort((a,b) => a.family.localeCompare(b.family) ||
        (a.family === "photos" && date(b).localeCompare(date(a))) ||
        (a.family === "observations" && String(b.state.champs.date_observation || "").localeCompare(
          String(a.state.champs.date_observation || ""))) ||
        a.state.id.localeCompare(b.state.id));
    }
    function descendants(row) {
      return (children.get(row) || []).flatMap(child => [child, ...descendants(child)]);
    }
    // Projection de consultation seulement, limitée aux fiches du dossier.
    function followupJobs(root) {
      const below=new Set(descendants(root));
      const jobs=[];
      for (const job of rows) {
        if (job.family!=="prestations") continue;
        const links=job.state.associations?.liens || job.state.objets || [];
        const explicit=links.some(l=>l.famille===root.family && l.objet===root.state.id);
        if (!below.has(job) && !explicit) continue;
        const principal=parents.get(job);
        const targets=new Set(links.map(l=>data.records[l.famille+"/"+l.objet]).filter(t=>below.has(t)));
        const contexte={principal:principal && principal!==root ? link(principal) : null,
          cibles:Array.from(targets,link).sort((a,b)=>a.famille.localeCompare(b.famille) ||
            a.libelle.localeCompare(b.libelle,"fr") || a.id.localeCompare(b.id))};
        const detail=details(job);
        jobs.push({...link(job),liens:[principal===root ? "Enfant direct" :
          below.has(job) ? "Rattachement indirect" : "Association explicite"],
          suivi:{...detail.champs,contexte},photos:detail.photos});
      }
      return jobs;
    }
    function ancestry(row) {
      const path = [];
      while ((row = parents.get(row))) path.unshift(row);
      return path;
    }
    function hierarchy() {
      const slots = {ah:"amenagements_hydrauliques",ah_stockage:"zones_stockage",ah_ouvrage:"ouvrages",ah_sections:"sections"};
      const tree = {systemes:[],amenagements_hydrauliques:[],cours_eau:[],milieux_naturels:[]};
      const localisable = row => Boolean(row.state.champs.geometry || row.state.champs.geom || row.state.champs.geom_reference || row.detail?.geometry);
      function append(parent,row) {
        const node = {...link(row), digues:[], localisable:localisable(row)};
        if (row.family === "troncons_virtuels" && parents.has(row)) {
          const {champs} = details(row);
          Object.assign(node,{debut_m:champs.debut_m,fin_m:champs.fin_m});
          node.libelle = label({...row,state:{...row.state,champs}});
        }
        if (["systemes","ah"].includes(row.family)) node.localisable = node.localisable || (children.get(row) || []).some(localisable);
        (parent[slots[row.family] || row.family] ||= []).push(node);
        for (const child of children.get(row) || []) append(node,child);
      }
      const followedRivers = new Set(rows.filter(row => ["digues","ah","prestations"].includes(row.family))
        .map(row=>row.state.champs.cours_eau_id).filter(Boolean));
      for (const row of rows) if (!parents.has(row) && !Object.keys(manifest.parents[row.family]).length &&
          (row.family !== "cours_eau" || followedRivers.has(row.state.id))) append(tree,row);
      return tree;
    }
    function details(row) {
      const view = spatialDetail(row,data);
      const champs = {...row.state.champs};
      if (row.family === "digues") champs.longueur_m = axis(row,data.identite.srid).longueur;
      if (row.family === "prestations") {
        champs.mode_geometrique = row.state.mode_geometrique;
        champs.origine_mesures = row.state.origine_mesures;
        champs.capture_le = row.state.capture_le;
      }
      if (row.family === "troncons_virtuels" && parents.has(row)) {
        const segments = FieldOperations.divisionRows(data,parents.get(row));
        const next = segments.map(r=>+r.debut_m).find(start=>start>+champs.debut_m);
        const trace = axis(parents.get(row),data.identite.srid);
        champs.fin_m = next ?? trace.longueur;
        if (+champs.debut_m < +champs.fin_m && +champs.fin_m <= trace.longueur)
          view.geometry = trace.section(+champs.debut_m,+champs.fin_m);
        view.origine = "calculée";
      }
      for (const f of data.forms[row.family].champs) {
        if (f.types) delete champs[f.name];
        if (!f.reference || !champs[f.name]) continue;
        const ref = data.records[f.reference+"/"+champs[f.name]];
        const text = ref ? label(ref) : data.forms[row.family].options[f.name]?.find(o => o.id === champs[f.name])?.label;
        if (text) champs[f.name.replace(/_id$/,"")] = text;
      }
      if (row.family === "desordres") {
        const latest = (children.get(row) || []).find(r => r.family === "observations");
        const observation = latest?.state.champs;
        const urgence = observation && data.forms.observations.options.urgence_id?.find(
          item => item.id === observation.urgence_id)?.label;
        champs.urgence_recente = latest ? urgence || "Non renseignée" : "Sans observation";
        view.derniere_observation = latest ? {id:latest.state.id,urgence,
          date_observation:observation.date_observation,designation:observation.designation} : null;
        champs.derniere_observation_id = latest?.state.id;
        champs.dernier_niveau_urgence_id = latest?.state.champs.urgence_id;
      }
      if (["observations","prestations"].includes(row.family))
        view.photos = (children.get(row) || []).filter(child => child.family === "photos").map(details);
      if (data.pointer.scope?.historique === false) view.historique_partiel = true;
      return {...view,...link(row),libelle:row.family === "troncons_virtuels" ? label({...row,state:{...row.state,champs}}) : label(row),champs,localisable:!!view.geometry || children.has(row),
        parent:parents.has(row) ? link(parents.get(row)) : null};
    }
    function features(list, onlyOwnObservations = false) {
      return list.flatMap(row => {
        const item = details(row);
        return item.geometry && (!onlyOwnObservations || row.family !== "observations" || item.origine === "propre") ? [{type:"Feature",id:item.id,geometry:item.geometry,properties:{...link(row),...item.champs}}] : [];
      });
    }
    async function read(url, body) {
      const {pathname:path,searchParams:q} = new URL(url,location.origin);
      const parts = path.split("/");
      if (parts[2] === "territoires") {
        const territory = data.pointer.manifest.territoires?.[parts[3]];
        if (territory || ["bassin","administratif"].includes(parts[3]))
          return {features:[],...territory,modifiable:false};
      }
      if (path === "/api/consultation/catalogue-carte") return catalogue;
      if (path === "/api/systemes-endiguement") return hierarchy();
      if (q.has("commune")) throw new Error("Le filtre communal nécessite une connexion.");
      if (path === "/api/consultation/recherche") {
        const text = (q.get("q") || "").toLocaleLowerCase();
        const near = q.has("rayon_m") && FieldProximity.local(data,q);
        const limit = 40, offset = Number(q.get("offset") || 0);
        const items = rows.filter(r => (!q.get("famille") || q.get("famille")===r.family) &&
          (r.family!=="desordres" || !r.state.champs.date_fin || q.has("archives")) &&
          (label(r).toLocaleLowerCase().includes(text) || r.state.id === text)).map(row => {
          const item = link(row);
          return near ? {...item,distance_m:near.distance(item.famille,item.id)} : item;
        }).filter(item => !near || item.distance_m !== null);
        items.sort((a,b) => (near ? a.distance_m-b.distance_m : 0) ||
          a.libelle.localeCompare(b.libelle,"fr") || a.famille.localeCompare(b.famille) || a.id.localeCompare(b.id));
        return {items:items.slice(offset,offset+limit),suite:items.length>offset+limit ? offset+limit : null,partiel:true};
      }
      if (path === "/api/consultation/emprise-initiale") return bounds(rows);
      if (path.startsWith("/api/photos/") && parts[4]==="content") {
        const media = data.records["photos/"+parts[3]]?.medias.original;
        if (media) return store.file(media);
        const file = await store.original(parts[3]);
        if (!file) throw new Error("Original non téléchargé.");
        return file.blob;
      }
      if (parts[2]==="edition" && parts[5]==="axe")
        return axis(data.records["digues/"+parts[4]],data.identite.srid).position(q);
      const layer = catalogue.find(s => s.couche === path || path === "/api/consultation/couches/"+s.famille);
      if (layer) {
        const excluded = body ? JSON.parse(body).heritage_exclusions : {};
        const visible = row => !excluded[row.family]?.includes(row.state.id) &&
          (row.family !== "desordres" || !row.state.champs.date_fin || q.get("archives")==="true");
        const filtered = rows.filter(row => row.family === layer.famille && (row.family === "cours_eau" ||
          visible(row) && (!["desordres","observations","photos","prestations"].includes(row.family) || ancestry(row).every(visible))));
        return {features:features(filtered, true),suite:null};
      }
      const spec = catalogue.find(s => path.startsWith(s.fiche) && path.slice(s.fiche.length).length===36);
      const row = data.records[spec ? spec.famille+"/"+parts.at(-1) : parts[3]+"/"+parts[4]];
      if (!row || row.removed) throw absent();
      if (spec) return details(row);
      if (parts[5]==="relations") {
        const scoped=q.get("chronologie")==="true" && !["prestations","photos","observations","troncons_virtuels"].includes(row.family);
        const items=(children.get(row)||[]).filter(child=>!scoped || child.family!=="prestations").map(child => {
          const item={...link(child),liens:["Rattachement direct"]};
          if (q.get("chronologie")==="true" && ["observations","desordres","prestations"].includes(child.family)) {
            const detail=details(child);
            item.suivi=detail.champs;
            if (detail.photos) item.photos=detail.photos;
          }
          return item;
        });
        if (scoped) items.push(...followupJobs(row));
        const date=item=>item.suivi?.date_observation || item.suivi?.date_debut ||
          (item.famille!=="prestations" && item.suivi?.date_fin) || "";
        items.sort((a,b)=>a.famille.localeCompare(b.famille) || date(b).localeCompare(date(a)) || a.id.localeCompare(b.id));
        return {chemin:ancestry(row).map(link),suite:null,items};
      }
      if (parts[5]==="descendants") return {features:features(descendants(row))};
      if (parts[5]==="emprise") return bounds(row.family === "cours_eau" ? [row] : [row,...descendants(row)]);
      throw absent();
    }
    function bounds(list) {
      const box = L.geoJSON(features(list)).getBounds();
      return {bbox:box.isValid() ? [box.getWest(),box.getSouth(),box.getEast(),box.getNorth()] : null};
    }
    return {read, hierarchy};
  }
  window.FieldMap = {create, axis, proposedDivision};
})();
