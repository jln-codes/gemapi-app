/* Un seul rejeu à la fois pour le propriétaire de la projection. */
(function (root) {
  "use strict";
  function coordinateReplay(locks, name, run, { wait = false } = {}) {
    if (!locks) return Promise.reject(new Error("Web Locks indisponible. Les intentions sont conservées."));
    return locks.request(name, { ifAvailable: !wait }, lock => lock ? run() : undefined);
  }

  root.OfflineOperations = { coordinateReplay };
})(globalThis);
