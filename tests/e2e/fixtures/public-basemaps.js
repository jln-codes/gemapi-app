// Le catalogue de l'application reste réel. Seuls les TileJSON et les tuiles
// du service raster sont simulés, sans requête vers un fournisseur externe.
const tilePrefix = id => "/basemap/recette/" + id + "/";

async function servePublicBasemaps(page, context, baseURL) {
  const origin = new URL(baseURL).origin;
  const response = await context.request.get(baseURL + "/api/basemaps");
  if (!response.ok()) throw new Error("Catalogue de fonds indisponible");
  const catalogue = await response.json();
  const entries = catalogue.basemaps;
  const images = await page.evaluate(rows => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d");
    return rows.map((row, index) => {
      ctx.fillStyle = ["#e5e6e5", "#ebe9e3", "#dfe2db"][index];
      ctx.fillRect(0,0,1,1);
      return canvas.toDataURL("image/" + row.tile_format).split(",")[1];
    });
  }, entries);
  const calls = new Map(entries.map(entry => [entry.id, 0]));
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const descriptor = entries.find(entry => entry.delivery.url === url.pathname);
    if (descriptor) return route.fulfill({json:{tilejson:"3.0.0",
      tiles:[tilePrefix(descriptor.id) + "{z}/{x}/{y}." + descriptor.tile_format],
      minzoom:descriptor.zoom.native_min, maxzoom:descriptor.zoom.native_max,
      attribution:descriptor.attribution, format:descriptor.tile_format}});
    const index = entries.findIndex(entry => url.pathname.startsWith(tilePrefix(entry.id)));
    if (index === -1) return route.continue();
    const entry = entries[index];
    calls.set(entry.id, calls.get(entry.id) + 1);
    return route.fulfill({body:Buffer.from(images[index], "base64"), contentType:"image/" + entry.tile_format});
  });
  return {catalogue, calls};
}

module.exports = {servePublicBasemaps, tilePrefix};
