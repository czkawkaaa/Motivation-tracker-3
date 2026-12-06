import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const start = source.indexOf('const APP_BACKUP_FORMAT =');
const end = source.indexOf('\nfunction exportDataAsHTML()', start);
assert.notEqual(start, -1, 'backup helpers should exist in the application');
assert.notEqual(end, -1, 'backup helpers should end before report export');

const defaults = {
  challenge: {},
  challengeHistory: [],
  rewards: [],
  rewardsGoal: '',
  streak: 0,
  longestStreak: 0,
  steps: {},
  mood: {},
  studyHours: {},
  reflections: {},
  tasks: ['default'],
  weeklyTasks: { enabled: false },
  completedTasks: {},
  completedWorkouts: {},
  runLog: {},
  workoutFocus: {},
  activityTimes: [],
  gallery: [],
  badges: {},
  weeklyWorkouts: { enabled: false },
  settings: { theme: 'pink' }
};
const appData = JSON.parse(JSON.stringify(defaults));
const storage = new Map([['kawaiiQuestData', JSON.stringify(appData)]]);
let saveCount = 0;
const context = vm.createContext({
  AppData: appData,
  DEFAULT_APP_DATA: defaults,
  preserveLocalBackupDuringImport: false,
  localStorage: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value)
  },
  hasMeaningfulAppData: () => true,
  loadData() {
    Object.assign(appData, JSON.parse(storage.get('kawaiiQuestData')));
  },
  saveData() {
    saveCount += 1;
    if (!context.preserveLocalBackupDuringImport) {
      storage.set('kawaiiQuestData_backup', storage.get('kawaiiQuestData'));
    }
  },
  window: {}
});

vm.runInContext(
  `${source.slice(start, end)}; window.backupApi = { createAppDataBackup, validateAppDataBackup, importAppDataBackup };`,
  context
);

const api = context.window.backupApi;
const backup = api.createAppDataBackup();
assert.equal(backup.format, 'kawaii-quest-backup');
assert.equal(backup.version, 1);
assert.deepEqual(JSON.parse(JSON.stringify(backup.data.tasks)), ['default']);

const replacement = JSON.parse(JSON.stringify(backup));
replacement.data.tasks = ['restored task'];
api.importAppDataBackup(replacement);
assert.deepEqual(Array.from(appData.tasks), ['restored task']);
assert.deepEqual(JSON.parse(storage.get('kawaiiQuestData_backup')).tasks, ['default']);
assert.equal(saveCount, 1, 'restoring should persist and schedule synchronization');

const currentData = storage.get('kawaiiQuestData');
assert.throws(
  () => api.validateAppDataBackup({ format: 'wrong', version: 1, data: replacement.data }),
  /format|wersja/i
);
assert.throws(
  () => api.validateAppDataBackup({ format: 'kawaii-quest-backup', version: 1, data: { tasks: [] } }),
  /pełnych danych/i
);

const unsafe = JSON.parse(JSON.stringify(replacement));
unsafe.data.settings = JSON.parse('{"__proto__":{"polluted":true}}');
assert.throws(() => api.importAppDataBackup(unsafe), /nieprawidłowe dane/i);
assert.equal(storage.get('kawaiiQuestData'), currentData, 'invalid imports must not overwrite local data');

console.log('JSON backup export and restore tests passed');
