/* Lecture des fiches et des relations auprès du catalogue de l'instance. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.BaseDetailRepository = api;
})(globalThis, function () {
  "use strict";
  const geo = {associée:"Géométrie issue des objets associés", aucune:"Sans localisation", propre:"Géométrie propre, indépendante du parent", calculée:"Tracé calculé sur la digue", rattachement:"Géométrie héritée du parent"};
  function value(detail, {key}) {
    if (!Object.hasOwn(detail.values, key)) return {state:"notLoaded"};
    const value = detail.values[key];
    if (value == null) return {state:"unset"};
    return value === "" ? {state:"empty"} : {state:"value", value};
  }
  function create({definitions, request, fieldLabel, validationLabel, isDate}) {
    async function read(key,id) {
      const def = definitions[key];
      if (!def) throw new Error("Famille de fiche inconnue.");
      const data = await request(def.fiche + encodeURIComponent(id));
      if (data.famille !== key || String(data.id) !== String(id)) throw new Error("Identité de fiche incohérente.");
      const links = await request(`/api/consultation/${key}/${id}/relations?chronologie=true`);
      const values = {...data.champs, id, localisation:geo[data.origine]};
      const structural = key === "ah" || key === "systemes";
      if (structural) values.localisation = data.geometry ? "Emprise patrimoniale déclarée" :
        data.localisable ? "Emprise non renseignée · Localisation par les composantes" : "Emprise non renseignée";
      const fields = [];
      const captions = {cree_le:"Créé le",cree_par:"Créé par",date_modification:"Dernière modification",modifie_par:"Modifié par",
        localisation:"Localisation",id:"Identifiant",urgence_recente:"Urgence actuelle",capture_le:"Acquisition du dessin",mode_geometrique:"Mode géométrique",origine_mesures:"Provenance du dessin"};
      for (const [name,value] of Object.entries(values)) {
        const validation = validationLabel(name,key);
        if ((key === "desordres" && name === "urgence_recente") || (name.endsWith("_id") && value == null) || ["id_cible", "famille_cible"].includes(name) ||
            (value === data.libelle && ["designation","nom","libelle","digue_nom"].includes(name)) ||
            (name === "dernier_niveau_urgence_id" && values.urgence_recente) ||
            (name === "derniere_observation_id" && def.observationParent) ||
            (name.endsWith("_id") && links.items.some(link => link.id === value)) ||
            (name.endsWith("_id") && values[name.slice(0,-3)] != null)) continue;
        const section = validation || name.endsWith("_id") || ["version","cree_le","cree_par","modifie_par","date_modification","id","type_geometrie_postgis","mode_geometrique"].includes(name) ? "technical"
          : ["localisation","mode_geometrique","origine_mesures","capture_le","nombre_points","longueur_m","surface_m2","surface_ha","surface_km2","type_geometrie"].includes(name) ? "geometry" : ["designation","nom","libelle"].includes(name)
          ? "identification" : "characteristics";
        fields.push({key:name,section,label:validation || fieldLabel(name,captions[name] || def.labels?.[name]),
          format:validation || typeof value === "boolean" ? "boolean" : isDate(name) ? "date" :
            typeof value === "number" || name === "quantite" ? "number" : "text", reference:name.endsWith("_id")});
      }
      return {resource:key,id, definition:def,payload:data,values,fields,links,relations:{},errors:[],
        title:data.libelle,subtitle:def.group || "Consultation",map:data.localisable};
    }
    return {read};
  }
  return {create, value};
});
