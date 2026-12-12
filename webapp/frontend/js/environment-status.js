/* États des services environnementaux, indépendants du texte du fournisseur. */
(() => {
  "use strict";
  const messages = {
    configuration: "Configuration manquante.",
    authentification: "Accès refusé.",
    indisponible: "Service indisponible.",
    aucune: "Aucune donnée disponible.",
    ancienne: "Données non actualisées.",
    chargement: "Chargement…",
    partielle: "Certaines données sont indisponibles.",
  };
  const warnings = new Set(["configuration", "authentification", "indisponible", "partielle"]);

  function show(node, state) {
    node.classList.add("environment-status");
    node.textContent = messages[state] || "";
    node.toggleAttribute("data-warning", warnings.has(state));
  }

  function failure(error) {
    if (warnings.has(error?.code) || error?.code === "aucune") return error.code;
    return error?.status === 403 ? "authentification" : "indisponible";
  }

  window.EnvironmentStatus = {show, failure};
})();
