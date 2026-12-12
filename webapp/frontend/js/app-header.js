(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
    return;
  }

  root.AppHeader = api;
  const header = root.document?.querySelector(".app-header[data-interface]");
  if (!header) return;
  const interfaceType = header.dataset.interface;
  api.render(header, interfaceType);
  const switcher = header.querySelector('.view-switcher');
  if (root.BusinessRuntime && switcher) switcher.href = root.BusinessRuntime.pageUrl(switcher.getAttribute('href'));
  root.AppHeaderController = api.createController({
    header,
    interfaceType,
    windowTarget: root,
    documentTarget: root.document,
  });
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const storageNames = typeof module === "object" && module.exports
    ? require("./storage-names.js") : globalThis.GemapiStorageNames;

  const INTERFACES = new Set(["map", "data"]);
  const NETWORK_STATUSES = new Set(["unknown", "checking", "online", "offline"]);
  const DATA_MIN_WIDTH = 700;
  const QGIS_ARCHIVE_ENABLED = false; // Suspension temporaire ARCHITECTURE-WEB-01.
  const CONFIG = Object.freeze({
    map: Object.freeze({
      switchHref: "/base",
      switchTarget: "data",
      switchLabel: "Base de données",
      status: "Chargement des données…",
    }),
    data: Object.freeze({
      switchHref: "/carte",
      switchTarget: "map",
      switchLabel: "Cartographie",
      status: "Connexion au backend…",
    }),
  });

  function capabilities({ interfaceType, width, standalone }) {
    if (!INTERFACES.has(interfaceType)) throw new TypeError("Interface inconnue");
    const canAccessData = !standalone && Number(width) >= DATA_MIN_WIDTH;
    return Object.freeze({
      canAccessData,
      canShowInterfaceSwitch: canAccessData,
      canUseInterInterfacePreferences: canAccessData,
      canUseDesktopMapTools: interfaceType === "map" && !standalone,
      canShowExternalMapLayers: interfaceType === "map" && !standalone,
      canUseFieldMapTools: interfaceType === "map",
    });
  }

  function isStandalone(windowTarget) {
    return Boolean(
      windowTarget?.navigator?.standalone
      || windowTarget?.matchMedia?.("(display-mode: standalone)")?.matches,
    );
  }

  function normalizeNetworkState(state) {
    if (NETWORK_STATUSES.has(state?.status)) return state.status;
    if (typeof state?.offline === "boolean") return state.offline ? "offline" : "online";
    return "unknown";
  }

  function networkStateLabel(status) {
    return ({ unknown: "État du serveur non déterminé", checking: "Vérification de l’accès au serveur",
      online: "Serveur accessible", offline: "Serveur inaccessible — mode local" })[status]
      || "État du serveur non déterminé";
  }

  function networkStateIcon(status, standalone) {
    const icon = standalone ? "wifi" : "network";
    return status === "offline" ? `${icon}-off` : icon;
  }

  function mapCommands(technical = false) {
    return `
      <div class="create-menu">
        <button id="toggle-create-menu" type="button" class="menu-button"
          aria-controls="create-menu-list" aria-expanded="false" ${technical ? "disabled" : ""}>Créer</button>
        <div id="create-menu-list" class="create-menu-list" role="menu" hidden>
${technical ? "" : `
          <button type="button" role="menuitem" data-create-type="systeme">Système d'endiguement</button>
          <button type="button" role="menuitem" data-create-type="digue">Digue</button>
          <button type="button" role="menuitem" data-create-type="troncon">Tronçon</button>
          <button type="button" role="menuitem" data-create-type="desordre">Désordre</button>
          <button type="button" role="menuitem" data-create-type="mobilier">Mobilier</button>
          <button type="button" role="menuitem" data-create-type="equipement-mesure">Équipement de mesure</button>
          <button type="button" role="menuitem" data-create-type="reseau-technique">Réseau technique</button>
          <button type="button" role="menuitem" data-create-type="ouvrage-particulier">Ouvrage particulier</button>
          <button type="button" role="menuitem" data-create-type="troncons-lit">Tronçon de lit</button>
          <button type="button" role="menuitem" data-create-type="elements-morphologiques-lit">Élément morphologique du lit</button>
          <button type="button" role="menuitem" data-create-type="cheminement">Cheminement</button>
          <button type="button" role="menuitem" data-create-type="vegetation">Végétation</button>
          <button type="button" role="menuitem" data-create-type="amenagement-hydraulique">AH réglementaire</button>
          <button type="button" role="menuitem" data-create-type="zone-stockage">Zone de stockage</button>
          <button type="button" role="menuitem" data-create-type="prestation">Prestation</button>`}
        </div>
      </div>
      <div class="tools-menu">
        <button id="toggle-tools-menu" type="button" class="menu-button"
          aria-controls="tools-menu-list" aria-expanded="false">Outils</button>
        <div id="tools-menu-list" class="tools-menu-list" role="menu" hidden>
          <button type="button" role="menuitem" data-tool-action="territoire-administratif"
            ${technical ? "disabled" : 'data-capability="desktop-map-tools"'}>Territoire…</button>
          <button type="button" role="menuitem" data-tool-action="print-map"
            data-capability="desktop-map-tools">Imprimer la carte…</button>
          <button type="button" role="menuitem" data-tool-action="offline-consultation"
            ${technical ? "" : 'data-capability="field-map-tools"'} aria-haspopup="dialog">Dossier terrain…</button>
          <button type="button" role="menuitem" data-tool-action="offline-basemaps"
            aria-haspopup="dialog">Préparer les fonds hors ligne…</button>
          <button type="button" role="menuitem"
            data-tool-action="disorder-catalogue">Catalogue des désordres…</button>
        </div>
      </div>`;
  }

  function dataCommands(technical = false) {
    return `
      <button id="show-statistics" ${technical ? "disabled" : ""} class="menu-button" type="button"
        aria-controls="data-statistics-view" aria-expanded="true">Statistiques</button>
      <button id="toggle-views" ${technical ? "disabled" : ""} class="menu-button" type="button"
        aria-controls="data-view-builder-workspace" aria-expanded="false">Vues</button>
      <div class="tools-menu">
        <button id="toggle-tools-menu" ${technical ? "disabled" : ""} type="button" class="menu-button"
          aria-controls="tools-menu-list" aria-expanded="false">Outils</button>
        <div id="tools-menu-list" class="tools-menu-list" role="menu" hidden>
          <button type="button" role="menuitem" data-tool-action="offline-consultation"
            aria-haspopup="dialog">Synchronisation locale</button>
          ${QGIS_ARCHIVE_ENABLED ? '<button type="button" role="menuitem" data-tool-action="qgis-download" disabled>Kit QGIS 901 indisponible</button>' : ""}
          <button type="button" role="menuitem"
            data-tool-action="disorder-catalogue">Catalogue des désordres…</button>
          <button type="button" role="menuitem" data-tool-action="prestation-report"
            aria-haspopup="dialog" aria-controls="prestation-report">Éditer un rapport de prestations</button>
        </div>
      </div>`;
  }

  function settings(interfaceType) {
    return `
      <dialog id="interface-settings" class="app-modal-dialog interface-settings" aria-labelledby="settings-title">
        <div class="app-modal-header"><h2 id="settings-title">Paramètres de ${interfaceType === "map" ? "Carte" : "Base"}</h2>
          <button type="button" class="app-modal-close" aria-label="Fermer les paramètres" autofocus>×</button>
        </div>
        <div class="interface-preferences">
          <label data-capability="inter-interface-preferences">
            <input id="sync-heritage-selection" type="checkbox">
            Synchroniser la fiche consultée entre Carte et Base et la visibilité entre cartes
          </label>
          <label data-capability="inter-interface-preferences">
            <input id="open-interface-in-new-tab" type="checkbox">
            Ouvrir Carte/Base dans un nouvel onglet
          </label>
          <label for="url-content-mode">Contenu de l'adresse
            <select id="url-content-mode" disabled>
              <option value="minimal">Minimal</option>
              <option value="position" selected>Position cartographique</option>
              <option value="object">Objet sélectionné</option>
            </select>
          </label>
          <span id="url-content-status" role="status"></span>
          ${interfaceType === "map" ? '<div class="editor-actions"><button type="button" id="save-map-preferences">Enregistrer</button></div>' : ''}
        </div>
        ${interfaceType === "map" ? '<div id="map-settings-host"></div>' : ''}
      </dialog>`;
  }

  function bindPreferences({getAccount, onSelectionChange, onUrlChange}) {
    const sync = document.querySelector("#sync-heritage-selection");
    const newTab = document.querySelector("#open-interface-in-new-tab");
    const urlMode = document.querySelector("#url-content-mode");
    const status = document.querySelector("#url-content-status");
    const tabKey = "gemapi-dev:interface-open-new-tab-enabled";
    const urlKey = () => getAccount() && "gemapi:base:vues:" + encodeURIComponent(getAccount().login) + ":url";
    function read(key) {
      try { return key && storageNames.read(localStorage, key); } catch { return null; }
    }
    function save(key, value) {
      if (!key) return;
      try { localStorage.setItem(key,value); status.textContent = ""; }
      catch { status.textContent = "Stockage local indisponible."; }
    }
    function refresh() {
      sync.checked = HeritageSelectionSync.readPreference();
      newTab.checked = read(tabKey) !== "false";
      urlMode.disabled = !getAccount();
      urlMode.value = read(urlKey()) || "position";
      status.textContent = "";
    }
    sync.addEventListener("change", () => {
      HeritageSelectionSync.writePreference(sync.checked);
      onSelectionChange(sync.checked);
    });
    document.querySelector("#save-map-preferences")?.addEventListener("click", () => {
      try {
        localStorage.setItem(HeritageSelectionSync.PREFERENCE_KEY, String(sync.checked));
        localStorage.setItem(tabKey, String(newTab.checked));
        if (urlKey()) localStorage.setItem(urlKey(), urlMode.value);
        document.querySelector("#interface-settings").close();
      } catch { status.textContent = "Stockage local indisponible."; }
    });
    newTab.addEventListener("change", () => save(tabKey, String(newTab.checked)));
    urlMode.addEventListener("change", () => { save(urlKey(),urlMode.value); onUrlChange(); });
    addEventListener("storage", event => {
      if (event.key === tabKey) newTab.checked = read(tabKey) !== "false";
      if (event.key === HeritageSelectionSync.PREFERENCE_KEY) {
        sync.checked = HeritageSelectionSync.readPreference();
        if (!sync.checked) onSelectionChange(false);
      }
      if (event.key && event.key === urlKey()) { urlMode.value = read(urlKey()) || "position"; onUrlChange(); }
    });
    refresh();
    document.querySelector("#open-interface-settings").disabled = false;
    return {newTab, sync, urlMode, refresh};
  }

  function mountNotifications(header) {
    if (!header.parentElement || !header.querySelector) return;
    const status = header.querySelector("#status");
    if (!status) return;
    const documentTarget = header.ownerDocument;
    const notifications = documentTarget.createElement("div");
    notifications.className = "header-notifications";
    const panel = documentTarget.createElement("div");
    panel.className = "backend-status-panel";
    const close = documentTarget.createElement("button");
    close.type = "button";
    close.className = "backend-status-close icon-button";
    close.setAttribute("aria-label", "Fermer le message");
    close.textContent = "×";
    panel.hidden = !status.textContent.trim();
    panel.append(status, close);
    notifications.append(panel);
    header.after(notifications);

    const signature = () => `${status.textContent}\u0000${status.classList.contains("error")}`;
    let lastSignature = signature();
    const MutationObserverClass = documentTarget.defaultView?.MutationObserver;
    if (MutationObserverClass) {
      new MutationObserverClass(() => {
        const current = signature();
        if (current === lastSignature) return;
        lastSignature = current;
        panel.hidden = !status.textContent.trim();
      }).observe(status, { attributes: true, attributeFilter: ["class"], childList: true, characterData: true, subtree: true });
    }
    close.addEventListener("click", () => {
      panel.hidden = true;
      const navigation = header.querySelector(".main-navigation");
      if (navigation) {
        navigation.tabIndex = -1;
        navigation.focus({ preventScroll: true });
      }
    });
  }

  function tabFace(label) {
    return `<svg class="heritage-tab-shape" viewBox="0 0 24 150" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 0 19 9 Q24 11 24 15 V135 Q24 139 19 141 L0 150 Z"/></svg>
      <span aria-hidden="true">${[...label].map(letter => `<span>${letter}</span>`).join("")}</span>`;
  }

  function render(header, interfaceType) {
    const config = CONFIG[interfaceType];
    if (!config) throw new TypeError("Interface inconnue");
    const technical = header.parentElement?.hasAttribute("data-technical-shell");
    const commands = technical ? (interfaceType === "map"
      ? mapCommands(true)
      : `<span class="base-commands">${dataCommands(true)}</span>`) : (interfaceType === "map" ? mapCommands() : dataCommands());
    header.innerHTML = `
      <a class="app-brand view-switcher" href="${config.switchHref}" data-interface-target="${config.switchTarget}"
        aria-label="${interfaceType === "map" ? "Base" : "Carte"}" title="Ouvrir ${config.switchLabel}">
        <img src="/branding/cartouche.png" alt="gemapi.app" width="1200" height="400">
      </a>
      <div class="header-navigation">
        <div class="app-navigation-viewport">
          <nav class="main-navigation" aria-label="Navigation ${interfaceType === "map" ? "principale" : "Données"}">
            ${commands}
            <button ${technical ? "disabled" : ""} id="toggle-ai" type="button" class="menu-button"
              aria-controls="ai-panel" aria-expanded="false">Assistant IA</button>
            <button ${technical && interfaceType === "map" ? "hidden" : ""} id="toggle-help" ${technical && interfaceType === "data" ? "disabled" : ""} type="button" class="menu-button"
              aria-controls="help-modal" aria-expanded="false" aria-haspopup="dialog">Aide</button>
          </nav>
        </div>
      </div>
      <div class="navigation-tabs" role="group" aria-label="Panneaux latéraux">
        <button ${technical ? "disabled" : ""} id="toggle-heritage" class="heritage-tab" type="button"
          aria-controls="heritage-panel" aria-expanded="false" aria-label="Ouvrir le patrimoine"
          title="Ouvrir le patrimoine">${tabFace("PATRIMOINE")}</button>
        ${interfaceType === "map" ? `<button id="toggle-map-legend" ${technical ? "disabled" : ""} class="heritage-tab" type="button"
          aria-controls="map-legend" aria-expanded="false" aria-label="Légende" title="Ouvrir la légende">${tabFace("LÉGENDE")}</button>` : ""}
      </div>
      <div class="header-actions" role="group" aria-label="Paramètres, compte et état du serveur">
        ${technical && interfaceType === "map" ? `
          <button id="toggle-map-search" class="header-action" type="button" disabled aria-label="Rechercher sur la carte"
            title="Rechercher sur la carte" aria-controls="map-search" aria-expanded="false">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon icon-tabler icons-tabler-outline icon-tabler-search"><path stroke="none" d="M0 0h24v24H0z" fill="none" /><path d="M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0" /><path d="M21 21l-6 -6" /></svg>
          </button>` : ""}
        <button id="open-interface-settings" class="header-action" type="button" disabled aria-label="Paramètres" title="Paramètres" aria-controls="interface-settings" aria-haspopup="dialog"><span aria-hidden="true" class="header-glyph"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon icon-tabler icons-tabler-outline icon-tabler-settings"><path stroke="none" d="M0 0h24v24H0z" fill="none" /><path d="M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065" /><path d="M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0" /></svg></span></button>
        ${technical ? `
        <button id="session-account" class="header-action" type="button" disabled
          aria-label="Vérification de la session" title="Vérification de la session">
          <svg data-session-icon="database" hidden viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.657 3.582 3 8 3s8 -1.343 8 -3V6"/><path d="M4 12v6c0 1.657 3.582 3 8 3s8 -1.343 8 -3v-6"/></svg>
          <svg data-session-icon="database-off" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12.983 8.978c3.955 -.182 7.017 -1.446 7.017 -2.978c0 -1.657 -3.582 -3 -8 -3c-1.661 0 -3.204 .19 -4.483 .515m-2.783 1.228c-.471 .382 -.734 .808 -.734 1.257c0 1.22 1.944 2.271 4.734 2.74"/>
            <path d="M4 6v6c0 1.657 3.582 3 8 3c.986 0 1.93 -.067 2.802 -.19m3.187 -.82c1.251 -.53 2.011 -1.228 2.011 -1.99v-6"/>
            <path d="M4 12v6c0 1.657 3.582 3 8 3c3.217 0 5.991 -.712 7.261 -1.74m.739 -3.26v-4"/>
            <path d="M3 3l18 18"/>
          </svg>
        </button>` : ""}
        <span id="network-status" class="header-action header-network-status" role="img" aria-label="État du serveur en cours de vérification" title="État du serveur en cours de vérification" aria-live="polite" aria-atomic="true">
          <svg data-network-icon="network" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M6 9a6 6 0 1 0 12 0a6 6 0 0 0 -12 0"/><path d="M12 3c1.333 .333 2 2.333 2 6s-.667 5.667 -2 6"/><path d="M12 3c-1.333 .333 -2 2.333 -2 6s.667 5.667 2 6"/><path d="M6 9h12"/><path d="M3 20h7"/><path d="M14 20h7"/><path d="M10 20a2 2 0 1 0 4 0a2 2 0 0 0 -4 0"/><path d="M12 15v3"/></svg>
          <svg data-network-icon="network-off" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" hidden><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M6.528 6.536a6 6 0 0 0 7.942 7.933m2.247 -1.76a6 6 0 0 0 -8.427 -8.425"/><path d="M12 3c1.333 .333 2 2.333 2 6c0 .337 -.006 .66 -.017 .968m-.55 3.473c-.333 .884 -.81 1.403 -1.433 1.559"/><path d="M12 3c-.936 .234 -1.544 1.29 -1.822 3.167m-.16 3.838c.116 3.029 .776 4.695 1.982 4.995"/><path d="M6 9h3m4 0h5"/><path d="M3 20h7"/><path d="M14 20h7"/><path d="M10 20a2 2 0 1 0 4 0a2 2 0 0 0 -4 0"/><path d="M12 15v3"/><path d="M3 3l18 18"/></svg>
          <svg data-network-icon="wifi" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" hidden><path d="M12 18l.01 0"/><path d="M9.172 15.172a4 4 0 0 1 5.656 0"/><path d="M6.343 12.343a8 8 0 0 1 11.314 0"/><path d="M3.515 9.515c4.686 -4.687 12.284 -4.687 17 0"/></svg>
          <svg data-network-icon="wifi-off" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" hidden><path d="M12 18l.01 0"/><path d="M9.172 15.172a4 4 0 0 1 5.656 0"/><path d="M6.343 12.343a7.963 7.963 0 0 1 3.864 -2.14m4.163 .155a7.965 7.965 0 0 1 3.287 2"/><path d="M3.515 9.515a12 12 0 0 1 3.544 -2.455m3.101 -.92a12 12 0 0 1 10.325 3.374"/><path d="M3 3l18 18"/></svg>
        </span>
      </div>
      ${settings(interfaceType)}
      <p id="status" role="status">${technical ? "" : config.status}</p>`;
    mountNotifications(header);
    return header;
  }

  function positionMenu({ button, menu, header, windowTarget, documentTarget }) {
    if (!button || !menu || !header) return;
    const compactPortrait = windowTarget.matchMedia(
      "(orientation: portrait) and (max-width: 1024px)",
    ).matches;
    if (menu.hidden) {
      menu.style.removeProperty("--compact-menu-left");
      menu.style.removeProperty("--compact-menu-top");
      return;
    }
    const headerBottom = Math.max(0, header.getBoundingClientRect().bottom);
    menu.style.setProperty("--compact-menu-top", `${headerBottom}px`);
    if (compactPortrait) {
      menu.style.removeProperty("--compact-menu-left");
      return;
    }
    const margin = 8;
    const anchorRect = button.getBoundingClientRect();
    const menuWidth = menu.getBoundingClientRect().width;
    const viewportWidth = documentTarget.documentElement.clientWidth || windowTarget.innerWidth;
    const maximumLeft = Math.max(margin, viewportWidth - menuWidth - margin);
    const left = Math.min(Math.max(margin, anchorRect.left), maximumLeft);
    menu.style.setProperty("--compact-menu-left", `${left}px`);
  }

  function createController({ header, interfaceType, windowTarget, documentTarget }) {
    if (!header || !INTERFACES.has(interfaceType)) throw new TypeError("Header invalide");
    const brand = header.querySelector(".view-switcher");
    brand.addEventListener("click", event => {
      if (brand.hasAttribute("href")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    const interInterfacePreferences = [
      ...header.querySelectorAll('[data-capability="inter-interface-preferences"]'),
    ];
    const desktopTools = [...header.querySelectorAll('[data-capability="desktop-map-tools"]')];
    const externalMapLayers = [
      ...documentTarget.querySelectorAll('[data-capability="external-map-layers"]'),
    ];
    const fieldTools = [...header.querySelectorAll('[data-capability="field-map-tools"]')];
    const dialog = header.querySelector("#interface-settings");
    const openSettings = header.querySelector("#open-interface-settings");
    openSettings.addEventListener("click", () => {
      if (!dialog.open) dialog.showModal();
    });
    dialog.querySelector(".app-modal-close").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => openSettings.focus());
    // <details> dispatches toggle asynchronously. Publish the real header edge
    // independently of opening a menu. The same measured edge anchors the
    // notification overlay without putting messages in the navigation flow.
    function publishHeaderEdge() {
      const edge = `${Math.max(0, header.getBoundingClientRect().bottom)}px`;
      header.style.setProperty("--compact-menu-top", edge);
      header.parentElement?.style.setProperty("--app-header-bottom", edge);
      positionMenus();
    }
    const viewport = header.querySelector(".app-navigation-viewport");
    const networkButton = header.querySelector("#network-status");
    const standaloneQuery = windowTarget.matchMedia("(display-mode: standalone)");
    let redirected = false;
    let current = null;
    let networkStatus = "unknown";

    function showNetworkState(state) {
      if (!networkButton) return;
      const status = normalizeNetworkState(state);
      networkStatus = status;
      const label = networkStateLabel(status);
      networkButton.setAttribute("aria-label", label);
      networkButton.title = label;
      networkButton.dataset.networkStatus = status;
      showNetworkIcon();
    }
    function showNetworkIcon() {
      if (!networkButton) return;
      const selected = networkStateIcon(networkStatus, header.dataset.runtime === "standalone");
      networkButton.querySelectorAll("[data-network-icon]").forEach(svg => {
        svg.toggleAttribute("hidden", svg.dataset.networkIcon !== selected);
      });
    }
    windowTarget.addEventListener("gemapi-dev:network-state", event => showNetworkState(event.detail));
    showNetworkState(windowTarget.OfflineRuntime?.getNetworkState?.() || { status: "unknown", offline: null });

    function applyCapabilities() {
      const standalone = isStandalone(windowTarget);
      current = capabilities({
        interfaceType,
        width: documentTarget.documentElement.clientWidth || windowTarget.innerWidth,
        standalone,
      });
      header.dataset.runtime = standalone ? "standalone" : "web";
      showNetworkIcon();
      header.dataset.canAccessData = String(current.canAccessData);
      if (current.canShowInterfaceSwitch) {
        const destination = CONFIG[interfaceType].switchHref;
        brand.setAttribute("href", windowTarget.BusinessRuntime?.pageUrl(destination) || destination);
        brand.setAttribute("aria-label", interfaceType === "map" ? "Base" : "Carte");
        brand.removeAttribute("aria-disabled");
        brand.title = "Ouvrir " + CONFIG[interfaceType].switchLabel;
      } else {
        brand.removeAttribute("href");
        brand.setAttribute("aria-disabled","true");
        brand.setAttribute("aria-label","gemapi.app");
        brand.title = "gemapi.app";
      }
      interInterfacePreferences.forEach((item) => {
        item.hidden = interfaceType === "map" ? standalone : !current.canUseInterInterfacePreferences;
      });
      if (interfaceType === "map") {
        dialog.querySelector(".interface-preferences").hidden = standalone;
        dialog.querySelector("#map-settings-host").hidden = !standalone;
      }
      desktopTools.forEach((item) => { item.hidden = !current.canUseDesktopMapTools; });
      externalMapLayers.forEach((item) => { item.hidden = !current.canShowExternalMapLayers; });
      fieldTools.forEach((item) => { item.hidden = !current.canUseFieldMapTools; });
      if (interfaceType === "data" && !current.canAccessData && !redirected) {
        redirected = true;
        windowTarget.location.replace(windowTarget.BusinessRuntime?.pageUrl("/carte") || "/carte");
      }
      documentTarget.dispatchEvent(new windowTarget.CustomEvent("gemapi-dev:header-capabilities", {
        detail: current,
      }));
      return current;
    }

    const dropdowns = [...header.querySelectorAll(".create-menu, .tools-menu")].map(group => ({
      button: group.querySelector("button[aria-controls]"),
      menu: group.querySelector('[role="menu"]'),
    }));
    function positionMenus() {
      for (const pair of dropdowns)
        positionMenu({...pair, header, windowTarget, documentTarget});
    }
    viewport.addEventListener("scroll", positionMenus, { passive: true });
    windowTarget.addEventListener("resize", applyCapabilities);
    windowTarget.addEventListener("resize", positionMenus);
    windowTarget.addEventListener("orientationchange", positionMenus);
    standaloneQuery.addEventListener?.("change", applyCapabilities);
    if (windowTarget.ResizeObserver) new windowTarget.ResizeObserver(publishHeaderEdge).observe(header);
    publishHeaderEdge();
    applyCapabilities();
    return { applyCapabilities, capabilities: () => current, positionMenus };
  }

  return {
    bindPreferences,
    DATA_MIN_WIDTH,
    capabilities,
    createController,
    isStandalone,
    networkStateLabel,
    networkStateIcon,
    normalizeNetworkState,
    positionMenu,
    mapCommands,
    render,
  };
});
