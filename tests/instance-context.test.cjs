const assert = require("node:assert/strict");
const test = require("node:test");
const {createBus} = require("../webapp/frontend/js/inter-page-bus.js");
require("../webapp/frontend/js/offline-operations.js");

test("le canal de la session isole identités, instances et générations", async t => {
  const events = [];
  const bus = (source, context) => {
    const handle = createBus(source, {BroadcastChannelClass: BroadcastChannel,
      channelName: "gemapi:carte-base:" + context});
    t.after(() => handle.close());
    return handle;
  };
  const sender = bus("map", "instance:agent:generation");
  for (const key of ["autre:agent:generation", "instance:autre:generation", "instance:agent:autre"]) {
    bus("data", key).subscribe("refresh", () => events.push("fuite"));
  }
  const received = new Promise(resolve => {
    bus("data", "instance:agent:generation").subscribe("refresh", resolve);
  });
  sender.publish("refresh", "attendu");
  assert.equal(await received, "attendu");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, []);
});

test("le rejeu conserve les intentions sans verrou ou si un autre onglet le détient", async () => {
  const { coordinateReplay } = globalThis.OfflineOperations;
  await assert.rejects(coordinateReplay(null, "agent", assert.fail), /Web Locks/);
  const locks = { request(name, options, callback) {
    assert.equal(name, "agent");
    return callback(options.ifAvailable ? null : {});
  }};
  await coordinateReplay(locks, "agent", assert.fail);
  assert.equal(await coordinateReplay(locks, "agent", () => "ok", { wait: true }), "ok");
});
