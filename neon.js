'use strict';

// Optional Neon sync through server.js. The browser copy always works on its own.
const REMOVED_KEY = 'topic-studio-removed-v1';
let removed = [];
let syncQueue = Promise.resolve();
try {
  // An earlier version could store the database URL here.
  localStorage.removeItem('topic-studio-neon-url');
  const stored = JSON.parse(localStorage.getItem(REMOVED_KEY) || '[]');
  if (Array.isArray(stored)) removed = stored.map(item => typeof item === 'string' ? {key: item, at: new Date().toISOString()} : item);
} catch { /* Same as an empty list. */ }

function setRemoved(next) {
  removed = next;
  try { localStorage.setItem(REMOVED_KEY, JSON.stringify(next)); } catch { /* Only matters after a refresh. */ }
}
// Remembered so that a deletion made while offline is not undone by the next sync.
function markRemoved(key) { setRemoved([...removed, {key, at: new Date().toISOString()}]); }

async function runSync() {
  const sent = {removed, topics: saved, sessions};
  let response;
  try {
    response = await fetch('api/sync', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(sent), signal: AbortSignal.timeout(25000)});
  } catch { throw new Error('The app server is not running. Run "node server.js", then open http://localhost:3000.'); }
  const data = await response.json().catch(() => ({message: 'This page was not opened through the app server. Run "node server.js", then open http://localhost:3000.'}));
  if (!response.ok) throw new Error(data.message);
  setRemoved(removed.filter(item => !sent.removed.includes(item)));
  // Something we sent that did not come back was deleted in another browser. Changes made during the request stay.
  const merge = (local, sentItems, remote, key) => {
    const byKey = new Map(remote.map(item => [item[key], item]));
    const sentKeys = new Set(sentItems.map(item => item[key]));
    const kept = local.filter(item => byKey.has(item[key]) || !sentKeys.has(item[key]))
      .map(item => (byKey.get(item[key])?.savedAt || '') > (item.savedAt || '') ? byKey.get(item[key]) : item);
    const known = new Set([...local.map(item => item[key]), ...removed.map(item => item.key)]);
    return [...remote.filter(item => !known.has(item[key])), ...kept];
  };
  const topics = merge(saved, sent.topics, data.topics.filter(validTopic), 'title');
  const speeches = merge(sessions, sent.sessions, data.sessions.filter(validSession), 'id');
  const changed = (next, now) => next.length !== now.length || next.some((item, index) => item !== now[index]);
  if (changed(topics, saved)) storeSaved(topics);
  if (changed(speeches, sessions)) storeSessions(speeches);
}

function showSync(label, state) {
  $('sync-label').textContent = label;
  $('sync-button').dataset.state = state;
}
// Queued, so two quick changes can never overlap. The data is already safe in this browser if it fails.
function sync(asked = false) {
  syncQueue = syncQueue.then(async () => {
    showSync('Syncing…', 'busy');
    try { await runSync(); showSync('Synced to Neon', 'on'); if (asked === true) notify('Everything is synced to Neon.'); }
    catch (error) { showSync('Not synced · see why', 'off'); if (asked === true) notify(error.message, true); }
  });
  return syncQueue;
}

function initNeon() {
  $('sync-button').addEventListener('click', () => sync(true));
  sync();
}
