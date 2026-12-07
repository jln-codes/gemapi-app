const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");

function shell() {
  const handlers = {}, requests = [], sessions = [];
  const account = {dataset:{},addEventListener(){},setAttribute(){},querySelectorAll:() => []};
  const document = {hidden:false,body:{dataset:{interface:"data"},hasAttribute:() => false},
    querySelector:key => key === "#session-account" ? account : null,
    querySelectorAll:() => [],addEventListener:(event,fn) => {handlers[event] = fn;}};
  const window = {dispatchEvent:event => {
    if (event.type === "gemapi:session") sessions.push(event.detail);
  }};
  const box = {window,document,Event,CustomEvent,AbortSignal,
    location:{hash:""},navigator:{onLine:true},sessionStorage:{getItem(){},setItem(){},removeItem(){}},
    BroadcastChannel:class {},clearTimeout(){},setTimeout(){},setInterval(){},
    SessionLogin:{show(){},hide(){},hasLocalFolder:async () => false,localEntry(){}},
    addEventListener:(event,fn) => {handlers[event] = fn;},
    fetch:() => new Promise(resolve => requests.push(context => resolve({
      ok:true,json:async () => ({context}),headers:{get(){}},
    })))};
  vm.runInNewContext(fs.readFileSync(require.resolve("../frontend/js/shell-session.js"),"utf8"),box);
  return {handlers,requests,sessions};
}

test("les ouvertures initiales et la reprise au premier plan partagent leur lecture de session", async () => {
  const {handlers,requests,sessions} = shell();
  const first = handlers.DOMContentLoaded();
  handlers.pageshow({persisted:false});
  handlers.visibilitychange();
  assert.equal(requests.length,1);
  requests[0]("initial");
  await first;
  assert.equal(sessions.at(-1).context,"initial");
  handlers.pagehide();
  handlers.pageshow({persisted:true});
  handlers.visibilitychange();
  assert.equal(requests.length,2);
  requests[1]("retour");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sessions.at(-1).context,"retour");
});

test("une réponse reçue après une coupure ne rouvre jamais le contexte précédent", async () => {
  const {handlers,requests,sessions} = shell();
  const first = handlers.DOMContentLoaded();
  handlers.offline();
  const second = handlers.online();
  assert.equal(requests.length,2);
  requests[0]("périmé");
  await first;
  assert.ok(!sessions.some(s => s?.context === "périmé"));
  requests[1]("courant");
  await second;
  assert.equal(sessions.at(-1).context,"courant");
});
