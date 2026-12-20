import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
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
        getElementById() { return null; },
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
    `(function() { ${source}; return { AppData, createStudioChallengeDraft, duplicateChallengeWeek, getActiveStudioChallenge, createStudioCertificateHtml }; })()`,
    context
);

const weekChallenge = app.createStudioChallengeDraft({ duration: 21, name: 'Testowe wyzwanie', icon: '🌸' });
weekChallenge.status = 'active';
weekChallenge.days.forEach((day, index) => {
    day.rest = index % 7 === 6;
    day.exercises = [{ name: `Plan ${index % 7 + 1}`, sets: '3', reps: '10' }];
});
app.AppData.customChallenges = [weekChallenge];

const copiedFromFirstWeek = app.duplicateChallengeWeek(weekChallenge);
assert.equal(copiedFromFirstWeek, 14);
for (let offset = 0; offset < 7; offset++) {
    assert.equal(JSON.stringify(weekChallenge.days[7 + offset].exercises), JSON.stringify(weekChallenge.days[offset].exercises));
    assert.equal(JSON.stringify(weekChallenge.days[14 + offset].exercises), JSON.stringify(weekChallenge.days[offset].exercises));
}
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
