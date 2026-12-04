/* Coffre terrain personnel. Seuls les blocs authentifiés passent dans IndexedDB. */
(() => {
  "use strict";
  const enc = new TextEncoder(),
    dec = new TextDecoder();
  const format = "gemapi-terrain-v1";
  // En cas de quota plein, garder les blocs chiffrés tant que le navigateur garde l’onglet.
  const waiting = new Map();
  addEventListener("beforeunload", (event) => {
    if (waiting.size) event.preventDefault();
  });
  const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  function newCode() {
    return hex(crypto.getRandomValues(new Uint8Array(16)))
      .match(/.{4}/g)
      .join("-");
  }
  async function open(code, initial) {
    if (!globalThis.isSecureContext || !crypto.subtle || !navigator.locks || !indexedDB)
      throw new Error(
        "Le stockage chiffré exige un navigateur en contexte sécurisé avec IndexedDB et Web Locks.",
      );
    const text = code.trim().replaceAll("-", "").toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(text)) throw new Error("Code personnel incorrect.");
    const bytes = Uint8Array.from(text.match(/../g), (n) => parseInt(n, 16));
    const material = await crypto.subtle.importKey("raw", bytes, "HKDF", false, ["deriveKey"]);
    const id = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
    bytes.fill(0);
    const name = format + "-" + id,
      context = enc.encode(format + "|" + location.origin + "|" + id);
    let key = await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: context, info: enc.encode("stockage-local") },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    if (!initial && indexedDB.databases && !(await indexedDB.databases()).some((db) => db.name === name))
      throw new Error("Aucun dossier accessible avec ce code.");
    const store = LocalProjection.createStore({ name });
    let closed = false;
    const savedMedia = new Set();
    function live() {
      if (closed) throw new Error("Dossier verrouillé.");
    }
    async function seal(label, bytes) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: enc.encode(name + "|" + label) },
        key,
        bytes,
      );
      return { iv, ciphertext };
    }
    async function unseal(label, block) {
      live();
      try {
        const data = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: block.iv, additionalData: enc.encode(name + "|" + label) },
          key,
          block.ciphertext,
        );
        live();
        return data;
      } catch {
        throw Object.assign(
          new Error("Le dossier reste verrouillé. Vérifiez le code personnel et l’intégrité des données."),
          { name: "VaultIntegrityError" },
        );
      }
    }
    async function read() {
      const row = await store.sealedRead();
      if (!row) return null;
      const data = JSON.parse(dec.decode(await unseal("dossier:" + row.revision, row.sealed)));
      if (data.format !== 1)
        throw new Error(
          "Cette version du dossier nécessite une application compatible. Le dossier reste verrouillé.",
        );
      return { revision: row.revision, data };
    }
    try {
      if (initial) {
        await navigator.locks.request(name, async () => {
          if (await store.sealedRead()) throw new Error("Ce dossier existe déjà.");
          await store.sealedWrite(0, await seal("dossier:1", enc.encode(JSON.stringify(initial))));
        });
      } else if (!(await read())) throw new Error("Aucun dossier accessible avec ce code.");
      await navigator.locks.request(name, async () => {
        const pending = waiting.get(name);
        if (pending) {
          await store.sealedWrite(pending.expected, pending.block, pending.media);
          waiting.delete(name);
        }
      });
    } catch (e) {
      closed = true;
      key = null;
      await store.close();
      throw e;
    }
    return {
      async read() {
        live();
        return (await read()).data;
      },
      async update(change, assets = []) {
        live();
        return navigator.locks.request(name, async () => {
          live();
          const pending = waiting.get(name);
          if (pending) {
            await store.sealedWrite(pending.expected, pending.block, pending.media);
            waiting.delete(name);
          }
          const current = await read();
          const result = change(current.data);
          const encrypted = [];
          for (const { id, blob } of new Map(assets.map((a) => [a.id, a])).values()) {
            if (savedMedia.has(id)) continue;
            encrypted.push({ id, sealed: await seal("media:" + id, await blob.arrayBuffer()) });
          }
          const block = await seal(
            "dossier:" + (current.revision + 1),
            enc.encode(JSON.stringify(current.data)),
          );
          live();
          try {
            await store.sealedWrite(current.revision, block, encrypted);
            for (const item of encrypted) savedMedia.add(item.id);
          } catch (e) {
            if (["QuotaExceededError", "UnknownError"].includes(e.name))
              waiting.set(name, { expected: current.revision, block, media: encrypted });
            throw e;
          }
          return result;
        });
      },
      async file(meta) {
        live();
        const row = await store.sealedRead(meta.ref);
        if (!row) throw new Error("L’original local est indisponible.");
        return new File([await unseal("media:" + meta.ref, row.sealed)], meta.nom, { type: meta.type });
      },
      close() {
        closed = true;
        key = null;
        return store.close();
      },
    };
  }
  window.FieldVault = { newCode, open };
})();
