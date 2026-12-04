const assert = require("node:assert/strict");
const test = require("node:test");
const { format } = require("../webapp/frontend/js/display-date.js");

test("dates civiles sans conversion et instants affichés dans le fuseau local", () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = "Europe/Paris";
    assert.equal(format("2024-12-31"), "31/12/2024");
    assert.equal(format("2024-12-31T23:01:02.123456Z"), "01/01/2025 à 00:01:02");
    assert.equal(format("2025-07-14 08:51:03.991+00", "minutes"), "14/07/2025 à 10:51");
    assert.equal(format("2025-07-14T08:51:03+02:00"), "14/07/2025 à 08:51:03");
    assert.equal(format("2025-07-14T08:51+0200"), "14/07/2025 à 08:51:00");
    process.env.TZ = "America/Montreal";
    assert.equal(format("2025-01-01"), "01/01/2025");
    assert.equal(format("2025-01-01T00:01:02Z"), "31/12/2024 à 19:01:02");
    assert.equal(format("2025-01-01 06:12:34"), "01/01/2025 à 06:12:34");
    assert.equal(format("date inconnue"), "date inconnue");
    assert.equal(format(null), null);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});
