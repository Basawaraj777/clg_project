'use strict';
// Runs the real page scripts against a stub DOM and a fake provider. Usage: node chat.test.js
const assert = require('node:assert');
const fs = require('node:fs');
const vm = require('node:vm');

const elements = {};
const element = () => ({value: '', textContent: '', dataset: {}, classList: {toggle() {}}, addEventListener() {}, setAttribute() {}, append() {}, replaceChildren() {}, remove() {}});
const requests = [];
let respond;
const context = vm.createContext({
  document: {getElementById: id => (elements[id] ??= element()), createElement: element, querySelectorAll: () => [], querySelector: element},
  localStorage: {getItem: () => null}, AbortController, setTimeout, clearTimeout,
  fetch: async (url, options) => { requests.push({url, body: JSON.parse(options.body)}); return respond(); }
});
for (const file of ['speaking-notes.js', 'app.js']) vm.runInContext(fs.readFileSync(`${__dirname}/${file}`, 'utf8'), context);
const run = code => vm.runInContext(code, context);
const send = text => { elements['chat-input'].value = text; return run('lastRequest = 0; sendChat({preventDefault() {}})'); };
const ok = data => () => ({ok: true, json: async () => data});

(async () => {
  await send('No key yet');
  assert.equal(requests.length, 0, 'offline mode never sends a request');

  run("apiKey = 'test'");
  respond = ok({candidates: [{finishReason: 'STOP', content: {parts: [{text: 'Hi'}]}}]});
  await send('First');
  await send('Second');
  assert.deepEqual(requests[1].body.contents.map(turn => turn.role), ['user', 'model', 'user']);
  assert.ok(requests[1].body.systemInstruction.parts[0].text.includes(run('currentTopic.title')));

  respond = () => ({ok: false, status: 429});
  await send('Keep me');
  assert.equal(elements['chat-input'].value, 'Keep me', 'a failed message returns to the input');
  assert.equal(run('chat.length'), 4, 'a failed message stays out of the history');

  run("activeProvider = 'deepseek'");
  respond = ok({choices: [{finish_reason: 'stop', message: {content: 'Hello'}}]});
  for (let i = 0; i < 12; i++) await send('More');
  assert.deepEqual(requests.at(-1).body.messages.slice(0, 2).map(turn => turn.role), ['system', 'user']);
  assert.equal(requests.at(-1).body.messages.length, 20);

  let release;
  respond = () => new Promise(resolve => { release = () => resolve(ok({choices: [{finish_reason: 'stop', message: {content: 'Late'}}]})()); });
  const late = send('About the old topic');
  run('renderTopic(library[1])');
  release();
  await late;
  assert.equal(run('chat.length'), 0, 'a late reply never reaches the new topic');
  console.log('chat checks passed');
})();
