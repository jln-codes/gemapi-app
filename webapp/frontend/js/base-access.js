// Une seule connexion par session. Les contrôleurs reçoivent une réponse complète
// uniquement si le contexte est toujours celui qui a commencé la lecture.
(() => {
  "use strict";
  let identity, controller, queue = Promise.resolve();
  function reset(next) {
    controller?.abort();
    controller = new AbortController(); identity = next; queue = Promise.resolve();
  }
  function request(url, options = {}) {
    const context = identity?.context, signal = controller?.signal;
    const check = () => {
      if (!context || identity?.context !== context || signal.aborted || options.signal?.aborted)
        throw new DOMException("Consultation interrompue", "AbortError");
    };
    const run = queue.then(async () => {
      const headers = new Headers(options.headers);
      headers.set("X-Gemapi-Context",context);
      if (["POST", "DELETE"].includes(options.method)) headers.set("X-Gemapi-CSRF","1");
      const requestSignal = options.signal ? AbortSignal.any([signal, options.signal]) : signal;
      for (const delay of [0,250,700]) {
        if (delay) await new Promise(resolve => setTimeout(resolve,delay));
        check();
        const res = await fetch(url,{...options, signal:requestSignal, headers, credentials:"same-origin", cache:"no-store"});
        const bytes = await res.arrayBuffer();
        check();
        const buffered = new Response(bytes.byteLength ? bytes : null,{status:res.status,headers:res.headers});
        if (res.ok) return buffered;
        const error = await buffered.clone().json().catch(() => ({}));
        check();
        const businessConflict = error.detail?.code === "revision_obsolete";
        if (res.status === 401 || (res.status === 409 && !businessConflict) || (res.status === 403 && error.detail === "Compte non autorisé dans cette instance.")) {
          dispatchEvent(new Event("gemapi:access-lost")); check();
        }
        if (res.status !== 503 || delay === 700 || !String(error.detail).startsWith("Capacité de connexion")) return buffered;
      }
    });
    queue = run.catch(() => {});
    return run;
  }
  async function json(url,options) {
    const response = await request(url,options);
    const payload = await response.json();
    if (!response.ok) throw new Error(typeof payload.detail === "string" ? payload.detail : "Lecture indisponible.");
    return payload;
  }
  window.BaseAccess = {reset,request,json};
})();
