import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const storage = new Map();
const elements = new Map();

function makeNode() {
    return {
        style: {},
        textContent: '',
        innerHTML: '',
        value: '',
        checked: false,
        classList: { add() {}, remove() {}, toggle() {} },
        appendChild() {},
        append() {},
        replaceChildren() {},
        removeChild() {},
        setAttribute() {},
        addEventListener() {},
        querySelector(selector) { return selector === '.task-actions' ? makeNode() : null; },
        querySelectorAll() { return []; },
        closest() { return null; }
    };
}

const context = {
    console,
    setInterval() {},
    clearInterval() {},
    setTimeout(fn) { if (typeof fn === 'function') fn(); return 0; },
    alert() {},
    confirm() { return true; },
    localStorage: {
        getItem(key) { return storage.has(key) ? storage.get(key) : null; },
        setItem(key, value) { storage.set(key, String(value)); }
    },
    document: {
        body: makeNode(),
        head: { appendChild() {} },
        documentElement: { style: { setProperty() {} } },
        addEventListener() {},
        createElement() { return makeNode(); },
        getElementById(id) {
            if (!elements.has(id)) elements.set(id, makeNode());
            return elements.get(id);
        },
        querySelectorAll() { return []; },
        querySelector(selector) { return selector === '.task-actions' ? makeNode() : null; }
    },
    window: { AppI18N: { apply() {}, setLanguage() {}, startObserver() {}, translateExact(text) { return text; }, getCurrentLanguage() { return 'pl'; } }, addEventListener() {} },
    navigator: {}
};

vm.createContext(context);
const app = vm.runInContext(
    `(function() { ${source}; return { AppData, createChallengeStudioChallenge, generateChallengeSchedule, getChallengeStudioProgress, getChallengeStudioStreak, completeChallengeStudioWorkout, createChallengeCertificate, getTodayKey, renderChallengeStudio, updateAllDisplays }; })()`,
    context
);

app.AppData.settings = {
    ...app.AppData.settings,
    challengeName: 'Testowa Kawaii',
    rulesAccepted: true
};

const today = app.getTodayKey();
const schedule = app.generateChallengeSchedule(7, today, [1, 2, 3, 4, 5, 6, 0]);
assert.equal(schedule.length, 7, 'calendar generator should create exactly the requested number of days');
assert.equal(schedule[0].date, today, 'calendar starts on the selected date');

const challenge = app.createChallengeStudioChallenge({
    name: 'Tydzień ruchu',
    emoji: '🌸',
    goal: 'strength',
    duration: 7,
    startDate: today,
    difficulty: 'medium',
    preferredDuration: 30,
    workoutDays: [1, 2, 3, 4, 5, 6, 0]
});
assert.equal(challenge.status, 'active');
assert.equal(app.AppData.challengeStudio.activeChallengeId, challenge.id);
assert.equal(app.getChallengeStudioProgress(challenge).percent, 0);

const todayIndex = challenge.schedule.findIndex(day => day.date === today && !day.rest);
if (todayIndex >= 0) {
    assert.equal(app.completeChallengeStudioWorkout(challenge.id, todayIndex), true);
    assert.equal(app.getChallengeStudioProgress(challenge).completed, 1);
    assert.equal(app.AppData.challengeStudio.xp >= 25, true);
}

challenge.schedule.filter(day => !day.rest).forEach(day => {
    day.completed = true;
    day.completionDate = today;
});
const certificate = app.createChallengeCertificate(challenge);
assert.equal(certificate.challengeName, 'Tydzień ruchu');
assert.equal(app.AppData.challengeStudio.certificates.length, 1);

console.log('Challenge Studio core logic test passed');
