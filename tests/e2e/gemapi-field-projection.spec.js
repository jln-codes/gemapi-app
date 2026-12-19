const {test, expect} = require("@playwright/test");
const path = require("node:path");

test.use({serviceWorkers:"block"});
test("projection IndexedDB atomique et réutilisation des originaux estimés", async ({page}) => {
  await page.goto("/api/config");
  await page.addScriptTag({path:path.resolve("webapp/frontend/js/field-projection.js")});
  const result = await page.evaluate(async () => {
    const identity = {
      proprietaire: "a".repeat(64), modele:"b".repeat(32), version_modele:907, srid:2154,
      instance:crypto.randomUUID(), generation:crypto.randomUUID(),
    };
    const owners = [identity, {...identity, proprietaire:"c".repeat(64)}];
    const stores = await Promise.all(owners.map(value => FieldProjection.open(value)));
    const photoId = "00000000-0000-0000-0000-000000000001";
    const damId = "00000000-0000-0000-0000-000000000002";
    const choice = [{famille:"digues", id:damId}];
    const photograph = { id: photoId, version: "p1", octets: 3 };
    let revision = "d".repeat(64);
    let interruption = false;
    let changed = false;
    let downloads = 0;
    async function request(body) {
      if (body.champ) {
        return {empreinte:revision, items:[{id:"RefUrgence:99", label:"Indéfini", revision}], suite:null};
      }
      if (body.famille) {
        if (body.famille === "photos" && interruption) throw new TypeError("Socket interrompu");
        const id = body.famille === "digues" ? damId : photoId;
        return {empreinte:revision, items:[{id, revision, champs:{designation:"Témoin"}}], suite:null};
      }
      const limit = body.photos_par_album || 0;
      return {
        empreinte:revision, identite:identity, effectifs:{digues:1, photos:1},
        formulaires:{observations:{champs:[{name:"urgence_id", reference:"urgences"}]}},
        estimation:{fiches:2, photos:limit, octets_donnees:200, octets_photos:limit*3, octets_total:200+limit*3,
                    originaux:limit ? [photograph] : []},
      };
    }
    const isCurrent = () => !changed;
    const readOriginal = async plan => { downloads++; return {version:plan.version, blob:new Blob(["jpg"])}; };
    const workflow = {isCurrent, readOriginal};
    const store = stores[0];
    const first = await store.estimate(choice, 1, request, isCurrent);
    const beforeConfirm = await store.readActive();
    await store.prepare(first, request, workflow);
    const active = await store.readActive();

    revision = "e".repeat(64);
    interruption = true;
    const update = await store.estimate(choice, 1, request, isCurrent);
    let rejected = false;
    try { await store.prepare(update, request, workflow); }
    catch (error) { rejected = error instanceof TypeError; }
    const afterFailure = await store.readActive();
    interruption = false;
    await store.prepare(update, request, workflow);
    const afterResume = await store.get("digues", damId);
    const cachedPhoto = await store.original(photoId);
    const [option] = await store.references("urgences");

    changed = true;
    let oldAccountRejected = false;
    try { await store.prepare(update, request, workflow); }
    catch { oldAccountRejected = true; }
    const otherOwner = await stores[1].get("digues", damId);
    stores.forEach(item => item.close());
    return { beforeConfirm, rejected, preserved:active.generation === afterFailure.generation,
      revised:afterResume.revision, photo:await cachedPhoto.blob.text(), downloads, cached:update.cached,
      oldAccountRejected, otherOwner:otherOwner ?? null, option:option.id };
  });
  expect(result).toEqual({beforeConfirm:null, rejected:true, preserved:true,
    revised:"e".repeat(64), photo:"jpg", downloads:1, cached:3,
    oldAccountRejected:true, otherOwner:null, option:"RefUrgence:99"});
});

test("estimation et préparation réellement servies par PostgreSQL 907", async ({page,context,baseURL}) => {
  test.skip(!process.env.GEMAPI_TEST_PASSWORD, "PostgreSQL éphémère requis.");
  test.setTimeout(180000);
  const headers = {Origin:baseURL,"X-Gemapi-CSRF":"1"};
  const logged = await context.request.post("/api/auth/login", {
    headers,data:{login:"lecteur",password:process.env.GEMAPI_TEST_PASSWORD},
  });
  expect(logged.status()).toBe(200);
  headers["X-Gemapi-Context"] = (await logged.json()).context;
  try {
    await page.goto("/api/config");
    await page.addScriptTag({path:path.resolve("webapp/frontend/js/field-projection.js")});
    const result = await page.evaluate(async (context) => {
      const sessionHeaders = {"X-Gemapi-Context":context};
      async function send(url, body) {
        const response = await fetch(url, {
          method:body ? "POST" : "GET",
          headers:body ? {...sessionHeaders,"X-Gemapi-CSRF":"1","Content-Type":"application/json"} : sessionHeaders,
          body:body ? JSON.stringify(body) : undefined,
        });
        if (!response.ok) throw new Error(url + " " + response.status);
        return response.json();
      }
      const choice = (await send("/api/digues")).features.map(feature => ({
        famille:"digues", id:feature.properties.id || feature.id,
      }));
      const projection = await FieldProjection.open(await send("/api/terrain/identite"));
      const isCurrent = () => true;
      const request = body => send("/api/terrain/perimetre", body);
      try {
        const started = performance.now();
        const plan = await projection.estimate(choice, 1, request, isCurrent);
        const estimateMs = Math.round(performance.now()-started);
        const plan0 = await projection.estimate(choice, 0, request, isCurrent);
        const downloadStarted = performance.now();
        let downloaded = 0;
        await projection.prepare(plan, request, {isCurrent, readOriginal:async ({id}) => {
          const response = await fetch("/api/photos/" + id + "/content", {headers:sessionHeaders});
          if (!response.ok) throw new Error("Original indisponible");
          downloaded++;
          return {version:response.headers.get("ETag"),blob:await response.blob()};
        }});
        const retained = (await projection.readActive()).manifest.estimation;
        return {found:!!(await projection.get("digues",choice[0].id)),
          count:retained.fiches, allMetadata:retained.fiches === plan0.manifest.estimation.fiches,
          downloaded, photos:retained.photos, bytes:retained.octets_total,
          options:(await projection.references("urgences")).length, estimateMs,
          preparationMs:Math.round(performance.now()-downloadStarted)};
      } finally { projection.close(); }
    }, headers["X-Gemapi-Context"]);
    expect(result.found).toBe(true);
    expect(result.count).toBeGreaterThan(100);
    expect(result.allMetadata).toBe(true);
    expect(result.downloaded).toBe(result.photos);
    expect(result.photos).toBeGreaterThan(0);
    expect(result.bytes).toBeGreaterThan(0);
    expect(result.options).toBeGreaterThan(0);
    console.log("Projection REC-12", result);
  } finally {
    await context.request.post("/api/auth/logout", {headers});
  }
});
