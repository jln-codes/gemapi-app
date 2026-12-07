/* Le vecteur PostgreSQL est relu à chaque reconnexion avec la session courante. */
(() => {
  "use strict";
  let context, controller, retry, revisions, baseline, resolveBaseline;
  let ready = false, uncertain = false;
  const changed = new Set();

  function flush() {
    if (!ready || !changed.size) return;
    const families = [...changed];
    changed.clear();
    dispatchEvent(new CustomEvent("gemapi:modifications", {detail: {context, families}}));
  }

  function start(scope) {
    if (context === scope) return;
    resolveBaseline?.();
    context = scope;
    changed.clear();
    revisions = null;
    ready = uncertain = false;
    baseline = new Promise(resolve => { resolveBaseline = resolve; });
    void connect();
  }
  async function connect() {
    clearTimeout(retry);
    controller?.abort();
    if (!context || document.hidden || !navigator.onLine) return;
    const captured = context, request = controller = new AbortController();
    try {
      const response = await fetch("/api/consultation/modifications", {
        headers: {"X-Gemapi-Context": captured}, credentials: "same-origin", cache: "no-store",
        signal: request.signal,
      });
      if ([401,403,409].includes(response.status)) {
        dispatchEvent(new Event("gemapi:access-lost"));
        return;
      }
      if (!response.ok) throw new Error();
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = "";
      while (!request.signal.aborted) {
        const {value, done} = await reader.read();
        if (done || request.signal.aborted) break;
        pending += value;
        let end;
        while ((end = pending.indexOf("\n\n")) !== -1) {
          const frame = pending.slice(0, end);
          pending = pending.slice(end + 2);
          if (!frame.startsWith("data: ")) continue;
          const next = JSON.parse(frame.slice(6));
          if (request.signal.aborted || captured !== context) return;
          for (const key of Object.keys(next)) {
            if (revisions ? revisions[key] !== next[key] : uncertain) changed.add(key);
          }
          revisions = next;
          resolveBaseline();
          flush();
        }
      }
    } catch (error) {
      if (request.signal.aborted) return;
    } finally {
      if (!request.signal.aborted && captured === context) retry = setTimeout(connect, 1500);
    }
  }
  window.GemapiChanges = {
    async beforeRead(scope) {
      start(scope);
      let timer;
      // Un proxy peut retarder le premier événement. Dans ce cas, autoriser
      // l’ouverture puis rattraper les lectures au premier vecteur disponible.
      try {
        await Promise.race([baseline, new Promise(done => { timer = setTimeout(done, 3000); })]);
        if (context === scope && !revisions) uncertain = true;
      } finally { clearTimeout(timer); }
    },
    ready(scope) {
      if (context !== scope) return;
      ready = true;
      flush();
    },
  };
  addEventListener("gemapi:session", event => start(event.detail?.context));
  document.addEventListener("visibilitychange", connect);
  addEventListener("online", connect);
  addEventListener("offline", connect);
})();
