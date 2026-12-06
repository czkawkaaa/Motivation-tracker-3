import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const start = source.indexOf('function loadData() {');
const end = source.indexOf('\nfunction saveData()', start);
assert.notEqual(start, -1, 'production loadData should be present');
assert.notEqual(end, -1, 'loadData should end before saveData');

const backup = JSON.stringify({
  tasks: ['restored task'],
  settings: { theme: 'restored-theme' }
});
const storage = new Map([['kawaiiQuestData_backup', backup]]);
const defaults = {
  challenge: { currentDay: 0, totalDays: 75, completedDays: [] },
  challengeHistory: [],
  rewards: [],
  rewardsGoal: '',
  streak: 0,
  longestStreak: 0,
  steps: {},
  mood: {},
  studyHours: {},
  reflections: {},
  tasks: ['default task'],
  weeklyTasks: { enabled: false, monday: [], tuesday: [], wednesday: [], thursday: [], friday: [], saturday: [], sunday: [] },
  completedTasks: {},
  completedWorkouts: {},
  runLog: {},
  workoutFocus: {},
  activityTimes: [],
  gallery: [],
  badges: {},
  weeklyWorkouts: { enabled: false, monday: [], tuesday: [], wednesday: [], thursday: [], friday: [], saturday: [], sunday: [] },
  settings: {
    language: 'pl',
    theme: 'pink',
    font: 'sans-serif',
    challengeName: 'Kawaii Quest',
    challengeLength: 75,
    stepsGoal: 25000,
    studyGoal: 100,
    restDay: 'none',
    restDays: [],
    countRestDays: false,
    soundEnabled: true,
    volume: 70,
    workoutsEnabled: false,
    workouts: [],
    customWorkouts: [],
    workoutsGoal: 150,
    stepsEnabled: true,
    studyEnabled: true,
    rulesAccepted: false,
    rules: []
  }
};
const context = vm.createContext({
  AppData: JSON.parse(JSON.stringify(defaults)),
  DEFAULT_APP_DATA: defaults,
  localStorage: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value)
  },
  console,
  hasMeaningfulAppData: () => true,
  normalizeDateKey: () => null,
  normalizeCompletedWorkoutEntries: () => [],
  normalizeChallengeState() {},
  getRestDays: () => [],
  normalizeRestDayList: () => [],
  sanitizeChallengeCompletedDays() {},
  recoverMissingCompletedDays() {},
  syncChallengeByDates() {},
  calculateStreak() {},
  applySettings() {},
  checkBadges() {},
  saveData() {}
});

vm.runInContext(`${source.slice(start, end)}; loadData();`, context);
assert.deepEqual(Array.from(context.AppData.tasks), ['restored task'], 'backup contents should be loaded into app data');
assert.equal(context.AppData.settings.theme, 'restored-theme', 'restored settings should be applied');
assert.equal(storage.get('kawaiiQuestData'), backup, 'restored backup should become the primary local copy');

storage.set('kawaiiQuestData', JSON.stringify({
  settings: null,
  weeklyTasks: null,
  weeklyWorkouts: null,
  tasks: null,
  gallery: null,
  completedWorkouts: null
}));
vm.runInContext('loadData();', context);
assert.equal(context.AppData.settings.theme, 'pink', 'malformed settings should fall back to defaults');
assert.deepEqual(Array.from(context.AppData.tasks), ['default task'], 'malformed task data should fall back to defaults');
assert.deepEqual(Array.from(context.AppData.weeklyTasks.monday), [], 'malformed weekly tasks should fall back to defaults');
assert.deepEqual(Array.from(context.AppData.gallery), [], 'malformed gallery data should fall back to defaults');

console.log('local backup restore regression test passed');
