/* Formulaire PostgreSQL commun à l’accueil, à Carte et à Base. */
(() => {
  "use strict";
  const host = document.querySelector("#session-login");
  const options = {method:"POST", credentials:"same-origin", cache:"no-store",
    headers:{"Content-Type":"application/json", "X-Gemapi-CSRF":"1"}};

  function show(connected, message = "") {
    host.hidden = false;
    if (host.childElementCount) {
      const status = host.querySelector("[role=status]");
      if (status?.hasAttribute("data-session-message")) status.textContent = message;
      return;
    }
    host.innerHTML = `<div class="session-login-card">
    <img src="/branding/cartouche.png" width="1200" height="400" alt="gemapi.app">
    <h1>Connexion</h1>
    <form method="post" autocomplete="off">
      <label for="login">Identifiant PostgreSQL</label>
      <input id="login" required autocapitalize="none" spellcheck="false" maxlength="63">
      <label for="password">Mot de passe</label>
      <input id="password" type="password" required autocomplete="off">
      <p role="status" aria-live="polite" data-session-message></p>
      <button disabled>Se connecter</button>
      <button type="button" class="cancel-recovery" hidden>Annuler</button>
    </form>
      <button type="button" class="local-field-entry" hidden>Récupérer un ancien dossier</button>
    </div>`;
    const form = host.querySelector("form");
    const login = form.querySelector("#login"), password = form.querySelector("#password");
    const submit = form.querySelector("button"), status = form.querySelector("[role=status]");
    const cancel = form.querySelector(".cancel-recovery");
    let edited = false, confirmation = null;
    status.textContent = message;
    function resetRecovery() {
      confirmation = null;
      cancel.hidden = true;
      status.textContent = "";
      submit.textContent = "Se connecter";
    }
    cancel.onclick = () => { resetRecovery(); password.value = ""; password.focus(); };
    login.addEventListener("input", resetRecovery);
    form.addEventListener("input", () => { edited = true; });
    form.addEventListener("reset", () => { edited = true; });
    if (navigator.onLine) fetch("/api/auth/demo", options).then(async response => {
      if (!response.ok) return;
      const demo = await response.json();
      if (form.isConnected && !edited && demo.login && !login.value && !password.value) {
        login.value = demo.login;
        password.value = demo.password;
      }
    }).catch(() => {});
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (submit.disabled) return;
      edited = true;
      status.removeAttribute("data-session-message");
      submit.disabled = cancel.disabled = login.readOnly = true;
      status.textContent = "Connexion en cours…";
      try {
        const request = fetch("/api/auth/login", {...options,
          body:JSON.stringify({login:login.value, password:password.value,
            ...(confirmation ? {confirmation} : {})})});
        password.value = "";
        const response = await request;
        if (!response.ok) {
          const error = await response.json();
          resetRecovery();
          status.textContent = error.detail || "Connexion impossible.";
          if (response.status === 409 && error.confirmation) {
            confirmation = error.confirmation;
            const minutes = Math.floor(error.idle_seconds / 60);
            const duration = minutes ? minutes + " min" : "moins d’une minute";
            status.textContent += " La session la moins récente est inactive depuis " + duration +
              ". Sa fermeture déconnectera les onglets ou l’appareil concernés. " +
              "Pour confirmer, ressaisissez le mot de passe dans la minute.";
            submit.textContent = "Fermer cette session et me connecter";
            cancel.hidden = false;
          }
          password.focus();
          return;
        }
        try { localStorage.removeItem("gemapi:projection-active"); } catch {}
        await connected();
        if (form.isConnected && document.querySelector("[data-technical-shell]"))
          status.textContent = "La session n’a pas pu être vérifiée.";
      } catch {
        status.textContent = "Serveur inaccessible. Vérifiez la connexion.";
      } finally {
        submit.disabled = cancel.disabled = login.readOnly = false;
      }
    });
    submit.disabled = false;
  }
  function hide() {
    host.hidden = true;
    host.replaceChildren();
  }
  // Seule l’existence du coffre est consultée. Le code personnel reste nécessaire pour l’ouvrir.
  async function hasLocalFolder() {
    try {
      if (!indexedDB.databases) return null; // Permettre l’essai du code sur les navigateurs sans inventaire.
      return (await indexedDB.databases()).some(db => db.name?.startsWith("gemapi-terrain-v1-"));
    } catch { return false; }
  }
  function localEntry(action, label = "Récupérer un ancien dossier") {
    const button = host.querySelector(".local-field-entry");
    if (button) { button.textContent = label; button.hidden = !action; button.onclick = action; }
  }
  function reason(body, status) {
    if (body?.session_lost) return "Session expirée ou fermée. Reconnectez-vous.";
    return status === 403 ? "Compte non autorisé dans cette instance." : "";
  }
  window.SessionLogin = {show, hide, hasLocalFolder, localEntry, reason};
  if (document.querySelector("[data-technical-shell]")) return;
  const channel = new BroadcastChannel("gemapi-session");
  let generation = 0;
  function enter() {
    const search = EntityNavigation.mapSearch(location.search);
    const path = new URLSearchParams(location.search).get("retour") === "base" ? "/base" : "/carte";
    location.replace(search ? path + "?" + search : path);
  }
  async function check() {
    const attempt = ++generation;
    host.innerHTML = `<div class="session-login-card">
      <p role="status">Vérification de la session…</p>
      <button type="button" hidden>Réessayer</button>
      <button type="button" class="local-field-entry" hidden>Récupérer un ancien dossier</button>
    </div>`;
    hasLocalFolder().then(exists => {
      if (attempt === generation && exists !== false)
        localEntry(() => location.assign("/carte#terrain-local"));
    });
    try {
      const response = await fetch("/api/auth/me", {credentials:"same-origin", cache:"no-store",
        signal:AbortSignal.timeout(15000)});
      const identity = response.ok || response.status === 401 ? await response.json() : null;
      if (attempt !== generation) return;
      if (response.ok && identity?.context) return enter();
      if ([401,403].includes(response.status)) {
        try { localStorage.removeItem("gemapi:projection-active"); } catch {}
        const local = host.querySelector(".local-field-entry").onclick;
        host.replaceChildren();
        show(() => { channel.postMessage("changed"); enter(); }, reason(identity, response.status));
        localEntry(local);
        return;
      }
    } catch { /* La session n'est pas nécessairement expirée. */ }
    if (attempt !== generation) return;
    try {
      if (localStorage.getItem("gemapi:projection-active")) return location.replace("/carte");
    } catch {}
    host.querySelector("[role=status]").textContent = navigator.onLine ?
      "Serveur indisponible. Impossible de vérifier la session." : "Hors connexion.";
    const retry = host.querySelector("button");
    retry.hidden = false;
    retry.onclick = check;
  }
  channel.onmessage = check;
  addEventListener("online", () => { if (!host.querySelector("form")) void check(); });
  addEventListener("pageshow", event => { if (event.persisted) void check(); });
  addEventListener("pagehide", () => { generation++; host.replaceChildren(); });
  void check();
})();
