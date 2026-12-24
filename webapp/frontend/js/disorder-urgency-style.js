(function (root, factory) {
  const api = factory(typeof module === "object" && module.exports ? require("./cartographic-charter-data.js") : root.CartographicCharter);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.DisorderUrgencyStyle = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (charter) {
  "use strict";

  function entry(id, label, color, borderColor, lineColor) {
    return Object.freeze({ id, label, color, borderColor, lineColor });
  }

  const states = charter.urgency.states.map(state => entry(state.kind === "absence_observation" ? null : state.id,
    state.label,state.fill,state.stroke,state.line));
  const PALETTE = Object.freeze(Object.fromEntries(states.filter(state=>state.id !== null).map(state=>[state.id,state])));
  const NO_URGENCY = states.find(state=>state.id === null);

  const INVALID = entry("urgence-invalide", "Anomalie de données d’urgence", "#dce2e8", "#475569", "#64748b");
  const LEVELS = Object.freeze(states);

  function resolve(urgencyId) {
    return urgencyId == null ? NO_URGENCY : PALETTE[urgencyId] || INVALID;
  }

  function featureKey(feature) {
    const props = feature?.properties;
    if (props?.derniere_observation_id && props.dernier_niveau_urgence_id == null)
      return INVALID.id;
    return props?.dernier_niveau_urgence_id ?? null;
  }

  function resolveFeature(feature) {
    return resolve(featureKey(feature));
  }


  return { NO_URGENCY, PALETTE, LEVELS, featureKey, resolve, resolveFeature };
});
