import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../firebase-sync.js', import.meta.url), 'utf8');
const logoutStart = source.indexOf('async function logout(');
const logoutEnd = source.indexOf('\nfunction onUserLogin', logoutStart);
const deleteStart = source.indexOf('async function deleteDataFromFirestore()');
const deleteEnd = source.indexOf('\nwindow.deleteDataFromFirestore', deleteStart);
assert.notEqual(logoutStart, -1, 'production logout should be present');
assert.notEqual(deleteStart, -1, 'production cloud deletion should be present');

const operations = [];
let deletedDocument;
const context = vm.createContext({
  window: {
    flushPendingFirestoreSave: async () => operations.push('flush')
  },
  currentUser: { uid: 'user-1', email: 'user@example.com' },
  AppData: { lastModified: 1 },
  auth: {},
  localStorage: { setItem() {} },
  requireFirebaseAccess: () => true,
  flushPendingFirestoreSave: async () => operations.push('flush'),
  doc: () => 'user-document',
  db: {},
  setDoc: async (_reference, data) => {
    operations.push('delete');
    deletedDocument = data;
  },
  serverTimestamp: () => 'server-time',
  signOut: async () => operations.push('sign-out'),
  playClickSound() {},
  updateSyncStatus() {},
  showNotification() {}
});

vm.runInContext(`
  ${source.slice(logoutStart, logoutEnd)}
  ${source.slice(deleteStart, deleteEnd)}
  window.testApi = { logout, deleteDataFromFirestore };
`, context);

await context.window.testApi.deleteDataFromFirestore();
assert.deepEqual(operations, ['flush', 'delete'], 'pending writes must flush before the cloud deletion marker is written');
assert.equal(deletedDocument.data, null, 'cloud deletion should replace the stored data with a tombstone');

operations.length = 0;
await context.window.testApi.logout({ skipPendingSave: true });
assert.deepEqual(operations, ['sign-out'], 'deletion logout must not write the deleted data back to cloud');

operations.length = 0;
await context.window.testApi.logout();
assert.deepEqual(operations, ['flush', 'sign-out'], 'normal logout should continue flushing pending data');

console.log('delete data ordering regression test passed');
