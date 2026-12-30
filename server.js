'use strict';

// Serves the app and talks to Neon and the AI providers, so every password and key stays in .env and never reaches the browser.
// shortcut: no user accounts, so it only listens on this computer. Add logins before hosting it publicly.
const http = require('node:http');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

// Node gives up on each address after 250 ms, which is too short for a Neon region on another continent.
net.setDefaultAutoSelectFamilyAttemptTimeout(3000);

// Only these files are served, so .env and .git stay private.
const files = {
  '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/styles.css': ['styles.css', 'text/css'], '/logo.svg': ['logo.svg', 'image/svg+xml'],
  '/speaking-notes.js': ['speaking-notes.js', 'text/javascript'], '/practice.js': ['practice.js', 'text/javascript'], '/neon.js': ['neon.js', 'text/javascript'], '/app.js': ['app.js', 'text/javascript']
};
const MAX_BODY = 20 * 1024 * 1024;

function neonEndpoint(databaseUrl) {
  let url;
  try { url = new URL(databaseUrl); } catch { /* Reported below. */ }
  if (!url || !/^postgres(ql)?:$/.test(url.protocol) || !url.hostname.endsWith('.neon.tech') || !url.password) {
    throw new Error('DATABASE_URL in .env is not a full Neon connection string.');
  }
  return `https://${url.hostname.replace(/^[^.]+/, 'api')}/sql`;
}

// shortcut: every sync sends the whole collection, move to per-row writes if it reaches thousands of speeches.
async function syncDatabase(databaseUrl, {removed, topics, sessions}) {
  if (![removed, topics, sessions].every(Array.isArray)) throw new Error('The sync request was not valid.');
  const endpoint = neonEndpoint(databaseUrl);
  const savedAt = data => `coalesce((${data}->>'savedAt')::timestamptz, '-infinity')`;
  const queries = [
    {query: 'create table if not exists topic_studio_topics (title text primary key, data jsonb not null, saved_at timestamptz not null default now())', params: []},
    {query: 'create table if not exists topic_studio_sessions (id text primary key, created_at timestamptz not null, data jsonb not null)', params: []},
    // Deletions are remembered, or another browser that still has the item would upload it again.
    {query: 'create table if not exists topic_studio_removed (key text primary key, removed_at timestamptz not null)', params: []},
    {query: 'insert into topic_studio_removed (key, removed_at) select x->>\'key\', max((x->>\'at\')::timestamptz) from jsonb_array_elements($1::jsonb) x group by 1 on conflict (key) do update set removed_at = greatest(topic_studio_removed.removed_at, excluded.removed_at)', params: [JSON.stringify(removed)]},
    {query: `insert into topic_studio_topics (title, data) select x->>'title', x from jsonb_array_elements($1::jsonb) x on conflict (title) do update set data = excluded.data where ${savedAt('excluded.data')} >= ${savedAt('topic_studio_topics.data')}`, params: [JSON.stringify(topics)]},
    {query: `insert into topic_studio_sessions (id, created_at, data) select x->>'id', (x->>'createdAt')::timestamptz, x from jsonb_array_elements($1::jsonb) x on conflict (id) do nothing`, params: [JSON.stringify(sessions)]},
    // A topic saved again after it was deleted stays.
    {query: `delete from topic_studio_topics t using topic_studio_removed r where r.key = t.title and r.removed_at >= ${savedAt('t.data')}`, params: []},
    {query: 'delete from topic_studio_sessions s using topic_studio_removed r where r.key = s.id', params: []},
    {query: 'select data from topic_studio_topics order by saved_at', params: []},
    {query: 'select data from topic_studio_sessions order by created_at', params: []}
  ];
  let response;
  try {
    response = await fetch(endpoint, {method: 'POST', headers: {'Neon-Connection-String': databaseUrl}, body: JSON.stringify({queries}), signal: AbortSignal.timeout(20000)});
  } catch { throw new Error('Could not reach Neon. Check your internet connection and DATABASE_URL.'); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Neon: ${data.message || `error ${response.status}`}`);
  const rows = result => result.rows.map(row => typeof row.data === 'string' ? JSON.parse(row.data) : row.data);
  return {topics: rows(data.results.at(-2)), sessions: rows(data.results.at(-1))};
}

const aiKeys = () => ({gemini: process.env.GEMINI_API_KEY, deepseek: process.env.DEEPSEEK_API_KEY});
// Adds the key and passes the provider's answer back unchanged.
async function askAI(route, body) {
  const {gemini, deepseek} = aiKeys();
  const options = {method: 'POST', signal: AbortSignal.timeout(100000)};
  if (route === 'gemini') {
    const {model, ...rest} = JSON.parse(body);
    return fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {...options, headers: {'Content-Type': 'application/json', 'x-goog-api-key': gemini}, body: JSON.stringify(rest)});
  }
  const headers = {Authorization: `Bearer ${deepseek}`};
  if (route === 'deepseek') return fetch('https://api.deepseek.com/chat/completions', {...options, headers: {...headers, 'Content-Type': 'application/json'}, body});
  const form = new FormData();
  form.append('file', new Blob([body], {type: 'audio/wav'}), 'speech.wav');
  return fetch('https://api.deepseek.com/v1/tools/asr', {...options, headers, body: form});
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('This request is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function handle(request, response) {
  const send = (status, type, body) => { response.writeHead(status, {'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff'}); response.end(body); };
  const sendJson = (status, value) => send(status, 'application/json', JSON.stringify(value));
  // Another website open in the same browser must not be able to use this server.
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(request.headers.host || '')) return send(403, 'text/plain', 'Open this app at localhost.');
  const {pathname} = new URL(request.url, 'http://localhost');
  if (pathname === '/api/sync' && request.method === 'POST') {
    if (request.headers['content-type'] !== 'application/json') return sendJson(415, {message: 'Expected JSON.'});
    if (!process.env.DATABASE_URL) return sendJson(503, {message: 'Add DATABASE_URL to the .env file, then restart the server.'});
    try { return sendJson(200, await syncDatabase(process.env.DATABASE_URL, JSON.parse(await readBody(request)))); }
    catch (error) { return sendJson(502, {message: error.message}); }
  }
  if (pathname === '/api/ai' && request.method === 'GET') {
    const {gemini, deepseek} = aiKeys();
    return sendJson(200, {gemini: Boolean(gemini), deepseek: Boolean(deepseek)});
  }
  const ai = /^\/api\/ai\/(gemini|deepseek|deepseek\/speech)$/.exec(pathname);
  if (ai && request.method === 'POST') {
    // These types make a browser ask permission first, which other websites never get.
    if (request.headers['content-type'] !== (ai[1] === 'deepseek/speech' ? 'audio/wav' : 'application/json')) return sendJson(415, {message: 'Unexpected content type.'});
    if (!aiKeys()[ai[1].split('/')[0]]) return sendJson(401, {message: 'No API key in .env.'});
    try {
      const answer = await askAI(ai[1], await readBody(request));
      return send(answer.status, 'application/json', await answer.text());
    } catch (error) { console.error(`AI request failed: ${error.message}`); return sendJson(502, {message: 'The AI provider could not be reached.'}); }
  }
  const file = Object.hasOwn(files, pathname) && files[pathname];
  if (!file || request.method !== 'GET') return send(404, 'text/plain', 'Not found');
  send(200, file[1], fs.readFileSync(path.join(__dirname, file[0])));
}

const server = http.createServer((request, response) => {
  handle(request, response).catch(error => { console.error(error.message); response.destroy(); });
});

if (require.main === module) {
  const env = path.join(__dirname, '.env');
  if (fs.existsSync(env)) process.loadEnvFile(env);
  const port = Number(process.env.PORT) || 3000;
  server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? `Port ${port} is already in use. Stop the other server, or set PORT in .env.` : error.message); process.exit(1); });
  server.listen(port, '127.0.0.1', () => {
    console.log(`Topic Studio is running at http://localhost:${port}`);
    for (const [name, key] of Object.entries(aiKeys())) console.log(`${name}: ${key ? 'API key found.' : `no ${name.toUpperCase()}_API_KEY in .env.`}`);
    console.log(process.env.DATABASE_URL ? 'Neon: DATABASE_URL found.' : 'Neon: no DATABASE_URL in .env, so data stays in the browser.');
  });
}
module.exports = {server, neonEndpoint};
