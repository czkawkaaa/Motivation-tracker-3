import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const start = source.indexOf("const resetAllBtn = document.getElementById('resetAllBtn');");
const end = source.indexOf('\n    // Delete account button', start);
assert.notEqual(start, -1, 'reset-all handler should exist');
assert.notEqual(end, -1, 'reset-all handler should end before account deletion');

const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const emptyWeekPlan = () => Object.fromEntries(days.map(day => [day, []]));
const defaultData = {
  challenge: { currentDay: 0, totalDays: 75, completedDays: [], activityLog: [] },
  challengeHistory: [],
  rewards: [],
  rewardsGoal: '',
  streak: 0,
  longestStreak: 0,
  steps: {},
  mood: {},
  studyHours: {},
  reflections: {},
  tasks: ['Zapisz swoje zadania!'],
  weeklyTasks: { enabled: false, ...emptyWeekPlan() },
  completedTasks: {},
  completedWorkouts: {},
  runLog: {},
  workoutFocus: {},
  activityTimes: [],
  gallery: [],
  badges: {},
  weeklyWorkouts: { enabled: false, ...emptyWeekPlan() },
  settings: {
    language: 'pl',
    theme: 'pink',
    challengeLength: 75,
    rulesAccepted: false,
    workoutsEnabled: false,
    workouts: [],
    customWorkouts: []
  }
};
const oldVideo = { title: 'old video', videoId: 'old-video-id' };
const appData = {
  ...structuredClone(defaultData),
  challenge: { currentDay: 20, totalDays: 75, completedDays: ['2026-01-01'] },
  challengeHistory: [{ id: 'old-challenge' }],
  studyHours: { '2026-01-01': 2 },
  reflections: { '2026-01-01': 'old reflection' },
  activityTimes: [8, 20],
  badges: { 'first-steps': { unlocked: true, isNew: false } },
  weeklyWorkouts: { enabled: true, monday: [oldVideo] },
  settings: {
    ...defaultData.settings,
    workoutsEnabled: true,
    workouts: [oldVideo],
    customWorkouts: [{ name: 'old custom workout' }]
  }
};

let resetHandler;
let saves = 0;
let displayUpdates = 0;
let cloudFlushes = 0;
let notifications = [];
const removedKeys = [];
const elements = new Map([
  ['resetAllBtn', { addEventListener: (_event, handler) => { resetHandler = handler; } }],
  ['startChallengeBtn', { style: {} }]
]);
const context = vm.createContext({
  AppData: appData,
  DEFAULT_APP_DATA: defaultData,
  Date,
  JSON,
  Object,
  console,
  document: { getElementById: id => elements.get(id) || null },
  window: { flushPendingFirestoreSave: async () => { cloudFlushes += 1; } },
  localStorage: { removeItem: key => removedKeys.push(key) },
  playClickSound() {},
  confirm: () => true,
  saveData() {
    saves += 1;
    for (const key of ['studyHours', 'reflections', 'activityTimes', 'challengeHistory']) {
      assert.ok(context.AppData[key], `reset must initialize ${key} before saving`);
    }
  },
  updateAllDisplays() { displayUpdates += 1; },
  showNotification: message => notifications.push(message),
  alert(message) { throw new Error(message); }
});

vm.runInContext(source.slice(start, end), context);
assert.equal(typeof resetHandler, 'function', 'reset button should register its handler');
await resetHandler();

assert.equal(saves, 1, 'reset should save the default state');
assert.equal(displayUpdates, 1, 'reset should refresh all displays');
assert.equal(cloudFlushes, 1, 'reset should wait for its cloud write');
assert.ok(context.AppData.dataResetAt > 0, 'reset should record an authoritative reset generation');
assert.deepEqual(Object.keys(context.AppData.badges), [], 'reset should remove unlocked badges');
assert.deepEqual([...context.AppData.weeklyWorkouts.monday], [], 'reset should remove scheduled video workouts');
assert.deepEqual([...context.AppData.settings.workouts], [], 'reset should remove saved workout videos');
assert.deepEqual([...context.AppData.settings.customWorkouts], [], 'reset should remove custom workouts');
assert.deepEqual([...context.AppData.challengeHistory], [], 'reset should remove challenge history');
assert.deepEqual(removedKeys.sort(), ['kawaiiQuestData_backup', 'kawaiiQuestData_cloudDeletionBackup']);
assert.equal(elements.get('startChallengeBtn').style.display, 'block');
assert.equal(notifications.length, 1, 'reset should report success');

console.log('reset all data regression test passed');
