import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
let nextButtonListenerCount = 0;
const context = {
    console,
    setInterval() {},
    clearInterval() {},
    setTimeout(fn) { if (typeof fn === 'function') fn(); return 0; },
    alert() {},
    confirm() { return true; },
    localStorage: { getItem() { return null; }, setItem() {} },
    document: {
        body: { appendChild() {}, style: {} },
        head: { appendChild() {} },
        documentElement: { style: { setProperty() {} } },
        addEventListener() {},
        createElement() { return { style: {}, addEventListener() {}, appendChild() {}, click() {}, remove() {} }; },
        getElementById(id) {
            if (id === 'builderNextBtn') {
                return {
                    addEventListener() { nextButtonListenerCount++; },
                    textContent: '',
                    style: {}
                };
            }
            return null;
        },
        querySelectorAll() { return []; },
        querySelector() { return null }
    },
    window: { AppI18N: { apply() {}, setLanguage() {}, startObserver() {}, translateExact(text) { return text; }, getCurrentLanguage() { return 'pl'; } }, addEventListener() {} },
    navigator: {},
    URL: { createObjectURL() { return 'blob:test'; }, revokeObjectURL() {} },
    Blob
};

vm.createContext(context);
const app = vm.runInContext(
    `(function() { ${source}; return { AppData, createStudioChallengeDraft, duplicateChallengeWeek, getActiveStudioChallenge, createStudioCertificateHtml, applyStudioChallengeRestSchedule, countStudioRequiredCompletions, getStudioChallengeDayIndex, initChallengeStudio }; })()`,
    context
);

app.initChallengeStudio();
app.initChallengeStudio();
assert.equal(nextButtonListenerCount, 1, 'Challenge Studio initialization must add the Next listener only once');

const weekChallenge = app.createStudioChallengeDraft({ duration: 21, name: 'Testowe wyzwanie', icon: '🌸' });
assert.equal(weekChallenge.restDays.length, 0, 'new challenge must not impose a default rest day');
assert.equal(weekChallenge.days.every(day => day.rest === false), true, 'new challenge must not mark every seventh day as rest');
assert.equal(app.getStudioChallengeDayIndex(weekChallenge), 0, 'a challenge started today must begin at day 1');
weekChallenge.startDate = '2026-12-22';
assert.equal(app.getStudioChallengeDayIndex(weekChallenge, '2026-12-20'), 0, 'a future start date must not move the challenge forward');
weekChallenge.status = 'active';
weekChallenge.days.forEach((day, index) => {
    day.rest = index % 7 === 6;
    day.exercises = [{ name: `Plan ${index % 7 + 1}`, sets: '3', reps: '10' }];
});
weekChallenge.days[6].exercises = [{ videoId: 'abcdefghijk', name: 'Film siódmego dnia', category: 'video' }];
app.AppData.customChallenges = [weekChallenge];

const copiedFromFirstWeek = app.duplicateChallengeWeek(weekChallenge);
assert.equal(copiedFromFirstWeek, 14);
for (let offset = 0; offset < 7; offset++) {
    assert.equal(JSON.stringify(weekChallenge.days[7 + offset].exercises), JSON.stringify(weekChallenge.days[offset].exercises));
    assert.equal(JSON.stringify(weekChallenge.days[14 + offset].exercises), JSON.stringify(weekChallenge.days[offset].exercises));
}

weekChallenge.days[6].rest = true;
const restDate = new Date(`${weekChallenge.startDate}T12:00:00`);
restDate.setDate(restDate.getDate() + 6);
const restDateKey = `${restDate.getFullYear()}-${String(restDate.getMonth() + 1).padStart(2, '0')}-${String(restDate.getDate()).padStart(2, '0')}`;
weekChallenge.completedDates = { [restDateKey]: true };
assert.equal(app.countStudioRequiredCompletions(weekChallenge), 0, 'optional rest-day video must not count as required progress');
weekChallenge.completedDates[weekChallenge.startDate] = true;
assert.equal(app.countStudioRequiredCompletions(weekChallenge), 1, 'a normal training day should count toward required progress');
assert.equal(app.duplicateChallengeWeek(weekChallenge), 14);
for (let offset = 0; offset < 7; offset++) {
    assert.equal(JSON.stringify(weekChallenge.days[7 + offset].exercises), JSON.stringify(weekChallenge.days[offset].exercises));
    assert.equal(JSON.stringify(weekChallenge.days[14 + offset].exercises), JSON.stringify(weekChallenge.days[offset].exercises));
}

weekChallenge.status = 'completed';
weekChallenge.completedDates = {
    '2026-12-20': true,
    '2026-12-21': true,
    '2026-12-22': true
};
assert.equal(app.getActiveStudioChallenge().id, weekChallenge.id, 'completed challenge must remain downloadable');

const certificate = app.createStudioCertificateHtml(weekChallenge, 'Wiktoria');
assert.match(certificate, /<!DOCTYPE html>/);
assert.match(certificate, /Wiktoria/);
assert.match(certificate, /Testowe wyzwanie/);
assert.match(certificate, /@page \{ size: A4 landscape; margin: 0; \}/);

console.log('Challenge Studio week and certificate test passed');
