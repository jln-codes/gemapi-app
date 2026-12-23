// La session PostgreSQL gouverne les échanges réseau. La projection reste locale pendant une coupure.
(() => {
  "use strict";
  const button = document.querySelector("#session-account");
  if (!button) return;
  const notice = document.querySelector(".technical-access-status");
  const status = document.querySelector("#status");
  const channel = new BroadcastChannel("gemapi-session");
  const screen = document.body;
  const isMap = screen.dataset.interface === "map";
  let identity = null, signingOut = false;
  // Cet indicateur de l’onglet restitue la carte locale après rechargement.
  // Seule la réponse de /api/auth/me accorde les capacités PostgreSQL.
  let fieldAvailable = false;
  try { fieldAvailable = sessionStorage.getItem("gemapi-field-session") === "1"; } catch {}
  let choice = "auto";
  let requestLocal = location.hash === "#terrain-local";
  let generation = 0;
  let pendingRefresh;
  let retry;
  let lastActivity = 0;
  let activityInterval = 30000;
  let sessionMessage = "";
  const options = {credentials: "same-origin", cache: "no-store"};

  function rememberFieldSession(available) {
    fieldAvailable = available;
    try {
      if (available) sessionStorage.setItem("gemapi-field-session", "1");
      else sessionStorage.removeItem("gemapi-field-session");
    } catch { /* La carte reste disponible dans l’onglet si le stockage est saturé. */ }
  }

  function showWorkspace() {
    if (!screen.hasAttribute("data-session-screen")) return;
    SessionLogin.hide();
    delete screen.dataset.sessionScreen;
    dispatchEvent(new Event("resize"));
  }
  function showLogin(state) {
    if (screen.dataset.sessionScreen !== "login") {
      for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
      screen.dataset.sessionScreen = "login";
    }
    const message = state === "offline"
      ? (navigator.onLine ? "Serveur indisponible." : "Hors connexion.")
      : sessionMessage;
    SessionLogin.show(async () => {
      channel.postMessage("changed");
      generation++;
      await refresh();
    }, message);
  }
  function fieldEntry() {
    if (!isMap) { location.assign("/carte#terrain-local"); return; }
    choice = "field";
    showWorkspace();
    FieldTerrain.show();
  }
  async function present(state) {
    if (state === "authenticated" || (choice === "field" && state !== "checking")) {
      showWorkspace();
      return;
    }
    if (state === "checking") return;
    if (state === "anonymous" || choice === "login" || !isMap) showLogin(state);
    if (!requestLocal && state === "offline" && isMap && (fieldAvailable || window.FieldTerrain?.local) && choice === "auto") {
      showWorkspace();
      return;
    }
    const captured = generation;
    const folder = await SessionLogin.hasLocalFolder();
    if (captured !== generation || identity || choice === "field") return;
    if (folder !== false && requestLocal && isMap) {
      requestLocal = false;
      history.replaceState(history.state, "", location.pathname + location.search);
      fieldEntry();
    } else if (isMap && state === "offline" && choice === "auto" && folder) {
      showWorkspace();
    } else {
      showLogin(state);
      if (folder !== false) SessionLogin.localEntry(fieldEntry);
      else if (isMap && fieldAvailable && state === "offline")
        SessionLogin.localEntry(() => { choice = "auto"; showWorkspace(); }, "Revenir à la carte hors ligne");
      else SessionLogin.localEntry(null);
    }
  }
  function showAccountAction(state) {
    if (state === "anonymous") window.HeritageSelectionSync?.clearScope();
    button.dataset.state = state;
    const connected = state === "authenticated", pending = state === "checking";
    button.title = pending ? "Vérification de la session" : connected ? "Se déconnecter" : "Se connecter";
    button.setAttribute("aria-label", pending ? button.title :
      connected ? "Connecté à PostgreSQL — Se déconnecter" : "Déconnecté de PostgreSQL — Se connecter");
    button.disabled = pending || signingOut;
    button.querySelector(".header-command-label").textContent = button.title;
    dispatchEvent(new CustomEvent("gemapi:account-state", {detail:state}));
    if (!pending) dispatchEvent(new CustomEvent("gemapi-dev:network-state", {
      detail: {status: state === "offline" ? "offline" : "online"},
    }));
    if (notice) notice.hidden = state !== "anonymous";
    void present(state);
  }
  function clear(state = "checking") {
    if (state === "offline" && identity)
      window.dispatchEvent(new CustomEvent("gemapi:interruption", {detail:identity.context}));
    if(identity) window.dispatchEvent(new Event("gemapi:suspend-edition"));
    generation++;
    clearTimeout(retry);
    window.InterPageBus?.close();
    window.InterPageBus = null;
    identity = null;
    lastActivity = 0;
    showAccountAction(state);
    window.dispatchEvent(new CustomEvent("gemapi:session", {detail:null}));
  }
  async function unavailable() {
    const capture = generation;
    if (isMap && choice === "auto" && await FieldTerrain.offline().catch(() => false)) {
      if (generation !== capture) return;
      showAccountAction("offline");
      showWorkspace();
      clearTimeout(retry);
      if (navigator.onLine && !document.hidden) retry = setTimeout(refresh,3000);
      return;
    }
    if (generation !== capture) return;
    if (button.dataset.state !== "offline") clear("offline");
    else showAccountAction("offline");
    if (navigator.onLine && !document.hidden) retry = setTimeout(refresh, 3000);
  }
  function refresh() {
    if (signingOut) return;
    clearTimeout(retry);
    if (pendingRefresh?.generation === generation) return pendingRefresh.promise;
    const attempt = {generation: ++generation};
    pendingRefresh = attempt;
    attempt.promise = readIdentity(attempt.generation).finally(() => {
      if (pendingRefresh === attempt) pendingRefresh = null;
    });
    return attempt.promise;
  }
  async function readIdentity(captured) {
    try {
      const res = await fetch("/api/auth/me", {...options, signal:AbortSignal.timeout(15000)});
      const body = res.ok || res.status === 401 ? await res.json() : null;
      const next = res.ok ? body : null;
      if (captured !== generation) return;
      if (!next?.context) {
        if ([401,403].includes(res.status)) {
          sessionMessage = SessionLogin.reason(body, res.status);
          dispatchEvent(new Event("gemapi:field-forget"));
          rememberFieldSession(false);
          if (button.dataset.state !== "anonymous") clear("anonymous");
          else showAccountAction("anonymous");
        } else unavailable();
        return;
      }
      sessionMessage = "";
      if (next.context !== identity?.context) {
        if (isMap) dispatchEvent(new Event("gemapi:field-forget"));
        clear();
        identity = next;
        rememberFieldSession(true);
        choice = "auto";
        showAccountAction("authenticated");
        const source = isMap ? "map" : "data";
        const bus = window.InterPageBusFactory?.createBus(source, {BroadcastChannelClass: BroadcastChannel,
          channelName: "gemapi:carte-base:" + next.context});
        window.InterPageBus = bus;
        window.dispatchEvent(new CustomEvent("gemapi:session", {detail:next}));
        if (isMap && requestLocal) {
          requestLocal = false;
          history.replaceState(history.state, "", location.pathname + location.search);
          FieldTerrain.show();
        }
      } else {
        window.FieldTerrain?.restored();
        showAccountAction("authenticated");
      }
      activityInterval = Number(res.headers.get("X-Gemapi-Activity-Interval")) || 30000;
    } catch {
      if (captured === generation) unavailable();
    }
  }
  function submit(path) {
    return fetch("/api/auth/" + path, {...options, method: "POST", signal:AbortSignal.timeout(10000),
      headers: {"X-Gemapi-CSRF": "1", "X-Gemapi-Context": identity.context}});
  }
  async function activity(event) {
    if (signingOut || !event.isTrusted || !identity || Date.now() - lastActivity < activityInterval) return;
    lastActivity = Date.now();
    const captured = generation;
    try {
      const res = await submit("activity");
      if (!res.ok && captured === generation) await refresh();
    } catch { if (generation === captured) unavailable(); }
  }
  button.addEventListener("click", async () => {
    if (button.disabled || signingOut) return;
    if (!identity || button.dataset.state==="offline") {
      choice = "login";
      showLogin(button.dataset.state);
      void present(button.dataset.state);
      return;
    }
    // Interroger les protections déjà enregistrées par les éditeurs
    // avant de révoquer la session. L’écran de connexion reste dans le même onglet.
    if (!dispatchEvent(new Event("beforeunload", {cancelable:true}))) {
      alert("Enregistrez ou fermez la saisie avant de vous déconnecter.");
      return;
    }
    signingOut = true;
    button.disabled = true;
    generation++;
    try {
      const res = await submit("logout");
      if (res.ok) {
        dispatchEvent(new Event("gemapi:field-forget"));
        try { localStorage.removeItem("gemapi:projection-active"); } catch {}
        rememberFieldSession(false);
        requestLocal = false;
        choice = "login";
        clear();
        channel.postMessage("changed");
        location.replace("/");
        return;
      } else {
        status.textContent = "La session a changé. Vérifiez la déconnexion.";
      }
    } catch { status.textContent = "Déconnexion non confirmée. Réessayez en ligne."; }
    signingOut = false;
    await refresh();
  });
  channel.onmessage = () => { choice = "auto"; clear(); void refresh(); };
  addEventListener("pagehide", () => {
    clear();
    SessionLogin.hide();
    screen.dataset.sessionScreen = "checking";
  });
  addEventListener("gemapi:access-lost", () => { clear(); void refresh(); });
  setInterval(() => { if (identity && !document.hidden) void refresh(); }, 30000);
  addEventListener("offline", () => {
    generation++; // Une réponse en vol avant la coupure ne peut pas rouvrir le shell.
    unavailable();
  });
  addEventListener("gemapi:network-failure",unavailable);
  addEventListener("online", refresh);
  addEventListener("DOMContentLoaded", refresh);
  addEventListener("pageshow", event => { if (event.persisted) void refresh(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void refresh(); });
  document.addEventListener("pointerdown", activity);
  document.addEventListener("keydown", activity);
})();
