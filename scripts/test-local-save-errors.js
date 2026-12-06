import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const start = source.indexOf('function saveData() {');
const end = source.indexOf('\nfunction recordChallengeActivity', start);
assert.notEqual(start, -1, 'production saveData should be present');
assert.notEqual(end, -1, 'saveData should end before recordChallengeActivity');

let storageFails = true;
const notifications = [];
const context = vm.createContext({
  AppData: { tasks: ['task'], settings: {}, challenge: {} },
  localStorageSaveErrorShown: false,
  preserveLocalBackupDuringImport: false,
  window: { saveDataToFirestore: async () => {} },
  localStorage: {
    getItem: () => '{"tasks":["previous"]}',
    setItem(key) {
      if (key === 'kawaiiQuestData' && storageFails) {
        const error = new Error('quota exceeded');
        error.name = 'QuotaExceededError';
        throw error;
      }
    }
  },
  normalizeChallengeState() {},
  hasMeaningfulAppData: () => true,
  checkBadges() {},
  showNotification: (message, type) => notifications.push({ message, type }),
  console
});

vm.runInContext(`${source.slice(start, end)}; saveData(); saveData();`, context);
assert.equal(notifications.length, 1, 'repeated failed writes should not spam duplicate notifications');
assert.match(notifications[0].message, /pamięć przeglądarki jest pełna/i, 'quota errors should be explained to the user');
assert.equal(notifications[0].type, 'error');

storageFails = false;
vm.runInContext('saveData();', context);
storageFails = true;
vm.runInContext('saveData();', context);
assert.equal(notifications.length, 2, 'a successful write should clear the error-notification guard');

console.log('local save error regression test passed');
