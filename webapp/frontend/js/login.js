/* Formulaire PostgreSQL commun à l’accueil, à Carte et à Base. */
(() => {
  "use strict";
  const host = document.querySelector("#session-login");
  const options = {method:"POST", credentials:"same-origin", cache:"no-store",
    headers:{"Content-Type":"application/json", "X-Gemapi-CSRF":"1"}};

  function show(connected) {
    host.hidden = false;
    if (host.childElementCount) return;
    host.innerHTML = `<div class="session-login-card">
    <img src="/branding/cartouche.png" width="1200" height="400" alt="gemapi.app">
    <h1>Connexion</h1>
    <form method="post" autocomplete="off">
      <label for="login">Identifiant PostgreSQL</label>
      <input id="login" required autocapitalize="none" spellcheck="false" maxlength="63">
      <label for="password">Mot de passe</label>
      <input id="password" type="password" required autocomplete="off">
      <button disabled>Se connecter</button>
      <p role="status" aria-live="polite"></p>
    </form>
      <button type="button" class="local-field-entry" hidden>Ouvrir le dossier terrain local</button>
    </div>`;
    const form = host.querySelector("form");
    const login = form.querySelector("#login"), password = form.querySelector("#password");
    const submit = form.querySelector("button"), status = form.querySelector("[role=status]");
    let edited = false;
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
      submit.disabled = true;
      status.textContent = "Connexion en cours…";
      try {
        const request = fetch("/api/auth/login", {...options,
          body:JSON.stringify({login:login.value, password:password.value})});
        password.value = "";
        const response = await request;
        if (!response.ok) {
          status.textContent = (await response.json()).detail || "Connexion impossible.";
          password.focus();
          return;
        }
        await connected();
        if (form.isConnected && document.querySelector("[data-technical-shell]"))
          status.textContent = "La session n’a pas pu être vérifiée.";
      } catch {
        status.textContent = "Serveur inaccessible. Vérifiez la connexion.";
      } finally {
        submit.disabled = false;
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
  function localEntry(action, label = "Ouvrir le dossier terrain local") {
    const button = host.querySelector(".local-field-entry");
    if (button) { button.textContent = label; button.hidden = !action; button.onclick = action; }
  }
  window.SessionLogin = {show, hide, hasLocalFolder, localEntry};
  if (document.querySelector("[data-technical-shell]")) return;
  show(() => {
    const channel = new BroadcastChannel("gemapi-session");
    channel.postMessage("changed");
    channel.close();
    const search = EntityNavigation.mapSearch(location.search);
    location.replace(new URLSearchParams(location.search).get("retour") === "base" ? "/base" : search ? "/carte?" + search : "/carte");
  });
  hasLocalFolder().then(exists => { if (exists !== false) localEntry(() => location.assign("/carte#terrain-local")); });
  addEventListener("pagehide", () => host.querySelector("form")?.reset());
})();
