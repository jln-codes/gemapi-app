/* Formatage de présentation. Les valeurs transmises et stockées restent brutes. */
(function (root) {
  "use strict";
  const civil = /^(\d{4})-(\d{2})-(\d{2})$/;
  const timestamp = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?$/i;
  const pad = number => String(number).padStart(2, "0");

  function format(value, precision = "seconds") {
    if (typeof value !== "string") return value;
    const day = civil.exec(value);
    if (day) return `${day[3]}/${day[2]}/${day[1]}`;
    if (!timestamp.test(value)) return value;
    // Utiliser les formes ISO prises en charge nativement par les navigateurs.
    const normalized = value.toUpperCase().replace(" ", "T").replace(/\.\d+/, "")
      .replace(/([+-]\d{2})(\d{2})?$/, (_offset, hours, minutes) => `${hours}:${minutes || "00"}`);
    const local = new Date(normalized);
    if (!Number.isFinite(local.getTime())) return value;
    const date = `${pad(local.getDate())}/${pad(local.getMonth() + 1)}/${String(local.getFullYear()).padStart(4, "0")}`;
    const time = `${pad(local.getHours())}:${pad(local.getMinutes())}`;
    return `${date} à ${time}${precision === "minutes" ? "" : ":" + pad(local.getSeconds())}`;
  }
  const isField = name => name === "date" || name === "cree_le" || name === "modifie_le" || name === "capture_le" || name?.startsWith("date_");
  const api = {format, isField};
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.DisplayDate = api;
})(globalThis);
