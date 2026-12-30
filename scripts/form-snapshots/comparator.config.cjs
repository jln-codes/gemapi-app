const { viewports } = require("./catalogue.config.cjs");

module.exports = {
  interfaces: {
    base: {label:"Base Desktop", className:"web-base", ...viewports.desktop},
    carte: {label:"Carte Desktop", className:"web-map", width:448, compare:true},
    "pwa-portrait": {label:"PWA portrait", className:"mobile portrait", compare:true, ...viewports["pwa-portrait"]},
    "pwa-paysage": {label:"PWA paysage", className:"mobile landscape", ...viewports["pwa-paysage"]},
  },
  // UUID des témoins de revue 02A, sans contenu métier.
  witnesses: {
    "communes": "6568c4eb-c688-53ca-985f-032019b7877a",
    "cours_eau": "01e8ca7c-fa6f-5610-bb66-dda4eaaa6896",
    "systemes": "22d3e009-1f07-5343-a385-957c6590b50f",
    "ah": "1d016359-02e8-51b2-8b39-8b9e141de520",
    "digues": "e14d6f81-86ce-5038-8b3c-3cd7b5375933",
    "ouvrages_hydrauliques": "fa31f0ec-1a72-58e0-a7cb-ecc4851f7f1d",
    "desordres": "81ad283b-11cd-5436-9668-bfcda8a84de5",
    "prestations": "a93e4edf-3011-5879-9fa4-0da1189e2c62"
  },
  defaultMode: "consultation",
};
