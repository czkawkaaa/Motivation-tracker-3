import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../firebase-sync.js', import.meta.url), 'utf8');
const start = source.indexOf('async function saveDataToFirestore()');
const end = source.indexOf('\nfunction setupRealtimeSync()', start);
assert.notEqual(start, -1, 'production Firestore write function should exist');
assert.notEqual(end, -1, 'Firestore write function should end before realtime sync');

const notifications = [];
const writes = [];
const storage = new Map();
const syncStatuses = [];
let realtimeStarts = 0;
const appData = { tasks: ['x'.repeat(901 * 1024)], gallery: [] };
const context = vm.createContext({
  AppData: appData,
  currentUser: { uid: 'user-1', email: 'user@example.com' },
  FIRESTORE_DATA_MAX_BYTES: 900 * 1024,
  db: {},
  doc: () => 'user-document',
  serverTimestamp: () => 'server-time',
  setDoc: async (...args) => writes.push(args),
  isMeaningfulData: () => true,
  isBrowserOffline: () => false,
  formatFirebaseError: (operation, error) => `${operation}: ${error?.code || 'unknown'} - ${error?.message || 'Nieznany błąd'}`,
  localStorage: {
    setItem: (key, value) => storage.set(key, value)
  },
  showNotification: message => notifications.push(message),
  window: { firebaseSyncPausedReason: 'cloud-data-deleted' },
  TextEncoder,
  setupRealtimeSync: () => {
    realtimeStarts += 1;
    context.window.firebaseRealtimeSyncActive = true;
  },
  updateSyncStatus: (...status) => syncStatuses.push(status)
});
vm.runInContext(
  `${source.slice(start, end)}; globalThis.save = saveDataToFirestore;`,
  context
);

await assert.rejects(context.save(), /bezpieczny limit/i);
await assert.rejects(context.save(), /bezpieczny limit/i);
assert.equal(writes.length, 0, 'oversized Firestore documents should not be sent');
assert.equal(notifications.length, 1, 'oversized data warning should not spam');
assert.ok(storage.has('kawaiiQuestData'), 'local data should remain saved after cloud rejection');
assert.equal(context.window.firebaseSyncPausedReason, 'cloud-data-deleted', 'a rejected write must not clear the cloud deletion pause');
assert.equal(realtimeStarts, 0, 'a rejected write must not restart realtime sync');

appData.tasks = ['small task'];
await context.save();
assert.equal(writes.length, 1, 'a valid payload should still sync after reducing its size');
assert.equal(writes[0][1].deleted, false, 'successful sync should clear a previous cloud deletion flag');
assert.equal(context.window.firebasePayloadSizeWarningShown, false, 'successful sync should reset the warning guard');
assert.equal(context.window.firebaseSyncPausedReason, null, 'a successful write should clear the cloud deletion pause');
assert.equal(realtimeStarts, 1, 'a successful write should restart realtime sync after a cloud deletion');
assert.equal(syncStatuses.at(-1)[1], 'Zsynchronizowano', 'a successful recovery write should report connected status');

console.log('Firestore document size limit tests passed');
