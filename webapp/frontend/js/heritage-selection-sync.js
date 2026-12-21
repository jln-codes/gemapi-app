(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.HeritageSelectionSync = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const EVENT_TYPE = "heritage-selection-changed";
  const scopeKey = "gemapi:patrimoine:perimetre";
  function clearScope() {
    try {
      globalThis.sessionStorage.removeItem(scopeKey);
      globalThis.sessionStorage.removeItem(scopeKey+":terrain");
    } catch { /* Stockage facultatif. */ }
  }
  function bindScope(bus, context, heritage, {terrain=false} = {}) {
    const key = terrain ? scopeKey+":terrain" : scopeKey;
    function remember(selection) {
      try { if (context) globalThis.sessionStorage.setItem(key,JSON.stringify({context,selection})); }
      catch { /* La synchronisation entre onglets reste disponible. */ }
    }
    try {
      const saved = JSON.parse(globalThis.sessionStorage.getItem(key));
      if (context && saved?.context === context) heritage.applySelection(saved.selection);
    } catch { /* Périmètre local indisponible. */ }
    const unsubscribe = [
      bus?.subscribe(EVENT_TYPE, selection => {
        if (heritage.applySelection(selection)) remember(heritage.getSelection());
      }),
      bus?.subscribe("request-heritage-scope", () => bus.publish(EVENT_TYPE,heritage.getSelection())),
    ];
    bus?.publish("request-heritage-scope",null);
    return {
      publish(selection) { remember(selection); bus?.publish(EVENT_TYPE,selection); },
      close() { unsubscribe.forEach(stop=>stop?.()); },
    };
  }
  return {EVENT_TYPE, bindScope, clearScope};
});
