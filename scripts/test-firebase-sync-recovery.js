import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../firebase-sync.js', import.meta.url), 'utf8');

function extractFunction(name, nextName) {
  const asyncStart = source.indexOf(`async function ${name}(`);
  const start = asyncStart !== -1 ? asyncStart : source.indexOf(`function ${name}(`);
  const end = source.indexOf(`\n${nextName}`, start);
  assert.notEqual(start, -1, `${name} should be present`);
  assert.notEqual(end, -1, `${name} should have a following function`);
  return source.slice(start, end);
}

const loadDataFunction = extractFunction('loadDataFromFirestore', 'async function syncNow');
const syncNowFunction = extractFunction('syncNow', 'async function forcePull');
const onUserLoginFunction = extractFunction('onUserLogin', 'function onUserLogout');

const readContext = vm.createContext({
  currentUser: { uid: 'user-1' },
  window: { firebaseLastReadAttempt: 'previous-read' },
  sessionStorage: { getItem: key => key === 'deletionReload' ? 'true' : null },
  Date
});
vm.runInContext(`${loadDataFunction}\nwindow.test = loadDataFromFirestore;`, readContext);
assert.equal(await readContext.window.test(), false, 'a pending deletion should skip cloud loading');
assert.equal(readContext.window.firebaseLastReadAttempt, 'previous-read', 'a skipped load must not be reported as a cloud read');

let writes = 0;
const syncStatuses = [];
const syncContext = vm.createContext({
  currentUser: { uid: 'user-1' },
  window: { firebaseLastError: 'stale sync error' },
  AppData: {},
  loadDataFromFirestore: async () => false,
  saveDataToFirestore: async () => { writes += 1; },
  updateSyncStatus: (...status) => syncStatuses.push(status)
});
vm.runInContext(`${syncNowFunction}\nwindow.test = syncNow;`, syncContext);
await syncContext.window.test();
assert.equal(writes, 0, 'a skipped load must not push data to the cloud');
assert.equal(syncContext.window.firebaseLastError, null, 'a skipped load must clear stale errors');
assert.equal(syncStatuses.at(-1)[1], 'Synchronizacja wstrzymana', 'a skipped load should report a paused sync');

let realtimeStarts = 0;
const domElements = new Map([
  ['loginBtn', { style: {} }],
  ['userInfo', { style: {} }],
  ['userName', {}],
  ['userPhoto', {}]
]);
const loginContext = vm.createContext({
  currentUser: null,
  unsubscribeSnapshot: null,
  window: {},
  document: { getElementById: id => domElements.get(id) },
  loadDataFromFirestore: async () => false,
  setupRealtimeSync: () => { realtimeStarts += 1; },
  updateSyncStatus() {},
  setTimeout
});
vm.runInContext(`${onUserLoginFunction}`, loginContext);
loginContext.onUserLogin({ uid: 'user-1', displayName: 'Test User' });
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(realtimeStarts, 1, 'realtime sync should start after a guarded cloud load');

console.log('firebase sync recovery regression tests passed');
