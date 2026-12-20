# Security Audit: Kawaii Quest

**Audit date:** 2026-12-20
**Scope:** frontend, Firebase Authentication, Cloud Firestore, PWA/service worker, backup/import/export, dependencies and CI/CD.
**Overall risk rating:** High until the reviewed Firestore rules are published and trusted reward values are moved out of direct client writes.

This is a defensive repository review. It does not include live Firebase/Google Cloud testing or access to production data. Assumptions: the repository is the deployment source, Firebase web configuration is public, and the app has no server-side application or serverless backend.

## Findings

| ID | Layer | Description | Severity | OWASP mapping | Affected files | Recommended fix | Status |
|---|---|---|---|---|---|---|---|
| SEC-001 | External APIs | The Firebase web API key and project identifiers are visible in `firebase-config.js`. This is normal for Firebase web apps, not a service-account credential; security must come from Auth and rules. | Low | A05: Security Misconfiguration | `firebase-config.js`, `firebase-config.js`, `.env.example` | Restrict the key to intended APIs/origins in Google Cloud, enable App Check, and keep real service-role credentials out of the browser. | Owner action |
| SEC-002 | Database | A repository rules source now enforces authenticated per-user document access and denies unspecified collections. Production deployment is not confirmed. | High | A01: Broken Access Control | `firestore.rules`, `firebase.json`, `FIRESTORE_RULES_CHECK.md` | Publish `firestore.rules` and verify the two-account test. | Implemented in repo; deploy/verify manually |
| SEC-003 | Database/Challenge Studio | XP, streaks, badges, completed challenge days and other reward fields remain inside one client-writable `data` map. A malicious authenticated client can modify the payload even if it cannot switch users. | Medium | A04: Insecure Design / A01 | `firebase-sync.js`, `app.js`, `firestore.rules` | Move trusted fields to server-managed collections or provide validated Cloud Functions/transactions. | Needs backend decision |
| SEC-004 | Backend/rate limiting | The app has no server or serverless backend, so Firebase/Firestore requests have no application-level per-user/per-IP rate limits or paid-operation quotas. | Medium | A04: Insecure Design | `firebase-sync.js` | Configure Firebase/App Check, provider quotas and billing alerts; for privileged operations, add Cloud Functions with per-user quotas. | Needs provider setup |
| SEC-005 | Frontend/input | Dynamic HTML rendering exists in application templates; the Firestore repair utility previously inserted document data and errors with `innerHTML`. | Medium | A03: Injection | `app.js`, `fix-firestore.html` | Retain `escapeHtml`, use safe DOM/text APIs for untrusted values, and review other templates. | Repair utility fixed; broader templates require review |
| SEC-006 | Data validation | JSON import accepts a 5 MB file and has full type/key validation. Local storage may still contain old/malformed cloud or backup data. | Medium | A03: Injection / A08: Integrity | `app.js`, `firebase-sync.js` | Preserve strict backup validation; normalize cloud snapshots and reject prototype-polluting keys. | Fixed/ongoing |
| SEC-007 | Frontend/storage/privacy | Personal progress and local gallery data are stored in `localStorage`; the app also stores user email/UID in Firestore documents. | Medium | A02: Cryptographic Failures / privacy | `app.js`, `firebase-sync.js` | Do not store authentication secrets in browser storage; document export/delete behavior and avoid logging personal values. | Documented; requires provider review |
| SEC-008 | PWA/service worker | The service worker caches app assets and static JSON, not private API responses. Cache-first behavior was used for static assets. | Low | A05 | `sw.js` | Keep private Firebase responses outside the cache and bump `CACHE_NAME` on security/dependency changes. | Fixed |
| SEC-009 | Frontend headers | GitHub Pages does not apply the custom `_headers` file. The meta CSP in `index.html` does not enforce `frame-ancestors` or other response-only directives. | Medium | A05 | `index.html`, `_headers` | Use a host/CDN that supports response headers, or configure equivalent provider settings; verify delivered headers. | Owner/hosting action |
| SEC-010 | Dependencies | `npm audit --omit=dev` reported zero known vulnerabilities in runtime dependencies. | Info | A06: Vulnerable Components | `package.json`, `package-lock.json` | Keep lockfile and Dependabot updates, and scan production deployments. | Fixed at audit time |
| SEC-011 | Git history/secrets | The current working tree contains a Firebase web API key, which is public client configuration rather than a secret. The repository-history credential scan was not performed; no conclusion can be made about unreviewed history. | Low | A02: Secrets Management | `firebase-config.js`, repository history | Review full repository history using an approved internal secret scanner. Restrict the public API key; rotate credentials only if a private credential is found. | Current snapshot reviewed; history unreviewed |
| SEC-012 | Data integrity/sync | Sync merges local/cloud snapshots and protects reset timestamps, but stale devices or malformed timestamps can still cause conflicting progress. | Medium | A08: Software and Data Integrity | `firebase-sync.js` | Keep monotonic `lastModified`/reset fields, prefer server timestamps, and add a conflict-resolution test with stale devices. | Existing controls; ongoing |
| SEC-013 | External APIs/files | Google Fonts, YouTube thumbnails/iframes, Firebase/Google APIs and gstatic modules are third-party origins. No payment, email or AI provider call was found. | Low | A08/A05 | `index.html`, `app.js`, `firebase-sync.js` | Keep external modules pinned, consider Subresource Integrity where browser module support permits, and restrict iframe embedding. | Documented |
| SEC-014 | CI/CD | Workflows are configured to run tests, npm audit and CodeQL with least-privilege permissions and commit-SHA-pinned actions. Whether GitHub Actions and Code Security are enabled and executing successfully is unverified. | Low | A08: Software and Data Integrity | `.github/` | Enable GitHub Actions/Code Security as applicable, verify successful runs, and keep action pins current through reviewed updates. | Workflow configuration added; provider status unverified |

## Areas reviewed

### 1. Exposed secrets and API keys

- Searched the current working tree for private-key and token patterns; the repository-history credential scan was not performed, so no conclusion about unreviewed history can be made.
- `.env.example` contains only public/example Firebase values.
- The Firebase `apiKey` is public web configuration and must not be treated as an authorization secret.
- No service-role/admin key, OAuth client secret, payment key or AI key was found.

### 2. Authentication and authorization

- Authentication uses Firebase Google sign-in and Firebase Auth sessions rather than a custom password implementation.
- Firestore documents use `users/{request.auth.uid}`.
- `firestore.rules` requires `request.auth != null` and UID ownership for read/create/update/delete.
- `allow read, write: if false` denies every collection not explicitly permitted.

### 3. Database rules

The rules now require:

- authenticated ownership;
- fixed top-level fields;
- string email;
- numeric `lastModified`;
- boolean `deleted`;
- Firestore timestamp `updatedAt`;
- an own-user email match.

Because the app writes progress as a nested blob, rules cannot securely distinguish trusted reward fields from ordinary progress without schema/server support. This remains an explicit migration item.

### 4. Rate limiting and abuse protection

No application backend exists. Therefore no application-level rate limiting can be implemented safely in static JavaScript. Owners must configure Firebase/App Check, billing caps and Firestore quotas. The client payload is capped at 900 KB for sync and JSON import is capped at 5 MB.

### 5. Input validation and sanitization

- JSON backups require the exact format/version, expected keys, no prototype-pollution keys and basic structure/type validation.
- `escapeHtml` exists and is used in many dynamic app templates.
- `eval` was removed from the Firestore diagnostic page.
- Gallery/URL values should be treated as untrusted and restricted to the app's allowed schemes.

### 6. Data integrity and sync

The app has reset markers, merge logic and save queues. It also keeps local backups. Remaining risks are stale timestamps and cross-device conflict resolution. Existing sync regression tests cover merge/recovery/queue behavior.

### 7. Client storage, privacy and headers

- Personal progress is stored in `localStorage`, as designed for a local-first PWA.
- Firebase Auth stores its own session data according to Firebase SDK behavior; application auth secrets are not manually placed in localStorage.
- `_headers` and CSP meta add core browser protections.
- GitHub Pages does not apply `_headers`; response-header protections are not verified for the documented deployment.
- Firebase API responses are not cached by the service worker.

### 8. Dependencies, CI/CD and supply chain

- Runtime dependencies currently audit with zero findings.
- Dependabot is enabled for npm.
- Security workflow runs tests and `npm audit`.
- A CodeQL workflow is present in the repository; the owner should confirm CodeQL/Code Security is enabled and that the workflow runs successfully.

### 9. Cost and abuse exposure

Heavy or paid operations:

- Firestore reads/writes and listener connections;
- Firebase Authentication;
- gallery storage is currently data-uri/Firestore payload content, not separate Cloud Storage;
- YouTube thumbnails/embeds use third-party bandwidth but are user-selected URLs;
- HTML/PDF export happens locally and has no server cost.

Worst-case cost: repeated writes or many sessions can produce repeated Firestore read/write and listener charges. Configure:

- Firebase billing budget and alert;
- daily/weekly spend limits if supported;
- Firebase App Check/authorized domain restrictions;
- Firestore usage and quota alerts;
- Auth email/identity provider abuse monitoring;
- Google Cloud API key restrictions and quotas.

### 10. Challenge Studio

- Challenge/reward data is synchronized only within `users/{uid}`.
- Ordinary users can currently modify trusted reward fields in the single blob.
- The required safe fix is a Cloud Function/transaction or trusted server field model. User names, notes and rules must remain escaped and length/size constrained.

## Things done well

- Firebase Auth uses a provider implementation rather than custom authentication.
- Per-user Firestore document paths are consistently used.
- Reset markers and stale-device protections are present.
- JSON backup import rejects prototype-pollution keys and malformed structures.
- Sync and backup tests already exist.
- Personal data has explicit local backup/delete paths.
- Runtime dependencies currently have no npm audit findings.

## Two-account test

For a manual test:

1. Sign in with user A and record the UID and `/users/{A}` document.
2. Sign in with user B and confirm only `/users/{B}` appears in app synchronization.
3. From user A's authenticated session, attempt direct reads and writes to `/users/{B}`.
4. Repeat create/update/delete operations for `/users/{A}` and `/users/{B}`.
5. Verify user A cannot read or modify user B's data and user B cannot do the reverse.
6. Repeat with an unauthenticated browser session.

Expected result: all cross-user and unauthenticated operations are denied.

## Owner manual checklist

- Rotate private credentials if one is found; no public Firebase web key needs routine rotation.
- Restrict the Firebase web API key and enable App Check.
- Publish `firestore.rules` and verify a deployed ruleset.
- Configure budget alerts, billing limits and provider quotas.
- Restrict Firebase authorized domains.
- Enable secret scanning and CodeQL in GitHub settings; confirm the configured workflow runs successfully.
- Configure GitHub Actions to use least-privilege permissions.
- Use a host/CDN that supports response headers if enforcing `frame-ancestors`, `X-Frame-Options`, or strict response CSP is required.
- Create the two-account test evidence and store it outside production user data.
- Decide and implement a Cloud Function/server transaction for rewards and streaks.

## Migration plan for trusted fields

1. Add server-only collections for counters/rewards or field-level rules with immutable trusted fields.
2. Add Cloud Functions (or authenticated transactions) that validate challenge state and award rewards.
3. Remove direct client writes to trusted fields; keep ordinary progress in the user blob.
4. Back up existing data, migrate/verify values, and deploy rules atomically.
5. Run two-account and stale-device tests against an emulator or staging project before production.
