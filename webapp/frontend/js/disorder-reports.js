(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
    return;
  }
  root.DisorderReports = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const OFFLINE_MESSAGE =
    "La génération des PDF nécessite le serveur ; réessayez en ligne.";
  const NETWORK_MESSAGE =
    "Le serveur est injoignable ; vérifiez votre connexion puis réessayez.";

  const disorderScopes = new Set(["systemes","digues","ah","ah_ouvrage","ah_stockage","ah_sections",
    "milieux_naturels","parties_physiques","structures_constitutives","equipements_mesure","reseaux_equipements",
    "ouvrages_hydrauliques","ouvrages_particuliers","cheminements","vegetation"]);

  function reportContext(resource, id, label) {
    if (resource === "prestations" || resource === "desordres")
      return {family:resource, target:{key:"objet",id,label}};
    if (disorderScopes.has(resource))
      return {family:"desordres", target:{key:resource,id,label}};
    if (["cours_eau","troncons_virtuels"].includes(resource))
      return {family:"prestations", target:{key:resource,id,label}};
    return null;
  }

  function isNetworkError(error) {
    return error instanceof TypeError || error?.name === "TimeoutError";
  }

  function downloadName(response, fallback = "document.pdf") {
    const disposition = response?.headers?.get?.("Content-Disposition") || "";
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
    if (encoded) {
      try {
        const decoded = decodeURIComponent(encoded[1].trim());
        if (decoded) return decoded;
      } catch (_error) {
        /* Repli sur filename=. */
      }
    }
    const plain = /filename="?([^";]+)"?/i.exec(disposition);
    return plain?.[1]?.trim() || fallback;
  }

  async function responseError(response, fallback) {
    let message = fallback;
    try {
      const payload = await response.json();
      const detail = payload?.detail;
      if (typeof detail === "string" && detail.trim()) message = detail.trim();
      else if (typeof detail?.message === "string" && detail.message.trim()) {
        message = detail.message.trim();
      }
    } catch (_error) {
      /* Réponse non JSON : message générique. */
    }
    const error = new Error(message);
    error.status = response?.status;
    return error;
  }

  function setStatus(element, message, isError = false) {
    if (!element) return;
    element.textContent = message || "";
    element.classList?.toggle?.("error", Boolean(isError && message));
  }

  async function downloadResponse(response, {
    documentTarget = globalThis.document,
    urlApi = globalThis.URL,
    fallback = "document.pdf",
    isCurrent = () => true,
  } = {}) {
    const blob = await response.blob();
    if (!isCurrent()) return;
    const filename = downloadName(response, fallback);
    const objectUrl = urlApi.createObjectURL(blob);
    const link = documentTarget.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    link.hidden = true;
    documentTarget.body.append(link);
    link.click();
    link.remove();
    urlApi.revokeObjectURL(objectUrl);
    return filename;
  }

  function reportErrorMessage(error) {
    if (isNetworkError(error)) return NETWORK_MESSAGE;
    return error?.message || "Génération impossible.";
  }

  async function generateDisorderReport({filters, request, status, isCurrent}) {
    const root = "/api/base/rapports-desordres";
    if (!isCurrent()) return;
    const post = payload => ({method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify(payload)});
    async function checked(path, options) {
      const response = await request(root + path, options);
      if (!response.ok) throw await responseError(response, "Rapport indisponible.");
      return response;
    }
    try {
      if (globalThis.FieldTerrain?.local || globalThis.navigator?.onLine === false) {
        setStatus(status, OFFLINE_MESSAGE, true);
        return;
      }
      setStatus(status,"Comptage des désordres…");
      const selection = {filtres:filters};
      const count = await (await checked("/compter", post(selection))).json();
      if (!isCurrent()) return;
      if (!count.effectif) {
        setStatus(status,"Aucun désordre dans ce périmètre.");
        return;
      }
      const job = await (await checked("/taches", post({
        ...selection, type:"fiches", fond:"epure", revision:count.revision,
      }))).json();
      const path = "/taches/" + encodeURIComponent(job.id);
      let state = job;
      while (isCurrent() && ["attente","encours"].includes(state.etat)) {
        setStatus(status,state.etape);
        await new Promise(resolve => setTimeout(resolve,600));
        if (isCurrent()) state = await (await checked(path)).json();
      }
      if (!isCurrent()) return;
      if (state.etat !== "termine") throw new Error(state.message || state.etape);
      await downloadResponse(await checked(path + "/pdf"), {isCurrent, fallback:"fiches-desordres.pdf"});
      if (isCurrent()) setStatus(status,"Le PDF a été téléchargé.");
    } catch (error) {
      if (isCurrent()) setStatus(status,reportErrorMessage(error),true);
    }
  }

  return {reportContext, generateDisorderReport, downloadName, downloadResponse, reportErrorMessage, setStatus};
});
