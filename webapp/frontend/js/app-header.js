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
  root.AppHeaderController = api.createController({
    header,
    interfaceType,
    windowTarget: root,
    documentTarget: root.document,
  });
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const INTERFACES = new Set(["map", "data"]);
  const NETWORK_STATUSES = new Set(["unknown", "checking", "online", "offline"]);
  const DATA_MIN_WIDTH = 700;
  const QGIS_ARCHIVE_ENABLED = false; // Suspension temporaire ARCHITECTURE-WEB-01.
  const CONFIG = Object.freeze({
    map: Object.freeze({
      switchHref: "/base",
      switchTarget: "data",
      switchLabel: "Base de données",
    }),
    data: Object.freeze({
      switchHref: "/carte",
      switchTarget: "map",
      switchLabel: "Cartographie",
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

  function mapCommands() {
    return `
      <div class="create-menu">
        <button id="toggle-create-menu" type="button" class="menu-button"
          aria-controls="create-menu-list" aria-expanded="false" disabled>Créer</button>
        <div id="create-menu-list" class="create-menu-list" role="menu" hidden>
        </div>
      </div>
      <div class="tools-menu">
        <button id="toggle-tools-menu" type="button" class="menu-button"
          aria-controls="tools-menu-list" aria-expanded="false">Outils</button>
        <div id="tools-menu-list" class="tools-menu-list" role="menu" hidden>
          <button type="button" role="menuitem" data-tool-action="import-sig" data-capability="desktop-map-tools"
            disabled>Importer des données…</button>
          <button type="button" role="menuitem" data-tool-action="print-map"
            data-capability="desktop-map-tools">Éditer une carte…</button>
          <button type="button" role="menuitem" data-tool-action="offline-consultation"
            aria-haspopup="dialog">Préparer le hors ligne…</button>
          <button type="button" role="menuitem" data-tool-action="diagnostic" aria-haspopup="dialog" hidden>Diagnostic</button>
        </div>
      </div>`;
  }

  function dataCommands() {
    return `
      <button id="show-statistics" disabled class="menu-button" type="button"
        aria-controls="data-statistics-view" aria-expanded="true">Statistiques</button>
      <button id="toggle-views" disabled class="menu-button" type="button"
        aria-controls="data-view-builder-workspace" aria-expanded="false">Vues</button>
      <div class="tools-menu">
        <button id="toggle-tools-menu" disabled type="button" class="menu-button"
          aria-controls="tools-menu-list" aria-expanded="false">Outils</button>
        <div id="tools-menu-list" class="tools-menu-list" role="menu" hidden>
          ${QGIS_ARCHIVE_ENABLED ? '<button type="button" role="menuitem" data-tool-action="qgis-download" disabled>Kit QGIS 901 indisponible</button>' : ""}
          <button type="button" role="menuitem" data-tool-action="prestation-report"
            aria-haspopup="dialog" aria-controls="prestation-report">Éditer un rapport</button>
          <button type="button" role="menuitem" data-tool-action="diagnostic" aria-haspopup="dialog" hidden>Diagnostic</button>
        </div>
      </div>`;
  }

  function settings(interfaceType) {
    return `
      <dialog id="interface-settings" class="app-modal-dialog interface-settings" aria-labelledby="settings-title">
        <div class="app-modal-header"><h2 id="settings-title">Paramètres de ${interfaceType === "map" ? "Carte" : "Base"}</h2>
          <button type="button" class="app-modal-close" aria-label="Fermer les paramètres" autofocus>×</button>
        </div>
          <label for="interface-theme">Thème
            <select id="interface-theme"><option value="light">Clair</option><option value="dark">Sombre</option></select>
          </label>
        ${interfaceType === "map" ? '<div id="map-settings-host"></div>' : ''}
        <button type="button" id="open-lidar-management" aria-haspopup="dialog" hidden>Gestion du LiDAR</button>
      </dialog>`;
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
    const commands = interfaceType === "map"
      ? mapCommands()
      : `<span class="base-commands">${dataCommands()}</span>`;
    header.innerHTML = `
      <a class="app-brand view-switcher" href="${config.switchHref}" data-interface-target="${config.switchTarget}"
        aria-label="${interfaceType === "map" ? "Base" : "Carte"}" title="Ouvrir ${config.switchLabel}">
        <img src="/branding/cartouche.png" alt="gemapi.app" width="1200" height="400">
      </a>
      <div class="header-navigation">
        <div class="app-navigation-viewport">
          <nav class="main-navigation" aria-label="Navigation ${interfaceType === "map" ? "principale" : "Données"}">
            ${commands}
            <div class="integration-menu">
              <button disabled id="toggle-integrations" type="button" class="menu-button"
                aria-haspopup="menu" aria-controls="integrations-menu-list" aria-expanded="false">Intégrations</button>
              <div id="integrations-menu-list" class="tools-menu-list integration-menu-list"
                role="menu" aria-labelledby="toggle-integrations" hidden>
                <button type="button" role="menuitem" tabindex="-1" data-integration="QGIS" aria-haspopup="dialog">
                  <img src="/branding/integrations/qgis_symbole.svg" alt="" width="24" height="24">QGIS</button>
                <button disabled id="toggle-ai" type="button" role="menuitem" tabindex="-1"
                  aria-controls="ai-panel" aria-expanded="false">
                  <img src="/branding/integrations/mistral_symbole.svg" alt="" width="24" height="24"><span class="ai-label">Mistral AI</span></button>
                <button type="button" role="menuitem" tabindex="-1" data-integration="Kraaft" aria-haspopup="dialog">
                  <img src="/branding/integrations/kraaft_symbole.svg" alt="" width="24" height="24">Kraaft</button>
              </div>
            </div>
            <button ${interfaceType === "map" ? "hidden" : ""} id="toggle-help" ${interfaceType === "data" ? "disabled" : ""} type="button" class="menu-button"
              aria-controls="help-modal" aria-expanded="false" aria-haspopup="dialog">Aide</button>
          </nav>
        </div>
      </div>
      <div class="navigation-tabs" role="group" aria-label="Panneaux latéraux">
        <button disabled id="toggle-heritage" class="heritage-tab" type="button"
          aria-controls="heritage-panel" aria-expanded="false" aria-label="Ouvrir le patrimoine"
          title="Ouvrir le patrimoine">${tabFace("PATRIMOINE")}</button>
        ${interfaceType === "map" ? `<button id="toggle-map-legend" disabled class="heritage-tab" type="button"
          aria-controls="map-legend" aria-expanded="false" aria-label="Légende" title="Ouvrir la légende">${tabFace("LÉGENDE")}</button>` : ""}
      </div>
      <div class="header-actions" role="group" aria-label="Paramètres, compte et état du serveur">
        ${interfaceType === "map" ? `
          <button id="toggle-map-search" class="header-action" type="button" disabled aria-label="Rechercher sur la carte"
            title="Rechercher sur la carte" aria-controls="map-search" aria-expanded="false">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon icon-tabler icons-tabler-outline icon-tabler-search"><path stroke="none" d="M0 0h24v24H0z" fill="none" /><path d="M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0" /><path d="M21 21l-6 -6" /></svg>
          </button>` : ""}
        <button id="open-interface-settings" class="header-action" type="button" disabled aria-label="Paramètres" title="Paramètres" aria-controls="interface-settings" aria-haspopup="dialog"><span aria-hidden="true" class="header-glyph"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon icon-tabler icons-tabler-outline icon-tabler-settings"><path stroke="none" d="M0 0h24v24H0z" fill="none" /><path d="M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065" /><path d="M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0" /></svg></span><span class="header-command-label" aria-hidden="true">Paramètres</span></button>
        <span id="network-status" class="header-action header-network-status" role="img" aria-label="État du serveur en cours de vérification" title="État du serveur en cours de vérification" aria-live="polite" aria-atomic="true">
          <svg data-network-icon="network" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M6 9a6 6 0 1 0 12 0a6 6 0 0 0 -12 0"/><path d="M12 3c1.333 .333 2 2.333 2 6s-.667 5.667 -2 6"/><path d="M12 3c-1.333 .333 -2 2.333 -2 6s.667 5.667 2 6"/><path d="M6 9h12"/><path d="M3 20h7"/><path d="M14 20h7"/><path d="M10 20a2 2 0 1 0 4 0a2 2 0 0 0 -4 0"/><path d="M12 15v3"/></svg>
          <svg data-network-icon="network-off" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" hidden><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M6.528 6.536a6 6 0 0 0 7.942 7.933m2.247 -1.76a6 6 0 0 0 -8.427 -8.425"/><path d="M12 3c1.333 .333 2 2.333 2 6c0 .337 -.006 .66 -.017 .968m-.55 3.473c-.333 .884 -.81 1.403 -1.433 1.559"/><path d="M12 3c-.936 .234 -1.544 1.29 -1.822 3.167m-.16 3.838c.116 3.029 .776 4.695 1.982 4.995"/><path d="M6 9h3m4 0h5"/><path d="M3 20h7"/><path d="M14 20h7"/><path d="M10 20a2 2 0 1 0 4 0a2 2 0 0 0 -4 0"/><path d="M12 15v3"/><path d="M3 3l18 18"/></svg>
          <svg data-network-icon="wifi" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" hidden><path d="M12 18l.01 0"/><path d="M9.172 15.172a4 4 0 0 1 5.656 0"/><path d="M6.343 12.343a8 8 0 0 1 11.314 0"/><path d="M3.515 9.515c4.686 -4.687 12.284 -4.687 17 0"/></svg>
          <svg data-network-icon="wifi-off" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" hidden><path d="M12 18l.01 0"/><path d="M9.172 15.172a4 4 0 0 1 5.656 0"/><path d="M6.343 12.343a7.963 7.963 0 0 1 3.864 -2.14m4.163 .155a7.965 7.965 0 0 1 3.287 2"/><path d="M3.515 9.515a12 12 0 0 1 3.544 -2.455m3.101 -.92a12 12 0 0 1 10.325 3.374"/><path d="M3 3l18 18"/></svg>
        </span>
        <button id="session-account" class="header-action" type="button" disabled
          aria-label="Vérification de la session" title="Vérification de la session">
          <span aria-hidden="true" class="header-glyph"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon icon-tabler icons-tabler-outline icon-tabler-power">
            <path stroke="none" d="M0 0h24v24H0z" fill="none" />
            <path d="M7 6a7.75 7.75 0 1 0 10 0" />
            <path d="M12 4l0 8" />
          </svg></span><span class="header-command-label" aria-hidden="true">Vérification de la session</span>
        </button>
        ${interfaceType === "map" ? `<div class="header-more" hidden>
          <button id="toggle-header-more" class="header-action" type="button" aria-label="Plus de commandes"
            title="Plus de commandes" aria-controls="header-more-list" aria-expanded="false"><span aria-hidden="true">⋯</span></button>
          <div id="header-more-list" class="tools-menu-list" role="group" aria-label="Paramètres et compte" hidden></div>
        </div>` : ""}
      </div>
      ${settings(interfaceType)}
      <dialog id="integration-dialog" class="app-modal-dialog integration-dialog" aria-labelledby="integration-title">
        <div class="app-modal-header"><h2 id="integration-title"></h2>
          <button type="button" class="app-modal-close" aria-label="Fermer" autofocus>×</button>
        </div>
        <p>Chantier en cours</p>
      </dialog>
      <p id="status" role="status"></p>`;
    mountNotifications(header);
    const theme = header.querySelector?.("#interface-theme");
    if (theme) {
      const storageKey = "gemapi:interface-theme";
      const documentTarget = header.ownerDocument;
      const win = documentTarget.defaultView;
      const applyTheme = value => {
        theme.value = value === "dark" ? "dark" : "light";
        documentTarget.documentElement.dataset.theme = theme.value;
      };
      try { applyTheme(win.localStorage.getItem(storageKey)); } catch { applyTheme("light"); }
      theme.addEventListener("change", () => {
        applyTheme(theme.value);
        try { win.localStorage.setItem(storageKey, theme.value); } catch { /* Stockage indisponible. */ }
      });
      win.addEventListener("storage", event => {
        if (event.key === storageKey) applyTheme(event.newValue);
      });
    }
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

    const desktopTools = [...header.querySelectorAll('[data-capability="desktop-map-tools"]')];
    const fieldTools = [...header.querySelectorAll('[data-capability="field-map-tools"]')];
    const dialog = header.querySelector("#interface-settings");
    const openSettings = header.querySelector("#open-interface-settings");
    const accountButton = header.querySelector("#session-account");
    const more = header.querySelector(".header-more");
    const moreButton = header.querySelector("#toggle-header-more");
    const moreList = header.querySelector("#header-more-list");
    const actions = header.querySelector(".header-actions");
    function setMoreOpen(open, restoreFocus = false) {
      if (!moreList) return;
      moreList.hidden = !open;
      moreButton.setAttribute("aria-expanded", String(open));
      positionMenus();
      if (restoreFocus && !more.hidden) moreButton.focus();
    }
    if (more) {
      moreButton.addEventListener("click", () => setMoreOpen(moreList.hidden));
      more.addEventListener("keydown", event => {
        if (event.key === "Escape" && !moreList.hidden) {
          event.preventDefault();
          event.stopPropagation();
          setMoreOpen(false, true);
        }
      });
      more.addEventListener("focusout", event => {
        if (event.relatedTarget && !more.contains(event.relatedTarget)) setMoreOpen(false);
      });
      documentTarget.addEventListener("click", event => {
        if (!more.contains(event.target) && !moreList.hidden) setMoreOpen(false);
      });
      accountButton.addEventListener("click", () => {
        if (!moreList.hidden) setMoreOpen(false, true);
      });
      windowTarget.addEventListener("gemapi:session", () => setMoreOpen(false));
    }
    function restoreDialogFocus(closedDialog, trigger) {
      // Le focus natif est normalement déjà restauré. Ne pas reprendre le
      // focus si une autre commande a été utilisée avant l'événement close.
      const currentFocus = documentTarget.activeElement;
      if (!trigger.hidden && !trigger.disabled &&
          (currentFocus === documentTarget.body || closedDialog.contains(currentFocus))) {
        trigger.focus();
      }
    }
    openSettings.addEventListener("click", () => {
      if (!dialog.open) {
        if (moreList?.contains(openSettings)) setMoreOpen(false, true);
        else openSettings.focus();
        dialog.showModal();
      }
    });
    dialog.addEventListener("keydown", event => { if (event.key === "Escape") event.stopPropagation(); });
    dialog.querySelector(".app-modal-close").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => restoreDialogFocus(dialog, moreList?.contains(openSettings) ? moreButton : openSettings));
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
    const integrationGroup = header.querySelector(".integration-menu");
    const integrationButton = header.querySelector("#toggle-integrations");
    const integrationList = header.querySelector("#integrations-menu-list");
    const aiButton = header.querySelector("#toggle-ai");
    const aiIcon = aiButton.querySelector("img");
    const integrationDialog = header.querySelector("#integration-dialog");
    const kraaft = integrationList.querySelector('[data-integration="Kraaft"]');

    function setIntegrationsOpen(open) {
      if (integrationList.hidden === !open) return;
      integrationList.hidden = !open;
      integrationButton.setAttribute("aria-expanded", String(open));
      positionMenus();
    }
    function availableIntegrations() {
      return [...integrationList.querySelectorAll("button:not(:disabled)")]
        .filter(button => button.getClientRects().length);
    }
    function openIntegrations(last = false) {
      if (integrationButton.disabled || integrationButton.hidden) return;
      setIntegrationsOpen(true);
      const items = availableIntegrations();
      items[last ? items.length - 1 : 0]?.focus();
    }
    integrationButton.addEventListener("click", () => {
      if (integrationList.hidden) openIntegrations();
      else setIntegrationsOpen(false);
    });
    integrationGroup.addEventListener("keydown", event => {
      if (event.target === integrationButton && ["ArrowDown", "ArrowUp"].includes(event.key)) {
        event.preventDefault();
        openIntegrations(event.key === "ArrowUp");
      } else if (!integrationList.hidden && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setIntegrationsOpen(false);
        integrationButton.focus();
      } else if (!integrationList.hidden && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const items = availableIntegrations();
        const index = items.indexOf(documentTarget.activeElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
          (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }
    });
    integrationGroup.addEventListener("focusout", event => {
      if (event.relatedTarget && !integrationGroup.contains(event.relatedTarget)) setIntegrationsOpen(false);
    });
    documentTarget.addEventListener("click", event => {
      if (!integrationGroup.contains(event.target)) setIntegrationsOpen(false);
    });
    integrationList.addEventListener("click", event => {
      const item = event.target.closest("button");
      if (!item || item.disabled || integrationList.hidden) return;
      setIntegrationsOpen(false);
      integrationButton.focus();
      if (item.dataset.integration) {
        integrationDialog.querySelector("#integration-title").textContent = item.dataset.integration;
        integrationDialog.showModal();
      }
    });
    integrationDialog.addEventListener("keydown", event => {
      // Échap ferme le dialogue natif sans atteindre les panneaux de Carte.
      if (event.key === "Escape") event.stopPropagation();
    });
    integrationDialog.querySelector(".app-modal-close").addEventListener("click", () => integrationDialog.close());
    integrationDialog.addEventListener("close", () => restoreDialogFocus(integrationDialog, integrationButton));
    windowTarget.addEventListener("gemapi:session", event => {
      integrationButton.disabled = !event.detail?.context;
      setIntegrationsOpen(false);
      if (integrationDialog.open) integrationDialog.close();
    });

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
    showNetworkState({ status: "unknown", offline: null });

    function applyCapabilities() {
      const standalone = isStandalone(windowTarget);
      current = capabilities({
        interfaceType,
        width: documentTarget.documentElement.clientWidth || windowTarget.innerWidth,
        standalone,
      });
      header.dataset.runtime = standalone ? "standalone" : "web";
      if (more && standalone && !moreList.contains(openSettings)) {
        more.hidden = false;
        moreList.append(openSettings, accountButton);
      } else if (more && !standalone && moreList.contains(openSettings)) {
        const restore = more.contains(documentTarget.activeElement);
        setMoreOpen(false);
        actions.insertBefore(openSettings, networkButton);
        actions.insertBefore(accountButton, more);
        more.hidden = true;
        if (restore) openSettings.focus();
      }
      if (interfaceType === "map") {
        header.querySelector('[data-tool-action="offline-consultation"]').textContent = standalone ? "Dossier terrain" : "Préparer le hors ligne…";
        dialog.querySelector("#settings-title").textContent = standalone ? "Paramètres terrain" : "Paramètres de Carte";
      }
      // Le bouton de l'assistant reste le même élément et conserve ses écouteurs.
      if (standalone && aiButton.parentElement !== integrationGroup) {
        setIntegrationsOpen(false);
        if (integrationDialog.open) integrationDialog.close();
        integrationGroup.append(aiButton);
        aiButton.classList.add("menu-button");
        aiButton.removeAttribute("role");
        aiButton.removeAttribute("tabindex");
        aiIcon.remove();
      } else if (!standalone && aiButton.parentElement !== integrationList) {
        integrationList.insertBefore(aiButton, kraaft);
        aiButton.classList.remove("menu-button");
        aiButton.setAttribute("role", "menuitem");
        aiButton.tabIndex = -1;
        aiButton.prepend(aiIcon);
      }
      integrationButton.hidden = standalone;
      aiButton.setAttribute("aria-label", "Mistral AI");
      aiButton.querySelector(".ai-label").textContent = standalone && windowTarget.innerWidth < 700 ? "IA" : "Mistral AI";
      showNetworkIcon();
      header.dataset.canAccessData = String(current.canAccessData);
      if (current.canShowInterfaceSwitch) {
        const destination = CONFIG[interfaceType].switchHref;
        brand.setAttribute("href", destination);
        brand.setAttribute("aria-label", interfaceType === "map" ? "Base" : "Carte");
        brand.removeAttribute("aria-disabled");
        brand.title = "Ouvrir " + CONFIG[interfaceType].switchLabel;
      } else {
        brand.removeAttribute("href");
        brand.setAttribute("aria-disabled","true");
        brand.setAttribute("aria-label","gemapi.app");
        brand.title = "gemapi.app";
      }
      if (interfaceType === "map") dialog.querySelector("#map-settings-host").hidden = !standalone;
      desktopTools.forEach((item) => { item.hidden = !current.canUseDesktopMapTools; });
      documentTarget.querySelectorAll('[data-capability="external-map-layers"]').forEach((item) => {
        item.hidden = !current.canShowExternalMapLayers;
      });
      fieldTools.forEach((item) => { item.hidden = !current.canUseFieldMapTools; });
      if (interfaceType === "data" && !current.canAccessData && !redirected) {
        redirected = true;
        windowTarget.location.replace("/carte");
      }
      documentTarget.dispatchEvent(new windowTarget.CustomEvent("gemapi-dev:header-capabilities", {
        detail: current,
      }));
      return current;
    }

    const dropdowns = [...header.querySelectorAll(".create-menu, .tools-menu, .integration-menu")].map(group => ({
      button: group.querySelector("button[aria-controls]"),
      menu: group.querySelector('[role="menu"]'),
    }));
    function positionMenus() {
      for (const pair of dropdowns)
        positionMenu({...pair, header, windowTarget, documentTarget});
      if (moreList) positionMenu({button:moreButton, menu:moreList, header, windowTarget, documentTarget});
    }
    viewport.addEventListener("scroll", positionMenus, { passive: true });
    documentTarget.addEventListener("DOMContentLoaded", applyCapabilities, {once:true});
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
    DATA_MIN_WIDTH,
    capabilities,
    createController,
    isStandalone,
    networkStateLabel,
    networkStateIcon,
    normalizeNetworkState,
    positionMenu,
    render,
  };
});
