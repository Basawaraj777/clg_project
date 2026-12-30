'use strict';
// Runs the real page scripts against a stub DOM and a fake provider. Usage: node app.test.js
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const vm = require('node:vm');

const elements = {};
const element = () => ({value: '', textContent: '', dataset: {}, classList: {toggle() {}}, addEventListener() {}, style: {}, setAttribute() {}, removeAttribute() {}, scrollIntoView() {}, focus() {}, querySelectorAll: () => [], append() {}, replaceChildren() {}, remove() {}});
const requests = [];
const syncs = [];
let syncReply = {ok: false, json: async () => ({message: 'No server'})};
let respond;
const context = vm.createContext({
  document: {getElementById: id => (elements[id] ??= element()), createElement: element, querySelectorAll: () => [], querySelector: element, body: element()},
  addEventListener() {}, scrollTo() {}, setInterval() {}, location: {hash: ''}, crypto, URL, AbortSignal,
  localStorage: {getItem: () => null, setItem() {}, removeItem() {}}, AbortController, setTimeout, clearTimeout,
  fetch: async (url, options) => { if (url === 'api/ai') throw new Error('No server'); if (url === 'api/sync') { syncs.push(JSON.parse(options.body)); return syncReply; } requests.push({url, headers: options.headers, body: JSON.parse(options.body)}); return respond(); }
});
for (const file of ['speaking-notes.js', 'practice.js', 'neon.js', 'app.js']) vm.runInContext(fs.readFileSync(`${__dirname}/${file}`, 'utf8'), context);
const run = code => vm.runInContext(code, context);
const send = text => { elements['chat-input'].value = text; return run('lastRequest = 0; sendChat({preventDefault() {}})'); };
const ok = data => () => ({ok: true, json: async () => data});

(async () => {
  await send('No key yet');
  assert.equal(requests.length, 0, 'offline mode never sends a request');

  run('connected = true');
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

  // DeepSeek often sends extra points, and sometimes broken JSON.
  const reply = content => ok({choices: [{finish_reason: 'stop', message: {content}}]})();
  const speaking = {explanation: 'E', opening: 'O', points: ['1', '2', '3', '4', ''], example: 'X', closing: 'C'};
  const topicJson = JSON.stringify({category: 'Science', title: 'Yawning', description: 'D', angles: ['a', 'b', 'c'], speaking});
  const generate = async replies => { const before = requests.length; respond = () => reply(replies.shift()); await run('lastRequest = 0; generate()'); return requests.length - before; };
  assert.equal(await generate([topicJson]), 1);
  assert.deepEqual([...run('currentTopic.speaking.points')], ['1', '2', '3']);
  assert.equal(await generate([`${topicJson}}`, topicJson.replace('Yawning', 'Second try')]), 2, 'broken JSON is asked for once more');
  assert.equal(run('currentTopic.title'), 'Second try');
  assert.equal(await generate(['{}', '{}', topicJson]), 2, 'but only once');
  assert.equal(run('currentTopic.title'), 'Second try', 'a failed request keeps the current topic');

  // Speech review
  const review = {summary: 'Clear.', tip: 'Slow down.', facts: [{claim: 'The sun is a planet', verdict: 'inaccurate', note: 'It is a star.'}],
    grammar: [{original: 'he go', corrected: 'he goes', why: 'Agreement.'}, {original: 'never said this', corrected: 'x', why: 'Invented.'}]};
  const speak = text => { elements.transcript.value = text; return run('lastRequest = 0; reviewSpeech()'); };
  respond = ok({choices: [{finish_reason: 'stop', message: {content: JSON.stringify(review)}}]});
  await speak('Every day he go to see the sun, a planet.');
  assert.equal(run('sessions.length'), 1);
  assert.equal(run('sessions[0].review.grammar.length'), 1, 'a correction of words never spoken is dropped');
  assert.equal(run('sessions[0].words'), 10);
  assert.equal(elements.transcript.value, '');

  respond = ok({choices: [{finish_reason: 'stop', message: {content: '{"summary":"only"}'}}]});
  await speak('This one must not be lost at all.');
  assert.equal(elements.transcript.value, 'This one must not be lost at all.', 'a failed review keeps the transcript');
  assert.equal(run('sessions.length'), 1);

  run("streakDates = days => dayStreak(days.map(day => new Date(2026, 2, day, 9)), new Date(2026, 2, 10, 20))");
  assert.deepEqual([[10, 9, 8, 6], [9, 8], [8], []].map(days => context.streakDates(days)), [3, 2, 0, 0]);

  // The same slip twice in one speech counts once; repeats across speeches come first.
  const slip = (original, corrected) => ({original, corrected, why: 'x'});
  context.fixSessions = [[slip('he go', 'he goes'), slip('He go,', 'he goes')], [slip('more better', 'better')], [slip('he go', 'he goes')]].map((grammar, day) => ({createdAt: new Date(2026, 0, day + 1).toISOString(), review: {grammar, facts: []}}));
  assert.deepEqual(run('groupFixes(fixSessions).map(fix => [fix.grammar.corrected, fix.count]).join()'), 'he goes,2,better,1');

  // Long speech is cut in the quiet gap, with nothing lost.
  context.samples = new Float32Array(16000 * 25).fill(0.5).fill(0, 16000 * 7, 16000 * 8);
  assert.deepEqual([...run('splitSpeech(samples, 10, 5).map(part => part.length / 16000)')].map(Math.floor), [7, 9, 7]);
  assert.equal(run('splitSpeech(samples, 10, 5).reduce((sum, part) => sum + part.length, 0)'), 16000 * 25);
  assert.equal(run('splitSpeech(samples).length'), 1);

  // Sync
  syncReply = ok({topics: [], sessions: [run('sessions[0]'), {...run('sessions[0]'), id: 'other-device'}, {...run('sessions[0]'), id: 'deleted-here'}]})();
  run("markRemoved('sent-first')");
  const syncing = run('runSync()');
  run("markRemoved('deleted-here')");
  await syncing;
  assert.deepEqual(syncs.at(-1).removed.map(item => item.key), ['sent-first']);
  assert.deepEqual([...run('removed.map(item => item.key)')], ['deleted-here'], 'a deletion made during a sync waits for the next one');
  assert.equal(run('sessions.length'), 2, 'a session from another device is added');
  syncReply = ok({topics: [], sessions: [run('sessions[0]')]})();
  await run('runSync()');
  assert.equal(run('sessions.length'), 1, 'a session deleted on another device is removed here');

  // Server
  const {server, neonEndpoint} = require('./server.js');
  assert.equal(neonEndpoint('postgresql://u:p@ep-a-1.us-east-2.aws.neon.tech/db'), 'https://api.us-east-2.aws.neon.tech/sql');
  for (const bad of ['', 'postgresql://u:p@neon.tech.evil.com/db', 'postgresql://ep-a-1.us-east-2.aws.neon.tech/db']) assert.throws(() => neonEndpoint(bad));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const status = (path, options) => new Promise(resolve => http.request({port: server.address().port, path, ...options}, res => { res.resume(); resolve(res.statusCode); }).end(options?.method === 'POST' ? '{}' : undefined));
  delete process.env.DATABASE_URL;
  delete process.env.GEMINI_API_KEY;
  assert.equal(await status('/'), 200);
  for (const secret of ['/.env', '/.git/config', '/server.js', '/%2e%2e/.env']) assert.equal(await status(secret), 404, `${secret} is never served`);
  assert.equal(await status('/', {headers: {host: 'evil.com'}}), 403);
  assert.equal(await status('/api/sync', {method: 'POST', headers: {'content-type': 'text/plain'}}), 415, 'other websites cannot write');
  assert.equal(await status('/api/sync', {method: 'POST', headers: {'content-type': 'application/json'}}), 503);
  delete process.env.DEEPSEEK_API_KEY;
  assert.equal(await status('/api/ai/deepseek', {method: 'POST', headers: {'content-type': 'application/json'}}), 401);
  assert.equal(await status('/api/ai/other', {method: 'POST', headers: {'content-type': 'application/json'}}), 404);
  process.env.DEEPSEEK_API_KEY = 'secret-key';
  const realFetch = globalThis.fetch;
  const base = `http://127.0.0.1:${server.address().port}`;
  let upstream;
  globalThis.fetch = async (url, options) => { upstream = {url, options}; return new Response('{"text":"hi"}', {status: 200}); };
  assert.equal(await (await realFetch(`${base}/api/ai`)).text(), '{"gemini":false,"deepseek":true}', 'the browser learns that a key exists, not what it is');
  assert.equal(await status('/api/ai/deepseek', {method: 'POST', headers: {'content-type': 'text/plain'}}), 415, 'other websites cannot spend the key');
  const spoken = await realFetch(`${base}/api/ai/deepseek/speech`, {method: 'POST', headers: {'Content-Type': 'audio/wav'}, body: new Uint8Array([82, 0, 255])});
  assert.equal(await spoken.text(), '{"text":"hi"}');
  assert.equal(upstream.options.headers.Authorization, 'Bearer secret-key');
  assert.deepEqual([...new Uint8Array(await upstream.options.body.get('file').arrayBuffer())], [82, 0, 255], 'audio arrives unchanged');
  globalThis.fetch = realFetch;
  server.closeAllConnections();
  server.close();
  console.log('all checks passed');
})();
