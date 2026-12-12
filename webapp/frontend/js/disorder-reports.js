(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
    return;
  }
  root.DisorderReports = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Les rapports PDF sont produits par le serveur : ces endpoints ne passent
  // jamais par OfflineRuntime.fetch, dont le repli local renverrait du JSON pour
  // une URL métier au lieu du document attendu.
  const CATALOGUE_RESOURCES = Object.freeze({
    "Aménagement hydraulique": "amenagements-hydrauliques",
    "Système d'endiguement": "systemes-endiguement",
    "Digue": "digues",
    "Partie physique": "parties-physiques",
  });

  const OFFLINE_MESSAGE =
    "La génération des PDF nécessite le serveur ; réessayez en ligne.";
  const NETWORK_MESSAGE =
    "Le serveur est injoignable ; vérifiez votre connexion puis réessayez.";
  const NO_SELECTION_MESSAGE =
    "Sélectionnez un système d'endiguement, une digue, un aménagement hydraulique ou une partie physique dans Patrimoine.";

  function isNetworkError(error) {
    return error instanceof TypeError || error?.name === "TimeoutError";
  }

  function defaultIsOffline() {
    try {
      return Boolean(globalThis.OfflineRuntime?.isOffline?.());
    } catch (_error) {
      return false;
    }
  }

  function catalogueEndpoint(kind, identifier) {
    const resource = CATALOGUE_RESOURCES[kind];
    const id = String(identifier ?? "").trim();
    if (!resource || !id) return null;
    const base = `/api/${resource}/${encodeURIComponent(id)}/desordres/catalogue`;
    return { json: base, pdf: `${base}/pdf` };
  }

  function disorderPdfUrl(identifier) {
    const id = String(identifier ?? "").trim();
    return id ? `/api/desordres/${encodeURIComponent(id)}/pdf` : null;
  }

  function plural(count, singular, pluralForm) {
    return `${count} ${count > 1 ? pluralForm : singular}`;
  }

  function catalogueSummary(payload) {
    const count = Number(payload?.entry_count) || 0;
    const digues = Number(payload?.digue_count) || 0;
    const troncons = Number(payload?.troncon_count) || 0;
    if (payload?.digue_count == null) return plural(count, "désordre", "désordres");
    return [
      plural(count, "désordre", "désordres"),
      plural(digues, "digue", "digues"),
      plural(troncons, "tronçon", "tronçons"),
    ].join(" · ");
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

  function setBusy(element, busy, busyLabel) {
    if (!element) return;
    if (busy) {
      if (element.dataset && element.dataset.idleLabel === undefined) {
        element.dataset.idleLabel = element.textContent || "";
      }
      element.disabled = true;
      element.setAttribute?.("aria-busy", "true");
      if (busyLabel) element.textContent = busyLabel;
      return;
    }
    element.disabled = false;
    element.removeAttribute?.("aria-busy");
    if (element.dataset?.idleLabel !== undefined) {
      if (element.dataset.idleLabel) element.textContent = element.dataset.idleLabel;
      delete element.dataset.idleLabel;
    }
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
    if (error?.code === "offline") return error.message;
    if (isNetworkError(error)) return NETWORK_MESSAGE;
    return error?.message || "Génération impossible.";
  }

  function requireOnline(isOffline) {
    if (!isOffline()) return;
    const error = new Error(OFFLINE_MESSAGE);
    error.code = "offline";
    throw error;
  }

  function createDisorderPdfController({
    button,
    status,
    getDisorderId,
    fetchImpl = (...args) => (globalThis.BusinessRuntime?.fetch || fetch)(...args),
    isOffline = defaultIsOffline,
    documentTarget = globalThis.document,
    urlApi = globalThis.URL,
  }) {
    let pending = false;

    async function run() {
      if (pending) return false;
      const identifier = String(getDisorderId?.() ?? "").trim();
      if (!identifier) {
        setStatus(status, "Aucun désordre sélectionné.", true);
        return false;
      }
      const url = disorderPdfUrl(identifier);
      pending = true;
      setBusy(button, true, "Génération…");
      setStatus(status, "Génération de la fiche…");
      try {
        requireOnline(isOffline);
        const response = await fetchImpl(url, { headers: { Accept: "application/pdf" } });
        if (!response.ok) {
          throw await responseError(response, "Génération de la fiche impossible.");
        }
        const filename = await downloadResponse(response, {
          documentTarget,
          urlApi,
          fallback: "fiche-desordre.pdf",
        });
        setStatus(status, `Fiche téléchargée : ${filename}`);
        return true;
      } catch (error) {
        setStatus(status, reportErrorMessage(error), true);
        return false;
      } finally {
        pending = false;
        setBusy(button, false);
      }
    }

    button?.addEventListener("click", () => { void run(); });
    return { run, get pending() { return pending; } };
  }

  function createCatalogueController({
    button,
    status,
    getScope,
    getContext = () => true,
    fetchImpl = (...args) => (globalThis.BusinessRuntime?.fetch || fetch)(...args),
    isOffline = defaultIsOffline,
    documentTarget = globalThis.document,
    urlApi = globalThis.URL,
    onInvoke = () => {},
  }) {
    let pending = false;

    async function run() {
      if (pending) return false;
      onInvoke();
      const scope = getScope?.();
      const context = getContext();
      const kinds = {systemes:"Système d'endiguement", digues:"Digue", parties_physiques:"Partie physique", ah:"Aménagement hydraulique", amenagements_hydrauliques:"Aménagement hydraulique"};
      const endpoint = catalogueEndpoint(scope?.resource ? kinds[scope.resource] : scope?.kind, scope?.item?.id);
      if (!endpoint) {
        setStatus(status, scope ? "Le catalogue ne couvre pas cette famille de patrimoine." : NO_SELECTION_MESSAGE, true);
        return false;
      }
      pending = true;
      setBusy(button, true, "Génération…");
      setStatus(status, "Préparation du catalogue…");
      try {
        requireOnline(isOffline);
        const metadata = await fetchImpl(endpoint.json, {
          headers: { Accept: "application/json" },
        });
        if (!metadata.ok) {
          throw await responseError(metadata, "Catalogue indisponible.");
        }
        const payload = await metadata.json();
        if (context !== getContext()) return false;
        if (!Number(payload?.entry_count)) {
          setStatus(status, "Aucun désordre dans ce périmètre.");
          return false;
        }
        setStatus(status, `Génération du catalogue… ${catalogueSummary(payload)}`);
        const response = await fetchImpl(endpoint.pdf, {
          headers: { Accept: "application/pdf" },
        });
        if (!response.ok) {
          throw await responseError(response, "Génération du catalogue impossible.");
        }
        const filename = await downloadResponse(response, {
          documentTarget,
          urlApi,
          fallback: "catalogue-desordres.pdf",
          isCurrent: () => context === getContext(),
        });
        if (context !== getContext()) return false;
        setStatus(status, `Catalogue téléchargé : ${filename}`);
        return true;
      } catch (error) {
        if (context === getContext()) setStatus(status, reportErrorMessage(error), true);
        return false;
      } finally {
        pending = false;
        setBusy(button, false);
        if (!getContext()) button.disabled = true;
      }
    }

    button?.addEventListener("click", () => { void run(); });
    return { run, get pending() { return pending; } };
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
      requireOnline(defaultIsOffline);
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

  return {
    CATALOGUE_RESOURCES,
    NO_SELECTION_MESSAGE,
    OFFLINE_MESSAGE,
    generateDisorderReport,
    catalogueEndpoint,
    catalogueSummary,
    createCatalogueController,
    createDisorderPdfController,
    disorderPdfUrl,
    downloadName,
    downloadResponse,
    isNetworkError,
    reportErrorMessage,
    setBusy,
    setStatus,
  };
});
