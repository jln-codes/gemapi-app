/* Noms physiques des stockages antérieurs à GEMAPI-RENAME-01. */
(function (root) {
  "use strict";
  const preferences = new Map([
    ["gemapi-dev:interface-open-new-tab-enabled", "digues-app:interface-open-new-tab-enabled"],
    ["gemapi-dev:heritage-selection-sync-enabled", "digues-app:heritage-selection-sync-enabled"],
    ["gemapi:pwa-map-settings:v1", "digues:pwa-map-settings:v1"],
    ["gemapi-dev:client-id", "digues-app:client-id"],
  ]);
  function previousKey(key) {
    if (preferences.has(key)) return preferences.get(key);
    // Le suffixe d'identité reste intégralement celui du contexte appelant.
    if (key === "gemapi-ai-memory-v1" || key.startsWith("gemapi-ai-memory-v1:"))
      return "digues-ai-memory-v1" + key.slice("gemapi-ai-memory-v1".length);
    return null;
  }
  function read(storage, key) {
    if (!storage) return null;
    const current = storage.getItem(key);
    if (current != null) return current;
    const previous = previousKey(key);
    const value = previous && storage.getItem(previous);
    if (value != null) {
      try {
        storage.setItem(key, value);
      } catch { /* Un quota plein laisse l'ancienne valeur lisible. */ }
    }
    return value;
  }
  function reset(storage, key) {
    const previous = previousKey(key);
    if (previous) storage.removeItem(previous);
    storage.removeItem(key);
  }
  const basemaps = "gemapi-dev-basemap-packages";
  const oldBasemaps = "digues-app-basemap-packages";
  function previousDatabase(name) {
    if (name === basemaps) return oldBasemaps;
    if (name === "gemapi-dev-field-projection") return "digues-app-field-projection";
    if (name.startsWith("gemapi-dev-gps-drafts:"))
      return "digues-app-gps-drafts:" + name.slice("gemapi-dev-gps-drafts:".length);
    return null;
  }
  async function databaseName(indexedDB, name) {
    const previous = previousDatabase(name);
    if (!previous) return name;
    // Conserver le stockage historique sur les navigateurs sans énumération.
    if (typeof indexedDB.databases !== "function") return previous;
    const names = new Set((await indexedDB.databases()).map(db => db.name));
    if (names.has(previous) && names.has(name))
      throw new Error("Deux stockages locaux correspondent à ce dossier. Les données sont conservées. Un rapprochement est nécessaire.");
    return names.has(previous) ? previous : name;
  }
  function tileCachePrefix(database) {
    return database === oldBasemaps ? "digues-basemap-package-" : "gemapi-basemap-package-";
  }
  const api = { read, reset, databaseName, basemaps, tileCachePrefix };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GemapiStorageNames = api;
})(globalThis);
