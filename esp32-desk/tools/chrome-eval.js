// Shared by the desk display's asset generators (gen-thai-text.js · gen-dial-assets.js): open a page in headless Chrome,
// evaluate one expression in it (a promise is awaited), hand back its JSON value, close Chrome and delete its profile.
//   evalInChrome(pageUrl, expression) → Promise<value>
// Talks to Chrome over its DevTools protocol (Node's own fetch + WebSocket — no packages). CHROME env overrides the path.
"use strict";
var cp = require("child_process"), fs = require("fs"), path = require("path"), os = require("os");
var CHROME = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
var PORT = 9371;

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

function evalInChrome(pageUrl, expression) {
  var profile = path.join(os.tmpdir(), "desk-assets-chrome-" + Date.now());
  var ws = null, seq = 0, pending = {};
  function send(method, params) {
    var id = ++seq;
    return new Promise(function (res, rej) { pending[id] = { res: res, rej: rej }; ws.send(JSON.stringify({ id: id, method: method, params: params || {} })); });
  }
  var chrome = cp.spawn(CHROME, ["--headless=new", "--remote-debugging-port=" + PORT, "--user-data-dir=" + profile, "--no-first-run", "--disable-extensions", "about:blank"], { stdio: "ignore" });
  function cleanup() {
    try { if (ws) ws.close(); } catch (e) { /* */ }
    try { cp.spawnSync("taskkill", ["/pid", String(chrome.pid), "/T", "/F"], { stdio: "ignore" }); } catch (e) { /* */ }
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { /* */ }
  }
  var run = (function waitList(n) {
    return fetch("http://127.0.0.1:" + PORT + "/json/list").then(function (r) { return r.json(); }).then(function (l) { return l.filter(function (t) { return t.type === "page"; })[0].webSocketDebuggerUrl; })
      .catch(function (e) { if (n > 60) throw e; return sleep(300).then(function () { return waitList(n + 1); }); });
  })(0).then(function (url) {
    return new Promise(function (res, rej) {
      ws = new WebSocket(url); ws.onopen = res; ws.onerror = function () { rej(new Error("ws")); };
      ws.onmessage = function (ev) { var m = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString()); if (m.id && pending[m.id]) { var q = pending[m.id]; delete pending[m.id]; if (m.error) q.rej(new Error(JSON.stringify(m.error))); else q.res(m.result); } };
    });
  }).then(function () { return send("Page.navigate", { url: pageUrl }); })
    .then(function () { return sleep(2500); })
    .then(function () { return send("Runtime.evaluate", { expression: expression, returnByValue: true, awaitPromise: true }); })
    .then(function (r) {
      if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
      return r.result.value;
    });
  return run.then(function (v) { cleanup(); return v; }, function (e) { cleanup(); throw e; });
}

module.exports = { evalInChrome: evalInChrome };
