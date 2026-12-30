async function waitForMapPreviews(page, panel, {quietMs, readyTimeout, basemapId}) {
  const state = await panel.evaluateHandle(el => ({el, previous:null, since:0, issues:[]}));
  try {
    await page.waitForFunction(({state, quietMs, basemapId}) => {
      const maps = [...state.el.querySelectorAll(".business-preview, .terrain-sheet__map")]
        .filter(map => map.checkVisibility({visibilityProperty:true}));
      if (!maps.length) return true;
      const issues = [], frames = [];
      const intersects = (node, box) => {
        const rect = node.getBoundingClientRect();
        return rect.right >= box.left && rect.left <= box.right &&
          rect.bottom >= box.top && rect.top <= box.bottom;
      };
      for (const [index,map] of maps.entries()) {
        const label = "aperçu " + (index + 1);
        const box = map.getBoundingClientRect();
        const raster = map.matches(".base-detail__map-preview, .terrain-sheet__map");
        if (!map.classList.contains("leaflet-container") || box.width < 1 || box.height < 1 ||
            map.clientWidth < 1 || map.clientHeight < 1)
          issues.push(label + " · conteneur Leaflet absent ou sans dimensions (" + map.clientWidth + " × " + map.clientHeight + " px)");
        const geometry = [...map.querySelectorAll(".leaflet-pane svg path[d], .leaflet-marker-icon")]
          .filter(node => node.checkVisibility({visibilityProperty:true}) && intersects(node,box) &&
            (node.matches(".leaflet-marker-icon") || node.getAttribute("d")?.length > 5));
        if (!geometry.length) issues.push(label + " · géométrie non rendue");
        const tiles = raster ? [...map.querySelectorAll(".leaflet-tile")]
          .filter(tile => tile.src.includes("/basemap/" + basemapId + "/tiles/") && intersects(tile,box)) : [];
        if (raster && (!tiles.length || tiles.some(tile => !tile.complete || !tile.naturalWidth ||
            !tile.classList.contains("leaflet-tile-loaded") || Number(getComputedStyle(tile).opacity) < 1)))
          issues.push(label + " · fond PLANIGNV2 absent, incomplet ou non stabilisé");
        frames.push([box.x,box.y,box.width,box.height,
          geometry.map(node => [node.getAttribute("d"),node.getAttribute("style")]),
          tiles.map(node => [node.src,node.style.transform])]);
      }
      state.issues = issues;
      if (issues.length) {
        state.previous = null;
        return false;
      }
      const signature = JSON.stringify(frames);
      if (signature !== state.previous) {
        state.previous = signature;
        state.since = performance.now();
      }
      return performance.now() - state.since >= quietMs;
    }, {state, quietMs, basemapId}, {timeout:readyTimeout});
  } catch (error) {
    if (error.name !== "TimeoutError") throw error;
    const issues = await state.evaluate(value => value.issues);
    throw Error("Rendu cartographique en échec · " +
      (issues.join(" ; ") || "conteneur ou couches Leaflet instables"));
  } finally {
    await state.dispose();
  }
}

module.exports = {waitForMapPreviews};
