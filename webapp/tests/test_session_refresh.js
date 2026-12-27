const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");

function shell() {
  const handlers = {}, requests = [], sessions = [], accountStates = [], networkStates = [];
  const label = {textContent:"Vérification de la session"};
  const account = {dataset:{},addEventListener(){},setAttribute(){},querySelectorAll:() => [],
    querySelector:key => key === ".header-command-label" ? label : null};
  const document = {hidden:false,body:{dataset:{interface:"data"},hasAttribute:() => false},
    querySelector:key => key === "#session-account" ? account : null,
    querySelectorAll:() => [],addEventListener:(event,fn) => {handlers[event] = fn;}};
  const window = {dispatchEvent:event => {
    if (event.type === "gemapi:session") sessions.push(event.detail);
    if (event.type === "gemapi:account-state") accountStates.push(event.detail);
    if (event.type === "gemapi-dev:network-state") networkStates.push(event.detail.status);
  }};
  const box = {window,document,Event,CustomEvent,AbortSignal,dispatchEvent:window.dispatchEvent,
    location:{hash:""},navigator:{onLine:true},sessionStorage:{getItem(){},setItem(){},removeItem(){}},
    BroadcastChannel:class {},clearTimeout(){},setTimeout(){},setInterval(){},
    SessionLogin:{show(){},hide(){},hasLocalFolder:async () => false,localEntry(){}},
    addEventListener:(event,fn) => {handlers[event] = fn;},
    fetch:() => new Promise(resolve => requests.push(context => resolve({
      ok:true,json:async () => ({context}),headers:{get(){}},
    })))};
  vm.runInNewContext(fs.readFileSync(require.resolve("../frontend/js/shell-session.js"),"utf8"),box);
  return {handlers,requests,sessions,label,accountStates,networkStates};
}

test("les ouvertures initiales et la reprise au premier plan partagent leur lecture de session", async () => {
  const {handlers,requests,sessions,label,accountStates,networkStates} = shell();
  const first = handlers.DOMContentLoaded();
  handlers.pageshow({persisted:false});
  handlers.visibilitychange();
  assert.equal(requests.length,1);
  requests[0]("initial");
  await first;
  assert.equal(sessions.at(-1).context,"initial");
  assert.equal(label.textContent,"Se déconnecter");
  assert.equal(accountStates.at(-1),"authenticated");
  assert.equal(networkStates.at(-1),"online");
  handlers.pagehide();
  handlers.pageshow({persisted:true});
  handlers.visibilitychange();
  assert.equal(requests.length,2);
  requests[1]("retour");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sessions.at(-1).context,"retour");
});

test("une réponse reçue après une coupure ne rouvre jamais le contexte précédent", async () => {
  const {handlers,requests,sessions,label,accountStates,networkStates} = shell();
  const first = handlers.DOMContentLoaded();
  handlers.offline();
  assert.equal(label.textContent,"Se connecter");
  assert.equal(accountStates.at(-1),"offline");
  assert.equal(networkStates.at(-1),"offline");
  const second = handlers.online();
  assert.equal(requests.length,2);
  requests[0]("périmé");
  await first;
  assert.ok(!sessions.some(s => s?.context === "périmé"));
  requests[1]("courant");
  await second;
  assert.equal(sessions.at(-1).context,"courant");
  assert.equal(label.textContent,"Se déconnecter");
  assert.equal(networkStates.at(-1),"online");
});
