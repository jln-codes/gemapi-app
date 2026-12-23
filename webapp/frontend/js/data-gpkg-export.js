(function (root, factory) {
  const dataGeoPackage = factory();
  if (typeof module === "object" && module.exports) module.exports = dataGeoPackage;
  root.DataGeoPackage = dataGeoPackage;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function hasColumns(dataset) {
    return Boolean(dataset.fields?.length || dataset.selection?.axes?.length);
  }

  function buildExportPayload(dataset) {
    return {
      root: dataset?.root,
      fields: (dataset?.fields || []).map((field) => ({
        table: field.table, field: field.field,
      })),
      heritage_exclusions: dataset?.heritageExclusions || {},
      ...dataset?.selection,
    };
  }

  function buildCsvPayload(dataset) {
    return buildExportPayload(dataset);
  }

  function downloadName(response) {
    const disposition = response.headers?.get?.("Content-Disposition") || "";
    const match = disposition.match(/filename="?([^";]+)"?/i);
    return match?.[1] || "gemapi-donnees.gpkg";
  }

  function createController({
    button,
    status,
    fetchImpl = (...args) => fetch(...args),
    documentTarget = document,
    urlApi = URL,
  }) {
    let dataset = { columns: [], rows: [] };

    function setDataset(nextDataset) {
      dataset = nextDataset || { columns: [], rows: [] };
      const available = hasColumns(dataset) && dataset.exportFormat === "gpkg";
      button.disabled = !available;
      button.hidden = !available;
      if (!available) status.textContent = "";
      return available;
    }

    async function exportDataset() {
      if (button.disabled) return;
      button.disabled = true;
      status.textContent = "Création du GeoPackage…";
      try {
        const response = await fetchImpl("/api/data/export-gpkg", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildExportPayload(dataset)),
        });
        if (!response.ok) {
          let payload = null;
          try { payload = await response.json(); } catch (_error) { /* HTTP fallback. */ }
          throw new Error(payload?.detail || "Export GeoPackage impossible.");
        }
        const blob = await response.blob();
        const objectUrl = urlApi.createObjectURL(blob);
        const link = documentTarget.createElement("a");
        link.href = objectUrl;
        link.download = downloadName(response);
        link.hidden = true;
        documentTarget.body.append(link);
        link.click();
        link.remove();
        urlApi.revokeObjectURL(objectUrl);
        status.textContent = "GeoPackage téléchargé.";
      } catch (error) {
        status.textContent = error.message;
      } finally {
        button.disabled = !hasColumns(dataset) || dataset.exportFormat !== "gpkg";
      }
    }

    button.addEventListener("click", exportDataset);
    setDataset(dataset);
    return { exportDataset, setDataset };
  }

  function createCsvController({
    button,
    status,
    fetchImpl = (...args) => fetch(...args),
    documentTarget = document,
    urlApi = URL,
  }) {
    let dataset = { fields: [] };

    function setDataset(nextDataset) {
      dataset = nextDataset || { fields: [] };
      button.disabled = !hasColumns(dataset) || dataset.exportFormat !== "csv";
      button.hidden = button.disabled;
      return !button.disabled;
    }

    async function exportDataset() {
      if (button.disabled) return;
      button.disabled = true;
      status.textContent = "Création du CSV…";
      try {
        const response = await fetchImpl("/api/data/export-csv", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildCsvPayload(dataset)),
        });
        if (!response.ok) {
          let payload = null;
          try { payload = await response.json(); } catch (_error) { /* HTTP fallback. */ }
          throw new Error(payload?.detail || "Export CSV impossible.");
        }
        const blob = await response.blob();
        const objectUrl = urlApi.createObjectURL(blob);
        const link = documentTarget.createElement("a");
        link.href = objectUrl;
        link.download = downloadName(response).replace(/\.gpkg$/i, ".csv");
        link.hidden = true;
        documentTarget.body.append(link);
        link.click();
        link.remove();
        urlApi.revokeObjectURL(objectUrl);
        status.textContent = "CSV téléchargé.";
      } catch (error) {
        status.textContent = error.message;
      } finally {
        button.disabled = !hasColumns(dataset) || dataset.exportFormat !== "csv";
      }
    }

    button.addEventListener("click", exportDataset);
    setDataset(dataset);
    return { exportDataset, setDataset };
  }

  return {
    buildCsvPayload, buildExportPayload, createController, createCsvController,
    downloadName,
  };
});
