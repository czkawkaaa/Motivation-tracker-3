# Security Checklist Before Release

- [ ] Run `npm test` and `npm run test:security`.
- [ ] Run `npm audit --omit=dev`; resolve or document every non-zero finding.
- [ ] Confirm Firebase Authentication authorized domains contain only intended origins.
- [ ] Confirm Firestore rules in `firestore.rules` are published to the production database.
- [ ] Perform the two-account test: user A cannot read or write user B's `/users/{uid}` document.
- [ ] Confirm API restrictions and Firebase App Check or an approved migration plan.
- [ ] Confirm Firebase and Google Cloud budget alerts and quotas are active.
- [ ] Confirm no `.env`, private key, service-account key or access token is changed or newly tracked.
- [ ] Review CSP, service-worker cache behavior and third-party iframe/script updates.
- [ ] Review backup/import/export changes for size and unsafe-key validation.
- [ ] Confirm security dependencies and GitHub Actions are from pinned or maintained sources.
