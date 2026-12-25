# Switch backends depending on the build

**Status:** pending, not started. Recorded on 2026-12-25 while nightly installs learned to update to stable.

## Problem

The API URL is inlined at build time: nightly apps use `VITE_API_URL` from `.github/vars/staging.env`, stable apps the one
from `prod.env`. A nightly install that updates to stable (Android or desktop) keeps its local data but starts talking to
another backend, so without special handling:

- the staging session is not valid in production and the user has to sign in again;
- cached staging records may be shown as if they were production data;
- anything still queued locally for staging could be sent to production.

## To decide

- Whether the backend stays fixed per build or can be chosen inside the app.
- What happens to local data when the backend changes: keep one store per backend, or clear it.
- Guest data belongs to no backend: decide whether it survives the change.

## Steps

- [ ] List what the native shells persist (session, query cache, guest storage, pending queues, push registration).
- [ ] Record which backend the local data belongs to and detect a change before the first request.
- [ ] Isolate or clear backend-bound data on a change; never send data queued for one backend to another.
- [ ] Regression tests: nightly to stable update with a session, with cached data and with a pending queue.
- [ ] Document the behaviour in `docs/development/cd.md`.
