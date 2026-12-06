import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../firebase-sync.js', import.meta.url), 'utf8');
const start = source.indexOf('let _saveTimer = null;');
const end = source.indexOf('\nasync function deleteDataFromFirestore()', start);
assert.notEqual(start, -1, 'production save scheduler should be present');
assert.notEqual(end, -1, 'save scheduler should end before deleteDataFromFirestore');

const context = vm.createContext({
  window: {},
  setTimeout,
  clearTimeout,
  isBrowserOffline: () => false,
  updateSyncStatus() {}
});
vm.runInContext(`
  let saveCalls = 0;
  let activeSaves = 0;
  let maxActiveSaves = 0;
  let saveDelay = 0;
  let shouldFail = false;
  async function saveDataToFirestore() {
    saveCalls += 1;
    activeSaves += 1;
    maxActiveSaves = Math.max(maxActiveSaves, activeSaves);
    await new Promise(resolve => setTimeout(resolve, saveDelay));
    activeSaves -= 1;
    if (shouldFail) throw new Error('cloud write failed');
  }
  ${source.slice(start, end)}
  window.testApi = {
    scheduleSaveToFirestore,
    flushPendingFirestoreSave,
    getSaveCalls: () => saveCalls,
    getMaxActiveSaves: () => maxActiveSaves,
    setSaveDelay: delay => { saveDelay = delay; },
    failNextSave: () => { shouldFail = true; }
  };
`, context);

const {
  scheduleSaveToFirestore,
  flushPendingFirestoreSave,
  getSaveCalls,
  getMaxActiveSaves,
  setSaveDelay,
  failNextSave
} = context.window.testApi;
const firstSave = scheduleSaveToFirestore(5);
const coalescedSave = scheduleSaveToFirestore(5);
await Promise.all([firstSave, coalescedSave]);
assert.equal(getSaveCalls(), 1, 'coalesced save requests should be persisted once');

const flushedSave = scheduleSaveToFirestore(100);
await flushPendingFirestoreSave();
await flushedSave;
assert.equal(getSaveCalls(), 2, 'flush should execute a pending save immediately');

setSaveDelay(20);
const activeSave = scheduleSaveToFirestore(5);
await new Promise(resolve => setTimeout(resolve, 10));
const nextSave = scheduleSaveToFirestore(5);
await new Promise(resolve => setTimeout(resolve, 10));
const finalSave = scheduleSaveToFirestore(5);
await Promise.all([activeSave, nextSave, finalSave]);
assert.equal(getMaxActiveSaves(), 1, 'scheduled saves should not run concurrently');

failNextSave();
await assert.rejects(scheduleSaveToFirestore(5), /cloud write failed/, 'write failures should reject pending callers');

console.log('firebase save queue regression tests passed');
