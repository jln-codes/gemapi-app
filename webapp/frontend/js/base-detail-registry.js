/* Contrats de consultation propres à Base. Aucun descripteur de formulaire. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.BaseDetailRegistry = api;
})(globalThis, function () {
  "use strict";
  const SECTIONS = Object.freeze([
    { key: "identification", title: "Identification", column: "primary" },
    { key: "characteristics", title: "Caractéristiques", column: "primary" },
    { key: "geometry", title: "Géométrie et repérage", column: "context" },
    { key: "technical", title: "Informations techniques", column: "context", collapsed: true },
  ].map(Object.freeze));
  function fromCatalog(mapCatalog, catalog) {
    return Object.fromEntries(mapCatalog.map(item => {
      const table = catalog.tables.find(candidate => candidate.id === item.famille);
      const root = catalog.roots.find(candidate => candidate.id === item.famille);
      return [item.famille, {label:item.titre, fiche:item.fiche, sections:SECTIONS, group:root?.group,
        observationParent:catalog.observation_parents?.[item.famille],
        hasChildren:catalog.parents_with_children?.includes(item.famille),
        dependencies:catalog.dependances_fiche?.[item.famille] || [],
        labels:Object.fromEntries((table?.fields || []).map(field => [field.id,field.label]))}];
    }));
  }
  function viewAffected(catalog, selection, excluded, families) {
    const byTable = catalog.dependances_vue?.[selection.root];
    if (!byTable) return false;
    const tables = new Set([selection.root, ...selection.fields.map(f => f.table)]);
    for (const filter of selection.criteria?.filters || []) tables.add(filter.table);
    for (const axis of selection.axes || []) {
      if (axis === "patrimoine") {
        for (const family of catalog.dependances_fiche[selection.root] || []) tables.add(family);
      } else if (byTable[axis]) tables.add(axis);
    }
    const sources = new Set();
    for (const table of tables) for (const family of byTable[table] || []) sources.add(family);
    for (const family of catalog.dependances_perimetre?.[selection.root]?.[selection.patrimoine?.famille] || [])
      sources.add(family);
    if (selection.criteria?.commune) {
      sources.add("communes");
      for (const family of catalog.dependances_fiche[selection.root] || []) sources.add(family);
    }
    for (const family of Object.keys(excluded || {})) {
      for (const table of tables) {
        for (const source of catalog.dependances_selection[table]?.[family] || []) sources.add(source);
      }
    }
    return families.some(family => sources.has(family));
  }
  return {SECTIONS, fromCatalog, viewAffected};
});
