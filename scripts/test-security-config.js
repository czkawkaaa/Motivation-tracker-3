import fs from 'node:fs';
import assert from 'node:assert/strict';

const rules = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
assert.match(rules, /request\.auth\.uid == userId/, 'Firestore rules must isolate user documents');
assert.match(rules, /allow read, write: if false/, 'catch-all document rule must deny access');
assert.doesNotMatch(rules, /allow read,\s*write:\s*if\s+true/, 'rules must not allow anonymous read/write');
assert.match(rules, /match \/users\/\{userId\} \{\s+function validUserDocument/, 'validation helpers must be scoped inside the Firestore match block');

const sourceFiles = ['app.js', 'firebase-sync.js', 'fix-firestore.html'];
for (const file of sourceFiles) {
    const source = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\beval\s*\(/, `${file} must not use eval`);
}
const repairPage = fs.readFileSync(new URL('../fix-firestore.html', import.meta.url), 'utf8');
assert.doesNotMatch(repairPage, /\.innerHTML\s*=/, 'repair utility must not inject dynamic values with innerHTML');

const headers = fs.readFileSync(new URL('../_headers', import.meta.url), 'utf8');
for (const header of [
    'Content-Security-Policy',
    'X-Content-Type-Options',
    'Referrer-Policy',
    'Permissions-Policy',
    'X-Frame-Options'
]) {
    assert.match(headers, new RegExp(header), `_headers must contain ${header}`);
}

for (const workflow of ['security.yml', 'codeql.yml']) {
    const source = fs.readFileSync(new URL(`../.github/workflows/${workflow}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /uses:\s+[^@\s]+@v\d/, `${workflow} must pin third-party actions to commit SHAs`);
}

console.log('security configuration regression tests passed');
