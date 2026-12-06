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
const realtimeSyncFunction = extractFunction('setupRealtimeSync', 'let _saveTimer');

const staleDeletionContext = vm.createContext({
  currentUser: { uid: 'user-1' },
  window: { firebaseLastReadAttempt: 'previous-read' },
  sessionStorage: {
    deletionReload: 'true',
    getItem(key) { return this[key] ?? null; },
    removeItem(key) { delete this[key]; }
  },
  doc: () => 'user-document',
  db: {},
  getDoc: async () => ({ exists: () => true, data: () => ({ data: {}, lastModified: 1 }) }),
  localStorage: { getItem: () => null },
  Date,
  setTimeout
});
vm.runInContext(`${loadDataFunction}\nwindow.test = loadDataFromFirestore;`, staleDeletionContext);
assert.equal(await staleDeletionContext.window.test(), true, 'a valid cloud document should clear a stale deletion guard');
assert.equal(staleDeletionContext.sessionStorage.deletionReload, undefined, 'a stale deletion guard should be removed after confirming cloud data');
assert.notEqual(staleDeletionContext.window.firebaseLastReadAttempt, 'previous-read', 'the cloud read attempt should be recorded');

let missingDocumentWrites = 0;
const missingCloudContext = vm.createContext({
  currentUser: { uid: 'user-1' },
  window: {},
  sessionStorage: {
    deletionReload: 'true',
    getItem(key) { return this[key] ?? null; },
    removeItem(key) { delete this[key]; }
  },
  doc: () => 'user-document',
  db: {},
  getDoc: async () => ({ exists: () => false }),
  saveDataToFirestore: async () => { missingDocumentWrites += 1; },
  Date
});
vm.runInContext(`${loadDataFunction}\nwindow.test = loadDataFromFirestore;`, missingCloudContext);
assert.equal(await missingCloudContext.window.test(), false, 'a missing cloud document should remain protected after deletion');
assert.equal(missingDocumentWrites, 0, 'a stale deletion guard must not republish local data when cloud data is missing');

let writes = 0;
const syncStatuses = [];
const syncContext = vm.createContext({
  currentUser: { uid: 'user-1' },
  syncInFlight: null,
  isBrowserOffline: () => false,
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
  formatFirebaseError: (operation, error) => `${operation}: ${error?.code || 'unknown'} - ${error?.message || 'Nieznany błąd'}`,
  setTimeout
});
vm.runInContext(`${onUserLoginFunction}`, loginContext);
loginContext.onUserLogin({ uid: 'user-1', displayName: 'Test User' });
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(realtimeStarts, 1, 'realtime sync should start after a guarded cloud load');

let failedReadRealtimeStarts = 0;
const failedReadContext = vm.createContext({
  currentUser: null,
  unsubscribeSnapshot: null,
  window: {},
  document: { getElementById: id => domElements.get(id) },
  loadDataFromFirestore: async () => {
    throw Object.assign(new Error('Missing or insufficient permissions'), { code: 'permission-denied' });
  },
  setupRealtimeSync: () => { failedReadRealtimeStarts += 1; },
  updateSyncStatus() {},
  formatFirebaseError: (operation, error) => `${operation}: ${error?.code || 'unknown'} - ${error?.message || 'Nieznany błąd'}`,
  setTimeout
});
vm.runInContext(`${onUserLoginFunction}`, failedReadContext);
failedReadContext.onUserLogin({ uid: 'user-2', displayName: 'Test User' });
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(failedReadRealtimeStarts, 1, 'realtime sync should still be attempted after an initial read failure');
assert.match(failedReadContext.window.firebaseLastError, /^SYNC: permission-denied -/, 'read failures should keep a detailed sync error');

let realtimeErrorHandler;
const realtimeContext = vm.createContext({
  currentUser: { uid: 'user-3' },
  unsubscribeSnapshot: null,
  window: { firebaseRealtimeSyncActive: false },
  doc: () => 'user-document',
  db: {},
  onSnapshot: (ref, onNext, onError) => {
    realtimeErrorHandler = onError;
    return () => {};
  },
  updateSyncStatus() {},
  formatFirebaseError: (operation, error) => `${operation}: ${error?.code || 'unknown'} - ${error?.message || 'Nieznany błąd'}`
});
vm.runInContext(`${realtimeSyncFunction}\nwindow.test = setupRealtimeSync;`, realtimeContext);
realtimeContext.window.test();
assert.equal(realtimeContext.window.firebaseRealtimeSyncActive, true, 'a registered realtime listener should be reported as active before its first snapshot');
realtimeErrorHandler(Object.assign(new Error('Unavailable'), { code: 'unavailable' }));
assert.equal(realtimeContext.window.firebaseRealtimeSyncActive, false, 'a realtime listener error should mark sync inactive');
assert.match(realtimeContext.window.firebaseLastError, /^REALTIME: unavailable -/, 'realtime listener failures should keep a detailed error');

console.log('firebase sync recovery regression tests passed');
