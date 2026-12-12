(function initializePwa() {
  "use strict";

  if (!("serviceWorker" in navigator)) {
    return;
  }

  const updateNotice = document.getElementById("pwa-update-notice");
  const updateButton = document.getElementById("pwa-update-button");
  let waitingWorker = null;
  let updateRequested = false;
  let pageReloaded = false;
  let registering, watchedRegistration, checkedAt = 0;

  function offerUpdate(worker) {
    if (!navigator.serviceWorker.controller || !worker) {
      return;
    }
    waitingWorker = worker;
    if (updateNotice) {
      updateNotice.hidden = false;
    }
  }

  function watchInstallingWorker(registration) {
    const installingWorker = registration.installing;
    if (!installingWorker) {
      return;
    }
    installingWorker.addEventListener("statechange", () => {
      if (installingWorker.state === "installed") {
        offerUpdate(registration.waiting);
      }
    });
  }

  async function registerServiceWorker() {
    const response = await fetch("/api/config", { cache: "no-store" });
    if (!response.ok) {
      throw new Error("La configuration PWA est indisponible.");
    }
    const config = await response.json();
    if (!config.build_id) {
      throw new Error("BUILD_ID absent de la configuration PWA.");
    }

    const registration = await navigator.serviceWorker.register(
      `/service-worker.js?v=${encodeURIComponent(config.build_id)}`,
      { scope: "/", updateViaCache: "none" },
    );

    offerUpdate(registration.waiting);
    watchInstallingWorker(registration);
    if (registration !== watchedRegistration) {
      watchedRegistration = registration;
      registration.addEventListener("updatefound", () => watchInstallingWorker(registration));
    }
  }

  function checkUpdate(force = false) {
    if (registering || (!force && Date.now() - checkedAt < 10_000)) return;
    checkedAt = Date.now();
    registering = registerServiceWorker().catch(() => {
      // Hors ligne, conserver le shell cohérent et réessayer au retour du réseau.
    }).finally(() => { registering = null; });
  }

  updateButton?.addEventListener("click", () => {
    if (!waitingWorker) {
      return;
    }
    updateRequested = true;
    updateButton.disabled = true;
    waitingWorker.postMessage({ type: "SKIP_WAITING" });
  });

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!updateRequested || pageReloaded) {
      return;
    }
    pageReloaded = true;
    window.location.reload();
  });

  window.addEventListener("online", () => checkUpdate(true));
  window.addEventListener("pageshow", event => { if (event.persisted) checkUpdate(true); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkUpdate(); });
  checkUpdate(true);
}());
