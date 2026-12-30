// GEMAPI-UI-CONSULTATION-02A. Ces variantes partagent les mêmes arbitrages.
const variants = reviewData.profile==="followup" ? [
  {id:"b1", label:"B1 · Désignation en premier (comparaison)"},
  {id:"b2", label:"B2 · Suivi par date (validé)"},
] : [
  {id:"a", label:"A · Séparateurs"},
  {id:"b", label:"B · Fonds teintés"},
  {id:"c", label:"C · Hybride"},
];
const consultationPolicy = {
  source:"GEMAPI-UI-CONSULTATION-02A · Cartographie et informations techniques",
  mapHosts:["base","pwa-portrait","pwa-paysage"],
  locationLabels:["Localiser","Localiser sur la carte","Localiser les descendants","Localiser le rattachement"],
  reportLabels:["Éditer un rapport","Fiche PDF","Catalogue des désordres…"],
  technicalLast:true,
};
